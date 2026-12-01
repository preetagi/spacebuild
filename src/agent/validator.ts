import { StreamLexer } from '../parser/stream-lexer.js';
import { TokenType, type Token } from '../parser/tokens.js';
import { COMPONENT_GRAMMAR, COMPONENT_ARGUMENT_ENUMS, GRAMMAR_LIMITS, isValidActionName } from './schema.js';

export interface ActionPolicy { isEnabled(name: string): boolean; }
export interface ComponentPolicy { isAllowed(type: string): boolean; }
export interface ValidationOptions {
  actions?: ActionPolicy;
  components?: ComponentPolicy;
  requireRegisteredActions?: boolean;
  requireRegisteredExtensions?: boolean;
  maxBytes?: number;
  maxTokens?: number;
  maxNesting?: number;
  maxFieldChars?: number;
}
export interface ValidationResult { valid: boolean; errors: string[]; tokenCount: number; }

const IDENTIFIER = /^[a-zA-Z_][a-zA-Z0-9_.-]{0,127}$/;
const BINDING = /^(?:viewModel\.)?[a-zA-Z_][a-zA-Z0-9_-]*(?:\.[a-zA-Z_][a-zA-Z0-9_-]*)*$/;

/** Strict validator for untrusted agent intent. Parsing must only run after this succeeds. */
export class AgentOutputValidator {
  public static validate(output: string, options: ValidationOptions = {}): ValidationResult {
    const errors: string[] = [];
    if (typeof output !== 'string') return { valid: false, errors: ['Output must be a string.'], tokenCount: 0 };
    const maxBytes = options.maxBytes ?? GRAMMAR_LIMITS.maxBytes;
    const maxTokens = options.maxTokens ?? GRAMMAR_LIMITS.maxTokens;
    const maxNesting = options.maxNesting ?? GRAMMAR_LIMITS.maxNesting;
    const maxFieldChars = options.maxFieldChars ?? GRAMMAR_LIMITS.maxFieldChars;
    const byteLength = new TextEncoder().encode(output).byteLength;
    if (byteLength > maxBytes) return { valid: false, errors: [`Layout stream exceeds the ${maxBytes}-byte safety limit.`], tokenCount: 0 };
    const trimmed = output.trim();
    if (!trimmed) return { valid: false, errors: ['Output is empty'], tokenCount: 0 };
    if (trimmed.includes('```') || trimmed.includes('`')) errors.push('Violates RAW LAYOUT STREAM: Markdown code blocks detected.');
    if (/^(here is|sure,|certainly|below is)/i.test(trimmed)) errors.push('Violates RAW LAYOUT STREAM: Conversational preamble detected.');
    if (/\b\d+(px|rem|em|vh|vw)\b/i.test(trimmed) || /\b(width|height|margin|padding)=/i.test(trimmed)) errors.push('Violates ZERO DIMENSIONS: Dimension units or style attributes detected in stream.');

    const lexer = new StreamLexer();
    const tokens = [...lexer.push(trimmed), ...lexer.flush()];
    if (tokens.length > maxTokens) errors.push(`Layout stream exceeds the ${maxTokens}-token safety limit.`);
    if (!tokens.length) errors.push('No valid layout tokens parsed from stream.');
    let depth = 0;
    let semanticSectionCount = 0;
    let primarySectionCount = 0;
    const fieldKeys = new Set<string>();
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.type === TokenType.ERROR) { errors.push(`Token #${i + 1}: ${token.parts[0] || 'Invalid token.'}`); continue; }
      if (token.type === TokenType.CARD_START || token.type === TokenType.SECTION_START || token.type === TokenType.ROW_START || token.type === TokenType.COL_START) {
        depth++;
        if (depth > maxNesting) errors.push(`Token #${i + 1}: Container nesting exceeds the safety limit of ${maxNesting}.`);
        if (token.type === TokenType.SECTION_START) {
          semanticSectionCount++;
          if (!['primary', 'supporting', 'secondary'].includes(token.parts[0] || '')) errors.push(`Token #${i + 1}: Section role must be primary, supporting, or secondary.`);
          if (token.parts[0] === 'primary') primarySectionCount++;
        }
        continue;
      }
      if (token.type === TokenType.CONTAINER_END) {
        depth--;
        if (depth < 0) errors.push(`Token #${i + 1}: Unmatched closing container bracket ']'.`);
        continue;
      }
      this.validateToken(token, i + 1, errors, fieldKeys, options, maxFieldChars);
    }
    if (depth > 0) errors.push(`Unclosed container bracket detected (unclosed count: ${depth}).`);
    if (semanticSectionCount > 0 && primarySectionCount !== 1) errors.push(`Semantic sections require exactly one primary-[ ... ] section; found ${primarySectionCount}.`);
    return { valid: errors.length === 0, errors, tokenCount: tokens.length };
  }

  private static validateToken(token: Token, index: number, errors: string[], fieldKeys: Set<string>, options: ValidationOptions, maxFieldChars: number): void {
    if (token.type === TokenType.DIVIDER) return;
    const spec = COMPONENT_GRAMMAR.find((item) => item.token === token.type);
    if (!spec) { errors.push(`Token #${index}: Unsupported component token '${token.type}'.`); return; }
    if (token.parts.length < spec.minArgs || token.parts.length > spec.maxArgs) errors.push(`Token #${index} (${spec.name}) expects ${spec.minArgs === spec.maxArgs ? spec.minArgs : `${spec.minArgs}–${spec.maxArgs}`} fields; got ${token.parts.length}.`);
    token.parts.forEach((part, field) => { if (part.length > maxFieldChars) errors.push(`Token #${index}: Field ${field + 1} exceeds the ${maxFieldChars}-character limit.`); });
    for (const [field, allowed] of Object.entries(COMPONENT_ARGUMENT_ENUMS[spec.name] || {})) {
      const value = token.parts[Number(field)];
      if (value !== undefined && (value !== '' || Number(field) < spec.minArgs) && !allowed.includes(value)) errors.push(`Token #${index} (${spec.name}) field ${Number(field) + 1} must be one of: ${allowed.join(', ')}.`);
    }
    const requireValue = (field: number, label: string) => { if (!token.parts[field]?.trim()) errors.push(`Token #${index} (${spec.name}) requires ${label}.`); };
    const validateKey = (field: number) => {
      const key = token.parts[field] || '';
      if (!IDENTIFIER.test(key)) errors.push(`Token #${index}: Field key '${key}' is invalid.`);
      else if (fieldKeys.has(key)) errors.push(`Token #${index}: Field key '${key}' is duplicated.`);
      else fieldKeys.add(key);
    };
    switch (token.type) {
      case TokenType.HEADING: requireValue(0, 'text'); break;
      case TokenType.ICON: requireValue(0, 'an icon name'); break;
      case TokenType.BUTTON: {
        requireValue(0, 'a label');
        const action = token.parts[1] || '';
        if (!isValidActionName(action)) errors.push(`Token #${index}: Action name '${action}' is invalid.`);
        else if (options.actions && !options.actions.isEnabled(action)) errors.push(`Token #${index}: Action '${action}' is not registered and enabled.`);
        else if (options.requireRegisteredActions && !options.actions) errors.push(`Token #${index}: An action capability registry is required.`);
        break;
      }
      case TokenType.LINK: {
        requireValue(0, 'a label');
        const action = token.parts[1] || '';
        if (!isValidActionName(action)) errors.push(`Token #${index}: Event name '${action}' is invalid.`);
        else if (options.actions && !options.actions.isEnabled(action)) errors.push(`Token #${index}: Action '${action}' is not registered and enabled.`);
        else if (options.requireRegisteredActions && !options.actions) errors.push(`Token #${index}: An action capability registry is required.`);
        break;
      }
      case TokenType.DIALOG: {
        requireValue(0, 'a title');
        if (token.parts[2]) {
          if (!isValidActionName(token.parts[2])) errors.push(`Token #${index}: Dialog close event '${token.parts[2]}' is invalid.`);
          else if (options.actions && !options.actions.isEnabled(token.parts[2])) errors.push(`Token #${index}: Action '${token.parts[2]}' is not registered and enabled.`);
          else if (options.requireRegisteredActions && !options.actions) errors.push(`Token #${index}: An action capability registry is required.`);
        }
        break;
      }
      case TokenType.INPUT: case TokenType.SEARCH: case TokenType.TEXTAREA: case TokenType.TOGGLE: case TokenType.SELECT: case TokenType.CHECKBOX:
        requireValue(0, 'a label or placeholder'); validateKey(1);
        if (token.type === TokenType.SEARCH) {
          if (token.parts[2]) this.validateBinding(token.parts[2], index, errors);
          if (token.parts[3]) {
            if (!token.parts[2]) errors.push(`Token #${index}: Search filter fields require a collection binding.`);
            this.validateChoiceList(token.parts[3], index, errors, 'search filter fields');
          }
        }
        if (token.type === TokenType.SELECT) this.validateChoiceList(token.parts[2] || '', index, errors, 'select options');
        break;
      case TokenType.RANGE: {
        requireValue(0, 'a label'); validateKey(1);
        const numeric = token.parts.slice(2).map((part) => part === undefined ? undefined : Number(part));
        const validNumeric = token.parts.slice(2).every((part) => part !== '' && part !== undefined && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(part)) && numeric.every((value) => value === undefined || Number.isFinite(value));
        if (!validNumeric) errors.push(`Token #${index}: range minimum, maximum, value, and optional step must be finite numeric literals.`);
        else {
          const [min, max, value, step = 1] = numeric as number[];
          if (max <= min) errors.push(`Token #${index}: range maximum must be greater than minimum.`);
          if (value < min || value > max) errors.push(`Token #${index}: range value must be within minimum and maximum.`);
          if (step <= 0) errors.push(`Token #${index}: range step must be greater than zero.`);
        }
        break;
      }
      case TokenType.TABS: validateKey(0); this.validateChoiceList(token.parts[1] || '', index, errors, 'tab items'); break;
      case TokenType.LIST: requireValue(0, 'a label'); this.validateBinding(token.parts[1] || '', index, errors); break;
      case TokenType.TABLE: requireValue(0, 'a label'); this.validateBinding(token.parts[1] || '', index, errors); this.validateChoiceList(token.parts[2] || '', index, errors, 'table columns'); break;
      case TokenType.CHART: requireValue(1, 'a label'); this.validateBinding(token.parts[2] || '', index, errors); break;
      case TokenType.RESOURCE: requireValue(0, 'a resource type'); requireValue(1, 'a label'); requireValue(2, 'a source identifier'); if (/^javascript:/i.test(token.parts[2] || '')) errors.push(`Token #${index}: javascript: resource sources are forbidden.`); break;
      case TokenType.EXTENSION: {
        const type = token.parts[0] || '';
        if (!/^[a-z][a-z0-9_-]{0,63}$/.test(type)) errors.push(`Token #${index}: Extension type '${type}' is invalid.`);
        else if (options.components && !options.components.isAllowed(type)) errors.push(`Token #${index}: Extension '${type}' is not registered and enabled.`);
        else if (options.requireRegisteredExtensions && !options.components) errors.push(`Token #${index}: A component registry is required for extensions.`);
        try { const props: unknown = JSON.parse(token.parts[1] || '{}'); if (!props || typeof props !== 'object' || Array.isArray(props)) throw new Error(); }
        catch { errors.push(`Token #${index}: Extension payload must be a JSON object.`); }
        break;
      }
      case TokenType.PROGRESS:
        requireValue(0, 'a label');
        if (!Number.isFinite(Number(token.parts[1])) || !Number.isFinite(Number(token.parts[2])) || Number(token.parts[2]) <= 0 || Number(token.parts[1]) < 0) errors.push(`Token #${index}: progress current and maximum must be finite numbers with maximum greater than zero.`);
        break;
      case TokenType.METRIC: requireValue(0, 'a label'); requireValue(1, 'a value'); break;
      case TokenType.BADGE: case TokenType.BOX: requireValue(0, 'text'); break;
      default: break;
    }
  }

  private static validateBinding(path: string, index: number, errors: string[]): void {
    if (!BINDING.test(path)) errors.push(`Token #${index}: Binding path '${path}' is invalid.`);
  }
  private static validateChoiceList(value: string, index: number, errors: string[], name: string): void {
    const choices = value.split(',').map((part) => part.trim());
    if (!value.trim() || choices.some((choice) => !choice)) errors.push(`Token #${index}: ${name} must be a comma-separated list of non-empty values.`);
    if (choices.length > GRAMMAR_LIMITS.maxCollectionItems) errors.push(`Token #${index}: ${name} exceed ${GRAMMAR_LIMITS.maxCollectionItems} entries.`);
    if (new Set(choices).size !== choices.length) errors.push(`Token #${index}: ${name} contain duplicates.`);
  }
}
