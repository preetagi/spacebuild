import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_THEME_SCHEMA, APP_THEME_PRESETS, appRenderTheme, appLayoutTheme, isAppThemePreset, grammarJsonSchema, FlowRuntime, InterfaceRuntime, ActionCapabilityRegistry } from '../dist/index.js';
import { BUSINESS_APP_KIT } from '../dist/kits/business.js';
import { GENERAL_APP_KIT } from '../dist/kits/general.js';

function luminance(hex) {
  const channels = hex.slice(1).match(/../g).map(value => parseInt(value, 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
}
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);

test('canonical app theme presets expose the same grammar schema and readable text tokens', () => {
  assert.deepEqual(grammarJsonSchema()['x-app-theme-contract'].schema, APP_THEME_SCHEMA);
  for (const preset of Object.keys(APP_THEME_PRESETS)) {
    assert.equal(isAppThemePreset(preset), true);
    const theme = appRenderTheme(preset);
    for (const [foreground, background] of [['boxText', 'boxBackground'], ['boxText', 'background'], ['resourceText', 'resourceBackground'], ['buttonText', 'buttonBackground'], ['boxText', 'selectionBackground'], ['buttonText', 'buttonActiveBackground'], ['boxText', 'resourceBackground'], ['dangerText', 'resourceBackground'], ['successText', 'resourceBackground'], ['boxText', 'sectionPrimaryBackground'], ['boxText', 'sectionSupportingBackground'], ['boxText', 'sectionSecondaryBackground']]) {
      assert.ok(contrast(theme[foreground], theme[background]) >= 4.5, `${preset}: ${foreground}/${background}`);
    }
    theme.background = '#000000';
    assert.notEqual(appRenderTheme(preset).background, '#000000', 'Callers cannot mutate registry tokens through returned themes.');
  }
  assert.equal(isAppThemePreset('__proto__'), false);
  assert.throws(() => appRenderTheme('arbitrary-css'));
});

test('paper theme reaches core, business and general controls without changing action or field keys', () => {
  const intent = "card-[ input-'Title';title;text search-'Search';search;'viewModel.items';'title' metric-'Count';1 checkbox-'Done';done;false tabs-view;'All,Open' button-'Save';save;primary ]";
  const actions = new ActionCapabilityRegistry(); actions.register('save');
  const flow = FlowRuntime.create('theme_controls', [{ id: 'home', title: 'Home', intent }], [], { validation: { actions, requireRegisteredActions: true } });
  const theme = appRenderTheme('paper'), painted = [];
  const ctx = { fillRect() { painted.push(this.fillStyle); }, fill() { painted.push(this.fillStyle); }, stroke() {}, beginPath() {}, roundRect() {}, closePath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, save() {}, restore() {}, setTransform() {}, fillText() { painted.push(this.fillStyle); }, measureText(text) { return { width: String(text).length * 7 }; } };
  const runtime = new InterfaceRuntime({ flow, renderTheme: theme, kits: [GENERAL_APP_KIT, BUSINESS_APP_KIT], actionCapabilities: actions });
  const frame = runtime.renderScreen(ctx, 'home', { containerWidth: 600, viewModel: { items: [] } });
  assert.equal(frame.records[0].children.find(item => item.type === 'input').fieldKey, 'title');
  assert.ok(painted.includes(theme.background));
  assert.ok(painted.includes(theme.buttonBackground));
  assert.ok(painted.includes(theme.resourceText));
  for (const darkColor of ['#0d1117', '#161b22', '#30363d', '#8b949e']) assert.equal(painted.includes(darkColor), false, darkColor);
  runtime.dispose();
});

test('compact profiles change geometry and type consistently in sync and async rendering', async () => {
  const actions = new ActionCapabilityRegistry(); actions.register('add');
  const flow = FlowRuntime.create('profile_layout', [{ id: 'home', intent: "card-[ heading-'A useful personal collection';1 box-'A longer description that must wrap without overlapping the next control on a narrow screen.' button-'Add an item';add ]" }], [], { validation: { actions, requireRegisteredActions: true } });
  const heights = [];
  for (const preset of ['linen', 'studio', 'mono']) {
    const tokens = appLayoutTheme(preset);
    assert.ok(tokens.lineHeight >= tokens.fontSize, `${preset} line height uses pixels`);
    const ctx = { fillRect() {}, fill() {}, stroke() {}, beginPath() {}, roundRect() {}, closePath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, save() {}, restore() {}, setTransform() {}, fillText() {} };
    const runtime = new InterfaceRuntime({ flow, appTheme: preset, actionCapabilities: actions });
    const sync = runtime.renderScreen(ctx, 'home', { containerWidth: 320 });
    const asyncFrame = await runtime.renderScreenAsync(ctx, 'home', { containerWidth: 320 });
    assert.deepEqual(asyncFrame.records, sync.records);
    heights.push(sync.containerHeight);
    const children = sync.records[0].children;
    assert.equal(children[0].meta.level, 1);
    for (let i = 1; i < children.length; i++) assert.ok(children[i].bounds[1] >= children[i - 1].bounds[1] + children[i - 1].bounds[3]);
    assert.equal(appRenderTheme(preset).borderRadius, tokens.borderRadius);
    runtime.dispose();
  }
  assert.equal(new Set(heights).size, 3, 'Profiles change rhythm rather than just recoloring the same geometry');
});


test('all app profiles coordinate accessible control boundaries, focus, rhythm and semantic hierarchy', () => {
  assert.deepEqual(Object.keys(APP_THEME_PRESETS).sort(), ['forest', 'linen', 'mango', 'midnight', 'mono', 'paper', 'studio']);
  for (const preset of Object.keys(APP_THEME_PRESETS)) {
    const paint = appRenderTheme(preset), layout = appLayoutTheme(preset);
    assert.ok(layout.fontSize >= 14, preset);
    assert.ok(layout.lineHeight >= layout.fontSize * 1.4, preset);
    assert.ok(layout.lineHeight + layout.buttonPaddingY * 2 >= 44, `${preset}: action target height`);
    assert.equal(layout.borderRadius, paint.borderRadius, preset);
    assert.notEqual(paint.sectionPrimaryBackground, paint.sectionSupportingBackground, `${preset}: primary surface hierarchy`);
    for (const [foreground, background] of [['focusRing', 'background'], ['focusRing', 'resourceBackground'], ['resourceBorder', 'resourceBackground'], ['sectionPrimaryBorder', 'sectionPrimaryBackground']]) {
      assert.ok(contrast(paint[foreground], paint[background]) >= 3, `${preset}: ${foreground}/${background}`);
    }
    layout.gap = 999;
    assert.notEqual(appLayoutTheme(preset).gap, 999, 'Layout profiles are defensive copies.');
  }
});

test('semantic sections paint preset hierarchy while legacy cards and custom themes retain their fallbacks', () => {
  const flow = FlowRuntime.create('theme_sections', [{ id: 'home', intent: "primary-[ box-'Main task' ] supporting-[ box-'Context' ] secondary-[ box-'Optional' ] card-[ box-'Legacy' ]" }]);
  const preset = appRenderTheme('linen');
  const custom = { ...preset };
  for (const key of ['sectionPrimaryBackground', 'sectionPrimaryBorder', 'sectionSupportingBackground', 'sectionSecondaryBackground']) delete custom[key];
  for (const theme of [preset, custom]) {
    const fills = [], strokes = [];
    const ctx = { fillRect() {}, fill() { fills.push(this.fillStyle); }, stroke() { strokes.push(this.strokeStyle); }, beginPath() {}, roundRect() {}, closePath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, save() {}, restore() {}, setTransform() {}, fillText() {} };
    const runtime = new InterfaceRuntime({ flow, renderTheme: theme });
    runtime.renderScreen(ctx, 'home', { containerWidth: 320 });
    assert.deepEqual(fills.filter((_, index) => index % 2 === 0), [
      theme.sectionPrimaryBackground ?? theme.boxBackground,
      theme.sectionSupportingBackground ?? theme.boxBackground,
      theme.sectionSecondaryBackground ?? theme.background,
      theme.boxBackground,
    ], 'Role treatments and legacy card fallback are painted in document order.');
    assert.ok(strokes.includes(theme.sectionPrimaryBorder ?? theme.buttonBackground));
    runtime.dispose();
  }
});
