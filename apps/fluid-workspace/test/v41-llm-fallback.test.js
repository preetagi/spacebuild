import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CALM_ALL_MODELS_FAILED_MESSAGE,
  DEFAULT_BUILDER_TIMEOUT_MS,
  DEFAULT_NEBULA_TIMEOUT_MS,
  DEFAULT_V3_MODEL,
  STATIC_CHAT_SYSTEM_PREFIX,
  buildChatSystemPrompt,
  callOpenRouterWithFallback,
  executeWithModelFallback,
  parseModelChain,
  resolveModelChain,
  resolveOpenRouterProviderPreferences,
  resolveV3LlmConfig,
  runNebulaLlmTurn,
} from '../modules/v3/nebula-llm.js';
import {
  STATIC_NEBULA_SYSTEM_PREFIX,
  buildActiveDeskContext,
  buildNebulaSystemPrompt,
} from '../modules/v3/nebula-orchestrator.js';
import { synthesizeSpaceDocument } from '../modules/v3/builder.js';
import { createNebulaToolset } from '../modules/v3/nebula-tools.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const V3_DIR = path.resolve(__dirname, '../modules/v3');

test('V41-02: preserves configured chain order with NVIDIA :free top-priority default and generous free-tier timeouts', () => {
  const parsed = parseModelChain(
    'nvidia/nemotron-3.5-super-vl:free, deepseek/deepseek-chat-v3-0324, qwen/qwen-2.5-72b-instruct, deepseek/deepseek-chat-v3-0324'
  );
  assert.deepEqual(parsed, [
    'nvidia/nemotron-3.5-super-vl:free',
    'deepseek/deepseek-chat-v3-0324',
    'qwen/qwen-2.5-72b-instruct',
  ]);

  const env = {
    OPENROUTER_API_KEY: 'sk-or-v1-test-key-1234567890',
    NEBULA_MODEL_CHAIN: 'meta-llama/llama-3.3-70b-instruct:free,deepseek/deepseek-chat-v3-0324',
    BUILDER_MODEL_CHAIN: 'qwen/qwen-2.5-coder-32b-instruct,deepseek/deepseek-chat-v3-0324,google/gemma-3-27b-it:free',
  };
  const cfg = resolveV3LlmConfig(env);
  assert.equal(cfg.configured, true);
  assert.deepEqual(cfg.nebulaChain, [
    'meta-llama/llama-3.3-70b-instruct:free',
    'deepseek/deepseek-chat-v3-0324',
  ]);
  assert.deepEqual(cfg.builderChain, [
    'qwen/qwen-2.5-coder-32b-instruct',
    'deepseek/deepseek-chat-v3-0324',
    'google/gemma-3-27b-it:free',
  ]);
  assert.equal(cfg.timeouts.nebulaMs, 30_000);
  assert.equal(cfg.timeouts.builderMs, 60_000);
  assert.equal(resolveModelChain('nebula', {})[0], DEFAULT_V3_MODEL);
  assert.equal(resolveModelChain('builder', {})[0], DEFAULT_V3_MODEL);
});

test('V41-02: configures OpenRouter provider residency pinning (data_collection: deny + default DeepSeek ignore)', async () => {
  const prefsDefault = resolveOpenRouterProviderPreferences({});
  assert.deepEqual(prefsDefault, { data_collection: 'deny', ignore: ['DeepSeek'] });

  const prefsCleared = resolveOpenRouterProviderPreferences({
    OPENROUTER_IGNORE_PROVIDERS: 'none',
  });
  assert.deepEqual(prefsCleared, { data_collection: 'deny' });

  const prefsEmpty = resolveOpenRouterProviderPreferences({
    OPENROUTER_IGNORE_PROVIDERS: '',
  });
  assert.deepEqual(prefsEmpty, { data_collection: 'deny' });

  const prefsWithIgnore = resolveOpenRouterProviderPreferences({
    OPENROUTER_IGNORE_PROVIDERS: 'DeepSeek, Novita , ',
  });
  assert.deepEqual(prefsWithIgnore, {
    data_collection: 'deny',
    ignore: ['DeepSeek', 'Novita'],
  });

  const capturedBodies = [];
  const mockFetch = async (_url, init) => {
    capturedBodies.push(JSON.parse(init.body));
    return new Response(
      JSON.stringify({
        model: 'deepseek/deepseek-chat-v3-0324',
        choices: [{ message: { content: 'Hello from Space Mango!' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const res = await callOpenRouterWithFallback({
    kind: 'nebula',
    messages: [{ role: 'user', content: 'Hi' }],
    env: {
      OPENROUTER_API_KEY: 'sk-or-v1-test-key-1234567890',
      NEBULA_MODEL_CHAIN: 'deepseek/deepseek-chat-v3-0324,nvidia/nemotron-3.5-super-vl:free',
      OPENROUTER_IGNORE_PROVIDERS: 'DeepSeek',
    },
    fetchImpl: mockFetch,
  });

  assert.equal(res.ok, true);
  assert.equal(capturedBodies.length, 1);
  assert.deepEqual(capturedBodies[0].provider, {
    data_collection: 'deny',
    ignore: ['DeepSeek'],
  });
});

test('V41-02: 429 on model #1 seamlessly falls back to model #2 and reports modelUsed & fallbackCount', async () => {
  const attemptedModels = [];
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    attemptedModels.push(body.model);
    if (attemptedModels.length === 1) {
      return new Response(JSON.stringify({ error: { message: 'Rate limited' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        model: body.model,
        choices: [{ message: { content: 'Recovered smoothly on fallback model.' } }],
        usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const turn = await runNebulaLlmTurn({
    prompt: 'Summarize my Space',
    activeSpace: { id: 'spc_1', name: 'Trip Planner' },
    env: {
      OPENROUTER_API_KEY: 'sk-or-v1-test-key-1234567890',
      NEBULA_MODEL_CHAIN: 'deepseek/deepseek-chat-v3-0324,qwen/qwen-2.5-72b-instruct,nvidia/nemotron-3.5-super-vl:free',
    },
    fetchImpl: mockFetch,
  });

  assert.equal(turn.usedLlm, true);
  assert.equal(turn.modelUsed, 'qwen/qwen-2.5-72b-instruct');
  assert.equal(turn.fallbackCount, 1);
  assert.equal(typeof turn.latencyMs, 'number');
  assert.ok(turn.latencyMs >= 0);
  assert.equal(turn.reply, 'Recovered smoothly on fallback model.');
  assert.deepEqual(attemptedModels, [
    'deepseek/deepseek-chat-v3-0324',
    'qwen/qwen-2.5-72b-instruct',
  ]);
});

test('V41-02: timeout on model #1 triggers AbortSignal.timeout() and falls back to model #2', async () => {
  const attemptedModels = [];
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    attemptedModels.push(body.model);
    if (attemptedModels.length === 1) {
      return await new Promise((_resolve, reject) => {
        const keepAlive = setTimeout(() => reject(new Error('Fallback keepAlive expired')), 500);
        init.signal.addEventListener(
          'abort',
          () => {
            clearTimeout(keepAlive);
            const err = new Error('The operation was aborted due to timeout');
            err.name = 'TimeoutError';
            reject(err);
          },
          { once: true }
        );
      });
    }
    return new Response(
      JSON.stringify({
        model: body.model,
        choices: [{ message: { content: 'Succeeded after timeout fallback.' } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const res = await callOpenRouterWithFallback({
    kind: 'nebula',
    timeoutMs: 40,
    messages: [{ role: 'user', content: 'Quick check' }],
    env: {
      OPENROUTER_API_KEY: 'sk-or-v1-test-key-1234567890',
      NEBULA_MODEL_CHAIN: 'deepseek/deepseek-chat-v3-0324,qwen/qwen-2.5-72b-instruct',
    },
    fetchImpl: mockFetch,
  });

  assert.equal(res.ok, true);
  assert.equal(res.modelUsed, 'qwen/qwen-2.5-72b-instruct');
  assert.equal(res.fallbackCount, 1);
  assert.deepEqual(attemptedModels, [
    'deepseek/deepseek-chat-v3-0324',
    'qwen/qwen-2.5-72b-instruct',
  ]);
});

test('V41-02: 502/503/504 across all models returns calm error payload with zero raw stack traces', async () => {
  const statuses = [502, 503, 504];
  let idx = 0;
  const mockFetch = async () => {
    const status = statuses[idx++] || 503;
    return new Response(
      JSON.stringify({
        error: { message: `Upstream error\n    at internalStack (/app/server.js:99:12)` },
      }),
      { status, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const turn = await runNebulaLlmTurn({
    prompt: 'Check status',
    env: {
      OPENROUTER_API_KEY: 'sk-or-v1-test-key-1234567890',
      NEBULA_MODEL_CHAIN: 'model-a,model-b,model-c:free',
    },
    fetchImpl: mockFetch,
  });

  assert.equal(turn.ok, false);
  assert.equal(turn.usedLlm, false);
  assert.equal(turn.modelUsed, null);
  assert.equal(turn.fallbackCount, 2);
  assert.equal(turn.error, CALM_ALL_MODELS_FAILED_MESSAGE);
  assert.equal(turn.reply, CALM_ALL_MODELS_FAILED_MESSAGE);
  assert.ok(!turn.error.includes('internalStack'));
  assert.ok(!turn.error.includes('at '));
});

test('V41-02: caller abortSignal stops immediately without retrying fallback models', async () => {
  const controller = new AbortController();
  controller.abort('user_stopped');
  let calls = 0;

  await assert.rejects(
    () =>
      executeWithModelFallback({
        chain: ['model-1', 'model-2'],
        abortSignal: controller.signal,
        attemptFn: async () => {
          calls += 1;
          return { ok: true };
        },
      }),
    (err) => err?.name === 'AbortError'
  );
  assert.equal(calls, 0);
});

test('V41-02: KV-cache prompt prefix is byte-identical across consecutive turns with different dynamic contexts', () => {
  const chatTurn1 = buildChatSystemPrompt({
    spaceName: 'Family Budget',
    cardTitles: ['Expenses', 'Savings'],
    runningJobs: [{ id: 'job_1', status: 'running' }],
    recalledMemory: ['Prefers INR currency'],
    timestamp: '2026-11-27T01:00:00Z',
  });
  const chatTurn2 = buildChatSystemPrompt({
    spaceName: 'Home Renovation',
    cardTitles: ['Contractors', 'Materials', 'Timeline'],
    runningJobs: [],
    recalledMemory: ['Prefers minimalist design', 'Weekend schedule'],
    timestamp: '2026-11-27T02:30:00Z',
  });

  assert.ok(chatTurn1.startsWith(STATIC_CHAT_SYSTEM_PREFIX));
  assert.ok(chatTurn2.startsWith(STATIC_CHAT_SYSTEM_PREFIX));
  assert.equal(
    chatTurn1.slice(0, STATIC_CHAT_SYSTEM_PREFIX.length),
    chatTurn2.slice(0, STATIC_CHAT_SYSTEM_PREFIX.length)
  );
  assert.ok(chatTurn1.indexOf('Viewing: "Family Budget"') > STATIC_CHAT_SYSTEM_PREFIX.length);
  assert.ok(chatTurn2.indexOf('Viewing: "Home Renovation"') > STATIC_CHAT_SYSTEM_PREFIX.length);

  const orchTurn1 = buildNebulaSystemPrompt(
    buildActiveDeskContext({
      activeSpaceDetail: {
        space: { id: 'spc_1', name: 'Budget', role: 'owner' },
        document: { name: 'Budget', cards: [], entities: {}, docs: {} },
      },
      openCardIds: ['crd_1'],
      runningJobs: [{ id: 'job_a', status: 'running', progressStage: 'synthesizing', title: 'Build Card' }],
      memoryPrinciples: { principles: [{ content: 'Use metric units' }] },
      timestamp: '2026-11-27T01:00:00Z',
    })
  );
  const orchTurn2 = buildNebulaSystemPrompt(
    buildActiveDeskContext({
      activeSpaceDetail: null,
      openCardIds: [],
      runningJobs: [],
      memoryPrinciples: { principles: [{ content: 'Weekly summary on Sundays' }] },
      timestamp: '2026-11-27T02:00:00Z',
    })
  );

  assert.ok(orchTurn1.startsWith(STATIC_NEBULA_SYSTEM_PREFIX));
  assert.ok(orchTurn2.startsWith(STATIC_NEBULA_SYSTEM_PREFIX));
  assert.equal(
    orchTurn1.slice(0, STATIC_NEBULA_SYSTEM_PREFIX.length),
    orchTurn2.slice(0, STATIC_NEBULA_SYSTEM_PREFIX.length)
  );
  assert.ok(orchTurn1.indexOf('Viewing:') > STATIC_NEBULA_SYSTEM_PREFIX.length);
  assert.ok(orchTurn2.indexOf('Viewing:') > STATIC_NEBULA_SYSTEM_PREFIX.length);

  // Tool definitions (names, descriptions, inputSchema) must also be byte-identical across turns
  const dummyStore = {};
  const serializeTools = (toolset) =>
    Object.entries(toolset).map(([name, def]) => ({
      name,
      description: def.description,
      inputSchema: def.inputSchema?._zod?.def ?? def.inputSchema?.def ?? null,
    }));

  const toolsTurn1 = serializeTools(
    createNebulaToolset({
      store: dummyStore,
      actor: 'usr_1',
      threadId: 'thr_1',
      activeSpaceId: 'spc_1',
      openCardIds: ['crd_1'],
      runningJobs: [{ id: 'job_a', status: 'running' }],
    })
  );
  const toolsTurn2 = serializeTools(
    createNebulaToolset({
      store: dummyStore,
      actor: 'usr_1',
      threadId: 'thr_2',
      activeSpaceId: 'spc_2',
      openCardIds: ['crd_2', 'crd_3'],
      runningJobs: [],
    })
  );
  assert.equal(JSON.stringify(toolsTurn1), JSON.stringify(toolsTurn2));
});

test('V41-02: synthesizeSpaceDocument attaches non-enumerable _llmMeta after 429 fallback', async () => {
  let calls = 0;
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls += 1;
    if (calls === 1) {
      return new Response(JSON.stringify({ error: { message: '429 rate limit' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        model: body.model,
        usage: { prompt_tokens: 100, completion_tokens: 200, total_tokens: 300 },
        choices: [
          {
            message: {
              content: JSON.stringify({
                format: 'space-mango-document',
                version: '4.0',
                name: 'Habit Tracker',
                entities: {
                  ent_habits: {
                    slug: 'habits',
                    label: 'Habits',
                    fields: { fld_name: { slug: 'name', type: 'string', label: 'Habit', required: true } },
                  },
                },
                queries: { qry_count: { entityId: 'ent_habits', aggregate: 'count' } },
                cards: [
                  {
                    id: 'crd_habits',
                    title: 'Daily Habits',
                    defaultViewId: 'view_overview',
                    views: [
                      {
                        id: 'view_overview',
                        label: 'Overview',
                        kind: 'overview',
                        entityId: 'ent_habits',
                        blocks: [{ id: 'blk_1', schemaVersion: 1, type: 'quick-log', props: { entityId: 'ent_habits' } }],
                      },
                    ],
                  },
                ],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const doc = await synthesizeSpaceDocument({
    prompt: 'Build a daily habit tracker',
    env: {
      OPENROUTER_API_KEY: 'sk-or-v1-test-key-1234567890',
      BUILDER_MODEL_CHAIN: 'deepseek/deepseek-chat-v3-0324,qwen/qwen-2.5-coder-32b-instruct',
    },
    fetchImpl: mockFetch,
  });

  assert.equal(doc._llmMeta.modelUsed, 'qwen/qwen-2.5-coder-32b-instruct');
  assert.equal(doc._llmMeta.fallbackCount, 1);
  assert.equal(typeof doc._llmMeta.latencyMs, 'number');
  assert.deepEqual(doc._llmMeta.usage, { promptTokens: 100, completionTokens: 200, totalTokens: 300 });
  assert.equal(Object.prototype.propertyIsEnumerable.call(doc, '_llmMeta'), false);
  assert.ok(!JSON.stringify(doc).includes('_llmMeta'));
});

test('V41-02: zero hardcoded OpenRouter URLs or model IDs in builder.js or nebula-orchestrator.js', async () => {
  const builderSrc = await fs.readFile(path.join(V3_DIR, 'builder.js'), 'utf8');
  const orchSrc = await fs.readFile(path.join(V3_DIR, 'nebula-orchestrator.js'), 'utf8');

  assert.ok(!builderSrc.includes('openrouter.ai/api'), 'builder.js must delegate OpenRouter calls to nebula-llm.js');
  assert.ok(!orchSrc.includes('openrouter.ai/api'), 'nebula-orchestrator.js must delegate OpenRouter config to nebula-llm.js');
  assert.ok(!builderSrc.includes('nemotron-3.5'), 'builder.js must not hardcode model IDs');
  assert.ok(!orchSrc.includes('nemotron-3.5'), 'nebula-orchestrator.js must not hardcode model IDs');
});
