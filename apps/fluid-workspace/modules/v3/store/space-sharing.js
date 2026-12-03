import crypto from 'node:crypto';
import { sanitizeDocumentForRemix as defaultSanitizeDocumentForRemix } from '@space-mango/spec';
import {
  SHAPER_ROLES,
  V3StoreError,
  actorToUuid,
  clone,
  collectCardEntityIds,
  collectCardQueryIds,
  computeQueryResult,
  filterDocumentForRole,
  formatDocRow,
  formatRecordRow,
  getCardAccess,
  hashToken,
  isOwnerOnlyPrivateCard,
  normalizeActor,
  nowIso,
  redactRestrictedDocEmbeds,
  shortId,
} from './shared.js';

function isShareHiddenCard(card, { allowedCardId = null, extraHiddenCardIds = null } = {}) {
  if (!card) return true;
  if (allowedCardId && card.id !== allowedCardId) return true;
  if (extraHiddenCardIds && extraHiddenCardIds.has(card.id)) return true;
  if (isOwnerOnlyPrivateCard(card)) return true;
  const perms = card.permissions || {};
  if (perms.guest === 'none') return true;
  if ((perms.viewer ?? 'none') === 'none' && (perms.member ?? 'none') === 'none') return true;
  return false;
}

function collectCardDocIds(card) {
  const docIds = new Set();
  if (card?.docId) docIds.add(card.docId);
  function visitBlock(block) {
    if (!block || typeof block !== 'object') return;
    if (block?.props?.docId) docIds.add(block.props.docId);
    if (Array.isArray(block.children)) {
      for (const child of block.children) visitBlock(child);
    }
  }
  for (const view of card?.views || []) {
    if (view?.docId) docIds.add(view.docId);
    for (const block of view?.blocks || []) visitBlock(block);
  }
  return docIds;
}

function collectCardActionIds(card) {
  const actionIds = new Set();
  function visitBlock(block) {
    if (!block || typeof block !== 'object') return;
    if (block?.props?.actionId) actionIds.add(block.props.actionId);
    if (Array.isArray(block?.props?.buttons)) {
      for (const btn of block.props.buttons) {
        if (btn?.actionId) actionIds.add(btn.actionId);
      }
    }
    if (Array.isArray(block.children)) {
      for (const child of block.children) visitBlock(child);
    }
  }
  for (const view of card?.views || []) {
    if (view?.actionId) actionIds.add(view.actionId);
    for (const block of view?.blocks || []) visitBlock(block);
  }
  return actionIds;
}

function collectRemovedDocAndActionIds(allCards, keptCardIds) {
  const privateDocIds = new Set();
  const privateActionIds = new Set();
  for (const card of allCards || []) {
    if (keptCardIds.has(card.id)) continue;
    for (const dId of collectCardDocIds(card)) privateDocIds.add(dId);
    for (const aId of collectCardActionIds(card)) privateActionIds.add(aId);
  }
  return { privateDocIds, privateActionIds };
}

function pruneResolvedDocument(sourceDoc, filteredDoc, { extraHiddenCardIds = null, allowedCardId = null } = {}) {
  const cards = (filteredDoc.cards || []).filter(
    (c) => !isOwnerOnlyPrivateCard(c) && c.permissions?.guest !== 'none' && !(extraHiddenCardIds && extraHiddenCardIds.has(c.id))
  );
  const keptCardIds = new Set(cards.map((c) => c.id));
  const exposedEntities = new Set();
  const exposedQueries = new Set();
  const exposedDocs = new Set();
  for (const card of cards) {
    for (const entId of collectCardEntityIds(card, sourceDoc.queries)) exposedEntities.add(entId);
    for (const qId of collectCardQueryIds(card)) exposedQueries.add(qId);
    for (const dId of collectCardDocIds(card)) exposedDocs.add(dId);
  }
  const { privateDocIds } = collectRemovedDocAndActionIds(sourceDoc.cards, keptCardIds);

  const entities = {};
  for (const [entId, entDef] of Object.entries(filteredDoc.entities || {})) {
    if (exposedEntities.has(entId)) entities[entId] = entDef;
  }
  const queries = {};
  for (const [qId, qDef] of Object.entries(filteredDoc.queries || {})) {
    if (exposedQueries.has(qId) || exposedEntities.has(qDef?.entityId)) queries[qId] = qDef;
  }
  const docs = {};
  for (const [dId, dDef] of Object.entries(filteredDoc.docs || {})) {
    if (exposedDocs.has(dId) || (!allowedCardId && !privateDocIds.has(dId))) {
      docs[dId] = dDef;
    }
  }
  return {
    filtered: { ...filteredDoc, cards, entities, queries, docs },
    exposedEntities,
    exposedQueries,
    exposedDocs,
    privateDocIds,
  };
}

function pruneRemixedDocument(sourceDoc, sanitized, { allowedCardId = null, extraHiddenCardIds = null } = {}) {
  const cards = (sanitized.cards || []).filter(
    (c) => !isShareHiddenCard(c, { allowedCardId, extraHiddenCardIds })
  );
  const keptCardIds = new Set(cards.map((c) => c.id));
  const exposedEntityIds = new Set();
  const exposedQueryIds = new Set();
  const exposedDocIds = new Set();
  const exposedActionIds = new Set();
  for (const card of cards) {
    for (const entId of collectCardEntityIds(card, sanitized.queries || sourceDoc.queries)) exposedEntityIds.add(entId);
    for (const qId of collectCardQueryIds(card)) exposedQueryIds.add(qId);
    for (const dId of collectCardDocIds(card)) exposedDocIds.add(dId);
    for (const aId of collectCardActionIds(card)) exposedActionIds.add(aId);
  }
  const { privateDocIds, privateActionIds } = collectRemovedDocAndActionIds(sourceDoc.cards, keptCardIds);

  const entities = {};
  for (const [entId, entDef] of Object.entries(sanitized.entities || {})) {
    if (exposedEntityIds.has(entId)) entities[entId] = clone(entDef);
  }
  const queries = {};
  for (const [qId, qDef] of Object.entries(sanitized.queries || {})) {
    if (exposedQueryIds.has(qId) || exposedEntityIds.has(qDef?.entityId)) queries[qId] = clone(qDef);
  }
  const approvalRules = (sanitized.approvalRules || []).filter((r) => exposedEntityIds.has(r.entityId)).map(clone);
  const aiTasks = {};
  for (const [tId, tDef] of Object.entries(sanitized.aiTasks || {})) {
    if (!tDef?.targetEntityId || exposedEntityIds.has(tDef.targetEntityId)) aiTasks[tId] = clone(tDef);
  }
  const docs = {};
  for (const [dId, dDef] of Object.entries(sanitized.docs || {})) {
    if (exposedDocIds.has(dId) || (!allowedCardId && !privateDocIds.has(dId))) {
      docs[dId] = clone(dDef);
    }
  }
  const actions = {};
  for (const [actId, actDef] of Object.entries(sanitized.actions || {})) {
    if (!actDef || typeof actDef !== 'object') continue;
    if (actDef.entityId && sourceDoc.entities?.[actDef.entityId] && !exposedEntityIds.has(actDef.entityId)) {
      continue;
    }
    if (Array.isArray(actDef.steps)) {
      const touchesHiddenEntity = actDef.steps.some(
        (step) => step?.entityId && sourceDoc.entities?.[step.entityId] && !exposedEntityIds.has(step.entityId)
      );
      if (touchesHiddenEntity) continue;
    }
    if (
      exposedActionIds.has(actId) ||
      (actDef.entityId && exposedEntityIds.has(actDef.entityId)) ||
      (!allowedCardId && !privateActionIds.has(actId))
    ) {
      actions[actId] = clone(actDef);
    }
  }

  return {
    doc: {
      ...sanitized,
      version: sanitized.version || sourceDoc.version || '4.0',
      entities,
      queries,
      approvalRules,
      aiTasks,
      docs,
      actions,
      cards,
    },
    keptCardIds,
    exposedEntityIds,
    exposedQueryIds,
    exposedDocIds,
  };
}

function remapDocIdsForPostgres(doc, sourceDocRows) {
  const docIdMap = new Map();
  const nextDocs = {};
  const rowById = new Map((sourceDocRows || []).map((r) => [r.id, r]));

  for (const [oldId, dDef] of Object.entries(doc.docs || {})) {
    const newId = shortId('doc');
    docIdMap.set(oldId, newId);
    const srcRow = rowById.get(oldId);
    nextDocs[newId] = {
      ...clone(dDef),
      ...(srcRow?.title ? { title: srcRow.title } : {}),
      ...(typeof srcRow?.markdown_cache === 'string' ? { initialMarkdown: srcRow.markdown_cache } : {}),
    };
  }

  function rewriteBlock(block) {
    if (!block || typeof block !== 'object') return;
    if (block?.props?.docId && docIdMap.has(block.props.docId)) {
      block.props.docId = docIdMap.get(block.props.docId);
    }
    if (Array.isArray(block.children)) {
      for (const child of block.children) rewriteBlock(child);
    }
  }

  for (const card of doc.cards || []) {
    if (card.docId && docIdMap.has(card.docId)) {
      card.docId = docIdMap.get(card.docId);
    }
    for (const view of card.views || []) {
      if (view.docId && docIdMap.has(view.docId)) {
        const oldId = view.docId;
        const newId = docIdMap.get(oldId);
        view.docId = newId;
        if (typeof view.openui === 'string') {
          view.openui = view.openui.replaceAll(oldId, newId);
        }
      }
      for (const block of view.blocks || []) rewriteBlock(block);
    }
  }

  doc.docs = nextDocs;
  return docIdMap;
}

function sanitizePreviewRecord(record) {
  const c = clone(record);
  delete c.created_by_id;
  delete c.updated_by_id;
  return c;
}

export function createMemorySpaceSharingDomain(ctx) {
  const {
    reactionsBySpace,
    recordsBySpace,
    docsBySpace,
    shareLinksByHash,
    shareLinksById,
    requireSpace,
    requireMembership,
    getPublishedRevision,
    writeAudit,
    internalCreateSpace,
    insertCommittedRecord,
    formatSpaceForActor,
    getSpaceDetail,
  } = ctx;

  function addReaction(rawActor, spaceId, { cardId, recordId = null, emoji } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const doc = getPublishedRevision(space).document;
    const card = (doc.cards || []).find((c) => c.id === cardId);
    if (!card) throw new V3StoreError(404, 'CARD_NOT_FOUND', `Card "${cardId}" not found.`);
    if (getCardAccess(card, member.role) === 'none') {
      throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to Card "${cardId}".`);
    }
    if (card.social?.reactionsEnabled === false) {
      throw new V3StoreError(403, 'REACTIONS_DISABLED', 'Reactions are disabled on this Card.');
    }
    if (!emoji || typeof emoji !== 'string' || !emoji.trim()) {
      throw new V3StoreError(400, 'INVALID_EMOJI', 'A reaction emoji is required.');
    }
    const cleanEmoji = emoji.trim();
    const list = reactionsBySpace.get(spaceId);
    const existingIdx = list.findIndex(
      (r) => r.cardId === cardId && (r.recordId || null) === (recordId || null) && r.userId === actor.id && r.emoji === cleanEmoji
    );
    let reaction = null;
    let toggled = 'added';
    if (existingIdx >= 0) {
      [reaction] = list.splice(existingIdx, 1);
      toggled = 'removed';
    } else {
      reaction = {
        id: shortId('rxn'), spaceId, cardId, recordId: recordId || null,
        userId: actor.id, userName: actor.name, emoji: cleanEmoji, createdAt: nowIso(),
      };
      list.push(reaction);
    }
    return { toggled, reaction: clone(reaction), ...listReactions(actor, spaceId, cardId) };
  }

  function listReactions(rawActor, spaceId, cardId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const doc = getPublishedRevision(space).document;
    const card = (doc.cards || []).find((c) => c.id === cardId);
    if (!card) throw new V3StoreError(404, 'CARD_NOT_FOUND', `Card "${cardId}" not found.`);
    if (getCardAccess(card, member.role) === 'none') {
      throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to Card "${cardId}".`);
    }
    const matching = (reactionsBySpace.get(spaceId) || []).filter((r) => r.cardId === cardId);
    const counts = {};
    const viewerSet = new Set();
    for (const r of matching) {
      counts[r.emoji] = (counts[r.emoji] || 0) + 1;
      if (r.userId === actor.id) viewerSet.add(r.emoji);
    }
    return {
      cardId,
      counts,
      total: matching.length,
      reactions: matching.map(clone),
      summary: {
        cardId,
        recordId: null,
        counts,
        viewerEmojis: [...viewerSet],
        totalCheers: matching.length,
        recentCelebration: matching.length > 0 ? `Cheered ${matching[matching.length - 1].emoji}` : null,
      },
    };
  }

  function createShareLink(
    rawActor,
    spaceId,
    { cardId = null, access = 'view', remixable = true, includeSampleData = false, revokeExisting = false, expiresInHours = 168 } = {}
  ) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can create Share links.');
    if (!['view', 'use', 'shape'].includes(access)) throw new V3StoreError(400, 'INVALID_ACCESS', 'Share link access must be view, use, or shape.');
    const doc = getPublishedRevision(space).document;
    if (cardId) {
      const card = (doc.cards || []).find((c) => c.id === cardId);
      if (!card) throw new V3StoreError(404, 'CARD_NOT_FOUND', `Card "${cardId}" not found.`);
      if (getCardAccess(card, member.role) === 'none') throw new V3StoreError(403, 'FORBIDDEN', 'Cannot create a Share link for a hidden Card.');
    }
    if (revokeExisting === true) {
      const revokedAt = nowIso();
      for (const existing of shareLinksById.values()) {
        if (
          existing.spaceId === space.id &&
          (existing.cardId || null) === (cardId || null) &&
          existing.access === access &&
          Boolean(existing.remixable) === Boolean(remixable) &&
          !existing.revokedAt
        ) {
          existing.revokedAt = revokedAt;
        }
      }
    }
    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const now = Date.now();
    const hours = Number(expiresInHours);
    const expiresAt = Number.isFinite(hours) && hours > 0 ? new Date(now + hours * 3600 * 1000).toISOString() : null;
    const record = {
      id: shortId('shr'), spaceId: space.id, cardId: cardId || null, token_hash: tokenHash,
      access, remixable: Boolean(remixable), includeSampleData: Boolean(includeSampleData),
      expiresAt, revokedAt: null, useCount: 0,
      createdBy: actor.id, createdAt: new Date(now).toISOString(),
    };
    shareLinksByHash.set(tokenHash, record);
    shareLinksById.set(record.id, record);
    writeAudit(space.id, actor.id, 'share_link.created', 'share_link', record.id, {
      cardId, access, includeSampleData: Boolean(includeSampleData),
    });
    return { link: clone(record), token: rawToken, sharePath: `/s/${rawToken}` };
  }

  function revokeShareLink(rawActor, spaceId, linkId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can revoke Share links.');
    const record = shareLinksById.get(linkId);
    if (!record || record.spaceId !== space.id) throw new V3StoreError(404, 'SHARE_LINK_NOT_FOUND', `Share link "${linkId}" not found.`);
    record.revokedAt = nowIso();
    writeAudit(space.id, actor.id, 'share_link.revoked', 'share_link', record.id);
    return clone(record);
  }

  function lookupActiveShareLink(rawToken) {
    if (!rawToken || typeof rawToken !== 'string') throw new V3StoreError(400, 'INVALID_TOKEN', 'Share token is required.');
    const link = shareLinksByHash.get(hashToken(rawToken));
    if (!link) throw new V3StoreError(404, 'SHARE_LINK_NOT_FOUND', 'Share link not found.');
    if (link.revokedAt) throw new V3StoreError(403, 'SHARE_LINK_REVOKED', 'This Share link has been revoked.');
    if (link.expiresAt && Date.parse(link.expiresAt) <= Date.now()) throw new V3StoreError(403, 'SHARE_LINK_EXPIRED', 'This Share link has expired.');
    return link;
  }

  function resolveShareToken(rawToken) {
    const link = lookupActiveShareLink(rawToken);
    const space = requireSpace(link.spaceId);
    const doc = getPublishedRevision(space).document;
    link.useCount += 1;
    const roleForAccess = link.access === 'shape' ? 'editor' : link.access === 'use' ? 'member' : 'viewer';
    const rawFiltered = filterDocumentForRole(doc, roleForAccess, { allowedCardId: link.cardId });
    const { filtered, exposedEntities, exposedQueries } = pruneResolvedDocument(doc, rawFiltered, {
      allowedCardId: link.cardId,
    });

    const reactionsByCard = {};
    const spaceRxns = reactionsBySpace.get(space.id) || [];
    for (const card of filtered.cards) {
      const counts = {};
      let total = 0;
      for (const r of spaceRxns) {
        if (r.cardId === card.id) { counts[r.emoji] = (counts[r.emoji] || 0) + 1; total += 1; }
      }
      reactionsByCard[card.id] = { cardId: card.id, recordId: null, counts, viewerEmojis: [], totalCheers: total };
    }

    const recordsByEntity = {};
    const spaceRecs = recordsBySpace?.get(space.id);
    for (const entId of Object.keys(filtered.entities || {})) {
      const entMap = spaceRecs?.get(entId);
      recordsByEntity[entId] = entMap
        ? [...entMap.values()].filter((r) => !r.archived).slice(0, 50).map(sanitizePreviewRecord)
        : [];
    }

    const docsById = {};
    const spaceDocs = docsBySpace?.get(space.id);
    for (const [dId, dDef] of Object.entries(filtered.docs || {})) {
      const existingDoc = spaceDocs?.get(dId);
      if (existingDoc) {
        const safeDoc = clone(existingDoc);
        safeDoc.docJson = redactRestrictedDocEmbeds(safeDoc.docJson, exposedEntities, exposedQueries);
        safeDoc.doc_json = safeDoc.docJson;
        safeDoc.record_version = safeDoc.recordVersion ?? 1;
        safeDoc.markdown_cache = safeDoc.markdownCache ?? '';
        docsById[dId] = safeDoc;
      } else {
        const md = dDef?.initialMarkdown || '';
        const docJson = redactRestrictedDocEmbeds(
          {
            type: 'doc',
            content: md
              ? md.split('\n').map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] }))
              : [{ type: 'paragraph', content: [] }],
          },
          exposedEntities,
          exposedQueries
        );
        docsById[dId] = {
          id: dId,
          spaceId: space.id,
          cardId: null,
          title: dDef?.title || 'Notes',
          docJson,
          doc_json: docJson,
          markdownCache: md,
          markdown_cache: md,
          recordVersion: 1,
          record_version: 1,
          updatedBy: null,
          updatedAt: space.updatedAt,
        };
      }
    }

    const queries = {};
    for (const [qId, qDef] of Object.entries(filtered.queries || {})) {
      queries[qId] = computeQueryResult(qId, qDef, recordsByEntity[qDef.entityId] || []);
    }

    return {
      linkId: link.id, spaceId: space.id, name: filtered.name, icon: filtered.icon, theme: filtered.theme,
      access: link.access, remixable: link.remixable && doc.remixable !== false,
      includeSampleData: Boolean(link.includeSampleData), cardId: link.cardId,
      cards: filtered.cards, entities: filtered.entities, queries: filtered.queries,
      space: {
        space: { id: space.id, spaceId: space.id, name: filtered.name, icon: filtered.icon, theme: filtered.theme, role: roleForAccess, hasDraft: false, cardCount: filtered.cards.length, updatedAt: space.updatedAt },
        document: { ...filtered, spaceId: space.id }, draftDocument: null, hasDraft: false, recordsByEntity,
        docsById, queries, reactionsByCard, revisions: [], shareLinks: [], members: [], tasks: [],
        desk: { openCardIds: filtered.cards.slice(0, 2).map((c) => c.id), minimizedCardIds: [], activeViewMap: {}, focusedCardId: null },
      },
      shareLink: {
        id: link.id, spaceId: space.id, cardId: link.cardId, urlPath: `/s/${rawToken}`,
        access: link.access, remixable: link.remixable && doc.remixable !== false,
        includeSampleData: Boolean(link.includeSampleData), requiresAuth: false,
        expiresAt: link.expiresAt, revokedAt: link.revokedAt, useCount: link.useCount,
      },
    };
  }

  function joinViaShareToken(rawActor, rawToken) {
    const actor = normalizeActor(rawActor);
    const link = lookupActiveShareLink(rawToken);
    const space = requireSpace(link.spaceId);
    const roleForAccess = link.access === 'shape' ? 'editor' : link.access === 'use' ? 'member' : 'viewer';
    if (!space.members.has(actor.id)) {
      space.members.set(actor.id, { userId: actor.id, name: actor.name, role: roleForAccess, joinedAt: nowIso() });
    }
    return getSpaceDetail(actor, space.id);
  }

  function remixFromShareToken(rawActor, rawToken, { name, includeStarterRecords } = {}) {
    const actor = normalizeActor(rawActor);
    const link = lookupActiveShareLink(rawToken);
    const sourceSpace = requireSpace(link.spaceId);
    const sourceDoc = getPublishedRevision(sourceSpace).document;
    if (!link.remixable || sourceDoc.remixable === false) {
      throw new V3StoreError(403, 'REMIX_DISABLED', 'This Space cannot be remixed.');
    }

    const sanitized = defaultSanitizeDocumentForRemix(sourceDoc, { preserveDocs: true });
    const {
      doc: remixedBlueprint,
      keptCardIds,
      exposedEntityIds,
      exposedQueryIds,
    } = pruneRemixedDocument(sourceDoc, sanitized, { allowedCardId: link.cardId });

    const newSpace = internalCreateSpace(actor, {
      ...remixedBlueprint,
      format: 'space-mango-document',
      version: remixedBlueprint.version || sourceDoc.version || '4.0',
      name: String(name || `${sourceDoc.name} (Remix)`).trim(),
      icon: remixedBlueprint.icon ?? sourceDoc.icon,
      theme: remixedBlueprint.theme ?? sourceDoc.theme,
      remixable: true,
    });

    // Clone Living Docs (`space_docs` equivalent in memory) for exposed docs
    const srcDocs = docsBySpace?.get(sourceSpace.id);
    if (docsBySpace && Object.keys(remixedBlueprint.docs || {}).length > 0) {
      if (!docsBySpace.has(newSpace.id)) docsBySpace.set(newSpace.id, new Map());
      const dstDocs = docsBySpace.get(newSpace.id);
      for (const [docId, docDef] of Object.entries(remixedBlueprint.docs || {})) {
        const srcDoc = srcDocs?.get(docId);
        if (srcDoc) {
          const safeDocJson = redactRestrictedDocEmbeds(clone(srcDoc.docJson), exposedEntityIds, exposedQueryIds);
          dstDocs.set(docId, {
            id: docId,
            spaceId: newSpace.id,
            cardId: srcDoc.cardId && keptCardIds.has(srcDoc.cardId) ? srcDoc.cardId : null,
            title: srcDoc.title || docDef?.title || 'Notes',
            docJson: safeDocJson,
            doc_json: safeDocJson,
            markdownCache: srcDoc.markdownCache || docDef?.initialMarkdown || '',
            markdown_cache: srcDoc.markdownCache || docDef?.initialMarkdown || '',
            recordVersion: 1,
            record_version: 1,
            updatedBy: actor.id,
            updatedAt: nowIso(),
          });
        } else {
          const md = docDef?.initialMarkdown || '';
          const safeDocJson = redactRestrictedDocEmbeds(
            {
              type: 'doc',
              content: md
                ? md.split('\n').map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] }))
                : [{ type: 'paragraph', content: [] }],
            },
            exposedEntityIds,
            exposedQueryIds
          );
          dstDocs.set(docId, {
            id: docId,
            spaceId: newSpace.id,
            cardId: null,
            title: docDef?.title || 'Notes',
            docJson: safeDocJson,
            doc_json: safeDocJson,
            markdownCache: md,
            markdown_cache: md,
            recordVersion: 1,
            record_version: 1,
            updatedBy: actor.id,
            updatedAt: nowIso(),
          });
        }
      }
    }

    const shouldIncludeStarter =
      includeStarterRecords === true || (includeStarterRecords !== false && Boolean(link.includeSampleData));
    if (shouldIncludeStarter && recordsBySpace && typeof insertCommittedRecord === 'function') {
      const srcRecs = recordsBySpace.get(sourceSpace.id);
      if (srcRecs) {
        for (const entId of Object.keys(remixedBlueprint.entities || {})) {
          const entMap = srcRecs.get(entId);
          if (!entMap) continue;
          const rows = [...entMap.values()].filter((r) => !r.archived).slice(0, 25);
          for (const row of rows) {
            insertCommittedRecord(newSpace, entId, clone(row.values || {}), {
              createdBy: actor.name,
              createdById: actor.id,
              updatedBy: actor.name,
              updatedById: actor.id,
            });
          }
        }
      }
    }

    writeAudit(newSpace.id, actor.id, 'space.remixed', 'space', sourceSpace.id, {
      shareLinkId: link.id,
      includeStarterRecords: shouldIncludeStarter,
    });
    return formatSpaceForActor(newSpace, actor, newSpace.members.get(actor.id));
  }

  function listShareLinks(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) return [];
    const links = [];
    for (const link of shareLinksById.values()) {
      if (link.spaceId === space.id && !link.revokedAt) {
        links.push({
          id: link.id, spaceId: link.spaceId, cardId: link.cardId, urlPath: `/s/${link.id}`,
          access: link.access, remixable: link.remixable, includeSampleData: Boolean(link.includeSampleData),
          requiresAuth: false, expiresAt: link.expiresAt, revokedAt: link.revokedAt,
          useCount: link.useCount, createdAt: link.createdAt,
        });
      }
    }
    return links;
  }

  function listMembers(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    requireMembership(space, actor);
    return [...space.members.values()].map((m) => ({
      userId: m.userId, name: m.name, role: m.role,
      avatarInitials: String(m.name || 'U').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase(),
      joinedAt: m.joinedAt,
    }));
  }

  function addMember(rawActor, spaceId, { email = '', userId = '', name = '', role = 'member' } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const caller = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(caller.role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can invite members.');
    const cleanRole = ['editor', 'member', 'viewer'].includes(role) ? role : 'member';
    const id = String(userId || email || '').trim();
    if (!id) throw new V3StoreError(400, 'INVALID_MEMBER', 'Member email or userId is required.');
    const existing = space.members.get(id);
    if (!existing) {
      space.members.set(id, { userId: id, name: String(name || email || id).trim(), role: cleanRole, joinedAt: nowIso() });
    } else if (existing.role !== 'owner') existing.role = cleanRole;
    writeAudit(space.id, actor.id, 'member.invited', 'member', id, { role: cleanRole });
    return listMembers(actor, spaceId);
  }

  function updateMemberRole(rawActor, spaceId, targetUserId, { role } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const caller = requireMembership(space, actor);
    if (caller.role !== 'owner') throw new V3StoreError(403, 'FORBIDDEN', 'Only the Space owner can change member roles.');
    if (!['editor', 'member', 'viewer'].includes(role)) throw new V3StoreError(400, 'INVALID_ROLE', 'Role must be editor, member, or viewer.');
    const target = space.members.get(targetUserId);
    if (!target) throw new V3StoreError(404, 'MEMBER_NOT_FOUND', 'Member not found.');
    if (target.role === 'owner') throw new V3StoreError(400, 'CANNOT_MODIFY_OWNER', 'Cannot change owner role.');
    target.role = role;
    return listMembers(actor, spaceId);
  }

  function removeMember(rawActor, spaceId, targetUserId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const caller = requireMembership(space, actor);
    if (caller.role !== 'owner') throw new V3StoreError(403, 'FORBIDDEN', 'Only the Space owner can remove members.');
    if (targetUserId === actor.id) throw new V3StoreError(400, 'CANNOT_REMOVE_OWNER', 'The Space owner cannot be removed.');
    space.members.delete(targetUserId);
    return listMembers(actor, spaceId);
  }

  return {
    addReaction, listReactions, listShareLinks, createShareLink, revokeShareLink,
    resolveShareToken, remixFromShareToken, joinViaShareToken, listMembers, addMember,
    updateMemberRole, removeMember,
  };
}

export function createPostgresSpaceSharingDomain(ctx) {
  const { pool, loadSpaceWithRole, loadRevisionDoc, createSpace, getSpaceDetail, sanitizeDocumentForRemix } = ctx;
  const sampleDataLinkIds = new Map();
  const pendingInviteUrls = new Map();

  async function addReaction(rawActor, spaceId, { cardId, recordId = null, emoji = '🥭' } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (cardId) {
      const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
      const card = (pubRev?.document_json?.cards || []).find((c) => c.id === cardId);
      if (card && getCardAccess(card, spaceRow.member_role) === 'none') {
        throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to Card "${cardId}".`);
      }
    }
    const cleanEmoji = String(emoji || '🥭').trim().slice(0, 16);
    if (!cleanEmoji) {
      throw new V3StoreError(400, 'INVALID_EMOJI', 'A reaction emoji is required.');
    }
    const existingRes = await pool.query(
      `SELECT id FROM public.card_reactions
       WHERE space_id = $1 AND card_id = $2 AND COALESCE(record_id, '') = COALESCE($3, '') AND user_id = $4::uuid AND emoji = $5`,
      [spaceId, cardId, recordId, actor.uuid, cleanEmoji]
    );
    let toggled = 'added';
    if (existingRes.rows.length > 0) {
      await pool.query(
        `DELETE FROM public.card_reactions
         WHERE space_id = $1 AND card_id = $2 AND COALESCE(record_id, '') = COALESCE($3, '') AND user_id = $4::uuid AND emoji = $5`,
        [spaceId, cardId, recordId, actor.uuid, cleanEmoji]
      );
      toggled = 'removed';
    } else {
      await pool.query(
        `INSERT INTO public.card_reactions (id, space_id, card_id, record_id, user_id, emoji, created_at)
         VALUES ($1, $2, $3, $4, $5::uuid, $6, now())`,
        [shortId('rxn'), spaceId, cardId, recordId, actor.uuid, cleanEmoji]
      );
    }
    return { toggled, ...(await listReactions(actor, spaceId, cardId)) };
  }

  async function listReactions(rawActor, spaceId, cardId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (cardId) {
      const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
      const card = (pubRev?.document_json?.cards || []).find((c) => c.id === cardId);
      if (card && getCardAccess(card, spaceRow.member_role) === 'none') {
        throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to Card "${cardId}".`);
      }
    }
    const { rows } = await pool.query(
      `SELECT id, card_id, record_id, user_id, emoji, created_at FROM public.card_reactions
       WHERE space_id = $1 AND ($2 = '' OR card_id = $2) ORDER BY created_at ASC`,
      [spaceId, cardId || '']
    );
    const counts = {};
    const viewerSet = new Set();
    for (const r of rows) {
      counts[r.emoji] = (counts[r.emoji] || 0) + 1;
      if (String(r.user_id).toLowerCase() === actor.uuid) viewerSet.add(r.emoji);
    }
    return {
      cardId, counts, total: rows.length,
      summary: {
        cardId, recordId: null, counts, viewerEmojis: [...viewerSet], totalCheers: rows.length,
        recentCelebration: rows.length > 0 ? `Cheered ${rows[rows.length - 1].emoji}` : null,
      },
    };
  }

  async function listShareLinks(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) return [];
    const { rows } = await pool.query(
      `SELECT id, space_id, card_id, access, remixable, requires_auth, expires_at, revoked_at, use_count, created_at
       FROM public.share_links WHERE space_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC`,
      [spaceId]
    );
    return rows.map((r) => ({
      id: r.id, spaceId: r.space_id, cardId: r.card_id, urlPath: null,
      access: r.access, remixable: Boolean(r.remixable),
      includeSampleData: Boolean(sampleDataLinkIds.get(r.id)),
      requiresAuth: Boolean(r.requires_auth),
      expiresAt: r.expires_at, revokedAt: r.revoked_at, useCount: Number(r.use_count || 0),
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    }));
  }

  async function createShareLink(
    rawActor,
    spaceId,
    { cardId = null, access = 'view', remixable = true, requiresAuth = false, includeSampleData = false, revokeExisting = false, expiresInHours = 168 } = {}
  ) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can create Share links.');
    if (!['view', 'use', 'shape'].includes(access)) throw new V3StoreError(400, 'INVALID_ACCESS', 'Share link access must be view, use, or shape.');
    if (revokeExisting === true) {
      await pool.query(
        `UPDATE public.share_links
         SET revoked_at = now()
         WHERE space_id = $1 AND COALESCE(card_id, '') = COALESCE($2, '') AND access = $3 AND remixable = $4 AND revoked_at IS NULL`,
        [spaceId, cardId, access, Boolean(remixable)]
      );
    }
    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const id = shortId('shr');
    const expiresAt = Number(expiresInHours) > 0 ? new Date(Date.now() + Number(expiresInHours) * 3600 * 1000).toISOString() : null;
    await pool.query(
      `INSERT INTO public.share_links (id, space_id, card_id, token_hash, access, remixable, requires_auth, expires_at, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid, now())`,
      [id, spaceId, cardId, tokenHash, access, Boolean(remixable), Boolean(requiresAuth), expiresAt, actor.uuid]
    );
    if (includeSampleData) {
      sampleDataLinkIds.set(id, true);
    }
    const link = {
      id, spaceId, cardId, access, remixable: Boolean(remixable),
      includeSampleData: Boolean(includeSampleData), requiresAuth: Boolean(requiresAuth),
      expiresAt, revokedAt: null, useCount: 0, createdAt: new Date().toISOString(),
    };
    return { link, token: rawToken, sharePath: `/s/${rawToken}` };
  }

  async function revokeShareLink(rawActor, spaceId, linkId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can revoke Share links.');
    await pool.query(`UPDATE public.share_links SET revoked_at = now() WHERE id = $1 AND space_id = $2`, [linkId, spaceId]);
    return { id: linkId, spaceId, revokedAt: new Date().toISOString() };
  }

  async function resolveShareToken(rawToken) {
    const { rows } = await pool.query(`SELECT * FROM public.share_links WHERE token_hash = $1`, [hashToken(rawToken)]);
    if (!rows.length) throw new V3StoreError(404, 'SHARE_LINK_NOT_FOUND', 'Share link not found.');
    const link = rows[0];
    if (link.revoked_at) throw new V3StoreError(403, 'SHARE_LINK_REVOKED', 'This Share link has been revoked.');
    if (link.expires_at && Date.parse(link.expires_at) <= Date.now()) throw new V3StoreError(403, 'SHARE_LINK_EXPIRED', 'This Share link has expired.');
    await pool.query(`UPDATE public.share_links SET use_count = use_count + 1 WHERE id = $1`, [link.id]);
    const spaceRes = await pool.query(`SELECT * FROM public.spaces WHERE id = $1 AND archived_at IS NULL`, [link.space_id]);
    if (!spaceRes.rows.length) throw new V3StoreError(404, 'SPACE_NOT_FOUND', 'Space not found.');
    const spaceRow = spaceRes.rows[0];
    const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
    const sourceDoc = pubRev.document_json || {};
    const roleForAccess = link.access === 'shape' ? 'editor' : link.access === 'use' ? 'member' : 'viewer';
    const rawFiltered = filterDocumentForRole(sourceDoc, roleForAccess, { allowedCardId: link.card_id });
    const { filtered, exposedEntities, exposedQueries } = pruneResolvedDocument(sourceDoc, rawFiltered, {
      allowedCardId: link.card_id,
    });

    const reactionsByCard = {};
    const { rows: rxnRows } = await pool.query(`SELECT card_id, emoji FROM public.card_reactions WHERE space_id = $1`, [link.space_id]);
    for (const card of filtered.cards) {
      const counts = {};
      let total = 0;
      for (const r of rxnRows) {
        if (r.card_id === card.id) { counts[r.emoji] = (counts[r.emoji] || 0) + 1; total += 1; }
      }
      reactionsByCard[card.id] = { cardId: card.id, recordId: null, counts, viewerEmojis: [], totalCheers: total };
    }

    const recordsByEntity = {};
    for (const entId of Object.keys(filtered.entities || {})) recordsByEntity[entId] = [];
    const { rows: recRows } = await pool.query(
      `SELECT * FROM public.space_records WHERE space_id = $1 AND archived = false ORDER BY updated_at DESC`,
      [link.space_id]
    );
    for (const r of recRows) {
      if (recordsByEntity[r.entity_id] && recordsByEntity[r.entity_id].length < 50) {
        recordsByEntity[r.entity_id].push(sanitizePreviewRecord(formatRecordRow(r, 'Shared')));
      }
    }

    const docsById = {};
    const { rows: docRows } = await pool.query(`SELECT * FROM public.space_docs WHERE space_id = $1`, [link.space_id]);
    for (const d of docRows) {
      if (filtered.docs && Object.prototype.hasOwnProperty.call(filtered.docs, d.id)) {
        docsById[d.id] = formatDocRow(d, exposedEntities, exposedQueries);
      }
    }
    for (const [dId, dDef] of Object.entries(filtered.docs || {})) {
      if (!docsById[dId]) {
        const md = dDef?.initialMarkdown || '';
        docsById[dId] = formatDocRow(
          {
            id: dId,
            space_id: spaceRow.id,
            card_id: null,
            title: dDef?.title || 'Notes',
            doc_json: {
              type: 'doc',
              content: md
                ? md.split('\n').map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] }))
                : [{ type: 'paragraph', content: [] }],
            },
            markdown_cache: md,
            record_version: 1,
            updated_by: null,
            updated_at: spaceRow.updated_at,
          },
          exposedEntities,
          exposedQueries
        );
      }
    }

    const queries = {};
    for (const [qId, qDef] of Object.entries(filtered.queries || {})) {
      queries[qId] = computeQueryResult(qId, qDef, recordsByEntity[qDef.entityId] || []);
    }

    const includeSampleData = Boolean(sampleDataLinkIds.get(link.id));
    const remixable = Boolean(link.remixable) && sourceDoc.remixable !== false;

    return {
      linkId: link.id, spaceId: link.space_id, name: filtered.name, icon: filtered.icon, theme: filtered.theme,
      access: link.access, remixable, includeSampleData, cardId: link.card_id,
      cards: filtered.cards, entities: filtered.entities, queries: filtered.queries,
      space: {
        space: {
          id: spaceRow.id, spaceId: spaceRow.id, name: filtered.name || spaceRow.name, icon: filtered.icon || spaceRow.icon,
          theme: filtered.theme || spaceRow.theme, role: roleForAccess, hasDraft: false, cardCount: filtered.cards.length,
          updatedAt: spaceRow.updated_at instanceof Date ? spaceRow.updated_at.toISOString() : String(spaceRow.updated_at),
        },
        document: { ...filtered, spaceId: spaceRow.id }, draftDocument: null, hasDraft: false, recordsByEntity,
        docsById, queries, reactionsByCard, revisions: [], shareLinks: [], members: [], tasks: [],
        desk: { openCardIds: filtered.cards.slice(0, 2).map((c) => c.id), minimizedCardIds: [], activeViewMap: {}, focusedCardId: null },
      },
      shareLink: {
        id: link.id, spaceId: link.space_id, cardId: link.card_id, urlPath: `/s/${rawToken}`,
        access: link.access, remixable, includeSampleData, requiresAuth: Boolean(link.requires_auth),
        expiresAt: link.expires_at, revokedAt: link.revoked_at, useCount: Number(link.use_count || 0) + 1,
      },
    };
  }

  async function remixFromShareToken(rawActor, rawToken, { name, includeStarterRecords } = {}) {
    const actor = normalizeActor(rawActor);
    const { rows } = await pool.query(`SELECT * FROM public.share_links WHERE token_hash = $1`, [hashToken(rawToken)]);
    if (!rows.length) throw new V3StoreError(404, 'SHARE_LINK_NOT_FOUND', 'Share link not found.');
    const link = rows[0];
    if (link.revoked_at) throw new V3StoreError(403, 'SHARE_LINK_REVOKED', 'This Share link has been revoked.');
    if (link.expires_at && Date.parse(link.expires_at) <= Date.now()) throw new V3StoreError(403, 'SHARE_LINK_EXPIRED', 'This Share link has expired.');
    await pool.query(`UPDATE public.share_links SET use_count = use_count + 1 WHERE id = $1`, [link.id]);

    const spaceRes = await pool.query(`SELECT * FROM public.spaces WHERE id = $1 AND archived_at IS NULL`, [link.space_id]);
    if (!spaceRes.rows.length) throw new V3StoreError(404, 'SPACE_NOT_FOUND', 'Space not found.');
    const spaceRow = spaceRes.rows[0];
    const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
    const sourceDoc = pubRev?.document_json || {};
    if (!link.remixable || sourceDoc.remixable === false) {
      throw new V3StoreError(403, 'REMIX_DISABLED', 'This Space cannot be remixed.');
    }

    const sanitizeFn = sanitizeDocumentForRemix || defaultSanitizeDocumentForRemix;
    const sanitized = sanitizeFn(sourceDoc, { preserveDocs: true });
    const {
      doc: remixedBlueprint,
      exposedEntityIds,
      exposedQueryIds,
    } = pruneRemixedDocument(sourceDoc, sanitized, { allowedCardId: link.card_id });

    const { rows: srcDocRows } = await pool.query(`SELECT * FROM public.space_docs WHERE space_id = $1`, [link.space_id]);
    const docIdMap = remapDocIdsForPostgres(remixedBlueprint, srcDocRows);

    const createdSpace = await createSpace(actor, {
      ...remixedBlueprint,
      format: 'space-mango-document',
      version: remixedBlueprint.version || sourceDoc.version || '4.0',
      spaceId: shortId('spc'),
      name: name || `${sourceDoc.name || spaceRow.name} (Remix)`,
      icon: remixedBlueprint.icon ?? sourceDoc.icon ?? spaceRow.icon,
      theme: remixedBlueprint.theme ?? sourceDoc.theme ?? spaceRow.theme,
      remixable: true,
    });

    const srcRowById = new Map(srcDocRows.map((r) => [r.id, r]));
    for (const [oldDocId, newDocId] of docIdMap.entries()) {
      const srcRow = srcRowById.get(oldDocId);
      if (!srcRow) continue;
      const safeDocJson = redactRestrictedDocEmbeds(
        srcRow.doc_json || { type: 'doc', content: [] },
        exposedEntityIds,
        exposedQueryIds
      );
      await pool.query(
        `UPDATE public.space_docs SET title = $3, doc_json = $4::jsonb, markdown_cache = $5, record_version = record_version + 1, updated_by = $6::uuid, updated_at = now()
         WHERE id = $1 AND space_id = $2 RETURNING *`,
        [newDocId, createdSpace.spaceId, srcRow.title || 'Notes', JSON.stringify(safeDocJson), srcRow.markdown_cache || '', actor.uuid]
      );
    }

    const shouldIncludeStarter =
      includeStarterRecords === true || (includeStarterRecords !== false && Boolean(sampleDataLinkIds.get(link.id)));
    if (shouldIncludeStarter && typeof ctx.getRecordsDomain === 'function') {
      const { rows: srcRecRows } = await pool.query(
        `SELECT * FROM public.space_records WHERE space_id = $1 AND archived = false ORDER BY updated_at DESC`,
        [link.space_id]
      );
      const countsByEntity = new Map();
      for (const r of srcRecRows) {
        if (!remixedBlueprint.entities?.[r.entity_id]) continue;
        const n = countsByEntity.get(r.entity_id) || 0;
        if (n >= 25) continue;
        countsByEntity.set(r.entity_id, n + 1);
        try {
          await ctx.getRecordsDomain().createRecord(actor, createdSpace.spaceId, r.entity_id, r.values_json || {});
        } catch {
          // Skip invalid starter row safely
        }
      }
    }

    return createdSpace;
  }

  async function listMembers(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    await loadSpaceWithRole(actor, spaceId);
    const { rows } = await pool.query(`SELECT user_id, role, joined_at FROM public.space_members WHERE space_id = $1 ORDER BY joined_at ASC`, [spaceId]);
    const members = rows.map((r) => {
      const isSelf = String(r.user_id).toLowerCase() === actor.uuid;
      const label = isSelf ? actor.name : `Member ${String(r.user_id).slice(0, 6)}`;
      return {
        userId: r.user_id, name: label, role: r.role, avatarInitials: label.slice(0, 2).toUpperCase(),
        joinedAt: r.joined_at instanceof Date ? r.joined_at.toISOString() : String(r.joined_at),
      };
    });
    let pendingRows = [];
    try {
      const pendingRes = await pool.query(
        `SELECT id, email_lower, role, created_at FROM public.space_pending_invites WHERE space_id = $1 AND claimed_at IS NULL ORDER BY created_at ASC`,
        [spaceId]
      );
      pendingRows = Array.isArray(pendingRes?.rows) ? pendingRes.rows : [];
    } catch {
      pendingRows = [];
    }
    for (const inv of pendingRows) {
      const inviteUrl = pendingInviteUrls.get(inv.id);
      members.push({
        userId: `pending:${inv.id}`,
        name: inv.email_lower,
        email: inv.email_lower,
        role: inv.role,
        avatarInitials: String(inv.email_lower || 'IN').slice(0, 2).toUpperCase(),
        joinedAt: inv.created_at instanceof Date ? inv.created_at.toISOString() : String(inv.created_at),
        pending: true,
        ...(inviteUrl ? { inviteUrl } : {}),
      });
    }
    return members;
  }

  async function addMember(rawActor, spaceId, { email = '', userId = '', role = 'member' } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can invite members.');
    const cleanRole = ['editor', 'member', 'viewer'].includes(role) ? role : 'member';
    let targetUuid = userId ? actorToUuid(userId) : '';
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!targetUuid && cleanEmail) {
      const res = await pool.query(`SELECT actor_uuid, uid FROM public.users WHERE lower(email) = $1 LIMIT 1`, [cleanEmail]);
      if (res.rows[0]?.actor_uuid) {
        targetUuid = String(res.rows[0].actor_uuid).toLowerCase();
      } else {
        const rawToken = crypto.randomBytes(24).toString('base64url');
        const tokenHash = hashToken(rawToken);
        const invitePath = `/s/${rawToken}`;
        const shareAccess = cleanRole === 'editor' ? 'shape' : cleanRole === 'member' ? 'use' : 'view';
        const expiresAt = new Date(Date.now() + 168 * 3600 * 1000).toISOString();
        await pool.query(
          `INSERT INTO public.share_links (id, space_id, card_id, token_hash, access, remixable, requires_auth, expires_at, created_by, created_at)
           VALUES ($1, $2, NULL, $3, $4, false, true, $5, $6::uuid, now())`,
          [shortId('shr'), spaceId, tokenHash, shareAccess, expiresAt, actor.uuid]
        );
        const inviteId = shortId('inv');
        const invRes = await pool.query(
          `INSERT INTO public.space_pending_invites (id, tenant_id, space_id, email_lower, role, invited_by, token_hash, created_at)
           VALUES ($1, $2, $3, $4, $5, $6::uuid, $7, now())
           ON CONFLICT (space_id, email_lower) DO UPDATE
             SET role = EXCLUDED.role,
                 invited_by = EXCLUDED.invited_by,
                 token_hash = EXCLUDED.token_hash,
                 claimed_at = NULL
           RETURNING id`,
          [inviteId, spaceRow.tenant_id, spaceId, cleanEmail, cleanRole, actor.uuid, tokenHash]
        );
        const savedInviteId = invRes?.rows?.[0]?.id || inviteId;
        pendingInviteUrls.set(savedInviteId, invitePath);
        await pool.query(
          `INSERT INTO public.audit_logs (id, tenant_id, space_id, actor_user_id, action, target_type, target_id, metadata_json)
           VALUES ($1, $2, $3, $4::uuid, 'member.invited', 'pending_invite', $5, $6::jsonb)`,
          [shortId('aud'), spaceRow.tenant_id, spaceId, actor.uuid, savedInviteId, JSON.stringify({ role: cleanRole, email: cleanEmail, pending: true })]
        );
        return listMembers(actor, spaceId);
      }
    }
    if (!targetUuid) throw new V3StoreError(400, 'INVALID_MEMBER', 'Member email or userId is required.');
    await pool.query(
      `INSERT INTO public.space_members (space_id, user_id, role, invited_by, joined_at)
       VALUES ($1, $2::uuid, $3, $4::uuid, now())
       ON CONFLICT (space_id, user_id) DO UPDATE SET role = CASE WHEN public.space_members.role = 'owner' THEN 'owner' ELSE EXCLUDED.role END`,
      [spaceId, targetUuid, cleanRole, actor.uuid]
    );
    await pool.query(
      `INSERT INTO public.audit_logs (id, tenant_id, space_id, actor_user_id, action, target_type, target_id, metadata_json)
       VALUES ($1, $2, $3, $4::uuid, 'member.invited', 'member', $5, $6::jsonb)`,
      [shortId('aud'), spaceRow.tenant_id, spaceId, actor.uuid, targetUuid, JSON.stringify({ role: cleanRole, email: cleanEmail || undefined })]
    );
    return listMembers(actor, spaceId);
  }

  async function updateMemberRole(rawActor, spaceId, targetUserId, { role } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (spaceRow.member_role !== 'owner') throw new V3StoreError(403, 'FORBIDDEN', 'Only the Space owner can change member roles.');
    if (!['editor', 'member', 'viewer'].includes(role)) throw new V3StoreError(400, 'INVALID_ROLE', 'Role must be editor, member, or viewer.');
    if (String(targetUserId).startsWith('pending:')) {
      const inviteId = String(targetUserId).slice('pending:'.length);
      await pool.query(`UPDATE public.space_pending_invites SET role = $3 WHERE id = $1 AND space_id = $2`, [inviteId, spaceId, role]);
      return listMembers(actor, spaceId);
    }
    await pool.query(`UPDATE public.space_members SET role = $3 WHERE space_id = $1 AND user_id = $2::uuid AND role <> 'owner'`, [spaceId, actorToUuid(targetUserId), role]);
    return listMembers(actor, spaceId);
  }

  async function removeMember(rawActor, spaceId, targetUserId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (spaceRow.member_role !== 'owner') throw new V3StoreError(403, 'FORBIDDEN', 'Only the Space owner can remove members.');
    if (String(targetUserId).startsWith('pending:')) {
      const inviteId = String(targetUserId).slice('pending:'.length);
      pendingInviteUrls.delete(inviteId);
      await pool.query(`DELETE FROM public.space_pending_invites WHERE id = $1 AND space_id = $2`, [inviteId, spaceId]);
      return listMembers(actor, spaceId);
    }
    const targetUuid = actorToUuid(targetUserId);
    if (targetUuid === actor.uuid) throw new V3StoreError(400, 'CANNOT_REMOVE_OWNER', 'The Space owner cannot be removed.');
    await pool.query(`DELETE FROM public.space_members WHERE space_id = $1 AND user_id = $2::uuid AND role <> 'owner'`, [spaceId, targetUuid]);
    return listMembers(actor, spaceId);
  }

  async function joinViaShareToken(rawActor, rawToken) {
    const actor = normalizeActor(rawActor);
    const { rows } = await pool.query(`SELECT * FROM public.share_links WHERE token_hash = $1`, [hashToken(rawToken)]);
    if (!rows.length) throw new V3StoreError(404, 'SHARE_LINK_NOT_FOUND', 'Share link not found.');
    const link = rows[0];
    if (link.revoked_at) throw new V3StoreError(403, 'SHARE_LINK_REVOKED', 'This Share link has been revoked.');
    if (link.expires_at && Date.parse(link.expires_at) <= Date.now()) throw new V3StoreError(403, 'SHARE_LINK_EXPIRED', 'This Share link has expired.');
    const roleForAccess = link.access === 'shape' ? 'editor' : link.access === 'use' ? 'member' : 'viewer';
    await pool.query(
      `INSERT INTO public.space_members (space_id, user_id, role, invited_by, joined_at)
       VALUES ($1, $2::uuid, $3, $4::uuid, now()) ON CONFLICT (space_id, user_id) DO NOTHING`,
      [link.space_id, actor.uuid, roleForAccess, link.created_by]
    );
    return getSpaceDetail(actor, link.space_id);
  }

  return {
    addReaction, listReactions, listShareLinks, createShareLink, revokeShareLink,
    resolveShareToken, remixFromShareToken, listMembers, addMember, updateMemberRole,
    removeMember, joinViaShareToken,
  };
}
