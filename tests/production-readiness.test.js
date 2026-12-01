import test from 'node:test';
import assert from 'node:assert/strict';
import { ActionCapabilityRegistry } from '../dist/agent/action-capabilities.js';
import { validateAgentFlowDecision } from '../dist/agent/flow-decision.js';
import { AgentOutputValidator } from '../dist/agent/validator.js';
import { FlowCodec } from '../dist/flow/codec.js';
import { InMemoryFlowCatalog } from '../dist/flow/catalog.js';
import { FlowGraphRuntime, InMemoryFlowGraphStorageAdapter, validateFlowGraphSnapshot } from '../dist/flow/graph.js';
import { FlowPatchCodec } from '../dist/flow/patch-codec.js';
import { FlowRuntime } from '../dist/flow/runtime.js';
import { validateFlowDocument } from '../dist/flow/validate.js';
import { InterfaceRuntime } from '../dist/interface/runtime.js';
import { GENERAL_APP_KIT } from '../dist/kits/general.js';
import { BUSINESS_APP_KIT } from '../dist/kits/business.js';
import { LayoutParser } from '../dist/parser/parser.js';

function canvas(dpr = 1) {
  const surface = { width: 1, height: 1, style: {}, ownerDocument: { defaultView: { devicePixelRatio: dpr } } };
  const ctx = {
    canvas: surface, fillRect() {}, beginPath() {}, rect() {}, clip() {}, roundRect() {}, closePath() {}, moveTo() {}, lineTo() {},
    quadraticCurveTo() {}, fill() {}, stroke() {}, save() {}, restore() {}, setTransform() {}, translate() {},
    fillText() {}, measureText(value) { return { width: String(value).length * 7 }; }
  };
  return { ctx, surface };
}

function actions(...names) { const registry = new ActionCapabilityRegistry(); names.forEach((name) => registry.register(name)); return registry; }

test('strict parser and validator reject unmatched, unknown, and oversized intent', () => {
  const parser = new LayoutParser();
  assert.throws(() => parser.parse("heading-'Title';1]"), /Unmatched/);
  assert.throws(() => parser.parse("heading-'Title';1 unknown"), /Unexpected/);
  assert.throws(() => parser.parse(`box-'${'x'.repeat(20_000)}'`), /character limit/);
  assert.equal(AgentOutputValidator.validate(`box-'${'é'.repeat(140_000)}'`).valid, false);
  assert.equal(AgentOutputValidator.validate("button-'Go';not_valid;unexpected").valid, false);
});

test('flow validators return structured errors for malformed route and revision shapes', () => {
  const flow = FlowRuntime.create('safe', [{ id: 'home', intent: "heading-'Home';1" }]).snapshot();
  const malformed = structuredClone(flow);
  malformed.revisions[0].routes = [null];
  assert.doesNotThrow(() => validateFlowDocument(malformed));
  assert.equal(validateFlowDocument(malformed).valid, false);
  const badRevision = { ...flow, revisions: [null] };
  assert.doesNotThrow(() => validateFlowDocument(badRevision));
  assert.equal(validateFlowDocument(badRevision).valid, false);
  assert.throws(() => FlowCodec.fromJSON(JSON.stringify(badRevision)), /Invalid flow document/);
});

test('flow and patch text codecs preserve escaped intent sentinels and backslash lines', () => {
  const intent = "box-'first\n\\end-intent\nend-intent\nlast'";
  const flow = FlowRuntime.create('escaped', [{ id: 'main', intent }]).snapshot();
  assert.equal(FlowCodec.fromText(FlowCodec.toText(flow)).revisions[0].screens.main.intent, intent);
  const patch = { summary: 'escaped block', upsertScreens: [{ id: 'second', intent }] };
  assert.deepEqual(FlowPatchCodec.fromText(FlowPatchCodec.toText(patch)), patch);
});

test('agent flow decisions can select offered screens but proposals require host authorization', async () => {
  const saved = FlowRuntime.create('saved', [{ id: 'home', intent: "heading-'Home';1" }]).snapshot();
  const catalog = new InMemoryFlowCatalog([saved]);
  const offered = await catalog.list();
  assert.equal((await validateAgentFlowDecision({ kind: 'select', flowId: 'saved', revisionId: offered[0].revisionId, screenId: 'home' }, offered)).valid, true);
  assert.equal((await validateAgentFlowDecision({ kind: 'select', flowId: 'invented', revisionId: offered[0].revisionId, screenId: 'home' }, offered)).valid, false);
  const proposal = FlowRuntime.create('new-flow', [{ id: 'start', intent: "heading-'New';1" }]).snapshot();
  assert.equal((await validateAgentFlowDecision({ kind: 'propose', document: proposal }, offered)).valid, false);
  assert.equal((await validateAgentFlowDecision({ kind: 'propose', document: proposal }, offered, { authorizeProposal: () => true })).valid, true);
});

test('graph reload preserves active flow and action metadata while output values expire into tombstones', async () => {
  let clock = new Date('2026-10-29T00:00:00.000Z'); let sequence = 0;
  const caps = actions('invoice.open');
  const adapter = new InMemoryFlowGraphStorageAdapter();
  const opts = { now: () => clock, createId: () => `g_${++sequence}` };
  const graph = await FlowGraphRuntime.open(adapter, caps, opts);
  const actionId = await graph.recordAction({ flowId: 'billing', revisionId: 'rev_1', screenId: 'home', componentId: 'button_1', actionName: 'invoice.open' });
  await graph.setActiveFlow({ flowId: 'billing', revisionId: 'rev_1', screenId: 'home', screenIds: ['home', 'invoice'] });
  const outputId = await graph.storeOutput({ invoiceId: 'inv-17', total: 46 }, actionId, '2026-10-30T00:00:00.000Z');
  await graph.flush();
  const reopened = await FlowGraphRuntime.open(adapter, caps, opts);
  assert.equal(reopened.readSnapshot().activeFlow.screenId, 'home');
  assert.deepEqual((await reopened.retrieveOutputs([outputId], [outputId]))[0].value, { invoiceId: 'inv-17', total: 46 });
  await assert.rejects(reopened.retrieveOutputs([outputId], []), /allowlisted/);
  clock = new Date('2026-10-30T00:00:00.000Z');
  await assert.rejects(reopened.retrieveOutputs([outputId], [outputId]), /missing or expired/);
  const expired = reopened.readSnapshot();
  assert.equal(expired.outputs.length, 0);
  assert.deepEqual(expired.tombstones[0], { id: outputId, sourceActionId: actionId, expiresAt: '2026-10-30T00:00:00.000Z', deletedAt: '2026-10-30T00:00:00.000Z', reason: 'expired' });
  assert.equal(JSON.stringify(expired.tombstones).includes('invoiceId'), false);
  const action = expired.actions[0];
  assert.equal(Object.hasOwn(action, 'values'), false);
  assert.equal(validateFlowGraphSnapshot({ ...expired, actions: [{ ...action, values: { email: 'private' } }] }).valid, false);
});

test('graph history compaction prunes old unreferenced nodes and preserves active pointers and retained output provenance', async () => {
  let sequence = 0;
  const adapter = new InMemoryFlowGraphStorageAdapter();
  const graph = await FlowGraphRuntime.open(adapter, actions('task.open'), { now: () => new Date('2026-10-01T00:00:00.000Z'), createId: () => `compact_${++sequence}` });
  const firstAction = await graph.recordAction({ flowId: 'tasks', revisionId: 'rev_1', screenId: 'home', componentId: 'button_1', actionName: 'task.open', timestamp: '2026-01-01T00:00:00.000Z' });
  const outputAction = await graph.recordAction({ flowId: 'tasks', revisionId: 'rev_1', screenId: 'home', componentId: 'button_2', actionName: 'task.open', timestamp: '2026-01-02T00:00:00.000Z' });
  await graph.setActiveFlow({ flowId: 'tasks', revisionId: 'rev_1', screenId: 'home', screenIds: ['home'], timestamp: '2026-01-03T00:00:00.000Z' });
  await graph.setActiveFlow({ flowId: 'other', revisionId: 'rev_1', screenId: 'board', screenIds: ['board'], timestamp: '2026-01-04T00:00:00.000Z' });
  await graph.setActiveFlow({ flowId: 'tasks', revisionId: 'rev_1', screenId: 'home', screenIds: ['home'], timestamp: '2026-01-05T00:00:00.000Z' });
  const outputId = await graph.storeOutput({ taskId: 'task-17' }, outputAction, '2026-10-31T00:00:00.000Z');

  const compacted = await graph.compactHistory('2026-10-01T00:00:00.000Z');
  assert.equal(compacted.actionsRemoved, 1);
  assert.equal(compacted.selectionsRemoved, 2);
  assert.equal(compacted.tombstonesRemoved, 0);
  const snapshot = graph.readSnapshot();
  assert.equal(snapshot.activeFlow.flowId, 'tasks');
  assert.equal(snapshot.selections.length, 1);
  assert.deepEqual(snapshot.actions.map((action) => action.id), [outputAction]);
  assert.deepEqual((await graph.retrieveOutputs([outputId], [outputId]))[0].value, { taskId: 'task-17' });

  let now = new Date('2026-10-31T00:00:00.000Z');
  const expiringGraph = await FlowGraphRuntime.open(adapter, actions('task.open'), { now: () => now, createId: () => `compact_${++sequence}` });
  await assert.rejects(expiringGraph.retrieveOutputs([outputId], [outputId]), /missing or expired/);
  now = new Date('2026-11-01T00:00:00.000Z');
  await expiringGraph.purgeExpiredOutputs();
  const compactedExpired = await expiringGraph.compactHistory('2026-11-02T00:00:00.000Z');
  assert.equal(compactedExpired.actionsRemoved, 1);
  assert.equal(compactedExpired.tombstonesRemoved, 1);
  const afterExpiry = expiringGraph.readSnapshot();
  assert.equal(afterExpiry.outputs.length, 0);
  assert.equal(afterExpiry.actions.length, 0);
  assert.equal(afterExpiry.tombstones.length, 0);
  assert.equal(afterExpiry.activeFlow.flowId, 'tasks');
  assert.equal(validateFlowGraphSnapshot(afterExpiry).valid, true);
  await assert.rejects(expiringGraph.compactHistory('not-a-date'), /valid timestamp/);
  assert.equal(snapshot.actions.some((action) => action.id === firstAction), false);
});

test('InterfaceRuntime records registered actions and local route selections without field values', async () => {
  const flow = FlowRuntime.create('checkout', [
    { id: 'start', intent: "input-'Email';email button-'Continue';checkout.continue;primary" },
    { id: 'done', intent: "heading-'Done';1" }
  ], [{ from: 'start', event: 'checkout.continue', to: 'done' }]);
  const caps = actions('checkout.continue');
  const adapter = new InMemoryFlowGraphStorageAdapter();
  const graph = await FlowGraphRuntime.open(adapter, caps);
  const events = [];
  const runtime = new InterfaceRuntime({ flow, graph, actionCapabilities: caps, kits: [BUSINESS_APP_KIT], onEvent: (event) => events.push(event) });
  const { ctx } = canvas();
  const frame = runtime.renderScreen(ctx, 'start', { containerWidth: 360, viewModel: { email: 'not-for-history@example.com' } });
  const button = frame.records.find((record) => record.type === 'button');
  runtime.handlePointerClick(button.bounds[0] + 5, button.bounds[1] + 5);
  runtime.dispatchHostEvent({ kind: 'input', name: 'input.change', screenId: 'done', fieldKey: 'email', value: 'typed-private@example.com', values: { email: 'typed-private@example.com' } });
  await runtime.flushGraphUpdates();
  const snapshot = graph.readSnapshot();
  assert.equal(snapshot.activeFlow.screenId, 'done');
  assert.equal(snapshot.actions.length, 1);
  assert.equal(snapshot.edges.filter((edge) => edge.kind === 'action-selection').length, 1);
  assert.equal(Object.hasOwn(snapshot.actions[0], 'values'), false);
  assert.equal(JSON.stringify(snapshot).includes('@example.com'), false);
  assert.equal(events.some((event) => event.values?.email === 'typed-private@example.com'), true, 'host receives transient input values');
  runtime.dispose();
});

test('tool-backed actions wait on the host and route only on an explicit success event', () => {
  const flow = FlowRuntime.create('host-write', [
    { id: 'form', intent: "card-[ heading-'Edit task';1 input-'Task name';name;text button-'Save';task.save;primary ]" },
    { id: 'done', intent: "heading-'Task saved';1" }
  ], [{ from: 'form', event: 'task.save.succeeded', to: 'done' }]);
  const capabilities = actions('task.save');
  const { ctx } = canvas();
  const events = [];
  const screens = [];
  const intentRequests = [];
  const runtime = new InterfaceRuntime({
    flow, actionCapabilities: capabilities, requireRegisteredActions: true, kits: [BUSINESS_APP_KIT],
    shouldRouteActionLocally: () => false,
    onEvent: (event) => events.push(event),
    onScreenChange: (screenId) => screens.push(screenId),
    onIntentNeeded: (event) => intentRequests.push(event)
  });
  const formFrame = runtime.renderScreen(ctx, 'form', { containerWidth: 360, viewModel: { name: 'Draft task' } });
  const findSave = (records) => {
    for (const record of records) {
      if (record.type === 'button' && record.actionCallback === 'task.save') return record;
      const child = record.children && findSave(record.children);
      if (child) return child;
    }
    return null;
  };
  const save = findSave(formFrame.records);
  assert.ok(save);
  runtime.handlePointerClick(save.bounds[0] + 5, save.bounds[1] + 5);
  assert.equal(runtime.getCurrentFrame(), formFrame, 'the host action does not navigate before its result arrives');
  assert.equal(screens.length, 0);
  assert.equal(events.at(-1).name, 'task.save');

  runtime.dispatchHostEvent({ kind: 'custom', name: 'task.save.failed', screenId: 'form', componentId: save.id, payload: { actionName: 'task.save' } });
  assert.equal(runtime.getCurrentFrame(), formFrame, 'a failure without an explicit failure route keeps the form visible');
  assert.equal(screens.length, 0);
  assert.equal(intentRequests.length, 0, 'an expected failed host result does not ask the agent to revise the flow');

  runtime.dispatchHostEvent({ kind: 'custom', name: 'task.save.succeeded', screenId: 'form', componentId: save.id, payload: { actionName: 'task.save' } });
  assert.equal(screens.at(-1), 'done');
  assert.notEqual(runtime.getCurrentFrame(), formFrame);
  runtime.dispose();
});

test('async collection states stay distinct in Canvas records and accessibility semantics', () => {
  const flow = FlowRuntime.create('view-data-states', [{
    id: 'home', intent: "card-[ list-'Recent';viewModel.records table-'Accounts';viewModel.records;'name' chart-'bar';'Amounts';viewModel.records.amount ]"
  }]);
  const runtime = new InterfaceRuntime({ flow, kits: [GENERAL_APP_KIT, BUSINESS_APP_KIT] });
  const collect = (records, output = []) => {
    for (const record of records || []) { output.push(record); collect(record.children, output); }
    return output;
  };
  const viewCases = [
    { label: 'missing', viewModel: {}, state: 'missing', message: 'Data is unavailable.' },
    { label: 'loading', viewModel: { records: { status: 'loading' } }, state: 'loading', message: 'Loading…' },
    { label: 'error', viewModel: { records: { status: 'error', message: 'Records could not be loaded.' } }, state: 'error', message: 'Records could not be loaded.' },
    { label: 'empty', viewModel: { records: { status: 'ready', data: [] } }, state: 'empty', message: 'No records yet.' },
    { label: 'ready', viewModel: { records: { status: 'ready', data: [{ name: 'Acme', amount: 4 }] } }, state: 'ready' }
  ];

  for (const testCase of viewCases) {
    const frame = runtime.renderScreen(canvas().ctx, 'home', { containerWidth: 480, viewModel: testCase.viewModel });
    const records = collect(frame.records);
    for (const type of ['list', 'table', 'chart']) {
      const record = records.find((candidate) => candidate.type === type);
      assert.ok(record, `${type} record exists for ${testCase.label}`);
      assert.equal(record.meta.dataState, testCase.state, `${type} preserves ${testCase.label} state`);
      if (testCase.message) assert.equal(record.meta.dataMessage, testCase.message, `${type} provides the ${testCase.label} message`);
    }
    if (testCase.label === 'ready') {
      assert.equal(records.find((record) => record.type === 'list').meta.items[0].name, 'Acme');
      assert.equal(records.find((record) => record.type === 'table').meta.rows[0].name, 'Acme');
      assert.deepEqual(records.find((record) => record.type === 'chart').meta.values, [4]);
    }
    const a11y = runtime.getAccessibilityTree();
    const nodes = [];
    const visit = (node) => { nodes.push(node); for (const child of node.children || []) visit(child); };
    visit(a11y.root);
    const statuses = nodes.filter((node) => node.role === 'status');
    if (testCase.state === 'ready') assert.equal(statuses.length, 0);
    else {
      assert.equal(statuses.length, 3, `${testCase.label} state is announced for each collection component`);
      assert.ok(statuses.every((node) => node.label.includes(testCase.message)));
    }
  }
  runtime.dispose();
});

test('late and replayed host results cannot route a different screen or route twice', () => {
  const createFlow = () => FlowRuntime.create('correlated-results', [
    { id: 'form', intent: "heading-'Edit task';1 button-'Save';task.save button-'Back';cancel" },
    { id: 'home', intent: "heading-'Task list';1" },
    { id: 'done', intent: "heading-'Task saved';1" }
  ], [
    { from: 'form', event: 'task.save.succeeded', to: 'done' },
    { from: 'form', event: 'cancel', to: 'home' }
  ]);
  const findAction = (records, name) => {
    for (const record of records) {
      if (record.type === 'button' && record.actionCallback === name) return record;
      const child = record.children && findAction(record.children, name);
      if (child) return child;
    }
    return null;
  };
  const clickAction = (runtime, frame, name) => {
    const record = findAction(frame.records, name);
    assert.ok(record, `find ${name} button`);
    runtime.handlePointerClick(record.bounds[0] + 2, record.bounds[1] + 2);
  };

  const { ctx } = canvas();
  const capabilities = actions('task.save', 'cancel');
  const screens = [];
  const intentRequests = [];
  const replayFlow = createFlow();
  const replayRuntime = new InterfaceRuntime({
    flow: replayFlow, actionCapabilities: capabilities, requireRegisteredActions: true,
    shouldRouteActionLocally: (event) => event.name !== 'task.save',
    onScreenChange: (screenId) => screens.push(screenId),
    onIntentNeeded: (event) => intentRequests.push(event)
  });
  const formFrame = replayRuntime.renderScreen(ctx, 'form', { containerWidth: 400 });
  clickAction(replayRuntime, formFrame, 'task.save');
  const result = { kind: 'custom', name: 'task.save.succeeded', invocationId: 'invoke_once', revisionId: replayFlow.currentRevision().id, screenId: 'form' };
  assert.equal(replayRuntime.dispatchHostEvent(result), 'done');
  assert.equal(replayRuntime.dispatchHostEvent(result), null, 'a duplicate result from the prior screen is stale');
  assert.equal(replayRuntime.getCurrentFrame().records.find((record) => record.type === 'heading')?.text, 'Task saved');
  assert.deepEqual(screens, ['done'], 'duplicate success does not navigate twice');
  assert.equal(intentRequests.length, 0);
  replayRuntime.dispose();

  const staleIntents = [];
  const staleFlow = createFlow();
  const staleRuntime = new InterfaceRuntime({
    flow: staleFlow, actionCapabilities: capabilities, requireRegisteredActions: true,
    shouldRouteActionLocally: (event) => event.name !== 'task.save',
    onIntentNeeded: (event) => staleIntents.push(event)
  });
  const staleForm = staleRuntime.renderScreen(ctx, 'form', { containerWidth: 400 });
  clickAction(staleRuntime, staleForm, 'task.save');
  clickAction(staleRuntime, staleForm, 'cancel');
  assert.equal(staleRuntime.getCurrentFrame().records.find((record) => record.type === 'heading')?.text, 'Task list');
  assert.equal(staleRuntime.dispatchHostEvent({ ...result, revisionId: staleFlow.currentRevision().id }), null);
  assert.equal(staleRuntime.getCurrentFrame().records.find((record) => record.type === 'heading')?.text, 'Task list', 'late success cannot navigate away from the user’s current screen');
  assert.equal(staleIntents.length, 0);
  staleRuntime.dispose();
});

test('multi-entity table selection emits distinct collection identity and selected records', () => {
  const intent = "card-[ table-'Customers';viewModel.customers;'name' table-'Invoices';viewModel.invoices;'code' ]";
  const flow = FlowRuntime.create('multi-selection', [{ id: 'home', intent }]);
  const events = [];
  const runtime = new InterfaceRuntime({ flow, kits: [BUSINESS_APP_KIT], onEvent: (event) => events.push(event) });
  const { ctx } = canvas();
  const frame = runtime.renderScreen(ctx, 'home', {
    containerWidth: 480,
    viewModel: {
      customers: [{ id: 'cus_1', name: 'Acme' }],
      invoices: [{ id: 'inv_1', code: 'INV-A' }]
    }
  });
  const findTables = (records, result = []) => {
    for (const record of records) {
      if (record.type === 'table') result.push(record);
      if (record.children) findTables(record.children, result);
    }
    return result;
  };
  const tables = findTables(frame.records);
  assert.equal(tables.length, 2);
  for (const table of tables) {
    const headerHeight = table.meta.textLayout?.headerHeight || 24;
    runtime.handlePointerClick(table.bounds[0] + 8, table.bounds[1] + 20 + headerHeight - 10);
  }
  assert.deepEqual(events.map((event) => event.payload.collectionKey), ['viewModel.customers', 'viewModel.invoices']);
  assert.deepEqual(events.map((event) => event.value.id), ['cus_1', 'inv_1']);
  assert.notEqual(events[0].componentId, events[1].componentId);
  runtime.dispose();
});

test('collection paging is explicit, local, and Canvas backing pixels follow DPR', () => {
  const flow = FlowRuntime.create('large-list', [{ id: 'home', intent: "list-'Customers';viewModel.customers" }]);
  const events = [];
  const runtime = new InterfaceRuntime({ flow, kits: [GENERAL_APP_KIT], onEvent: (event) => events.push(event) });
  const { ctx, surface } = canvas(2);
  const customers = Array.from({ length: 19 }, (_, index) => `Customer ${index + 1}`);
  const frame = runtime.renderScreen(ctx, 'home', { containerWidth: 360, viewportHeight: 160, viewModel: { customers } });
  const list = frame.records[0];
  assert.equal(list.meta.items.length, 8);
  assert.equal(list.meta.totalItems, 19);
  assert.equal(surface.width, 720);
  assert.equal(surface.height, 320);
  const scrollTop = Math.max(0, frame.containerHeight - 160);
  runtime.setScrollTop(scrollTop);
  runtime.handlePointerClick(340, list.bounds[1] + list.bounds[3] - 8 - scrollTop);
  assert.equal(runtime.getCurrentFrame().records[0].meta.page, 1);
  assert.equal(runtime.getCurrentFrame().records[0].meta.items[0], 'Customer 9');
  assert.equal(events.at(-1).name, 'collection.page');
  runtime.setScrollTop(10_000);
  assert.ok(runtime.getCurrentFrame());
  runtime.renderScreen(ctx, 'home', { containerWidth: 300, viewportHeight: 160, viewModel: { customers } });
  assert.equal(surface.width, 600);
  assert.equal(surface.style.width, '300px');
  runtime.renderScreen(ctx, 'home', { containerWidth: 500, viewportHeight: 220, viewModel: { customers } });
  assert.equal(surface.width, 1000);
  assert.equal(surface.height, 440);
  assert.equal(surface.style.width, '500px');
  assert.equal(surface.style.height, '220px');
  runtime.dispose();
});
