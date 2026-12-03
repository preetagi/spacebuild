import {
  applyAppSpecDiff,
  CompactBlueprintSchema,
  CONSUMER_WARM_THEMES,
  ENTERPRISE_CRISP_THEMES,
  expandCompactBlueprint,
  generateGroupedCompactBlockCatalog,
  generatePrunedBlockCatalog,
  inferDefaultTheme,
  MAX_BLOCK_TREE_DEPTH,
  summarizeSpaceOutline,
  VALID_BLOCK_TYPES,
  validateSpaceDocumentV3,
} from '@space-mango/spec';
import { ThinkingLevel } from '@google/genai';
import { selectAppIcon } from '../../resources/app-icon-catalog.js';
import {
  callOpenRouterWithFallback,
  DEFAULT_BUILDER_TIMEOUT_MS,
  resolveV3LlmConfig,
} from './nebula-llm.js';
import { callGeminiTextIfConfigured } from '../nebula-core/contracts.js';
import {
  formatRoutingHintForPrompt,
  resolveSpacePersona,
  routePromptToBlockBundle,
} from './intent-block-router.js';

export { selectAppIcon };

const CONTAINER_BLOCK_TYPES = new Set(['stack', 'columns', 'section']);
const MEMORY_CONTEXT_MAX_CHARS = 800;

const VALID_VERSIONS = new Set(['3.1', '3.5', '3.6', '4.0']);
const VALID_THEMES = new Set([
  'cream',
  'warm-cream',
  'terracotta',
  'sunset',
  'linen',
  'studio',
  'mono',
  'mango',
  'paper',
  'forest',
  'midnight',
  'sage',
  'slate',
  'nordic',
]);
const CONSUMER_TACTILE_BLOCKS = new Set([
  'quick-log',
  'streak-badge',
  'gallery',
  'timeline',
  'checklist',
  'poll',
]);
const VALID_ACCESS_LEVELS = new Set(['none', 'view', 'use', 'shape']);
const VALID_ROW_ACTIONS = new Set(['edit', 'delete', 'open_detail']);
const VALID_WIDGET_CAPS = new Set(['read', 'write', 'request_action']);
const DEFAULT_WIDGET_MAX_BYTES = 98_304;

export const VALID_FIELD_TYPES_V4 = new Set([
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

const NUMERIC_FIELD_TYPES = new Set(['number', 'currency', 'rating', 'progress']);

export const VALID_BLOCK_TYPES_V4 = new Set(VALID_BLOCK_TYPES);

const ENTITY_BOUND_BLOCKS = new Set([
  'table',
  'form',
  'kanban',
  'chart',
  'calendar',
  'gallery',
  'timeline',
  'checklist',
  'quick-log',
  'streak-badge',
  'filter-bar',
  'dependency-gantt',
  'map',
  'capture-queue',
  'spaced-review',
  'time-tracker',
]);

const FORBIDDEN_WIDGET_PATTERNS = [
  /\bfetch\s*\(/i,
  /\bXMLHttpRequest\b/i,
  /\bWebSocket\b/i,
  /\bEventSource\b/i,
  /navigator\s*\.\s*sendBeacon\b/i,
  /window\s*\.\s*open\b/i,
  /document\s*\.\s*cookie\b/i,
  /\blocalStorage\b/i,
  /\bsessionStorage\b/i,
  /\bindexedDB\b/i,
  /\beval\s*\(/i,
  /\bnew\s+Function\b/i,
  /<\s*script[^>]*\bsrc\s*=/i,
  /<\s*link[^>]*\brel\s*=/i,
  /<\s*iframe\b/i,
  /<\s*object\b/i,
  /<\s*embed\b/i,
  /javascript\s*:/i,
];

let externalWidgetValidator = null;
try {
  const widgetMod = await import('./widget-synthesizer.js');
  if (typeof widgetMod?.validateCustomWidgetHtml === 'function') {
    externalWidgetValidator = widgetMod.validateCustomWidgetHtml;
  }
} catch {
  // Fallback inline validator handles isolated Wave-1 builds when widget-synthesizer.js is not present yet
}

function validateCustomWidgetHtml(html, { maxBytes = DEFAULT_WIDGET_MAX_BYTES } = {}) {
  if (typeof externalWidgetValidator === 'function') {
    try {
      const res = externalWidgetValidator(html, { maxBytes });
      if (res && typeof res.valid === 'boolean') return res;
    } catch {
      // Fall through to inline validation
    }
  }
  if (typeof html !== 'string' || !html.trim()) {
    return { valid: false, errors: ['Widget HTML must be a non-empty string.'] };
  }
  const bytes = Buffer.byteLength(html, 'utf8');
  if (bytes > maxBytes) {
    return { valid: false, errors: [`Widget HTML exceeds ${maxBytes} bytes (${bytes} bytes).`] };
  }
  const errors = [];
  for (const pattern of FORBIDDEN_WIDGET_PATTERNS) {
    if (pattern.test(html)) {
      errors.push(`Forbidden pattern detected: ${pattern.source}`);
    }
  }
  return { valid: errors.length === 0, errors };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function deriveTitle(prompt, explicitName) {
  if (explicitName && String(explicitName).trim()) {
    return String(explicitName).trim().slice(0, 64);
  }
  const cleaned = String(prompt || '')
    .replace(/^(please\s+)?(create|build|make|help me|start|set up|design)\s+(me\s+)?(a|an|my|the)?\s*/i, '')
    .replace(/\bwith\b.*$/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();
  if (!cleaned) return 'Untitled Space';
  const rawWords = cleaned.split(/\s+/).slice(0, 6);
  while (rawWords.length > 1 && /^(and|or|with|for|of|to|in|on|the|a|an|my)$/i.test(rawWords[rawWords.length - 1])) {
    rawWords.pop();
  }
  const words = rawWords.join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function deriveShortCardTitle(text, fallback = 'Tracker') {
  const cleaned = String(text || '')
    .replace(/^(please\s+)?(create|build|make|help me|start|set up|design)\s+(a|an|me|my|the)?\s*/i, '')
    .replace(/\b(tracker|schedule|space|app|notes?|guide)\b.*$/i, (m, kw) => kw)
    .split(/\b(?:and|with|plus|for)\b/i)[0]
    .replace(/[.!?]+$/g, '')
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean).slice(0, 3);
  if (!words.length) return fallback;
  const joined = words.join(' ').slice(0, 32);
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

function resolveDefaultThemeForPersona(persona, prompt = '') {
  return inferDefaultTheme(prompt, persona);
}

function filterBlocksForPersona(blocks, persona, { explicitTableOrKpi, reactionsRequested }) {
  if (!Array.isArray(blocks)) return [];
  const hasTactile = blocks.some((b) => CONSUMER_TACTILE_BLOCKS.has(b?.type));
  const next = [];
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue;
    if (persona === 'consumer' && hasTactile && !explicitTableOrKpi) {
      if (block.type === 'metric-row' || block.type === 'table') continue;
    }
    if (persona === 'enterprise' && !reactionsRequested && block.type === 'reaction-bar') {
      continue;
    }
    const props = block.props && typeof block.props === 'object' ? { ...block.props } : {};
    if (block.type === 'table') {
      if (persona === 'consumer') props.density = 'comfortable';
      else if (persona === 'enterprise' && props.density === undefined) props.density = 'compact';
    }
    const copy = { ...block, props };
    if (Array.isArray(block.children)) {
      copy.children = filterBlocksForPersona(block.children, persona, {
        explicitTableOrKpi,
        reactionsRequested,
      });
    }
    next.push(copy);
  }
  return next;
}

export function applyPersonaGuardrails(doc, { persona = null, prompt = '' } = {}) {
  if (!doc || typeof doc !== 'object') return doc;
  const resolvedPersona =
    persona || resolveSpacePersona({ prompt: prompt || doc.name || '' }).persona;
  const lowerPrompt = String(prompt || '').toLowerCase();
  const explicitTableOrKpi = /\b(table|spreadsheet|kpi|metrics?\s*row|dense\s*records?|csv)\b/i.test(
    lowerPrompt
  );
  const reactionsRequested = /\b(reaction|reactions|emoji|kudos|celebrate)\b/i.test(lowerPrompt);

  // Enforce persona default theme when unset or mismatched with opposite persona palette
  const currentTheme = typeof doc.theme === 'string' ? doc.theme : doc.theme?.preset;
  if (resolvedPersona === 'consumer') {
    if (!currentTheme || currentTheme === 'cream' || ENTERPRISE_CRISP_THEMES.includes(currentTheme)) {
      doc.theme = resolveDefaultThemeForPersona('consumer', prompt);
    }
  } else if (resolvedPersona === 'enterprise') {
    if (!currentTheme || currentTheme === 'cream' || CONSUMER_WARM_THEMES.includes(currentTheme)) {
      doc.theme = resolveDefaultThemeForPersona('enterprise', prompt);
    }
  }

  if (Array.isArray(doc.cards)) {
    doc.cards.forEach((card, cardIdx) => {
      if (!card || typeof card !== 'object') return;
      if (resolvedPersona === 'consumer') {
        card.social = { reactionsEnabled: true, celebrateMilestones: true };
      } else if (resolvedPersona === 'enterprise' && !reactionsRequested) {
        card.social = { reactionsEnabled: false, celebrateMilestones: false };
      }

      if (Array.isArray(card.views)) {
        for (const view of card.views) {
          if (!view || !Array.isArray(view.blocks) || view.blocks.length === 0) continue;
          const filtered = filterBlocksForPersona(view.blocks, resolvedPersona, {
            explicitTableOrKpi,
            reactionsRequested,
          });
          if (filtered.length > 0) {
            view.blocks = filtered;
          }
          if (
            resolvedPersona === 'consumer' &&
            cardIdx === 0 &&
            view.id === card.defaultViewId &&
            !view.blocks.some((b) => b.type === 'reaction-bar')
          ) {
            view.blocks.push({
              id: `blk_rxn_${card.id || 'main'}`,
              schemaVersion: 1,
              type: 'reaction-bar',
              props: { title: 'Vibe check', emojis: ['🥭', '🎉', '🔥', '👏'] },
            });
          }
        }
      }
    });
  }

  return doc;
}

function enrichEntityWorkspace({
  eid,
  cardTitle,
  ent,
  queries,
  attachedDocId = null,
  docs = {},
  firstAiTaskId = null,
  persona = 'consumer',
  reactionsRequested = false,
}) {
  const fieldIds = Object.keys(ent.fields || {});
  const entries = Object.entries(ent.fields || {});
  const groupFieldEntry = entries.find(([, f]) => Array.isArray(f.options) && f.options.length > 0) || null;
  const numFieldEntry = entries.find(([, f]) => NUMERIC_FIELD_TYPES.has(f.type)) || null;
  const baseSlug = eid.replace(/^ent_/, '');

  const totalQryId =
    Object.keys(queries).find((qid) => queries[qid]?.entityId === eid && !queries[qid]?.filter && queries[qid]?.aggregate === 'count') ||
    `qry_${baseSlug}_count`;
  if (!queries[totalQryId]) {
    queries[totalQryId] = { entityId: eid, aggregate: 'count' };
  }

  const metricItems = [{ label: 'Total', queryId: totalQryId, variant: 'default' }];

  if (numFieldEntry) {
    const [numFid, numField] = numFieldEntry;
    const sumQryId = `qry_${baseSlug}_${numField.slug || 'sum'}`;
    if (!queries[sumQryId]) {
      queries[sumQryId] = { entityId: eid, fieldId: numFid, aggregate: 'sum' };
    }
    metricItems.push({ label: `Total ${numField.label}`.slice(0, 22), queryId: sumQryId, variant: 'accent' });
  } else if (groupFieldEntry && groupFieldEntry[1].options.length >= 2) {
    const [grpFid, grpField] = groupFieldEntry;
    const midOpt = grpField.options[1];
    const midQryId = `qry_${baseSlug}_active`;
    if (!queries[midQryId]) {
      queries[midQryId] = { entityId: eid, filter: { op: 'eq', fieldId: grpFid, value: midOpt }, aggregate: 'count' };
    }
    metricItems.push({ label: midOpt, queryId: midQryId, variant: 'accent' });
  }

  if (groupFieldEntry && groupFieldEntry[1].options.length >= 1) {
    const [grpFid, grpField] = groupFieldEntry;
    const doneOpt =
      grpField.options.find((o) => /\b(done|completed?|given|paid|closed|approved|booked)\b/i.test(o)) ||
      grpField.options[grpField.options.length - 1];
    const doneQryId = `qry_${baseSlug}_done`;
    if (!queries[doneQryId]) {
      queries[doneQryId] = { entityId: eid, filter: { op: 'eq', fieldId: grpFid, value: doneOpt }, aggregate: 'count' };
    }
    if (!metricItems.some((m) => m.queryId === doneQryId)) {
      metricItems.push({ label: doneOpt, queryId: doneQryId, variant: 'default' });
    }
  }

  const overviewBlocks = [
    {
      id: `blk_metrics_${eid}`,
      schemaVersion: 1,
      type: 'metric-row',
      props: { items: metricItems.slice(0, 3) },
    },
  ];

  if (persona === 'enterprise') {
    overviewBlocks.push({
      id: `blk_filter_${eid}`,
      schemaVersion: 1,
      type: 'filter-bar',
      props: {
        entityId: eid,
        ...(groupFieldEntry ? { statusFieldId: groupFieldEntry[0] } : {}),
        searchable: true,
      },
    });
  }

  if (groupFieldEntry) {
    overviewBlocks.push({
      id: `blk_chart_${eid}`,
      schemaVersion: 1,
      type: 'chart',
      props: {
        chartType: numFieldEntry ? 'bar' : 'donut',
        title: `${cardTitle} Breakdown`,
        entityId: eid,
        xFieldId: groupFieldEntry[0],
        ...(numFieldEntry ? { yFieldId: numFieldEntry[0] } : {}),
      },
    });
  }

  overviewBlocks.push({
    id: `blk_table_${eid}`,
    schemaVersion: 1,
    type: 'table',
    props: {
      title: ent.label,
      entityId: eid,
      fieldIds,
      density: persona === 'enterprise' ? 'compact' : 'comfortable',
      rowActions: ['edit', 'delete', 'open_detail'],
      showAttribution: true,
      searchable: true,
    },
  });

  if (persona !== 'enterprise' || reactionsRequested) {
    overviewBlocks.push({
      id: `blk_rxn_${eid}`,
      schemaVersion: 1,
      type: 'reaction-bar',
      props: { title: 'Team pulse', emojis: ['🥭', '🎉', '🔥', '👏'] },
    });
  }

  const views = [
    {
      id: 'vw_overview',
      label: 'Overview',
      kind: 'overview',
      entityId: eid,
      badgeQueryId: totalQryId,
      openui: `Stack([SectionHero(title='${cardTitle}'), MetricRow(), EntityTable(entity='${eid}')])`,
      blocks: overviewBlocks,
    },
  ];

  if (groupFieldEntry) {
    views.push({
      id: 'vw_board',
      label: 'Board',
      kind: 'overview',
      entityId: eid,
      blocks: [
        {
          id: `blk_kanban_${eid}`,
          schemaVersion: 1,
          type: 'kanban',
          props: {
            title: `${cardTitle} Board`,
            entityId: eid,
            groupFieldId: groupFieldEntry[0],
            labelFieldId: fieldIds[0],
            fieldIds,
          },
        },
      ],
    });
  }

  views.push({
    id: 'vw_add',
    label: 'Add Entry',
    kind: 'log',
    entityId: eid,
    blocks: [
      {
        id: `blk_form_${eid}`,
        schemaVersion: 1,
        type: 'form',
        props: {
          title: `Add to ${cardTitle}`,
          mode: 'create',
          entityId: eid,
          fieldIds,
          submitLabel: 'Save',
          ...(firstAiTaskId ? { aiTaskId: firstAiTaskId } : {}),
        },
      },
    ],
  });

  if (attachedDocId && docs[attachedDocId]) {
    views.push({
      id: 'vw_notes',
      label: 'Notes',
      kind: 'doc',
      docId: attachedDocId,
      openui: `LivingDoc(docId='${attachedDocId}', allowEmbeds=true)`,
      blocks: [],
    });
  }

  return { views, totalQryId };
}

function buildStarterRowsForEntity(eid, ent) {
  const fields = Object.entries(ent?.fields || {});
  if (!fields.length) return [];
  const entityLabel = String(ent?.label || ent?.slug || 'Item')
    .replace(/[_-]+/g, ' ')
    .replace(/\b(items?|entries|records|list|tracker)\b/gi, '')
    .trim();
  const baseName = entityLabel ? entityLabel.slice(0, 24) : 'Item';
  const primarySamples = [`${baseName} #1`, `${baseName} #2`, `${baseName} #3`];
  const now = new Date();
  const nowDt = now.toISOString();
  const dateForIdx = (idx) => {
    const d = new Date(now.getTime() + idx * 86400_000);
    return d.toISOString().slice(0, 10);
  };
  let textColCount = 0;
  return primarySamples.map((primaryLabel, idx) => {
    const row = {};
    let seenPrimaryString = false;
    for (const [fid, f] of fields) {
      const keyHint = `${f.slug || ''} ${f.label || ''}`.toLowerCase();
      if (Array.isArray(f.options) && f.options.length > 0) {
        row[fid] = f.options[idx % f.options.length];
      } else if (f.type === 'currency') {
        row[fid] = [120, 240, 85][idx % 3];
      } else if (f.type === 'rating') {
        const maxR = Number.isFinite(f.maxRating) && f.maxRating > 0 ? f.maxRating : 5;
        row[fid] = Math.min(maxR, 3 + (idx % 3));
      } else if (f.type === 'progress') {
        row[fid] = [30, 65, 100][idx % 3];
      } else if (f.type === 'number') {
        row[fid] = [2, 4, 1][idx % 3];
      } else if (f.type === 'date') {
        row[fid] = dateForIdx(idx);
      } else if (f.type === 'datetime') {
        row[fid] = nowDt;
      } else if (f.type === 'boolean') {
        row[fid] = idx === 2;
      } else if (f.type === 'tags') {
        row[fid] = idx === 0 ? ['Must-do'] : idx === 1 ? ['Planned'] : ['Confirmed'];
      } else if (f.type === 'email') {
        row[fid] = ['alex@example.com', 'sam@example.com', 'jordan@example.com'][idx % 3];
      } else if (f.type === 'url') {
        row[fid] = 'https://example.com';
      } else if (f.type === 'image') {
        continue;
      } else if (f.type === 'textarea' || /note|comment|detail|summary|desc/i.test(keyHint)) {
        row[fid] = [
          'Click any cell to customize or add details',
          'Update status or dates as plans evolve',
          'Confirmed and ready to go',
        ][idx % 3];
      } else if (!seenPrimaryString && (f.required || /title|name|item|place|task|meal|expense|activity|stop/i.test(keyHint))) {
        seenPrimaryString = true;
        row[fid] = primaryLabel;
      } else if (/day|week|phase|stage/i.test(keyHint)) {
        row[fid] = `Day ${idx + 1}`;
      } else if (/date|due|when/i.test(keyHint)) {
        row[fid] = dateForIdx(idx);
      } else if (/amount|cost|price|budget|fee|total/i.test(keyHint)) {
        row[fid] = ['$120', '$240', '$85'][idx % 3];
      } else if (/time|slot|hour|schedule/i.test(keyHint)) {
        row[fid] = ['09:30 AM', '01:30 PM', '06:30 PM'][idx % 3];
      } else if (/area|district|neighborhood|location|city|address|venue|place/i.test(keyHint)) {
        row[fid] = ['Central', 'Historic Quarter', 'Riverside'][idx % 3];
      } else if (/owner|assignee|person|contact|who|member|guest/i.test(keyHint)) {
        row[fid] = ['Alex', 'Sam', 'Jordan'][idx % 3];
      } else if (/category|type|group|kind|section/i.test(keyHint)) {
        row[fid] = ['Highlight', 'Essential', 'Optional'][idx % 3];
      } else if (/priority|level|tier/i.test(keyHint)) {
        row[fid] = ['High', 'Medium', 'Low'][idx % 3];
      } else if (!seenPrimaryString) {
        seenPrimaryString = true;
        row[fid] = primaryLabel;
      } else {
        textColCount += 1;
        row[fid] = ['Core', 'Scheduled', 'Confirmed'][(idx + textColCount) % 3];
      }
    }
    return row;
  });
}

function normalizeSeedRecords(rawSeed, entities) {
  const result = {};
  const entityIds = Object.keys(entities || {});
  if (!entityIds.length) return result;

  if (rawSeed && typeof rawSeed === 'object' && !Array.isArray(rawSeed)) {
    for (const [rawEid, rows] of Object.entries(rawSeed)) {
      const resolvedEid = entities[rawEid]
        ? rawEid
        : entities[`ent_${rawEid}`]
          ? `ent_${rawEid}`
          : entityIds[0];
      const ent = entities[resolvedEid];
      if (!ent || !Array.isArray(rows)) continue;
      const slugToFid = new Map(
        Object.entries(ent.fields || {}).map(([fid, f]) => [String(f.slug || fid).toLowerCase(), fid]),
      );
      const cleanRows = [];
      for (const r of rows.slice(0, 6)) {
        if (!r || typeof r !== 'object') continue;
        const cleanRow = {};
        for (const [k, v] of Object.entries(r)) {
          if (v === undefined || v === null) continue;
          const targetFid = ent.fields[k]
            ? k
            : ent.fields[`fld_${k}`]
              ? `fld_${k}`
              : slugToFid.get(String(k).toLowerCase());
          if (!targetFid) continue;
          const f = ent.fields[targetFid];
          if (NUMERIC_FIELD_TYPES.has(f.type)) {
            const num = Number(v);
            if (Number.isFinite(num)) cleanRow[targetFid] = num;
          } else if (f.type === 'boolean') {
            cleanRow[targetFid] = typeof v === 'string' ? v.toLowerCase() === 'true' : Boolean(v);
          } else if (f.type === 'tags') {
            if (Array.isArray(v)) {
              cleanRow[targetFid] = v.map((x) => String(x).trim()).filter(Boolean);
            } else {
              cleanRow[targetFid] = String(v).split(',').map((x) => x.trim()).filter(Boolean);
            }
          } else {
            cleanRow[targetFid] = String(v);
          }
        }
        if (Object.keys(cleanRow).length > 0) cleanRows.push(cleanRow);
      }
      if (cleanRows.length > 0) {
        result[resolvedEid] = cleanRows;
      }
    }
  }

  const primaryEid = entityIds[0];
  if (!result[primaryEid] || result[primaryEid].length === 0) {
    result[primaryEid] = buildStarterRowsForEntity(primaryEid, entities[primaryEid]);
  }
  return result;
}

function buildNeutralBlankSlate(title, icon = null, theme = null, prompt = '', personaContext = null) {
  const shortTitle = deriveShortCardTitle(title, 'Tracker');
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24) || 'workspace';
  const entId = `ent_${slug}_items`;
  const docId = `doc_${slug}_notes`;
  const cardId = `crd_${slug}_main`;
  const routed = routePromptToBlockBundle(prompt || title, personaContext || {});
  const persona = routed.persona || 'consumer';
  const reactionsRequested = /\b(reaction|reactions|emoji|kudos|celebrate)\b/i.test(prompt || title);
  const explicitTableOrKpi = /\b(table|spreadsheet|kpi|metrics?\s*row|dense\s*records?|csv)\b/i.test(
    prompt || title
  );

  const fields = {
    fld_title: { slug: 'title', type: 'string', label: 'Item', required: true },
    fld_status: { slug: 'status', type: 'string', label: 'Status', options: ['To Do', 'In Progress', 'Done'] },
    fld_target_date: { slug: 'target_date', type: 'date', label: 'Target Date' },
    fld_notes: { slug: 'notes', type: 'textarea', label: 'Notes' },
  };

  if (routed.primaryBlock === 'dependency-gantt') {
    fields.fld_start_date = { slug: 'start_date', type: 'date', label: 'Start Date' };
    fields.fld_end_date = { slug: 'end_date', type: 'date', label: 'End Date' };
    fields.fld_depends_on = { slug: 'depends_on', type: 'tags', label: 'Depends On' };
    fields.fld_milestone = { slug: 'milestone', type: 'boolean', label: 'Milestone' };
  } else if (routed.primaryBlock === 'map') {
    fields.fld_lat = { slug: 'latitude', type: 'number', label: 'Latitude' };
    fields.fld_lng = { slug: 'longitude', type: 'number', label: 'Longitude' };
  } else if (routed.primaryBlock === 'capture-queue') {
    fields.fld_status = { slug: 'status', type: 'string', label: 'Status', options: ['Unclassified', 'Assigned', 'Deferred', 'Resolved'] };
    fields.fld_assignee = { slug: 'assignee', type: 'string', label: 'Assignee' };
    fields.fld_category = { slug: 'category', type: 'string', label: 'Category', options: ['General', 'Urgent', 'Follow-up'] };
  } else if (routed.primaryBlock === 'spaced-review') {
    fields.fld_prompt = { slug: 'prompt', type: 'string', label: 'Prompt', required: true };
    fields.fld_answer = { slug: 'answer', type: 'textarea', label: 'Answer' };
    fields.fld_due_at = { slug: 'due_at', type: 'datetime', label: 'Next Review' };
  } else if (routed.primaryBlock === 'time-tracker') {
    fields.fld_duration_min = { slug: 'duration_min', type: 'number', label: 'Minutes' };
  } else if (routed.primaryBlock === 'calendar' && routed.calendarMode === 'agenda') {
    fields.fld_recurrence = { slug: 'recurrence', type: 'string', label: 'Recurrence', options: ['None', 'Daily', 'Weekly', 'Monthly'] };
  }

  if (routed.fieldExtensions.includes('attachments')) {
    fields.fld_attachments = { slug: 'attachments', type: 'attachments', label: 'Attachments' };
  }
  if (routed.fieldExtensions.includes('relation')) {
    fields.fld_related = { slug: 'related', type: 'string', label: 'Linked Item' };
  }

  // Domain-bespoke fields for rich capability bundles
  if (routed.bundleId === 'travel_itinerary' || routed.bundleId === 'finance_budget' || routed.bundleId === 'event_planning') {
    fields.fld_amount = { slug: 'amount', type: 'currency', label: 'Budget', currencyCode: 'USD' };
    fields.fld_category = {
      slug: 'category',
      type: 'string',
      label: 'Category',
      options:
        routed.bundleId === 'travel_itinerary'
          ? ['Sightseeing', 'Dining', 'Stay', 'Transit']
          : routed.bundleId === 'event_planning'
            ? ['Venue', 'Catering', 'Guests', 'Logistics']
            : ['Essentials', 'Savings', 'Discretionary', 'Recurring'],
    };
  } else if (routed.bundleId === 'wellness_nutrition' || routed.bundleId === 'habit_quick_log') {
    fields.fld_value = { slug: 'value', type: 'number', label: 'Session Target' };
    fields.fld_category = { slug: 'category', type: 'string', label: 'Focus', options: ['Strength', 'Cardio', 'Nutrition', 'Recovery'] };
  } else if (routed.bundleId === 'curation_library' || routed.bundleId === 'visual_catalog') {
    fields.fld_rating = { slug: 'rating', type: 'rating', label: 'Rating', maxRating: 5 };
    fields.fld_tags = { slug: 'tags', type: 'tags', label: 'Tags' };
  } else if (routed.bundleId === 'project_execution' || routed.bundleId === 'pipeline_board') {
    fields.fld_progress = { slug: 'progress', type: 'progress', label: 'Completion' };
    fields.fld_owner = { slug: 'owner', type: 'string', label: 'Owner' };
  }

  const entDef = {
    slug: `${slug}_items`,
    label: `${shortTitle} Items`,
    fields,
  };
  const docs = {
    [docId]: {
      title: `${shortTitle} Playbook`,
      initialMarkdown: `## ${shortTitle} Playbook\n- [ ] Set top priorities for **${shortTitle}**\n- [ ] Customize views or ask Nebula to evolve this Space`,
    },
  };
  const queries = {};
  const { views, totalQryId } = enrichEntityWorkspace({
    eid: entId,
    cardTitle: shortTitle,
    ent: entDef,
    queries,
    attachedDocId: null,
    docs,
    persona,
    reactionsRequested,
  });

  const secondaryCards = [];

  if (routed.primaryBlock === 'dependency-gantt') {
    views.unshift({
      id: 'vw_gantt',
      label: 'Schedule',
      kind: 'overview',
      entityId: entId,
      blocks: [
        {
          id: `blk_gantt_${entId}`,
          schemaVersion: 1,
          type: 'dependency-gantt',
          props: {
            title: `${shortTitle} Dependencies`,
            entityId: entId,
            startDateFieldId: 'fld_start_date',
            endDateFieldId: 'fld_end_date',
            titleFieldId: 'fld_title',
            dependencyFieldId: 'fld_depends_on',
            milestoneFieldId: 'fld_milestone',
            statusFieldId: 'fld_status',
          },
        },
      ],
    });
  } else if (routed.primaryBlock === 'map') {
    views.unshift({
      id: 'vw_map',
      label: 'Map',
      kind: 'overview',
      entityId: entId,
      blocks: [
        {
          id: `blk_map_${entId}`,
          schemaVersion: 1,
          type: 'map',
          props: {
            title: `${shortTitle} Map`,
            entityId: entId,
            latitudeFieldId: 'fld_lat',
            longitudeFieldId: 'fld_lng',
            titleFieldId: 'fld_title',
            statusFieldId: 'fld_status',
            defaultView: 'map',
          },
        },
      ],
    });
  } else if (routed.primaryBlock === 'capture-queue') {
    views.unshift({
      id: 'vw_queue',
      label: 'Queue',
      kind: 'overview',
      entityId: entId,
      blocks: [
        {
          id: `blk_queue_${entId}`,
          schemaVersion: 1,
          type: 'capture-queue',
          props: {
            title: `${shortTitle} Inbox`,
            entityId: entId,
            statusFieldId: 'fld_status',
            assigneeFieldId: 'fld_assignee',
            categoryFieldId: 'fld_category',
            titleFieldId: 'fld_title',
            unclassifiedStatus: 'Unclassified',
            deferredStatus: 'Deferred',
            resolvedStatus: 'Resolved',
          },
        },
      ],
    });
  } else if (routed.primaryBlock === 'spaced-review') {
    views.unshift({
      id: 'vw_review',
      label: 'Review',
      kind: 'overview',
      entityId: entId,
      blocks: [
        {
          id: `blk_review_${entId}`,
          schemaVersion: 1,
          type: 'spaced-review',
          props: {
            title: `${shortTitle} Deck`,
            entityId: entId,
            promptFieldId: 'fld_prompt',
            answerFieldId: 'fld_answer',
            dueAtFieldId: 'fld_due_at',
            pageSize: 20,
          },
        },
      ],
    });
  } else if (routed.primaryBlock === 'time-tracker') {
    views.unshift({
      id: 'vw_timer',
      label: 'Timer',
      kind: 'overview',
      entityId: entId,
      blocks: [
        {
          id: `blk_timer_${entId}`,
          schemaVersion: 1,
          type: 'time-tracker',
          props: {
            title: `${shortTitle} Timer`,
            entityId: entId,
            titleFieldId: 'fld_title',
            durationFieldId: 'fld_duration_min',
            statusFieldId: 'fld_status',
            allowManualCorrection: true,
          },
        },
      ],
    });
  } else if (routed.primaryBlock === 'calendar') {
    views.unshift({
      id: 'vw_calendar',
      label: routed.calendarMode === 'agenda' ? 'Agenda' : 'Calendar',
      kind: 'overview',
      entityId: entId,
      blocks: [
        {
          id: `blk_calendar_${entId}`,
          schemaVersion: 1,
          type: 'calendar',
          props: {
            title: `${shortTitle} Schedule`,
            entityId: entId,
            dateFieldId: 'fld_target_date',
            titleFieldId: 'fld_title',
            statusFieldId: 'fld_status',
            mode: routed.calendarMode || 'month',
            ...(routed.calendarMode === 'agenda' ? { recurrenceFieldId: 'fld_recurrence', reminderEnabled: true } : {}),
          },
        },
      ],
    });
  } else if (routed.bundleId === 'travel_itinerary' || routed.primaryBlock === 'timeline') {
    const sumQry = `qry_${slug}_budget_sum`;
    if (fields.fld_amount) queries[sumQry] = { entityId: entId, fieldId: 'fld_amount', aggregate: 'sum' };
    views.unshift({
      id: 'vw_itinerary',
      label: 'Itinerary',
      kind: 'overview',
      entityId: entId,
      blocks: [
        {
          id: `blk_timeline_${entId}`,
          schemaVersion: 1,
          type: 'timeline',
          props: {
            title: `${shortTitle} Day-by-Day`,
            entityId: entId,
            dateFieldId: 'fld_target_date',
            titleFieldId: 'fld_title',
            statusFieldId: 'fld_status',
          },
        },
      ],
    });
    secondaryCards.push({
      id: `crd_${slug}_prep`,
      title: `${shortTitle} Budget & Packing`,
      icon: 'compass',
      surface: 'elevated',
      schemaVersion: 1,
      permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
      social: { reactionsEnabled: true, celebrateMilestones: true },
      defaultViewId: 'vw_prep',
      views: [
        {
          id: 'vw_prep',
          label: 'Budget & Prep',
          kind: 'overview',
          entityId: entId,
          blocks: [
            ...(fields.fld_amount
              ? [
                  {
                    id: `blk_prog_${entId}`,
                    schemaVersion: 1,
                    type: 'progress-bar',
                    props: { title: 'Trip Budget Used', queryId: sumQry, max: 1500, unit: 'USD' },
                  },
                  {
                    id: `blk_chart_cat_${entId}`,
                    schemaVersion: 1,
                    type: 'chart',
                    props: { chartType: 'bar', title: 'Spend by Category', entityId: entId, xFieldId: 'fld_category', yFieldId: 'fld_amount', aggregate: 'sum' },
                  },
                ]
              : []),
            {
              id: `blk_pack_${entId}`,
              schemaVersion: 1,
              type: 'checklist',
              props: {
                title: 'Essentials Checklist',
                items: [
                  { id: 'chk_1', label: 'Confirm reservations & transit passes', checked: true },
                  { id: 'chk_2', label: 'Pack essentials & chargers', checked: false },
                  { id: 'chk_3', label: 'Save offline map & emergency contacts', checked: false },
                ],
              },
            },
          ],
        },
      ],
    });
  } else if (routed.bundleId === 'finance_budget') {
    const sumQry = `qry_${slug}_spent`;
    queries[sumQry] = { entityId: entId, fieldId: 'fld_amount', aggregate: 'sum' };
    views.unshift({
      id: 'vw_spending',
      label: 'Breakdown',
      kind: 'overview',
      entityId: entId,
      blocks: [
        {
          id: `blk_budget_prog_${entId}`,
          schemaVersion: 1,
          type: 'progress-bar',
          props: { title: 'Monthly Budget Cap', queryId: sumQry, max: 2500, unit: 'USD' },
        },
        {
          id: `blk_spend_chart_${entId}`,
          schemaVersion: 1,
          type: 'chart',
          props: { chartType: 'bar', title: 'Spending by Category', entityId: entId, xFieldId: 'fld_category', yFieldId: 'fld_amount', aggregate: 'sum' },
        },
      ],
    });
    secondaryCards.push({
      id: `crd_${slug}_quicklog`,
      title: 'Quick Expense Log',
      icon: 'wallet',
      surface: 'elevated',
      schemaVersion: 1,
      permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
      social: { reactionsEnabled: true, celebrateMilestones: true },
      defaultViewId: 'vw_quick',
      views: [
        {
          id: 'vw_quick',
          label: '1-Tap Log',
          kind: 'overview',
          entityId: entId,
          blocks: [
            {
              id: `blk_qlog_${entId}`,
              schemaVersion: 1,
              type: 'quick-log',
              props: {
                title: 'Log Expense Instantly',
                entityId: entId,
                fieldIds: ['fld_title', 'fld_amount', 'fld_category'],
                buttonLabel: 'Log Expense',
              },
            },
          ],
        },
      ],
    });
  } else if (routed.bundleId === 'wellness_nutrition' || routed.primaryBlock === 'quick-log') {
    views.unshift({
      id: 'vw_daily',
      label: 'Daily Pulse',
      kind: 'overview',
      entityId: entId,
      blocks: [
        {
          id: `blk_streak_${entId}`,
          schemaVersion: 1,
          type: 'streak-badge',
          props: { title: `${shortTitle} Streak`, entityId: entId, dateFieldId: 'fld_target_date', targetDays: 7 },
        },
        {
          id: `blk_qlog_${entId}`,
          schemaVersion: 1,
          type: 'quick-log',
          props: {
            title: 'One-Tap Check-In',
            entityId: entId,
            fieldIds: ['fld_title', ...(fields.fld_value ? ['fld_value'] : []), ...(fields.fld_category ? ['fld_category'] : [])],
            buttonLabel: 'Log Session',
          },
        },
      ],
    });
    secondaryCards.push({
      id: `crd_${slug}_schedule`,
      title: `${shortTitle} Schedule`,
      icon: 'heart',
      surface: 'elevated',
      schemaVersion: 1,
      permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
      social: { reactionsEnabled: true, celebrateMilestones: true },
      defaultViewId: 'vw_cal',
      views: [
        {
          id: 'vw_cal',
          label: 'Calendar',
          kind: 'overview',
          entityId: entId,
          blocks: [
            {
              id: `blk_cal_${entId}`,
              schemaVersion: 1,
              type: 'calendar',
              props: { title: 'Weekly Plan', entityId: entId, dateFieldId: 'fld_target_date', titleFieldId: 'fld_title', statusFieldId: 'fld_status', mode: 'week' },
            },
          ],
        },
      ],
    });
  } else if (routed.bundleId === 'curation_library' || routed.primaryBlock === 'gallery') {
    views.unshift({
      id: 'vw_gallery',
      label: 'Collection',
      kind: 'overview',
      entityId: entId,
      blocks: [
        {
          id: `blk_filter_${entId}`,
          schemaVersion: 1,
          type: 'filter-bar',
          props: { entityId: entId, statusFieldId: 'fld_status', ...(fields.fld_tags ? { tagFieldId: 'fld_tags' } : {}), searchable: true },
        },
        {
          id: `blk_gal_${entId}`,
          schemaVersion: 1,
          type: 'gallery',
          props: {
            title: `${shortTitle} Gallery`,
            entityId: entId,
            titleFieldId: 'fld_title',
            statusFieldId: 'fld_status',
            ...(fields.fld_rating ? { ratingFieldId: 'fld_rating' } : {}),
            ...(fields.fld_tags ? { tagFieldId: 'fld_tags' } : {}),
          },
        },
      ],
    });
  } else if (routed.bundleId === 'event_planning') {
    views.unshift({
      id: 'vw_runofshow',
      label: 'Run of Show',
      kind: 'overview',
      entityId: entId,
      blocks: [
        {
          id: `blk_evt_tl_${entId}`,
          schemaVersion: 1,
          type: 'timeline',
          props: { title: `${shortTitle} Timeline`, entityId: entId, dateFieldId: 'fld_target_date', titleFieldId: 'fld_title', statusFieldId: 'fld_status' },
        },
        {
          id: `blk_evt_chk_${entId}`,
          schemaVersion: 1,
          type: 'checklist',
          props: {
            title: 'Readiness Checklist',
            items: [
              { id: 'chk_1', label: 'Lock date & venue', checked: true },
              { id: 'chk_2', label: 'Send invites & collect RSVPs', checked: false },
              { id: 'chk_3', label: 'Finalize menu & schedule', checked: false },
            ],
          },
        },
      ],
    });
    secondaryCards.push({
      id: `crd_${slug}_vote`,
      title: 'Group Poll',
      icon: 'sparkles',
      surface: 'elevated',
      schemaVersion: 1,
      permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
      social: { reactionsEnabled: true, celebrateMilestones: true },
      defaultViewId: 'vw_poll',
      views: [
        {
          id: 'vw_poll',
          label: 'Vote',
          kind: 'overview',
          blocks: [
            {
              id: `blk_poll_${entId}`,
              schemaVersion: 1,
              type: 'poll',
              props: { question: `Which option works best for ${shortTitle}?`, options: ['Saturday Evening', 'Sunday Brunch', 'Next Weekend'] },
            },
          ],
        },
      ],
    });
  } else if (routed.bundleId === 'project_execution' || routed.primaryBlock === 'kanban') {
    views.unshift({
      id: 'vw_kanban_main',
      label: 'Board',
      kind: 'board',
      entityId: entId,
      blocks: [
        {
          id: `blk_kan_${entId}`,
          schemaVersion: 1,
          type: 'kanban',
          props: { title: `${shortTitle} Board`, entityId: entId, groupFieldId: 'fld_status', labelFieldId: 'fld_title', fieldIds: Object.keys(fields) },
        },
      ],
    });
  }

  secondaryCards.push({
    id: `crd_${slug}_playbook`,
    kind: 'doc',
    docId,
    title: `${shortTitle} Playbook`,
    icon: 'book',
    surface: 'elevated',
    minimizedTile: { statusText: 'Playbook', accentTone: 'tinted' },
    schemaVersion: 1,
    permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
    social: { reactionsEnabled: true, celebrateMilestones: false },
    defaultViewId: 'vw_doc',
    views: [{ id: 'vw_doc', label: 'Playbook', kind: 'doc', docId, blocks: [] }],
  });

  if (persona === 'consumer' && !explicitTableOrKpi) {
    const hasTactileView = views.some(
      (v) => v.id !== 'vw_overview' && Array.isArray(v.blocks) && v.blocks.some((b) => CONSUMER_TACTILE_BLOCKS.has(b.type))
    );
    if (hasTactileView) {
      const ovIdx = views.findIndex((v) => v.id === 'vw_overview');
      if (ovIdx !== -1) views.splice(ovIdx, 1);
    } else {
      views.unshift({
        id: 'vw_tactile',
        label: 'Overview',
        kind: 'overview',
        entityId: entId,
        blocks: [
          {
            id: `blk_chk_${entId}`,
            schemaVersion: 1,
            type: 'checklist',
            props: {
              title: `${shortTitle} Checklist`,
              items: [
                { id: 'chk_1', label: `Kick off ${shortTitle}`, checked: true },
                { id: 'chk_2', label: 'Add your first items', checked: false },
              ],
            },
          },
          {
            id: `blk_qlog_${entId}`,
            schemaVersion: 1,
            type: 'quick-log',
            props: {
              title: `Quick Log`,
              entityId: entId,
              fieldIds: ['fld_title', ...(fields.fld_status ? ['fld_status'] : [])],
              buttonLabel: 'Add Item',
            },
          },
        ],
      });
      const ovIdx = views.findIndex((v) => v.id === 'vw_overview');
      if (ovIdx !== -1) views.splice(ovIdx, 1);
    }
  }

  const defaultViewId = views[0]?.id || 'vw_overview';
  const resolvedTheme =
    typeof theme === 'string' && VALID_THEMES.has(theme) && theme !== 'cream'
      ? theme
      : resolveDefaultThemeForPersona(persona, prompt || title);

  const doc = {
    format: 'space-mango-document',
    version: '4.0',
    name: title,
    subtitle: 'Living Agentic Space',
    headline: 'Your personalized workspace',
    icon: icon || selectAppIcon(title),
    theme: resolvedTheme,
    remixable: true,
    outcomes: [`Organize and track ${shortTitle}`, 'Capture living documentation and checklists'],
    entities: { [entId]: entDef },
    docs,
    actions: {
      act_add_item: { kind: 'record.create', entityId: entId, label: 'Add item' },
    },
    queries,
    approvalRules: [],
    aiTasks: {},
    cards: [
      {
        id: cardId,
        title: shortTitle,
        icon: icon || selectAppIcon(title),
        surface: 'elevated',
        minimizedTile: {
          statusText: 'Ready',
          statusQueryId: totalQryId,
          accentTone: 'tinted',
        },
        schemaVersion: 1,
        permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        social:
          persona === 'enterprise' && !reactionsRequested
            ? { reactionsEnabled: false, celebrateMilestones: false }
            : { reactionsEnabled: true, celebrateMilestones: true },
        defaultViewId,
        views,
      },
      ...secondaryCards,
    ],
    seedRecords: {
      [entId]: buildStarterRowsForEntity(entId, entDef),
    },
  };

  return applyPersonaGuardrails(doc, { persona, prompt: prompt || title });
}

function extractJsonFromModelText(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
      } catch {
        // fall through
      }
    }
    const firstBracket = candidate.indexOf('[');
    const lastBracket = candidate.lastIndexOf(']');
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      try {
        return JSON.parse(candidate.slice(firstBracket, lastBracket + 1));
      } catch {
        // fall through
      }
    }
    return null;
  }
}

function normalizeFieldType(rawType) {
  const t = String(rawType || 'string').toLowerCase().trim();
  if (VALID_FIELD_TYPES_V4.has(t)) return t;
  if (t === 'text' || t === 'select' || t === 'enum') return 'string';
  if (t === 'longtext' || t === 'long_text' || t === 'multiline' || t === 'markdown' || t === 'rich_text') return 'textarea';
  if (t === 'int' || t === 'integer' || t === 'float' || t === 'decimal') return 'number';
  if (t === 'money' || t === 'price' || t === 'cost') return 'currency';
  if (t === 'stars' || t === 'score') return 'rating';
  if (t === 'percent' || t === 'percentage' || t === 'slider') return 'progress';
  if (t === 'bool' || t === 'checkbox' || t === 'toggle') return 'boolean';
  if (t === 'timestamp' || t === 'date_time') return 'datetime';
  if (t === 'link' || t === 'website' || t === 'href') return 'url';
  if (t === 'tag' || t === 'labels' || t === 'chips' || t === 'multi_select' || t === 'multiselect') return 'tags';
  if (t === 'photo' || t === 'avatar' || t === 'thumbnail') return 'image';
  return 'string';
}

const SEMANTIC_FALLBACK_SLUGS = ['title', 'category', 'status', 'target_date', 'amount', 'notes'];

function humanizeFieldLabel(slug, idx = 0) {
  const clean = String(slug || '').replace(/^fld_/, '').trim();
  if (!clean || /^field_\d+$/i.test(clean)) {
    const fallbackSlug = SEMANTIC_FALLBACK_SLUGS[idx] || `detail_${idx + 1}`;
    return fallbackSlug
      .split('_')
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
      .join(' ');
  }
  return clean
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function normalizeFieldDefinition(rawField, slug, idx = 0) {
  const type = normalizeFieldType(rawField.type);
  const rawLabel = String(rawField.label || rawField.name || '').trim();
  const label =
    rawLabel && !/^field_\d+$/i.test(rawLabel)
      ? rawLabel
      : humanizeFieldLabel(slug, idx);
  const def = {
    slug,
    type,
    label,
  };
  if (rawField.required) def.required = true;
  if (Array.isArray(rawField.options) && rawField.options.length > 0) {
    def.options = rawField.options.map(String);
  }
  if (typeof rawField.minimum === 'number' && Number.isFinite(rawField.minimum)) {
    def.minimum = rawField.minimum;
  }
  if (typeof rawField.maximum === 'number' && Number.isFinite(rawField.maximum)) {
    def.maximum = rawField.maximum;
  }
  if (rawField.defaultValue !== undefined) {
    def.defaultValue = rawField.defaultValue;
  }
  if (isNonEmptyString(rawField.description)) {
    def.description = rawField.description.trim();
  }
  if (isNonEmptyString(rawField.currencyCode)) {
    def.currencyCode = rawField.currencyCode.trim().toUpperCase();
  }
  if (Number.isFinite(Number(rawField.maxRating)) && Number(rawField.maxRating) > 0) {
    def.maxRating = Math.round(Number(rawField.maxRating));
  }
  if (Number.isFinite(Number(rawField.step)) && Number(rawField.step) > 0) {
    def.step = Number(rawField.step);
  }
  if (isNonEmptyString(rawField.placeholder)) {
    def.placeholder = rawField.placeholder.trim();
  }
  return def;
}

function normalizeFieldsMap(rawFields) {
  const out = {};
  if (Array.isArray(rawFields)) {
    rawFields.forEach((rawItem, idx) => {
      let f;
      if (Array.isArray(rawItem)) {
        const [tupleId, tupleType, third, fourth] = rawItem;
        const isReqBool = typeof third === 'boolean' || typeof third === 'number';
        const extra = isReqBool ? fourth : third;
        f = {
          id: String(tupleId || ''),
          slug: String(tupleId || '').replace(/^fld_/, ''),
          type: tupleType || 'string',
          ...(isReqBool ? { required: Boolean(third) } : {}),
          ...(Array.isArray(extra) ? { options: extra.map(String) } : {}),
          ...(typeof extra === 'string' && /^[A-Z]{3}$/.test(extra.trim()) ? { currencyCode: extra.trim() } : {}),
          ...(extra && typeof extra === 'object' && !Array.isArray(extra) ? extra : {}),
        };
      } else if (typeof rawItem === 'string') {
        f = { label: rawItem, type: 'string' };
      } else {
        f = rawItem;
      }
      if (!f || typeof f !== 'object') return;
      const rawKey = f.slug || f.name || f.label || (f.id ? String(f.id).replace(/^fld_/, '') : '');
      let slug = String(rawKey || SEMANTIC_FALLBACK_SLUGS[idx] || `detail_${idx + 1}`)
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, '');
      if (!slug || /^field_\d+$/.test(slug)) {
        slug = SEMANTIC_FALLBACK_SLUGS[idx] || `detail_${idx + 1}`;
      }
      const fid =
        f.id && String(f.id).startsWith('fld_') && !/^fld_field_\d+$/.test(String(f.id))
          ? String(f.id)
          : `fld_${slug}`;
      out[fid] = normalizeFieldDefinition(f, slug, idx);
    });
  } else if (rawFields && typeof rawFields === 'object') {
    let idx = 0;
    for (const [k, v] of Object.entries(rawFields)) {
      if (!v || typeof v !== 'object') continue;
      const rawKey = v.slug || v.name || v.label || k.replace(/^fld_/, '');
      let slug = String(rawKey || SEMANTIC_FALLBACK_SLUGS[idx] || `detail_${idx + 1}`)
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, '');
      if (!slug || /^field_\d+$/.test(slug)) {
        slug = SEMANTIC_FALLBACK_SLUGS[idx] || `detail_${idx + 1}`;
      }
      const fid = k.startsWith('fld_') && !/^fld_field_\d+$/.test(k) ? k : `fld_${slug}`;
      out[fid] = normalizeFieldDefinition(v, slug, idx);
      idx += 1;
    }
  }
  if (Object.keys(out).length === 0) {
    out.fld_title = { slug: 'title', type: 'string', label: 'Name', required: true };
    out.fld_status = { slug: 'status', type: 'string', label: 'Status', options: ['Planned', 'Done'] };
    out.fld_notes = { slug: 'notes', type: 'string', label: 'Notes' };
  }
  return out;
}

function resolveEntityId(rawEntityId, entities) {
  if (!isNonEmptyString(rawEntityId)) return null;
  const trimmed = rawEntityId.trim();
  if (entities[trimmed]) return trimmed;
  if (entities[`ent_${trimmed}`]) return `ent_${trimmed}`;
  const lower = trimmed.toLowerCase();
  for (const [eid, ent] of Object.entries(entities)) {
    if (String(ent.slug || '').toLowerCase() === lower || String(ent.label || '').toLowerCase() === lower) {
      return eid;
    }
  }
  return null;
}

function resolveFieldId(rawFieldId, entity) {
  if (!isNonEmptyString(rawFieldId) || !entity?.fields) return null;
  const trimmed = rawFieldId.trim();
  if (entity.fields[trimmed]) return trimmed;
  if (entity.fields[`fld_${trimmed}`]) return `fld_${trimmed}`;
  const lower = trimmed.toLowerCase();
  for (const [fid, f] of Object.entries(entity.fields)) {
    if (String(f.slug || '').toLowerCase() === lower || String(f.label || '').toLowerCase() === lower) {
      return fid;
    }
  }
  return null;
}

function resolveDocId(rawDocId, docs) {
  if (!isNonEmptyString(rawDocId) || !docs) return null;
  const trimmed = rawDocId.trim();
  if (docs[trimmed]) return trimmed;
  if (docs[`doc_${trimmed}`]) return `doc_${trimmed}`;
  return null;
}

function normalizeBlockType(rawType) {
  const t = String(rawType || '').toLowerCase().trim();
  if (VALID_BLOCK_TYPES_V4.has(t)) return t;
  if (t === 'metrics' || t === 'kpi' || t === 'kpis') return 'metric-row';
  if (t === 'grid' || t === 'entity-table') return 'table';
  if (t === 'board' || t === 'kanban-board') return 'kanban';
  if (t === 'entity-form' || t === 'quick-add') return 'form';
  if (t === 'reactions' || t === 'cheers') return 'reaction-bar';
  if (t === 'markdown' || t === 'text') return 'rich-text';
  if (t === 'progress') return 'progress-bar';
  if (t === 'streak') return 'streak-badge';
  if (t === 'filters' || t === 'filter') return 'filter-bar';
  return null;
}

function normalizePermissions(rawPermissions) {
  const base = { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' };
  if (!isPlainObject(rawPermissions)) return base;
  for (const role of ['owner', 'editor', 'member', 'viewer']) {
    const val = rawPermissions[role];
    if (VALID_ACCESS_LEVELS.has(val)) {
      base[role] = val;
    }
  }
  return base;
}

function walkBlockList(blocks, fn) {
  if (!Array.isArray(blocks)) return;
  for (const blk of blocks) {
    if (!blk || typeof blk !== 'object') continue;
    fn(blk);
    if (Array.isArray(blk.children)) {
      walkBlockList(blk.children, fn);
    }
  }
}

export function normalizeSingleBlock(rawBlock, {
  viewId,
  bIdx,
  usedBlockIds,
  viewEntityId,
  cardPrimaryEntityId,
  entities,
  queries,
  primaryQueryByEntity,
  docs = {},
  aiTasks = {},
  depth = 1,
}) {
  if (depth > MAX_BLOCK_TREE_DEPTH) return null;
  let blockObj = rawBlock;
  if (Array.isArray(rawBlock)) {
    const [tupleType, secondArg, thirdArg] = rawBlock;
    const secondIsChildren = Array.isArray(secondArg);
    const baseProps = !secondIsChildren && isPlainObject(secondArg) ? { ...secondArg } : {};
    const propChildren = Array.isArray(baseProps.children) ? baseProps.children : null;
    delete baseProps.children;
    const resolvedChildren = Array.isArray(thirdArg)
      ? thirdArg
      : secondIsChildren
        ? secondArg
        : propChildren;
    blockObj = {
      type: tupleType,
      props: baseProps,
      ...(Array.isArray(resolvedChildren) ? { children: resolvedChildren } : {}),
    };
  } else if (isPlainObject(rawBlock) && isPlainObject(rawBlock.props) && Array.isArray(rawBlock.props.children) && !Array.isArray(rawBlock.children)) {
    const nextProps = { ...rawBlock.props };
    const propChildren = nextProps.children;
    delete nextProps.children;
    blockObj = { ...rawBlock, props: nextProps, children: propChildren };
  }
  if (!isPlainObject(blockObj)) return null;
  const type = normalizeBlockType(blockObj.type);
  if (!type) return null;

  let blockId = isNonEmptyString(blockObj.id) ? blockObj.id.trim() : `blk_${viewId}_${bIdx + 1}`;
  if (usedBlockIds.has(blockId)) {
    blockId = `${blockId}_${bIdx + 1}`;
  }
  usedBlockIds.add(blockId);

  const schemaVersion =
    Number.isInteger(blockObj.schemaVersion) && blockObj.schemaVersion >= 1 ? blockObj.schemaVersion : 1;

  const props = isPlainObject(blockObj.props) ? { ...blockObj.props } : {};
  if ('condition' in props && typeof props.condition === 'string') {
    delete props.condition;
  }
  if (type === 'checklist' && props.doneFieldId && !props.fieldId) {
    props.fieldId = props.doneFieldId;
    delete props.doneFieldId;
  }
  if (type === 'kanban' && props.groupBy && !props.groupFieldId) {
    props.groupFieldId = props.groupBy;
    delete props.groupBy;
  }
  if (type === 'chart' && props.groupBy && !props.xFieldId) {
    props.xFieldId = props.groupBy;
    delete props.groupBy;
  }
  if (type === 'rich-text' && typeof props.text === 'string' && !props.content) {
    props.content = props.text;
    delete props.text;
  }
  if (type === 'callout' && typeof props.text === 'string' && !props.body && !props.content) {
    props.body = props.text;
    delete props.text;
  }

  // Repair living-doc docId if provided (auto-create doc if missing)
  if (type === 'living-doc') {
    const resolvedDoc =
      resolveDocId(props.docId, docs) ||
      (isNonEmptyString(props.docId) ? props.docId.trim() : null) ||
      Object.keys(docs || {})[0] ||
      'doc_notes';
    props.docId = resolvedDoc;
    if (!docs[resolvedDoc]) {
      docs[resolvedDoc] = {
        title: isNonEmptyString(props.title) ? props.title.trim() : 'Notes',
        initialMarkdown: `## ${isNonEmptyString(props.title) ? props.title.trim() : 'Notes'}\n- [ ] Capture key notes`,
      };
    }
  }
  if (type === 'living-doc') {
    const resolvedDoc = resolveDocId(props.docId, docs) || Object.keys(docs || {})[0] || null;
    if (resolvedDoc) {
      props.docId = resolvedDoc;
    }
  }

  // Resolve entityId on block props or inherit from view/card
  let resolvedEntityId = null;
  if (props.entityId !== undefined) {
    resolvedEntityId = resolveEntityId(props.entityId, entities);
    if (!resolvedEntityId) {
      resolvedEntityId = viewEntityId || cardPrimaryEntityId;
    }
    if (resolvedEntityId) {
      props.entityId = resolvedEntityId;
    } else {
      delete props.entityId;
    }
  } else if (ENTITY_BOUND_BLOCKS.has(type)) {
    resolvedEntityId = viewEntityId || cardPrimaryEntityId;
    if (resolvedEntityId) {
      props.entityId = resolvedEntityId;
    }
  }

  const targetEnt = (resolvedEntityId || viewEntityId)
    ? entities[resolvedEntityId || viewEntityId]
    : entities[cardPrimaryEntityId];
  const fallbackEntityId = resolvedEntityId || viewEntityId || cardPrimaryEntityId;

  // Repair fieldIds array
  if (props.fieldIds !== undefined) {
    if (Array.isArray(props.fieldIds) && targetEnt) {
      const repairedFields = props.fieldIds
        .map((fid) => resolveFieldId(fid, targetEnt))
        .filter(Boolean);
      props.fieldIds = repairedFields.length > 0 ? repairedFields : Object.keys(targetEnt.fields);
    } else if (targetEnt) {
      props.fieldIds = Object.keys(targetEnt.fields);
    } else {
      delete props.fieldIds;
    }
  } else if ((type === 'table' || type === 'form') && targetEnt) {
    props.fieldIds = Object.keys(targetEnt.fields);
  }

  // Repair single field references strictly checked by validateSpaceDocumentV3
  for (const fieldProp of [
    'fieldId',
    'xFieldId',
    'groupByFieldId',
    'groupFieldId',
    'labelFieldId',
    'dateFieldId',
    'startDateFieldId',
    'endDateFieldId',
    'startFieldId',
    'endFieldId',
    'imageFieldId',
    'ratingFieldId',
    'tagFieldId',
    'tagsFieldId',
    'statusFieldId',
    'titleFieldId',
  ]) {
    if (props[fieldProp] !== undefined) {
      const resolvedFid = resolveFieldId(props[fieldProp], targetEnt);
      if (resolvedFid) {
        props[fieldProp] = resolvedFid;
      } else {
        delete props[fieldProp];
      }
    }
  }

  // Special check for yFieldId: omit invalid or non-numeric yFieldId cleanly
  if (props.yFieldId !== undefined) {
    const resolvedYFid = resolveFieldId(props.yFieldId, targetEnt);
    const yFieldDef = resolvedYFid ? targetEnt?.fields?.[resolvedYFid] : null;
    if (resolvedYFid && yFieldDef && NUMERIC_FIELD_TYPES.has(yFieldDef.type)) {
      props.yFieldId = resolvedYFid;
    } else {
      delete props.yFieldId;
    }
  }

  // Chart repair: ensure chartType and xFieldId exist when targetEnt is present
  if (type === 'chart') {
    if (!['bar', 'line', 'area', 'donut'].includes(String(props.chartType))) {
      props.chartType = 'bar';
    }
    if (targetEnt && !props.xFieldId) {
      const fieldEntries = Object.entries(targetEnt.fields || {});
      const bestX =
        fieldEntries.find(([, f]) => Array.isArray(f.options) && f.options.length > 0) ||
        fieldEntries.find(([, f]) => f.type === 'date' || f.type === 'datetime') ||
        fieldEntries[0];
      if (bestX) {
        props.xFieldId = bestX[0];
      }
    }
  }

  // Checklist repair: ensure items array exists
  if (type === 'checklist') {
    if (Array.isArray(props.items)) {
      props.items = props.items.map((it, idx) =>
        typeof it === 'string'
          ? { id: `chk_${idx + 1}`, label: it, checked: false }
          : isPlainObject(it)
            ? { id: String(it.id || `chk_${idx + 1}`), label: String(it.label || it.text || `Item ${idx + 1}`), checked: Boolean(it.checked) }
            : { id: `chk_${idx + 1}`, label: `Item ${idx + 1}`, checked: false }
      );
    } else {
      props.items = [];
    }
  }

  // Poll & rich-text defaults
  if (type === 'poll') {
    if (!isNonEmptyString(props.question)) props.question = String(props.title || 'Quick Poll');
    if (!Array.isArray(props.options) || props.options.length < 2) props.options = ['Option A', 'Option B'];
  }
  if (type === 'rich-text' && typeof props.content !== 'string') {
    props.content = String(props.title || '');
  }

  // Kanban repair: ensure groupFieldId exists when targetEnt is present
  if (type === 'kanban' && targetEnt && !props.groupFieldId) {
    const fieldEntries = Object.entries(targetEnt.fields || {});
    const grp = fieldEntries.find(([, f]) => Array.isArray(f.options) && f.options.length > 0) || fieldEntries[0];
    if (grp) props.groupFieldId = grp[0];
    if (!props.labelFieldId && fieldEntries[0]) props.labelFieldId = fieldEntries[0][0];
  }

  // Repair queryId, targetQueryId, and queryIds
  if (props.queryId !== undefined) {
    if (!isNonEmptyString(props.queryId) || !queries[props.queryId]) {
      const fallbackQ = fallbackEntityId ? primaryQueryByEntity[fallbackEntityId] : null;
      if (fallbackQ) {
        props.queryId = fallbackQ;
      } else {
        delete props.queryId;
      }
    }
  } else if (type === 'progress-bar' && fallbackEntityId && primaryQueryByEntity[fallbackEntityId]) {
    props.queryId = primaryQueryByEntity[fallbackEntityId];
  }

  if (props.targetQueryId !== undefined && (!isNonEmptyString(props.targetQueryId) || !queries[props.targetQueryId])) {
    delete props.targetQueryId;
  }

  if (props.queryIds !== undefined) {
    if (Array.isArray(props.queryIds)) {
      props.queryIds = props.queryIds.filter((qid) => isNonEmptyString(qid) && Boolean(queries[qid]));
    } else {
      delete props.queryIds;
    }
  }

  // Repair metric-row items[] queryIds
  if (Array.isArray(props.items)) {
    props.items = props.items
      .filter((item) => isPlainObject(item))
      .map((item) => {
        const nextItem = { ...item };
        if (nextItem.queryId !== undefined) {
          if (!isNonEmptyString(nextItem.queryId) || !queries[nextItem.queryId]) {
            const fallbackQ = fallbackEntityId ? primaryQueryByEntity[fallbackEntityId] : null;
            if (fallbackQ) {
              nextItem.queryId = fallbackQ;
            } else {
              delete nextItem.queryId;
            }
          }
        }
        return nextItem;
      });
  }

  // Repair aiTaskId
  if (props.aiTaskId !== undefined && (!isNonEmptyString(props.aiTaskId) || !aiTasks[props.aiTaskId])) {
    delete props.aiTaskId;
  }

  // Normalize table rowActions
  if (type === 'table') {
    if (Array.isArray(props.rowActions)) {
      const filteredActions = props.rowActions.filter((a) => VALID_ROW_ACTIONS.has(a));
      props.rowActions = filteredActions.length > 0 ? filteredActions : ['edit', 'delete', 'open_detail'];
    } else {
      props.rowActions = ['edit', 'delete', 'open_detail'];
    }
  }

  // Validate Tier-B custom-widget security & metadata
  if (type === 'custom-widget') {
    const htmlCheck = validateCustomWidgetHtml(props.html);
    if (!htmlCheck.valid) {
      return null;
    }
    props.widgetId = isNonEmptyString(props.widgetId) ? props.widgetId.trim() : `wgt_${blockId}`;
    props.title = isNonEmptyString(props.title) ? props.title.trim() : 'Interactive View';
    props.version = Number.isInteger(props.version) && props.version >= 1 ? props.version : 1;
    props.heightMode = props.heightMode === 'fixed' ? 'fixed' : 'auto';
    const rawBound = Array.isArray(props.boundEntityIds) ? props.boundEntityIds : [];
    const validBound = rawBound.map((eid) => resolveEntityId(eid, entities)).filter(Boolean);
    props.boundEntityIds = validBound.length > 0 ? [...new Set(validBound)] : (fallbackEntityId ? [fallbackEntityId] : []);
    const rawCaps = Array.isArray(props.capabilities) ? props.capabilities : [];
    const validCaps = rawCaps.filter((c) => VALID_WIDGET_CAPS.has(c));
    props.capabilities = validCaps.length > 0 ? [...new Set(validCaps)] : ['read'];
  }

  if (CONTAINER_BLOCK_TYPES.has(type)) {
    let normalizedChildren = [];
    if (Array.isArray(blockObj.children) && depth < MAX_BLOCK_TREE_DEPTH) {
      normalizedChildren = blockObj.children
        .map((child, childIdx) =>
          normalizeSingleBlock(child, {
            viewId,
            bIdx: `${bIdx}_${childIdx}`,
            usedBlockIds,
            viewEntityId,
            cardPrimaryEntityId,
            entities,
            queries,
            primaryQueryByEntity,
            docs,
            aiTasks,
            depth: depth + 1,
          })
        )
        .filter(Boolean);
    }
    if (normalizedChildren.length === 0 && depth === 1) {
      return null;
    }
    return {
      id: blockId,
      schemaVersion,
      type,
      props,
      ...(normalizedChildren.length > 0 || Array.isArray(blockObj.children) ? { children: normalizedChildren } : {}),
    };
  }

  return {
    id: blockId,
    schemaVersion,
    type,
    props,
  };
}

function normalizeCardViews(rawViews, {
  cardId,
  cardPrimaryEntityId,
  entities,
  queries,
  primaryQueryByEntity,
  docs,
  aiTasks,
}) {
  if (!Array.isArray(rawViews) || rawViews.length === 0) {
    return { views: [], validBlockCount: 0 };
  }

  const usedViewIds = new Set();
  const normalizedViews = [];
  let validBlockCount = 0;

  rawViews.forEach((rv, vIdx) => {
    if (!isPlainObject(rv)) return;

    let viewId = isNonEmptyString(rv.id) ? rv.id.trim() : `vw_${cardId}_${vIdx + 1}`;
    if (usedViewIds.has(viewId)) {
      viewId = `${viewId}_${vIdx + 1}`;
    }
    usedViewIds.add(viewId);

    const viewDocId = resolveDocId(rv.docId, docs);
    const viewEntityId = resolveEntityId(rv.entityId, entities) || (viewDocId ? null : cardPrimaryEntityId);
    const label = isNonEmptyString(rv.label) ? rv.label.trim() : (viewDocId ? 'Notes' : `View ${vIdx + 1}`);
    const kind = isNonEmptyString(rv.kind) ? rv.kind.trim() : (viewDocId ? 'doc' : 'overview');

    const usedBlockIds = new Set();
    const rawBlocks = Array.isArray(rv.blocks) ? rv.blocks : [];
    const normalizedBlocks = [];
    rawBlocks.forEach((rb, bIdx) => {
      const blk = normalizeSingleBlock(rb, {
        viewId,
        bIdx,
        usedBlockIds,
        viewEntityId,
        cardPrimaryEntityId,
        entities,
        queries,
        primaryQueryByEntity,
        docs,
        aiTasks,
        depth: 1,
      });
      if (blk) {
        normalizedBlocks.push(blk);
      }
    });

    validBlockCount += normalizedBlocks.length;

    const viewObj = {
      id: viewId,
      label,
      kind,
      ...(viewEntityId ? { entityId: viewEntityId } : {}),
      ...(viewDocId ? { docId: viewDocId } : {}),
      ...(isNonEmptyString(rv.badgeQueryId) && queries[rv.badgeQueryId.trim()] ? { badgeQueryId: rv.badgeQueryId.trim() } : {}),
      ...(isNonEmptyString(rv.openui) ? { openui: rv.openui.trim() } : {}),
      blocks: normalizedBlocks,
    };

    normalizedViews.push(viewObj);
  });

  // Repair detailViewId references within this card (including nested blocks)
  const finalViewIdSet = new Set(normalizedViews.map((v) => v.id));
  for (const v of normalizedViews) {
    walkBlockList(v.blocks, (blk) => {
      if (blk.props?.detailViewId && !finalViewIdSet.has(blk.props.detailViewId)) {
        delete blk.props.detailViewId;
      }
    });
  }

  return { views: normalizedViews, validBlockCount };
}

function normalizeThemeValue(rawTheme, overrideTheme) {
  if (typeof overrideTheme === 'string' && VALID_THEMES.has(overrideTheme)) {
    return overrideTheme;
  }
  if (typeof rawTheme === 'string' && VALID_THEMES.has(rawTheme)) {
    return rawTheme;
  }
  if (isPlainObject(rawTheme)) {
    const preset = isNonEmptyString(rawTheme.preset) ? rawTheme.preset.trim() : 'cream';
    return {
      ...rawTheme,
      preset: VALID_THEMES.has(preset) ? preset : 'cream',
    };
  }
  return 'cream';
}

export function normalizeSynthesizedDocument(raw, { title, icon, theme } = {}) {
  const resolvedTitle = deriveTitle(raw?.name, title);
  const resolvedIcon = icon || (isNonEmptyString(raw?.icon) ? raw.icon.trim() : selectAppIcon(resolvedTitle));

  if (!raw || typeof raw !== 'object') {
    return buildNeutralBlankSlate(resolvedTitle, resolvedIcon, theme || 'cream');
  }

  // 1. Normalize entities
  const entities = {};
  if (Array.isArray(raw.entities)) {
    raw.entities.forEach((ent, idx) => {
      if (!ent || typeof ent !== 'object') return;
      const slug = String(ent.slug || ent.name || ent.id || `items_${idx + 1}`).toLowerCase().replace(/[^a-z0-9_]+/g, '_');
      const eid = ent.id && String(ent.id).startsWith('ent_') ? String(ent.id) : `ent_${slug}`;
      entities[eid] = {
        slug,
        label: String(ent.label || ent.name || resolvedTitle).trim(),
        fields: normalizeFieldsMap(ent.fields),
      };
    });
  } else if (raw.entities && typeof raw.entities === 'object') {
    for (const [k, ent] of Object.entries(raw.entities)) {
      if (!ent || typeof ent !== 'object') continue;
      const slug = String(ent.slug || ent.name || k.replace(/^ent_/, '')).toLowerCase().replace(/[^a-z0-9_]+/g, '_');
      const eid = k.startsWith('ent_') ? k : `ent_${slug}`;
      entities[eid] = {
        slug,
        label: String(ent.label || ent.name || resolvedTitle).trim(),
        fields: normalizeFieldsMap(ent.fields),
      };
    }
  }

  const entityIds = Object.keys(entities);
  if (entityIds.length === 0) {
    return buildNeutralBlankSlate(resolvedTitle, resolvedIcon, theme || 'cream');
  }

  // 2. Normalize queries (ensure at least one count query per entity)
  const queries = {};
  if (raw.queries && typeof raw.queries === 'object') {
    for (const [qid, q] of Object.entries(raw.queries)) {
      if (!q || typeof q !== 'object') continue;
      const targetEntity = resolveEntityId(q.entityId, entities) || entityIds[0];
      const targetEnt = entities[targetEntity];
      const repairedFieldId = q.fieldId ? resolveFieldId(q.fieldId, targetEnt) : null;
      const repairedGroupBy = q.groupByFieldId ? resolveFieldId(q.groupByFieldId, targetEnt) : null;
      queries[qid] = {
        entityId: targetEntity,
        aggregate: ['count', 'sum', 'avg', 'min', 'max', 'list'].includes(q.aggregate) ? q.aggregate : 'count',
        ...(repairedFieldId ? { fieldId: repairedFieldId } : {}),
        ...(repairedGroupBy ? { groupByFieldId: repairedGroupBy } : {}),
        ...(q.filter && isPlainObject(q.filter) ? { filter: q.filter } : {}),
      };
    }
  }
  const primaryQueryByEntity = {};
  for (const [qid, q] of Object.entries(queries)) {
    if (!primaryQueryByEntity[q.entityId]) primaryQueryByEntity[q.entityId] = qid;
  }
  for (const eid of entityIds) {
    if (!primaryQueryByEntity[eid]) {
      const qid = `qry_${eid.replace(/^ent_/, '')}_count`;
      queries[qid] = { entityId: eid, aggregate: 'count' };
      primaryQueryByEntity[eid] = qid;
    }
  }

  // 3. Normalize docs
  const docs = {};
  if (raw.docs && typeof raw.docs === 'object' && !Array.isArray(raw.docs)) {
    for (const [did, d] of Object.entries(raw.docs)) {
      if (!d || typeof d !== 'object') continue;
      docs[did] = {
        title: String(d.title || `${resolvedTitle} Notes`).trim(),
        initialMarkdown: String(d.initialMarkdown || d.markdown || `## ${d.title || resolvedTitle}\n- [ ] Add notes`).trim(),
      };
    }
  }
  const docIds = Object.keys(docs);

  const aiTasks = raw.aiTasks && typeof raw.aiTasks === 'object' ? { ...raw.aiTasks } : {};
  const firstAiTaskId = Object.keys(aiTasks)[0] || null;

  // 4. Normalize cards — PRESERVE valid LLM-composed views/blocks!
  //    Only fall back to enrichEntityWorkspace when a card has 0 views or 0 valid blocks.
  const rawCards = Array.isArray(raw.cards) && raw.cards.length > 0 ? raw.cards : [];
  const cards = [];
  const usedCardIds = new Set();

  if (rawCards.length === 0) {
    entityIds.slice(0, 2).forEach((eid, idx) => {
      const ent = entities[eid];
      const shortCardTitle = deriveShortCardTitle(ent.label, deriveShortCardTitle(resolvedTitle, 'Tracker'));
      const { views, totalQryId } = enrichEntityWorkspace({
        eid,
        cardTitle: shortCardTitle,
        ent,
        queries,
        attachedDocId: idx === 0 ? docIds[0] : null,
        docs,
        firstAiTaskId: idx === 0 ? firstAiTaskId : null,
      });
      const cid = `crd_${eid.replace(/^ent_/, '')}_${idx + 1}`;
      usedCardIds.add(cid);
      cards.push({
        id: cid,
        title: shortCardTitle,
        icon: idx === 0 ? resolvedIcon : selectAppIcon(ent.label),
        surface: 'elevated',
        minimizedTile: { statusText: 'Ready', statusQueryId: totalQryId, accentTone: 'tinted' },
        schemaVersion: 1,
        permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        social: { reactionsEnabled: true, celebrateMilestones: true },
        defaultViewId: 'vw_overview',
        views,
      });
    });
  } else {
    rawCards.slice(0, 8).forEach((rc, idx) => {
      if (!rc || typeof rc !== 'object') return;
      let cardId = isNonEmptyString(rc.id) ? rc.id.trim() : `crd_${idx + 1}`;
      if (usedCardIds.has(cardId)) {
        cardId = `${cardId}_${idx + 1}`;
      }
      usedCardIds.add(cardId);

      const cardTitle = isNonEmptyString(rc.title)
        ? rc.title.trim().slice(0, 48)
        : deriveShortCardTitle(resolvedTitle, 'Tracker');
      const cardIcon = isNonEmptyString(rc.icon) ? rc.icon.trim() : (idx === 0 ? resolvedIcon : selectAppIcon(cardTitle));
      const fallbackEid = entityIds[idx] || entityIds[0];

      // Doc-only card without custom non-doc blocks
      const hasCustomBlockViews =
        (Array.isArray(rc.views) && rc.views.some((v) => Array.isArray(v?.blocks) && v.blocks.length > 0)) ||
        (Array.isArray(rc.blocks) && rc.blocks.length > 0);
      if ((rc.kind === 'doc' || (rc.docId && docs[rc.docId])) && !hasCustomBlockViews) {
        const targetDocId = resolveDocId(rc.docId, docs) || docIds[0];
        if (targetDocId) {
          cards.push({
            id: cardId,
            kind: 'doc',
            docId: targetDocId,
            title: cardTitle,
            icon: cardIcon,
            surface: rc.surface || 'elevated',
            minimizedTile: {
              statusText: rc.minimizedTile?.statusText || 'Living Doc',
              accentTone: rc.minimizedTile?.accentTone || 'tinted',
            },
            schemaVersion: 1,
            permissions: normalizePermissions(rc.permissions),
            social: {
              reactionsEnabled: rc.social?.reactionsEnabled !== false,
              celebrateMilestones: Boolean(rc.social?.celebrateMilestones),
            },
            defaultViewId: 'vw_doc',
            views: [{ id: 'vw_doc', label: 'Notes', kind: 'doc', docId: targetDocId, blocks: [] }],
          });
          return;
        }
      }

      const rawViews =
        Array.isArray(rc.views) && rc.views.length > 0
          ? rc.views
          : Array.isArray(rc.blocks) && rc.blocks.length > 0
            ? [{ id: `vw_${cardId}_overview`, label: 'Overview', kind: 'overview', entityId: fallbackEid, blocks: rc.blocks }]
            : [];
      let cardPrimaryEntityId = fallbackEid;
      for (const rv of rawViews) {
        const resolved = resolveEntityId(rv?.entityId, entities);
        if (resolved) {
          cardPrimaryEntityId = resolved;
          break;
        }
      }

      const { views: preservedViews, validBlockCount } = normalizeCardViews(rawViews, {
        cardId,
        cardPrimaryEntityId,
        entities,
        queries,
        primaryQueryByEntity,
        docs,
        aiTasks,
      });

      let finalViews;
      let defaultViewId;
      let tileStatusQueryId;

      if (preservedViews.length > 0 && validBlockCount > 0) {
        // 100% PRESERVE valid LLM-composed views and blocks
        finalViews = preservedViews;
        const requestedDefault = isNonEmptyString(rc.defaultViewId) ? rc.defaultViewId.trim() : null;
        defaultViewId = finalViews.some((v) => v.id === requestedDefault)
          ? requestedDefault
          : finalViews[0].id;
        tileStatusQueryId =
          isNonEmptyString(rc.minimizedTile?.statusQueryId) && queries[rc.minimizedTile.statusQueryId.trim()]
            ? rc.minimizedTile.statusQueryId.trim()
            : primaryQueryByEntity[cardPrimaryEntityId];
      } else {
        // Safety-net fallback ONLY when card has 0 views or 0 valid blocks
        const ent = entities[cardPrimaryEntityId];
        const enriched = enrichEntityWorkspace({
          eid: cardPrimaryEntityId,
          cardTitle,
          ent,
          queries,
          attachedDocId: idx === 0 ? docIds[0] : null,
          docs,
          firstAiTaskId: idx === 0 ? firstAiTaskId : null,
        });
        finalViews = enriched.views;
        defaultViewId = 'vw_overview';
        tileStatusQueryId = enriched.totalQryId;
      }

      cards.push({
        id: cardId,
        title: cardTitle,
        ...(isNonEmptyString(rc.subtitle) ? { subtitle: rc.subtitle.trim() } : {}),
        icon: cardIcon,
        surface: rc.surface || 'elevated',
        minimizedTile: {
          statusText: rc.minimizedTile?.statusText || 'Ready',
          ...(tileStatusQueryId ? { statusQueryId: tileStatusQueryId } : {}),
          accentTone: rc.minimizedTile?.accentTone || 'tinted',
        },
        schemaVersion: 1,
        permissions: normalizePermissions(rc.permissions),
        social: {
          reactionsEnabled: rc.social?.reactionsEnabled !== false,
          celebrateMilestones: rc.social?.celebrateMilestones !== false,
        },
        defaultViewId,
        views: finalViews,
      });
    });
  }

  // Repair dangling card-link targetCardId & targetViewId references across all normalized cards (including nested blocks)
  const cardViewMap = new Map(cards.map((c) => [c.id, new Set((c.views || []).map((v) => v.id))]));
  for (const card of cards) {
    const ownViews = cardViewMap.get(card.id) || new Set();
    for (const view of card.views || []) {
      walkBlockList(view.blocks, (blk) => {
        if (blk.props?.targetCardId && !cardViewMap.has(blk.props.targetCardId)) {
          delete blk.props.targetCardId;
          delete blk.props.targetViewId;
        }
        if (blk.props?.targetViewId) {
          const targetViews = blk.props.targetCardId ? cardViewMap.get(blk.props.targetCardId) : ownViews;
          if (!targetViews || !targetViews.has(blk.props.targetViewId)) {
            delete blk.props.targetViewId;
          }
        }
      });
    }
  }

  // Ensure a clean dedicated Living Doc card exists if a doc is present alongside 1 card that does not already reference it
  const primaryDocReferenced = docIds[0]
    ? cards.some((c) => c.docId === docIds[0] || (c.views || []).some((v) => v.docId === docIds[0]))
    : false;
  if (cards.length === 1 && docIds[0] && docs[docIds[0]] && !primaryDocReferenced) {
    const dId = docIds[0];
    const docTitle = deriveShortCardTitle(docs[dId].title, 'Notes');
    cards.push({
      id: `crd_${dId.replace(/^doc_/, '')}`,
      kind: 'doc',
      docId: dId,
      title: docTitle,
      icon: selectAppIcon('notes'),
      surface: 'tinted',
      minimizedTile: { statusText: 'Guide & Checklist', accentTone: 'tinted' },
      schemaVersion: 1,
      permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
      social: { reactionsEnabled: true, celebrateMilestones: false },
      defaultViewId: 'vw_doc',
      views: [{ id: 'vw_doc', label: 'Notes', kind: 'doc', docId: dId, blocks: [] }],
    });
  }

  const chosenTheme = normalizeThemeValue(raw.theme, theme);
  const seedRecords = normalizeSeedRecords(raw.seedRecords, entities);

  // Determine version: preserve '3.1' | '3.5' | '3.6' | '4.0' when supplied; default '4.0' when V4 features used, else '3.5'
  let version = '3.5';
  if (raw.version !== undefined && VALID_VERSIONS.has(String(raw.version))) {
    version = String(raw.version);
  } else {
    const usesV4 =
      Object.values(entities).some((e) =>
        Object.values(e.fields || {}).some((f) => ['textarea', 'currency', 'rating', 'progress', 'tags'].includes(f.type))
      ) ||
      cards.some((c) =>
        (c.views || []).some((v) => {
          let foundV4 = false;
          walkBlockList(v.blocks || [], (b) => {
            if (['calendar', 'gallery', 'timeline', 'progress-bar', 'poll', 'custom-widget', 'space-embed', 'stack', 'columns', 'section'].includes(b.type)) {
              foundV4 = true;
            }
          });
          return foundV4;
        })
      );
    if (usesV4) {
      version = '4.0';
    }
  }

  return {
    format: 'space-mango-document',
    version,
    ...(isNonEmptyString(raw.spaceId) ? { spaceId: raw.spaceId.trim() } : {}),
    name: resolvedTitle,
    subtitle: String(raw.subtitle || 'Living Agentic Space').trim(),
    headline: String(raw.headline || `Your ${resolvedTitle} workspace`).trim(),
    icon: resolvedIcon,
    theme: chosenTheme,
    ...(isPlainObject(raw.companion) ? { companion: raw.companion } : {}),
    remixable: raw.remixable !== false,
    outcomes: Array.isArray(raw.outcomes) && raw.outcomes.length
      ? raw.outcomes.slice(0, 4).map(String)
      : [`Organize and track ${resolvedTitle}`],
    entities,
    docs,
    actions: raw.actions && typeof raw.actions === 'object' ? raw.actions : {},
    queries,
    approvalRules: Array.isArray(raw.approvalRules) ? raw.approvalRules : [],
    aiTasks,
    cards,
    seedRecords,
  };
}

function attachLlmMeta(target, meta = {}) {
  if (!target || typeof target !== 'object') return target;
  const metaObj = {
    provider: meta?.provider ?? null,
    modelUsed: meta?.modelUsed ?? null,
    fallbackCount: Number(meta?.fallbackCount ?? 0),
    repairCount: Number(meta?.repairCount ?? 0),
    latencyMs: Number(meta?.latencyMs ?? 0),
    usage: meta?.usage ?? null,
    ...(meta?.promptChars !== undefined ? { promptChars: Number(meta.promptChars) } : {}),
    ...(meta?.catalogChars !== undefined ? { catalogChars: Number(meta.catalogChars) } : {}),
    ...(meta?.outlineChars !== undefined ? { outlineChars: Number(meta.outlineChars) } : {}),
    ...(meta?.stageALatencyMs !== undefined ? { stageALatencyMs: Number(meta.stageALatencyMs) } : {}),
    ...(meta?.stageBLatencyMs !== undefined ? { stageBLatencyMs: Number(meta.stageBLatencyMs) } : {}),
  };
  Object.defineProperty(target, '_llmMeta', {
    value: metaObj,
    enumerable: false,
    configurable: true,
  });
  Object.defineProperty(target, 'meta', {
    value: metaObj,
    enumerable: false,
    configurable: true,
  });
  return target;
}

/**
 * Formats up to 5 active, dual-grant-safe memory facts into a compact <= 800-char
 * (<= 200-token) context block for builder & starter-row synthesis.
 */
export function formatMemoryContextBlock(memoryFacts = []) {
  if (!Array.isArray(memoryFacts) || memoryFacts.length === 0) return '';
  const seen = new Set();
  const lines = [];
  for (const rawFact of memoryFacts) {
    const text = String(
      typeof rawFact === 'string'
        ? rawFact
        : rawFact?.summaryText ?? rawFact?.content ?? ''
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`- ${text.slice(0, 140)}`);
    if (lines.length >= 5) break;
  }
  if (lines.length === 0) return '';
  const block = `USER PREFERENCES & CONTEXT:\n${lines.join('\n')}`;
  return block.length <= MEMORY_CONTEXT_MAX_CHARS
    ? block
    : block.slice(0, MEMORY_CONTEXT_MAX_CHARS);
}

function hydrateSeedRecordsDeterministic(entities, { prompt = '', memoryFacts = [], existingSeed = null } = {}) {
  const result = normalizeSeedRecords(existingSeed, entities);
  const memoryText = formatMemoryContextBlock(memoryFacts).toLowerCase();
  const promptLower = `${prompt || ''} ${memoryText}`.toLowerCase();

  const isVegetarian = /\b(vegetarian|veggie|plant[- ]based)\b/i.test(memoryText);
  const isVegan = /\bvegan\b/i.test(memoryText);
  const isPeanutFree = /\b(peanut[- ]free|no peanuts|allergic to peanuts|nut[- ]free)\b/i.test(memoryText);

  for (const [eid, ent] of Object.entries(entities || {})) {
    const existingRows = Array.isArray(result[eid]) ? result[eid] : [];
    const entContext = `${eid} ${ent?.label || ''} ${promptLower}`.toLowerCase();
    const isFoodDomain = /\b(meal|food|recipe|menu|dinner|lunch|breakfast|diet|grocery|pantry|dish)\b/i.test(entContext);

    if (existingRows.length >= 3 && !(isFoodDomain && (isVegetarian || isVegan || isPeanutFree))) {
      result[eid] = existingRows.slice(0, 4);
      continue;
    }

    const baseRows = buildStarterRowsForEntity(eid, ent);
    const dietaryMeals = isVegan
      ? ['Chickpea & Spinach Curry', 'Roasted Veggie Quinoa Bowl', 'Lentil & Tomato Soup', 'Avocado Herb Wrap']
      : ['Mediterranean Chickpea Bowl', 'Spinach & Paneer Curry', 'Roasted Veggie Quinoa Salad', 'Herb Lentil Soup'];
    const dietaryNote = [
      isVegan ? 'Vegan' : isVegetarian ? 'Vegetarian' : null,
      isPeanutFree ? 'Peanut-free' : null,
    ]
      .filter(Boolean)
      .join(', ');

    const fields = Object.entries(ent?.fields || {});
    const titleField = fields.find(([, f]) => f.type === 'string' && !Array.isArray(f.options));
    const noteField = fields.find(([, f]) => f.type === 'textarea' || /note|desc|detail|ingredient/i.test(f.slug || f.label || ''));
    const tagField = fields.find(([, f]) => f.type === 'tags');

    const hydrated = baseRows.map((row, idx) => {
      const next = { ...row };
      if (isFoodDomain && (isVegetarian || isVegan || isPeanutFree)) {
        if (titleField) next[titleField[0]] = dietaryMeals[idx % dietaryMeals.length];
        if (noteField && dietaryNote) next[noteField[0]] = `${dietaryNote} starter option`;
        if (tagField) {
          next[tagField[0]] = [isVegan ? 'Vegan' : isVegetarian ? 'Vegetarian' : 'Healthy', ...(isPeanutFree ? ['Peanut-free'] : [])];
        }
      } else if (titleField && (!next[titleField[0]] || String(next[titleField[0]]).startsWith('Priority Item') || String(next[titleField[0]]).startsWith('Scheduled Step') || String(next[titleField[0]]).startsWith('Completed Milestone'))) {
        const cleanLabel = String(ent?.label || 'Item').replace(/s$/i, '');
        const defaultNames = [`${cleanLabel} #1`, `${cleanLabel} #2`, `${cleanLabel} #3`];
        next[titleField[0]] = defaultNames[idx % defaultNames.length];
      }
      return next;
    });

    result[eid] = hydrated.slice(0, 4);
  }

  return result;
}

let cachedStaticSystemPrompt = null;
let cachedStaticCatalogChars = 0;

/**
 * Returns a 100% byte-identical static system prompt across all prompts and users
 * for provider prefix cache hits (~1.2-1.4k tokens), containing all 33 compact
 * block signatures grouped by Consumer-Native / Enterprise-Native / Universal.
 */
export function buildStaticBuilderSystemPrompt() {
  if (cachedStaticSystemPrompt !== null) {
    return cachedStaticSystemPrompt;
  }
  const catalog = generateGroupedCompactBlockCatalog();
  cachedStaticCatalogChars = catalog.length;
  cachedStaticSystemPrompt = [
    'You are the Space Mango V4.0 Creative Space Architect.',
    'Output ONLY a compact single-line JSON CompactBlueprint (NO seedRecords, NO markdown fences).',
    'CREATIVE ARCHITECTURE RULES (MANDATORY):',
    '1. NO COOKIE-CUTTER TABLES: Compose 2-3 distinct Cards tailored to the user persona and domain.',
    '2. PERSONA FIT: For consumer prompts, pick warm themes (warm-cream|terracotta|sage|sunset), comfortable spacing, reactions enabled, and tactile blocks (quick-log, streak-badge, gallery, timeline, checklist, poll) without unsolicited KPI tables. For enterprise prompts, pick crisp themes (slate|nordic), compact tables, metric-row, filter-bar, kanban/dependency-gantt/capture-queue, with reactions off unless requested. For prosumer, blend visual and structured views.',
    '3. RICH CONCISE FIELDS: Use 2-3 specialized entities (4-6 typed fields each: currency, rating, progress, date, tags, boolean, textarea, formula).',
    '4. DISAMBIGUATION: timeline (milestones) vs dependency-gantt (start/end + dependencies); calendar mode "agenda" for recurring appointments; card-link (card nav) vs relation field (entity link); quick-log (personal log) vs capture-queue (triage); map ONLY when explicit lat/lng coordinates are requested.',
    'CompactBlueprint JSON:',
    '- name (2-5 words), subtitle, icon, theme ("warm-cream"|"terracotta"|"sage"|"sunset"|"slate"|"nordic"|"cream"|"linen"|"studio"|"mono"|"mango"|"paper"|"forest"|"midnight")',
    '- docs?: { "doc_<slug>": { title, initialMarkdown } }',
    '- entities: { "ent_<slug>": { label, fields: [ ["fld_<slug>", type, requiredBool, optionsOrCurrencyOrFormula?], ... ] } }',
    '  types: string|textarea|number|currency|rating|progress|boolean|date|datetime|email|url|tags|image|relation|attachments',
    '- queries: { "qry_<slug>": { entityId, aggregate: "count"|"sum"|"avg"|"min"|"max", fieldId?, filter? } }',
    '- cards: [ { id: "crd_<slug>", title, icon?, blocks?: [ [blockType, props, children?], ... ], views?: [ { id, label, kind?, entityId?, docId?, blocks } ] } ]',
    catalog,
  ].join('\n');
  return cachedStaticSystemPrompt;
}

export function buildFastStageAUserPrompt({
  prompt,
  title,
  icon,
  persona = 'consumer',
  routingHint = '',
  canonicalBuilderHint = '',
  memoryFacts = [],
}) {
  const memoryBlock = formatMemoryContextBlock(memoryFacts);
  const parts = [
    `Synthesize a Space for: "${prompt || title}". Title: "${title}". Icon: "${icon}".`,
    `Persona: ${persona}`,
  ];
  if (routingHint) {
    parts.push(`Routing: ${routingHint}`);
  }
  if (canonicalBuilderHint) {
    parts.push(`Reuse these established field names where relevant: ${String(canonicalBuilderHint).slice(0, 600)}`);
  }
  if (memoryBlock) {
    parts.push(memoryBlock);
  }
  return parts.join('\n');
}

function buildFastStageASystemPrompt({ prompt, routingHint, memoryFacts = [], canonicalBuilderHint = '', title = '', icon = '', persona = 'consumer' }) {
  const systemPrompt = buildStaticBuilderSystemPrompt();
  const userPrompt = buildFastStageAUserPrompt({
    prompt,
    title,
    icon,
    persona,
    routingHint,
    canonicalBuilderHint,
    memoryFacts,
  });
  return {
    systemPrompt,
    userPrompt,
    catalogChars: cachedStaticCatalogChars,
  };
}

function looksLikeCompactBlueprint(parsed) {
  if (!parsed || typeof parsed !== 'object' || parsed.format) return false;
  if (!parsed.entities || typeof parsed.entities !== 'object' || !Array.isArray(parsed.cards)) return false;
  return (
    Object.values(parsed.entities).some((ent) => Array.isArray(ent?.fields)) ||
    parsed.cards.some((c) => Array.isArray(c?.blocks) && (!Array.isArray(c?.views) || c.views.length === 0))
  );
}

function validateStageACandidate(parsed, { title, icon, theme, prompt, persona = null }) {
  if (!parsed || typeof parsed !== 'object') {
    return { valid: false, errors: ['Model output was not a valid JSON object.'], doc: null };
  }

  if (looksLikeCompactBlueprint(parsed)) {
    const bpCheck = CompactBlueprintSchema.safeParse(parsed);
    if (!bpCheck.success) {
      return {
        valid: false,
        errors: bpCheck.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
        doc: null,
      };
    }
    try {
      const expanded = expandCompactBlueprint(parsed, prompt || title, { persona: persona || undefined });
      if (theme && VALID_THEMES.has(theme)) expanded.theme = theme;
      if (icon) expanded.icon = icon;
      return { valid: true, errors: [], doc: applyPersonaGuardrails(expanded, { persona, prompt: prompt || title }) };
    } catch (err) {
      return {
        valid: false,
        errors: String(err?.message || err).split('; ').filter(Boolean),
        doc: null,
      };
    }
  }

  // SpaceDocumentV3-shaped response: validate strictly BEFORE normalizing/stripping broken refs
  const slug = String(parsed.name || title || 'space').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 28) || 'space';
  const candidate = {
    ...parsed,
    format: parsed.format || 'space-mango-document',
    version: VALID_VERSIONS.has(String(parsed.version)) ? String(parsed.version) : '4.0',
    spaceId: isNonEmptyString(parsed.spaceId) ? parsed.spaceId.trim() : `spc_${slug}`,
    name: isNonEmptyString(parsed.name) ? parsed.name.trim() : title,
    icon: isNonEmptyString(parsed.icon) ? parsed.icon.trim() : icon,
    theme: normalizeThemeValue(parsed.theme, theme),
    remixable: parsed.remixable !== false,
    approvalRules: Array.isArray(parsed.approvalRules) ? parsed.approvalRules : [],
    aiTasks: isPlainObject(parsed.aiTasks) ? parsed.aiTasks : {},
    queries: isPlainObject(parsed.queries) ? parsed.queries : {},
    cards: Array.isArray(parsed.cards)
      ? parsed.cards.map((c, idx) => {
          if (!isPlainObject(c)) return c;
          const views = Array.isArray(c.views) ? c.views : [];
          const defaultViewId =
            isNonEmptyString(c.defaultViewId)
              ? c.defaultViewId.trim()
              : (views[0]?.id || `vw_${idx + 1}`);
          return {
            ...c,
            schemaVersion: Number.isInteger(c.schemaVersion) && c.schemaVersion >= 1 ? c.schemaVersion : 1,
            permissions: normalizePermissions(c.permissions),
            social: {
              reactionsEnabled: c.social?.reactionsEnabled !== false,
              celebrateMilestones: c.social?.celebrateMilestones !== false,
            },
            defaultViewId,
            views,
          };
        })
      : [],
  };
  delete candidate.seedRecords;

  const validation = validateSpaceDocumentV3(candidate);
  if (!validation.valid) {
    return { valid: false, errors: validation.errors, doc: null };
  }

  const normalized = normalizeSynthesizedDocument(parsed, { title, icon, theme });
  if (!normalized.spaceId) {
    normalized.spaceId = candidate.spaceId;
  }
  return { valid: true, errors: [], doc: normalized };
}

async function hydrateSeedRecordsWithHydrogen({ doc, prompt, memoryFacts = [], env, geminiClientImpl = null }) {
  const memoryBlock = formatMemoryContextBlock(memoryFacts);
  const entitySummaries = Object.entries(doc.entities || {}).map(([eid, ent]) => ({
    entityId: eid,
    label: ent.label,
    fields: Object.fromEntries(
      Object.entries(ent.fields || {}).map(([fid, f]) => [
        fid,
        { type: f.type, label: f.label, ...(f.options ? { options: f.options } : {}) },
      ])
    ),
  }));

  const userPrompt = [
    `Space: "${doc.name}" (${prompt || doc.name})`,
    memoryBlock,
    `Generate 3 realistic starter records per entity as JSON { "seedRecords": { "<entityId>": [ { "<fieldId>": value } ] } }.`,
    `Entities: ${JSON.stringify(entitySummaries)}`,
  ]
    .filter(Boolean)
    .join('\n');

  const gemini = await callGeminiTextIfConfigured({
    messages: [
      {
        role: 'system',
        content: 'Output ONLY valid JSON { "seedRecords": { "<entityId>": [...] } } with 3-4 domain-authentic rows per entity honoring all user preferences.',
      },
      { role: 'user', content: userPrompt },
    ],
    maxTokens: 900,
    temperature: 0.3,
    responseMimeType: 'application/json',
    thinkingLevel: ThinkingLevel.LOW,
    env,
    geminiClientImpl,
  }).catch(() => null);

  if (!gemini?.text) return null;
  const parsed = extractJsonFromModelText(gemini.text);
  return parsed?.seedRecords || (parsed && typeof parsed === 'object' ? parsed : null);
}

/**
 * Two-stage fast Space synthesizer:
 *  - Stage A (ui_compile): Pruned block catalog (<=2.4k chars) + CompactBlueprint/SpaceDocumentV3 + 1-shot Zod repair
 *  - Stage B (data_hydrate): Parallel domain-authentic starter rows honoring memoryFacts
 */
export async function synthesizeSpaceFast({
  prompt,
  name = null,
  icon = null,
  theme = null,
  memoryFacts = [],
  canonicalBuilderHint = '',
  workspaceType = null,
  planTier = null,
  ontologyConcepts = [],
  env = process.env,
  fetchImpl = globalThis.fetch,
  geminiClientImpl = null,
  onStageA = null,
}) {
  const config = resolveV3LlmConfig(env);
  const title = deriveTitle(prompt, name);
  const selectedIcon = icon || selectAppIcon(prompt || title);
  const personaContext = { workspaceType, planTier, ontologyConcepts };
  const personaResolution = resolveSpacePersona({ prompt: prompt || title, ...personaContext });
  const routingHint = formatRoutingHintForPrompt(prompt || title, personaContext);
  const { systemPrompt, userPrompt, catalogChars } = buildFastStageASystemPrompt({
    prompt: prompt || title,
    title,
    icon: selectedIcon,
    persona: personaResolution.persona,
    routingHint,
    memoryFacts,
    canonicalBuilderHint,
  });

  if (!config.configured && !geminiClientImpl) {
    const stageAStart = Date.now();
    const doc = buildNeutralBlankSlate(title, selectedIcon, theme, prompt || title, personaContext);
    if (!doc.spaceId) {
      doc.spaceId = `spc_${title.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24) || 'space'}`;
    }
    const stageALatencyMs = Math.max(0, Date.now() - stageAStart);
    if (typeof onStageA === 'function') {
      await onStageA(doc);
    }
    const stageBStart = Date.now();
    const seedRecords = hydrateSeedRecordsDeterministic(doc.entities, {
      prompt: prompt || title,
      memoryFacts,
      existingSeed: doc.seedRecords,
    });
    doc.seedRecords = seedRecords;
    const stageBLatencyMs = Math.max(0, Date.now() - stageBStart);
    return {
      document: doc,
      seedRecords,
      meta: {
        promptChars: systemPrompt.length,
        catalogChars,
        repairCount: 0,
        stageALatencyMs,
        stageBLatencyMs,
        provider: null,
        modelUsed: null,
        fallbackCount: 0,
        latencyMs: stageALatencyMs + stageBLatencyMs,
        usage: null,
      },
    };
  }

  const syncAttemptTimeoutMs = Math.min(
    DEFAULT_BUILDER_TIMEOUT_MS,
    Math.max(8_000, Number(env?.BUILDER_SYNC_TIMEOUT_MS || 35_000) || 35_000)
  );
  const totalBudgetMs = Math.max(syncAttemptTimeoutMs + 25_000, Number(env?.BUILDER_TOTAL_TIMEOUT_MS || 65_000) || 65_000);
  const totalAbortSignal = AbortSignal.timeout(totalBudgetMs);

  const stageAStartedAt = Date.now();
  let repairCount = 0;
  let totalFallback = 0;
  let totalUsage = null;
  let provider = null;
  let modelUsed = null;
  let stageADoc = null;
  let rawStageASeed = null;

  try {
    const res = await callOpenRouterWithFallback({
      kind: 'builder',
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: userPrompt,
        },
      ],
      temperature: 0.45,
      maxTokens: 2600,
      responseFormat: { type: 'json_object' },
      timeoutMs: syncAttemptTimeoutMs,
      abortSignal: totalAbortSignal,
      titleHeader: 'Space Mango Builder',
      env,
      fetchImpl,
      geminiClientImpl,
    });

    totalFallback = Number(res.fallbackCount || 0);
    totalUsage = res.usage ?? null;
    provider = res.provider || null;
    modelUsed = res.modelUsed || null;

    if (!res.ok) {
      if (env?.NODE_ENV !== 'test') {
        console.warn('[builder] synthesizeSpaceDocument LLM failed; falling back to neutral slate:', JSON.stringify(res.attempts || []));
      }
      stageADoc = buildNeutralBlankSlate(title, selectedIcon, theme, prompt || title, personaContext);
    } else {
      const parsed = extractJsonFromModelText(res.content);
      rawStageASeed = parsed?.seedRecords || null;
      const stageACheck = validateStageACandidate(parsed, {
        title,
        icon: selectedIcon,
        theme,
        prompt: prompt || title,
        persona: personaResolution.persona,
      });

      if (stageACheck.valid && stageACheck.doc) {
        stageADoc = stageACheck.doc;
      } else {
        // 1-shot targeted Zod error repair (send ONLY validation errors + broken JSON, maxTokens: 1200)
        repairCount = 1;
        const repairRes = await callOpenRouterWithFallback({
          kind: 'builder',
          messages: [
            {
              role: 'system',
              content:
                'Repair ONLY the JSON schema/reference errors listed below and output a valid single-line JSON Space document or CompactBlueprint.',
            },
            {
              role: 'user',
              content: `Validation errors:\n${stageACheck.errors.slice(0, 12).map((e) => `- ${e}`).join('\n')}\n\nBroken JSON:\n${String(res.content || '').slice(0, 4000)}`,
            },
          ],
          temperature: 0.1,
          maxTokens: 1200,
          responseFormat: { type: 'json_object' },
          timeoutMs: syncAttemptTimeoutMs,
          abortSignal: totalAbortSignal,
          titleHeader: 'Space Mango Builder Repair',
          env,
          fetchImpl,
          geminiClientImpl,
        });

        totalFallback += Number(repairRes.fallbackCount || 0);
        totalUsage = mergeUsageMeta(totalUsage, repairRes.usage);
        if (repairRes.ok) {
          modelUsed = repairRes.modelUsed || modelUsed;
          provider = repairRes.provider || provider;
          const repairedParsed = extractJsonFromModelText(repairRes.content);
          if (repairedParsed?.seedRecords && !rawStageASeed) {
            rawStageASeed = repairedParsed.seedRecords;
          }
          const repairedCheck = validateStageACandidate(repairedParsed, {
            title,
            icon: selectedIcon,
            theme,
            prompt: prompt || title,
            persona: personaResolution.persona,
          });
          if (repairedCheck.valid && repairedCheck.doc) {
            stageADoc = repairedCheck.doc;
          } else {
            stageADoc = applyPersonaGuardrails(
              normalizeSynthesizedDocument(repairedParsed || parsed, {
                title,
                icon: selectedIcon,
                theme,
              }),
              { persona: personaResolution.persona, prompt: prompt || title }
            );
          }
        } else {
          stageADoc = applyPersonaGuardrails(
            normalizeSynthesizedDocument(parsed, { title, icon: selectedIcon, theme }),
            { persona: personaResolution.persona, prompt: prompt || title }
          );
        }
      }
    }
  } catch (err) {
    if (env?.NODE_ENV !== 'test') {
      console.warn('[builder] synthesizeSpaceDocument exception; falling back to neutral slate:', err?.message || String(err));
    }
    stageADoc = buildNeutralBlankSlate(title, selectedIcon, theme, prompt || title, personaContext);
  }

  if (!stageADoc.spaceId) {
    stageADoc.spaceId = `spc_${title.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24) || 'space'}`;
  }
  const stageALatencyMs = Math.max(0, Date.now() - stageAStartedAt);

  if (typeof onStageA === 'function') {
    await onStageA(stageADoc);
  }

  // Stage B (data_hydrate): Hydrate 3-4 domain-authentic starter rows honoring memoryFacts
  const stageBStartedAt = Date.now();
  let llmSeed = null;
  if ((config.geminiConfigured || geminiClientImpl) && stageADoc.entities && Object.keys(stageADoc.entities).length > 0) {
    llmSeed = await hydrateSeedRecordsWithHydrogen({
      doc: stageADoc,
      prompt: prompt || title,
      memoryFacts,
      env,
      geminiClientImpl,
    });
  }
  const seedRecords = hydrateSeedRecordsDeterministic(stageADoc.entities, {
    prompt: prompt || title,
    memoryFacts,
    existingSeed: llmSeed || rawStageASeed || stageADoc.seedRecords,
  });
  stageADoc.seedRecords = seedRecords;
  const stageBLatencyMs = Math.max(0, Date.now() - stageBStartedAt);

  return {
    document: stageADoc,
    seedRecords,
    meta: {
      promptChars: systemPrompt.length,
      catalogChars,
      repairCount,
      stageALatencyMs,
      stageBLatencyMs,
      provider,
      modelUsed,
      fallbackCount: totalFallback,
      latencyMs: stageALatencyMs + stageBLatencyMs,
      usage: totalUsage,
    },
  };
}

export async function synthesizeSpaceDocument({
  prompt,
  name = null,
  icon = null,
  theme = null,
  memoryFacts = [],
  canonicalBuilderHint = '',
  env = process.env,
  fetchImpl = globalThis.fetch,
  geminiClientImpl = null,
  onStageA = null,
}) {
  const { document, meta } = await synthesizeSpaceFast({
    prompt,
    name,
    icon,
    theme,
    memoryFacts,
    canonicalBuilderHint,
    env,
    fetchImpl,
    geminiClientImpl,
    onStageA,
  });
  return attachLlmMeta(document, meta);
}

function normalizeDiffOps(rawOps) {
  if (!Array.isArray(rawOps)) return [];
  const allowedOps = new Set([
    'update_meta',
    'add_entity',
    'add_field',
    'update_field_meta',
    'upsert_doc',
    'upsert_query',
    'upsert_action',
    'upsert_approval_rule',
    'remove_approval_rule',
    'upsert_ai_task',
    'add_card',
    'update_card_meta',
    'upsert_view',
    // V4.0 ops
    'upsert_custom_widget',
    'insert_block',
    'update_block',
    'move_block',
    'remove_block',
    'reorder_cards',
  ]);

  const clean = [];
  for (const opObj of rawOps) {
    if (!isPlainObject(opObj) || !isNonEmptyString(opObj.op)) continue;
    const opName = String(opObj.op).trim();
    if (opName.startsWith('drop') || opName.startsWith('delete') || !allowedOps.has(opName)) {
      continue;
    }

    if (opName === 'add_field' && isPlainObject(opObj.field)) {
      const slug = String(opObj.field.slug || opObj.fieldId || 'field').replace(/^fld_/, '').toLowerCase();
      clean.push({
        ...opObj,
        field: normalizeFieldDefinition(opObj.field, slug),
      });
      continue;
    }

    if (opName === 'add_entity' && isPlainObject(opObj.entity)) {
      clean.push({
        ...opObj,
        entity: {
          ...opObj.entity,
          fields: normalizeFieldsMap(opObj.entity.fields),
        },
      });
      continue;
    }

    if (opName === 'upsert_custom_widget') {
      if (!isNonEmptyString(opObj.cardId) || !isNonEmptyString(opObj.viewId) || !isPlainObject(opObj.block)) {
        continue;
      }
      const htmlCheck = validateCustomWidgetHtml(opObj.block?.props?.html);
      if (!htmlCheck.valid) {
        continue;
      }
      clean.push(opObj);
      continue;
    }

    if (opName === 'remove_block') {
      if (!isNonEmptyString(opObj.cardId) || !isNonEmptyString(opObj.viewId) || !isNonEmptyString(opObj.blockId)) {
        continue;
      }
      clean.push(opObj);
      continue;
    }

    if (opName === 'reorder_cards') {
      if (!Array.isArray(opObj.cardOrder) || opObj.cardOrder.length === 0) {
        continue;
      }
      clean.push({ op: 'reorder_cards', cardOrder: opObj.cardOrder.map(String) });
      continue;
    }

    clean.push(opObj);
  }
  return clean;
}

function mergeUsageMeta(a, b) {
  if (!a && !b) return null;
  const pa = Number(a?.promptTokens ?? a?.prompt_tokens ?? 0) || 0;
  const ca = Number(a?.completionTokens ?? a?.completion_tokens ?? 0) || 0;
  const pb = Number(b?.promptTokens ?? b?.prompt_tokens ?? 0) || 0;
  const cb = Number(b?.completionTokens ?? b?.completion_tokens ?? 0) || 0;
  const promptTokens = pa + pb;
  const completionTokens = ca + cb;
  const ta = Number(a?.totalTokens ?? a?.total_tokens ?? 0) || (pa + ca);
  const tb = Number(b?.totalTokens ?? b?.total_tokens ?? 0) || (pb + cb);
  const totalTokens = ta + tb;
  return { promptTokens, completionTokens, totalTokens };
}

export function dryRunDiffOps(docV1, ops) {
  try {
    const candidate = applyAppSpecDiff(docV1, ops);
    const validation = validateSpaceDocumentV3(candidate);
    return { valid: validation.valid, errors: validation.errors };
  } catch (err) {
    return { valid: false, errors: [err instanceof Error ? err.message : String(err)] };
  }
}

export async function synthesizeAppSpecDiff({
  docV1,
  prompt,
  memoryFacts = [],
  canonicalBuilderHint = '',
  env = process.env,
  fetchImpl = globalThis.fetch,
}) {
  const config = resolveV3LlmConfig(env);
  if (!config.configured) {
    const slug = String(prompt || 'notes').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 16);
    return attachLlmMeta(
      [
        {
          op: 'upsert_doc',
          docId: `doc_${slug}`,
          title: deriveTitle(prompt, null),
          initialMarkdown: `## Notes for ${prompt}\n- [ ] Update details`,
        },
      ],
      { modelUsed: null, fallbackCount: 0, latencyMs: 0, usage: null }
    );
  }

  const prunedCatalog = generatePrunedBlockCatalog(prompt || '');
  const memoryBlock = formatMemoryContextBlock(memoryFacts);
  const outline = docV1 && typeof docV1 === 'object' ? summarizeSpaceOutline(docV1) : '';

  const systemPrompt = [
    'You are the Space & Card Builder Sub-Agent for Space Mango V4.0.',
    'Output ONLY a compact, single-line valid JSON object { "ops": [...] } of additive AppSpecDiffOp objects evolving the Space.',
    'STRICT INVARIANT: Additive-only for data schemas. ZERO drop_entity, drop_field, drop_doc, or delete_* ops allowed.',
    'Every add_card MUST include id, title (2-4 words), icon, schemaVersion: 1, permissions: { owner: "shape", editor: "shape", member: "use", viewer: "view" }, defaultViewId, and views.',
    'Supported ops: update_meta, add_entity, add_field, update_field_meta, upsert_doc, upsert_query, upsert_action, upsert_approval_rule, remove_approval_rule, upsert_ai_task, add_card, update_card_meta, upsert_view, upsert_custom_widget, insert_block, update_block, move_block, remove_block, reorder_cards.',
    'Supported 15 field types: "string", "textarea", "number", "currency", "rating", "progress", "boolean", "date", "datetime", "email", "url", "tags", "image", "relation", "attachments".',
    prunedCatalog,
    ...(memoryBlock ? [memoryBlock] : []),
    ...(canonicalBuilderHint ? [`Reuse these established field names where relevant: ${String(canonicalBuilderHint).slice(0, 600)}`] : []),
  ].join('\n');

  const diffTimeoutMs = Math.min(
    DEFAULT_BUILDER_TIMEOUT_MS,
    Math.max(10_000, Number(env?.BUILDER_SYNC_TIMEOUT_MS || 35_000) || 35_000),
  );

  try {
    const res = await callOpenRouterWithFallback({
      kind: 'builder',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `Base AppSpec Outline:\n${outline}\n\nUser modification request:\n"${prompt}"` },
      ],
      temperature: 0.15,
      maxTokens: 3200,
      responseFormat: { type: 'json_object' },
      timeoutMs: diffTimeoutMs,
      titleHeader: 'Space Mango Diff Builder',
      env,
      fetchImpl,
    });

    if (!res.ok) {
      if (env?.NODE_ENV !== 'test') {
        console.warn('[builder] synthesizeAppSpecDiff LLM failed:', JSON.stringify(res.attempts || []));
      }
      return attachLlmMeta([], {
        provider: null,
        modelUsed: null,
        fallbackCount: res.fallbackCount,
        latencyMs: res.latencyMs,
        usage: null,
      });
    }

    const parsed = extractJsonFromModelText(res.content);
    const rawOps = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.ops) ? parsed.ops : []);
    let finalOps = normalizeDiffOps(rawOps);
    let totalFallback = res.fallbackCount;
    let totalLatency = res.latencyMs;
    let totalUsage = res.usage ?? null;
    let repairCount = 0;

    if (finalOps.length > 0 && docV1 && typeof docV1 === 'object') {
      const dryRun = dryRunDiffOps(docV1, finalOps);
      if (!dryRun.valid && dryRun.errors.length > 0) {
        repairCount = 1;
        // 1-shot error-path delta repair: send ONLY the failing ops + exact error-path delta (never resend full AppSpec)
        const repairRes = await callOpenRouterWithFallback({
          kind: 'builder',
          messages: [
            {
              role: 'system',
              content: [
                'You are repairing invalid AppSpecDiff ops for Space Mango V4.0.',
                'Fix ONLY the failing field/path errors listed below and output { "ops": [...] }.',
                prunedCatalog,
              ].join('\n'),
            },
            {
              role: 'user',
              content: `Failing ops:\n${JSON.stringify(finalOps, null, 2)}\n\nValidation error-path delta:\n${dryRun.errors.map((e) => `- ${e}`).join('\n')}`,
            },
          ],
          temperature: 0.1,
          maxTokens: 2000,
          responseFormat: { type: 'json_object' },
          timeoutMs: diffTimeoutMs,
          titleHeader: 'Space Mango Diff Repair',
          env,
          fetchImpl,
        });
        totalFallback += repairRes.fallbackCount;
        totalLatency += repairRes.latencyMs;
        totalUsage = mergeUsageMeta(totalUsage, repairRes.usage);
        if (repairRes.ok) {
          const repairedParsed = extractJsonFromModelText(repairRes.content);
          const repairedRaw = Array.isArray(repairedParsed)
            ? repairedParsed
            : (Array.isArray(repairedParsed?.ops) ? repairedParsed.ops : []);
          const repairedOps = normalizeDiffOps(repairedRaw);
          if (repairedOps.length > 0) {
            const repairedDryRun = dryRunDiffOps(docV1, repairedOps);
            if (repairedDryRun.valid || repairedDryRun.errors.length < dryRun.errors.length) {
              finalOps = repairedOps;
            }
          }
        }
      }
    }

    return attachLlmMeta(finalOps, {
      provider: res.provider || null,
      modelUsed: res.modelUsed,
      fallbackCount: totalFallback,
      repairCount,
      latencyMs: totalLatency,
      usage: totalUsage,
      promptChars: systemPrompt.length,
      catalogChars: prunedCatalog.length,
      outlineChars: outline.length,
    });
  } catch (err) {
    if (env?.NODE_ENV !== 'test') {
      console.warn('[builder] synthesizeAppSpecDiff exception:', err?.message || String(err));
    }
    return attachLlmMeta([], { provider: null, modelUsed: null, fallbackCount: 0, latencyMs: 0, usage: null });
  }
}
