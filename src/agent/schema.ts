import { ICON_NAMES } from '../renderer/icons.js';
import { TokenType } from '../parser/tokens.js';
import { APP_THEME_PRESETS, APP_THEME_SCHEMA } from '../renderer/theme.js';

export type ComponentPropertyType = 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'null';

/** Deliberately small JSON Schema subset for host-registered component props. */
export interface ComponentPropertySchema {
  type: ComponentPropertyType;
  description?: string;
  /** Host-supplied view-model binding allowed for this property. */
  'x-binding'?: 'scalar' | 'collection';
  enum?: readonly (string | number | boolean | null)[];
  properties?: Readonly<Record<string, ComponentPropertySchema>>;
  required?: readonly string[];
  items?: ComponentPropertySchema;
  additionalProperties?: false;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
}

export interface RegisteredComponentGrammarSpec {
  type: string;
  description: string;
  propsSchema: ComponentPropertySchema & { type: 'object'; properties: Readonly<Record<string, ComponentPropertySchema>>; additionalProperties: false };
}

export interface ComponentBindingGrammarSpec {
  path: string;
  kind: 'scalar' | 'collection';
  description?: string;
}

export interface ComponentGrammarSpec {
  name: string;
  prefix: string;
  token: TokenType;
  minArgs: number;
  maxArgs: number;
  kit: 'core' | 'general' | 'business' | 'extension';
  fields: string[];
}

/** Canonical component manifest used by the lexer, validator, docs, and JSON schema. */
export const COMPONENT_GRAMMAR: readonly ComponentGrammarSpec[] = [
  { name: 'heading', prefix: 'heading-', token: TokenType.HEADING, minArgs: 2, maxArgs: 2, kit: 'core', fields: ['text', 'level:1..6'] },
  { name: 'box', prefix: 'box-', token: TokenType.BOX, minArgs: 1, maxArgs: 1, kit: 'core', fields: ['text'] },
  { name: 'button', prefix: 'button-', token: TokenType.BUTTON, minArgs: 2, maxArgs: 3, kit: 'core', fields: ['label', 'action', 'variant?'] },
  { name: 'icon', prefix: 'icon-', token: TokenType.ICON, minArgs: 1, maxArgs: 2, kit: 'general', fields: ['name', 'accessible-label?'] },
  { name: 'resource', prefix: 'resource-', token: TokenType.RESOURCE, minArgs: 3, maxArgs: 3, kit: 'general', fields: ['kind', 'label', 'source'] },
  { name: 'badge', prefix: 'badge-', token: TokenType.BADGE, minArgs: 1, maxArgs: 2, kit: 'core', fields: ['label', 'variant?'] },
  { name: 'input', prefix: 'input-', token: TokenType.INPUT, minArgs: 2, maxArgs: 3, kit: 'business', fields: ['placeholder', 'field', 'type?'] },
  { name: 'range', prefix: 'range-', token: TokenType.RANGE, minArgs: 5, maxArgs: 6, kit: 'business', fields: ['label', 'field', 'minimum', 'maximum', 'value', 'step?'] },
  { name: 'toggle', prefix: 'toggle-', token: TokenType.TOGGLE, minArgs: 3, maxArgs: 3, kit: 'business', fields: ['label', 'field', 'checked'] },
  { name: 'select', prefix: 'select-', token: TokenType.SELECT, minArgs: 3, maxArgs: 3, kit: 'business', fields: ['label', 'field', 'options'] },
  { name: 'metric', prefix: 'metric-', token: TokenType.METRIC, minArgs: 2, maxArgs: 3, kit: 'business', fields: ['label', 'value', 'delta?'] },
  { name: 'progress', prefix: 'progress-', token: TokenType.PROGRESS, minArgs: 3, maxArgs: 3, kit: 'business', fields: ['label', 'current', 'maximum'] },
  { name: 'link', prefix: 'link-', token: TokenType.LINK, minArgs: 2, maxArgs: 2, kit: 'general', fields: ['label', 'event'] },
  { name: 'search', prefix: 'search-', token: TokenType.SEARCH, minArgs: 2, maxArgs: 4, kit: 'general', fields: ['placeholder', 'field', 'collection-binding?', 'filter-fields?'] },
  { name: 'textarea', prefix: 'textarea-', token: TokenType.TEXTAREA, minArgs: 2, maxArgs: 2, kit: 'business', fields: ['placeholder', 'field'] },
  { name: 'checkbox', prefix: 'checkbox-', token: TokenType.CHECKBOX, minArgs: 3, maxArgs: 3, kit: 'business', fields: ['label', 'field', 'checked'] },
  { name: 'tabs', prefix: 'tabs-', token: TokenType.TABS, minArgs: 2, maxArgs: 2, kit: 'general', fields: ['field', 'items'] },
  { name: 'list', prefix: 'list-', token: TokenType.LIST, minArgs: 2, maxArgs: 2, kit: 'general', fields: ['label', 'binding'] },
  { name: 'table', prefix: 'table-', token: TokenType.TABLE, minArgs: 3, maxArgs: 3, kit: 'business', fields: ['label', 'binding', 'columns'] },
  { name: 'chart', prefix: 'chart-', token: TokenType.CHART, minArgs: 3, maxArgs: 3, kit: 'business', fields: ['type', 'label', 'binding'] },
  { name: 'dialog', prefix: 'dialog-', token: TokenType.DIALOG, minArgs: 2, maxArgs: 3, kit: 'general', fields: ['title', 'body', 'close-event?'] },
  { name: 'custom', prefix: 'custom-', token: TokenType.EXTENSION, minArgs: 2, maxArgs: 2, kit: 'extension', fields: ['registered-type', 'json-object'] }
] as const;

/** Canonical allowed positional enum values, shared by validation and discovery. */
export const COMPONENT_ARGUMENT_ENUMS: Readonly<Record<string, Readonly<Record<number, readonly string[]>>>> = {
  icon: { 0: ICON_NAMES },
  heading: { 1: ['1', '2', '3', '4', '5', '6'] },
  button: { 2: ['primary', 'secondary', 'danger', 'ghost'] },
  badge: { 1: ['success', 'warning', 'danger', 'info', 'neutral'] },
  input: { 2: ['text', 'number', 'email', 'password', 'date', 'image'] },
  chart: { 0: ['bar', 'line', 'donut'] },
  toggle: { 2: ['true', 'false'] },
  checkbox: { 2: ['true', 'false'] }
};

/** Small built-in vector set; names are identifiers, never URLs or caller-supplied SVG. */
export { ICON_NAMES } from '../renderer/icons.js';

export const STRUCTURAL_GRAMMAR = [
  { name: 'card', prefix: 'card-[' },
  { name: 'primary', prefix: 'primary-[', role: 'primary', purpose: 'the one main task or focal content for this screen' },
  { name: 'supporting', prefix: 'supporting-[', role: 'supporting', purpose: 'context needed to complete or understand the main task' },
  { name: 'secondary', prefix: 'secondary-[', role: 'secondary', purpose: 'useful but nonessential content or actions' },
  { name: 'row', prefix: 'row-[', minItemWidth: 220, responsiveRule: 'stack when each child cannot receive this minimum width plus its share of layout gaps' }, { name: 'col', prefix: 'col-[' },
  { name: 'end', prefix: ']' }, { name: 'divider', prefix: 'divider' }
] as const;

export const GRAMMAR_LIMITS = Object.freeze({
  maxBytes: 262_144,
  maxTokens: 4_096,
  maxNesting: 32,
  maxFieldChars: 16_384,
  maxCollectionItems: 128,
  maxIdentifierChars: 128,
  maxComponentPropDepth: 8,
  maxComponentPropKeys: 64,
  maxComponentEnumValues: 64
});

export const ACTION_NAME_PATTERN = '^[a-z][a-z0-9_.:-]{0,127}$';
export function isValidActionName(value: string): boolean { return new RegExp(ACTION_NAME_PATTERN).test(value); }

export function getGrammarSpec(token: TokenType): ComponentGrammarSpec | undefined {
  return COMPONENT_GRAMMAR.find((spec) => spec.token === token);
}

function propertyTypeSummary(schema: ComponentPropertySchema): string {
  const base = schema.type === 'array' && schema.items
    ? `array<${propertyTypeSummary(schema.items)}>`
    : schema.type === 'object' && schema.properties
      ? `{${Object.entries(schema.properties).map(([name, field]) => `${name}:${propertyTypeSummary(field)}${schema.required?.includes(name) ? '' : '?'}`).join(',')}}`
      : schema.type;
  const constraints = [
    schema.enum ? `oneOf:${schema.enum.join('|')}` : '',
    schema.minimum !== undefined || schema.maximum !== undefined ? `range:${schema.minimum ?? '-∞'}..${schema.maximum ?? '∞'}` : '',
    schema.minLength !== undefined || schema.maxLength !== undefined ? `length:${schema.minLength ?? 0}..${schema.maxLength ?? '*'}` : '',
    schema.minItems !== undefined || schema.maxItems !== undefined ? `items:${schema.minItems ?? 0}..${schema.maxItems ?? '*'}` : ''
  ].filter(Boolean);
  return `${base}${constraints.length || schema['x-binding'] ? `[${[...constraints, ...(schema['x-binding'] ? [`binding:${schema['x-binding']}`] : [])].join(',')}]` : ''}`;
}

export function grammarPrompt(options: { extensions?: readonly RegisteredComponentGrammarSpec[]; bindings?: readonly ComponentBindingGrammarSpec[] } = {}): string {
  const builtins = COMPONENT_GRAMMAR.map((component) => {
    const args = component.fields.map((field, index) => `${index ? ';' : ''}<${field}>`).join('');
    const enums = Object.entries(COMPONENT_ARGUMENT_ENUMS[component.name] || {}).map(([position, values]) => `${component.fields[Number(position)]}=${values.join('|')}`).join(', ');
    return `  ${component.prefix}${args}${enums ? ` (${enums})` : ''}`;
  });
  const extensions = [...(options.extensions || [])].sort((left, right) => left.type < right.type ? -1 : left.type > right.type ? 1 : 0).map((component) => {
    const fields = Object.entries(component.propsSchema.properties).map(([name, schema]) => {
      const required = component.propsSchema.required?.includes(name) ? 'required ' : 'optional ';
      return `${name}:${propertyTypeSummary(schema)} ${required}${schema.description ? ` — ${schema.description}` : ''}`;
    });
    return `  custom-${component.type};'<JSON object>' — ${component.description}${fields.length ? `; props: ${fields.join(', ')}` : ''}`;
  });
  const bindings = [...(options.bindings || [])].sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0).map((binding) => `  {{${binding.path}}} (${binding.kind}${binding.description ? ` — ${binding.description}` : ''})`);
  return [...builtins, ...extensions, ...(bindings.length ? ['Allowed component view-model bindings:', ...bindings] : [])].join('\n');
}

export function grammarJsonSchema(options: { extensions?: readonly RegisteredComponentGrammarSpec[]; bindings?: readonly ComponentBindingGrammarSpec[] } = {}): Record<string, unknown> {
  const extensions = [...(options.extensions || [])].sort((left, right) => left.type < right.type ? -1 : left.type > right.type ? 1 : 0);
  const bindings = [...(options.bindings || [])].sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'Agent Interface Intent V2',
    description: 'A single bounded V2 intent stream. First-party names and positional fields come from COMPONENT_GRAMMAR; host-registered extension contracts are listed separately.',
    type: 'string',
    maxLength: GRAMMAR_LIMITS.maxBytes,
    examples: ["primary-[ heading-'Main task';1 box-'Complete the core task here.' ] supporting-[ heading-'Helpful context';2 box-'Context needed to complete the task.' ] secondary-[ box-'Optional history or actions.' ]"],
    'x-component-grammar': COMPONENT_GRAMMAR.map((component) => ({ name: component.name, prefix: component.prefix, minArgs: component.minArgs, maxArgs: component.maxArgs, fields: component.fields, kit: component.kit, argumentEnums: COMPONENT_ARGUMENT_ENUMS[component.name] || {} })),
    'x-icon-names': ICON_NAMES,
    'x-structural-grammar': STRUCTURAL_GRAMMAR,
    'x-semantic-section-contract': { appliesWhenUsed: true, primarySectionCount: 1, roles: ['primary', 'supporting', 'secondary'] },
    'x-app-theme-contract': { schema: APP_THEME_SCHEMA, scope: 'App metadata; inherited by every screen, not a screen intent token.', presets: Object.entries(APP_THEME_PRESETS).map(([id, { label, description }]) => ({ id, label, description })) },
    'x-action-name-pattern': ACTION_NAME_PATTERN,
    'x-safety-limits': GRAMMAR_LIMITS,
    'x-registered-component-grammar': extensions.map((component) => ({
      type: component.type,
      syntax: `custom-${component.type};'<JSON object>'`,
      description: component.description,
      propsSchema: component.propsSchema
    })),
    'x-component-bindings': bindings
  };
}
