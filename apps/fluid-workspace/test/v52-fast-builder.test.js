import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  generateBuilderBlockCatalog,
  MAX_BLOCK_TREE_DEPTH,
  SAMPLE_GOA_SPACE_V3,
  validateSpaceDocumentV3,
} from '@space-mango/spec';

import {
  formatMemoryContextBlock,
  normalizeSingleBlock,
  normalizeSynthesizedDocument,
  synthesizeAppSpecDiff,
  synthesizeSpaceDocument,
  synthesizeSpaceFast,
} from '../modules/v3/builder.js';
import { classifyChatBuildIntent } from '../modules/v3/intent-gate.js';
import { runNebulaTurn } from '../modules/v3/nebula-orchestrator.js';
import { dispatchSubAgentJob } from '../modules/v3/subagent-runtime.js';
import { synthesizeCustomWidget } from '../modules/v3/widget-synthesizer.js';
import { createV3SpaceStore } from '../modules/v3/store.js';
import { createNebulaCoreStore } from '../modules/nebula-core/store.js';
import {
  recallUnifiedContext,
  rememberUnifiedFact,
  revokeSpaceMemoryAcrossStores,
} from '../modules/nebula-core/contextual-memory.js';
import { getOrCreatePetriContext } from '../modules/petri-runtime/router-petri.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const V3_DIR = path.resolve(__dirname, '../modules/v3');

function makeMockOpenRouterResponse(content, usage = { prompt_tokens: 120, completion_tokens: 180, total_tokens: 300 }) {
  return new Response(
    JSON.stringify({
      model: 'qwen/qwen-2.5-coder-32b-instruct',
      usage,
      choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

test('FB-02 Test 1: Prompt Token Reduction — pruned catalog <=2.4k, builder system <=5.5k, diff outline prompt <2k', async () => {
  const fullCatalogChars = generateBuilderBlockCatalog().length;
  assert.ok(fullCatalogChars > 7000, `Expected full catalog >7k chars, got ${fullCatalogChars}`);

  const capturedSpaceRequests = [];
  const validCompactBlueprint = {
    name: 'Client Invoice Hub',
    subtitle: 'Invoices & Retainers',
    entities: {
      ent_invoices: {
        fields: [
          ['fld_client', 'string', 1],
          ['fld_amount', 'currency', 1, 'USD'],
          ['fld_status', 'string', 1, ['Draft', 'Sent', 'Paid']],
        ],
      },
    },
    queries: {
      qry_total: { entityId: 'ent_invoices', aggregate: 'sum', fieldId: 'fld_amount' },
    },
    cards: [
      {
        id: 'crd_invoices',
        title: 'Invoices',
        blocks: [
          ['metric-row', { items: [{ label: 'Total Billed', queryId: 'qry_total' }] }],
          ['table', { entityId: 'ent_invoices' }],
        ],
      },
    ],
  };

  const spaceFast = await synthesizeSpaceFast({
    prompt: 'Build me a client invoice and retainer tracker with charts',
    memoryFacts: ['Currency is USD', 'Bill net-30 terms'],
    env: {
      OPENROUTER_API_KEY: 'sk-or-v1-test-key-1234567890',
      BUILDER_MODEL_CHAIN: 'qwen/qwen-2.5-coder-32b-instruct',
    },
    fetchImpl: async (_url, init) => {
      capturedSpaceRequests.push(JSON.parse(init.body));
      return makeMockOpenRouterResponse(validCompactBlueprint);
    },
  });

  assert.equal(capturedSpaceRequests.length, 1);
  const sysPrompt = capturedSpaceRequests[0].messages.find((m) => m.role === 'system')?.content || '';
  assert.ok(sysPrompt.length <= 5500, `Expected builder system prompt <= 5,500 chars, got ${sysPrompt.length}`);
  assert.ok(
    spaceFast.meta.catalogChars <= 2400,
    `Expected pruned catalog <= 2,400 chars, got ${spaceFast.meta.catalogChars}`
  );
  const catalogReduction = 1 - spaceFast.meta.catalogChars / fullCatalogChars;
  assert.ok(catalogReduction > 0.7, `Expected >70% catalog reduction, got ${(catalogReduction * 100).toFixed(1)}%`);

  // Multi-card Space diff prompt uses summarizeSpaceOutline (<2,000 chars vs >10,000 raw JSON)
  const largeDoc = structuredClone(SAMPLE_GOA_SPACE_V3);
  largeDoc.version = '4.0';
  for (let i = 1; i <= 4; i++) {
    largeDoc.cards.push({
      ...structuredClone(largeDoc.cards[0]),
      id: `crd_extra_${i}`,
      title: `Companion Card ${i} with Detailed Description`,
    });
  }
  const fullJsonLen = JSON.stringify(largeDoc, null, 2).length;
  assert.ok(fullJsonLen > 5000, `Expected multi-card JSON > 5,000 chars, got ${fullJsonLen}`);

  const capturedDiffRequests = [];
  const diffOps = await synthesizeAppSpecDiff({
    docV1: largeDoc,
    prompt: 'Add a kanban board for tasks',
    env: {
      OPENROUTER_API_KEY: 'sk-or-v1-test-key-1234567890',
      BUILDER_MODEL_CHAIN: 'qwen/qwen-2.5-coder-32b-instruct',
    },
    fetchImpl: async (_url, init) => {
      capturedDiffRequests.push(JSON.parse(init.body));
      return makeMockOpenRouterResponse({
        ops: [
          {
            op: 'insert_block',
            cardId: largeDoc.cards[0].id,
            viewId: largeDoc.cards[0].views[0].id,
            block: {
              id: 'blk_kb_diff',
              schemaVersion: 1,
              type: 'kanban',
              props: { entityId: 'ent_tasks', groupFieldId: 'fld_assignee' },
            },
          },
        ],
      });
    },
  });

  const diffUserPrompt = capturedDiffRequests[0].messages.find((m) => m.role === 'user')?.content || '';
  const diffSysPrompt = capturedDiffRequests[0].messages.find((m) => m.role === 'system')?.content || '';
  assert.ok(diffUserPrompt.length < 2000, `Expected diff user prompt < 2,000 chars, got ${diffUserPrompt.length}`);
  assert.ok(diffSysPrompt.length <= 5000, `Expected diff system prompt <= 5,000 chars, got ${diffSysPrompt.length}`);
  assert.ok(Array.isArray(diffOps) && diffOps.length === 1);
});

test('FB-02 Test 2: normalizeSingleBlock recursively preserves nested children (columns -> stack -> [table, chart]) up to depth 3', () => {
  const entities = {
    ent_tasks: {
      slug: 'tasks',
      label: 'Tasks',
      fields: {
        fld_title: { slug: 'title', type: 'string', label: 'Title', required: true },
        fld_status: { slug: 'status', type: 'string', label: 'Status', options: ['Todo', 'Done'] },
        fld_hours: { slug: 'hours', type: 'number', label: 'Hours' },
      },
    },
  };
  const queries = { qry_count: { entityId: 'ent_tasks', aggregate: 'count' } };

  const nestedRaw = {
    id: 'blk_cols',
    schemaVersion: 1,
    type: 'columns',
    props: { columns: 2, gap: 'md' },
    children: [
      {
        id: 'blk_stack',
        schemaVersion: 1,
        type: 'stack',
        props: { gap: 'sm' },
        children: [
          {
            id: 'blk_tbl',
            schemaVersion: 1,
            type: 'table',
            props: { entityId: 'ent_tasks', fieldIds: ['fld_title', 'fld_status'] },
          },
          {
            id: 'blk_chart',
            schemaVersion: 1,
            type: 'chart',
            props: { chartType: 'bar', entityId: 'ent_tasks', xFieldId: 'fld_status', yFieldId: 'fld_hours' },
          },
          // Depth 4 inside stack should be truncated cleanly at MAX_BLOCK_TREE_DEPTH (3)
          {
            id: 'blk_deep_sec',
            schemaVersion: 1,
            type: 'section',
            props: { title: 'Depth 3 Container' },
            children: [
              { id: 'blk_depth4_ignored', schemaVersion: 1, type: 'callout', props: { text: 'Too deep' } },
            ],
          },
        ],
      },
    ],
  };

  const normalized = normalizeSingleBlock(nestedRaw, {
    viewId: 'vw_overview',
    bIdx: 0,
    usedBlockIds: new Set(),
    viewEntityId: 'ent_tasks',
    cardPrimaryEntityId: 'ent_tasks',
    entities,
    queries,
    primaryQueryByEntity: { ent_tasks: 'qry_count' },
  });

  assert.equal(normalized.type, 'columns');
  assert.equal(normalized.children.length, 1);
  assert.equal(normalized.children[0].type, 'stack');
  assert.equal(normalized.children[0].children.length, 3);
  assert.equal(normalized.children[0].children[0].type, 'table');
  assert.equal(normalized.children[0].children[1].type, 'chart');
  assert.equal(normalized.children[0].children[2].type, 'section');
  assert.deepEqual(normalized.children[0].children[2].children, [], 'Depth > MAX_BLOCK_TREE_DEPTH must be clipped');

  // Verify full SpaceDocumentV3 normalization + validation preserves the nested tree
  const doc = normalizeSynthesizedDocument({
    format: 'space-mango-document',
    version: '4.0',
    name: 'Nested Layout Space',
    entities,
    queries,
    cards: [
      {
        id: 'crd_main',
        title: 'Main',
        defaultViewId: 'vw_overview',
        views: [
          {
            id: 'vw_overview',
            label: 'Overview',
            kind: 'overview',
            entityId: 'ent_tasks',
            blocks: [
              {
                id: 'blk_cols_2',
                schemaVersion: 1,
                type: 'columns',
                props: { columns: 2 },
                children: [
                  {
                    id: 'blk_stack_2',
                    schemaVersion: 1,
                    type: 'stack',
                    props: { gap: 'md' },
                    children: [
                      { id: 'blk_tbl_2', schemaVersion: 1, type: 'table', props: { entityId: 'ent_tasks' } },
                      { id: 'blk_ch_2', schemaVersion: 1, type: 'chart', props: { chartType: 'bar', entityId: 'ent_tasks', xFieldId: 'fld_status' } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });

  const validation = validateSpaceDocumentV3({ spaceId: 'spc_nested_test', ...doc });
  assert.equal(validation.valid, true, `Validation failed: ${validation.errors.join('; ')}`);
  assert.equal(MAX_BLOCK_TREE_DEPTH, 3);
  assert.equal(doc.cards[0].views[0].blocks[0].children[0].children.length, 2);
});

test('FB-02 Test 3: 1-Shot Zod Repair recovers malformed first LLM JSON (invalid block ref) with repairCount === 1', async () => {
  const capturedCalls = [];
  const malformedFirst = {
    format: 'space-mango-document',
    version: '4.0',
    name: 'Sprint Board',
    entities: {
      ent_tasks: {
        slug: 'tasks',
        label: 'Tasks',
        fields: {
          fld_title: { slug: 'title', type: 'string', label: 'Task', required: true },
          fld_status: { slug: 'status', type: 'string', label: 'Status', options: ['Todo', 'Done'] },
        },
      },
    },
    queries: { qry_count: { entityId: 'ent_tasks', aggregate: 'count' } },
    cards: [
      {
        id: 'crd_sprint',
        title: 'Sprint',
        defaultViewId: 'vw_overview',
        views: [
          {
            id: 'vw_overview',
            label: 'Overview',
            kind: 'overview',
            entityId: 'ent_tasks',
            blocks: [
              {
                id: 'blk_bad_table',
                schemaVersion: 1,
                type: 'table',
                props: { entityId: 'ent_does_not_exist', fieldIds: ['fld_title'] },
              },
            ],
          },
        ],
      },
    ],
  };

  const repairedSecond = structuredClone(malformedFirst);
  repairedSecond.cards[0].views[0].blocks[0].props.entityId = 'ent_tasks';

  let callIndex = 0;
  const doc = await synthesizeSpaceDocument({
    prompt: 'Build a sprint board',
    env: {
      OPENROUTER_API_KEY: 'sk-or-v1-test-key-1234567890',
      BUILDER_MODEL_CHAIN: 'qwen/qwen-2.5-coder-32b-instruct',
    },
    fetchImpl: async (_url, init) => {
      callIndex += 1;
      capturedCalls.push(JSON.parse(init.body));
      if (callIndex === 1) {
        return makeMockOpenRouterResponse(malformedFirst, { prompt_tokens: 100, completion_tokens: 150, total_tokens: 250 });
      }
      return makeMockOpenRouterResponse(repairedSecond, { prompt_tokens: 40, completion_tokens: 60, total_tokens: 100 });
    },
  });

  assert.equal(capturedCalls.length, 2, 'Expected Stage A + 1-shot Zod repair call');
  const repairSys = capturedCalls[1].messages.find((m) => m.role === 'system')?.content || '';
  const repairUsr = capturedCalls[1].messages.find((m) => m.role === 'user')?.content || '';
  assert.ok(repairSys.length < 1000, 'Repair must NOT resend 9k block catalog');
  assert.ok(repairUsr.includes('ent_does_not_exist'), 'Repair user prompt must include failing block ref');

  assert.equal(doc._llmMeta.repairCount, 1);
  assert.equal(doc.meta.repairCount, 1);
  assert.equal(doc.name.toLowerCase(), 'sprint board');
  assert.equal(doc.cards[0].views[0].blocks[0].props.entityId, 'ent_tasks');
  const validation = validateSpaceDocumentV3(doc);
  assert.equal(validation.valid, true, `Repaired doc invalid: ${validation.errors.join('; ')}`);
});

test('FB-02 Test 4: 3-Zone Build vs Non-Build Adversarial Matrix & Nebula Turn Integration', async () => {
  const existingSpaces = [
    { id: 'spc_inv_1', name: 'Invoice Tracker' },
    { id: 'spc_notes_1', name: 'Daily Notes' },
  ];

  // 1. Prose artifact -> non_build (chat_qa)
  const r1 = await classifyChatBuildIntent({ prompt: 'Create an email to my landlord', existingSpaces });
  assert.equal(r1.zone, 'non_build');
  assert.equal(r1.intent, 'chat_qa');

  // 2. Single-record action -> non_build
  const r2 = await classifyChatBuildIntent({ prompt: "Create a task for Friday's demo", existingSpaces });
  assert.equal(r2.zone, 'non_build');
  assert.equal(r2.intent, 'non_build');

  // 3. Question -> non_build
  const r3 = await classifyChatBuildIntent({ prompt: 'Why did you build this table like that?', existingSpaces });
  assert.equal(r3.zone, 'non_build');

  // 4. Implicit multi-part life goal -> grey_zone -> offer_space_card
  const r4 = await classifyChatBuildIntent({
    prompt: "I'm moving to Tokyo next month — flights, apartment hunt, visa paperwork, packing are a mess",
    existingSpaces,
  });
  assert.equal(r4.zone, 'grey_zone');
  assert.equal(r4.intent, 'offer_space_card');

  // 4b. Grey-zone optional Hydrogen classifier override (<250ms)
  const r4b = await classifyChatBuildIntent({
    prompt: 'Make a 3-day packing list',
    existingSpaces,
    llmClassify: async () => 'offer_space_card',
  });
  assert.equal(r4b.zone, 'grey_zone');
  assert.equal(r4b.intent, 'offer_space_card');
  assert.equal(r4b.usedLlm, true);

  // 5. Explicit build -> explicit_build (build_now)
  const r5 = await classifyChatBuildIntent({
    prompt: 'Build me a client invoice and retainer tracker',
    existingSpaces: [{ id: 'spc_notes_1', name: 'Daily Notes' }],
  });
  assert.equal(r5.zone, 'explicit_build');
  assert.equal(r5.intent, 'build_now');

  // 6. Existing space overlap -> reuse_existing
  const r6 = await classifyChatBuildIntent({
    prompt: 'Build an invoice tracker',
    existingSpaces,
  });
  assert.equal(r6.zone, 'reuse_existing');
  assert.equal(r6.intent, 'offer_existing_space');
  assert.equal(r6.matchedSpaceId, 'spc_inv_1');

  // 7. In-space structural modification -> explicit_evolve (evolve_current)
  const r7 = await classifyChatBuildIntent({
    prompt: 'Add a kanban board for invoice status',
    activeSpace: { id: 'spc_inv_1', name: 'Invoice Tracker' },
    existingSpaces,
  });
  assert.equal(r7.zone, 'explicit_evolve');
  assert.equal(r7.intent, 'evolve_current');
  assert.equal(r7.targetSpaceId, 'spc_inv_1');

  // Integration check through runNebulaTurn:
  const store = createV3SpaceStore({ seedSamples: false });

  // A: "Create an email to my landlord" must NOT dispatch any Space build
  const emailTurn = await runNebulaTurn({
    store,
    actor: 'usr_john',
    content: 'Create an email to my landlord',
  });
  assert.equal(emailTurn.dispatchedJobs.length, 0);
  assert.equal(emailTurn.intentGate.zone, 'non_build');

  // B: "Moving to Tokyo..." emits structured action_card ("Shape into a Space") without auto-building
  const tokyoTurn = await runNebulaTurn({
    store,
    actor: 'usr_john',
    content: "I'm moving to Tokyo next month — flights, apartment hunt, visa paperwork, packing are a mess",
  });
  assert.equal(tokyoTurn.dispatchedJobs.length, 0);
  const offerBlock = tokyoTurn.blocks.find((b) => b.type === 'action_card');
  assert.ok(offerBlock, 'Grey-zone goal must emit Shape into a Space action_card');
  assert.equal(offerBlock.confirmLabel, 'Shape into a Space');
  assert.equal(offerBlock.actionKind, 'create_space');

  // C: Explicit build fast-paths directly into builder_subagent without multi-roundtrip tool LLM overhead
  const buildTurn = await runNebulaTurn({
    store,
    actor: 'usr_john',
    content: 'Build me a client invoice and retainer tracker',
  });
  assert.equal(buildTurn.dispatchedJobs.length, 1);
  assert.equal(buildTurn.intentGate.intent, 'build_now');
  assert.ok(buildTurn.blocks.some((b) => b.type === 'build_card'));
});

test('FB-02 Test 5: Memory-Personalized Fast Build + Dual-Grant Safety + Petri Live Events', async () => {
  const spaceStore = createV3SpaceStore({ seedSamples: false });
  const nebulaStore = createNebulaCoreStore({ pool: null });
  spaceStore._nebulaStore = nebulaStore;

  const actor = { id: 'usr_john', name: 'John' };
  const sharedSpace = await spaceStore.createSpace(actor, { name: 'Shared Retreat' });
  const sharedSpaceId = sharedSpace.spaceId;

  // 1. Store personal dietary preference + a shared-space derived fact
  await rememberUnifiedFact({
    spaceStore,
    nebulaStore,
    actor,
    content: 'We are vegetarian and peanut-free',
    ownershipKind: 'user_preference',
    subject: 'user',
    relation: 'diet',
    object: 'vegetarian and peanut-free',
  });
  await rememberUnifiedFact({
    spaceStore,
    nebulaStore,
    actor,
    content: 'Shared Retreat starts on Friday at 4pm',
    ownershipKind: 'space_derived',
    sourceSpaceId: sharedSpaceId,
  });

  // Recall active facts while shared Space is accessible
  const activeFactsBefore = await recallUnifiedContext({
    spaceStore,
    nebulaStore,
    actor,
    query: 'meal planner vegetarian retreat',
    accessibleSpaceIds: [sharedSpaceId],
    limit: 5,
  });
  const factTextsBefore = activeFactsBefore.map((f) => f.summaryText);
  assert.ok(factTextsBefore.some((t) => /vegetarian and peanut-free/i.test(t)));

  // Verify formatMemoryContextBlock cap & formatting
  const memBlock = formatMemoryContextBlock(factTextsBefore);
  assert.ok(memBlock.startsWith('USER PREFERENCES & CONTEXT:'));
  assert.ok(memBlock.includes('We are vegetarian and peanut-free'));
  assert.ok(memBlock.length <= 800);

  // Run fast build with memoryFacts injected and prove prompt injection + personalized vegetarian starter rows
  const capturedBuildPrompts = [];
  const mealFast = await synthesizeSpaceFast({
    prompt: 'Build a weekly meal planner',
    memoryFacts: factTextsBefore,
    env: {
      OPENROUTER_API_KEY: 'sk-or-v1-test-key-1234567890',
      BUILDER_MODEL_CHAIN: 'qwen/qwen-2.5-coder-32b-instruct',
    },
    fetchImpl: async (_url, init) => {
      capturedBuildPrompts.push(JSON.parse(init.body));
      return makeMockOpenRouterResponse({
        name: 'Weekly Meal Planner',
        entities: {
          ent_meals: {
            fields: [
              ['fld_meal', 'string', 1],
              ['fld_day', 'string', 1, ['Mon', 'Tue', 'Wed']],
              ['fld_notes', 'textarea', 0],
            ],
          },
        },
        cards: [
          {
            id: 'crd_meals',
            title: 'Meals',
            blocks: [['table', { entityId: 'ent_meals' }]],
          },
        ],
      });
    },
  });

  const userUsed = capturedBuildPrompts[0].messages.find((m) => m.role === 'user')?.content || '';
  assert.ok(userUsed.includes('USER PREFERENCES & CONTEXT:'), 'Memory block must be injected into builder user prompt');
  assert.ok(userUsed.includes('We are vegetarian and peanut-free'), 'Active fact must appear in builder user prompt');
  assert.ok(mealFast.seedRecords.ent_meals.length >= 3, 'Stage B must hydrate >=3 starter rows');
  const starterJson = JSON.stringify(mealFast.seedRecords.ent_meals).toLowerCase();
  assert.ok(starterJson.includes('vegetarian') || starterJson.includes('chickpea') || starterJson.includes('lentil'));

  // 2. Revoke shared-Space access & supersede user preference -> revoked/superseded facts must be excluded!
  await revokeSpaceMemoryAcrossStores({
    spaceStore,
    nebulaStore,
    spaceId: sharedSpaceId,
    recipientUserId: actor.id,
    revokedBy: 'owner',
  });
  await rememberUnifiedFact({
    spaceStore,
    nebulaStore,
    actor,
    content: 'Actually we switched to vegan and gluten-free',
    ownershipKind: 'user_preference',
    subject: 'user',
    relation: 'diet',
    object: 'vegan and gluten-free',
  });

  const activeAfterRevoke = await recallUnifiedContext({
    spaceStore,
    nebulaStore,
    actor,
    query: '',
    accessibleSpaceIds: [],
    limit: 5,
  });
  const afterTexts = activeAfterRevoke.map((f) => f.summaryText);
  assert.equal(
    afterTexts.some((t) => /Shared Retreat starts/i.test(t)),
    false,
    'Revoked space-derived fact must be excluded'
  );
  assert.equal(
    afterTexts.some((t) => /vegetarian and peanut-free/i.test(t)),
    false,
    'Superseded preference fact must be excluded'
  );
  assert.ok(
    afterTexts.some((t) => /vegan and gluten-free/i.test(t)),
    'New superseding preference must be active'
  );

  // Verify runNebulaTurn fast-path forwards active memoryFacts into builder_subagent
  const dispatchedPayloads = [];
  await runNebulaTurn({
    store: spaceStore,
    nebulaStore,
    actor,
    content: 'Build a dinner meal tracker',
    dispatchJob: async (_s, _a, opts) => {
      dispatchedPayloads.push(opts.payload);
      return { id: 'job_mock_1', status: 'running' };
    },
  });
  assert.equal(dispatchedPayloads.length, 1);
  assert.ok(Array.isArray(dispatchedPayloads[0].memoryFacts));
  assert.equal(
    dispatchedPayloads[0].memoryFacts.some((t) => /Shared Retreat/i.test(t)),
    false,
    'Revoked space fact must NOT leak into fast-build memoryFacts'
  );

  // 3. Petri live progressive updates (layout_init on Stage A, block_patch on Stage B)
  const petriCtx = getOrCreatePetriContext({ store: spaceStore });
  spaceStore._petriContext = petriCtx;

  const job = await dispatchSubAgentJob(spaceStore, actor, {
    kind: 'builder_subagent',
    payload: {
      prompt: 'Build a daily reading tracker',
      memoryFacts: ['Prefer non-fiction'],
    },
  });

  // Poll until background job completes
  let doneJob = null;
  for (let i = 0; i < 40; i++) {
    const active = await spaceStore.listActiveJobs(actor);
    const found = active.find((j) => j.id === job.id);
    if (found && found.status === 'completed') {
      doneJob = found;
      break;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.ok(doneJob, 'Petri-wired builder_subagent job should complete');
  const petriEvents = await petriCtx.petriStore.listSpaceEventsAfter(doneJob.spaceId, 0, 50);
  const deltaTypes = petriEvents.map((e) => e.payloadJson?.deltaType).filter(Boolean);
  assert.ok(deltaTypes.includes('layout_init'), `Expected layout_init Petri event, got ${JSON.stringify(deltaTypes)}`);
  assert.ok(deltaTypes.includes('block_patch'), `Expected block_patch Petri event, got ${JSON.stringify(deltaTypes)}`);
});

test('FB-02 Bonus: widget-synthesizer uses Gemini-primary failover (zero hardcoded OpenRouter URL)', async () => {
  const widgetSrc = await fs.readFile(path.join(V3_DIR, 'widget-synthesizer.js'), 'utf8');
  assert.equal(widgetSrc.includes('openrouter.ai/api'), false, 'widget-synthesizer must delegate to nebula-llm.js');

  let geminiCalled = false;
  const widget = await synthesizeCustomWidget({
    prompt: 'Build a budget split widget',
    title: 'Budget Split',
    entities: {
      ent_expenses: {
        label: 'Expenses',
        fields: { fld_name: { slug: 'name', type: 'string', label: 'Item', required: true } },
      },
    },
    env: {
      PRIMARY_LLM_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'gm-test-key-1234567890',
    },
    geminiClientImpl: {
      models: {
        async generateContent() {
          geminiCalled = true;
          return {
            text: '<!doctype html><html><body><div id="app">OK</div><script>async function boot(){await window.__spaceMango.listRecords({entityId:"ent_expenses"});window.__spaceMango.ready();}boot();</script></body></html>',
            usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 30 },
          };
        },
      },
    },
  });

  assert.equal(geminiCalled, true, 'synthesizeCustomWidget must call Gemini when Gemini is primary');
  assert.ok(widget.html.includes('window.__spaceMango.ready'));
});

test('v5.3.1 Regression: "Add a budget tracker card" routes to structural edit, not add_record', async () => {
  const { classifyUserIntent } = await import('../modules/nebula-core/coordinator.js');
  const spaces = [{ spaceId: 'spc_kyoto', name: 'Weekend trip to Kyoto' }];

  const structural = classifyUserIntent({
    promptText: 'Add a budget tracker card',
    spaceId: 'spc_kyoto',
    existingSpaces: spaces,
  });
  assert.equal(structural.intent, 'edit');
  assert.equal(structural.subAction, 'upgrade_space_structure');

  const recordAdd = classifyUserIntent({
    promptText: 'Add milk to groceries',
    spaceId: 'spc_kyoto',
    existingSpaces: spaces,
  });
  assert.equal(recordAdd.intent, 'operate');
  assert.equal(recordAdd.subAction, 'add_record');
});

test('v5.3.1 Regression: normalizeSynthesizedDocument eliminates field_1 headers and repetitive starter rows', () => {
  const doc = normalizeSynthesizedDocument({
    format: 'space-mango-document',
    version: '4.0',
    name: 'Weekend trip to Kyoto',
    entities: {
      ent_places: {
        slug: 'places',
        label: 'Places to Visit',
        fields: [
          { label: 'Place Name', type: 'string', required: true },
          { id: 'field_2', type: 'string' },
          { label: 'District', type: 'string' },
          { label: 'Estimated Cost', type: 'currency' },
        ],
      },
    },
    cards: [{ id: 'crd_places', title: 'Places to Visit', views: [] }],
  });

  const fields = doc.entities.ent_places.fields;
  const labels = Object.values(fields).map((f) => f.label);
  assert.ok(labels.every((l) => !/^field_\d+$/i.test(l)), `Found raw field_N label: ${JSON.stringify(labels)}`);
  assert.ok(labels.includes('Place Name'), `Expected Place Name label, got ${JSON.stringify(labels)}`);
  assert.ok(labels.includes('District'), `Expected District label, got ${JSON.stringify(labels)}`);

  const seedRows = doc.seedRecords?.ent_places || [];
  assert.ok(seedRows.length >= 2, 'Expected starter seed rows');
  const firstRowStrings = Object.values(seedRows[0]).filter((v) => typeof v === 'string');
  assert.equal(
    new Set(firstRowStrings).size,
    firstRowStrings.length,
    `Starter row must not repeat identical text across columns: ${JSON.stringify(seedRows[0])}`,
  );
});

test('v5.3.2 Regression: Creative CompactBlueprint auto-heals LLM quirks without wiping to metric-row+table, and 5 domains yield 5 distinct block compositions', async () => {
  const { expandCompactBlueprint } = await import('@space-mango/spec');
  const { synthesizeSpaceFast } = await import('../modules/v3/builder.js');

  // 1. Real-world quirky LLM CompactBlueprint (type aliases, omitted requiredBool, extra block props, string checklist items)
  const quirkyBp = {
    name: 'Kyoto Autumn Escape',
    theme: 'mango',
    entities: {
      ent_stops: {
        label: 'Itinerary Stops',
        fields: [
          ['fld_place', 'text', true],
          ['fld_day', 'date'],
          ['fld_status', 'select', ['Planned', 'Booked', 'Visited']],
          ['fld_cost', 'money', 'USD'],
        ],
      },
    },
    cards: [
      {
        id: 'crd_itinerary',
        title: 'Day-by-Day Route',
        blocks: [
          ['timeline', { entityId: 'stops', dateFieldId: 'day', titleFieldId: 'place', subtitle: 'Ignored extra prop' }],
          ['board', { entityId: 'stops', groupBy: 'status' }],
        ],
      },
      {
        id: 'crd_packing',
        title: 'Budget & Packing',
        blocks: [
          ['progress', { title: 'Trip Budget', queryId: 'qry_auto_budget', max: 2000 }],
          ['chart', { entityId: 'stops', groupBy: 'status', yFieldId: 'cost' }],
          ['checklist', { title: 'Carry-On', items: ['JR Pass voucher', 'ICOCA card', 'Portable charger'], extraKey: 1 }],
        ],
      },
    ],
  };

  const expanded = expandCompactBlueprint(quirkyBp, 'Weekend trip to Kyoto');
  const card1Types = expanded.cards[0].views[0].blocks.map((b) => b.type);
  const card2Types = expanded.cards[1].views[0].blocks.map((b) => b.type);
  assert.deepEqual(card1Types, ['timeline', 'kanban']);
  assert.deepEqual(card2Types, ['progress-bar', 'chart', 'checklist']);

  // 2. Even with zero LLM (env: {}), 5 everyday domains produce 5 distinct primary block signatures + multi-card workspaces
  const domainPrompts = [
    'Weekend trip to Kyoto',
    'Monthly household budget and expense split',
    'Strength workout and daily nutrition log',
    'Favorite sci-fi books and reading ratings',
    'Backyard summer birthday party',
  ];

  const primarySignatures = new Set();
  for (const prompt of domainPrompts) {
    const { document } = await synthesizeSpaceFast({ prompt, env: {} });
    assert.ok(document.cards.length >= 2, `Expected >=2 cards for "${prompt}", got ${document.cards.length}`);
    const sig = document.cards
      .map((c) => `${c.kind || 'data'}:${(c.views?.[0]?.blocks || []).map((b) => b.type).join('+')}`)
      .join('|');
    primarySignatures.add(sig);
  }
  assert.equal(
    primarySignatures.size,
    domainPrompts.length,
    `Expected 5 distinct app compositions across 5 domains, got ${primarySignatures.size}: ${JSON.stringify([...primarySignatures])}`,
  );
});
