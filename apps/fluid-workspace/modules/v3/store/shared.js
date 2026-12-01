import crypto from 'node:crypto';
import { redactRestrictedDocEmbeds } from '@space-mango/spec';

export { redactRestrictedDocEmbeds };

export const VALID_ROLES = new Set(['owner', 'editor', 'member', 'viewer']);
export const VALID_ACCESS = new Set(['none', 'view', 'use', 'shape']);
export const ACCESS_RANK = { none: 0, view: 1, use: 2, shape: 3 };
export const SHAPER_ROLES = new Set(['owner', 'editor']);
export const CONTRIBUTOR_ROLES = new Set(['owner', 'editor', 'member']);
export const VALID_TURN_STATUSES = new Set(['in_progress', 'completed', 'cancelled', 'failed']);
export const VALID_FIELD_TYPES_V4 = new Set([
  'string', 'textarea', 'number', 'currency', 'rating', 'progress',
  'boolean', 'date', 'datetime', 'email', 'url', 'tags', 'image',
  'relation', 'attachments',
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const DEMO_ACTORS = {
  usr_john: { id: 'usr_john', name: 'John' },
  usr_ravi: { id: 'usr_ravi', name: 'Ravi' },
  usr_rahul: { id: 'usr_rahul', name: 'Rahul' },
};

export class V3StoreError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'V3StoreError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

export function nowIso() {
  return new Date().toISOString();
}

export function shortId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

export function actorToUuid(rawId) {
  const s = String(rawId || 'usr_local').trim();
  if (UUID_RE.test(s)) return s.toLowerCase();
  const hex = crypto.createHash('sha256').update(`space-mango-actor:v1:${s}`).digest('hex').slice(0, 32).split('');
  hex[12] = '5';
  hex[16] = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const h = hex.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function normalizeActor(actor) {
  if (!actor) {
    throw new V3StoreError(401, 'UNAUTHORIZED', 'Authentication is required.');
  }
  if (typeof actor === 'string') {
    const id = actor.trim();
    if (!id) {
      throw new V3StoreError(401, 'UNAUTHORIZED', 'Authentication is required.');
    }
    const demo = DEMO_ACTORS[id];
    return { id, uuid: actorToUuid(id), name: demo ? demo.name : id, email: '' };
  }
  if (typeof actor === 'object') {
    const rawId = actor.id || actor.subject || actor.email;
    if (typeof rawId === 'string' && rawId.trim()) {
      const id = rawId.trim();
      const demo = DEMO_ACTORS[id];
      const name = typeof actor.name === 'string' && actor.name.trim()
        ? actor.name.trim()
        : (demo ? demo.name : (actor.email || id));
      return { id, uuid: actorToUuid(id), name, email: actor.email || '' };
    }
  }
  throw new V3StoreError(401, 'UNAUTHORIZED', 'Invalid actor principal.');
}

export function getCardAccess(card, role) {
  const access = card?.permissions?.[role] ?? (role === 'owner' ? 'shape' : 'none');
  return VALID_ACCESS.has(access) ? access : 'none';
}

export function isOwnerOnlyPrivateCard(card) {
  const perms = card?.permissions || {};
  return (
    (perms.editor ?? 'none') === 'none' &&
    (perms.member ?? 'none') === 'none' &&
    (perms.viewer ?? 'none') === 'none'
  );
}

export function collectCardEntityIds(card, queries = {}) {
  const entityIds = new Set();
  if (card?.entityId) entityIds.add(card.entityId);
  function visitBlock(block) {
    if (!block || typeof block !== 'object') return;
    if (block?.props?.entityId) entityIds.add(block.props.entityId);
    if (Array.isArray(block?.props?.boundEntityIds)) {
      for (const eid of block.props.boundEntityIds) {
        if (eid) entityIds.add(eid);
      }
    }
    if (block?.props?.queryId && queries[block.props.queryId]?.entityId) {
      entityIds.add(queries[block.props.queryId].entityId);
    }
    if (block?.props?.targetQueryId && queries[block.props.targetQueryId]?.entityId) {
      entityIds.add(queries[block.props.targetQueryId].entityId);
    }
    if (Array.isArray(block?.props?.queryIds)) {
      for (const qId of block.props.queryIds) {
        if (queries[qId]?.entityId) entityIds.add(queries[qId].entityId);
      }
    }
    for (const item of block?.props?.items || []) {
      if (item?.queryId && queries[item.queryId]?.entityId) {
        entityIds.add(queries[item.queryId].entityId);
      }
    }
    if (Array.isArray(block.children)) {
      for (const child of block.children) visitBlock(child);
    }
  }
  for (const view of card?.views || []) {
    if (view?.entityId) entityIds.add(view.entityId);
    if (view?.badgeQueryId && queries[view.badgeQueryId]?.entityId) {
      entityIds.add(queries[view.badgeQueryId].entityId);
    }
    for (const block of view?.blocks || []) visitBlock(block);
  }
  if (card?.minimizedTile?.statusQueryId && queries[card.minimizedTile.statusQueryId]?.entityId) {
    entityIds.add(queries[card.minimizedTile.statusQueryId].entityId);
  }
  return entityIds;
}

export function collectCardQueryIds(card) {
  const queryIds = new Set();
  if (card?.minimizedTile?.statusQueryId) queryIds.add(card.minimizedTile.statusQueryId);
  function visitBlock(block) {
    if (!block || typeof block !== 'object') return;
    if (block?.props?.queryId) queryIds.add(block.props.queryId);
    if (block?.props?.targetQueryId) queryIds.add(block.props.targetQueryId);
    if (Array.isArray(block?.props?.queryIds)) {
      for (const qId of block.props.queryIds) {
        if (qId) queryIds.add(qId);
      }
    }
    for (const item of block?.props?.items || []) {
      if (item?.queryId) queryIds.add(item.queryId);
    }
    if (Array.isArray(block.children)) {
      for (const child of block.children) visitBlock(child);
    }
  }
  for (const view of card?.views || []) {
    if (view?.badgeQueryId) queryIds.add(view.badgeQueryId);
    for (const block of view?.blocks || []) visitBlock(block);
  }
  return queryIds;
}

export function getActorEntityAccess(doc, role, entityId) {
  if (role === 'owner') return 'shape';
  let best = 'none';
  for (const card of doc?.cards || []) {
    const access = getCardAccess(card, role);
    if (access === 'none') continue;
    const entIds = collectCardEntityIds(card, doc?.queries);
    if (entIds.has(entityId) && ACCESS_RANK[access] > ACCESS_RANK[best]) {
      best = access;
    }
  }
  return best;
}

export function getActorQueryAccess(doc, role, queryId) {
  if (role === 'owner') return 'shape';
  const query = doc?.queries?.[queryId];
  if (!query) return 'none';
  let best = 'none';
  for (const card of doc?.cards || []) {
    const access = getCardAccess(card, role);
    if (access === 'none') continue;
    const queryIds = collectCardQueryIds(card);
    const entityIds = collectCardEntityIds(card, doc?.queries);
    if ((queryIds.has(queryId) || entityIds.has(query.entityId)) && ACCESS_RANK[access] > ACCESS_RANK[best]) {
      best = access;
    }
  }
  return best;
}

export function filterDocumentForRole(doc, role, { allowedCardId = null } = {}) {
  const safeDoc = clone(doc || {});
  const visibleCards = (safeDoc.cards || [])
    .filter((c) => {
      if (allowedCardId && c.id !== allowedCardId) return false;
      return getCardAccess(c, role) !== 'none';
    })
    .map((c) => ({ ...c, access: getCardAccess(c, role) }));
  const exposedEntities = new Set();
  const exposedQueries = new Set();
  for (const c of visibleCards) {
    for (const e of collectCardEntityIds(c, safeDoc.queries)) exposedEntities.add(e);
    for (const q of collectCardQueryIds(c)) exposedQueries.add(q);
  }
  const entities = {};
  for (const [k, v] of Object.entries(safeDoc.entities || {})) {
    if (role === 'owner' || exposedEntities.has(k)) entities[k] = v;
  }
  const queries = {};
  for (const [k, v] of Object.entries(safeDoc.queries || {})) {
    if (role === 'owner' || exposedQueries.has(k) || exposedEntities.has(v.entityId)) queries[k] = v;
  }
  return {
    ...safeDoc,
    cards: visibleCards,
    entities,
    queries,
  };
}

export function resolveDynamicToken(rawValue, referenceDate = new Date()) {
  if (typeof rawValue !== 'string') return rawValue;
  const match = rawValue.match(/^\$today(?:([+-]\d+)d)?$/);
  if (!match) return rawValue;
  const offsetDays = match[1] ? Number.parseInt(match[1], 10) : 0;
  const dt = new Date(Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate() + offsetDays
  ));
  return dt.toISOString().slice(0, 10);
}

export function compareValues(left, right) {
  if (left === undefined || left === null) return null;
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  if (typeof left === 'string' && typeof right === 'string') {
    const isoDatePrefix = /^\d{4}-\d{2}-\d{2}/;
    if (isoDatePrefix.test(left) && isoDatePrefix.test(right)) {
      const l = left.slice(0, 10);
      const r = right.slice(0, 10);
      return l < r ? -1 : l > r ? 1 : 0;
    }
    return left < right ? -1 : left > right ? 1 : 0;
  }
  const lNum = Number(left);
  const rNum = Number(right);
  if (!Number.isNaN(lNum) && !Number.isNaN(rNum)) return lNum - rNum;
  return String(left).localeCompare(String(right));
}

export function evaluatePredicate(predicate, values, referenceDate = new Date()) {
  if (!predicate || typeof predicate !== 'object') return true;
  const op = predicate.op;
  if (op === 'and') {
    const children = predicate.children || predicate.predicates || predicate.conditions || predicate.args || [];
    return children.every((child) => evaluatePredicate(child, values, referenceDate));
  }
  if (op === 'or') {
    const children = predicate.children || predicate.predicates || predicate.conditions || predicate.args || [];
    return children.some((child) => evaluatePredicate(child, values, referenceDate));
  }
  const fieldId = predicate.fieldId;
  const actual = fieldId ? values?.[fieldId] : undefined;
  const expected = resolveDynamicToken(predicate.value, referenceDate);

  switch (op) {
    case 'eq': return actual === expected;
    case 'ne':
    case 'neq': return actual !== expected;
    case 'in':
      if (!Array.isArray(expected)) return false;
      return Array.isArray(actual) ? actual.some((item) => expected.includes(item)) : expected.includes(actual);
    case 'contains':
      return Array.isArray(actual)
        ? actual.some((item) => String(item ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase()))
        : String(actual ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase());
    case 'lt': { const c = compareValues(actual, expected); return c !== null && c < 0; }
    case 'lte': { const c = compareValues(actual, expected); return c !== null && c <= 0; }
    case 'gt': { const c = compareValues(actual, expected); return c !== null && c > 0; }
    case 'gte': { const c = compareValues(actual, expected); return c !== null && c >= 0; }
    default:
      throw new V3StoreError(400, 'INVALID_PREDICATE_OP', `Unsupported predicate operator: ${String(op)}`);
  }
}

export function computeQueryResult(queryId, queryDef, records) {
  const matched = (records || []).filter((r) => evaluatePredicate(queryDef.filter, r.values));
  let value = 0;
  if (queryDef.aggregate === 'count') {
    value = matched.length;
  } else {
    const nums = matched.map((r) => Number(r.values?.[queryDef.fieldId])).filter((n) => Number.isFinite(n));
    if (nums.length > 0) {
      if (queryDef.aggregate === 'sum') value = nums.reduce((a, b) => a + b, 0);
      else if (queryDef.aggregate === 'avg') value = Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2));
      else if (queryDef.aggregate === 'min') value = Math.min(...nums);
      else if (queryDef.aggregate === 'max') value = Math.max(...nums);
    }
  }
  return { queryId, value, count: matched.length, computedAt: nowIso() };
}

export function normalizeRecordValues(entity, inputValues, { partial = false, existingValues = {} } = {}) {
  if (!inputValues || typeof inputValues !== 'object' || Array.isArray(inputValues)) {
    throw new V3StoreError(400, 'INVALID_VALUES', 'Record values must be a plain object.');
  }
  const fields = entity?.fields || {};
  const slugToFieldId = new Map();
  for (const [fieldId, fieldDef] of Object.entries(fields)) {
    if (fieldDef?.slug) slugToFieldId.set(fieldDef.slug, fieldId);
  }

  const normalized = partial ? { ...existingValues } : {};
  for (const [rawKey, rawVal] of Object.entries(inputValues)) {
    const targetFieldId = fields[rawKey] ? rawKey : slugToFieldId.get(rawKey);
    if (!targetFieldId || rawVal === undefined) continue;
    const fieldDef = fields[targetFieldId];
    const fieldType = fieldDef.type || 'string';
    const fieldLabel = fieldDef.label || targetFieldId;

    if (fieldType === 'tags' || fieldType === 'attachments') {
      if (rawVal === null || rawVal === '') {
        normalized[targetFieldId] = [];
      } else if (Array.isArray(rawVal)) {
        normalized[targetFieldId] = [...new Set(rawVal.map((item) => String(item ?? '').trim()).filter(Boolean))];
      } else {
        normalized[targetFieldId] = [...new Set(String(rawVal).split(',').map((s) => s.trim()).filter(Boolean))];
      }
      continue;
    }
    if (fieldType === 'relation') {
      if (rawVal === null || rawVal === '') {
        normalized[targetFieldId] = fieldDef.relationCardinality === 'one' ? null : [];
      } else if (fieldDef.relationCardinality === 'one') {
        normalized[targetFieldId] = Array.isArray(rawVal) ? (String(rawVal[0] ?? '').trim() || null) : String(rawVal).trim();
      } else if (Array.isArray(rawVal)) {
        normalized[targetFieldId] = [...new Set(rawVal.map((item) => String(item ?? '').trim()).filter(Boolean))];
      } else {
        normalized[targetFieldId] = [...new Set(String(rawVal).split(',').map((s) => s.trim()).filter(Boolean))];
      }
      continue;
    }
    if (rawVal === null || rawVal === '') {
      normalized[targetFieldId] = null;
      continue;
    }
    if (fieldType === 'number' || fieldType === 'currency') {
      const num = typeof rawVal === 'number' ? rawVal : Number(rawVal);
      if (!Number.isFinite(num)) throw new V3StoreError(400, 'VALIDATION_ERROR', `Field "${fieldLabel}" must be a finite number.`);
      if (typeof fieldDef.minimum === 'number' && num < fieldDef.minimum) throw new V3StoreError(400, 'VALIDATION_ERROR', `Field "${fieldLabel}" must be >= ${fieldDef.minimum}.`);
      if (typeof fieldDef.maximum === 'number' && num > fieldDef.maximum) throw new V3StoreError(400, 'VALIDATION_ERROR', `Field "${fieldLabel}" must be <= ${fieldDef.maximum}.`);
      normalized[targetFieldId] = num;
    } else if (fieldType === 'rating') {
      const num = typeof rawVal === 'number' ? rawVal : Number(rawVal);
      if (!Number.isFinite(num)) throw new V3StoreError(400, 'VALIDATION_ERROR', `Field "${fieldLabel}" must be a number.`);
      const maxRating = Number.isFinite(Number(fieldDef.maxRating)) && Number(fieldDef.maxRating) > 0 ? Number(fieldDef.maxRating) : 5;
      normalized[targetFieldId] = Math.max(0, Math.min(maxRating, num));
    } else if (fieldType === 'progress') {
      const num = typeof rawVal === 'number' ? rawVal : Number(rawVal);
      if (!Number.isFinite(num)) throw new V3StoreError(400, 'VALIDATION_ERROR', `Field "${fieldLabel}" must be a number.`);
      normalized[targetFieldId] = Math.max(0, Math.min(100, num));
    } else if (fieldType === 'boolean') {
      if (typeof rawVal === 'boolean') normalized[targetFieldId] = rawVal;
      else if (typeof rawVal === 'string') {
        const lower = rawVal.trim().toLowerCase();
        normalized[targetFieldId] = lower === 'true' || lower === '1' || lower === 'yes';
      } else normalized[targetFieldId] = Boolean(rawVal);
    } else if (fieldType === 'string') {
      const str = String(rawVal);
      if (Array.isArray(fieldDef.options) && fieldDef.options.length > 0 && !fieldDef.options.includes(str)) {
        throw new V3StoreError(400, 'VALIDATION_ERROR', `Field "${fieldLabel}" must be one of: ${fieldDef.options.join(', ')}.`);
      }
      normalized[targetFieldId] = str;
    } else if (fieldType === 'url' || fieldType === 'image') {
      const str = String(rawVal).trim();
      if (/^\s*javascript:/i.test(str)) throw new V3StoreError(400, 'VALIDATION_ERROR', `Field "${fieldLabel}" contains an invalid URL.`);
      normalized[targetFieldId] = str;
    } else {
      normalized[targetFieldId] = String(rawVal).trim();
    }
  }

  for (const [fieldId, fieldDef] of Object.entries(fields)) {
    if (fieldDef.required) {
      const val = normalized[fieldId];
      if (val === undefined || val === null || val === '' || (Array.isArray(val) && val.length === 0)) {
        throw new V3StoreError(400, 'VALIDATION_ERROR', `Missing required field: ${fieldDef.label || fieldId}.`);
      }
    }
  }
  return normalized;
}

export function escapeCsvCell(value) {
  if (value === undefined || value === null) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

export function buildDefaultDocument(doc, spaceId) {
  return {
    format: 'space-mango-document',
    version: doc?.version || '3.5',
    spaceId,
    name: String(doc?.name || 'Untitled Space').trim(),
    subtitle: doc?.subtitle ? String(doc.subtitle) : undefined,
    headline: doc?.headline ? String(doc.headline) : undefined,
    icon: doc?.icon || 'sparkles',
    theme: doc?.theme || 'cream',
    companion: doc?.companion ? clone(doc.companion) : undefined,
    remixable: doc?.remixable !== false,
    outcomes: Array.isArray(doc?.outcomes) ? clone(doc.outcomes) : [],
    entities: clone(doc?.entities || {}),
    docs: clone(doc?.docs || {}),
    queries: clone(doc?.queries || {}),
    actions: clone(doc?.actions || {}),
    approvalRules: clone(doc?.approvalRules || []),
    aiTasks: clone(doc?.aiTasks || {}),
    cards: clone(doc?.cards || []),
  };
}

export function formatRecordRow(row, actorNameFallback = 'Member') {
  const ts = row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at || nowIso());
  return {
    id: row.id,
    spaceId: row.space_id,
    entityId: row.entity_id,
    values: row.values_json || {},
    retainedValues: row.retained_values || {},
    retained_values: row.retained_values || {},
    recordVersion: Number(row.record_version || 1),
    record_version: Number(row.record_version || 1),
    archived: Boolean(row.archived),
    createdBy: row.created_by,
    created_by: row.created_by || actorNameFallback,
    createdByName: actorNameFallback,
    updatedBy: row.updated_by,
    updated_by: row.updated_by || actorNameFallback,
    updatedByName: actorNameFallback,
    updatedAt: ts,
    updated_at: ts,
  };
}

export function formatDocRow(row, exposedEntities, exposedQueries) {
  const safeJson = redactRestrictedDocEmbeds(row.doc_json || { type: 'doc', content: [] }, exposedEntities, exposedQueries);
  return {
    id: row.id,
    spaceId: row.space_id,
    cardId: row.card_id,
    title: row.title,
    docJson: safeJson,
    doc_json: safeJson,
    markdownCache: row.markdown_cache || '',
    markdown_cache: row.markdown_cache || '',
    recordVersion: Number(row.record_version || 1),
    record_version: Number(row.record_version || 1),
    updatedBy: row.updated_by,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at || nowIso()),
  };
}

export function formatMessageRow(m) {
  const blocks = Array.isArray(m.blocks_json) ? clone(m.blocks_json) : [];
  return {
    id: m.id,
    threadId: m.thread_id,
    sequence: Number(m.sequence),
    role: m.role,
    authorUserId: m.author_user_id,
    activeSpaceId: m.active_space_id || null,
    openCardIds: Array.isArray(m.open_card_ids) ? m.open_card_ids : [],
    content: m.content ?? '',
    blocks,
    blocksJson: clone(blocks),
    turnId: m.turn_id || null,
    status: m.status || 'completed',
    revision: Number(m.revision || 1),
    clientId: m.client_id || null,
    parentMessageId: m.parent_message_id || null,
    createdAt: m.created_at instanceof Date ? m.created_at.toISOString() : String(m.created_at),
  };
}

export function formatJobRow(row) {
  return {
    id: row.id,
    spaceId: row.space_id || row.result_json?.spaceId || null,
    spaceName: row.receipt_json?.spaceName || row.result_json?.document?.name || null,
    kind: row.kind,
    status: row.status,
    progressStage: row.progress_stage,
    agentIcon: row.agent_icon || 'constellation',
    title: row.title || row.payload_json?.prompt || row.payload_json?.title || 'Building Space…',
    payload: row.payload_json || {},
    contextSnapshot: row.context_snapshot || {},
    result: row.result_json || null,
    receipt: row.receipt_json || null,
    error: row.error_text || null,
    dependsOnTaskId: row.depends_on_task_id || null,
    threadId: row.thread_id || row.context_snapshot?.threadId || row.payload_json?.threadId || null,
    messageId: row.message_id || row.context_snapshot?.messageId || row.payload_json?.messageId || null,
    requestedBy: row.user_id || null,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}
