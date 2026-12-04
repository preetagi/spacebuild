import test from 'node:test';
import assert from 'node:assert/strict';

import { classifyChatBuildIntent, findMatchingExistingSpace } from '../modules/v3/intent-gate.js';
import { getOrCreateAutoOntology } from '../modules/ontology-runtime/auto-ontology.js';
import { createV3SpaceStore } from '../modules/v3/store.js';

function makeSpaceDoc(name, entityId, fields) {
  return {
    format: 'space-mango-document',
    version: '4.0',
    name,
    entities: {
      [entityId]: {
        label: entityId,
        fields: Object.fromEntries(
          fields.map(([id, type = 'string', extra = {}]) => [id, { slug: id, label: id, type, ...extra }])
        ),
      },
    },
    queries: {},
    cards: [
      {
        id: 'main',
        title: name,
        permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        defaultViewId: 'v1',
        views: [{ id: 'v1', label: 'Main', blocks: [] }],
      },
    ],
  };
}

test('PI3-S1-01: Noun-less & nouned build prompts offer existing Space reuse when matching Space exists', async () => {
  const existingSpaces = [
    { id: 'spc_reno', name: 'Home renovation' },
    { id: 'spc_meal', name: 'Meal Planner' },
    { id: 'spc_trip', name: 'Trip Planner' },
  ];

  for (const prompt of ['build home renovation', 'build home renovation app', 'make me home renovation']) {
    const res = await classifyChatBuildIntent({ prompt, existingSpaces });
    assert.equal(res.zone, 'reuse_existing', `Expected reuse_existing for "${prompt}"`);
    assert.equal(res.intent, 'offer_existing_space');
    assert.equal(res.matchedSpaceId, 'spc_reno');
    assert.equal(res.matchedSpaceName, 'Home renovation');
    assert.equal(res.matchReason, 'title_overlap');
  }

  const mealRes = await classifyChatBuildIntent({ prompt: 'create meal prep', existingSpaces });
  assert.equal(mealRes.zone, 'reuse_existing');
  assert.equal(mealRes.intent, 'offer_existing_space');
  assert.equal(mealRes.matchedSpaceId, 'spc_meal');

  const tripRes = await classifyChatBuildIntent({ prompt: 'set up trip planning', existingSpaces });
  assert.equal(tripRes.zone, 'reuse_existing');
  assert.equal(tripRes.intent, 'offer_existing_space');
  assert.equal(tripRes.matchedSpaceId, 'spc_trip');
});

test('PI3-S1-01: Noun-less imperative build prompts route to explicit_build when no existing Space matches', async () => {
  const unrelatedSpaces = [{ id: 'spc_notes', name: 'Daily Notes' }];

  for (const prompt of ['build home renovation', 'create meal prep', 'set up trip planning', 'make me home renovation']) {
    const res = await classifyChatBuildIntent({ prompt, existingSpaces: unrelatedSpaces });
    assert.equal(res.zone, 'explicit_build', `Expected explicit_build for "${prompt}", got ${JSON.stringify(res)}`);
    assert.equal(res.intent, 'build_now');
    assert.equal(res.usedLlm, false);
  }
});

test('PI3-S1-01: "new space" offers reuse while explicit separate-space phrases force explicit_build', async () => {
  const existingSpaces = [{ id: 'spc_reno', name: 'Home renovation' }];

  const reuseRes = await classifyChatBuildIntent({
    prompt: 'build a new home renovation space',
    existingSpaces,
  });
  assert.equal(reuseRes.zone, 'reuse_existing');
  assert.equal(reuseRes.intent, 'offer_existing_space');
  assert.equal(reuseRes.matchedSpaceId, 'spc_reno');

  for (const separatePrompt of [
    'create a separate home renovation space',
    'build another home renovation space',
    'create a brand-new home renovation workspace',
    'create a duplicate home renovation app',
    'create a second home renovation space',
    'create a copy of home renovation space',
  ]) {
    const res = await classifyChatBuildIntent({ prompt: separatePrompt, existingSpaces });
    assert.equal(res.zone, 'explicit_build', `Expected explicit_build for "${separatePrompt}", got ${JSON.stringify(res)}`);
    assert.equal(res.intent, 'build_now');
  }
});

test('PI3-S1-01: findSemanticSpaceMatches matches synonyms, feeds intent-gate reuse, and enforces tenant/actor isolation', async () => {
  const store = createV3SpaceStore({ seedSamples: false });
  const ontology = getOrCreateAutoOntology({ store });
  const owner = { id: 'usr_owner', name: 'Owner' };

  const remodelSpace = await store.createSpace(
    owner,
    makeSpaceDoc('House Remodel', 'renovation_tasks', [
      ['remodel_phase', 'string', { synonyms: ['renovation', 'remodel'] }],
      ['contractor_name', 'string'],
      ['remodel_budget', 'currency'],
    ])
  );
  const grocerySpace = await store.createSpace(
    owner,
    makeSpaceDoc('Pantry Inventory', 'groceries', [
      ['grocery_item', 'string', { synonyms: ['food', 'grocery'] }],
      ['qty', 'number'],
    ])
  );
  const spendSpace = await store.createSpace(
    owner,
    makeSpaceDoc('Cashflow Ledger', 'ledger', [
      ['monthly_spend', 'currency', { synonyms: ['budget', 'spend', 'expense'] }],
    ])
  );

  // Trigger indexing under explicit tenant 'tenant_alpha'
  await ontology.onSpaceCreatedOrUpdated({
    tenantId: 'tenant_alpha',
    actorId: owner.id,
    spaceId: remodelSpace.spaceId,
    document: remodelSpace,
  });
  await ontology.onSpaceCreatedOrUpdated({
    tenantId: 'tenant_alpha',
    actorId: owner.id,
    spaceId: grocerySpace.spaceId,
    document: grocerySpace,
  });
  await ontology.onSpaceCreatedOrUpdated({
    tenantId: 'tenant_alpha',
    actorId: owner.id,
    spaceId: spendSpace.spaceId,
    document: spendSpace,
  });
  await ontology.waitForIdle();

  const existingSpaces = [
    { id: remodelSpace.spaceId, name: 'House Remodel' },
    { id: grocerySpace.spaceId, name: 'Pantry Inventory' },
    { id: spendSpace.spaceId, name: 'Cashflow Ledger' },
  ];

  // 1. remodel/renovation synonym match on "House Remodel"
  const remodelMatches = await ontology.findSemanticSpaceMatches({
    tenantId: 'tenant_alpha',
    actorId: owner.id,
    prompt: 'build home renovation',
    existingSpaces,
  });
  assert.ok(remodelMatches.length >= 1, 'Expected semantic match for House Remodel');
  assert.equal(remodelMatches[0].spaceId, remodelSpace.spaceId);
  assert.equal(remodelMatches[0].spaceName, 'House Remodel');
  assert.ok(remodelMatches[0].score >= 0.35);
  assert.ok(remodelMatches[0].matchedConcepts.length >= 1);

  // Combine with intent-gate: without ontologyMatches, "House Remodel" has 0 title overlap with "build home renovation"
  const titleOnly = findMatchingExistingSpace('build home renovation', existingSpaces);
  assert.equal(titleOnly, null);

  const gateWithOntology = await classifyChatBuildIntent({
    prompt: 'build home renovation',
    existingSpaces,
    ontologyMatches: remodelMatches,
  });
  assert.equal(gateWithOntology.zone, 'reuse_existing');
  assert.equal(gateWithOntology.intent, 'offer_existing_space');
  assert.equal(gateWithOntology.matchedSpaceId, remodelSpace.spaceId);
  assert.equal(gateWithOntology.matchedSpaceName, 'House Remodel');
  assert.equal(gateWithOntology.matchReason, 'semantic_concept_overlap');

  // 2. meal/food/grocery and expense/budget/spend synonyms
  const mealMatches = await ontology.findSemanticSpaceMatches({
    tenantId: 'tenant_alpha',
    actorId: owner.id,
    prompt: 'create meal prep',
    existingSpaces,
  });
  assert.equal(mealMatches[0]?.spaceId, grocerySpace.spaceId);

  const spendMatches = await ontology.findSemanticSpaceMatches({
    tenantId: 'tenant_alpha',
    actorId: owner.id,
    prompt: 'track my expenses',
    existingSpaces,
  });
  assert.equal(spendMatches[0]?.spaceId, spendSpace.spaceId);

  // 3. Actor isolation: non-member outsider receives [] even if existingSpaces is passed
  const outsiderMatches = await ontology.findSemanticSpaceMatches({
    tenantId: 'tenant_alpha',
    actorId: 'usr_outsider',
    prompt: 'build home renovation',
    existingSpaces,
  });
  assert.deepEqual(outsiderMatches, []);

  // 4. Tenant isolation: another tenant receives []
  const otherTenantMatches = await ontology.findSemanticSpaceMatches({
    tenantId: 'tenant_beta',
    actorId: owner.id,
    prompt: 'build home renovation',
    existingSpaces,
  });
  assert.deepEqual(otherTenantMatches, []);
});

test('PI3-S1-01: Zone-0 hard disqualifiers, Zone-2 explicit_evolve, and <1ms fast-path latency are preserved', async () => {
  const existingSpaces = [{ id: 'spc_reno', name: 'Home renovation' }];

  const disqualifiers = [
    ['Create an email to my landlord', 'prose_artifact', 'chat_qa'],
    ['Why did you build this?', 'question', 'chat_qa'],
    ['Remember that I prefer low-VOC paint', 'memory_action', 'non_build'],
    ['Every Monday remind me to review contractors', 'routine_action', 'non_build'],
    ['Share this space with Alex', 'share_action', 'non_build'],
    ['Create a task for Friday', 'single_record_action', 'non_build'],
  ];

  for (const [prompt, expectedReason, expectedIntent] of disqualifiers) {
    const res = await classifyChatBuildIntent({ prompt, existingSpaces, useLiveLlm: false });
    assert.equal(res.zone, 'non_build', `Expected non_build for "${prompt}"`);
    assert.equal(res.reason, expectedReason);
    assert.equal(res.intent, expectedIntent);
    assert.equal(res.usedLlm, false);
  }

  const evolveRes = await classifyChatBuildIntent({
    prompt: 'Add a kanban board for renovation tasks',
    activeSpace: { id: 'spc_reno', name: 'Home renovation' },
    existingSpaces,
    useLiveLlm: false,
  });
  assert.equal(evolveRes.zone, 'explicit_evolve');
  assert.equal(evolveRes.intent, 'evolve_current');

  // Fast-path latency check (< 1ms average when useLiveLlm is false)
  const t0 = performance.now();
  const iterations = 100;
  for (let i = 0; i < iterations; i++) {
    await classifyChatBuildIntent({
      prompt: i % 2 === 0 ? 'build home renovation' : 'Create an email to my landlord',
      existingSpaces,
      useLiveLlm: false,
    });
  }
  const avgMs = (performance.now() - t0) / iterations;
  assert.ok(avgMs < 1, `Expected < 1ms average fast-path latency, got ${avgMs.toFixed(4)}ms`);
});
