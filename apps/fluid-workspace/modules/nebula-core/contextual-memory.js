import {
  forgetMemory,
  recallMemories,
  rememberFact,
  sanitizeMemoryContent,
  tokenizeMemoryText,
} from '../v3/memory.js';

/**
 * Extracts structured durable facts, preferences, or corrections from ordinary user language.
 * Strips secrets/PII via `sanitizeMemoryContent` before returning any candidate.
 */
export function extractMemoryCandidatesFromText(promptText) {
  const raw = String(promptText || '').trim();
  if (!raw || raw.length < 6) return [];

  const sanitized = sanitizeMemoryContent(raw);
  if (!sanitized || sanitized === '[REDACTED]') return [];

  const lower = sanitized.toLowerCase();
  const candidates = [];

  // 1. Explicit remember / keep in mind / note that commands
  const explicitMatch =
    /^(?:please\s+)?(?:remember|keep in mind|note|save in memory)(?:\s+that)?\s+(.{4,280})$/i.exec(sanitized);
  if (explicitMatch) {
    const fact = explicitMatch[1].trim().replace(/[.!?]+$/, '');
    if (fact.length >= 4) {
      candidates.push({
        content: fact,
        explicit: true,
        isCorrection: /\b(actually|now|instead|switched to|changed to|no longer|moved to)\b/i.test(fact),
        triple: inferTriple(fact),
      });
      return candidates;
    }
  }

  // 2. Correction cues ("Actually I switched to vegan", "I moved to Austin now")
  const correctionMatch =
    /\b(?:actually|instead|now|update:?)\s+(?:i\s+(?:am|'m|prefer|switched to|changed to|moved to|eat|drink|use|work|like)\s+.{3,200})/i.exec(
      sanitized,
    );
  if (correctionMatch) {
    const fact = correctionMatch[0].replace(/^(?:actually|instead|now|update:?)\s+/i, '').trim().replace(/[.!?]+$/, '');
    candidates.push({
      content: fact,
      explicit: false,
      isCorrection: true,
      triple: inferTriple(fact),
    });
    return candidates;
  }

  // 3. Passive personal preference / identity / schedule extraction during normal conversation
  const passivePatterns = [
    /\b(i\s+(?:prefer|always prefer|like to|hate|avoid|am allergic to|'m allergic to|am vegetarian|'m vegetarian|am vegan|'m vegan|switched to|moved to)\s+[^.!?]{3,160})/i,
    /\b(my\s+(?:favorite|timezone|time zone|work hours|morning routine|diet|goal|budget limit)\s+(?:is|are|starts?)\s+[^.!?]{2,140})/i,
    /\b(call me\s+[a-zA-Z][a-zA-Z0-9 _-]{1,32})/i,
  ];

  // Skip questions ("what do I prefer?", "do you remember...")
  const isQuestion = /^(what|when|where|who|why|how|do you|can you|could you|did i)\b/i.test(lower) || raw.endsWith('?');
  if (!isQuestion) {
    for (const pattern of passivePatterns) {
      const m = pattern.exec(sanitized);
      if (m && m[1]) {
        const fact = m[1].trim().replace(/[.!?]+$/, '');
        if (fact.length >= 6) {
          candidates.push({
            content: fact,
            explicit: false,
            isCorrection: /\b(switched to|moved to|changed to|no longer)\b/i.test(fact),
            triple: inferTriple(fact),
          });
          break;
        }
      }
    }
  }

  return candidates;
}

function inferTriple(factText) {
  const clean = String(factText || '').trim();
  const preferMatch = /^i\s+(?:always\s+)?prefer\s+(.+)$/i.exec(clean);
  if (preferMatch) return { subject: 'user', relation: 'prefers', object: preferMatch[1].slice(0, 120) };

  const switchedMatch = /^i\s+(?:switched|changed)\s+to\s+(.+)$/i.exec(clean);
  if (switchedMatch) return { subject: 'user', relation: 'uses_or_follows', object: switchedMatch[1].slice(0, 120) };

  const dietMatch = /^i(?:\s+am|'m)\s+(vegetarian|vegan|pescatarian|gluten[- ]free|dairy[- ]free|allergic to .+)$/i.exec(clean);
  if (dietMatch) return { subject: 'user', relation: 'diet', object: dietMatch[1].slice(0, 120) };

  const myAttrMatch = /^my\s+([a-z][a-z0-9 _-]{1,28})\s+(?:is|are)\s+(.+)$/i.exec(clean);
  if (myAttrMatch) {
    return {
      subject: 'user',
      relation: myAttrMatch[1].trim().toLowerCase().replace(/\s+/g, '_'),
      object: myAttrMatch[2].trim().slice(0, 120),
    };
  }

  const movedMatch = /^i\s+moved\s+to\s+(.+)$/i.exec(clean);
  if (movedMatch) return { subject: 'user', relation: 'lives_in', object: movedMatch[1].slice(0, 120) };

  const callMeMatch = /^call\s+me\s+(.+)$/i.exec(clean);
  if (callMeMatch) return { subject: 'user', relation: 'preferred_name', object: callMeMatch[1].slice(0, 60) };

  return { subject: 'user', relation: 'context_note', object: clean.slice(0, 120) };
}

/**
 * Unified write: stores in bi-temporal graph (`memory_episodes` + `memory_edges`,
 * with automatic supersession) AND mirrors provenance into `nebula_derived_context`
 * (invalidating any superseded derived context row so active views stay consistent).
 */
export async function rememberUnifiedFact({
  spaceStore,
  nebulaStore,
  actor,
  content,
  sourceSpaceId = null,
  sourceRecordId = null,
  ownershipKind = 'user_preference',
  subject = null,
  relation = null,
  object = null,
}) {
  const clean = sanitizeMemoryContent(content);
  if (!clean || clean.includes('[REDACTED]')) {
    return { ok: false, error: 'EMPTY_OR_REDACTED' };
  }

  const triple = subject && relation && object ? { subject, relation, object } : inferTriple(clean);
  let episode = null;
  let supersededEpisodeId = null;

  if (spaceStore && typeof spaceStore.rememberEpisode === 'function') {
    const res = await rememberFact(spaceStore, actor, {
      content: clean,
      spaceId: ownershipKind === 'space_derived' ? sourceSpaceId : null,
      kind: ownershipKind === 'space_derived' ? 'space_fact' : 'preference',
      subject: triple.subject,
      relation: triple.relation,
      object: triple.object,
    });
    if (res?.ok) {
      episode = res.episode;
      supersededEpisodeId = res.supersededId || null;
    }
  }

  // Remove any stale nebula_derived_context entry tied to the superseded episode (or identical relation/topic)
  let supersededContextId = null;
  if (nebulaStore && typeof nebulaStore.listUserContext === 'function') {
    const existingCtx = await Promise.resolve().then(() => nebulaStore.listUserContext(actor)).catch(() => []);
    const staleByEpisode = supersededEpisodeId
      ? existingCtx.find((c) => c.provenance?.episodeId === supersededEpisodeId)
      : null;
    const staleByRelation =
      triple.relation && triple.relation !== 'context_note'
        ? existingCtx.find(
            (c) =>
              c.ownershipKind === ownershipKind &&
              c.provenance?.triple?.subject === triple.subject &&
              c.provenance?.triple?.relation === triple.relation,
          )
        : null;
    const staleDuplicate = existingCtx.find(
      (c) => String(c.summaryText || '').trim().toLowerCase() === clean.toLowerCase(),
    );
    const toRemove = staleByEpisode || staleByRelation || staleDuplicate;
    if (toRemove && typeof nebulaStore.forgetUserContext === 'function') {
      await Promise.resolve().then(() => nebulaStore.forgetUserContext(actor, toRemove.id)).catch(() => {});
      supersededContextId = toRemove.id;
    }
  }

  let contextItem = null;
  if (nebulaStore && typeof nebulaStore.saveDerivedContext === 'function') {
    contextItem = await nebulaStore.saveDerivedContext(actor, {
      sourceSpaceId: ownershipKind === 'space_derived' ? sourceSpaceId : null,
      sourceRecordId,
      ownershipKind,
      summaryText: clean,
      provenance: {
        episodeId: episode?.id || null,
        supersededEpisodeId,
        supersededContextId,
        triple,
      },
    });
  }

  return {
    ok: true,
    id: contextItem?.id || episode?.id || null,
    contextId: contextItem?.id || null,
    episodeId: episode?.id || null,
    supersededEpisodeId,
    supersededContextId,
    summaryText: clean,
    ownershipKind,
    sourceSpaceId: ownershipKind === 'space_derived' ? sourceSpaceId : null,
    triple,
  };
}

/**
 * Unified recall: merges bi-temporal graph recall (`memory_episodes` + `memory_edges`)
 * with provenance-tracked `nebula_derived_context`, strictly enforcing accessible Space boundaries.
 */
export async function recallUnifiedContext({
  spaceStore,
  nebulaStore,
  actor,
  query = '',
  accessibleSpaceIds = null,
  limit = 6,
}) {
  const allowedSet = accessibleSpaceIds ? new Set(accessibleSpaceIds) : null;
  const merged = [];
  const seenText = new Set();

  // 1. Provenance-tracked active context items (authoritative for revocation & Settings UI)
  const ctxItems = nebulaStore ? await nebulaStore.listUserContext(actor).catch(() => []) : [];
  const qTokens = tokenizeMemoryText(query);

  const scoreText = (text) => {
    if (!query || !query.trim()) return 1;
    const lower = String(text || '').toLowerCase();
    const qLower = query.toLowerCase().trim();
    let s = lower.includes(qLower) ? 40 : 0;
    const epTokens = new Set(tokenizeMemoryText(text));
    for (const t of qTokens) {
      if (epTokens.has(t)) s += 10;
    }
    return s;
  };

  for (const item of ctxItems) {
    if (item.ownershipKind === 'space_derived' && item.sourceSpaceId && allowedSet && !allowedSet.has(item.sourceSpaceId)) {
      continue;
    }
    const key = String(item.summaryText || '').trim().toLowerCase();
    if (!key || seenText.has(key)) continue;
    const sc = scoreText(item.summaryText);
    if (query && sc <= 0) continue;
    seenText.add(key);
    merged.push({
      id: item.id,
      contextId: item.id,
      episodeId: item.provenance?.episodeId || null,
      summaryText: item.summaryText,
      ownershipKind: item.ownershipKind || 'user_preference',
      sourceSpaceId: item.sourceSpaceId || null,
      score: sc,
      createdAt: item.createdAt,
    });
  }

  // 2. Bi-temporal graph recall (`memory_episodes` + `memory_edges` synonym/trigram/edge scoring)
  if (spaceStore) {
    const episodes = await recallMemories(spaceStore, actor, { query, limit: limit * 2 }).catch(() => []);
    for (const ep of episodes) {
      const epSpaceId = ep.spaceId || ep.space_id || null;
      const isSpaceDerived = ep.kind === 'space_fact' || Boolean(epSpaceId);
      if (isSpaceDerived && epSpaceId && allowedSet && !allowedSet.has(epSpaceId)) {
        continue;
      }
      const text = String(ep.content || '').trim();
      const key = text.toLowerCase();
      if (!key) continue;
      const existing = merged.find((m) => m.summaryText.toLowerCase() === key);
      if (existing) {
        existing.score = Math.max(existing.score, Number(ep.score || 1));
        if (!existing.episodeId) existing.episodeId = ep.id;
        continue;
      }
      seenText.add(key);
      merged.push({
        id: ep.id,
        contextId: null,
        episodeId: ep.id,
        summaryText: text,
        ownershipKind: isSpaceDerived ? 'space_derived' : 'user_preference',
        sourceSpaceId: epSpaceId,
        score: Number(ep.score || 1),
        createdAt: ep.createdAt || ep.validFrom || new Date().toISOString(),
      });
    }
  }

  merged.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });

  return merged.slice(0, limit);
}

/**
 * Unified hard-forget across BOTH `nebula_derived_context` and bi-temporal `memory_episodes` / `memory_edges`.
 */
export async function forgetUnifiedMemory({
  spaceStore,
  nebulaStore,
  actor,
  memoryId = null,
  query = null,
}) {
  const forgottenItems = [];

  if (memoryId) {
    let linkedEpisodeId = null;
    if (nebulaStore && typeof nebulaStore.listUserContext === 'function') {
      const items = await nebulaStore.listUserContext(actor).catch(() => []);
      const match = items.find((c) => c.id === memoryId || c.provenance?.episodeId === memoryId);
      if (match) {
        linkedEpisodeId = match.provenance?.episodeId || null;
        await nebulaStore.forgetUserContext(actor, match.id).catch(() => {});
        forgottenItems.push({ id: match.id, summaryText: match.summaryText });
      }
    }
    if (spaceStore) {
      await forgetMemory(spaceStore, actor, { memoryId: linkedEpisodeId || memoryId }).catch(() => {});
    }
    return { ok: forgottenItems.length > 0 || Boolean(memoryId), forgottenCount: Math.max(1, forgottenItems.length), forgottenItems };
  }

  if (query && String(query).trim()) {
    const qClean = String(query).trim();
    const matches = await recallUnifiedContext({ spaceStore, nebulaStore, actor, query: qClean, limit: 5 });
    for (const m of matches) {
      if (m.contextId && nebulaStore) {
        await nebulaStore.forgetUserContext(actor, m.contextId).catch(() => {});
      }
      if (m.episodeId && spaceStore) {
        await forgetMemory(spaceStore, actor, { memoryId: m.episodeId }).catch(() => {});
      }
      forgottenItems.push({ id: m.id, summaryText: m.summaryText });
    }
    if (spaceStore) {
      await forgetMemory(spaceStore, actor, { query: qClean }).catch(() => {});
    }
    return { ok: forgottenItems.length > 0, forgottenCount: forgottenItems.length, forgottenItems };
  }

  return { ok: false, forgottenCount: 0, forgottenItems: [] };
}

/**
 * Revokes shared-Space assistant access and wipes ALL `space_derived` memories across BOTH
 * `nebula_derived_context` and bi-temporal `memory_episodes`/`memory_edges`, while preserving
 * `user_preference` memories.
 */
export async function revokeSpaceMemoryAcrossStores({
  spaceStore,
  nebulaStore,
  spaceId,
  recipientUserId,
  revokedBy = 'owner',
}) {
  const baseRes = await nebulaStore.revokeSpaceAccessAndCleanDerivatives({
    spaceId,
    recipientUserId,
    revokedBy,
  });

  let purgedEpisodesCount = 0;
  if (spaceStore) {
    const recipientActor = typeof recipientUserId === 'string' ? { id: recipientUserId } : recipientUserId;
    if (typeof spaceStore.forgetEpisodesBySpace === 'function') {
      const res = await Promise.resolve()
        .then(() => spaceStore.forgetEpisodesBySpace(recipientActor, spaceId))
        .catch(() => ({ deletedCount: 0 }));
      purgedEpisodesCount = Number(res?.deletedCount ?? 0);
    } else if (typeof spaceStore.listMemoryPrinciples === 'function') {
      while (true) {
        const res = await Promise.resolve()
          .then(() => spaceStore.listMemoryPrinciples(recipientActor, { spaceId, limit: 500 }))
          .catch(() => ({ principles: [] }));
        const episodes = (Array.isArray(res?.principles) ? res.principles : []).filter(
          (ep) => (ep.spaceId || ep.space_id) === spaceId
        );
        if (episodes.length === 0) break;
        for (const ep of episodes) {
          await Promise.resolve()
            .then(() => forgetMemory(spaceStore, recipientActor, { memoryId: ep.id, spaceId }))
            .catch(() => {});
          purgedEpisodesCount += 1;
        }
        if (episodes.length < 500) break;
      }
    }
  }

  return {
    ...baseRes,
    purgedEpisodesCount,
  };
}
