import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import { createV3SpaceStore, V3StoreError } from '../modules/v3/store.js';
import { createV3Router } from '../modules/v3/router.js';
import { createEphemeralStore } from '../modules/v3/ephemeral-store.js';
import { runNebulaTurn } from '../modules/v3/nebula-orchestrator.js';
import { dispatchSubAgentJob, abortRunningJob, recordSubAgentLlmUsage } from '../modules/v3/subagent-runtime.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..', '..');

function startTestServer(routerOptions) {
  const store = routerOptions?.store || createV3SpaceStore();
  const handleV3 = createV3Router({ store, ...routerOptions });
  const server = http.createServer(async (req, res) => {
    try {
      const handled = await handleV3(req, res, new URL(req.url || '/', 'http://localhost'));
      if (!handled && !res.writableEnded) {
        res.writeHead(404);
        res.end();
      }
    } catch (err) {
      if (!res.writableEnded) {
        res.writeHead(err?.status || 500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err?.code || 'INTERNAL_ERROR', message: err?.message || 'Error' }));
      }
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

async function requestJson(baseUrl, method, reqPath, { actor = 'usr_john', body = undefined } = {}) {
  const res = await fetch(`${baseUrl}${reqPath}`, {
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

describe('Space Mango V4.1 Telemetry (V41-05)', () => {
  it('1. migration 202612010002 is additive-only and defines all required columns', async () => {
    const sqlPath = path.join(repoRoot, 'supabase/migrations/202612010002_v41_telemetry_columns.sql');
    const sql = await fs.readFile(sqlPath, 'utf8');
    const sqlWithoutComments = sql.replace(/--.*$/gm, '');

    assert.ok(!/\bDROP\s+(TABLE|COLUMN|POLICY|INDEX)\b/i.test(sqlWithoutComments), 'Migration must be additive-only');
    for (const col of [
      'ALTER COLUMN space_id DROP NOT NULL',
      'ai_usage_ledger_ttft_created_idx',
      'ttft_ms int',
      'total_ms int',
      'tokens_in int',
      'tokens_out int',
      'model_used text',
      'fallback_count int DEFAULT 0',
      'started_at timestamptz',
      'ready_at timestamptz',
      'repair_count int DEFAULT 0',
    ]) {
      assert.ok(sql.includes(col), `Migration missing column definition: ${col}`);
    }
  });

  it('2. runNebulaTurn instruments ttftMs, totalMs, tokensIn, tokensOut, modelUsed, fallbackCount and calls store.recordAiUsage', async () => {
    const baseStore = createV3SpaceStore();
    const recordedUsage = [];
    const instrumentedStore = {
      ...baseStore,
      async recordAiUsage(actor, entry) {
        recordedUsage.push({ actor, entry });
      },
    };

    const result = await runNebulaTurn({
      store: instrumentedStore,
      actor: 'usr_john',
      content: 'Track my daily water intake',
      clientId: 'cli_tel_001',
    });

    assert.equal(typeof result.ttftMs, 'number');
    assert.ok(result.ttftMs >= 0);
    assert.equal(typeof result.totalMs, 'number');
    assert.ok(result.totalMs >= result.ttftMs);
    assert.equal(typeof result.tokensIn, 'number');
    assert.equal(typeof result.tokensOut, 'number');
    assert.ok(typeof result.modelUsed === 'string' && result.modelUsed.length > 0);
    assert.equal(typeof result.fallbackCount, 'number');

    assert.equal(recordedUsage.length, 1);
    assert.equal(recordedUsage[0].entry.ttftMs, result.ttftMs);
    assert.equal(recordedUsage[0].entry.totalMs, result.totalMs);
    assert.equal(recordedUsage[0].entry.tokensIn, result.tokensIn);
    assert.equal(recordedUsage[0].entry.tokensOut, result.tokensOut);
    assert.equal(recordedUsage[0].entry.modelUsed, result.modelUsed);
    assert.equal(recordedUsage[0].entry.fallbackCount, result.fallbackCount);

    // Deduplicated retry still returns numeric telemetry fields
    const replay = await runNebulaTurn({
      store: instrumentedStore,
      actor: 'usr_john',
      threadId: result.threadId,
      content: 'Track my daily water intake',
      clientId: 'cli_tel_001',
    });
    assert.equal(replay.deduplicated, true);
    assert.equal(typeof replay.ttftMs, 'number');
    assert.equal(typeof replay.totalMs, 'number');
    assert.equal(typeof replay.modelUsed, 'string');
  });

  it('3. dispatchSubAgentJob instruments startedAt, readyAt, and repairCount across job lifecycle transitions', async () => {
    const baseStore = createV3SpaceStore();
    const createCalls = [];
    const updateCalls = [];

    const spyStore = {
      ...baseStore,
      async createSubAgentJob(actor, opts) {
        createCalls.push(opts);
        return baseStore.createSubAgentJob(actor, opts);
      },
      async updateSubAgentJob(actor, taskId, updates) {
        updateCalls.push({ taskId, updates });
        return baseStore.updateSubAgentJob(actor, taskId, updates);
      },
    };

    const job = await dispatchSubAgentJob(spyStore, 'usr_john', {
      kind: 'builder_subagent',
      payload: { prompt: 'Simple habit tracker', name: 'Habits' },
    });

    assert.equal(createCalls.length, 1);
    assert.ok(typeof createCalls[0].startedAt === 'string' && !Number.isNaN(Date.parse(createCalls[0].startedAt)));
    assert.equal(createCalls[0].repairCount, 0);

    // Wait for background synthesis to complete
    for (let i = 0; i < 60; i++) {
      if (updateCalls.some((c) => c.updates.status === 'completed' || c.updates.status === 'failed')) {
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }

    const synthesizingUpdate = updateCalls.find((c) => c.updates.progressStage === 'synthesizing');
    assert.ok(synthesizingUpdate, 'Expected synthesizing transition update');
    assert.ok(typeof synthesizingUpdate.updates.startedAt === 'string');
    assert.equal(typeof synthesizingUpdate.updates.repairCount, 'number');

    const terminalUpdate = updateCalls.find((c) => c.updates.status === 'completed');
    assert.ok(terminalUpdate, `Expected completed transition for job ${job.id}`);
    assert.ok(typeof terminalUpdate.updates.startedAt === 'string');
    assert.ok(typeof terminalUpdate.updates.readyAt === 'string' && !Number.isNaN(Date.parse(terminalUpdate.updates.readyAt)));
    assert.equal(typeof terminalUpdate.updates.repairCount, 'number');
  });

  it('4. POST /api/v3/telemetry/vitals validates allow-listed LCP/INP/CLS payloads and rejects PII/unknown keys', async () => {
    const ephemeralStore = createEphemeralStore();
    const srv = await startTestServer({ ephemeralStore });

    try {
      const okSingle = await requestJson(srv.baseUrl, 'POST', '/api/v3/telemetry/vitals', {
        body: {
          metric: 'LCP',
          value: 1420,
          rating: 'good',
          route: '/desk',
          navigationType: 'navigate',
        },
      });
      assert.equal(okSingle.status, 202);
      assert.equal(okSingle.data.accepted, 1);

      const okBatch = await requestJson(srv.baseUrl, 'POST', '/api/v3/telemetry/vitals', {
        body: {
          vitals: [
            { metric: 'INP', value: 84, rating: 'good', route: '/s/space' },
            { metric: 'CLS', value: 0.032, rating: 'good', route: '/desk' },
          ],
        },
      });
      assert.equal(okBatch.status, 202);
      assert.equal(okBatch.data.accepted, 2);

      const stored = ephemeralStore.getProductEvents();
      assert.equal(stored.length, 3);
      assert.equal(stored[0].event_name, 'web_vital');
      assert.equal(stored[0].props_json.metric, 'LCP');

      // Reject unknown metric
      const badMetric = await requestJson(srv.baseUrl, 'POST', '/api/v3/telemetry/vitals', {
        body: { metric: 'FCP', value: 500 },
      });
      assert.equal(badMetric.status, 400);

      // Reject PII key
      const badPiiKey = await requestJson(srv.baseUrl, 'POST', '/api/v3/telemetry/vitals', {
        body: { metric: 'LCP', value: 1100, email: 'user@example.com' },
      });
      assert.equal(badPiiKey.status, 400);

      // Reject unsafe route with query string / email
      const badRoute = await requestJson(srv.baseUrl, 'POST', '/api/v3/telemetry/vitals', {
        body: { metric: 'CLS', value: 0.01, route: '/desk?token=secret' },
      });
      assert.equal(badRoute.status, 400);

      // Reject negative value
      const badValue = await requestJson(srv.baseUrl, 'POST', '/api/v3/telemetry/vitals', {
        body: { metric: 'INP', value: -5 },
      });
      assert.equal(badValue.status, 400);
    } finally {
      await srv.close();
    }
  });

  it('5. POST /api/v3/telemetry/vitals is auth-guarded when resolveActor rejects unauthenticated requests', async () => {
    const srv = await startTestServer({
      resolveActor: () => {
        throw new V3StoreError(401, 'UNAUTHORIZED', 'Authentication required.');
      },
    });

    try {
      const res = await requestJson(srv.baseUrl, 'POST', '/api/v3/telemetry/vitals', {
        actor: '',
        body: { metric: 'LCP', value: 1200 },
      });
      assert.equal(res.status, 401);
    } finally {
      await srv.close();
    }
  });

  it('6. vitals.ts samples at 10%, strips PII from routes, and reports via navigator.sendBeacon', async () => {
    const vitalsTsPath = path.join(repoRoot, 'apps/space-mango-web/src/lib/vitals.ts');
    const source = await fs.readFile(vitalsTsPath, 'utf8');
    const jsCode = stripTypeScriptTypes(source, { mode: 'strip' });
    const dataUrl = `data:text/javascript;base64,${Buffer.from(jsCode, 'utf8').toString('base64')}`;
    const vitalsMod = await import(dataUrl);

    assert.equal(vitalsMod.WEB_VITALS_SAMPLE_RATE, 0.1);
    assert.equal(vitalsMod.shouldSampleVitals(() => 0.05), true);
    assert.equal(vitalsMod.shouldSampleVitals(() => 0.15), false);

    assert.equal(vitalsMod.sanitizeVitalRoute('/desk?email=a@b.com#hash'), '/desk');
    assert.equal(vitalsMod.sanitizeVitalRoute('/users/john@example.com/desk'), '/users/:redacted/desk');

    const payload = vitalsMod.buildVitalPayload('LCP', 1850.4, '/desk?secret=1');
    assert.deepEqual(payload, {
      metric: 'LCP',
      value: 1850,
      rating: 'good',
      route: '/desk',
    });

    // Verify navigator.sendBeacon path
    const beacons = [];
    const origNavigator = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        sendBeacon(url, blob) {
          beacons.push({ url, blob });
          return true;
        },
      },
    });
    try {
      const sent = vitalsMod.sendVitalsBeacon([payload]);
      assert.equal(sent, true);
      assert.equal(beacons.length, 1);
      assert.equal(beacons[0].url, '/api/v3/telemetry/vitals');
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: origNavigator,
      });
    }
  });

  it('7. Postgres telemetryPool executes INSERT INTO ai_usage_ledger (Day-0 space_id=null) and UPDATE v3_subagent_jobs', async () => {
    const queries = [];
    const mockPool = {
      async query(sql, params) {
        queries.push({ sql, params });
        return { rows: [] };
      },
    };

    const store = createV3SpaceStore();
    await runNebulaTurn({
      store,
      actor: 'usr_john',
      content: 'Plan my weekly meals',
      activeSpaceId: null,
      telemetryPool: mockPool,
    });

    const tenantInsert = queries.find((q) => q.sql.includes('INSERT INTO public.tenants'));
    assert.ok(tenantInsert, 'Expected tenant upsert before ai_usage_ledger insert');
    assert.match(tenantInsert.params[0], /^ten_[0-9a-f]{16}$/);

    const ledgerInsert = queries.find((q) => q.sql.includes('INSERT INTO public.ai_usage_ledger'));
    assert.ok(ledgerInsert, 'Expected INSERT INTO public.ai_usage_ledger');
    assert.equal(ledgerInsert.params[1], null, 'Day-0 turn must insert space_id = null cleanly');
    assert.equal(typeof ledgerInsert.params[8], 'number', 'ttft_ms must be numeric');
    assert.equal(typeof ledgerInsert.params[9], 'number', 'total_ms must be numeric');
    assert.equal(typeof ledgerInsert.params[10], 'number', 'tokens_in must be numeric');
    assert.equal(typeof ledgerInsert.params[11], 'number', 'tokens_out must be numeric');
    assert.ok(typeof ledgerInsert.params[12] === 'string' && ledgerInsert.params[12].length > 0, 'model_used must be non-empty');
    assert.equal(typeof ledgerInsert.params[13], 'number', 'fallback_count must be numeric');

    const jobQueries = [];
    const jobPool = {
      async query(sql, params) {
        jobQueries.push({ sql, params });
        return { rows: [] };
      },
    };
    const job = await dispatchSubAgentJob(store, 'usr_john', {
      kind: 'builder_subagent',
      payload: { prompt: 'Meal planner', name: 'Meals' },
      telemetryPool: jobPool,
    });
    for (let i = 0; i < 60; i++) {
      if (jobQueries.some((q) => q.sql.includes('UPDATE public.v3_subagent_jobs') && q.params[2] !== null)) {
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    const jobReadyUpdate = jobQueries.find(
      (q) => q.sql.includes('UPDATE public.v3_subagent_jobs') && q.params[0] === job.id && q.params[2] !== null
    );
    assert.ok(jobReadyUpdate, 'Expected UPDATE public.v3_subagent_jobs with non-null ready_at on completion');
    assert.ok(typeof jobReadyUpdate.params[1] === 'string', 'started_at must be set');
    assert.equal(typeof jobReadyUpdate.params[3], 'number', 'repair_count must be numeric');
  });

  it('8. cancelled and failed sub-agent jobs keep readyAt === null', async () => {
    const baseStore = createV3SpaceStore();
    const updateCalls = [];
    const spyStore = {
      ...baseStore,
      async updateSubAgentJob(actor, taskId, updates) {
        updateCalls.push({ taskId, updates });
        return baseStore.updateSubAgentJob(actor, taskId, updates);
      },
    };

    // Cancelled job
    const cancelledJob = await dispatchSubAgentJob(spyStore, 'usr_john', {
      kind: 'builder_subagent',
      payload: { prompt: 'Slow build to cancel', name: 'CancelTest' },
    });
    abortRunningJob(cancelledJob.id);
    for (let i = 0; i < 40; i++) {
      if (updateCalls.some((c) => c.taskId === cancelledJob.id && c.updates.status === 'cancelled')) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const cancelledUpdate = updateCalls.find(
      (c) => c.taskId === cancelledJob.id && c.updates.status === 'cancelled'
    );
    assert.ok(cancelledUpdate, 'Expected cancelled update');
    assert.equal(cancelledUpdate.updates.readyAt, null, 'Cancelled job must keep readyAt === null');

    // Failed job (diff against non-existent space throws)
    const failedJob = await dispatchSubAgentJob(spyStore, 'usr_john', {
      kind: 'builder_subagent',
      spaceId: 'spc_does_not_exist',
      payload: { action: 'diff', prompt: 'Add field' },
    });
    for (let i = 0; i < 40; i++) {
      if (updateCalls.some((c) => c.taskId === failedJob.id && c.updates.status === 'failed')) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const failedUpdate = updateCalls.find(
      (c) => c.taskId === failedJob.id && c.updates.status === 'failed'
    );
    assert.ok(failedUpdate, 'Expected failed update');
    assert.equal(failedUpdate.updates.readyAt, null, 'Failed job must keep readyAt === null');
  });

  it('9. sub-agent _llmMeta.usage { promptTokens: 320, completionTokens: 180 } writes 320 and 180 to ai_usage_ledger', async () => {
    const queries = [];
    const mockPool = {
      async query(sql, params) {
        queries.push({ sql, params });
        return { rows: [] };
      },
    };

    const ok = await recordSubAgentLlmUsage(mockPool, 'usr_john', {
      spaceId: 'spc_test_01',
      purpose: 'builder_space',
      meta: {
        modelUsed: 'nvidia/nemotron-3.5-super-vl:free',
        fallbackCount: 1,
        latencyMs: 1450,
        usage: { promptTokens: 320, completionTokens: 180 },
      },
      elapsedMs: 1500,
    });

    assert.equal(ok, true);
    const ledgerInsert = queries.find((q) => q.sql.includes('INSERT INTO public.ai_usage_ledger'));
    assert.ok(ledgerInsert, 'Expected INSERT INTO public.ai_usage_ledger');
    assert.equal(ledgerInsert.params[5], 320, 'prompt_tokens must be 320');
    assert.equal(ledgerInsert.params[6], 180, 'completion_tokens must be 180');
    assert.equal(ledgerInsert.params[10], 320, 'tokens_in must be 320');
    assert.equal(ledgerInsert.params[11], 180, 'tokens_out must be 180');
    assert.equal(ledgerInsert.params[12], 'nvidia/nemotron-3.5-super-vl:free');
    assert.equal(ledgerInsert.params[13], 1);
  });
});
