import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { getCloudSqlPool, isCloudSqlConfigured } from '../../dist/db/index.js';
import { getOrCreateUser } from '../../dist/db/users.js';

const unauthorized = () => Object.assign(new Error('Sign in to continue.'), { status: 401 });

const USER_SYNC_TTL_MS = 5 * 60 * 1000;

function getFirebaseAdminAuth(projectId) {
  const app = getApps().length > 0 ? getApp() : initializeApp({ projectId });
  return getAuth(app);
}

export class FirebaseWorkspaceAuth {
  constructor({ env = process.env, verifyIdTokenImpl = null, pool = null, getOrCreateUserImpl = null } = {}) {
    this.projectId = String(firebaseConfig?.projectId || '').trim();
    this.configured = Boolean(this.projectId && env.FLUID_DISABLE_FIREBASE_AUTH !== '1');
    this.verifyIdTokenImpl = verifyIdTokenImpl;
    this.pool = pool;
    this.getOrCreateUserImpl = getOrCreateUserImpl;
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
    if (!this.pool && !isCloudSqlConfigured(this.env)) return;
    const now = Date.now();
    const lastSync = this.lastSyncedByUid.get(decoded.uid);
    const isEmailVerified = Boolean(decoded.email && decoded.email_verified === true);
    if (
      lastSync &&
      now - lastSync.ts < USER_SYNC_TTL_MS &&
      (!isEmailVerified || lastSync.emailVerified)
    ) {
      return;
    }

    try {
      const syncFn = this.getOrCreateUserImpl || getOrCreateUser;
      const syncedUser = await syncFn({
        uid: decoded.uid,
        email: typeof decoded.email === 'string' ? decoded.email : null,
        displayName: typeof decoded.name === 'string' ? decoded.name : null,
        photoUrl: typeof decoded.picture === 'string' ? decoded.picture : null,
      });

      // Security guardrail: only auto-claim pending email invites when email_verified === true
      // to prevent pre-registration account hijacking.
      if (isEmailVerified && syncedUser?.actorUuid) {
        const pool = this.pool || getCloudSqlPool(this.env);
        if (pool) {
          const emailLower = String(decoded.email).trim().toLowerCase();
          await pool.query(
            `WITH claimed AS (
               UPDATE public.space_pending_invites
               SET claimed_at = now()
               WHERE email_lower = $1 AND claimed_at IS NULL
               RETURNING space_id, role, invited_by
             )
             INSERT INTO public.space_members (space_id, user_id, role, invited_by, joined_at)
             SELECT space_id, $2::uuid, role, invited_by, now()
             FROM claimed
             ON CONFLICT (space_id, user_id) DO NOTHING`,
            [emailLower, syncedUser.actorUuid]
          );
        }
      }

      this.lastSyncedByUid.set(decoded.uid, { ts: now, emailVerified: isEmailVerified });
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
