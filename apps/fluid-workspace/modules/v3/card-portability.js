import crypto from 'node:crypto';
import { V3StoreError } from './store.js';

const SHAPER_ROLES = new Set(['owner', 'editor']);

// Per-store isolated fallback when operating against a V3 store without native home_pins methods
const fallbackPinsByStore = new WeakMap();

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function shortId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function assertStore(store) {
  if (!store || typeof store !== 'object') {
    throw new V3StoreError(500, 'INVALID_STORE', 'Store instance is required.');
  }
}

function extractActorId(actor) {
  if (!actor) {
    throw new V3StoreError(401, 'UNAUTHORIZED', 'Authentication is required.');
  }
  const id = typeof actor === 'string' ? actor.trim() : String(actor.id || actor.subject || '').trim();
  if (!id) {
    throw new V3StoreError(401, 'UNAUTHORIZED', 'Authentication is required.');
  }
  return id;
}

function getFallbackActorPins(store, actorId) {
  let byActor = fallbackPinsByStore.get(store);
  if (!byActor) {
    byActor = new Map();
    fallbackPinsByStore.set(store, byActor);
  }
  let pins = byActor.get(actorId);
  if (!pins) {
    pins = [];
    byActor.set(actorId, pins);
  }
  return pins;
}

async function persistSpaceDocument(store, actor, spaceId, nextDoc) {
  if (typeof store.updateSpaceDocumentDirect === 'function') {
    await store.updateSpaceDocumentDirect(actor, spaceId, nextDoc);
    return;
  }
  await store.saveDraft(actor, spaceId, nextDoc);
  if (typeof store.publishSpace === 'function') {
    await store.publishSpace(actor, spaceId);
  } else {
    await store.publishDraft(actor, spaceId);
  }
}

function collectPredicateRefs(predicate, fieldIdsOut) {
  if (!predicate || typeof predicate !== 'object') return;
  if (predicate.fieldId) {
    fieldIdsOut.add(predicate.fieldId);
  }
  for (const branchKey of ['predicates', 'children', 'conditions', 'args']) {
    if (Array.isArray(predicate[branchKey])) {
      for (const child of predicate[branchKey]) {
        collectPredicateRefs(child, fieldIdsOut);
      }
    }
  }
}

function collectPropsRefs(props, entityIds, queryIds, aiTaskIds) {
  if (!props || typeof props !== 'object') return;
  if (typeof props.entityId === 'string' && props.entityId) entityIds.add(props.entityId);
  if (typeof props.queryId === 'string' && props.queryId) queryIds.add(props.queryId);
  if (typeof props.aiTaskId === 'string' && props.aiTaskId) aiTaskIds.add(props.aiTaskId);
  if (Array.isArray(props.queryIds)) {
    for (const qId of props.queryIds) {
      if (typeof qId === 'string' && qId) queryIds.add(qId);
    }
  }
  if (Array.isArray(props.boundEntityIds)) {
    for (const eId of props.boundEntityIds) {
      if (typeof eId === 'string' && eId) entityIds.add(eId);
    }
  }
  if (Array.isArray(props.items)) {
    for (const item of props.items) {
      if (typeof item?.queryId === 'string' && item.queryId) queryIds.add(item.queryId);
    }
  }
  if (props.props && typeof props.props === 'object') {
    collectPropsRefs(props.props, entityIds, queryIds, aiTaskIds);
  }
}

function collectDocJsonRefs(node, entityIds, queryIds, aiTaskIds) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'spaceEmbed' && node.attrs) {
    collectPropsRefs(node.attrs, entityIds, queryIds, aiTaskIds);
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      collectDocJsonRefs(child, entityIds, queryIds, aiTaskIds);
    }
  }
}

/**
 * Transitively gathers all entity, query, Living Doc, approval rule, and AI task IDs
 * referenced by one Card across its views, blocks, custom widgets, and embedded Living Docs.
 */
function collectCardDependencies(card, doc, docsById = {}) {
  const entityIds = new Set();
  const queryIds = new Set();
  const docIds = new Set();
  const aiTaskIds = new Set();

  if (typeof card.entityId === 'string' && card.entityId) entityIds.add(card.entityId);
  if (typeof card.docId === 'string' && card.docId) docIds.add(card.docId);
  if (typeof card.minimizedTile?.statusQueryId === 'string' && card.minimizedTile.statusQueryId) {
    queryIds.add(card.minimizedTile.statusQueryId);
  }

  for (const view of card.views || []) {
    if (typeof view.entityId === 'string' && view.entityId) entityIds.add(view.entityId);
    if (typeof view.docId === 'string' && view.docId) docIds.add(view.docId);
    if (typeof view.badgeQueryId === 'string' && view.badgeQueryId) queryIds.add(view.badgeQueryId);
    for (const block of view.blocks || []) {
      if (typeof block.props?.docId === 'string' && block.props.docId) docIds.add(block.props.docId);
      collectPropsRefs(block.props, entityIds, queryIds, aiTaskIds);
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    const prevCounts = `${entityIds.size}:${queryIds.size}:${docIds.size}`;

    for (const dId of [...docIds]) {
      const docRec = docsById[dId];
      if (docRec?.docJson || docRec?.doc_json) {
        collectDocJsonRefs(docRec.docJson || docRec.doc_json, entityIds, queryIds, aiTaskIds);
      }
    }

    for (const qId of [...queryIds]) {
      const qDef = doc.queries?.[qId];
      if (qDef?.entityId) {
        entityIds.add(qDef.entityId);
      }
    }

    for (const [qId, qDef] of Object.entries(doc.queries || {})) {
      if (qDef?.entityId && entityIds.has(qDef.entityId)) {
        queryIds.add(qId);
      }
    }

    for (const tId of [...aiTaskIds]) {
      const tDef = doc.aiTasks?.[tId];
      if (tDef?.targetEntityId) {
        entityIds.add(tDef.targetEntityId);
      }
    }

    const nextCounts = `${entityIds.size}:${queryIds.size}:${docIds.size}`;
    changed = nextCounts !== prevCounts;
  }

  const approvalRules = (doc.approvalRules || []).filter((rule) => entityIds.has(rule.entityId));

  return { entityIds, queryIds, docIds, aiTaskIds, approvalRules };
}

function buildRemapTables(deps, card, sourceDoc, targetDoc, targetDocsById, { forceFreshIds = false } = {}) {
  const cardId =
    forceFreshIds || (targetDoc.cards || []).some((c) => c.id === card.id)
      ? shortId('crd')
      : card.id;

  const entityIdMap = new Map();
  const fieldIdMapByEntity = new Map();
  const flatFieldIdMap = new Map();

  for (const oldEid of deps.entityIds) {
    const ent = sourceDoc.entities?.[oldEid];
    if (!ent) continue;
    const collides = Boolean(targetDoc.entities?.[oldEid]);
    const remapEntity = forceFreshIds || collides;
    const newEid = remapEntity ? shortId('ent') : oldEid;
    entityIdMap.set(oldEid, newEid);

    const fieldMap = new Map();
    for (const oldFid of Object.keys(ent.fields || {})) {
      const newFid = remapEntity ? shortId('fld') : oldFid;
      fieldMap.set(oldFid, newFid);
      if (!flatFieldIdMap.has(oldFid)) {
        flatFieldIdMap.set(oldFid, newFid);
      }
    }
    fieldIdMapByEntity.set(oldEid, fieldMap);
  }

  const queryIdMap = new Map();
  for (const oldQid of deps.queryIds) {
    if (!sourceDoc.queries?.[oldQid]) continue;
    const collides = Boolean(targetDoc.queries?.[oldQid]);
    queryIdMap.set(oldQid, forceFreshIds || collides ? shortId('qry') : oldQid);
  }

  const docIdMap = new Map();
  for (const oldDid of deps.docIds) {
    const collides = Boolean(targetDoc.docs?.[oldDid] || targetDocsById?.[oldDid]);
    docIdMap.set(oldDid, forceFreshIds || collides ? shortId('doc') : oldDid);
  }

  const aiTaskIdMap = new Map();
  for (const oldTid of deps.aiTaskIds) {
    if (!sourceDoc.aiTasks?.[oldTid]) continue;
    const collides = Boolean(targetDoc.aiTasks?.[oldTid]);
    aiTaskIdMap.set(oldTid, forceFreshIds || collides ? shortId('ai') : oldTid);
  }

  const ruleIdMap = new Map();
  for (const rule of deps.approvalRules) {
    const collides = (targetDoc.approvalRules || []).some((r) => r.id === rule.id);
    ruleIdMap.set(rule.id, forceFreshIds || collides ? shortId('rule') : rule.id);
  }

  return {
    cardId,
    entityIdMap,
    fieldIdMapByEntity,
    flatFieldIdMap,
    queryIdMap,
    docIdMap,
    aiTaskIdMap,
    ruleIdMap,
  };
}

function mapFieldId(fieldId, entityId, remaps) {
  if (!fieldId) return fieldId;
  if (entityId && remaps.fieldIdMapByEntity.has(entityId)) {
    const scoped = remaps.fieldIdMapByEntity.get(entityId).get(fieldId);
    if (scoped) return scoped;
  }
  return remaps.flatFieldIdMap.get(fieldId) || fieldId;
}

function remapPredicate(predicate, entityId, remaps) {
  if (!predicate || typeof predicate !== 'object') return predicate;
  const next = clone(predicate);
  if (next.fieldId) {
    next.fieldId = mapFieldId(next.fieldId, entityId, remaps);
  }
  for (const branchKey of ['predicates', 'children', 'conditions', 'args']) {
    if (Array.isArray(next[branchKey])) {
      next[branchKey] = next[branchKey].map((child) => remapPredicate(child, entityId, remaps));
    }
  }
  return next;
}

function remapTextIdentifiers(text, remaps) {
  if (typeof text !== 'string' || !text) return text;
  let out = text;
  const maps = [remaps.entityIdMap, remaps.queryIdMap, remaps.docIdMap, remaps.aiTaskIdMap, remaps.flatFieldIdMap];
  for (const map of maps) {
    for (const [oldId, newId] of map.entries()) {
      if (oldId !== newId && /^(ent|fld|qry|doc|ai)_/.test(oldId)) {
        out = out.replace(new RegExp(`\\b${escapeRegExp(oldId)}\\b`, 'g'), newId);
      }
    }
  }
  return out;
}

function remapPropsObject(rawProps, fallbackEntityId, remaps) {
  if (!rawProps || typeof rawProps !== 'object') return rawProps;
  const props = clone(rawProps);
  const oldEntityId = typeof props.entityId === 'string' ? props.entityId : fallbackEntityId;

  if (typeof props.entityId === 'string' && remaps.entityIdMap.has(props.entityId)) {
    props.entityId = remaps.entityIdMap.get(props.entityId);
  }
  if (typeof props.queryId === 'string' && remaps.queryIdMap.has(props.queryId)) {
    props.queryId = remaps.queryIdMap.get(props.queryId);
  }
  if (typeof props.docId === 'string' && remaps.docIdMap.has(props.docId)) {
    props.docId = remaps.docIdMap.get(props.docId);
  }
  if (typeof props.aiTaskId === 'string' && remaps.aiTaskIdMap.has(props.aiTaskId)) {
    props.aiTaskId = remaps.aiTaskIdMap.get(props.aiTaskId);
  }
  if (Array.isArray(props.queryIds)) {
    props.queryIds = props.queryIds.map((qId) => remaps.queryIdMap.get(qId) || qId);
  }
  if (Array.isArray(props.boundEntityIds)) {
    props.boundEntityIds = props.boundEntityIds.map((eId) => remaps.entityIdMap.get(eId) || eId);
  }
  if (Array.isArray(props.items)) {
    props.items = props.items.map((item) => {
      if (!item || typeof item !== 'object') return item;
      return {
        ...item,
        ...(item.queryId && remaps.queryIdMap.has(item.queryId) ? { queryId: remaps.queryIdMap.get(item.queryId) } : {}),
      };
    });
  }

  for (const [key, val] of Object.entries(props)) {
    if ((key === 'fieldId' || key.endsWith('FieldId')) && typeof val === 'string') {
      props[key] = mapFieldId(val, oldEntityId, remaps);
    } else if ((key === 'fieldIds' || key.endsWith('FieldIds')) && Array.isArray(val)) {
      props[key] = val.map((fid) => mapFieldId(fid, oldEntityId, remaps));
    }
  }

  if (props.defaultValues && typeof props.defaultValues === 'object' && !Array.isArray(props.defaultValues)) {
    const remappedDefaults = {};
    for (const [fid, v] of Object.entries(props.defaultValues)) {
      remappedDefaults[mapFieldId(fid, oldEntityId, remaps)] = v;
    }
    props.defaultValues = remappedDefaults;
  }

  if (props.props && typeof props.props === 'object') {
    props.props = remapPropsObject(props.props, oldEntityId, remaps);
  }

  if (typeof props.html === 'string') {
    props.html = remapTextIdentifiers(props.html, remaps);
  }

  return props;
}

function remapDocJson(node, remaps) {
  if (!node || typeof node !== 'object') return node;
  const next = clone(node);
  if (next.type === 'spaceEmbed' && next.attrs) {
    next.attrs = remapPropsObject(next.attrs, next.attrs.entityId || null, remaps);
  }
  if (Array.isArray(next.content)) {
    next.content = next.content.map((child) => remapDocJson(child, remaps));
  }
  return next;
}

function buildClonedArtifacts(card, deps, sourceDoc, sourceDocsById, remaps, { freshBlockIds = false } = {}) {
  const clonedCard = clone(card);
  delete clonedCard.access;
  clonedCard.id = remaps.cardId;

  if (clonedCard.entityId && remaps.entityIdMap.has(clonedCard.entityId)) {
    clonedCard.entityId = remaps.entityIdMap.get(clonedCard.entityId);
  }
  if (clonedCard.docId && remaps.docIdMap.has(clonedCard.docId)) {
    clonedCard.docId = remaps.docIdMap.get(clonedCard.docId);
  }
  if (clonedCard.minimizedTile?.statusQueryId && remaps.queryIdMap.has(clonedCard.minimizedTile.statusQueryId)) {
    clonedCard.minimizedTile.statusQueryId = remaps.queryIdMap.get(clonedCard.minimizedTile.statusQueryId);
  }

  clonedCard.views = (clonedCard.views || []).map((view) => {
    const oldViewEntityId = view.entityId || card.entityId || null;
    const nextView = clone(view);
    if (nextView.entityId && remaps.entityIdMap.has(nextView.entityId)) {
      nextView.entityId = remaps.entityIdMap.get(nextView.entityId);
    }
    if (nextView.docId && remaps.docIdMap.has(nextView.docId)) {
      nextView.docId = remaps.docIdMap.get(nextView.docId);
    }
    if (nextView.badgeQueryId && remaps.queryIdMap.has(nextView.badgeQueryId)) {
      nextView.badgeQueryId = remaps.queryIdMap.get(nextView.badgeQueryId);
    }
    if (typeof nextView.openui === 'string') {
      nextView.openui = remapTextIdentifiers(nextView.openui, remaps);
    }
    nextView.blocks = (nextView.blocks || []).map((block) => ({
      ...clone(block),
      id: freshBlockIds ? shortId('blk') : block.id,
      props: remapPropsObject(block.props, oldViewEntityId, remaps),
    }));
    return nextView;
  });

  const clonedEntities = {};
  for (const [oldEid, newEid] of remaps.entityIdMap.entries()) {
    const srcEnt = clone(sourceDoc.entities[oldEid]);
    const fieldMap = remaps.fieldIdMapByEntity.get(oldEid) || new Map();
    const nextFields = {};
    for (const [oldFid, fieldDef] of Object.entries(srcEnt.fields || {})) {
      const newFid = fieldMap.get(oldFid) || oldFid;
      nextFields[newFid] = clone(fieldDef);
    }
    srcEnt.fields = nextFields;
    if (srcEnt.id) srcEnt.id = newEid;
    clonedEntities[newEid] = srcEnt;
  }

  const clonedQueries = {};
  for (const [oldQid, newQid] of remaps.queryIdMap.entries()) {
    const srcQ = clone(sourceDoc.queries[oldQid]);
    const oldEid = srcQ.entityId;
    if (oldEid && remaps.entityIdMap.has(oldEid)) {
      srcQ.entityId = remaps.entityIdMap.get(oldEid);
    }
    if (srcQ.fieldId) {
      srcQ.fieldId = mapFieldId(srcQ.fieldId, oldEid, remaps);
    }
    if (srcQ.groupByFieldId) {
      srcQ.groupByFieldId = mapFieldId(srcQ.groupByFieldId, oldEid, remaps);
    }
    if (srcQ.orderBy?.fieldId) {
      srcQ.orderBy.fieldId = mapFieldId(srcQ.orderBy.fieldId, oldEid, remaps);
    }
    if (srcQ.filter) {
      srcQ.filter = remapPredicate(srcQ.filter, oldEid, remaps);
    }
    clonedQueries[newQid] = srcQ;
  }

  const clonedDocsMeta = {};
  const clonedDocsPayload = {};
  for (const [oldDid, newDid] of remaps.docIdMap.entries()) {
    const meta = sourceDoc.docs?.[oldDid];
    const rec = sourceDocsById?.[oldDid];
    const title = rec?.title || meta?.title || clonedCard.title || 'Notes';
    const markdownCache = rec?.markdownCache ?? rec?.markdown_cache ?? meta?.initialMarkdown ?? '';
    const docJson = remapDocJson(
      rec?.docJson ||
        rec?.doc_json || {
          type: 'doc',
          content: [{ type: 'paragraph', content: markdownCache ? [{ type: 'text', text: markdownCache }] : [] }],
        },
      remaps
    );
    clonedDocsMeta[newDid] = {
      ...(meta ? clone(meta) : {}),
      title,
      initialMarkdown: markdownCache,
    };
    clonedDocsPayload[newDid] = { title, docJson, markdownCache };
  }

  const clonedAiTasks = {};
  for (const [oldTid, newTid] of remaps.aiTaskIdMap.entries()) {
    const srcTask = clone(sourceDoc.aiTasks[oldTid]);
    if (srcTask.targetEntityId && remaps.entityIdMap.has(srcTask.targetEntityId)) {
      srcTask.targetEntityId = remaps.entityIdMap.get(srcTask.targetEntityId);
    }
    clonedAiTasks[newTid] = srcTask;
  }

  const clonedApprovalRules = deps.approvalRules.map((rule) => {
    const nextRule = clone(rule);
    nextRule.id = remaps.ruleIdMap.get(rule.id) || rule.id;
    if (nextRule.entityId && remaps.entityIdMap.has(nextRule.entityId)) {
      nextRule.entityId = remaps.entityIdMap.get(nextRule.entityId);
    }
    if (nextRule.predicate) {
      nextRule.predicate = remapPredicate(nextRule.predicate, rule.entityId, remaps);
    }
    return nextRule;
  });

  // Ensure store entity-exposure helpers recognize entities bound via spaceEmbed or custom-widget.boundEntityIds
  const exposedOnViewsOrBlocks = new Set();
  for (const v of clonedCard.views || []) {
    if (v.entityId) exposedOnViewsOrBlocks.add(v.entityId);
    for (const b of v.blocks || []) {
      if (b.props?.entityId) exposedOnViewsOrBlocks.add(b.props.entityId);
      if (b.props?.queryId && clonedQueries[b.props.queryId]?.entityId) {
        exposedOnViewsOrBlocks.add(clonedQueries[b.props.queryId].entityId);
      }
    }
  }
  const unexposedEntityIds = Object.keys(clonedEntities).filter((eid) => !exposedOnViewsOrBlocks.has(eid));
  if (unexposedEntityIds.length > 0 && clonedCard.views.length > 0) {
    for (const view of clonedCard.views) {
      if (!view.entityId && unexposedEntityIds.length > 0) {
        view.entityId = unexposedEntityIds.shift();
      }
      for (const block of view.blocks || []) {
        if (block.type === 'custom-widget' && !block.props?.entityId && Array.isArray(block.props?.boundEntityIds) && block.props.boundEntityIds[0]) {
          block.props.entityId = block.props.boundEntityIds[0];
        }
      }
    }
  }

  return {
    clonedCard,
    clonedEntities,
    clonedQueries,
    clonedDocsMeta,
    clonedDocsPayload,
    clonedAiTasks,
    clonedApprovalRules,
  };
}

function remapRecordValues(values, oldEid, remaps) {
  const fieldMap = remaps.fieldIdMapByEntity.get(oldEid);
  if (!fieldMap) return clone(values || {});
  const out = {};
  for (const [k, v] of Object.entries(values || {})) {
    out[fieldMap.get(k) || k] = v;
  }
  return out;
}

async function copyRecordsToTarget(store, actor, sourceDetail, sourceSpaceId, targetSpaceId, remaps) {
  for (const [oldEid, newEid] of remaps.entityIdMap.entries()) {
    const rows = Array.isArray(sourceDetail.recordsByEntity?.[oldEid])
      ? sourceDetail.recordsByEntity[oldEid]
      : await store.listRecords(actor, sourceSpaceId, oldEid);

    for (const row of rows) {
      if (row.archived) continue;
      const mappedValues = remapRecordValues(row.values || {}, oldEid, remaps);
      await store.createRecord(actor, targetSpaceId, newEid, mappedValues);
    }
  }
}

async function saveClonedDocs(store, actor, targetSpaceId, clonedDocsPayload) {
  for (const [newDocId, payload] of Object.entries(clonedDocsPayload)) {
    await store.saveDoc(actor, targetSpaceId, newDocId, {
      title: payload.title,
      docJson: payload.docJson,
      markdownCache: payload.markdownCache,
    });
  }
}

async function addCardToTargetDesk(store, actor, targetSpaceId, targetDesk, newCardId) {
  const existingOpen = Array.isArray(targetDesk?.openCardIds) ? targetDesk.openCardIds : [];
  const existingMin = Array.isArray(targetDesk?.minimizedCardIds) ? targetDesk.minimizedCardIds : [];
  const nextOpen = existingOpen.includes(newCardId) ? existingOpen : [...existingOpen, newCardId];
  const nextMin = existingMin.filter((id) => id !== newCardId);
  await store.updateDeskState(actor, targetSpaceId, {
    openCardIds: nextOpen,
    minimizedCardIds: nextMin,
  });
}

function assertVisibleCard(detail, cardId) {
  const card = (detail.document?.cards || []).find((c) => c.id === cardId);
  if (!card) {
    if (detail.space?.role && detail.space.role !== 'owner') {
      throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to Card "${cardId}".`);
    }
    throw new V3StoreError(404, 'CARD_NOT_FOUND', `Card "${cardId}" not found.`);
  }
  if (card.access === 'none') {
    throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to Card "${cardId}".`);
  }
  return card;
}

/**
 * Moves a Card (and its referenced entities, queries, Living Docs, and records)
 * from `sourceSpaceId` to `targetSpaceId`, requiring `owner`/`editor` (`shape`) on both Spaces.
 */
export async function moveCard(
  store,
  actor,
  { sourceSpaceId, cardId, targetSpaceId, targetIndex = null } = {}
) {
  assertStore(store);
  extractActorId(actor);

  if (!sourceSpaceId || !cardId || !targetSpaceId) {
    throw new V3StoreError(400, 'INVALID_MOVE_REQUEST', 'sourceSpaceId, cardId, and targetSpaceId are required.');
  }
  if (sourceSpaceId === targetSpaceId) {
    throw new V3StoreError(400, 'SAME_SPACE_MOVE', 'Cannot move a Card to the same Space.');
  }

  const sourceDetail = await store.getSpaceDetail(actor, sourceSpaceId);
  if (!SHAPER_ROLES.has(sourceDetail.space?.role)) {
    throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can move Cards out of a Space.');
  }

  const targetDetail = await store.getSpaceDetail(actor, targetSpaceId);
  if (!SHAPER_ROLES.has(targetDetail.space?.role)) {
    throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can move Cards into a Space.');
  }

  const card = assertVisibleCard(sourceDetail, cardId);
  if (sourceDetail.space.role !== 'owner' && card.access && card.access !== 'shape') {
    throw new V3StoreError(403, 'FORBIDDEN', 'You do not have permission to move this Card.');
  }

  const sourceDoc = sourceDetail.document;
  const targetDoc = targetDetail.document;
  const deps = collectCardDependencies(card, sourceDoc, sourceDetail.docsById || {});
  const remaps = buildRemapTables(deps, card, sourceDoc, targetDoc, targetDetail.docsById || {}, {
    forceFreshIds: false,
  });

  const {
    clonedCard,
    clonedEntities,
    clonedQueries,
    clonedDocsMeta,
    clonedDocsPayload,
    clonedAiTasks,
    clonedApprovalRules,
  } = buildClonedArtifacts(card, deps, sourceDoc, sourceDetail.docsById || {}, remaps, { freshBlockIds: false });

  // 1. Persist cloned schema into target Space (temporarily deferring approvalRules while copying existing rows)
  const targetCards = clone(targetDoc.cards || []);
  if (Number.isInteger(targetIndex) && targetIndex >= 0 && targetIndex <= targetCards.length) {
    targetCards.splice(targetIndex, 0, clonedCard);
  } else {
    targetCards.push(clonedCard);
  }

  const targetDocBase = {
    ...clone(targetDoc),
    entities: { ...clone(targetDoc.entities || {}), ...clonedEntities },
    docs: { ...clone(targetDoc.docs || {}), ...clonedDocsMeta },
    queries: { ...clone(targetDoc.queries || {}), ...clonedQueries },
    aiTasks: { ...clone(targetDoc.aiTasks || {}), ...clonedAiTasks },
    approvalRules: clone(targetDoc.approvalRules || []),
    cards: targetCards,
  };

  await persistSpaceDocument(store, actor, targetSpaceId, targetDocBase);
  await saveClonedDocs(store, actor, targetSpaceId, clonedDocsPayload);
  await copyRecordsToTarget(store, actor, sourceDetail, sourceSpaceId, targetSpaceId, remaps);

  if (clonedApprovalRules.length > 0) {
    await persistSpaceDocument(store, actor, targetSpaceId, {
      ...targetDocBase,
      approvalRules: [...targetDocBase.approvalRules, ...clonedApprovalRules],
    });
  }

  // 2. Determine which source entities/queries/docs are NOT used by remaining source cards
  const remainingCards = (sourceDoc.cards || []).filter((c) => c.id !== cardId);
  const stillReferencedEntities = new Set();
  const stillReferencedQueries = new Set();
  const stillReferencedDocs = new Set();
  const stillReferencedAiTasks = new Set();

  for (const otherCard of remainingCards) {
    const otherDeps = collectCardDependencies(otherCard, sourceDoc, sourceDetail.docsById || {});
    for (const id of otherDeps.entityIds) stillReferencedEntities.add(id);
    for (const id of otherDeps.queryIds) stillReferencedQueries.add(id);
    for (const id of otherDeps.docIds) stillReferencedDocs.add(id);
    for (const id of otherDeps.aiTaskIds) stillReferencedAiTasks.add(id);
  }

  // Archive exclusive source records BEFORE removing card from sourceDoc so entity ACL still allows deleteRecord
  for (const oldEid of deps.entityIds) {
    if (stillReferencedEntities.has(oldEid)) continue;
    const rows = Array.isArray(sourceDetail.recordsByEntity?.[oldEid])
      ? sourceDetail.recordsByEntity[oldEid]
      : await store.listRecords(actor, sourceSpaceId, oldEid);
    for (const row of rows) {
      if (!row.archived) {
        await store.deleteRecord(actor, sourceSpaceId, oldEid, row.id);
      }
    }
  }

  // 3. Remove moved Card and exclusive schema definitions from source Space
  const nextSourceDoc = clone(sourceDoc);
  nextSourceDoc.cards = remainingCards;
  for (const oldEid of deps.entityIds) {
    if (!stillReferencedEntities.has(oldEid)) delete nextSourceDoc.entities?.[oldEid];
  }
  for (const oldQid of deps.queryIds) {
    if (!stillReferencedQueries.has(oldQid)) delete nextSourceDoc.queries?.[oldQid];
  }
  for (const oldDid of deps.docIds) {
    if (!stillReferencedDocs.has(oldDid)) delete nextSourceDoc.docs?.[oldDid];
  }
  for (const oldTid of deps.aiTaskIds) {
    if (!stillReferencedAiTasks.has(oldTid)) delete nextSourceDoc.aiTasks?.[oldTid];
  }
  nextSourceDoc.approvalRules = (nextSourceDoc.approvalRules || []).filter((rule) =>
    stillReferencedEntities.has(rule.entityId)
  );

  await persistSpaceDocument(store, actor, sourceSpaceId, nextSourceDoc);

  // 4. Update Desk state on both Spaces
  const srcOpen = (sourceDetail.desk?.openCardIds || []).filter((id) => id !== cardId);
  const srcMin = (sourceDetail.desk?.minimizedCardIds || []).filter((id) => id !== cardId);
  await store.updateDeskState(actor, sourceSpaceId, {
    openCardIds: srcOpen,
    minimizedCardIds: srcMin,
  });
  await addCardToTargetDesk(store, actor, targetSpaceId, targetDetail.desk, clonedCard.id);

  const [updatedSource, updatedTarget] = await Promise.all([
    store.getSpaceDetail(actor, sourceSpaceId),
    store.getSpaceDetail(actor, targetSpaceId),
  ]);

  return {
    movedCardId: clonedCard.id,
    card: clonedCard,
    sourceSpace: updatedSource,
    targetSpace: updatedTarget,
  };
}

/**
 * Deep-clones a Card into `targetSpaceId` with fresh unique IDs across views, blocks,
 * entities, fields, queries, custom widgets, and Living Docs. Optionally clones rows
 * when `includeData === true` without ever mutating the source Card or source records.
 */
export async function copyCard(
  store,
  actor,
  { sourceSpaceId, cardId, targetSpaceId, includeData = false } = {}
) {
  assertStore(store);
  extractActorId(actor);

  if (!sourceSpaceId || !cardId || !targetSpaceId) {
    throw new V3StoreError(400, 'INVALID_COPY_REQUEST', 'sourceSpaceId, cardId, and targetSpaceId are required.');
  }

  const sourceDetail = await store.getSpaceDetail(actor, sourceSpaceId);
  const card = assertVisibleCard(sourceDetail, cardId);

  const targetDetail =
    sourceSpaceId === targetSpaceId
      ? sourceDetail
      : await store.getSpaceDetail(actor, targetSpaceId);

  if (!SHAPER_ROLES.has(targetDetail.space?.role)) {
    throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors of the target Space can copy Cards into it.');
  }

  const sourceDoc = sourceDetail.document;
  const targetDoc = targetDetail.document;
  const deps = collectCardDependencies(card, sourceDoc, sourceDetail.docsById || {});
  const remaps = buildRemapTables(deps, card, sourceDoc, targetDoc, targetDetail.docsById || {}, {
    forceFreshIds: true,
  });

  const {
    clonedCard,
    clonedEntities,
    clonedQueries,
    clonedDocsMeta,
    clonedDocsPayload,
    clonedAiTasks,
    clonedApprovalRules,
  } = buildClonedArtifacts(card, deps, sourceDoc, sourceDetail.docsById || {}, remaps, { freshBlockIds: true });

  const targetDocBase = {
    ...clone(targetDoc),
    entities: { ...clone(targetDoc.entities || {}), ...clonedEntities },
    docs: { ...clone(targetDoc.docs || {}), ...clonedDocsMeta },
    queries: { ...clone(targetDoc.queries || {}), ...clonedQueries },
    aiTasks: { ...clone(targetDoc.aiTasks || {}), ...clonedAiTasks },
    approvalRules: clone(targetDoc.approvalRules || []),
    cards: [...clone(targetDoc.cards || []), clonedCard],
  };

  await persistSpaceDocument(store, actor, targetSpaceId, targetDocBase);
  await saveClonedDocs(store, actor, targetSpaceId, clonedDocsPayload);

  if (includeData) {
    await copyRecordsToTarget(store, actor, sourceDetail, sourceSpaceId, targetSpaceId, remaps);
  }

  if (clonedApprovalRules.length > 0) {
    await persistSpaceDocument(store, actor, targetSpaceId, {
      ...targetDocBase,
      approvalRules: [...targetDocBase.approvalRules, ...clonedApprovalRules],
    });
  }

  await addCardToTargetDesk(store, actor, targetSpaceId, targetDetail.desk, clonedCard.id);
  const updatedTarget = await store.getSpaceDetail(actor, targetSpaceId);

  return {
    copiedCard: clonedCard,
    card: clonedCard,
    targetSpace: updatedTarget,
  };
}

/**
 * Lists the actor's personal pinned Cards across Spaces ordered by `position`.
 */
export async function listHomePins(store, actor) {
  assertStore(store);
  const actorId = extractActorId(actor);

  if (typeof store.listHomePins === 'function') {
    const res = await store.listHomePins(actor);
    const pins = Array.isArray(res) ? res : res?.pins || [];
    return clone(pins).sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
  }

  return clone(getFallbackActorPins(store, actorId)).sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
}

/**
 * Pins a Card to the actor's Home Desk after validating read access to `(spaceId, cardId)`.
 */
export async function pinCardToHome(store, actor, { spaceId, cardId } = {}) {
  assertStore(store);
  const actorId = extractActorId(actor);

  if (!spaceId || !cardId) {
    throw new V3StoreError(400, 'INVALID_PIN_REQUEST', 'spaceId and cardId are required.');
  }

  const detail = await store.getSpaceDetail(actor, spaceId);
  const card = assertVisibleCard(detail, cardId);

  if (typeof store.addHomePin === 'function') {
    const res = await store.addHomePin(actor, {
      spaceId,
      cardId,
      title: card.title,
      icon: card.icon,
      spaceName: detail.space?.name || null,
    });
    const pin = res?.pin || res;
    const pins = Array.isArray(res?.pins) ? res.pins : await listHomePins(store, actor);
    return { pin, pins };
  }

  const pins = getFallbackActorPins(store, actorId);
  let pin = pins.find((p) => p.spaceId === spaceId && p.cardId === cardId);
  if (!pin) {
    pin = {
      id: shortId('pin'),
      userId: actorId,
      spaceId,
      cardId,
      title: card.title,
      icon: card.icon || 'orbit',
      spaceName: detail.space?.name || null,
      position: pins.length,
      createdAt: new Date().toISOString(),
    };
    pins.push(pin);
  }
  return {
    pin: clone(pin),
    pins: clone(pins).sort((a, b) => a.position - b.position),
  };
}

/**
 * Removes a pinned Card from the actor's Home Desk.
 */
export async function unpinHomeCard(store, actor, pinId) {
  assertStore(store);
  const actorId = extractActorId(actor);

  if (!pinId || typeof pinId !== 'string') {
    throw new V3StoreError(400, 'INVALID_PIN_ID', 'pinId is required.');
  }

  if (typeof store.removeHomePin === 'function') {
    const res = await store.removeHomePin(actor, pinId);
    const pins = Array.isArray(res?.pins) ? res.pins : await listHomePins(store, actor);
    return { deletedId: res?.deletedId || pinId, pins };
  }

  const pins = getFallbackActorPins(store, actorId);
  const idx = pins.findIndex((p) => p.id === pinId);
  if (idx === -1) {
    throw new V3StoreError(404, 'PIN_NOT_FOUND', `Pin "${pinId}" not found.`);
  }
  pins.splice(idx, 1);
  pins.forEach((p, pos) => {
    p.position = pos;
  });
  return { deletedId: pinId, pins: clone(pins) };
}

/**
 * Reorders the actor's Home Desk pins according to `orderedPinIds`.
 */
export async function reorderHomePins(store, actor, orderedPinIdsOrPayload) {
  assertStore(store);
  const actorId = extractActorId(actor);

  const rawList = Array.isArray(orderedPinIdsOrPayload)
    ? orderedPinIdsOrPayload
    : orderedPinIdsOrPayload?.orderedPinIds;

  if (!Array.isArray(rawList)) {
    throw new V3StoreError(400, 'INVALID_PIN_ORDER', 'orderedPinIds must be an array of pin IDs.');
  }

  const orderedPinIds = [];
  const seen = new Set();
  for (const id of rawList) {
    if (typeof id !== 'string' || !id.trim()) {
      throw new V3StoreError(400, 'INVALID_PIN_ORDER', 'Each pin ID must be a non-empty string.');
    }
    const cleanId = id.trim();
    if (!seen.has(cleanId)) {
      seen.add(cleanId);
      orderedPinIds.push(cleanId);
    }
  }

  if (typeof store.reorderHomePins === 'function') {
    const res = await store.reorderHomePins(actor, orderedPinIds);
    const pins = Array.isArray(res) ? res : res?.pins || (await listHomePins(store, actor));
    return clone(pins).sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
  }

  const pins = getFallbackActorPins(store, actorId);
  const byId = new Map(pins.map((p) => [p.id, p]));
  const next = [];
  for (const id of orderedPinIds) {
    const item = byId.get(id);
    if (item) {
      next.push(item);
      byId.delete(id);
    }
  }
  for (const leftover of byId.values()) {
    next.push(leftover);
  }
  next.forEach((p, idx) => {
    p.position = idx;
  });
  pins.splice(0, pins.length, ...next);
  return clone(pins);
}
