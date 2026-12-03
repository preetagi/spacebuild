import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { createPostgresSpaceSharingDomain } from '../modules/v3/store/space-sharing.js';
import { FirebaseWorkspaceAuth } from '../firebase-auth.js';
import { createV3SpaceStore } from '../modules/v3/store.js';
import { normalizeActor, actorToUuid } from '../modules/v3/store/shared.js';
import { createV3Router } from '../modules/v3/router.js';
import { createEphemeralStore } from '../modules/v3/ephemeral-store.js';

function createMockPgPool() {
  const users = [];
  const spaces = [
    {
      id: 'spc_team_1',
      tenant_id: 'ten_1',
      name: 'Product Roadmap',
      icon: '🥭',
      theme: 'mango',
      published_revision_id: 'rev_1',
    },
  ];
  const spaceMembers = [];
  const pendingInvites = [];
  const shareLinks = [];
  const auditLogs = [];

  return {
    users,
    spaces,
    spaceMembers,
    pendingInvites,
    shareLinks,
    auditLogs,
    async query(sql, params = []) {
      const text = String(sql).replace(/\s+/g, ' ').trim();

      if (text.startsWith('SELECT actor_uuid, uid FROM public.users WHERE lower(email) = $1')) {
        const emailLower = String(params[0] || '').toLowerCase();
        const found = users.find((u) => String(u.email || '').toLowerCase() === emailLower);
        return { rows: found ? [{ actor_uuid: found.actor_uuid, uid: found.uid }] : [] };
      }

      if (text.startsWith('INSERT INTO public.share_links')) {
        const [id, spaceId, tokenHash, access, expiresAt, createdBy] = params;
        shareLinks.push({
          id,
          space_id: spaceId,
          token_hash: tokenHash,
          access,
          expires_at: expiresAt,
          created_by: createdBy,
          revoked_at: null,
        });
        return { rows: [] };
      }

      if (text.startsWith('INSERT INTO public.space_pending_invites')) {
        const [id, tenantId, spaceId, emailLower, role, invitedBy, tokenHash] = params;
        const existing = pendingInvites.find(
          (inv) => inv.space_id === spaceId && inv.email_lower === emailLower
        );
        if (existing) {
          existing.role = role;
          existing.invited_by = invitedBy;
          existing.token_hash = tokenHash;
          existing.claimed_at = null;
          return { rows: [{ id: existing.id }] };
        }
        const row = {
          id,
          tenant_id: tenantId,
          space_id: spaceId,
          email_lower: emailLower,
          role,
          invited_by: invitedBy,
          token_hash: tokenHash,
          created_at: new Date(),
          claimed_at: null,
        };
        pendingInvites.push(row);
        return { rows: [{ id: row.id }] };
      }

      if (text.startsWith('WITH claimed AS (')) {
        const [emailLower, actorUuid] = params;
        const toClaim = pendingInvites.filter(
          (inv) => inv.email_lower === emailLower && inv.claimed_at === null
        );
        for (const inv of toClaim) {
          inv.claimed_at = new Date();
          const already = spaceMembers.find(
            (m) => m.space_id === inv.space_id && m.user_id === actorUuid
          );
          if (!already) {
            spaceMembers.push({
              space_id: inv.space_id,
              user_id: actorUuid,
              role: inv.role,
              invited_by: inv.invited_by,
              joined_at: new Date(),
            });
          }
        }
        return { rows: [] };
      }

      if (text.startsWith('INSERT INTO public.space_members')) {
        const [spaceId, userId, role, invitedBy] = params;
        const existing = spaceMembers.find(
          (m) => m.space_id === spaceId && m.user_id === userId
        );
        if (existing) {
          if (existing.role !== 'owner') existing.role = role;
        } else {
          spaceMembers.push({
            space_id: spaceId,
            user_id: userId,
            role,
            invited_by: invitedBy,
            joined_at: new Date(),
          });
        }
        return { rows: [] };
      }

      if (text.startsWith('SELECT user_id, role, joined_at FROM public.space_members WHERE space_id = $1')) {
        const [spaceId] = params;
        return {
          rows: spaceMembers.filter((m) => m.space_id === spaceId),
        };
      }

      if (text.startsWith('SELECT id, email_lower, role, created_at FROM public.space_pending_invites WHERE space_id = $1 AND claimed_at IS NULL')) {
        const [spaceId] = params;
        return {
          rows: pendingInvites.filter((inv) => inv.space_id === spaceId && inv.claimed_at === null),
        };
      }

      if (text.startsWith('INSERT INTO public.audit_logs')) {
        auditLogs.push({ params });
        return { rows: [] };
      }

      throw new Error(`Unexpected SQL in mock pool: ${text}`);
    },
  };
}

function createInProcessResponse() {
  let statusCode = 200;
  const headers = {};
  const chunks = [];
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  return {
    get statusCode() {
      return statusCode;
    },
    set statusCode(code) {
      statusCode = code;
    },
    headersSent: false,
    writableEnded: false,
    setHeader(name, value) {
      headers[String(name).toLowerCase()] = String(value);
    },
    getHeader(name) {
      return headers[String(name).toLowerCase()];
    },
    writeHead(code, hdrs = {}) {
      statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) {
        headers[String(k).toLowerCase()] = String(v);
      }
      this.headersSent = true;
    },
    end(chunk = '') {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      this.writableEnded = true;
      resolveDone({
        status: statusCode,
        headers,
        bodyText: Buffer.concat(chunks).toString('utf8'),
      });
    },
    done,
  };
}

async function dispatchRouter(router, { method, url, body = null, actor = null }) {
  const req = new PassThrough();
  req.method = method;
  req.url = url;
  req.headers = {
    host: 'localhost:3000',
    ...(actor?.id ? { 'x-space-mango-actor': actor.id } : {}),
  };
  if (body !== null) {
    req.headers['content-type'] = 'application/json';
  }
  const res = createInProcessResponse();
  const handlePromise = router(req, res);
  if (body !== null) {
    req.end(JSON.stringify(body));
  } else {
    req.end();
  }
  await handlePromise;
  const result = await res.done;
  return {
    ...result,
    json: result.bodyText ? JSON.parse(result.bodyText) : null,
  };
}

describe('PI2-S4-02 Invites, Auth Hardening & Record CAS', () => {
  it('positive: User A invites unregistered email -> pending invite + URL returned -> User B verifies & claims -> User B sees Space in listSpaces (200)', async () => {
    const pool = createMockPgPool();
    const userA = normalizeActor({ id: 'firebase-uid-user-a', name: 'User A', email: 'owner@example.com' });
    const spaceId = 'spc_team_1';

    pool.spaceMembers.push({
      space_id: spaceId,
      user_id: userA.uuid,
      role: 'owner',
      invited_by: userA.uuid,
      joined_at: new Date(),
    });

    const sharing = createPostgresSpaceSharingDomain({
      pool,
      loadSpaceWithRole: async (actor, sid) => {
        const m = pool.spaceMembers.find((row) => row.space_id === sid && row.user_id === actor.uuid);
        if (!m) throw new Error('FORBIDDEN');
        const sp = pool.spaces.find((s) => s.id === sid);
        return { ...sp, member_role: m.role };
      },
      loadRevisionDoc: async () => null,
      createSpace: async () => null,
      getSpaceDetail: async () => null,
      sanitizeDocumentForRemix: (d) => d,
    });

    // User A invites newuser@example.com before User B signs up
    const membersAfterInvite = await sharing.addMember(userA, spaceId, {
      email: 'NewUser@Example.com',
      role: 'editor',
    });

    assert.equal(pool.pendingInvites.length, 1);
    assert.equal(pool.pendingInvites[0].email_lower, 'newuser@example.com');
    assert.equal(pool.pendingInvites[0].role, 'editor');
    assert.equal(pool.pendingInvites[0].claimed_at, null);
    assert.equal(pool.shareLinks.length, 1);

    const pendingEntry = membersAfterInvite.find((m) => m.pending === true);
    assert.ok(pendingEntry, 'Pending invite should appear in members list');
    assert.equal(pendingEntry.email, 'newuser@example.com');
    assert.match(pendingEntry.inviteUrl, /^\/s\/[A-Za-z0-9_-]+$/);

    // User B signs in via Firebase with email_verified: true
    const userBUid = 'firebase-uid-user-b';
    const userBActorUuid = actorToUuid(userBUid);
    const auth = new FirebaseWorkspaceAuth({
      env: { FLUID_DISABLE_FIREBASE_AUTH: '0' },
      pool,
      getOrCreateUserImpl: async ({ uid, email }) => {
        const record = { uid, actorUuid: actorToUuid(uid), email };
        pool.users.push({ uid, actor_uuid: record.actorUuid, email });
        return record;
      },
    });

    await auth.syncUserToCloudSql({
      uid: userBUid,
      email: 'newuser@example.com',
      email_verified: true,
      name: 'User B',
    });

    assert.ok(pool.pendingInvites[0].claimed_at instanceof Date, 'Pending invite must be marked claimed_at');
    const claimedMembership = pool.spaceMembers.find(
      (m) => m.space_id === spaceId && m.user_id === userBActorUuid
    );
    assert.ok(claimedMembership, 'User B must be inserted into public.space_members');
    assert.equal(claimedMembership.role, 'editor');

    // Verify listSpaces returns 200 with the claimed Space for User B
    const router = createV3Router({
      store: {
        listSpaces: async (actor) => {
          const norm = normalizeActor(actor);
          return pool.spaceMembers
            .filter((m) => m.user_id === norm.uuid)
            .map((m) => {
              const sp = pool.spaces.find((s) => s.id === m.space_id);
              return { id: sp.id, name: sp.name, role: m.role };
            });
        },
      },
      ephemeralStore: createEphemeralStore(),
    });

    const listRes = await dispatchRouter(router, {
      method: 'GET',
      url: '/api/v3/spaces',
      actor: { id: userBUid, name: 'User B', email: 'newuser@example.com' },
    });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.spaces.length, 1);
    assert.equal(listRes.json.spaces[0].id, spaceId);
    assert.equal(listRes.json.spaces[0].role, 'editor');
  });

  it('negative 1: unverified user (email_verified: false) does NOT auto-claim space_pending_invites (prevents pre-hijack)', async () => {
    const pool = createMockPgPool();
    const userA = normalizeActor({ id: 'firebase-uid-owner', name: 'Owner' });
    const spaceId = 'spc_team_1';

    pool.spaceMembers.push({
      space_id: spaceId,
      user_id: userA.uuid,
      role: 'owner',
      invited_by: userA.uuid,
      joined_at: new Date(),
    });

    const sharing = createPostgresSpaceSharingDomain({
      pool,
      loadSpaceWithRole: async (actor, sid) => {
        const m = pool.spaceMembers.find((row) => row.space_id === sid && row.user_id === actor.uuid);
        const sp = pool.spaces.find((s) => s.id === sid);
        return { ...sp, member_role: m.role };
      },
      loadRevisionDoc: async () => null,
      createSpace: async () => null,
      getSpaceDetail: async () => null,
      sanitizeDocumentForRemix: (d) => d,
    });

    await sharing.addMember(userA, spaceId, { email: 'victim@example.com', role: 'editor' });

    const attackerUid = 'firebase-uid-attacker';
    const attackerActorUuid = actorToUuid(attackerUid);
    const auth = new FirebaseWorkspaceAuth({
      env: { FLUID_DISABLE_FIREBASE_AUTH: '0' },
      pool,
      getOrCreateUserImpl: async ({ uid, email }) => ({ uid, actorUuid: actorToUuid(uid), email }),
    });

    await auth.syncUserToCloudSql({
      uid: attackerUid,
      email: 'victim@example.com',
      email_verified: false,
      name: 'Attacker',
    });

    assert.equal(pool.pendingInvites[0].claimed_at, null, 'Unverified account must NOT claim pending invite');
    assert.equal(
      pool.spaceMembers.some((m) => m.user_id === attackerActorUuid),
      false,
      'Unverified account must NOT be added to space_members'
    );
  });

  it('negative 2: stale expectedVersion on updateRecord returns 409 VERSION_CONFLICT without overwriting teammate edit', async () => {
    const store = createV3SpaceStore();
    const router = createV3Router({
      store,
      ephemeralStore: createEphemeralStore(),
    });
    const owner = { id: 'user-owner', name: 'Owner' };

    const created = store.createSpace(owner, { name: 'CAS Test Space' });
    const createdSpaceId = created.spaceId ?? created.space?.id;
    const cardRes = store.createManualCard(owner, createdSpaceId, {
      kind: 'tracker',
      title: 'Tasks',
    });
    const spaceDetailAfterCard = store.getSpaceDetail(owner, createdSpaceId);
    const entityId =
      cardRes?.card?.entityId ||
      Object.keys(spaceDetailAfterCard.activeDocument?.entities || {})[0];
    assert.ok(entityId, 'Tracker entity should be created');

    const rec = store.createRecord(owner, createdSpaceId, entityId, {
      title: 'Original Task',
      status: 'To Do',
    });
    const v1 = rec.record.recordVersion ?? rec.record.record_version ?? 1;

    // Teammate updates record first -> advances version to v2
    const teammateRes = await dispatchRouter(router, {
      method: 'PATCH',
      url: `/api/v3/spaces/${createdSpaceId}/entities/${entityId}/records/${rec.record.id}`,
      actor: owner,
      body: { values: { status: 'In Progress' }, expectedVersion: v1 },
    });
    assert.equal(teammateRes.status, 200);
    assert.equal(teammateRes.json.record.recordVersion, v1 + 1);

    // Stale client sends expectedVersion: v1 -> must receive 409 VERSION_CONFLICT
    const staleRes = await dispatchRouter(router, {
      method: 'PATCH',
      url: `/api/v3/spaces/${createdSpaceId}/entities/${entityId}/records/${rec.record.id}`,
      actor: owner,
      body: { values: { status: 'Done' }, expectedVersion: v1 },
    });
    assert.equal(staleRes.status, 409);
    assert.equal(staleRes.json.error, 'VERSION_CONFLICT');

    // Verify teammate's edit was preserved
    const detail = store.getSpaceDetail(owner, createdSpaceId);
    const latest = detail.recordsByEntity[entityId].find((r) => r.id === rec.record.id);
    assert.equal(latest.recordVersion ?? latest.record_version, v1 + 1);
    assert.deepEqual(latest.values, teammateRes.json.record.values);
  });

  it('verifies frontend AuthGate, realtime, ShareSheet, api, and useRecordActions wiring', () => {
    const root = path.resolve(process.cwd(), 'apps/space-mango-web/src');
    const authGate = fs.readFileSync(path.join(root, 'auth/AuthGate.tsx'), 'utf8');
    const realtime = fs.readFileSync(path.join(root, 'features/v3-desk/realtime.ts'), 'utf8');
    const shareSheet = fs.readFileSync(path.join(root, 'features/v3-desk/desk/ShareSheet.tsx'), 'utf8');
    const apiTs = fs.readFileSync(path.join(root, 'features/v3-desk/api.ts'), 'utf8');
    const useRecordActions = fs.readFileSync(path.join(root, 'features/v3-desk/desk/useRecordActions.ts'), 'utf8');

    assert.match(authGate, /confirmPasswordReset\(firebaseAuth,\s*oobCode,\s*password\)/);
    assert.match(authGate, /Verify your email \(Resend\)/);
    assert.match(authGate, /clearSpaceMangoStorage\(\)/);
    assert.match(authGate, /key\.startsWith\("spacemango:"\)/);

    const emailVerifiedIdx = realtime.indexOf('if (!currentUser.emailVerified)');
    const ensureRoomIdx = realtime.indexOf('ensureRoomMembership(spaceId, uid, runtime)');
    assert.ok(emailVerifiedIdx !== -1 && ensureRoomIdx !== -1 && emailVerifiedIdx < ensureRoomIdx);

    assert.match(shareSheet, /Copy invite link/);
    assert.match(shareSheet, /Pending/);
    assert.match(shareSheet, /track\("share_link_created"/);

    assert.match(apiTs, /expectedVersion\?:\s*number \| null/);
    assert.match(apiTs, /body\.expectedVersion\s*=\s*expectedVersion/);
    assert.match(useRecordActions, /expectedVersion/);
    assert.match(useRecordActions, /VERSION_CONFLICT/);
    assert.match(useRecordActions, /setField\(\s*"bannerNotice"/);
  });
});
