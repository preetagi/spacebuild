import { createEphemeralStore } from './ephemeral-store.js';

export const CALM_RATE_LIMIT_MESSAGE =
  'Nebula is taking a short breather — your Cards and notes work normally meanwhile.';

export const CALM_BUDGET_LIMIT_MESSAGE =
  "You've reached today's AI limit — your Cards, notes, and Polls work normally meanwhile.";

function parsePositiveInt(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number.parseInt(String(raw), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function resolveRateLimitConfig(env = process.env) {
  const nebulaPerMin = parsePositiveInt(env?.RATE_LIMIT_NEBULA_PER_MIN, 20);
  const buildsPerHour = parsePositiveInt(env?.RATE_LIMIT_BUILDS_PER_HOUR, 30);
  const rawBudget = env?.DAILY_AI_BUDGET_MICROCENTS;
  const parsedBudget =
    rawBudget !== undefined && rawBudget !== null && rawBudget !== ''
      ? Number.parseInt(String(rawBudget), 10)
      : null;
  const dailyAiBudgetMicrocents =
    parsedBudget !== null && Number.isFinite(parsedBudget) && parsedBudget > 0 ? parsedBudget : null;

  return {
    nebulaPerMin,
    buildsPerHour,
    dailyAiBudgetMicrocents,
  };
}

/**
 * Gateway AI rate limiter & O(1) daily budget guard (V41-03).
 * Enforced ONLY on LLM-invoking routes; deterministic $0-LLM CRUD bypasses this completely.
 */
export function createAiRateLimiter({ ephemeralStore, env = process.env } = {}) {
  if (!ephemeralStore || typeof ephemeralStore.consumeToken !== 'function') {
    throw new Error('createAiRateLimiter requires an ephemeralStore instance.');
  }

  function getConfig() {
    return resolveRateLimitConfig(env);
  }

  async function checkLimit({ actor, bucketKind = 'nebula' } = {}) {
    const cfg = getConfig();
    const actorId = actor?.id ? String(actor.id) : 'anonymous';
    const isBuilds = bucketKind === 'builds';
    const capacity = isBuilds ? cfg.buildsPerHour : cfg.nebulaPerMin;
    const windowSec = isBuilds ? 3600 : 60;
    const refillPerSec = capacity / windowSec;
    const bucketKey = `${isBuilds ? 'builds' : 'nebula'}:${actorId}`;

    const result = await ephemeralStore.consumeToken({
      bucketKey,
      capacity,
      refillPerSec,
      cost: 1,
      userId: actorId,
      dailyBudgetMicrocents: cfg.dailyAiBudgetMicrocents,
    });

    if (result.allowed) {
      return {
        allowed: true,
        status: 200,
        retryAfterSeconds: 0,
        remainingTokens: result.remainingTokens,
        dailySpendMicrocents: result.dailySpendMicrocents,
        budgetExceeded: false,
      };
    }

    const retryAfterSeconds = Math.max(1, Math.ceil(Number(result.retryAfterSeconds) || 1));
    return {
      allowed: false,
      status: 429,
      retryAfterSeconds,
      code: result.budgetExceeded ? 'DAILY_AI_BUDGET_EXCEEDED' : 'RATE_LIMITED',
      message: result.budgetExceeded ? CALM_BUDGET_LIMIT_MESSAGE : CALM_RATE_LIMIT_MESSAGE,
      remainingTokens: result.remainingTokens,
      dailySpendMicrocents: result.dailySpendMicrocents,
      budgetExceeded: Boolean(result.budgetExceeded),
    };
  }

  async function recordSpend({ actor, microcents } = {}) {
    const delta = Math.max(0, Math.trunc(Number(microcents) || 0));
    if (!actor?.id || delta <= 0) return null;
    return ephemeralStore.incrementDailySpend({
      userId: String(actor.id),
      deltaMicrocents: delta,
    });
  }

  return {
    checkLimit,
    recordSpend,
    getConfig,
  };
}

const storeEphemeralCache = new WeakMap();

/**
 * Resolves or caches an ephemeralStore for routers that do not receive one explicitly.
 */
export function resolveAiEphemeralStore({
  ephemeralStore = null,
  store = null,
  pool = null,
  env = process.env,
} = {}) {
  if (ephemeralStore && typeof ephemeralStore.consumeToken === 'function') {
    return ephemeralStore;
  }
  const effectivePool = pool ?? store?.pool ?? null;
  if (effectivePool && typeof effectivePool.query === 'function') {
    return createEphemeralStore({ pool: effectivePool, env });
  }
  if (store && typeof store === 'object') {
    const cached = storeEphemeralCache.get(store);
    if (cached) return cached;
    const created = createEphemeralStore({ pool: null, env });
    storeEphemeralCache.set(store, created);
    return created;
  }
  return createEphemeralStore({ pool: null, env });
}

/**
 * Shared AI endpoint gate checking token bucket + DAILY_AI_BUDGET_MICROCENTS
 * and returning calm plain-English 429 JSON (`retryAfterSeconds`, `budgetExceeded`).
 */
export async function enforceAiEndpointGate({
  ephemeralStore = null,
  actorId = null,
  bucketKind = 'nebula',
  env = process.env,
} = {}) {
  const activeStore = resolveAiEphemeralStore({ ephemeralStore, env });
  const limiter = createAiRateLimiter({ ephemeralStore: activeStore, env });
  const limit = await limiter.checkLimit({
    actor: actorId ? { id: String(actorId) } : null,
    bucketKind,
  });

  if (limit.allowed) {
    return {
      allowed: true,
      status: 200,
      retryAfterSeconds: 0,
      remainingTokens: limit.remainingTokens,
      dailySpendMicrocents: limit.dailySpendMicrocents,
      budgetExceeded: false,
      headers: {},
      body: null,
    };
  }

  return {
    allowed: false,
    status: 429,
    retryAfterSeconds: limit.retryAfterSeconds,
    budgetExceeded: limit.budgetExceeded,
    code: limit.code,
    message: limit.message,
    dailySpendMicrocents: limit.dailySpendMicrocents,
    headers: { 'Retry-After': String(limit.retryAfterSeconds) },
    body: {
      error: limit.code,
      message: limit.message,
      retryAfterSeconds: limit.retryAfterSeconds,
      budgetExceeded: limit.budgetExceeded,
    },
  };
}
