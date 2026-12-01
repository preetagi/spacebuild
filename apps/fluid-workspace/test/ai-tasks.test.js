import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppBuilder } from '../resources/app-builder.js';
import { runAiTask } from '../resources/ai-task-runtime.js';
import { resourceBindingsForGeneratedApp } from '../resources/service.js';
import { createWorkspaceServer } from '../server.js';

const macroSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    protein_g: { type: 'number', minimum: 0 },
    carbs_g: { type: 'number', minimum: 0 },
    fat_g: { type: 'number', minimum: 0 },
  }, required: ['protein_g', 'carbs_g', 'fat_g'],
};
const dietBlueprint = {
  name: 'Food Notes', summary: 'Review meal photos and plan meals from estimated macros.',
  aiTasks: [
    {
      id: 'food_review', instructions: 'Estimate the food, calories, and macros from the selected photo. Treat the result as an estimate.', imageField: 'photo',
      inputSchemaJson: JSON.stringify({ type: 'object', additionalProperties: false, properties: { photo: { type: 'string', maxLength: 4_300_000 } }, required: ['photo'] }),
      outputSchemaJson: JSON.stringify({ type: 'object', additionalProperties: false, properties: {
        food_name: { type: 'string', maxLength: 120 }, calories: { type: 'integer', minimum: 0, maximum: 10000 }, macros: macroSchema,
      }, required: ['food_name', 'calories', 'macros'] }),
    },
    {
      id: 'meal_plan', instructions: 'Create a practical one-day meal plan that fits the supplied calories and macro estimates.',
      inputSchemaJson: JSON.stringify({ type: 'object', additionalProperties: false, properties: {
        calories: { type: 'integer', minimum: 0, maximum: 10000 }, macros: macroSchema,
      }, required: ['calories', 'macros'] }),
      outputSchemaJson: JSON.stringify({ type: 'object', additionalProperties: false, properties: {
        title: { type: 'string', maxLength: 120 }, meals: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 500 } },
      }, required: ['title', 'meals'] }),
    },
  ],
  screens: [{ id: 'home', title: 'Food Notes', purpose: 'Review a meal photo, then plan meals from the estimated macros.', layout: 'inherited', actions: ['food.review', 'meal.plan'], entities: [] }],
  routes: [], entities: [],
  actionBindings: [
    { event: 'food.review', operation: 'ai.run', taskId: 'food_review', entity: null, idField: null, filterFields: null, successScreen: null, query: null, resultKey: null },
    { event: 'meal.plan', operation: 'ai.run', taskId: 'meal_plan', inputBindings: [
      { inputField: 'calories', sourcePath: 'viewModel.aiTasks.food_review.calories' },
      { inputField: 'macros', sourcePath: 'viewModel.aiTasks.food_review.macros' },
    ], entity: null, idField: null, filterFields: null, successScreen: null, query: null, resultKey: null },
  ],
};

function streamResponse(value) {
  const content = typeof value === 'string' ? value : JSON.stringify(value);
  const frame = JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] });
  return new Response(`data: ${frame}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
}
function blueprintProvider() {
  const calls = [];
  return { calls, fetchImpl: async (url, init) => {
    assert.match(url, /chat\/completions$/);
    const request = JSON.parse(init.body);
    if (request.response_format.json_schema.name === 'space_mango_app_plan') return streamResponse({ plan: ['Track meals and photos.', 'Estimate nutrition and build meal plans from the results.'], clarifyingQuestions: [], suggestions: [
      { label: 'Review nutrition', prompt: 'Review the nutrition estimate.', description: 'Check the meal estimate before planning.' },
      { label: 'Plan meals', prompt: 'Plan meals around the recorded nutrition.', description: 'Use the recorded estimate to shape meal ideas.' },
    ] });
    calls.push(request);
    return streamResponse(dietBlueprint);
  } };
}
function taskProvider(outputs) {
  const calls = [];
  return { calls, fetchImpl: async (url, init) => {
    assert.match(url, /chat\/completions$/);
    calls.push(JSON.parse(init.body));
    return streamResponse(outputs.shift());
  } };
}

const providerOptions = { env: { FLUID_OPENROUTER_API_KEY: 'synthetic-test-only', FLUID_AGENT_MODEL: 'openrouter/free' } };

test('generated-app resource registration leaves host-run AI tasks on the workspace action path', () => {
  const bindings = [
    { event: 'meal.create', operation: 'create', entity: 'meals' },
    { event: 'food.review', operation: 'ai.run', taskId: 'food_review' },
    { event: 'next', operation: 'none' },
  ];
  assert.deepEqual(resourceBindingsForGeneratedApp(bindings), [bindings[0], bindings[2]]);
});

async function buildDietApp() {
  const mock = blueprintProvider();
  const result = await createAppBuilder({ apiKey: 'synthetic-build-test', model: 'openrouter/free', fetchImpl: mock.fetchImpl }).run({ prompt: 'Build a food diary that estimates calories from photos and plans meals from macros.' });
  assert.equal(result.valid, true, JSON.stringify(result.issues));
  assert.equal(mock.calls.length, 1, 'Inherited screens are composed from task contracts without extra model calls.');
  assert.match(result.screens.home.intent, /input-.*;photo;image/);
  assert.match(result.screens.home.intent, /food\.review/);
  assert.match(result.screens.home.intent, /meal\.plan/);
  assert.match(result.screens.home.intent, /viewModel\.aiTasks\.food_review\.calories/);
  assert.match(result.screens.home.intent, /viewModel\.aiTasks\.meal_plan\.meals/);
  return result;
}

test('synthetic test LLM builds and runs image review then macro-based meal planning', async () => {
  const built = await buildDietApp();
  const actionBindings = built.proposal.actionBindings;
  const reviewBinding = actionBindings.find((binding) => binding.event === 'food.review');
  const planBinding = actionBindings.find((binding) => binding.event === 'meal.plan');
  const food = { food_name: 'Apple', calories: 95, macros: { protein_g: 0.5, carbs_g: 25, fat_g: 0.3 } };
  const plan = { title: 'Balanced day', meals: ['Oatmeal and berries', 'Lentil bowl', 'Tofu with vegetables'] };
  const mock = taskProvider([food, plan]);
  const photo = 'data:image/png;base64,aGVsbG8=';
  const reviewResult = await runAiTask(reviewBinding, { photo }, { ...providerOptions, fetchImpl: mock.fetchImpl });
  assert.deepEqual(reviewResult, food);
  const photoContent = mock.calls[0].messages[1].content;
  assert.ok(Array.isArray(photoContent));
  assert.equal(photoContent.find((part) => part.type === 'image_url').image_url.url, photo);
  assert.doesNotMatch(JSON.stringify(mock.calls[0].messages), /Choose a meal plan/);

  const viewModel = { aiTasks: { food_review: reviewResult } };
  const planValues = Object.fromEntries(Object.entries(planBinding.inputBindings).map(([field, path]) => [field, path.split('.').slice(1).reduce((value, part) => value?.[part], viewModel)]));
  const planResult = await runAiTask(planBinding, planValues, { ...providerOptions, fetchImpl: mock.fetchImpl });
  assert.deepEqual(planResult, plan);
  assert.deepEqual(JSON.parse(mock.calls[1].messages[1].content), { calories: 95, macros: food.macros });
  assert.equal(mock.calls.length, 2);
});

test('AI task runtime rejects unsupported image data and invalid model JSON/schema output', async () => {
  const built = await buildDietApp();
  const reviewBinding = built.proposal.actionBindings.find((binding) => binding.event === 'food.review');
  const calls = [];
  const mock = { fetchImpl: async (url, init) => { calls.push(JSON.parse(init.body)); return streamResponse('not-json'); } };
  await assert.rejects(runAiTask(reviewBinding, { photo: 'data:image/svg+xml;base64,PHN2Zz4=' }, { ...providerOptions, fetchImpl: mock.fetchImpl }), { status: 400 });
  assert.equal(calls.length, 0, 'Invalid media is rejected before making a provider request.');
  await assert.rejects(runAiTask(reviewBinding, { photo: 'data:image/png;base64,aGVsbG8=' }, { ...providerOptions, fetchImpl: mock.fetchImpl }), { status: 502, message: /invalid JSON/i });

  mock.fetchImpl = async () => streamResponse({ food_name: 'Apple', calories: 'many', macros: { protein_g: 0.5, carbs_g: 25, fat_g: 0.3 } });
  await assert.rejects(runAiTask(reviewBinding, { photo: 'data:image/png;base64,aGVsbG8=' }, { ...providerOptions, fetchImpl: mock.fetchImpl }), { status: 502, message: /JSON Schema/i });

  const failedProvider = async () => new Response('provider unavailable', { status: 503 });
  await assert.rejects(runAiTask(reviewBinding, { photo: 'data:image/png;base64,aGVsbG8=' }, { ...providerOptions, fetchImpl: failedProvider }), { status: 502, message: /AI task failed/ });
});

test('generated app action dispatch runs image and chained tasks through the host action endpoint', async (t) => {
  const built = await buildDietApp();
  const directory = await mkdtemp(join(tmpdir(), 'fluid-ai-task-http-'));
  const outputs = [
    { food_name: 'Apple', calories: 95, macros: { protein_g: 0.5, carbs_g: 25, fat_g: 0.3 } },
    { title: 'Balanced day', meals: ['Oatmeal and berries'] },
  ];
  const providerCalls = [];
  const server = await createWorkspaceServer({
    env: { FLUID_OPENROUTER_API_KEY: 'synthetic-test-only', FLUID_AGENT_MODEL: 'openrouter/free' },
    databasePath: join(directory, 'workspace.sqlite'),
    agentFetchImpl: async (url, init) => {
      assert.match(url, /chat\/completions$/);
      providerCalls.push(JSON.parse(init.body));
      return streamResponse(outputs.shift());
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections?.();
    await closed;
    await rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function post(path, body) {
    const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }
  const sessionId = `session_ai_${Date.now().toString(36)}`;
  const created = await post('/api/sessions', { id: sessionId, proposal: built.proposal });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const revisionId = created.body.state.document.branches.main;
  const photo = 'data:image/png;base64,aGVsbG8=';
  const reviewed = await post(`/api/sessions/${sessionId}/action`, { event: 'food.review', revisionId, values: { photo } });
  assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
  assert.equal(reviewed.body.result.calories, 95);
  assert.equal(providerCalls[0].messages[1].content.find((part) => part.type === 'image_url').image_url.url, photo);
  const planned = await post(`/api/sessions/${sessionId}/action`, { event: 'meal.plan', revisionId, values: { calories: 95, macros: reviewed.body.result.macros } });
  assert.equal(planned.status, 200, JSON.stringify(planned.body));
  assert.equal(planned.body.result.title, 'Balanced day');
  assert.deepEqual(JSON.parse(providerCalls[1].messages[1].content), { calories: 95, macros: reviewed.body.result.macros });
});
