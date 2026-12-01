import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { workspaceOwnerId, workspaceSchemaName } from './workspace-owner.js';

const tokenHash = token => createHash('sha256').update(String(token)).digest('hex');
const ownerId = principal => principal ? workspaceOwnerId(principal) : null;
const ownerDatabase = id => workspaceSchemaName(id);

function requirePrincipal(principal) {
  const value = ownerId(principal);
  if (!value) throw Object.assign(new Error('Sharing requires a signed-in account.'), { status: 401 });
  return value;
}

async function transaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export function createPostgresCollaborationStore(pool) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('Postgres collaboration store requires a pg pool.');
  }

  async function own(client, appletId, principal) {
    const id = requirePrincipal(principal), createdAt = new Date().toISOString();
    await client.query(
      'insert into public.workspace_shared_applets(owner_id,applet_id,created_at) values($1,$2,$3) on conflict(owner_id,applet_id) do nothing',
      [id, appletId, createdAt],
    );
    await client.query(
      "insert into public.workspace_applet_members(owner_id,applet_id,member_id,member_name,member_email,role,joined_at) values($1,$2,$1,$3,$4,'owner',$5) on conflict(owner_id,applet_id,member_id) do nothing",
      [id, appletId, principal.name || null, principal.email || '', createdAt],
    );
    return id;
  }

  async function member(appletId, principal) {
    const actor = ownerId(principal);
    if (!actor) return null;
    const { rows } = await pool.query(`select s.applet_id,s.owner_id,m.role
      from public.workspace_shared_applets s join public.workspace_applet_members m using(owner_id,applet_id)
      where s.applet_id=$1 and m.member_id=$2 limit 1`, [appletId, actor]);
    const row = rows[0];
    return row ? { applet_id: row.applet_id, owner_identity: row.owner_id, owner_database: ownerDatabase(row.owner_id), role: row.role } : null;
  }

  return Object.freeze({
    async ensureOwner(appletId, principal) {
      await transaction(pool, client => own(client, appletId, principal));
    },

    async setResourceScope(appletId, principal, scope) {
      const owner = ownerId(principal);
      if (!owner || !/^ten_[A-Za-z0-9_-]{8,64}$/.test(scope?.tenant_id || '') || !/^wsp_[A-Za-z0-9_-]{8,64}$/.test(scope?.workspace_id || '')) return false;
      const { rowCount } = await pool.query(`insert into public.workspace_applet_resource_scopes(owner_id,applet_id,tenant_id,workspace_id)
        select $1,$2,$3,$4 where exists(select 1 from public.workspace_applet_members where owner_id=$1 and applet_id=$2 and member_id=$1 and role='owner')
        on conflict(owner_id,applet_id) do update set tenant_id=excluded.tenant_id,workspace_id=excluded.workspace_id`, [owner, appletId, scope.tenant_id, scope.workspace_id]);
      return rowCount === 1;
    },

    async resourceAccess(appletId, principal) {
      const actor = ownerId(principal);
      if (!actor) return null;
      const { rows } = await pool.query(`select s.tenant_id,s.workspace_id,m.role,m.owner_id
        from public.workspace_applet_resource_scopes s join public.workspace_applet_members m using(owner_id,applet_id)
        where s.applet_id=$1 and m.member_id=$2 limit 1`, [appletId, actor]);
      const row = rows[0];
      return row ? { tenant_id: row.tenant_id, workspace_id: row.workspace_id, role: row.role, owner_identity: row.owner_id } : null;
    },

    async owner(appletId, principal) {
      const owner = ownerId(principal);
      if (!owner) return null;
      const { rows } = await pool.query(`select s.applet_id,s.owner_id,s.created_at from public.workspace_shared_applets s
        join public.workspace_applet_members m using(owner_id,applet_id)
        where s.applet_id=$1 and s.owner_id=$2 and m.member_id=$2 and m.role='owner' limit 1`, [appletId, owner]);
      const row = rows[0];
      return row ? { applet_id: row.applet_id, owner_identity: row.owner_id, owner_database: ownerDatabase(row.owner_id), created_at: row.created_at } : null;
    },

    member,
    async listForPrincipal(principal) {
      const actor = ownerId(principal);
      if (!actor) return [];
      const { rows } = await pool.query(`select s.applet_id,s.owner_id,m.role
        from public.workspace_shared_applets s join public.workspace_applet_members m using(owner_id,applet_id)
        where m.member_id=$1 order by s.created_at desc limit 100`, [actor]);
      return rows.map(row => ({ applet_id: row.applet_id, owner_database: ownerDatabase(row.owner_id), role: row.role }));
    },

    async invite(appletId, principal, email, role) {
      const owner = requirePrincipal(principal);
      const normalized = String(email).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || !['view', 'contribute'].includes(role)) {
        throw Object.assign(new Error('Invitation email or role is invalid.'), { status: 400 });
      }
      const token = randomBytes(32).toString('base64url'), inviteId = `inv_${randomUUID().replaceAll('-', '')}`;
      const createdAt = new Date(), expiresAt = new Date(createdAt.getTime() + 7 * 86400000).toISOString();
      const result = await pool.query(`insert into public.workspace_applet_invites(invite_id,token_hash,owner_id,applet_id,email,role,expires_at,accepted_by,created_at)
        select $1,$2,$3,$4,$5,$6,$7,null,$8 where exists(
          select 1 from public.workspace_applet_members where owner_id=$3 and applet_id=$4 and member_id=$3 and role='owner'
        )`, [inviteId, tokenHash(token), owner, appletId, normalized, role, expiresAt, createdAt.toISOString()]);
      if (result.rowCount !== 1) throw Object.assign(new Error('Only the app owner can invite people.'), { status: 403 });
      return { inviteId, token, expiresAt };
    },

    async accept(token, principal) {
      const actor = requirePrincipal(principal);
      const { rows } = await pool.query('select * from public.workspace_applet_invites where token_hash=$1 limit 1', [tokenHash(token)]);
      const invite = rows[0];
      if (!invite || invite.accepted_by || Date.parse(invite.expires_at) <= Date.now()) {
        throw Object.assign(new Error('This invitation is invalid or expired.'), { status: 404 });
      }
      if (!principal?.email_verified || String(principal.email || '').toLowerCase() !== invite.email) {
        throw Object.assign(new Error('Sign in with the verified email address that received this invitation.'), { status: 403 });
      }
      await transaction(pool, async client => {
        const locked = await client.query('select * from public.workspace_applet_invites where invite_id=$1 for update', [invite.invite_id]);
        const current = locked.rows[0];
        if (!current || current.accepted_by || Date.parse(current.expires_at) <= Date.now()) {
          throw Object.assign(new Error('This invitation was already accepted.'), { status: 409 });
        }
        const appExists = await client.query(`select 1 from "${ownerDatabase(current.owner_id)}".applets where id=$1 limit 1`, [current.applet_id]);
        if (!appExists.rows.length) throw Object.assign(new Error('The app for this invitation is no longer available.'), { status: 404 });
        const updated = await client.query('update public.workspace_applet_invites set accepted_by=$1 where invite_id=$2 and accepted_by is null', [actor, current.invite_id]);
        if (updated.rowCount !== 1) throw Object.assign(new Error('This invitation was already accepted.'), { status: 409 });
        await client.query(`insert into public.workspace_applet_members(owner_id,applet_id,member_id,member_name,member_email,role,joined_at)
          values($1,$2,$3,$4,$5,$6,$7) on conflict(owner_id,applet_id,member_id) do nothing`, [current.owner_id, current.applet_id, actor, principal.name || null, principal.email, current.role, new Date().toISOString()]);
      });
      return { appletId: invite.applet_id, ownerDatabase: ownerDatabase(invite.owner_id), ownerIdentity: invite.owner_id, role: invite.role };
    },

    async info(appletId, principal) {
      const current = await member(appletId, principal);
      if (!current) return null;
      const [memberResult, inviteResult] = await Promise.all([
        pool.query('select member_id,member_name as name,member_email as email,role,joined_at as "joinedAt" from public.workspace_applet_members where applet_id=$1 and owner_id=$2 order by joined_at', [appletId, current.owner_identity]),
        current.role === 'owner'
          ? pool.query("select invite_id as id,email,role,expires_at as \"expiresAt\" from public.workspace_applet_invites where applet_id=$1 and owner_id=$2 and accepted_by is null and expires_at>now() order by created_at", [appletId, current.owner_identity])
          : Promise.resolve({ rows: [] }),
      ]);
      return {
        role: current.role,
        members: memberResult.rows.map(row => ({ id: row.member_id, name: row.name, email: row.email, role: row.role, joinedAt: row.joinedAt })),
        invites: inviteResult.rows,
      };
    },

    async appendMessage(appletId, principal, message) {
      const current = await member(appletId, principal);
      if (!current) throw Object.assign(new Error('This app is not shared with your account.'), { status: 404 });
      if (typeof message?.message_id !== 'string' || !message.message_id || typeof message.content !== 'string' || !message.content.trim() || message.content.trim().length > 4000) {
        throw Object.assign(new Error('Message content must contain 1 to 4,000 characters.'), { status: 400 });
      }
      const actor = requirePrincipal(principal), content = message.content.trim();
      return transaction(pool, async client => {
        await client.query(`insert into public.workspace_shared_applet_messages(owner_id,applet_id,message_id,author_id,author_name,content,created_at)
          values($1,$2,$3,$4,$5,$6,$7) on conflict(owner_id,applet_id,message_id) do nothing`, [current.owner_identity, appletId, message.message_id, actor, principal.name || principal.email || null, content, new Date().toISOString()]);
        const result = await client.query('select message_id,content,author_id,author_name,created_at from public.workspace_shared_applet_messages where owner_id=$1 and applet_id=$2 and message_id=$3', [current.owner_identity, appletId, message.message_id]);
        const row = result.rows[0];
        if (!row) throw new Error('Chat message could not be saved.');
        if (row.author_id !== actor || row.content !== content) throw Object.assign(new Error('This message ID was already used for different content.'), { status: 409 });
        return { message_id: row.message_id, role: 'user', content: row.content, author_id: row.author_id, author_name: row.author_name, created_at: row.created_at };
      });
    },

    async messages(appletId, principal) {
      const current = await member(appletId, principal);
      if (!current) return null;
      const { rows } = await pool.query(`select message_id,content,author_id,author_name,created_at from (
        select sequence,message_id,content,author_id,author_name,created_at from public.workspace_shared_applet_messages
        where applet_id=$1 and owner_id=$2 order by sequence desc limit 500
      ) recent order by sequence`, [appletId, current.owner_identity]);
      return rows.map(row => ({ ...row, role: 'user' }));
    },

    async revokeInvite(appletId, principal, inviteId) {
      const owner = ownerId(principal);
      if (!owner) return false;
      const { rowCount } = await pool.query(`delete from public.workspace_applet_invites i where i.applet_id=$1 and i.owner_id=$2 and i.invite_id=$3
        and i.accepted_by is null and exists(select 1 from public.workspace_applet_members m where m.owner_id=$2 and m.applet_id=$1 and m.member_id=$2 and m.role='owner')`, [appletId, owner, inviteId]);
      return rowCount === 1;
    },

    async removeMember(appletId, principal, memberId) {
      const owner = ownerId(principal);
      if (!owner || !/^[a-f0-9]{64}$/.test(memberId || '') || memberId === owner) return false;
      const { rowCount } = await pool.query(`delete from public.workspace_applet_members target where target.applet_id=$1 and target.owner_id=$2 and target.member_id=$3
        and exists(select 1 from public.workspace_applet_members m where m.owner_id=$2 and m.applet_id=$1 and m.member_id=$2 and m.role='owner')`, [appletId, owner, memberId]);
      return rowCount === 1 ? memberId : false;
    },

    async memberActorIds(appletId, principal) {
      const owner = ownerId(principal);
      if (!owner) return [];
      const { rows } = await pool.query("select member_id from public.workspace_applet_members where applet_id=$1 and owner_id=$2 and role!='owner'", [appletId, owner]);
      return rows.map(row => row.member_id);
    },

    async memberIdentity(appletId, principal, memberId) {
      const owner = ownerId(principal);
      if (!owner || !/^[a-f0-9]{64}$/.test(memberId || '')) return null;
      const { rows } = await pool.query("select member_id from public.workspace_applet_members where applet_id=$1 and owner_id=$2 and member_id=$3 and role!='owner'", [appletId, owner, memberId]);
      return rows[0]?.member_id || null;
    },

    async deleteApp(appletId, principal) {
      const owner = ownerId(principal);
      if (!owner) return [];
      return transaction(pool, async client => {
        const { rows } = await client.query("select member_id from public.workspace_applet_members where applet_id=$1 and owner_id=$2 and role!='owner'", [appletId, owner]);
        const allowed = await client.query("select 1 from public.workspace_applet_members where applet_id=$1 and owner_id=$2 and member_id=$2 and role='owner'", [appletId, owner]);
        if (!allowed.rowCount) return [];
        await client.query('delete from public.workspace_shared_applets where applet_id=$1 and owner_id=$2', [appletId, owner]);
        return rows.map(row => row.member_id);
      });
    },

    close() {},
  });
}
