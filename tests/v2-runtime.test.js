import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentOutputValidator } from '../dist/agent/validator.js';
import { FlowCodec } from '../dist/flow/codec.js';
import { FlowPatchCodec } from '../dist/flow/patch-codec.js';
import { LayoutWorkerClient } from '../dist/engine/layout-worker.js';
import { installLayoutWorker } from '../dist/engine/layout-worker.js';
import { FlowRuntime } from '../dist/flow/runtime.js';
import { InterfaceRuntime } from '../dist/interface/runtime.js';
import { ComponentKitRegistry } from '../dist/kits/registry.js';
import { LayoutParser } from '../dist/parser/parser.js';
import { StreamLexer } from '../dist/parser/stream-lexer.js';
import { ComponentRegistry } from '../dist/extensions/registry.js';
import { PretextAdapter } from '../dist/engine/pretext-adapter.js';
import { VirtualLayoutCompiler } from '../dist/engine/layout-compiler.js';
import { ActionCapabilityRegistry } from '../dist/agent/action-capabilities.js';
import { AccessibilityMirror } from '../dist/a11y/semantic-tree.js';
import { GENERAL_APP_KIT } from '../dist/kits/general.js';
import { BUSINESS_APP_KIT } from '../dist/kits/business.js';

function capabilities(...names) { const registry = new ActionCapabilityRegistry(); names.forEach((name) => registry.register(name)); return registry; }

function canvas() {
  const ctx = {
    fillRect() {}, beginPath() {}, roundRect() {}, closePath() {}, moveTo() {}, lineTo() {},
    quadraticCurveTo() {}, fill() {}, stroke() {}, save() {}, restore() {}, setTransform() {},
    fillText() {}, measureText(value) { return { width: String(value).length * 7 }; }
  };
  return ctx;
}

test('V2 lexer preserves tokens over every chunk split and rejects unknown source', () => {
  const source = "card-[ heading-'Welcome';1 row-[ input-'Email';email;email button-'Continue';submit;primary ] ]";
  for (let split = 0; split <= source.length; split++) {
    const lexer = new StreamLexer();
    const tokens = [...lexer.push(source.slice(0, split)), ...lexer.push(source.slice(split)), ...lexer.flush()];
    assert.equal(tokens.some((token) => token.type === 'ERROR'), false, `split ${split}`);
    assert.equal(tokens.filter((token) => token.type === 'BUTTON').length, 1, `split ${split}`);
    assert.equal(tokens.find((token) => token.type === 'BUTTON').parts[1], 'submit', `split ${split}`);
  }
  assert.equal(AgentOutputValidator.validate("hello box-'ok'").valid, false);
  assert.equal(AgentOutputValidator.validate("input-'First';name;text input-'Second';name;text").valid, false);
});

test('General and Business kit grammar parses lists, tables, charts, search, tabs, and forms', () => {
  const ast = new LayoutParser().parse("search-'Find customer';query tabs-'section';'Customers,Reports' list-'Recent';customers table-'Accounts';accounts;'Name,Status' chart-'bar';'Revenue';revenue checkbox-'Active';active;true").nodes;
  assert.deepEqual(ast.map((node) => node.type), ['search', 'tabs', 'list', 'table', 'chart', 'checkbox']);
  assert.equal(AgentOutputValidator.validate("search-'Find customer';query tabs-'section';'Customers,Reports' list-'Recent';customers table-'Accounts';accounts;'Name,Status' chart-'bar';'Revenue';revenue checkbox-'Active';active;true").valid, true);
});

test('business range control emits numeric input and exposes slider semantics', () => {
  const flow = FlowRuntime.create('pain-checkin', [{ id: 'main', intent: "card-[ range-'Pain score';pain;0;10;4 ]" }]);
  const events = [];
  const runtime = new InterfaceRuntime({ flow, kits: [BUSINESS_APP_KIT], onEvent: event => events.push(event) });
  const frame = runtime.renderScreen(canvas(), 'main', { containerWidth: 360, viewModel: { pain: 4 } });
  const range = frame.records[0].children[0];
  const semantics = runtime.getAccessibilityTree().root.children[0].children[0];
  assert.equal(range.type, 'range');
  assert.equal(semantics.role, 'slider');
  assert.equal(semantics.valueMin, 0);
  assert.equal(semantics.valueMax, 10);
  assert.equal(semantics.value, 4);
  assert.match(new AccessibilityMirror().serializeForScreenReader(runtime.getAccessibilityTree()), /Slider: Pain score, Value: 4, Range: 0 to 10/);
  runtime.handlePointerClick(range.bounds[0] + 8 + (range.bounds[2] - 16) * 0.7, range.bounds[1] + 39);
  assert.equal(events[0].kind, 'input');
  assert.equal(events[0].fieldKey, 'pain');
  assert.equal(events[0].value, 7);
  assert.equal(typeof events[0].value, 'number');
  assert.equal(runtime.getCurrentFrame().records[0].children[0].meta.value, 7);
  runtime.dispose();
});

test('row containers stack flexible cards at phone widths and preserve the minimum width', () => {
  const intent = "card-[ row-[ card-[ heading-'Task';2 box-'Review the plan.' ] card-[ heading-'Conversation';2 box-'Three members are discussing it.' ] ] ]";
  const frame = new VirtualLayoutCompiler().compile(new LayoutParser().parse(intent).nodes, { containerWidth: 360 });
  const row = frame.records[0].children[0];
  const [first, second] = row.children;
  assert.ok(first.bounds[2] >= 220);
  assert.ok(second.bounds[2] >= 220);
  assert.equal(first.bounds[0], second.bounds[0]);
  assert.ok(second.bounds[1] >= first.bounds[1] + first.bounds[3] + 11);
  assert.ok(row.bounds[3] >= first.bounds[3] + second.bounds[3]);

  const wideFrame = new VirtualLayoutCompiler().compile(new LayoutParser().parse(intent).nodes, { containerWidth: 760 });
  const wideRow = wideFrame.records[0].children[0];
  assert.ok(wideRow.children[1].bounds[0] > wideRow.children[0].bounds[0]);
  assert.ok(Math.min(...wideRow.children.map(child => child.bounds[2])) >= 220);
  assert.ok(Math.abs(wideRow.children[0].bounds[1] - wideRow.children[1].bounds[1]) < 1);
});

test('semantic sections preserve their emphasis and readable order at phone widths', () => {
  const intent = "primary-[ heading-'Check in';1 box-'Record today’s score' ] supporting-[ heading-'Recent trend';2 box-'Last week' ] secondary-[ box-'Optional history' ]";
  const frame = new VirtualLayoutCompiler().compile(new LayoutParser().parse(intent).nodes, { containerWidth: 360 });
  assert.deepEqual(frame.records.map(record => record.meta?.semanticRole), ['primary', 'supporting', 'secondary']);
  assert.ok(frame.records[1].bounds[1] >= frame.records[0].bounds[1] + frame.records[0].bounds[3]);
  assert.ok(frame.records[2].bounds[1] >= frame.records[1].bounds[1] + frame.records[1].bounds[3]);
});

test('semantic section roles are named in the accessibility tree', () => {
  const intent = "primary-[ heading-'Main task';1 box-'Do the task' ] supporting-[ box-'Helpful context' ] secondary-[ box-'Optional detail' ]";
  const runtime = new InterfaceRuntime({ flow: FlowRuntime.create('semantic_sections_a11y', [{ id: 'main', intent }]) });
  runtime.renderScreen(canvas(), 'main', { containerWidth: 360 });
  const sections = runtime.getAccessibilityTree().root.children;
  assert.deepEqual(sections.map(section => [section.role, section.label]), [['group', 'primary section'], ['group', 'supporting section'], ['group', 'secondary section']]);
  runtime.dispose();
});

test('flow JSON/text formats round-trip immutable revisions and named routes', () => {
  let n = 0;
  const flow = FlowRuntime.create('crm', [
    { id: 'home', title: 'Home', intent: "heading-'Customers';1" },
    { id: 'detail', title: 'Detail', intent: "heading-'Customer detail';1" }
  ], [{ from: 'home', event: 'open_customer', to: 'detail' }], { createId: () => `rev_${++n}`, now: () => new Date('2026-01-01T00:00:00Z'), canExtend: () => true });
  flow.createBranch('experiment');
  flow.applyPatch({ summary: 'Add search', upsertScreens: [{ id: 'search', intent: "search-'Customer';customer_query" }] }, 'experiment');
  const patch = { summary: 'Add details', upsertScreens: [{ id: 'detail2', title: 'Detail 2', intent: "heading-'Details';2\nbox-'end-intent'" }], routes: [{ from: 'home', event: 'open_detail2', to: 'detail2' }] };
  assert.deepEqual(FlowPatchCodec.fromText(FlowPatchCodec.toText(patch)), patch);
  const snapshot = flow.snapshot();
  assert.equal(snapshot.revisions.length, 2);
  assert.equal(snapshot.branches.main, 'rev_1');
  assert.equal(snapshot.branches.experiment, 'rev_2');
  const json = FlowCodec.toJSON(snapshot);
  assert.deepEqual(FlowCodec.fromJSON(json), snapshot);
  const text = FlowCodec.toText(snapshot);
  assert.deepEqual(FlowCodec.fromText(text), snapshot);
  assert.equal(flow.resolve({ screenId: 'home', name: 'open_customer' }).status, 'routed');
  assert.throws(() => new FlowRuntime({ ...snapshot, branches: { ...snapshot.branches, broken: 'missing' } }), /Invalid flow/);
});

test('InterfaceRuntime locally routes a Canvas action to a known screen', () => {
  const flow = FlowRuntime.create('checkout', [
    { id: 'start', intent: "heading-'Ready';1 button-'Continue';continue_checkout" },
    { id: 'next', intent: "heading-'Next step';1" },
    { id: 'done', intent: "heading-'Complete';1" }
  ], [
    { from: 'start', event: 'continue_checkout', to: 'next' },
    { from: 'next', event: 'finish_checkout', to: 'done' }
  ]);
  const events = [];
  const changed = [];
  const intentRequests = [];
  const runtime = new InterfaceRuntime({ flow, actionCapabilities: capabilities('continue_checkout', 'finish_checkout'), onEvent: (event) => events.push(event), onScreenChange: (id) => changed.push(id), onIntentNeeded: (event) => intentRequests.push(event) });
  const frame = runtime.renderScreen(canvas(), 'start', { containerWidth: 360 });
  const button = frame.records.find((record) => record.type === 'button');
  runtime.handlePointerClick(button.bounds[0] + 2, button.bounds[1] + 2);
  assert.equal(events[0].name, 'continue_checkout');
  assert.deepEqual(changed, ['next']);
  assert.equal(runtime.getCurrentFrame().records.find((record) => record.type === 'heading').text, 'Next step', 'a local route redraws the target screen');
  assert.equal(runtime.dispatchHostEvent({ kind: 'custom', name: 'finish_checkout', screenId: 'next' }), 'done');
  assert.equal(runtime.getCurrentFrame().records.find((record) => record.type === 'heading').text, 'Complete', 'host result routes redraw the target screen');
  assert.deepEqual(changed, ['next', 'done']);
  assert.equal(intentRequests.length, 0, 'a known route must not request more agent output');
});

test('registered custom component is host-allowlisted and measured by its host extension', () => {
  const components = new ComponentRegistry();
  components.register({
    type: 'rating',
    agent: {
      description: 'A numeric rating from zero to five.',
      propsSchema: {
        type: 'object', additionalProperties: false, required: ['value'],
        properties: { value: { type: 'integer', minimum: 0, maximum: 5 } }
      }
    },
    validate: (props) => typeof props.value === 'number',
    measure: () => ({ width: 160, height: 48 }), render() {}
  }, true);
  const flow = FlowRuntime.create('custom', [{ id: 'main', intent: "custom-rating;'{\"value\":4}'" }]);
  const runtime = new InterfaceRuntime({ flow, components });
  const frame = runtime.renderScreen(canvas(), 'main', { containerWidth: 320 });
  assert.equal(frame.records[0].type, 'extension');
  assert.equal(frame.records[0].extensionType, 'rating');
  const invalidFlow = FlowRuntime.create('invalid-custom', [{ id: 'main', intent: "custom-rating;'{\"value\":\"4\"}'" }]);
  const invalidRuntime = new InterfaceRuntime({ flow: invalidFlow, components });
  assert.throws(() => invalidRuntime.renderScreen(canvas(), 'main', { containerWidth: 320 }), /must be integer/);
  const denied = new InterfaceRuntime({ flow, components: new ComponentRegistry() });
  assert.throws(() => denied.renderScreen(canvas(), 'main', { containerWidth: 320 }), /not permitted/);
});

test('registered component collection bindings resolve only through the host binding policy', () => {
  const components = new ComponentRegistry();
  components.register({
    type: 'message-feed',
    agent: {
      description: 'A compact message feed.',
      propsSchema: {
        type: 'object', additionalProperties: false, required: ['messages'],
        properties: {
          messages: {
            type: 'array', 'x-binding': 'collection', maxItems: 10,
            items: {
              type: 'object', additionalProperties: false, required: ['author', 'text'],
              properties: { author: { type: 'string' }, text: { type: 'string' } }
            }
          }
        }
      }
    },
    validate: (props) => Array.isArray(props.messages),
    measure: (props) => ({ width: 200, height: (props.messages).length * 24 }), render() {}
  }, true);
  const flow = FlowRuntime.create('bound-component', [{ id: 'main', intent: `custom-message-feed;'${JSON.stringify({ messages: '{{viewModel.messages}}' })}'` }]);
  const bindings = { isAllowed: (path, kind) => path === 'viewModel.messages' && kind === 'collection' };
  const runtime = new InterfaceRuntime({ flow, components, componentBindings: bindings });
  const frame = runtime.renderScreen(canvas(), 'main', { containerWidth: 320, viewModel: { messages: [{ author: 'Mira', text: 'Hello.' }] } });
  assert.deepEqual(frame.records[0].meta.props.messages, [{ author: 'Mira', text: 'Hello.' }]);

  const denied = new InterfaceRuntime({ flow, components });
  assert.throws(() => denied.renderScreen(canvas(), 'main', { containerWidth: 320, viewModel: { messages: [{ author: 'Mira', text: 'Hello.' }] } }), /not offered by the host/);
});


test('app kit use is explicit and workers fall back to local layout', async () => {
  const flow = FlowRuntime.create('kit', [{ id: 'main', intent: "search-'Find';query" }]);
  const runtime = new InterfaceRuntime({ flow });
  assert.throws(() => runtime.renderScreen(canvas(), 'main', { containerWidth: 320 }), /General App Kit/);
  const enabled = new InterfaceRuntime({ flow, kits: [GENERAL_APP_KIT] });
  assert.ok(enabled.renderScreen(canvas(), 'main', { containerWidth: 320 }));

  const fallbackFrame = { records: [], containerWidth: 1, containerHeight: 0, totalWidth: 0, totalHeight: 0, compileTimeMicros: 0 };
  const client = new LayoutWorkerClient();
  assert.equal(await client.compile([], { containerWidth: 1 }, () => fallbackFrame), fallbackFrame);
  client.dispose();
});

test('worker screen pipeline validates, parses, binds and compiles intent', async () => {
  let listener;
  const scope = {
    addEventListener(_type, callback) { listener = callback; },
    postMessage(message) { queueMicrotask(() => workerListener({ data: message })); }
  };
  let workerListener;
  const worker = {
    addEventListener(type, callback) { if (type === 'message') workerListener = callback; },
    removeEventListener() {},
    postMessage(message) { listener({ data: message }); }
  };
  installLayoutWorker(scope);
  const client = new LayoutWorkerClient(worker);
  const frame = await client.compileScreen("heading-'Hello {{user.name}}';1", { user: { name: 'Ada' } }, { containerWidth: 300 }, [], () => { throw new Error('fallback should not run'); });
  assert.equal(frame.records[0].text, 'Hello Ada');
  await assert.rejects(client.compileScreen('unknown-source', {}, { containerWidth: 300 }, [], () => { throw new Error('worker validation must reach fallback'); }));
  client.dispose();
});

test('Pretext preparation is reused and visible Canvas rendering does not measure text', () => {
  const adapter = new PretextAdapter();
  const first = adapter.prepareText('Measured once', '14px sans-serif');
  assert.equal(adapter.prepareText('Measured once', '14px sans-serif'), first);
  let canvasMeasureCalls = 0;
  const ctx = canvas();
  ctx.measureText = () => { canvasMeasureCalls++; return { width: 100 }; };
  const flow = FlowRuntime.create('predom', [{ id: 'main', intent: "box-'This wraps using Pretext.' link-'Read more';docs.open" }]);
  const ui = new InterfaceRuntime({ flow, kits: [GENERAL_APP_KIT], actionCapabilities: capabilities('docs.open') });
  const frame = ui.renderScreen(ctx, 'main', { containerWidth: 180 });
  const box = frame.records.find((record) => record.type === 'box');
  const link = frame.records.find((record) => record.type === 'link');
  assert.ok(box.meta.lines.length > 1);
  assert.equal(typeof link.meta.textWidth, 'number');
  assert.equal(canvasMeasureCalls, 0);
});

test('list items and table cells use Pretext wrapping to size intrinsic rows', () => {
  const nodes = new LayoutParser().parse("list-'Customers';customers table-'Accounts';accounts;'Name,Status'").nodes;
  nodes[0].items = ['A customer name long enough to wrap across several lines'];
  nodes[1].rows = [{ Name: 'An account label that wraps in a narrow column', Status: 'Needs attention' }];
  const frame = new VirtualLayoutCompiler(undefined, undefined, new ComponentKitRegistry([GENERAL_APP_KIT, BUSINESS_APP_KIT])).compile(nodes, { containerWidth: 180 });
  const list = frame.records.find((record) => record.type === 'list');
  const table = frame.records.find((record) => record.type === 'table');
  assert.ok(list.meta.textLayout.itemLines[0].length > 1);
  assert.ok(list.bounds[3] >= 22 + list.meta.textLayout.labelHeight + list.meta.textLayout.rowHeights[0]);
  assert.ok(table.meta.textLayout.cellLines[0][0].length > 1);
  assert.ok(table.bounds[3] >= 20 + table.meta.textLayout.headerHeight + table.meta.textLayout.rowHeights[0]);
});

test('flow table bindings match host record keys case-insensitively', () => {
  const flow = FlowRuntime.create('table-binding', [{ id: 'main', intent: "table-'Customers';viewModel.customers;'Name,Status'" }]);
  const runtime = new InterfaceRuntime({ flow, kits: [BUSINESS_APP_KIT] });
  const frame = runtime.renderScreen(canvas(), 'main', { containerWidth: 320, viewModel: { customers: [{ name: 'Ada Lovelace', status: 'Active' }] } });
  const table = frame.records.find((record) => record.type === 'table');
  assert.equal(table.meta.rows[0].Name, 'Ada Lovelace');
  assert.equal(table.meta.rows[0].Status, 'Active');
});

test('inherited table headers are readable while binding and selection keys stay exact', () => {
  const flow = FlowRuntime.create('readable-headers', [{ id: 'main', intent: "table-'Care';viewModel.records;'last_watered,careIntervalDays'" }]);
  const runtime = new InterfaceRuntime({ flow, kits: [BUSINESS_APP_KIT] });
  const frame = runtime.renderScreen(canvas(), 'main', { containerWidth: 600, viewModel: { records: [{ last_watered: '2026-11-08', careIntervalDays: 7 }] } });
  const table = frame.records.find((record) => record.type === 'table');
  assert.deepEqual(table.meta.columns, ['last_watered', 'careIntervalDays']);
  assert.deepEqual(table.meta.columnLabels, ['Last watered', 'Care Interval Days']);
  assert.equal(table.meta.rows[0].last_watered, '2026-11-08');
  assert.match(new AccessibilityMirror().serializeForScreenReader(runtime.getAccessibilityTree()), /Last watered: 2026-11-08/);
});

test('late Worker layout preserves input entered after layout started', async () => {
  let serverListener,clientListener,pendingResponse;
  const scope={addEventListener(_type,callback){serverListener=callback;},postMessage(message){pendingResponse=message;}};
  const worker={addEventListener(type,callback){if(type==='message')clientListener=callback;},removeEventListener(){},postMessage(message){serverListener({data:message});}};
  installLayoutWorker(scope,[BUSINESS_APP_KIT]);
  const flow=FlowRuntime.create('input-race',[{id:'form',intent:"input-'Name';name button-'Save';record.save;primary"}]);
  const ui=new InterfaceRuntime({flow,kits:[BUSINESS_APP_KIT],layoutWorker:worker,workerIntentThreshold:0,actionCapabilities:capabilities('record.save')});
  ui.renderScreen(canvas(),'form',{containerWidth:320,viewModel:{name:''}});
  const pending=ui.renderScreenAsync(canvas(),'form',{containerWidth:340,viewModel:{name:''}});
  // Simulate the native bridge input callback while a Worker response is delayed.
  ui.emit({kind:'input',name:'input.change',screenId:'form',fieldKey:'name',value:'Fresh input 椅子'});
  clientListener({data:pendingResponse});
  const frame=await pending;
  assert.equal(frame.records.find(record=>record.fieldKey==='name').meta.value,'Fresh input 椅子');
  ui.dispose();
});
