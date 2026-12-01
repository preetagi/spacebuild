const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const BUILD_LEASE_MS = 6 * 60 * 1000;
const MAX_CHECKPOINT_BYTES = 16 * 1024 * 1024;
const BUILD_ID = /^build_[a-f0-9]{32}$/;
const LEASE_OWNER = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function safeState(state) {
  const value = structuredClone(state || {});
  if (value.input && typeof value.input === 'object') {
    value.input.memoryContext = [];
    value.input.taskContext = null;
    delete value.input.prompt;
  }
  return value;
}

function scopeValues(scope) {
  if (typeof scope?.owner_id !== 'string' || !/^[a-f0-9]{64}$/.test(scope.owner_id)
    || typeof scope?.actor_id !== 'string' || !scope.actor_id
    || typeof scope?.tenant_id !== 'string' || !scope.tenant_id) {
    throw Object.assign(new Error('Your private build scope is unavailable.'), { status: 500, code: 'BUILD_SCOPE_UNAVAILABLE' });
  }
  return [scope.owner_id, scope.actor_id, scope.tenant_id];
}

function leaseValue(leaseOwner) {
  if (typeof leaseOwner !== 'string' || !LEASE_OWNER.test(leaseOwner)) throw new TypeError('App build lease owner must be a server-generated UUID.');
  return leaseOwner;
}

export function createPostgresAppBuildStore(pool) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('Postgres app build store requires a pg pool.');
  return Object.freeze({
    async create({ id, scope, prompt, state }) {
      if (!BUILD_ID.test(id || '')) throw new TypeError('App build id is invalid.');
      const [ownerId, actorId, tenantId] = scopeValues(scope), timestamp = Date.now();
      await pool.query('delete from public.workspace_app_build_runs where owner_id=$1 and expires_at <= $2', [ownerId, timestamp]);
      await pool.query("insert into public.workspace_app_build_runs(owner_id,id,actor_id,tenant_id,prompt,state_json,status,created_at,updated_at,expires_at) values($1,$2,$3,$4,$5,$6,'building',$7,$7,$8)", [ownerId,id,actorId,tenantId,String(prompt || ''),JSON.stringify(safeState(state)),timestamp,timestamp + RETENTION_MS]);
      return id;
    },

    async get(id, scope) {
      if (!BUILD_ID.test(id || '')) return null;
      const [ownerId, actorId, tenantId] = scopeValues(scope);
      const result = await pool.query('select id,prompt,state_json,status,error_text,created_at,updated_at,expires_at from public.workspace_app_build_runs where owner_id=$1 and id=$2 and actor_id=$3 and tenant_id=$4', [ownerId,id,actorId,tenantId]);
      const row = result.rows[0];
      if (!row) return null;
      if (Number(row.expires_at) <= Date.now()) {
        await pool.query('delete from public.workspace_app_build_runs where owner_id=$1 and id=$2 and actor_id=$3 and tenant_id=$4', [ownerId,id,actorId,tenantId]);
        return null;
      }
      let state;
      try { state = JSON.parse(row.state_json); } catch { return null; }
      if (state.input && typeof state.input === 'object') state.input.prompt = row.prompt;
      return { id: row.id, prompt: row.prompt, state, status: row.status, error: row.error_text || null,
        createdAt: new Date(Number(row.created_at)).toISOString(), updatedAt: new Date(Number(row.updated_at)).toISOString(), expiresAt: new Date(Number(row.expires_at)).toISOString() };
    },

    async latest(scope) {
      const [ownerId, actorId, tenantId] = scopeValues(scope);
      const result = await pool.query("select id,status,updated_at from public.workspace_app_build_runs where owner_id=$1 and actor_id=$2 and tenant_id=$3 and status in ('building','repairing','needs_input','paused') and expires_at>$4 order by updated_at desc limit 1", [ownerId,actorId,tenantId,Date.now()]);
      const row = result.rows[0];
      return row ? { id: row.id, status: row.status, updatedAt: new Date(Number(row.updated_at)).toISOString() } : null;
    },

    async claim({ id, scope, leaseOwner, leaseMs = BUILD_LEASE_MS }) {
      if (!BUILD_ID.test(id || '')) throw new TypeError('App build id is invalid.');
      leaseValue(leaseOwner);
      if (!Number.isSafeInteger(leaseMs) || leaseMs < 30_000 || leaseMs > 10 * 60_000) throw new TypeError('App build lease duration is invalid.');
      const [ownerId, actorId, tenantId] = scopeValues(scope), timestamp = Date.now(), expiresAt = timestamp + leaseMs;
      const result = await pool.query(
        "update public.workspace_app_build_runs set lease_owner=$1::uuid,lease_expires_at=$2 "
        + "where owner_id=$3 and id=$4 and actor_id=$5 and tenant_id=$6 and expires_at>$7 "
        + "and status in ('building','repairing','needs_input','paused') "
        + "and (lease_owner=$1::uuid or lease_expires_at is null or lease_expires_at<=$7) returning lease_expires_at",
        [leaseOwner,expiresAt,ownerId,id,actorId,tenantId,timestamp],
      );
      if (result.rowCount !== 1) throw Object.assign(new Error('This app build is already running in another request. Wait for it to finish before resuming.'), { status: 409, code: 'BUILD_ALREADY_RUNNING' });
      return { leaseOwner, expiresAt: new Date(Number(result.rows?.[0]?.lease_expires_at ?? expiresAt)).toISOString() };
    },

    async list(scope, { limit = 50, offset = 0 } = {}) {
      const [ownerId, actorId, tenantId] = scopeValues(scope);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) throw Object.assign(new Error('Invalid app gallery page.'), { status: 400 });
      const result = await pool.query("select id,status,updated_at,expires_at,state_json::jsonb #>> '{blueprint,name}' as name,state_json::jsonb #>> '{blueprint,summary}' as summary,jsonb_array_length(coalesce(state_json::jsonb #> '{blueprint,screens}','[]'::jsonb)) as screen_count,state_json::jsonb #>> '{blueprint,appIcon}' as app_icon,state_json::jsonb #>> '{blueprint,theme}' as theme from public.workspace_app_build_runs where owner_id=$1 and actor_id=$2 and tenant_id=$3 and expires_at>$4 order by updated_at desc,id limit $5 offset $6", [ownerId,actorId,tenantId,Date.now(),limit + 1,offset]);
      const rows = result.rows;
      return { drafts: rows.slice(0, limit).map(row => ({ id: row.id, name: row.name || 'Your app', summary: row.summary || '', status: row.status, screenCount: Number(row.screen_count) || 0, appIcon: row.app_icon || 'dashboard', theme: row.theme || 'midnight', updatedAt: new Date(Number(row.updated_at)).toISOString(), expiresAt: new Date(Number(row.expires_at)).toISOString() })), hasMore: rows.length > limit, nextOffset: offset + Math.min(rows.length, limit) };
    },

    async checkpoint({ id, scope, state, status = 'building', error = null, leaseOwner }) {
      if (!BUILD_ID.test(id || '')) throw new TypeError('App build id is invalid.');
      if (!['building', 'repairing', 'needs_input', 'paused', 'ready'].includes(status)) throw new TypeError('App build status is invalid.');
      leaseValue(leaseOwner);
      const [ownerId, actorId, tenantId] = scopeValues(scope), stateJson = JSON.stringify(safeState(state));
      if (Buffer.byteLength(stateJson) > MAX_CHECKPOINT_BYTES) throw Object.assign(new Error('This app draft is too large to save its recovery point.'), { status: 413, code: 'BUILD_CHECKPOINT_LIMIT' });
      const timestamp = Date.now();
      const result = await pool.query(
        "update public.workspace_app_build_runs set state_json=case when state_json::jsonb ? 'nebulaReply' then ($1::jsonb || jsonb_build_object('nebulaReply',state_json::jsonb->'nebulaReply'))::text else $1 end,status=$2,error_text=$3,updated_at=$4,expires_at=$5,lease_expires_at=$6 "
        + 'where owner_id=$7 and id=$8 and actor_id=$9 and tenant_id=$10 and lease_owner=$11::uuid and lease_expires_at>$4',
        [stateJson,status,error ? String(error).slice(0,2000) : null,timestamp,timestamp+RETENTION_MS,timestamp+BUILD_LEASE_MS,ownerId,id,actorId,tenantId,leaseOwner],
      );
      if (result.rowCount !== 1) throw Object.assign(new Error('This app build lease was lost. Resume after the active request finishes.'), { status: 409, code: 'BUILD_LEASE_LOST' });
    },

    async updatePrompt(id, scope, prompt, state) {
      if (!BUILD_ID.test(id || '')) throw new TypeError('App build id is invalid.');
      const [ownerId, actorId, tenantId] = scopeValues(scope), timestamp = Date.now(), stateJson = JSON.stringify(safeState(state));
      if (Buffer.byteLength(stateJson) > MAX_CHECKPOINT_BYTES) throw Object.assign(new Error('This app draft is too large to save its recovery point.'), { status: 413, code: 'BUILD_CHECKPOINT_LIMIT' });
      const result = await pool.query("update public.workspace_app_build_runs set prompt=$1,state_json=case when state_json::jsonb ? 'nebulaReply' then ($2::jsonb || jsonb_build_object('nebulaReply',state_json::jsonb->'nebulaReply'))::text else $2 end,status='building',error_text=null,updated_at=$3,expires_at=$4 where owner_id=$5 and id=$6 and actor_id=$7 and tenant_id=$8 and status='needs_input'", [String(prompt || ''),stateJson,timestamp,timestamp+RETENTION_MS,ownerId,id,actorId,tenantId]);
      return result.rowCount === 1;
    },

    async saveNebulaReply(id, scope, reply) {
      if (!BUILD_ID.test(id || '')) throw new TypeError('App build id is invalid.');
      if (typeof reply !== 'string' || !reply.trim() || reply.length > 4_000) throw Object.assign(new Error('Nebula reply must contain 1 to 4,000 characters.'), { status: 400, code: 'INVALID_NEBULA_REPLY' });
      const [ownerId, actorId, tenantId] = scopeValues(scope), timestamp = Date.now();
      const update = await pool.query("update public.workspace_app_build_runs set state_json=jsonb_set(state_json::jsonb,'{nebulaReply}',to_jsonb($1::text),true),updated_at=$2,expires_at=$3 where owner_id=$4 and id=$5 and actor_id=$6 and tenant_id=$7 and expires_at>$2 and not (state_json::jsonb ? 'nebulaReply')", [reply.trim(),timestamp,timestamp+RETENTION_MS,ownerId,id,actorId,tenantId]);
      const result = await pool.query('select state_json::jsonb->>\'nebulaReply\' as nebula_reply from public.workspace_app_build_runs where owner_id=$1 and id=$2 and actor_id=$3 and tenant_id=$4 and expires_at>$5', [ownerId,id,actorId,tenantId,timestamp]);
      const savedReply = result.rows[0]?.nebula_reply;
      return typeof savedReply === 'string' ? { saved: update.rowCount === 1, reply: savedReply } : null;
    },

    async release({ id, scope, leaseOwner }) {
      if (!BUILD_ID.test(id || '')) return false;
      leaseValue(leaseOwner);
      const [ownerId, actorId, tenantId] = scopeValues(scope);
      const result = await pool.query(
        'update public.workspace_app_build_runs set lease_owner=null,lease_expires_at=null where owner_id=$1 and id=$2 and actor_id=$3 and tenant_id=$4 and lease_owner=$5::uuid',
        [ownerId,id,actorId,tenantId,leaseOwner],
      );
      return result.rowCount === 1;
    },

    async delete(id, scope) {
      if (!BUILD_ID.test(id || '')) return false;
      const [ownerId, actorId, tenantId] = scopeValues(scope);
      const result = await pool.query('delete from public.workspace_app_build_runs where owner_id=$1 and id=$2 and actor_id=$3 and tenant_id=$4', [ownerId,id,actorId,tenantId]);
      return result.rowCount === 1;
    },
  });
}
