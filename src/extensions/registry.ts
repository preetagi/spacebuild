import type { A11yNode, LayoutRecord, ThemeConfig } from '../types.js';
import type { RenderTheme } from '../renderer/theme.js';
import { GRAMMAR_LIMITS, type ComponentPropertySchema, type RegisteredComponentGrammarSpec } from '../agent/schema.js';

export interface ExtensionMeasureResult { width: number; height: number; }
export interface ComponentAgentContract {
  description: string;
  propsSchema: ComponentPropertySchema & { type: 'object'; properties: Readonly<Record<string, ComponentPropertySchema>>; additionalProperties: false };
}
export interface ComponentExtension {
  type: string;
  /** Optional typed contract used for scoped agent discovery and runtime prop validation. */
  agent?: ComponentAgentContract;
  validate(props: Record<string, unknown>): boolean;
  measure(props: Record<string, unknown>, availableWidth: number, theme: ThemeConfig): ExtensionMeasureResult;
  render?(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | any, record: LayoutRecord, theme: RenderTheme): void;
  accessibility?(record: LayoutRecord): { role: A11yNode['role']; label: string; value?: string | number };
}

/** Host-owned extensions are executable host code; agent output supplies data only. */
export class ComponentRegistry {
  private extensions = new Map<string, ComponentExtension>();
  private allowed = new Set<string>();
  public register(extension: ComponentExtension, allowAgentUse = false): void {
    if (!/^[a-z][a-z0-9_-]{0,63}$/.test(extension.type)) throw new Error('Extension types must use lower-case identifier characters.');
    if (typeof extension.validate !== 'function' || typeof extension.measure !== 'function') throw new Error(`Extension '${extension.type}' must provide validate and measure functions.`);
    if (extension.render !== undefined && typeof extension.render !== 'function') throw new Error(`Extension '${extension.type}' render must be a function.`);
    if (extension.accessibility !== undefined && typeof extension.accessibility !== 'function') throw new Error(`Extension '${extension.type}' accessibility must be a function.`);
    if (extension.agent !== undefined) validateAgentContract(extension.type, extension.agent);
    if (this.extensions.has(extension.type)) throw new Error(`Extension '${extension.type}' is already registered.`);
    const registered = extension.agent
      ? { ...extension, agent: { description: extension.agent.description, propsSchema: freezeSchema(cloneSchema(extension.agent.propsSchema)) } }
      : { ...extension };
    this.extensions.set(extension.type, registered);
    if (allowAgentUse) this.allowed.add(extension.type);
  }
  public allow(type: string): void { if (!this.extensions.has(type)) throw new Error(`Cannot allow unregistered extension '${type}'.`); this.allowed.add(type); }
  public disallow(type: string): void { this.allowed.delete(type); }
  public isAllowed(type: string): boolean { return this.allowed.has(type); }
  public get(type: string): ComponentExtension | undefined { return this.extensions.get(type); }
  public types(): string[] { return [...this.extensions.keys()]; }
  public allowedTypes(): string[] { return [...this.allowed]; }

  /** Metadata-only grammar for extensions this host explicitly permits agents to use. */
  public agentGrammar(): RegisteredComponentGrammarSpec[] {
    return [...this.allowed].sort().flatMap((type) => {
      const agent = this.extensions.get(type)?.agent;
      return agent ? [{ type, description: agent.description, propsSchema: cloneSchema(agent.propsSchema) as ComponentAgentContract['propsSchema'] }] : [];
    });
  }

  /** Applies the declared data schema, then the host's domain-specific validator. */
  public validateAgentProps(type: string, props: Record<string, unknown>): string[] {
    const extension = this.extensions.get(type);
    if (!extension || !this.allowed.has(type)) return [`Extension '${type}' is unavailable or not permitted.`];
    const errors = extension.agent ? validateValue(props, extension.agent.propsSchema, '$') : [];
    if (errors.length) return errors;
    try {
      if (!extension.validate(props)) errors.push(`Extension '${type}' props failed host validation.`);
    } catch {
      errors.push(`Extension '${type}' props failed host validation.`);
    }
    return errors;
  }

  /** Binding placeholders are accepted only on schema properties that declare x-binding. */
  public validateAgentBindings(type: string, props: Record<string, unknown>, isBindingAllowed: (path: string, kind: 'scalar' | 'collection') => boolean): string[] {
    const extension = this.extensions.get(type);
    if (!extension || !this.allowed.has(type)) return [`Extension '${type}' is unavailable or not permitted.`];
    const errors: string[] = [];
    validateBindings(props, extension.agent?.propsSchema, '$', errors, isBindingAllowed, 0);
    return errors;
  }
}

const ROOT_KEYS = new Set(['description', 'propsSchema']);
const SCHEMA_KEYS = new Set(['type', 'description', 'x-binding', 'enum', 'properties', 'required', 'items', 'additionalProperties', 'minLength', 'maxLength', 'minimum', 'maximum', 'minItems', 'maxItems']);
const VALID_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function cloneSchema<T extends ComponentPropertySchema>(schema: T): T {
  return {
    ...schema,
    ...(schema.enum ? { enum: [...schema.enum] } : {}),
    ...(schema.required ? { required: [...schema.required].sort() } : {}),
    ...(schema.properties ? { properties: Object.fromEntries(Object.entries(schema.properties).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([name, child]) => [name, cloneSchema(child)])) } : {}),
    ...(schema.items ? { items: cloneSchema(schema.items) } : {})
  } as T;
}

function freezeSchema<T extends ComponentPropertySchema>(schema: T): T {
  if (schema.enum) Object.freeze(schema.enum);
  if (schema.required) Object.freeze(schema.required);
  if (schema.properties) {
    for (const child of Object.values(schema.properties)) freezeSchema(child);
    Object.freeze(schema.properties);
  }
  if (schema.items) freezeSchema(schema.items);
  return Object.freeze(schema) as T;
}

function validateAgentContract(type: string, contract: ComponentAgentContract): void {
  if (!contract || typeof contract !== 'object' || Array.isArray(contract) || Object.keys(contract).some((key) => !ROOT_KEYS.has(key))) {
    throw new Error(`Extension '${type}' agent contract must contain only description and propsSchema.`);
  }
  if (typeof contract.description !== 'string' || !contract.description.trim() || contract.description.length > 512) {
    throw new Error(`Extension '${type}' agent description must contain 1–512 characters.`);
  }
  const schema = contract.propsSchema as unknown;
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) throw new Error(`Extension '${type}' propsSchema must be an object schema.`);
  const record = schema as Record<string, unknown>;
  if (record.type !== 'object' || record.additionalProperties !== false || !record.properties || typeof record.properties !== 'object' || Array.isArray(record.properties)) {
    throw new Error(`Extension '${type}' propsSchema must declare an object, properties, and additionalProperties:false.`);
  }
  validateSchema(type, contract.propsSchema, '$.propsSchema', 0);
}

function validateSchema(extensionType: string, schema: ComponentPropertySchema, path: string, depth: number): void {
  if (depth > GRAMMAR_LIMITS.maxComponentPropDepth || !schema || typeof schema !== 'object' || Array.isArray(schema)) throw new Error(`Extension '${extensionType}' has an invalid schema at ${path}.`);
  const value = schema as unknown as Record<string, unknown>;
  if (Object.keys(value).some((key) => !SCHEMA_KEYS.has(key)) || typeof value.type !== 'string' || !VALID_TYPES.has(value.type)) {
    throw new Error(`Extension '${extensionType}' has an unsupported schema at ${path}.`);
  }
  if (value.description !== undefined && (typeof value.description !== 'string' || value.description.length > 512)) throw new Error(`Extension '${extensionType}' has an invalid description at ${path}.`);
  if (value['x-binding'] !== undefined && !['scalar', 'collection'].includes(String(value['x-binding']))) throw new Error(`Extension '${extensionType}' has an invalid x-binding at ${path}.`);
  if (value['x-binding'] === 'scalar' && !['string', 'number', 'integer', 'boolean'].includes(String(value.type))) throw new Error(`Extension '${extensionType}' scalar bindings need a scalar type at ${path}.`);
  if (value['x-binding'] === 'collection' && value.type !== 'array') throw new Error(`Extension '${extensionType}' collection bindings need an array type at ${path}.`);
  if (value.enum !== undefined && (!Array.isArray(value.enum) || value.enum.length < 1 || value.enum.length > GRAMMAR_LIMITS.maxComponentEnumValues || value.enum.some((item) => !['string', 'number', 'boolean'].includes(typeof item) && item !== null))) throw new Error(`Extension '${extensionType}' has an invalid enum at ${path}.`);
  if (Array.isArray(value.enum) && value.enum.some((item) => !(value.type === 'null' ? item === null : value.type === 'string' ? typeof item === 'string' : value.type === 'number' ? typeof item === 'number' && Number.isFinite(item) : value.type === 'integer' ? typeof item === 'number' && Number.isSafeInteger(item) : value.type === 'boolean' ? typeof item === 'boolean' : false))) throw new Error(`Extension '${extensionType}' enum values do not match the declared type at ${path}.`);
  if (value.type === 'object') {
    if (value.additionalProperties !== false || !value.properties || typeof value.properties !== 'object' || Array.isArray(value.properties)) throw new Error(`Extension '${extensionType}' object schemas require properties and additionalProperties:false at ${path}.`);
    const properties = value.properties as Record<string, unknown>;
    const names = Object.keys(properties);
    if (names.length > GRAMMAR_LIMITS.maxComponentPropKeys || names.some((name) => !/^[a-z][a-zA-Z0-9_-]{0,63}$/.test(name) || FORBIDDEN_KEYS.has(name))) throw new Error(`Extension '${extensionType}' has invalid property names at ${path}.`);
    if (value.required !== undefined && (!Array.isArray(value.required) || value.required.some((name) => typeof name !== 'string' || !Object.hasOwn(properties, name)) || new Set(value.required).size !== value.required.length)) throw new Error(`Extension '${extensionType}' has an invalid required list at ${path}.`);
    for (const [name, property] of Object.entries(properties)) validateSchema(extensionType, property as ComponentPropertySchema, `${path}.${name}`, depth + 1);
  } else if (value.properties !== undefined || value.required !== undefined || value.additionalProperties !== undefined) {
    throw new Error(`Extension '${extensionType}' uses object keywords on a non-object schema at ${path}.`);
  }
  if (value.type === 'array') {
    if (!value.items) throw new Error(`Extension '${extensionType}' array schemas require items at ${path}.`);
    validateSchema(extensionType, value.items as ComponentPropertySchema, `${path}[]`, depth + 1);
  } else if (value.items !== undefined || value.minItems !== undefined || value.maxItems !== undefined) {
    throw new Error(`Extension '${extensionType}' uses array keywords on a non-array schema at ${path}.`);
  }
  if (value.type !== 'string' && (value.minLength !== undefined || value.maxLength !== undefined)) throw new Error(`Extension '${extensionType}' uses string keywords on a non-string schema at ${path}.`);
  if (!['number', 'integer'].includes(String(value.type)) && (value.minimum !== undefined || value.maximum !== undefined)) throw new Error(`Extension '${extensionType}' uses numeric keywords on a non-numeric schema at ${path}.`);
  for (const key of ['minLength', 'maxLength'] as const) {
    if (value[key] !== undefined && (!Number.isSafeInteger(value[key]) || Number(value[key]) < 0 || Number(value[key]) > GRAMMAR_LIMITS.maxFieldChars)) throw new Error(`Extension '${extensionType}' has an invalid ${key} at ${path}.`);
  }
  for (const key of ['minItems', 'maxItems'] as const) {
    if (value[key] !== undefined && (!Number.isSafeInteger(value[key]) || Number(value[key]) < 0 || Number(value[key]) > GRAMMAR_LIMITS.maxCollectionItems)) throw new Error(`Extension '${extensionType}' has an invalid ${key} at ${path}.`);
  }
  for (const key of ['minimum', 'maximum'] as const) {
    if (value[key] !== undefined && (typeof value[key] !== 'number' || !Number.isFinite(value[key]))) throw new Error(`Extension '${extensionType}' has an invalid ${key} at ${path}.`);
  }
  if (typeof value.minLength === 'number' && typeof value.maxLength === 'number' && value.minLength > value.maxLength) throw new Error(`Extension '${extensionType}' has an inverted string length range at ${path}.`);
  if (typeof value.minItems === 'number' && typeof value.maxItems === 'number' && value.minItems > value.maxItems) throw new Error(`Extension '${extensionType}' has an inverted array size range at ${path}.`);
  if (typeof value.minimum === 'number' && typeof value.maximum === 'number' && value.minimum > value.maximum) throw new Error(`Extension '${extensionType}' has an inverted numeric range at ${path}.`);
}

function validateValue(value: unknown, schema: ComponentPropertySchema, path: string, depth = 0): string[] {
  const errors: string[] = [];
  if (depth > GRAMMAR_LIMITS.maxComponentPropDepth) return [`${path} exceeds the component prop nesting limit.`];
  const type = schema.type;
  const matches = type === 'null' ? value === null
    : type === 'array' ? Array.isArray(value)
    : type === 'object' ? !!value && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
    : type === 'integer' ? typeof value === 'number' && Number.isSafeInteger(value)
    : type === 'number' ? typeof value === 'number' && Number.isFinite(value)
    : typeof value === type;
  if (!matches) return [`${path} must be ${type}.`];
  if (schema.enum && !schema.enum.some((item) => Object.is(item, value))) errors.push(`${path} must match one of the declared values.`);
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${path} is shorter than the declared minimum.`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path} is longer than the declared maximum.`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path} is below the declared minimum.`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path} is above the declared maximum.`);
  }
  if (Array.isArray(value)) {
    if (value.length > GRAMMAR_LIMITS.maxCollectionItems) errors.push(`${path} has more than ${GRAMMAR_LIMITS.maxCollectionItems} items.`);
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${path} has fewer than the declared minimum items.`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${path} has more than the declared maximum items.`);
    if (schema.items) value.forEach((item, index) => errors.push(...validateValue(item, schema.items!, `${path}[${index}]`, depth + 1)));
  }
  if (type === 'object' && value && typeof value === 'object' && !Array.isArray(value)) {
    const object = value as Record<string, unknown>, properties = schema.properties || {};
    for (const name of schema.required || []) if (!Object.hasOwn(object, name)) errors.push(`${path}.${name} is required.`);
    for (const name of Object.keys(object)) {
      if (FORBIDDEN_KEYS.has(name)) errors.push(`${path}.${name} is forbidden.`);
      else if (!Object.hasOwn(properties, name)) errors.push(`${path}.${name} is not declared.`);
      else errors.push(...validateValue(object[name], properties[name], `${path}.${name}`, depth + 1));
    }
  }
  return errors;
}

const BINDING_PATH = /^(?:viewModel\.)?[a-zA-Z_][a-zA-Z0-9_-]*(?:\.[a-zA-Z_][a-zA-Z0-9_-]*)*$/;

function validateBindings(value: unknown, schema: ComponentPropertySchema | undefined, path: string, errors: string[], isBindingAllowed: (path: string, kind: 'scalar' | 'collection') => boolean, depth: number): void {
  if (depth > GRAMMAR_LIMITS.maxComponentPropDepth) { errors.push(`${path} exceeds the component prop nesting limit.`); return; }
  if (typeof value === 'string') {
    const hasMarker = value.includes('{{') || value.includes('}}');
    if (!hasMarker) return;
    const matches = [...value.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)];
    if (!matches.length || value.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, '').includes('{{') || value.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, '').includes('}}')) {
      errors.push(`${path} contains a malformed binding placeholder.`); return;
    }
    if (!schema?.['x-binding']) { errors.push(`${path} does not declare x-binding.`); return; }
    if (schema['x-binding'] === 'collection' && (matches.length !== 1 || matches[0][0] !== value)) {
      errors.push(`${path} collection binding must occupy the complete value.`); return;
    }
    for (const match of matches) {
      const bindingPath = match[1].trim();
      const segments = bindingPath.replace(/^viewModel\./, '').split('.');
      if (!BINDING_PATH.test(bindingPath) || segments.some((segment) => FORBIDDEN_KEYS.has(segment))) errors.push(`${path} has an invalid binding path.`);
      else if (!isBindingAllowed(bindingPath, schema['x-binding'])) errors.push(`${path} binding is not offered by the host.`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => validateBindings(item, schema?.items, `${path}[${index}]`, errors, isBindingAllowed, depth + 1));
    return;
  }
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>, properties = schema?.properties || {};
    for (const key of Object.keys(object)) {
      const childSchema = Object.hasOwn(properties, key) ? properties[key] : undefined;
      validateBindings(object[key], childSchema, `${path}.${key}`, errors, isBindingAllowed, depth + 1);
    }
  }
}
