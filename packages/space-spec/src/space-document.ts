/**
 * Canonical SpaceDocument v3.1–v4.0 schema, referential integrity validator,
 * deterministic ApprovalPredicate evaluator, additive AppSpecDiff applier,
 * legacy OpenUI view migrator, and remix sanitizer.
 */

import { z } from 'zod';
import {
  blockRegistry,
  CUSTOM_WIDGET_MAX_HTML_BYTES,
  MAX_BLOCK_TREE_DEPTH,
  validateSpaceBlockTree,
  type BlockRefValidationContext,
  type BlockType,
  type CustomWidgetBlockProps,
  type CustomWidgetBlockSpec,
  type CustomWidgetCapability,
  type CustomWidgetHeightMode,
  type MetricRowItem,
  type SpaceBlock,
  type SpaceBlockProps,
} from './block-registry.js';
import { validateFormulaSyntax } from './formula.js';

export type {
  BlockType,
  CustomWidgetBlockProps,
  CustomWidgetBlockSpec,
  CustomWidgetCapability,
  CustomWidgetHeightMode,
  MetricRowItem,
  SpaceBlock,
  SpaceBlockProps,
};
export { CUSTOM_WIDGET_MAX_HTML_BYTES, MAX_BLOCK_TREE_DEPTH };

export type SpaceDocumentVersion = '3.1' | '3.5' | '3.6' | '4.0';
export type SpaceRole = 'owner' | 'editor' | 'member' | 'viewer';
export type CardAccess = 'none' | 'view' | 'use' | 'shape';
export type SpaceFieldType =
  | 'string'
  | 'textarea'
  | 'number'
  | 'currency'
  | 'rating'
  | 'progress'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'email'
  | 'url'
  | 'tags'
  | 'image'
  | 'relation'
  | 'attachments';
export type SpaceFieldTypeV4 = SpaceFieldType;

export interface SpaceFieldMetadataV4 {
  currencyCode?: string;
  maxRating?: number;
  step?: number;
  placeholder?: string;
  relationTargetEntityId?: string;
  relationCardinality?: 'one' | 'many';
}

export interface SpaceFieldDefinition extends SpaceFieldMetadataV4 {
  slug: string;
  type: SpaceFieldType;
  label: string;
  required?: boolean;
  options?: string[];
  minimum?: number;
  maximum?: number;
  defaultValue?: string | number | boolean | null;
  description?: string;
  formula?: string;
  precision?: number;
}

export const SpaceFieldSchema = z.looseObject({
  slug: z.string().min(1),
  type: z.enum([
    'string',
    'textarea',
    'number',
    'currency',
    'rating',
    'progress',
    'boolean',
    'date',
    'datetime',
    'email',
    'url',
    'tags',
    'image',
    'relation',
    'attachments',
  ]),
  label: z.string().min(1),
  required: z.boolean().optional(),
  options: z.array(z.string()).optional(),
  minimum: z.number().finite().optional(),
  maximum: z.number().finite().optional(),
  defaultValue: z.union([z.string(), z.number().finite(), z.boolean(), z.null()]).optional(),
  description: z.string().optional(),
  currencyCode: z.string().min(1).optional(),
  maxRating: z.number().int().min(1).optional(),
  step: z.number().finite().positive().optional(),
  placeholder: z.string().optional(),
  relationTargetEntityId: z.string().min(1).optional(),
  relationCardinality: z.enum(['one', 'many']).optional(),
  formula: z.string().min(1).optional(),
  precision: z.number().int().min(0).max(10).optional(),
});

export interface SpaceEntityDefinition {
  slug: string;
  label: string;
  fields: Record<string, SpaceFieldDefinition>;
}

export type ApprovalComparisonOp = 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte';
export type ApprovalLogicalOp = 'and' | 'or';
export type ApprovalPrimitive = string | number | boolean | null;

export interface ApprovalComparisonPredicate {
  op: ApprovalComparisonOp;
  fieldId: string;
  value: ApprovalPrimitive;
}

export interface ApprovalInPredicate {
  op: 'in';
  fieldId: string;
  value: Array<string | number | boolean>;
}

export interface ApprovalLogicalPredicate {
  op: ApprovalLogicalOp;
  predicates: ApprovalPredicate[];
}

export type ApprovalPredicate =
  | ApprovalComparisonPredicate
  | ApprovalInPredicate
  | ApprovalLogicalPredicate;

export type QueryAggregate = 'count' | 'sum' | 'avg' | 'min' | 'max' | 'list';

export interface SpaceQueryOrderBy {
  fieldId: string;
  direction: 'asc' | 'desc';
}

export interface SpaceQueryConnectorSource {
  connectorId: string;
  operation: string;
  params?: Record<string, unknown>;
  fieldMap?: Record<string, string>;
  ttlSec?: number;
}

export const SpaceQueryConnectorSourceSchema = z.strictObject({
  connectorId: z.string().min(1),
  operation: z.string().min(1),
  params: z.record(z.string(), z.unknown()).optional(),
  fieldMap: z.record(z.string(), z.string().min(1)).optional(),
  ttlSec: z.number().int().nonnegative().optional(),
});

export interface SpaceQueryDefinition {
  entityId: string;
  filter?: ApprovalPredicate;
  aggregate: QueryAggregate;
  fieldId?: string;
  groupByFieldId?: string;
  orderBy?: SpaceQueryOrderBy;
  limit?: number;
  connectorSource?: SpaceQueryConnectorSource;
}

export const SpaceQuerySchema = z.looseObject({
  entityId: z.string().min(1),
  filter: z.unknown().optional(),
  aggregate: z.enum(['count', 'sum', 'avg', 'min', 'max', 'list']),
  fieldId: z.string().min(1).optional(),
  groupByFieldId: z.string().min(1).optional(),
  orderBy: z
    .strictObject({
      fieldId: z.string().min(1),
      direction: z.enum(['asc', 'desc']),
    })
    .optional(),
  limit: z.number().int().positive().optional(),
  connectorSource: SpaceQueryConnectorSourceSchema.optional(),
});

export type ApprovalTrigger = 'create' | 'update' | 'delete';

export interface SpaceApprovalRule {
  id: string;
  entityId: string;
  trigger: ApprovalTrigger[];
  predicate: ApprovalPredicate;
  approverRole: SpaceRole;
  naturalLanguage?: string;
}

export interface JsonSchemaProperty {
  type: string | string[];
  format?: string;
  description?: string;
  enum?: Array<string | number>;
  minimum?: number;
  maximum?: number;
}

export interface JsonSchemaObject {
  type: 'object';
  required?: string[];
  properties: Record<string, JsonSchemaProperty>;
  additionalProperties?: boolean;
}

export interface SpaceAiTaskDefinition {
  label: string;
  instructions: string;
  inputSchema: JsonSchemaObject;
  outputSchema: JsonSchemaObject;
  targetEntityId: string;
  maxCostMicrocents: number;
}

export interface CardSocialConfig {
  reactionsEnabled: boolean;
  celebrateMilestones: boolean;
}

export type SpaceThemeId = 'cream' | 'linen' | 'studio' | 'mono' | 'mango' | 'paper' | 'forest' | 'midnight';

export interface SpaceThemeConfig {
  preset?: string;
  accent?: string;
  radius?: string;
}

export interface SpaceCompanionSpec {
  enabled: boolean;
  name: string;
  roleSubtitle?: string;
  disclosure?: string;
  agentIcon?: string;
  avatarIcon?: string;
  celebrationPrompt?: string;
  prompt?: string;
  celebrationActions?: string[];
  cheersCount?: number;
}

export interface SpaceDocSpec {
  title: string;
  initialMarkdown?: string;
}

export interface MinimizedTileSpec {
  palette?: string;
  accent?: string;
  icon?: string;
  statusLine?: string;
  statusText?: string;
  statusQueryId?: string;
  accentTone?: string;
  badgeQueryId?: string;
}

export type CardSurfaceVariant = 'default' | 'elevated' | 'tinted' | 'subtle' | 'contrast';

export const SpaceActionStepSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('set_fields'),
    entityId: z.string().min(1).optional(),
    values: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({
    kind: z.literal('increment_field'),
    entityId: z.string().min(1).optional(),
    fieldId: z.string().min(1),
    delta: z.number().finite().optional(),
  }),
  z.strictObject({
    kind: z.literal('create_record'),
    entityId: z.string().min(1),
    values: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({
    kind: z.literal('navigate_card'),
    targetCardId: z.string().min(1),
    targetViewId: z.string().min(1).optional(),
  }),
  z.strictObject({
    kind: z.literal('sync_connector'),
    queryId: z.string().min(1),
  }),
]);

export type SpaceActionStep = z.infer<typeof SpaceActionStepSchema>;

export interface SpaceActionDefinition {
  kind: string;
  entityId?: string;
  label?: string;
  instruction?: string;
  steps?: SpaceActionStep[];
  [key: string]: unknown;
}

export const SpaceActionSchema = z.looseObject({
  kind: z.string().min(1),
  entityId: z.string().min(1).optional(),
  label: z.string().optional(),
  instruction: z.string().optional(),
  steps: z.array(SpaceActionStepSchema).optional(),
});

export interface SpaceEmbedNodeAttrs {
  block?: SpaceBlock;
  embedId?: string;
  component?: string;
  entityId?: string;
  queryIds?: string[];
  cardId?: string;
  props?: Record<string, unknown>;
  restricted?: boolean;
  reason?: string;
}

export interface SpaceEmbedNode {
  type: 'spaceEmbed';
  attrs: SpaceEmbedNodeAttrs;
}

export type AppSpecDiffOpV4 =
  | { op: 'upsert_custom_widget'; cardId: string; viewId: string; block: CustomWidgetBlockSpec }
  | { op: 'insert_block'; cardId: string; viewId: string; parentBlockId?: string; index?: number; block: SpaceBlock }
  | { op: 'update_block'; cardId: string; viewId: string; blockId: string; props: Record<string, unknown> }
  | { op: 'move_block'; cardId: string; viewId: string; blockId: string; targetParentBlockId?: string; index?: number }
  | { op: 'remove_block'; cardId: string; viewId: string; blockId: string }
  | { op: 'reorder_cards'; cardOrder: string[] };

export type AppSpecDiffOp =
  | { op: 'update_meta'; name?: string; subtitle?: string; headline?: string; icon?: string; theme?: string | SpaceThemeConfig; companion?: SpaceCompanionSpec; remixable?: boolean; outcomes?: string[] }
  | { op: 'add_entity'; entityId: string; entity: SpaceEntityDefinition }
  | { op: 'add_field'; entityId: string; fieldId: string; field: SpaceFieldDefinition }
  | { op: 'update_field_meta'; entityId: string; fieldId: string; label?: string; options?: string[]; required?: boolean; minimum?: number; maximum?: number; step?: number; currencyCode?: string; maxRating?: number; placeholder?: string; formula?: string; precision?: number }
  | { op: 'upsert_doc'; docId: string; title: string; initialMarkdown?: string }
  | { op: 'upsert_query'; queryId: string; query: SpaceQueryDefinition }
  | { op: 'upsert_action'; actionId: string; action: SpaceActionDefinition }
  | { op: 'upsert_approval_rule'; rule: SpaceApprovalRule }
  | { op: 'remove_approval_rule'; ruleId: string }
  | { op: 'upsert_ai_task'; taskId: string; task: SpaceAiTaskDefinition }
  | { op: 'add_card'; card: SpaceCardDefinition; index?: number }
  | { op: 'update_card_meta'; cardId: string; title?: string; subtitle?: string; icon?: string; surface?: CardSurfaceVariant; minimizedTile?: MinimizedTileSpec; permissions?: Partial<Record<SpaceRole, CardAccess>> }
  | { op: 'upsert_view'; cardId: string; view: SpaceCardView }
  | AppSpecDiffOpV4;

export interface SpaceCardView {
  id: string;
  label: string;
  kind?: 'overview' | 'detail' | 'list' | 'board' | 'doc' | 'summary' | 'log' | 'custom';
  entityId?: string;
  docId?: string;
  badgeQueryId?: string;
  openui?: string;
  blocks?: SpaceBlock[];
}

export type CardKind = 'doc' | 'tracker' | 'checklist' | 'companion';

export interface SpaceCardDefinition {
  id: string;
  title: string;
  subtitle?: string;
  kind?: CardKind;
  icon?: string;
  surface?: CardSurfaceVariant;
  minimizedTile?: MinimizedTileSpec;
  schemaVersion: number;
  permissions: Record<SpaceRole, CardAccess>;
  social: CardSocialConfig;
  defaultViewId: string;
  views: SpaceCardView[];
  docId?: string;
}

export interface SpaceDocumentV3 {
  format: 'space-mango-document';
  version: SpaceDocumentVersion;
  spaceId: string;
  name: string;
  subtitle?: string;
  headline?: string;
  icon: string;
  theme: string | SpaceThemeConfig;
  companion?: SpaceCompanionSpec;
  remixable: boolean;
  outcomes?: string[];
  entities: Record<string, SpaceEntityDefinition>;
  docs?: Record<string, SpaceDocSpec>;
  queries: Record<string, SpaceQueryDefinition>;
  actions?: Record<string, SpaceActionDefinition>;
  approvalRules: SpaceApprovalRule[];
  aiTasks: Record<string, SpaceAiTaskDefinition>;
  cards: SpaceCardDefinition[];
}

export type SpaceDocument = SpaceDocumentV3;

export interface SpaceDocumentValidationResult {
  valid: boolean;
  errors: string[];
}

const VALID_VERSIONS: readonly SpaceDocumentVersion[] = ['3.1', '3.5', '3.6', '4.0'];
const VALID_ROLES: readonly SpaceRole[] = ['owner', 'editor', 'member', 'viewer'];
const VALID_CARD_ACCESS: readonly CardAccess[] = ['none', 'view', 'use', 'shape'];
const VALID_FIELD_TYPES: readonly SpaceFieldType[] = [
  'string',
  'textarea',
  'number',
  'currency',
  'rating',
  'progress',
  'boolean',
  'date',
  'datetime',
  'email',
  'url',
  'tags',
  'image',
  'relation',
  'attachments',
];
const VALID_AGGREGATES: readonly QueryAggregate[] = ['count', 'sum', 'avg', 'min', 'max', 'list'];
const VALID_TRIGGERS: readonly ApprovalTrigger[] = ['create', 'update', 'delete'];
const VALID_COMPARISON_OPS: readonly ApprovalComparisonOp[] = [
  'eq',
  'ne',
  'lt',
  'lte',
  'gt',
  'gte',
];
const VALID_LOGICAL_OPS: readonly ApprovalLogicalOp[] = ['and', 'or'];
const VALID_CUSTOM_WIDGET_CAPABILITIES: readonly CustomWidgetCapability[] = [
  'read',
  'write',
  'request_action',
];
const VALID_BLOCK_TYPES: readonly BlockType[] = [
  'section',
  'view-tabs',
  'rich-text',
  'callout',
  'divider',
  'card-link',
  'form',
  'button-row',
  'quick-log',
  'metric-row',
  'table',
  'chart',
  'checklist',
  'kanban',
  'filter-bar',
  'reaction-bar',
  'streak-badge',
  'remix-banner',
  'space-embed',
  'calendar',
  'gallery',
  'timeline',
  'progress-bar',
  'poll',
  'custom-widget',
];

const SINGLE_FIELD_REF_PROPS = [
  'fieldId',
  'xFieldId',
  'yFieldId',
  'groupByFieldId',
  'groupFieldId',
  'dateFieldId',
  'startDateFieldId',
  'endDateFieldId',
  'imageFieldId',
  'titleFieldId',
  'labelFieldId',
  'statusFieldId',
  'tagFieldId',
  'ratingFieldId',
] as const;

const UTF8_ENCODER = new TextEncoder();

function getUtf8ByteLength(value: string): number {
  return UTF8_ENCODER.encode(value).length;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPrimitive(value: unknown): value is ApprovalPrimitive {
  if (value === null) {
    return true;
  }
  const t = typeof value;
  if (t === 'number') {
    return Number.isFinite(value);
  }
  return t === 'string' || t === 'boolean';
}

function validatePredicateAst(
  predicate: unknown,
  path: string,
  entityFields: Record<string, SpaceFieldDefinition> | undefined,
  errors: string[]
): void {
  if (typeof predicate === 'string') {
    errors.push(`${path}: free-text string conditions are not allowed; use a typed ApprovalPredicate AST`);
    return;
  }
  if (!isPlainObject(predicate)) {
    errors.push(`${path}: predicate must be an object`);
    return;
  }
  if ('condition' in predicate) {
    errors.push(`${path}.condition: free-text condition properties are not allowed`);
  }

  const op = predicate.op;
  if (!isNonEmptyString(op)) {
    errors.push(`${path}.op: must be a valid operator`);
    return;
  }

  if (VALID_LOGICAL_OPS.includes(op as ApprovalLogicalOp)) {
    if (!Array.isArray(predicate.predicates) || predicate.predicates.length === 0) {
      errors.push(`${path}.predicates: logical "${op}" predicate must contain a non-empty array`);
      return;
    }
    predicate.predicates.forEach((child, idx) => {
      validatePredicateAst(child, `${path}.predicates[${idx}]`, entityFields, errors);
    });
    return;
  }

  if (op === 'in') {
    if (!isNonEmptyString(predicate.fieldId)) {
      errors.push(`${path}.fieldId: must be a non-empty string`);
    } else if (entityFields && !(predicate.fieldId in entityFields)) {
      errors.push(`${path}.fieldId: unknown field "${predicate.fieldId}"`);
    }
    if (!Array.isArray(predicate.value)) {
      errors.push(`${path}.value: "in" operator requires an array of primitive values`);
    } else {
      predicate.value.forEach((item, idx) => {
        if (item === null || !isPrimitive(item)) {
          errors.push(`${path}.value[${idx}]: must be a string, number, or boolean`);
        }
      });
    }
    return;
  }

  if (VALID_COMPARISON_OPS.includes(op as ApprovalComparisonOp)) {
    if (!isNonEmptyString(predicate.fieldId)) {
      errors.push(`${path}.fieldId: must be a non-empty string`);
    } else if (entityFields && !(predicate.fieldId in entityFields)) {
      errors.push(`${path}.fieldId: unknown field "${predicate.fieldId}"`);
    }
    if (!('value' in predicate) || !isPrimitive(predicate.value)) {
      errors.push(`${path}.value: comparison operator "${op}" requires a primitive value`);
    }
    return;
  }

  errors.push(`${path}.op: unsupported operator "${op}"`);
}

function validateJsonSchemaObject(schema: unknown, path: string, errors: string[]): void {
  if (!isPlainObject(schema)) {
    errors.push(`${path}: must be a JSON Schema object`);
    return;
  }
  if (schema.type !== 'object') {
    errors.push(`${path}.type: must be "object"`);
  }
  if (!isPlainObject(schema.properties)) {
    errors.push(`${path}.properties: must be an object`);
  }
  if (schema.required !== undefined && !Array.isArray(schema.required)) {
    errors.push(`${path}.required: must be an array of field names when provided`);
  }
}

function validateFieldMetadata(
  rawField: Record<string, unknown>,
  fieldPath: string,
  errors: string[]
): void {
  if (rawField.currencyCode !== undefined && !isNonEmptyString(rawField.currencyCode)) {
    errors.push(`${fieldPath}.currencyCode: must be a non-empty string`);
  }
  if (
    rawField.maxRating !== undefined &&
    (typeof rawField.maxRating !== 'number' ||
      !Number.isInteger(rawField.maxRating) ||
      rawField.maxRating < 1)
  ) {
    errors.push(`${fieldPath}.maxRating: must be a positive integer`);
  }
  if (
    rawField.step !== undefined &&
    (typeof rawField.step !== 'number' || !Number.isFinite(rawField.step) || rawField.step <= 0)
  ) {
    errors.push(`${fieldPath}.step: must be a positive finite number`);
  }
  if (rawField.placeholder !== undefined && typeof rawField.placeholder !== 'string') {
    errors.push(`${fieldPath}.placeholder: must be a string`);
  }
  if (rawField.formula !== undefined) {
    if (!isNonEmptyString(rawField.formula)) {
      errors.push(`${fieldPath}.formula: must be a non-empty string`);
    } else {
      const syntaxCheck = validateFormulaSyntax(rawField.formula);
      if (!syntaxCheck.valid) {
        errors.push(`${fieldPath}.formula: invalid formula (${syntaxCheck.error ?? 'syntax error'})`);
      }
    }
  }
  if (
    rawField.precision !== undefined &&
    (typeof rawField.precision !== 'number' ||
      !Number.isInteger(rawField.precision) ||
      rawField.precision < 0 ||
      rawField.precision > 10)
  ) {
    errors.push(`${fieldPath}.precision: must be an integer between 0 and 10`);
  }
}

function validateCustomWidgetProps(
  props: Record<string, unknown>,
  blockPath: string,
  entitiesMap: Record<string, SpaceEntityDefinition>,
  errors: string[]
): void {
  if (!isNonEmptyString(props.widgetId)) {
    errors.push(`${blockPath}.props.widgetId: must be a non-empty string`);
  }
  if (!isNonEmptyString(props.title)) {
    errors.push(`${blockPath}.props.title: must be a non-empty string`);
  }
  if (
    typeof props.version !== 'number' ||
    !Number.isInteger(props.version) ||
    props.version < 1
  ) {
    errors.push(`${blockPath}.props.version: must be a positive integer`);
  }
  if (!isNonEmptyString(props.html)) {
    errors.push(`${blockPath}.props.html: must be a non-empty HTML string`);
  } else {
    const htmlBytes = getUtf8ByteLength(props.html);
    if (htmlBytes > CUSTOM_WIDGET_MAX_HTML_BYTES) {
      errors.push(
        `${blockPath}.props.html: exceeds maximum ${CUSTOM_WIDGET_MAX_HTML_BYTES} UTF-8 bytes (${htmlBytes} bytes)`
      );
    }
  }
  if (props.heightMode !== 'auto' && props.heightMode !== 'fixed') {
    errors.push(`${blockPath}.props.heightMode: must be "auto" or "fixed"`);
  }
  const hasValidMin =
    typeof props.minHeightPx === 'number' &&
    Number.isFinite(props.minHeightPx) &&
    props.minHeightPx > 0;
  if (props.minHeightPx !== undefined && !hasValidMin) {
    errors.push(`${blockPath}.props.minHeightPx: must be a positive finite number`);
  }
  const hasValidMax =
    typeof props.maxHeightPx === 'number' &&
    Number.isFinite(props.maxHeightPx) &&
    props.maxHeightPx > 0;
  if (props.maxHeightPx !== undefined && !hasValidMax) {
    errors.push(`${blockPath}.props.maxHeightPx: must be a positive finite number`);
  }
  if (hasValidMin && hasValidMax && (props.maxHeightPx as number) < (props.minHeightPx as number)) {
    errors.push(`${blockPath}.props.maxHeightPx: must be >= minHeightPx`);
  }

  if (!Array.isArray(props.boundEntityIds)) {
    errors.push(`${blockPath}.props.boundEntityIds: must be an array`);
  } else {
    props.boundEntityIds.forEach((entityId, idx) => {
      if (!isNonEmptyString(entityId)) {
        errors.push(`${blockPath}.props.boundEntityIds[${idx}]: must be a non-empty string`);
      } else if (!(entityId in entitiesMap)) {
        errors.push(`${blockPath}.props.boundEntityIds[${idx}]: unknown entity "${entityId}"`);
      }
    });
  }

  if (!Array.isArray(props.capabilities)) {
    errors.push(`${blockPath}.props.capabilities: must be an array`);
  } else {
    props.capabilities.forEach((cap, idx) => {
      if (!VALID_CUSTOM_WIDGET_CAPABILITIES.includes(cap as CustomWidgetCapability)) {
        errors.push(
          `${blockPath}.props.capabilities[${idx}]: invalid capability "${String(cap)}"`
        );
      }
    });
  }

  if (props.themeTokens !== undefined) {
    if (!Array.isArray(props.themeTokens)) {
      errors.push(`${blockPath}.props.themeTokens: must be an array of strings`);
    } else {
      props.themeTokens.forEach((token, idx) => {
        if (!isNonEmptyString(token)) {
          errors.push(`${blockPath}.props.themeTokens[${idx}]: must be a non-empty string`);
        }
      });
    }
  }
  if (props.previewSummary !== undefined && typeof props.previewSummary !== 'string') {
    errors.push(`${blockPath}.props.previewSummary: must be a string`);
  }
}

/**
 * Validates structural shape and full referential integrity of a SpaceDocument v3.1–v4.0 object.
 */
export function validateSpaceDocumentV3(doc: unknown): SpaceDocumentValidationResult {
  const errors: string[] = [];

  if (!isPlainObject(doc)) {
    return { valid: false, errors: ['document: must be a non-null object'] };
  }

  if (doc.format !== 'space-mango-document') {
    errors.push('format: must equal "space-mango-document"');
  }
  if (!VALID_VERSIONS.includes(doc.version as SpaceDocumentVersion)) {
    errors.push('version: must equal "3.1", "3.5", "3.6", or "4.0"');
  }
  if (!isNonEmptyString(doc.spaceId)) {
    errors.push('spaceId: must be a non-empty string');
  }
  if (!isNonEmptyString(doc.name)) {
    errors.push('name: must be a non-empty string');
  }
  if (!isNonEmptyString(doc.icon)) {
    errors.push('icon: must be a non-empty string');
  }
  if (typeof doc.theme === 'string') {
    if (!isNonEmptyString(doc.theme)) {
      errors.push('theme: must be a non-empty string');
    }
  } else if (isPlainObject(doc.theme)) {
    if (doc.theme.preset !== undefined && !isNonEmptyString(doc.theme.preset)) {
      errors.push('theme.preset: must be a non-empty string');
    }
  } else {
    errors.push('theme: must be a non-empty string or theme configuration object');
  }
  if (typeof doc.remixable !== 'boolean') {
    errors.push('remixable: must be a boolean');
  }

  const docsMap: Record<string, SpaceDocSpec> = {};
  if (doc.docs !== undefined) {
    if (!isPlainObject(doc.docs)) {
      errors.push('docs: must be an object');
    } else {
      for (const [docId, rawDoc] of Object.entries(doc.docs)) {
        if (!isNonEmptyString(docId)) {
          errors.push('docs: docId keys must be non-empty strings');
          continue;
        }
        if (!isPlainObject(rawDoc)) {
          errors.push(`docs.${docId}: must be an object`);
          continue;
        }
        if (!isNonEmptyString(rawDoc.title)) {
          errors.push(`docs.${docId}.title: must be a non-empty string`);
        }
        docsMap[docId] = rawDoc as unknown as SpaceDocSpec;
      }
    }
  }

  if (doc.companion !== undefined) {
    if (!isPlainObject(doc.companion)) {
      errors.push('companion: must be an object');
    } else {
      if (typeof doc.companion.enabled !== 'boolean') {
        errors.push('companion.enabled: must be a boolean');
      }
      if (!isNonEmptyString(doc.companion.name)) {
        errors.push('companion.name: must be a non-empty string');
      }
    }
  }

  const entitiesMap: Record<string, SpaceEntityDefinition> = {};
  if (!isPlainObject(doc.entities)) {
    errors.push('entities: must be an object');
  } else {
    for (const [entityId, rawEntity] of Object.entries(doc.entities)) {
      if (!isNonEmptyString(entityId)) {
        errors.push('entities: entityId keys must be non-empty strings');
        continue;
      }
      if (!isPlainObject(rawEntity)) {
        errors.push(`entities.${entityId}: must be an object`);
        continue;
      }
      if (!isNonEmptyString(rawEntity.slug)) {
        errors.push(`entities.${entityId}.slug: must be a non-empty string`);
      }
      if (!isNonEmptyString(rawEntity.label)) {
        errors.push(`entities.${entityId}.label: must be a non-empty string`);
      }
      const fieldsMap: Record<string, SpaceFieldDefinition> = {};
      if (!isPlainObject(rawEntity.fields)) {
        errors.push(`entities.${entityId}.fields: must be an object`);
      } else {
        for (const [fieldId, rawField] of Object.entries(rawEntity.fields)) {
          if (!isNonEmptyString(fieldId)) {
            errors.push(`entities.${entityId}.fields: fieldId keys must be non-empty strings`);
            continue;
          }
          if (!isPlainObject(rawField)) {
            errors.push(`entities.${entityId}.fields.${fieldId}: must be an object`);
            continue;
          }
          const fieldPath = `entities.${entityId}.fields.${fieldId}`;
          if (!isNonEmptyString(rawField.slug)) {
            errors.push(`${fieldPath}.slug: must be a non-empty string`);
          }
          if (!isNonEmptyString(rawField.label)) {
            errors.push(`${fieldPath}.label: must be a non-empty string`);
          }
          if (!VALID_FIELD_TYPES.includes(rawField.type as SpaceFieldType)) {
            errors.push(`${fieldPath}.type: invalid field type "${String(rawField.type)}"`);
          }
          validateFieldMetadata(rawField, fieldPath, errors);
          fieldsMap[fieldId] = rawField as unknown as SpaceFieldDefinition;
        }
      }
      entitiesMap[entityId] = {
        slug: String(rawEntity.slug ?? ''),
        label: String(rawEntity.label ?? ''),
        fields: fieldsMap,
      };
    }
  }

  const queriesMap: Record<string, SpaceQueryDefinition> = {};
  if (!isPlainObject(doc.queries)) {
    errors.push('queries: must be an object');
  } else {
    for (const [queryId, rawQuery] of Object.entries(doc.queries)) {
      if (!isNonEmptyString(queryId)) {
        errors.push('queries: queryId keys must be non-empty strings');
        continue;
      }
      if (!isPlainObject(rawQuery)) {
        errors.push(`queries.${queryId}: must be an object`);
        continue;
      }
      if ('condition' in rawQuery) {
        errors.push(`queries.${queryId}.condition: free-text condition is not allowed; use filter AST`);
      }
      const entityId = rawQuery.entityId;
      const entity = isNonEmptyString(entityId) ? entitiesMap[entityId] : undefined;
      if (!isNonEmptyString(entityId)) {
        errors.push(`queries.${queryId}.entityId: must be a non-empty string`);
      } else if (!entity) {
        errors.push(`queries.${queryId}.entityId: unknown entity "${entityId}"`);
      }

      if (!VALID_AGGREGATES.includes(rawQuery.aggregate as QueryAggregate)) {
        errors.push(
          `queries.${queryId}.aggregate: invalid aggregate "${String(rawQuery.aggregate)}"`
        );
      }
      if (rawQuery.fieldId !== undefined) {
        if (!isNonEmptyString(rawQuery.fieldId)) {
          errors.push(`queries.${queryId}.fieldId: must be a non-empty string`);
        } else if (entity && !(rawQuery.fieldId in entity.fields)) {
          errors.push(
            `queries.${queryId}.fieldId: unknown field "${rawQuery.fieldId}" on entity "${entityId}"`
          );
        }
      }
      if (rawQuery.groupByFieldId !== undefined) {
        if (!isNonEmptyString(rawQuery.groupByFieldId)) {
          errors.push(`queries.${queryId}.groupByFieldId: must be a non-empty string`);
        } else if (entity && !(rawQuery.groupByFieldId in entity.fields)) {
          errors.push(
            `queries.${queryId}.groupByFieldId: unknown field "${rawQuery.groupByFieldId}" on entity "${entityId}"`
          );
        }
      }
      if (rawQuery.orderBy !== undefined) {
        if (!isPlainObject(rawQuery.orderBy)) {
          errors.push(`queries.${queryId}.orderBy: must be an object`);
        } else {
          if (!isNonEmptyString(rawQuery.orderBy.fieldId)) {
            errors.push(`queries.${queryId}.orderBy.fieldId: must be a non-empty string`);
          } else if (entity && !(rawQuery.orderBy.fieldId in entity.fields)) {
            errors.push(
              `queries.${queryId}.orderBy.fieldId: unknown field "${rawQuery.orderBy.fieldId}" on entity "${entityId}"`
            );
          }
          if (rawQuery.orderBy.direction !== 'asc' && rawQuery.orderBy.direction !== 'desc') {
            errors.push(`queries.${queryId}.orderBy.direction: must be "asc" or "desc"`);
          }
        }
      }
      if (rawQuery.filter !== undefined) {
        validatePredicateAst(rawQuery.filter, `queries.${queryId}.filter`, entity?.fields, errors);
      }
      if (rawQuery.connectorSource !== undefined) {
        const csParsed = SpaceQueryConnectorSourceSchema.safeParse(rawQuery.connectorSource);
        if (!csParsed.success) {
          for (const issue of csParsed.error.issues) {
            const subPath = issue.path.map((seg) => `.${String(seg)}`).join('');
            errors.push(`queries.${queryId}.connectorSource${subPath}: ${issue.message}`);
          }
        }
      }

      queriesMap[queryId] = rawQuery as unknown as SpaceQueryDefinition;
    }
  }

  if (!Array.isArray(doc.approvalRules)) {
    errors.push('approvalRules: must be an array');
  } else {
    const ruleIds = new Set<string>();
    doc.approvalRules.forEach((rawRule, idx) => {
      const path = `approvalRules[${idx}]`;
      if (!isPlainObject(rawRule)) {
        errors.push(`${path}: must be an object`);
        return;
      }
      if ('condition' in rawRule) {
        errors.push(`${path}.condition: free-text condition is not allowed; use typed predicate AST`);
      }
      if (!isNonEmptyString(rawRule.id)) {
        errors.push(`${path}.id: must be a non-empty string`);
      } else if (ruleIds.has(rawRule.id)) {
        errors.push(`${path}.id: duplicate approvalRule id "${rawRule.id}"`);
      } else {
        ruleIds.add(rawRule.id);
      }

      const entityId = rawRule.entityId;
      const entity = isNonEmptyString(entityId) ? entitiesMap[entityId] : undefined;
      if (!isNonEmptyString(entityId)) {
        errors.push(`${path}.entityId: must be a non-empty string`);
      } else if (!entity) {
        errors.push(`${path}.entityId: unknown entity "${entityId}"`);
      }

      if (!Array.isArray(rawRule.trigger) || rawRule.trigger.length === 0) {
        errors.push(`${path}.trigger: must be a non-empty array`);
      } else {
        rawRule.trigger.forEach((t, tIdx) => {
          if (!VALID_TRIGGERS.includes(t as ApprovalTrigger)) {
            errors.push(`${path}.trigger[${tIdx}]: invalid trigger "${String(t)}"`);
          }
        });
      }

      if (!VALID_ROLES.includes(rawRule.approverRole as SpaceRole)) {
        errors.push(`${path}.approverRole: invalid role "${String(rawRule.approverRole)}"`);
      }

      validatePredicateAst(rawRule.predicate, `${path}.predicate`, entity?.fields, errors);
    });
  }

  const aiTasksMap: Record<string, SpaceAiTaskDefinition> = {};
  if (!isPlainObject(doc.aiTasks)) {
    errors.push('aiTasks: must be an object');
  } else {
    for (const [taskId, rawTask] of Object.entries(doc.aiTasks)) {
      if (!isNonEmptyString(taskId)) {
        errors.push('aiTasks: taskId keys must be non-empty strings');
        continue;
      }
      if (!isPlainObject(rawTask)) {
        errors.push(`aiTasks.${taskId}: must be an object`);
        continue;
      }
      if (!isNonEmptyString(rawTask.label)) {
        errors.push(`aiTasks.${taskId}.label: must be a non-empty string`);
      }
      if (!isNonEmptyString(rawTask.instructions)) {
        errors.push(`aiTasks.${taskId}.instructions: must be a non-empty string`);
      }
      validateJsonSchemaObject(rawTask.inputSchema, `aiTasks.${taskId}.inputSchema`, errors);
      validateJsonSchemaObject(rawTask.outputSchema, `aiTasks.${taskId}.outputSchema`, errors);
      if (!isNonEmptyString(rawTask.targetEntityId)) {
        errors.push(`aiTasks.${taskId}.targetEntityId: must be a non-empty string`);
      } else if (!(rawTask.targetEntityId in entitiesMap)) {
        errors.push(
          `aiTasks.${taskId}.targetEntityId: unknown entity "${rawTask.targetEntityId}"`
        );
      }
      if (
        typeof rawTask.maxCostMicrocents !== 'number' ||
        !Number.isFinite(rawTask.maxCostMicrocents) ||
        rawTask.maxCostMicrocents <= 0
      ) {
        errors.push(`aiTasks.${taskId}.maxCostMicrocents: must be a positive finite number`);
      }
      aiTasksMap[taskId] = rawTask as unknown as SpaceAiTaskDefinition;
    }
  }

  if (!Array.isArray(doc.cards)) {
    errors.push('cards: must be an array');
  } else {
    const cardIds = new Set<string>();
    const cardViewsByCardId = new Map<string, Set<string>>();
    doc.cards.forEach((rawCard, cIdx) => {
      if (isPlainObject(rawCard) && isNonEmptyString(rawCard.id)) {
        if (cardIds.has(rawCard.id)) {
          errors.push(`cards[${cIdx}].id: duplicate card id "${rawCard.id}"`);
        }
        cardIds.add(rawCard.id);
        const viewIdSet = new Set<string>();
        if (Array.isArray(rawCard.views)) {
          for (const rawView of rawCard.views) {
            if (isPlainObject(rawView) && isNonEmptyString(rawView.id)) {
              viewIdSet.add(rawView.id);
            }
          }
        }
        cardViewsByCardId.set(rawCard.id, viewIdSet);
      }
    });

    const actionsMap: Record<string, SpaceActionDefinition> = {};
    if (doc.actions !== undefined) {
      if (!isPlainObject(doc.actions)) {
        errors.push('actions: must be an object');
      } else {
        for (const [actionId, rawAction] of Object.entries(doc.actions)) {
          if (!isNonEmptyString(actionId)) {
            errors.push('actions: actionId keys must be non-empty strings');
            continue;
          }
          if (!isPlainObject(rawAction)) {
            errors.push(`actions.${actionId}: must be an object`);
            continue;
          }
          const parsedAction = SpaceActionSchema.safeParse(rawAction);
          if (!parsedAction.success) {
            for (const issue of parsedAction.error.issues) {
              const subPath = issue.path
                .map((seg) => (typeof seg === 'number' ? `[${seg}]` : `.${String(seg)}`))
                .join('');
              errors.push(`actions.${actionId}${subPath}: ${issue.message}`);
            }
          }
          if (rawAction.entityId !== undefined) {
            if (!isNonEmptyString(rawAction.entityId)) {
              errors.push(`actions.${actionId}.entityId: must be a non-empty string`);
            } else if (!(rawAction.entityId in entitiesMap)) {
              errors.push(`actions.${actionId}.entityId: unknown entity "${rawAction.entityId}"`);
            }
          }
          if (Array.isArray(rawAction.steps)) {
            rawAction.steps.forEach((rawStep, sIdx) => {
              if (!isPlainObject(rawStep)) return;
              const stepPath = `actions.${actionId}.steps[${sIdx}]`;
              const stepEntityId = isNonEmptyString(rawStep.entityId)
                ? rawStep.entityId
                : isNonEmptyString(rawAction.entityId)
                  ? rawAction.entityId
                  : undefined;
              if (isNonEmptyString(rawStep.entityId) && !(rawStep.entityId in entitiesMap)) {
                errors.push(`${stepPath}.entityId: unknown entity "${rawStep.entityId}"`);
              }
              if (rawStep.kind === 'increment_field' && isNonEmptyString(rawStep.fieldId)) {
                if (!stepEntityId || !(stepEntityId in entitiesMap)) {
                  errors.push(`${stepPath}.fieldId: requires a valid entityId to resolve "${rawStep.fieldId}"`);
                } else if (!(rawStep.fieldId in entitiesMap[stepEntityId].fields)) {
                  errors.push(
                    `${stepPath}.fieldId: unknown field "${rawStep.fieldId}" on entity "${stepEntityId}"`
                  );
                }
              }
              if (rawStep.kind === 'navigate_card' && isNonEmptyString(rawStep.targetCardId)) {
                if (!cardIds.has(rawStep.targetCardId)) {
                  errors.push(`${stepPath}.targetCardId: unknown card "${rawStep.targetCardId}"`);
                } else if (isNonEmptyString(rawStep.targetViewId)) {
                  const viewsForCard = cardViewsByCardId.get(rawStep.targetCardId);
                  if (viewsForCard && !viewsForCard.has(rawStep.targetViewId)) {
                    errors.push(
                      `${stepPath}.targetViewId: unknown view "${rawStep.targetViewId}" on card "${rawStep.targetCardId}"`
                    );
                  }
                }
              }
              if (rawStep.kind === 'sync_connector' && isNonEmptyString(rawStep.queryId)) {
                if (!(rawStep.queryId in queriesMap)) {
                  errors.push(`${stepPath}.queryId: unknown query "${rawStep.queryId}"`);
                }
              }
            });
          }
          actionsMap[actionId] = rawAction as unknown as SpaceActionDefinition;
        }
      }
    }

    doc.cards.forEach((rawCard, cIdx) => {
      const cardPath = `cards[${cIdx}]`;
      if (!isPlainObject(rawCard)) {
        errors.push(`${cardPath}: must be an object`);
        return;
      }
      if (!isNonEmptyString(rawCard.id)) {
        errors.push(`${cardPath}.id: must be a non-empty string`);
      }
      if (!isNonEmptyString(rawCard.title)) {
        errors.push(`${cardPath}.title: must be a non-empty string`);
      }
      if (
        typeof rawCard.schemaVersion !== 'number' ||
        !Number.isInteger(rawCard.schemaVersion) ||
        rawCard.schemaVersion < 1
      ) {
        errors.push(`${cardPath}.schemaVersion: must be a positive integer`);
      }

      if (!isPlainObject(rawCard.permissions)) {
        errors.push(`${cardPath}.permissions: must be an object`);
      } else {
        for (const role of VALID_ROLES) {
          const access = rawCard.permissions[role];
          if (!VALID_CARD_ACCESS.includes(access as CardAccess)) {
            errors.push(
              `${cardPath}.permissions.${role}: invalid access "${String(access)}"`
            );
          }
        }
      }

      if (!isPlainObject(rawCard.social)) {
        errors.push(`${cardPath}.social: must be an object`);
      } else {
        if (typeof rawCard.social.reactionsEnabled !== 'boolean') {
          errors.push(`${cardPath}.social.reactionsEnabled: must be a boolean`);
        }
        if (typeof rawCard.social.celebrateMilestones !== 'boolean') {
          errors.push(`${cardPath}.social.celebrateMilestones: must be a boolean`);
        }
      }

      if (rawCard.minimizedTile !== undefined) {
        if (!isPlainObject(rawCard.minimizedTile)) {
          errors.push(`${cardPath}.minimizedTile: must be an object`);
        } else if (rawCard.minimizedTile.statusQueryId !== undefined) {
          if (!isNonEmptyString(rawCard.minimizedTile.statusQueryId)) {
            errors.push(`${cardPath}.minimizedTile.statusQueryId: must be a non-empty string`);
          } else if (!(rawCard.minimizedTile.statusQueryId in queriesMap)) {
            errors.push(
              `${cardPath}.minimizedTile.statusQueryId: unknown query "${rawCard.minimizedTile.statusQueryId}"`
            );
          }
        }
      }

      const viewIds = new Set<string>();
      if (!Array.isArray(rawCard.views) || rawCard.views.length === 0) {
        errors.push(`${cardPath}.views: must be a non-empty array`);
      } else {
        rawCard.views.forEach((rawView, vIdx) => {
          if (isPlainObject(rawView) && isNonEmptyString(rawView.id)) {
            if (viewIds.has(rawView.id)) {
              errors.push(`${cardPath}.views[${vIdx}].id: duplicate view id "${rawView.id}"`);
            }
            viewIds.add(rawView.id);
          }
        });

        rawCard.views.forEach((rawView, vIdx) => {
          const viewPath = `${cardPath}.views[${vIdx}]`;
          if (!isPlainObject(rawView)) {
            errors.push(`${viewPath}: must be an object`);
            return;
          }
          if (!isNonEmptyString(rawView.id)) {
            errors.push(`${viewPath}.id: must be a non-empty string`);
          }
          if (!isNonEmptyString(rawView.label)) {
            errors.push(`${viewPath}.label: must be a non-empty string`);
          }
          if (rawView.entityId !== undefined) {
            if (!isNonEmptyString(rawView.entityId)) {
              errors.push(`${viewPath}.entityId: must be a non-empty string`);
            } else if (!(rawView.entityId in entitiesMap)) {
              errors.push(`${viewPath}.entityId: unknown entity "${rawView.entityId}"`);
            }
          }
          if (rawView.docId !== undefined) {
            if (!isNonEmptyString(rawView.docId)) {
              errors.push(`${viewPath}.docId: must be a non-empty string`);
            } else if (!(rawView.docId in docsMap)) {
              errors.push(`${viewPath}.docId: unknown doc "${rawView.docId}"`);
            }
          }
          if (rawView.badgeQueryId !== undefined) {
            if (!isNonEmptyString(rawView.badgeQueryId)) {
              errors.push(`${viewPath}.badgeQueryId: must be a non-empty string`);
            } else if (!(rawView.badgeQueryId in queriesMap)) {
              errors.push(`${viewPath}.badgeQueryId: unknown query "${rawView.badgeQueryId}"`);
            }
          }
          if (rawView.openui !== undefined && !isNonEmptyString(rawView.openui)) {
            errors.push(`${viewPath}.openui: must be a non-empty string when provided`);
          }
          if (rawView.blocks === undefined) {
            if (rawView.openui === undefined) {
              errors.push(`${viewPath}: must provide either "openui" or "blocks"`);
            }
            return;
          }
          if (!Array.isArray(rawView.blocks)) {
            errors.push(`${viewPath}.blocks: must be an array`);
            return;
          }

          const blockIds = new Set<string>();
          const validateBlockRefsRecursive = (block: SpaceBlock, blockPath: string): void => {
            const def = blockRegistry[block.type];
            if (def && 'validateRefs' in def && typeof def.validateRefs === 'function') {
              const refCtx: BlockRefValidationContext = {
                blockPath,
                viewEntityId: typeof rawView.entityId === 'string' ? rawView.entityId : undefined,
                cardId: typeof rawCard.id === 'string' ? rawCard.id : String(cIdx),
                viewIds,
                cardIds,
                cardViewsByCardId,
                entities: entitiesMap,
                queries: queriesMap,
                actions: actionsMap,
                aiTasks: aiTasksMap,
                docs: docsMap,
                errors,
              };
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              (def.validateRefs as (props: any, ctx: BlockRefValidationContext) => void)(block.props, refCtx);
            }
            if ('children' in block && Array.isArray(block.children)) {
              block.children.forEach((child, childIdx) => {
                validateBlockRefsRecursive(child, `${blockPath}.children[${childIdx}]`);
              });
            }
          };

          rawView.blocks.forEach((rawBlock, bIdx) => {
            const blockPath = `${viewPath}.blocks[${bIdx}]`;
            const treeCheck = validateSpaceBlockTree(rawBlock, blockPath, 1, blockIds, errors);
            if (
              treeCheck.valid ||
              (isPlainObject(rawBlock) &&
                rawBlock.type === 'custom-widget' &&
                isPlainObject(rawBlock.props))
            ) {
              validateBlockRefsRecursive(rawBlock as SpaceBlock, blockPath);
            }
          });
        });
      }

      if (!isNonEmptyString(rawCard.defaultViewId)) {
        errors.push(`${cardPath}.defaultViewId: must be a non-empty string`);
      } else if (!viewIds.has(rawCard.defaultViewId)) {
        errors.push(
          `${cardPath}.defaultViewId: unknown view "${rawCard.defaultViewId}" in card "${String(rawCard.id ?? cIdx)}"`
        );
      }
    });
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

function resolveDateToken(value: ApprovalPrimitive): ApprovalPrimitive {
  if (typeof value !== 'string') {
    return value;
  }
  const match = /^\$today(?:([+-])(\d+)d)?$/.exec(value.trim());
  if (!match) {
    return value;
  }
  const now = new Date();
  const utcDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (match[1] && match[2]) {
    const offset = Number.parseInt(match[2], 10) * (match[1] === '-' ? -1 : 1);
    utcDay.setUTCDate(utcDay.getUTCDate() + offset);
  }
  return utcDay.toISOString().slice(0, 10);
}

function compareOrderedValues(
  fieldValue: unknown,
  targetValue: ApprovalPrimitive
): number | null {
  if (fieldValue === null || fieldValue === undefined || targetValue === null) {
    return null;
  }
  const resolvedTarget = resolveDateToken(targetValue);
  if (typeof fieldValue === 'number' && typeof resolvedTarget === 'number') {
    if (!Number.isFinite(fieldValue) || !Number.isFinite(resolvedTarget)) {
      return null;
    }
    if (fieldValue < resolvedTarget) return -1;
    if (fieldValue > resolvedTarget) return 1;
    return 0;
  }
  if (typeof fieldValue === 'string' && typeof resolvedTarget === 'string') {
    if (fieldValue < resolvedTarget) return -1;
    if (fieldValue > resolvedTarget) return 1;
    return 0;
  }
  return null;
}

/**
 * Deterministically evaluates a typed ApprovalPredicate AST against record values.
 * Executes in-memory with zero eval and strict type handling.
 */
export function evaluateApprovalPredicate(
  predicate: ApprovalPredicate,
  values: Record<string, unknown>
): boolean {
  if (!isPlainObject(predicate) || !isNonEmptyString(predicate.op)) {
    return false;
  }

  switch (predicate.op) {
    case 'and': {
      if (!Array.isArray(predicate.predicates) || predicate.predicates.length === 0) {
        return false;
      }
      return predicate.predicates.every((child) => evaluateApprovalPredicate(child, values));
    }
    case 'or': {
      if (!Array.isArray(predicate.predicates) || predicate.predicates.length === 0) {
        return false;
      }
      return predicate.predicates.some((child) => evaluateApprovalPredicate(child, values));
    }
    case 'in': {
      if (!Array.isArray(predicate.value)) {
        return false;
      }
      const fieldValue = values[predicate.fieldId];
      if (fieldValue === undefined || fieldValue === null) {
        return false;
      }
      if (Array.isArray(fieldValue)) {
        return fieldValue.some((item) => predicate.value.includes(item as string | number | boolean));
      }
      return predicate.value.includes(fieldValue as string | number | boolean);
    }
    case 'eq': {
      const fieldValue = values[predicate.fieldId];
      if (fieldValue === undefined) {
        return false;
      }
      return fieldValue === resolveDateToken(predicate.value);
    }
    case 'ne': {
      const fieldValue = values[predicate.fieldId];
      if (fieldValue === undefined) {
        return false;
      }
      return fieldValue !== resolveDateToken(predicate.value);
    }
    case 'lt': {
      const cmp = compareOrderedValues(values[predicate.fieldId], predicate.value);
      return cmp !== null && cmp < 0;
    }
    case 'lte': {
      const cmp = compareOrderedValues(values[predicate.fieldId], predicate.value);
      return cmp !== null && cmp <= 0;
    }
    case 'gt': {
      const cmp = compareOrderedValues(values[predicate.fieldId], predicate.value);
      return cmp !== null && cmp > 0;
    }
    case 'gte': {
      const cmp = compareOrderedValues(values[predicate.fieldId], predicate.value);
      return cmp !== null && cmp >= 0;
    }
    default:
      return false;
  }
}

const REMIX_RUNTIME_DOC_KEYS = [
  'records',
  'recordsByEntity',
  'reactionsByCard',
  'seedRecords',
  'cheersCount',
] as const;

const REMIX_RUNTIME_CARD_KEYS = [
  'cheersCount',
  'reactions',
  'records',
  'seedRecords',
] as const;

const REMIX_RUNTIME_BLOCK_PROP_KEYS = [
  'cheersCount',
  'totalCheers',
  'reactions',
  'viewerEmojis',
  'records',
  'votes',
  'voteCounts',
  'voterIds',
] as const;

const DISALLOWED_DROP_OPS = new Set([
  'drop_entity',
  'drop_field',
  'drop_doc',
  'drop_card',
  'drop_record',
  'delete_entity',
  'delete_field',
  'delete_doc',
  'delete_card',
  'delete_record',
  'remove_entity',
  'remove_field',
  'remove_doc',
  'remove_card',
]);

function stripRuntimeKeys(target: unknown, keys: readonly string[]): void {
  if (!isPlainObject(target)) return;
  for (const key of keys) {
    if (key in target) {
      delete target[key];
    }
  }
}

const REMIX_PRIVATE_KEY_SET = new Set([
  'ownerId',
  'userId',
  'createdBy',
  'updatedBy',
  'authorId',
  'memberIds',
  'voterIds',
  'credentials',
  'apiKey',
  'accessToken',
  'refreshToken',
  'secret',
  'token',
  'authToken',
  'password',
  'connectionId',
]);

function stripPrivateKeysRecursive(target: unknown): void {
  if (Array.isArray(target)) {
    for (const item of target) {
      stripPrivateKeysRecursive(item);
    }
    return;
  }
  if (!isPlainObject(target)) return;
  for (const key of Object.keys(target)) {
    if (REMIX_PRIVATE_KEY_SET.has(key)) {
      delete target[key];
    } else {
      stripPrivateKeysRecursive(target[key]);
    }
  }
}

export interface SanitizeForRemixOptions {
  newSpaceId?: string;
  newName?: string;
  preserveDocs?: boolean;
}

/**
 * Clones a SpaceDocument blueprint for remixing under a new spaceId,
 * preserving shared entities/docs/actions/approvalRules/aiTasks/queries/views/cards
 * (including Tier-B custom-widget schemas) while stripping private-only cards,
 * transient runtime counters/records, and private user IDs/credentials.
 */
export function sanitizeDocumentForRemix(
  doc: SpaceDocumentV3,
  newSpaceIdOrOptions?: string | SanitizeForRemixOptions,
  newName?: string,
  extraOptions?: SanitizeForRemixOptions
): SpaceDocumentV3 {
  const opts: SanitizeForRemixOptions =
    typeof newSpaceIdOrOptions === 'object' && newSpaceIdOrOptions !== null
      ? newSpaceIdOrOptions
      : {
          newSpaceId: newSpaceIdOrOptions,
          newName,
          ...extraOptions,
        };

  const resolvedSpaceId = opts.newSpaceId;
  const resolvedName = opts.newName;
  const preserveDocs = opts.preserveDocs !== false;

  const cloned = structuredClone(doc);
  if (typeof resolvedSpaceId === 'string' && resolvedSpaceId.trim().length > 0) {
    cloned.spaceId = resolvedSpaceId;
  }
  if (typeof resolvedName === 'string' && resolvedName.trim().length > 0) {
    cloned.name = resolvedName;
  }

  stripRuntimeKeys(cloned, REMIX_RUNTIME_DOC_KEYS);
  if (cloned.companion) {
    stripRuntimeKeys(cloned.companion, ['cheersCount']);
  }

  if (!preserveDocs) {
    delete cloned.docs;
  }

  stripPrivateKeysRecursive(cloned);

  const keptCards = cloned.cards.filter(
    (card) => !(card.permissions.viewer === 'none' && card.permissions.member === 'none')
  );
  const keptCardIds = new Set(keptCards.map((card) => card.id));

  const sanitizeBlockList = (blocks: SpaceBlock[]): SpaceBlock[] =>
    blocks.filter((block) => {
      if (
        block.type === 'card-link' &&
        typeof block.props.targetCardId === 'string' &&
        !keptCardIds.has(block.props.targetCardId)
      ) {
        return false;
      }
      if (!preserveDocs && block.type === 'living-doc') {
        return false;
      }
      stripRuntimeKeys(block.props, REMIX_RUNTIME_BLOCK_PROP_KEYS);
      if ('children' in block && Array.isArray(block.children)) {
        block.children = sanitizeBlockList(block.children);
      }
      return true;
    });

  for (const card of keptCards) {
    stripRuntimeKeys(card, REMIX_RUNTIME_CARD_KEYS);
    if (!preserveDocs && card.docId !== undefined) {
      delete card.docId;
    }
    if (!preserveDocs) {
      card.views = card.views.filter((view) => view.docId === undefined);
      if (card.views.length > 0 && !card.views.some((v) => v.id === card.defaultViewId)) {
        card.defaultViewId = card.views[0].id;
      }
    }
    for (const view of card.views) {
      if (Array.isArray(view.blocks)) {
        view.blocks = sanitizeBlockList(view.blocks);
      }
    }
  }

  cloned.cards = keptCards;
  return cloned;
}

function isContainerBlock(block: SpaceBlock): block is SpaceBlock & { children?: SpaceBlock[] } {
  const def = blockRegistry[block.type];
  return Boolean(def && 'isContainer' in def && def.isContainer);
}

function getSubtreeHeight(block: SpaceBlock): number {
  if (!isContainerBlock(block) || !Array.isArray(block.children) || block.children.length === 0) {
    return 1;
  }
  let maxChild = 0;
  for (const child of block.children) {
    const h = getSubtreeHeight(child);
    if (h > maxChild) maxChild = h;
  }
  return 1 + maxChild;
}

function findBlockInTree(blocks: SpaceBlock[], blockId: string): SpaceBlock | null {
  for (const block of blocks) {
    if (block.id === blockId) return block;
    if (isContainerBlock(block) && Array.isArray(block.children)) {
      const found = findBlockInTree(block.children, blockId);
      if (found) return found;
    }
  }
  return null;
}

function detachBlockFromTree(blocks: SpaceBlock[], blockId: string): SpaceBlock | null {
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (block.id === blockId) {
      blocks.splice(i, 1);
      return block;
    }
    if (isContainerBlock(block) && Array.isArray(block.children)) {
      const removed = detachBlockFromTree(block.children, blockId);
      if (removed) return removed;
    }
  }
  return null;
}

function insertBlockIntoTree(
  blocks: SpaceBlock[],
  newBlock: SpaceBlock,
  parentBlockId: string | undefined,
  index: number | undefined,
  currentDepth: number
): boolean {
  const subtreeHeight = getSubtreeHeight(newBlock);
  if (!parentBlockId) {
    if (currentDepth - 1 + subtreeHeight > MAX_BLOCK_TREE_DEPTH) {
      return false;
    }
    if (typeof index === 'number' && index >= 0 && index <= blocks.length) {
      blocks.splice(index, 0, newBlock);
    } else {
      blocks.push(newBlock);
    }
    return true;
  }

  for (const block of blocks) {
    if (block.id === parentBlockId) {
      if (!isContainerBlock(block)) {
        return false;
      }
      if (currentDepth + subtreeHeight > MAX_BLOCK_TREE_DEPTH) {
        return false;
      }
      if (!Array.isArray(block.children)) {
        block.children = [];
      }
      if (typeof index === 'number' && index >= 0 && index <= block.children.length) {
        block.children.splice(index, 0, newBlock);
      } else {
        block.children.push(newBlock);
      }
      return true;
    }
    if (isContainerBlock(block) && Array.isArray(block.children)) {
      if (insertBlockIntoTree(block.children, newBlock, parentBlockId, index, currentDepth + 1)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Deterministically applies an additive-only AppSpecDiff patch to evolve a SpaceDocument.
 * Strictly rejects any destructive entity/field/doc/card/record drop operations.
 */
export function applyAppSpecDiff(
  doc: SpaceDocumentV3,
  diff: AppSpecDiffOp[] | { ops: AppSpecDiffOp[] }
): SpaceDocumentV3 {
  const ops: AppSpecDiffOp[] = Array.isArray(diff) ? diff : (diff?.ops ?? []);
  const next = structuredClone(doc);

  for (const opObj of ops) {
    if (!opObj || typeof opObj !== 'object') continue;
    const op = (opObj as { op: string }).op;

    if (DISALLOWED_DROP_OPS.has(op)) {
      throw new Error(`Non-additive operation "${op}" is strictly rejected; schema evolution is additive-only`);
    }

    switch (opObj.op) {
      case 'update_meta': {
        if (opObj.name !== undefined) next.name = opObj.name;
        if (opObj.subtitle !== undefined) next.subtitle = opObj.subtitle;
        if (opObj.headline !== undefined) next.headline = opObj.headline;
        if (opObj.icon !== undefined) next.icon = opObj.icon;
        if (opObj.theme !== undefined) next.theme = opObj.theme;
        if (opObj.companion !== undefined) next.companion = opObj.companion;
        if (opObj.remixable !== undefined) next.remixable = opObj.remixable;
        if (opObj.outcomes !== undefined) next.outcomes = opObj.outcomes;
        break;
      }
      case 'add_entity': {
        if (!next.entities) next.entities = {};
        if (next.entities[opObj.entityId]) {
          const existing = next.entities[opObj.entityId];
          existing.label = opObj.entity.label || existing.label;
          existing.slug = opObj.entity.slug || existing.slug;
          for (const [fId, fDef] of Object.entries(opObj.entity.fields || {})) {
            if (!existing.fields[fId]) {
              existing.fields[fId] = fDef;
            }
          }
        } else {
          next.entities[opObj.entityId] = structuredClone(opObj.entity);
        }
        break;
      }
      case 'add_field': {
        if (!next.entities || !next.entities[opObj.entityId]) {
          throw new Error(`Cannot add field to non-existent entity "${opObj.entityId}"`);
        }
        if (!next.entities[opObj.entityId].fields) {
          next.entities[opObj.entityId].fields = {};
        }
        next.entities[opObj.entityId].fields[opObj.fieldId] = structuredClone(opObj.field);
        break;
      }
      case 'update_field_meta': {
        const entity = next.entities?.[opObj.entityId];
        if (!entity || !entity.fields?.[opObj.fieldId]) {
          throw new Error(`Field "${opObj.fieldId}" on entity "${opObj.entityId}" does not exist`);
        }
        const field = entity.fields[opObj.fieldId];
        if (opObj.label !== undefined) field.label = opObj.label;
        if (opObj.options !== undefined) field.options = opObj.options;
        if (opObj.required !== undefined) field.required = opObj.required;
        if (opObj.minimum !== undefined) field.minimum = opObj.minimum;
        if (opObj.maximum !== undefined) field.maximum = opObj.maximum;
        if (opObj.step !== undefined) field.step = opObj.step;
        if (opObj.currencyCode !== undefined) field.currencyCode = opObj.currencyCode;
        if (opObj.maxRating !== undefined) field.maxRating = opObj.maxRating;
        if (opObj.placeholder !== undefined) field.placeholder = opObj.placeholder;
        if (opObj.formula !== undefined) field.formula = opObj.formula;
        if (opObj.precision !== undefined) field.precision = opObj.precision;
        break;
      }
      case 'upsert_doc': {
        if (!next.docs) next.docs = {};
        next.docs[opObj.docId] = {
          title: opObj.title,
          initialMarkdown: opObj.initialMarkdown ?? next.docs[opObj.docId]?.initialMarkdown ?? '',
        };
        break;
      }
      case 'upsert_query': {
        if (!next.queries) next.queries = {};
        next.queries[opObj.queryId] = structuredClone(opObj.query);
        break;
      }
      case 'upsert_action': {
        if (!next.actions) next.actions = {};
        next.actions[opObj.actionId] = structuredClone(opObj.action);
        break;
      }
      case 'upsert_approval_rule': {
        if (!Array.isArray(next.approvalRules)) next.approvalRules = [];
        const existingIdx = next.approvalRules.findIndex((r) => r.id === opObj.rule.id);
        if (existingIdx >= 0) {
          next.approvalRules[existingIdx] = structuredClone(opObj.rule);
        } else {
          next.approvalRules.push(structuredClone(opObj.rule));
        }
        break;
      }
      case 'remove_approval_rule': {
        if (Array.isArray(next.approvalRules)) {
          next.approvalRules = next.approvalRules.filter((r) => r.id !== opObj.ruleId);
        }
        break;
      }
      case 'upsert_ai_task': {
        if (!next.aiTasks) next.aiTasks = {};
        next.aiTasks[opObj.taskId] = structuredClone(opObj.task);
        break;
      }
      case 'add_card': {
        if (!Array.isArray(next.cards)) next.cards = [];
        const existingCardIdx = next.cards.findIndex((c) => c.id === opObj.card.id);
        if (existingCardIdx >= 0) {
          next.cards[existingCardIdx] = structuredClone(opObj.card);
        } else if (typeof opObj.index === 'number' && opObj.index >= 0 && opObj.index <= next.cards.length) {
          next.cards.splice(opObj.index, 0, structuredClone(opObj.card));
        } else {
          next.cards.push(structuredClone(opObj.card));
        }
        break;
      }
      case 'update_card_meta': {
        const card = next.cards?.find((c) => c.id === opObj.cardId);
        if (!card) {
          throw new Error(`Card "${opObj.cardId}" does not exist`);
        }
        if (opObj.title !== undefined) card.title = opObj.title;
        if (opObj.subtitle !== undefined) card.subtitle = opObj.subtitle;
        if (opObj.icon !== undefined) card.icon = opObj.icon;
        if (opObj.surface !== undefined) card.surface = opObj.surface;
        if (opObj.minimizedTile !== undefined) card.minimizedTile = opObj.minimizedTile;
        if (opObj.permissions !== undefined) {
          card.permissions = { ...card.permissions, ...opObj.permissions };
        }
        break;
      }
      case 'upsert_view': {
        const card = next.cards?.find((c) => c.id === opObj.cardId);
        if (!card) {
          throw new Error(`Card "${opObj.cardId}" does not exist`);
        }
        if (!Array.isArray(card.views)) card.views = [];
        const viewIdx = card.views.findIndex((v) => v.id === opObj.view.id);
        if (viewIdx >= 0) {
          card.views[viewIdx] = structuredClone(opObj.view);
        } else {
          card.views.push(structuredClone(opObj.view));
        }
        break;
      }
      case 'upsert_custom_widget': {
        const card = next.cards?.find((c) => c.id === opObj.cardId);
        if (!card) {
          throw new Error(`Card "${opObj.cardId}" does not exist`);
        }
        const view = card.views?.find((v) => v.id === opObj.viewId);
        if (!view) {
          throw new Error(`View "${opObj.viewId}" on card "${opObj.cardId}" does not exist`);
        }
        if (!isPlainObject(opObj.block) || !isNonEmptyString(opObj.block.id)) {
          throw new Error('upsert_custom_widget requires a block with a non-empty id');
        }
        if (opObj.block.type !== 'custom-widget') {
          throw new Error('upsert_custom_widget requires block.type === "custom-widget"');
        }
        if (!isPlainObject(opObj.block.props)) {
          throw new Error('upsert_custom_widget requires block.props object');
        }
        const blockCopy = structuredClone(opObj.block);
        if (typeof blockCopy.schemaVersion !== 'number' || !Number.isInteger(blockCopy.schemaVersion) || blockCopy.schemaVersion < 1) {
          blockCopy.schemaVersion = 1;
        }
        if (!Array.isArray(view.blocks)) view.blocks = [];
        const widgetId = blockCopy.props.widgetId;
        const existingIdx = view.blocks.findIndex(
          (b) =>
            b.id === blockCopy.id ||
            (b.type === 'custom-widget' &&
              isNonEmptyString(widgetId) &&
              b.props?.widgetId === widgetId)
        );
        if (existingIdx >= 0) {
          view.blocks[existingIdx] = blockCopy;
        } else {
          view.blocks.push(blockCopy);
        }
        break;
      }
      case 'insert_block': {
        const card = next.cards?.find((c) => c.id === opObj.cardId);
        if (!card) {
          throw new Error(`Card "${opObj.cardId}" does not exist`);
        }
        const view = card.views?.find((v) => v.id === opObj.viewId);
        if (!view) {
          throw new Error(`View "${opObj.viewId}" on card "${opObj.cardId}" does not exist`);
        }
        if (!isPlainObject(opObj.block) || !isNonEmptyString(opObj.block.id)) {
          throw new Error('insert_block requires a block with a non-empty id');
        }
        if (!Array.isArray(view.blocks)) view.blocks = [];
        const blockCopy = structuredClone(opObj.block) as SpaceBlock;
        if (!insertBlockIntoTree(view.blocks, blockCopy, opObj.parentBlockId, opObj.index, 1)) {
          throw new Error(
            opObj.parentBlockId
              ? `Parent container "${opObj.parentBlockId}" not found or cannot accept children at max depth ${MAX_BLOCK_TREE_DEPTH}`
              : 'Failed to insert block'
          );
        }
        break;
      }
      case 'update_block': {
        const card = next.cards?.find((c) => c.id === opObj.cardId);
        if (!card) {
          throw new Error(`Card "${opObj.cardId}" does not exist`);
        }
        const view = card.views?.find((v) => v.id === opObj.viewId);
        if (!view) {
          throw new Error(`View "${opObj.viewId}" on card "${opObj.cardId}" does not exist`);
        }
        if (!isNonEmptyString(opObj.blockId) || !isPlainObject(opObj.props)) {
          throw new Error('update_block requires a non-empty blockId and props object');
        }
        const target = findBlockInTree(view.blocks ?? [], opObj.blockId);
        if (!target) {
          throw new Error(`Block "${opObj.blockId}" not found on view "${opObj.viewId}"`);
        }
        target.props = {
          ...(target.props as Record<string, unknown>),
          ...structuredClone(opObj.props),
        } as SpaceBlockProps;
        break;
      }
      case 'move_block': {
        const card = next.cards?.find((c) => c.id === opObj.cardId);
        if (!card) {
          throw new Error(`Card "${opObj.cardId}" does not exist`);
        }
        const view = card.views?.find((v) => v.id === opObj.viewId);
        if (!view) {
          throw new Error(`View "${opObj.viewId}" on card "${opObj.cardId}" does not exist`);
        }
        if (!isNonEmptyString(opObj.blockId)) {
          throw new Error('move_block requires a non-empty blockId');
        }
        if (!Array.isArray(view.blocks)) {
          throw new Error(`Block "${opObj.blockId}" not found on view "${opObj.viewId}"`);
        }
        const removed = detachBlockFromTree(view.blocks, opObj.blockId);
        if (!removed) {
          throw new Error(`Block "${opObj.blockId}" not found on view "${opObj.viewId}"`);
        }
        if (!insertBlockIntoTree(view.blocks, removed, opObj.targetParentBlockId, opObj.index, 1)) {
          throw new Error(
            opObj.targetParentBlockId
              ? `Target parent "${opObj.targetParentBlockId}" not found or exceeds max depth ${MAX_BLOCK_TREE_DEPTH}`
              : 'Failed to move block'
          );
        }
        break;
      }
      case 'remove_block': {
        const card = next.cards?.find((c) => c.id === opObj.cardId);
        if (!card) {
          throw new Error(`Card "${opObj.cardId}" does not exist`);
        }
        const view = card.views?.find((v) => v.id === opObj.viewId);
        if (!view) {
          throw new Error(`View "${opObj.viewId}" on card "${opObj.cardId}" does not exist`);
        }
        if (!isNonEmptyString(opObj.blockId)) {
          throw new Error('remove_block requires a non-empty blockId');
        }
        if (Array.isArray(view.blocks)) {
          detachBlockFromTree(view.blocks, opObj.blockId);
        }
        break;
      }
      case 'reorder_cards': {
        if (!Array.isArray(opObj.cardOrder)) {
          throw new Error('reorder_cards requires a cardOrder array');
        }
        const existingCards = Array.isArray(next.cards) ? next.cards : [];
        const byId = new Map(existingCards.map((card) => [card.id, card]));
        const seen = new Set<string>();
        const reordered: SpaceCardDefinition[] = [];
        for (const cardId of opObj.cardOrder) {
          if (!isNonEmptyString(cardId) || seen.has(cardId)) continue;
          const card = byId.get(cardId);
          if (card) {
            reordered.push(card);
            seen.add(cardId);
          }
        }
        for (const card of existingCards) {
          if (!seen.has(card.id)) {
            reordered.push(card);
          }
        }
        next.cards = reordered;
        break;
      }
      default:
        throw new Error(`Unsupported diff operation "${(opObj as any).op}"`);
    }
  }

  return next;
}

const RESTRICTED_EMBED_NODE = {
  type: 'paragraph',
  content: [{ type: 'text', text: '🔒 Content restricted' }],
};

function isBlockRestricted(
  block: unknown,
  entitySet: Set<string>,
  querySet: Set<string> | null,
  cardSet: Set<string> | null
): boolean {
  if (!block || typeof block !== 'object') return false;
  const b = block as Record<string, unknown>;
  const props = b.props && typeof b.props === 'object' ? (b.props as Record<string, unknown>) : null;

  if (props) {
    if (typeof props.entityId === 'string' && props.entityId && !entitySet.has(props.entityId)) {
      return true;
    }
    if (Array.isArray(props.boundEntityIds)) {
      for (const eid of props.boundEntityIds) {
        if (typeof eid === 'string' && eid && !entitySet.has(eid)) {
          return true;
        }
      }
    }
    if (querySet) {
      if (typeof props.queryId === 'string' && props.queryId && !querySet.has(props.queryId)) {
        return true;
      }
      if (Array.isArray(props.queryIds)) {
        for (const qId of props.queryIds) {
          if (typeof qId === 'string' && qId && !querySet.has(qId)) {
            return true;
          }
        }
      }
      if (Array.isArray(props.items)) {
        for (const item of props.items) {
          if (item && typeof item === 'object') {
            const qId = (item as Record<string, unknown>).queryId;
            if (typeof qId === 'string' && qId && !querySet.has(qId)) {
              return true;
            }
          }
        }
      }
    }
    if (cardSet) {
      if (typeof props.targetCardId === 'string' && props.targetCardId && !cardSet.has(props.targetCardId)) {
        return true;
      }
      if (typeof props.cardId === 'string' && props.cardId && !cardSet.has(props.cardId)) {
        return true;
      }
      if (Array.isArray(props.buttons)) {
        for (const btn of props.buttons) {
          if (btn && typeof btn === 'object') {
            const targetCardId = (btn as Record<string, unknown>).targetCardId;
            if (typeof targetCardId === 'string' && targetCardId && !cardSet.has(targetCardId)) {
              return true;
            }
          }
        }
      }
    }
  }

  if (Array.isArray(b.children)) {
    for (const child of b.children) {
      if (isBlockRestricted(child, entitySet, querySet, cardSet)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Server-side ACL redaction for Living Doc ProseMirror/Tiptap AST JSON.
 * Replaces any spaceEmbed node referencing restricted entities, queries, or cards
 * (including nested block children) with a locked placeholder.
 */
export function redactRestrictedDocEmbeds(
  docJson: unknown,
  allowedEntityIds: Set<string> | string[],
  allowedQueryIds?: Set<string> | string[],
  allowedCardIds?: Set<string> | string[]
): unknown {
  if (!docJson || typeof docJson !== 'object') return docJson;
  const entitySet = allowedEntityIds instanceof Set ? allowedEntityIds : new Set(allowedEntityIds);
  const querySet = allowedQueryIds ? (allowedQueryIds instanceof Set ? allowedQueryIds : new Set(allowedQueryIds)) : null;
  const cardSet = allowedCardIds ? (allowedCardIds instanceof Set ? allowedCardIds : new Set(allowedCardIds)) : null;

  function traverse(node: any): any {
    if (!node || typeof node !== 'object') return node;
    if (node.type === 'spaceEmbed') {
      const attrs = node.attrs;
      if (attrs?.entityId && !entitySet.has(attrs.entityId)) {
        return RESTRICTED_EMBED_NODE;
      }
      if (querySet && Array.isArray(attrs?.queryIds)) {
        for (const qId of attrs.queryIds) {
          if (!querySet.has(qId)) {
            return RESTRICTED_EMBED_NODE;
          }
        }
      }
      if (cardSet && typeof attrs?.cardId === 'string' && attrs.cardId && !cardSet.has(attrs.cardId)) {
        return RESTRICTED_EMBED_NODE;
      }
      if (attrs?.block && isBlockRestricted(attrs.block, entitySet, querySet, cardSet)) {
        return RESTRICTED_EMBED_NODE;
      }
    }
    if (Array.isArray(node.content)) {
      return {
        ...node,
        content: node.content.map(traverse),
      };
    }
    return node;
  }

  return traverse(docJson);
}

function readLegacyOpenUiAttr(rawArgs: string, key: string): string | undefined {
  const match = new RegExp(`${key}\\s*=\\s*(['"])(.*?)\\1`).exec(rawArgs);
  return match?.[2];
}

/**
 * Deterministically converts a legacy SpaceCardView containing a `view.openui` string
 * into typed `SpaceBlock[]` conforming to the unified block registry.
 * If `view.blocks` already has entries, returns `view.blocks` as-is.
 */
export function migrateLegacyOpenUiView(
  view: SpaceCardView,
  document: SpaceDocumentV3
): SpaceBlock[] {
  if (Array.isArray(view.blocks) && view.blocks.length > 0) {
    return view.blocks;
  }

  const src = String(view.openui || '').trim();
  if (!src) return [];

  const blocks: SpaceBlock[] = [];
  const entityIds = Object.keys(document.entities || {});
  const defaultEntityId = entityIds[0] || '';
  const defaultEntity = defaultEntityId ? document.entities[defaultEntityId] : undefined;
  const defaultFieldIds = defaultEntity ? Object.keys(defaultEntity.fields || {}) : [];
  const queryIds = Object.keys(document.queries || {});

  const heroMatch = /SectionHero\(([^)]*)\)/.exec(src);
  if (heroMatch) {
    const title = readLegacyOpenUiAttr(heroMatch[1], 'title') || document.name;
    const subtitle = readLegacyOpenUiAttr(heroMatch[1], 'subtitle') || '';
    blocks.push({
      id: 'openui-hero',
      schemaVersion: 1,
      type: 'callout',
      props: {
        title,
        body: subtitle || 'Real-time summary from your Space.',
        variant: 'mango',
      },
    });
  }

  const metricItemRegex = /MetricItem\(([^)]*)\)/g;
  const adhocMetrics: Array<{ label: string; value: string }> = [];
  let mMatch: RegExpExecArray | null;
  while ((mMatch = metricItemRegex.exec(src)) !== null) {
    const label = readLegacyOpenUiAttr(mMatch[1], 'label') || 'Metric';
    const numVal = /value\s*=\s*([0-9.]+)/.exec(mMatch[1])?.[1] ?? '0';
    adhocMetrics.push({ label, value: numVal });
  }
  if (adhocMetrics.length > 0) {
    blocks.push({
      id: 'openui-adhoc-metrics',
      schemaVersion: 1,
      type: 'rich-text',
      props: {
        title: 'Summary',
        tone: 'callout',
        content: adhocMetrics.map((m) => `${m.label}: ${m.value}`).join('\n'),
      },
    });
  } else if (/MetricRow\(/.test(src) && queryIds.length > 0) {
    blocks.push({
      id: 'openui-metrics',
      schemaVersion: 1,
      type: 'metric-row',
      props: {
        items: queryIds.slice(0, 3).map((qid) => ({
          label: qid.replace(/^qry_/, '').replace(/_/g, ' '),
          queryId: qid,
        })),
      },
    });
  }

  const quickAddMatch = /EntityQuickAdd\(([^)]*)\)/.exec(src);
  if (quickAddMatch && defaultEntityId) {
    const eid = readLegacyOpenUiAttr(quickAddMatch[1], 'entity') || defaultEntityId;
    const ent = document.entities[eid];
    const fids = ent ? Object.keys(ent.fields || {}) : defaultFieldIds;
    blocks.push({
      id: 'openui-quick-add',
      schemaVersion: 1,
      type: 'form',
      props: {
        title: readLegacyOpenUiAttr(quickAddMatch[1], 'buttonLabel') || `Add ${ent?.label || 'Entry'}`,
        mode: 'create',
        entityId: eid,
        fieldIds: fids,
        submitLabel: readLegacyOpenUiAttr(quickAddMatch[1], 'buttonLabel') || 'Add',
      },
    });
  }

  const tableMatch = /EntityTable\(([^)]*)\)/.exec(src);
  if (tableMatch && defaultEntityId) {
    const eid = readLegacyOpenUiAttr(tableMatch[1], 'entity') || defaultEntityId;
    const ent = document.entities[eid];
    const fids = ent ? Object.keys(ent.fields || {}) : defaultFieldIds;
    blocks.push({
      id: 'openui-table',
      schemaVersion: 1,
      type: 'table',
      props: {
        title: ent?.label || 'Entries',
        entityId: eid,
        fieldIds: fids,
        rowActions: ['edit', 'delete'],
        showAttribution: true,
        searchable: true,
      },
    });
  }

  const kanbanMatch = /KanbanBoard\(([^)]*)\)/.exec(src);
  if (kanbanMatch && defaultEntityId) {
    const eid = readLegacyOpenUiAttr(kanbanMatch[1], 'entity') || defaultEntityId;
    const ent = document.entities[eid];
    const fids = ent ? Object.keys(ent.fields || {}) : [];
    const groupFid =
      readLegacyOpenUiAttr(kanbanMatch[1], 'groupFieldId') ||
      fids.find((f) => (ent?.fields[f]?.options?.length ?? 0) > 0) ||
      fids[1] ||
      fids[0] ||
      'status';
    blocks.push({
      id: 'openui-kanban',
      schemaVersion: 1,
      type: 'kanban',
      props: {
        title: ent?.label || 'Board',
        entityId: eid,
        groupFieldId: groupFid,
        labelFieldId: fids[0],
        fieldIds: fids,
      },
    });
  }

  const chartMatch = /Chart\(([^)]*)\)/.exec(src);
  if (chartMatch && defaultEntityId) {
    const eid = readLegacyOpenUiAttr(chartMatch[1], 'entity') || defaultEntityId;
    const ent = document.entities[eid];
    const fids = ent ? Object.keys(ent.fields || {}) : [];
    const xFid =
      readLegacyOpenUiAttr(chartMatch[1], 'xFieldId') ||
      fids.find((f) => ent?.fields[f]?.type === 'string') ||
      fids[0] ||
      'name';
    const yFid =
      readLegacyOpenUiAttr(chartMatch[1], 'yFieldId') ||
      fids.find((f) => ent?.fields[f]?.type === 'number') ||
      fids[1] ||
      fids[0] ||
      'value';
    const rawChartType = readLegacyOpenUiAttr(chartMatch[1], 'chartType');
    const chartType =
      rawChartType === 'line' || rawChartType === 'area' || rawChartType === 'donut'
        ? rawChartType
        : 'bar';
    blocks.push({
      id: 'openui-chart',
      schemaVersion: 1,
      type: 'chart',
      props: {
        title: ent?.label || 'Summary',
        chartType,
        entityId: eid,
        xFieldId: xFid,
        yFieldId: yFid,
      },
    });
  }

  return blocks;
}

export const SAMPLE_GOA_SPACE_V3: SpaceDocumentV3 = {
  format: 'space-mango-document',
  version: '3.5',
  spaceId: 'spc_goa_01',
  name: 'Goa Home Base',
  subtitle: 'Sancoale, Goa',
  headline: 'Feel rejuvenated',
  icon: 'home',
  theme: {
    preset: 'cream',
    accent: 'teal-sunrise',
    radius: 'soft',
  },
  companion: {
    enabled: true,
    name: 'Sol',
    roleSubtitle: 'Your settling-in companion',
    disclosure: 'Virtual companion · not a clinician or licensed advisor',
    agentIcon: 'sun',
    celebrationPrompt: 'Every small win deserves a little celebration.',
    celebrationActions: ['Cheer', 'Dance', 'High five'],
  },
  remixable: true,
  outcomes: [
    'Track settling-in tasks across navigable sections with live counts',
    'Keep a Living Doc guide & notes right alongside tasks',
  ],
  entities: {
    ent_tasks: {
      slug: 'tasks',
      label: 'Tasks',
      fields: {
        fld_title: { slug: 'title', type: 'string', label: 'Task', required: true },
        fld_section: {
          slug: 'section',
          type: 'string',
          label: 'Section',
          options: ['Settling in', 'Wellbeing', 'Facilities'],
        },
        fld_done: { slug: 'done', type: 'boolean', label: 'Done' },
        fld_due: { slug: 'due', type: 'date', label: 'Target Date' },
      },
    },
  },
  docs: {
    doc_notes: {
      title: 'House Guide & Local Notes',
      initialMarkdown: '## First Week Notes\n- [ ] Set up local fiber Wi-Fi\n- [ ] Save favorite nearby cafes',
    },
  },
  actions: {
    act_add_task: { kind: 'record.create', entityId: 'ent_tasks', label: 'Add a task' },
    act_weekly_summary: {
      kind: 'codemode.report',
      label: 'Weekly Reflection',
      instruction: 'Summarize completed tasks and key notes',
    },
  },
  queries: {
    qry_settling_count: {
      entityId: 'ent_tasks',
      filter: { op: 'eq', fieldId: 'fld_section', value: 'Settling in' },
      aggregate: 'count',
    },
    qry_wellbeing_count: {
      entityId: 'ent_tasks',
      filter: { op: 'eq', fieldId: 'fld_section', value: 'Wellbeing' },
      aggregate: 'count',
    },
  },
  approvalRules: [],
  aiTasks: {},
  cards: [
    {
      id: 'crd_home_base',
      title: 'Goa Home Base',
      icon: 'home',
      surface: 'elevated',
      minimizedTile: {
        statusText: 'Ready to check in',
        statusQueryId: 'qry_settling_count',
        accentTone: 'tinted',
      },
      schemaVersion: 1,
      permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
      social: { reactionsEnabled: true, celebrateMilestones: true },
      defaultViewId: 'vw_settling',
      views: [
        {
          id: 'vw_settling',
          label: 'Settling in',
          badgeQueryId: 'qry_settling_count',
          kind: 'overview',
          entityId: 'ent_tasks',
          openui:
            "Stack([SectionHero(subtitle='Sancoale, Goa', title='Feel rejuvenated'), EntityQuickAdd(entity='ent_tasks', defaultValues={fld_section:'Settling in'}, buttonLabel='Add a task', emptyTitle='A fresh start, at your pace.', emptyHint='Add one thing you would like to get done.'), EntityTable(entity='ent_tasks', filter={fld_section:'Settling in'}, rowActions=['edit','delete'])])",
        },
        {
          id: 'vw_guide_doc',
          label: 'Notes',
          kind: 'doc',
          docId: 'doc_notes',
          openui: "LivingDoc(docId='doc_notes', allowEmbeds=true)",
        },
      ],
    },
  ],
};

export const SAMPLE_GROCERY_SPACE_V3: SpaceDocumentV3 = {
  format: 'space-mango-document',
  version: '3.1',
  spaceId: 'spc_grocery_01',
  name: "John's Grocery Store",
  icon: 'groceries',
  theme: 'mango',
  remixable: true,
  entities: {
    ent_inventory: {
      slug: 'inventory',
      label: 'Inventory',
      fields: {
        fld_item_name: { slug: 'item_name', type: 'string', label: 'Item', required: true },
        fld_category: {
          slug: 'category',
          type: 'string',
          label: 'Category',
          options: ['Produce', 'Dairy', 'Pantry'],
        },
        fld_qty: { slug: 'qty_on_hand', type: 'number', label: 'In Stock', minimum: 0 },
        fld_expiry: { slug: 'expiry_date', type: 'date', label: 'Expiry Date' },
      },
    },
    ent_orders: {
      slug: 'supplier_orders',
      label: 'Supplier Orders',
      fields: {
        fld_supplier: { slug: 'supplier', type: 'string', label: 'Supplier', required: true },
        fld_amount: {
          slug: 'amount',
          type: 'number',
          label: 'Order Total ($)',
          required: true,
          minimum: 0,
        },
      },
    },
  },
  queries: {
    qry_sku_count: { entityId: 'ent_inventory', aggregate: 'count' },
    qry_expiring_3d: {
      entityId: 'ent_inventory',
      filter: { op: 'lte', fieldId: 'fld_expiry', value: '$today+3d' },
      aggregate: 'count',
    },
  },
  approvalRules: [
    {
      id: 'rule_high_order',
      entityId: 'ent_orders',
      trigger: ['create', 'update'],
      predicate: { op: 'gt', fieldId: 'fld_amount', value: 500 },
      approverRole: 'owner',
      naturalLanguage: 'When a supplier order is over $500, ask John for approval.',
    },
  ],
  aiTasks: {
    ai_scan_invoice: {
      label: 'Scan Supplier Invoice',
      instructions:
        'Extract item name, quantity, and expiry date from the uploaded supplier invoice photo.',
      inputSchema: {
        type: 'object',
        required: ['photo'],
        properties: {
          photo: { type: 'string', format: 'image-data-url' },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        required: ['item_name', 'qty_on_hand'],
        properties: {
          item_name: { type: 'string' },
          qty_on_hand: { type: 'number' },
          expiry_date: { type: ['string', 'null'] },
        },
        additionalProperties: false,
      },
      targetEntityId: 'ent_inventory',
      maxCostMicrocents: 5000,
    },
  },
  cards: [
    {
      id: 'crd_stock',
      title: 'Daily Stock & Expiry',
      schemaVersion: 1,
      permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
      social: { reactionsEnabled: true, celebrateMilestones: true },
      defaultViewId: 'vw_overview',
      views: [
        {
          id: 'vw_overview',
          label: 'Overview',
          blocks: [
            {
              id: 'b1',
              schemaVersion: 1,
              type: 'metric-row',
              props: {
                items: [
                  { label: 'Items Tracked', queryId: 'qry_sku_count' },
                  { label: 'Expiring in 3 Days', queryId: 'qry_expiring_3d', variant: 'warning' },
                ],
              },
            },
            {
              id: 'b2',
              schemaVersion: 1,
              type: 'form',
              props: {
                title: 'Quick Stock Check-In',
                mode: 'create',
                entityId: 'ent_inventory',
                fieldIds: ['fld_item_name', 'fld_category', 'fld_qty', 'fld_expiry'],
                aiTaskId: 'ai_scan_invoice',
              },
            },
            {
              id: 'b3',
              schemaVersion: 1,
              type: 'table',
              props: {
                title: 'Current Inventory',
                entityId: 'ent_inventory',
                fieldIds: ['fld_item_name', 'fld_category', 'fld_qty', 'fld_expiry'],
                rowActions: ['edit', 'delete', 'open_detail'],
                detailViewId: 'vw_item_detail',
                showAttribution: true,
                pageSize: 25,
              },
            },
          ],
        },
        {
          id: 'vw_item_detail',
          label: 'Item Details',
          kind: 'detail',
          entityId: 'ent_inventory',
          blocks: [
            {
              id: 'b4',
              schemaVersion: 1,
              type: 'form',
              props: {
                title: 'Update Stock Item',
                mode: 'edit',
                entityId: 'ent_inventory',
                fieldIds: ['fld_item_name', 'fld_category', 'fld_qty', 'fld_expiry'],
              },
            },
          ],
        },
      ],
    },
    {
      id: 'crd_profit',
      title: 'Owner Profit & Margin',
      schemaVersion: 1,
      permissions: { owner: 'shape', editor: 'none', member: 'none', viewer: 'none' },
      social: { reactionsEnabled: false, celebrateMilestones: false },
      defaultViewId: 'vw_margin',
      views: [
        {
          id: 'vw_margin',
          label: 'Weekly Margin',
          blocks: [
            {
              id: 'b5',
              schemaVersion: 1,
              type: 'chart',
              props: {
                chartType: 'bar',
                title: 'Weekly Supplier Orders',
                entityId: 'ent_orders',
                xFieldId: 'fld_supplier',
                yFieldId: 'fld_amount',
              },
            },
          ],
        },
      ],
    },
  ],
};

export const SAMPLE_HEALTH_SPACE_V3: SpaceDocumentV3 = {
  format: 'space-mango-document',
  version: '3.1',
  spaceId: 'spc_health_01',
  name: 'Daily Wellness Routine',
  icon: 'heart',
  theme: 'sage',
  remixable: true,
  entities: {
    ent_checkins: {
      slug: 'daily_checkins',
      label: 'Daily Check-Ins',
      fields: {
        fld_checkin_date: {
          slug: 'checkin_date',
          type: 'date',
          label: 'Date',
          required: true,
        },
        fld_sleep_hours: {
          slug: 'sleep_hours',
          type: 'number',
          label: 'Sleep (Hours)',
          minimum: 0,
          maximum: 24,
        },
        fld_water_cups: {
          slug: 'water_cups',
          type: 'number',
          label: 'Water (Cups)',
          minimum: 0,
        },
        fld_energy: {
          slug: 'energy_level',
          type: 'string',
          label: 'Energy',
          options: ['Low', 'Steady', 'High'],
        },
      },
    },
    ent_movement: {
      slug: 'movement_logs',
      label: 'Movement Logs',
      fields: {
        fld_activity: {
          slug: 'activity',
          type: 'string',
          label: 'Activity',
          required: true,
        },
        fld_minutes: {
          slug: 'minutes',
          type: 'number',
          label: 'Minutes',
          required: true,
          minimum: 1,
        },
        fld_intensity: {
          slug: 'intensity',
          type: 'string',
          label: 'Intensity',
          options: ['Easy', 'Moderate', 'Brisk'],
        },
      },
    },
  },
  queries: {
    qry_checkin_total: { entityId: 'ent_checkins', aggregate: 'count' },
    qry_movement_minutes: {
      entityId: 'ent_movement',
      aggregate: 'sum',
      fieldId: 'fld_minutes',
    },
  },
  approvalRules: [
    {
      id: 'rule_intense_session',
      entityId: 'ent_movement',
      trigger: ['create', 'update'],
      predicate: {
        op: 'and',
        predicates: [
          { op: 'gt', fieldId: 'fld_minutes', value: 90 },
          { op: 'in', fieldId: 'fld_intensity', value: ['Moderate', 'Brisk'] },
        ],
      },
      approverRole: 'owner',
      naturalLanguage: 'When a moderate or brisk session is over 90 minutes, flag for review.',
    },
  ],
  aiTasks: {
    ai_log_meal_note: {
      label: 'Extract Hydration & Meal Note',
      instructions:
        'Read the short meal note and extract estimated water cups and an energy tag if mentioned.',
      inputSchema: {
        type: 'object',
        required: ['note'],
        properties: {
          note: { type: 'string' },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        required: ['water_cups'],
        properties: {
          water_cups: { type: 'number' },
          energy_level: { type: 'string', enum: ['Low', 'Steady', 'High'] },
        },
        additionalProperties: false,
      },
      targetEntityId: 'ent_checkins',
      maxCostMicrocents: 3000,
    },
  },
  cards: [
    {
      id: 'crd_daily_habits',
      title: 'Daily Habits & Hydration',
      schemaVersion: 1,
      permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
      social: { reactionsEnabled: true, celebrateMilestones: true },
      defaultViewId: 'vw_habits_overview',
      views: [
        {
          id: 'vw_habits_overview',
          label: 'Overview',
          blocks: [
            {
              id: 'b_h1',
              schemaVersion: 1,
              type: 'metric-row',
              props: {
                items: [
                  { label: 'Check-Ins Logged', queryId: 'qry_checkin_total' },
                  { label: 'Movement Minutes', queryId: 'qry_movement_minutes', variant: 'success' },
                ],
              },
            },
            {
              id: 'b_h2',
              schemaVersion: 1,
              type: 'form',
              props: {
                title: 'Quick Daily Check-In',
                mode: 'create',
                entityId: 'ent_checkins',
                fieldIds: ['fld_checkin_date', 'fld_sleep_hours', 'fld_water_cups', 'fld_energy'],
                aiTaskId: 'ai_log_meal_note',
              },
            },
            {
              id: 'b_h3',
              schemaVersion: 1,
              type: 'table',
              props: {
                title: 'Recent Check-Ins',
                entityId: 'ent_checkins',
                fieldIds: ['fld_checkin_date', 'fld_sleep_hours', 'fld_water_cups', 'fld_energy'],
                rowActions: ['edit', 'delete', 'open_detail'],
                detailViewId: 'vw_habits_detail',
                showAttribution: false,
                pageSize: 14,
              },
            },
          ],
        },
        {
          id: 'vw_habits_detail',
          label: 'Edit Check-In',
          kind: 'detail',
          entityId: 'ent_checkins',
          blocks: [
            {
              id: 'b_h4',
              schemaVersion: 1,
              type: 'form',
              props: {
                title: 'Update Check-In',
                mode: 'edit',
                entityId: 'ent_checkins',
                fieldIds: ['fld_checkin_date', 'fld_sleep_hours', 'fld_water_cups', 'fld_energy'],
              },
            },
          ],
        },
      ],
    },
    {
      id: 'crd_movement_chart',
      title: 'Weekly Movement',
      schemaVersion: 1,
      permissions: { owner: 'shape', editor: 'use', member: 'use', viewer: 'view' },
      social: { reactionsEnabled: true, celebrateMilestones: true },
      defaultViewId: 'vw_movement',
      views: [
        {
          id: 'vw_movement',
          label: 'Activity',
          blocks: [
            {
              id: 'b_h5',
              schemaVersion: 1,
              type: 'chart',
              props: {
                chartType: 'bar',
                title: 'Minutes by Activity',
                entityId: 'ent_movement',
                xFieldId: 'fld_activity',
                yFieldId: 'fld_minutes',
              },
            },
            {
              id: 'b_h6',
              schemaVersion: 1,
              type: 'reaction-bar',
              props: {
                title: 'Cheer on your streak',
              },
            },
          ],
        },
      ],
    },
  ],
};
