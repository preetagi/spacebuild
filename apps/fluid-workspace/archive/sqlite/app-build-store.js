const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CHECKPOINT_BYTES = 16 * 1024 * 1024;
const BUILD_ID = /^build_[a-f0-9]{32}$/;

function safeState(state) {
  const value = structuredClone(state || {});
  if (value.input && typeof value.input === 'object') {
    value.input.memoryContext = [];
    value.input.taskContext = null;
    delete value.input.prompt;
  }
  return value;
}

export function createAppBuildStore(database) {
  if (!database || typeof database.prepare !== 'function') throw new TypeError('App build store requires a SQLite database.');

  function scopeValues(scope) {
    if (typeof scope?.actor_id !== 'string' || !scope.actor_id || typeof scope?.tenant_id !== 'string' || !scope.tenant_id) {
      throw Object.assign(new Error('Your private build scope is unavailable.'), { status: 500, code: 'BUILD_SCOPE_UNAVAILABLE' });
    }
    return [scope.actor_id, scope.tenant_id];
  }

  return Object.freeze({
    create({ id, scope, prompt, state }) {
      if (!BUILD_ID.test(id || '')) throw new TypeError('App build id is invalid.');
      const [actorId, tenantId] = scopeValues(scope);
      const timestamp = Date.now();
      database.prepare("DELETE FROM app_build_runs WHERE expires_at <= ?").run(timestamp);
      database.prepare(
        "INSERT INTO app_build_runs(id,actor_id,tenant_id,prompt,state_json,status,created_at,updated_at,expires_at) "
        + "VALUES(?,?,?,?,?,'building',?,?,?)",
      ).run(id, actorId, tenantId, String(prompt || ''), JSON.stringify(safeState(state)), timestamp, timestamp, timestamp + RETENTION_MS);
      return id;
    },

    get(id, scope) {
      if (!BUILD_ID.test(id || '')) return null;
      const [actorId, tenantId] = scopeValues(scope);
      const row = database.prepare(
        "SELECT id,prompt,state_json,status,error_text,created_at,updated_at,expires_at "
        + "FROM app_build_runs WHERE id=? AND actor_id=? AND tenant_id=?",
      ).get(id, actorId, tenantId);
      if (!row) return null;
      if (row.expires_at <= Date.now()) {
        database.prepare("DELETE FROM app_build_runs WHERE id=? AND actor_id=? AND tenant_id=?").run(id, actorId, tenantId);
        return null;
      }
      let state;
      try { state = JSON.parse(row.state_json); } catch { return null; }
      if (state.input && typeof state.input === 'object') state.input.prompt = row.prompt;
      return {
        id: row.id,
        prompt: row.prompt,
        state,
        status: row.status,
        error: row.error_text || null,
        createdAt: new Date(row.created_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString(),
        expiresAt: new Date(row.expires_at).toISOString(),
      };
    },

    latest(scope) {
      const [actorId, tenantId] = scopeValues(scope);
      const row = database.prepare(
        "SELECT id,status,updated_at FROM app_build_runs WHERE actor_id=? AND tenant_id=? "
        + "AND status IN ('building','repairing','needs_input','paused') AND expires_at>? ORDER BY updated_at DESC LIMIT 1",
      ).get(actorId, tenantId, Date.now());
      return row ? { id: row.id, status: row.status, updatedAt: new Date(row.updated_at).toISOString() } : null;
    },

    list(scope, { limit = 50, offset = 0 } = {}) {
      const [actorId, tenantId] = scopeValues(scope);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) throw Object.assign(new Error('Invalid app gallery page.'), { status: 400 });
      const rows = database.prepare(
        "SELECT id,status,updated_at,expires_at,json_extract(state_json,'$.blueprint.name') AS name,"
        + "json_extract(state_json,'$.blueprint.summary') AS summary,json_array_length(state_json,'$.blueprint.screens') AS screen_count,"
        + "json_extract(state_json,'$.blueprint.appIcon') AS app_icon,json_extract(state_json,'$.blueprint.theme') AS theme "
        + "FROM app_build_runs WHERE actor_id=? AND tenant_id=? AND expires_at>? "
        + "ORDER BY updated_at DESC,id LIMIT ? OFFSET ?",
      ).all(actorId, tenantId, Date.now(), limit + 1, offset);
      return {
        drafts: rows.slice(0, limit).map((row) => ({ id: row.id, name: row.name || 'Your app', summary: row.summary || '', status: row.status, screenCount: row.screen_count || 0, appIcon: row.app_icon || 'dashboard', theme: row.theme || 'midnight', updatedAt: new Date(row.updated_at).toISOString(), expiresAt: new Date(row.expires_at).toISOString() })),
        hasMore: rows.length > limit,
        nextOffset: offset + Math.min(rows.length, limit),
      };
    },

    checkpoint({ id, scope, state, status = 'building', error = null }) {
      if (!BUILD_ID.test(id || '')) throw new TypeError('App build id is invalid.');
      if (!['building', 'repairing', 'needs_input', 'paused', 'ready'].includes(status)) throw new TypeError('App build status is invalid.');
      const [actorId, tenantId] = scopeValues(scope);
      const stateJson = JSON.stringify(safeState(state));
      if (Buffer.byteLength(stateJson) > MAX_CHECKPOINT_BYTES) {
        throw Object.assign(new Error('This app draft is too large to save its recovery point.'), { status: 413, code: 'BUILD_CHECKPOINT_LIMIT' });
      }
      const timestamp = Date.now();
      const result = database.prepare(
        "UPDATE app_build_runs SET state_json=json_set(?, '$.nebulaReply', COALESCE(json_extract(state_json,'$.nebulaReply'),json_extract(?,'$.nebulaReply'))),status=?,error_text=?,updated_at=?,expires_at=? "
        + "WHERE id=? AND actor_id=? AND tenant_id=?",
      ).run(stateJson, stateJson, status, error ? String(error).slice(0, 2000) : null, timestamp, timestamp + RETENTION_MS, id, actorId, tenantId);
      if (result.changes !== 1) {
        throw Object.assign(new Error('The app build recovery point is unavailable. Start a new app.'), { status: 404, code: 'BUILD_NOT_FOUND' });
      }
    },

    updatePrompt(id, scope, prompt, state) {
      if (!BUILD_ID.test(id || '')) throw new TypeError('App build id is invalid.');
      const [actorId, tenantId] = scopeValues(scope);
      const timestamp = Date.now();
      const stateJson = JSON.stringify(safeState(state));
      const result = database.prepare("UPDATE app_build_runs SET prompt=?,state_json=json_set(?, '$.nebulaReply', COALESCE(json_extract(state_json,'$.nebulaReply'),json_extract(?,'$.nebulaReply'))),status='building',error_text=NULL,updated_at=?,expires_at=? WHERE id=? AND actor_id=? AND tenant_id=? AND status='needs_input'")
        .run(String(prompt || ''), stateJson, stateJson, timestamp, timestamp + RETENTION_MS, id, actorId, tenantId);
      return result.changes === 1;
    },

    saveNebulaReply(id, scope, reply) {
      if (!BUILD_ID.test(id || '')) throw new TypeError('App build id is invalid.');
      if (typeof reply !== 'string' || !reply.trim() || reply.length > 4_000) throw Object.assign(new Error('Nebula reply must contain 1 to 4,000 characters.'), { status: 400, code: 'INVALID_NEBULA_REPLY' });
      const [actorId, tenantId] = scopeValues(scope);
      const timestamp = Date.now();
      const saved = database.prepare("UPDATE app_build_runs SET state_json=json_set(state_json,'$.nebulaReply',?),updated_at=?,expires_at=? WHERE id=? AND actor_id=? AND tenant_id=? AND expires_at>? AND json_extract(state_json,'$.nebulaReply') IS NULL")
        .run(reply.trim(), timestamp, timestamp + RETENTION_MS, id, actorId, tenantId, timestamp);
      const row = database.prepare('SELECT state_json FROM app_build_runs WHERE id=? AND actor_id=? AND tenant_id=? AND expires_at>?').get(id, actorId, tenantId, timestamp);
      if (!row) return null;
      let state;
      try { state = JSON.parse(row.state_json); } catch { return null; }
      return { saved: saved.changes === 1, reply: typeof state.nebulaReply === 'string' ? state.nebulaReply : null };
    },

    delete(id, scope) {
      if (!BUILD_ID.test(id || '')) return false;
      const [actorId, tenantId] = scopeValues(scope);
      return database.prepare("DELETE FROM app_build_runs WHERE id=? AND actor_id=? AND tenant_id=?").run(id, actorId, tenantId).changes === 1;
    },
  });
}
