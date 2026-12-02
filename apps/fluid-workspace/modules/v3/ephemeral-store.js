import crypto from 'node:crypto';
import pg from 'pg';
import { getCloudSqlPool } from '../../../../dist/db/index.js';
import { postgresConnectionConfig } from '../../resources/postgres.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sharedPools = new Map();

export function resolveSharedPool(env = process.env, dbUrl = env?.FLUID_WORKSPACE_DATABASE_URL) {
  const cloudSqlPool = getCloudSqlPool(env);
  if (cloudSqlPool) return cloudSqlPool;

  if (!dbUrl || !pg?.Pool) return null;
  if (sharedPools.has(dbUrl)) return sharedPools.get(dbUrl);
  try {
    const pool = new pg.Pool({
      ...postgresConnectionConfig(dbUrl, env),
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 8000,
    });
    sharedPools.set(dbUrl, pool);
    return pool;
  } catch (err) {
    console.warn('[EphemeralStore] Failed to initialize pg pool:', err.message);
    return null;
  }
}

/**
 * Deterministic UUID v5-style mapping for non-UUID actor IDs (e.g. Firebase UIDs),
 * matching postgres-store.js so user_daily_ai_spend keys align cleanly.
 */
export function normalizeUserUuid(rawId) {
  if (!rawId) return null;
  const s = String(rawId).trim();
  if (!s) return null;
  if (UUID_RE.test(s)) return s.toLowerCase();
  const hex = crypto.createHash('sha256').update(`space-mango-actor:v1:${s}`).digest('hex').slice(0, 32).split('');
  hex[12] = '5';
  hex[16] = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const h = hex.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function getUtcDayString(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function secondsUntilUtcMidnight(nowMs) {
  const d = new Date(nowMs);
  const nextMidnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
  return Math.max(1, Math.ceil((nextMidnight - nowMs) / 1000));
}

/**
 * In-memory ephemeral store adapter (unit tests & single-node local dev).
 */
export function createMemoryEphemeralStore({ now = () => Date.now() } = {}) {
  const buckets = new Map();
  const dailySpend = new Map();
  const turnCancelFlags = new Map();
  const productEventsBuffer = [];

  async function insertProductEvents(rows = []) {
    if (!Array.isArray(rows) || rows.length === 0) return 0;
    productEventsBuffer.push(...rows);
    if (productEventsBuffer.length > 500) {
      productEventsBuffer.splice(0, productEventsBuffer.length - 500);
    }
    return rows.length;
  }

  function getProductEvents() {
    return productEventsBuffer.slice();
  }

  async function getDailySpend({ userId, utcDay = null } = {}) {
    const userUuid = normalizeUserUuid(userId);
    if (!userUuid) return 0;
    const day = utcDay || getUtcDayString(now());
    return dailySpend.get(`${userUuid}:${day}`) || 0;
  }

  async function incrementDailySpend({ userId, deltaMicrocents, utcDay = null } = {}) {
    const userUuid = normalizeUserUuid(userId);
    if (!userUuid) return { userId: null, utcDay: null, microcents: 0 };
    const day = utcDay || getUtcDayString(now());
    const delta = Math.max(0, Math.trunc(Number(deltaMicrocents) || 0));
    const key = `${userUuid}:${day}`;
    const next = (dailySpend.get(key) || 0) + delta;
    dailySpend.set(key, next);
    return { userId: userUuid, utcDay: day, microcents: next };
  }

  async function consumeToken({
    bucketKey,
    capacity,
    refillPerSec,
    cost = 1,
    userId = null,
    dailyBudgetMicrocents = null,
  }) {
    const nowMs = now();
    const cap = Math.max(1, Number(capacity) || 1);
    const refill = Math.max(0, Number(refillPerSec) || 0);
    const tokenCost = Math.max(0, Number(cost) || 1);

    let spend = 0;
    if (userId && dailyBudgetMicrocents != null && Number(dailyBudgetMicrocents) > 0) {
      spend = await getDailySpend({ userId });
      if (spend >= Number(dailyBudgetMicrocents)) {
        return {
          allowed: false,
          remainingTokens: 0,
          retryAfterSeconds: secondsUntilUtcMidnight(nowMs),
          dailySpendMicrocents: spend,
          budgetExceeded: true,
        };
      }
    }

    const existing = buckets.get(bucketKey);
    const prevTokens = existing ? existing.tokens : cap;
    const prevUpdatedMs = existing ? existing.updatedAtMs : nowMs;
    const elapsedSec = Math.max(0, (nowMs - prevUpdatedMs) / 1000);
    const refilled = Math.min(cap, prevTokens + elapsedSec * refill);

    if (refilled >= tokenCost) {
      const remainingTokens = refilled - tokenCost;
      buckets.set(bucketKey, { tokens: remainingTokens, updatedAtMs: nowMs });
      return {
        allowed: true,
        remainingTokens,
        retryAfterSeconds: 0,
        dailySpendMicrocents: spend,
        budgetExceeded: false,
      };
    }

    buckets.set(bucketKey, { tokens: refilled, updatedAtMs: nowMs });
    const retryAfterSeconds = refill > 0 ? Math.max(1, Math.ceil((tokenCost - refilled) / refill)) : 60;
    return {
      allowed: false,
      remainingTokens: refilled,
      retryAfterSeconds,
      dailySpendMicrocents: spend,
      budgetExceeded: false,
    };
  }

  async function setTurnCancelFlag({ turnId, ttlSeconds = 300 } = {}) {
    if (!turnId) return false;
    const ttlMs = Math.max(1, Number(ttlSeconds) || 300) * 1000;
    turnCancelFlags.set(String(turnId), now() + ttlMs);
    return true;
  }

  async function isTurnCancelled({ turnId } = {}) {
    if (!turnId) return false;
    const key = String(turnId);
    const expiresAt = turnCancelFlags.get(key);
    if (!expiresAt) return false;
    if (now() > expiresAt) {
      turnCancelFlags.delete(key);
      return false;
    }
    return true;
  }

  return {
    adapter: 'memory',
    consumeToken,
    incrementDailySpend,
    getDailySpend,
    setTurnCancelFlag,
    isTurnCancelled,
    insertProductEvents,
    getProductEvents,
  };
}

/**
 * Cloud SQL PostgreSQL ephemeral store adapter.
 * Uses standard transactional SQL on public.rate_limits and public.user_daily_ai_spend.
 */
export function createPostgresEphemeralStore({ pool }) {
  if (!pool || typeof pool.query !== 'function') {
    throw new Error('createPostgresEphemeralStore requires a pg pool with .query().');
  }

  async function consumeToken({
    bucketKey,
    capacity,
    refillPerSec,
    cost = 1,
    userId = null,
    dailyBudgetMicrocents = null,
  }) {
    const userUuid = normalizeUserUuid(userId);
    const cap = Math.max(1, Number(capacity) || 1);
    const refill = Math.max(0, Number(refillPerSec) || 0);
    const tokenCost = Math.max(0, Number(cost) || 1);
    const budget =
      dailyBudgetMicrocents != null && Number(dailyBudgetMicrocents) > 0
        ? Math.trunc(Number(dailyBudgetMicrocents))
        : null;
    const nowDate = new Date();
    const utcDay = getUtcDayString(nowDate.getTime());
    try {
      const { rows } = await pool.query(
        `SELECT * FROM public.consume_rate_limit_token($1, $2, $3, $4, $5::uuid, $6::bigint)`,
        [String(bucketKey), cap, refill, tokenCost, userUuid, budget]
      );
      const row = rows?.[0];
      if (row) return { allowed: row.allowed === true, remainingTokens: Number(row.remaining_tokens ?? 0), retryAfterSeconds: Number(row.retry_after_seconds ?? 0), dailySpendMicrocents: Number(row.daily_spend_microcents ?? 0), budgetExceeded: row.budget_exceeded === true };
    } catch (err) {
      const missingRpc = err?.code === '42883' || /function public\.consume_rate_limit_token[^\n]*does not exist|undefined function/i.test(String(err?.message || ''));
      if (!missingRpc) throw err;
    }

    const client = typeof pool.connect === 'function' ? await pool.connect() : null;
    const queryable = client || pool;

    try {
      if (client) await client.query('BEGIN');

      let spend = 0;
      if (userUuid && budget !== null) {
        await queryable.query(
          `INSERT INTO public.user_daily_ai_spend (user_id, utc_day, microcents, updated_at)
           VALUES ($1::uuid, $2::date, 0, now())
           ON CONFLICT (user_id, utc_day) DO NOTHING`,
          [userUuid, utcDay]
        );
        const spendRes = await queryable.query(
          `SELECT microcents FROM public.user_daily_ai_spend WHERE user_id = $1::uuid AND utc_day = $2::date`,
          [userUuid, utcDay]
        );
        spend = Number(spendRes.rows[0]?.microcents ?? 0);
        if (spend >= budget) {
          if (client) await client.query('COMMIT');
          return {
            allowed: false,
            remainingTokens: 0,
            retryAfterSeconds: secondsUntilUtcMidnight(nowDate.getTime()),
            dailySpendMicrocents: spend,
            budgetExceeded: true,
          };
        }
      }

      await queryable.query(
        `INSERT INTO public.rate_limits (bucket_key, tokens, updated_at)
         VALUES ($1, $2, now())
         ON CONFLICT (bucket_key) DO NOTHING`,
        [String(bucketKey), cap]
      );

      const lockQuery = client
        ? `SELECT tokens, updated_at, now() AS db_now FROM public.rate_limits WHERE bucket_key = $1 FOR UPDATE`
        : `SELECT tokens, updated_at, now() AS db_now FROM public.rate_limits WHERE bucket_key = $1`;
      const bucketRes = await queryable.query(lockQuery, [String(bucketKey)]);
      const row = bucketRes.rows[0];

      const prevTokens = row ? Number(row.tokens) : cap;
      const dbNowMs = row?.db_now ? new Date(row.db_now).getTime() : Date.now();
      const prevUpdatedMs = row?.updated_at ? new Date(row.updated_at).getTime() : dbNowMs;
      const elapsedSec = Math.max(0, (dbNowMs - prevUpdatedMs) / 1000);
      const refilled = Math.min(cap, prevTokens + elapsedSec * refill);

      if (refilled >= tokenCost) {
        const nextTokens = refilled - tokenCost;
        await queryable.query(
          `UPDATE public.rate_limits SET tokens = $2, updated_at = now() WHERE bucket_key = $1`,
          [String(bucketKey), nextTokens]
        );
        if (client) await client.query('COMMIT');
        return {
          allowed: true,
          remainingTokens: nextTokens,
          retryAfterSeconds: 0,
          dailySpendMicrocents: spend,
          budgetExceeded: false,
        };
      }

      const retryAfterSeconds = refill > 0 ? Math.max(1, Math.ceil((tokenCost - refilled) / refill)) : 60;
      await queryable.query(
        `UPDATE public.rate_limits SET tokens = $2, updated_at = now() WHERE bucket_key = $1`,
        [String(bucketKey), refilled]
      );
      if (client) await client.query('COMMIT');
      return {
        allowed: false,
        remainingTokens: refilled,
        retryAfterSeconds,
        dailySpendMicrocents: spend,
        budgetExceeded: false,
      };
    } catch (err) {
      if (client) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Ignore rollback error
        }
      }
      throw err;
    } finally {
      if (client) client.release();
    }
  }

  async function incrementDailySpend({ userId, deltaMicrocents, utcDay = null } = {}) {
    const userUuid = normalizeUserUuid(userId);
    if (!userUuid) return { userId: null, utcDay: null, microcents: 0 };
    const day = utcDay || getUtcDayString();
    const delta = Math.max(0, Math.trunc(Number(deltaMicrocents) || 0));
    const { rows } = await pool.query(
      `INSERT INTO public.user_daily_ai_spend (user_id, utc_day, microcents, updated_at)
       VALUES ($1::uuid, $2::date, $3::bigint, now())
       ON CONFLICT (user_id, utc_day)
       DO UPDATE SET
         microcents = public.user_daily_ai_spend.microcents + EXCLUDED.microcents,
         updated_at = now()
       RETURNING microcents`,
      [userUuid, day, delta]
    );
    return {
      userId: userUuid,
      utcDay: day,
      microcents: Number(rows[0]?.microcents ?? 0),
    };
  }

  async function getDailySpend({ userId, utcDay = null } = {}) {
    const userUuid = normalizeUserUuid(userId);
    if (!userUuid) return 0;
    const day = utcDay || getUtcDayString();
    const { rows } = await pool.query(
      `SELECT microcents
         FROM public.user_daily_ai_spend
        WHERE user_id = $1::uuid
          AND utc_day = $2::date`,
      [userUuid, day]
    );
    return Number(rows[0]?.microcents ?? 0);
  }

  async function setTurnCancelFlag({ turnId, ttlSeconds = 300 } = {}) {
    if (!turnId) return false;
    const ttl = Math.max(1, Math.trunc(Number(ttlSeconds) || 300));
    await pool.query(
      `INSERT INTO public.rate_limits (bucket_key, tokens, updated_at)
       VALUES ($1, $2, now())
       ON CONFLICT (bucket_key)
       DO UPDATE SET tokens = EXCLUDED.tokens, updated_at = now()`,
      [`turn_cancel:${turnId}`, ttl]
    );
    return true;
  }

  async function isTurnCancelled({ turnId } = {}) {
    if (!turnId) return false;
    const { rows } = await pool.query(
      `SELECT tokens, updated_at
         FROM public.rate_limits
        WHERE bucket_key = $1`,
      [`turn_cancel:${turnId}`]
    );
    const row = rows[0];
    if (!row) return false;
    const ttlMs = Math.max(1, Number(row.tokens) || 300) * 1000;
    const updatedMs = new Date(row.updated_at).getTime();
    return Date.now() <= updatedMs + ttlMs;
  }

  async function insertProductEvents(rows = []) {
    if (!Array.isArray(rows) || rows.length === 0) return 0;
    const values = [];
    const params = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const base = i * 5;
      values.push(`($${base + 1}, $${base + 2}::uuid, $${base + 3}, $${base + 4}, $${base + 5}::jsonb)`);
      params.push(
        row.tenant_id,
        row.user_id || null,
        row.space_id || null,
        row.event_name,
        JSON.stringify(row.props_json || {})
      );
    }
    await pool.query(
      `INSERT INTO public.product_events (tenant_id, user_id, space_id, event_name, props_json)
       VALUES ${values.join(', ')}`,
      params
    );
    return rows.length;
  }

  return {
    adapter: 'postgres',
    consumeToken,
    incrementDailySpend,
    getDailySpend,
    setTurnCancelFlag,
    isTurnCancelled,
    insertProductEvents,
  };
}

export function createEphemeralStore({ pool = null, env = process.env, now } = {}) {
  const activePool = pool && typeof pool.query === 'function' ? pool : resolveSharedPool(env);
  if (activePool) {
    return createPostgresEphemeralStore({ pool: activePool });
  }
  return createMemoryEphemeralStore({ now });
}
