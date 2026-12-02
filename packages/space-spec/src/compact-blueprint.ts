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

const FIELD_TYPES_ENUM = z.enum([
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
]);

const FieldExtraMetaSchema = z.union([
  z.array(z.string()),
  z.string(),
  z.record(z.string(), z.unknown()),
  z.null(),
]);

const RequiredFlagSchema = z.union([z.boolean(), z.number()]);

export const CompactFieldTupleSchema = z.union([
  z.tuple([z.string().min(1), FIELD_TYPES_ENUM]),
  z.tuple([z.string().min(1), FIELD_TYPES_ENUM, RequiredFlagSchema]),
  z.tuple([z.string().min(1), FIELD_TYPES_ENUM, RequiredFlagSchema, FieldExtraMetaSchema]),
]);

export type CompactFieldTuple = z.infer<typeof CompactFieldTupleSchema>;

export type CompactBlockTuple =
  | [string]
  | [string, Record<string, unknown>]
  | [string, Record<string, unknown>, Array<CompactBlockTuple | SpaceBlock>];

export const CompactBlockTupleSchema: z.ZodType<CompactBlockTuple> = z.lazy(() => {
  const childSchema = z.union([CompactBlockTupleSchema, SpaceBlockSchema]);
  return z.union([
    z.tuple([z.string().min(1)]),
    z.tuple([z.string().min(1), z.record(z.string(), z.unknown())]),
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
  fields: z.array(CompactFieldTupleSchema).min(1),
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
  const [, type, requiredFlag, extra] = tuple;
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

function expandBlockInput(
  rawBlock: CompactBlockTuple | SpaceBlock,
  cardIdx: number,
  counter: { value: number },
  entities: Record<string, SpaceEntityDefinition>
): SpaceBlock {
  if (!Array.isArray(rawBlock)) {
    const cloned = structuredClone(rawBlock) as SpaceBlock & { children?: SpaceBlock[] };
    if (!cloned.id || typeof cloned.id !== 'string') {
      counter.value += 1;
      cloned.id = `blk_${cardIdx}_${counter.value}_${sanitizeIdSegment(cloned.type)}`;
    }
    if (!cloned.schemaVersion || typeof cloned.schemaVersion !== 'number') {
      cloned.schemaVersion = 1;
    }
    if ('children' in cloned && Array.isArray(cloned.children)) {
      cloned.children = cloned.children.map((child) =>
        expandBlockInput(child as CompactBlockTuple | SpaceBlock, cardIdx, counter, entities)
      );
    }
    return cloned;
  }

  const [blockType, rawProps, rawChildren] = rawBlock;
  counter.value += 1;
  const propsCopy: Record<string, unknown> = rawProps ? structuredClone(rawProps) : {};

  let blockId = `blk_${cardIdx}_${counter.value}_${sanitizeIdSegment(blockType)}`;
  if (typeof propsCopy.id === 'string' && propsCopy.id.trim().length > 0) {
    blockId = propsCopy.id.trim();
  }
  delete propsCopy.id;
  delete propsCopy.schemaVersion;

  if (
    (blockType === 'table' || blockType === 'form') &&
    propsCopy.fieldIds === undefined &&
    typeof propsCopy.entityId === 'string' &&
    entities[propsCopy.entityId]
  ) {
    const isCreateForm = blockType === 'form' && propsCopy.mode !== 'edit';
    propsCopy.fieldIds = getEntityFormFieldIds(entities[propsCopy.entityId], isCreateForm);
  }

  const expanded: Record<string, unknown> = {
    id: blockId,
    schemaVersion: 1,
    type: blockType as BlockType,
    props: propsCopy,
  };

  if (Array.isArray(rawChildren)) {
    expanded.children = rawChildren.map((child) =>
      expandBlockInput(child as CompactBlockTuple | SpaceBlock, cardIdx, counter, entities)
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

function inferDefaultTheme(promptContext?: string): string {
  const lower = (promptContext || '').toLowerCase();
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

/**
 * Deterministically expands a compact tuple-based LLM blueprint (<650 tokens)
 * into a fully validated SpaceDocumentV3 (version '4.0').
 */
export function expandCompactBlueprint(
  rawBlueprint: unknown,
  promptContext?: string
): SpaceDocumentV3 {
  const bp = CompactBlueprintSchema.parse(rawBlueprint);

  const entities: Record<string, SpaceEntityDefinition> = {};
  for (const [entityId, rawEntity] of Object.entries(bp.entities)) {
    const fields: Record<string, SpaceFieldDefinition> = {};
    for (const tuple of rawEntity.fields) {
      const fieldId = tuple[0];
      fields[fieldId] = expandFieldTuple(fieldId, tuple);
    }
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

  const docs: Record<string, SpaceDocSpec> | undefined = bp.docs
    ? (structuredClone(bp.docs) as Record<string, SpaceDocSpec>)
    : undefined;

  const cards: SpaceCardDefinition[] = bp.cards.map((rawCard, cardIdx) => {
    const counter = { value: 0 };
    const safeCardSlug = sanitizeIdSegment(rawCard.id);

    let views: SpaceCardView[];
    if (Array.isArray(rawCard.views) && rawCard.views.length > 0) {
      views = rawCard.views.map((rawView) => ({
        id: rawView.id,
        label: rawView.label,
        ...(rawView.kind ? { kind: rawView.kind } : {}),
        ...(rawView.entityId ? { entityId: rawView.entityId } : {}),
        ...(rawView.docId ? { docId: rawView.docId } : {}),
        ...(rawView.badgeQueryId ? { badgeQueryId: rawView.badgeQueryId } : {}),
        blocks: Array.isArray(rawView.blocks)
          ? rawView.blocks.map((b) => expandBlockInput(b, cardIdx, counter, entities))
          : [],
      }));
    } else {
      const expandedBlocks = Array.isArray(rawCard.blocks)
        ? rawCard.blocks.map((b) => expandBlockInput(b, cardIdx, counter, entities))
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
      social: { reactionsEnabled: true, celebrateMilestones: true },
      defaultViewId: views[0].id,
      views,
    };
    return card;
  });

  const spaceId =
    bp.spaceId?.trim() || `spc_${toSnakeSlug(bp.name).slice(0, 32)}`;

  const doc: SpaceDocumentV3 = {
    format: 'space-mango-document',
    version: '4.0',
    spaceId,
    name: bp.name,
    ...(bp.subtitle ? { subtitle: bp.subtitle } : {}),
    ...(bp.headline ? { headline: bp.headline } : {}),
    icon: bp.icon?.trim() || inferDefaultIcon(promptContext),
    theme: (bp.theme as string | SpaceThemeConfig | undefined) ?? inferDefaultTheme(promptContext),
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
