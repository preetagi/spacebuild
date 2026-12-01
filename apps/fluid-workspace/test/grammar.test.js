import test from 'node:test';
import assert from 'node:assert/strict';
import { COMPONENT_GRAMMAR, COMPONENT_ARGUMENT_ENUMS, STRUCTURAL_GRAMMAR, LayoutParser } from 'zero-dom-virtual-layout';
import { OPERATION_PINS } from '../resources/contracts.js';
import { describeGrammar, grammarGuide, grammarMarkdown, grammarTools, validateWorkspaceSurface, WORKSPACE_SURFACE_LIMITS } from '../resources/grammar.js';

const readPolicy = { availableOperations: [OPERATION_PINS.get, OPERATION_PINS.list] };
const writePolicy = { availableOperations: Object.values(OPERATION_PINS), calendarAllowed: true, canWrite: true };
const surface = intent => ({ title: 'Generated workspace', intent });
const check = (intent, policy = writePolicy) => validateWorkspaceSurface(surface(intent), policy);
const rejected = (intent, code, policy = writePolicy) => {
  const result = check(intent, policy);
  assert.equal(result.valid, false, `Unexpected acceptance of ${intent}`);
  assert.ok(result.issues.length && result.issues.every(issue => typeof issue.code === 'string' && typeof issue.path === 'string' && typeof issue.message === 'string'));
  if (code) assert.ok(result.issues.some(issue => issue.code === code), JSON.stringify(result.issues));
};

test('grammar catalog derives all registered syntax and argument enums from the SDK manifest', () => {
  const catalog = describeGrammar({ topic: 'full', ...writePolicy });
  assert.equal(catalog.grammar_version, 2);
  assert.equal(catalog.catalog_version, 1);
  assert.deepEqual(catalog.enabled_kits, ['core', 'general', 'business']);
  assert.deepEqual(catalog.extensions, []);
  assert.deepEqual(catalog.structure, STRUCTURAL_GRAMMAR);
  assert.equal(catalog.components.length, COMPONENT_GRAMMAR.length + STRUCTURAL_GRAMMAR.length - 1);
  for (const spec of COMPONENT_GRAMMAR) {
    const entry = catalog.components.find(component => component.name === spec.name);
    assert.deepEqual(entry.fields, spec.fields);
    assert.equal(entry.min_args, spec.minArgs);
    assert.equal(entry.max_args, spec.maxArgs);
    assert.equal(entry.kit, spec.kit);
    assert.deepEqual(entry.argument_enums, COMPONENT_ARGUMENT_ENUMS[spec.name] || {});
    assert.equal(entry.syntax, `${spec.prefix}${spec.fields.map((field, index) => `${index ? ';' : ''}<${field}>`).join('')}`);
  }
  for (const name of ['resource', 'custom', 'checkbox', 'toggle', 'range']) assert.equal(catalog.components.find(component => component.name === name).available, false);
  assert.match(catalog.components.find(component => component.name === 'range').unavailable_reason, /numeric form fields/);
  assert.throws(() => describeGrammar({ topic: 'components', components: ['invented'] }), { code: 'INVALID_ARGUMENT' });
});

test('discovery is bounded, metadata-only and uses a stable digest of the effective scope', () => {
  const full = describeGrammar({ topic: 'full', ...writePolicy });
  for (const topic of ['index', 'components', 'bindings', 'actions', 'examples', 'full']) assert.equal(describeGrammar({ topic, ...writePolicy }).digest, full.digest);
  assert.equal(describeGrammar({ topic: 'components', components: ['heading', 'table'], ...writePolicy }).digest, full.digest);
  assert.equal(describeGrammar({ topic: 'full', ...writePolicy, availableOperations: [...writePolicy.availableOperations].reverse() }).digest, full.digest);
  assert.equal(describeGrammar({ topic: 'full', ...writePolicy, privateRecords: [{ private_note: 'must-not-be-published' }] }).digest, full.digest);
  assert.doesNotMatch(JSON.stringify(full), /must-not-be-published/);
  assert.notEqual(describeGrammar({ topic: 'full', ...readPolicy }).digest, full.digest);
  assert.notEqual(describeGrammar({ topic: 'full', ...writePolicy, calendarAllowed: false }).digest, full.digest);
  assert.throws(() => describeGrammar({ topic: 'arbitrary' }), { code: 'INVALID_ARGUMENT' });
  assert.throws(() => describeGrammar({ components: new Array(25).fill('heading') }), { code: 'INVALID_ARGUMENT' });
  assert.throws(() => describeGrammar(null), { code: 'INVALID_ARGUMENT' });
});

test('generated guides contain canonical syntax, enums, typed bindings and scoped actions', () => {
  const guide = grammarGuide(writePolicy);
  const catalog = describeGrammar({ topic: 'full', ...writePolicy });
  assert.match(guide, /button-<label>;<action>;<variant\?>.*primary\|secondary\|danger\|ghost/);
  assert.match(guide, /viewModel\.commitments fields id:string,title:string,due:string,status:string/);
  assert.match(guide, /viewModel\.meetings fields id:string,title:string,when:string/);
  assert.match(guide, /commitment\.create/);
  assert.match(guide, /grammar_digest/);
  assert.match(guide, /number input is unavailable/);
  assert.match(guide, /tabs do not add flow routes/);
  assert.match(guide, new RegExp(catalog.digest));
  assert.match(grammarMarkdown(catalog), /primary \| secondary \| danger \| ghost/);
  assert.doesNotMatch(grammarGuide(readPolicy).split('Allowed actions: ')[1].split('\n')[0], /commitment\.(create|complete|reschedule)|nav\.capture/);
  assert.deepEqual(grammarTools.map(tool => tool.name), ['flow_describe_grammar', 'flow_validate_surface']);
  assert.equal(grammarTools[1].inputSchema.properties.surface.additionalProperties, false);
});

test('every generated example validates under the scope that offered it', () => {
  for (const policy of [{}, readPolicy, writePolicy, { ...readPolicy, availableOperations: [OPERATION_PINS.calendarList], calendarAllowed: true }]) {
    for (const example of describeGrammar({ topic: 'examples', ...policy }).examples) {
      const result = validateWorkspaceSurface(example, policy);
      assert.equal(result.valid, true, `${example.title}: ${JSON.stringify(result.issues)}`);
    }
  }
});

test('quoted strings and escapes survive strict parsing while malformed syntax is rejected', () => {
  const intent = String.raw`card-[ heading-'I\'m ready';1 box-"A \"quote\"; brackets [x]; path C:\\work" ]`;
  assert.equal(check(intent).valid, true);
  const parsed = new LayoutParser().parse(intent);
  assert.equal(parsed.nodes[0].children[0].content, "I'm ready");
  assert.equal(parsed.nodes[0].children[1].content, 'A "quote"; brackets [x]; path C:\\work');
  for (const malformed of ["card-[ heading-'Unclosed';1", "box-'Done' ]", "heading-'Bad level';7", "button-'Bad variant';nav.today;turbo", "unknown-'No'", "```box-'No'```", "box-'Good' junk"]) rejected(malformed, 'INVALID_INTENT');
});

test('unknown bindings and projected item fields fail instead of becoming empty UI', () => {
  for (const intent of [
    "box-'{{viewModel.privateNotes}}'",
    "metric-'Count';'{{viewModel.commitments.title}}'",
    "table-'Records';viewModel.commitments;'title,private_notes'",
    "table-'Records';viewModel.commitments.title;'title'",
    "list-'Records';viewModel.commitments.private_notes",
    "search-'Find';_query;viewModel.commitments;'title,private_notes'",
    "chart-'bar';'Bad';viewModel.commitments.private_notes"
  ]) rejected(intent);
  for (const inherited of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) rejected(`list-'Records';viewModel.${inherited}`, 'UNKNOWN_BINDING');
  assert.equal(check("list-'Titles';viewModel.commitments.title").valid, true);
  assert.equal(check("metric-'Loaded rows';'{{viewModel.commitments.length}}' box-'{{viewModel.selectedTitle}}'").valid, true);
  rejected("box-'{{viewModel.openCount}'", 'INVALID_BINDING');
  rejected("box-'{{viewModel.openCount + 1}}'", 'UNKNOWN_BINDING');
});

test('chart bindings accept declared scalar projections and reject records or scalar counts', () => {
  assert.equal(check("chart-'donut';'Status counts';viewModel.commitments.status table-'Statuses';viewModel.commitments;'title,status'").valid, true);
  assert.equal(check("chart-'bar';'Meeting dates';viewModel.meetings.when list-'Dates';viewModel.meetings.when").valid, true);
  rejected("chart-'bar';'Status';viewModel.commitments.status", 'MISSING_CATEGORY_CONTEXT');
  rejected("chart-'bar';'Status';viewModel.commitments.status table-'Wrong field';viewModel.commitments;'title'", 'MISSING_CATEGORY_CONTEXT');
  rejected("chart-'bar';'Records';viewModel.commitments", 'INVALID_BINDING');
  rejected("chart-'bar';'Count';viewModel.openCount", 'UNKNOWN_BINDING');
  rejected("chart-'bar';'Count';viewModel.commitments.length", 'UNKNOWN_FIELD');
});

test('host actions, field types, assets and extension availability are enforced', () => {
  rejected("button-'Write';arbitrary.execute;primary", 'INVALID_INTENT');
  rejected("input-'Title';invented;text", 'UNKNOWN_FIELD');
  rejected("input-'Title';title;number", 'FIELD_TYPE_MISMATCH');
  rejected("checkbox-'Due';due;false", 'COMPONENT_UNAVAILABLE');
  rejected("range-'Priority';priority;0;10;4", 'COMPONENT_UNAVAILABLE');
  rejected("toggle-'Title';title;true", 'COMPONENT_UNAVAILABLE');
  rejected("resource-'image';'Remote';'https://example.com/a.png'", 'COMPONENT_UNAVAILABLE');
  rejected("custom-'unregistered';'{}'", 'INVALID_INTENT');
  rejected("search-'Find';_query", 'UNKNOWN_BINDING');
  rejected("search-'Find';title;viewModel.commitments;'title'", 'FIELD_TYPE_MISMATCH');
  assert.equal(check("input-'Title';title;text textarea-'Notes';notes input-'Due';due;text button-'Save';commitment.create;primary").valid, true);
});

test('calendar-only scopes have a usable transient string search and string tabs', () => {
  const policy = { availableOperations: [OPERATION_PINS.calendarList], calendarAllowed: true };
  const catalog = describeGrammar({ topic: 'full', ...policy });
  assert.equal(catalog.components.find(component => component.name === 'search').available, true);
  assert.equal(catalog.bindings.form_fields._query.type, 'string');
  assert.equal(check("search-'Find meetings';_query;viewModel.meetings;'title,when' table-'Meetings';viewModel.meetings;'title,when'", policy).valid, true);
  assert.equal(check("tabs-_query;'meeting,review' table-'Meetings';viewModel.meetings;'title,when'", policy).valid, true);
  rejected("input-'Numeric search';_query;number", 'FIELD_TYPE_MISMATCH', policy);
});

test('readonly policy offers no capture, write actions or mutation form fields', () => {
  const policy = { ...writePolicy, canWrite: false };
  const catalog = describeGrammar({ topic: 'full', ...policy });
  assert.deepEqual(Object.keys(catalog.bindings.form_fields), ['_query']);
  assert.ok(catalog.actions.every(action => !action.name.startsWith('commitment.') && action.name !== 'nav.capture'));
  for (const action of ['nav.capture', 'commitment.create', 'commitment.complete', 'commitment.reschedule']) rejected(`button-'Write';${action};primary`, 'INVALID_INTENT', policy);
  rejected("input-'Title';title;text", 'UNKNOWN_FIELD', policy);
  assert.equal(check("table-'Read only';viewModel.commitments;'title,due,status' button-'Review';nav.review", policy).valid, true);
  const onlyReschedule = { availableOperations: [OPERATION_PINS.get, OPERATION_PINS.reschedule], canWrite: true };
  assert.deepEqual(Object.keys(describeGrammar({ topic: 'bindings', ...onlyReschedule }).bindings.form_fields), ['due', 'timezone']);
  rejected("input-'Title';title;text", 'UNKNOWN_FIELD', onlyReschedule);
});

test('stale scope digests reject proposals and malformed surfaces return structured issues', () => {
  const valid = surface("box-'Ready'");
  const digest = describeGrammar({ ...writePolicy }).digest;
  assert.equal(validateWorkspaceSurface(valid, { ...writePolicy, grammar_digest: digest }).valid, true);
  const stale = validateWorkspaceSurface(valid, { ...readPolicy, grammar_digest: digest });
  assert.equal(stale.valid, false);
  assert.equal(stale.issues[0].code, 'STALE_GRAMMAR');
  for (const candidate of [null, [], 'text', {}, { title: 'Title', intent: 5 }, { title: '', intent: "box-'A'" }, { title: 'a'.repeat(81), intent: "box-'A'" }, { ...valid, script: 'not allowed' }]) {
    const result = validateWorkspaceSurface(candidate, writePolicy);
    assert.equal(result.valid, false);
    assert.equal(result.issues[0].code, 'INVALID_SURFACE');
  }
  rejected(`box-'${'a'.repeat(WORKSPACE_SURFACE_LIMITS.maxFieldChars + 1)}'`, 'INVALID_INTENT');
  rejected("box-'A' ".repeat(1200), 'INVALID_INTENT');
  rejected("card-[ ".repeat(WORKSPACE_SURFACE_LIMITS.maxNesting + 1) + "box-'Deep' " + '] '.repeat(WORKSPACE_SURFACE_LIMITS.maxNesting + 1), 'INVALID_INTENT');
});
