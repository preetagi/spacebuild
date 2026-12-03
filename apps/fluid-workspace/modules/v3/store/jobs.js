import {
  SHAPER_ROLES,
  V3StoreError,
  clone,
  formatJobRow,
  formatRecordRow,
  normalizeActor,
  nowIso,
  shortId,
} from './shared.js';

export function createMemoryJobsDomain(ctx) {
  const {
    spaces,
    tasksById,
    auditLogs,
    requireSpace,
    requireMembership,
    getPublishedRevision,
    writeAudit,
    executeRecordCreate,
    executeRecordUpdate,
  } = ctx;

  function listNotifications(rawActor) {
    const actor = normalizeActor(rawActor);
    const pending = [];
    for (const task of tasksById.values()) {
      if (task.status !== 'awaiting_approval') continue;
      const space = spaces.get(task.spaceId);
      if (!space || space.archivedAt) continue;
      const member = space.members.get(actor.id);
      if (!member || member.role !== 'owner') continue;
      pending.push(clone(task));
    }
    return pending.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  function listSpaceTasks(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const canSeeAll = SHAPER_ROLES.has(member.role);
    return [...tasksById.values()]
      .filter((t) => t.spaceId === spaceId && (canSeeAll || t.requestedBy === actor.id))
      .map(clone);
  }

  function decideTask(rawActor, taskId, { decision, note = null } = {}) {
    const actor = normalizeActor(rawActor);
    const task = tasksById.get(taskId);
    if (!task) throw new V3StoreError(404, 'TASK_NOT_FOUND', `Task "${taskId}" not found.`);
    if (!['approve', 'reject'].includes(decision)) {
      throw new V3StoreError(400, 'INVALID_DECISION', 'Decision must be "approve" or "reject".');
    }

    const space = requireSpace(task.spaceId);
    const member = requireMembership(space, actor);
    const requiredRole = task.approverRole || 'owner';
    if (member.role !== requiredRole) {
      throw new V3StoreError(403, 'FORBIDDEN', `Role "${requiredRole}" is required to ${decision} this task.`);
    }
    if (task.status !== 'awaiting_approval') {
      throw new V3StoreError(409, 'TASK_ALREADY_DECIDED', `Task "${taskId}" has already been decided (${task.status}).`);
    }

    const now = nowIso();
    if (decision === 'reject') {
      task.status = 'rejected';
      task.decidedBy = actor.id;
      task.decidedByName = actor.name;
      task.decidedAt = now;
      task.decisionNote = note || null;
      task.receipt = { outcome: 'rejected', decidedBy: actor.name, decidedAt: now };
      writeAudit(space.id, actor.id, 'task.rejected', 'task', task.id, { note });
      return { task: clone(task), record: null };
    }

    const doc = getPublishedRevision(space).document;
    const requestedByActor = { id: task.requestedBy, name: task.requestedByName };
    const record = task.operation === 'update' && task.recordId
      ? executeRecordUpdate(space, task.entityId, task.recordId, task.payload.values, requestedByActor, task.expectedVersion)
      : executeRecordCreate(space, doc, task.entityId, task.payload.values, requestedByActor, requestedByActor);

    task.status = 'completed';
    task.decidedBy = actor.id;
    task.decidedByName = actor.name;
    task.decidedAt = now;
    task.decisionNote = note || null;
    task.receipt = { outcome: 'approved', recordId: record.id, decidedBy: actor.name, decidedAt: now };

    writeAudit(space.id, actor.id, 'task.approved', 'task', task.id, { recordId: record.id, note });
    return { task: clone(task), record: clone(record) };
  }

  function createSubAgentJob(
    rawActor,
    {
      spaceId,
      kind = 'subagent_job',
      progressStage = 'queued',
      agentIcon = 'constellation',
      contextSnapshot = {},
      dependsOnTaskId = null,
      leaseDurationMs = 90000,
      payload = {},
      threadId = null,
      messageId = null,
    } = {}
  ) {
    const actor = normalizeActor(rawActor);
    const taskId = shortId('tsk');
    const now = nowIso();
    const resolvedThreadId = threadId || contextSnapshot?.threadId || payload?.threadId || null;
    const resolvedMessageId = messageId || contextSnapshot?.messageId || payload?.messageId || null;
    const task = {
      id: taskId,
      spaceId: spaceId || null,
      spaceName: payload?.name || null,
      title: String(payload?.prompt || payload?.name || payload?.title || 'Building Space…').slice(0, 96),
      kind,
      status: 'running',
      progressStage,
      agentIcon,
      contextSnapshot: clone(contextSnapshot),
      dependsOnTaskId: dependsOnTaskId || null,
      threadId: resolvedThreadId,
      messageId: resolvedMessageId,
      leaseExpiresAt: new Date(Date.now() + leaseDurationMs).toISOString(),
      payload: clone(payload),
      requestedBy: actor.id,
      requestedByName: actor.name,
      createdAt: now,
      updatedAt: now,
    };
    tasksById.set(taskId, task);
    return clone(task);
  }

  function updateSubAgentJob(rawActor, taskId, updates = {}) {
    const task = tasksById.get(taskId);
    if (!task) throw new V3StoreError(404, 'TASK_NOT_FOUND', `Task "${taskId}" not found.`);
    if (updates.status !== undefined) task.status = updates.status;
    if (updates.progressStage !== undefined) task.progressStage = updates.progressStage;
    if (updates.spaceId !== undefined) task.spaceId = updates.spaceId;
    else if (updates.result?.spaceId) task.spaceId = updates.result.spaceId;
    if (updates.threadId !== undefined) task.threadId = updates.threadId;
    if (updates.messageId !== undefined) task.messageId = updates.messageId;
    if (updates.receipt?.spaceName) task.spaceName = updates.receipt.spaceName;
    if (updates.receipt !== undefined) task.receipt = clone(updates.receipt);
    if (updates.result !== undefined) task.result = clone(updates.result);
    if (updates.error !== undefined) task.error = updates.error;
    if (updates.leaseExpiresAt !== undefined) task.leaseExpiresAt = updates.leaseExpiresAt;
    task.updatedAt = nowIso();
    return clone(task);
  }

  const STALE_RUNNING_JOB_MS = 3 * 60 * 1000;

  function listActiveJobs(rawActor, { spaceId = null } = {}) {
    const actor = normalizeActor(rawActor);
    const results = [];
    const nowMs = Date.now();
    const cutoff = nowMs - 30_000;
    const staleCutoff = nowMs - STALE_RUNNING_JOB_MS;
    for (const task of tasksById.values()) {
      const updatedMs = Date.parse(task.updatedAt || task.createdAt || 0);
      if (task.status === 'running' && task.requestedBy === actor.id && updatedMs < staleCutoff) {
        task.status = 'failed';
        task.progressStage = 'failed';
        task.error = 'Build timed out — please retry';
        task.updatedAt = nowIso();
      }
      const leaseExpMs = task.leaseExpiresAt ? Date.parse(task.leaseExpiresAt) : null;
      const leaseValid = leaseExpMs === null || !Number.isFinite(leaseExpMs) || leaseExpMs > nowMs;
      const isActive = (task.status === 'running' || task.status === 'pending') && leaseValid;
      const isRecentDone =
        (task.status === 'completed' || task.status === 'failed') &&
        Date.parse(task.updatedAt || task.createdAt || 0) >= cutoff;
      if ((isActive || isRecentDone) && task.requestedBy === actor.id && (!spaceId || task.spaceId === spaceId)) {
        results.push(clone(task));
      }
    }
    return results;
  }

  function cancelTask(rawActor, taskId, { note = null } = {}) {
    normalizeActor(rawActor);
    const task = tasksById.get(taskId);
    if (!task) throw new V3StoreError(404, 'TASK_NOT_FOUND', `Task "${taskId}" not found.`);
    task.status = 'cancelled';
    task.decisionNote = note || 'Cancelled by user';
    task.updatedAt = nowIso();
    return { task: clone(task) };
  }

  function createApprovalProposal(rawActor, spaceId, { entityId, values = {}, naturalLanguage = 'Proposed update from analyst' } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    requireMembership(space, actor);
    const taskId = shortId('tsk');
    const task = {
      id: taskId,
      spaceId: space.id,
      spaceName: space.name,
      kind: 'mcp_write',
      status: 'awaiting_approval',
      ruleId: null,
      approverRole: 'owner',
      entityId,
      operation: 'create',
      title: naturalLanguage,
      summary: naturalLanguage,
      payload: { entityId, values: clone(values), naturalLanguage },
      requestedBy: actor.id,
      requestedByName: actor.name,
      createdAt: nowIso(),
    };
    tasksById.set(taskId, task);
    return clone(task);
  }

  function listAuditLogs(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can inspect audit logs.');
    }
    return auditLogs.filter((entry) => entry.spaceId === spaceId).map(clone);
  }

  return {
    listNotifications,
    listSpaceTasks,
    decideTask,
    createSubAgentJob,
    updateSubAgentJob,
    listActiveJobs,
    cancelTask,
    createApprovalProposal,
    listAuditLogs,
  };
}

export function createPostgresJobsDomain(ctx) {
  const { pool, ensureTenant, loadSpaceWithRole } = ctx;

  async function listNotifications(rawActor) {
    const actor = normalizeActor(rawActor);
    const { rows } = await pool.query(
      `SELECT t.*, s.name AS space_name
       FROM public.tasks t
       JOIN public.spaces s ON s.id = t.space_id
       JOIN public.space_members m ON m.space_id = t.space_id AND m.user_id = $1::uuid AND m.role = 'owner'
       WHERE t.status = 'awaiting_approval' AND s.archived_at IS NULL
       ORDER BY t.created_at DESC`,
      [actor.uuid]
    );
    return rows.map((r) => ({
      id: r.id,
      spaceId: r.space_id,
      spaceName: r.space_name,
      kind: 'approval',
      title: r.payload_json?.naturalLanguage || 'Approval needed',
      body: r.payload_json?.naturalLanguage || 'Review and approve this request.',
      taskId: r.id,
      read: false,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    }));
  }

  async function listSpaceTasks(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    await loadSpaceWithRole(actor, spaceId);
    const { rows } = await pool.query(
      `SELECT * FROM public.tasks WHERE space_id = $1 ORDER BY created_at DESC LIMIT 30`,
      [spaceId]
    );
    return rows.map((r) => ({
      id: r.id,
      spaceId: r.space_id,
      kind: r.kind,
      status: r.status,
      ruleId: r.rule_id,
      title: r.payload_json?.naturalLanguage || r.kind,
      summary: r.payload_json?.naturalLanguage || r.status,
      payload: r.payload_json,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    }));
  }

  async function decideTask(rawActor, taskId, { decision, note = null } = {}) {
    const actor = normalizeActor(rawActor);
    if (!['approve', 'reject'].includes(decision)) {
      throw new V3StoreError(400, 'INVALID_DECISION', 'Decision must be "approve" or "reject".');
    }
    const { rows } = await pool.query(`SELECT * FROM public.tasks WHERE id = $1`, [taskId]);
    if (!rows.length) throw new V3StoreError(404, 'TASK_NOT_FOUND', `Task "${taskId}" not found.`);
    const task = rows[0];
    const spaceRow = await loadSpaceWithRole(actor, task.space_id);
    if (spaceRow.member_role !== 'owner') {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only the Space owner can decide approvals.');
    }
    if (task.status !== 'awaiting_approval') {
      throw new V3StoreError(409, 'TASK_ALREADY_DECIDED', `Task "${taskId}" has already been decided (${task.status}).`);
    }
    if (decision === 'approve') {
      const payload = task.payload_json || {};
      let committed = null;
      if (payload.operation === 'update' && payload.recordId && payload.entityId && payload.values) {
        const existingRes = await pool.query(
          `SELECT * FROM public.space_records WHERE id = $1 AND space_id = $2 AND entity_id = $3 AND archived = false`,
          [payload.recordId, task.space_id, payload.entityId]
        );
        if (!existingRes.rows.length) {
          throw new V3StoreError(404, 'RECORD_NOT_FOUND', `Record "${payload.recordId}" not found.`);
        }
        const existing = existingRes.rows[0];
        if (payload.expectedVersion !== null && payload.expectedVersion !== undefined && Number(payload.expectedVersion) !== Number(existing.record_version)) {
          throw new V3StoreError(409, 'VERSION_CONFLICT', `Expected version ${payload.expectedVersion}, actual ${existing.record_version}.`);
        }
        const merged = { ...(existing.values_json || {}), ...(payload.values || {}) };
        const recRes = await pool.query(
          `UPDATE public.space_records SET values_json = $2::jsonb, record_version = record_version + 1, updated_by = $3::uuid, updated_at = now()
           WHERE id = $1 RETURNING *`,
          [payload.recordId, JSON.stringify(merged), actor.uuid]
        );
        committed = formatRecordRow(recRes.rows[0], actor.name);
      } else if (payload.entityId && payload.values) {
        const recId = shortId('rec');
        const recRes = await pool.query(
          `INSERT INTO public.space_records (id, tenant_id, space_id, entity_id, values_json, retained_values, record_version, archived, created_by, updated_by, updated_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, '{}'::jsonb, 1, false, $6::uuid, $7::uuid, now()) RETURNING *`,
          [recId, task.tenant_id, task.space_id, payload.entityId, JSON.stringify(payload.values), task.requested_by, actor.uuid]
        );
        committed = formatRecordRow(recRes.rows[0], actor.name);
      }
      const receipt = { outcome: 'approved', note, decidedAt: new Date().toISOString() };
      await pool.query(
        `UPDATE public.tasks SET status = 'completed', decided_by = $2::uuid, decided_at = now(), decision_note = $3, receipt_json = $4::jsonb WHERE id = $1`,
        [taskId, actor.uuid, note, JSON.stringify(receipt)]
      );
      return { task: { ...task, status: 'completed', receipt }, record: committed };
    }
    const receipt = { outcome: 'rejected', note, decidedAt: new Date().toISOString() };
    await pool.query(
      `UPDATE public.tasks SET status = 'rejected', decided_by = $2::uuid, decided_at = now(), decision_note = $3, receipt_json = $4::jsonb WHERE id = $1`,
      [taskId, actor.uuid, note, JSON.stringify(receipt)]
    );
    return { task: { ...task, status: 'rejected', receipt }, record: null };
  }

  async function createSubAgentJob(
    rawActor,
    {
      spaceId = null,
      kind = 'builder_subagent',
      progressStage = 'planning',
      agentIcon = 'constellation',
      contextSnapshot = {},
      dependsOnTaskId = null,
      leaseDurationMs = 90000,
      payload = {},
      threadId = null,
      messageId = null,
    } = {}
  ) {
    const actor = normalizeActor(rawActor);
    const tenantId = await ensureTenant(actor);
    const id = shortId('job');
    const title = String(payload?.prompt || payload?.name || payload?.title || 'Building Space…').slice(0, 96);
    const leaseExpiresAt = new Date(Date.now() + leaseDurationMs).toISOString();
    const resolvedThreadId = threadId || contextSnapshot?.threadId || payload?.threadId || null;
    const resolvedMessageId = messageId || contextSnapshot?.messageId || payload?.messageId || null;
    const { rows } = await pool.query(
      `INSERT INTO public.v3_subagent_jobs (
         id, tenant_id, user_id, space_id, kind, status, progress_stage, agent_icon, title,
         payload_json, context_snapshot, depends_on_task_id, thread_id, message_id, lease_expires_at, created_at, updated_at
       )
       VALUES ($1, $2, $3::uuid, $4, $5, 'running', $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12, $13, $14, now(), now())
       RETURNING *`,
      [id, tenantId, actor.uuid, spaceId || null, kind, progressStage, agentIcon, title, JSON.stringify(payload || {}), JSON.stringify(contextSnapshot || {}), dependsOnTaskId || null, resolvedThreadId, resolvedMessageId, leaseExpiresAt]
    );
    return formatJobRow(rows[0]);
  }

  async function updateSubAgentJob(rawActor, jobId, patch = {}) {
    const actor = normalizeActor(rawActor);
    const existing = await pool.query(`SELECT * FROM public.v3_subagent_jobs WHERE id = $1 AND user_id = $2::uuid`, [jobId, actor.uuid]);
    if (!existing.rows.length) return null;
    const cur = existing.rows[0];
    const { rows } = await pool.query(
      `UPDATE public.v3_subagent_jobs
       SET status = $2, progress_stage = $3, space_id = $4, result_json = $5::jsonb, receipt_json = $6::jsonb,
           error_text = $7, thread_id = $8, message_id = $9, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [
        jobId,
        patch.status ?? cur.status,
        patch.progressStage ?? cur.progress_stage,
        (patch.spaceId ?? patch.result?.spaceId ?? cur.space_id) || null,
        (patch.result !== undefined ? patch.result : cur.result_json) ? JSON.stringify(patch.result !== undefined ? patch.result : cur.result_json) : null,
        (patch.receipt !== undefined ? patch.receipt : cur.receipt_json) ? JSON.stringify(patch.receipt !== undefined ? patch.receipt : cur.receipt_json) : null,
        (patch.error !== undefined ? patch.error : cur.error_text) || null,
        (patch.threadId !== undefined ? patch.threadId : cur.thread_id) || null,
        (patch.messageId !== undefined ? patch.messageId : cur.message_id) || null,
      ]
    );
    return formatJobRow(rows[0]);
  }

  async function listActiveJobs(rawActor, { spaceId = null } = {}) {
    const actor = normalizeActor(rawActor);
    await pool.query(
      `UPDATE public.v3_subagent_jobs
       SET status = 'failed',
           progress_stage = 'failed',
           error_text = 'Build timed out — please retry',
           updated_at = now()
       WHERE user_id = $1::uuid
         AND status = 'running'
         AND updated_at < now() - interval '3 minutes'`,
      [actor.uuid]
    );
    const { rows } = await pool.query(
      `SELECT * FROM public.v3_subagent_jobs
       WHERE user_id = $1::uuid AND ($2::text IS NULL OR space_id = $2)
         AND (
           (status IN ('pending', 'running') AND (lease_expires_at IS NULL OR lease_expires_at > now()))
           OR (status IN ('completed', 'failed') AND updated_at > now() - interval '30 seconds')
         )
       ORDER BY created_at DESC LIMIT 15`,
      [actor.uuid, spaceId]
    );
    return rows.map(formatJobRow);
  }

  async function cancelTask(rawActor, jobId, { note = null } = {}) {
    const actor = normalizeActor(rawActor);
    const updated = await updateSubAgentJob(actor, jobId, { status: 'cancelled', progressStage: 'cancelled', error: note || 'Cancelled' });
    return { task: updated || { id: jobId, status: 'cancelled' } };
  }

  async function createApprovalProposal(rawActor, spaceId, { entityId, values = {}, naturalLanguage = 'Proposed update from analyst' } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    const taskId = shortId('tsk');
    const payload = { operation: 'create', entityId, values, naturalLanguage };
    await pool.query(
      `INSERT INTO public.tasks (id, tenant_id, space_id, kind, status, rule_id, approver_role, payload_json, requested_by, created_at)
       VALUES ($1, $2, $3, 'mcp_write', 'awaiting_approval', NULL, 'owner', $4::jsonb, $5::uuid, now())`,
      [taskId, spaceRow.tenant_id, spaceId, JSON.stringify(payload), actor.uuid]
    );
    return {
      id: taskId, spaceId, spaceName: spaceRow.name, kind: 'mcp_write', status: 'awaiting_approval',
      title: naturalLanguage, summary: naturalLanguage, requestedByName: actor.name, payload, createdAt: new Date().toISOString(),
    };
  }

  async function listAuditLogs(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can inspect audit logs.');
    const { rows } = await pool.query(`SELECT * FROM public.audit_logs WHERE space_id = $1 ORDER BY created_at DESC LIMIT 100`, [spaceId]);
    return rows;
  }

  return {
    listNotifications,
    listSpaceTasks,
    decideTask,
    createSubAgentJob,
    updateSubAgentJob,
    listActiveJobs,
    cancelTask,
    createApprovalProposal,
    listAuditLogs,
  };
}
