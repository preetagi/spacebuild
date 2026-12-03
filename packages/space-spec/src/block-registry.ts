import { z } from 'zod';

export type BlockCategory = 'layout' | 'prose' | 'live-data' | 'escape-hatch';

export const MAX_BLOCK_TREE_DEPTH = 3;
export const CUSTOM_WIDGET_MAX_HTML_BYTES = 98304;

export type CustomWidgetHeightMode = 'auto' | 'fixed';
export type CustomWidgetCapability = 'read' | 'write' | 'request_action';

export interface MetricRowItem {
  label: string;
  queryId?: string;
  variant?: 'default' | 'warning' | 'positive' | 'success' | 'danger' | 'accent';
  value?: string | number;
  prefix?: string;
  suffix?: string;
}

export interface ChecklistItem {
  id?: string;
  label: string;
  checked?: boolean;
  note?: string;
}

export interface ButtonRowItem {
  label: string;
  actionId?: string;
  recordId?: string;
  aiTaskId?: string;
  targetCardId?: string;
  targetViewId?: string;
  variant?: string;
}

export type CustomWidgetBlockProps = {
  widgetId: string;
  title: string;
  version: number;
  html: string;
  heightMode: CustomWidgetHeightMode;
  minHeightPx?: number;
  maxHeightPx?: number;
  boundEntityIds: string[];
  capabilities: CustomWidgetCapability[];
  themeTokens?: string[];
  previewSummary?: string;
};

export interface BlockRefValidationContext {
  blockPath: string;
  viewEntityId?: string;
  cardId?: string;
  viewIds: Set<string>;
  cardIds: Set<string>;
  cardViewsByCardId: Map<string, Set<string>>;
  entities: Record<string, { fields: Record<string, unknown> }>;
  queries: Record<string, unknown>;
  actions?: Record<string, unknown>;
  aiTasks: Record<string, unknown>;
  docs: Record<string, unknown>;
  errors: string[];
}

export type PersonaAffinity = 'consumer' | 'enterprise' | 'universal';

export interface BlockDefinition<
  TType extends string = string,
  TSchema extends z.ZodTypeAny = z.ZodTypeAny,
  TIsContainer extends boolean = false,
> {
  type: TType;
  category: BlockCategory;
  personaAffinity: PersonaAffinity;
  description: string;
  embeddableInDoc: boolean;
  isContainer?: TIsContainer;
  legacy?: boolean;
  intentAliases?: readonly string[];
  contrastNotes?: string;
  fallbackBehavior?: string;
  propsSchema: TSchema;
  validateRefs?: (props: z.infer<TSchema>, ctx: BlockRefValidationContext) => void;
}

export function defineBlock<
  TType extends string,
  TSchema extends z.ZodTypeAny,
  TIsContainer extends boolean = false,
>(
  def: BlockDefinition<TType, TSchema, TIsContainer>
): BlockDefinition<TType, TSchema, TIsContainer> {
  return def;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function resolveEntity(
  entityIdProp: unknown,
  ctx: BlockRefValidationContext,
  propLabel = 'entityId'
): { entityId?: string; entity?: { fields: Record<string, unknown> } } {
  let resolvedEntityId: string | undefined =
    isNonEmptyString(ctx.viewEntityId) && ctx.viewEntityId in ctx.entities
      ? ctx.viewEntityId
      : undefined;

  if (entityIdProp !== undefined) {
    if (!isNonEmptyString(entityIdProp)) {
      ctx.errors.push(`${ctx.blockPath}.props.${propLabel}: must be a non-empty string`);
      return {};
    }
    if (!(entityIdProp in ctx.entities)) {
      ctx.errors.push(`${ctx.blockPath}.props.${propLabel}: unknown entity "${entityIdProp}"`);
      return {};
    }
    resolvedEntityId = entityIdProp;
  }

  return {
    entityId: resolvedEntityId,
    entity: resolvedEntityId ? ctx.entities[resolvedEntityId] : undefined,
  };
}

function checkFieldRef(
  fieldId: unknown,
  propName: string,
  resolvedEntityId: string | undefined,
  resolvedEntity: { fields: Record<string, unknown> } | undefined,
  ctx: BlockRefValidationContext
): void {
  if (fieldId === undefined) return;
  if (!isNonEmptyString(fieldId)) {
    ctx.errors.push(`${ctx.blockPath}.props.${propName}: must be a non-empty string`);
    return;
  }
  if (!resolvedEntity) {
    ctx.errors.push(
      `${ctx.blockPath}.props.${propName}: requires a valid entityId to resolve field "${fieldId}"`
    );
    return;
  }
  if (!(fieldId in resolvedEntity.fields)) {
    ctx.errors.push(
      `${ctx.blockPath}.props.${propName}: unknown field "${fieldId}" on entity "${resolvedEntityId}"`
    );
  }
}

function checkFieldListRef(
  fieldIds: unknown,
  resolvedEntityId: string | undefined,
  resolvedEntity: { fields: Record<string, unknown> } | undefined,
  ctx: BlockRefValidationContext
): void {
  if (!Array.isArray(fieldIds)) return;
  fieldIds.forEach((fid, idx) => {
    checkFieldRef(fid, `fieldIds[${idx}]`, resolvedEntityId, resolvedEntity, ctx);
  });
}

function checkQueryRef(queryId: unknown, propName: string, ctx: BlockRefValidationContext): void {
  if (queryId === undefined) return;
  if (!isNonEmptyString(queryId)) {
    ctx.errors.push(`${ctx.blockPath}.props.${propName}: must be a non-empty string`);
  } else if (!(queryId in ctx.queries)) {
    ctx.errors.push(`${ctx.blockPath}.props.${propName}: unknown query "${queryId}"`);
  }
}

function checkAiTaskRef(
  aiTaskId: unknown,
  ctx: BlockRefValidationContext,
  propName = 'aiTaskId'
): void {
  if (aiTaskId === undefined) return;
  if (!isNonEmptyString(aiTaskId)) {
    ctx.errors.push(`${ctx.blockPath}.props.${propName}: must be a non-empty string`);
  } else if (!(aiTaskId in ctx.aiTasks)) {
    ctx.errors.push(`${ctx.blockPath}.props.${propName}: unknown aiTask "${aiTaskId}"`);
  }
}

function checkActionRef(
  actionId: unknown,
  propName: string,
  ctx: BlockRefValidationContext
): void {
  if (actionId === undefined) return;
  if (!isNonEmptyString(actionId)) {
    ctx.errors.push(`${ctx.blockPath}.props.${propName}: must be a non-empty string`);
  } else if (ctx.actions && !(actionId in ctx.actions)) {
    ctx.errors.push(`${ctx.blockPath}.props.${propName}: unknown action "${actionId}"`);
  }
}

function checkCardAndViewRef(
  targetCardId: unknown,
  targetViewId: unknown,
  ctx: BlockRefValidationContext
): void {
  if (targetCardId !== undefined) {
    if (!isNonEmptyString(targetCardId)) {
      ctx.errors.push(`${ctx.blockPath}.props.targetCardId: must be a non-empty string`);
    } else if (!ctx.cardIds.has(targetCardId)) {
      ctx.errors.push(`${ctx.blockPath}.props.targetCardId: unknown card "${targetCardId}"`);
    }
  }
  if (targetViewId !== undefined) {
    if (!isNonEmptyString(targetViewId)) {
      ctx.errors.push(`${ctx.blockPath}.props.targetViewId: must be a non-empty string`);
    } else {
      const targetViews = isNonEmptyString(targetCardId)
        ? ctx.cardViewsByCardId.get(targetCardId)
        : ctx.viewIds;
      if (targetViews && !targetViews.has(targetViewId)) {
        ctx.errors.push(`${ctx.blockPath}.props.targetViewId: unknown view "${targetViewId}"`);
      }
    }
  }
}

const MetricRowItemSchema = z.strictObject({
  label: z.string().min(1),
  queryId: z.string().min(1).optional(),
  variant: z.enum(['default', 'warning', 'positive', 'success', 'danger', 'accent']).optional(),
  value: z.union([z.string(), z.number().finite()]).optional(),
  prefix: z.string().optional(),
  suffix: z.string().optional(),
});

const ChecklistItemSchema = z.strictObject({
  id: z.string().min(1),
  label: z.string().min(1),
  checked: z.boolean().optional(),
  note: z.string().optional(),
});

const ButtonRowItemSchema = z.strictObject({
  label: z.string().min(1),
  actionId: z.string().min(1).optional(),
  recordId: z.string().min(1).optional(),
  aiTaskId: z.string().min(1).optional(),
  targetCardId: z.string().min(1).optional(),
  targetViewId: z.string().min(1).optional(),
  variant: z.string().optional(),
});

const FORBIDDEN_WIDGET_PATTERNS: readonly RegExp[] = [
  /\bfetch\s*\(/i,
  /\bXMLHttpRequest\b/i,
  /\bWebSocket\b/i,
  /\bEventSource\b/i,
  /navigator\s*\.\s*sendBeacon\b/i,
  /window\s*\.\s*open\b/i,
  /document\s*\.\s*cookie\b/i,
  /\blocalStorage\b/i,
  /\bsessionStorage\b/i,
];

const NON_EMPTY_STRING = z.string().trim().min(1);

export const blockRegistry = {
  // ── 1. Layout Containers (children?: SpaceBlock[], max depth 3) ────────────
  stack: defineBlock({
    type: 'stack',
    category: 'layout',
    personaAffinity: 'universal',
    description: 'Vertical stack container arranging child blocks with consistent spacing.',
    embeddableInDoc: false,
    isContainer: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      gap: z.enum(['sm', 'md', 'lg']).optional(),
      align: z.enum(['start', 'center', 'end', 'stretch']).optional(),
    }),
  }),

  columns: defineBlock({
    type: 'columns',
    category: 'layout',
    personaAffinity: 'universal',
    description: 'Multi-column side-by-side layout container (e.g. Living Doc next to live table/chart).',
    embeddableInDoc: false,
    isContainer: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      columns: z.number().int().min(1).max(4).optional(),
      gap: z.enum(['sm', 'md', 'lg']).optional(),
      ratios: z.array(z.number().positive()).min(1).max(4).optional(),
    }),
  }),

  section: defineBlock({
    type: 'section',
    category: 'layout',
    personaAffinity: 'universal',
    description: 'Titled, optionally collapsible section grouping child blocks.',
    embeddableInDoc: false,
    isContainer: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      subtitle: z.string().optional(),
      collapsible: z.boolean().optional(),
      defaultCollapsed: z.boolean().optional(),
      surface: z.enum(['default', 'subtle', 'tinted']).optional(),
    }),
  }),

  // ── 2. Prose & Docs ────────────────────────────────────────────────────────
  'living-doc': defineBlock({
    type: 'living-doc',
    category: 'prose',
    personaAffinity: 'universal',
    description: 'Interactive Living Document block referencing a Space doc by docId.',
    embeddableInDoc: false,
    propsSchema: z.strictObject({
      docId: NON_EMPTY_STRING,
      title: z.string().optional(),
      showHeader: z.boolean().optional(),
      readOnly: z.boolean().optional(),
    }),
    validateRefs: (props, ctx) => {
      if (!(props.docId in ctx.docs)) {
        ctx.errors.push(`${ctx.blockPath}.props.docId: unknown doc "${props.docId}"`);
      }
    },
  }),

  callout: defineBlock({
    type: 'callout',
    category: 'prose',
    personaAffinity: 'universal',
    description: 'Highlighted callout banner for guidance, warnings, or status.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      body: z.string().optional(),
      content: z.string().optional(),
      variant: z.enum(['info', 'mango', 'warning', 'success', 'danger', 'default']).optional(),
    }),
  }),

  'rich-text': defineBlock({
    type: 'rich-text',
    category: 'prose',
    personaAffinity: 'universal',
    description: 'Markdown/prose text block for notes, summaries, and instructions.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      content: z.string(),
      tone: z.enum(['default', 'callout']).optional(),
    }),
  }),

  divider: defineBlock({
    type: 'divider',
    category: 'prose',
    personaAffinity: 'universal',
    description: 'Visual horizontal separator with optional label.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      label: z.string().optional(),
      spacing: z.enum(['sm', 'md', 'lg']).optional(),
    }),
  }),

  // ── 3. Live Data & Actions (17 blocks, by AppSpec ID only) ─────────────────
  table: defineBlock({
    type: 'table',
    category: 'live-data',
    personaAffinity: 'enterprise',
    description: 'Interactive data table bound to an entityId with row actions, compact density, 320px list fallback, and shared RowDetailDrawer.',
    embeddableInDoc: true,
    intentAliases: ['table', 'spreadsheet', 'ledger', 'compact list', 'dense records', 'inventory'],
    contrastNotes: 'Use table (density: "compact") for dense scanning and detail editing; use capture-queue for intake triage.',
    fallbackBehavior: 'Switches to accessible single-column interactive list fallback below 520px/320px preserving RowDetailDrawer.',
    propsSchema: z.strictObject({
      title: z.string().optional(),
      entityId: NON_EMPTY_STRING,
      fieldIds: z.array(NON_EMPTY_STRING),
      rowActions: z.array(z.enum(['edit', 'delete', 'open_detail'])).optional(),
      detailViewId: NON_EMPTY_STRING.optional(),
      showAttribution: z.boolean().optional(),
      pageSize: z.number().int().positive().optional(),
      searchable: z.boolean().optional(),
      density: z.enum(['comfortable', 'compact']).optional(),
      mobileListFallback: z.boolean().optional(),
    }),
    validateRefs: (props, ctx) => {
      const { entityId, entity } = resolveEntity(props.entityId, ctx);
      checkFieldListRef(props.fieldIds, entityId, entity, ctx);
      if (props.detailViewId !== undefined && !ctx.viewIds.has(props.detailViewId)) {
        ctx.errors.push(
          `${ctx.blockPath}.props.detailViewId: unknown view "${props.detailViewId}" in card "${ctx.cardId ?? ''}"`
        );
      }
    },
  }),

  kanban: defineBlock({
    type: 'kanban',
    category: 'live-data',
    personaAffinity: 'enterprise',
    description: 'Kanban board grouping entity records into columns by a status/stage field.',
    embeddableInDoc: true,
    propsSchema: z
      .strictObject({
        title: z.string().optional(),
        entityId: NON_EMPTY_STRING,
        groupFieldId: NON_EMPTY_STRING.optional(),
        groupByFieldId: NON_EMPTY_STRING.optional(),
        labelFieldId: NON_EMPTY_STRING.optional(),
        titleFieldId: NON_EMPTY_STRING.optional(),
        fieldIds: z.array(NON_EMPTY_STRING).optional(),
      })
      .superRefine((val, refineCtx) => {
        if (!val.groupFieldId && !val.groupByFieldId) {
          refineCtx.addIssue({
            code: 'custom',
            path: ['groupFieldId'],
            message: 'kanban requires groupFieldId or groupByFieldId',
          });
        }
      }),
    validateRefs: (props, ctx) => {
      const { entityId, entity } = resolveEntity(props.entityId, ctx);
      checkFieldRef(props.groupFieldId, 'groupFieldId', entityId, entity, ctx);
      checkFieldRef(props.groupByFieldId, 'groupByFieldId', entityId, entity, ctx);
      checkFieldRef(props.labelFieldId, 'labelFieldId', entityId, entity, ctx);
      checkFieldRef(props.titleFieldId, 'titleFieldId', entityId, entity, ctx);
      checkFieldListRef(props.fieldIds, entityId, entity, ctx);
    },
  }),

  calendar: defineBlock({
    type: 'calendar',
    category: 'live-data',
    personaAffinity: 'universal',
    description: 'Calendar view displaying entity records by date/range with month, week, and agenda modes, recurrence, and opt-in reminders.',
    embeddableInDoc: true,
    intentAliases: ['calendar', 'agenda', 'schedule', 'appointments', 'recurring events', 'reminders'],
    contrastNotes: 'Use calendar (mode: "agenda") for chronological appointments, recurring events, and reminders; use dependency-gantt for predecessor task dependencies.',
    fallbackBehavior: 'Defaults to accessible chronological agenda list on narrow viewports.',
    propsSchema: z.strictObject({
      title: z.string().optional(),
      entityId: NON_EMPTY_STRING,
      dateFieldId: NON_EMPTY_STRING.optional(),
      startDateFieldId: NON_EMPTY_STRING.optional(),
      endDateFieldId: NON_EMPTY_STRING.optional(),
      titleFieldId: NON_EMPTY_STRING.optional(),
      labelFieldId: NON_EMPTY_STRING.optional(),
      statusFieldId: NON_EMPTY_STRING.optional(),
      fieldIds: z.array(NON_EMPTY_STRING).optional(),
      detailViewId: NON_EMPTY_STRING.optional(),
      mode: z.enum(['month', 'week', 'agenda']).optional(),
      recurrenceFieldId: NON_EMPTY_STRING.optional(),
      reminderEnabled: z.boolean().optional(),
    }),
    validateRefs: (props, ctx) => {
      const { entityId, entity } = resolveEntity(props.entityId, ctx);
      checkFieldRef(props.dateFieldId, 'dateFieldId', entityId, entity, ctx);
      checkFieldRef(props.startDateFieldId, 'startDateFieldId', entityId, entity, ctx);
      checkFieldRef(props.endDateFieldId, 'endDateFieldId', entityId, entity, ctx);
      checkFieldRef(props.titleFieldId, 'titleFieldId', entityId, entity, ctx);
      checkFieldRef(props.labelFieldId, 'labelFieldId', entityId, entity, ctx);
      checkFieldRef(props.statusFieldId, 'statusFieldId', entityId, entity, ctx);
      checkFieldRef(props.recurrenceFieldId, 'recurrenceFieldId', entityId, entity, ctx);
      checkFieldListRef(props.fieldIds, entityId, entity, ctx);
      if (props.detailViewId !== undefined && !ctx.viewIds.has(props.detailViewId)) {
        ctx.errors.push(
          `${ctx.blockPath}.props.detailViewId: unknown view "${props.detailViewId}" in card "${ctx.cardId ?? ''}"`
        );
      }
    },
  }),

  gallery: defineBlock({
    type: 'gallery',
    category: 'live-data',
    personaAffinity: 'consumer',
    description: 'Visual card gallery displaying entity records with optional image field.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      entityId: NON_EMPTY_STRING,
      imageFieldId: NON_EMPTY_STRING.optional(),
      titleFieldId: NON_EMPTY_STRING.optional(),
      labelFieldId: NON_EMPTY_STRING.optional(),
      tagFieldId: NON_EMPTY_STRING.optional(),
      tagsFieldId: NON_EMPTY_STRING.optional(),
      ratingFieldId: NON_EMPTY_STRING.optional(),
      statusFieldId: NON_EMPTY_STRING.optional(),
      fieldIds: z.array(NON_EMPTY_STRING).optional(),
      detailViewId: NON_EMPTY_STRING.optional(),
    }),
    validateRefs: (props, ctx) => {
      const { entityId, entity } = resolveEntity(props.entityId, ctx);
      checkFieldRef(props.imageFieldId, 'imageFieldId', entityId, entity, ctx);
      checkFieldRef(props.titleFieldId, 'titleFieldId', entityId, entity, ctx);
      checkFieldRef(props.labelFieldId, 'labelFieldId', entityId, entity, ctx);
      checkFieldRef(props.tagFieldId, 'tagFieldId', entityId, entity, ctx);
      checkFieldRef(props.tagsFieldId, 'tagsFieldId', entityId, entity, ctx);
      checkFieldRef(props.ratingFieldId, 'ratingFieldId', entityId, entity, ctx);
      checkFieldRef(props.statusFieldId, 'statusFieldId', entityId, entity, ctx);
      checkFieldListRef(props.fieldIds, entityId, entity, ctx);
      if (props.detailViewId !== undefined && !ctx.viewIds.has(props.detailViewId)) {
        ctx.errors.push(
          `${ctx.blockPath}.props.detailViewId: unknown view "${props.detailViewId}" in card "${ctx.cardId ?? ''}"`
        );
      }
    },
  }),

  timeline: defineBlock({
    type: 'timeline',
    category: 'live-data',
    personaAffinity: 'consumer',
    description: 'Chronological timeline of entity milestones or date-ranged records.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      entityId: NON_EMPTY_STRING,
      dateFieldId: NON_EMPTY_STRING.optional(),
      startDateFieldId: NON_EMPTY_STRING.optional(),
      endDateFieldId: NON_EMPTY_STRING.optional(),
      titleFieldId: NON_EMPTY_STRING.optional(),
      labelFieldId: NON_EMPTY_STRING.optional(),
      statusFieldId: NON_EMPTY_STRING.optional(),
      fieldIds: z.array(NON_EMPTY_STRING).optional(),
      detailViewId: NON_EMPTY_STRING.optional(),
    }),
    validateRefs: (props, ctx) => {
      const { entityId, entity } = resolveEntity(props.entityId, ctx);
      checkFieldRef(props.dateFieldId, 'dateFieldId', entityId, entity, ctx);
      checkFieldRef(props.startDateFieldId, 'startDateFieldId', entityId, entity, ctx);
      checkFieldRef(props.endDateFieldId, 'endDateFieldId', entityId, entity, ctx);
      checkFieldRef(props.titleFieldId, 'titleFieldId', entityId, entity, ctx);
      checkFieldRef(props.labelFieldId, 'labelFieldId', entityId, entity, ctx);
      checkFieldRef(props.statusFieldId, 'statusFieldId', entityId, entity, ctx);
      checkFieldListRef(props.fieldIds, entityId, entity, ctx);
      if (props.detailViewId !== undefined && !ctx.viewIds.has(props.detailViewId)) {
        ctx.errors.push(
          `${ctx.blockPath}.props.detailViewId: unknown view "${props.detailViewId}" in card "${ctx.cardId ?? ''}"`
        );
      }
    },
  }),

  chart: defineBlock({
    type: 'chart',
    category: 'live-data',
    personaAffinity: 'enterprise',
    description: 'Data visualization chart (bar, line, area, or donut) bound to an entity.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      chartType: z.enum(['bar', 'line', 'area', 'donut']),
      entityId: NON_EMPTY_STRING,
      xFieldId: NON_EMPTY_STRING,
      yFieldId: NON_EMPTY_STRING.optional(),
      aggregate: z.enum(['sum', 'count', 'avg', 'min', 'max']).optional(),
      dateBucket: z.enum(['none', 'day', 'week', 'month']).optional(),
    }),
    validateRefs: (props, ctx) => {
      const { entityId, entity } = resolveEntity(props.entityId, ctx);
      checkFieldRef(props.xFieldId, 'xFieldId', entityId, entity, ctx);
      checkFieldRef(props.yFieldId, 'yFieldId', entityId, entity, ctx);
    },
  }),

  'metric-row': defineBlock({
    type: 'metric-row',
    category: 'live-data',
    personaAffinity: 'enterprise',
    description: 'Horizontal row of KPI metric tiles backed by Space queries or static values.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      items: z.array(MetricRowItemSchema).min(1),
    }),
    validateRefs: (props, ctx) => {
      props.items.forEach((item, idx) => {
        checkQueryRef(item.queryId, `items[${idx}].queryId`, ctx);
      });
    },
  }),

  form: defineBlock({
    type: 'form',
    category: 'live-data',
    personaAffinity: 'universal',
    description: 'Create or edit form for an entity with optional AI task autofill.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      mode: z.enum(['create', 'edit']).optional(),
      entityId: NON_EMPTY_STRING,
      fieldIds: z.array(NON_EMPTY_STRING),
      aiTaskId: NON_EMPTY_STRING.optional(),
      submitLabel: z.string().optional(),
      buttonLabel: z.string().optional(),
      defaultValues: z.record(z.string(), z.unknown()).optional(),
    }),
    validateRefs: (props, ctx) => {
      const { entityId, entity } = resolveEntity(props.entityId, ctx);
      checkFieldListRef(props.fieldIds, entityId, entity, ctx);
      checkAiTaskRef(props.aiTaskId, ctx);
    },
  }),

  'quick-log': defineBlock({
    type: 'quick-log',
    category: 'live-data',
    personaAffinity: 'consumer',
    description: 'One-tap quick logging button/widget that appends a record to an entity.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      label: z.string().optional(),
      description: z.string().optional(),
      entityId: NON_EMPTY_STRING,
      fieldId: NON_EMPTY_STRING.optional(),
      fieldIds: z.array(NON_EMPTY_STRING).optional(),
      buttonLabel: z.string().optional(),
      defaultValues: z.record(z.string(), z.unknown()).optional(),
      presets: z.array(z.union([z.record(z.string(), z.unknown()), z.string(), z.number()])).optional(),
      increment: z.number().finite().optional(),
    }),
    validateRefs: (props, ctx) => {
      const { entityId, entity } = resolveEntity(props.entityId, ctx);
      checkFieldRef(props.fieldId, 'fieldId', entityId, entity, ctx);
      checkFieldListRef(props.fieldIds, entityId, entity, ctx);
    },
  }),

  checklist: defineBlock({
    type: 'checklist',
    category: 'live-data',
    personaAffinity: 'consumer',
    description: 'Interactive checklist bound to an entity boolean field or static items.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      entityId: NON_EMPTY_STRING.optional(),
      fieldId: NON_EMPTY_STRING.optional(),
      items: z.array(ChecklistItemSchema),
    }),
    validateRefs: (props, ctx) => {
      if (props.entityId !== undefined || props.fieldId !== undefined) {
        const { entityId, entity } = resolveEntity(props.entityId, ctx);
        checkFieldRef(props.fieldId, 'fieldId', entityId, entity, ctx);
      }
    },
  }),

  'progress-bar': defineBlock({
    type: 'progress-bar',
    category: 'live-data',
    personaAffinity: 'universal',
    description: 'Goal or budget progress bar backed by queryId/targetValue or entity field.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      label: z.string().optional(),
      queryId: NON_EMPTY_STRING.optional(),
      targetQueryId: NON_EMPTY_STRING.optional(),
      entityId: NON_EMPTY_STRING.optional(),
      fieldId: NON_EMPTY_STRING.optional(),
      value: z.number().finite().optional(),
      max: z.number().finite().optional(),
      targetValue: z.number().finite().optional(),
      unit: z.string().optional(),
      variant: z.string().optional(),
    }),
    validateRefs: (props, ctx) => {
      checkQueryRef(props.queryId, 'queryId', ctx);
      checkQueryRef(props.targetQueryId, 'targetQueryId', ctx);
      if (props.entityId !== undefined || props.fieldId !== undefined) {
        const { entityId, entity } = resolveEntity(props.entityId, ctx);
        checkFieldRef(props.fieldId, 'fieldId', entityId, entity, ctx);
      }
    },
  }),

  'streak-badge': defineBlock({
    type: 'streak-badge',
    category: 'live-data',
    personaAffinity: 'consumer',
    description: 'Habit/activity streak counter computed from an entity date field.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      label: z.string().optional(),
      entityId: NON_EMPTY_STRING,
      dateFieldId: NON_EMPTY_STRING.optional(),
      targetDays: z.number().finite().positive().optional(),
      targetPerDay: z.number().finite().positive().optional(),
      unit: z.string().optional(),
    }),
    validateRefs: (props, ctx) => {
      const { entityId, entity } = resolveEntity(props.entityId, ctx);
      checkFieldRef(props.dateFieldId, 'dateFieldId', entityId, entity, ctx);
    },
  }),

  'filter-bar': defineBlock({
    type: 'filter-bar',
    category: 'live-data',
    personaAffinity: 'enterprise',
    description: 'Interactive search and facet filter bar for an entity.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      entityId: NON_EMPTY_STRING.optional(),
      fieldIds: z.array(NON_EMPTY_STRING).optional(),
      statusFieldId: NON_EMPTY_STRING.optional(),
      tagFieldId: NON_EMPTY_STRING.optional(),
      dateFieldId: NON_EMPTY_STRING.optional(),
      searchEnabled: z.boolean().optional(),
      searchable: z.boolean().optional(),
      defaultFilters: z.record(z.string(), z.unknown()).optional(),
    }),
    validateRefs: (props, ctx) => {
      const { entityId, entity } = resolveEntity(props.entityId, ctx);
      checkFieldListRef(props.fieldIds, entityId, entity, ctx);
      checkFieldRef(props.statusFieldId, 'statusFieldId', entityId, entity, ctx);
      checkFieldRef(props.tagFieldId, 'tagFieldId', entityId, entity, ctx);
      checkFieldRef(props.dateFieldId, 'dateFieldId', entityId, entity, ctx);
    },
  }),

  poll: defineBlock({
    type: 'poll',
    category: 'live-data',
    personaAffinity: 'consumer',
    description: 'Interactive Space poll for collaborative voting.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      pollId: NON_EMPTY_STRING.optional(),
      title: z.string().optional(),
      question: NON_EMPTY_STRING,
      options: z.array(NON_EMPTY_STRING).min(2),
      allowMultiple: z.boolean().optional(),
      anonymous: z.boolean().optional(),
    }),
  }),

  'card-link': defineBlock({
    type: 'card-link',
    category: 'live-data',
    personaAffinity: 'universal',
    description: 'Navigation link to another Card or View within the Space.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      label: NON_EMPTY_STRING,
      targetCardId: NON_EMPTY_STRING,
      targetViewId: NON_EMPTY_STRING.optional(),
      description: z.string().optional(),
    }),
    validateRefs: (props, ctx) => {
      checkCardAndViewRef(props.targetCardId, props.targetViewId, ctx);
    },
  }),

  'button-row': defineBlock({
    type: 'button-row',
    category: 'live-data',
    personaAffinity: 'universal',
    description: 'Row of action buttons triggering deterministic actions, AI tasks, or Card navigation.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      label: z.string().optional(),
      aiTaskId: NON_EMPTY_STRING.optional(),
      buttons: z.array(ButtonRowItemSchema).optional(),
    }),
    validateRefs: (props, ctx) => {
      checkAiTaskRef(props.aiTaskId, ctx);
      if (props.buttons) {
        props.buttons.forEach((btn, idx) => {
          if (btn.targetCardId || btn.targetViewId) {
            checkCardAndViewRef(btn.targetCardId, btn.targetViewId, ctx);
          }
          if (btn.aiTaskId) {
            checkAiTaskRef(btn.aiTaskId, ctx, `buttons[${idx}].aiTaskId`);
          }
          if (btn.actionId) {
            checkActionRef(btn.actionId, `buttons[${idx}].actionId`, ctx);
          }
        });
      }
    },
  }),

  'reaction-bar': defineBlock({
    type: 'reaction-bar',
    category: 'live-data',
    personaAffinity: 'consumer',
    description: 'Social emoji reaction bar for celebrating progress on a Card.',
    embeddableInDoc: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      emojis: z.array(NON_EMPTY_STRING).optional(),
      prompt: z.string().optional(),
    }),
  }),

  'dependency-gantt': defineBlock({
    type: 'dependency-gantt',
    category: 'live-data',
    personaAffinity: 'enterprise',
    description: 'Acyclic task dependency Gantt chart with start/end date bars, milestones, and keyboard-accessible list fallback.',
    embeddableInDoc: true,
    intentAliases: ['gantt', 'dependency timeline', 'predecessors', 'blocked by', 'project schedule dependencies'],
    contrastNotes: 'Use dependency-gantt ONLY when tasks have start/end durations and predecessor dependencies; use timeline for simple chronological milestones without dependencies.',
    fallbackBehavior: 'Keyboard-navigable task list with start/end date editors and dependency badges.',
    propsSchema: z.strictObject({
      title: z.string().optional(),
      entityId: NON_EMPTY_STRING,
      startDateFieldId: NON_EMPTY_STRING,
      endDateFieldId: NON_EMPTY_STRING,
      titleFieldId: NON_EMPTY_STRING.optional(),
      dependencyFieldId: NON_EMPTY_STRING.optional(),
      milestoneFieldId: NON_EMPTY_STRING.optional(),
      statusFieldId: NON_EMPTY_STRING.optional(),
      fieldIds: z.array(NON_EMPTY_STRING).optional(),
    }),
    validateRefs: (props, ctx) => {
      const { entityId, entity } = resolveEntity(props.entityId, ctx);
      checkFieldRef(props.startDateFieldId, 'startDateFieldId', entityId, entity, ctx);
      checkFieldRef(props.endDateFieldId, 'endDateFieldId', entityId, entity, ctx);
      checkFieldRef(props.titleFieldId, 'titleFieldId', entityId, entity, ctx);
      checkFieldRef(props.dependencyFieldId, 'dependencyFieldId', entityId, entity, ctx);
      checkFieldRef(props.milestoneFieldId, 'milestoneFieldId', entityId, entity, ctx);
      checkFieldRef(props.statusFieldId, 'statusFieldId', entityId, entity, ctx);
      checkFieldListRef(props.fieldIds, entityId, entity, ctx);
    },
  }),

  map: defineBlock({
    type: 'map',
    category: 'live-data',
    personaAffinity: 'universal',
    description: 'Privacy-preserving coordinate-only Map plotting explicit latitude/longitude fields with zero default network or geocoding calls.',
    embeddableInDoc: true,
    intentAliases: ['coordinates', 'latitude longitude', 'lat/lng', 'gps pins'],
    contrastNotes: 'Use map ONLY when records store explicit numeric latitude/longitude coordinates; use gallery or table for places with only street addresses or photos.',
    fallbackBehavior: 'Interactive coordinate list fallback works with zero external tiles or network calls.',
    propsSchema: z.strictObject({
      title: z.string().optional(),
      entityId: NON_EMPTY_STRING,
      latitudeFieldId: NON_EMPTY_STRING,
      longitudeFieldId: NON_EMPTY_STRING,
      titleFieldId: NON_EMPTY_STRING.optional(),
      labelFieldId: NON_EMPTY_STRING.optional(),
      statusFieldId: NON_EMPTY_STRING.optional(),
      fieldIds: z.array(NON_EMPTY_STRING).optional(),
      defaultView: z.enum(['map', 'list']).optional(),
    }),
    validateRefs: (props, ctx) => {
      const { entityId, entity } = resolveEntity(props.entityId, ctx);
      checkFieldRef(props.latitudeFieldId, 'latitudeFieldId', entityId, entity, ctx);
      checkFieldRef(props.longitudeFieldId, 'longitudeFieldId', entityId, entity, ctx);
      checkFieldRef(props.titleFieldId, 'titleFieldId', entityId, entity, ctx);
      checkFieldRef(props.labelFieldId, 'labelFieldId', entityId, entity, ctx);
      checkFieldRef(props.statusFieldId, 'statusFieldId', entityId, entity, ctx);
      checkFieldListRef(props.fieldIds, entityId, entity, ctx);
    },
  }),

  'capture-queue': defineBlock({
    type: 'capture-queue',
    category: 'live-data',
    personaAffinity: 'enterprise',
    description: 'Intake & triage queue for rapid capture, classification, assignment, conversion, deferral, and resolution over normal records.',
    embeddableInDoc: true,
    intentAliases: ['inbox', 'triage', 'capture queue', 'intake', 'review queue', 'classify requests'],
    contrastNotes: 'Use capture-queue when incoming items must be classified, assigned, deferred, or resolved; use quick-log for simple one-tap habit/metric logging.',
    fallbackBehavior: 'Touch and keyboard triage actions with unclassified filter always visible.',
    propsSchema: z.strictObject({
      title: z.string().optional(),
      entityId: NON_EMPTY_STRING,
      statusFieldId: NON_EMPTY_STRING,
      assigneeFieldId: NON_EMPTY_STRING.optional(),
      categoryFieldId: NON_EMPTY_STRING.optional(),
      createdAtFieldId: NON_EMPTY_STRING.optional(),
      titleFieldId: NON_EMPTY_STRING.optional(),
      fieldIds: z.array(NON_EMPTY_STRING).optional(),
      unclassifiedStatus: z.string().optional(),
      resolvedStatus: z.string().optional(),
      deferredStatus: z.string().optional(),
    }),
    validateRefs: (props, ctx) => {
      const { entityId, entity } = resolveEntity(props.entityId, ctx);
      checkFieldRef(props.statusFieldId, 'statusFieldId', entityId, entity, ctx);
      checkFieldRef(props.assigneeFieldId, 'assigneeFieldId', entityId, entity, ctx);
      checkFieldRef(props.categoryFieldId, 'categoryFieldId', entityId, entity, ctx);
      checkFieldRef(props.createdAtFieldId, 'createdAtFieldId', entityId, entity, ctx);
      checkFieldRef(props.titleFieldId, 'titleFieldId', entityId, entity, ctx);
      checkFieldListRef(props.fieldIds, entityId, entity, ctx);
    },
  }),

  'spaced-review': defineBlock({
    type: 'spaced-review',
    category: 'live-data',
    personaAffinity: 'consumer',
    description: 'Deterministic UTC spaced-repetition review deck with immutable rating history and paginated due queue.',
    embeddableInDoc: true,
    intentAliases: ['flashcards', 'spaced repetition', 'spaced review', 'study deck', 'memorize', 'anki'],
    contrastNotes: 'Use spaced-review for active recall / flashcard intervals; use checklist or table for linear reading lists.',
    fallbackBehavior: 'Keyboard-accessible prompt/reveal/rating card with paginated due queue.',
    propsSchema: z.strictObject({
      title: z.string().optional(),
      entityId: NON_EMPTY_STRING,
      promptFieldId: NON_EMPTY_STRING,
      answerFieldId: NON_EMPTY_STRING.optional(),
      dueAtFieldId: NON_EMPTY_STRING.optional(),
      intervalFieldId: NON_EMPTY_STRING.optional(),
      easeFieldId: NON_EMPTY_STRING.optional(),
      pageSize: z.number().int().min(1).max(100).optional(),
    }),
    validateRefs: (props, ctx) => {
      const { entityId, entity } = resolveEntity(props.entityId, ctx);
      checkFieldRef(props.promptFieldId, 'promptFieldId', entityId, entity, ctx);
      checkFieldRef(props.answerFieldId, 'answerFieldId', entityId, entity, ctx);
      checkFieldRef(props.dueAtFieldId, 'dueAtFieldId', entityId, entity, ctx);
      checkFieldRef(props.intervalFieldId, 'intervalFieldId', entityId, entity, ctx);
      checkFieldRef(props.easeFieldId, 'easeFieldId', entityId, entity, ctx);
    },
  }),

  'time-tracker': defineBlock({
    type: 'time-tracker',
    category: 'live-data',
    personaAffinity: 'enterprise',
    description: 'Durable start/stop time tracker bound to entity records with server-calculated elapsed duration and auditable corrections.',
    embeddableInDoc: true,
    intentAliases: ['time tracker', 'stopwatch', 'billable hours', 'session timer', 'work log', 'clock in'],
    contrastNotes: 'Use time-tracker for live start/stop duration sessions; use quick-log for instant manual numeric entries.',
    fallbackBehavior: 'Recovers active timer cleanly on reload using server-stored start timestamp.',
    propsSchema: z.strictObject({
      title: z.string().optional(),
      entityId: NON_EMPTY_STRING,
      titleFieldId: NON_EMPTY_STRING.optional(),
      durationFieldId: NON_EMPTY_STRING.optional(),
      statusFieldId: NON_EMPTY_STRING.optional(),
      allowManualCorrection: z.boolean().optional(),
    }),
    validateRefs: (props, ctx) => {
      const { entityId, entity } = resolveEntity(props.entityId, ctx);
      checkFieldRef(props.titleFieldId, 'titleFieldId', entityId, entity, ctx);
      checkFieldRef(props.durationFieldId, 'durationFieldId', entityId, entity, ctx);
      checkFieldRef(props.statusFieldId, 'statusFieldId', entityId, entity, ctx);
    },
  }),

  // ── 4. Escape Hatch ────────────────────────────────────────────────────────
  'custom-widget': defineBlock({
    type: 'custom-widget',
    category: 'escape-hatch',
    personaAffinity: 'universal',
    description: 'Sandboxed Tier-B interactive HTML/JS widget with strict capability & byte limits.',
    embeddableInDoc: true,
    propsSchema: z
      .strictObject({
        widgetId: NON_EMPTY_STRING,
        title: NON_EMPTY_STRING,
        version: z.number().int().positive(),
        html: NON_EMPTY_STRING,
        heightMode: z.enum(['auto', 'fixed']),
        minHeightPx: z.number().int().positive().optional(),
        maxHeightPx: z.number().int().positive().optional(),
        boundEntityIds: z.array(NON_EMPTY_STRING),
        capabilities: z.array(z.enum(['read', 'write', 'request_action'])).min(1),
        themeTokens: z.array(z.string()).optional(),
        previewSummary: z.string().optional(),
      })
      .superRefine((val, refineCtx) => {
        if (
          val.minHeightPx !== undefined &&
          val.maxHeightPx !== undefined &&
          val.maxHeightPx < val.minHeightPx
        ) {
          refineCtx.addIssue({
            code: 'custom',
            path: ['maxHeightPx'],
            message: 'must be >= minHeightPx',
          });
        }
      }),
    validateRefs: (props, ctx) => {
      if (
        typeof props.minHeightPx === 'number' &&
        typeof props.maxHeightPx === 'number' &&
        props.maxHeightPx < props.minHeightPx
      ) {
        ctx.errors.push(`${ctx.blockPath}.props.maxHeightPx: must be >= minHeightPx`);
      }
      if (typeof props.html === 'string') {
        const htmlBytes = new TextEncoder().encode(props.html).length;
        if (htmlBytes > CUSTOM_WIDGET_MAX_HTML_BYTES) {
          ctx.errors.push(
            `${ctx.blockPath}.props.html: exceeds max size (${htmlBytes} > ${CUSTOM_WIDGET_MAX_HTML_BYTES} UTF-8 bytes)`
          );
        }
        for (const pattern of FORBIDDEN_WIDGET_PATTERNS) {
          if (pattern.test(props.html)) {
            ctx.errors.push(
              `${ctx.blockPath}.props.html: contains forbidden network/storage API (${pattern.source})`
            );
          }
        }
      }
      if (Array.isArray(props.boundEntityIds)) {
        props.boundEntityIds.forEach((eid, idx) => {
          if (!(eid in ctx.entities)) {
            ctx.errors.push(
              `${ctx.blockPath}.props.boundEntityIds[${idx}]: unknown entity "${eid}"`
            );
          }
        });
      }
    },
  }),

  // ── 5. Legacy Backward-Compatibility Blocks (excluded from Builder catalog) ─
  'view-tabs': defineBlock({
    type: 'view-tabs',
    category: 'layout',
    personaAffinity: 'universal',
    description: 'Legacy view tabs switcher.',
    embeddableInDoc: false,
    legacy: true,
    propsSchema: z.strictObject({
      activeViewId: z.string().optional(),
      viewIds: z.array(z.string()).optional(),
    }),
  }),

  'remix-banner': defineBlock({
    type: 'remix-banner',
    category: 'prose',
    personaAffinity: 'universal',
    description: 'Legacy remix attribution banner.',
    embeddableInDoc: false,
    legacy: true,
    propsSchema: z.strictObject({
      title: z.string().optional(),
      label: z.string().optional(),
      description: z.string().optional(),
    }),
  }),

  'space-embed': defineBlock({
    type: 'space-embed',
    category: 'live-data',
    personaAffinity: 'enterprise',
    description: 'Legacy Space embed shim.',
    embeddableInDoc: false,
    legacy: true,
    propsSchema: z.strictObject({
      embedId: NON_EMPTY_STRING,
      component: NON_EMPTY_STRING,
      entityId: NON_EMPTY_STRING.optional(),
      queryIds: z.array(NON_EMPTY_STRING).optional(),
      props: z.record(z.string(), z.unknown()).optional(),
    }),
    validateRefs: (props, ctx) => {
      if (props.entityId !== undefined) {
        resolveEntity(props.entityId, ctx);
      }
      if (props.queryIds) {
        props.queryIds.forEach((qid, idx) => {
          checkQueryRef(qid, `queryIds[${idx}]`, ctx);
        });
      }
    },
  }),
} as const;

export type BlockRegistry = typeof blockRegistry;
export type BlockType = keyof BlockRegistry;

export const VALID_BLOCK_TYPES: readonly BlockType[] = Object.keys(blockRegistry) as BlockType[];

type RegistryProps<K extends BlockType> = z.infer<BlockRegistry[K]['propsSchema']>;

export type ContainerBlockType = 'stack' | 'columns' | 'section';

export type SpaceBlockFor<K extends BlockType> =
  K extends ContainerBlockType
    ? {
        id: string;
        schemaVersion: number;
        type: K;
        props: RegistryProps<K>;
        children?: SpaceBlock[];
      }
    : {
        id: string;
        schemaVersion: number;
        type: K;
        props: RegistryProps<K>;
      };

export type SpaceBlock = {
  [K in BlockType]: SpaceBlockFor<K>;
}[BlockType];

export type SpaceBlockProps = SpaceBlock['props'];

export type CustomWidgetBlockSpec = SpaceBlockFor<'custom-widget'>;

// Build recursive discriminated Zod union for runtime validation
const BaseBlockFields = {
  id: NON_EMPTY_STRING,
  schemaVersion: z.number().int().min(1),
};

export const SpaceBlockSchema: z.ZodType<SpaceBlock> = z.lazy(() => {
  const variants = (Object.keys(blockRegistry) as BlockType[]).map((typeKey) => {
    const def = blockRegistry[typeKey];
    if ('isContainer' in def && def.isContainer) {
      return z.strictObject({
        ...BaseBlockFields,
        type: z.literal(typeKey),
        props: def.propsSchema,
        children: z.array(SpaceBlockSchema).optional(),
      });
    }
    return z.strictObject({
      ...BaseBlockFields,
      type: z.literal(typeKey),
      props: def.propsSchema,
    });
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return z.discriminatedUnion('type', variants as any) as z.ZodType<SpaceBlock>;
});

export function validateSpaceBlockTree(
  rawBlock: unknown,
  blockPath: string,
  depth = 1,
  seenBlockIds = new Set<string>(),
  errors: string[] = []
): { valid: boolean; errors: string[] } {
  const initialErrorCount = errors.length;
  if (depth > MAX_BLOCK_TREE_DEPTH) {
    errors.push(`${blockPath}: exceeds maximum layout nesting depth of ${MAX_BLOCK_TREE_DEPTH}`);
    return { valid: false, errors };
  }

  if (typeof rawBlock !== 'object' || rawBlock === null || Array.isArray(rawBlock)) {
    errors.push(`${blockPath}: must be an object`);
    return { valid: false, errors };
  }

  const record = rawBlock as Record<string, unknown>;
  if (isNonEmptyString(record.id)) {
    if (seenBlockIds.has(record.id)) {
      errors.push(`${blockPath}.id: duplicate block id "${record.id}"`);
    } else {
      seenBlockIds.add(record.id);
    }
  }

  const parsed = SpaceBlockSchema.safeParse(rawBlock);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const issuePath =
        issue.path.length > 0
          ? issue.path
              .map((seg) => (typeof seg === 'number' ? `[${seg}]` : `.${String(seg)}`))
              .join('')
          : '';
      errors.push(`${blockPath}${issuePath}: ${issue.message}`);
    }
    return { valid: false, errors };
  }

  if ('children' in parsed.data && Array.isArray(parsed.data.children)) {
    parsed.data.children.forEach((child, idx) => {
      validateSpaceBlockTree(child, `${blockPath}.children[${idx}]`, depth + 1, seenBlockIds, errors);
    });
  }

  return { valid: errors.length === initialErrorCount, errors };
}

function extractSchemaPropSummary(schema: z.ZodTypeAny): {
  required: string[];
  optional: string[];
} {
  const def = (schema as unknown as { def?: { shape?: Record<string, z.ZodTypeAny>; schema?: z.ZodTypeAny } }).def;
  const shape = def?.shape ?? (def?.schema as unknown as { def?: { shape?: Record<string, z.ZodTypeAny> } } | undefined)?.def?.shape;
  if (!shape) return { required: [], optional: [] };
  const required: string[] = [];
  const optional: string[] = [];
  for (const [key, fieldSchema] of Object.entries(shape)) {
    const isOptional =
      typeof (fieldSchema as { isOptional?: () => boolean }).isOptional === 'function' &&
      (fieldSchema as { isOptional: () => boolean }).isOptional();
    if (isOptional) optional.push(key);
    else required.push(key);
  }
  return { required, optional };
}

export interface BlockCatalogEntry {
  type: BlockType;
  category: BlockCategory;
  personaAffinity: PersonaAffinity;
  description: string;
  requiredProps: string[];
  optionalProps: string[];
  embeddableInDoc: boolean;
  isContainer: boolean;
  legacy: boolean;
  intentAliases: readonly string[];
  contrastNotes?: string;
  fallbackBehavior?: string;
}

export function getBuilderBlockCatalogEntries(
  options?: { includeLegacy?: boolean }
): BlockCatalogEntry[] {
  const includeLegacy = Boolean(options?.includeLegacy);
  const entries: BlockCatalogEntry[] = [];
  for (const def of Object.values(blockRegistry)) {
    const isLegacy = Boolean('legacy' in def && def.legacy);
    if (isLegacy && !includeLegacy) continue;
    const { required, optional } = extractSchemaPropSummary(def.propsSchema);
    entries.push({
      type: def.type as BlockType,
      category: def.category,
      personaAffinity: def.personaAffinity,
      description: def.description,
      requiredProps: required,
      optionalProps: optional,
      embeddableInDoc: def.embeddableInDoc,
      isContainer: Boolean('isContainer' in def && def.isContainer),
      legacy: isLegacy,
      intentAliases: 'intentAliases' in def && Array.isArray(def.intentAliases) ? def.intentAliases : [],
      contrastNotes: 'contrastNotes' in def ? def.contrastNotes : undefined,
      fallbackBehavior: 'fallbackBehavior' in def ? def.fallbackBehavior : undefined,
    });
  }
  return entries;
}

const CATEGORY_LABELS: Record<BlockCategory, string> = {
  layout: `Layout Containers (nestable via children[], max depth ${MAX_BLOCK_TREE_DEPTH})`,
  prose: 'Prose & Docs',
  'live-data': 'Live Data & Actions (bind by AppSpec ID only)',
  'escape-hatch': 'Escape Hatch (sandboxed Tier-B widget)',
};

/**
 * Generates the authoritative Builder prompt block catalog directly from `blockRegistry`,
 * exposing schema-derived required vs. optional props, intent aliases, and contrast rules.
 */
export function generateBuilderBlockCatalog(): string {
  const byCategory: Record<BlockCategory, string[]> = {
    layout: [],
    prose: [],
    'live-data': [],
    'escape-hatch': [],
  };

  for (const entry of getBuilderBlockCatalogEntries()) {
    const reqStr = entry.requiredProps.length ? entry.requiredProps.join(', ') : 'none';
    const optStr = entry.optionalProps.length ? entry.optionalProps.join(', ') : 'none';
    const childrenNote = entry.isContainer ? ' [children?: SpaceBlock[]]' : '';
    const embedNote = entry.embeddableInDoc ? ' [embeddableInDoc]' : '';
    const aliasNote = entry.intentAliases.length ? ` | Intents: ${entry.intentAliases.join(', ')}` : '';
    const contrastNote = entry.contrastNotes ? ` | Contrast: ${entry.contrastNotes}` : '';
    byCategory[entry.category].push(
      `  - "${entry.type}": ${entry.description} Required: [${reqStr}]; Optional: [${optStr}]${childrenNote}${embedNote}${aliasNote}${contrastNote}`
    );
  }

  const sections: string[] = [];
  for (const category of ['layout', 'prose', 'live-data', 'escape-hatch'] as const) {
    if (byCategory[category].length === 0) continue;
    sections.push(`${CATEGORY_LABELS[category]}:\n${byCategory[category].join('\n')}`);
  }

  sections.push(
    [
      'Disambiguation Rules (NEVER confuse these pairs):',
      '  - timeline vs dependency-gantt: Use "timeline" for simple milestones/dates; use "dependency-gantt" ONLY when tasks have start/end dates AND predecessor/blocked-by dependencies.',
      '  - calendar (month/week) vs calendar (mode: "agenda"): Use mode "agenda" for chronological appointments, recurring events, and reminders.',
      '  - card-link vs relation field: Use "card-link" to navigate between Cards/Views; use field type "relation" to link records across entities.',
      '  - quick-log vs capture-queue: Use "quick-log" for one-tap personal habit/metric logging; use "capture-queue" for incoming items requiring classification, assignment, deferral, or resolution.',
      '  - image field vs attachments field: Use "image" for a single cover/photo thumbnail; use "attachments" for multiple private documents/PDFs/receipts on a record.',
    ].join('\n')
  );

  return sections.join('\n');
}

export const CORE_ESSENTIAL_BLOCK_TYPES = [
  'stack',
  'columns',
  'table',
  'form',
  'metric-row',
  'living-doc',
] as const;

const BLOCK_INTENT_KEYWORDS: ReadonlyArray<{ type: BlockType; keywords: readonly string[] }> = [
  {
    type: 'chart',
    keywords: [
      'budget',
      'sales',
      'analytics',
      'expense',
      'expenses',
      'spend',
      'revenue',
      'finance',
      'income',
      'profit',
      'chart',
      'graph',
      'report',
      'trend',
      'breakdown',
    ],
  },
  {
    type: 'button-row',
    keywords: [
      'budget',
      'sales',
      'analytics',
      'action',
      'actions',
      'button',
      'buttons',
      'approve',
      'workflow',
      'shortcut',
      'trigger',
    ],
  },
  {
    type: 'quick-log',
    keywords: [
      'habit',
      'habits',
      'daily',
      'water',
      'hydration',
      'sleep',
      'mood',
      'log',
      'checkin',
      'check-in',
      'wellness',
      'workout',
      'meditation',
      'calorie',
      'meal',
    ],
  },
  {
    type: 'streak-badge',
    keywords: [
      'habit',
      'habits',
      'daily',
      'water',
      'streak',
      'consistency',
      'routine',
      'wellness',
      'practice',
      'checkin',
      'check-in',
    ],
  },
  {
    type: 'checklist',
    keywords: [
      'habit',
      'habits',
      'checklist',
      'todo',
      'to-do',
      'task',
      'tasks',
      'sprint',
      'roadmap',
      'packing',
      'grocery',
      'groceries',
      'shopping',
      'steps',
      'onboarding',
      'routine',
    ],
  },
  {
    type: 'progress-bar',
    keywords: [
      'habit',
      'habits',
      'daily',
      'water',
      'goal',
      'goals',
      'budget',
      'target',
      'progress',
      'quota',
      'milestone',
      'savings',
    ],
  },
  {
    type: 'kanban',
    keywords: [
      'task',
      'tasks',
      'sprint',
      'roadmap',
      'kanban',
      'board',
      'pipeline',
      'crm',
      'deal',
      'deals',
      'issue',
      'issues',
      'project',
      'stage',
    ],
  },
  {
    type: 'dependency-gantt',
    keywords: [
      'task',
      'tasks',
      'sprint',
      'roadmap',
      'gantt',
      'dependency',
      'dependencies',
      'predecessor',
      'blocked',
      'milestone',
      'project',
    ],
  },
  {
    type: 'calendar',
    keywords: [
      'schedule',
      'event',
      'events',
      'booking',
      'bookings',
      'appointment',
      'appointments',
      'calendar',
      'agenda',
      'meeting',
      'meetings',
      'reminder',
      'recurring',
      'shift',
    ],
  },
  {
    type: 'timeline',
    keywords: [
      'schedule',
      'event',
      'events',
      'booking',
      'bookings',
      'timeline',
      'itinerary',
      'trip',
      'roadmap',
      'milestone',
      'milestones',
      'launch',
    ],
  },
  {
    type: 'spaced-review',
    keywords: [
      'flashcard',
      'flashcards',
      'study',
      'spaced',
      'review',
      'memorize',
      'anki',
      'quiz',
      'vocab',
      'vocabulary',
      'exam',
      'deck',
      'learn',
    ],
  },
  {
    type: 'time-tracker',
    keywords: [
      'hour',
      'hours',
      'pomodoro',
      'billing',
      'billable',
      'time',
      'timer',
      'stopwatch',
      'session',
      'sessions',
      'timesheet',
      'freelance',
    ],
  },
  {
    type: 'map',
    keywords: [
      'map',
      'coordinates',
      'latitude',
      'longitude',
      'lat/lng',
      'lat lng',
      'gps coordinates',
      'plot coordinates',
      'geocoordinates',
    ],
  },
  {
    type: 'gallery',
    keywords: [
      'location',
      'locations',
      'travel',
      'trip',
      'photo',
      'photos',
      'image',
      'images',
      'gallery',
      'catalog',
      'recipe',
      'recipes',
      'menu',
      'portfolio',
      'wishlist',
    ],
  },
  {
    type: 'capture-queue',
    keywords: [
      'inbox',
      'triage',
      'capture',
      'intake',
      'request',
      'requests',
      'ticket',
      'tickets',
      'support',
      'leads',
      'queue',
      'classify',
    ],
  },
  {
    type: 'poll',
    keywords: ['group', 'vote', 'voting', 'poll', 'survey', 'team', 'consensus', 'decide', 'decision'],
  },
  {
    type: 'filter-bar',
    keywords: ['search', 'filter', 'directory', 'catalog', 'inventory', 'crm', 'browse'],
  },
  {
    type: 'callout',
    keywords: ['guide', 'onboarding', 'summary', 'tip', 'announcement', 'welcome'],
  },
  {
    type: 'rich-text',
    keywords: ['notes', 'prose', 'markdown', 'brief', 'readme'],
  },
  {
    type: 'card-link',
    keywords: ['hub', 'dashboard', 'portal', 'navigate', 'multi-card'],
  },
  {
    type: 'reaction-bar',
    keywords: ['celebrate', 'social', 'kudos', 'team', 'community'],
  },
  {
    type: 'section',
    keywords: ['section', 'collapsible', 'accordion'],
  },
  {
    type: 'divider',
    keywords: ['divider', 'separator'],
  },
  {
    type: 'custom-widget',
    keywords: ['calculator', 'simulator', 'interactive widget', 'custom widget'],
  },
];

/**
 * Selects core essential blocks plus the highest-scoring intent-specific blocks
 * for a natural-language prompt, capped at `maxBlocks` (default 8).
 */
export function selectBlocksForPrompt(prompt: string, maxBlocks = 8): string[] {
  const limit = Math.max(1, Math.floor(maxBlocks));
  const core: string[] = [...CORE_ESSENTIAL_BLOCK_TYPES];
  if (limit <= core.length) {
    return core.slice(0, limit);
  }

  const normalized = (prompt || '').toLowerCase();
  const tokens = new Set(normalized.split(/[^a-z0-9-]+/).filter(Boolean));
  const coreSet = new Set(core);

  const explicitCoordinateRequest =
    /\b(map|lat(itude)?|lon(g|gitude)?|lat\s*\/\s*lng|gps\s*(coordinates?|pins?)|plot\s*coordinates?|geocoordinates?|explicit\s*coordinates?)\b/i.test(
      normalized
    );

  const scored: Array<{ type: string; score: number; order: number }> = [];
  BLOCK_INTENT_KEYWORDS.forEach((entry, idx) => {
    if (coreSet.has(entry.type)) return;
    if (entry.type === 'map' && !explicitCoordinateRequest) return;
    let score = 0;
    for (const kw of entry.keywords) {
      if (kw.includes(' ') || kw.includes('-')) {
        if (normalized.includes(kw)) score += 2;
      } else if (tokens.has(kw)) {
        score += 2;
      } else if (kw.length >= 4 && normalized.includes(kw)) {
        score += 1;
      }
    }
    if (score > 0) {
      scored.push({ type: entry.type, score, order: idx });
    }
  });

  scored.sort((a, b) => b.score - a.score || a.order - b.order);

  const selected = [...core];
  const remaining = limit - selected.length;
  for (const item of scored.slice(0, remaining)) {
    selected.push(item.type);
  }

  if (selected.length < limit) {
    for (const fallback of [
      'chart',
      'kanban',
      'calendar',
      'timeline',
      'gallery',
      'checklist',
      'quick-log',
      'progress-bar',
      'streak-badge',
      'poll',
      'button-row',
      'callout',
      'filter-bar',
    ]) {
      if (selected.length >= limit) break;
      if (!selected.includes(fallback)) {
        selected.push(fallback);
      }
    }
  }

  return selected;
}

const PRUNED_CATALOG_MAX_CHARS = 2400;

/**
 * Generates an ultra-compact L1 block catalog pruned to the prompt's intent
 * (<= 2,400 chars, >70% token savings vs full generateBuilderBlockCatalog()).
 */
export function generatePrunedBlockCatalog(
  prompt: string,
  options?: { maxBlocks?: number }
): string {
  const effectiveMax = options?.maxBlocks ?? 10;
  const selectedTypes = selectBlocksForPrompt(prompt, effectiveMax);
  const entryMap = new Map(getBuilderBlockCatalogEntries().map((e) => [e.type as string, e]));

  const lines: string[] = ['Blocks (bind by entityId/queryId/docId/actionId):'];
  for (const blockType of selectedTypes) {
    const entry = entryMap.get(blockType);
    if (!entry) continue;
    const req = entry.requiredProps.join(',');
    const opt = entry.optionalProps.slice(0, 5).join(',');
    const childTag = entry.isContainer ? '[children]' : '';
    const sig = `- "${entry.type}"${childTag}(${req}${opt ? `; opt:${opt}` : ''})`;
    lines.push(sig);
  }

  const output = lines.join('\n');
  if (output.length <= PRUNED_CATALOG_MAX_CHARS) {
    return output;
  }
  return output.slice(0, PRUNED_CATALOG_MAX_CHARS);
}

const PERSONA_GROUP_LABELS: Record<PersonaAffinity, string> = {
  consumer: 'Consumer-Native',
  enterprise: 'Enterprise-Native',
  universal: 'Universal',
};

/**
 * Generates a static, deterministic compact catalog of all 33 registered blocks
 * grouped by Consumer-Native / Enterprise-Native / Universal for prefix-cached system prompts.
 */
export function generateGroupedCompactBlockCatalog(): string {
  const entries = getBuilderBlockCatalogEntries({ includeLegacy: true });
  const grouped: Record<PersonaAffinity, string[]> = {
    consumer: [],
    enterprise: [],
    universal: [],
  };

  for (const entry of entries) {
    const req = entry.requiredProps.join(',');
    const opt = entry.optionalProps.slice(0, 4).join(',');
    const childTag = entry.isContainer ? '[children]' : '';
    const legacyTag = entry.legacy ? '[legacy]' : '';
    const sig = `- "${entry.type}"${childTag}${legacyTag}(${req}${opt ? `; opt:${opt}` : ''})`;
    grouped[entry.personaAffinity].push(sig);
  }

  return (['consumer', 'enterprise', 'universal'] as const)
    .map((affinity) => `${PERSONA_GROUP_LABELS[affinity]}:\n${grouped[affinity].join('\n')}`)
    .join('\n');
}
