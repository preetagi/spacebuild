import { V3StoreError } from './store/shared.js';

const DEP_FIELD_HINT = /(depend|block|parent|prereq|predecessor)/i;
const START_FIELD_HINT = /(start|begin|from_date)/i;
const END_FIELD_HINT = /(end|due|finish|target_date|to_date)/i;

function normalizeDepIds(raw) {
  if (raw == null || raw === '') return [];
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v || '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return [];
}

function parseDateMs(raw) {
  if (raw == null || raw === '') return null;
  const ms = Date.parse(String(raw));
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Finds dependency field IDs on an entity definition (or by heuristic field names).
 */
export function detectDependencyFieldIds(entityDef = null, sampleValues = {}) {
  const fieldIds = new Set();
  const fields = entityDef?.fields || {};
  for (const [fid, def] of Object.entries(fields)) {
    if (
      (def?.type === 'relation' && def?.relationTargetEntityId === entityDef?.id) ||
      DEP_FIELD_HINT.test(fid) ||
      DEP_FIELD_HINT.test(def?.label || '')
    ) {
      fieldIds.add(fid);
    }
  }
  for (const key of Object.keys(sampleValues || {})) {
    if (DEP_FIELD_HINT.test(key)) fieldIds.add(key);
  }
  return [...fieldIds];
}

/**
 * Validates dependency graph acyclicity (rejects self-loops & multi-hop cycles)
 * and start/end date range consistency before persisting a record write.
 */
export function validateDependencyWrite({
  records = [],
  entityDef = null,
  recordId = null,
  nextValues = {},
  explicitDependencyFieldId = null,
  explicitStartFieldId = null,
  explicitEndFieldId = null,
}) {
  const fields = entityDef?.fields || {};
  const startFieldId =
    explicitStartFieldId ||
    Object.keys(fields).find((fid) => (fields[fid]?.type === 'date' || fields[fid]?.type === 'datetime') && START_FIELD_HINT.test(fid)) ||
    Object.keys(nextValues || {}).find((fid) => START_FIELD_HINT.test(fid));
  const endFieldId =
    explicitEndFieldId ||
    Object.keys(fields).find((fid) => (fields[fid]?.type === 'date' || fields[fid]?.type === 'datetime') && END_FIELD_HINT.test(fid)) ||
    Object.keys(nextValues || {}).find((fid) => END_FIELD_HINT.test(fid));

  if (startFieldId && endFieldId && startFieldId !== endFieldId) {
    const startMs = parseDateMs(nextValues?.[startFieldId]);
    const endMs = parseDateMs(nextValues?.[endFieldId]);
    if (startMs !== null && endMs !== null && endMs < startMs) {
      throw new V3StoreError(
        400,
        'INVALID_DATE_RANGE',
        'End date cannot be earlier than start date.',
        { startFieldId, endFieldId }
      );
    }
  }

  const depFieldIds = explicitDependencyFieldId
    ? [explicitDependencyFieldId]
    : detectDependencyFieldIds(entityDef, nextValues);

  if (depFieldIds.length === 0) return { ok: true };

  // Build adjacency map: node -> dependencies[]
  for (const depFieldId of depFieldIds) {
    const adj = new Map();
    for (const rec of records) {
      if (!rec || rec.archived) continue;
      adj.set(rec.id, normalizeDepIds(rec.values?.[depFieldId]));
    }
    const targetId = recordId || '__new_record__';
    const nextDeps = normalizeDepIds(nextValues?.[depFieldId]);
    adj.set(targetId, nextDeps);

    // Self-loop check
    if (nextDeps.includes(targetId)) {
      throw new V3StoreError(
        400,
        'CYCLIC_DEPENDENCY',
        'A task cannot depend on itself.',
        { recordId: targetId, fieldId: depFieldId, cycle: [targetId, targetId] }
      );
    }

    // DFS cycle detection starting from targetId
    const visiting = new Set([targetId]);
    const visited = new Set();
    const stack = [];

    function dfs(node) {
      if (visiting.has(node)) {
        const cycleStart = stack.indexOf(node);
        const cycle = cycleStart >= 0 ? [...stack.slice(cycleStart), node] : [targetId, ...stack, node];
        throw new V3StoreError(
          400,
          'CYCLIC_DEPENDENCY',
          'This dependency creates a cycle between timeline items.',
          { recordId: targetId, fieldId: depFieldId, cycle }
        );
      }
      if (visited.has(node)) return;
      visiting.add(node);
      stack.push(node);
      const neighbors = adj.get(node) || [];
      for (const nxt of neighbors) {
        dfs(nxt);
      }
      stack.pop();
      visiting.delete(node);
      visited.add(node);
    }

    for (const dep of nextDeps) {
      dfs(dep);
    }
  }

  return { ok: true };
}
