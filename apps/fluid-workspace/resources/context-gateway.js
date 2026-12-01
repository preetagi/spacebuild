import { createHash, createHmac } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MEMORY_KINDS = new Set(['project_principle', 'user_context']);
const fail = (message, code = 'CONTEXT_UNAVAILABLE', status = 503) => Object.assign(new Error(message), { code, status });

function configuredEndpoint(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let url;
  try { url = new URL(value); } catch { throw fail('Graphiti service URL is invalid.', 'INVALID_CONFIGURATION', 500); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw fail('Graphiti service URL must be an HTTP(S) origin without credentials or query parameters.', 'INVALID_CONFIGURATION', 500);
  }
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
    throw fail('Graphiti must use HTTPS outside the local host.', 'INVALID_CONFIGURATION', 500);
  }
  return url.toString().replace(/\/$/, '');
}

function opaqueGroupId(secret, ctx) {
  for (const key of ['tenant_id', 'actor_id']) {
    if (typeof ctx?.[key] !== 'string' || !ctx[key] || ctx[key].length > 256) {
      throw fail('Trusted context scope is unavailable.', 'CONTEXT_SCOPE_UNAVAILABLE', 500);
    }
  }
  return `sm_${createHmac('sha256', secret)
    .update(`space-mango-context:v1\0${ctx.tenant_id}\0${ctx.actor_id}`)
    .digest('hex')}`;
}

function stableEpisodeId(secret, groupId, content) {
  const hex = createHmac('sha256', secret).update(`space-mango-context-episode:v1\0${groupId}\0${content}`).digest('hex').slice(0, 32).split('');
  hex[12] = '5';
  hex[16] = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const raw = hex.join('');
  return `${raw.slice(0,8)}-${raw.slice(8,12)}-${raw.slice(12,16)}-${raw.slice(16,20)}-${raw.slice(20)}`;
}

/** Resolve the same stable private scope used by the ResourceStore bootstrap. */
export function contextScopeForPrincipal(principal) {
  const identity = principal ? `${principal.issuer}\0${principal.subject}` : 'loopback-development-user';
  const actor_id = `usr_${createHash('sha256').update(identity).digest('hex').slice(0, 24)}`;
  const suffix = createHash('sha256').update(actor_id).digest('hex').slice(0, 32);
  return { actor_id, tenant_id: `ten_${suffix}` };
}

async function readReply(response) {
  let value;
  try { value = await response.json(); } catch { throw fail('Graphiti returned an invalid response.'); }
  if (!response.ok) {
    const error = fail('Graphiti context is unavailable.');
    if (response.status === 400 || response.status === 409 || response.status === 413) {
      error.status = response.status;
      error.code = 'INVALID_CONTEXT_REQUEST';
    }
    throw error;
  }
  return value;
}

/** Host-owned Graphiti boundary. Callers pass trusted identity context, never a Graphiti group ID. */
export function createContextGateway({ env = process.env, fetchImpl = globalThis.fetch, timeoutMs = 60_000 } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('Graphiti gateway requires fetch.');
  const endpoint = configuredEndpoint(env.SPACE_MANGO_GRAPHITI_URL);
  const token = typeof env.SPACE_MANGO_GRAPHITI_SERVICE_TOKEN === 'string' ? env.SPACE_MANGO_GRAPHITI_SERVICE_TOKEN : '';
  const groupSecret = typeof env.SPACE_MANGO_CONTEXT_HMAC_SECRET === 'string' ? env.SPACE_MANGO_CONTEXT_HMAC_SECRET : '';
  const configuration = endpoint && token.length >= 32 && groupSecret.length >= 32;
  const status = () => ({ configured: Boolean(configuration), provider: 'graphiti', state: configuration ? 'configured' : 'disabled' });

  async function call(path, body, signal, method = body === undefined ? 'GET' : 'POST', requestTimeoutMs = timeoutMs) {
    if (!configuration) throw fail('Graphiti context is not configured on this host.');
    let response;
    try {
      const timeout = AbortSignal.timeout(Math.max(250, Math.min(requestTimeoutMs, 120_000)));
      const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
      response = await fetchImpl(`${endpoint}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: combined,
      });
    } catch {
      throw fail('Graphiti context could not be reached.');
    }
    return readReply(response);
  }

  return Object.freeze({
    status,
    async health() {
      if (!configuration) return { ...status(), ready: false };
      try {
        await call('/health', undefined, undefined, 'GET', Math.min(timeoutMs, 5000));
        return { ...status(), ready: true, state: 'ready' };
      } catch {
        return { ...status(), ready: false, state: 'unavailable' };
      }
    },
    async search(ctx, query, { limit = 5, signal } = {}) {
      if (typeof query !== 'string' || !query.trim() || query.length > 2000) throw fail('Enter a search query of at most 2,000 characters.', 'INVALID_ARGUMENT', 400);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 8) throw fail('Graphiti search limit must be between 1 and 8.', 'INVALID_ARGUMENT', 400);
      const result = await call('/v1/context/search', { group_id: opaqueGroupId(groupSecret, ctx), query: query.trim(), limit }, signal);
      if (!Array.isArray(result?.results) || result.results.length > limit) throw fail('Graphiti returned an invalid search result.');
      const results = result.results.map(item => {
        if (!item || typeof item.fact !== 'string' || item.fact.length > 1600 || !UUID.test(item.episode_id)) throw fail('Graphiti returned an invalid search result.');
        return { fact: item.fact, episode_id: item.episode_id, valid_at: typeof item.valid_at === 'string' ? item.valid_at : null, invalid_at: typeof item.invalid_at === 'string' ? item.invalid_at : null };
      });
      return { results };
    },
    async list(ctx, { limit = 30, kind = 'all', signal } = {}) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw fail('Saved context limit must be between 1 and 50.', 'INVALID_ARGUMENT', 400);
      if (!['all', ...MEMORY_KINDS].includes(kind)) throw fail('Saved context kind is invalid.', 'INVALID_ARGUMENT', 400);
      const result = await call('/v1/context/episodes/list', { group_id: opaqueGroupId(groupSecret, ctx), limit, kind }, signal);
      if (!Array.isArray(result?.episodes) || result.episodes.length > limit) throw fail('Graphiti returned an invalid saved-context list.');
      const episodes = result.episodes.map(item => {
        if (!item || !UUID.test(item.episode_id) || typeof item.content !== 'string' || item.content.length > 4000) throw fail('Graphiti returned an invalid saved-context item.');
        const memoryKind = MEMORY_KINDS.has(item.kind) ? item.kind : 'user_context';
        return { episode_id: item.episode_id, content: item.content, kind: memoryKind, created_at: typeof item.created_at === 'string' ? item.created_at : null };
      });
      return { episodes };
    },
    async remember(ctx, { content, consent, signal } = {}) {
      if (consent !== true) throw fail('Explicit consent is required before saving context.', 'CONSENT_REQUIRED', 400);
      if (typeof content !== 'string' || !content.trim() || content.length > 4000) throw fail('Saved context must contain 1 to 4,000 characters.', 'INVALID_ARGUMENT', 400);
      const group_id = opaqueGroupId(groupSecret, ctx);
      const normalizedContent = content.trim();
      const episode_id = stableEpisodeId(groupSecret, group_id, normalizedContent);
      const result = await call('/v1/context/episodes', { group_id, episode_id, content: normalizedContent, kind: 'user_context' }, signal);
      if (result?.episode_id !== episode_id) throw fail('Graphiti did not confirm the saved episode.');
      return { episode_id };
    },
    async learnProjectPrinciple(ctx, { statement, confidence, basis } = {}, { signal } = {}) {
      if (typeof statement !== 'string' || statement.trim().length < 16 || statement.length > 300 ||
          !Number.isFinite(confidence) || confidence < 0.85 || confidence > 1 ||
          !['explicit_rule', 'explicit_correction', 'repeated_pattern'].includes(basis) ||
          /\b(?:password|secret|api[\s_-]*key|access token|refresh token|ssn|social security|credit card|bank account|diagnos(?:is|ed)|medication|medical record|knee pain)\b/i.test(statement)) {
        throw fail('Project principle did not pass the memory policy.', 'INVALID_PRINCIPLE', 400);
      }
      const group_id = opaqueGroupId(groupSecret, ctx);
      const content = statement.trim().replace(/\s+/g, ' ');
      const episode_id = stableEpisodeId(groupSecret, group_id, `project-principle:v1\0${content}`);
      const result = await call('/v1/context/episodes', { group_id, episode_id, content, kind: 'project_principle' }, signal);
      if (result?.episode_id !== episode_id) throw fail('Graphiti did not confirm the learned principle.');
      return { episode_id, statement: content };
    },
    async forget(ctx, episodeId, { signal } = {}) {
      if (typeof episodeId !== 'string' || !UUID.test(episodeId)) throw fail('Memory episode ID is invalid.', 'INVALID_ARGUMENT', 400);
      const result = await call(`/v1/context/episodes/${encodeURIComponent(episodeId)}`, { group_id: opaqueGroupId(groupSecret, ctx) }, signal, 'DELETE');
      if (result?.deleted !== true) throw fail('Graphiti did not confirm the deletion.');
      return { episode_id: episodeId, deleted: true };
    },
  });
}
