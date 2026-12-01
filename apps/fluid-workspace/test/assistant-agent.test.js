import test from 'node:test';
import assert from 'node:assert/strict';
import { planAssistant, grammarProfile } from '../resources/assistant-agent.js';
import { describeGrammar } from '../resources/grammar.js';
import { OPERATION_PINS } from '../resources/contracts.js';
const now = new Date('2026-10-31T23:30:00Z');
const ready = { view: 'today', focus: 'open', sections: ['metrics', 'commitments'], title: null, due_date: null, explanation: 'Show current commitments.' };
const fetchPlan = value => async (url, options) => url.endsWith('/endpoints')
  ? Response.json({ data: { endpoints: [{ supported_parameters: ['response_format', 'structured_outputs'] }] } })
  : Response.json({ id: 'synthetic', model: 'test/assistant', choices: [{ message: { content: typeof value === 'string' ? value : JSON.stringify(value) }, finish_reason: 'stop' }] });

test('deterministic assistant supports explicit capture and timezone-relative dates without writing data', async () => {
  const { plan } = await planAssistant({ prompt: 'Remember to send Acme proposal tomorrow', now, timeZone: 'Asia/Kolkata' });
  assert.equal(plan.view, 'capture'); assert.equal(plan.title, 'send Acme proposal'); assert.equal(plan.due_date, '2026-11-02');
  assert.match(plan.explanation, /save it explicitly/);
  assert.equal((await planAssistant({ prompt: 'add a task to follow up on 2026-11-03', now })).plan.due_date, '2026-11-03');
  await assert.rejects(planAssistant({ prompt: 'remember an item on 2026-02-30', now }), { code: 'INVALID_ARGUMENT' });
});

test('mock view selection, unsupported intents and missing capabilities stay bounded', async () => {
  assert.equal((await planAssistant({ prompt: 'show weekly review', now })).plan.view, 'weekly-review');
  assert.equal((await planAssistant({ prompt: 'show completed commitments', now })).plan.focus, 'completed');
  const unsupported = (await planAssistant({ prompt: 'purchase a yacht', now })).plan;
  assert.equal(unsupported.title, null); assert.match(unsupported.explanation, /supports commitment capture/);
  const unavailable = (await planAssistant({ prompt: 'remember to buy milk', now, availableOperations: [OPERATION_PINS.list] })).plan;
  assert.equal(unavailable.view, 'today'); assert.equal(unavailable.title, null);
  assert.deepEqual((await planAssistant({ prompt: 'prepare tomorrow meetings', now, availableOperations: [OPERATION_PINS.list] })).plan.sections, ['metrics', 'commitments']);
});

test('live assistant negotiates constrained output and excludes private data or credentials from prompts', async () => {
  let sent;
  const fetchImpl = async (url, options) => {
    if (url.endsWith('/endpoints')) return Response.json({ data: { endpoints: [{ supported_parameters: ['response_format', 'structured_outputs'] }] } });
    sent = JSON.parse(options.body);
    return fetchPlan(ready)(url, options);
  };
  const result = await planAssistant({ prompt: 'Show my commitments', connector: 'openrouter', apiKey: 'synthetic-key-only', model: 'test/assistant', fetchImpl, now, privateRecords: [{ secret: 'never-send' }] });
  assert.deepEqual(result.plan, ready); assert.equal(result.timings.attempts.length, 1);
  assert.equal(sent.max_tokens, undefined); assert.equal(sent.provider.require_parameters, true);
  assert.doesNotMatch(JSON.stringify(sent.messages), /synthetic-key-only|never-send/);
  assert.equal(sent.response_format.json_schema.name, 'flow_assistant_plan');
  assert.deepEqual(sent.response_format.json_schema.schema.properties.view.enum, ['today', 'weekly-review', 'capture']);
  assert.doesNotMatch(sent.messages[0].content, /Usable components:/);
});

test('invalid or unauthorized model plans fail closed without a corrective business action', async () => {
  for (const plan of [{ ...ready, handler: 'eval' }, { ...ready, view: 'capture', title: null }, { ...ready, title: 'write without capture' }, '{"view":"today","view":"capture"}']) {
    await assert.rejects(planAssistant({ prompt: 'plan', connector: 'openrouter', apiKey: 'synthetic-key-only', model: 'test/assistant', fetchImpl: fetchPlan(plan), now }), { code: 'INVALID_ARGUMENT' });
  }
  await assert.rejects(planAssistant({ prompt: 'plan', connector: 'openrouter', apiKey: 'synthetic-key-only', model: 'test/assistant', fetchImpl: fetchPlan({ ...ready, sections: ['calendar'] }), availableOperations: [OPERATION_PINS.list], now }), { code: 'CAPABILITY_UNAVAILABLE' });
});

test('assistant cancellation and total deadline abort provider work', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(planAssistant({ prompt: 'plan', signal: controller.signal }), { code: 'CANCELLED' });
  const never = (_url, options) => new Promise((resolve, reject) => {
    if (options.signal.aborted) reject(options.signal.reason);
    else options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
  });
  const keepingAlive = setTimeout(() => {}, 1000);
  try { await assert.rejects(planAssistant({ prompt: 'plan', connector: 'openrouter', apiKey: 'synthetic-key-only', model: 'test/assistant', fetchImpl: never, deadlineMs: 20 }), { code: 'DEADLINE_EXCEEDED' }); }
  finally { clearTimeout(keepingAlive); }
});

test('known navigation stays compact while novel composition receives the generated scoped guide', async () => {
  assert.equal(grammarProfile('Show my commitments'), 'navigate');
  assert.equal(grammarProfile('show weekly review'), 'navigate');
  assert.equal(grammarProfile('Make a dashboard with a status chart and search'), 'compose');
  const offered = [OPERATION_PINS.list.id, OPERATION_PINS.get.id];
  const grammar = describeGrammar({ availableOperations: offered, canWrite: false, calendarAllowed: false });
  const custom = { ...ready, view: 'custom', surface: { title: 'Status overview', intent: "card-[ heading-'Loaded commitments';1 chart-'bar';'Status';viewModel.commitments.status table-'Commitments';viewModel.commitments;'title,due,status' ]" }, grammar_digest: grammar.digest };
  let sent;
  const fetchImpl = async (url, options) => {
    if (url.endsWith('/endpoints')) return fetchPlan(ready)(url, options);
    sent = JSON.parse(options.body);
    return fetchPlan(custom)(url, options);
  };
  const result = await planAssistant({ prompt: 'Make a dashboard with a status chart', mode: 'compose', availableOperations: offered, connector: 'openrouter', apiKey: 'synthetic-key-only', model: 'test/compose', fetchImpl, now });
  assert.deepEqual(result.plan, custom);
  assert.equal(result.timings.grammarProfile, 'compose');
  assert.equal(result.timings.grammarDigest, grammar.digest);
  assert.match(sent.messages[0].content, /Usable components:/);
  assert.match(sent.messages[0].content, /viewModel.commitments/);
  assert.doesNotMatch(sent.messages[0].content, /commitment\.create/);
  assert.equal(sent.max_tokens, undefined);
  assert.deepEqual(sent.response_format.json_schema.schema.properties.view.enum, ['custom']);
  assert.deepEqual(sent.response_format.json_schema.schema.required, Object.keys(sent.response_format.json_schema.schema.properties));
});

test('custom surfaces reject stale grammar, unknown bindings and unavailable actions before returning a plan', async () => {
  const offered = [OPERATION_PINS.list.id];
  const grammar = describeGrammar({ availableOperations: offered });
  const custom = { ...ready, view: 'custom', surface: { title: 'Overview', intent: "table-'Commitments';viewModel.commitments;'title,status'" }, grammar_digest: grammar.digest };
  const run = plan => planAssistant({ prompt: 'custom overview', mode: 'compose', availableOperations: offered, connector: 'openrouter', apiKey: 'synthetic-key-only', model: 'test/reject-compose', fetchImpl: fetchPlan(plan), now });
  await assert.rejects(run({ ...custom, grammar_digest: '0'.repeat(64) }), { code: 'GRAMMAR_STALE' });
  await assert.rejects(run({ ...custom, surface: { title: 'Wrong', intent: "table-'Records';viewModel.privateRecords;'title'" } }), error => error.code === 'INVALID_ARGUMENT' && error.issues.length > 0);
  await assert.rejects(run({ ...custom, surface: { title: 'Wrong', intent: "button-'Create';commitment.create" } }), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(run(ready), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(planAssistant({ prompt: 'overview', mode: 'navigate', availableOperations: offered, connector: 'openrouter', apiKey: 'synthetic-key-only', model: 'test/reject-compose', fetchImpl: fetchPlan(custom), now }), { code: 'INVALID_ARGUMENT' });
});

test('explicit deterministic composition is a validated fixture and remains separate from model timing', async () => {
  const result = await planAssistant({ prompt: 'Show an overview', mode: 'compose', now });
  assert.equal(result.plan.view, 'custom');
  assert.match(result.plan.surface.intent, /table-/);
  assert.equal(result.timings.generationMs, 0);
  assert.match(result.plan.explanation, /fixture/);
  const contextOnly = await planAssistant({ prompt: 'overview', mode: 'compose', availableOperations: [], now });
  assert.equal(contextOnly.plan.view, 'custom');
  assert.doesNotMatch(contextOnly.plan.surface.intent, /viewModel.commitments/);
});
