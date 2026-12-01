import { clone, normalizeActor, nowIso, shortId } from './shared.js';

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

  function searchMemory(rawActor, queryText, { spaceId = null, limit = 10, includeSuperseded = false } = {}) {
    const actor = normalizeActor(rawActor);
    const q = String(queryText || '').toLowerCase().trim();
    const matches = [];
    for (const ep of memoryEpisodesById.values()) {
      if (ep.userId !== actor.id) continue;
      if (!includeSuperseded && ep.validTo) continue;
      if (spaceId && ep.spaceId !== spaceId) continue;
      if (!q || ep.content.toLowerCase().includes(q)) matches.push(clone(ep));
      if (matches.length >= limit) break;
    }
    return matches;
  }

  function listMemoryPrinciples(rawActor, { spaceId = null } = {}) {
    const actor = normalizeActor(rawActor);
    const principles = [];
    const edges = [];
    for (const ep of memoryEpisodesById.values()) {
      if (ep.userId === actor.id && !ep.validTo && (!spaceId || ep.spaceId === spaceId)) {
        principles.push(clone(ep));
      }
    }
    for (const ed of memoryEdgesById.values()) {
      if (ed.userId === actor.id && !ed.validTo) edges.push(clone(ed));
    }
    return { principles, edges };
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

  return { rememberEpisode, addMemoryEdge, searchMemory, listMemoryPrinciples, forgetMemoryPrinciple };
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

  async function searchMemory(rawActor, queryText, { spaceId = null, limit = 8, includeSuperseded = false } = {}) {
    const actor = normalizeActor(rawActor);
    const q = String(queryText || '').trim();
    const { rows } = await pool.query(
      `SELECT id, space_id, kind, content, valid_from, valid_to, superseded_by_id, created_at,
              CASE WHEN $2 <> '' AND search_tsv IS NOT NULL THEN ts_rank(search_tsv, plainto_tsquery('english', $2)) ELSE 0 END AS rank
       FROM public.memory_episodes
       WHERE user_id = $1::uuid AND ($3::boolean OR valid_to IS NULL) AND ($4::text IS NULL OR space_id = $4)
         AND ($2 = '' OR search_tsv @@ plainto_tsquery('english', $2) OR content ILIKE '%' || $2 || '%')
       ORDER BY rank DESC, created_at DESC LIMIT $5`,
      [actor.uuid, q, Boolean(includeSuperseded), spaceId || null, limit]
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
    }));
  }

  async function listMemoryPrinciples(rawActor) {
    const actor = normalizeActor(rawActor);
    const { rows: eps } = await pool.query(
      `SELECT id, space_id, kind, content, valid_from, created_at FROM public.memory_episodes
       WHERE user_id = $1::uuid AND valid_to IS NULL ORDER BY created_at DESC LIMIT 50`,
      [actor.uuid]
    );
    const { rows: edges } = await pool.query(
      `SELECT id, subject, relation, object, episode_id, valid_from FROM public.memory_edges
       WHERE user_id = $1::uuid AND valid_to IS NULL ORDER BY created_at DESC LIMIT 50`,
      [actor.uuid]
    );
    return {
      principles: eps.map((e) => ({ id: e.id, spaceId: e.space_id, kind: e.kind, content: e.content, validFrom: String(e.valid_from) })),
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

  return { rememberEpisode, addMemoryEdge, searchMemory, listMemoryPrinciples, forgetMemoryPrinciple };
}
