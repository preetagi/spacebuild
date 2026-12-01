import Database from 'better-sqlite3';
import { createHash, randomBytes, randomUUID } from 'node:crypto';

const tokenHash = token => createHash('sha256').update(String(token)).digest('hex');
const identity = principal => principal ? `${principal.issuer}\u0000${principal.subject}` : null;
const identityId = value => createHash('sha256').update(value).digest('hex');

export function createCollaborationStore(databasePath) {
  const db = new Database(databasePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS shared_applets (
      applet_id TEXT NOT NULL, owner_identity TEXT NOT NULL, owner_database TEXT NOT NULL,
      created_at TEXT NOT NULL, PRIMARY KEY(applet_id, owner_identity)
    );
    CREATE TABLE IF NOT EXISTS applet_members (
      applet_id TEXT NOT NULL, owner_identity TEXT NOT NULL, member_identity TEXT NOT NULL,
      member_name TEXT, member_email TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','view','contribute')),
      joined_at TEXT NOT NULL, PRIMARY KEY(applet_id, owner_identity, member_identity),
      FOREIGN KEY(applet_id, owner_identity) REFERENCES shared_applets(applet_id, owner_identity) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS applet_resource_scopes (
      applet_id TEXT NOT NULL, owner_identity TEXT NOT NULL, tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
      PRIMARY KEY(applet_id, owner_identity)
    );
    CREATE TABLE IF NOT EXISTS applet_invites (
      invite_id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, applet_id TEXT NOT NULL,
      owner_identity TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('view','contribute')),
      expires_at TEXT NOT NULL, accepted_by TEXT, created_at TEXT NOT NULL,
      FOREIGN KEY(applet_id, owner_identity) REFERENCES shared_applets(applet_id, owner_identity) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS applet_invites_email ON applet_invites(email,expires_at);
    CREATE TABLE IF NOT EXISTS shared_applet_messages (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, message_id TEXT NOT NULL, applet_id TEXT NOT NULL,
      owner_identity TEXT NOT NULL, author_identity TEXT NOT NULL, author_name TEXT,
      content TEXT NOT NULL CHECK(length(trim(content)) BETWEEN 1 AND 4000), created_at TEXT NOT NULL,
      UNIQUE(applet_id,owner_identity,message_id),
      FOREIGN KEY(applet_id,owner_identity) REFERENCES shared_applets(applet_id,owner_identity) ON DELETE CASCADE
    );
  `);
  const tx = db.transaction(fn => fn());
  function own(appletId, principal, ownerDatabase) {
    const owner = identity(principal);
    if (!owner) throw Object.assign(new Error('Sharing requires a signed-in account.'), { status: 401 });
    const createdAt = new Date().toISOString();
    tx(() => {
      db.prepare('INSERT OR IGNORE INTO shared_applets VALUES(?,?,?,?)').run(appletId, owner, ownerDatabase, createdAt);
      db.prepare("INSERT OR IGNORE INTO applet_members VALUES(?,?,?,?,?,'owner',?)").run(appletId, owner, owner, principal.name || null, principal.email || '', createdAt);
    });
  }
  function member(appletId, principal) {
    const actor = identity(principal);
    if (!actor) return null;
    return db.prepare(`SELECT s.applet_id,s.owner_identity,s.owner_database,m.role
      FROM shared_applets s JOIN applet_members m USING(applet_id,owner_identity)
      WHERE s.applet_id=? AND m.member_identity=?`).get(appletId, actor) || null;
  }
  return Object.freeze({
    ensureOwner(appletId, principal, ownerDatabase) { own(appletId, principal, ownerDatabase); },
    setResourceScope(appletId, principal, scope) {
      const owner = identity(principal);
      if (!owner || !/^ten_[A-Za-z0-9_-]{8,64}$/.test(scope?.tenant_id || '') || !/^wsp_[A-Za-z0-9_-]{8,64}$/.test(scope?.workspace_id || '')) return false;
      db.prepare('INSERT INTO applet_resource_scopes VALUES(?,?,?,?) ON CONFLICT(applet_id,owner_identity) DO UPDATE SET tenant_id=excluded.tenant_id,workspace_id=excluded.workspace_id').run(appletId, owner, scope.tenant_id, scope.workspace_id);
      return true;
    },
    resourceAccess(appletId, principal) {
      const actor = identity(principal);
      if (!actor) return null;
      return db.prepare(`SELECT s.tenant_id,s.workspace_id,m.role,m.owner_identity
        FROM applet_resource_scopes s JOIN applet_members m USING(applet_id,owner_identity)
        WHERE s.applet_id=? AND m.member_identity=?`).get(appletId, actor) || null;
    },
    owner(appletId, principal, ownerDatabase) {
      const owner = identity(principal);
      const row = db.prepare('SELECT * FROM shared_applets WHERE applet_id=? AND owner_identity=?').get(appletId, owner);
      if (!row) return null;
      const m = db.prepare('SELECT role FROM applet_members WHERE applet_id=? AND owner_identity=? AND member_identity=?').get(appletId, owner, owner);
      return m?.role === 'owner' ? row : null;
    },
    member,
    listForPrincipal(principal) {
      const actor = identity(principal);
      if (!actor) return [];
      return db.prepare(`SELECT s.applet_id,s.owner_database,m.role
        FROM shared_applets s JOIN applet_members m USING(applet_id,owner_identity)
        WHERE m.member_identity=? ORDER BY s.created_at DESC LIMIT 100`).all(actor);
    },
    invite(appletId, principal, email, role, ownerDatabase) {
      own(appletId, principal, ownerDatabase);
      const owner = identity(principal), normalized = String(email).trim().toLowerCase();
      const token = randomBytes(32).toString('base64url'), inviteId = `inv_${randomUUID().replaceAll('-', '')}`;
      const createdAt = new Date(), expiresAt = new Date(createdAt.getTime() + 7 * 86400000).toISOString();
      db.prepare('INSERT INTO applet_invites VALUES(?,?,?,?,?,?,?,NULL,?)').run(inviteId, tokenHash(token), appletId, owner, normalized, role, expiresAt, createdAt.toISOString());
      return { inviteId, token, expiresAt };
    },
    accept(token, principal) {
      const actor = identity(principal), invite = db.prepare('SELECT * FROM applet_invites WHERE token_hash=?').get(tokenHash(token));
      if (!invite || invite.accepted_by || Date.parse(invite.expires_at) <= Date.now()) throw Object.assign(new Error('This invitation is invalid or expired.'), { status: 404 });
      if (!principal?.email_verified || String(principal.email || '').toLowerCase() !== invite.email) throw Object.assign(new Error('Sign in with the verified email address that received this invitation.'), { status: 403 });
      const createdAt = new Date().toISOString();
      tx(() => {
        const changed = db.prepare('UPDATE applet_invites SET accepted_by=? WHERE invite_id=? AND accepted_by IS NULL').run(actor, invite.invite_id).changes;
        if (changed !== 1) throw Object.assign(new Error('This invitation was already accepted.'), { status: 409 });
        db.prepare('INSERT OR IGNORE INTO applet_members VALUES(?,?,?,?,?,?,?)').run(invite.applet_id, invite.owner_identity, actor, principal.name || null, principal.email, invite.role, createdAt);
      });
      return { appletId: invite.applet_id, ownerDatabase: invite.owner_database, ownerIdentity: invite.owner_identity, role: invite.role };
    },
    info(appletId, principal) {
      const current = member(appletId, principal);
      if (!current) return null;
      const members = db.prepare('SELECT member_identity,member_name AS name,member_email AS email,role,joined_at AS joinedAt FROM applet_members WHERE applet_id=? AND owner_identity=? ORDER BY joined_at').all(appletId, current.owner_identity).map(row => ({ id: identityId(row.member_identity), name: row.name, email: row.email, role: row.role, joinedAt: row.joinedAt }));
      const invites = current.role === 'owner' ? db.prepare('SELECT invite_id AS id,email,role,expires_at AS expiresAt FROM applet_invites WHERE applet_id=? AND owner_identity=? AND accepted_by IS NULL AND expires_at>? ORDER BY created_at').all(appletId, current.owner_identity, new Date().toISOString()) : [];
      return { role: current.role, members, invites };
    },
    appendMessage(appletId, principal, message) {
      const current = member(appletId, principal);
      if (!current) throw Object.assign(new Error('This app is not shared with your account.'), { status: 404 });
      const actor = identity(principal), createdAt = new Date().toISOString();
      const old = db.prepare('SELECT * FROM shared_applet_messages WHERE applet_id=? AND owner_identity=? AND message_id=?').get(appletId, current.owner_identity, message.message_id);
      if (old) {
        if (old.author_identity !== actor || old.content !== message.content) throw Object.assign(new Error('This message ID was already used for different content.'), { status: 409 });
        return { message_id: old.message_id, role: 'user', content: old.content, author_id: old.author_identity, author_name: old.author_name, created_at: old.created_at };
      }
      db.prepare('INSERT INTO shared_applet_messages(message_id,applet_id,owner_identity,author_identity,author_name,content,created_at) VALUES(?,?,?,?,?,?,?)').run(message.message_id, appletId, current.owner_identity, actor, principal.name || principal.email || null, message.content.trim(), createdAt);
      return { message_id: message.message_id, role: 'user', content: message.content.trim(), author_id: actor, author_name: principal.name || principal.email || null, created_at: createdAt };
    },
    messages(appletId, principal) {
      const current = member(appletId, principal);
      if (!current) return null;
      return db.prepare('SELECT message_id,content,author_identity AS author_id,author_name,created_at FROM shared_applet_messages WHERE applet_id=? AND owner_identity=? ORDER BY sequence DESC LIMIT 500').all(appletId, current.owner_identity).reverse().map(row => ({ ...row, role: 'user' }));
    },
    revokeInvite(appletId, principal, inviteId) {
      const owner = identity(principal);
      if (!owner || !db.prepare("SELECT 1 FROM applet_members WHERE applet_id=? AND owner_identity=? AND member_identity=? AND role='owner'").get(appletId, owner, owner)) return false;
      return db.prepare('DELETE FROM applet_invites WHERE applet_id=? AND owner_identity=? AND invite_id=? AND accepted_by IS NULL').run(appletId, owner, inviteId).changes === 1;
    },
    removeMember(appletId, principal, memberId) {
      const owner = identity(principal);
      if (!owner || !db.prepare("SELECT 1 FROM applet_members WHERE applet_id=? AND owner_identity=? AND member_identity=? AND role='owner'").get(appletId, owner, owner)) return false;
      const row = db.prepare('SELECT member_identity FROM applet_members WHERE applet_id=? AND owner_identity=?').all(appletId, owner).find(item => identityId(item.member_identity) === memberId);
      if (!row || row.member_identity === owner) return false;
      const removed = db.prepare('DELETE FROM applet_members WHERE applet_id=? AND owner_identity=? AND member_identity=?').run(appletId, owner, row.member_identity).changes === 1;
      return removed ? row.member_identity : null;
    },
    memberActorIds(appletId, principal) {
      const owner = identity(principal);
      return db.prepare("SELECT member_identity FROM applet_members WHERE applet_id=? AND owner_identity=? AND role!='owner'").all(appletId, owner).map(row => row.member_identity);
    },
    memberIdentity(appletId, principal, memberId) {
      const owner = identity(principal);
      return db.prepare('SELECT member_identity FROM applet_members WHERE applet_id=? AND owner_identity=?').all(appletId, owner).find(row => identityId(row.member_identity) === memberId)?.member_identity || null;
    },
    deleteApp(appletId, principal) {
      const owner = identity(principal);
      if (!owner || !db.prepare("SELECT 1 FROM applet_members WHERE applet_id=? AND owner_identity=? AND member_identity=? AND role='owner'").get(appletId, owner, owner)) return [];
      const members = db.prepare("SELECT member_identity FROM applet_members WHERE applet_id=? AND owner_identity=? AND role!='owner'").all(appletId, owner).map(row => row.member_identity);
      db.prepare('DELETE FROM applet_resource_scopes WHERE applet_id=? AND owner_identity=?').run(appletId, owner);
      db.prepare('DELETE FROM shared_applets WHERE applet_id=? AND owner_identity=?').run(appletId, owner);
      return members;
    },
    close() { db.close(); },
  });
}
