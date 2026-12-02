import {
  ACCESS_RANK,
  V3StoreError,
  clone,
  escapeCsvCell,
  evaluatePredicate,
  formatRecordRow,
  getActorEntityAccess,
  getActorQueryAccess,
  normalizeActor,
  normalizeRecordValues,
  nowIso,
  shortId,
} from './shared.js';
import { detectDependencyFieldIds, validateDependencyWrite } from '../gantt-validation.js';

function recordPageOptions(options = {}) {
  const requested = Number(options?.limit);
  return { limit: Math.min(Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : 500, 5000), cursor: options?.cursor ?? null };
}

export function createMemoryRecordsDomain(ctx) {
  const {
    recordsBySpace,
    tasksById,
    idempotencyResults,
    requireSpace,
    requireMembership,
    getPublishedRevision,
    insertCommittedRecord,
    writeAudit,
  } = ctx;

  function listRecords(rawActor, spaceId, entityId, options = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const doc = getPublishedRevision(space).document;

    if (!doc.entities?.[entityId]) {
      throw new V3StoreError(404, 'ENTITY_NOT_FOUND', `Entity "${entityId}" not found.`);
    }
    if (getActorEntityAccess(doc, member.role, entityId) === 'none') {
      throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to entity "${entityId}".`);
    }
    const entityMap = recordsBySpace.get(spaceId)?.get(entityId);
    if (!entityMap) return [];
    const { limit, cursor } = recordPageOptions(options);
    return [...entityMap.values()].filter((r) => !r.archived)
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)) || String(b.id).localeCompare(String(a.id)))
      .filter((r) => !cursor || String(r.updated_at) < String(cursor.updated_at) || (String(r.updated_at) === String(cursor.updated_at) && String(r.id) < String(cursor.id)))
      .slice(0, limit).map(clone);
  }

  function executeRecordCreate(space, doc, entityId, normalizedValues, requestedByActor, updatedByActor) {
    const record = insertCommittedRecord(space, entityId, normalizedValues, {
      createdBy: requestedByActor.name,
      createdById: requestedByActor.id,
      updatedBy: updatedByActor.name,
      updatedById: updatedByActor.id,
    });
    writeAudit(space.id, updatedByActor.id, 'record.created', 'record', record.id, { entityId });
    return record;
  }

  function executeRecordUpdate(space, entityId, recordId, mergedValues, updatedByActor, expectedVersion = null) {
    const entityMap = recordsBySpace.get(space.id)?.get(entityId);
    const record = entityMap?.get(recordId);
    if (!record || record.archived) {
      throw new V3StoreError(404, 'RECORD_NOT_FOUND', `Record "${recordId}" not found.`);
    }
    if (expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== record.record_version) {
      throw new V3StoreError(409, 'VERSION_CONFLICT', `Record version conflict: expected ${expectedVersion}, actual ${record.record_version}.`);
    }
    record.values = clone(mergedValues);
    record.record_version += 1;
    record.updated_by = updatedByActor.name;
    record.updated_by_id = updatedByActor.id;
    record.updated_at = nowIso();
    writeAudit(space.id, updatedByActor.id, 'record.updated', 'record', record.id, {
      entityId,
      recordVersion: record.record_version,
    });
    return clone(record);
  }

  function createRecord(rawActor, spaceId, entityId, values, { idempotencyKey = null } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const doc = getPublishedRevision(space).document;
    const entity = doc.entities?.[entityId];
    if (!entity) throw new V3StoreError(404, 'ENTITY_NOT_FOUND', `Entity "${entityId}" not found.`);
    if (ACCESS_RANK[getActorEntityAccess(doc, member.role, entityId)] < ACCESS_RANK.use) {
      throw new V3StoreError(403, 'FORBIDDEN', `Write access required for entity "${entityId}".`);
    }

    if (idempotencyKey) {
      const idemKey = `${spaceId}:${entityId}:create:${idempotencyKey}`;
      if (idempotencyResults.has(idemKey)) return clone(idempotencyResults.get(idemKey));
    }

    const normalizedValues = normalizeRecordValues(entity, values, { partial: false });
    const existingEntityRecs = detectDependencyFieldIds({ id: entityId, ...entity }, normalizedValues).length
      ? [...(recordsBySpace.get(spaceId)?.get(entityId)?.values() || [])] : [];
    validateDependencyWrite({ records: existingEntityRecs, entityDef: { id: entityId, ...entity }, nextValues: normalizedValues });
    const matchingRule = (doc.approvalRules || []).find((rule) => {
      if (rule.entityId !== entityId) return false;
      const triggers = Array.isArray(rule.trigger) ? rule.trigger : ['create'];
      return triggers.includes('create') && evaluatePredicate(rule.predicate, normalizedValues);
    });

    if (matchingRule) {
      const task = {
        id: shortId('tsk'),
        spaceId: space.id,
        spaceName: space.name,
        kind: 'approval',
        status: 'awaiting_approval',
        ruleId: matchingRule.id,
        approverRole: matchingRule.approverRole || 'owner',
        naturalLanguage: matchingRule.naturalLanguage || null,
        operation: 'create',
        entityId,
        recordId: null,
        expectedVersion: null,
        payload: { values: clone(normalizedValues) },
        idempotencyKey: idempotencyKey || null,
        requestedBy: actor.id,
        requestedByName: actor.name,
        decidedBy: null,
        decidedByName: null,
        decidedAt: null,
        decisionNote: null,
        receipt: null,
        createdAt: nowIso(),
      };
      tasksById.set(task.id, task);
      writeAudit(space.id, actor.id, 'record.approval_requested', 'task', task.id, { entityId, ruleId: matchingRule.id });
      const result = { status: 'awaiting_approval', task: clone(task) };
      if (idempotencyKey) idempotencyResults.set(`${spaceId}:${entityId}:create:${idempotencyKey}`, clone(result));
      return result;
    }

    const record = executeRecordCreate(space, doc, entityId, normalizedValues, actor, actor);
    const result = { status: 'saved', record: clone(record) };
    if (idempotencyKey) idempotencyResults.set(`${spaceId}:${entityId}:create:${idempotencyKey}`, clone(result));
    return result;
  }

  function updateRecord(rawActor, spaceId, entityId, recordId, values, { expectedVersion = null } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const doc = getPublishedRevision(space).document;
    const entity = doc.entities?.[entityId];
    if (!entity) throw new V3StoreError(404, 'ENTITY_NOT_FOUND', `Entity "${entityId}" not found.`);
    if (ACCESS_RANK[getActorEntityAccess(doc, member.role, entityId)] < ACCESS_RANK.use) {
      throw new V3StoreError(403, 'FORBIDDEN', `Write access required for entity "${entityId}".`);
    }

    const entityMap = recordsBySpace.get(spaceId)?.get(entityId);
    const existing = entityMap?.get(recordId);
    if (!existing || existing.archived) {
      throw new V3StoreError(404, 'RECORD_NOT_FOUND', `Record "${recordId}" not found.`);
    }
    if (expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== existing.record_version) {
      throw new V3StoreError(409, 'VERSION_CONFLICT', `Record version conflict: expected ${expectedVersion}, actual ${existing.record_version}.`);
    }

    const mergedValues = normalizeRecordValues(entity, values, { partial: true, existingValues: existing.values });
    const existingEntityRecs = detectDependencyFieldIds({ id: entityId, ...entity }, mergedValues).length
      ? [...(recordsBySpace.get(spaceId)?.get(entityId)?.values() || [])] : [];
    validateDependencyWrite({ records: existingEntityRecs, entityDef: { id: entityId, ...entity }, recordId, nextValues: mergedValues });
    const matchingRule = (doc.approvalRules || []).find((rule) => {
      if (rule.entityId !== entityId) return false;
      const triggers = Array.isArray(rule.trigger) ? rule.trigger : ['create'];
      return triggers.includes('update') && evaluatePredicate(rule.predicate, mergedValues);
    });

    if (matchingRule) {
      const task = {
        id: shortId('tsk'),
        spaceId: space.id,
        spaceName: space.name,
        kind: 'approval',
        status: 'awaiting_approval',
        ruleId: matchingRule.id,
        approverRole: matchingRule.approverRole || 'owner',
        naturalLanguage: matchingRule.naturalLanguage || null,
        operation: 'update',
        entityId,
        recordId,
        expectedVersion: expectedVersion !== undefined && expectedVersion !== null ? Number(expectedVersion) : existing.record_version,
        payload: { values: clone(mergedValues) },
        idempotencyKey: null,
        requestedBy: actor.id,
        requestedByName: actor.name,
        decidedBy: null,
        decidedByName: null,
        decidedAt: null,
        decisionNote: null,
        receipt: null,
        createdAt: nowIso(),
      };
      tasksById.set(task.id, task);
      writeAudit(space.id, actor.id, 'record.approval_requested', 'task', task.id, { entityId, recordId, ruleId: matchingRule.id });
      return { status: 'awaiting_approval', task: clone(task) };
    }

    const updated = executeRecordUpdate(space, entityId, recordId, mergedValues, actor, expectedVersion);
    return { status: 'saved', record: updated };
  }

  function deleteRecord(rawActor, spaceId, entityId, recordId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const doc = getPublishedRevision(space).document;
    if (!doc.entities?.[entityId]) throw new V3StoreError(404, 'ENTITY_NOT_FOUND', `Entity "${entityId}" not found.`);
    if (ACCESS_RANK[getActorEntityAccess(doc, member.role, entityId)] < ACCESS_RANK.use) {
      throw new V3StoreError(403, 'FORBIDDEN', `Write access required for entity "${entityId}".`);
    }
    const entityMap = recordsBySpace.get(spaceId)?.get(entityId);
    const record = entityMap?.get(recordId);
    if (!record || record.archived) {
      throw new V3StoreError(404, 'RECORD_NOT_FOUND', `Record "${recordId}" not found.`);
    }
    record.archived = true;
    record.record_version += 1;
    record.updated_by = actor.name;
    record.updated_by_id = actor.id;
    record.updated_at = nowIso();
    writeAudit(space.id, actor.id, 'record.archived', 'record', record.id, { entityId });
    if (typeof ctx.getRelationsDomain === 'function') {
      ctx.getRelationsDomain()?.cleanupLinksForRecord?.(spaceId, recordId);
    }
    return { status: 'archived', record: clone(record) };
  }

  function runQuery(rawActor, spaceId, queryId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const doc = getPublishedRevision(space).document;
    const query = doc.queries?.[queryId];
    if (!query) throw new V3StoreError(404, 'QUERY_NOT_FOUND', `Query "${queryId}" not found.`);
    if (getActorQueryAccess(doc, member.role, queryId) === 'none') {
      throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to query "${queryId}".`);
    }

    const entityMap = recordsBySpace.get(spaceId)?.get(query.entityId);
    const activeRecords = entityMap ? [...entityMap.values()].filter((r) => !r.archived) : [];
    const referenceDate = new Date();
    const matching = query.filter
      ? activeRecords.filter((r) => evaluatePredicate(query.filter, r.values, referenceDate))
      : activeRecords;

    const aggregate = query.aggregate || 'rows';
    let value;
    if (aggregate === 'count') value = matching.length;
    else if (aggregate === 'sum') value = matching.reduce((acc, r) => acc + (Number(r.values?.[query.fieldId]) || 0), 0);
    else if (aggregate === 'avg') {
      const nums = matching.map((r) => Number(r.values?.[query.fieldId])).filter((v) => Number.isFinite(v));
      value = nums.length === 0 ? 0 : nums.reduce((a, b) => a + b, 0) / nums.length;
    } else if (aggregate === 'min') {
      const nums = matching.map((r) => Number(r.values?.[query.fieldId])).filter((v) => Number.isFinite(v));
      value = nums.length === 0 ? 0 : Math.min(...nums);
    } else if (aggregate === 'max') {
      const nums = matching.map((r) => Number(r.values?.[query.fieldId])).filter((v) => Number.isFinite(v));
      value = nums.length === 0 ? 0 : Math.max(...nums);
    } else value = matching.map(clone);

    return { queryId, entityId: query.entityId, aggregate, count: matching.length, value };
  }

  function exportEntityCsv(rawActor, spaceId, entityId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const doc = getPublishedRevision(space).document;
    const entity = doc.entities?.[entityId];
    if (!entity) throw new V3StoreError(404, 'ENTITY_NOT_FOUND', `Entity "${entityId}" not found.`);
    if (getActorEntityAccess(doc, member.role, entityId) === 'none') {
      throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to entity "${entityId}".`);
    }
    const fieldEntries = Object.entries(entity.fields || {});
    const headers = ['id', ...fieldEntries.map(([, def]) => def.label || def.slug), 'record_version', 'updated_by', 'updated_at'];
    const records = listRecords(actor, spaceId, entityId);
    const rows = [headers.map(escapeCsvCell).join(',')];
    for (const rec of records) {
      rows.push([rec.id, ...fieldEntries.map(([fieldId]) => rec.values?.[fieldId] ?? ''), rec.record_version, rec.updated_by, rec.updated_at].map(escapeCsvCell).join(','));
    }
    return { filename: `${entity.slug || entityId}.csv`, csv: rows.join('\n') };
  }

  return {
    listRecords,
    executeRecordCreate,
    executeRecordUpdate,
    createRecord,
    updateRecord,
    deleteRecord,
    runQuery,
    exportEntityCsv,
  };
}

export function createPostgresRecordsDomain(ctx) {
  const { pool, loadSpaceWithRole, loadRevisionDoc, getSpaceDetail, evaluateApprovalPredicate } = ctx;

  async function loadDependencyRecords(spaceId, entityId, entity, values) {
    if (detectDependencyFieldIds({ id: entityId, ...entity }, values).length === 0) return [];
    const { rows } = await pool.query(
      `SELECT id, values_json FROM public.space_records
       WHERE space_id = $1 AND entity_id = $2 AND archived = false
       ORDER BY id LIMIT 2001`,
      [spaceId, entityId]
    );
    if (rows.length > 2000) {
      throw new V3StoreError(409, 'DEPENDENCY_GRAPH_TOO_LARGE', 'Dependency graph exceeds the 2000-record validation limit.');
    }
    return rows.map((row) => ({ id: row.id, values: row.values_json }));
  }

  async function listRecords(rawActor, spaceId, entityId, options = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
    const doc = pubRev.document_json;
    if (!doc.entities?.[entityId]) throw new V3StoreError(404, 'ENTITY_NOT_FOUND', `Entity "${entityId}" not found.`);
    if (getActorEntityAccess(doc, spaceRow.member_role, entityId) === 'none') {
      throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to "${entityId}".`);
    }
    const { limit, cursor } = recordPageOptions(options);
    const hasCursor = cursor && cursor.updated_at && cursor.id;
    const { rows } = await pool.query(
      `SELECT * FROM public.space_records WHERE space_id = $1 AND entity_id = $2 AND archived = false
       ${hasCursor ? 'AND (updated_at, id) < ($3::timestamptz, $4)' : ''}
       ORDER BY updated_at DESC, id DESC LIMIT $${hasCursor ? 5 : 3}`,
      hasCursor ? [spaceId, entityId, cursor.updated_at, cursor.id, limit] : [spaceId, entityId, limit]
    );
    return rows.map((r) => formatRecordRow(r, actor.name));
  }

  async function createRecord(rawActor, spaceId, entityId, values, { idempotencyKey = null } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
    const doc = pubRev.document_json;
    const entity = doc.entities?.[entityId];
    if (!entity) throw new V3StoreError(404, 'ENTITY_NOT_FOUND', `Entity "${entityId}" not found.`);
    if (ACCESS_RANK[getActorEntityAccess(doc, spaceRow.member_role, entityId)] < ACCESS_RANK.use) {
      throw new V3StoreError(403, 'FORBIDDEN', `Write access required for "${entityId}".`);
    }
    const normalized = normalizeRecordValues(entity, values, { partial: false });
    const existingRecsForGraph = await loadDependencyRecords(spaceId, entityId, entity, normalized);
    validateDependencyWrite({ records: existingRecsForGraph, entityDef: { id: entityId, ...entity }, nextValues: normalized });
    const matchingRule = (doc.approvalRules || []).find((rule) => {
      if (rule.entityId !== entityId) return false;
      const triggers = Array.isArray(rule.trigger) ? rule.trigger : ['create'];
      return triggers.includes('create') && evaluateApprovalPredicate(rule.predicate, normalized);
    });
    if (matchingRule) {
      const taskId = shortId('tsk');
      const payload = { operation: 'create', entityId, values: normalized, naturalLanguage: matchingRule.naturalLanguage || '' };
      await pool.query(
        `INSERT INTO public.tasks (id, tenant_id, space_id, kind, status, rule_id, approver_role, payload_json, idempotency_key, requested_by, created_at)
         VALUES ($1, $2, $3, 'approval', 'awaiting_approval', $4, $5, $6::jsonb, $7, $8::uuid, now())`,
        [taskId, spaceRow.tenant_id, spaceId, matchingRule.id, matchingRule.approverRole || 'owner', JSON.stringify(payload), idempotencyKey || null, actor.uuid]
      );
      return {
        status: 'awaiting_approval',
        task: {
          id: taskId, spaceId, spaceName: spaceRow.name, kind: 'approval', status: 'awaiting_approval',
          ruleId: matchingRule.id, title: matchingRule.naturalLanguage || 'Approval requested',
          summary: matchingRule.naturalLanguage || 'Awaiting owner approval', requestedByName: actor.name,
          payload, createdAt: new Date().toISOString(),
        },
      };
    }
    const recId = shortId('rec');
    const rawDue =
      normalized.due_at ??
      normalized.dueDate ??
      normalized.due ??
      normalized.deadline ??
      normalized.targetDate ??
      normalized.date ??
      null;
    const parsedDue =
      typeof rawDue === 'string' && /^\d{4}-\d{2}-\d{2}/.test(rawDue.trim()) && !Number.isNaN(Date.parse(rawDue.trim()))
        ? new Date(rawDue.trim()).toISOString()
        : null;
    const { rows } = await pool.query(
      `INSERT INTO public.space_records (id, tenant_id, space_id, entity_id, values_json, retained_values, record_version, archived, due_at, created_by, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, '{}'::jsonb, 1, false, $6::timestamptz, $7::uuid, $7::uuid, now()) RETURNING *`,
      [recId, spaceRow.tenant_id, spaceId, entityId, JSON.stringify(normalized), parsedDue, actor.uuid]
    );
    return { status: 'saved', record: formatRecordRow(rows[0], actor.name) };
  }

  async function updateRecord(rawActor, spaceId, entityId, recordId, values, { expectedVersion = null } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
    const doc = pubRev.document_json;
    const entity = doc.entities?.[entityId];
    if (!entity) throw new V3StoreError(404, 'ENTITY_NOT_FOUND', `Entity "${entityId}" not found.`);
    if (ACCESS_RANK[getActorEntityAccess(doc, spaceRow.member_role, entityId)] < ACCESS_RANK.use) {
      throw new V3StoreError(403, 'FORBIDDEN', `Write access required for "${entityId}".`);
    }
    const existingRes = await pool.query(
      `SELECT * FROM public.space_records WHERE id = $1 AND space_id = $2 AND entity_id = $3 AND archived = false`,
      [recordId, spaceId, entityId]
    );
    if (!existingRes.rows.length) throw new V3StoreError(404, 'RECORD_NOT_FOUND', `Record "${recordId}" not found.`);
    const existing = existingRes.rows[0];
    if (expectedVersion !== null && expectedVersion !== undefined && Number(expectedVersion) !== Number(existing.record_version)) {
      throw new V3StoreError(409, 'VERSION_CONFLICT', `Expected version ${expectedVersion}, actual ${existing.record_version}.`);
    }
    const merged = normalizeRecordValues(entity, values, { partial: true, existingValues: existing.values_json || {} });
    const existingRecsForGraph = await loadDependencyRecords(spaceId, entityId, entity, merged);
    validateDependencyWrite({ records: existingRecsForGraph, entityDef: { id: entityId, ...entity }, recordId, nextValues: merged });
    const matchingRule = (doc.approvalRules || []).find((rule) => {
      if (rule.entityId !== entityId) return false;
      const triggers = Array.isArray(rule.trigger) ? rule.trigger : ['create'];
      return triggers.includes('update') && evaluateApprovalPredicate(rule.predicate, merged);
    });
    if (matchingRule) {
      const taskId = shortId('tsk');
      const payload = {
        operation: 'update', entityId, recordId,
        expectedVersion: expectedVersion ?? Number(existing.record_version || 1),
        values: merged, naturalLanguage: matchingRule.naturalLanguage || '',
      };
      await pool.query(
        `INSERT INTO public.tasks (id, tenant_id, space_id, kind, status, rule_id, approver_role, payload_json, requested_by, created_at)
         VALUES ($1, $2, $3, 'approval', 'awaiting_approval', $4, $5, $6::jsonb, $7::uuid, now())`,
        [taskId, spaceRow.tenant_id, spaceId, matchingRule.id, matchingRule.approverRole || 'owner', JSON.stringify(payload), actor.uuid]
      );
      return {
        status: 'awaiting_approval',
        task: {
          id: taskId, spaceId, spaceName: spaceRow.name, kind: 'approval', status: 'awaiting_approval',
          ruleId: matchingRule.id, title: matchingRule.naturalLanguage || 'Approval requested',
          summary: matchingRule.naturalLanguage || 'Awaiting owner approval', requestedByName: actor.name,
          payload, createdAt: new Date().toISOString(),
        },
      };
    }
    const rawDue =
      merged.due_at ??
      merged.dueDate ??
      merged.due ??
      merged.deadline ??
      merged.targetDate ??
      merged.date ??
      null;
    const parsedDue =
      typeof rawDue === 'string' && /^\d{4}-\d{2}-\d{2}/.test(rawDue.trim()) && !Number.isNaN(Date.parse(rawDue.trim()))
        ? new Date(rawDue.trim()).toISOString()
        : null;
    const { rows } = await pool.query(
      `UPDATE public.space_records SET values_json = $2::jsonb, due_at = $3::timestamptz, record_version = record_version + 1, updated_by = $4::uuid, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [recordId, JSON.stringify(merged), parsedDue, actor.uuid]
    );
    return { status: 'saved', record: formatRecordRow(rows[0], actor.name) };
  }

  async function deleteRecord(rawActor, spaceId, entityId, recordId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
    const doc = pubRev.document_json;
    if (ACCESS_RANK[getActorEntityAccess(doc, spaceRow.member_role, entityId)] < ACCESS_RANK.use) {
      throw new V3StoreError(403, 'FORBIDDEN', `Write access required for "${entityId}".`);
    }
    const res = await pool.query(
      `UPDATE public.space_records SET archived = true, updated_by = $4::uuid, updated_at = now()
       WHERE id = $1 AND space_id = $2 AND entity_id = $3 AND archived = false RETURNING id`,
      [recordId, spaceId, entityId, actor.uuid]
    );
    if (!res.rows.length) throw new V3StoreError(404, 'RECORD_NOT_FOUND', `Record "${recordId}" not found.`);
    if (typeof ctx.getRelationsDomain === 'function') {
      await ctx.getRelationsDomain()?.cleanupLinksForRecord?.(spaceId, recordId);
    }
    return { status: 'archived', recordId, deletedId: recordId };
  }

  async function runQuery(rawActor, spaceId, queryId) {
    const detail = await getSpaceDetail(rawActor, spaceId);
    if (!detail.queries[queryId]) throw new V3StoreError(404, 'QUERY_NOT_FOUND', `Query "${queryId}" not found.`);
    return detail.queries[queryId];
  }

  async function exportEntityCsv(rawActor, spaceId, entityId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
    const entity = pubRev.document_json.entities?.[entityId];
    if (!entity) throw new V3StoreError(404, 'ENTITY_NOT_FOUND', `Entity "${entityId}" not found.`);
    const records = await listRecords(actor, spaceId, entityId);
    const fieldEntries = Object.entries(entity.fields || {});
    const headers = ['id', ...fieldEntries.map(([, f]) => f.label || f.slug), 'record_version', 'updated_by', 'updated_at'];
    const rows = [headers.map(escapeCsvCell).join(',')];
    for (const r of records) {
      rows.push([
        r.id,
        ...fieldEntries.map(([fid]) => r.values?.[fid] ?? ''),
        r.record_version,
        r.updated_by,
        r.updated_at,
      ].map(escapeCsvCell).join(','));
    }
    return { filename: `${entity.slug || entityId}.csv`, csv: rows.join('\n') };
  }

  return { listRecords, createRecord, updateRecord, deleteRecord, runQuery, exportEntityCsv };
}
