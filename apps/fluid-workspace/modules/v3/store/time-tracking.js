import {
  CONTRIBUTOR_ROLES,
  V3StoreError,
  clone,
  normalizeActor,
  nowIso,
  shortId,
} from './shared.js';

function computeElapsedSeconds(startedAtUtc, stoppedAtUtc) {
  const startMs = Date.parse(startedAtUtc);
  const stopMs = Date.parse(stoppedAtUtc);
  if (!Number.isFinite(startMs) || !Number.isFinite(stopMs)) return 0;
  return Math.max(0, Math.round((stopMs - startMs) / 1000));
}

export function createMemoryTimeTrackingDomain(ctx) {
  const sessionsBySpace = new Map();

  function getSessions(spaceId) {
    if (!sessionsBySpace.has(spaceId)) sessionsBySpace.set(spaceId, new Map());
    return sessionsBySpace.get(spaceId);
  }

  return {
    async listTimeSessions(rawActor, spaceId, { recordId = null, limit = 50 } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      ctx.requireMembership(space, actor);
      const all = [...getSessions(spaceId).values()]
        .filter((s) => (!recordId || s.recordId === recordId))
        .sort((a, b) => (a.startedAtUtc < b.startedAtUtc ? 1 : -1))
        .slice(0, Math.min(Math.max(1, Number(limit) || 50), 100));
      const activeSession = all.find((s) => s.actorUserId === actor.id && s.status === 'active') || null;
      return { sessions: clone(all), activeSession: clone(activeSession) };
    },

    async startTimeSession(rawActor, spaceId, { entityId = 'ent_sessions', recordId = null, idempotencyKey = null, nowUtcOverride = null } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      if (!CONTRIBUTOR_ROLES.has(member.role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot start time sessions.');
      }

      const sessions = getSessions(spaceId);
      if (idempotencyKey) {
        for (const existing of sessions.values()) {
          if (existing.startIdempotencyKey === idempotencyKey) {
            return { session: clone(existing), deduplicated: true };
          }
        }
      }

      // Enforce single active timer per actor per Space
      for (const existing of sessions.values()) {
        if (existing.actorUserId === actor.id && existing.status === 'active') {
          throw new V3StoreError(409, 'ACTIVE_TIMER_EXISTS', 'You already have an active timer running in this Space.', {
            activeSessionId: existing.id,
          });
        }
      }

      const startedAtUtc = nowUtcOverride ? new Date(nowUtcOverride).toISOString() : nowIso();
      const session = {
        id: shortId('tms'),
        spaceId,
        entityId: String(entityId || 'ent_sessions'),
        recordId: recordId || null,
        actorUserId: actor.id,
        status: 'active',
        startedAtUtc,
        stoppedAtUtc: null,
        elapsedSeconds: 0,
        startIdempotencyKey: idempotencyKey || null,
        stopIdempotencyKey: null,
        correctionSeconds: null,
        correctionNote: null,
        correctedBy: null,
        version: 1,
        updatedAt: startedAtUtc,
      };
      sessions.set(session.id, session);
      ctx.writeAudit(spaceId, actor.id, 'timer.started', 'time_session', session.id, { recordId });
      return { session: clone(session), deduplicated: false };
    },

    async stopTimeSession(rawActor, spaceId, sessionId, { idempotencyKey = null, nowUtcOverride = null } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      if (!CONTRIBUTOR_ROLES.has(member.role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot stop time sessions.');
      }
      const sessions = getSessions(spaceId);
      const session = sessions.get(sessionId);
      if (!session) throw new V3StoreError(404, 'TIME_SESSION_NOT_FOUND', 'Time session not found.');
      if (session.actorUserId !== actor.id && member.role !== 'owner') {
        throw new V3StoreError(403, 'FORBIDDEN', 'You can only stop your own timer.');
      }
      if (session.status === 'stopped') {
        if (idempotencyKey && session.stopIdempotencyKey === idempotencyKey) {
          return { session: clone(session), deduplicated: true };
        }
        return { session: clone(session), deduplicated: true };
      }

      const stoppedAtUtc = nowUtcOverride ? new Date(nowUtcOverride).toISOString() : nowIso();
      session.status = 'stopped';
      session.stoppedAtUtc = stoppedAtUtc;
      session.elapsedSeconds = computeElapsedSeconds(session.startedAtUtc, stoppedAtUtc);
      session.stopIdempotencyKey = idempotencyKey || null;
      session.version += 1;
      session.updatedAt = stoppedAtUtc;
      ctx.writeAudit(spaceId, actor.id, 'timer.stopped', 'time_session', session.id, {
        elapsedSeconds: session.elapsedSeconds,
      });
      return { session: clone(session), deduplicated: false };
    },

    async correctTimeSession(rawActor, spaceId, sessionId, { correctionSeconds, correctionNote = '', expectedVersion = null } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      if (!CONTRIBUTOR_ROLES.has(member.role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot correct time sessions.');
      }
      const session = getSessions(spaceId).get(sessionId);
      if (!session) throw new V3StoreError(404, 'TIME_SESSION_NOT_FOUND', 'Time session not found.');
      if (session.status !== 'stopped') {
        throw new V3StoreError(400, 'TIMER_STILL_ACTIVE', 'Stop the active timer before applying a manual correction.');
      }
      if (expectedVersion !== null && expectedVersion !== undefined && Number(expectedVersion) !== session.version) {
        throw new V3StoreError(409, 'TIME_SESSION_CONFLICT', 'Time session version mismatch.');
      }
      const secs = Number(correctionSeconds);
      if (!Number.isFinite(secs) || secs < 0 || secs > 86400 * 7) {
        throw new V3StoreError(400, 'INVALID_DURATION', 'Correction seconds must be between 0 and 604800.');
      }

      session.correctionSeconds = Math.round(secs);
      session.elapsedSeconds = Math.round(secs);
      session.correctionNote = String(correctionNote || '').trim().slice(0, 500);
      session.correctedBy = actor.id;
      session.version += 1;
      session.updatedAt = nowIso();
      ctx.writeAudit(spaceId, actor.id, 'timer.corrected', 'time_session', session.id, {
        correctionSeconds: session.correctionSeconds,
        correctionNote: session.correctionNote,
      });
      return { session: clone(session) };
    },
  };
}

export function createPostgresTimeTrackingDomain(ctx) {
  function mapSession(r) {
    return {
      id: r.id,
      spaceId: r.space_id,
      entityId: r.entity_id,
      recordId: r.record_id,
      actorUserId: r.actor_user_id,
      status: r.status,
      startedAtUtc: r.started_at_utc instanceof Date ? r.started_at_utc.toISOString() : r.started_at_utc,
      stoppedAtUtc: r.stopped_at_utc instanceof Date ? r.stopped_at_utc.toISOString() : r.stopped_at_utc,
      elapsedSeconds: Number(r.elapsed_seconds || 0),
      startIdempotencyKey: r.start_idempotency_key,
      stopIdempotencyKey: r.stop_idempotency_key,
      correctionSeconds: r.correction_seconds === null ? null : Number(r.correction_seconds),
      correctionNote: r.correction_note,
      correctedBy: r.corrected_by,
      version: Number(r.version || 1),
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : r.updated_at,
    };
  }

  return {
    async listTimeSessions(rawActor, spaceId, { recordId = null, limit = 50 } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      await ctx.loadSpaceWithRole(actor, spaceId);
      const cap = Math.min(Math.max(1, Number(limit) || 50), 100);
      const params = [spaceId];
      let where = 'space_id = $1';
      if (recordId) {
        params.push(recordId);
        where += ` AND record_id = $${params.length}`;
      }
      params.push(cap);
      const { rows } = await ctx.pool.query(
        `SELECT * FROM public.space_time_sessions WHERE ${where} ORDER BY started_at_utc DESC LIMIT $${params.length}`,
        params
      );
      const sessions = rows.map(mapSession);
      const activeSession = sessions.find((s) => s.actorUserId === actor.uuid && s.status === 'active') || null;
      return { sessions, activeSession };
    },

    async startTimeSession(rawActor, spaceId, { entityId = 'ent_sessions', recordId = null, idempotencyKey = null, nowUtcOverride = null } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      if (!CONTRIBUTOR_ROLES.has(spaceRow.member_role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot start time sessions.');
      }

      if (idempotencyKey) {
        const existing = await ctx.pool.query(
          `SELECT * FROM public.space_time_sessions WHERE space_id = $1 AND start_idempotency_key = $2`,
          [spaceId, idempotencyKey]
        );
        if (existing.rows.length) {
          return { session: mapSession(existing.rows[0]), deduplicated: true };
        }
      }

      const active = await ctx.pool.query(
        `SELECT id FROM public.space_time_sessions WHERE space_id = $1 AND actor_user_id = $2::uuid AND status = 'active' LIMIT 1`,
        [spaceId, actor.uuid]
      );
      if (active.rows.length) {
        throw new V3StoreError(409, 'ACTIVE_TIMER_EXISTS', 'You already have an active timer running in this Space.', {
          activeSessionId: active.rows[0].id,
        });
      }

      const startedAtUtc = nowUtcOverride ? new Date(nowUtcOverride).toISOString() : nowIso();
      const { rows } = await ctx.pool.query(
        `INSERT INTO public.space_time_sessions
           (id, tenant_id, space_id, entity_id, record_id, actor_user_id, status, started_at_utc, elapsed_seconds, start_idempotency_key, version, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6::uuid, 'active', $7::timestamptz, 0, $8, 1, $7::timestamptz)
         RETURNING *`,
        [shortId('tms'), spaceRow.tenant_id, spaceId, String(entityId || 'ent_sessions'), recordId || null, actor.uuid, startedAtUtc, idempotencyKey || null]
      );
      return { session: mapSession(rows[0]), deduplicated: false };
    },

    async stopTimeSession(rawActor, spaceId, sessionId, { idempotencyKey = null, nowUtcOverride = null } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      if (!CONTRIBUTOR_ROLES.has(spaceRow.member_role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot stop time sessions.');
      }

      const existingRes = await ctx.pool.query(
        `SELECT * FROM public.space_time_sessions WHERE space_id = $1 AND id = $2`,
        [spaceId, sessionId]
      );
      if (!existingRes.rows.length) throw new V3StoreError(404, 'TIME_SESSION_NOT_FOUND', 'Time session not found.');
      const cur = mapSession(existingRes.rows[0]);
      if (cur.actorUserId !== actor.uuid && spaceRow.member_role !== 'owner') {
        throw new V3StoreError(403, 'FORBIDDEN', 'You can only stop your own timer.');
      }
      if (cur.status === 'stopped') {
        return { session: cur, deduplicated: true };
      }

      const stoppedAtUtc = nowUtcOverride ? new Date(nowUtcOverride).toISOString() : nowIso();
      const elapsedSeconds = computeElapsedSeconds(cur.startedAtUtc, stoppedAtUtc);
      const { rows } = await ctx.pool.query(
        `UPDATE public.space_time_sessions
         SET status = 'stopped', stopped_at_utc = $3::timestamptz, elapsed_seconds = $4,
             stop_idempotency_key = $5, version = version + 1, updated_at = $3::timestamptz
         WHERE space_id = $1 AND id = $2 AND status = 'active'
         RETURNING *`,
        [spaceId, sessionId, stoppedAtUtc, elapsedSeconds, idempotencyKey || null]
      );
      if (!rows.length) {
        const refetched = await ctx.pool.query(`SELECT * FROM public.space_time_sessions WHERE space_id = $1 AND id = $2`, [spaceId, sessionId]);
        return { session: mapSession(refetched.rows[0]), deduplicated: true };
      }
      return { session: mapSession(rows[0]), deduplicated: false };
    },

    async correctTimeSession(rawActor, spaceId, sessionId, { correctionSeconds, correctionNote = '', expectedVersion = null } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      if (!CONTRIBUTOR_ROLES.has(spaceRow.member_role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot correct time sessions.');
      }
      const existingRes = await ctx.pool.query(
        `SELECT * FROM public.space_time_sessions WHERE space_id = $1 AND id = $2`,
        [spaceId, sessionId]
      );
      if (!existingRes.rows.length) throw new V3StoreError(404, 'TIME_SESSION_NOT_FOUND', 'Time session not found.');
      const cur = mapSession(existingRes.rows[0]);
      if (cur.status !== 'stopped') {
        throw new V3StoreError(400, 'TIMER_STILL_ACTIVE', 'Stop the active timer before applying a manual correction.');
      }
      if (expectedVersion !== null && expectedVersion !== undefined && Number(expectedVersion) !== cur.version) {
        throw new V3StoreError(409, 'TIME_SESSION_CONFLICT', 'Time session version mismatch.');
      }
      const secs = Number(correctionSeconds);
      if (!Number.isFinite(secs) || secs < 0 || secs > 86400 * 7) {
        throw new V3StoreError(400, 'INVALID_DURATION', 'Correction seconds must be between 0 and 604800.');
      }

      const rounded = Math.round(secs);
      const note = String(correctionNote || '').trim().slice(0, 500);
      const { rows } = await ctx.pool.query(
        `UPDATE public.space_time_sessions
         SET correction_seconds = $3, elapsed_seconds = $3, correction_note = $4,
             corrected_by = $5::uuid, version = version + 1, updated_at = now()
         WHERE space_id = $1 AND id = $2 AND version = $6
         RETURNING *`,
        [spaceId, sessionId, rounded, note, actor.uuid, cur.version]
      );
      if (!rows.length) throw new V3StoreError(409, 'TIME_SESSION_CONFLICT', 'Concurrent update detected.');
      return { session: mapSession(rows[0]) };
    },
  };
}
