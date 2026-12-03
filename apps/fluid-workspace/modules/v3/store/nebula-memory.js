import { clone, normalizeActor, nowIso, shortId } from './shared.js';

const SEARCH_STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'i', 'me', 'my', 'mine', 'you', 'your', 'we', 'our', 'they', 'their',
  'it', 'its', 'this', 'that', 'these', 'those', 'what', 'which', 'who',
  'where', 'when', 'why', 'how', 'do', 'does', 'did', 'have', 'has', 'had',
  'to', 'of', 'in', 'on', 'at', 'for', 'from', 'by', 'with', 'about', 'and', 'or',
]);

function extractSearchTokens(queryText) {
  const q = String(queryText || '').trim().toLowerCase();
  if (!q) return [];
  const raw = q.split(/[^a-z0-9_-]+/i).filter(Boolean);
  const meaningful = raw.filter((t) => t.length >= 2 && !SEARCH_STOP_WORDS.has(t));
  return Array.from(new Set(meaningful.length > 0 ? meaningful : raw.filter((t) => t.length >= 2)));
}

export function createMemoryEpisodesDomain(ctx) {
  const { memoryEpisodesById, memoryEdgesById } = ctx;

  function rememberEpisode(rawActor, { content, spaceId = null, kind = 'fact', validFrom = null, validTo = null, supersededById = null, supersedesId = null } = {}) {
    const actor = normalizeActor(rawActor);
    const now = nowIso();
    const epId = shortId('mem');

    const targetSupersede = supersedesId || supersededById;
    if (targetSupersede) {
      const prev = memoryEpisodesById.get(targetSupersede);
      if (prev) {
        prev.validTo = now;
        prev.valid_to = now;
        prev.supersededById = epId;
        prev.superseded_by_id = epId;
      }
    }

    const episode = {
      id: epId,
      userId: actor.id,
      user_id: actor.id,
      spaceId: spaceId || null,
      space_id: spaceId || null,
      kind: kind || 'fact',
      content: String(content || '').trim(),
      validFrom: validFrom || now,
      valid_from: validFrom || now,
      validTo: validTo || null,
      valid_to: validTo || null,
      supersededById: null,
      superseded_by_id: null,
      createdAt: now,
      created_at: now,
    };
    memoryEpisodesById.set(epId, episode);
    return clone(episode);
  }

  function addMemoryEdge(rawActor, { subject, relation, object, episodeId = null, validFrom = null, validTo = null } = {}) {
    const actor = normalizeActor(rawActor);
    const edgeId = shortId('edge');
    const now = nowIso();
    const edge = {
      id: edgeId,
      userId: actor.id,
      subject: String(subject || '').trim(),
      relation: String(relation || '').trim(),
      object: String(object || '').trim(),
      episodeId: episodeId || null,
      validFrom: validFrom || now,
      validTo: validTo || null,
      createdAt: now,
    };
    memoryEdgesById.set(edgeId, edge);
    return clone(edge);
  }

  function searchMemory(
    rawActor,
    queryText,
    { spaceId = null, boostSpaceId = null, limit = 10, includeSuperseded = false } = {}
  ) {
    const actor = normalizeActor(rawActor);
    const q = String(queryText || '').toLowerCase().trim();
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 10));
    const tokens = extractSearchTokens(q);

    // Index active (or all if includeSuperseded) edges by episodeId for graph matching
    const edgesByEpisodeId = new Map();
    for (const edge of memoryEdgesById.values()) {
      if (edge.userId !== actor.id) continue;
      if (!includeSuperseded && edge.validTo) continue;
      if (!edge.episodeId) continue;
      let list = edgesByEpisodeId.get(edge.episodeId);
      if (!list) {
        list = [];
        edgesByEpisodeId.set(edge.episodeId, list);
      }
      list.push(edge);
    }

    const scored = [];
    for (const ep of memoryEpisodesById.values()) {
      if (ep.userId !== actor.id) continue;
      if (!includeSuperseded && ep.validTo) continue;
      if (spaceId && ep.spaceId !== spaceId) continue;

      let rank = 0;
      if (!q) {
        rank = 1;
      } else {
        const contentLower = String(ep.content || '').toLowerCase();
        if (contentLower.includes(q)) rank += 1.5;
        let tokenHits = 0;
        for (const t of tokens) {
          if (contentLower.includes(t)) tokenHits += 1;
        }
        if (tokenHits > 0) rank += tokenHits * 0.5;

        const linkedEdges = edgesByEpisodeId.get(ep.id) || [];
        for (const edge of linkedEdges) {
          const edgeText = `${edge.subject || ''} ${edge.relation || ''} ${edge.object || ''}`.toLowerCase();
          if (edgeText.includes(q) || tokens.some((t) => edgeText.includes(t))) {
            rank += 0.75;
            break;
          }
        }
        if (rank <= 0) continue;
      }

      if (boostSpaceId && ep.spaceId === boostSpaceId) {
        rank += 0.25;
      }

      scored.push({ ep, rank });
    }

    scored.sort((a, b) => {
      if (b.rank !== a.rank) return b.rank - a.rank;
      return String(b.ep.createdAt || '').localeCompare(String(a.ep.createdAt || ''));
    });

    return scored.slice(0, safeLimit).map(({ ep }) => clone(ep));
  }

  function listMemoryPrinciples(rawActor, { spaceId = null, limit = 50 } = {}) {
    const actor = normalizeActor(rawActor);
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 50));
    const principles = [];
    const episodeSpaceById = new Map();
    for (const ep of memoryEpisodesById.values()) {
      if (ep.userId === actor.id) {
        episodeSpaceById.set(ep.id, ep.spaceId || null);
      }
      if (ep.userId === actor.id && !ep.validTo && (!spaceId || ep.spaceId === spaceId)) {
        principles.push(clone(ep));
      }
    }
    principles.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const slicedPrinciples = principles.slice(0, safeLimit);

    const edges = [];
    for (const ed of memoryEdgesById.values()) {
      if (ed.userId !== actor.id || ed.validTo) continue;
      if (spaceId && episodeSpaceById.get(ed.episodeId) !== spaceId) continue;
      edges.push(clone(ed));
    }
    edges.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return { principles: slicedPrinciples, edges: edges.slice(0, safeLimit) };
  }

  function forgetMemoryPrinciple(rawActor, id) {
    const actor = normalizeActor(rawActor);
    const ep = memoryEpisodesById.get(id);
    if (ep && ep.userId === actor.id) {
      memoryEpisodesById.delete(id);
      for (const [edgeId, edge] of memoryEdgesById.entries()) {
        if (edge.userId === actor.id && (edge.id === id || edge.episodeId === id)) {
          memoryEdgesById.delete(edgeId);
        }
      }
      return { success: true, id, deletedId: id };
    }
    const ed = memoryEdgesById.get(id);
    if (ed && ed.userId === actor.id) {
      memoryEdgesById.delete(id);
      return { success: true, id, deletedId: id };
    }
    return { success: false, id };
  }

  function forgetEpisodesBySpace(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const cleanSpaceId = String(spaceId || '').trim();
    if (!cleanSpaceId) return { success: false, deletedCount: 0 };

    const deletedEpisodeIds = new Set();
    for (const [epId, ep] of memoryEpisodesById.entries()) {
      if (ep.userId === actor.id && ep.spaceId === cleanSpaceId) {
        memoryEpisodesById.delete(epId);
        deletedEpisodeIds.add(epId);
      }
    }
    for (const [edgeId, edge] of memoryEdgesById.entries()) {
      if (edge.userId === actor.id && edge.episodeId && deletedEpisodeIds.has(edge.episodeId)) {
        memoryEdgesById.delete(edgeId);
      }
    }
    return { success: true, spaceId: cleanSpaceId, deletedCount: deletedEpisodeIds.size };
  }

  return {
    rememberEpisode,
    addMemoryEdge,
    searchMemory,
    listMemoryPrinciples,
    forgetMemoryPrinciple,
    forgetEpisodesBySpace,
  };
}

export function createPostgresEpisodesDomain(ctx) {
  const { pool, ensureTenant } = ctx;

  async function rememberEpisode(rawActor, { content, spaceId = null, kind = 'preference', supersedesId = null, supersededById = null } = {}) {
    const actor = normalizeActor(rawActor);
    const tenantId = await ensureTenant(actor);
    const id = shortId('mem');
    const cleanContent = String(content || '').trim();
    const targetSupersede = supersedesId || supersededById;
    if (targetSupersede) {
      await pool.query(
        `UPDATE public.memory_episodes SET valid_to = now(), superseded_by_id = $2
         WHERE id = $1 AND user_id = $3::uuid AND valid_to IS NULL`,
        [targetSupersede, id, actor.uuid]
      );
    }
    await pool.query(
      `INSERT INTO public.memory_episodes (id, tenant_id, space_id, user_id, kind, content, graphiti_status, valid_from, created_at)
       VALUES ($1, $2, $3, $4::uuid, $5, $6, 'pending', now(), now())`,
      [id, tenantId, spaceId || null, actor.uuid, kind, cleanContent]
    );
    return { id, content: cleanContent, kind, spaceId, superseded_by_id: null, validFrom: new Date().toISOString() };
  }

  async function addMemoryEdge(rawActor, { subject, relation, object, episodeId = null } = {}) {
    const actor = normalizeActor(rawActor);
    const tenantId = await ensureTenant(actor);
    const id = shortId('edge');
    await pool.query(
      `INSERT INTO public.memory_edges (id, tenant_id, user_id, subject, relation, object, episode_id, valid_from, created_at)
       VALUES ($1, $2, $3::uuid, $4, $5, $6, $7, now(), now())`,
      [id, tenantId, actor.uuid, String(subject || '').trim(), String(relation || '').trim(), String(object || '').trim(), episodeId || null]
    );
    return { id, subject, relation, object, episodeId };
  }

  async function searchMemory(
    rawActor,
    queryText,
    { spaceId = null, boostSpaceId = null, limit = 8, includeSuperseded = false } = {}
  ) {
    const actor = normalizeActor(rawActor);
    const q = String(queryText || '').trim();
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 8));
    const tokens = extractSearchTokens(q);
    const likePatterns = q
      ? (tokens.length > 0 ? tokens.map((t) => `%${t}%`) : [`%${q}%`])
      : [];

    const { rows } = await pool.query(
      `SELECT e.id, e.space_id, e.kind, e.content, e.valid_from, e.valid_to, e.superseded_by_id, e.created_at,
              (
                CASE WHEN $2 <> '' AND e.search_tsv IS NOT NULL
                  THEN ts_rank(e.search_tsv, websearch_to_tsquery('english', $2))
                  ELSE 0 END
                + CASE WHEN $2 <> '' AND e.content ILIKE '%' || $2 || '%' THEN 1.5 ELSE 0 END
                + CASE WHEN COALESCE(array_length($7::text[], 1), 0) > 0 AND e.content ILIKE ANY($7::text[]) THEN 0.5 ELSE 0 END
                + CASE WHEN $2 <> '' AND EXISTS (
                    SELECT 1 FROM public.memory_edges me
                    WHERE me.episode_id = e.id
                      AND me.user_id = $1::uuid
                      AND ($3::boolean OR me.valid_to IS NULL)
                      AND (
                        me.subject ILIKE '%' || $2 || '%'
                        OR me.relation ILIKE '%' || $2 || '%'
                        OR me.object ILIKE '%' || $2 || '%'
                        OR (
                          COALESCE(array_length($7::text[], 1), 0) > 0 AND (
                            me.subject ILIKE ANY($7::text[])
                            OR me.relation ILIKE ANY($7::text[])
                            OR me.object ILIKE ANY($7::text[])
                          )
                        )
                      )
                  ) THEN 0.75 ELSE 0 END
                + CASE WHEN $6::text IS NOT NULL AND e.space_id = $6 THEN 0.25 ELSE 0 END
              ) AS rank
       FROM public.memory_episodes e
       WHERE e.user_id = $1::uuid
         AND ($3::boolean OR e.valid_to IS NULL)
         AND ($4::text IS NULL OR e.space_id = $4)
         AND (
           $2 = ''
           OR (e.search_tsv IS NOT NULL AND e.search_tsv @@ websearch_to_tsquery('english', $2))
           OR e.content ILIKE '%' || $2 || '%'
           OR (COALESCE(array_length($7::text[], 1), 0) > 0 AND e.content ILIKE ANY($7::text[]))
           OR EXISTS (
             SELECT 1 FROM public.memory_edges me
             WHERE me.episode_id = e.id
               AND me.user_id = $1::uuid
               AND ($3::boolean OR me.valid_to IS NULL)
               AND (
                 me.subject ILIKE '%' || $2 || '%'
                 OR me.relation ILIKE '%' || $2 || '%'
                 OR me.object ILIKE '%' || $2 || '%'
                 OR (
                   COALESCE(array_length($7::text[], 1), 0) > 0 AND (
                     me.subject ILIKE ANY($7::text[])
                     OR me.relation ILIKE ANY($7::text[])
                     OR me.object ILIKE ANY($7::text[])
                   )
                 )
               )
           )
         )
       ORDER BY rank DESC, e.created_at DESC LIMIT $5`,
      [actor.uuid, q, Boolean(includeSuperseded), spaceId || null, safeLimit, boostSpaceId || null, likePatterns]
    );
    return rows.map((r) => ({
      id: r.id,
      spaceId: r.space_id,
      kind: r.kind,
      content: r.content,
      validFrom: String(r.valid_from),
      validTo: r.valid_to ? String(r.valid_to) : null,
      supersededById: r.superseded_by_id || null,
      superseded_by_id: r.superseded_by_id || null,
      valid_to: r.valid_to ? String(r.valid_to) : null,
      createdAt: r.created_at ? String(r.created_at) : String(r.valid_from),
      rank: Number(r.rank || 0),
    }));
  }

  async function listMemoryPrinciples(rawActor, { spaceId = null, limit = 50 } = {}) {
    const actor = normalizeActor(rawActor);
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 50));
    const { rows: eps } = await pool.query(
      `SELECT id, space_id, kind, content, valid_from, created_at FROM public.memory_episodes
       WHERE user_id = $1::uuid AND valid_to IS NULL AND ($2::text IS NULL OR space_id = $2)
       ORDER BY created_at DESC LIMIT $3`,
      [actor.uuid, spaceId || null, safeLimit]
    );
    const { rows: edges } = await pool.query(
      `SELECT me.id, me.subject, me.relation, me.object, me.episode_id, me.valid_from
       FROM public.memory_edges me
       LEFT JOIN public.memory_episodes ep ON ep.id = me.episode_id AND ep.user_id = me.user_id
       WHERE me.user_id = $1::uuid AND me.valid_to IS NULL
         AND ($2::text IS NULL OR ep.space_id = $2)
       ORDER BY me.created_at DESC LIMIT $3`,
      [actor.uuid, spaceId || null, safeLimit]
    );
    return {
      principles: eps.map((e) => ({
        id: e.id,
        spaceId: e.space_id,
        kind: e.kind,
        content: e.content,
        validFrom: String(e.valid_from),
        createdAt: e.created_at ? String(e.created_at) : String(e.valid_from),
      })),
      edges,
    };
  }

  async function forgetMemoryPrinciple(rawActor, episodeId) {
    const actor = normalizeActor(rawActor);
    await pool.query(
      `DELETE FROM public.memory_edges WHERE (id = $1 OR episode_id = $1) AND user_id = $2::uuid`,
      [episodeId, actor.uuid]
    );
    await pool.query(`DELETE FROM public.memory_episodes WHERE id = $1 AND user_id = $2::uuid`, [episodeId, actor.uuid]);
    return { success: true, id: episodeId, deletedId: episodeId };
  }

  async function forgetEpisodesBySpace(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const cleanSpaceId = String(spaceId || '').trim();
    if (!cleanSpaceId) return { success: false, deletedCount: 0 };

    await pool.query(
      `DELETE FROM public.memory_edges
       WHERE user_id = $1::uuid
         AND episode_id IN (
           SELECT id FROM public.memory_episodes
           WHERE user_id = $1::uuid AND space_id = $2
         )`,
      [actor.uuid, cleanSpaceId]
    );
    const res = await pool.query(
      `DELETE FROM public.memory_episodes
       WHERE user_id = $1::uuid AND space_id = $2`,
      [actor.uuid, cleanSpaceId]
    );
    return { success: true, spaceId: cleanSpaceId, deletedCount: res.rowCount ?? 0 };
  }

  return {
    rememberEpisode,
    addMemoryEdge,
    searchMemory,
    listMemoryPrinciples,
    forgetMemoryPrinciple,
    forgetEpisodesBySpace,
  };
}
