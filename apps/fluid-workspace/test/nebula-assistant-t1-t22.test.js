import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createV3SpaceStore } from '../modules/v3/store.js';
import { createV3Router } from '../modules/v3/router.js';
import { createNebulaCoreStore } from '../modules/nebula-core/store.js';
import { executeClaimedNebulaJob } from '../modules/nebula-core/worker-loop.js';
import { createPersonalNebulaCoordinator } from '../modules/nebula-core/coordinator.js';
import { runNebulaLlmTurn } from '../modules/v3/nebula-llm.js';
import {
  CONNECTOR_CONTRACT_V1,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_NEMOTRON_BACKUP_MODEL,
  MODEL_PRICING_TABLE,
  callNebulaModelWithBackup,
  computeUsageCost,
  estimateWorkerCapacity,
} from '../modules/nebula-core/contracts.js';

async function startTestServer({ env = {} } = {}) {
  const spaceStore = createV3SpaceStore({ seedSamples: true });
  const nebulaCoreStore = createNebulaCoreStore({ pool: null });
  const router = createV3Router({
    store: spaceStore,
    nebulaCoreStore,
    env: { ...process.env, NEBULA_V5_ENABLED: '1', ...env },
  });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const handled = await router(req, res, url);
    if (!handled && !res.writableEnded) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'NOT_FOUND' }));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    spaceStore,
    nebulaCoreStore,
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function reqJson(baseUrl, method, path, { actor = 'usr_john', body = undefined, expect = null } = {}) {
  const headers = { 'x-space-mango-actor': actor };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (expect !== null) {
    const allowed = Array.isArray(expect) ? expect : [expect];
    assert.ok(allowed.includes(res.status), `${method} ${path} expected ${allowed.join('/')} got ${res.status}: ${JSON.stringify(json)}`);
  }
  return { status: res.status, json };
}

test('T2/T5: Idempotent clientRequestKey, 409 payload mismatch, and afterSeq cursor reconnect', async () => {
  const srv = await startTestServer();
  try {
    const first = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: { clientRequestKey: 'req_key_1', promptText: 'What needs attention today?' },
      expect: 200,
    });
    assert.equal(first.json.deduplicated, false);
    assert.equal(first.json.request.status, 'completed');
    assert.ok(first.json.request.result.citations.length >= 2);

    // Same actor + same key + identical payload -> deduplicated replay
    const replay = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: { clientRequestKey: 'req_key_1', promptText: 'What needs attention today?' },
      expect: 200,
    });
    assert.equal(replay.json.deduplicated, true);
    assert.equal(replay.json.request.id, first.json.request.id);

    // Same actor + same key + different payload -> 409 IDEMPOTENCY_CONFLICT
    const conflict = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: { clientRequestKey: 'req_key_1', promptText: 'Build a completely different travel tracker' },
      expect: 409,
    });
    assert.equal(conflict.json.error, 'IDEMPOTENCY_PAYLOAD_MISMATCH');

    // Cursor reconnect with afterSeq returns only strictly newer events
    const snapAll = await reqJson(srv.baseUrl, 'GET', `/api/v3/nebula/requests/${first.json.request.id}?afterSeq=0`, { expect: 200 });
    assert.ok(snapAll.json.events.length >= 2);
    const snapTail = await reqJson(srv.baseUrl, 'GET', `/api/v3/nebula/requests/${first.json.request.id}?afterSeq=1`, { expect: 200 });
    assert.ok(snapTail.json.events.every((e) => e.seq > 1));
  } finally {
    await srv.close();
  }
});

test('T6/T9/T12/T13: Reuse existing Space before build, add record directly, and durable build with preview checkpoint', async () => {
  const srv = await startTestServer();
  try {
    // Seeded "Grocery Store Ops" already exists -> asking to create a grocery tracker suggests reuse first!
    const reuseRes = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: { clientRequestKey: 'reuse_1', promptText: 'Build a grocery tracker' },
      expect: 200,
    });
    assert.ok(reuseRes.json.request.result.reusedSpaceId, 'Should propose reusing existing Grocery Space');

    // Direct safe record operation on existing Space
    const addRes = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: {
        clientRequestKey: 'op_add_1',
        spaceId: reuseRes.json.request.result.reusedSpaceId,
        promptText: 'Add Organic Honey to Grocery',
      },
      expect: 200,
    });
    assert.equal(addRes.json.request.status, 'completed');
    assert.ok(addRes.json.request.result.record?.id);

    // Durable build for a brand new missing tracker -> 202 queued -> worker claims & emits preview checkpoint -> commits Space
    const buildReq = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: {
        clientRequestKey: 'build_pet_1',
        promptText: 'Build a brand new pet care vaccine tracker with appointments and vet notes',
      },
      expect: 202,
    });
    assert.equal(buildReq.json.request.status, 'queued');
    assert.equal(buildReq.json.job.kind, 'build_space');

    // Separately runnable worker claims job and runs it
    const claimed = await srv.nebulaCoreStore.claimNextJob({ workerId: 'worker_test_1', lanes: ['build'] });
    assert.equal(claimed.id, buildReq.json.job.id);
    assert.equal(claimed.leaseGeneration, 1);

    await executeClaimedNebulaJob({
      job: claimed,
      spaceStore: srv.spaceStore,
      nebulaStore: srv.nebulaCoreStore,
    });

    const snap = await reqJson(srv.baseUrl, 'GET', `/api/v3/nebula/requests/${buildReq.json.request.id}`, { expect: 200 });
    assert.equal(snap.json.request.status, 'completed');
    assert.ok(snap.json.request.result.spaceId);
    assert.ok(
      snap.json.events.some((e) => e.eventType === 'preview.checkpoint' && e.stage === 'preview_ready'),
      'Build job must emit progressive preview.checkpoint event before commit',
    );
  } finally {
    await srv.close();
  }
});

test('T12/T16/T17: Stale lease-generation fencing, explicit cancel before commit, and concurrent upgrade 409 preserving records', async () => {
  const srv = await startTestServer();
  try {
    // 1. Stale lease fencing test: worker A claims (gen 1), lease expires, worker B reclaims (gen 2) -> worker A rejected!
    const buildA = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: { clientRequestKey: 'lease_fence_1', promptText: 'Create a brand new home maintenance log tracker' },
      expect: 202,
    });
    const workerA = await srv.nebulaCoreStore.claimNextJob({ workerId: 'worker_A', lanes: ['build'], leaseMs: -1000 });
    assert.equal(workerA.leaseGeneration, 1);

    // Since workerA lease expired immediately, workerB can reclaim it at generation 2
    const workerB = await srv.nebulaCoreStore.claimNextJob({ workerId: 'worker_B', lanes: ['build'], leaseMs: 60_000 });
    assert.equal(workerB.id, workerA.id);
    assert.equal(workerB.leaseGeneration, 2);

    // Stale worker A attempts to save checkpoint / complete -> MUST throw STALE_LEASE_GENERATION
    await assert.rejects(
      () => srv.nebulaCoreStore.saveJobCheckpoint({ jobId: workerA.id, leaseGeneration: 1, stage: 'planning', checkpoint: {} }),
      (err) => err?.code === 'STALE_LEASE_GENERATION',
    );

    // Fresh worker B succeeds cleanly
    await executeClaimedNebulaJob({ job: workerB, spaceStore: srv.spaceStore, nebulaStore: srv.nebulaCoreStore });
    const builtSnap = await reqJson(srv.baseUrl, 'GET', `/api/v3/nebula/requests/${buildA.json.request.id}`, { expect: 200 });
    const spaceId = builtSnap.json.request.result.spaceId;
    const rev1 = builtSnap.json.request.result.revisionId;
    assert.ok(spaceId && rev1);

    // Add a user record to verify records are preserved across upgrades & failed concurrent upgrades
    const detailBefore = await srv.spaceStore.getSpaceDetail({ id: 'usr_john', name: 'John' }, spaceId);
    const entityId = Object.keys(detailBefore.document.entities)[0];
    const firstField = Object.keys(detailBefore.document.entities[entityId].fields)[0];
    const savedRec = await srv.spaceStore.createRecord({ id: 'usr_john', name: 'John' }, spaceId, entityId, {
      [firstField]: 'Replace HVAC Filter',
    });
    assert.ok(savedRec.record?.id);

    // 2. Concurrent upgrade conflict test: queue two upgrades against rev1
    const upg1 = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: {
        clientRequestKey: 'upg_1',
        spaceId,
        expectedBaseRevisionId: rev1,
        promptText: 'Add a column called Estimated Cost to this space',
      },
      expect: 202,
    });
    const upg2 = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: {
        clientRequestKey: 'upg_2',
        spaceId,
        expectedBaseRevisionId: rev1,
        promptText: 'Add a timer to this space',
      },
      expect: 202,
    });

    // Worker executes upgrade 1 -> commits rev2
    const j1 = await srv.nebulaCoreStore.claimNextJob({ workerId: 'w1', lanes: ['build'] });
    await executeClaimedNebulaJob({ job: j1, spaceStore: srv.spaceStore, nebulaStore: srv.nebulaCoreStore });
    const s1 = await reqJson(srv.baseUrl, 'GET', `/api/v3/nebula/requests/${upg1.json.request.id}`, { expect: 200 });
    assert.equal(s1.json.request.status, 'completed');
    assert.notEqual(s1.json.request.result.committedRevisionId, rev1);

    // Worker executes upgrade 2 -> MUST conflict cleanly because base revision moved to rev2!
    const j2 = await srv.nebulaCoreStore.claimNextJob({ workerId: 'w2', lanes: ['build'] });
    const res2 = await executeClaimedNebulaJob({ job: j2, spaceStore: srv.spaceStore, nebulaStore: srv.nebulaCoreStore });
    assert.equal(res2.conflict, true);
    const s2 = await reqJson(srv.baseUrl, 'GET', `/api/v3/nebula/requests/${upg2.json.request.id}`, { expect: 200 });
    assert.equal(s2.json.request.status, 'conflict');

    // Verify last committed revision AND user record are 100% preserved
    const detailAfter = await srv.spaceStore.getSpaceDetail({ id: 'usr_john', name: 'John' }, spaceId);
    assert.equal(detailAfter.space.publishedRevisionId, s1.json.request.result.committedRevisionId);
    assert.ok(
      (detailAfter.recordsByEntity[entityId] || []).some((r) => r.id === savedRec.record.id),
      'Saved user record must remain intact after upgrade and concurrent conflict',
    );

    // 3. Explicit cancellation before commit prevents Space publication
    const cancelBuild = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: { clientRequestKey: 'cancel_build_1', promptText: 'Create a brand new book club tracker' },
      expect: 202,
    });
    const jc = await srv.nebulaCoreStore.claimNextJob({ workerId: 'w3', lanes: ['build'] });
    await reqJson(srv.baseUrl, 'POST', `/api/v3/nebula/requests/${cancelBuild.json.request.id}/cancel`, { expect: 200 });
    await assert.rejects(
      () => executeClaimedNebulaJob({ job: jc, spaceStore: srv.spaceStore, nebulaStore: srv.nebulaCoreStore }),
      (err) => err?.code === 'REQUEST_CANCELLED',
    );
  } finally {
    await srv.close();
  }
});

test('T4/T8/T11: Dual-grant enforcement, instant revocation cleanup preserving user preference, and Space close/reopen retaining records', async () => {
  const srv = await startTestServer();
  try {
    // Seeded Grocery Space is owned by usr_john and shared with usr_ravi (member)
    const johnSpaces = srv.spaceStore.listSpaces({ id: 'usr_john', name: 'John' });
    const grocery = johnSpaces.find((s) => /grocery/i.test(s.name));
    assert.ok(grocery);

    // Before dual-grant is enabled, Ravi's assistant MUST NOT read Grocery Space
    const raviBefore = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      actor: 'usr_ravi',
      body: { clientRequestKey: 'ravi_brief_1', promptText: 'What needs attention?' },
      expect: 200,
    });
    assert.equal(raviBefore.json.request.result.citations.length, 0);
    assert.equal(raviBefore.json.request.result.excludedSpacesCount, 1);

    // Owner enables share only (recipient assistant still disabled) -> STILL blocked!
    await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/grants', {
      actor: 'usr_john',
      body: { spaceId: grocery.spaceId, recipientUserId: 'usr_ravi', ownerShareEnabled: true, recipientAssistantEnabled: false },
      expect: 200,
    });
    const raviHalf = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      actor: 'usr_ravi',
      body: { clientRequestKey: 'ravi_brief_2', promptText: 'What needs attention?' },
      expect: 200,
    });
    assert.equal(raviHalf.json.request.result.citations.length, 0);

    // Recipient enables assistant-use grant -> BOTH grants active -> Ravi's assistant can read!
    await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/grants', {
      actor: 'usr_ravi',
      body: { spaceId: grocery.spaceId, recipientUserId: 'usr_ravi', recipientAssistantEnabled: true },
      expect: 200,
    });
    const raviBoth = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      actor: 'usr_ravi',
      body: { clientRequestKey: 'ravi_brief_3', promptText: 'What needs attention?' },
      expect: 200,
    });
    assert.equal(raviBoth.json.request.result.citations.length, 1);

    // Save both a shared-Space derived memory AND a user-owned preference for Ravi
    await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/context', {
      actor: 'usr_ravi',
      body: {
        sourceSpaceId: grocery.spaceId,
        ownershipKind: 'space_derived',
        summaryText: 'Mango stock is low in Grocery Space',
      },
      expect: 201,
    });
    await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/context', {
      actor: 'usr_ravi',
      body: {
        ownershipKind: 'user_preference',
        summaryText: 'Prefer concise morning briefings at 8 AM',
      },
      expect: 201,
    });

    // Enable a routine for Ravi pointing at the shared Space
    const rtCreate = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/routines', {
      actor: 'usr_ravi',
      body: {
        spaceId: grocery.spaceId,
        name: 'Shared Grocery Digest',
        purpose: 'Morning summary of low-stock items in Grocery Space',
        scheduleCron: '0 8 * * *',
      },
      expect: 201,
    });
    assert.equal(rtCreate.json.routine.enabled, false, 'Routines must start disabled by default');
    await reqJson(srv.baseUrl, 'PATCH', `/api/v3/nebula/routines/${rtCreate.json.routine.id}`, {
      actor: 'usr_ravi',
      body: { enabled: true },
      expect: 200,
    });

    // Owner revokes Ravi's access -> instant read block, derived memory invalidated, routine paused, user preference KEPT!
    const revokeRes = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/grants/revoke', {
      actor: 'usr_john',
      body: { spaceId: grocery.spaceId, recipientUserId: 'usr_ravi' },
      expect: 200,
    });
    assert.equal(revokeRes.json.invalidatedContextCount, 1);
    assert.equal(revokeRes.json.pausedRoutinesCount, 1);

    const raviCtx = await reqJson(srv.baseUrl, 'GET', '/api/v3/nebula/context', { actor: 'usr_ravi', expect: 200 });
    assert.equal(raviCtx.json.items.length, 1);
    assert.equal(raviCtx.json.items[0].ownershipKind, 'user_preference');

    // Routine run after revocation is blocked (403)
    await reqJson(srv.baseUrl, 'POST', `/api/v3/nebula/routines/${rtCreate.json.routine.id}/run`, {
      actor: 'usr_ravi',
      body: { scheduledForUtc: '2026-12-01T08:00:00.000Z' },
      expect: 403,
    });

    // Space close & reopen by owner retains ALL saved records and personal context!
    await reqJson(srv.baseUrl, 'POST', `/api/v3/spaces/${grocery.spaceId}/close`, { actor: 'usr_john', expect: 200 });
    const afterClose = srv.spaceStore.listSpaces({ id: 'usr_john', name: 'John' });
    assert.ok(!afterClose.some((s) => s.spaceId === grocery.spaceId), 'Closed Space must be removed from active list');

    await reqJson(srv.baseUrl, 'POST', `/api/v3/spaces/${grocery.spaceId}/reopen`, { actor: 'usr_john', expect: 200 });
    const reopenedDetail = srv.spaceStore.getSpaceDetail({ id: 'usr_john', name: 'John' }, grocery.spaceId);
    assert.ok(
      (reopenedDetail.recordsByEntity.ent_inventory || []).length >= 2,
      'Reopening closed Space must retain all saved records',
    );
  } finally {
    await srv.close();
  }
});

test('T10/T18/T19/T20/T21: Confirmation binding + replay rejection, routine deduplication, connector contract, and usage/efficiency ledger', async () => {
  const srv = await startTestServer();
  try {
    // 1. T10: Consequential action requires confirmation, binds to actor & payload, rejects replay (409)
    const sendReq = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: { clientRequestKey: 'conf_1', promptText: 'Send an email to alex@example.com with the launch summary' },
      expect: 200,
    });
    assert.equal(sendReq.json.request.status, 'awaiting_confirmation');
    const confId = sendReq.json.confirmation.id;
    assert.ok(confId);

    // Wrong actor cannot approve John's confirmation (403)
    await reqJson(srv.baseUrl, 'POST', `/api/v3/nebula/confirmations/${confId}/approve`, {
      actor: 'usr_ravi',
      body: {},
      expect: 403,
    });

    // Original actor approves -> succeeds once
    const approved = await reqJson(srv.baseUrl, 'POST', `/api/v3/nebula/confirmations/${confId}/approve`, {
      actor: 'usr_john',
      body: {},
      expect: 200,
    });
    assert.equal(approved.json.approved, true);

    // Replay of same confirmation -> 409 CONFIRMATION_NOT_PENDING
    await reqJson(srv.baseUrl, 'POST', `/api/v3/nebula/confirmations/${confId}/approve`, {
      actor: 'usr_john',
      body: {},
      expect: 409,
    });

    // 2. T18/T19: Owner routine disabled by default, enabled explicitly, deduplicated by scheduledForUtc
    const rt = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/routines', {
      body: {
        name: 'Daily Focus Summary',
        purpose: 'Summarize top upcoming actions each morning',
        scheduleCron: '0 8 * * *',
      },
      expect: 201,
    });
    assert.equal(rt.json.routine.enabled, false);
    await reqJson(srv.baseUrl, 'POST', `/api/v3/nebula/routines/${rt.json.routine.id}/run`, {
      body: { scheduledForUtc: '2026-12-01T08:00:00.000Z' },
      expect: 409,
    });
    await reqJson(srv.baseUrl, 'PATCH', `/api/v3/nebula/routines/${rt.json.routine.id}`, {
      body: { enabled: true },
      expect: 200,
    });
    const run1 = await reqJson(srv.baseUrl, 'POST', `/api/v3/nebula/routines/${rt.json.routine.id}/run`, {
      body: { scheduledForUtc: '2026-12-01T08:00:00.000Z' },
      expect: 201,
    });
    assert.equal(run1.json.deduplicated, false);
    const run2 = await reqJson(srv.baseUrl, 'POST', `/api/v3/nebula/routines/${rt.json.routine.id}/run`, {
      body: { scheduledForUtc: '2026-12-01T08:00:00.000Z' },
      expect: 200,
    });
    assert.equal(run2.json.deduplicated, true);

    // 3. T20: Connector contract (Google Calendar read-first)
    const contract = await reqJson(srv.baseUrl, 'GET', '/api/v3/nebula/connectors/contract', { expect: 200 });
    assert.equal(contract.json.firstExternalExtension.id, 'google-calendar');
    assert.deepEqual(contract.json.firstExternalExtension.modes, ['read']);
    assert.equal(contract.json.credentialsInModelContext, false);

    // 4. T3/T21: Pricing table (known vs unknown), capacity sizing, and efficiency report
    const geminiPriced = computeUsageCost({ modelId: 'gemini-4-hydrogen', inputTokens: 1000, outputTokens: 500 });
    assert.equal(geminiPriced.pricingStatus, 'known');
    assert.ok(geminiPriced.costMicrocents > 0);
    const detPriced = computeUsageCost({ modelId: 'deterministic/host', inputTokens: 0, outputTokens: 0 });
    assert.equal(detPriced.pricingStatus, 'known');
    assert.equal(detPriced.costMicrocents, 0);
    const unknownModel = computeUsageCost({ modelId: 'custom/unpriced-model', inputTokens: 1000, outputTokens: 500 });
    assert.equal(unknownModel.pricingStatus, 'unknown');
    assert.equal(unknownModel.costMicrocents, 0);

    const cap = estimateWorkerCapacity({ dbMaxConnections: 10, providerMaxConcurrency: 6, interactiveReservedSlots: 2 });
    assert.ok(cap.interactiveReservedSlots >= 2 && cap.totalSlots <= 6);
    assert.ok(MODEL_PRICING_TABLE['gemini-4-hydrogen']);

    const eff = await reqJson(srv.baseUrl, 'GET', '/api/v3/nebula/efficiency', { expect: 200 });
    assert.ok(eff.json.totalLedgerEntries >= 1);
    assert.ok(typeof eff.json.byIntent === 'object' && eff.json.byIntent !== null);
  } finally {
    await srv.close();
  }
});

test('LLM routing: OpenRouter Nemotron is primary in dev (with Gemini backup), and Gemini is primary in prod (with OpenRouter Nemotron backup)', async () => {
  const capturedOpenRouterRequests = [];
  const mockOpenRouterFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    capturedOpenRouterRequests.push({ url, auth: init.headers.Authorization, body });
    return new Response(
      JSON.stringify({
        model: body.model,
        choices: [{ message: { content: 'Hello from OpenRouter NVIDIA Nemotron!' } }],
        usage: { prompt_tokens: 90, completion_tokens: 30, total_tokens: 120 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };
  const failingOpenRouterFetch = async () =>
    new Response(JSON.stringify({ error: { message: 'OpenRouter 503 overloaded' } }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });

  let geminiCalledInDev = false;
  const happyGemini = {
    models: {
      generateContent: async ({ model }) => {
        geminiCalledInDev = true;
        assert.equal(model, DEFAULT_GEMINI_MODEL);
        return {
          text: 'Hello from Gemini!',
          usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 45 },
        };
      },
    },
  };
  const failingGemini = {
    models: {
      generateContent: async () => {
        throw new Error('Gemini 429 rate limit exceeded');
      },
    },
  };

  // 1. Dev default (NODE_ENV=development): OpenRouter Nemotron is PRIMARY and Gemini is NOT called
  const devPrimary = await callNebulaModelWithBackup({
    prompt: 'Say hello in dev',
    env: {
      NODE_ENV: 'development',
      OPENROUTER_API_KEY: 'sk-or-dev-primary-key-12345',
      GEMINI_API_KEY: 'test-gemini-key-123456',
    },
    geminiClientImpl: happyGemini,
    fetchImpl: mockOpenRouterFetch,
  });
  assert.equal(devPrimary.ok, true);
  assert.equal(devPrimary.provider, 'openai-compat-nemotron');
  assert.equal(devPrimary.modelId, DEFAULT_NEMOTRON_BACKUP_MODEL);
  assert.equal(devPrimary.usedBackup, false);
  assert.equal(geminiCalledInDev, false, 'Gemini must not be called when OpenRouter primary succeeds in dev');
  assert.equal(capturedOpenRouterRequests.at(-1).url, 'https://openrouter.ai/api/v1/chat/completions');

  // 2. Dev default when OpenRouter fails -> falls back to Gemini backup
  const devFallback = await callNebulaModelWithBackup({
    prompt: 'Fallback to Gemini in dev',
    env: {
      NODE_ENV: 'development',
      OPENROUTER_API_KEY: 'sk-or-dev-primary-key-12345',
      GEMINI_API_KEY: 'test-gemini-key-123456',
    },
    geminiClientImpl: happyGemini,
    fetchImpl: failingOpenRouterFetch,
  });
  assert.equal(devFallback.ok, true);
  assert.equal(devFallback.provider, 'google-gemini');
  assert.equal(devFallback.modelId, DEFAULT_GEMINI_MODEL);
  assert.equal(devFallback.usedBackup, true);
  assert.equal(devFallback.attempts.length, 1);
  assert.equal(devFallback.attempts[0].provider, 'openai-compat-nemotron');
  assert.equal(devFallback.attempts[0].outcome, 'failed');

  // 3. Production / NEBULA_PRIMARY_PROVIDER=gemini: Gemini primary fails -> falls back to OpenRouter Nemotron & logs BOTH attempts in nebula_usage_ledger
  const spaceStore = createV3SpaceStore({ seedSamples: true });
  const nebulaStore = createNebulaCoreStore({ pool: null });
  const coordinator = createPersonalNebulaCoordinator({
    spaceStore,
    nebulaStore,
    env: {
      NEBULA_PRIMARY_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'test-gemini-key-123456',
      OPENROUTER_API_KEY: 'sk-or-prod-backup-key-99999',
    },
    geminiClientImpl: failingGemini,
    fetchImpl: mockOpenRouterFetch,
  });
  const actor = { id: 'usr_john', name: 'John' };
  const coordRes = await coordinator.handleUserRequest(actor, {
    clientRequestKey: 'gemini_to_nemotron_coord_1',
    promptText: 'Tell me a motivational tip for keeping my life tidy',
  });
  assert.equal(coordRes.request.status, 'completed');
  assert.equal(coordRes.request.result.provider, 'openai-compat-nemotron');
  assert.equal(coordRes.request.result.modelId, DEFAULT_NEMOTRON_BACKUP_MODEL);
  assert.equal(coordRes.request.result.usedBackup, true);
  assert.match(coordRes.request.result.reply, /OpenRouter NVIDIA Nemotron/);
  const eff = await nebulaStore.getEfficiencyReport(actor);
  assert.equal(eff.totalLedgerEntries, 2, 'Must record failed Gemini primary + succeeded OpenRouter Nemotron backup');

  // 4. V3 runNebulaLlmTurn: OpenRouter is primary in dev, and Gemini primary falls back to OpenRouter in prod
  const devTurn = await runNebulaLlmTurn({
    prompt: 'Quick dev check-in',
    env: {
      NODE_ENV: 'development',
      OPENROUTER_API_KEY: 'sk-or-dev-primary-key-12345',
      GEMINI_API_KEY: 'test-gemini-key-123456',
    },
    geminiClientImpl: failingGemini,
    fetchImpl: mockOpenRouterFetch,
  });
  assert.equal(devTurn.ok, true);
  assert.equal(devTurn.provider, 'openai-compat-nemotron');
  assert.equal(devTurn.usedBackup, false);
  assert.equal(devTurn.modelUsed, DEFAULT_NEMOTRON_BACKUP_MODEL);

  const prodTurn = await runNebulaLlmTurn({
    prompt: 'Quick prod check-in',
    env: {
      NEBULA_PRIMARY_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'test-gemini-key-123456',
      OPENROUTER_API_KEY: 'sk-or-prod-backup-key-99999',
    },
    geminiClientImpl: failingGemini,
    fetchImpl: mockOpenRouterFetch,
  });
  assert.equal(prodTurn.ok, true);
  assert.equal(prodTurn.provider, 'openai-compat-nemotron');
  assert.equal(prodTurn.usedBackup, true);
  assert.equal(prodTurn.modelUsed, DEFAULT_NEMOTRON_BACKUP_MODEL);
  assert.equal(prodTurn.fallbackCount, 1);
});

test('Agent-first conversational loop: unified memory (remember -> supersede -> recall -> forget), routines (propose -> enable -> run -> pause), connectors, and chat revocation', async () => {
  const srv = await startTestServer();
  try {
    // 1. Remember preference via natural chat -> unified memory saved + memory Action Card returned
    const mem1 = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: {
        clientRequestKey: 'agent_mem_1',
        promptText: 'Remember that my diet is vegetarian',
      },
      expect: 200,
    });
    assert.equal(mem1.json.request.status, 'completed');
    assert.equal(mem1.json.request.result.agentCard?.kind, 'memory');
    assert.equal(mem1.json.request.result.agentCard?.mode, 'saved');

    // 2. Supersede conflicting fact via natural chat -> bi-temporal supersession
    const mem2 = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: {
        clientRequestKey: 'agent_mem_2',
        promptText: 'Actually my diet is vegan',
      },
      expect: 200,
    });
    assert.equal(mem2.json.request.status, 'completed');
    assert.equal(mem2.json.request.result.agentCard?.kind, 'memory');
    assert.match(mem2.json.request.result.reply, /vegan/i);

    // 3. Recall unified memories via natural chat -> updated preference present, superseded preference replaced
    const recalled = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: {
        clientRequestKey: 'agent_mem_3',
        promptText: 'What do you remember about me?',
      },
      expect: 200,
    });
    assert.equal(recalled.json.request.status, 'completed');
    assert.equal(recalled.json.request.result.agentCard?.kind, 'memory');
    assert.equal(recalled.json.request.result.agentCard?.mode, 'recalled');
    const recalledTexts = recalled.json.request.result.agentCard.items.map((i) => i.summaryText.toLowerCase());
    assert.ok(recalledTexts.some((t) => t.includes('vegan')), 'Updated vegan memory must be recalled');
    assert.ok(!recalledTexts.some((t) => t.includes('vegetarian')), 'Superseded vegetarian memory must not be active');

    // 4. Hard-forget memory via natural chat
    const forgotten = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: {
        clientRequestKey: 'agent_mem_4',
        promptText: 'Forget my diet',
      },
      expect: 200,
    });
    assert.equal(forgotten.json.request.status, 'completed');
    assert.equal(forgotten.json.request.result.agentCard?.kind, 'memory');
    assert.equal(forgotten.json.request.result.agentCard?.mode, 'forgotten');
    assert.ok(forgotten.json.request.result.forgottenCount >= 1);

    const recalledAfterForget = await reqJson(srv.baseUrl, 'GET', '/api/v3/nebula/context', { expect: 200 });
    assert.ok(
      !recalledAfterForget.json.items.some((i) => /vegan|vegetarian/i.test(i.summaryText)),
      'Forgotten memory must be absent from unified context',
    );

    // 5. Propose routine via natural chat (starts paused per T18) -> enable -> run -> pause -> list
    const rtPropose = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: {
        clientRequestKey: 'agent_rt_1',
        promptText: 'Check what needs my attention every morning at 8am',
      },
      expect: 200,
    });
    assert.equal(rtPropose.json.request.result.agentCard?.kind, 'routine');
    assert.equal(rtPropose.json.request.result.agentCard?.actionNeeded, 'enable');
    assert.equal(rtPropose.json.request.result.agentCard?.routine?.enabled, false);

    const rtEnable = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: {
        clientRequestKey: 'agent_rt_2',
        promptText: 'Enable my morning routine',
      },
      expect: 200,
    });
    assert.equal(rtEnable.json.request.result.agentCard?.routine?.enabled, true);

    const rtRun = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: {
        clientRequestKey: 'agent_rt_3',
        promptText: 'Run my morning routine now',
      },
      expect: 200,
    });
    assert.equal(rtRun.json.request.result.agentCard?.kind, 'routine');
    assert.ok(rtRun.json.request.result.agentCard?.lastRunSummary);

    const rtPause = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: {
        clientRequestKey: 'agent_rt_4',
        promptText: 'Pause my morning routine',
      },
      expect: 200,
    });
    assert.equal(rtPause.json.request.result.agentCard?.routine?.enabled, false);

    const rtList = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: {
        clientRequestKey: 'agent_rt_5',
        promptText: 'Show my routines',
      },
      expect: 200,
    });
    assert.equal(rtList.json.request.result.agentCard?.kind, 'routine_list');
    assert.ok(rtList.json.request.result.agentCard?.routines?.length >= 1);

    // 6. Inspect connectors via natural chat -> read-first Google Calendar card
    const conn = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      body: {
        clientRequestKey: 'agent_conn_1',
        promptText: 'Can you connect to my Google Calendar?',
      },
      expect: 200,
    });
    assert.equal(conn.json.request.result.agentCard?.kind, 'connector');
    assert.equal(conn.json.request.result.agentCard?.contract?.firstExternalExtension?.id, 'google-calendar');

    // 7. Conversational shared-Space revocation cleans Space-derived memory while keeping personal preferences
    const johnSpaces = srv.spaceStore.listSpaces({ id: 'usr_john', name: 'John' });
    const grocery = johnSpaces.find((s) => /grocery/i.test(s.name));
    await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/grants', {
      actor: 'usr_john',
      body: { spaceId: grocery.spaceId, recipientUserId: 'usr_ravi', ownerShareEnabled: true, recipientAssistantEnabled: true },
      expect: 200,
    });
    await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/context', {
      actor: 'usr_ravi',
      body: { sourceSpaceId: grocery.spaceId, ownershipKind: 'space_derived', summaryText: 'Avocado crate arriving Friday' },
      expect: 201,
    });
    await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/context', {
      actor: 'usr_ravi',
      body: { ownershipKind: 'user_preference', summaryText: 'Prefer evening recaps' },
      expect: 201,
    });

    const chatRevoke = await reqJson(srv.baseUrl, 'POST', '/api/v3/nebula/requests', {
      actor: 'usr_john',
      body: {
        clientRequestKey: 'agent_revoke_1',
        spaceId: grocery.spaceId,
        promptText: 'Revoke Ravi assistant access to Grocery Store Ops',
      },
      expect: 200,
    });
    assert.equal(chatRevoke.json.request.result.agentCard?.kind, 'access');
    assert.equal(chatRevoke.json.request.result.agentCard?.mode, 'revoked');
    assert.ok(chatRevoke.json.request.result.agentCard?.invalidatedContextCount >= 1);

    const raviAfter = await reqJson(srv.baseUrl, 'GET', '/api/v3/nebula/context', { actor: 'usr_ravi', expect: 200 });
    assert.equal(raviAfter.json.items.length, 1);
    assert.equal(raviAfter.json.items[0].ownershipKind, 'user_preference');
  } finally {
    await srv.close();
  }
});
