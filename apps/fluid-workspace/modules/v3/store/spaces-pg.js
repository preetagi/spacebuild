import {
  SHAPER_ROLES,
  VALID_FIELD_TYPES_V4,
  V3StoreError,
  clone,
  collectCardEntityIds,
  collectCardQueryIds,
  computeQueryResult,
  filterDocumentForRole,
  formatDocRow,
  formatRecordRow,
  getCardAccess,
  normalizeActor,
  shortId,
} from './shared.js';

function mergeDocumentPreservingHidden(baseDoc, nextDoc, spaceId, role) {
  const incomingCards = Array.isArray(nextDoc.cards) ? clone(nextDoc.cards) : clone(baseDoc.cards || []);
  const incomingCardIds = new Set(incomingCards.map((c) => c.id));
  const hiddenEntityIds = new Set();
  const hiddenQueryIds = new Set();
  if (role !== 'owner') {
    for (const existingCard of baseDoc.cards || []) {
      if (getCardAccess(existingCard, role) === 'none' && !incomingCardIds.has(existingCard.id)) {
        incomingCards.push(clone(existingCard));
        for (const eid of collectCardEntityIds(existingCard, baseDoc.queries)) hiddenEntityIds.add(eid);
        for (const qid of collectCardQueryIds(existingCard)) hiddenQueryIds.add(qid);
      }
    }
  }
  const nextEntities = clone(nextDoc.entities !== undefined ? nextDoc.entities : baseDoc.entities || {});
  for (const eid of hiddenEntityIds) if (baseDoc.entities?.[eid] && !nextEntities[eid]) nextEntities[eid] = clone(baseDoc.entities[eid]);
  const nextQueries = clone(nextDoc.queries !== undefined ? nextDoc.queries : baseDoc.queries || {});
  for (const qid of hiddenQueryIds) if (baseDoc.queries?.[qid] && !nextQueries[qid]) nextQueries[qid] = clone(baseDoc.queries[qid]);
  const merged = {
    format: 'space-mango-document',
    version: nextDoc.version ?? baseDoc.version ?? '4.0',
    spaceId,
    name: String(nextDoc.name || baseDoc.name || 'Space').trim(),
    ...(nextDoc.subtitle !== undefined ? { subtitle: nextDoc.subtitle } : baseDoc.subtitle !== undefined ? { subtitle: baseDoc.subtitle } : {}),
    ...(nextDoc.headline !== undefined ? { headline: nextDoc.headline } : baseDoc.headline !== undefined ? { headline: baseDoc.headline } : {}),
    icon: nextDoc.icon ?? baseDoc.icon,
    theme: nextDoc.theme ?? baseDoc.theme,
    ...(nextDoc.companion !== undefined ? { companion: clone(nextDoc.companion) } : baseDoc.companion !== undefined ? { companion: clone(baseDoc.companion) } : {}),
    remixable: nextDoc.remixable !== undefined ? Boolean(nextDoc.remixable) : baseDoc.remixable,
    outcomes: Array.isArray(nextDoc.outcomes) ? clone(nextDoc.outcomes) : (Array.isArray(baseDoc.outcomes) ? clone(baseDoc.outcomes) : []),
    entities: nextEntities,
    docs: clone(nextDoc.docs !== undefined ? nextDoc.docs : baseDoc.docs || {}),
    queries: nextQueries,
    actions: clone(nextDoc.actions !== undefined ? nextDoc.actions : baseDoc.actions || {}),
    approvalRules: Array.isArray(nextDoc.approvalRules) ? clone(nextDoc.approvalRules) : clone(baseDoc.approvalRules || []),
    aiTasks: clone(nextDoc.aiTasks !== undefined ? nextDoc.aiTasks : baseDoc.aiTasks || {}),
    cards: incomingCards,
  };
  delete merged.seedRecords;
  return merged;
}

export function createPostgresSpacesCore(ctx) {
  const {
    pool,
    ensureTenant,
    loadSpaceWithRole,
    loadRevisionDoc,
    syncCardPermissions,
    syncEntities,
    syncInitialDocs,
    getOrCreateDesk,
    getRecordsDomain,
    getJobsDomain,
    getSharingDomain,
  } = ctx;

  async function listSpaces(rawActor) {
    const actor = normalizeActor(rawActor);
    const { rows } = await pool.query(
      `SELECT s.*, m.role AS member_role, r.document_json AS pub_doc,
              (SELECT count(*)::int FROM public.tasks t WHERE t.space_id = s.id AND t.status = 'awaiting_approval') AS pending_approvals
       FROM public.spaces s
       JOIN public.space_members m ON m.space_id = s.id AND m.user_id = $1::uuid
       LEFT JOIN public.space_revisions r ON r.id = s.published_revision_id
       WHERE s.archived_at IS NULL ORDER BY s.updated_at DESC LIMIT 200`,
      [actor.uuid]
    );
    return rows.map((row) => {
      const filtered = filterDocumentForRole(row.pub_doc || {}, row.member_role);
      return {
        id: row.id, spaceId: row.id, name: row.name, icon: row.icon, theme: row.theme, role: row.member_role,
        hasDraft: Boolean(row.draft_revision_id),
        pendingApprovals: row.member_role === 'owner' ? Number(row.pending_approvals || 0) : 0,
        revisionId: row.published_revision_id, publishedRevisionId: row.published_revision_id,
        draftRevisionId: SHAPER_ROLES.has(row.member_role) ? row.draft_revision_id : null,
        cardCount: (filtered.cards || []).length,
        updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
      };
    });
  }

  async function createSpace(rawActor, doc) {
    const actor = normalizeActor(rawActor);
    if (!doc || typeof doc !== 'object' || !String(doc.name || '').trim()) {
      throw new V3StoreError(400, 'INVALID_SPACE_DOCUMENT', 'Space document must include a name.');
    }
    const tenantId = await ensureTenant(actor);
    const spaceId = doc.spaceId && typeof doc.spaceId === 'string' && doc.spaceId.startsWith('spc_') ? doc.spaceId : shortId('spc');
    const revId = shortId('rev');
    const themeVal = typeof doc.theme === 'string' ? doc.theme : doc.theme?.preset || 'cream';
    const iconVal = String(doc.icon || 'dashboard');
    const seedRecordsMap = doc.seedRecords && typeof doc.seedRecords === 'object' && !Array.isArray(doc.seedRecords) ? doc.seedRecords : null;
    const finalDoc = {
      ...clone(doc), format: 'space-mango-document', version: doc.version || '3.5', spaceId,
      name: String(doc.name).trim(), icon: iconVal, theme: themeVal,
      entities: doc.entities || {}, docs: doc.docs || {}, queries: doc.queries || {},
      approvalRules: doc.approvalRules || [], aiTasks: doc.aiTasks || {}, cards: doc.cards || [],
    };
    delete finalDoc.seedRecords;

    await pool.query(`INSERT INTO public.spaces (id, tenant_id, name, icon, theme, created_by, updated_at) VALUES ($1, $2, $3, $4, $5, $6::uuid, now())`, [spaceId, tenantId, finalDoc.name, iconVal, themeVal, actor.uuid]);
    await pool.query(`INSERT INTO public.space_revisions (id, space_id, revision_number, status, document_json, created_by, published_at, created_at) VALUES ($1, $2, 1, 'published', $3::jsonb, $4::uuid, now(), now())`, [revId, spaceId, JSON.stringify(finalDoc), actor.uuid]);
    await pool.query(`UPDATE public.spaces SET published_revision_id = $2, updated_at = now() WHERE id = $1`, [spaceId, revId]);
    await pool.query(`INSERT INTO public.space_members (space_id, user_id, role, joined_at) VALUES ($1, $2::uuid, 'owner', now()) ON CONFLICT DO NOTHING`, [spaceId, actor.uuid]);
    await syncCardPermissions(spaceId, finalDoc.cards);
    await syncEntities(spaceId, finalDoc.entities);
    await syncInitialDocs(tenantId, spaceId, finalDoc.docs, actor.uuid);
    await getOrCreateDesk(actor, spaceId, finalDoc.cards);

    if (seedRecordsMap) {
      for (const [eid, rows] of Object.entries(seedRecordsMap)) {
        if (!finalDoc.entities[eid] || !Array.isArray(rows)) continue;
        for (const rowValues of rows.slice(0, 6)) {
          try { await getRecordsDomain().createRecord(rawActor, spaceId, eid, rowValues); } catch { /* skip invalid */ }
        }
      }
    }
    return (await getSpaceDetail(actor, spaceId)).space;
  }

  async function getSpace(rawActor, spaceId, options = {}) {
    return (await getSpaceDetail(rawActor, spaceId, options)).space;
  }

  async function getSpaceDetail(rawActor, spaceId, { includeDraft = false, maxRecords = 1000 } = {}) {
    const requestedMax = Number(maxRecords);
    const recordLimit = Math.min(Number.isFinite(requestedMax) && requestedMax > 0 ? Math.floor(requestedMax) : 1000, 5000);
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    const role = spaceRow.member_role;
    const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
    const draftRev = SHAPER_ROLES.has(role) && spaceRow.draft_revision_id ? await loadRevisionDoc(spaceRow.draft_revision_id) : null;
    const activeRev = includeDraft && draftRev ? draftRev : pubRev;
    const pubDoc = filterDocumentForRole(pubRev?.document_json || {}, role);
    const draftDoc = draftRev ? filterDocumentForRole(draftRev.document_json || {}, role) : null;
    const activeDoc = filterDocumentForRole(activeRev?.document_json || {}, role);
    const desk = await getOrCreateDesk(actor, spaceId, activeDoc.cards);

    const { rows: recRows } = await pool.query(`SELECT * FROM public.space_records WHERE space_id = $1 AND archived = false ORDER BY updated_at DESC LIMIT $2`, [spaceId, recordLimit]);
    const recordsByEntity = {};
    for (const entId of Object.keys(activeDoc.entities || {})) recordsByEntity[entId] = [];
    for (const r of recRows) if (recordsByEntity[r.entity_id]) recordsByEntity[r.entity_id].push(formatRecordRow(r, actor.name));

    const computedQueries = {};
    for (const [qId, qDef] of Object.entries(activeDoc.queries || {})) {
      computedQueries[qId] = computeQueryResult(qId, qDef, recordsByEntity[qDef.entityId] || []);
    }

    const exposedEntities = new Set(Object.keys(activeDoc.entities || {}));
    const exposedQueries = new Set(Object.keys(activeDoc.queries || {}));
    const { rows: docRows } = await pool.query(`SELECT * FROM public.space_docs WHERE space_id = $1 LIMIT $2`, [spaceId, recordLimit]);
    const docsById = {};
    for (const d of docRows) docsById[d.id] = formatDocRow(d, exposedEntities, exposedQueries);
    for (const [dId, dDef] of Object.entries(activeDoc.docs || {})) {
      if (!docsById[dId]) {
        const md = dDef?.initialMarkdown || '';
        docsById[dId] = formatDocRow({
          id: dId, space_id: spaceId, card_id: null, title: dDef?.title || 'Notes',
          doc_json: { type: 'doc', content: md ? md.split('\n').map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })) : [{ type: 'paragraph', content: [] }] },
          markdown_cache: md, record_version: 1, updated_by: null, updated_at: spaceRow.updated_at,
        }, exposedEntities, exposedQueries);
      }
    }

    const { rows: rxnRows } = await pool.query(`SELECT card_id, record_id, user_id, emoji, created_at FROM public.card_reactions WHERE space_id = $1 ORDER BY created_at ASC LIMIT $2`, [spaceId, recordLimit]);
    const reactionsByCard = {};
    for (const card of activeDoc.cards || []) {
      const cardRxns = rxnRows.filter((r) => r.card_id === card.id);
      const counts = {};
      const viewerSet = new Set();
      for (const r of cardRxns) {
        counts[r.emoji] = (counts[r.emoji] || 0) + 1;
        if (String(r.user_id).toLowerCase() === actor.uuid) viewerSet.add(r.emoji);
      }
      reactionsByCard[card.id] = {
        cardId: card.id, recordId: null, counts, viewerEmojis: [...viewerSet], totalCheers: cardRxns.length,
        recentCelebration: cardRxns.length > 0 ? `Cheered ${cardRxns[cardRxns.length - 1].emoji}` : null,
      };
    }

    const { rows: revRows } = await pool.query(`SELECT id, space_id, revision_number, status, created_by, created_at, published_at FROM public.space_revisions WHERE space_id = $1 ORDER BY revision_number DESC LIMIT 20`, [spaceId]);
    const revisions = revRows
      .filter((r) => SHAPER_ROLES.has(role) || r.status !== 'draft')
      .map((r) => ({
        id: r.id, spaceId: r.space_id, revisionNumber: r.revision_number, status: r.status, createdBy: r.created_by,
        createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        publishedAt: r.published_at instanceof Date ? r.published_at.toISOString() : r.published_at,
      }));

    const sharing = getSharingDomain();
    const shareLinks = SHAPER_ROLES.has(role) ? await sharing.listShareLinks(actor, spaceId) : [];
    const members = await sharing.listMembers(actor, spaceId);
    const tasks = await getJobsDomain().listSpaceTasks(actor, spaceId);

    return {
      space: {
        ...activeDoc, id: spaceRow.id, spaceId: spaceRow.id, name: spaceRow.name, icon: spaceRow.icon, theme: spaceRow.theme, role,
        revisionId: activeRev?.id || spaceRow.published_revision_id, publishedRevisionId: spaceRow.published_revision_id,
        draftRevisionId: SHAPER_ROLES.has(role) ? spaceRow.draft_revision_id : null, hasDraft: Boolean(spaceRow.draft_revision_id),
        cardCount: (activeDoc.cards || []).length, deskState: desk,
        updatedAt: spaceRow.updated_at instanceof Date ? spaceRow.updated_at.toISOString() : String(spaceRow.updated_at),
      },
      document: pubDoc, draftDocument: draftDoc, hasDraft: Boolean(spaceRow.draft_revision_id),
      recordsByEntity, docsById, queries: computedQueries, reactionsByCard, revisions, shareLinks, members, tasks, desk,
    };
  }

  async function updateDeskState(rawActor, spaceId, { openCardIds, minimizedCardIds, activeViewMap, focusedCardId } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
    const activeDoc = filterDocumentForRole(pubRev?.document_json || {}, spaceRow.member_role);
    const existing = await getOrCreateDesk(actor, spaceId, activeDoc.cards);
    const visibleIds = new Set((activeDoc.cards || []).map((c) => c.id));
    const nextOpen = Array.isArray(openCardIds) ? openCardIds.filter((id) => visibleIds.has(id)) : existing.openCardIds;
    const nextMin = Array.isArray(minimizedCardIds) ? minimizedCardIds.filter((id) => visibleIds.has(id)) : existing.minimizedCardIds;
    const nextViews = activeViewMap && typeof activeViewMap === 'object' ? { ...existing.activeViewMap, ...activeViewMap } : existing.activeViewMap;

    await pool.query(
      `INSERT INTO public.user_desk_state (user_id, space_id, open_card_ids, minimized_card_ids, active_view_map, updated_at)
       VALUES ($1::uuid, $2, $3::text[], $4::text[], $5::jsonb, now())
       ON CONFLICT (user_id, space_id) DO UPDATE SET open_card_ids = EXCLUDED.open_card_ids, minimized_card_ids = EXCLUDED.minimized_card_ids, active_view_map = EXCLUDED.active_view_map, updated_at = now()`,
      [actor.uuid, spaceId, nextOpen, nextMin, JSON.stringify(nextViews)]
    );
    return { openCardIds: nextOpen, minimizedCardIds: nextMin, activeViewMap: nextViews, focusedCardId: focusedCardId ?? null };
  }

  async function createManualCard(rawActor, spaceId, { kind = 'doc', title = 'Untitled Card', icon = null, fields = null } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can add Cards.');
    const targetRevId = spaceRow.draft_revision_id || spaceRow.published_revision_id;
    const revRow = await loadRevisionDoc(targetRevId);
    const doc = clone(revRow.document_json);
    doc.cards = doc.cards || [];
    doc.entities = doc.entities || {};
    doc.queries = doc.queries || {};
    doc.docs = doc.docs || {};

    const cleanTitle = String(title || 'Untitled Card').trim();
    const cardId = shortId('crd');
    let newCard, createdDoc = null, createdEntity = null;

    if (kind === 'doc') {
      const docId = shortId('doc');
      const initialMd = `# ${cleanTitle}\n\nStart writing notes or press / to insert a form, table, or chart.`;
      doc.docs[docId] = { title: cleanTitle, initialMarkdown: initialMd };
      await syncInitialDocs(spaceRow.tenant_id, spaceId, { [docId]: doc.docs[docId] }, actor.uuid);
      createdDoc = { id: docId, spaceId, cardId, title: cleanTitle, markdownCache: initialMd, recordVersion: 1 };
      newCard = {
        id: cardId, kind: 'doc', docId, title: cleanTitle, icon: icon || 'notes', surface: 'elevated',
        minimizedTile: { statusText: 'Living Doc', accentTone: 'tinted' }, schemaVersion: 1,
        permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        social: { reactionsEnabled: true, celebrateMilestones: false }, defaultViewId: 'vw_doc',
        views: [{ id: 'vw_doc', label: 'Notes', kind: 'doc', docId, openui: `LivingDoc(docId='${docId}', allowEmbeds=true)`, blocks: [] }],
      };
    } else if (kind === 'checklist') {
      const entId = shortId('ent');
      const qryId = shortId('qry');
      doc.entities[entId] = { slug: cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32) || 'checklist', label: cleanTitle, name: cleanTitle, fields: { fld_task: { slug: 'task', type: 'string', label: 'Task', required: true }, fld_done: { slug: 'done', type: 'boolean', label: 'Done' } } };
      doc.queries[qryId] = { entityId: entId, filter: { op: 'eq', fieldId: 'fld_done', value: false }, aggregate: 'count' };
      await syncEntities(spaceId, { [entId]: doc.entities[entId] });
      createdEntity = doc.entities[entId];
      newCard = {
        id: cardId, kind: 'checklist', entityId: entId, title: cleanTitle, icon: icon || 'tasks', surface: 'elevated',
        minimizedTile: { statusText: 'Checklist', statusQueryId: qryId, accentTone: 'tinted' }, schemaVersion: 1,
        permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        social: { reactionsEnabled: true, celebrateMilestones: true }, defaultViewId: 'vw_checklist',
        views: [{ id: 'vw_checklist', label: 'Checklist', kind: 'overview', entityId: entId, badgeQueryId: qryId, blocks: [
          { id: shortId('blk'), schemaVersion: 1, type: 'table', props: { title: cleanTitle, entityId: entId, fieldIds: ['fld_task', 'fld_done'], rowActions: ['edit', 'delete'], searchable: true } },
          { id: shortId('blk'), schemaVersion: 1, type: 'form', props: { title: `Add to ${cleanTitle}`, mode: 'create', entityId: entId, fieldIds: ['fld_task', 'fld_done'], submitLabel: 'Add task' } },
        ] }],
      };
    } else {
      const entId = shortId('ent');
      const qryId = shortId('qry');
      let entFields;
      if (Array.isArray(fields) && fields.length > 0) {
        entFields = {};
        for (const f of fields) {
          const fId = f.id || `fld_${f.name || f.slug || shortId('fld')}`;
          entFields[fId] = {
            slug: f.slug || f.name || 'field', type: VALID_FIELD_TYPES_V4.has(f.type) ? f.type : 'string',
            label: f.label || f.name || 'Field', required: !!f.required,
            ...(Array.isArray(f.options) && f.options.length > 0 ? { options: f.options.map(String) } : {}),
            ...(f.currencyCode ? { currencyCode: String(f.currencyCode) } : {}),
            ...(Number.isFinite(Number(f.maxRating)) ? { maxRating: Number(f.maxRating) } : {}),
            ...(Number.isFinite(Number(f.step)) ? { step: Number(f.step) } : {}),
            ...(f.placeholder ? { placeholder: String(f.placeholder) } : {}),
          };
        }
      } else if (fields && Object.keys(fields).length > 0) entFields = fields;
      else entFields = { fld_title: { slug: 'title', type: 'string', label: 'Title', required: true }, fld_status: { slug: 'status', type: 'string', label: 'Status', options: ['To Do', 'In Progress', 'Done'] }, fld_date: { slug: 'date', type: 'date', label: 'Date' } };
      const fieldIds = Object.keys(entFields);
      doc.entities[entId] = { slug: cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32) || 'items', label: cleanTitle, name: cleanTitle, fields: entFields };
      doc.queries[qryId] = { entityId: entId, aggregate: 'count' };
      await syncEntities(spaceId, { [entId]: doc.entities[entId] });
      createdEntity = doc.entities[entId];
      newCard = {
        id: cardId, kind: 'tracker', entityId: entId, title: cleanTitle, icon: icon || 'spreadsheet', surface: 'elevated',
        minimizedTile: { statusText: 'Ready', statusQueryId: qryId, accentTone: 'tinted' }, schemaVersion: 1,
        permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        social: { reactionsEnabled: true, celebrateMilestones: true }, defaultViewId: 'vw_overview',
        views: [
          { id: 'vw_overview', label: 'Overview', kind: 'overview', entityId: entId, badgeQueryId: qryId, blocks: [
            { id: shortId('blk'), schemaVersion: 1, type: 'metric-row', props: { items: [{ label: 'Total', queryId: qryId }] } },
            { id: shortId('blk'), schemaVersion: 1, type: 'table', props: { title: cleanTitle, entityId: entId, fieldIds, rowActions: ['edit', 'delete'], showAttribution: true, searchable: true } },
          ] },
          { id: 'vw_add', label: 'Add Entry', kind: 'log', entityId: entId, blocks: [{ id: shortId('blk'), schemaVersion: 1, type: 'form', props: { title: `Add to ${cleanTitle}`, mode: 'create', entityId: entId, fieldIds, submitLabel: 'Save' } }] },
        ],
      };
    }

    doc.cards.push(newCard);
    await pool.query(`UPDATE public.space_revisions SET document_json = $2::jsonb WHERE id = $1`, [targetRevId, JSON.stringify(doc)]);
    await pool.query(`UPDATE public.spaces SET updated_at = now() WHERE id = $1`, [spaceId]);
    await syncCardPermissions(spaceId, [newCard]);
    const desk = await getOrCreateDesk(actor, spaceId, doc.cards);
    await updateDeskState(actor, spaceId, { openCardIds: [...new Set([...desk.openCardIds, cardId])].slice(-3) });
    const detail = await getSpaceDetail(actor, spaceId);
    return { card: newCard, doc: createdDoc, entity: createdEntity, ...detail };
  }

  async function updateCardPermissions(rawActor, spaceId, cardId, nextPermissions) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can update Card permissions.');
    const targetRevId = spaceRow.draft_revision_id || spaceRow.published_revision_id;
    const revRow = await loadRevisionDoc(targetRevId);
    const doc = clone(revRow.document_json);
    const card = (doc.cards || []).find((c) => c.id === cardId);
    if (!card) throw new V3StoreError(404, 'CARD_NOT_FOUND', `Card "${cardId}" not found.`);
    const merged = { owner: 'shape', editor: card.permissions?.editor || 'shape', member: card.permissions?.member || 'use', viewer: card.permissions?.viewer || 'view' };
    for (const r of ['editor', 'member', 'viewer']) if (nextPermissions?.[r] && ['none', 'view', 'use', 'shape'].includes(nextPermissions[r])) merged[r] = nextPermissions[r];
    card.permissions = merged;
    await pool.query(`UPDATE public.space_revisions SET document_json = $2::jsonb WHERE id = $1`, [targetRevId, JSON.stringify(doc)]);
    await syncCardPermissions(spaceId, [card]);
    return { cardId, permissions: merged, card };
  }

  async function saveDraft(rawActor, spaceId, nextDoc) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can save Space drafts.');
    const baseRev = await loadRevisionDoc(spaceRow.draft_revision_id || spaceRow.published_revision_id);
    const mergedDoc = mergeDocumentPreservingHidden(baseRev?.document_json || {}, nextDoc || {}, spaceId, spaceRow.member_role);
    let draftId = spaceRow.draft_revision_id;
    let revNum;
    if (draftId) {
      await pool.query(`UPDATE public.space_revisions SET document_json = $2::jsonb WHERE id = $1`, [draftId, JSON.stringify(mergedDoc)]);
      revNum = baseRev.revision_number;
    } else {
      const maxRes = await pool.query(`SELECT COALESCE(MAX(revision_number), 1)::int AS max_num FROM public.space_revisions WHERE space_id = $1`, [spaceId]);
      revNum = Number(maxRes.rows[0].max_num) + 1;
      draftId = shortId('rev');
      await pool.query(`INSERT INTO public.space_revisions (id, space_id, revision_number, status, document_json, created_by, created_at) VALUES ($1, $2, $3, 'draft', $4::jsonb, $5::uuid, now())`, [draftId, spaceId, revNum, JSON.stringify(mergedDoc), actor.uuid]);
      await pool.query(`UPDATE public.spaces SET draft_revision_id = $2, updated_at = now() WHERE id = $1`, [spaceId, draftId]);
    }
    return { spaceId, draftRevisionId: draftId, revisionNumber: revNum, publishedRevisionId: spaceRow.published_revision_id, status: 'draft', document: filterDocumentForRole(mergedDoc, spaceRow.member_role) };
  }

  async function updateSpaceDocumentDirect(rawActor, spaceId, nextDoc, { summary = null } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can update Space documents.');
    if (!nextDoc || typeof nextDoc !== 'object') throw new V3StoreError(400, 'INVALID_SPACE_DOCUMENT', 'Space document must be an object.');
    const baseRev = await loadRevisionDoc(spaceRow.published_revision_id);
    const finalDoc = mergeDocumentPreservingHidden(baseRev?.document_json || {}, nextDoc, spaceId, spaceRow.member_role);
    const maxRes = await pool.query(`SELECT COALESCE(MAX(revision_number), 1)::int AS max_num FROM public.space_revisions WHERE space_id = $1`, [spaceId]);
    const revNum = Number(maxRes.rows[0].max_num) + 1;
    const revId = shortId('rev');
    if (spaceRow.published_revision_id) await pool.query(`UPDATE public.space_revisions SET status = 'archived' WHERE id = $1`, [spaceRow.published_revision_id]);
    if (spaceRow.draft_revision_id) await pool.query(`UPDATE public.space_revisions SET status = 'archived' WHERE id = $1 AND status = 'draft'`, [spaceRow.draft_revision_id]);
    await pool.query(`INSERT INTO public.space_revisions (id, space_id, revision_number, status, document_json, created_by, created_at, published_at) VALUES ($1, $2, $3, 'published', $4::jsonb, $5::uuid, now(), now())`, [revId, spaceId, revNum, JSON.stringify(finalDoc), actor.uuid]);
    await pool.query(`UPDATE public.spaces SET published_revision_id = $2, draft_revision_id = NULL, name = $3, icon = $4, theme = $5, updated_at = now() WHERE id = $1`, [spaceId, revId, finalDoc.name || spaceRow.name, finalDoc.icon || spaceRow.icon, typeof finalDoc.theme === 'string' ? finalDoc.theme : spaceRow.theme]);
    await syncCardPermissions(spaceId, finalDoc.cards);
    await syncEntities(spaceId, finalDoc.entities);
    await syncInitialDocs(spaceRow.tenant_id, spaceId, finalDoc.docs, actor.uuid);
    await pool.query(`INSERT INTO public.audit_logs (id, tenant_id, space_id, actor_user_id, action, target_type, target_id, metadata_json) VALUES ($1, $2, $3, $4::uuid, 'space.updated_direct', 'revision', $5, $6::jsonb)`, [shortId('aud'), spaceRow.tenant_id, spaceId, actor.uuid, revId, JSON.stringify({ ...(summary ? { summary } : {}), previousRevisionId: spaceRow.published_revision_id })]);
    return getSpace(actor, spaceId);
  }

  async function discardDraft(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can discard drafts.');
    if (spaceRow.draft_revision_id) {
      await pool.query(`UPDATE public.spaces SET draft_revision_id = NULL, updated_at = now() WHERE id = $1`, [spaceId]);
      await pool.query(`DELETE FROM public.space_revisions WHERE id = $1 AND status = 'draft'`, [spaceRow.draft_revision_id]);
    }
    return getSpace(actor, spaceId);
  }

  async function publishDraft(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can publish drafts.');
    if (!spaceRow.draft_revision_id) throw new V3StoreError(400, 'NO_DRAFT', 'There is no pending draft to publish.');
    const draftRev = await loadRevisionDoc(spaceRow.draft_revision_id);
    if (spaceRow.published_revision_id) await pool.query(`UPDATE public.space_revisions SET status = 'archived' WHERE id = $1`, [spaceRow.published_revision_id]);
    await pool.query(`UPDATE public.space_revisions SET status = 'published', published_at = now() WHERE id = $1`, [draftRev.id]);
    const d = draftRev.document_json;
    await pool.query(`UPDATE public.spaces SET published_revision_id = $2, draft_revision_id = NULL, name = $3, icon = $4, theme = $5, updated_at = now() WHERE id = $1`, [spaceId, draftRev.id, d.name || spaceRow.name, d.icon || spaceRow.icon, typeof d.theme === 'string' ? d.theme : spaceRow.theme]);
    await syncCardPermissions(spaceId, d.cards);
    await syncEntities(spaceId, d.entities);
    await syncInitialDocs(spaceRow.tenant_id, spaceId, d.docs, actor.uuid);
    return getSpace(actor, spaceId);
  }

  async function listRevisions(rawActor, spaceId) {
    return (await getSpaceDetail(rawActor, spaceId)).revisions;
  }

  async function rollbackSpace(rawActor, spaceId, revisionId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can restore versions.');
    const targetRev = await loadRevisionDoc(revisionId);
    if (!targetRev || targetRev.space_id !== spaceId) throw new V3StoreError(404, 'REVISION_NOT_FOUND', `Revision "${revisionId}" not found.`);
    if (spaceRow.published_revision_id && spaceRow.published_revision_id !== targetRev.id) {
      await pool.query(`UPDATE public.space_revisions SET status = 'archived' WHERE id = $1`, [spaceRow.published_revision_id]);
    }
    await pool.query(`UPDATE public.space_revisions SET status = 'published', published_at = COALESCE(published_at, now()) WHERE id = $1`, [targetRev.id]);
    const d = targetRev.document_json;
    await pool.query(`UPDATE public.spaces SET published_revision_id = $2, name = $3, icon = $4, theme = $5, updated_at = now() WHERE id = $1`, [spaceId, targetRev.id, d.name || spaceRow.name, d.icon || spaceRow.icon, typeof d.theme === 'string' ? d.theme : spaceRow.theme]);
    return getSpace(actor, spaceId);
  }

  async function archiveSpace(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only Space owners or editors can archive a Space.');
    const now = new Date().toISOString();
    await pool.query(`UPDATE public.spaces SET archived_at = now(), updated_at = now() WHERE id = $1`, [spaceId]);
    return { spaceId, archivedAt: now };
  }

  async function updateSpace(rawActor, spaceId, patch = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can update this Space.');
    }
    const baseRev = await loadRevisionDoc(spaceRow.draft_revision_id || spaceRow.published_revision_id);
    const nextDoc = clone(baseRev?.document_json || {});
    if (patch.name !== undefined) {
      const nextName = String(patch.name || '').trim().slice(0, 120);
      if (!nextName) {
        throw new V3StoreError(400, 'INVALID_SPACE_NAME', 'Space name cannot be empty.');
      }
      nextDoc.name = nextName;
    }
    if (patch.icon !== undefined && patch.icon !== null) {
      nextDoc.icon = String(patch.icon).trim() || nextDoc.icon;
    }
    if (patch.theme !== undefined && patch.theme !== null) {
      nextDoc.theme = patch.theme;
    }
    await updateSpaceDocumentDirect(actor, spaceId, nextDoc, {
      summary: patch.name !== undefined ? `Renamed Space to ${nextDoc.name}` : 'Updated Space',
    });
    return getSpace(actor, spaceId);
  }

  async function renameCard(rawActor, spaceId, cardId, titleOrPatch) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can rename Cards.');
    }
    const rawTitle = typeof titleOrPatch === 'string' ? titleOrPatch : titleOrPatch?.title;
    const nextTitle = String(rawTitle || '').trim().slice(0, 120);
    if (!nextTitle) {
      throw new V3StoreError(400, 'INVALID_CARD_TITLE', 'Card title cannot be empty.');
    }
    const baseRev = await loadRevisionDoc(spaceRow.draft_revision_id || spaceRow.published_revision_id);
    const nextDoc = clone(baseRev?.document_json || {});
    const card = (nextDoc.cards || []).find((c) => c.id === cardId);
    if (!card) {
      throw new V3StoreError(404, 'CARD_NOT_FOUND', 'Card not found.');
    }
    if (spaceRow.member_role !== 'owner' && getCardAccess(card, spaceRow.member_role) !== 'shape') {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have shape access to rename this Card.');
    }
    card.title = nextTitle;
    await updateSpaceDocumentDirect(actor, spaceId, nextDoc, { summary: `Renamed Card to ${nextTitle}` });
    return { spaceId, cardId, title: nextTitle };
  }

  async function deleteCard(rawActor, spaceId, cardId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can delete Cards.');
    }
    const baseRev = await loadRevisionDoc(spaceRow.draft_revision_id || spaceRow.published_revision_id);
    const nextDoc = clone(baseRev?.document_json || {});
    const card = (nextDoc.cards || []).find((c) => c.id === cardId);
    if (!card) {
      throw new V3StoreError(404, 'CARD_NOT_FOUND', 'Card not found.');
    }
    if (spaceRow.member_role !== 'owner' && getCardAccess(card, spaceRow.member_role) !== 'shape') {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have shape access to delete this Card.');
    }
    nextDoc.cards = (nextDoc.cards || []).filter((c) => c.id !== cardId);
    await updateSpaceDocumentDirect(actor, spaceId, nextDoc, { summary: `Deleted Card ${card.title || cardId}` });
    return { spaceId, cardId, deleted: true };
  }

  return {
    listSpaces, createSpace, getSpace, getSpaceDetail, updateDeskState,
    createManualCard, updateCardPermissions, saveDraft, updateSpaceDocumentDirect,
    discardDraft, publishDraft, publishSpace: publishDraft, listRevisions, rollbackSpace, archiveSpace,
    updateSpace, renameCard, deleteCard,
  };
}
