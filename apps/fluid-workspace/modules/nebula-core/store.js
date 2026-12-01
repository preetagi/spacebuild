import { V3StoreError, nowIso, shortId } from '../v3/store/shared.js';
import { normalizeUserUuid } from '../v3/ephemeral-store.js';
import {
  computeUsageCost,
  hashCanonicalPayload,
  TERMINAL_REQUEST_STATES,
} from './contracts.js';

function actorUuid(actor) {
  const raw = typeof actor === 'string' ? actor : actor?.id;
  if (!raw) throw new V3StoreError(401, 'UNAUTHORIZED', 'Authentication is required.');
  return normalizeUserUuid(raw);
}

function tenantIdFor(actor, fallback = 'tnt_default') {
  if (actor && typeof actor === 'object' && actor.tenantId) return String(actor.tenantId);
  return fallback;
}

function toIso(val) {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

/**
 * Dual-mode Personal Nebula Assistant Store (Google Cloud SQL PostgreSQL + In-Memory parity).
 * Implements T2, T3, T4, T5, T8, T10, T17, T18, T19, T21 persistence guarantees:
 * - Atomic request + initial event + job creation in one transaction
 * - (actor_user_id, client_request_key) idempotency with payload-mismatch 409 rejection
 * - Per-request monotonic event sequences for cursor reconnect (afterSeq)
 * - Atomic job leasing with lease_generation fencing & bounded retry backoff
 * - Dual-grant access control (owner_share_enabled AND recipient_assistant_enabled) + provenance revocation
 * - Cryptographically bound, single-use, expiring T10 host confirmations
 * - User-enabled routines deduplicated by (routine_id, scheduled_for_utc)
 * - Shared parent-attributed usage & efficiency ledger
 */
export function createNebulaCoreStore({ pool = null } = {}) {
  const usePg = Boolean(pool && typeof pool.query === 'function');

  // In-memory parity maps (used in unit tests when pool is null)
  const mem = {
    requests: new Map(),
    requestByActorKey: new Map(),
    jobs: new Map(),
    jobByDedup: new Map(),
    eventsByReq: new Map(),
    grants: new Map(), // `${spaceId}:${recipientUuid}` -> grant
    context: new Map(), // contextId -> row
    confirmations: new Map(),
    routines: new Map(),
    routineRuns: new Map(), // `${routineId}:${scheduledIso}` -> run
    usage: [],
  };

  async function ensureTenantPg(client, tenantId, ownerUuid) {
    await client.query(
      `INSERT INTO tenants (id, kind, name, owner_user_id)
       VALUES ($1, 'personal', 'Personal Workspace', $2)
       ON CONFLICT (id) DO NOTHING`,
      [tenantId, ownerUuid],
    );
  }

  function formatRequest(row) {
    if (!row) return null;
    return {
      id: row.id,
      tenantId: row.tenant_id ?? row.tenantId,
      actorUserId: row.actor_user_id ?? row.actorUserId,
      clientRequestKey: row.client_request_key ?? row.clientRequestKey,
      payloadHash: row.payload_hash ?? row.payloadHash,
      spaceId: row.space_id ?? row.spaceId ?? null,
      baseRevisionId: row.base_revision_id ?? row.baseRevisionId ?? null,
      committedRevisionId: row.committed_revision_id ?? row.committedRevisionId ?? null,
      intent: row.intent,
      status: row.status,
      promptText: row.prompt_text ?? row.promptText,
      result: row.result_json ?? row.result ?? null,
      error: row.error_json ?? row.error ?? null,
      cancelRequestedAt: toIso(row.cancel_requested_at ?? row.cancelRequestedAt),
      acknowledgedAt: toIso(row.acknowledged_at ?? row.acknowledgedAt),
      completedAt: toIso(row.completed_at ?? row.completedAt),
      createdAt: toIso(row.created_at ?? row.createdAt),
      updatedAt: toIso(row.updated_at ?? row.updatedAt),
    };
  }

  function formatJob(row) {
    if (!row) return null;
    return {
      id: row.id,
      requestId: row.request_id ?? row.requestId,
      tenantId: row.tenant_id ?? row.tenantId,
      actorUserId: row.actor_user_id ?? row.actorUserId,
      spaceId: row.space_id ?? row.spaceId ?? null,
      queueLane: row.queue_lane ?? row.queueLane,
      kind: row.kind,
      status: row.status,
      leaseOwner: row.lease_owner ?? row.leaseOwner ?? null,
      leaseGeneration: Number(row.lease_generation ?? row.leaseGeneration ?? 0),
      leaseExpiresAt: toIso(row.lease_expires_at ?? row.leaseExpiresAt),
      attempt: Number(row.attempt ?? 0),
      maxAttempts: Number(row.max_attempts ?? row.maxAttempts ?? 3),
      nextRunAt: toIso(row.next_run_at ?? row.nextRunAt),
      dedupKey: row.dedup_key ?? row.dedupKey ?? null,
      payload: row.payload_json ?? row.payload ?? {},
      checkpoint: row.checkpoint_json ?? row.checkpoint ?? {},
      result: row.result_json ?? row.result ?? null,
      errorText: row.error_text ?? row.errorText ?? null,
      createdAt: toIso(row.created_at ?? row.createdAt),
      updatedAt: toIso(row.updated_at ?? row.updatedAt),
    };
  }

  function formatEvent(row) {
    return {
      id: row.id,
      requestId: row.request_id ?? row.requestId,
      seq: Number(row.seq),
      eventType: row.event_type ?? row.eventType,
      stage: row.stage,
      payload: row.payload_json ?? row.payload ?? {},
      createdAt: toIso(row.created_at ?? row.createdAt),
    };
  }

  // =========================================================================
  // T2 / T5: Atomic Request + Event + Optional Job Persistence & Idempotency
  // =========================================================================
  async function createRequest(
    actor,
    {
      clientRequestKey,
      promptText,
      spaceId = null,
      baseRevisionId = null,
      intent = 'answer',
      initialStatus = 'queued',
      tenantId = null,
      job = null,
    },
  ) {
    const uid = actorUuid(actor);
    const tid = tenantId || tenantIdFor(actor);
    const key = String(clientRequestKey || '').trim();
    if (!key) {
      throw new V3StoreError(400, 'CLIENT_REQUEST_KEY_REQUIRED', 'clientRequestKey is required for idempotent requests.');
    }
    const cleanPrompt = String(promptText || '').trim();
    if (!cleanPrompt) {
      throw new V3StoreError(400, 'PROMPT_REQUIRED', 'Message or prompt text is required.');
    }

    const payloadHash = hashCanonicalPayload({
      promptText: cleanPrompt,
      spaceId: spaceId || null,
      baseRevisionId: baseRevisionId || null,
      jobKind: job?.kind || null,
    });

    if (!usePg) {
      const actorKey = `${uid}:${key}`;
      const existingId = mem.requestByActorKey.get(actorKey);
      if (existingId) {
        const existing = mem.requests.get(existingId);
        if (existing.payloadHash !== payloadHash) {
          throw new V3StoreError(
            409,
            'IDEMPOTENCY_PAYLOAD_MISMATCH',
            'This clientRequestKey was already used with a different request payload.',
          );
        }
        const events = mem.eventsByReq.get(existing.id) || [];
        const existingJob = [...mem.jobs.values()].find((j) => j.requestId === existing.id) || null;
        return { request: existing, job: existingJob, events, deduplicated: true };
      }

      const now = nowIso();
      const reqId = shortId('nreq');
      const request = {
        id: reqId,
        tenantId: tid,
        actorUserId: uid,
        clientRequestKey: key,
        payloadHash,
        spaceId: spaceId || null,
        baseRevisionId: baseRevisionId || null,
        committedRevisionId: null,
        intent,
        status: initialStatus,
        promptText: cleanPrompt,
        result: null,
        error: null,
        cancelRequestedAt: null,
        acknowledgedAt: now,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      mem.requests.set(reqId, request);
      mem.requestByActorKey.set(actorKey, reqId);

      const evt = {
        id: shortId('nevt'),
        requestId: reqId,
        seq: 1,
        eventType: 'request.acknowledged',
        stage: initialStatus,
        payload: { intent, spaceId: spaceId || null },
        createdAt: now,
      };
      mem.eventsByReq.set(reqId, [evt]);

      let createdJob = null;
      if (job) {
        if (job.dedupKey && mem.jobByDedup.has(job.dedupKey)) {
          createdJob = mem.jobs.get(mem.jobByDedup.get(job.dedupKey));
        } else {
          const jobId = shortId('njob');
          createdJob = {
            id: jobId,
            requestId: reqId,
            tenantId: tid,
            actorUserId: uid,
            spaceId: spaceId || null,
            queueLane: job.queueLane || 'interactive',
            kind: job.kind,
            status: 'queued',
            leaseOwner: null,
            leaseGeneration: 0,
            leaseExpiresAt: null,
            attempt: 0,
            maxAttempts: job.maxAttempts ?? 3,
            nextRunAt: now,
            dedupKey: job.dedupKey || null,
            payload: job.payload || {},
            checkpoint: {},
            result: null,
            errorText: null,
            createdAt: now,
            updatedAt: now,
          };
          mem.jobs.set(jobId, createdJob);
          if (createdJob.dedupKey) mem.jobByDedup.set(createdJob.dedupKey, jobId);
        }
      }
      return { request, job: createdJob, events: [evt], deduplicated: false };
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await ensureTenantPg(client, tid, uid);

      const existingRes = await client.query(
        `SELECT * FROM nebula_requests WHERE actor_user_id = $1 AND client_request_key = $2`,
        [uid, key],
      );
      if (existingRes.rowCount > 0) {
        const existing = formatRequest(existingRes.rows[0]);
        if (existing.payloadHash !== payloadHash) {
          await client.query('ROLLBACK');
          throw new V3StoreError(
            409,
            'IDEMPOTENCY_PAYLOAD_MISMATCH',
            'This clientRequestKey was already used with a different request payload.',
          );
        }
        const evtsRes = await client.query(
          `SELECT * FROM nebula_request_events WHERE request_id = $1 ORDER BY seq ASC`,
          [existing.id],
        );
        const jobRes = await client.query(
          `SELECT * FROM nebula_jobs WHERE request_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [existing.id],
        );
        await client.query('COMMIT');
        return {
          request: existing,
          job: jobRes.rowCount > 0 ? formatJob(jobRes.rows[0]) : null,
          events: evtsRes.rows.map(formatEvent),
          deduplicated: true,
        };
      }

      const reqInsert = await client.query(
        `INSERT INTO nebula_requests (
           tenant_id, actor_user_id, client_request_key, payload_hash,
           space_id, base_revision_id, intent, status, prompt_text
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [tid, uid, key, payloadHash, spaceId || null, baseRevisionId || null, intent, initialStatus, cleanPrompt],
      );
      const request = formatRequest(reqInsert.rows[0]);

      const evtInsert = await client.query(
        `INSERT INTO nebula_request_events (request_id, seq, event_type, stage, payload_json)
         VALUES ($1, 1, 'request.acknowledged', $2, $3::jsonb)
         RETURNING *`,
        [request.id, initialStatus, JSON.stringify({ intent, spaceId: spaceId || null })],
      );
      const evt = formatEvent(evtInsert.rows[0]);

      let createdJob = null;
      if (job) {
        const jobInsert = await client.query(
          `INSERT INTO nebula_jobs (
             request_id, tenant_id, actor_user_id, space_id,
             queue_lane, kind, status, max_attempts, dedup_key, payload_json
           ) VALUES ($1, $2, $3, $4, $5, $6, 'queued', $7, $8, $9::jsonb)
           ON CONFLICT (dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING
           RETURNING *`,
          [
            request.id,
            tid,
            uid,
            spaceId || null,
            job.queueLane || 'interactive',
            job.kind,
            job.maxAttempts ?? 3,
            job.dedupKey || null,
            JSON.stringify(job.payload || {}),
          ],
        );
        if (jobInsert.rowCount > 0) {
          createdJob = formatJob(jobInsert.rows[0]);
        } else if (job.dedupKey) {
          const dupRes = await client.query(`SELECT * FROM nebula_jobs WHERE dedup_key = $1`, [job.dedupKey]);
          createdJob = dupRes.rowCount > 0 ? formatJob(dupRes.rows[0]) : null;
        }
      }

      await client.query('COMMIT');
      return { request, job: createdJob, events: [evt], deduplicated: false };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async function appendRequestEvent(requestId, { eventType, stage = 'running', payload = {} }) {
    if (!usePg) {
      const list = mem.eventsByReq.get(requestId) || [];
      const evt = {
        id: shortId('nevt'),
        requestId,
        seq: list.length + 1,
        eventType,
        stage,
        payload,
        createdAt: nowIso(),
      };
      list.push(evt);
      mem.eventsByReq.set(requestId, list);
      return evt;
    }

    const res = await pool.query(
      `INSERT INTO nebula_request_events (request_id, seq, event_type, stage, payload_json)
       VALUES (
         $1,
         COALESCE((SELECT MAX(seq) FROM nebula_request_events WHERE request_id = $1), 0) + 1,
         $2,
         $3,
         $4::jsonb
       )
       RETURNING *`,
      [requestId, eventType, stage, JSON.stringify(payload || {})],
    );
    return formatEvent(res.rows[0]);
  }

  async function updateRequestState(
    requestId,
    { status, intent = null, spaceId = undefined, result = undefined, error = undefined, committedRevisionId = undefined, eventType = null, stage = null, eventPayload = {} },
  ) {
    const isTerminal = TERMINAL_REQUEST_STATES.has(status);
    if (!usePg) {
      const req = mem.requests.get(requestId);
      if (!req) throw new V3StoreError(404, 'REQUEST_NOT_FOUND', 'Request not found.');
      req.status = status;
      if (intent) req.intent = intent;
      if (spaceId !== undefined) req.spaceId = spaceId;
      if (result !== undefined) req.result = result;
      if (error !== undefined) req.error = error;
      if (committedRevisionId !== undefined) req.committedRevisionId = committedRevisionId;
      req.updatedAt = nowIso();
      if (isTerminal) req.completedAt = req.updatedAt;
      let evt = null;
      if (eventType) {
        evt = await appendRequestEvent(requestId, { eventType, stage: stage || status, payload: eventPayload });
      }
      return { request: req, event: evt };
    }

    const sets = ['status = $2', 'updated_at = NOW()'];
    const params = [requestId, status];
    let idx = 3;
    if (intent) {
      sets.push(`intent = $${idx++}`);
      params.push(intent);
    }
    if (spaceId !== undefined) {
      sets.push(`space_id = $${idx++}`);
      params.push(spaceId);
    }
    if (result !== undefined) {
      sets.push(`result_json = $${idx++}::jsonb`);
      params.push(JSON.stringify(result));
    }
    if (error !== undefined) {
      sets.push(`error_json = $${idx++}::jsonb`);
      params.push(JSON.stringify(error));
    }
    if (committedRevisionId !== undefined) {
      sets.push(`committed_revision_id = $${idx++}`);
      params.push(committedRevisionId);
    }
    if (isTerminal) {
      sets.push('completed_at = COALESCE(completed_at, NOW())');
    }

    const res = await pool.query(
      `UPDATE nebula_requests SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
      params,
    );
    if (res.rowCount === 0) throw new V3StoreError(404, 'REQUEST_NOT_FOUND', 'Request not found.');
    let evt = null;
    if (eventType) {
      evt = await appendRequestEvent(requestId, { eventType, stage: stage || status, payload: eventPayload });
    }
    return { request: formatRequest(res.rows[0]), event: evt };
  }

  async function getRequestSnapshot(actor, requestId, { afterSeq = 0 } = {}) {
    const uid = actorUuid(actor);
    const minSeq = Math.max(0, Number(afterSeq) || 0);

    if (!usePg) {
      const req = mem.requests.get(requestId);
      if (!req) throw new V3StoreError(404, 'REQUEST_NOT_FOUND', 'Request not found.');
      if (req.actorUserId !== uid) throw new V3StoreError(403, 'FORBIDDEN', 'You cannot access another user’s request.');
      const allEvents = mem.eventsByReq.get(requestId) || [];
      const events = allEvents.filter((e) => e.seq > minSeq);
      const job = [...mem.jobs.values()].find((j) => j.requestId === requestId) || null;
      const latestSeq = allEvents.length > 0 ? allEvents[allEvents.length - 1].seq : 0;
      return { request: req, job, events, latestSeq };
    }

    const reqRes = await pool.query(`SELECT * FROM nebula_requests WHERE id = $1`, [requestId]);
    if (reqRes.rowCount === 0) throw new V3StoreError(404, 'REQUEST_NOT_FOUND', 'Request not found.');
    const req = formatRequest(reqRes.rows[0]);
    if (req.actorUserId !== uid) throw new V3StoreError(403, 'FORBIDDEN', 'You cannot access another user’s request.');

    const evtRes = await pool.query(
      `SELECT * FROM nebula_request_events WHERE request_id = $1 AND seq > $2 ORDER BY seq ASC`,
      [requestId, minSeq],
    );
    const maxRes = await pool.query(
      `SELECT COALESCE(MAX(seq), 0)::int AS max_seq FROM nebula_request_events WHERE request_id = $1`,
      [requestId],
    );
    const jobRes = await pool.query(
      `SELECT * FROM nebula_jobs WHERE request_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [requestId],
    );
    return {
      request: req,
      job: jobRes.rowCount > 0 ? formatJob(jobRes.rows[0]) : null,
      events: evtRes.rows.map(formatEvent),
      latestSeq: Number(maxRes.rows[0]?.max_seq || 0),
    };
  }

  async function requestCancel(actor, requestId) {
    const uid = actorUuid(actor);
    const snap = await getRequestSnapshot(actor, requestId);
    if (TERMINAL_REQUEST_STATES.has(snap.request.status)) {
      return { request: snap.request, alreadyTerminal: true };
    }

    if (!usePg) {
      const req = mem.requests.get(requestId);
      const now = nowIso();
      req.cancelRequestedAt = now;
      req.status = 'cancelled';
      req.completedAt = now;
      req.updatedAt = now;
      for (const j of mem.jobs.values()) {
        if (j.requestId === requestId && !['completed', 'failed', 'cancelled'].includes(j.status)) {
          j.status = 'cancelled';
          j.updatedAt = now;
        }
      }
      await appendRequestEvent(requestId, { eventType: 'request.cancelled', stage: 'cancelled', payload: { actorUserId: uid } });
      return { request: req, alreadyTerminal: false };
    }

    const res = await pool.query(
      `UPDATE nebula_requests
       SET cancel_requested_at = COALESCE(cancel_requested_at, NOW()),
           status = 'cancelled',
           completed_at = COALESCE(completed_at, NOW()),
           updated_at = NOW()
       WHERE id = $1 AND actor_user_id = $2
       RETURNING *`,
      [requestId, uid],
    );
    await pool.query(
      `UPDATE nebula_jobs
       SET status = 'cancelled', updated_at = NOW()
       WHERE request_id = $1 AND status IN ('queued', 'leased', 'running')`,
      [requestId],
    );
    await appendRequestEvent(requestId, { eventType: 'request.cancelled', stage: 'cancelled', payload: { actorUserId: uid } });
    return { request: formatRequest(res.rows[0]), alreadyTerminal: false };
  }

  async function listRequests(actor, { limit = 25 } = {}) {
    const uid = actorUuid(actor);
    const lim = Math.min(100, Math.max(1, Number(limit) || 25));
    if (!usePg) {
      return [...mem.requests.values()]
        .filter((r) => r.actorUserId === uid)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, lim);
    }
    const res = await pool.query(
      `SELECT * FROM nebula_requests WHERE actor_user_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [uid, lim],
    );
    return res.rows.map(formatRequest);
  }

  // =========================================================================
  // T2 / T12 / T17 / T19: Durable Worker Queue with Atomic Claims & Fencing
  // =========================================================================
  async function claimNextJob({ workerId = 'worker_local', lanes = ['interactive', 'build', 'routine'], leaseMs = 30_000 } = {}) {
    const now = Date.now();
    const leaseExpIso = new Date(now + leaseMs).toISOString();

    if (!usePg) {
      // Reclaim expired leases first
      for (const j of mem.jobs.values()) {
        if ((j.status === 'leased' || j.status === 'running') && j.leaseExpiresAt && Date.parse(j.leaseExpiresAt) <= now) {
          j.status = 'queued';
          j.leaseOwner = null;
          j.leaseExpiresAt = null;
        }
      }
      const candidates = [...mem.jobs.values()]
        .filter((j) => j.status === 'queued' && lanes.includes(j.queueLane) && Date.parse(j.nextRunAt) <= now)
        .sort((a, b) => {
          // Priority: interactive > build > routine, then FIFO
          const prio = { interactive: 0, build: 1, routine: 2 };
          if ((prio[a.queueLane] ?? 9) !== (prio[b.queueLane] ?? 9)) {
            return (prio[a.queueLane] ?? 9) - (prio[b.queueLane] ?? 9);
          }
          return a.createdAt < b.createdAt ? -1 : 1;
        });
      const picked = candidates[0];
      if (!picked) return null;
      picked.status = 'running';
      picked.leaseOwner = workerId;
      picked.leaseGeneration += 1;
      picked.leaseExpiresAt = leaseExpIso;
      picked.attempt += 1;
      picked.updatedAt = nowIso();
      return { ...picked };
    }

    // Reclaim expired leases first
    await pool.query(
      `UPDATE nebula_jobs
       SET status = 'queued', lease_owner = NULL, lease_expires_at = NULL, updated_at = NOW()
       WHERE status IN ('leased', 'running') AND lease_expires_at <= NOW()`,
    );

    const res = await pool.query(
      `WITH candidate AS (
         SELECT id FROM nebula_jobs
         WHERE status = 'queued'
           AND queue_lane = ANY($1::text[])
           AND next_run_at <= NOW()
         ORDER BY
           CASE queue_lane WHEN 'interactive' THEN 0 WHEN 'build' THEN 1 ELSE 2 END ASC,
           created_at ASC
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       )
       UPDATE nebula_jobs j
       SET status = 'running',
           lease_owner = $2,
           lease_generation = j.lease_generation + 1,
           lease_expires_at = NOW() + ($3::int || ' milliseconds')::interval,
           attempt = j.attempt + 1,
           updated_at = NOW()
       FROM candidate
       WHERE j.id = candidate.id
       RETURNING j.*`,
      [lanes, workerId, Math.max(5000, Number(leaseMs) || 30_000)],
    );
    return res.rowCount > 0 ? formatJob(res.rows[0]) : null;
  }

  async function saveJobCheckpoint({ jobId, leaseGeneration, checkpoint, stage = 'running', previewPayload = null }) {
    if (!usePg) {
      const j = mem.jobs.get(jobId);
      if (!j) throw new V3StoreError(404, 'JOB_NOT_FOUND', 'Job not found.');
      if (j.leaseGeneration !== leaseGeneration) {
        throw new V3StoreError(409, 'STALE_LEASE_GENERATION', 'Worker lease generation is stale.');
      }
      j.checkpoint = { ...(j.checkpoint || {}), ...(checkpoint || {}) };
      j.updatedAt = nowIso();
      const evt = await appendRequestEvent(j.requestId, {
        eventType: previewPayload ? 'preview.checkpoint' : 'job.progress',
        stage,
        payload: previewPayload || checkpoint || {},
      });
      return { job: j, event: evt };
    }

    const res = await pool.query(
      `UPDATE nebula_jobs
       SET checkpoint_json = COALESCE(checkpoint_json, '{}'::jsonb) || $3::jsonb,
           updated_at = NOW()
       WHERE id = $1 AND lease_generation = $2 AND status = 'running'
       RETURNING *`,
      [jobId, leaseGeneration, JSON.stringify(checkpoint || {})],
    );
    if (res.rowCount === 0) {
      throw new V3StoreError(409, 'STALE_LEASE_GENERATION', 'Worker lease generation is stale or job is no longer running.');
    }
    const job = formatJob(res.rows[0]);
    const evt = await appendRequestEvent(job.requestId, {
      eventType: previewPayload ? 'preview.checkpoint' : 'job.progress',
      stage,
      payload: previewPayload || checkpoint || {},
    });
    return { job, event: evt };
  }

  async function completeJobWithFencing({ jobId, leaseGeneration, result = {}, committedRevisionId = null, spaceId = undefined }) {
    if (!usePg) {
      const j = mem.jobs.get(jobId);
      if (!j) throw new V3StoreError(404, 'JOB_NOT_FOUND', 'Job not found.');
      if (j.leaseGeneration !== leaseGeneration) {
        throw new V3StoreError(409, 'STALE_LEASE_GENERATION', 'Refusing commit from stale worker lease.');
      }
      const req = mem.requests.get(j.requestId);
      if (req?.cancelRequestedAt || req?.status === 'cancelled') {
        j.status = 'cancelled';
        j.updatedAt = nowIso();
        throw new V3StoreError(409, 'REQUEST_CANCELLED', 'Request was cancelled before publication.');
      }
      j.status = 'completed';
      j.result = result;
      j.updatedAt = nowIso();
      const { request } = await updateRequestState(j.requestId, {
        status: 'completed',
        spaceId,
        result,
        committedRevisionId,
        eventType: 'request.completed',
        stage: 'completed',
        eventPayload: { committedRevisionId, spaceId: spaceId ?? req?.spaceId ?? null },
      });
      return { job: j, request };
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const jobRes = await client.query(`SELECT * FROM nebula_jobs WHERE id = $1 FOR UPDATE`, [jobId]);
      if (jobRes.rowCount === 0) throw new V3StoreError(404, 'JOB_NOT_FOUND', 'Job not found.');
      const cur = formatJob(jobRes.rows[0]);
      if (cur.leaseGeneration !== leaseGeneration) {
        throw new V3StoreError(409, 'STALE_LEASE_GENERATION', 'Refusing commit from stale worker lease.');
      }
      const reqRes = await client.query(`SELECT * FROM nebula_requests WHERE id = $1 FOR UPDATE`, [cur.requestId]);
      const req = formatRequest(reqRes.rows[0]);
      if (req.cancelRequestedAt || req.status === 'cancelled') {
        await client.query(`UPDATE nebula_jobs SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [jobId]);
        await client.query('COMMIT');
        throw new V3StoreError(409, 'REQUEST_CANCELLED', 'Request was cancelled before publication.');
      }

      const updJob = await client.query(
        `UPDATE nebula_jobs
         SET status = 'completed', result_json = $2::jsonb, updated_at = NOW()
         WHERE id = $1 AND lease_generation = $3
         RETURNING *`,
        [jobId, JSON.stringify(result || {}), leaseGeneration],
      );
      const updReq = await client.query(
        `UPDATE nebula_requests
         SET status = 'completed',
             space_id = COALESCE($2, space_id),
             result_json = $3::jsonb,
             committed_revision_id = COALESCE($4, committed_revision_id),
             completed_at = NOW(),
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [cur.requestId, spaceId ?? null, JSON.stringify(result || {}), committedRevisionId ?? null],
      );
      await client.query(
        `INSERT INTO nebula_request_events (request_id, seq, event_type, stage, payload_json)
         VALUES (
           $1,
           COALESCE((SELECT MAX(seq) FROM nebula_request_events WHERE request_id = $1), 0) + 1,
           'request.completed',
           'completed',
           $2::jsonb
         )`,
        [cur.requestId, JSON.stringify({ committedRevisionId, spaceId: spaceId ?? req.spaceId ?? null })],
      );
      await client.query('COMMIT');
      return { job: formatJob(updJob.rows[0]), request: formatRequest(updReq.rows[0]) };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async function failOrRetryJob({ jobId, leaseGeneration, errorText, retryable = true, conflict = false }) {
    if (!usePg) {
      const j = mem.jobs.get(jobId);
      if (!j) throw new V3StoreError(404, 'JOB_NOT_FOUND', 'Job not found.');
      if (j.leaseGeneration !== leaseGeneration) {
        throw new V3StoreError(409, 'STALE_LEASE_GENERATION', 'Stale worker lease cannot mutate job.');
      }
      const canRetry = retryable && !conflict && j.attempt < j.maxAttempts;
      if (canRetry) {
        const backoffMs = Math.min(30_000, 500 * 2 ** j.attempt);
        j.status = 'queued';
        j.leaseOwner = null;
        j.leaseExpiresAt = null;
        j.nextRunAt = new Date(Date.now() + backoffMs).toISOString();
        j.errorText = errorText;
        j.updatedAt = nowIso();
        await appendRequestEvent(j.requestId, {
          eventType: 'job.retry_scheduled',
          stage: 'queued',
          payload: { attempt: j.attempt, maxAttempts: j.maxAttempts, errorText },
        });
        return { job: j, retried: true };
      }
      j.status = 'failed';
      j.errorText = errorText;
      j.updatedAt = nowIso();
      const finalReqStatus = conflict ? 'conflict' : 'failed';
      await updateRequestState(j.requestId, {
        status: finalReqStatus,
        error: { message: errorText, code: conflict ? 'REVISION_CONFLICT' : 'JOB_FAILED' },
        eventType: conflict ? 'request.conflict' : 'request.failed',
        stage: finalReqStatus,
        eventPayload: { errorText },
      });
      return { job: j, retried: false };
    }

    const curRes = await pool.query(`SELECT * FROM nebula_jobs WHERE id = $1`, [jobId]);
    if (curRes.rowCount === 0) throw new V3StoreError(404, 'JOB_NOT_FOUND', 'Job not found.');
    const cur = formatJob(curRes.rows[0]);
    if (cur.leaseGeneration !== leaseGeneration) {
      throw new V3StoreError(409, 'STALE_LEASE_GENERATION', 'Stale worker lease cannot mutate job.');
    }
    const canRetry = retryable && !conflict && cur.attempt < cur.maxAttempts;
    if (canRetry) {
      const backoffMs = Math.min(30_000, 500 * 2 ** cur.attempt);
      const upd = await pool.query(
        `UPDATE nebula_jobs
         SET status = 'queued',
             lease_owner = NULL,
             lease_expires_at = NULL,
             next_run_at = NOW() + ($2::int || ' milliseconds')::interval,
             error_text = $3,
             updated_at = NOW()
         WHERE id = $1 AND lease_generation = $4
         RETURNING *`,
        [jobId, backoffMs, String(errorText || 'Transient failure'), leaseGeneration],
      );
      await appendRequestEvent(cur.requestId, {
        eventType: 'job.retry_scheduled',
        stage: 'queued',
        payload: { attempt: cur.attempt, maxAttempts: cur.maxAttempts, errorText },
      });
      return { job: formatJob(upd.rows[0]), retried: true };
    }

    const upd = await pool.query(
      `UPDATE nebula_jobs SET status = 'failed', error_text = $2, updated_at = NOW()
       WHERE id = $1 AND lease_generation = $3 RETURNING *`,
      [jobId, String(errorText || 'Job failed'), leaseGeneration],
    );
    const finalReqStatus = conflict ? 'conflict' : 'failed';
    await updateRequestState(cur.requestId, {
      status: finalReqStatus,
      error: { message: String(errorText || 'Job failed'), code: conflict ? 'REVISION_CONFLICT' : 'JOB_FAILED' },
      eventType: conflict ? 'request.conflict' : 'request.failed',
      stage: finalReqStatus,
      eventPayload: { errorText },
    });
    return { job: formatJob(upd.rows[0]), retried: false };
  }

  // =========================================================================
  // T4 / T8 / T11: Dual-Grant Permissions, Provenance & Instant Revocation
  // =========================================================================
  async function upsertContextGrant({
    tenantId = 'tnt_default',
    spaceId,
    ownerUserId,
    recipientUserId,
    ownerShareEnabled = true,
    recipientAssistantEnabled = true,
  }) {
    const ownerUuid = actorUuid(ownerUserId);
    const recUuid = actorUuid(recipientUserId);
    const revokedAt = ownerShareEnabled && recipientAssistantEnabled ? null : nowIso();

    if (!usePg) {
      const k = `${spaceId}:${recUuid}`;
      const row = {
        id: mem.grants.get(k)?.id || shortId('ngrt'),
        tenantId,
        spaceId,
        ownerUserId: ownerUuid,
        recipientUserId: recUuid,
        ownerShareEnabled: Boolean(ownerShareEnabled),
        recipientAssistantEnabled: Boolean(recipientAssistantEnabled),
        revokedAt,
        updatedAt: nowIso(),
      };
      mem.grants.set(k, row);
      return row;
    }

    await pool.query(
      `INSERT INTO tenants (id, kind, name, owner_user_id)
       VALUES ($1, 'personal', 'Personal Workspace', $2) ON CONFLICT (id) DO NOTHING`,
      [tenantId, ownerUuid],
    );
    const res = await pool.query(
      `INSERT INTO nebula_context_grants (
         tenant_id, space_id, owner_user_id, recipient_user_id,
         owner_share_enabled, recipient_assistant_enabled, revoked_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
       ON CONFLICT (space_id, recipient_user_id) DO UPDATE
       SET owner_share_enabled = EXCLUDED.owner_share_enabled,
           recipient_assistant_enabled = EXCLUDED.recipient_assistant_enabled,
           revoked_at = EXCLUDED.revoked_at,
           updated_at = NOW()
       RETURNING *`,
      [tenantId, spaceId, ownerUuid, recUuid, Boolean(ownerShareEnabled), Boolean(recipientAssistantEnabled), revokedAt],
    );
    const r = res.rows[0];
    return {
      id: r.id,
      tenantId: r.tenant_id,
      spaceId: r.space_id,
      ownerUserId: r.owner_user_id,
      recipientUserId: r.recipient_user_id,
      ownerShareEnabled: Boolean(r.owner_share_enabled),
      recipientAssistantEnabled: Boolean(r.recipient_assistant_enabled),
      revokedAt: toIso(r.revoked_at),
      updatedAt: toIso(r.updated_at),
    };
  }

  async function evaluateDualGrant({ spaceId, actor, isOwner = false }) {
    if (isOwner) {
      return { allowed: true, ownerShareEnabled: true, recipientAssistantEnabled: true, reason: 'owner' };
    }
    const uid = actorUuid(actor);
    if (!usePg) {
      const g = mem.grants.get(`${spaceId}:${uid}`);
      if (!g) return { allowed: false, ownerShareEnabled: false, recipientAssistantEnabled: false, reason: 'no_grant' };
      const allowed = Boolean(g.ownerShareEnabled && g.recipientAssistantEnabled && !g.revokedAt);
      return {
        allowed,
        ownerShareEnabled: g.ownerShareEnabled,
        recipientAssistantEnabled: g.recipientAssistantEnabled,
        reason: allowed ? 'dual_grant_active' : !g.ownerShareEnabled ? 'owner_share_revoked' : 'recipient_assistant_disabled',
      };
    }

    const res = await pool.query(
      `SELECT * FROM nebula_context_grants WHERE space_id = $1 AND recipient_user_id = $2`,
      [spaceId, uid],
    );
    if (res.rowCount === 0) {
      return { allowed: false, ownerShareEnabled: false, recipientAssistantEnabled: false, reason: 'no_grant' };
    }
    const g = res.rows[0];
    const allowed = Boolean(g.owner_share_enabled && g.recipient_assistant_enabled && !g.revoked_at);
    return {
      allowed,
      ownerShareEnabled: Boolean(g.owner_share_enabled),
      recipientAssistantEnabled: Boolean(g.recipient_assistant_enabled),
      reason: allowed ? 'dual_grant_active' : !g.owner_share_enabled ? 'owner_share_revoked' : 'recipient_assistant_disabled',
    };
  }

  async function saveDerivedContext(
    actor,
    { tenantId = 'tnt_default', sourceSpaceId = null, sourceRecordId = null, ownershipKind = 'user_preference', summaryText, provenance = {} },
  ) {
    const uid = actorUuid(actor);
    const cleanText = String(summaryText || '').trim();
    if (!cleanText) throw new V3StoreError(400, 'EMPTY_CONTEXT', 'summaryText is required.');

    if (!usePg) {
      const row = {
        id: shortId('nctx'),
        tenantId,
        userId: uid,
        sourceSpaceId,
        sourceRecordId,
        ownershipKind,
        summaryText: cleanText,
        provenance,
        invalidatedAt: null,
        createdAt: nowIso(),
      };
      mem.context.set(row.id, row);
      return row;
    }

    await pool.query(
      `INSERT INTO tenants (id, kind, name, owner_user_id)
       VALUES ($1, 'personal', 'Personal Workspace', $2) ON CONFLICT (id) DO NOTHING`,
      [tenantId, uid],
    );
    const res = await pool.query(
      `INSERT INTO nebula_derived_context (
         tenant_id, user_id, source_space_id, source_record_id,
         ownership_kind, summary_text, provenance_json
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
       RETURNING *`,
      [tenantId, uid, sourceSpaceId, sourceRecordId, ownershipKind, cleanText, JSON.stringify(provenance || {})],
    );
    const r = res.rows[0];
    return {
      id: r.id,
      tenantId: r.tenant_id,
      userId: r.user_id,
      sourceSpaceId: r.source_space_id,
      sourceRecordId: r.source_record_id,
      ownershipKind: r.ownership_kind,
      summaryText: r.summary_text,
      provenance: r.provenance_json,
      invalidatedAt: toIso(r.invalidated_at),
      createdAt: toIso(r.created_at),
    };
  }

  async function listUserContext(actor, { includeInvalidated = false } = {}) {
    const uid = actorUuid(actor);
    if (!usePg) {
      return [...mem.context.values()]
        .filter((c) => c.userId === uid && (includeInvalidated || !c.invalidatedAt))
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    }
    const res = await pool.query(
      `SELECT * FROM nebula_derived_context
       WHERE user_id = $1 ${includeInvalidated ? '' : 'AND invalidated_at IS NULL'}
       ORDER BY created_at DESC LIMIT 100`,
      [uid],
    );
    return res.rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      userId: r.user_id,
      sourceSpaceId: r.source_space_id,
      sourceRecordId: r.source_record_id,
      ownershipKind: r.ownership_kind,
      summaryText: r.summary_text,
      provenance: r.provenance_json,
      invalidatedAt: toIso(r.invalidated_at),
      createdAt: toIso(r.created_at),
    }));
  }

  async function forgetUserContext(actor, contextId) {
    const uid = actorUuid(actor);
    if (!usePg) {
      const row = mem.context.get(contextId);
      if (!row || row.userId !== uid) throw new V3StoreError(404, 'CONTEXT_NOT_FOUND', 'Memory item not found.');
      mem.context.delete(contextId);
      return { forgotten: true, contextId };
    }
    const res = await pool.query(
      `DELETE FROM nebula_derived_context WHERE id = $1 AND user_id = $2 RETURNING id`,
      [contextId, uid],
    );
    if (res.rowCount === 0) throw new V3StoreError(404, 'CONTEXT_NOT_FOUND', 'Memory item not found.');
    return { forgotten: true, contextId };
  }

  /**
   * T4/T8/T11 Instant Revocation:
   * - Updates grant (owner share revocation OR recipient assistant opt-out)
   * - Immediately invalidates ALL `space_derived` context rows sourced from `spaceId` for `recipient`
   * - Leaves `user_preference` memories owned by the user untouched!
   * - Pauses any enabled routines belonging to `recipient` targeting `spaceId`
   */
  async function revokeSpaceAccessAndCleanDerivatives({
    spaceId,
    recipientUserId,
    revokedBy = 'owner', // 'owner' | 'recipient'
  }) {
    const recUuid = actorUuid(recipientUserId);
    const now = nowIso();
    let invalidatedContextCount = 0;
    let pausedRoutinesCount = 0;

    if (!usePg) {
      const k = `${spaceId}:${recUuid}`;
      const existing = mem.grants.get(k);
      if (existing) {
        if (revokedBy === 'owner') existing.ownerShareEnabled = false;
        else existing.recipientAssistantEnabled = false;
        existing.revokedAt = now;
        existing.updatedAt = now;
      }
      for (const c of mem.context.values()) {
        if (c.userId === recUuid && c.sourceSpaceId === spaceId && c.ownershipKind !== 'user_preference' && !c.invalidatedAt) {
          c.invalidatedAt = now;
          invalidatedContextCount += 1;
        }
      }
      for (const rt of mem.routines.values()) {
        if (rt.actorUserId === recUuid && rt.spaceId === spaceId && rt.enabled) {
          rt.enabled = false;
          rt.updatedAt = now;
          pausedRoutinesCount += 1;
        }
      }
      return { revoked: true, invalidatedContextCount, pausedRoutinesCount };
    }

    if (revokedBy === 'owner') {
      await pool.query(
        `UPDATE nebula_context_grants
         SET owner_share_enabled = FALSE, revoked_at = NOW(), updated_at = NOW()
         WHERE space_id = $1 AND recipient_user_id = $2`,
        [spaceId, recUuid],
      );
    } else {
      await pool.query(
        `UPDATE nebula_context_grants
         SET recipient_assistant_enabled = FALSE, revoked_at = NOW(), updated_at = NOW()
         WHERE space_id = $1 AND recipient_user_id = $2`,
        [spaceId, recUuid],
      );
    }

    const invCtx = await pool.query(
      `UPDATE nebula_derived_context
       SET invalidated_at = NOW()
       WHERE user_id = $1 AND source_space_id = $2 AND ownership_kind <> 'user_preference' AND invalidated_at IS NULL`,
      [recUuid, spaceId],
    );
    invalidatedContextCount = invCtx.rowCount || 0;

    const pauseRt = await pool.query(
      `UPDATE nebula_routines
       SET enabled = FALSE, updated_at = NOW()
       WHERE actor_user_id = $1 AND space_id = $2 AND enabled = TRUE`,
      [recUuid, spaceId],
    );
    pausedRoutinesCount = pauseRt.rowCount || 0;

    return { revoked: true, invalidatedContextCount, pausedRoutinesCount };
  }

  // =========================================================================
  // T10: Consequential Action Confirmations (Actor + Target + Payload + Perm + Expiry)
  // =========================================================================
  async function createConfirmation(
    actor,
    {
      requestId,
      tenantId = 'tnt_default',
      spaceId = null,
      actionKind,
      targetRef,
      payload = {},
      permissionSnapshotHash,
      ttlSeconds = 600,
    },
  ) {
    const uid = actorUuid(actor);
    const payloadHash = hashCanonicalPayload(payload);
    const expiresAt = new Date(Date.now() + Math.max(10, Number(ttlSeconds) || 600) * 1000).toISOString();

    if (!usePg) {
      const row = {
        id: shortId('ncfm'),
        requestId,
        tenantId,
        actorUserId: uid,
        spaceId,
        actionKind,
        targetRef,
        payloadHash,
        permissionSnapshotHash,
        payload,
        status: 'pending',
        expiresAt,
        consumedAt: null,
        createdAt: nowIso(),
      };
      mem.confirmations.set(row.id, row);
      return row;
    }

    const res = await pool.query(
      `INSERT INTO nebula_confirmations (
         request_id, tenant_id, actor_user_id, space_id,
         action_kind, target_ref, payload_hash, permission_snapshot_hash,
         payload_json, status, expires_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, 'pending', $10)
       RETURNING *`,
      [requestId, tenantId, uid, spaceId, actionKind, targetRef, payloadHash, permissionSnapshotHash, JSON.stringify(payload), expiresAt],
    );
    const r = res.rows[0];
    return {
      id: r.id,
      requestId: r.request_id,
      tenantId: r.tenant_id,
      actorUserId: r.actor_user_id,
      spaceId: r.space_id,
      actionKind: r.action_kind,
      targetRef: r.target_ref,
      payloadHash: r.payload_hash,
      permissionSnapshotHash: r.permission_snapshot_hash,
      payload: r.payload_json,
      status: r.status,
      expiresAt: toIso(r.expires_at),
      consumedAt: toIso(r.consumed_at),
      createdAt: toIso(r.created_at),
    };
  }

  async function consumeConfirmation(
    actor,
    confirmationId,
    { expectedPayload = null, currentPermissionSnapshotHash = null } = {},
  ) {
    const uid = actorUuid(actor);

    const verifyAndMark = (row) => {
      if (!row) throw new V3StoreError(404, 'CONFIRMATION_NOT_FOUND', 'Confirmation not found.');
      if (row.actorUserId !== uid) {
        throw new V3StoreError(403, 'CONFIRMATION_ACTOR_MISMATCH', 'Only the requesting user may approve this action.');
      }
      if (row.status !== 'pending' || row.consumedAt) {
        throw new V3StoreError(409, 'CONFIRMATION_ALREADY_CONSUMED', 'This confirmation has already been used or closed.');
      }
      if (Date.parse(row.expiresAt) <= Date.now()) {
        throw new V3StoreError(410, 'CONFIRMATION_EXPIRED', 'This confirmation expired. Please request a fresh confirmation.');
      }
      if (expectedPayload !== null) {
        const expectedHash = hashCanonicalPayload(expectedPayload);
        if (expectedHash !== row.payloadHash) {
          throw new V3StoreError(409, 'CONFIRMATION_PAYLOAD_CHANGED', 'Action payload changed; fresh confirmation is required.');
        }
      }
      if (currentPermissionSnapshotHash && currentPermissionSnapshotHash !== row.permissionSnapshotHash) {
        throw new V3StoreError(409, 'CONFIRMATION_PERMISSIONS_CHANGED', 'Permissions changed since confirmation was issued.');
      }
    };

    if (!usePg) {
      const row = mem.confirmations.get(confirmationId);
      verifyAndMark(row);
      row.status = 'consumed';
      row.consumedAt = nowIso();
      return row;
    }

    const res = await pool.query(`SELECT * FROM nebula_confirmations WHERE id = $1`, [confirmationId]);
    if (res.rowCount === 0) throw new V3StoreError(404, 'CONFIRMATION_NOT_FOUND', 'Confirmation not found.');
    const r = res.rows[0];
    const row = {
      id: r.id,
      requestId: r.request_id,
      tenantId: r.tenant_id,
      actorUserId: r.actor_user_id,
      spaceId: r.space_id,
      actionKind: r.action_kind,
      targetRef: r.target_ref,
      payloadHash: r.payload_hash,
      permissionSnapshotHash: r.permission_snapshot_hash,
      payload: r.payload_json,
      status: r.status,
      expiresAt: toIso(r.expires_at),
      consumedAt: toIso(r.consumed_at),
      createdAt: toIso(r.created_at),
    };
    verifyAndMark(row);
    const upd = await pool.query(
      `UPDATE nebula_confirmations
       SET status = 'consumed', consumed_at = NOW()
       WHERE id = $1 AND status = 'pending'
       RETURNING *`,
      [confirmationId],
    );
    if (upd.rowCount === 0) {
      throw new V3StoreError(409, 'CONFIRMATION_ALREADY_CONSUMED', 'Confirmation replay rejected.');
    }
    row.status = 'consumed';
    row.consumedAt = toIso(upd.rows[0].consumed_at);
    return row;
  }

  async function rejectConfirmation(actor, confirmationId) {
    const uid = actorUuid(actor);
    if (!usePg) {
      const row = mem.confirmations.get(confirmationId);
      if (!row || row.actorUserId !== uid) throw new V3StoreError(404, 'CONFIRMATION_NOT_FOUND', 'Confirmation not found.');
      row.status = 'rejected';
      return row;
    }
    const res = await pool.query(
      `UPDATE nebula_confirmations SET status = 'rejected'
       WHERE id = $1 AND actor_user_id = $2 AND status = 'pending' RETURNING *`,
      [confirmationId, uid],
    );
    if (res.rowCount === 0) throw new V3StoreError(404, 'CONFIRMATION_NOT_FOUND', 'Pending confirmation not found.');
    return { id: res.rows[0].id, status: 'rejected', requestId: res.rows[0].request_id };
  }

  // =========================================================================
  // T18 / T19: User-Enabled Routines & Deduplicated Occurrence Runs
  // =========================================================================
  async function createRoutine(
    actor,
    { tenantId = 'tnt_default', spaceId = null, name, purpose, scheduleExpr = 'FREQ=DAILY;BYHOUR=9', timezone = 'UTC', notificationChannel = 'in_app' },
  ) {
    const uid = actorUuid(actor);
    const cleanName = String(name || '').trim();
    const cleanPurpose = String(purpose || '').trim();
    if (!cleanName || !cleanPurpose) {
      throw new V3StoreError(400, 'ROUTINE_INVALID', 'Routine name and purpose are required.');
    }

    // T18 invariant: NO routine starts before explicit user enablement (enabled = false by default)
    if (!usePg) {
      const row = {
        id: shortId('nrtn'),
        tenantId,
        actorUserId: uid,
        spaceId,
        name: cleanName,
        purpose: cleanPurpose,
        scheduleExpr,
        timezone,
        enabled: false,
        notificationChannel,
        lastRunAt: null,
        nextRunAt: null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      mem.routines.set(row.id, row);
      return row;
    }

    await pool.query(
      `INSERT INTO tenants (id, kind, name, owner_user_id)
       VALUES ($1, 'personal', 'Personal Workspace', $2) ON CONFLICT (id) DO NOTHING`,
      [tenantId, uid],
    );
    const res = await pool.query(
      `INSERT INTO nebula_routines (
         tenant_id, actor_user_id, space_id, name, purpose,
         schedule_expr, timezone, enabled, notification_channel
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE, $8)
       RETURNING *`,
      [tenantId, uid, spaceId, cleanName, cleanPurpose, scheduleExpr, timezone, notificationChannel],
    );
    const r = res.rows[0];
    return {
      id: r.id,
      tenantId: r.tenant_id,
      actorUserId: r.actor_user_id,
      spaceId: r.space_id,
      name: r.name,
      purpose: r.purpose,
      scheduleExpr: r.schedule_expr,
      timezone: r.timezone,
      enabled: Boolean(r.enabled),
      notificationChannel: r.notification_channel,
      lastRunAt: toIso(r.last_run_at),
      nextRunAt: toIso(r.next_run_at),
      createdAt: toIso(r.created_at),
      updatedAt: toIso(r.updated_at),
    };
  }

  async function setRoutineEnabled(actor, routineId, { enabled, notificationChannel = undefined }) {
    const uid = actorUuid(actor);
    if (!usePg) {
      const row = mem.routines.get(routineId);
      if (!row || row.actorUserId !== uid) throw new V3StoreError(404, 'ROUTINE_NOT_FOUND', 'Routine not found.');
      row.enabled = Boolean(enabled);
      if (notificationChannel) row.notificationChannel = notificationChannel;
      row.updatedAt = nowIso();
      return row;
    }
    const res = await pool.query(
      `UPDATE nebula_routines
       SET enabled = $3,
           notification_channel = COALESCE($4, notification_channel),
           updated_at = NOW()
       WHERE id = $1 AND actor_user_id = $2
       RETURNING *`,
      [routineId, uid, Boolean(enabled), notificationChannel ?? null],
    );
    if (res.rowCount === 0) throw new V3StoreError(404, 'ROUTINE_NOT_FOUND', 'Routine not found.');
    const r = res.rows[0];
    return {
      id: r.id,
      actorUserId: r.actor_user_id,
      spaceId: r.space_id,
      name: r.name,
      purpose: r.purpose,
      scheduleExpr: r.schedule_expr,
      timezone: r.timezone,
      enabled: Boolean(r.enabled),
      notificationChannel: r.notification_channel,
      lastRunAt: toIso(r.last_run_at),
      updatedAt: toIso(r.updated_at),
    };
  }

  async function listRoutines(actor) {
    const uid = actorUuid(actor);
    if (!usePg) {
      return [...mem.routines.values()].filter((r) => r.actorUserId === uid);
    }
    const res = await pool.query(
      `SELECT * FROM nebula_routines WHERE actor_user_id = $1 ORDER BY created_at DESC`,
      [uid],
    );
    return res.rows.map((r) => ({
      id: r.id,
      actorUserId: r.actor_user_id,
      spaceId: r.space_id,
      name: r.name,
      purpose: r.purpose,
      scheduleExpr: r.schedule_expr,
      timezone: r.timezone,
      enabled: Boolean(r.enabled),
      notificationChannel: r.notification_channel,
      lastRunAt: toIso(r.last_run_at),
      updatedAt: toIso(r.updated_at),
    }));
  }

  /**
   * T18/T19: Deduplicates scheduled routine runs by (routineId, scheduledForUtc).
   * Refuses execution if routine is disabled!
   */
  async function recordRoutineOccurrenceRun(actor, routineId, { scheduledForUtc, requestId = null, status = 'completed', outcome = null, errorText = null }) {
    const uid = actorUuid(actor);
    const occIso = new Date(scheduledForUtc || Date.now()).toISOString();

    if (!usePg) {
      const rt = mem.routines.get(routineId);
      if (!rt || rt.actorUserId !== uid) throw new V3StoreError(404, 'ROUTINE_NOT_FOUND', 'Routine not found.');
      if (!rt.enabled) {
        throw new V3StoreError(409, 'ROUTINE_DISABLED', 'Routine must be enabled before it can run.');
      }
      const dedup = `${routineId}:${occIso}`;
      if (mem.routineRuns.has(dedup)) {
        return { run: mem.routineRuns.get(dedup), deduplicated: true };
      }
      const run = {
        id: shortId('nrrn'),
        routineId,
        requestId,
        scheduledForUtc: occIso,
        status,
        outcome,
        errorText,
        createdAt: nowIso(),
      };
      mem.routineRuns.set(dedup, run);
      rt.lastRunAt = nowIso();
      return { run, deduplicated: false };
    }

    const rtRes = await pool.query(`SELECT * FROM nebula_routines WHERE id = $1 AND actor_user_id = $2`, [routineId, uid]);
    if (rtRes.rowCount === 0) throw new V3StoreError(404, 'ROUTINE_NOT_FOUND', 'Routine not found.');
    if (!rtRes.rows[0].enabled) {
      throw new V3StoreError(409, 'ROUTINE_DISABLED', 'Routine must be enabled before it can run.');
    }

    const ins = await pool.query(
      `INSERT INTO nebula_routine_runs (routine_id, request_id, scheduled_for_utc, status, outcome_json, error_text)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)
       ON CONFLICT (routine_id, scheduled_for_utc) DO NOTHING
       RETURNING *`,
      [routineId, requestId, occIso, status, outcome ? JSON.stringify(outcome) : null, errorText],
    );
    if (ins.rowCount === 0) {
      const existing = await pool.query(
        `SELECT * FROM nebula_routine_runs WHERE routine_id = $1 AND scheduled_for_utc = $2`,
        [routineId, occIso],
      );
      const r = existing.rows[0];
      return {
        run: {
          id: r.id,
          routineId: r.routine_id,
          requestId: r.request_id,
          scheduledForUtc: toIso(r.scheduled_for_utc),
          status: r.status,
          outcome: r.outcome_json,
          errorText: r.error_text,
        },
        deduplicated: true,
      };
    }
    await pool.query(`UPDATE nebula_routines SET last_run_at = NOW(), updated_at = NOW() WHERE id = $1`, [routineId]);
    const r = ins.rows[0];
    return {
      run: {
        id: r.id,
        routineId: r.routine_id,
        requestId: r.request_id,
        scheduledForUtc: toIso(r.scheduled_for_utc),
        status: r.status,
        outcome: r.outcome_json,
        errorText: r.error_text,
      },
      deduplicated: false,
    };
  }

  // =========================================================================
  // T3 / T21: Shared Usage Ledger & Efficiency Report
  // =========================================================================
  async function recordUsage({
    requestId,
    jobId = null,
    tenantId = 'tnt_default',
    actor,
    spaceId = null,
    intent = 'answer',
    provider = 'deterministic',
    modelId = 'deterministic/host',
    inputTokens = 0,
    outputTokens = 0,
    latencyMs = 0,
    outcome = 'succeeded',
  }) {
    const uid = actorUuid(actor);
    const pricing = computeUsageCost({ modelId, inputTokens, outputTokens });
    const row = {
      id: shortId('nusg'),
      requestId,
      jobId,
      tenantId,
      actorUserId: uid,
      spaceId,
      intent,
      provider,
      modelId,
      pricingVersion: pricing.pricingVersion,
      pricingStatus: pricing.pricingStatus,
      inputTokens: Math.max(0, Number(inputTokens) || 0),
      outputTokens: Math.max(0, Number(outputTokens) || 0),
      costMicrocents: pricing.costMicrocents,
      latencyMs: Math.max(0, Math.round(Number(latencyMs) || 0)),
      outcome,
      createdAt: nowIso(),
    };

    if (!usePg) {
      mem.usage.push(row);
      return row;
    }

    const res = await pool.query(
      `INSERT INTO nebula_usage_ledger (
         request_id, job_id, tenant_id, actor_user_id, space_id,
         intent, provider, model_id, pricing_version, pricing_status,
         input_tokens, output_tokens, cost_microcents, latency_ms, outcome
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       RETURNING *`,
      [
        row.requestId,
        row.jobId,
        row.tenantId,
        row.actorUserId,
        row.spaceId,
        row.intent,
        row.provider,
        row.modelId,
        row.pricingVersion,
        row.pricingStatus,
        row.inputTokens,
        row.outputTokens,
        row.costMicrocents,
        row.latencyMs,
        row.outcome,
      ],
    );
    return { ...row, id: res.rows[0].id };
  }

  async function getEfficiencyReport(actor) {
    const uid = actorUuid(actor);
    let rows;
    if (!usePg) {
      rows = mem.usage.filter((u) => u.actorUserId === uid);
    } else {
      const res = await pool.query(
        `SELECT * FROM nebula_usage_ledger WHERE actor_user_id = $1 ORDER BY created_at DESC LIMIT 500`,
        [uid],
      );
      rows = res.rows.map((r) => ({
        requestId: r.request_id,
        intent: r.intent,
        provider: r.provider,
        modelId: r.model_id,
        pricingStatus: r.pricing_status,
        inputTokens: Number(r.input_tokens || 0),
        outputTokens: Number(r.output_tokens || 0),
        costMicrocents: Number(r.cost_microcents || 0),
        latencyMs: Number(r.latency_ms || 0),
        outcome: r.outcome,
      }));
    }

    const byIntent = {};
    for (const r of rows) {
      const bucket = (byIntent[r.intent] ||= {
        totalAttempts: 0,
        succeededRequests: new Set(),
        failedAttempts: 0,
        repairedAttempts: 0,
        knownCostMicrocents: 0,
        estimatedCostMicrocents: 0,
        unknownPriceCalls: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        latencies: [],
      });
      bucket.totalAttempts += 1;
      if (r.outcome === 'succeeded') bucket.succeededRequests.add(r.requestId);
      if (r.outcome === 'failed') bucket.failedAttempts += 1;
      if (r.outcome === 'repaired') bucket.repairedAttempts += 1;
      if (r.pricingStatus === 'known') bucket.knownCostMicrocents += r.costMicrocents;
      else if (r.pricingStatus === 'estimated') bucket.estimatedCostMicrocents += r.costMicrocents;
      else bucket.unknownPriceCalls += 1;
      bucket.totalInputTokens += r.inputTokens;
      bucket.totalOutputTokens += r.outputTokens;
      bucket.latencies.push(r.latencyMs);
    }

    const summaryByIntent = {};
    for (const [intent, b] of Object.entries(byIntent)) {
      const sortedLat = [...b.latencies].sort((a, c) => a - c);
      const p95Idx = sortedLat.length ? Math.min(sortedLat.length - 1, Math.ceil(sortedLat.length * 0.95) - 1) : 0;
      const successes = b.succeededRequests.size;
      const totalNumeratorMicrocents = b.knownCostMicrocents + b.estimatedCostMicrocents;
      summaryByIntent[intent] = {
        totalAttempts: b.totalAttempts,
        successfulOutcomes: successes,
        failedAttemptsInNumerator: b.failedAttempts,
        repairedAttempts: b.repairedAttempts,
        totalInputTokens: b.totalInputTokens,
        totalOutputTokens: b.totalOutputTokens,
        knownCostMicrocents: b.knownCostMicrocents,
        estimatedCostMicrocents: b.estimatedCostMicrocents,
        unknownPriceCalls: b.unknownPriceCalls,
        costPerSuccessMicrocents: successes > 0 ? Math.round(totalNumeratorMicrocents / successes) : null,
        p95LatencyMs: sortedLat[p95Idx] || 0,
      };
    }

    return {
      totalLedgerEntries: rows.length,
      byIntent: summaryByIntent,
    };
  }

  return {
    usePg,
    createRequest,
    appendRequestEvent,
    updateRequestState,
    getRequestSnapshot,
    requestCancel,
    listRequests,
    claimNextJob,
    saveJobCheckpoint,
    completeJobWithFencing,
    failOrRetryJob,
    upsertContextGrant,
    evaluateDualGrant,
    saveDerivedContext,
    listUserContext,
    forgetUserContext,
    revokeSpaceAccessAndCleanDerivatives,
    createConfirmation,
    consumeConfirmation,
    rejectConfirmation,
    createRoutine,
    setRoutineEnabled,
    listRoutines,
    recordRoutineOccurrenceRun,
    recordUsage,
    getEfficiencyReport,
  };
}
