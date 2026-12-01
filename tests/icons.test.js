import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentOutputValidator, LayoutParser, FlowRuntime, InterfaceRuntime, ICON_NAMES, grammarJsonSchema, drawIcon } from '../dist/index.js';
import { GENERAL_APP_KIT } from '../dist/kits/general.js';

test('named icons share discovery, parsing and validation; untrusted sources fail', () => {
  assert.deepEqual(grammarJsonSchema()['x-icon-names'], ICON_NAMES);
  for (const name of ICON_NAMES) {
    assert.equal(AgentOutputValidator.validate(`icon-${name}`).valid, true, name);
    assert.equal(new LayoutParser().parse(`icon-${name};'Subject'`).nodes[0].name, name);
  }
  for (const name of ['unknown', 'https://example.com/a.svg', '<svg/>', '__proto__']) {
    assert.equal(AgentOutputValidator.validate(`icon-'${name}'`).valid, false, name);
  }
});

test('bundled vectors paint; decorative icons stay out of the semantic tree', t => {
  const previous = globalThis.Path2D;
  globalThis.Path2D = class { constructor(path) { assert.equal(typeof path, 'string'); } };
  t.after(() => { globalThis.Path2D = previous; });
  let strokes = 0;
  const ctx = { save() {}, restore() {}, translate() {}, scale() {}, beginPath() {}, arc() {}, roundRect() {}, moveTo() {}, lineTo() {}, closePath() {}, stroke() { strokes++; }, fillRect() {}, fillText() {} };
  for (const name of ICON_NAMES) drawIcon(ctx, name, 0, 0);
  assert.ok(strokes >= ICON_NAMES.length);
  assert.throws(() => drawIcon(ctx, 'unknown', 0, 0));
  const flow = FlowRuntime.create('icons', [{ id: 'home', intent: "col-[ icon-music icon-book;'Books' ]" }]);
  const runtime = new InterfaceRuntime({ flow, appTheme: 'linen', kits: [GENERAL_APP_KIT] });
  const frame = runtime.renderScreen(ctx, 'home', { containerWidth: 320 });
  assert.equal(frame.records[0].children[0].bounds[3], 32);
  const semantics = runtime.getAccessibilityTree().root.children[0].children;
  assert.equal(semantics.length, 1);
  assert.equal(semantics[0].role, 'image');
  assert.equal(semantics[0].label, 'Books');
  runtime.dispose();
  const missingKit = new InterfaceRuntime({ flow });
  assert.throws(() => missingKit.renderScreen(ctx, 'home', { containerWidth: 320 }), /General App Kit/);
  missingKit.dispose();
});
