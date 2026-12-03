/**
 * Temporal Hybrid Memory Service (V41-18 / V41-09)
 *
 * Provides bi-temporal episode storage with automatic supersession detection,
 * hard-forget filtering/deletion, PII/secret regex stripping, and indexed
 * text + memory_edges graph recall (pgvector HNSW remains [DEFERRED] per OD-4).
 */

const forgottenByStore = new WeakMap();
const forgottenEdgesByStore = new WeakMap();

function getForgottenSet(store, map = forgottenByStore) {
  if (!store || typeof store !== 'object') return new Set();
  let set = map.get(store);
  if (!set) {
    set = new Set();
    map.set(store, set);
  }
  return set;
}

const SECRET_AND_PII_PATTERNS = [
  // OpenRouter / OpenAI / Anthropic / Stripe style keys
  /\bsk-(?:or-v1-|proj-|ant-)?[A-Za-z0-9_-]{16,}\b/g,
  // GitHub tokens
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  // AWS access keys
  /\bAKIA[0-9A-Z]{16}\b/g,
  // Bearer / JWT tokens
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  // Explicit key=value secrets
  /\b(?:api[_-]?key|secret|password|passwd|access[_-]?token|private[_-]?key)\s*[:=]\s*["']?[^\s"',;]{6,}["']?/gi,
  // US SSN
  /\b\d{3}-\d{2}-\d{4}\b/g,
  // Credit/debit card numbers (13-19 digits grouped by spaces or dashes)
  /\b(?:\d{4}[-\s]?){3}\d{1,7}\b/g,
];

/**
 * Strips secrets and sensitive PII (API keys, JWTs, SSNs, card numbers)
 * while preserving benign user facts like names, SKUs, and local phone numbers.
 */
export function sanitizeMemoryContent(rawText) {
  let text = String(rawText || '').trim();
  if (!text) return '';
  for (const pattern of SECRET_AND_PII_PATTERNS) {
    text = text.replace(pattern, '[REDACTED]');
  }
  return text.trim();
}

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'i', 'me', 'my', 'mine', 'you', 'your', 'we', 'our', 'they', 'their',
  'it', 'its', 'this', 'that', 'these', 'those', 'what', 'which', 'who',
  'whom', 'where', 'when', 'why', 'how', 'do', 'does', 'did', 'have', 'has',
  'had', 'can', 'could', 'will', 'would', 'should', 'to', 'of', 'in', 'on',
  'at', 'for', 'from', 'by', 'with', 'about', 'as', 'into', 'like', 'and',
  'or', 'but', 'if', 'then', 'so', 'than', 'too', 'very', 'just', 'now',
  'remember', 'recall', 'save', 'saved', 'note', 'noted', 'forget', 'delete',
  'remove', 'please', 'tell', 'give', 'find', 'check', 'get', 'know',
]);

const SYNONYM_GROUPS = [
  ['diet', 'eat', 'eating', 'food', 'vegetarian', 'vegan', 'pescatarian', 'fish', 'meat', 'dairy', 'gluten', 'allergy', 'allergic', 'meal'],
  ['workout', 'exercise', 'gym', 'run', 'running', 'yoga', 'fitness', 'training', 'morning', 'evening'],
  ['plumber', 'plumbing', 'pipe', 'leak', 'repair', 'technician', 'electrician', 'handyman', 'contractor'],
  ['phone', 'number', 'mobile', 'cell', 'contact', 'call', 'tel'],
  ['coffee', 'tea', 'latte', 'espresso', 'cappuccino', 'drink', 'beverage', 'oat', 'milk'],
  ['flight', 'airline', 'seat', 'aisle', 'window', 'airport', 'travel', 'boarding'],
  ['address', 'live', 'living', 'moved', 'home', 'apartment', 'house', 'city', 'street'],
  ['budget', 'limit', 'spend', 'spending', 'cost', 'price', 'rupees', 'usd', 'inr', 'dollars'],
  ['sku', 'model', 'serial', 'part', 'item', 'product', 'code', 'invoice', 'order'],
  ['deadline', 'due', 'date', 'schedule', 'appointment', 'meeting', 'renewal'],
  ['wifi', 'network', 'router', 'ssid'],
  ['vet', 'veterinarian', 'dog', 'cat', 'pet', 'clinic', 'vaccine'],
  ['car', 'vehicle', 'license', 'plate', 'insurance', 'service', 'tire'],
  ['hotel', 'stay', 'room', 'booking', 'check-in', 'resort'],
];

const TOKEN_TO_GROUP = new Map();
SYNONYM_GROUPS.forEach((group, idx) => {
  for (const word of group) {
    TOKEN_TO_GROUP.set(word, idx);
  }
});

function stemToken(token) {
  if (token.length <= 3) return token;
  if (token.endsWith('ies') && token.length > 4) return `${token.slice(0, -3)}y`;
  if (token.endsWith('ing') && token.length > 5) return token.slice(0, -3);
  if (token.endsWith('ed') && token.length > 4) return token.slice(0, -2);
  if (token.endsWith('es') && token.length > 4) return token.slice(0, -2);
  if (token.endsWith('s') && !token.endsWith('ss') && token.length > 3) return token.slice(0, -1);
  return token;
}

export function tokenizeMemoryText(text) {
  const raw = String(text || '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .split(/[^a-z0-9_-]+/i)
    .filter(Boolean);

  const tokens = [];
  for (const t of raw) {
    if (STOP_WORDS.has(t)) continue;
    tokens.push(t);
    const stemmed = stemToken(t);
    if (stemmed !== t && !STOP_WORDS.has(stemmed)) {
      tokens.push(stemmed);
    }
  }
  return Array.from(new Set(tokens));
}

function extractCodeIdentifiers(text) {
  const matches = String(text || '').match(/\b[A-Za-z]{1,6}[-_]\d{2,}[A-Za-z0-9-]*\b|\b\d{4,}\b/g);
  return (matches || []).map((m) => m.toLowerCase());
}

function charTrigrams(text) {
  const clean = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const grams = new Set();
  for (let i = 0; i <= clean.length - 3; i++) {
    grams.add(clean.slice(i, i + 3));
  }
  return grams;
}

function trigramSimilarity(a, b) {
  const ta = charTrigrams(a);
  const tb = charTrigrams(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let overlap = 0;
  for (const g of ta) {
    if (tb.has(g)) overlap++;
  }
  return (2 * overlap) / (ta.size + tb.size);
}

function isEpisodeActive(ep, forgottenSet) {
  if (!ep || !ep.id) return false;
  if (forgottenSet?.has(ep.id)) return false;
  if (ep.validTo || ep.valid_to) return false;
  if (ep.supersededById || ep.superseded_by_id) return false;
  return true;
}

function findSupersessionTarget(activeEpisodes, newContent) {
  if (!Array.isArray(activeEpisodes) || activeEpisodes.length === 0) return null;
  const newLower = newContent.toLowerCase();
  const hasCorrectionCue = /\b(actually|now|instead|changed to|switched to|updated|no longer|moved to|prefer)\b/i.test(newLower);
  const newTokens = tokenizeMemoryText(newContent);
  const newGroups = new Set(newTokens.map((t) => TOKEN_TO_GROUP.get(t)).filter((g) => g !== undefined));
  const newCodes = new Set(extractCodeIdentifiers(newContent));

  let bestId = null;
  let bestScore = 0;

  for (const ep of activeEpisodes) {
    const epTokens = tokenizeMemoryText(ep.content);
    const epTokenSet = new Set(epTokens);
    const epGroups = new Set(epTokens.map((t) => TOKEN_TO_GROUP.get(t)).filter((g) => g !== undefined));

    let sharedTokens = 0;
    for (const t of newTokens) {
      if (epTokenSet.has(t)) sharedTokens++;
    }
    let sharedGroups = 0;
    for (const g of newGroups) {
      if (epGroups.has(g)) sharedGroups++;
    }
    let sharedCodes = 0;
    for (const c of extractCodeIdentifiers(ep.content)) {
      if (newCodes.has(c)) sharedCodes++;
    }

    const score = sharedTokens * 2 + sharedGroups * 3 + sharedCodes * 5;
    const minThreshold = hasCorrectionCue ? 2 : 4;
    if (score >= minThreshold && score > bestScore) {
      bestScore = score;
      bestId = ep.id;
    }
  }
  return bestId;
}

async function loadActiveMemoryState(store, actor, { spaceId = null, query = '', limit = 50 } = {}) {
  const forgottenSet = getForgottenSet(store, forgottenByStore);
  const forgottenEdgeSet = getForgottenSet(store, forgottenEdgesByStore);
  const q = String(query || '').trim();
  let episodes = [];
  let edges = [];

  if (q && typeof store?.searchMemory === 'function') {
    const searchHits = await store.searchMemory(actor, q, {
      spaceId,
      limit: Math.max(25, Number(limit) || 25),
      includeSuperseded: false,
    });
    episodes = Array.isArray(searchHits) ? searchHits : [];

    if (typeof store?.listMemoryPrinciples === 'function') {
      const res = await store.listMemoryPrinciples(actor, { spaceId, limit: Math.max(50, Number(limit) || 50) });
      edges = Array.isArray(res?.edges) ? res.edges : [];
      // Fallback to recent principles if indexed search returned no hits (e.g. pure synonym/typo queries)
      if (episodes.length === 0 && Array.isArray(res?.principles)) {
        episodes = res.principles;
      }
    }
  } else if (typeof store?.listMemoryPrinciples === 'function') {
    const res = await store.listMemoryPrinciples(actor, { spaceId, limit });
    episodes = Array.isArray(res?.principles) ? res.principles : [];
    edges = Array.isArray(res?.edges) ? res.edges : [];
  } else if (typeof store?.searchMemory === 'function') {
    episodes = await store.searchMemory(actor, '', { spaceId, limit: Math.max(100, Number(limit) || 100), includeSuperseded: false });
  }

  const activeEpisodes = episodes.filter((ep) => isEpisodeActive(ep, forgottenSet));
  const activeEdges = edges.filter((ed) => {
    if (!ed || !ed.id) return false;
    if (ed.validTo || ed.valid_to) return false;
    if (forgottenEdgeSet.has(ed.id)) return false;
    const epId = ed.episodeId || ed.episode_id;
    if (epId && forgottenSet.has(epId)) return false;
    return true;
  });
  return { activeEpisodes, activeEdges, forgottenSet, forgottenEdgeSet };
}

/**
 * Stores a memory episode after stripping secrets/PII and automatically
 * superseding any prior conflicting active episode on the same topic.
 */
export async function rememberFact(
  store,
  actor,
  { content, spaceId = null, kind = 'preference', supersedesId = null, subject = null, relation = null, object = null } = {}
) {
  if (!store || typeof store.rememberEpisode !== 'function') {
    throw new Error('Store does not support rememberEpisode.');
  }
  const cleanContent = sanitizeMemoryContent(content);
  if (!cleanContent) {
    return { ok: false, error: 'EMPTY_MEMORY_CONTENT', message: 'Memory content cannot be empty.' };
  }

  let resolvedSupersedesId = supersedesId || null;
  if (!resolvedSupersedesId) {
    const { activeEpisodes, forgottenSet } = await loadActiveMemoryState(store, actor, { spaceId, query: cleanContent, limit: 50 });
    let candidates = activeEpisodes;
    if (typeof store?.listMemoryPrinciples === 'function') {
      const recentRes = await store.listMemoryPrinciples(actor, { spaceId, limit: 50 });
      const recentActive = (Array.isArray(recentRes?.principles) ? recentRes.principles : [])
        .filter((ep) => isEpisodeActive(ep, forgottenSet));
      const byId = new Map(candidates.map((ep) => [ep.id, ep]));
      for (const ep of recentActive) {
        if (!byId.has(ep.id)) byId.set(ep.id, ep);
      }
      candidates = Array.from(byId.values());
    }
    resolvedSupersedesId = findSupersessionTarget(candidates, cleanContent);
  }

  const episode = await store.rememberEpisode(actor, {
    content: cleanContent,
    spaceId,
    kind,
    supersedesId: resolvedSupersedesId,
  });

  if (subject && relation && object && typeof store.addMemoryEdge === 'function') {
    await store.addMemoryEdge(actor, {
      subject: sanitizeMemoryContent(subject),
      relation: String(relation).trim(),
      object: sanitizeMemoryContent(object),
      episodeId: episode.id,
    });
  }

  return {
    ok: true,
    episode,
    supersededId: resolvedSupersedesId,
  };
}

/**
 * Recalls top-K active (non-superseded, non-forgotten) memory episodes
 * using exact code/SKU matching, stemmed token overlap, synonym groups,
 * character trigram similarity, and memory_edges graph links.
 */
export async function recallMemories(
  store,
  actor,
  { query = '', spaceId = null, limit = 3 } = {}
) {
  const q = String(query || '').trim();
  const maxResults = Math.max(1, Math.min(25, Number(limit) || 3));
  const { activeEpisodes, activeEdges } = await loadActiveMemoryState(store, actor, {
    spaceId,
    query: q,
    limit: Math.max(maxResults * 4, 25),
  });

  if (!q) {
    return activeEpisodes.slice(0, maxResults).map((ep) => ({ ...ep, score: 1 }));
  }

  const qLower = q.toLowerCase();
  const qTokens = tokenizeMemoryText(q);
  const qTokenSet = new Set(qTokens);
  const qGroups = new Set(qTokens.map((t) => TOKEN_TO_GROUP.get(t)).filter((g) => g !== undefined));
  const qCodes = extractCodeIdentifiers(q);

  // Build episodeId -> edge boost map
  const edgeBoostByEpisodeId = new Map();
  for (const edge of activeEdges) {
    const epId = edge.episodeId || edge.episode_id;
    if (!epId) continue;
    const edgeText = `${edge.subject || ''} ${edge.relation || ''} ${edge.object || ''}`.toLowerCase();
    const edgeTokens = tokenizeMemoryText(edgeText);
    let edgeHits = 0;
    for (const t of qTokens) {
      if (edgeTokens.includes(t) || edgeText.includes(t)) edgeHits++;
    }
    if (edgeHits > 0) {
      edgeBoostByEpisodeId.set(epId, (edgeBoostByEpisodeId.get(epId) || 0) + edgeHits * 6);
    }
  }

  const scored = [];
  for (const ep of activeEpisodes) {
    const contentLower = String(ep.content || '').toLowerCase();
    const epTokens = tokenizeMemoryText(ep.content);
    const epTokenSet = new Set(epTokens);
    const epGroups = new Set(epTokens.map((t) => TOKEN_TO_GROUP.get(t)).filter((g) => g !== undefined));

    let score = 0;

    // 1. Exact substring match
    if (contentLower.includes(qLower)) {
      score += 40;
    }

    // 2. Exact SKU / numeric / code identifier match
    for (const code of qCodes) {
      if (contentLower.includes(code)) {
        score += 50;
      }
    }

    // 3. Stemmed token overlap
    let tokenHits = 0;
    for (const t of qTokenSet) {
      if (epTokenSet.has(t)) {
        tokenHits++;
      } else {
        // Partial prefix/substring match for proper nouns / SKUs
        for (const et of epTokenSet) {
          if (t.length >= 4 && et.length >= 4 && (et.includes(t) || t.includes(et))) {
            tokenHits += 0.6;
            break;
          }
        }
      }
    }
    score += tokenHits * 10;

    // 4. Synonym / semantic domain group overlap
    let groupHits = 0;
    for (const g of qGroups) {
      if (epGroups.has(g)) groupHits++;
    }
    score += groupHits * 5;

    // 5. Graph edge boost
    score += edgeBoostByEpisodeId.get(ep.id) || 0;

    // 6. Trigram similarity tie-breaker
    score += trigramSimilarity(qLower, contentLower) * 8;

    // 7. Store-level search rank boost (e.g. Postgres search_tsv / memory_edges)
    if (Number(ep.rank) > 0) {
      score += Math.min(15, Number(ep.rank) * 5);
    }

    if (score > 1.5) {
      scored.push({ ...ep, score: Number(score.toFixed(3)) });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(b.createdAt || b.validFrom || '').localeCompare(String(a.createdAt || a.validFrom || ''));
  });

  return scored.slice(0, maxResults);
}

/**
 * Hard-forgets a memory episode by ID or by matching query so it is
 * permanently excluded from all subsequent recalls.
 */
export async function forgetMemory(store, actor, { memoryId = null, query = null, spaceId = null } = {}) {
  const forgottenSet = getForgottenSet(store, forgottenByStore);
  const forgottenEdgeSet = getForgottenSet(store, forgottenEdgesByStore);
  const { activeEdges } = await loadActiveMemoryState(store, actor, { spaceId });
  const deletedIds = [];

  const forgetEpisodeAndEdges = async (epId) => {
    forgottenSet.add(epId);
    for (const edge of activeEdges) {
      if ((edge.episodeId || edge.episode_id) === epId) {
        forgottenEdgeSet.add(edge.id);
        if (typeof store?.forgetMemoryPrinciple === 'function') {
          await store.forgetMemoryPrinciple(actor, edge.id);
        }
      }
    }
    if (typeof store?.forgetMemoryPrinciple === 'function') {
      await store.forgetMemoryPrinciple(actor, epId);
    }
    deletedIds.push(epId);
  };

  if (memoryId) {
    await forgetEpisodeAndEdges(memoryId);
  } else if (query) {
    const matches = await recallMemories(store, actor, { query, spaceId, limit: 5 });
    for (const m of matches) {
      await forgetEpisodeAndEdges(m.id);
    }
  }

  return {
    ok: deletedIds.length > 0,
    deletedIds,
  };
}
