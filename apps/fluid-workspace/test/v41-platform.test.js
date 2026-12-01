import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createV3SpaceStore } from '../modules/v3/store.js';
import { createV3Router } from '../modules/v3/router.js';
import { createEphemeralStore, normalizeUserUuid } from '../modules/v3/ephemeral-store.js';
import {
  CALM_RATE_LIMIT_MESSAGE,
  CALM_BUDGET_LIMIT_MESSAGE,
} from '../modules/v3/rate-limit.js';

function startTestServer(routerOptions) {
  const store = routerOptions?.store || createV3SpaceStore();
  const handleV3 = createV3Router({ store, ...routerOptions });
  const server = http.createServer(async (req, res) => {
    const handled = await handleV3(req, res, new URL(req.url || '/', 'http://localhost'));
    if (!handled && !res.writableEnded) {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        store,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

async function requestJson(baseUrl, method, path, { actor = 'usr_john', body = undefined } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(actor ? { 'x-space-mango-actor': actor } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    data: text ? JSON.parse(text) : null,
  };
}

describe('Space Mango V4.1 Platform & Telemetry (V41-03 & V41-11)', () => {
  it('1. burst exceeding RATE_LIMIT_NEBULA_PER_MIN triggers calm 429 + Retry-After before LLM runs', async () => {
    const ephemeralStore = createEphemeralStore();
    const srv = await startTestServer({
      ephemeralStore,
      env: {
        RATE_LIMIT_NEBULA_PER_MIN: '3',
        RATE_LIMIT_BUILDS_PER_HOUR: '30',
      },
    });

    try {
      const threadRes = await requestJson(srv.baseUrl, 'POST', '/api/v3/nebula/threads', {
        body: { title: 'Rate Limit Thread' },
      });
      assert.equal(threadRes.status, 201);
      const threadId = threadRes.data.thread.id;

      // First 3 Nebula turns succeed
      for (let i = 0; i < 3; i++) {
        const turnRes = await requestJson(srv.baseUrl, 'POST', '/api/v3/nebula/turn', {
          body: { threadId, message: `Hello ${i}` },
        });
        assert.equal(turnRes.status, 201);
      }

      // 4th burst request is blocked with calm 429 + Retry-After
      const blocked = await requestJson(srv.baseUrl, 'POST', '/api/v3/nebula/turn', {
        body: { threadId, message: 'Burst 4' },
      });
      assert.equal(blocked.status, 429);
      assert.equal(blocked.data.error, 'RATE_LIMITED');
      assert.equal(blocked.data.message, CALM_RATE_LIMIT_MESSAGE);
      const retryAfter = Number.parseInt(blocked.headers.get('retry-after') || '0', 10);
      assert.ok(retryAfter >= 1, `expected Retry-After >= 1, got ${retryAfter}`);

      // Turning off or stopping a turn is NEVER rate-limited
      const stopRes = await requestJson(srv.baseUrl, 'POST', '/api/v3/nebula/turns/turn_test_1/stop', {
        body: { threadId },
      });
      assert.equal(stopRes.status, 200);
    } finally {
      await srv.close();
    }
  });

  it('2. RATE_LIMIT_BUILDS_PER_HOUR blocks LLM builds while $0-LLM Space creation & CRUD stay 200/201', async () => {
    const ephemeralStore = createEphemeralStore();
    const srv = await startTestServer({
      ephemeralStore,
      env: {
        RATE_LIMIT_NEBULA_PER_MIN: '20',
        RATE_LIMIT_BUILDS_PER_HOUR: '2',
      },
    });

    try {
      // 2 LLM-synthesized Space builds succeed
      for (let i = 0; i < 2; i++) {
        const buildRes = await requestJson(srv.baseUrl, 'POST', '/api/v3/spaces', {
          body: { prompt: `Habit tracker ${i}` },
        });
        assert.equal(buildRes.status, 201);
      }

      // 3rd LLM build is rate-limited
      const blockedBuild = await requestJson(srv.baseUrl, 'POST', '/api/v3/spaces', {
        body: { prompt: 'Habit tracker 3' },
      });
      assert.equal(blockedBuild.status, 429);
      assert.ok(Number(blockedBuild.headers.get('retry-after')) >= 1);

      // Deterministic $0-LLM Space creation (explicit cards array, async=false) is NOT rate-limited
      const directSpace = await requestJson(srv.baseUrl, 'POST', '/api/v3/spaces', {
        body: {
          name: 'Direct Space',
          entities: { ent_items: { id: 'ent_items', name: 'Items', fields: [{ id: 'title', name: 'Title', type: 'string' }] } },
          cards: [{ id: 'card_items', title: 'Items', entityId: 'ent_items', views: [] }],
        },
      });
      assert.equal(directSpace.status, 201);
    } finally {
      await srv.close();
    }
  });

  it('3. exhausting DAILY_AI_BUDGET_MICROCENTS blocks LLM routes while $0-LLM CRUD, Living Docs, Polls & Pins stay 200/201', async () => {
    const ephemeralStore = createEphemeralStore();
    const srv = await startTestServer({
      ephemeralStore,
      env: {
        RATE_LIMIT_NEBULA_PER_MIN: '20',
        RATE_LIMIT_BUILDS_PER_HOUR: '30',
        DAILY_AI_BUDGET_MICROCENTS: '100',
      },
    });

    try {
      const spaceId = 'spc_grocery_01';

      // Exhaust daily AI budget in O(1)
      await ephemeralStore.incrementDailySpend({ userId: 'usr_john', deltaMicrocents: 100 });
      assert.equal(await ephemeralStore.getDailySpend({ userId: 'usr_john' }), 100);

      // LLM routes are blocked with 429 + budgetExceeded
      const nebulaBlocked = await requestJson(srv.baseUrl, 'POST', '/api/v3/nebula/turn', {
        body: { message: 'Summarize my tasks' },
      });
      assert.equal(nebulaBlocked.status, 429);
      assert.equal(nebulaBlocked.data.error, 'DAILY_AI_BUDGET_EXCEEDED');
      assert.equal(nebulaBlocked.data.budgetExceeded, true);
      assert.equal(nebulaBlocked.data.message, CALM_BUDGET_LIMIT_MESSAGE);
      assert.ok(Number(nebulaBlocked.headers.get('retry-after')) >= 1);

      const codemodeBlocked = await requestJson(srv.baseUrl, 'POST', `/api/v3/spaces/${spaceId}/codemode/run`, {
        body: { prompt: 'Count tasks' },
      });
      assert.equal(codemodeBlocked.status, 429);

      // $0-LLM Record CRUD works
      const recCreate = await requestJson(srv.baseUrl, 'POST', `/api/v3/spaces/${spaceId}/entities/ent_inventory/records`, {
        body: { fld_item_name: 'Mangoes', fld_category: 'Produce', fld_qty: 12 },
      });
      assert.equal(recCreate.status, 201);

      const recList = await requestJson(srv.baseUrl, 'GET', `/api/v3/spaces/${spaceId}/entities/ent_inventory/records`);
      assert.equal(recList.status, 200);
      assert.ok(recList.data.records.length >= 1);

      // $0-LLM Living Doc works
      const docsList = await requestJson(srv.baseUrl, 'GET', `/api/v3/spaces/${spaceId}/docs`);
      assert.equal(docsList.status, 200);

      // $0-LLM Poll works
      const pollCreate = await requestJson(srv.baseUrl, 'POST', `/api/v3/spaces/${spaceId}/polls`, {
        body: { cardId: 'crd_stock', question: 'Dinner?', options: ['Tacos', 'Pasta'] },
      });
      assert.equal(pollCreate.status, 201);

      // $0-LLM Home Pin works
      const pinCreate = await requestJson(srv.baseUrl, 'POST', '/api/v3/home/pins', {
        body: { spaceId, cardId: 'crd_stock' },
      });
      assert.equal(pinCreate.status, 201);
    } finally {
      await srv.close();
    }
  });

  it('4. ephemeral-store Postgres adapter invokes atomic RPCs without SUM(ai_usage_ledger)', async () => {
    const queries = [];
    const mockPool = {
      async query(sql, params) {
        queries.push({ sql, params });
        if (sql.includes('consume_rate_limit_token')) {
          return {
            rows: [
              {
                allowed: true,
                remaining_tokens: 19,
                retry_after_seconds: 0,
                daily_spend_microcents: 42,
                budget_exceeded: false,
              },
            ],
          };
        }
        if (sql.includes('increment_daily_ai_spend')) {
          return { rows: [{ microcents: 57 }] };
        }
        if (sql.includes('user_daily_ai_spend')) {
          return { rows: [{ microcents: 57 }] };
        }
        return { rows: [] };
      },
    };

    const pgStore = createEphemeralStore({ pool: mockPool });
    assert.equal(pgStore.adapter, 'postgres');

    const tokenRes = await pgStore.consumeToken({
      bucketKey: 'nebula:usr_john',
      capacity: 20,
      refillPerSec: 20 / 60,
      userId: 'usr_john',
      dailyBudgetMicrocents: 1000,
    });
    assert.equal(tokenRes.allowed, true);
    assert.equal(tokenRes.dailySpendMicrocents, 42);

    const incRes = await pgStore.incrementDailySpend({ userId: 'usr_john', deltaMicrocents: 15 });
    assert.equal(incRes.microcents, 57);

    const spend = await pgStore.getDailySpend({ userId: 'usr_john' });
    assert.equal(spend, 57);

    await pgStore.setTurnCancelFlag({ turnId: 'turn_123', ttlSeconds: 120 });
    assert.ok(queries.every((q) => !q.sql.includes('ai_usage_ledger')));
  });

  it('5. POST /api/v3/telemetry/events ingests allow-listed §7.5.D batches and rejects unknown/PII keys', async () => {
    const recorded = [];
    const srv = await startTestServer({
      telemetrySink: async (rows) => {
        recorded.push(...rows);
      },
      env: { ENABLE_PRODUCT_TELEMETRY: 'true' },
    });

    try {
      // Valid allow-listed batch
      const okRes = await requestJson(srv.baseUrl, 'POST', '/api/v3/telemetry/events', {
        body: {
          events: [
            {
              event_name: 'prompt_submitted',
              space_id: 'spc_123',
              props_json: { source: 'home_hero', latencyMs: 120 },
            },
            {
              event_name: 'first_record_added',
              space_id: 'spc_123',
              props_json: { cardId: 'card_1', entityCount: 2 },
            },
          ],
        },
      });
      assert.equal(okRes.status, 202);
      assert.equal(okRes.data.accepted, 2);
      assert.equal(recorded.length, 2);
      assert.equal(recorded[0].event_name, 'prompt_submitted');
      const expectedTenantId = `ten_${normalizeUserUuid('usr_john').replace(/-/g, '').slice(0, 16)}`;
      assert.equal(recorded[0].tenant_id, expectedTenantId);

      // Unknown event name rejected
      const badEvent = await requestJson(srv.baseUrl, 'POST', '/api/v3/telemetry/events', {
        body: {
          events: [{ event_name: 'arbitrary_custom_event', props_json: {} }],
        },
      });
      assert.equal(badEvent.status, 400);
      assert.equal(badEvent.data.error, 'INVALID_TELEMETRY_EVENT');

      // PII / record-value keys rejected
      for (const piiKey of ['email', 'prompt', 'recordData', 'content', 'phone']) {
        const badProps = await requestJson(srv.baseUrl, 'POST', '/api/v3/telemetry/events', {
          body: {
            events: [
              {
                event_name: 'prompt_submitted',
                props_json: { [piiKey]: 'sensitive-value' },
              },
            ],
          },
        });
        assert.equal(badProps.status, 400, `expected 400 for PII key ${piiKey}`);
        assert.equal(badProps.data.error, 'INVALID_TELEMETRY_PROPS');
      }
    } finally {
      await srv.close();
    }

    // Feature flag ENABLE_PRODUCT_TELEMETRY=false short-circuits cleanly
    const disabledSrv = await startTestServer({
      env: { ENABLE_PRODUCT_TELEMETRY: 'false' },
    });
    try {
      const res = await requestJson(disabledSrv.baseUrl, 'POST', '/api/v3/telemetry/events', {
        body: { events: [{ event_name: 'prompt_submitted', props_json: {} }] },
      });
      assert.equal(res.status, 202);
      assert.equal(res.data.accepted, 0);
      assert.equal(res.data.disabled, true);
    } finally {
      await disabledSrv.close();
    }
  });

  it('6. migration 202612010001 revokes PUBLIC/anon/authenticated EXECUTE on SECURITY DEFINER RPCs', async () => {
    const migrationPath = path.resolve(
      process.cwd(),
      'supabase/migrations/202612010001_v41_rate_limits.sql'
    );
    const sql = await fs.readFile(migrationPath, 'utf8');
    assert.match(sql, /REVOKE EXECUTE ON FUNCTION public\.consume_rate_limit_token\([^)]+\) FROM PUBLIC/i);
    assert.match(sql, /REVOKE EXECUTE ON FUNCTION public\.increment_daily_ai_spend\([^)]+\) FROM PUBLIC/i);
    assert.match(sql, /FROM anon/i);
    assert.match(sql, /FROM authenticated/i);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.consume_rate_limit_token\([^)]+\) TO service_role/i);
  });

  it('7. $0-LLM /nebula/decisions succeeds at 200 when budget is exhausted while create_space decision returns 429', async () => {
    const ephemeralStore = createEphemeralStore();
    await ephemeralStore.incrementDailySpend({ userId: 'usr_john', deltaMicrocents: 100 });
    const store = createV3SpaceStore();
    const srv = await startTestServer({
      store,
      ephemeralStore,
      env: { DAILY_AI_BUDGET_MICROCENTS: '100' },
    });

    try {
      const thread = await store.createThread({ id: 'usr_john', name: 'John' }, { spaceId: 'spc_grocery_01' });
      const turnRes = await store.appendTurn({ id: 'usr_john', name: 'John' }, thread.id, {
        role: 'assistant',
        content: 'Confirm actions',
        blocks: [
          {
            type: 'action_card',
            toolUseId: 'tu_poll_1',
            actionKind: 'create_poll',
            status: 'pending',
            payload: { spaceId: 'spc_grocery_01', cardId: 'crd_stock', question: 'Best day?', options: ['Mon', 'Tue'] },
          },
          {
            type: 'action_card',
            toolUseId: 'tu_build_1',
            actionKind: 'create_space',
            status: 'pending',
            payload: { prompt: 'Build a CRM' },
          },
        ],
      });
      const msg = turnRes.message;

      const pollDecision = await requestJson(srv.baseUrl, 'POST', '/api/v3/nebula/decisions', {
        body: { threadId: thread.id, messageId: msg.id, toolUseId: 'tu_poll_1', outcome: 'confirmed' },
      });
      assert.equal(pollDecision.status, 200);

      const buildDecision = await requestJson(srv.baseUrl, 'POST', '/api/v3/nebula/decisions', {
        body: { threadId: thread.id, messageId: msg.id, toolUseId: 'tu_build_1', outcome: 'confirmed' },
      });
      assert.equal(buildDecision.status, 429);
      assert.equal(buildDecision.data.error, 'DAILY_AI_BUDGET_EXCEEDED');
    } finally {
      await srv.close();
    }
  });

  it('8. Postgres insertProductEvents batches multiple rows in a single INSERT with ten_<16-hex> tenant_id', async () => {
    const queries = [];
    const mockPool = {
      async query(sql, params) {
        queries.push({ sql, params });
        return { rows: [] };
      },
    };
    const pgEphemeral = createEphemeralStore({ pool: mockPool });
    const srv = await startTestServer({
      ephemeralStore: pgEphemeral,
      env: { ENABLE_PRODUCT_TELEMETRY: 'true' },
    });

    try {
      const res = await requestJson(srv.baseUrl, 'POST', '/api/v3/telemetry/events', {
        body: {
          events: [
            { event_name: 'record_saved', space_id: 'spc_1', props_json: { cardId: 'crd_1' } },
            { event_name: 'doc_saved', space_id: 'spc_1', props_json: { cardId: 'crd_2' } },
            { event_name: 'poll_voted', space_id: 'spc_1', props_json: { cardId: 'crd_3' } },
            { event_name: 'widget_action_run', space_id: 'spc_1', props_json: { actionKind: 'log' } },
          ],
        },
      });
      assert.equal(res.status, 202);
      assert.equal(res.data.accepted, 4);
      assert.equal(queries.length, 1, 'expected a single multi-row INSERT query');
      assert.match(queries[0].sql, /INSERT INTO public\.product_events/i);
      const expectedTenantId = `ten_${normalizeUserUuid('usr_john').replace(/-/g, '').slice(0, 16)}`;
      assert.equal(queries[0].params[0], expectedTenantId);
      assert.equal(queries[0].params.length, 20);
    } finally {
      await srv.close();
    }
  });
});
