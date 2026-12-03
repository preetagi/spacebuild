import test from 'node:test';
import assert from 'node:assert/strict';
import {
  expandCompactBlueprint,
  getBuilderBlockCatalogEntries,
  selectBlocksForPrompt,
  VALID_BLOCK_TYPES,
  validateSpaceDocumentV3,
} from '@space-mango/spec';
import {
  resolveSpacePersona,
  routePromptToBlockBundle,
} from '../apps/fluid-workspace/modules/v3/intent-block-router.js';
import {
  buildStaticBuilderSystemPrompt,
  buildFastStageAUserPrompt,
  synthesizeSpaceFast,
} from '../apps/fluid-workspace/modules/v3/builder.js';

const CONSUMER_WARM_THEMES = new Set(['warm-cream', 'terracotta', 'sage', 'sunset']);
const ENTERPRISE_CRISP_THEMES = new Set(['slate', 'nordic']);
const TACTILE_BLOCKS = new Set([
  'quick-log',
  'streak-badge',
  'gallery',
  'timeline',
  'checklist',
  'poll',
]);

function collectAllBlocks(doc) {
  const blocks = [];
  for (const card of doc.cards || []) {
    for (const view of card.views || []) {
      const walk = (list) => {
        for (const blk of list || []) {
          blocks.push(blk);
          if (Array.isArray(blk.children)) walk(blk.children);
        }
      };
      walk(view.blocks);
    }
  }
  return blocks;
}

test('PI2-S3-01: all 33 blocks in block-registry have valid personaAffinity and static catalog groups them', () => {
  const allEntries = getBuilderBlockCatalogEntries({ includeLegacy: true });
  assert.equal(allEntries.length, 33, `Expected 33 blocks, got ${allEntries.length}`);
  const validAffinities = new Set(['consumer', 'enterprise', 'universal']);
  for (const entry of allEntries) {
    assert.ok(
      validAffinities.has(entry.personaAffinity),
      `Block "${entry.type}" missing valid personaAffinity: ${entry.personaAffinity}`
    );
  }

  const staticPrompt = buildStaticBuilderSystemPrompt();
  assert.ok(staticPrompt.includes('Consumer-Native:'), 'Missing Consumer-Native group');
  assert.ok(staticPrompt.includes('Enterprise-Native:'), 'Missing Enterprise-Native group');
  assert.ok(staticPrompt.includes('Universal:'), 'Missing Universal group');

  for (const blockType of VALID_BLOCK_TYPES) {
    assert.ok(
      staticPrompt.includes(`"${blockType}"`),
      `Static system prompt missing block signature for "${blockType}"`
    );
  }
});

test('PI2-S3-01 Positive 1: buildStaticBuilderSystemPrompt() is 100% byte-identical across 10 diverse prompts/users and dynamic context lives in user message', async () => {
  const cases = [
    { prompt: 'Plan a trip to Rome', workspaceType: 'personal', memoryFacts: ['Likes espresso'], canonicalBuilderHint: 'city, date' },
    { prompt: 'Q3 Engineering OKRs and key results', workspaceType: 'enterprise', memoryFacts: ['Org: Platform'], canonicalBuilderHint: 'owner, status' },
    { prompt: 'Track my daily workouts and hydration', workspaceType: 'personal', memoryFacts: ['Goal: 3L water'], canonicalBuilderHint: 'minutes' },
    { prompt: 'Vendor SLA compliance and audit tracker', workspaceType: 'enterprise', memoryFacts: ['SOC2 due Q4'], canonicalBuilderHint: 'vendor, sla' },
    { prompt: "Plan my sister's baby shower", workspaceType: 'family', memoryFacts: ['Theme: sage'], canonicalBuilderHint: 'guest, rsvp' },
    { prompt: 'B2B sales pipeline and deal stages', workspaceType: 'team', memoryFacts: ['ACV target $50k'], canonicalBuilderHint: 'stage, amount' },
    { prompt: 'Books I want to read this year', workspaceType: 'personal', memoryFacts: ['Prefers sci-fi'], canonicalBuilderHint: 'author, rating' },
    { prompt: 'Product sprint backlog and bug triage', workspaceType: 'company', memoryFacts: ['2-week sprints'], canonicalBuilderHint: 'severity, assignee' },
    { prompt: 'Freelance client work and personal habit tracker', workspaceType: 'prosumer', memoryFacts: ['Billable rate $150/h'], canonicalBuilderHint: 'client, streak' },
    { prompt: 'Quarterly P&L and departmental budget', workspaceType: 'enterprise', memoryFacts: ['FY26'], canonicalBuilderHint: 'department, variance' },
  ];

  const baseline = buildStaticBuilderSystemPrompt();
  const capturedSystems = [];
  const capturedUsers = [];

  for (const tc of cases) {
    assert.equal(buildStaticBuilderSystemPrompt(), baseline, 'Direct buildStaticBuilderSystemPrompt() must be byte-identical');

    const personaRes = resolveSpacePersona(tc);
    const userMsg = buildFastStageAUserPrompt({
      prompt: tc.prompt,
      title: tc.prompt,
      icon: 'sparkles',
      persona: personaRes.persona,
      routingHint: `Persona: "${personaRes.persona}"`,
      canonicalBuilderHint: tc.canonicalBuilderHint,
      memoryFacts: tc.memoryFacts,
    });
    assert.ok(userMsg.includes(`Persona: ${personaRes.persona}`), 'User message must contain persona');
    assert.ok(userMsg.includes(tc.canonicalBuilderHint), 'User message must contain canonicalBuilderHint');
    assert.ok(userMsg.includes(tc.memoryFacts[0]), 'User message must contain memoryFacts');

    // Verify synthesizeSpaceFast sends the exact static system prompt and dynamic user prompt
    const mockFetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      capturedSystems.push(body.messages[0].content);
      capturedUsers.push(body.messages[1].content);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  name: 'Test Space',
                  entities: { ent_items: { label: 'Items', fields: [['fld_title', 'string', true]] } },
                  cards: [{ id: 'crd_main', title: 'Main', blocks: [['checklist', { title: 'List', items: [{ id: '1', label: 'First', checked: false }] }]] }],
                }),
              },
            },
          ],
        }),
      };
    };

    await synthesizeSpaceFast({
      prompt: tc.prompt,
      workspaceType: tc.workspaceType,
      memoryFacts: tc.memoryFacts,
      canonicalBuilderHint: tc.canonicalBuilderHint,
      env: { OPENROUTER_API_KEY: 'sk-or-v1-test-key-0123456789abcdef', NEBULA_DISABLE_GEMINI: '1' },
      fetchImpl: mockFetch,
    });
  }

  assert.equal(capturedSystems.length, 10);
  for (let i = 0; i < capturedSystems.length; i += 1) {
    assert.equal(capturedSystems[i], baseline, `Captured system prompt #${i} was not byte-identical`);
    assert.ok(capturedUsers[i].includes(cases[i].memoryFacts[0]), `Captured user prompt #${i} missing memoryFacts`);
    assert.ok(capturedUsers[i].includes(cases[i].canonicalBuilderHint), `Captured user prompt #${i} missing canonicalBuilderHint`);
  }
});

test('PI2-S3-01 Positive 2: 6 consumer prompts synthesize warm tactile blocks without corporate KPI tables', async () => {
  const consumerPrompts = [
    'Plan a trip to Rome',
    'Track my daily workouts and hydration',
    'Weekly family meal planner and grocery list',
    "Plan my sister's baby shower",
    'Books I want to read this year',
    'Morning habit streak tracker',
  ];

  for (const prompt of consumerPrompts) {
    const persona = resolveSpacePersona({ prompt });
    assert.equal(persona.persona, 'consumer', `Expected consumer persona for "${prompt}"`);

    const { document } = await synthesizeSpaceFast({ prompt, env: {} });
    const validation = validateSpaceDocumentV3({ spaceId: 'spc_consumer_test', ...document });
    assert.equal(validation.valid, true, `Schema validation failed for "${prompt}": ${validation.errors.join('; ')}`);

    const themeName = typeof document.theme === 'string' ? document.theme : document.theme?.preset;
    assert.ok(
      CONSUMER_WARM_THEMES.has(themeName),
      `Expected warm consumer theme for "${prompt}", got "${themeName}"`
    );

    const blocks = collectAllBlocks(document);
    const blockTypes = blocks.map((b) => b.type);

    assert.ok(
      blockTypes.some((t) => TACTILE_BLOCKS.has(t)),
      `Expected tactile block for "${prompt}", got [${blockTypes.join(', ')}]`
    );
    assert.ok(
      !blockTypes.includes('metric-row') && !blockTypes.includes('table'),
      `Consumer prompt "${prompt}" must not include corporate KPI metric-row/table, got [${blockTypes.join(', ')}]`
    );
    assert.ok(
      document.cards.some((c) => c.social?.reactionsEnabled === true),
      `Expected reactionsEnabled: true for "${prompt}"`
    );
    assert.ok(
      blockTypes.includes('reaction-bar'),
      `Expected reaction-bar block enabled for "${prompt}"`
    );
  }
});

test('PI2-S3-01 Positive 3: 6 enterprise prompts synthesize structured metric-row/filter-bar/table/kanban with reactions off', async () => {
  const enterprisePrompts = [
    'Q3 Engineering OKRs and key results',
    'Vendor SLA compliance and audit tracker',
    'B2B sales pipeline and deal stages',
    'Product sprint backlog and bug triage',
    'Warehouse SKU inventory management',
    'Quarterly P&L and departmental budget',
  ];

  for (const prompt of enterprisePrompts) {
    const persona = resolveSpacePersona({ prompt });
    assert.equal(persona.persona, 'enterprise', `Expected enterprise persona for "${prompt}"`);

    const { document } = await synthesizeSpaceFast({ prompt, env: {} });
    const validation = validateSpaceDocumentV3({ spaceId: 'spc_enterprise_test', ...document });
    assert.equal(validation.valid, true, `Schema validation failed for "${prompt}": ${validation.errors.join('; ')}`);

    const themeName = typeof document.theme === 'string' ? document.theme : document.theme?.preset;
    assert.ok(
      ENTERPRISE_CRISP_THEMES.has(themeName),
      `Expected crisp enterprise theme for "${prompt}", got "${themeName}"`
    );

    const blocks = collectAllBlocks(document);
    const blockTypes = new Set(blocks.map((b) => b.type));
    const hasStructured =
      blockTypes.has('metric-row') ||
      blockTypes.has('filter-bar') ||
      blockTypes.has('table') ||
      blockTypes.has('kanban');
    assert.ok(hasStructured, `Expected structured enterprise blocks for "${prompt}", got [${[...blockTypes].join(', ')}]`);

    for (const blk of blocks) {
      if (blk.type === 'table') {
        assert.equal(blk.props.density, 'compact', `Expected compact table density for "${prompt}"`);
      }
    }

    assert.ok(
      !blockTypes.has('reaction-bar'),
      `Enterprise prompt "${prompt}" must have reaction-bar off unless requested`
    );
    for (const card of document.cards) {
      assert.equal(
        card.social?.reactionsEnabled,
        false,
        `Enterprise card "${card.id}" must have reactionsEnabled: false`
      );
    }
  }
});

test("PI2-S3-01 Negative 1: noisy ontology columns (date, status, amount) do NOT misclassify \"Plan my sister's baby shower\" as enterprise", () => {
  const babyShower = resolveSpacePersona({
    prompt: "Plan my sister's baby shower",
    workspaceType: 'enterprise',
    planTier: 'enterprise',
    ontologyConcepts: ['date', 'status', 'amount', 'owner', 'priority'],
  });
  assert.equal(babyShower.persona, 'consumer');
  assert.equal(babyShower.source, 'prompt');

  const ambiguousNoisy = resolveSpacePersona({
    prompt: 'My personal list',
    ontologyConcepts: ['date', 'status', 'amount'],
  });
  assert.equal(ambiguousNoisy.persona, 'consumer');
});

test('PI2-S3-01 Negative 2: map is never auto-selected for "Plan a trip to Rome" unless explicit coordinates are requested', () => {
  const tripBlocks = selectBlocksForPrompt('Plan a trip to Rome', 16);
  assert.ok(!tripBlocks.includes('map'), `selectBlocksForPrompt should not select map for Rome trip: ${tripBlocks}`);

  const tripRoute = routePromptToBlockBundle('Plan a trip to Rome');
  assert.notEqual(tripRoute.primaryBlock, 'map');
  assert.ok(!tripRoute.recommendedBlocks.includes('map'));

  const coordBlocks = selectBlocksForPrompt('Plot field stops with explicit latitude and longitude coordinates on a map', 16);
  assert.ok(coordBlocks.includes('map'), `selectBlocksForPrompt should select map when explicit lat/lng requested: ${coordBlocks}`);

  const coordRoute = routePromptToBlockBundle('Plot field stops with explicit latitude and longitude coordinates on a map');
  assert.equal(coordRoute.primaryBlock, 'map');
});

test('PI2-S3-01: expandCompactBlueprint enforces deterministic consumer and enterprise guardrails', () => {
  const bp = {
    name: 'Morning Run Log',
    entities: {
      ent_runs: {
        label: 'Runs',
        fields: [
          ['fld_title', 'string', true],
          ['fld_date', 'date', false],
        ],
      },
    },
    queries: {
      qry_count: { entityId: 'ent_runs', aggregate: 'count' },
    },
    cards: [
      {
        id: 'crd_main',
        title: 'Daily Runs',
        blocks: [
          ['metric-row', { items: [{ label: 'Total', queryId: 'qry_count' }] }],
          ['quick-log', { title: 'Log Run', entityId: 'ent_runs', fieldIds: ['fld_title'] }],
          ['table', { title: 'All Runs', entityId: 'ent_runs', fieldIds: ['fld_title', 'fld_date'] }],
          ['reaction-bar', { title: 'Cheers' }],
        ],
      },
    ],
  };

  const consumerDoc = expandCompactBlueprint(bp, 'Morning habit run tracker', { persona: 'consumer' });
  const consumerTypes = collectAllBlocks(consumerDoc).map((b) => b.type);
  assert.ok(CONSUMER_WARM_THEMES.has(consumerDoc.theme));
  assert.ok(consumerTypes.includes('quick-log'));
  assert.ok(!consumerTypes.includes('metric-row'));
  assert.ok(!consumerTypes.includes('table'));
  assert.equal(consumerDoc.cards[0].social.reactionsEnabled, true);

  const enterpriseDoc = expandCompactBlueprint(bp, 'Field inspection log', { persona: 'enterprise' });
  const enterpriseBlocks = collectAllBlocks(enterpriseDoc);
  const enterpriseTypes = enterpriseBlocks.map((b) => b.type);
  assert.ok(ENTERPRISE_CRISP_THEMES.has(enterpriseDoc.theme));
  assert.ok(!enterpriseTypes.includes('reaction-bar'));
  assert.equal(enterpriseDoc.cards[0].social.reactionsEnabled, false);
  const tbl = enterpriseBlocks.find((b) => b.type === 'table');
  assert.equal(tbl.props.density, 'compact');
});
