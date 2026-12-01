import crypto from 'node:crypto';
import {
  SHAPER_ROLES,
  V3StoreError,
  clone,
  hashToken,
  normalizeActor,
  nowIso,
  shortId,
} from './shared.js';

export const RUNTIME_LIMITS = {
  MAX_CONCURRENT_RUNS_PER_SPACE: 2,
  MAX_DAILY_RUNS_PER_ACTOR: 50,
  MAX_SOURCE_BYTES: 128 * 1024,
  SNAPSHOT_TTL_DAYS: 7,
  LOGS_TTL_DAYS: 30,
};

const VALID_TRANSITIONS = {
  queued: new Set(['running', 'cancelled', 'failed']),
  running: new Set(['succeeded', 'failed', 'cancelled', 'timed_out']),
  succeeded: new Set([]),
  failed: new Set([]),
  cancelled: new Set([]),
  timed_out: new Set([]),
};

function assertShaperRole(role) {
  if (!SHAPER_ROLES.has(role)) {
    throw new V3StoreError(
      403,
      'FORBIDDEN',
      'Only Space owners and editors can access the app-private Python runtime.'
    );
  }
}

function addDaysIso(baseIso, days) {
  return new Date(Date.parse(baseIso) + days * 86400_000).toISOString();
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}

function validateTransition(fromStatus, toStatus) {
  const allowed = VALID_TRANSITIONS[fromStatus];
  if (!allowed || !allowed.has(toStatus)) {
    throw new V3StoreError(
      409,
      'INVALID_RUN_TRANSITION',
      `Cannot transition runtime run from "${fromStatus}" to "${toStatus}".`
    );
  }
}

export function createMemoryRuntimeDomain(ctx) {
  const artifactsBySpace = new Map();
  const runsBySpace = new Map();
  const runsById = new Map();
  const runByIdemKey = new Map();

  function getArtifacts(spaceId) {
    if (!artifactsBySpace.has(spaceId)) artifactsBySpace.set(spaceId, []);
    return artifactsBySpace.get(spaceId);
  }

  function getRuns(spaceId) {
    if (!runsBySpace.has(spaceId)) runsBySpace.set(spaceId, []);
    return runsBySpace.get(spaceId);
  }

  return {
    async createRuntimeArtifact(rawActor, serverSpaceId, payload = {}) {
      const actor = normalizeActor(rawActor);
      // Always use server-derived spaceId; ignore any client-supplied space_id
      const space = ctx.requireSpace(serverSpaceId);
      const member = ctx.requireMembership(space, actor);
      assertShaperRole(member.role);

      const name = String(payload.name || '').trim().slice(0, 80);
      const sourceCode = typeof payload.sourceCode === 'string' ? payload.sourceCode : '';
      if (!name) throw new V3StoreError(400, 'INVALID_ARTIFACT', 'Artifact name is required.');
      if (!sourceCode.trim()) throw new V3StoreError(400, 'INVALID_ARTIFACT', 'sourceCode is required.');
      if (Buffer.byteLength(sourceCode, 'utf8') > RUNTIME_LIMITS.MAX_SOURCE_BYTES) {
        throw new V3StoreError(413, 'SOURCE_TOO_LARGE', 'Python source exceeds 128 KiB limit.');
      }

      const artifacts = getArtifacts(serverSpaceId);
      const maxVer = artifacts
        .filter((a) => a.name === name)
        .reduce((acc, a) => Math.max(acc, a.version), 0);

      const artifact = {
        id: shortId('rta'),
        spaceId: serverSpaceId,
        name,
        version: maxVer + 1,
        sourceCode,
        sourceSha256: sha256Hex(sourceCode),
        baseRevisionId: payload.baseRevisionId || space.publishedRevisionId,
        createdBy: actor.id,
        createdAt: nowIso(),
      };
      artifacts.push(artifact);
      ctx.writeAudit(serverSpaceId, actor.id, 'runtime.artifact.created', 'runtime_artifact', artifact.id, {
        name: artifact.name,
        version: artifact.version,
        sourceSha256: artifact.sourceSha256,
      });
      return { artifact: clone(artifact) };
    },

    async listRuntimeArtifacts(rawActor, serverSpaceId) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(serverSpaceId);
      const member = ctx.requireMembership(space, actor);
      assertShaperRole(member.role);
      const list = [...getArtifacts(serverSpaceId)].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      return { artifacts: clone(list) };
    },

    async getRuntimeArtifact(rawActor, serverSpaceId, artifactId) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(serverSpaceId);
      const member = ctx.requireMembership(space, actor);
      assertShaperRole(member.role);
      const found = getArtifacts(serverSpaceId).find((a) => a.id === artifactId);
      if (!found) throw new V3StoreError(404, 'ARTIFACT_NOT_FOUND', 'Runtime artifact not found in this Space.');
      return { artifact: clone(found) };
    },

    async reserveRuntimeRun(rawActor, serverSpaceId, { artifactId, idempotencyKey, baseRevisionId = null, maxConcurrent = RUNTIME_LIMITS.MAX_CONCURRENT_RUNS_PER_SPACE, maxDaily = RUNTIME_LIMITS.MAX_DAILY_RUNS_PER_ACTOR } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(serverSpaceId);
      const member = ctx.requireMembership(space, actor);
      assertShaperRole(member.role);

      const idem = String(idempotencyKey || shortId('idem')).trim();
      const existing = runByIdemKey.get(`${serverSpaceId}:${idem}`);
      if (existing) {
        return { run: clone(existing), deduplicated: true };
      }

      const artifact = getArtifacts(serverSpaceId).find((a) => a.id === artifactId);
      if (!artifact) {
        throw new V3StoreError(404, 'ARTIFACT_NOT_FOUND', 'Runtime artifact not found in this Space.');
      }

      const spaceRuns = getRuns(serverSpaceId);
      const activeCount = spaceRuns.filter((r) => r.status === 'queued' || r.status === 'running').length;
      if (activeCount >= maxConcurrent) {
        throw new V3StoreError(429, 'RUNTIME_CONCURRENCY_EXCEEDED', `Maximum concurrent runs (${maxConcurrent}) reached for this Space.`);
      }

      const utcDayPrefix = nowIso().slice(0, 10);
      let dailyCount = 0;
      for (const r of runsById.values()) {
        if (r.requestedBy === actor.id && r.createdAt.startsWith(utcDayPrefix)) dailyCount += 1;
      }
      if (dailyCount >= maxDaily) {
        throw new V3StoreError(429, 'RUNTIME_DAILY_QUOTA_EXCEEDED', `Daily Python runtime quota (${maxDaily} runs/day) exceeded.`);
      }

      const now = nowIso();
      const run = {
        id: shortId('rtr'),
        spaceId: serverSpaceId,
        artifactId: artifact.id,
        artifactVersion: artifact.version,
        baseRevisionId: baseRevisionId || space.publishedRevisionId,
        requestedBy: actor.id,
        idempotencyKey: idem,
        status: 'queued',
        snapshotSha256: null,
        snapshotBytes: 0,
        outputJson: null,
        diffJson: null,
        diffHash: null,
        approvalStatus: 'none',
        approvalTokenHash: null,
        errorCode: null,
        errorMessage: null,
        cancelRequestedAt: null,
        startedAt: null,
        finishedAt: null,
        snapshotExpiresAt: addDaysIso(now, RUNTIME_LIMITS.SNAPSHOT_TTL_DAYS),
        logsExpiresAt: addDaysIso(now, RUNTIME_LIMITS.LOGS_TTL_DAYS),
        createdAt: now,
      };
      spaceRuns.push(run);
      runsById.set(run.id, run);
      runByIdemKey.set(`${serverSpaceId}:${idem}`, run);
      ctx.writeAudit(serverSpaceId, actor.id, 'runtime.run.queued', 'runtime_run', run.id, {
        artifactId: artifact.id,
        artifactVersion: artifact.version,
      });
      return { run: clone(run), deduplicated: false };
    },

    async transitionRuntimeRun(serverSpaceId, runId, nextStatus, patch = {}) {
      const run = runsById.get(runId);
      if (!run || run.spaceId !== serverSpaceId) {
        throw new V3StoreError(404, 'RUN_NOT_FOUND', 'Runtime run not found.');
      }
      validateTransition(run.status, nextStatus);
      const now = nowIso();
      run.status = nextStatus;
      if (nextStatus === 'running') run.startedAt = now;
      if (nextStatus === 'succeeded' || nextStatus === 'failed' || nextStatus === 'cancelled' || nextStatus === 'timed_out') {
        run.finishedAt = now;
      }
      if (patch.snapshotSha256 !== undefined) run.snapshotSha256 = patch.snapshotSha256;
      if (patch.snapshotBytes !== undefined) run.snapshotBytes = patch.snapshotBytes;
      if (patch.outputJson !== undefined) run.outputJson = clone(patch.outputJson);
      if (patch.diffJson !== undefined) run.diffJson = clone(patch.diffJson);
      if (patch.diffHash !== undefined) run.diffHash = patch.diffHash;
      if (patch.approvalStatus !== undefined) run.approvalStatus = patch.approvalStatus;
      if (patch.approvalTokenHash !== undefined) run.approvalTokenHash = patch.approvalTokenHash;
      if (patch.errorCode !== undefined) run.errorCode = patch.errorCode;
      if (patch.errorMessage !== undefined) run.errorMessage = patch.errorMessage;
      return { run: clone(run) };
    },

    async requestCancelRuntimeRun(rawActor, serverSpaceId, runId) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(serverSpaceId);
      const member = ctx.requireMembership(space, actor);
      assertShaperRole(member.role);

      const run = runsById.get(runId);
      if (!run || run.spaceId !== serverSpaceId) {
        throw new V3StoreError(404, 'RUN_NOT_FOUND', 'Runtime run not found.');
      }
      if (!run.cancelRequestedAt) run.cancelRequestedAt = nowIso();
      if (run.status === 'queued') {
        run.status = 'cancelled';
        run.finishedAt = nowIso();
      }
      ctx.writeAudit(serverSpaceId, actor.id, 'runtime.run.cancel_requested', 'runtime_run', run.id, {});
      return { run: clone(run) };
    },

    async isRuntimeRunCancelled(serverSpaceId, runId) {
      const run = runsById.get(runId);
      return Boolean(run && run.spaceId === serverSpaceId && (run.cancelRequestedAt || run.status === 'cancelled'));
    },

    async getRuntimeRun(rawActor, serverSpaceId, runId) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(serverSpaceId);
      const member = ctx.requireMembership(space, actor);
      assertShaperRole(member.role);
      const run = runsById.get(runId);
      if (!run || run.spaceId !== serverSpaceId) {
        throw new V3StoreError(404, 'RUN_NOT_FOUND', 'Runtime run not found.');
      }
      return { run: clone(run) };
    },

    async listRuntimeRuns(rawActor, serverSpaceId, { limit = 25 } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(serverSpaceId);
      const member = ctx.requireMembership(space, actor);
      assertShaperRole(member.role);
      const cap = Math.min(Math.max(1, Number(limit) || 25), 50);
      const runs = [...getRuns(serverSpaceId)]
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, cap);
      return { runs: clone(runs) };
    },

    async consumeRuntimeApproval(rawActor, serverSpaceId, runId, { approvalDiffHash, approvalToken = null } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(serverSpaceId);
      const member = ctx.requireMembership(space, actor);
      assertShaperRole(member.role);
      const run = runsById.get(runId);
      if (!run || run.spaceId !== serverSpaceId) {
        throw new V3StoreError(404, 'RUN_NOT_FOUND', 'Runtime run not found.');
      }
      if (run.status !== 'succeeded' || !run.diffHash) {
        throw new V3StoreError(409, 'RUN_NOT_PROMOTABLE', 'Only succeeded runs with a validated diff can be promoted.');
      }
      if (run.approvalStatus === 'consumed') {
        throw new V3StoreError(409, 'APPROVAL_REPLAY', 'This approval has already been consumed and cannot be replayed.');
      }
      if (approvalDiffHash !== run.diffHash) {
        throw new V3StoreError(409, 'DIFF_HASH_MISMATCH', 'Approved diff hash does not match the validated runtime output.');
      }
      if (run.approvalTokenHash && approvalToken && hashToken(approvalToken) !== run.approvalTokenHash) {
        throw new V3StoreError(403, 'INVALID_APPROVAL_TOKEN', 'Approval token verification failed.');
      }
      if (space.publishedRevisionId !== run.baseRevisionId) {
        throw new V3StoreError(409, 'STALE_REVISION', 'Space has changed since this runtime run executed. Re-run against the latest revision.');
      }
      run.approvalStatus = 'consumed';
      ctx.writeAudit(serverSpaceId, actor.id, 'runtime.run.promoted', 'runtime_run', run.id, {
        diffHash: run.diffHash,
        baseRevisionId: run.baseRevisionId,
      });
      return { run: clone(run) };
    },
  };
}

export function createPostgresRuntimeDomain(ctx) {
  function mapArtifact(r) {
    return {
      id: r.id,
      spaceId: r.space_id,
      name: r.name,
      version: Number(r.version),
      sourceCode: r.source_code,
      sourceSha256: r.source_sha256,
      baseRevisionId: r.base_revision_id,
      createdBy: r.created_by,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
    };
  }

  function mapRun(r) {
    return {
      id: r.id,
      spaceId: r.space_id,
      artifactId: r.artifact_id,
      artifactVersion: Number(r.artifact_version),
      baseRevisionId: r.base_revision_id,
      requestedBy: r.requested_by,
      idempotencyKey: r.idempotency_key,
      status: r.status,
      snapshotSha256: r.snapshot_sha256,
      snapshotBytes: Number(r.snapshot_bytes || 0),
      outputJson: r.output_json,
      diffJson: r.diff_json,
      diffHash: r.diff_hash,
      approvalStatus: r.approval_status,
      approvalTokenHash: r.approval_token_hash,
      errorCode: r.error_code,
      errorMessage: r.error_message,
      cancelRequestedAt: r.cancel_requested_at instanceof Date ? r.cancel_requested_at.toISOString() : r.cancel_requested_at,
      startedAt: r.started_at instanceof Date ? r.started_at.toISOString() : r.started_at,
      finishedAt: r.finished_at instanceof Date ? r.finished_at.toISOString() : r.finished_at,
      snapshotExpiresAt: r.snapshot_expires_at instanceof Date ? r.snapshot_expires_at.toISOString() : r.snapshot_expires_at,
      logsExpiresAt: r.logs_expires_at instanceof Date ? r.logs_expires_at.toISOString() : r.logs_expires_at,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
    };
  }

  return {
    async createRuntimeArtifact(rawActor, serverSpaceId, payload = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, serverSpaceId);
      assertShaperRole(spaceRow.member_role);

      const name = String(payload.name || '').trim().slice(0, 80);
      const sourceCode = typeof payload.sourceCode === 'string' ? payload.sourceCode : '';
      if (!name) throw new V3StoreError(400, 'INVALID_ARTIFACT', 'Artifact name is required.');
      if (!sourceCode.trim()) throw new V3StoreError(400, 'INVALID_ARTIFACT', 'sourceCode is required.');
      if (Buffer.byteLength(sourceCode, 'utf8') > RUNTIME_LIMITS.MAX_SOURCE_BYTES) {
        throw new V3StoreError(413, 'SOURCE_TOO_LARGE', 'Python source exceeds 128 KiB limit.');
      }

      const verRes = await ctx.pool.query(
        `SELECT COALESCE(MAX(version), 0)::int AS max_ver FROM public.space_runtime_artifacts WHERE space_id = $1 AND name = $2`,
        [serverSpaceId, name]
      );
      const nextVersion = Number(verRes.rows[0]?.max_ver || 0) + 1;
      const { rows } = await ctx.pool.query(
        `INSERT INTO public.space_runtime_artifacts
           (id, tenant_id, space_id, name, version, source_code, source_sha256, base_revision_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid)
         RETURNING *`,
        [shortId('rta'), spaceRow.tenant_id, serverSpaceId, name, nextVersion, sourceCode, sha256Hex(sourceCode), payload.baseRevisionId || spaceRow.published_revision_id, actor.uuid]
      );
      return { artifact: mapArtifact(rows[0]) };
    },

    async listRuntimeArtifacts(rawActor, serverSpaceId) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, serverSpaceId);
      assertShaperRole(spaceRow.member_role);
      const { rows } = await ctx.pool.query(
        `SELECT * FROM public.space_runtime_artifacts WHERE space_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [serverSpaceId]
      );
      return { artifacts: rows.map(mapArtifact) };
    },

    async getRuntimeArtifact(rawActor, serverSpaceId, artifactId) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, serverSpaceId);
      assertShaperRole(spaceRow.member_role);
      const { rows } = await ctx.pool.query(
        `SELECT * FROM public.space_runtime_artifacts WHERE space_id = $1 AND id = $2`,
        [serverSpaceId, artifactId]
      );
      if (!rows.length) throw new V3StoreError(404, 'ARTIFACT_NOT_FOUND', 'Runtime artifact not found in this Space.');
      return { artifact: mapArtifact(rows[0]) };
    },

    async reserveRuntimeRun(rawActor, serverSpaceId, { artifactId, idempotencyKey, baseRevisionId = null, maxConcurrent = RUNTIME_LIMITS.MAX_CONCURRENT_RUNS_PER_SPACE, maxDaily = RUNTIME_LIMITS.MAX_DAILY_RUNS_PER_ACTOR } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, serverSpaceId);
      assertShaperRole(spaceRow.member_role);

      const idem = String(idempotencyKey || shortId('idem')).trim();
      const existing = await ctx.pool.query(
        `SELECT * FROM public.space_runtime_runs WHERE space_id = $1 AND idempotency_key = $2`,
        [serverSpaceId, idem]
      );
      if (existing.rows.length) return { run: mapRun(existing.rows[0]), deduplicated: true };

      const artRes = await ctx.pool.query(
        `SELECT * FROM public.space_runtime_artifacts WHERE space_id = $1 AND id = $2`,
        [serverSpaceId, artifactId]
      );
      if (!artRes.rows.length) throw new V3StoreError(404, 'ARTIFACT_NOT_FOUND', 'Runtime artifact not found in this Space.');
      const artifact = artRes.rows[0];

      const activeRes = await ctx.pool.query(
        `SELECT COUNT(*)::int AS cnt FROM public.space_runtime_runs WHERE space_id = $1 AND status IN ('queued', 'running')`,
        [serverSpaceId]
      );
      if (Number(activeRes.rows[0]?.cnt || 0) >= maxConcurrent) {
        throw new V3StoreError(429, 'RUNTIME_CONCURRENCY_EXCEEDED', `Maximum concurrent runs (${maxConcurrent}) reached for this Space.`);
      }

      const dailyRes = await ctx.pool.query(
        `SELECT COUNT(*)::int AS cnt FROM public.space_runtime_runs
         WHERE requested_by = $1::uuid AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC')`,
        [actor.uuid]
      );
      if (Number(dailyRes.rows[0]?.cnt || 0) >= maxDaily) {
        throw new V3StoreError(429, 'RUNTIME_DAILY_QUOTA_EXCEEDED', `Daily Python runtime quota (${maxDaily} runs/day) exceeded.`);
      }

      const now = nowIso();
      const { rows } = await ctx.pool.query(
        `INSERT INTO public.space_runtime_runs
           (id, tenant_id, space_id, artifact_id, artifact_version, base_revision_id, requested_by, idempotency_key, status, snapshot_expires_at, logs_expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::uuid, $8, 'queued', $9::timestamptz, $10::timestamptz)
         RETURNING *`,
        [shortId('rtr'), spaceRow.tenant_id, serverSpaceId, artifact.id, Number(artifact.version), baseRevisionId || spaceRow.published_revision_id, actor.uuid, idem, addDaysIso(now, RUNTIME_LIMITS.SNAPSHOT_TTL_DAYS), addDaysIso(now, RUNTIME_LIMITS.LOGS_TTL_DAYS)]
      );
      return { run: mapRun(rows[0]), deduplicated: false };
    },

    async transitionRuntimeRun(serverSpaceId, runId, nextStatus, patch = {}) {
      const curRes = await ctx.pool.query(
        `SELECT * FROM public.space_runtime_runs WHERE space_id = $1 AND id = $2`,
        [serverSpaceId, runId]
      );
      if (!curRes.rows.length) throw new V3StoreError(404, 'RUN_NOT_FOUND', 'Runtime run not found.');
      const cur = curRes.rows[0];
      validateTransition(cur.status, nextStatus);

      const isStart = nextStatus === 'running';
      const isFinish = ['succeeded', 'failed', 'cancelled', 'timed_out'].includes(nextStatus);
      const { rows } = await ctx.pool.query(
        `UPDATE public.space_runtime_runs
         SET status = $3,
             started_at = CASE WHEN $4 THEN now() ELSE started_at END,
             finished_at = CASE WHEN $5 THEN now() ELSE finished_at END,
             snapshot_sha256 = COALESCE($6, snapshot_sha256),
             snapshot_bytes = COALESCE($7, snapshot_bytes),
             output_json = COALESCE($8::jsonb, output_json),
             diff_json = COALESCE($9::jsonb, diff_json),
             diff_hash = COALESCE($10, diff_hash),
             approval_status = COALESCE($11, approval_status),
             approval_token_hash = COALESCE($12, approval_token_hash),
             error_code = COALESCE($13, error_code),
             error_message = COALESCE($14, error_message)
         WHERE space_id = $1 AND id = $2
         RETURNING *`,
        [
          serverSpaceId,
          runId,
          nextStatus,
          isStart,
          isFinish,
          patch.snapshotSha256 ?? null,
          patch.snapshotBytes ?? null,
          patch.outputJson !== undefined ? JSON.stringify(patch.outputJson) : null,
          patch.diffJson !== undefined ? JSON.stringify(patch.diffJson) : null,
          patch.diffHash ?? null,
          patch.approvalStatus ?? null,
          patch.approvalTokenHash ?? null,
          patch.errorCode ?? null,
          patch.errorMessage ?? null,
        ]
      );
      return { run: mapRun(rows[0]) };
    },

    async requestCancelRuntimeRun(rawActor, serverSpaceId, runId) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, serverSpaceId);
      assertShaperRole(spaceRow.member_role);
      const { rows } = await ctx.pool.query(
        `UPDATE public.space_runtime_runs
         SET cancel_requested_at = COALESCE(cancel_requested_at, now()),
             status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE status END,
             finished_at = CASE WHEN status = 'queued' THEN now() ELSE finished_at END
         WHERE space_id = $1 AND id = $2
         RETURNING *`,
        [serverSpaceId, runId]
      );
      if (!rows.length) throw new V3StoreError(404, 'RUN_NOT_FOUND', 'Runtime run not found.');
      return { run: mapRun(rows[0]) };
    },

    async isRuntimeRunCancelled(serverSpaceId, runId) {
      const { rows } = await ctx.pool.query(
        `SELECT status, cancel_requested_at FROM public.space_runtime_runs WHERE space_id = $1 AND id = $2`,
        [serverSpaceId, runId]
      );
      return Boolean(rows.length && (rows[0].cancel_requested_at || rows[0].status === 'cancelled'));
    },

    async getRuntimeRun(rawActor, serverSpaceId, runId) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, serverSpaceId);
      assertShaperRole(spaceRow.member_role);
      const { rows } = await ctx.pool.query(
        `SELECT * FROM public.space_runtime_runs WHERE space_id = $1 AND id = $2`,
        [serverSpaceId, runId]
      );
      if (!rows.length) throw new V3StoreError(404, 'RUN_NOT_FOUND', 'Runtime run not found.');
      return { run: mapRun(rows[0]) };
    },

    async listRuntimeRuns(rawActor, serverSpaceId, { limit = 25 } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, serverSpaceId);
      assertShaperRole(spaceRow.member_role);
      const cap = Math.min(Math.max(1, Number(limit) || 25), 50);
      const { rows } = await ctx.pool.query(
        `SELECT * FROM public.space_runtime_runs WHERE space_id = $1 ORDER BY created_at DESC LIMIT $2`,
        [serverSpaceId, cap]
      );
      return { runs: rows.map(mapRun) };
    },

    async consumeRuntimeApproval(rawActor, serverSpaceId, runId, { approvalDiffHash, approvalToken = null } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, serverSpaceId);
      assertShaperRole(spaceRow.member_role);

      const { rows } = await ctx.pool.query(
        `SELECT * FROM public.space_runtime_runs WHERE space_id = $1 AND id = $2`,
        [serverSpaceId, runId]
      );
      if (!rows.length) throw new V3StoreError(404, 'RUN_NOT_FOUND', 'Runtime run not found.');
      const run = mapRun(rows[0]);
      if (run.status !== 'succeeded' || !run.diffHash) {
        throw new V3StoreError(409, 'RUN_NOT_PROMOTABLE', 'Only succeeded runs with a validated diff can be promoted.');
      }
      if (run.approvalStatus === 'consumed') {
        throw new V3StoreError(409, 'APPROVAL_REPLAY', 'This approval has already been consumed and cannot be replayed.');
      }
      if (approvalDiffHash !== run.diffHash) {
        throw new V3StoreError(409, 'DIFF_HASH_MISMATCH', 'Approved diff hash does not match the validated runtime output.');
      }
      if (run.approvalTokenHash && approvalToken && hashToken(approvalToken) !== run.approvalTokenHash) {
        throw new V3StoreError(403, 'INVALID_APPROVAL_TOKEN', 'Approval token verification failed.');
      }
      if (spaceRow.published_revision_id !== run.baseRevisionId) {
        throw new V3StoreError(409, 'STALE_REVISION', 'Space has changed since this runtime run executed.');
      }
      const updated = await ctx.pool.query(
        `UPDATE public.space_runtime_runs
         SET approval_status = 'consumed'
         WHERE space_id = $1 AND id = $2 AND approval_status <> 'consumed'
         RETURNING *`,
        [serverSpaceId, runId]
      );
      if (!updated.rows.length) {
        throw new V3StoreError(409, 'APPROVAL_REPLAY', 'This approval has already been consumed.');
      }
      return { run: mapRun(updated.rows[0]) };
    },
  };
}
