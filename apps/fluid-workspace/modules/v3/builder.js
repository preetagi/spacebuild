import {
  applyAppSpecDiff,
  generateBuilderBlockCatalog,
  VALID_BLOCK_TYPES,
  validateSpaceDocumentV3,
} from '@space-mango/spec';
import { selectAppIcon } from '../../resources/app-icon-catalog.js';
import {
  callOpenRouterWithFallback,
  DEFAULT_BUILDER_TIMEOUT_MS,
  resolveV3LlmConfig,
} from './nebula-llm.js';
import {
  formatRoutingHintForPrompt,
  routePromptToBlockBundle,
} from './intent-block-router.js';

export { selectAppIcon };

const VALID_VERSIONS = new Set(['3.1', '3.5', '3.6', '4.0']);
const VALID_THEMES = new Set(['cream', 'linen', 'studio', 'mono', 'mango', 'paper', 'forest', 'midnight', 'sage']);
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

function enrichEntityWorkspace({ eid, cardTitle, ent, queries, attachedDocId = null, docs = {}, firstAiTaskId = null }) {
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

  overviewBlocks.push(
    {
      id: `blk_table_${eid}`,
      schemaVersion: 1,
      type: 'table',
      props: {
        title: ent.label,
        entityId: eid,
        fieldIds,
        rowActions: ['edit', 'delete', 'open_detail'],
        showAttribution: true,
        searchable: true,
      },
    },
    {
      id: `blk_rxn_${eid}`,
      schemaVersion: 1,
      type: 'reaction-bar',
      props: { title: 'Team pulse', emojis: ['🥭', '🎉', '🔥', '👏'] },
    },
  );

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
  const samples = ['Priority Item', 'Scheduled Step', 'Completed Milestone'];
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const nowDt = now.toISOString();
  return samples.map((label, idx) => {
    const row = {};
    for (const [fid, f] of fields) {
      if (Array.isArray(f.options) && f.options.length > 0) {
        row[fid] = f.options[idx % f.options.length];
      } else if (f.type === 'currency') {
        row[fid] = (idx + 1) * 150;
      } else if (f.type === 'rating') {
        const maxR = Number.isFinite(f.maxRating) && f.maxRating > 0 ? f.maxRating : 5;
        row[fid] = Math.min(maxR, 3 + (idx % 3));
      } else if (f.type === 'progress') {
        row[fid] = Math.min(100, (idx + 1) * 30);
      } else if (f.type === 'number') {
        row[fid] = (idx + 1) * 250;
      } else if (f.type === 'date') {
        row[fid] = today;
      } else if (f.type === 'datetime') {
        row[fid] = nowDt;
      } else if (f.type === 'boolean') {
        row[fid] = idx === 2;
      } else if (f.type === 'tags') {
        row[fid] = idx === 0 ? ['Priority'] : idx === 1 ? ['Scheduled'] : ['Done'];
      } else if (f.type === 'email') {
        row[fid] = 'team@example.com';
      } else if (f.type === 'url') {
        row[fid] = 'https://example.com';
      } else if (f.type === 'image') {
        continue;
      } else if (f.type === 'textarea' || /note|comment|detail/i.test(f.slug || f.label || '')) {
        row[fid] = idx === 0 ? 'Edit or click status badge to update' : 'Starter example entry';
      } else {
        row[fid] = `${label} (${idx + 1})`;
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

function buildNeutralBlankSlate(title, icon = null, theme = 'cream', prompt = '') {
  const shortTitle = deriveShortCardTitle(title, 'Tracker');
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24) || 'workspace';
  const entId = `ent_${slug}_items`;
  const docId = `doc_${slug}_notes`;
  const cardId = `crd_${slug}_main`;
  const routed = routePromptToBlockBundle(prompt || title);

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

  const entDef = {
    slug: `${slug}_items`,
    label: `${shortTitle} Items`,
    fields,
  };
  const docs = {
    [docId]: {
      title: `${shortTitle} Notes`,
      initialMarkdown: `## ${shortTitle} Guide\n- [ ] Review initial priorities\n- [ ] Customize fields or add entries`,
    },
  };
  const queries = {};
  const { views, totalQryId } = enrichEntityWorkspace({
    eid: entId,
    cardTitle: shortTitle,
    ent: entDef,
    queries,
    attachedDocId: docId,
    docs,
  });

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
  }

  const defaultViewId = views[0]?.id || 'vw_overview';

  return {
    format: 'space-mango-document',
    version: '4.0',
    name: title,
    subtitle: 'Living Agentic Space',
    headline: 'Your personalized workspace',
    icon: icon || selectAppIcon(title),
    theme: typeof theme === 'string' && VALID_THEMES.has(theme) ? theme : 'cream',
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
        social: { reactionsEnabled: true, celebrateMilestones: true },
        defaultViewId,
        views,
      },
    ],
    seedRecords: {
      [entId]: buildStarterRowsForEntity(entId, entDef),
    },
  };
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

function normalizeFieldDefinition(rawField, slug) {
  const type = normalizeFieldType(rawField.type);
  const def = {
    slug,
    type,
    label: String(rawField.label || rawField.name || slug).trim() || slug,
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
    rawFields.forEach((f, idx) => {
      if (!f || typeof f !== 'object') return;
      const slug = String(f.slug || f.name || f.id || `field_${idx + 1}`).toLowerCase().replace(/[^a-z0-9_]+/g, '_');
      const fid = f.id && String(f.id).startsWith('fld_') ? String(f.id) : `fld_${slug}`;
      out[fid] = normalizeFieldDefinition(f, slug);
    });
  } else if (rawFields && typeof rawFields === 'object') {
    for (const [k, v] of Object.entries(rawFields)) {
      if (!v || typeof v !== 'object') continue;
      const slug = String(v.slug || v.name || k.replace(/^fld_/, '')).toLowerCase().replace(/[^a-z0-9_]+/g, '_');
      const fid = k.startsWith('fld_') ? k : `fld_${slug}`;
      out[fid] = normalizeFieldDefinition(v, slug);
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

function normalizeSingleBlock(rawBlock, {
  viewId,
  bIdx,
  usedBlockIds,
  viewEntityId,
  cardPrimaryEntityId,
  entities,
  queries,
  primaryQueryByEntity,
  aiTasks,
}) {
  if (!isPlainObject(rawBlock)) return null;
  const type = normalizeBlockType(rawBlock.type);
  if (!type) return null;

  let blockId = isNonEmptyString(rawBlock.id) ? rawBlock.id.trim() : `blk_${viewId}_${bIdx + 1}`;
  if (usedBlockIds.has(blockId)) {
    blockId = `${blockId}_${bIdx + 1}`;
  }
  usedBlockIds.add(blockId);

  const schemaVersion =
    Number.isInteger(rawBlock.schemaVersion) && rawBlock.schemaVersion >= 1 ? rawBlock.schemaVersion : 1;

  const props = isPlainObject(rawBlock.props) ? { ...rawBlock.props } : {};
  if ('condition' in props && typeof props.condition === 'string') {
    delete props.condition;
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

  // Chart repair: ensure xFieldId exists when targetEnt is present
  if (type === 'chart' && targetEnt && !props.xFieldId) {
    const fieldEntries = Object.entries(targetEnt.fields || {});
    const bestX =
      fieldEntries.find(([, f]) => Array.isArray(f.options) && f.options.length > 0) ||
      fieldEntries.find(([, f]) => f.type === 'date' || f.type === 'datetime') ||
      fieldEntries[0];
    if (bestX) {
      props.xFieldId = bestX[0];
    }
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
        aiTasks,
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

  // Repair detailViewId references within this card
  const finalViewIdSet = new Set(normalizedViews.map((v) => v.id));
  for (const v of normalizedViews) {
    for (const blk of v.blocks) {
      if (blk.props?.detailViewId && !finalViewIdSet.has(blk.props.detailViewId)) {
        delete blk.props.detailViewId;
      }
    }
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
        Array.isArray(rc.views) && rc.views.some((v) => Array.isArray(v?.blocks) && v.blocks.length > 0);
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

      const rawViews = Array.isArray(rc.views) ? rc.views : [];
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

  // Repair dangling card-link targetCardId & targetViewId references across all normalized cards
  const cardViewMap = new Map(cards.map((c) => [c.id, new Set((c.views || []).map((v) => v.id))]));
  for (const card of cards) {
    const ownViews = cardViewMap.get(card.id) || new Set();
    for (const view of card.views || []) {
      for (const blk of view.blocks || []) {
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
      }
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
        (c.views || []).some((v) =>
          (v.blocks || []).some((b) =>
            ['calendar', 'gallery', 'timeline', 'progress-bar', 'poll', 'custom-widget', 'space-embed'].includes(b.type)
          )
        )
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
  Object.defineProperty(target, '_llmMeta', {
    value: {
      provider: meta?.provider ?? null,
      modelUsed: meta?.modelUsed ?? null,
      fallbackCount: Number(meta?.fallbackCount ?? 0),
      repairCount: Number(meta?.repairCount ?? 0),
      latencyMs: Number(meta?.latencyMs ?? 0),
      usage: meta?.usage ?? null,
    },
    enumerable: false,
    configurable: true,
  });
  return target;
}

export async function synthesizeSpaceDocument({
  prompt,
  name = null,
  icon = null,
  theme = null,
  env = process.env,
  fetchImpl = globalThis.fetch,
}) {
  const config = resolveV3LlmConfig(env);
  const title = deriveTitle(prompt, name);
  const selectedIcon = icon || selectAppIcon(prompt || title);

  if (!config.configured) {
    return attachLlmMeta(buildNeutralBlankSlate(title, selectedIcon, theme || 'cream', prompt || title), {
      provider: null,
      modelUsed: null,
      fallbackCount: 0,
      latencyMs: 0,
      usage: null,
    });
  }

  const routingHint = formatRoutingHintForPrompt(prompt || title);

  const systemPrompt = [
    'You are the Space & Card Builder Sub-Agent for Space Mango V4.0.',
    'Output ONLY a compact, single-line valid JSON SpaceDocument object (no markdown fences, no commentary, no pretty-printing whitespace).',
    'Design a rich, delightful multi-card Space with 2 to 3 distinct bespoke Cards tailored strictly to the user goal:',
    '  - Card 1: Primary multi-view workspace Card (e.g. Overview with metric-row KPIs + fitting visual block like calendar/kanban/chart/gallery/timeline + filter-bar + compact table, plus a Board/Calendar/Chart view and an Add Entry form view).',
    '  - Card 2: Companion domain Card whenever the goal has a second natural facet (for example a dedicated secondary entity tracker, schedule, budget, checklist, or quick-log card with its own bespoke fields and views).',
    '  - Card 3 (or Card 2): A dedicated Living Doc Card (kind: "doc", docId: "doc_...") containing a practical ## guide, tips, and - [ ] interactive checklist tailored to the goal.',
    'Populate 3-4 realistic, domain-authentic editable starter records (`seedRecords`) for each entity so the Space feels immediately alive and useful.',
    `Routing Guidance: ${routingHint}`,
    'Schema:',
    '- format: "space-mango-document", version: "4.0"',
    '- name (2-5 words), subtitle, headline, theme ("cream" | "linen" | "studio" | "mono" | "mango" | "paper" | "forest" | "midnight"), remixable: true',
    '- outcomes: 2-3 short strings',
    '- entities: { "ent_<slug>": { slug, label, fields: { "fld_<slug>": { slug, type, label, required?, options?, currencyCode?, maxRating?, step?, placeholder?, relationTargetEntityId?, relationCardinality? } } } }',
    '  Supported 15 field types: "string", "textarea", "number", "currency", "rating", "progress", "boolean", "date", "datetime", "email", "url", "tags", "image", "relation", "attachments".',
    '  Include domain `options` (3-4 statuses/stages/categories) AND fitting `currency`/`number`/`rating`/`progress`/`date` fields so KPIs, charts, calendars, boards, galleries, or timelines shine.',
    '- docs: { "doc_<slug>": { title, initialMarkdown } } — concise ## sections and - [ ] checklist items.',
    '- queries: { "qry_<slug>": { entityId, aggregate: "count"|"sum"|"avg"|"min"|"max", fieldId?, filter? } }',
    '- cards: [ { id, title (2-4 words), subtitle, icon, kind?: "app"|"doc", docId?, defaultViewId, views: [ { id, label, kind: "overview"|"log"|"doc"|"board"|"detail", entityId?, docId?, blocks: [ { id, schemaVersion: 1, type, props, children? } ] } ] } ]',
    'Block Catalog (generated from @space-mango/spec):',
    generateBuilderBlockCatalog(),
    '  Compose bespoke views that genuinely fit the goal (e.g. calendar agenda for recurring schedules/plans, kanban for stages/statuses, chart for totals/breakdowns, dependency-gantt for predecessor dependencies, map for explicit lat/lng coordinates, capture-queue for triage inboxes, spaced-review for flashcards, time-tracker for live sessions, gallery for visual items, timeline for milestones, quick-log + streak-badge for habits, filter-bar above compact table).',
    '- seedRecords: { "<entId>": [ { "<fldId>": <value>, ... }, ... ] } — 3-4 authentic starter entries per entity.',
    '- ZERO hardcoded app categories. Every entity, field, card, block, doc, and starter entry must directly fit the user goal.',
  ].join('\n');

  const syncAttemptTimeoutMs = Math.min(
    DEFAULT_BUILDER_TIMEOUT_MS,
    Math.max(8_000, Number(env?.BUILDER_SYNC_TIMEOUT_MS || 35_000) || 35_000),
  );
  const totalBudgetMs = Math.max(syncAttemptTimeoutMs + 25_000, Number(env?.BUILDER_TOTAL_TIMEOUT_MS || 65_000) || 65_000);
  const totalAbortSignal = AbortSignal.timeout(totalBudgetMs);

  try {
    const res = await callOpenRouterWithFallback({
      kind: 'builder',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `Synthesize a rich multi-card Space for: "${prompt || title}". Title: "${title}". Icon: "${selectedIcon}".` },
      ],
      temperature: 0.2,
      maxTokens: 10000,
      responseFormat: { type: 'json_object' },
      timeoutMs: syncAttemptTimeoutMs,
      abortSignal: totalAbortSignal,
      titleHeader: 'Space Mango Builder',
      env,
      fetchImpl,
    });

    if (!res.ok) {
      if (env?.NODE_ENV !== 'test') {
        console.warn('[builder] synthesizeSpaceDocument LLM failed; falling back to neutral slate:', JSON.stringify(res.attempts || []));
      }
      return attachLlmMeta(buildNeutralBlankSlate(title, selectedIcon, theme || 'cream', prompt || title), {
        provider: null,
        modelUsed: null,
        fallbackCount: res.fallbackCount,
        latencyMs: res.latencyMs,
        usage: null,
      });
    }

    const parsed = extractJsonFromModelText(res.content);
    if (!parsed) {
      if (env?.NODE_ENV !== 'test') {
        console.warn('[builder] synthesizeSpaceDocument could not parse JSON from model:', res.modelUsed);
      }
    }
    const doc = normalizeSynthesizedDocument(parsed, { title, icon: selectedIcon, theme });
    return attachLlmMeta(doc, {
      provider: res.provider || null,
      modelUsed: res.modelUsed,
      fallbackCount: res.fallbackCount,
      repairCount: 0,
      latencyMs: res.latencyMs,
      usage: res.usage,
    });
  } catch (err) {
    if (env?.NODE_ENV !== 'test') {
      console.warn('[builder] synthesizeSpaceDocument exception; falling back to neutral slate:', err?.message || String(err));
    }
    return attachLlmMeta(buildNeutralBlankSlate(title, selectedIcon, theme || 'cream', prompt || title), {
      provider: null,
      modelUsed: null,
      fallbackCount: 0,
      latencyMs: 0,
      usage: null,
    });
  }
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

  const systemPrompt = [
    'You are the Space & Card Builder Sub-Agent for Space Mango V4.0.',
    'Output ONLY a compact, single-line valid JSON object { "ops": [...] } of additive AppSpecDiffOp objects evolving the Space (no pretty-printing whitespace).',
    'STRICT INVARIANT: Additive-only for data schemas. ZERO drop_entity, drop_field, drop_doc, or delete_* ops allowed.',
    'When the user asks to make the Space/app better, improve it, or add more cards/experience:',
    '  - Enrich the Space into a genuinely multi-card workspace (aim for 2-3 cohesive bespoke Cards total).',
    '  - Add domain-specific typed fields (add_field: currency, number, rating, progress, date, tags, options) where helpful.',
    '  - Add meaningful KPI queries (upsert_query) and rich visual blocks (insert_block or upsert_view: metric-row, chart, calendar, kanban, filter-bar, quick-log, gallery, timeline).',
    '  - Add 1-2 complementary bespoke Cards (add_card) — e.g., a second domain entity tracker/planner card, an insights/schedule card, and/or a dedicated Living Doc guide/checklist card (upsert_doc + add_card with kind: "doc").',
    '  - Every add_card MUST include id, title (2-4 words), icon, schemaVersion: 1, permissions: { owner: "shape", editor: "shape", member: "use", viewer: "view" }, defaultViewId, and views: [ { id, label, kind, entityId?, docId?, blocks: [...] } ].',
    '  - Keep all existing entities, fields, and records completely intact.',
    'Supported ops: update_meta, add_entity, add_field, update_field_meta, upsert_doc, upsert_query, upsert_action, upsert_approval_rule, remove_approval_rule, upsert_ai_task, add_card, update_card_meta, upsert_view, upsert_custom_widget, insert_block, update_block, move_block, remove_block, reorder_cards.',
    'Supported 15 field types: "string", "textarea", "number", "currency", "rating", "progress", "boolean", "date", "datetime", "email", "url", "tags", "image", "relation", "attachments".',
    'Block Catalog (generated from @space-mango/spec):',
    generateBuilderBlockCatalog(),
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
        { role: 'user', content: `Base AppSpec:\n${JSON.stringify(docV1, null, 2)}\n\nUser modification request:\n"${prompt}"` },
      ],
      temperature: 0.15,
      maxTokens: 8000,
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
                'Block Catalog (generated from @space-mango/spec):',
                generateBuilderBlockCatalog(),
              ].join('\n'),
            },
            {
              role: 'user',
              content: `Failing ops:\n${JSON.stringify(finalOps, null, 2)}\n\nValidation error-path delta:\n${dryRun.errors.map((e) => `- ${e}`).join('\n')}`,
            },
          ],
          temperature: 0.1,
          maxTokens: 3200,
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
    });
  } catch (err) {
    if (env?.NODE_ENV !== 'test') {
      console.warn('[builder] synthesizeAppSpecDiff exception:', err?.message || String(err));
    }
    return attachLlmMeta([], { provider: null, modelUsed: null, fallbackCount: 0, latencyMs: 0, usage: null });
  }
}
