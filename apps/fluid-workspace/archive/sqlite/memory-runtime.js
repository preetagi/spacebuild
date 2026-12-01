// In-memory mock fallback for legacy workspace storage when PostgreSQL / SQLite is not connected.
import { createHash, randomBytes, randomUUID } from 'node:crypto';

const tokenHash = (token) => createHash('sha256').update(String(token)).digest('hex');
const identity = (principal) => (principal ? `${principal.issuer}\u0000${principal.subject}` : null);

function createMemoryCollaborationStore() {
  const sharedApplets = new Map();
  const members = new Map();
  const resourceScopes = new Map();
  const invites = new Map();
  const messages = new Map();

  function own(appletId, principal, ownerDatabase) {
    const owner = identity(principal);
    if (!owner) throw Object.assign(new Error('Sharing requires a signed-in account.'), { status: 401 });
    const key = `${appletId}\u0000${owner}`;
    const createdAt = new Date().toISOString();
    if (!sharedApplets.has(key)) {
      sharedApplets.set(key, { applet_id: appletId, owner_identity: owner, owner_database: ownerDatabase, created_at: createdAt });
    }
    const memberKey = `${key}\u0000${owner}`;
    if (!members.has(memberKey)) {
      members.set(memberKey, { applet_id: appletId, owner_identity: owner, member_identity: owner, member_name: principal.name || null, member_email: principal.email || '', role: 'owner', joined_at: createdAt });
    }
  }

  function member(appletId, principal) {
    const actor = identity(principal);
    if (!actor) return null;
    for (const m of members.values()) {
      if (m.applet_id === appletId && m.member_identity === actor) {
        const s = sharedApplets.get(`${appletId}\u0000${m.owner_identity}`);
        if (s) return { applet_id: s.applet_id, owner_identity: s.owner_identity, owner_database: s.owner_database, role: m.role };
      }
    }
    return null;
  }

  return Object.freeze({
    ensureOwner(appletId, principal, ownerDatabase) { own(appletId, principal, ownerDatabase); },
    setResourceScope(appletId, principal, scope) {
      const owner = identity(principal);
      if (!owner || !/^ten_[A-Za-z0-9_-]{8,64}$/.test(scope?.tenant_id || '') || !/^wsp_[A-Za-z0-9_-]{8,64}$/.test(scope?.workspace_id || '')) return false;
      resourceScopes.set(`${appletId}\u0000${owner}`, { tenant_id: scope.tenant_id, workspace_id: scope.workspace_id });
      return true;
    },
    resourceAccess(appletId, principal) {
      const m = member(appletId, principal);
      if (!m) return null;
      const scope = resourceScopes.get(`${appletId}\u0000${m.owner_identity}`);
      return scope ? { ...scope, role: m.role, owner_identity: m.owner_identity } : null;
    },
    owner(appletId, principal) {
      const ownerId = identity(principal);
      if (!ownerId) return null;
      const key = `${appletId}\u0000${ownerId}`;
      const row = sharedApplets.get(key);
      const m = members.get(`${key}\u0000${ownerId}`);
      return row && m?.role === 'owner' ? row : null;
    },
    member,
    listForPrincipal(principal) {
      const actor = identity(principal);
      if (!actor) return [];
      const result = [];
      for (const m of members.values()) {
        if (m.member_identity === actor) {
          const s = sharedApplets.get(`${m.applet_id}\u0000${m.owner_identity}`);
          if (s) result.push({ applet_id: s.applet_id, owner_database: s.owner_database, role: m.role });
        }
      }
      return result.slice(0, 100);
    },
    invite(appletId, principal, email, role, ownerDatabase) {
      own(appletId, principal, ownerDatabase);
      const ownerId = identity(principal);
      const normalized = String(email).trim().toLowerCase();
      const token = randomBytes(32).toString('base64url');
      const inviteId = `inv_${randomUUID().replaceAll('-', '')}`;
      const createdAt = new Date();
      const expiresAt = new Date(createdAt.getTime() + 7 * 86400000).toISOString();
      invites.set(tokenHash(token), { invite_id: inviteId, token_hash: tokenHash(token), applet_id: appletId, owner_identity: ownerId, email: normalized, role, expires_at: expiresAt, accepted_by: null, created_at: createdAt.toISOString() });
      return { inviteId, token, expiresAt };
    },
    accept(token, principal) {
      const actor = identity(principal);
      const inv = invites.get(tokenHash(token));
      if (!inv || inv.accepted_by || Date.parse(inv.expires_at) <= Date.now()) throw Object.assign(new Error('This invitation is invalid or expired.'), { status: 404 });
      if (!principal?.email_verified || String(principal.email || '').toLowerCase() !== inv.email) throw Object.assign(new Error('Sign in with the verified email address that received this invitation.'), { status: 403 });
      inv.accepted_by = actor;
      const key = `${inv.applet_id}\u0000${inv.owner_identity}`;
      members.set(`${key}\u0000${actor}`, { applet_id: inv.applet_id, owner_identity: inv.owner_identity, member_identity: actor, member_name: principal.name || null, member_email: inv.email, role: inv.role, joined_at: new Date().toISOString() });
      return { appletId: inv.applet_id, role: inv.role };
    },
    listMembers() { return []; },
    listInvites() { return []; },
    revokeMember() { return false; },
    revokeInvite() { return false; },
    messages(appletId, ownerIdentity) {
      return [...(messages.get(`${appletId}\u0000${ownerIdentity}`) || [])];
    },
    appendMessage(appletId, ownerIdentity, message) {
      const key = `${appletId}\u0000${ownerIdentity}`;
      const list = messages.get(key) || [];
      const entry = { sequence: list.length + 1, ...message };
      list.push(entry);
      messages.set(key, list);
      return entry;
    },
    removeApplet(appletId, principal) {
      const ownerId = identity(principal);
      if (!ownerId) return;
      sharedApplets.delete(`${appletId}\u0000${ownerId}`);
    },
    close() {},
  });
}

function createMemoryAppBuildStore() {
  const runs = new Map();
  return Object.freeze({
    create({ id, scope, prompt, state }) {
      const now = Date.now();
      runs.set(id, { id, actor_id: scope?.actor_id, tenant_id: scope?.tenant_id, prompt: String(prompt || ''), state: structuredClone(state || {}), status: 'building', error: null, createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), expiresAt: new Date(now + 7 * 86400000).toISOString() });
      return id;
    },
    get(id, scope) {
      const item = runs.get(id);
      if (!item || item.actor_id !== scope?.actor_id || item.tenant_id !== scope?.tenant_id) return null;
      return { ...item, state: structuredClone(item.state) };
    },
    latest(scope) {
      for (const item of [...runs.values()].reverse()) {
        if (item.actor_id === scope?.actor_id && item.tenant_id === scope?.tenant_id && ['building', 'repairing', 'needs_input', 'paused'].includes(item.status)) {
          return { id: item.id, status: item.status, updatedAt: item.updatedAt };
        }
      }
      return null;
    },
    list(scope, { limit = 50, offset = 0 } = {}) {
      const matched = [...runs.values()].filter((item) => item.actor_id === scope?.actor_id && item.tenant_id === scope?.tenant_id);
      const slice = matched.slice(offset, offset + limit);
      return {
        drafts: slice.map((item) => ({ id: item.id, name: item.state?.blueprint?.name || 'Your app', summary: item.state?.blueprint?.summary || '', status: item.status, screenCount: item.state?.blueprint?.screens?.length || 0, appIcon: item.state?.blueprint?.appIcon || 'dashboard', theme: item.state?.blueprint?.theme || 'midnight', updatedAt: item.updatedAt, expiresAt: item.expiresAt })),
        hasMore: offset + limit < matched.length,
        nextOffset: offset + slice.length,
      };
    },
    checkpoint({ id, scope, state, status = 'building', error = null }) {
      const item = runs.get(id);
      if (!item || item.actor_id !== scope?.actor_id || item.tenant_id !== scope?.tenant_id) return false;
      item.state = structuredClone(state || {});
      item.status = status;
      item.error = error || null;
      item.updatedAt = new Date().toISOString();
      return true;
    },
    delete(id, scope) {
      const item = runs.get(id);
      if (!item || item.actor_id !== scope?.actor_id || item.tenant_id !== scope?.tenant_id) return false;
      return runs.delete(id);
    },
    claimLease() { return true; },
    releaseLease() {},
  });
}

export function createMemoryLegacyRuntime() {
  const collaborationStore = createMemoryCollaborationStore();
  const appBuildStore = createMemoryAppBuildStore();
  return {
    async query() { return []; },
    async write() {},
    async initialize() {},
    createCollaborationStore() { return collaborationStore; },
    createAppBuildStore() { return appBuildStore; },
    close() {},
  };
}
