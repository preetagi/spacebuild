import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentOutputValidator } from '../dist/agent/validator.js';
import { COMPONENT_ARGUMENT_ENUMS, ComponentRegistry, createLayoutAgentPrompt, grammarPrompt, grammarJsonSchema } from '../dist/index.js';

test('AgentOutputValidator accepts valid grammar stream', () => {
  const valid = "box-'Transfer Sent' resource-'avatar';'Bob';usr_1 button-'View Details';view_tx";
  const res = AgentOutputValidator.validate(valid);

  assert.equal(res.valid, true);
  assert.equal(res.errors.length, 0);
  assert.equal(res.tokenCount, 3);
});

test('agent prompt distinguishes field identifiers from labels and advertises inherited blocks', () => {
  const prompt = createLayoutAgentPrompt();
  assert.match(prompt, /exact declared field identifiers/);
  assert.match(prompt, /host-inherited form, collection, report and navigation blocks/);
  assert.match(prompt, /table-<label>;<binding>;<columns>/);
  assert.match(prompt, /exact declared field identifiers such as name,status/);
  assert.match(prompt, /one primary-\[ .*supporting-\[ .*secondary-\[/s);
  assert.match(prompt, /Keep primary content first in source order/);
});

test('semantic section intent is accepted and documented by the grammar schema', () => {
  const intent = "primary-[ heading-'Create';1 button-'Save';item.save;primary ] supporting-[ box-'Context' ] secondary-[ box-'Optional history' ]";
  assert.equal(AgentOutputValidator.validate(intent).valid, true);
  assert.deepEqual(grammarJsonSchema()['x-structural-grammar'].filter(item => ['primary', 'supporting', 'secondary'].includes(item.name)).map(item => item.role), ['primary', 'supporting', 'secondary']);
  assert.equal(grammarJsonSchema()['x-semantic-section-contract'].primarySectionCount, 1);
  assert.equal(AgentOutputValidator.validate("card-[ box-'Legacy screens remain valid' ]").valid, true);
  assert.match(AgentOutputValidator.validate("supporting-[ box-'No primary section' ]").errors.join(' '), /exactly one primary/);
  assert.match(AgentOutputValidator.validate("primary-[ box-'First' ] primary-[ box-'Second' ]").errors.join(' '), /exactly one primary/);
});

test('AgentOutputValidator flags markdown code blocks', () => {
  const invalid = "```text\nbox-'Transfer Sent'\n```";
  const res = AgentOutputValidator.validate(invalid);

  assert.equal(res.valid, false);
  assert.ok(res.errors.some((e) => e.includes('Markdown code blocks')));
});

test('AgentOutputValidator flags conversational preambles', () => {
  const invalid = "Sure, here is your layout: box-'Transfer Sent'";
  const res = AgentOutputValidator.validate(invalid);

  assert.equal(res.valid, false);
  assert.ok(res.errors.some((e) => e.includes('Conversational preamble')));
});

test('AgentOutputValidator flags hardcoded dimensions', () => {
  const invalid = "box-'Transfer Sent' width=400px height=100px";
  const res = AgentOutputValidator.validate(invalid);

  assert.equal(res.valid, false);
  assert.ok(res.errors.some((e) => e.includes('ZERO DIMENSIONS')));
});

test('range grammar validates numeric bounds and step', () => {
  const schema = grammarJsonSchema()['x-component-grammar'];
  assert.equal(grammarJsonSchema()['x-structural-grammar'].find(component => component.name === 'row').minItemWidth, 220);
  assert.match(createLayoutAgentPrompt(), /stack when each child cannot receive 220px/);
  assert.deepEqual(schema.find(component => component.name === 'range').fields, ['label', 'field', 'minimum', 'maximum', 'value', 'step?']);
  assert.equal(AgentOutputValidator.validate("range-'Pain score';pain;0;10;4").valid, true);
  assert.equal(AgentOutputValidator.validate("range-'Budget';budget;0;100;25.5;0.5").valid, true);
  for (const intent of [
    "range-'Pain';pain;10;10;4",
    "range-'Pain';pain;0;10;11",
    "range-'Pain';pain;0;10;4;0",
    "range-'Pain';pain;NaN;10;4",
    "range-'Pain';pain;0;10;4;Infinity"
  ]) assert.equal(AgentOutputValidator.validate(intent).valid, false, intent);
});

test('date input type is part of the canonical input grammar', () => {
  const component = grammarJsonSchema()['x-component-grammar'].find(item => item.name === 'input');
  assert.deepEqual(component.argumentEnums[2], ['text', 'number', 'email', 'password', 'date', 'image']);
  assert.equal(AgentOutputValidator.validate("input-'Check-in date';reported_on;date").valid, true);
});

test('canonical enum values drive the prompt, schema and strict validator', () => {
  const fixtures = {
    icon: value => `icon-'${value}'`,
    heading: value => `heading-'Title';'${value}'`,
    button: value => `button-'Save';save;'${value}'`,
    badge: value => `badge-'Status';'${value}'`,
    input: value => `input-'Value';value;'${value}'`,
    chart: value => `chart-'${value}';'Status';items`,
    toggle: value => `toggle-'Enabled';enabled;'${value}'`,
    checkbox: value => `checkbox-'Enabled';enabled;'${value}'`
  };
  const schema = grammarJsonSchema()['x-component-grammar'];
  for (const [name, positions] of Object.entries(COMPONENT_ARGUMENT_ENUMS)) {
    assert.deepEqual(schema.find(component => component.name === name).argumentEnums, positions);
    for (const values of Object.values(positions)) {
      assert.ok(grammarPrompt().includes(values.join('|')));
      for (const value of values) assert.equal(AgentOutputValidator.validate(fixtures[name](value)).valid, true, `${name}:${value}`);
      assert.equal(AgentOutputValidator.validate(fixtures[name]('invented')).valid, false, name);
    }
  }
  for (const name of ['icon', 'heading', 'chart', 'toggle', 'checkbox']) assert.equal(AgentOutputValidator.validate(fixtures[name]('')).valid, false, `${name}:required enum`);
});

test('registered component grammar is typed, scoped and shared by prompt and JSON schema', () => {
  const components = new ComponentRegistry();
  const agent = {
    description: 'A compact message feed.',
    propsSchema: {
      type: 'object', additionalProperties: false, required: ['messages'],
      properties: {
        messages: {
          type: 'array', maxItems: 50, 'x-binding': 'collection',
          items: {
            type: 'object', additionalProperties: false, required: ['author', 'text'],
            properties: { author: { type: 'string' }, text: { type: 'string', maxLength: 2_000 } }
          }
        }
      }
    }
  };
  const implementation = { validate: () => true, measure: () => ({ width: 100, height: 40 }) };
  components.register({ ...implementation, type: 'message-feed', agent }, true);
  components.register({ ...implementation, type: 'host-only', agent });

  const extensions = components.agentGrammar();
  assert.deepEqual(extensions.map(({ type }) => type), ['message-feed']);
  const prompt = createLayoutAgentPrompt(extensions);
  assert.match(prompt, /custom-message-feed/);
  assert.match(prompt, /author:string/);
  assert.doesNotMatch(prompt, /custom-host-only/);
  const bindings = [{ path: 'viewModel.messages', kind: 'collection', description: 'Current conversation messages.' }];
  const promptWithBindings = createLayoutAgentPrompt(extensions, bindings);
  assert.match(promptWithBindings, /\{\{viewModel\.messages\}\}/);
  const schemaResult = grammarJsonSchema({ extensions, bindings });
  const schema = schemaResult['x-registered-component-grammar'];
  assert.equal(schema.length, 1);
  assert.equal(schema[0].type, 'message-feed');
  assert.equal(schema[0].propsSchema.properties.messages.items.properties.text.maxLength, 2_000);
  assert.equal(schema[0].propsSchema.properties.messages['x-binding'], 'collection');
  assert.equal(schemaResult['x-component-bindings'][0].path, 'viewModel.messages');
  assert.match(grammarPrompt({ extensions }), /A compact message feed/);
  assert.throws(() => components.register({ ...implementation, type: 'bad-schema', agent: { ...agent, propsSchema: { ...agent.propsSchema, additionalProperties: true } } }, true), /additionalProperties:false/);
});
