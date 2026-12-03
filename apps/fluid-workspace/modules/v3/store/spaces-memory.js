import {
  SHAPER_ROLES,
  VALID_FIELD_TYPES_V4,
  V3StoreError,
  clone,
  collectCardEntityIds,
  collectCardQueryIds,
  filterDocumentForRole,
  getCardAccess,
  normalizeActor,
  nowIso,
  shortId,
} from './shared.js';

export function createMemorySpacesCore(ctx) {
  const {
    spaces,
    recordsBySpace,
    docsBySpace,
    reactionsBySpace,
    deskStateByKey,
    tasksById,
    requireSpace,
    requireMembership,
    getPublishedRevision,
    getDraftRevision,
    writeAudit,
    internalCreateSpace,
    mergeAdditiveEntities,
    getOrCreateDeskState,
    formatSpaceForActor,
    getRecordsDomain,
    getJobsDomain,
    getSharingDomain,
  } = ctx;

  function listSpaces(rawActor) {
    const actor = normalizeActor(rawActor);
    const list = [];
    for (const space of spaces.values()) {
      if (space.archivedAt) continue;
      const member = space.members.get(actor.id);
      if (!member) continue;
      const formatted = formatSpaceForActor(space, actor, member);
      const pendingApprovals =
        member.role === 'owner'
          ? [...tasksById.values()].filter((t) => t.spaceId === space.id && t.status === 'awaiting_approval').length
          : 0;
      list.push({
        id: formatted.spaceId,
        spaceId: formatted.spaceId,
        name: formatted.name,
        icon: formatted.icon,
        theme: formatted.theme,
        role: formatted.role,
        hasDraft: Boolean(formatted.draftRevisionId),
        pendingApprovals,
        revisionId: formatted.revisionId,
        publishedRevisionId: formatted.publishedRevisionId,
        draftRevisionId: formatted.draftRevisionId,
        cardCount: formatted.cards.length,
        updatedAt: formatted.updatedAt,
      });
    }
    return list;
  }

  function createSpace(rawActor, doc) {
    const actor = normalizeActor(rawActor);
    if (!doc || typeof doc !== 'object' || !String(doc.name || '').trim()) {
      throw new V3StoreError(400, 'INVALID_SPACE_DOCUMENT', 'Space document must include a name.');
    }
    const extraMembers = Array.isArray(doc.members) ? doc.members : [];
    const seedRecordsMap =
      doc.seedRecords && typeof doc.seedRecords === 'object' && !Array.isArray(doc.seedRecords)
        ? clone(doc.seedRecords)
        : null;
    const space = internalCreateSpace(actor, doc, extraMembers);
    if (seedRecordsMap) {
      for (const [eid, rows] of Object.entries(seedRecordsMap)) {
        if (!space.entities?.[eid] || !Array.isArray(rows)) continue;
        for (const rowValues of rows.slice(0, 6)) {
          try {
            getRecordsDomain().createRecord(rawActor, space.id, eid, rowValues);
          } catch {
            // Skip invalid starter item safely
          }
        }
      }
    }
    return formatSpaceForActor(space, actor, space.members.get(actor.id));
  }

  function getSpace(rawActor, spaceId, options = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    return formatSpaceForActor(space, actor, member, options);
  }

  function updateDeskState(rawActor, spaceId, { openCardIds, minimizedCardIds, activeViewMap } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const publishedRev = getPublishedRevision(space);
    const visibleCardIds = new Set(
      (publishedRev.document.cards || []).filter((c) => getCardAccess(c, member.role) !== 'none').map((c) => c.id)
    );
    const existing = getOrCreateDeskState(actor.id, spaceId, [...visibleCardIds].map((id) => ({ id })));
    const record = {
      userId: actor.id,
      spaceId,
      openCardIds: Array.isArray(openCardIds) ? openCardIds.filter((id) => visibleCardIds.has(id)) : existing.openCardIds,
      minimizedCardIds: Array.isArray(minimizedCardIds) ? minimizedCardIds.filter((id) => visibleCardIds.has(id)) : existing.minimizedCardIds,
      activeViewMap: activeViewMap && typeof activeViewMap === 'object' && !Array.isArray(activeViewMap)
        ? { ...existing.activeViewMap, ...clone(activeViewMap) }
        : existing.activeViewMap,
      updatedAt: nowIso(),
    };
    deskStateByKey.set(`${actor.id}:${spaceId}`, record);
    return clone(record);
  }

  function saveDraft(rawActor, spaceId, nextDoc) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can save Space drafts.');
    if (!nextDoc || typeof nextDoc !== 'object') throw new V3StoreError(400, 'INVALID_SPACE_DOCUMENT', 'Draft document must be an object.');

    const baseRev = getDraftRevision(space) || getPublishedRevision(space);
    const baseDoc = baseRev.document;
    const incomingCards = Array.isArray(nextDoc.cards) ? clone(nextDoc.cards) : clone(baseDoc.cards);
    const incomingCardIds = new Set(incomingCards.map((c) => c.id));
    if (member.role !== 'owner') {
      for (const existingCard of baseDoc.cards || []) {
        if (getCardAccess(existingCard, member.role) === 'none' && !incomingCardIds.has(existingCard.id)) {
          incomingCards.push(clone(existingCard));
        }
      }
    }

    const mergedDoc = {
      format: 'space-mango-document',
      version: nextDoc.version ?? baseDoc.version ?? '3.5',
      spaceId: space.id,
      name: String(nextDoc.name || baseDoc.name).trim(),
      ...(nextDoc.subtitle !== undefined ? { subtitle: nextDoc.subtitle } : baseDoc.subtitle !== undefined ? { subtitle: baseDoc.subtitle } : {}),
      ...(nextDoc.headline !== undefined ? { headline: nextDoc.headline } : baseDoc.headline !== undefined ? { headline: baseDoc.headline } : {}),
      icon: nextDoc.icon ?? baseDoc.icon,
      theme: nextDoc.theme ?? baseDoc.theme,
      ...(nextDoc.companion !== undefined ? { companion: clone(nextDoc.companion) } : baseDoc.companion !== undefined ? { companion: clone(baseDoc.companion) } : {}),
      remixable: nextDoc.remixable !== undefined ? Boolean(nextDoc.remixable) : baseDoc.remixable,
      outcomes: Array.isArray(nextDoc.outcomes) ? clone(nextDoc.outcomes) : (Array.isArray(baseDoc.outcomes) ? clone(baseDoc.outcomes) : []),
      entities: mergeAdditiveEntities(baseDoc.entities, nextDoc.entities),
      docs: nextDoc.docs ? { ...clone(baseDoc.docs || {}), ...clone(nextDoc.docs) } : clone(baseDoc.docs || {}),
      queries: nextDoc.queries ? { ...clone(baseDoc.queries), ...clone(nextDoc.queries) } : clone(baseDoc.queries),
      actions: nextDoc.actions ? { ...clone(baseDoc.actions || {}), ...clone(nextDoc.actions) } : clone(baseDoc.actions || {}),
      approvalRules: Array.isArray(nextDoc.approvalRules) ? clone(nextDoc.approvalRules) : clone(baseDoc.approvalRules),
      aiTasks: nextDoc.aiTasks ? { ...clone(baseDoc.aiTasks), ...clone(nextDoc.aiTasks) } : clone(baseDoc.aiTasks),
      cards: incomingCards,
    };

    const now = nowIso();
    let draftRev = getDraftRevision(space);
    if (draftRev) {
      draftRev.document = mergedDoc;
      draftRev.createdBy = actor.id;
      draftRev.createdAt = now;
    } else {
      const revNum = space.nextRevisionNumber++;
      draftRev = {
        id: `rev_${revNum}`, spaceId: space.id, revisionNumber: revNum, status: 'draft',
        document: mergedDoc, createdBy: actor.id, createdAt: now, publishedAt: null,
      };
      space.revisions.push(draftRev);
      space.draftRevisionId = draftRev.id;
    }
    space.updatedAt = now;
    writeAudit(space.id, actor.id, 'space.draft_saved', 'revision', draftRev.id);
    return {
      spaceId: space.id, draftRevisionId: draftRev.id, revisionNumber: draftRev.revisionNumber,
      publishedRevisionId: space.publishedRevisionId, status: draftRev.status,
      document: filterDocumentForRole(draftRev.document, member.role),
    };
  }

  async function updateSpaceDocumentDirect(rawActor, spaceId, nextDoc, { summary = null } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can update Space documents.');
    if (!nextDoc || typeof nextDoc !== 'object') throw new V3StoreError(400, 'INVALID_SPACE_DOCUMENT', 'Space document must be an object.');

    const baseDoc = getPublishedRevision(space).document;
    const incomingCards = Array.isArray(nextDoc.cards) ? clone(nextDoc.cards) : clone(baseDoc.cards || []);
    const incomingCardIds = new Set(incomingCards.map((c) => c.id));
    const hiddenEntityIds = new Set();
    const hiddenQueryIds = new Set();
    if (member.role !== 'owner') {
      for (const existingCard of baseDoc.cards || []) {
        if (getCardAccess(existingCard, member.role) === 'none' && !incomingCardIds.has(existingCard.id)) {
          incomingCards.push(clone(existingCard));
          for (const eid of collectCardEntityIds(existingCard, baseDoc.queries)) hiddenEntityIds.add(eid);
          for (const qid of collectCardQueryIds(existingCard)) hiddenQueryIds.add(qid);
        }
      }
    }
    const nextEntities = clone(nextDoc.entities || {});
    for (const eid of hiddenEntityIds) if (baseDoc.entities?.[eid] && !nextEntities[eid]) nextEntities[eid] = clone(baseDoc.entities[eid]);
    const nextQueries = clone(nextDoc.queries || {});
    for (const qid of hiddenQueryIds) if (baseDoc.queries?.[qid] && !nextQueries[qid]) nextQueries[qid] = clone(baseDoc.queries[qid]);

    const finalDoc = {
      format: 'space-mango-document',
      version: nextDoc.version ?? baseDoc.version ?? '4.0',
      spaceId: space.id,
      name: String(nextDoc.name || baseDoc.name).trim(),
      ...(nextDoc.subtitle !== undefined ? { subtitle: nextDoc.subtitle } : baseDoc.subtitle !== undefined ? { subtitle: baseDoc.subtitle } : {}),
      ...(nextDoc.headline !== undefined ? { headline: nextDoc.headline } : baseDoc.headline !== undefined ? { headline: baseDoc.headline } : {}),
      icon: nextDoc.icon ?? baseDoc.icon,
      theme: nextDoc.theme ?? baseDoc.theme,
      ...(nextDoc.companion !== undefined ? { companion: clone(nextDoc.companion) } : baseDoc.companion !== undefined ? { companion: clone(baseDoc.companion) } : {}),
      remixable: nextDoc.remixable !== undefined ? Boolean(nextDoc.remixable) : baseDoc.remixable,
      outcomes: Array.isArray(nextDoc.outcomes) ? clone(nextDoc.outcomes) : (Array.isArray(baseDoc.outcomes) ? clone(baseDoc.outcomes) : []),
      entities: nextEntities,
      docs: clone(nextDoc.docs || {}),
      queries: nextQueries,
      actions: clone(nextDoc.actions || {}),
      approvalRules: Array.isArray(nextDoc.approvalRules) ? clone(nextDoc.approvalRules) : [],
      aiTasks: clone(nextDoc.aiTasks || {}),
      cards: incomingCards,
    };
    delete finalDoc.seedRecords;

    const now = nowIso();
    const prevPublished = getPublishedRevision(space);
    prevPublished.status = 'archived';
    const revNum = space.nextRevisionNumber++;
    const nextRev = {
      id: `rev_${revNum}`, spaceId: space.id, revisionNumber: revNum, status: 'published',
      document: finalDoc, createdBy: actor.id, createdAt: now, publishedAt: now,
    };
    space.revisions.push(nextRev);
    space.publishedRevisionId = nextRev.id;
    space.draftRevisionId = null;
    space.name = finalDoc.name;
    space.icon = finalDoc.icon;
    space.theme = finalDoc.theme;
    space.entities = clone(finalDoc.entities);
    space.updatedAt = now;
    writeAudit(space.id, actor.id, 'space.updated_direct', 'revision', nextRev.id, {
      ...(summary ? { summary } : {}), previousRevisionId: prevPublished.id,
    });
    return formatSpaceForActor(space, actor, member);
  }

  function discardDraft(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can discard Space drafts.');
    if (space.draftRevisionId) {
      const discardedId = space.draftRevisionId;
      space.revisions = space.revisions.filter((r) => r.id !== discardedId);
      space.draftRevisionId = null;
      space.updatedAt = nowIso();
      writeAudit(space.id, actor.id, 'space.draft_discarded', 'revision', discardedId);
    }
    return formatSpaceForActor(space, actor, member);
  }

  function getDraftDocument(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) return null;
    const draftRev = getDraftRevision(space);
    return draftRev ? filterDocumentForRole(draftRev.document, member.role) : null;
  }

  function publishDraft(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can publish Space drafts.');
    const draftRev = getDraftRevision(space);
    if (!draftRev) throw new V3StoreError(400, 'NO_DRAFT', 'There is no pending draft revision to publish.');

    const now = nowIso();
    const prevPublished = getPublishedRevision(space);
    prevPublished.status = 'archived';
    draftRev.status = 'published';
    draftRev.publishedAt = now;
    space.publishedRevisionId = draftRev.id;
    space.draftRevisionId = null;
    space.name = draftRev.document.name;
    space.icon = draftRev.document.icon;
    space.theme = draftRev.document.theme;
    space.entities = mergeAdditiveEntities(space.entities, draftRev.document.entities);
    space.updatedAt = now;
    writeAudit(space.id, actor.id, 'space.published', 'revision', draftRev.id, { previousRevisionId: prevPublished.id });
    return formatSpaceForActor(space, actor, member);
  }

  function listRevisions(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const canShape = SHAPER_ROLES.has(member.role);
    return space.revisions
      .filter((r) => canShape || r.status !== 'draft')
      .map((r) => ({
        id: r.id, spaceId: r.spaceId, revisionNumber: r.revisionNumber, status: r.status,
        isPublished: r.id === space.publishedRevisionId, isDraft: r.id === space.draftRevisionId,
        createdBy: r.createdBy, createdAt: r.createdAt, publishedAt: r.publishedAt,
      }));
  }

  function rollbackSpace(rawActor, spaceId, revisionId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can rollback Space revisions.');
    const targetRev = space.revisions.find((r) => r.id === revisionId);
    if (!targetRev) throw new V3StoreError(404, 'REVISION_NOT_FOUND', `Revision "${revisionId}" not found.`);
    if (targetRev.status === 'draft') throw new V3StoreError(400, 'INVALID_ROLLBACK_TARGET', 'Cannot rollback to an unpublished draft revision.');

    const now = nowIso();
    const prevPublished = getPublishedRevision(space);
    if (prevPublished.id !== targetRev.id) prevPublished.status = 'archived';
    targetRev.status = 'published';
    targetRev.publishedAt = targetRev.publishedAt || now;
    space.publishedRevisionId = targetRev.id;
    space.name = targetRev.document.name;
    space.icon = targetRev.document.icon;
    space.theme = targetRev.document.theme;
    space.updatedAt = now;
    writeAudit(space.id, actor.id, 'space.rolled_back', 'revision', targetRev.id, { previousRevisionId: prevPublished.id });
    return formatSpaceForActor(space, actor, member);
  }

  function archiveSpace(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only Space owners or editors can archive a Space.');
    space.archivedAt = nowIso();
    space.updatedAt = space.archivedAt;
    writeAudit(space.id, actor.id, 'space.archived', 'space', space.id);
    return { spaceId: space.id, archivedAt: space.archivedAt };
  }

  async function updateSpace(rawActor, spaceId, patch = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can update this Space.');
    }
    const baseRev = getDraftRevision(space) || getPublishedRevision(space);
    const nextDoc = clone(baseRev.document);
    if (patch.name !== undefined) {
      const nextName = String(patch.name || '').trim().slice(0, 120);
      if (!nextName) {
        throw new V3StoreError(400, 'INVALID_SPACE_NAME', 'Space name cannot be empty.');
      }
      nextDoc.name = nextName;
      space.name = nextName;
    }
    if (patch.icon !== undefined && patch.icon !== null) {
      nextDoc.icon = String(patch.icon).trim() || nextDoc.icon;
      space.icon = nextDoc.icon;
    }
    if (patch.theme !== undefined && patch.theme !== null) {
      nextDoc.theme = patch.theme;
      space.theme = patch.theme;
    }
    await updateSpaceDocumentDirect(actor, spaceId, nextDoc, {
      summary: patch.name !== undefined ? `Renamed Space to ${nextDoc.name}` : 'Updated Space',
    });
    writeAudit(space.id, actor.id, 'space.updated', 'space', space.id, { name: nextDoc.name });
    return formatSpaceForActor(space, actor, member);
  }

  async function renameCard(rawActor, spaceId, cardId, titleOrPatch) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can rename Cards.');
    }
    const rawTitle = typeof titleOrPatch === 'string' ? titleOrPatch : titleOrPatch?.title;
    const nextTitle = String(rawTitle || '').trim().slice(0, 120);
    if (!nextTitle) {
      throw new V3StoreError(400, 'INVALID_CARD_TITLE', 'Card title cannot be empty.');
    }
    const baseRev = getDraftRevision(space) || getPublishedRevision(space);
    const nextDoc = clone(baseRev.document);
    const card = (nextDoc.cards || []).find((c) => c.id === cardId);
    if (!card) {
      throw new V3StoreError(404, 'CARD_NOT_FOUND', 'Card not found.');
    }
    if (member.role !== 'owner' && getCardAccess(card, member.role) !== 'shape') {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have shape access to rename this Card.');
    }
    card.title = nextTitle;
    await updateSpaceDocumentDirect(actor, spaceId, nextDoc, { summary: `Renamed Card to ${nextTitle}` });
    writeAudit(space.id, actor.id, 'card.renamed', 'card', cardId, { title: nextTitle });
    return { spaceId: space.id, cardId, title: nextTitle };
  }

  async function deleteCard(rawActor, spaceId, cardId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can delete Cards.');
    }
    const baseRev = getDraftRevision(space) || getPublishedRevision(space);
    const nextDoc = clone(baseRev.document);
    const card = (nextDoc.cards || []).find((c) => c.id === cardId);
    if (!card) {
      throw new V3StoreError(404, 'CARD_NOT_FOUND', 'Card not found.');
    }
    if (member.role !== 'owner' && getCardAccess(card, member.role) !== 'shape') {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have shape access to delete this Card.');
    }
    nextDoc.cards = (nextDoc.cards || []).filter((c) => c.id !== cardId);
    await updateSpaceDocumentDirect(actor, spaceId, nextDoc, { summary: `Deleted Card ${card.title || cardId}` });
    writeAudit(space.id, actor.id, 'card.deleted', 'card', cardId);
    return { spaceId: space.id, cardId, deleted: true };
  }

  function updateCardPermissions(rawActor, spaceId, cardId, nextPermissions) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can update Card permissions.');
    const rev = getDraftRevision(space) || getPublishedRevision(space);
    const card = (rev.document.cards || []).find((c) => c.id === cardId);
    if (!card) throw new V3StoreError(404, 'CARD_NOT_FOUND', `Card "${cardId}" not found.`);
    const merged = {
      owner: 'shape', editor: card.permissions?.editor || 'shape',
      member: card.permissions?.member || 'use', viewer: card.permissions?.viewer || 'view',
    };
    for (const role of ['editor', 'member', 'viewer']) {
      const val = nextPermissions?.[role];
      if (val && ['none', 'view', 'use', 'shape'].includes(val)) merged[role] = val;
    }
    card.permissions = merged;
    space.updatedAt = nowIso();
    writeAudit(space.id, actor.id, 'card.permissions_updated', 'card', cardId, { permissions: merged });
    return { cardId, card: clone(card), permissions: clone(merged) };
  }

  function getSpaceDetail(rawActor, spaceId, { includeDraft = false } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const formatted = formatSpaceForActor(space, actor, member, { includeDraft });
    const publishedRev = getPublishedRevision(space);
    const draftRev = SHAPER_ROLES.has(member.role) ? getDraftRevision(space) : null;

    const recordsByEntity = {};
    const spaceRecs = recordsBySpace.get(space.id) || new Map();
    for (const [entId, entRecs] of spaceRecs.entries()) {
      if (formatted.entities[entId]) {
        recordsByEntity[entId] = [...entRecs.values()].filter((r) => !r.archived).map((r) => ({
          ...clone(r),
          recordVersion: r.record_version ?? r.recordVersion ?? 1,
          createdByName: r.created_by ?? r.createdByName ?? null,
          updatedByName: r.updated_by ?? r.updatedByName ?? null,
          updatedAt: r.updated_at ?? r.updatedAt ?? space.updatedAt,
        }));
      }
    }
    for (const entId of Object.keys(formatted.entities || {})) if (!recordsByEntity[entId]) recordsByEntity[entId] = [];

    const docsById = {};
    const spaceDocs = docsBySpace.get(space.id) || new Map();
    for (const [dId, dRec] of spaceDocs.entries()) docsById[dId] = clone(dRec);
    for (const [dId, dDef] of Object.entries(formatted.docs || {})) {
      if (!docsById[dId]) {
        docsById[dId] = {
          id: dId, spaceId: space.id, cardId: null, title: dDef.title || 'Untitled Document',
          docJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: dDef.initialMarkdown || '' }] }] },
          markdownCache: dDef.initialMarkdown || '', recordVersion: 1, updatedBy: null, updatedAt: space.updatedAt,
        };
      }
    }

    const computedQueries = {};
    for (const qId of Object.keys(formatted.queries || {})) {
      try { computedQueries[qId] = getRecordsDomain().runQuery(actor, space.id, qId); }
      catch { computedQueries[qId] = { queryId: qId, value: 0, count: 0, computedAt: nowIso() }; }
    }

    const reactionsByCard = {};
    const allSpaceReactions = reactionsBySpace.get(space.id) || [];
    for (const card of formatted.cards || []) {
      const cardRxns = allSpaceReactions.filter((r) => r.cardId === card.id);
      const counts = {};
      const viewerSet = new Set();
      for (const r of cardRxns) {
        counts[r.emoji] = (counts[r.emoji] || 0) + 1;
        if (r.userId === actor.id) viewerSet.add(r.emoji);
      }
      reactionsByCard[card.id] = {
        cardId: card.id, recordId: null, counts, viewerEmojis: [...viewerSet], totalCheers: cardRxns.length,
        recentCelebration: cardRxns.length > 0 ? `${cardRxns[cardRxns.length - 1].userName || 'Someone'} cheered ${cardRxns[cardRxns.length - 1].emoji}` : null,
      };
    }

    const sharing = getSharingDomain();
    const revisions = space.revisions.map((r) => ({
      id: r.id, spaceId: space.id, revisionNumber: r.revisionNumber, status: r.status,
      createdBy: r.createdBy, createdAt: r.createdAt, publishedAt: r.publishedAt,
    }));

    return {
      space: { ...formatted, id: formatted.spaceId, hasDraft: Boolean(space.draftRevisionId), cardCount: (formatted.cards || []).length },
      document: filterDocumentForRole(publishedRev.document, member.role),
      draftDocument: draftRev ? filterDocumentForRole(draftRev.document, member.role) : null,
      hasDraft: Boolean(space.draftRevisionId),
      recordsByEntity, docsById, queries: computedQueries, reactionsByCard, revisions,
      shareLinks: sharing.listShareLinks(actor, space.id),
      members: sharing.listMembers(actor, space.id),
      tasks: getJobsDomain().listSpaceTasks(actor, space.id),
      desk: formatted.deskState,
    };
  }

  function createManualCard(rawActor, spaceId, { kind, title, icon = null, fields = null } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can create Cards.');
    const cleanTitle = String(title || 'Untitled Card').trim();
    const rev = getDraftRevision(space) || getPublishedRevision(space);
    const doc = rev.document;
    doc.cards = doc.cards || [];
    doc.entities = doc.entities || {};
    doc.queries = doc.queries || {};
    doc.docs = doc.docs || {};

    const cardId = shortId('crd');
    let newCard;
    let docRecord = null;
    let entId = null;

    if (kind === 'doc') {
      const docId = shortId('doc');
      const initialMarkdown = `# ${cleanTitle}\n\nStart writing notes or type / to insert forms, tables, and charts...`;
      doc.docs[docId] = { title: cleanTitle, initialMarkdown };
      docRecord = {
        id: docId, spaceId: space.id, cardId, title: cleanTitle,
        docJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: initialMarkdown }] }] },
        markdownCache: initialMarkdown, recordVersion: 1, updatedBy: actor.id, updatedAt: nowIso(),
      };
      if (!docsBySpace.has(space.id)) docsBySpace.set(space.id, new Map());
      docsBySpace.get(space.id).set(docId, docRecord);
      newCard = {
        id: cardId, kind: 'doc', docId, title: cleanTitle, icon: icon || 'note', surface: 'elevated',
        schemaVersion: 1, permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        social: { reactionsEnabled: true, celebrateMilestones: true }, defaultViewId: 'vw_doc',
        views: [{ id: 'vw_doc', label: 'Notes', kind: 'doc', docId, openui: `LivingDoc(docId='${docId}', allowEmbeds=true)` }],
      };
    } else if (kind === 'checklist') {
      entId = shortId('ent');
      const qryId = shortId('qry');
      doc.entities[entId] = {
        id: entId, slug: 'checklist_items', label: cleanTitle, name: cleanTitle,
        fields: { fld_task: { slug: 'task', type: 'string', label: 'Task', required: true }, fld_done: { slug: 'done', type: 'boolean', label: 'Done' } },
      };
      doc.queries[qryId] = { entityId: entId, filter: { op: 'eq', fieldId: 'fld_done', value: false }, aggregate: 'count' };
      newCard = {
        id: cardId, kind: 'checklist', entityId: entId, title: cleanTitle, icon: icon || 'checklist', surface: 'elevated',
        minimizedTile: { statusText: 'Open tasks', statusQueryId: qryId, accentTone: 'tinted' }, schemaVersion: 1,
        permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        social: { reactionsEnabled: true, celebrateMilestones: true }, defaultViewId: 'vw_checklist',
        views: [{
          id: 'vw_checklist', label: 'Checklist', kind: 'overview', entityId: entId, badgeQueryId: qryId, openui: `Checklist(entity='${entId}')`,
          blocks: [
            { id: shortId('blk'), schemaVersion: 1, type: 'table', props: { title: cleanTitle, entityId: entId, fieldIds: ['fld_task', 'fld_done'], rowActions: ['edit', 'delete'], searchable: true } },
            { id: shortId('blk'), schemaVersion: 1, type: 'form', props: { title: `Add to ${cleanTitle}`, mode: 'create', entityId: entId, fieldIds: ['fld_task', 'fld_done'], submitLabel: 'Add task' } },
          ],
        }],
      };
    } else {
      entId = shortId('ent');
      const qryId = shortId('qry');
      let entityFields = {};
      if (Array.isArray(fields) && fields.length > 0) {
        for (const f of fields) {
          const fId = f.id || `fld_${f.name || f.slug || shortId('fld')}`;
          entityFields[fId] = {
            slug: f.slug || f.name || 'field', type: VALID_FIELD_TYPES_V4.has(f.type) ? f.type : 'string',
            label: f.label || f.name || 'Field', required: !!f.required,
            ...(Array.isArray(f.options) && f.options.length > 0 ? { options: f.options.map(String) } : {}),
            ...(f.currencyCode ? { currencyCode: String(f.currencyCode) } : {}),
            ...(Number.isFinite(Number(f.maxRating)) ? { maxRating: Number(f.maxRating) } : {}),
            ...(Number.isFinite(Number(f.step)) ? { step: Number(f.step) } : {}),
            ...(f.placeholder ? { placeholder: String(f.placeholder) } : {}),
          };
        }
      } else if (fields && typeof fields === 'object' && Object.keys(fields).length > 0) entityFields = clone(fields);
      else entityFields = {
        fld_title: { slug: 'title', type: 'string', label: 'Item', required: true },
        fld_status: { slug: 'status', type: 'string', label: 'Status', options: ['To Do', 'In Progress', 'Done'] },
        fld_notes: { slug: 'notes', type: 'string', label: 'Notes' },
      };
      doc.entities[entId] = { id: entId, slug: 'tracker_items', label: cleanTitle, name: cleanTitle, fields: entityFields };
      doc.queries[qryId] = { entityId: entId, aggregate: 'count' };
      newCard = {
        id: cardId, kind: 'tracker', entityId: entId, title: cleanTitle, icon: icon || 'table', surface: 'elevated',
        minimizedTile: { statusText: 'Total items', statusQueryId: qryId, accentTone: 'tinted' }, schemaVersion: 1,
        permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        social: { reactionsEnabled: true, celebrateMilestones: true }, defaultViewId: 'vw_tracker',
        views: [
          {
            id: 'vw_tracker', label: 'Items', kind: 'overview', entityId: entId, badgeQueryId: qryId,
            openui: `Stack([EntityQuickAdd(entity='${entId}'), EntityTable(entity='${entId}')])`,
            blocks: [
              { id: shortId('blk'), schemaVersion: 1, type: 'metric-row', props: { items: [{ label: 'Total', queryId: qryId }] } },
              { id: shortId('blk'), schemaVersion: 1, type: 'table', props: { title: cleanTitle, entityId: entId, fieldIds: Object.keys(entityFields), rowActions: ['edit', 'delete'], showAttribution: true, searchable: true } },
            ],
          },
          {
            id: 'vw_add', label: 'Add Entry', kind: 'log', entityId: entId,
            blocks: [{ id: shortId('blk'), schemaVersion: 1, type: 'form', props: { title: `Add to ${cleanTitle}`, mode: 'create', entityId: entId, fieldIds: Object.keys(entityFields), submitLabel: 'Save' } }],
          },
        ],
      };
    }

    doc.cards.push(newCard);
    space.updatedAt = nowIso();
    writeAudit(space.id, actor.id, 'card.created', 'card', cardId, { kind, title: cleanTitle });
    const detail = getSpaceDetail(actor, space.id);
    return {
      card: clone(newCard), doc: docRecord ? clone(docRecord) : null,
      entity: entId && doc.entities[entId] ? clone(doc.entities[entId]) : null, ...detail,
    };
  }

  return {
    listSpaces, createSpace, getSpace, getSpaceDetail, updateDeskState,
    createManualCard, updateCardPermissions, saveDraft, updateSpaceDocumentDirect,
    discardDraft, getDraftDocument, publishDraft, publishSpace: publishDraft,
    listRevisions, rollbackSpace, archiveSpace, updateSpace, renameCard, deleteCard,
  };
}
