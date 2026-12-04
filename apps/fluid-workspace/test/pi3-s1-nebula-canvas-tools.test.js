import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { createV3SpaceStore } from '../modules/v3/store.js';
import { createV3Router } from '../modules/v3/router.js';
import { createNebulaCoreStore } from '../modules/nebula-core/store.js';
import {
  STATIC_NEBULA_SYSTEM_PREFIX,
  buildActiveDeskContext,
  buildNebulaSystemPrompt,
  buildReuseExistingSpaceQuestionCard,
  runNebulaTurn,
} from '../modules/v3/nebula-orchestrator.js';
import { createNebulaToolset, executePendingDecision } from '../modules/v3/nebula-tools.js';

const JARGON_RE = /\b(zod|sql|uuid|json|api endpoint|subagent|tool_use|toolUseId|viewport)\b/i;

async function invokeRouter(handleV3, method, path, { actor = 'usr_john', body = null, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (actor !== null) {
    reqHeaders['x-space-mango-actor'] = actor;
  }
  const chunks = [];
  if (body !== null) {
    reqHeaders['content-type'] = 'application/json';
    const payload = typeof body === 'string' ? body : JSON.stringify(body);
    chunks.push(Buffer.from(payload));
  }
  const req = Readable.from(chunks);
  req.method = method;
  req.url = path;
  req.headers = reqHeaders;

  const res = new EventEmitter();
  res.statusCode = 200;
  res.headers = {};
  res.writableEnded = false;
  const outChunks = [];
  res.setHeader = (k, v) => {
    res.headers[String(k).toLowerCase()] = v;
  };
  res.writeHead = (status, hdrs = {}) => {
    res.statusCode = status;
    for (const [k, v] of Object.entries(hdrs)) {
      res.setHeader(k, v);
    }
  };
  res.write = (chunk) => {
    if (chunk !== undefined && chunk !== null) {
      outChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
    return true;
  };
  res.end = (chunk) => {
    if (chunk !== undefined && chunk !== null) {
      res.write(chunk);
    }
    res.writableEnded = true;
    res.emit('finish');
  };

  const handled = await handleV3(req, res);
  if (!handled) {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'NOT_FOUND' }));
  }
  const text = Buffer.concat(outChunks).toString('utf8');
  let json = null;
  if (text && String(res.headers['content-type'] || '').includes('application/json')) {
    json = JSON.parse(text);
  }
  return { status: res.statusCode, headers: res.headers, text, json };
}

describe('PI3-S1-02 Nebula Canvas Tools, Existing-Space Reuse Gate & Router Forwarding', () => {
  let store;
  let nebulaCoreStore;
  let handleV3;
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

    store = createV3SpaceStore({ seedSamples: false });
    nebulaCoreStore = createNebulaCoreStore({ pool: null });
    handleV3 = createV3Router({ store, nebulaCoreStore });
  });

  afterEach(async () => {
    if (savedOpenRouterKey !== undefined) process.env.OPENROUTER_API_KEY = savedOpenRouterKey;
    else delete process.env.OPENROUTER_API_KEY;
    if (savedFluidKey !== undefined) process.env.FLUID_OPENROUTER_API_KEY = savedFluidKey;
    else delete process.env.FLUID_OPENROUTER_API_KEY;
    if (savedGeminiKey !== undefined) process.env.GEMINI_API_KEY = savedGeminiKey;
    else delete process.env.GEMINI_API_KEY;
  });

  it('Positive: manage_desk executes all 6 Infinite Canvas actions, sets updatedSpace, pushes structured canvasCommands, and preserves schema determinism', async () => {
    const actor = { id: 'usr_john', name: 'John' };
    const created = await store.createSpace(actor, {
      name: 'Studio Planner',
      cards: [
        {
          id: 'crd_main',
          title: 'Main Board',
          defaultViewId: 'view_1',
          views: [{ id: 'view_1', label: 'Overview', kind: 'overview', blocks: [] }],
        },
      ],
    });
    const spaceId = created.spaceId;
    const detail = await store.getSpaceDetail(actor, spaceId);
    const cardId = detail.document.cards[0].id;

    const collector = { emittedBlocks: [], dispatchedJobs: [], canvasCommands: [], updatedSpace: null };
    const toolsetA = createNebulaToolset({
      store,
      actor,
      threadId: 'thr_1',
      activeSpaceId: spaceId,
      openCardIds: [cardId],
      collector,
    });
    const toolsetB = createNebulaToolset({
      store,
      actor,
      threadId: 'thr_2',
      activeSpaceId: 'spc_other',
      openCardIds: ['crd_a', 'crd_b'],
      runningJobs: [{ id: 'job_1', status: 'running' }],
    });

    const serialize = (ts) =>
      Object.entries(ts).map(([name, def]) => ({
        name,
        description: def.description,
        inputSchema: def.inputSchema?._zod?.def ?? def.inputSchema?.def ?? null,
      }));
    assert.equal(JSON.stringify(serialize(toolsetA)), JSON.stringify(serialize(toolsetB)));

    const rFocusSpace = await toolsetA.manage_desk.execute(
      { action: 'focus_canvas_space', targetSpaceId: spaceId, x: 120, y: 240, zoom: 1.25 },
      { toolCallId: 'tc_1' }
    );
    assert.equal(rFocusSpace.ok, true);
    assert.ok(collector.updatedSpace?.space?.id === spaceId);

    const rFocusCard = await toolsetA.manage_desk.execute(
      { action: 'focus_canvas_card', spaceId, cardId, zoom: 1.5 },
      { toolCallId: 'tc_2' }
    );
    assert.equal(rFocusCard.ok, true);

    const rAddSpace = await toolsetA.manage_desk.execute(
      { action: 'add_space_to_canvas', targetSpaceId: spaceId, x: 400, y: 100 },
      { toolCallId: 'tc_3' }
    );
    assert.equal(rAddSpace.ok, true);

    const rViewport = await toolsetA.manage_desk.execute(
      { action: 'set_canvas_viewport', viewportPreset: 'fit_all', zoom: 0.8 },
      { toolCallId: 'tc_4' }
    );
    assert.equal(rViewport.ok, true);

    const rArrange = await toolsetA.manage_desk.execute(
      { action: 'arrange_canvas', arrangement: 'side_by_side' },
      { toolCallId: 'tc_5' }
    );
    assert.equal(rArrange.ok, true);

    const rLayout = await toolsetA.manage_desk.execute(
      { action: 'set_layout_mode', layoutMode: 'canvas' },
      { toolCallId: 'tc_6' }
    );
    assert.equal(rLayout.ok, true);

    assert.equal(collector.canvasCommands.length, 6);
    assert.deepEqual(
      collector.canvasCommands.map((c) => c.type),
      [
        'focus_canvas_space',
        'focus_canvas_card',
        'add_space_to_canvas',
        'set_canvas_viewport',
        'arrange_canvas',
        'set_layout_mode',
      ]
    );
    assert.deepEqual(collector.canvasCommands[0], {
      type: 'focus_canvas_space',
      spaceId,
      cardId: null,
      x: 120,
      y: 240,
      zoom: 1.25,
      preset: null,
      layoutMode: null,
      arrangement: null,
    });
    assert.equal(collector.canvasCommands[1].cardId, cardId);
    assert.equal(collector.canvasCommands[3].preset, 'fit_all');
    assert.equal(collector.canvasCommands[4].arrangement, 'side_by_side');
    assert.equal(collector.canvasCommands[5].layoutMode, 'canvas');

    for (const res of [rFocusSpace, rFocusCard, rAddSpace, rViewport, rArrange, rLayout]) {
      assert.ok(!JARGON_RE.test(res.message), `Unexpected jargon in message: ${res.message}`);
    }
  });

  it('Positive: buildActiveDeskContext injects EXISTING_SPACES (max 12), ontology overlap, layoutMode & canvasContext while keeping STATIC_NEBULA_SYSTEM_PREFIX byte-identical', async () => {
    const spaces = Array.from({ length: 15 }, (_, i) => ({
      id: `spc_${i + 1}`,
      name: `Space ${i + 1}`,
      role: i % 2 === 0 ? 'owner' : 'editor',
    }));
    const ctx1 = buildActiveDeskContext({
      activeSpaceDetail: null,
      existingSpaces: spaces,
      ontologyMatches: [{ spaceId: 'spc_2', matchedConcepts: ['invoice', 'billing'], score: 0.88 }],
      layoutMode: 'canvas',
      canvasContext: {
        focusedSpaceId: 'spc_2',
        viewport: { x: 10, y: 20, zoom: 0.9 },
        spaces: ['spc_1', 'spc_2'],
      },
    });
    const ctx2 = buildActiveDeskContext({
      activeSpaceDetail: { space: { id: 'spc_1', name: 'Space 1', role: 'owner' }, document: { name: 'Space 1', cards: [], entities: {}, docs: {} } },
      existingSpaces: spaces.slice(0, 2),
      layoutMode: 'sidebar',
      canvasContext: null,
    });

    const p1 = buildNebulaSystemPrompt(ctx1);
    const p2 = buildNebulaSystemPrompt(ctx2);
    assert.equal(p1.slice(0, STATIC_NEBULA_SYSTEM_PREFIX.length), STATIC_NEBULA_SYSTEM_PREFIX);
    assert.equal(p2.slice(0, STATIC_NEBULA_SYSTEM_PREFIX.length), STATIC_NEBULA_SYSTEM_PREFIX);

    assert.ok(ctx1.includes('Layout Mode: canvas'));
    assert.ok(ctx1.includes('Canvas Context:'));
    assert.ok(ctx1.includes('focusedSpace=spc_2'));
    assert.ok(ctx1.includes('EXISTING_SPACES'));
    assert.ok(ctx1.includes('spc_12: "Space 12"'));
    assert.ok(!ctx1.includes('spc_13:'), 'EXISTING_SPACES must cap at 12 Spaces');
    assert.ok(ctx1.includes('invoice, billing (0.88)'));
    assert.ok(ctx2.includes('Layout Mode: sidebar'));

    // Also verify runNebulaTurn forwards layoutMode/canvasContext and returns canvasCommands via streamTextImpl
    const actor = { id: 'usr_john', name: 'John' };
    const sp = await store.createSpace(actor, { name: 'Canvas Target' });
    let capturedSystem = '';
    const turn = await runNebulaTurn({
      store,
      nebulaStore: nebulaCoreStore,
      actor,
      content: 'Arrange my canvas in a grid',
      layoutMode: 'canvas',
      canvasContext: { focusedSpaceId: sp.spaceId, viewport: { x: 50, y: 60, zoom: 1.1 } },
      streamTextImpl: ({ system, tools }) => {
        capturedSystem = system;
        return {
          fullStream: (async function* () {
            await tools.manage_desk.execute(
              { action: 'arrange_canvas', arrangement: 'grid', spaceId: sp.spaceId },
              { toolCallId: 'tc_grid' }
            );
            yield { type: 'tool-call', toolCallId: 'tc_grid', toolName: 'manage_desk' };
            yield { type: 'tool-result', toolCallId: 'tc_grid' };
            yield { type: 'text-delta', text: 'Arranged your Spaces in a grid on the canvas.' };
          })(),
          totalUsage: Promise.resolve({ inputTokens: 100, outputTokens: 20, totalTokens: 120 }),
        };
      },
      env: { OPENROUTER_API_KEY: 'sk-or-test-key' },
    });

    assert.ok(capturedSystem.startsWith(STATIC_NEBULA_SYSTEM_PREFIX));
    assert.ok(capturedSystem.includes('Layout Mode: canvas'));
    assert.ok(capturedSystem.includes('EXISTING_SPACES'));
    assert.ok(capturedSystem.includes(sp.spaceId));
    assert.equal(turn.canvasCommands.length, 1);
    assert.equal(turn.canvasCommands[0].type, 'arrange_canvas');
    assert.equal(turn.canvasCommands[0].arrangement, 'grid');
  });

  it('Positive: Live-LLM Bypass emits 3-choice question_card for offer_existing_space without calling streamText or dispatchJob, and executePendingDecision executes each choice atomically', async () => {
    const actor = { id: 'usr_john', name: 'John' };
    const existing = await store.createSpace(actor, { name: 'Invoice Tracker' });
    const existingId = existing.spaceId;

    let dispatchedCalls = 0;
    const fakeDispatch = async (_storeArg, _actorArg, opts) => {
      dispatchedCalls += 1;
      return {
        id: `job_${dispatchedCalls}`,
        status: 'running',
        kind: opts?.kind || 'builder_subagent',
        spaceId: opts?.spaceId || null,
        payload: opts?.payload || {},
      };
    };

    // Even with OPENROUTER_API_KEY set, offer_existing_space bypasses Live LLM and emits 3-choice question_card
    const turn = await runNebulaTurn({
      store,
      nebulaStore: nebulaCoreStore,
      actor,
      content: 'Build an invoice tracker',
      dispatchJob: fakeDispatch,
      env: { OPENROUTER_API_KEY: 'sk-or-live-bypass-test' },
    });

    assert.equal(dispatchedCalls, 0);
    assert.equal(turn.dispatchedJobs.length, 0);
    assert.equal(turn.usedLlm, false);
    assert.equal(turn.intentGate.intent, 'offer_existing_space');
    assert.equal(turn.intentGate.matchedSpaceId, existingId);
    assert.ok(!JARGON_RE.test(turn.reply));

    const qCard = turn.blocks.find((b) => b.type === 'question_card');
    assert.ok(qCard, 'must emit 3-choice question_card');
    assert.equal(qCard.choices.length, 3);
    assert.deepEqual(qCard.choices[0], {
      id: 'open_existing',
      label: 'Open existing Space',
      description: 'Switch to "Invoice Tracker"',
      nextTool: 'manage_desk',
      actionKind: 'manage_desk',
      actionPayload: { action: 'switch_space', targetSpaceId: existingId },
    });
    assert.deepEqual(qCard.choices[1], {
      id: 'optimize_existing',
      label: 'Optimize & update existing',
      description: 'Update "Invoice Tracker" with your new request',
      nextTool: 'evolve_space',
      actionKind: 'evolve_space',
      actionPayload: { spaceId: existingId, changeRequest: 'Build an invoice tracker' },
    });
    assert.deepEqual(qCard.choices[2], {
      id: 'create_new',
      label: 'Create new Space anyway',
      description: 'Start a separate Space from scratch',
      nextTool: 'create_space',
      actionKind: 'create_space',
      actionPayload: { goal: 'Build an invoice tracker', allowDuplicate: true },
    });

    // Choice 1: open_existing -> executes manage_desk switch_space and returns updatedSpace
    const openRes = await executePendingDecision({
      store,
      actor,
      threadId: turn.threadId,
      messageId: turn.messageId,
      toolUseId: qCard.toolUseId,
      outcome: 'confirmed',
      choiceId: 'open_existing',
      dispatchJob: fakeDispatch,
    });
    assert.equal(openRes.ok, true);
    assert.equal(openRes.updatedSpace?.space?.id, existingId);
    assert.equal(openRes.dispatchedJobs.length, 0);
    assert.deepEqual(openRes.canvasCommands, []);

    // Double-click is idempotent
    const openReplay = await executePendingDecision({
      store,
      actor,
      threadId: turn.threadId,
      messageId: turn.messageId,
      toolUseId: qCard.toolUseId,
      outcome: 'confirmed',
      choiceId: 'open_existing',
      dispatchJob: fakeDispatch,
    });
    assert.equal(openReplay.idempotent, true);

    // Choice 2: optimize_existing -> executes evolve_space in a fresh thread
    const card2 = buildReuseExistingSpaceQuestionCard({
      matchedSpaceId: existingId,
      matchedSpaceName: 'Invoice Tracker',
      userText: 'Add overdue alerts to invoice tracker',
    });
    const thr2 = await store.createThread(actor, { title: 'Opt Test' });
    const msg2 = await store.appendTurn(actor, thr2.id, {
      role: 'assistant',
      content: 'Choose an option',
      blocks: [card2],
      status: 'completed',
    });
    const optRes = await executePendingDecision({
      store,
      actor,
      threadId: thr2.id,
      messageId: msg2.message.id,
      toolUseId: card2.toolUseId,
      outcome: 'confirmed',
      choiceId: 'optimize_existing',
      dispatchJob: fakeDispatch,
    });
    assert.equal(optRes.ok, true);
    assert.equal(optRes.dispatchedJobs.length, 1);
    assert.equal(optRes.dispatchedJobs[0].spaceId, existingId);
    assert.equal(optRes.dispatchedJobs[0].payload.action, 'diff');

    // Choice 3: create_new -> executes create_space with allowDuplicate: true
    const card3 = buildReuseExistingSpaceQuestionCard({
      matchedSpaceId: existingId,
      matchedSpaceName: 'Invoice Tracker',
      userText: 'Build an invoice tracker',
    });
    const thr3 = await store.createThread(actor, { title: 'New Test' });
    const msg3 = await store.appendTurn(actor, thr3.id, {
      role: 'assistant',
      content: 'Choose an option',
      blocks: [card3],
      status: 'completed',
    });
    const newRes = await executePendingDecision({
      store,
      actor,
      threadId: thr3.id,
      messageId: msg3.message.id,
      toolUseId: card3.toolUseId,
      outcome: 'confirmed',
      choiceId: 'create_new',
      dispatchJob: fakeDispatch,
    });
    assert.equal(newRes.ok, true);
    assert.equal(newRes.dispatchedJobs.length, 1);
    assert.equal(newRes.dispatchedJobs[0].spaceId, null);
    assert.equal(dispatchedCalls, 2);
  });

  it('Positive: runOfflineMultiTurnFallback handles question_card reply and offline Infinite Canvas commands', async () => {
    const actor = { id: 'usr_john', name: 'John' };
    const existing = await store.createSpace(actor, { name: 'Invoice Tracker' });
    let dispatchedCalls = 0;
    const fakeDispatch = async (_storeArg, _actorArg, opts) => {
      dispatchedCalls += 1;
      return {
        id: `job_off_${dispatchedCalls}`,
        status: 'running',
        kind: opts?.kind || 'builder_subagent',
        spaceId: opts?.spaceId || null,
        payload: opts?.payload || {},
      };
    };

    const turn1 = await runNebulaTurn({
      store,
      nebulaStore: nebulaCoreStore,
      actor,
      content: 'Build an invoice tracker',
      dispatchJob: fakeDispatch,
    });
    assert.ok(turn1.blocks.some((b) => b.type === 'question_card'));

    // Reply "2" to optimize & update existing
    const turn2 = await runNebulaTurn({
      store,
      nebulaStore: nebulaCoreStore,
      actor,
      threadId: turn1.threadId,
      content: '2',
      dispatchJob: fakeDispatch,
    });
    assert.equal(turn2.dispatchedJobs.length, 1);
    assert.equal(turn2.dispatchedJobs[0].spaceId, existing.spaceId);

    // Offline canvas commands
    const tLayout = await runNebulaTurn({
      store,
      nebulaStore: nebulaCoreStore,
      actor,
      content: 'Switch to canvas mode',
    });
    assert.equal(tLayout.canvasCommands.length, 1);
    assert.equal(tLayout.canvasCommands[0].type, 'set_layout_mode');
    assert.equal(tLayout.canvasCommands[0].layoutMode, 'canvas');

    const tArrange = await runNebulaTurn({
      store,
      nebulaStore: nebulaCoreStore,
      actor,
      content: 'Arrange spaces side by side',
    });
    assert.equal(tArrange.canvasCommands[0].type, 'arrange_canvas');
    assert.equal(tArrange.canvasCommands[0].arrangement, 'side_by_side');

    const tFit = await runNebulaTurn({
      store,
      nebulaStore: nebulaCoreStore,
      actor,
      content: 'Fit all spaces on canvas',
    });
    assert.equal(tFit.canvasCommands[0].type, 'set_canvas_viewport');
    assert.equal(tFit.canvasCommands[0].preset, 'fit_all');

    const tAdd = await runNebulaTurn({
      store,
      nebulaStore: nebulaCoreStore,
      actor,
      content: 'Add Invoice Tracker to canvas',
    });
    assert.equal(tAdd.canvasCommands[0].type, 'add_space_to_canvas');
    assert.equal(tAdd.canvasCommands[0].spaceId, existing.spaceId);

    const tFocus = await runNebulaTurn({
      store,
      nebulaStore: nebulaCoreStore,
      actor,
      content: 'Focus Invoice Tracker on canvas',
    });
    assert.equal(tFocus.canvasCommands[0].type, 'focus_canvas_space');
    assert.equal(tFocus.canvasCommands[0].spaceId, existing.spaceId);
  });

  it('Positive: router forwards layoutMode and canvasContext across turn endpoints and passes through canvasCommands, createdSpace, updatedSpace on /decisions', async () => {
    const actor = 'usr_john';
    const sp = await store.createSpace({ id: actor, name: 'John' }, { name: 'Wedding Planner' });

    const turnRes = await invokeRouter(handleV3, 'POST', '/api/v3/nebula/turn', {
      actor,
      body: {
        content: 'Switch to canvas mode',
        layoutMode: 'canvas',
        canvasContext: { focusedSpaceId: sp.spaceId, viewport: { x: 0, y: 0, zoom: 1 } },
      },
    });
    assert.equal(turnRes.status, 201);
    assert.equal(turnRes.json.canvasCommands.length, 1);
    assert.equal(turnRes.json.canvasCommands[0].type, 'set_layout_mode');

    const sseRes = await invokeRouter(handleV3, 'POST', '/api/v3/nebula/turn', {
      actor,
      headers: { accept: 'text/event-stream' },
      body: {
        content: 'Arrange spaces side by side',
        layoutMode: 'canvas',
        canvasContext: { spaces: [sp.spaceId] },
      },
    });
    assert.equal(sseRes.status, 200);
    assert.ok(sseRes.text.includes('"type":"done"'));
    assert.ok(sseRes.text.includes('"arrange_canvas"'));

    const threadTurnRes = await invokeRouter(handleV3, 'POST', `/api/v3/nebula/threads/${turnRes.json.threadId}/turns`, {
      actor,
      body: {
        content: 'Fit all spaces',
        layoutMode: 'canvas',
        canvasContext: { spaces: [sp.spaceId] },
      },
    });
    assert.equal(threadTurnRes.status, 201);
    assert.equal(threadTurnRes.json.canvasCommands.length, 1);
    assert.equal(threadTurnRes.json.canvasCommands[0].preset, 'fit_all');

    // Trigger offer_existing_space via HTTP and click choice 1 via /api/v3/nebula/decisions
    const reuseTurn = await invokeRouter(handleV3, 'POST', '/api/v3/nebula/turn', {
      actor,
      body: {
        content: 'Build a wedding planner',
        layoutMode: 'canvas',
      },
    });
    assert.equal(reuseTurn.status, 201);
    const qCard = (reuseTurn.json.blocks || []).find((b) => b.type === 'question_card');
    assert.ok(qCard);

    const decisionRes = await invokeRouter(handleV3, 'POST', '/api/v3/nebula/decisions', {
      actor,
      body: {
        threadId: reuseTurn.json.threadId,
        messageId: reuseTurn.json.messageId,
        toolUseId: qCard.toolUseId,
        outcome: 'confirmed',
        choiceId: 'open_existing',
      },
    });
    assert.equal(decisionRes.status, 200);
    assert.equal(decisionRes.json.ok, true);
    assert.equal(decisionRes.json.updatedSpace?.space?.id, sp.spaceId);
    assert.ok(Array.isArray(decisionRes.json.canvasCommands));
    assert.ok('createdSpace' in decisionRes.json);
  });

  it('Negative: unauthorized Space IDs and missing targets fail cleanly with 0 canvasCommands and 403 on unauthorized decision', async () => {
    const john = { id: 'usr_john', name: 'John' };
    const ravi = { id: 'usr_ravi', name: 'Ravi' };
    const johnSpace = await store.createSpace(john, { name: 'John Private Vault' });

    const collector = { emittedBlocks: [], dispatchedJobs: [], canvasCommands: [], updatedSpace: null };
    const raviTools = createNebulaToolset({
      store,
      actor: ravi,
      collector,
    });

    const unauthFocus = await raviTools.manage_desk.execute(
      { action: 'focus_canvas_space', targetSpaceId: johnSpace.spaceId },
      { toolCallId: 'neg_1' }
    );
    assert.equal(unauthFocus.ok, false);

    const unauthAdd = await raviTools.manage_desk.execute(
      { action: 'add_space_to_canvas', targetSpaceId: johnSpace.spaceId },
      { toolCallId: 'neg_2' }
    );
    assert.equal(unauthAdd.ok, false);

    const unauthCard = await raviTools.manage_desk.execute(
      { action: 'focus_canvas_card', spaceId: johnSpace.spaceId, cardId: 'crd_1' },
      { toolCallId: 'neg_3' }
    );
    assert.equal(unauthCard.ok, false);

    const unauthViewport = await raviTools.manage_desk.execute(
      { action: 'set_canvas_viewport', spaceId: johnSpace.spaceId, viewportPreset: 'fit_all' },
      { toolCallId: 'neg_4' }
    );
    assert.equal(unauthViewport.ok, false);

    const unauthArrange = await raviTools.manage_desk.execute(
      { action: 'arrange_canvas', spaceId: johnSpace.spaceId, arrangement: 'grid' },
      { toolCallId: 'neg_5' }
    );
    assert.equal(unauthArrange.ok, false);

    const unauthLayout = await raviTools.manage_desk.execute(
      { action: 'set_layout_mode', spaceId: johnSpace.spaceId, layoutMode: 'canvas' },
      { toolCallId: 'neg_6' }
    );
    assert.equal(unauthLayout.ok, false);

    // Accessible Space, missing Card
    const johnTools = createNebulaToolset({ store, actor: john, collector });
    const missingCard = await johnTools.manage_desk.execute(
      { action: 'focus_canvas_card', spaceId: johnSpace.spaceId, cardId: 'crd_does_not_exist' },
      { toolCallId: 'neg_7' }
    );
    assert.equal(missingCard.ok, false);
    assert.equal(missingCard.error, 'FORBIDDEN');

    // Missing Space ID on focus_canvas_space
    const missingSpace = await johnTools.manage_desk.execute(
      { action: 'focus_canvas_space' },
      { toolCallId: 'neg_8' }
    );
    assert.equal(missingSpace.ok, false);
    assert.equal(missingSpace.error, 'SPACE_REQUIRED');

    assert.equal(collector.canvasCommands.length, 0, 'failed/unauthorized actions must emit 0 canvasCommands');

    // Unauthorized actor cannot confirm John's question_card via HTTP /decisions
    const johnTurn = await invokeRouter(handleV3, 'POST', '/api/v3/nebula/turn', {
      actor: 'usr_john',
      body: { content: 'Build a private vault tracker' },
    });
    const qCard = (johnTurn.json.blocks || []).find((b) => b.type === 'question_card');
    assert.ok(qCard);

    const raviDecide = await invokeRouter(handleV3, 'POST', '/api/v3/nebula/decisions', {
      actor: 'usr_ravi',
      body: {
        threadId: johnTurn.json.threadId,
        messageId: johnTurn.json.messageId,
        toolUseId: qCard.toolUseId,
        outcome: 'confirmed',
        choiceId: 'open_existing',
      },
    });
    assert.equal(raviDecide.status, 403);
  });
});
