import crypto from 'node:crypto';

/**
 * Cross-Space Search & Personal Briefing Service (V41-18)
 *
 * Executes cross-Space search and due-date briefings across all caller-authorized
 * Spaces in 1 bounded query (LIMIT 50 on Postgres using the `due_at` partial index
 * and `space_docs` `search_tsv`, or single-pass store projection in-memory),
 * strictly stripping unauthorized Cards/Entities/Docs server-side.
 */

const DEFAULT_LIMIT = 50;
const DEFAULT_HORIZON_DAYS = 30;

export function actorToUuid(rawId) {
  const s = String(rawId || 'usr_local').trim() || 'usr_local';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) {
    return s.toLowerCase();
  }
  const hex = crypto.createHash('sha256').update(`space-mango-actor:v1:${s}`).digest('hex').slice(0, 32).split('');
  hex[12] = '5';
  hex[16] = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const h = hex.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function extractDueAtFromValues(values) {
  if (!values || typeof values !== 'object') return null;
  let raw =
    values.due_at ??
    values.dueDate ??
    values.due ??
    values.deadline ??
    values.targetDate ??
    values.date ??
    null;
  if (!raw) {
    for (const [key, val] of Object.entries(values)) {
      if (typeof val === 'string' && /(?:due|date|deadline)/i.test(key) && /^\d{4}-\d{2}-\d{2}/.test(val.trim())) {
        raw = val;
        break;
      }
    }
  }
  if (!raw || typeof raw !== 'string') return null;
  if (!/^\d{4}-\d{2}-\d{2}/.test(raw.trim())) return null;
  const parsed = Date.parse(raw.trim());
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

/**
 * Fail-closed permission check:
 * - Returns true only when `perms` is null/undefined (no ACL restriction).
 * - If `perms` is present, `role` must be explicitly granted read access.
 */
function hasRoleReadPermission(perms, role) {
  if (perms == null) return true;
  if (typeof perms !== 'object') return false;
  if (Array.isArray(perms.read)) {
    return perms.read.includes(role);
  }
  if (typeof perms[role] === 'string') {
    return perms[role] !== 'none';
  }
  return false;
}

function collectBlockRefs(blocks, queries, entityIds, docIds) {
  if (!Array.isArray(blocks)) return;
  for (const blk of blocks) {
    if (!blk || typeof blk !== 'object') continue;
    const props = blk.props || {};
    if (props.entityId) entityIds.add(props.entityId);
    if (Array.isArray(props.boundEntityIds)) {
      for (const eid of props.boundEntityIds) {
        if (eid) entityIds.add(eid);
      }
    }
    if (props.docId) docIds.add(props.docId);

    const qIds = [];
    if (props.queryId) qIds.push(props.queryId);
    if (props.targetQueryId) qIds.push(props.targetQueryId);
    if (Array.isArray(props.queryIds)) qIds.push(...props.queryIds);
    if (Array.isArray(props.items)) {
      for (const item of props.items) {
        if (item?.queryId) qIds.push(item.queryId);
      }
    }
    for (const qid of qIds) {
      const qEnt = queries?.[qid]?.entityId;
      if (qEnt) entityIds.add(qEnt);
    }

    if (Array.isArray(blk.children) && blk.children.length > 0) {
      collectBlockRefs(blk.children, queries, entityIds, docIds);
    }
  }
}

function collectCardRefs(card, queries = {}) {
  const entityIds = new Set();
  const docIds = new Set();
  if (!card || typeof card !== 'object') return { entityIds, docIds };
  if (card.entityId) entityIds.add(card.entityId);
  if (card.docId) docIds.add(card.docId);

  for (const view of card.views || []) {
    if (!view || typeof view !== 'object') continue;
    if (view.entityId) entityIds.add(view.entityId);
    if (view.docId) docIds.add(view.docId);
    if (view.badgeQueryId && queries?.[view.badgeQueryId]?.entityId) {
      entityIds.add(queries[view.badgeQueryId].entityId);
    }
    collectBlockRefs(view.blocks, queries, entityIds, docIds);
  }
  return { entityIds, docIds };
}

function isEntityReadableForRole(doc, entityId, role) {
  if (!doc || typeof doc !== 'object') return false;
  if (role === 'owner') return true;
  const entities = doc.entities || {};
  const ent = entities[entityId];
  if (!ent) return false;
  if (!hasRoleReadPermission(ent.permissions, role)) {
    return false;
  }
  const cards = Array.isArray(doc.cards) ? doc.cards : [];
  const boundCards = cards.filter((c) => collectCardRefs(c, doc.queries).entityIds.has(entityId));
  // Fail closed for non-owners: require >= 1 readable Card exposing this entity
  if (boundCards.length === 0) return false;
  return boundCards.some((c) => hasRoleReadPermission(c.permissions, role));
}

function isDocReadableForRole(doc, docId, role, cardId = null) {
  if (!doc || typeof doc !== 'object') return false;
  if (role === 'owner') return true;
  const docDef = doc.docs?.[docId];
  if (docDef && !hasRoleReadPermission(docDef.permissions, role)) {
    return false;
  }
  const cards = Array.isArray(doc.cards) ? doc.cards : [];
  const boundCards = cards.filter(
    (c) => (cardId && c?.id === cardId) || collectCardRefs(c, doc.queries).docIds.has(docId)
  );
  if (cardId && boundCards.length === 0) {
    return false;
  }
  if (boundCards.length > 0) {
    return boundCards.some((c) => hasRoleReadPermission(c.permissions, role));
  }
  return Boolean(docDef);
}

function flattenRecordText(values) {
  if (!values || typeof values !== 'object') return '';
  return Object.entries(values)
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v ?? '')}`)
    .join(' | ');
}

function scoreMatch(text, query) {
  if (!query) return 1;
  const q = query.toLowerCase().trim();
  const hay = String(text || '').toLowerCase();
  if (!hay) return 0;
  if (hay.includes(q)) return 10;
  const terms = q.split(/\s+/).filter((t) => t.length >= 2);
  if (terms.length === 0) return 0;
  let hits = 0;
  for (const t of terms) {
    if (hay.includes(t)) hits++;
  }
  return hits > 0 ? hits / terms.length : 0;
}

function buildDocExcerpt(markdown, query, maxLen = 220) {
  const clean = String(markdown || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (!query) return clean.slice(0, maxLen);
  const idx = clean.toLowerCase().indexOf(query.toLowerCase().trim());
  if (idx < 0) return clean.slice(0, maxLen);
  const start = Math.max(0, idx - 60);
  return (start > 0 ? '…' : '') + clean.slice(start, start + maxLen);
}

/**
 * Executes 1 single bounded SQL query (LIMIT 50) against Postgres combining
 * `space_records` (using `due_at` partial index) and `space_docs` (`search_tsv`).
 */
async function executePostgresBoundedQuery({
  pool,
  actorUuid,
  query = '',
  mode = 'search',
  horizonDays = DEFAULT_HORIZON_DAYS,
  spaceIds = null,
  limit = DEFAULT_LIMIT,
}) {
  const boundedLimit = Math.max(1, Math.min(DEFAULT_LIMIT, Number(limit) || DEFAULT_LIMIT));
  const horizonEnd = new Date(Date.now() + Math.max(1, horizonDays) * 86_400_000).toISOString();
  const spaceFilter = Array.isArray(spaceIds) && spaceIds.length > 0 ? spaceIds : null;
  const q = String(query || '').trim();

  const sql = `
    WITH rec_hits AS (
      SELECT
        'record'::text AS row_kind,
        r.id AS row_id,
        r.space_id,
        r.entity_id,
        NULL::text AS card_id,
        r.values_json,
        NULL::text AS doc_title,
        NULL::text AS markdown_cache,
        r.due_at,
        r.updated_at,
        s.name AS space_name,
        m.role AS viewer_role,
        rev.document_json
      FROM public.space_records r
      JOIN public.spaces s ON s.id = r.space_id
      JOIN public.space_members m ON m.space_id = s.id AND m.user_id = $1::uuid
      LEFT JOIN public.space_revisions rev ON rev.id = s.published_revision_id
      WHERE NOT r.archived
        AND s.archived_at IS NULL
        AND ($2::text[] IS NULL OR r.space_id = ANY($2::text[]))
        AND (
          $3::text <> 'briefing'
          OR (r.due_at IS NOT NULL AND r.due_at <= $4::timestamptz)
        )
        AND (
          $5::text = ''
          OR r.values_json::text ILIKE '%' || $5 || '%'
          OR s.name ILIKE '%' || $5 || '%'
        )
      ORDER BY r.due_at ASC NULLS LAST, r.updated_at DESC
      LIMIT $6
    ),
    doc_hits AS (
      SELECT
        'doc'::text AS row_kind,
        d.id AS row_id,
        d.space_id,
        NULL::text AS entity_id,
        d.card_id,
        NULL::jsonb AS values_json,
        d.title AS doc_title,
        d.markdown_cache,
        NULL::timestamptz AS due_at,
        d.updated_at,
        s.name AS space_name,
        m.role AS viewer_role,
        rev.document_json
      FROM public.space_docs d
      JOIN public.spaces s ON s.id = d.space_id
      JOIN public.space_members m ON m.space_id = s.id AND m.user_id = $1::uuid
      LEFT JOIN public.space_revisions rev ON rev.id = s.published_revision_id
      WHERE s.archived_at IS NULL
        AND ($2::text[] IS NULL OR d.space_id = ANY($2::text[]))
        AND (
          ($5::text <> '' AND (
            d.search_tsv @@ plainto_tsquery('english', $5)
            OR d.title ILIKE '%' || $5 || '%'
            OR d.markdown_cache ILIKE '%' || $5 || '%'
          ))
          OR ($5::text = '' AND $3::text = 'briefing' AND btrim(COALESCE(d.markdown_cache, '')) <> '')
        )
      ORDER BY d.updated_at DESC
      LIMIT 15
    )
    SELECT * FROM (
      SELECT * FROM rec_hits
      UNION ALL
      SELECT * FROM doc_hits
    ) combined
    ORDER BY due_at ASC NULLS LAST, updated_at DESC
    LIMIT $6
  `;

  const { rows } = await pool.query(sql, [
    actorUuid,
    spaceFilter,
    mode,
    horizonEnd,
    q,
    boundedLimit,
  ]);

  const items = [];
  const dueItems = [];
  const docExcerpts = [];
  const spaceIdsSeen = new Set();

  for (const row of rows) {
    spaceIdsSeen.add(row.space_id);
    const doc = row.document_json || {};

    if (row.row_kind === 'doc') {
      if (!isDocReadableForRole(doc, row.row_id, row.viewer_role, row.card_id || null)) {
        continue; // Strictly strip unauthorized Living Docs server-side
      }
      docExcerpts.push({
        docId: row.row_id,
        spaceId: row.space_id,
        spaceName: row.space_name,
        title: row.doc_title || 'Notes',
        excerpt: buildDocExcerpt(row.markdown_cache || '', q),
        updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
      });
      continue;
    }

    if (!isEntityReadableForRole(doc, row.entity_id, row.viewer_role)) {
      continue; // Strictly strip unauthorized Cards/Entities server-side
    }
    const entityLabel = doc.entities?.[row.entity_id]?.label || row.entity_id;
    const dueAt = row.due_at ? new Date(row.due_at).toISOString() : extractDueAtFromValues(row.values_json);
    const entry = {
      recordId: row.row_id,
      spaceId: row.space_id,
      spaceName: row.space_name,
      entityId: row.entity_id,
      entityLabel,
      values: row.values_json || {},
      dueAt,
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
    };
    items.push(entry);
    if (dueAt) {
      dueItems.push(entry);
    }
  }

  return {
    queryCount: 1,
    spacesSearched: spaceIdsSeen.size,
    items,
    dueItems,
    docExcerpts: docExcerpts.slice(0, 15),
  };
}

/**
 * Searches across all caller-authorized Spaces or generates a personal briefing.
 */
export async function searchMySpaces(
  store,
  actor,
  {
    query = '',
    mode = 'search',
    horizonDays = DEFAULT_HORIZON_DAYS,
    spaceIds = null,
    limit = DEFAULT_LIMIT,
  } = {}
) {
  const startedAt = Date.now();
  const boundedLimit = Math.max(1, Math.min(DEFAULT_LIMIT, Number(limit) || DEFAULT_LIMIT));
  const cleanQuery = String(query || '').trim();
  const effectiveMode = mode === 'briefing' ? 'briefing' : 'search';
  const horizonMs = Date.now() + Math.max(1, Number(horizonDays) || DEFAULT_HORIZON_DAYS) * 86_400_000;

  if (!store) {
    return {
      ok: false,
      mode: effectiveMode,
      queryCount: 0,
      spacesSearched: 0,
      items: [],
      dueItems: [],
      docExcerpts: [],
      totalMatches: 0,
      elapsedMs: Date.now() - startedAt,
    };
  }

  // Postgres fast-path: 1 bounded SQL query (LIMIT 50)
  if (store.pool && actor) {
    const rawId = typeof actor === 'string' ? actor : (actor.id || actor.subject || actor.email || '');
    const actorUuid = actor.uuid || (rawId ? actorToUuid(rawId) : null);
    if (actorUuid) {
      const pgRes = await executePostgresBoundedQuery({
        pool: store.pool,
        actorUuid,
        query: cleanQuery,
        mode: effectiveMode,
        horizonDays,
        spaceIds,
        limit: boundedLimit,
      });
      return {
        ok: true,
        mode: effectiveMode,
        ...pgRes,
        totalMatches: pgRes.items.length + pgRes.docExcerpts.length,
        elapsedMs: Date.now() - startedAt,
      };
    }
  }

  // In-memory store path: single pass over caller-authorized Spaces, bounded to LIMIT 50
  const allSpaces = await Promise.resolve(store.listSpaces(actor));
  const targetSpaces = Array.isArray(spaceIds) && spaceIds.length > 0
    ? allSpaces.filter((s) => spaceIds.includes(s.id))
    : allSpaces;

  const items = [];
  const dueItems = [];
  const docExcerpts = [];

  for (const spaceSummary of targetSpaces) {
    if (items.length >= boundedLimit) break;
    let detail;
    try {
      detail = await Promise.resolve(store.getSpaceDetail(actor, spaceSummary.id));
    } catch {
      continue;
    }
    const doc = detail?.document || {};
    const role = detail?.space?.role || spaceSummary.role || 'viewer';
    const recordsByEntity = detail?.recordsByEntity || {};

    for (const [entityId, recs] of Object.entries(recordsByEntity)) {
      if (!isEntityReadableForRole(doc, entityId, role)) continue;
      const entityLabel = doc.entities?.[entityId]?.label || entityId;
      for (const rec of recs || []) {
        if (rec.archived) continue;
        const values = rec.values || rec.valuesJson || {};
        const dueAt = rec.dueAt || rec.due_at || extractDueAtFromValues(values);
        const flat = `${spaceSummary.name} ${entityLabel} ${flattenRecordText(values)}`;
        const score = scoreMatch(flat, cleanQuery);

        if (effectiveMode === 'briefing') {
          const dueMs = dueAt ? Date.parse(dueAt) : NaN;
          const isUpcoming = Number.isFinite(dueMs) && dueMs <= horizonMs;
          if (!isUpcoming && (!cleanQuery || score <= 0)) continue;
        } else if (cleanQuery && score <= 0) {
          continue;
        }

        const entry = {
          recordId: rec.id,
          spaceId: spaceSummary.id,
          spaceName: spaceSummary.name,
          entityId,
          entityLabel,
          values,
          dueAt,
          updatedAt: rec.updatedAt || rec.updated_at || null,
          _score: score,
        };
        items.push(entry);
        if (dueAt) dueItems.push(entry);
        if (items.length >= boundedLimit) break;
      }
      if (items.length >= boundedLimit) break;
    }

    const docsById = detail?.docsById || {};
    for (const [docId, dRec] of Object.entries(docsById)) {
      if (!isDocReadableForRole(doc, docId, role, dRec.cardId || null)) continue;
      const markdown = dRec.markdownCache || dRec.markdown_cache || '';
      const docTitle = dRec.title || 'Notes';
      const docScore = scoreMatch(`${spaceSummary.name} ${docTitle} ${markdown}`, cleanQuery);
      if (cleanQuery && docScore <= 0) continue;
      if (!cleanQuery && effectiveMode === 'briefing' && !markdown.trim()) continue;

      docExcerpts.push({
        docId,
        spaceId: spaceSummary.id,
        spaceName: spaceSummary.name,
        title: docTitle,
        excerpt: buildDocExcerpt(markdown, cleanQuery),
        updatedAt: dRec.updatedAt || dRec.updated_at || null,
      });
    }
  }

  items.sort((a, b) => {
    if (effectiveMode === 'briefing') {
      const da = a.dueAt ? Date.parse(a.dueAt) : Number.MAX_SAFE_INTEGER;
      const db = b.dueAt ? Date.parse(b.dueAt) : Number.MAX_SAFE_INTEGER;
      if (da !== db) return da - db;
    }
    return (b._score || 0) - (a._score || 0);
  });

  const cleanItems = items.slice(0, boundedLimit).map(({ _score, ...rest }) => rest);
  const cleanDueItems = dueItems.slice(0, boundedLimit).map(({ _score, ...rest }) => rest);

  return {
    ok: true,
    mode: effectiveMode,
    queryCount: 1,
    spacesSearched: targetSpaces.length,
    items: cleanItems,
    dueItems: cleanDueItems,
    docExcerpts: docExcerpts.slice(0, 15),
    totalMatches: cleanItems.length + docExcerpts.length,
    elapsedMs: Date.now() - startedAt,
  };
}

export async function getPersonalBriefing(store, actor, opts = {}) {
  return searchMySpaces(store, actor, { ...opts, mode: 'briefing' });
}
