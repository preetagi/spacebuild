import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_BUILD_SCREEN_CONCURRENCY, createAppBuilder } from '../resources/app-builder.js';
import { validateAppBlueprint, validateAppScreen, routeDiagnostics, compileAppSurface, screenRequirements, blueprintSchemaFor } from '../resources/app-build-contract.js';
import { composeInheritedScreen } from '../resources/app-surface-defaults.js';
import { proposalToState, validateAppletState, CONNECTOR_OPERATIONS } from '../domain.js';

const nav = (event) => ({ event, operation: 'none', entity: null, idField: null, filterFields: null, successScreen: null, query: null, resultKey: null });
function blueprint() {
  return {
    name: 'Library', summary: 'Track generic records and their dates.',
    screens: [
      { id: 'home', title: 'Library', purpose: 'Start', actions: ['nav.records'], entities: [] },
      { id: 'records', title: 'Records', purpose: 'Browse', actions: ['nav.add'], entities: ['entries'] },
      { id: 'add', title: 'Add record', purpose: 'Create', actions: ['entry.create', 'nav.records'], entities: ['entries'] },
    ],
    routes: [{ from: 'home', event: 'nav.records', to: 'records' }, { from: 'records', event: 'nav.add', to: 'add' }, { from: 'add', event: 'nav.records', to: 'records' }],
    entities: [{ name: 'entries', label: 'Record', fields: [
      { name: 'title', label: 'Title', type: 'string', required: true, options: null },
      { name: 'observed_on', label: 'Date', type: 'date', required: true, options: null },
      { name: 'quantity', label: 'Quantity', type: 'number', required: false, options: null, minimum: 0, maximum: 100, step: 1 },
    ] }],
    actionBindings: [nav('nav.records'), nav('nav.add'), { event: 'entry.create', operation: 'create', entity: 'entries', idField: null, filterFields: null, successScreen: 'records', query: null, resultKey: null }],
  };
}
const exampleSuggestions = [
  { label: 'Review the key fields', prompt: 'Review the fields and suggest improvements for this app.', description: 'Check that the app captures the details needed for this workflow.' },
  { label: 'Plan the next step', prompt: 'Help plan the next step using this app.', description: 'Turn the initial setup into a practical follow-up.' },
];
function provider(reply, planReply = () => ({ plan: ['Identify the main records and fields.', 'Build the core screens and actions.'], clarifyingQuestions: [], suggestions: exampleSuggestions })) {
  const calls = [];
  return { calls, fetchImpl: async (url, init) => {
    assert.match(url, /chat\/completions$/);
    const request = JSON.parse(init.body);
    assert.equal(request.max_tokens, undefined);
    const planning = request.response_format.json_schema.name === 'space_mango_app_plan';
    if (planning) {
      const output = await planReply(request);
      return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(output) }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    }
    calls.push(request);
    const output = await reply(request, calls.length);
    return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(output) }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  } };
}

test('incomplete app requests pause with a plan and essential question before blueprint or screens', async () => {
  const mock = provider(() => { throw new Error('Blueprint generation must wait for the user.'); }, () => ({
    plan: ['Track renovation scope, quotes, costs, decisions, and milestones.', 'Show budget, buffer, and target finish on the overview.'],
    clarifyingQuestions: ['What are you renovating, and what budget, currency, and finish date should I use?'],
    suggestions: [
      { label: 'Complete project setup', prompt: 'Help me complete the remaining setup for this renovation.', description: 'Fill in missing project details before tracking costs.' },
      { label: 'Work out a budget', prompt: 'Help me work toward a realistic budget before adding figures to the tracker.', description: 'Estimate a realistic budget before entering project figures.' },
    ],
  }));
  const events = [];
  const result = await createAppBuilder({ ...options, fetchImpl: mock.fetchImpl, onProgress: async (event) => events.push(event) }).run({ prompt: 'Help me set up a renovation tracker.' });
  assert.equal(result.status, 'needs_input');
  assert.equal(result.clarifyingQuestions.length, 1);
  assert.equal(result.suggestedPrompts.length, 2);
  assert.equal(result.suggestedPrompts[0].label, 'Complete project setup');
  assert.equal(result.suggestedPrompts[1].prompt, 'Help me work toward a realistic budget before adding figures to the tracker.');
  assert.equal(result.blueprint, null);
  assert.equal(mock.calls.length, 0);
  assert.equal(events.at(-1).type, 'clarification_needed');
});

test('a clarification answer is included in the replanned request before blueprint generation', async () => {
  const bp = blueprint();
  let plannedPrompt = '';
  let blueprintRequest = '';
  const mock = provider((request) => {
    blueprintRequest = request.messages.at(-1).content;
    return bp;
  }, (request) => {
    plannedPrompt = request.messages.at(-1).content;
    return { plan: ['Track the renovation scope, costs, and milestones.', 'Use the supplied budget and currency.'], clarifyingQuestions: [], suggestions: exampleSuggestions };
  });
  const result = await createAppBuilder({ ...options, fetchImpl: mock.fetchImpl }).run({
    prompt: 'Help me set up a renovation tracker. User clarification: kitchen, GBP 25,000, finish by June 2027.',
  });
  assert.equal(result.valid, true);
  assert.match(plannedPrompt, /GBP 25,000/);
  assert.match(blueprintRequest, /supplied budget and currency/);
  assert.equal(result.suggestedPrompts.length, 2);
});
const options = { apiKey: 'synthetic-test-only', model: 'openrouter/free' };

function dietTasks() {
  return [
    {
      id: 'food_review', instructions: 'Estimate one serving and macros. Return only the declared JSON result.', imageField: 'photo',
      inputSchemaJson: JSON.stringify({ type: 'object', additionalProperties: false, required: ['photo'], properties: { photo: { type: 'string', maxLength: 4_300_000 }, notes: { type: 'string', maxLength: 1200 } } }),
      outputSchemaJson: JSON.stringify({ type: 'object', additionalProperties: false, required: ['macros'], properties: { macros: { type: 'object', additionalProperties: false, required: ['calories', 'protein'], properties: { calories: { type: 'number', minimum: 0, maximum: 10000 }, protein: { type: 'number', minimum: 0, maximum: 1000 } } } } })
    },
    {
      id: 'meal_plan', instructions: 'Create a short meal plan that fits the supplied macro targets.',
      inputSchemaJson: JSON.stringify({ type: 'object', additionalProperties: false, required: ['macros'], properties: { macros: { type: 'object', additionalProperties: false, required: ['calories', 'protein'], properties: { calories: { type: 'number', minimum: 0, maximum: 10000 }, protein: { type: 'number', minimum: 0, maximum: 1000 } } } } }),
      outputSchemaJson: JSON.stringify({ type: 'object', additionalProperties: false, required: ['meals'], properties: { meals: { type: 'array', maxItems: 12, items: { type: 'string', maxLength: 800 } } } })
    }
  ];
}

function aiRun(event, taskId, inputBindings = []) {
  return { event, operation: 'ai.run', entity: null, idField: null, filterFields: null, successScreen: null, query: null, resultKey: null, taskId, ...(inputBindings.length ? { inputBindings } : {}) };
}

function dietBlueprint() {
  const bp = blueprint();
  bp.aiTasks = dietTasks();
  bp.screens[0].actions.push('food.review');
  bp.screens[1].actions.push('meal.plan');
  bp.actionBindings.push(aiRun('food.review', 'food_review'));
  bp.actionBindings.push(aiRun('meal.plan', 'meal_plan', [{ inputField: 'macros', sourcePath: 'viewModel.aiTasks.food_review.macros' }]));
  return bp;
}

test('blueprint preflight rejects orphan screens and report metadata on CRUD before screen generation', async () => {
  const bad = blueprint();
  bad.actionBindings[2].resultKey = 'wrong';
  bad.routes = bad.routes.filter((route) => route.to !== 'add');
  const checked = validateAppBlueprint(bad);
  assert.equal(checked.valid, false);
  assert.ok(checked.issues.some((issue) => issue.includes('report/export')));
  assert.ok(checked.routeIssues.some((issue) => issue.code === 'unreachable-screen' && issue.to === 'add'));
  const mock = provider((_request, count) => count === 1 ? bad : blueprint());
  const events = []; const checkpoints = [];
  const result = await createAppBuilder({ ...options, fetchImpl: mock.fetchImpl, onProgress: async (event) => events.push(event), onCheckpoint: async (state) => checkpoints.push(structuredClone(state)) }).run({ prompt: 'Track my library.' });
  assert.equal(result.valid, true);
  assert.deepEqual(mock.calls.map((call) => call.response_format.json_schema.name), ['space_mango_app_blueprint', 'space_mango_repaired_app_blueprint']);
  assert.equal(events.filter((event) => event.type === 'screen_ready' && event.source === 'inherited').length, 3);
  assert.equal(result.metrics.length, 3, 'final activation preserves planning and blueprint model diagnostics');
  assert.ok(result.metrics.every((metric) => metric.promptChars > 0 && metric.schemaChars > 0));
  assert.ok(result.metrics.every((metric) => Number.isFinite(metric.requestStartedAtMs) && Number.isFinite(metric.requestFinishedAtMs)));
  assert.ok(result.metrics.every((metric) => metric.requestedModel === options.model));
  assert.ok(result.metrics.every((metric) => Number.isFinite(metric.firstTokenMs)));
  assert.equal(checkpoints.find((state) => state.blueprint)?.blueprint.entities.length, 1, 'outline event cannot erase full checkpoint contract');
});

test('blueprint schema keeps routine data screens on inherited layouts', () => {
  const properties = blueprintSchemaFor().properties.screens.items.properties;
  assert.match(properties.purpose.description, /Routine browse, list, create\/edit form, report, navigation, and empty-state screens are composed by the host/);
  assert.match(properties.layout.description, /without a screen-model call/);
  assert.match(properties.layout.description, /Domain-specific fields, actions, and copy do not by themselves require custom layout/);
});

test('failed model requests are included in per-build workload telemetry', async () => {
  const events = [];
  const fetchImpl = async () => new Response('provider unavailable', { status: 503 });
  await assert.rejects(createAppBuilder({ ...options, fetchImpl, onProgress: async (event) => events.push(event) }).run({ prompt: 'Track records.' }));
  const measurement = events.find((event) => event.type === 'stage_metrics');
  assert.equal(measurement.stage, 'plan_requirements');
  assert.equal(measurement.failed, true);
  assert.ok(measurement.durationMs >= 0);
  assert.ok(Number.isFinite(measurement.requestStartedAtMs));
  assert.ok(Number.isFinite(measurement.requestFinishedAtMs));
});

test('transient provider stream failures retry the same blueprint stage and retain attempt telemetry', async () => {
  const events = [];
  const statuses = [];
  let calls = 0;
  const fetchImpl = async (url, init) => {
    if (url.includes('/endpoints')) return new Response(JSON.stringify({ data: { endpoints: [] } }), { headers: { 'content-type': 'application/json' } });
    const request = JSON.parse(init.body);
    if (request.response_format.json_schema.name === 'space_mango_app_plan') return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ plan: ['Track records.', 'Build the screens.'], clarifyingQuestions: [], suggestions: exampleSuggestions }) }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    calls++;
    assert.equal(request.messages.at(-1).content.includes('Track my library.'), true);
    if (calls === 1) return new Response('data: ' + JSON.stringify({ error: { message: 'temporary upstream failure' } }) + '\n\n', { headers: { 'content-type': 'text/event-stream' } });
    return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(blueprint()) }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  };
  const result = await createAppBuilder({
    ...options,
    fetchImpl,
    onProgress: async (event) => events.push(event),
    onCheckpoint: async (_state, status) => statuses.push(status),
  }).run({ prompt: 'Track my library.' });
  assert.equal(result.valid, true);
  assert.equal(calls, 2);
  assert.ok(statuses.includes('building'));
  assert.ok(events.some((event) => event.type === 'provider_retry' && event.nextAttempt === 2));
  assert.deepEqual(result.metrics.filter((metric) => metric.stage === 'blueprint').map((metric) => [metric.attempt, metric.failed, metric.failureCode || null]), [
    [1, true, 'provider'], [2, false, null],
  ]);
});

test('transient provider failures stop after the configured retry cap', async () => {
  let calls = 0;
  let lastCheckpoint;
  const fetchImpl = async (url, init) => {
    if (url.includes('/endpoints')) return new Response(JSON.stringify({ data: { endpoints: [] } }), { headers: { 'content-type': 'application/json' } });
    const request = JSON.parse(init.body);
    if (request.response_format.json_schema.name === 'space_mango_app_plan') return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ plan: ['Track records.', 'Build the screens.'], clarifyingQuestions: [], suggestions: exampleSuggestions }) }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    calls++;
    return new Response('data: ' + JSON.stringify({ error: { message: 'temporary upstream failure' } }) + '\n\n', { headers: { 'content-type': 'text/event-stream' } });
  };
  await assert.rejects(createAppBuilder({ ...options, fetchImpl, onCheckpoint: async (state) => { lastCheckpoint = structuredClone(state); } }).run({ prompt: 'Track records.' }), /OpenRouter reported a provider stream error/);
  assert.equal(calls, 3);
  assert.equal(lastCheckpoint.metrics.filter((metric) => metric.failed).length, 3, 'the exhausted attempt is persisted before the server pauses the draft');
});

test('AI task declarations compile into validated persistent action contracts and chain typed JSON outputs', () => {
  const bp = dietBlueprint();
  const checked = validateAppBlueprint(bp);
  assert.equal(checked.valid, true, checked.issues.join('\n'));
  const compiled = compileAppSurface(bp, {}, 'diet_flow');
  assert.equal(compiled.valid, true, compiled.issues.join('\n'));
  const food = compiled.proposal.actionBindings.find((binding) => binding.event === 'food.review');
  const plan = compiled.proposal.actionBindings.find((binding) => binding.event === 'meal.plan');
  assert.deepEqual(Object.keys(food.aiTask.outputSchema.properties), ['macros']);
  assert.equal(food.aiTask.imageField, 'photo');
  assert.deepEqual(plan.inputBindings, { macros: 'viewModel.aiTasks.food_review.macros' });
  const stored = proposalToState(compiled.proposal);
  assert.equal(validateAppletState(stored).valid, true, validateAppletState(stored).issues.join('\n'));
  assert.equal(stored.bindingsByRevision[compiled.proposal.document.revisions.at(-1).id].find((binding) => binding.event === 'meal.plan').aiTask.id, 'meal_plan');
  const contracts = screenRequirements(bp, bp.screens[1]);
  assert.equal(contracts.actions.find((action) => action.event === 'meal.plan').aiTask.id, 'meal_plan');
  assert.deepEqual(contracts.actions.find((action) => action.event === 'meal.plan').inputBindings, { macros: 'viewModel.aiTasks.food_review.macros' });
  assert.equal(blueprintSchemaFor().properties.aiTasks.maxItems, 16);
  assert.ok(blueprintSchemaFor().properties.actionBindings.items.properties.operation.enum.includes('ai.run'));

  const screen = { id: 'home', title: 'Library', intent: "card-[ input-'Food photo';photo;image metric-'Calories';'{{viewModel.aiTasks.food_review.macros.calories}}' button-'Review food';food.review;primary button-'Records';nav.records ]" };
  assert.equal(validateAppScreen(bp, screen).valid, true, validateAppScreen(bp, screen).issues.join('\n'));
  const unknownOutput = { ...screen, intent: screen.intent.replace('macros.calories', 'macros.carbs') };
  assert.ok(validateAppScreen(bp, unknownOutput).issues.some((issue) => issue.includes("unknown view-model binding 'viewModel.aiTasks.food_review.macros.carbs'")));
  const missingPhoto = { ...screen, intent: screen.intent.replace('photo;image', 'photo;text') };
  assert.ok(validateAppScreen(bp, missingPhoto).issues.some((issue) => issue.includes("needs image input 'photo'")));
  const mealScreen = { id: 'records', title: 'Records', intent: "card-[ list-'Meal ideas';viewModel.aiTasks.meal_plan.meals button-'Add';nav.add button-'Plan meals';meal.plan ]" };
  assert.equal(validateAppScreen(bp, mealScreen).valid, true, validateAppScreen(bp, mealScreen).issues.join('\n'));
  const invalidList = { ...mealScreen, intent: mealScreen.intent.replace('meal_plan.meals', 'meal_plan.macros') };
  assert.ok(validateAppScreen(bp, invalidList).issues.some((issue) => issue.includes('list binding must resolve to a declared AI task output array')));
});

test('AI task validation rejects malformed schemas, undeclared tasks, and incompatible output bindings', () => {
  const badJson = dietBlueprint(); badJson.aiTasks[0].inputSchemaJson = '{bad';
  assert.ok(validateAppBlueprint(badJson).issues.some((issue) => issue.includes('valid JSON')));

  const unsafeSchema = dietBlueprint();
  unsafeSchema.aiTasks[0].inputSchemaJson = JSON.stringify({ $ref: 'https://example.test/schema.json', type: 'object', additionalProperties: false, required: [], properties: {} });
  assert.ok(validateAppBlueprint(unsafeSchema).issues.some((issue) => issue.includes('bounded JSON Schema subset')));

  const unknownTask = dietBlueprint(); unknownTask.actionBindings.at(-1).taskId = 'not_declared';
  assert.ok(validateAppBlueprint(unknownTask).issues.some((issue) => issue.includes("refers to undeclared task 'not_declared'")));

  const unknownOutput = dietBlueprint();
  unknownOutput.actionBindings.at(-1).inputBindings[0].sourcePath = 'viewModel.aiTasks.food_review.macros.carbs';
  assert.ok(validateAppBlueprint(unknownOutput).issues.some((issue) => issue.includes('declared output path')));

  const wrongType = dietBlueprint();
  const task = wrongType.aiTasks[1];
  task.inputSchemaJson = JSON.stringify({ type: 'object', additionalProperties: false, required: ['macros'], properties: { macros: { type: 'string' } } });
  assert.ok(validateAppBlueprint(wrongType).issues.some((issue) => issue.includes('source type')));
});

test('inherited blocks use canonical typed widgets and expose functional create controls in unrelated domains', () => {
  for (const name of ['entries', 'inventory', 'checkins']) {
    const bp = blueprint(); bp.entities[0].name = name;
    bp.screens.forEach((screen) => { screen.entities = screen.entities.map(() => name); });
    bp.actionBindings[2].entity = name;
    assert.equal(validateAppBlueprint(bp).valid, true);
    const screen = composeInheritedScreen(bp, bp.screens[2]);
    const checked = validateAppScreen(bp, screen);
    assert.equal(checked.valid, true, checked.issues.join('\n'));
    assert.match(screen.intent, /observed_on;date/);
    assert.match(screen.intent, /range-.*quantity;0;100;0;1/);
    assert.match(screen.intent, /entry.create/);
    assert.doesNotMatch(screen.intent, /table-|metric-|Edit Record/, 'create-only screens inherit the form without repeating the collection view');
    const missing = { ...screen, intent: "heading-'Empty form';1 button-'Add';entry.create button-'Back';nav.records" };
    assert.ok(validateAppScreen(bp, missing).issues.some((issue) => issue.includes("required field 'title'")));
  }
});

test('semantic repair retains compatible completed screens and does not call screen agents', async () => {
  const bp = blueprint();
  const screens = Object.fromEntries(bp.screens.map((screen) => [screen.id, composeInheritedScreen(bp, screen)]));
  const bad = structuredClone(bp); bad.actionBindings[2].resultKey = 'wrong';
  const mock = provider(() => bp);
  const events = [];
  const result = await createAppBuilder({ ...options, fetchImpl: mock.fetchImpl, onProgress: async (event) => events.push(event) }).run({ prompt: 'Track records.', resumeState: { blueprint: bad, screens, screenIndex: 3, repairRound: 0 } });
  assert.equal(result.valid, true);
  assert.equal(mock.calls.length, 1);
  assert.equal(events.filter((event) => event.type === 'screen_started').length, 0);
  assert.deepEqual(result.screens, screens);
});

test('a malformed custom screen is repaired immediately using its previous intent and scoped context', async () => {
  const bp = blueprint(); bp.screens[1].layout = 'custom';
  const valid = composeInheritedScreen(bp, bp.screens[1]);
  const mock = provider((request, count) => {
    if (count === 1) return bp;
    const payload = JSON.parse(request.messages.at(-1).content);
    assert.equal(payload.entities, undefined, 'no duplicate global schema');
    assert.equal(payload.action_bindings, undefined, 'no global action catalog in screen context');
    assert.deepEqual(payload.screen_contract.allowedEvents, ['nav.add']);
    if (count === 2) return { ...valid, intent: "table-'Records';viewModel.entries;'Quantity label' button-'Add';nav.add" };
    assert.match(payload.previous_intent, /Quantity label/);
    assert.ok(payload.repair_issues.some((issue) => issue.includes('Quantity label')));
    return valid;
  });
  const events = [];
  const result = await createAppBuilder({ ...options, fetchImpl: mock.fetchImpl, onProgress: async (event) => events.push(event) }).run({ prompt: 'Track records.' });
  assert.equal(result.valid, true);
  assert.equal(mock.calls.length, 3);
  assert.equal(result.repairRound, 1);
  assert.ok(events.findIndex((event) => event.type === 'screen_check') < events.findIndex((event) => event.type === 'screen_ready' && event.screen.id === 'add'));
});

test('custom screens build concurrently within a fixed limit and publish checkpoints in blueprint order', async () => {
  const bp = blueprint();
  bp.screens.forEach((screen) => { screen.layout = 'custom'; });
  const active = new Set();
  let maxActive = 0;
  const activeAtReady = [];
  const mock = provider(async (request) => {
    const payload = JSON.parse(request.messages.at(-1).content);
    if (request.response_format.json_schema.name === 'space_mango_app_blueprint') return bp;
    const id = payload.screen.id;
    active.add(id);
    maxActive = Math.max(maxActive, active.size);
    await new Promise((resolve) => setTimeout(resolve, id === 'home' ? 5 : id === 'records' ? 40 : 60));
    active.delete(id);
    return composeInheritedScreen(bp, payload.screen);
  });
  const events = [];
  const checkpoints = [];
  const result = await createAppBuilder({
    ...options,
    fetchImpl: mock.fetchImpl,
    onProgress: async (event) => {
      events.push(event);
      if (event.type === 'screen_ready') activeAtReady.push(active.size);
    },
    onCheckpoint: async (state) => checkpoints.push(structuredClone(state)),
  }).run({ prompt: 'Track my library.' });

  assert.equal(result.valid, true);
  assert.equal(maxActive, Math.min(APP_BUILD_SCREEN_CONCURRENCY, bp.screens.length));
  assert.deepEqual(events.filter((event) => event.type === 'screen_ready').map((event) => event.screen.id), bp.screens.map((screen) => screen.id));
  assert.ok(activeAtReady[0] > 0, 'the fastest screen streams into preview before the slowest concurrent request finishes');
  assert.ok(checkpoints.every((state) => !state.screens || Object.keys(state.screens).every((id) => bp.screens.some((screen) => screen.id === id))));
  assert.equal(mock.calls.length, 1 + bp.screens.length);
});

test('all 32 inherited screens complete without the default LangGraph recursion limit or model screen calls', async () => {
  const bp = { name: 'Guide', summary: 'Connected screens', screens: [], routes: [], entities: [], actionBindings: [] };
  for (let index = 0; index < 32; index++) {
    const event = 'nav.' + index;
    bp.screens.push({ id: 's' + index, title: 'Step ' + index, purpose: 'Navigation', entities: [], actions: [event] });
    bp.actionBindings.push(nav(event));
    bp.routes.push({ from: 's' + index, event, to: 's' + ((index + 1) % 32) });
  }
  const mock = provider(() => bp);
  const result = await createAppBuilder({ ...options, fetchImpl: mock.fetchImpl }).run({ prompt: 'Make a guide.' });
  assert.equal(result.valid, true);
  assert.equal(Object.keys(result.screens).length, 32);
  assert.equal(mock.calls.length, 1);
  assert.deepEqual(routeDiagnostics(bp, result.screens), []);
});

test('unavailable provider operations fail preflight rather than expanding capability', () => {
  const bp = blueprint();
  bp.actionBindings[2].operation = 'google_calendar.create';
  assert.equal(validateAppBlueprint(bp).valid, false);
});

test('connector operations enter app build grammar only when the user has that connector capability', () => {
  const all = [...CONNECTOR_OPERATIONS];
  const none = blueprintSchemaFor().properties.actionBindings.items.properties.operation.enum;
  assert.equal(all.some((operation) => none.includes(operation)), false);
  const partial = blueprintSchemaFor(['slack.conversations.list']).properties.actionBindings.items.properties.operation.enum;
  assert.equal(partial.includes('slack.conversations.list'), true);
  assert.equal(partial.includes('notion.search'), false);
  const connected = blueprintSchemaFor(all).properties.actionBindings.items.properties.operation.enum;
  assert.equal(all.every((operation) => connected.includes(operation)), true);
});

test('old checkpoints without screen allowlists are upgraded through semantic repair', async () => {
  const legacy = blueprint();
  legacy.screens.forEach((screen) => { delete screen.actions; delete screen.entities; });
  const mock = provider(() => blueprint());
  const result = await createAppBuilder({ ...options, fetchImpl: mock.fetchImpl }).run({ prompt: 'Continue the library.', resumeState: { blueprint: legacy, screens: {}, repairRound: 0, screenIndex: 0 } });
  assert.equal(result.valid, true);
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].response_format.json_schema.name, 'space_mango_repaired_app_blueprint');
});

test('inherited report blocks derive columns from the validated query output', () => {
  const bp = blueprint();
  const query = { where: [], timeZone: 'UTC', groupBy: { field: 'observed_on', bucket: 'month' }, aggregates: [{ op: 'count', field: null, as: 'count' }], orderBy: [], offset: 0, limit: 100 };
  bp.actionBindings.push({ event: 'entry.report', operation: 'report', entity: 'entries', idField: null, filterFields: null, successScreen: null, query, resultKey: 'monthly' });
  bp.screens[1].actions.push('entry.report');
  assert.equal(validateAppBlueprint(bp).valid, true);
  const screen = composeInheritedScreen(bp, bp.screens[1]);
  assert.match(screen.intent, /viewModel.reports.monthly;'observed_on,count'/);
  const checked = validateAppScreen(bp, screen);
  assert.equal(checked.valid, true, checked.issues.join('\n'));
});

test('persistent custom output failures pause after the bounded repair allowance', async () => {
  const bp = blueprint(); bp.screens[1].layout = 'custom';
  const mock = provider((_request, count) => count === 1 ? bp : { id: 'records', title: 'Records', intent: "table-'Unknown';viewModel.missing;'name'" });
  const result = await createAppBuilder({ ...options, fetchImpl: mock.fetchImpl }).run({ prompt: 'Track records.' });
  assert.equal(result.valid, false);
  assert.equal(result.status, 'paused');
  assert.equal(result.repairRound, 5);
  assert.equal(mock.calls.length, 7, 'one blueprint, one initial custom screen, five focused repairs');
  assert.equal(Object.keys(result.screens).length, 1, 'invalid screen never published as ready');
});
