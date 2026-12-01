import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { isCloudSqlConfigured } from '../../dist/db/index.js';
import { getOrCreateUser } from '../../dist/db/users.js';

const unauthorized = () => Object.assign(new Error('Sign in to continue.'), { status: 401 });

const USER_SYNC_TTL_MS = 5 * 60 * 1000;

function getFirebaseAdminAuth(projectId) {
  const app = getApps().length > 0 ? getApp() : initializeApp({ projectId });
  return getAuth(app);
}

export class FirebaseWorkspaceAuth {
  constructor({ env = process.env, verifyIdTokenImpl = null } = {}) {
    this.projectId = String(firebaseConfig?.projectId || '').trim();
    this.configured = Boolean(this.projectId && env.FLUID_DISABLE_FIREBASE_AUTH !== '1');
    this.verifyIdTokenImpl = verifyIdTokenImpl;
    this.adminAuth = this.configured && !verifyIdTokenImpl ? getFirebaseAdminAuth(this.projectId) : null;
    this.lastSyncedByUid = new Map();
    this.env = env;
  }

  publicConfig() {
    if (!this.configured) {
      return { provider: 'local' };
    }
    return {
      provider: 'firebase',
      projectId: this.projectId,
    };
  }

  async syncUserToCloudSql(decoded) {
    if (!isCloudSqlConfigured(this.env)) return;
    const now = Date.now();
    const lastSync = this.lastSyncedByUid.get(decoded.uid) || 0;
    if (now - lastSync < USER_SYNC_TTL_MS) return;

    try {
      await getOrCreateUser({
        uid: decoded.uid,
        email: typeof decoded.email === 'string' ? decoded.email : null,
        displayName: typeof decoded.name === 'string' ? decoded.name : null,
        photoUrl: typeof decoded.picture === 'string' ? decoded.picture : null,
      });
      this.lastSyncedByUid.set(decoded.uid, now);
      if (this.lastSyncedByUid.size > 2048) {
        this.lastSyncedByUid.delete(this.lastSyncedByUid.keys().next().value);
      }
    } catch (err) {
      // Do not block an authenticated API request if Cloud SQL is warming up
      console.warn('[FirebaseAuth] Cloud SQL user sync deferred:', err?.message || err);
    }
  }

  async principal(request) {
    if (!this.configured) return null;
    const header = request.headers.authorization;
    if (header === undefined) return null;
    const match =
      typeof header === 'string' &&
      /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(header);
    if (!match || match[1].length > 8192) throw unauthorized();

    let decoded;
    try {
      decoded = this.verifyIdTokenImpl
        ? await this.verifyIdTokenImpl(match[1])
        : await this.adminAuth.verifyIdToken(match[1]);
    } catch (err) {
      const code = String(err?.code || '');
      if (code === 'auth/internal-error' || code === 'app/network-error' || code === 'app/network-timeout') {
        throw Object.assign(new Error('Sign-in service is temporarily unavailable. Try again.'), { status: 503 });
      }
      throw unauthorized();
    }

    if (
      !decoded ||
      typeof decoded.uid !== 'string' ||
      !decoded.uid.trim() ||
      decoded.firebase?.sign_in_provider === 'anonymous'
    ) {
      throw unauthorized();
    }

    await this.syncUserToCloudSql(decoded);

    return {
      issuer: `https://securetoken.google.com/${this.projectId}`,
      subject: decoded.uid,
      organization: this.projectId,
      email: typeof decoded.email === 'string' ? decoded.email.slice(0, 320) : null,
      email_verified: Boolean(decoded.email_verified),
      name:
        typeof decoded.name === 'string' && decoded.name.trim()
          ? decoded.name.trim().slice(0, 160)
          : typeof decoded.email === 'string'
            ? decoded.email.split('@')[0].slice(0, 160)
            : 'Member',
    };
  }
}
