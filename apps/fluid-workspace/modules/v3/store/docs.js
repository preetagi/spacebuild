import {
  SHAPER_ROLES,
  V3StoreError,
  clone,
  collectCardEntityIds,
  collectCardQueryIds,
  formatDocRow,
  getCardAccess,
  normalizeActor,
  nowIso,
  redactRestrictedDocEmbeds,
} from './shared.js';

export function createMemoryDocsDomain(ctx) {
  const { docsBySpace, requireSpace, requireMembership, getPublishedRevision, writeAudit } = ctx;

  function getDoc(rawActor, spaceId, docId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const rev = getPublishedRevision(space);
    const docDef = rev.document.docs?.[docId];

    let spaceDocs = docsBySpace.get(space.id);
    if (!spaceDocs) {
      spaceDocs = new Map();
      docsBySpace.set(space.id, spaceDocs);
    }
    let docRecord = spaceDocs.get(docId);
    if (!docRecord) {
      if (!docDef) {
        throw new V3StoreError(404, 'DOC_NOT_FOUND', `Document "${docId}" not found in Space "${spaceId}".`);
      }
      docRecord = {
        id: docId,
        spaceId: space.id,
        cardId: null,
        title: docDef.title || 'Untitled Document',
        docJson: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: docDef.initialMarkdown || '' }] }],
        },
        markdownCache: docDef.initialMarkdown || '',
        recordVersion: 1,
        updatedBy: null,
        updatedAt: space.updatedAt,
      };
      spaceDocs.set(docId, docRecord);
    }

    const exposedEntities = new Set();
    const exposedQueries = new Set();
    for (const card of rev.document.cards || []) {
      if (getCardAccess(card, member.role) !== 'none') {
        for (const ent of collectCardEntityIds(card, rev.document.queries)) exposedEntities.add(ent);
        for (const q of collectCardQueryIds(card)) exposedQueries.add(q);
      }
    }

    const safeDoc = clone(docRecord);
    safeDoc.docJson = redactRestrictedDocEmbeds(safeDoc.docJson, exposedEntities, exposedQueries);
    safeDoc.doc_json = safeDoc.docJson;
    safeDoc.record_version = safeDoc.recordVersion;
    safeDoc.markdown_cache = safeDoc.markdownCache;
    return { doc: safeDoc, ...safeDoc };
  }

  function saveDoc(rawActor, spaceId, docId, { docJson, doc_json, markdownCache, markdown_cache, markdown, expectedVersion, recordVersion, record_version, title } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can edit Living Docs.');
    }
    const targetVersion = expectedVersion ?? recordVersion ?? record_version ?? null;

    const nextDocJson = docJson ?? doc_json;
    const nextMarkdown = markdownCache ?? markdown_cache ?? markdown;

    let spaceDocs = docsBySpace.get(space.id);
    if (!spaceDocs) {
      spaceDocs = new Map();
      docsBySpace.set(space.id, spaceDocs);
    }
    let docRecord = spaceDocs.get(docId);
    if (!docRecord) {
      docRecord = {
        id: docId,
        spaceId: space.id,
        cardId: null,
        title: title || 'Untitled Document',
        docJson: nextDocJson || { type: 'doc', content: [] },
        markdownCache: nextMarkdown || '',
        recordVersion: 1,
        updatedBy: actor.id,
        updatedAt: nowIso(),
      };
      spaceDocs.set(docId, docRecord);
      const res = clone(docRecord);
      res.doc_json = res.docJson;
      res.record_version = res.recordVersion;
      res.markdown_cache = res.markdownCache;
      return { doc: res, ...res };
    }

    if (targetVersion !== undefined && targetVersion !== null && Number(docRecord.recordVersion) !== Number(targetVersion)) {
      throw new V3StoreError(409, 'VERSION_CONFLICT', `Document version conflict: expected ${targetVersion}, got ${docRecord.recordVersion}.`);
    }

    docRecord.recordVersion++;
    if (nextDocJson !== undefined) docRecord.docJson = clone(nextDocJson);
    if (nextMarkdown !== undefined) docRecord.markdownCache = String(nextMarkdown);
    if (title !== undefined) docRecord.title = String(title);
    docRecord.updatedBy = actor.id;
    docRecord.updatedAt = nowIso();

    writeAudit(space.id, actor.id, 'doc.updated', 'doc', docId, { version: docRecord.recordVersion });
    const formatted = clone(docRecord);
    formatted.doc_json = formatted.docJson;
    formatted.record_version = formatted.recordVersion;
    formatted.markdown_cache = formatted.markdownCache;
    return { doc: formatted, ...formatted };
  }

  function listDocs(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    requireMembership(space, actor);
    const spaceDocs = docsBySpace.get(space.id) || new Map();
    return [...spaceDocs.values()].map(clone);
  }

  return { listDocs, getDoc, saveDoc };
}

export function createPostgresDocsDomain(ctx) {
  const { pool, loadSpaceWithRole, getSpaceDetail } = ctx;

  async function listDocs(rawActor, spaceId) {
    const detail = await getSpaceDetail(rawActor, spaceId);
    return Object.values(detail.docsById || {});
  }

  async function getDoc(rawActor, spaceId, docId) {
    const detail = await getSpaceDetail(rawActor, spaceId);
    const doc = detail.docsById?.[docId];
    if (!doc) throw new V3StoreError(404, 'DOC_NOT_FOUND', `Document "${docId}" not found.`);
    return { doc, ...doc };
  }

  async function saveDoc(rawActor, spaceId, docId, { docJson, doc_json, markdownCache, markdown_cache, markdown, title, expectedVersion = null, recordVersion = null, record_version = null } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can edit Living Docs.');
    }
    const targetVersion = expectedVersion ?? recordVersion ?? record_version ?? null;
    const existingRes = await pool.query(`SELECT * FROM public.space_docs WHERE id = $1 AND space_id = $2`, [docId, spaceId]);
    const nextJson = docJson ?? doc_json ?? existingRes.rows[0]?.doc_json ?? { type: 'doc', content: [] };
    const nextMd = markdownCache ?? markdown_cache ?? markdown ?? existingRes.rows[0]?.markdown_cache ?? '';
    const nextTitle = title ?? existingRes.rows[0]?.title ?? 'Untitled Document';

    let savedRow;
    if (existingRes.rows.length) {
      const existing = existingRes.rows[0];
      if (targetVersion !== null && targetVersion !== undefined && Number(targetVersion) !== Number(existing.record_version)) {
        throw new V3StoreError(409, 'VERSION_CONFLICT', `Expected version ${targetVersion}, actual ${existing.record_version}.`);
      }
      const { rows } = await pool.query(
        `UPDATE public.space_docs SET title = $3, doc_json = $4::jsonb, markdown_cache = $5, record_version = record_version + 1, updated_by = $6::uuid, updated_at = now()
         WHERE id = $1 AND space_id = $2 RETURNING *`,
        [docId, spaceId, nextTitle, JSON.stringify(nextJson), nextMd, actor.uuid]
      );
      savedRow = rows[0];
    } else {
      const { rows } = await pool.query(
        `INSERT INTO public.space_docs (id, tenant_id, space_id, title, doc_json, markdown_cache, record_version, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, 1, $7::uuid, now()) RETURNING *`,
        [docId, spaceRow.tenant_id, spaceId, nextTitle, JSON.stringify(nextJson), nextMd, actor.uuid]
      );
      savedRow = rows[0];
    }
    const detail = await getSpaceDetail(actor, spaceId);
    const exposedEntities = new Set(Object.keys(detail.document.entities || {}));
    const exposedQueries = new Set(Object.keys(detail.document.queries || {}));
    const formatted = formatDocRow(savedRow, exposedEntities, exposedQueries);
    return { doc: formatted, ...formatted };
  }

  return { listDocs, getDoc, saveDoc };
}
