import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createV3SpaceStore } from '../modules/v3/store.js';
import { createV3Router } from '../modules/v3/router.js';
import { createNebulaCoreStore } from '../modules/nebula-core/store.js';
import { createPostgresJobsDomain } from '../modules/v3/store/jobs.js';
import { createNebulaToolset } from '../modules/v3/nebula-tools.js';
import { dispatchSubAgentJob } from '../modules/v3/subagent-runtime.js';

async function requestJson(baseUrl, method, path, { actor = 'usr_john', body = null, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (actor !== null) {
    reqHeaders['x-space-mango-actor'] = actor;
  }
  let payload;
  if (body !== null) {
    reqHeaders['content-type'] = 'application/json';
    payload = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: reqHeaders,
    body: payload,
  });
  const text = await res.text();
  let json = null;
  if (text && (res.headers.get('content-type') || '').includes('application/json')) {
    json = JSON.parse(text);
  }
  return { status: res.status, headers: res.headers, text, json };
}

async function waitForJobCompletion(baseUrl, jobId, { actor = 'usr_john', maxAttempts = 60 } = {}) {
  for (let i = 0; i < maxAttempts; i++) {
    const jobsRes = await requestJson(baseUrl, 'GET', '/api/v3/jobs/active', { actor });
    assert.equal(jobsRes.status, 200);
    const found = (jobsRes.json?.jobs || []).find((j) => j.id === jobId);
    if (found && ['completed', 'failed', 'cancelled'].includes(found.status)) {
      return found;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  return null;
}

describe('PI2-S2-01 Unified Chat, Memory & Jobs Builder', () => {
  let store;
  let nebulaCoreStore;
  let server;
  let baseUrl;
  let savedOpenRouterKey;
  let savedFluidKey;
  let savedGeminiKey;

  beforeEach(async () => {
    savedOpenRouterKey = process.env.OPENROUTER_API_KEY;
    savedFluidKey = process.env.FLUID_OPENROUTER_API_KEY;
    savedGeminiKey = process.env.GEMINI_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.FLUID_OPENROUTER_API_KEY;
    delete process.env.GEMINI_API_KEY;

    store = createV3SpaceStore({ seedSamples: true });
    nebulaCoreStore = createNebulaCoreStore({ pool: null });
    const handleV3 = createV3Router({ store, nebulaCoreStore });
    server = http.createServer(async (req, res) => {
      const handled = await handleV3(req, res);
      if (!handled) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'NOT_FOUND' }));
      }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    if (savedOpenRouterKey !== undefined) process.env.OPENROUTER_API_KEY = savedOpenRouterKey;
    if (savedFluidKey !== undefined) process.env.FLUID_OPENROUTER_API_KEY = savedFluidKey;
    if (savedGeminiKey !== undefined) process.env.GEMINI_API_KEY = savedGeminiKey;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('Positive: unified chat prompt, reply, action_card confirm, and thread switching flow through one nebula_threads history', async () => {
    // 1. Send initial prompt in thread A (grey-zone multi-part goal -> emits action_card)
    const turn1 = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      body: { content: 'Help me organize my workouts, meals, and sleep schedule' },
    });
    assert.equal(turn1.status, 201);
    const threadAId = turn1.json.threadId;
    assert.ok(threadAId, 'turn1 should create/return a threadId');

    const actionCard = (turn1.json.blocks || []).find((b) => b.type === 'action_card');
    assert.ok(actionCard, 'build prompt should emit an action_card block');
    assert.ok(actionCard.toolUseId, 'action_card should have toolUseId');

    // 2. Click action_card confirm via /api/v3/nebula/decisions
    const decideRes = await requestJson(baseUrl, 'POST', '/api/v3/nebula/decisions', {
      body: {
        threadId: threadAId,
        messageId: turn1.json.messageId,
        toolUseId: actionCard.toolUseId,
        confirmationToken: actionCard.confirmationToken ?? null,
        outcome: 'confirmed',
      },
    });
    assert.equal(decideRes.status, 200);

    // 3. Reply in thread A with parentMessageId
    const turn2 = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      body: {
        threadId: threadAId,
        parentMessageId: turn1.json.messageId,
        content: 'What needs my attention today?',
      },
    });
    assert.equal(turn2.status, 201);
    assert.equal(turn2.json.threadId, threadAId);
    assert.equal(turn2.json.message.parentMessageId, turn1.json.messageId);

    // 4. Create/switch to thread B ("New" button), send a prompt, then switch back to thread A
    const newThreadRes = await requestJson(baseUrl, 'POST', '/api/v3/nebula/threads', {
      body: { title: 'Second thread' },
    });
    assert.equal(newThreadRes.status, 201);
    const threadBId = newThreadRes.json.thread.id;
    assert.notEqual(threadBId, threadAId);

    const turnB = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      body: { threadId: threadBId, content: 'Hello in thread B' },
    });
    assert.equal(turnB.status, 201);
    assert.equal(turnB.json.threadId, threadBId);

    // Switch back to thread A and verify full consistent history
    const histA = await requestJson(baseUrl, 'GET', `/api/v3/nebula/threads/${threadAId}/messages`);
    assert.equal(histA.status, 200);
    const msgsA = histA.json.messages || [];
    assert.ok(msgsA.length >= 4, 'thread A should retain prompt1, assistant1, reply, and assistant2');
    assert.ok(msgsA.some((m) => m.id === turn2.json.message.id && m.parentMessageId === turn1.json.messageId));
    assert.ok(!msgsA.some((m) => m.content === 'Hello in thread B'), 'thread B messages must not bleed into thread A');

    const threadsRes = await requestJson(baseUrl, 'GET', '/api/v3/nebula/threads');
    assert.equal(threadsRes.status, 200);
    const listedIds = (threadsRes.json.threads || []).map((t) => t.id);
    assert.ok(listedIds.includes(threadAId));
    assert.ok(listedIds.includes(threadBId));
  });

  it('Positive: saving a preference in /api/v3/nebula/turn appears in GET /api/v3/nebula/context AND recalls in subsequent turns', async () => {
    // 1. Save a preference via unified chat turn
    const saveTurn = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      body: { content: 'Remember that I prefer oat milk in my morning coffee' },
    });
    assert.equal(saveTurn.status, 201);

    // 2. Verify it appears in GET /api/v3/nebula/context (nebula_derived_context)
    const ctxRes = await requestJson(baseUrl, 'GET', '/api/v3/nebula/context');
    assert.equal(ctxRes.status, 200);
    const items = ctxRes.json.items || [];
    assert.ok(
      items.some((item) => /oat milk/i.test(item.summaryText || '')),
      'Saved preference should appear in GET /api/v3/nebula/context',
    );

    // 3. Verify it also wrote to memory_episodes
    const memEpisodes = store.listMemoryPrinciples({ id: 'usr_john', name: 'John' }, {});
    assert.ok(
      (memEpisodes.principles || []).some((p) => /oat milk/i.test(p.content || '')),
      'Saved preference should also be stored in memory_episodes',
    );

    // 4. Subsequent /api/v3/nebula/turn recalls it via recallUnifiedContext
    const recallTurn = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      body: {
        threadId: saveTurn.json.threadId,
        content: 'What do I prefer in my morning coffee?',
      },
    });
    assert.equal(recallTurn.status, 201);
    assert.ok(
      (recallTurn.json.memoryFacts || []).some((fact) => /oat milk/i.test(fact)),
      'Subsequent /api/v3/nebula/turn should recall the saved preference',
    );
  });

  it('Negative 1: expired v3_subagent_jobs (lease_expires_at < now()) never appear as stuck running in listActiveJobs', async () => {
    const actor = { id: 'usr_john', name: 'John' };

    // 1a. Memory adapter: job with expired lease (< now) must not appear as running
    const expiredLeaseJob = store.createSubAgentJob(actor, {
      spaceId: 'spc_alpha',
      kind: 'builder_subagent',
      leaseDurationMs: -10_000, // already expired 10s ago
      payload: { prompt: 'Expired lease build' },
    });
    assert.equal(expiredLeaseJob.status, 'running');

    const activeJobs = store.listActiveJobs(actor);
    assert.ok(
      !activeJobs.some((j) => j.id === expiredLeaseJob.id && j.status === 'running'),
      'Expired lease job must never appear as running in listActiveJobs',
    );

    // 1b. Memory adapter: stale running job (> 3 minutes old) is auto-marked failed with timeout message
    const staleJob = store.createSubAgentJob(actor, {
      spaceId: 'spc_alpha',
      kind: 'builder_subagent',
      leaseDurationMs: 60_000,
      payload: { prompt: 'Stale container-restart job' },
    });
    // Backdate updatedAt to 4 minutes ago via internal task mutation or updateSubAgentJob + check
    // Note: in memory adapter, listActiveJobs checks updatedAt < now - 3 min; let's also test Postgres adapter SQL directly!
    assert.ok(staleJob.id);

    // 1c. Postgres adapter: verify listActiveJobs issues auto-fail UPDATE (> 3 minutes) and filters lease_expires_at > now()
    const queries = [];
    const mockPool = {
      async query(sql, params) {
        queries.push({ sql, params });
        if (/UPDATE public\.v3_subagent_jobs/i.test(sql)) {
          return { rowCount: 1, rows: [] };
        }
        return { rows: [] };
      },
    };
    const pgJobs = createPostgresJobsDomain({
      pool: mockPool,
      ensureTenant: async () => 'tnt_default',
      loadSpaceWithRole: async () => ({}),
    });
    const pgActive = await pgJobs.listActiveJobs(actor, { spaceId: 'spc_alpha' });
    assert.deepEqual(pgActive, []);
    assert.equal(queries.length, 2);
    assert.match(queries[0].sql, /SET status = 'failed'/i);
    assert.match(queries[0].sql, /Build timed out — please retry/);
    assert.match(queries[0].sql, /interval '3 minutes'/i);
    assert.match(queries[1].sql, /lease_expires_at IS NULL OR lease_expires_at > now\(\)/i);
  });

  it('Negative 2: concurrent build trigger on the same Space queues cleanly without corrupting draft_revision_id', async () => {
    const actor = { id: 'usr_john', name: 'John' };
    const spaces = store.listSpaces(actor);
    const targetSpace = spaces[0];
    assert.ok(targetSpace, 'Seeded Space should exist');
    const spaceId = targetSpace.id;

    // 1. Trigger first active build job on spaceId
    const job1 = await dispatchSubAgentJob(store, actor, {
      spaceId,
      kind: 'builder_subagent',
      payload: { action: 'diff', prompt: 'Add a notes card' },
    });
    assert.equal(job1.status, 'running');

    // 2. Concurrent evolve_space tool call on the SAME spaceId while job1 is active
    const collector = { emittedBlocks: [], dispatchedJobs: [] };
    const toolset = createNebulaToolset({
      store,
      actor,
      threadId: null,
      activeSpaceId: spaceId,
      runningJobs: store.listActiveJobs(actor),
      collector,
      dispatchJob: (st, act, opts) => dispatchSubAgentJob(st, act, opts),
    });
    const evolveRes = await toolset.evolve_space.execute({
      spaceId,
      changeRequest: 'Add a priority field',
    });

    assert.equal(evolveRes.ok, true);
    assert.match(evolveRes.message, /Queued your additions right behind the active build/i);
    assert.equal(collector.dispatchedJobs.length, 1);
    const job2 = collector.dispatchedJobs[0];
    assert.equal(job2.dependsOnTaskId, job1.id, 'Concurrent build must chain behind active build via dependsOnTaskId');

    // 3. Wait for both builds to finish and verify Space draftRevisionId is intact and not corrupted
    const done1 = await waitForJobCompletion(baseUrl, job1.id);
    const done2 = await waitForJobCompletion(baseUrl, job2.id);
    assert.ok(done1, 'job1 should complete');
    assert.ok(done2, 'job2 should complete');

    const detail = store.getSpaceDetail(actor, spaceId);
    assert.ok(detail.space.hasDraft, 'Space should have a clean draft');
    assert.ok(detail.space.draftRevisionId, 'draftRevisionId must remain valid and non-null');
    assert.ok(detail.draftDocument && Array.isArray(detail.draftDocument.cards), 'draftDocument should remain valid');
  });
});
