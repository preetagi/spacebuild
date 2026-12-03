import { z } from 'zod';
import {
  SpaceBlockSchema,
  type BlockType,
  type SpaceBlock,
} from './block-registry.js';
import {
  SpaceActionSchema,
  SpaceQuerySchema,
  validateSpaceDocumentV3,
  type CardSurfaceVariant,
  type SpaceActionDefinition,
  type SpaceAiTaskDefinition,
  type SpaceApprovalRule,
  type SpaceCardDefinition,
  type SpaceCardView,
  type SpaceCompanionSpec,
  type SpaceDocSpec,
  type SpaceDocumentV3,
  type SpaceEntityDefinition,
  type SpaceFieldDefinition,
  type SpaceFieldType,
  type SpaceQueryDefinition,
  type SpaceThemeConfig,
} from './space-document.js';

const FIELD_TYPE_ALIASES: Record<string, SpaceFieldType> = {
  string: 'string',
  text: 'string',
  select: 'string',
  enum: 'string',
  textarea: 'textarea',
  longtext: 'textarea',
  long_text: 'textarea',
  multiline: 'textarea',
  markdown: 'textarea',
  rich_text: 'textarea',
  number: 'number',
  int: 'number',
  integer: 'number',
  float: 'number',
  decimal: 'number',
  currency: 'currency',
  money: 'currency',
  price: 'currency',
  cost: 'currency',
  rating: 'rating',
  stars: 'rating',
  score: 'rating',
  progress: 'progress',
  percent: 'progress',
  percentage: 'progress',
  slider: 'progress',
  boolean: 'boolean',
  bool: 'boolean',
  checkbox: 'boolean',
  toggle: 'boolean',
  date: 'date',
  datetime: 'datetime',
  timestamp: 'datetime',
  date_time: 'datetime',
  email: 'email',
  url: 'url',
  link: 'url',
  website: 'url',
  href: 'url',
  tags: 'tags',
  tag: 'tags',
  labels: 'tags',
  chips: 'tags',
  multi_select: 'tags',
  multiselect: 'tags',
  image: 'image',
  photo: 'image',
  avatar: 'image',
  thumbnail: 'image',
  relation: 'relation',
  attachments: 'attachments',
};

const CoercedFieldTypeSchema = z
  .string()
  .min(1)
  .transform((val) => FIELD_TYPE_ALIASES[val.trim().toLowerCase()] ?? 'string');

const FieldExtraMetaSchema = z.union([
  z.array(z.string()),
  z.string(),
  z.record(z.string(), z.unknown()),
  z.null(),
]);

const RequiredFlagSchema = z.union([z.boolean(), z.number()]);

export const CompactFieldTupleSchema = z.union([
  z.tuple([z.string().min(1), CoercedFieldTypeSchema]),
  z.tuple([z.string().min(1), CoercedFieldTypeSchema, RequiredFlagSchema]),
  z.tuple([z.string().min(1), CoercedFieldTypeSchema, FieldExtraMetaSchema]),
  z.tuple([z.string().min(1), CoercedFieldTypeSchema, RequiredFlagSchema, FieldExtraMetaSchema]),
]);

const CompactFieldObjectSchema = z.looseObject({
  id: z.string().min(1).optional(),
  slug: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
  label: z.string().min(1).optional(),
  type: CoercedFieldTypeSchema.optional(),
  required: z.boolean().optional(),
  options: z.array(z.string()).optional(),
  currencyCode: z.string().optional(),
  formula: z.string().optional(),
  maxRating: z.number().optional(),
});

export type CompactFieldTuple = z.infer<typeof CompactFieldTupleSchema>;

export type CompactBlockTuple =
  | [string]
  | [string, Record<string, unknown> | Array<CompactBlockTuple | SpaceBlock>]
  | [string, Record<string, unknown>, Array<CompactBlockTuple | SpaceBlock>];

export const CompactBlockTupleSchema: z.ZodType<CompactBlockTuple> = z.lazy(() => {
  const childSchema = z.union([CompactBlockTupleSchema, SpaceBlockSchema]);
  return z.union([
    z.tuple([z.string().min(1)]),
    z.tuple([z.string().min(1), z.union([z.record(z.string(), z.unknown()), z.array(childSchema)])]),
    z.tuple([z.string().min(1), z.record(z.string(), z.unknown()), z.array(childSchema)]),
  ]) as z.ZodType<CompactBlockTuple>;
});

const CompactBlockInputSchema = z.union([CompactBlockTupleSchema, SpaceBlockSchema]);

const CompactCardViewSchema = z.looseObject({
  id: z.string().min(1),
  label: z.string().min(1),
  kind: z.enum(['overview', 'detail', 'list', 'board', 'doc', 'summary', 'log', 'custom']).optional(),
  entityId: z.string().min(1).optional(),
  docId: z.string().min(1).optional(),
  badgeQueryId: z.string().min(1).optional(),
  blocks: z.array(CompactBlockInputSchema).optional(),
});

const CompactEntitySchema = z.looseObject({
  label: z.string().optional(),
  slug: z.string().optional(),
  fields: z.array(z.union([CompactFieldTupleSchema, CompactFieldObjectSchema])).min(1),
});

const CompactCardSchema = z.looseObject({
  id: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string().optional(),
  icon: z.string().optional(),
  surface: z.enum(['default', 'elevated', 'tinted', 'subtle', 'contrast']).optional(),
  minimized: z.boolean().optional(),
  blocks: z.array(CompactBlockInputSchema).optional(),
  views: z.array(CompactCardViewSchema).optional(),
});

export const CompactBlueprintSchema = z.looseObject({
  spaceId: z.string().min(1).optional(),
  name: z.string().min(1),
  icon: z.string().min(1).optional(),
  theme: z
    .union([
      z.string().min(1),
      z.looseObject({
        preset: z.string().optional(),
        accent: z.string().optional(),
        radius: z.string().optional(),
      }),
    ])
    .optional(),
  subtitle: z.string().optional(),
  headline: z.string().optional(),
  remixable: z.boolean().optional(),
  outcomes: z.array(z.string()).optional(),
  companion: z
    .looseObject({
      enabled: z.boolean(),
      name: z.string().min(1),
    })
    .optional(),
  docs: z
    .record(
      z.string(),
      z.looseObject({
        title: z.string().min(1),
        initialMarkdown: z.string().optional(),
      })
    )
    .optional(),
  entities: z.record(z.string(), CompactEntitySchema),
  actions: z
    .record(
      z.string(),
      SpaceActionSchema.partial().extend({
        kind: z.string().min(1).optional(),
      })
    )
    .optional(),
  queries: z.record(z.string(), SpaceQuerySchema).optional(),
  approvalRules: z.array(z.record(z.string(), z.unknown())).optional(),
  aiTasks: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  cards: z.array(CompactCardSchema).min(1),
});

export type CompactBlueprint = z.infer<typeof CompactBlueprintSchema>;

function stripIdPrefix(id: string, prefixes: readonly string[]): string {
  for (const prefix of prefixes) {
    if (id.startsWith(prefix) && id.length > prefix.length) {
      return id.slice(prefix.length);
    }
  }
  return id;
}

function toSnakeSlug(rawId: string, prefixToStrip?: string): string {
  const base = prefixToStrip ? stripIdPrefix(rawId, [prefixToStrip]) : rawId;
  const snake = base
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
  return snake || 'item';
}

function humanizeId(rawId: string, prefixToStrip?: string): string {
  const base = prefixToStrip ? stripIdPrefix(rawId, [prefixToStrip]) : rawId;
  const words = base
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return rawId;
  return words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function sanitizeIdSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '') || 'x';
}

function expandFieldTuple(
  fieldId: string,
  tuple: CompactFieldTuple
): SpaceFieldDefinition {
  const [, type, third, fourth] = tuple as [string, SpaceFieldType, unknown?, unknown?];
  const isThirdRequiredFlag = typeof third === 'boolean' || typeof third === 'number';
  const requiredFlag = isThirdRequiredFlag ? third : undefined;
  const extra = isThirdRequiredFlag ? fourth : third;
  const field: SpaceFieldDefinition = {
    slug: toSnakeSlug(fieldId, 'fld_'),
    type: type as SpaceFieldType,
    label: humanizeId(fieldId, 'fld_'),
  };

  if (requiredFlag !== undefined) {
    field.required = Boolean(requiredFlag);
  }

  if (Array.isArray(extra)) {
    field.options = extra.map((item) => String(item));
  } else if (typeof extra === 'string' && extra.trim().length > 0) {
    const trimmed = extra.trim();
    if (type === 'relation') {
      field.relationTargetEntityId = trimmed;
    } else if (type === 'currency' && /^[A-Z]{3}$/.test(trimmed)) {
      field.currencyCode = trimmed;
    } else {
      field.formula = trimmed.startsWith('=') ? trimmed.slice(1).trim() : trimmed;
    }
  } else if (extra && typeof extra === 'object') {
    const meta = extra as Record<string, unknown>;
    if (Array.isArray(meta.options)) field.options = meta.options.map(String);
    if (typeof meta.formula === 'string' && meta.formula.trim().length > 0) {
      const f = meta.formula.trim();
      field.formula = f.startsWith('=') ? f.slice(1).trim() : f;
    }
    if (typeof meta.precision === 'number') field.precision = meta.precision;
    if (typeof meta.currencyCode === 'string') field.currencyCode = meta.currencyCode;
    if (typeof meta.minimum === 'number') field.minimum = meta.minimum;
    if (typeof meta.maximum === 'number') field.maximum = meta.maximum;
    if (typeof meta.step === 'number') field.step = meta.step;
    if (typeof meta.maxRating === 'number') field.maxRating = meta.maxRating;
    if (typeof meta.placeholder === 'string') field.placeholder = meta.placeholder;
    if (typeof meta.relationTargetEntityId === 'string') {
      field.relationTargetEntityId = meta.relationTargetEntityId;
    }
    if (meta.relationCardinality === 'one' || meta.relationCardinality === 'many') {
      field.relationCardinality = meta.relationCardinality;
    }
    if (typeof meta.label === 'string' && meta.label.trim().length > 0) {
      field.label = meta.label.trim();
    }
  }

  return field;
}

function getEntityFormFieldIds(
  entity: SpaceEntityDefinition | undefined,
  excludeComputed: boolean
): string[] {
  if (!entity) return [];
  const allIds = Object.keys(entity.fields);
  if (!excludeComputed) return allIds;
  const inputIds = allIds.filter((fid) => !entity.fields[fid]?.formula);
  return inputIds.length > 0 ? inputIds : allIds;
}

const BLOCK_TYPE_ALIASES: Record<string, BlockType> = {
  metrics: 'metric-row',
  kpi: 'metric-row',
  kpis: 'metric-row',
  grid: 'table',
  'entity-table': 'table',
  board: 'kanban',
  'kanban-board': 'kanban',
  'entity-form': 'form',
  'quick-add': 'form',
  reactions: 'reaction-bar',
  cheers: 'reaction-bar',
  markdown: 'rich-text',
  text: 'rich-text',
  progress: 'progress-bar',
  streak: 'streak-badge',
  filters: 'filter-bar',
  filter: 'filter-bar',
};

const ALLOWED_PROPS_BY_BLOCK: Record<string, ReadonlySet<string>> = {
  stack: new Set(['title', 'gap', 'align']),
  columns: new Set(['title', 'columns', 'gap', 'ratios']),
  section: new Set(['title', 'subtitle', 'collapsible', 'defaultCollapsed', 'surface']),
  'living-doc': new Set(['docId', 'title', 'showHeader', 'readOnly']),
  callout: new Set(['title', 'body', 'content', 'variant']),
  'rich-text': new Set(['title', 'content', 'tone']),
  divider: new Set(['label', 'spacing']),
  table: new Set(['title', 'entityId', 'fieldIds', 'rowActions', 'detailViewId', 'showAttribution', 'pageSize', 'searchable', 'density', 'mobileListFallback']),
  kanban: new Set(['title', 'entityId', 'groupFieldId', 'groupByFieldId', 'labelFieldId', 'titleFieldId', 'fieldIds']),
  calendar: new Set(['title', 'entityId', 'dateFieldId', 'startDateFieldId', 'endDateFieldId', 'titleFieldId', 'labelFieldId', 'statusFieldId', 'fieldIds', 'detailViewId', 'mode', 'recurrenceFieldId', 'reminderEnabled']),
  gallery: new Set(['title', 'entityId', 'imageFieldId', 'titleFieldId', 'labelFieldId', 'tagFieldId', 'tagsFieldId', 'ratingFieldId', 'statusFieldId', 'fieldIds', 'detailViewId']),
  timeline: new Set(['title', 'entityId', 'dateFieldId', 'startDateFieldId', 'endDateFieldId', 'titleFieldId', 'labelFieldId', 'statusFieldId', 'fieldIds', 'detailViewId']),
  chart: new Set(['title', 'chartType', 'entityId', 'xFieldId', 'yFieldId', 'aggregate', 'dateBucket']),
  'metric-row': new Set(['items']),
  form: new Set(['title', 'mode', 'entityId', 'fieldIds', 'aiTaskId', 'submitLabel', 'buttonLabel', 'defaultValues']),
  'quick-log': new Set(['title', 'label', 'description', 'entityId', 'fieldId', 'fieldIds', 'buttonLabel', 'defaultValues', 'presets', 'increment']),
  checklist: new Set(['title', 'entityId', 'fieldId', 'items']),
  'progress-bar': new Set(['title', 'label', 'queryId', 'targetQueryId', 'entityId', 'fieldId', 'value', 'max', 'targetValue', 'unit', 'variant']),
  'streak-badge': new Set(['title', 'label', 'entityId', 'dateFieldId', 'targetDays', 'targetPerDay', 'unit']),
  'filter-bar': new Set(['title', 'entityId', 'fieldIds', 'statusFieldId', 'tagFieldId', 'dateFieldId', 'searchEnabled', 'searchable', 'defaultFilters']),
  poll: new Set(['pollId', 'title', 'question', 'options', 'allowMultiple', 'anonymous']),
  'card-link': new Set(['label', 'targetCardId', 'targetViewId', 'description']),
  'button-row': new Set(['label', 'aiTaskId', 'buttons']),
  'reaction-bar': new Set(['title', 'emojis', 'prompt']),
  'dependency-gantt': new Set(['title', 'entityId', 'startDateFieldId', 'endDateFieldId', 'titleFieldId', 'dependencyFieldId', 'milestoneFieldId', 'statusFieldId', 'fieldIds']),
  map: new Set(['title', 'entityId', 'latitudeFieldId', 'longitudeFieldId', 'titleFieldId', 'labelFieldId', 'statusFieldId', 'fieldIds', 'defaultView']),
  'capture-queue': new Set(['title', 'entityId', 'statusFieldId', 'assigneeFieldId', 'categoryFieldId', 'createdAtFieldId', 'titleFieldId', 'fieldIds', 'unclassifiedStatus', 'resolvedStatus', 'deferredStatus']),
  'spaced-review': new Set(['title', 'entityId', 'promptFieldId', 'answerFieldId', 'dueAtFieldId', 'intervalFieldId', 'easeFieldId', 'pageSize']),
  'time-tracker': new Set(['title', 'entityId', 'titleFieldId', 'durationFieldId', 'statusFieldId', 'allowManualCorrection']),
};

function matchEntityKey(rawEntityId: unknown, entities: Record<string, SpaceEntityDefinition>): string | undefined {
  if (typeof rawEntityId !== 'string' || !rawEntityId.trim()) return Object.keys(entities)[0];
  const t = rawEntityId.trim();
  if (entities[t]) return t;
  if (entities[`ent_${t}`]) return `ent_${t}`;
  const lower = t.toLowerCase();
  for (const [eid, ent] of Object.entries(entities)) {
    if (ent.slug.toLowerCase() === lower || ent.label.toLowerCase() === lower) return eid;
  }
  return Object.keys(entities)[0];
}

function matchFieldKey(rawFieldId: unknown, entity: SpaceEntityDefinition | undefined): string | undefined {
  if (!entity || typeof rawFieldId !== 'string' || !rawFieldId.trim()) return undefined;
  const t = rawFieldId.trim();
  if (entity.fields[t]) return t;
  if (entity.fields[`fld_${t}`]) return `fld_${t}`;
  const lower = t.toLowerCase();
  for (const [fid, f] of Object.entries(entity.fields)) {
    if (f.slug.toLowerCase() === lower || f.label.toLowerCase() === lower) return fid;
  }
  return undefined;
}

function healExpandedBlockProps(
  blockType: string,
  propsCopy: Record<string, unknown>,
  entities: Record<string, SpaceEntityDefinition>,
  queries: Record<string, SpaceQueryDefinition>,
  docs: Record<string, SpaceDocSpec>
): void {
  // Common LLM prop aliases before stripping
  if (blockType === 'checklist' && propsCopy.doneFieldId && !propsCopy.fieldId) {
    propsCopy.fieldId = propsCopy.doneFieldId;
  }
  if (blockType === 'kanban' && propsCopy.groupBy && !propsCopy.groupFieldId) {
    propsCopy.groupFieldId = propsCopy.groupBy;
  }
  if (blockType === 'chart' && propsCopy.groupBy && !propsCopy.xFieldId) {
    propsCopy.xFieldId = propsCopy.groupBy;
  }
  if (blockType === 'rich-text' && typeof propsCopy.text === 'string' && !propsCopy.content) {
    propsCopy.content = propsCopy.text;
  }
  if (blockType === 'callout' && typeof propsCopy.text === 'string' && !propsCopy.body && !propsCopy.content) {
    propsCopy.body = propsCopy.text;
  }

  const allowed = ALLOWED_PROPS_BY_BLOCK[blockType];
  if (allowed) {
    for (const key of Object.keys(propsCopy)) {
      if (!allowed.has(key)) delete propsCopy[key];
    }
  }

  // Resolve entityId for entity-bound blocks
  const needsEntity = new Set([
    'table', 'kanban', 'calendar', 'gallery', 'timeline', 'chart', 'form',
    'quick-log', 'streak-badge', 'dependency-gantt', 'map', 'capture-queue',
    'spaced-review', 'time-tracker',
  ]);
  if (needsEntity.has(blockType) || propsCopy.entityId !== undefined) {
    const resolvedEid = matchEntityKey(propsCopy.entityId, entities);
    if (resolvedEid) propsCopy.entityId = resolvedEid;
    else delete propsCopy.entityId;
  }

  const ent = typeof propsCopy.entityId === 'string' ? entities[propsCopy.entityId] : undefined;
  const fieldEntries = ent ? Object.entries(ent.fields) : [];

  // Resolve field references against ent
  const singleFieldKeys = [
    'fieldId', 'xFieldId', 'yFieldId', 'groupFieldId', 'groupByFieldId', 'labelFieldId',
    'titleFieldId', 'dateFieldId', 'startDateFieldId', 'endDateFieldId', 'statusFieldId',
    'recurrenceFieldId', 'imageFieldId', 'tagFieldId', 'tagsFieldId', 'ratingFieldId',
    'dependencyFieldId', 'milestoneFieldId', 'latitudeFieldId', 'longitudeFieldId',
    'assigneeFieldId', 'categoryFieldId', 'createdAtFieldId', 'promptFieldId',
    'answerFieldId', 'dueAtFieldId', 'intervalFieldId', 'easeFieldId', 'durationFieldId',
  ];
  for (const fk of singleFieldKeys) {
    if (propsCopy[fk] !== undefined) {
      const matched = matchFieldKey(propsCopy[fk], ent);
      if (matched) propsCopy[fk] = matched;
      else delete propsCopy[fk];
    }
  }
  if (Array.isArray(propsCopy.fieldIds) && ent) {
    const valid = propsCopy.fieldIds.map((f) => matchFieldKey(f, ent)).filter((x): x is string => Boolean(x));
    propsCopy.fieldIds = valid.length > 0 ? valid : getEntityFormFieldIds(ent, blockType === 'form');
  }

  // Block-specific required defaults
  if ((blockType === 'table' || blockType === 'form') && !Array.isArray(propsCopy.fieldIds) && ent) {
    propsCopy.fieldIds = getEntityFormFieldIds(ent, blockType === 'form' && propsCopy.mode !== 'edit');
  }
  if (blockType === 'kanban' && ent && !propsCopy.groupFieldId && !propsCopy.groupByFieldId) {
    const optF = fieldEntries.find(([, f]) => Array.isArray(f.options) && f.options.length > 0) || fieldEntries[0];
    if (optF) propsCopy.groupFieldId = optF[0];
  }
  if (blockType === 'chart' && ent) {
    if (!['bar', 'line', 'area', 'donut'].includes(String(propsCopy.chartType))) {
      propsCopy.chartType = 'bar';
    }
    if (!propsCopy.xFieldId) {
      const bestX =
        fieldEntries.find(([, f]) => Array.isArray(f.options) && f.options.length > 0) ||
        fieldEntries.find(([, f]) => f.type === 'date' || f.type === 'datetime') ||
        fieldEntries[0];
      if (bestX) propsCopy.xFieldId = bestX[0];
    }
  }
  if (blockType === 'checklist') {
    if (Array.isArray(propsCopy.items)) {
      propsCopy.items = propsCopy.items.map((item, idx) =>
        typeof item === 'string'
          ? { id: `chk_${idx + 1}`, label: item, checked: false }
          : item && typeof item === 'object'
            ? {
                id: String((item as Record<string, unknown>).id || `chk_${idx + 1}`),
                label: String((item as Record<string, unknown>).label || (item as Record<string, unknown>).text || `Item ${idx + 1}`),
                checked: Boolean((item as Record<string, unknown>).checked),
              }
            : { id: `chk_${idx + 1}`, label: `Item ${idx + 1}`, checked: false }
      );
    } else {
      propsCopy.items = [];
    }
    if (propsCopy.fieldId && !propsCopy.entityId && Object.keys(entities)[0]) {
      propsCopy.entityId = Object.keys(entities)[0];
    }
  }
  if (blockType === 'rich-text' && typeof propsCopy.content !== 'string') {
    propsCopy.content = String(propsCopy.title || '');
  }
  if (blockType === 'poll') {
    if (typeof propsCopy.question !== 'string' || !propsCopy.question.trim()) {
      propsCopy.question = String(propsCopy.title || 'Vote on next step');
    }
    if (!Array.isArray(propsCopy.options) || propsCopy.options.length < 2) {
      propsCopy.options = ['Option A', 'Option B'];
    }
  }
  if (blockType === 'dependency-gantt' && ent) {
    const dateFields = fieldEntries.filter(([, f]) => f.type === 'date' || f.type === 'datetime');
    if (!propsCopy.startDateFieldId) propsCopy.startDateFieldId = (dateFields[0] || fieldEntries[0])?.[0];
    if (!propsCopy.endDateFieldId) propsCopy.endDateFieldId = (dateFields[1] || dateFields[0] || fieldEntries[0])?.[0];
  }
  if (blockType === 'map' && ent) {
    const numFields = fieldEntries.filter(([, f]) => f.type === 'number');
    if (!propsCopy.latitudeFieldId) propsCopy.latitudeFieldId = (numFields[0] || fieldEntries[0])?.[0];
    if (!propsCopy.longitudeFieldId) propsCopy.longitudeFieldId = (numFields[1] || numFields[0] || fieldEntries[0])?.[0];
  }
  if (blockType === 'capture-queue' && ent && !propsCopy.statusFieldId) {
    const statusF = fieldEntries.find(([, f]) => Array.isArray(f.options) && f.options.length > 0) || fieldEntries[0];
    if (statusF) propsCopy.statusFieldId = statusF[0];
  }
  if (blockType === 'spaced-review' && ent && !propsCopy.promptFieldId) {
    if (fieldEntries[0]) propsCopy.promptFieldId = fieldEntries[0][0];
  }
  if (blockType === 'living-doc') {
    const docId = typeof propsCopy.docId === 'string' && propsCopy.docId.trim() ? propsCopy.docId.trim() : 'doc_guide';
    propsCopy.docId = docId;
    if (!docs[docId]) {
      docs[docId] = {
        title: String(propsCopy.title || 'Workspace Guide'),
        initialMarkdown: `## ${String(propsCopy.title || 'Workspace Guide')}\n- [ ] Review key priorities\n- [ ] Add notes and links`,
      };
    }
  }
  if (blockType === 'metric-row') {
    const defaultEid = Object.keys(entities)[0];
    if (!Array.isArray(propsCopy.items) || propsCopy.items.length === 0) {
      const qid = `qry_${defaultEid || 'main'}_count`;
      if (defaultEid && !queries[qid]) queries[qid] = { entityId: defaultEid, aggregate: 'count' };
      propsCopy.items = [{ label: 'Total', ...(defaultEid ? { queryId: qid } : { value: 0 }) }];
    } else {
      propsCopy.items = propsCopy.items.map((rawIt, idx) => {
        const it: Record<string, unknown> =
          rawIt && typeof rawIt === 'object'
            ? { ...(rawIt as Record<string, unknown>) }
            : { label: `Metric ${idx + 1}` };
        if (typeof it.label !== 'string' || !it.label.trim()) it.label = `Metric ${idx + 1}`;
        if (typeof it.queryId === 'string' && it.queryId.trim() && !queries[it.queryId]) {
          if (defaultEid) {
            queries[it.queryId] = { entityId: defaultEid, aggregate: 'count' };
          } else {
            delete it.queryId;
          }
        }
        for (const k of Object.keys(it)) {
          if (!['label', 'queryId', 'value', 'unit', 'trend', 'variant'].includes(k)) delete it[k];
        }
        return it;
      });
    }
  }
  if (blockType === 'progress-bar' && typeof propsCopy.queryId === 'string' && !queries[propsCopy.queryId]) {
    const defaultEid = (typeof propsCopy.entityId === 'string' && entities[propsCopy.entityId])
      ? propsCopy.entityId
      : Object.keys(entities)[0];
    if (defaultEid) {
      queries[propsCopy.queryId] = { entityId: defaultEid, aggregate: 'count' };
    } else {
      delete propsCopy.queryId;
    }
  }
}

function expandBlockInput(
  rawBlock: CompactBlockTuple | SpaceBlock,
  cardIdx: number,
  counter: { value: number },
  entities: Record<string, SpaceEntityDefinition>,
  queries: Record<string, SpaceQueryDefinition> = {},
  docs: Record<string, SpaceDocSpec> = {}
): SpaceBlock {
  if (!Array.isArray(rawBlock)) {
    const cloned = structuredClone(rawBlock) as SpaceBlock & { children?: SpaceBlock[] };
    const mappedType = BLOCK_TYPE_ALIASES[String(cloned.type || '').toLowerCase()] || cloned.type;
    cloned.type = mappedType;
    if (!cloned.id || typeof cloned.id !== 'string') {
      counter.value += 1;
      cloned.id = `blk_${cardIdx}_${counter.value}_${sanitizeIdSegment(cloned.type)}`;
    }
    if (!cloned.schemaVersion || typeof cloned.schemaVersion !== 'number') {
      cloned.schemaVersion = 1;
    }
    const pObj = (cloned.props && typeof cloned.props === 'object' ? cloned.props : {}) as Record<string, unknown>;
    const inlineChildren = Array.isArray(pObj.children) ? (pObj.children as Array<CompactBlockTuple | SpaceBlock>) : undefined;
    delete pObj.children;
    healExpandedBlockProps(cloned.type, pObj, entities, queries, docs);
    (cloned as unknown as { props: Record<string, unknown> }).props = pObj;
    const effectiveChildren = Array.isArray(cloned.children) ? cloned.children : inlineChildren;
    if (effectiveChildren) {
      cloned.children = effectiveChildren.map((child) =>
        expandBlockInput(child as CompactBlockTuple | SpaceBlock, cardIdx, counter, entities, queries, docs)
      );
    }
    return cloned;
  }

  const [rawBlockType, secondArg, thirdArg] = rawBlock as [string, unknown?, unknown?];
  const blockType = BLOCK_TYPE_ALIASES[rawBlockType.trim().toLowerCase()] || rawBlockType.trim();
  counter.value += 1;
  const secondIsChildren = Array.isArray(secondArg);
  const propsCopy: Record<string, unknown> =
    !secondIsChildren && secondArg && typeof secondArg === 'object'
      ? structuredClone(secondArg as Record<string, unknown>)
      : {};
  const propChildren = Array.isArray(propsCopy.children)
    ? (propsCopy.children as Array<CompactBlockTuple | SpaceBlock>)
    : undefined;
  delete propsCopy.children;
  const rawChildren = Array.isArray(thirdArg)
    ? (thirdArg as Array<CompactBlockTuple | SpaceBlock>)
    : secondIsChildren
      ? (secondArg as Array<CompactBlockTuple | SpaceBlock>)
      : propChildren;

  let blockId = `blk_${cardIdx}_${counter.value}_${sanitizeIdSegment(blockType)}`;
  if (typeof propsCopy.id === 'string' && propsCopy.id.trim().length > 0) {
    blockId = propsCopy.id.trim();
  }
  delete propsCopy.id;
  delete propsCopy.schemaVersion;

  healExpandedBlockProps(blockType, propsCopy, entities, queries, docs);

  const expanded: Record<string, unknown> = {
    id: blockId,
    schemaVersion: 1,
    type: blockType as BlockType,
    props: propsCopy,
  };

  if (Array.isArray(rawChildren)) {
    expanded.children = rawChildren.map((child) =>
      expandBlockInput(child as CompactBlockTuple | SpaceBlock, cardIdx, counter, entities, queries, docs)
    );
  }

  return expanded as unknown as SpaceBlock;
}

function collectBlockEntityUsage(
  blocks: SpaceBlock[] | undefined,
  tableOrKanbanEntities: Set<string>,
  formEntities: Set<string>
): void {
  if (!Array.isArray(blocks)) return;
  for (const block of blocks) {
    const props = block.props as Record<string, unknown>;
    const entityId = typeof props?.entityId === 'string' ? props.entityId : undefined;
    if (entityId) {
      if (block.type === 'table' || block.type === 'kanban') {
        tableOrKanbanEntities.add(entityId);
      } else if (block.type === 'form' || block.type === 'quick-log') {
        formEntities.add(entityId);
      }
    }
    if ('children' in block && Array.isArray(block.children)) {
      collectBlockEntityUsage(block.children, tableOrKanbanEntities, formEntities);
    }
  }
}

export type SpacePersona = 'consumer' | 'enterprise' | 'prosumer';

export const CONSUMER_WARM_THEMES = ['warm-cream', 'terracotta', 'sage', 'sunset'] as const;
export const ENTERPRISE_CRISP_THEMES = ['slate', 'nordic'] as const;

const CONSUMER_TACTILE_BLOCK_TYPES = new Set([
  'quick-log',
  'streak-badge',
  'gallery',
  'timeline',
  'checklist',
  'poll',
]);

export function inferDefaultTheme(promptContext?: string, persona?: SpacePersona): string {
  const lower = (promptContext || '').toLowerCase();
  if (persona === 'enterprise') {
    return /audit|compliance|finance|p&l|sla|board|legal/.test(lower) ? 'nordic' : 'slate';
  }
  if (persona === 'consumer') {
    if (/health|wellness|habit|forest|garden|plant|sage|tea|yoga|workout/.test(lower)) return 'sage';
    if (/trip|travel|sunset|beach|vacation|summer|party|wedding|baby\s*shower/.test(lower)) return 'sunset';
    if (/cook|recipe|meal|home|craft|ceramic|terracotta|pottery|dinner/.test(lower)) return 'terracotta';
    return 'warm-cream';
  }
  if (/sleep|night|dark|midnight|code|sprint/.test(lower)) return 'midnight';
  if (/health|wellness|habit|forest|garden|plant/.test(lower)) return 'forest';
  if (/study|note|book|journal|paper/.test(lower)) return 'paper';
  return 'mango';
}

function inferDefaultIcon(promptContext?: string): string {
  const lower = (promptContext || '').toLowerCase();
  if (/budget|expense|finance|sales|money/.test(lower)) return 'wallet';
  if (/habit|water|health|wellness/.test(lower)) return 'heart';
  if (/travel|trip|map|goa|flight/.test(lower)) return 'compass';
  if (/study|flashcard|book/.test(lower)) return 'book';
  if (/task|sprint|project|kanban/.test(lower)) return 'check-square';
  return 'sparkles';
}

function enforceBlockTreePersona(
  blocks: SpaceBlock[],
  persona: SpacePersona,
  options: { explicitTableOrKpi: boolean; reactionsRequested: boolean }
): SpaceBlock[] {
  const hasTactile = blocks.some((b) => CONSUMER_TACTILE_BLOCK_TYPES.has(b.type));
  const out: SpaceBlock[] = [];
  for (const block of blocks) {
    if (persona === 'consumer' && hasTactile && !options.explicitTableOrKpi) {
      if (block.type === 'metric-row' || block.type === 'table') {
        continue;
      }
    }
    if (persona === 'enterprise' && !options.reactionsRequested && block.type === 'reaction-bar') {
      continue;
    }

    const nextProps = { ...(block.props as Record<string, unknown>) };
    if (block.type === 'table') {
      if (persona === 'consumer') {
        nextProps.density = 'comfortable';
      } else if (persona === 'enterprise' && nextProps.density === undefined) {
        nextProps.density = 'compact';
      }
    }

    const nextBlock: SpaceBlock = {
      ...block,
      props: nextProps,
    } as SpaceBlock;

    if (Array.isArray((block as { children?: SpaceBlock[] }).children)) {
      (nextBlock as { children?: SpaceBlock[] }).children = enforceBlockTreePersona(
        (block as { children?: SpaceBlock[] }).children!,
        persona,
        options
      );
    }
    out.push(nextBlock);
  }
  return out;
}

/**
 * Deterministically expands a compact tuple-based LLM blueprint (<650 tokens)
 * into a fully validated SpaceDocumentV3 (version '4.0').
 */
export function expandCompactBlueprint(
  rawBlueprint: unknown,
  promptContext?: string,
  options?: { persona?: SpacePersona }
): SpaceDocumentV3 {
  const bp = CompactBlueprintSchema.parse(rawBlueprint);
  const persona = options?.persona;

  const entities: Record<string, SpaceEntityDefinition> = {};
  for (const [entityId, rawEntity] of Object.entries(bp.entities)) {
    const fields: Record<string, SpaceFieldDefinition> = {};
    rawEntity.fields.forEach((item, idx) => {
      if (Array.isArray(item)) {
        const fieldId = item[0];
        fields[fieldId] = expandFieldTuple(fieldId, item);
      } else {
        const rawSlug = item.slug || item.name || item.label || item.id || `detail_${idx + 1}`;
        const slug = toSnakeSlug(rawSlug, 'fld_');
        const fieldId = item.id && item.id.startsWith('fld_') ? item.id : `fld_${slug}`;
        fields[fieldId] = {
          slug,
          type: (item.type || 'string') as SpaceFieldType,
          label: item.label?.trim() || humanizeId(slug),
          ...(item.required ? { required: true } : {}),
          ...(Array.isArray(item.options) && item.options.length > 0 ? { options: item.options } : {}),
          ...(item.currencyCode ? { currencyCode: item.currencyCode } : {}),
          ...(item.formula ? { formula: item.formula } : {}),
          ...(typeof item.maxRating === 'number' ? { maxRating: item.maxRating } : {}),
        };
      }
    });
    entities[entityId] = {
      slug: rawEntity.slug?.trim() || toSnakeSlug(entityId, 'ent_'),
      label: rawEntity.label?.trim() || humanizeId(entityId, 'ent_'),
      fields,
    };
  }

  const actions: Record<string, SpaceActionDefinition> | undefined = bp.actions
    ? Object.fromEntries(
        Object.entries(bp.actions).map(([actionId, act]) => [
          actionId,
          {
            ...structuredClone(act),
            kind: act.kind || (Array.isArray(act.steps) && act.steps.length > 0 ? 'deterministic.steps' : 'record.create'),
          },
        ])
      )
    : undefined;

  const queries: Record<string, SpaceQueryDefinition> = bp.queries
    ? (structuredClone(bp.queries) as Record<string, SpaceQueryDefinition>)
    : {};
  for (const [qid, q] of Object.entries(queries)) {
    const matchedEid = matchEntityKey(q.entityId, entities);
    if (matchedEid) q.entityId = matchedEid;
    if (q.fieldId) {
      const matchedFid = matchFieldKey(q.fieldId, entities[q.entityId]);
      if (matchedFid) q.fieldId = matchedFid;
      else delete q.fieldId;
    }
    if (!q.entityId || !entities[q.entityId]) delete queries[qid];
  }

  const docsMap: Record<string, SpaceDocSpec> = bp.docs
    ? (structuredClone(bp.docs) as Record<string, SpaceDocSpec>)
    : {};

  const cards: SpaceCardDefinition[] = bp.cards.map((rawCard, cardIdx) => {
    const counter = { value: 0 };
    const safeCardSlug = sanitizeIdSegment(rawCard.id);

    let views: SpaceCardView[];
    if (Array.isArray(rawCard.views) && rawCard.views.length > 0) {
      views = rawCard.views.map((rawView) => {
        if (rawView.docId && !docsMap[rawView.docId]) {
          docsMap[rawView.docId] = {
            title: rawView.label || rawCard.title,
            initialMarkdown: `## ${rawView.label || rawCard.title}\n- [ ] Add notes`,
          };
        }
        const resolvedViewEid = rawView.entityId ? matchEntityKey(rawView.entityId, entities) : undefined;
        return {
          id: rawView.id,
          label: rawView.label,
          ...(rawView.kind ? { kind: rawView.kind } : {}),
          ...(resolvedViewEid ? { entityId: resolvedViewEid } : {}),
          ...(rawView.docId ? { docId: rawView.docId } : {}),
          ...(rawView.badgeQueryId && queries[rawView.badgeQueryId] ? { badgeQueryId: rawView.badgeQueryId } : {}),
          blocks: Array.isArray(rawView.blocks)
            ? rawView.blocks.map((b) => expandBlockInput(b, cardIdx, counter, entities, queries, docsMap))
            : [],
        };
      });
    } else {
      const expandedBlocks = Array.isArray(rawCard.blocks)
        ? rawCard.blocks.map((b) => expandBlockInput(b, cardIdx, counter, entities, queries, docsMap))
        : [];
      views = [
        {
          id: `vw_${safeCardSlug}_overview`,
          label: 'Overview',
          kind: 'overview',
          blocks: expandedBlocks,
        },
      ];
    }

    const tableOrKanbanEntities = new Set<string>();
    const formEntities = new Set<string>();
    for (const view of views) {
      collectBlockEntityUsage(view.blocks, tableOrKanbanEntities, formEntities);
    }

    const existingViewIds = new Set(views.map((v) => v.id));
    let addedEntryViewCount = 0;
    for (const entityId of tableOrKanbanEntities) {
      if (formEntities.has(entityId)) continue;
      const entity = entities[entityId];
      if (!entity) continue;

      let candidateViewId = `vw_${safeCardSlug}_add_${sanitizeIdSegment(entityId)}`;
      while (existingViewIds.has(candidateViewId)) {
        candidateViewId = `${candidateViewId}_1`;
      }
      existingViewIds.add(candidateViewId);

      counter.value += 1;
      const formFieldIds = getEntityFormFieldIds(entity, true);
      views.push({
        id: candidateViewId,
        label: addedEntryViewCount === 0 ? 'Add Entry' : `Add ${entity.label}`,
        kind: 'custom',
        entityId,
        blocks: [
          {
            id: `blk_${cardIdx}_${counter.value}_add_entry_form`,
            schemaVersion: 1,
            type: 'form',
            props: {
              title: `Add ${entity.label}`,
              mode: 'create',
              entityId,
              fieldIds: formFieldIds,
              submitLabel: 'Add Entry',
            },
          },
        ],
      });
      addedEntryViewCount += 1;
    }

    const card: SpaceCardDefinition = {
      id: rawCard.id,
      title: rawCard.title,
      ...(rawCard.subtitle ? { subtitle: rawCard.subtitle } : {}),
      ...(rawCard.icon ? { icon: rawCard.icon } : {}),
      ...(rawCard.surface ? { surface: rawCard.surface as CardSurfaceVariant } : {}),
      ...(rawCard.minimized ? { minimizedTile: { statusText: rawCard.title } } : {}),
      schemaVersion: 1,
      permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
      social:
        persona === 'enterprise' &&
        !/\b(reaction|reactions|emoji|kudos|celebrate)\b/i.test(promptContext || '')
          ? { reactionsEnabled: false, celebrateMilestones: false }
          : { reactionsEnabled: true, celebrateMilestones: true },
      defaultViewId: views[0].id,
      views,
    };
    return card;
  });

  if (persona === 'consumer' || persona === 'enterprise') {
    const explicitTableOrKpi = /\b(table|spreadsheet|kpi|metrics?\s*row|dense\s*records?|csv)\b/i.test(
      promptContext || ''
    );
    const reactionsRequested = /\b(reaction|reactions|emoji|kudos|celebrate)\b/i.test(
      promptContext || ''
    );
    for (const card of cards) {
      for (const view of card.views) {
        if (Array.isArray(view.blocks) && view.blocks.length > 0) {
          const filtered = enforceBlockTreePersona(view.blocks, persona, {
            explicitTableOrKpi,
            reactionsRequested,
          });
          if (filtered.length > 0) {
            view.blocks = filtered;
          }
        }
      }
    }
  }

  const spaceId =
    bp.spaceId?.trim() || `spc_${toSnakeSlug(bp.name).slice(0, 32)}`;

  const docs: Record<string, SpaceDocSpec> | undefined =
    Object.keys(docsMap).length > 0 ? docsMap : undefined;

  let resolvedTheme: string | SpaceThemeConfig =
    (bp.theme as string | SpaceThemeConfig | undefined) ?? inferDefaultTheme(promptContext, persona);
  if (persona === 'consumer') {
    const tStr = typeof resolvedTheme === 'string' ? resolvedTheme : resolvedTheme.preset;
    if (!tStr || tStr === 'cream' || (ENTERPRISE_CRISP_THEMES as readonly string[]).includes(tStr)) {
      resolvedTheme = inferDefaultTheme(promptContext, 'consumer');
    }
  } else if (persona === 'enterprise') {
    const tStr = typeof resolvedTheme === 'string' ? resolvedTheme : resolvedTheme.preset;
    if (!tStr || tStr === 'cream' || (CONSUMER_WARM_THEMES as readonly string[]).includes(tStr)) {
      resolvedTheme = inferDefaultTheme(promptContext, 'enterprise');
    }
  }

  const doc: SpaceDocumentV3 = {
    format: 'space-mango-document',
    version: '4.0',
    spaceId,
    name: bp.name,
    ...(bp.subtitle ? { subtitle: bp.subtitle } : {}),
    ...(bp.headline ? { headline: bp.headline } : {}),
    icon: bp.icon?.trim() || inferDefaultIcon(promptContext),
    theme: resolvedTheme,
    ...(bp.companion ? { companion: structuredClone(bp.companion) as SpaceCompanionSpec } : {}),
    remixable: bp.remixable ?? true,
    ...(bp.outcomes ? { outcomes: [...bp.outcomes] } : {}),
    entities,
    ...(docs ? { docs } : {}),
    queries,
    ...(actions ? { actions } : {}),
    approvalRules: (bp.approvalRules
      ? structuredClone(bp.approvalRules)
      : []) as unknown as SpaceApprovalRule[],
    aiTasks: (bp.aiTasks
      ? structuredClone(bp.aiTasks)
      : {}) as unknown as Record<string, SpaceAiTaskDefinition>,
    cards,
  };

  const validation = validateSpaceDocumentV3(doc);
  if (!validation.valid) {
    throw new Error(
      `Expanded CompactBlueprint failed SpaceDocumentV3 validation: ${validation.errors.join('; ')}`
    );
  }

  return doc;
}

const OUTLINE_MAX_CHARS = 1200;

function formatBlockSummary(block: SpaceBlock): string {
  const props = block.props as Record<string, unknown>;
  const ref =
    typeof props?.entityId === 'string'
      ? props.entityId
      : typeof props?.docId === 'string'
        ? props.docId
        : typeof props?.targetCardId === 'string'
          ? props.targetCardId
          : '';
  const refPart = ref ? `(${ref})` : '';
  if ('children' in block && Array.isArray(block.children) && block.children.length > 0) {
    const childList = block.children.map((c) => formatBlockSummary(c)).join(',');
    return `${block.id}:${block.type}${refPart}[${childList}]`;
  }
  return `${block.id}:${block.type}${refPart}`;
}

/**
 * Produces a compact <= 1,200-char (~300-token) structural outline of a SpaceDocumentV3
 * for incremental AppSpecDiff synthesis without dumping the full JSON document.
 */
export function summarizeSpaceOutline(doc: SpaceDocumentV3): string {
  const themeLabel =
    typeof doc.theme === 'string' ? doc.theme : doc.theme?.preset || 'custom';
  const lines: string[] = [
    `Space: ${doc.name} (${doc.spaceId}, v${doc.version}, theme=${themeLabel})`,
  ];

  const entityEntries = Object.entries(doc.entities || {});
  if (entityEntries.length > 0) {
    lines.push('Entities:');
    for (const [entId, ent] of entityEntries) {
      const fieldsStr = Object.entries(ent.fields || {})
        .map(([fid, f]) => `${fid}:${f.type}${f.formula ? '=fn' : ''}`)
        .join(', ');
      lines.push(`  ${entId}(${ent.label}): ${fieldsStr}`);
    }
  }

  const docEntries = Object.entries(doc.docs || {});
  if (docEntries.length > 0) {
    lines.push(
      `Docs: ${docEntries.map(([id, d]) => `${id}("${d.title}")`).join(', ')}`
    );
  }

  const queryEntries = Object.entries(doc.queries || {});
  if (queryEntries.length > 0) {
    lines.push(
      `Queries: ${queryEntries
        .map(([id, q]) => `${id}(${q.entityId}:${q.aggregate}${q.connectorSource ? '+conn' : ''})`)
        .join(', ')}`
    );
  }

  const actionEntries = Object.entries(doc.actions || {});
  if (actionEntries.length > 0) {
    lines.push(
      `Actions: ${actionEntries
        .map(([id, a]) => `${id}(${a.kind}${a.entityId ? `->${a.entityId}` : ''})`)
        .join(', ')}`
    );
  }

  lines.push('Cards:');
  for (const card of doc.cards || []) {
    const viewSummaries = (card.views || []).map((v) => {
      const scope = v.entityId || v.docId || '';
      const scopeStr = scope ? `[${scope}]` : '';
      const blockStr = Array.isArray(v.blocks)
        ? v.blocks.map((b) => formatBlockSummary(b)).join(', ')
        : v.openui
          ? 'openui'
          : '';
      return `    ${v.id} "${v.label}"${scopeStr}: ${blockStr}`;
    });
    lines.push(`  ${card.id} "${card.title}":`);
    lines.push(...viewSummaries);
  }

  const full = lines.join('\n');
  if (full.length <= OUTLINE_MAX_CHARS) {
    return full;
  }

  // Compact fallback: trim field details & block params so every ID stays within budget
  const compactLines: string[] = [
    `Space:${doc.name}(${doc.spaceId},v${doc.version})`,
    `Entities:${entityEntries
      .map(([eid, ent]) => `${eid}[${Object.entries(ent.fields || {}).map(([fid, f]) => `${fid}:${f.type}`).join(',')}]`)
      .join(';')}`,
  ];
  if (docEntries.length > 0) {
    compactLines.push(`Docs:${docEntries.map(([id, d]) => `${id}:${d.title.slice(0, 20)}`).join(',')}`);
  }
  if (queryEntries.length > 0) {
    compactLines.push(`Queries:${queryEntries.map(([id, q]) => `${id}(${q.entityId}:${q.aggregate})`).join(',')}`);
  }
  if (actionEntries.length > 0) {
    compactLines.push(`Actions:${actionEntries.map(([id]) => id).join(',')}`);
  }
  for (const card of doc.cards || []) {
    const vs = (card.views || [])
      .map((v) => {
        const bs = Array.isArray(v.blocks)
          ? v.blocks.map((b) => `${b.id}:${b.type}`).join(',')
          : 'openui';
        return `${v.id}(${bs})`;
      })
      .join(';');
    compactLines.push(`Card ${card.id} "${card.title.slice(0, 24)}": ${vs}`);
  }

  const compact = compactLines.join('\n');
  return compact.length <= OUTLINE_MAX_CHARS
    ? compact
    : compact.slice(0, OUTLINE_MAX_CHARS);
}
