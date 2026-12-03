/**
 * Deterministic Intent-to-Capability-Bundle & Block Router (#5, #24)
 *
 * Classifies natural-language Space goals into a validated capability bundle and
 * registered BlockType selection sourced strictly from `@space-mango/spec`
 * (`VALID_BLOCK_TYPES`), enforcing explicit disambiguation between contrast pairs:
 *   - timeline vs dependency-gantt
 *   - calendar (month/week) vs calendar (mode: "agenda")
 *   - card-link vs relation field
 *   - quick-log vs capture-queue
 *   - image field vs attachments field
 */

import { VALID_BLOCK_TYPES } from '@space-mango/spec';

const REGISTERED_BLOCK_SET = new Set(VALID_BLOCK_TYPES);

function assertRegistered(blockTypes) {
  return blockTypes.filter((type) => REGISTERED_BLOCK_SET.has(type));
}

export const CAPABILITY_BUNDLES = Object.freeze({
  dependency_plan: {
    id: 'dependency_plan',
    primaryBlock: 'dependency-gantt',
    recommendedBlocks: assertRegistered(['metric-row', 'dependency-gantt', 'table']),
    calendarMode: null,
    fieldHints: ['date', 'date', 'string'],
    description: 'Task schedule with start/end dates and predecessor dependencies.',
  },
  simple_timeline: {
    id: 'simple_timeline',
    primaryBlock: 'timeline',
    recommendedBlocks: assertRegistered(['metric-row', 'timeline', 'table']),
    calendarMode: null,
    fieldHints: ['date', 'string'],
    description: 'Simple chronological milestones or event history without task dependencies.',
  },
  calendar_agenda: {
    id: 'calendar_agenda',
    primaryBlock: 'calendar',
    recommendedBlocks: assertRegistered(['metric-row', 'calendar', 'table']),
    calendarMode: 'agenda',
    fieldHints: ['datetime', 'string', 'boolean'],
    description: 'Agenda/schedule with recurring events and opt-in reminders.',
  },
  calendar_grid: {
    id: 'calendar_grid',
    primaryBlock: 'calendar',
    recommendedBlocks: assertRegistered(['metric-row', 'calendar', 'table']),
    calendarMode: 'month',
    fieldHints: ['date', 'string'],
    description: 'Month/week date grid for bookings or dated plans.',
  },
  spatial_coordinates: {
    id: 'spatial_coordinates',
    primaryBlock: 'map',
    recommendedBlocks: assertRegistered(['metric-row', 'map', 'table']),
    calendarMode: null,
    fieldHints: ['number', 'number', 'string'],
    description: 'Explicit latitude/longitude coordinate plotting with list fallback.',
  },
  capture_triage: {
    id: 'capture_triage',
    primaryBlock: 'capture-queue',
    recommendedBlocks: assertRegistered(['metric-row', 'capture-queue', 'table']),
    calendarMode: null,
    fieldHints: ['string', 'string', 'datetime'],
    description: 'Intake & review queue for classifying, assigning, deferring, or resolving items.',
  },
  habit_quick_log: {
    id: 'habit_quick_log',
    primaryBlock: 'quick-log',
    recommendedBlocks: assertRegistered(['streak-badge', 'quick-log', 'table']),
    calendarMode: null,
    fieldHints: ['date', 'number', 'boolean'],
    description: 'One-tap personal habit or daily metric logging.',
  },
  spaced_learning: {
    id: 'spaced_learning',
    primaryBlock: 'spaced-review',
    recommendedBlocks: assertRegistered(['metric-row', 'spaced-review', 'table']),
    calendarMode: null,
    fieldHints: ['string', 'textarea', 'date'],
    description: 'Spaced-repetition study deck with deterministic UTC review intervals.',
  },
  time_tracking: {
    id: 'time_tracking',
    primaryBlock: 'time-tracker',
    recommendedBlocks: assertRegistered(['metric-row', 'time-tracker', 'table']),
    calendarMode: null,
    fieldHints: ['string', 'number', 'string'],
    description: 'Durable start/stop session timer with server-calculated elapsed totals.',
  },
  pipeline_board: {
    id: 'pipeline_board',
    primaryBlock: 'kanban',
    recommendedBlocks: assertRegistered(['metric-row', 'kanban', 'table']),
    calendarMode: null,
    fieldHints: ['string', 'string', 'date'],
    description: 'Stage-based board grouping records across status columns.',
  },
  visual_catalog: {
    id: 'visual_catalog',
    primaryBlock: 'gallery',
    recommendedBlocks: assertRegistered(['filter-bar', 'gallery', 'table']),
    calendarMode: null,
    fieldHints: ['string', 'image', 'tags', 'rating'],
    description: 'Visual card gallery with optional cover image, tags, and ratings.',
  },
  compact_records: {
    id: 'compact_records',
    primaryBlock: 'table',
    recommendedBlocks: assertRegistered(['metric-row', 'filter-bar', 'table']),
    calendarMode: null,
    fieldHints: ['string', 'number', 'string'],
    description: 'Compact scannable record table with 320px list fallback and shared detail.',
  },
  living_doc_space: {
    id: 'living_doc_space',
    primaryBlock: 'living-doc',
    recommendedBlocks: assertRegistered(['columns', 'living-doc', 'table']),
    calendarMode: null,
    fieldHints: ['string', 'boolean'],
    description: 'Narrative guide or checklist paired with live structured tracking.',
  },
  card_navigation: {
    id: 'card_navigation',
    primaryBlock: 'card-link',
    recommendedBlocks: assertRegistered(['card-link', 'metric-row', 'table']),
    calendarMode: null,
    fieldHints: ['string'],
    description: 'Shortcut links navigating between Cards and Views inside a Space.',
  },
  travel_itinerary: {
    id: 'travel_itinerary',
    primaryBlock: 'timeline',
    recommendedBlocks: assertRegistered(['timeline', 'gallery', 'checklist', 'chart', 'living-doc']),
    calendarMode: null,
    fieldHints: ['date', 'string', 'currency', 'tags'],
    description: 'Day-by-day trip itinerary timeline paired with places gallery, packing checklist, and trip budget breakdown.',
  },
  finance_budget: {
    id: 'finance_budget',
    primaryBlock: 'chart',
    recommendedBlocks: assertRegistered(['metric-row', 'progress-bar', 'chart', 'quick-log', 'table']),
    calendarMode: null,
    fieldHints: ['currency', 'date', 'string'],
    description: 'Category spending chart, budget cap progress bar, 1-tap expense quick-log, and ledger.',
  },
  wellness_nutrition: {
    id: 'wellness_nutrition',
    primaryBlock: 'quick-log',
    recommendedBlocks: assertRegistered(['streak-badge', 'quick-log', 'progress-bar', 'calendar', 'checklist']),
    calendarMode: null,
    fieldHints: ['date', 'number', 'tags', 'boolean'],
    description: 'Streak tracker, 1-tap workout/meal quick-log, weekly goal progress bar, and prep checklist.',
  },
  event_planning: {
    id: 'event_planning',
    primaryBlock: 'checklist',
    recommendedBlocks: assertRegistered(['timeline', 'checklist', 'poll', 'kanban', 'living-doc']),
    calendarMode: null,
    fieldHints: ['date', 'boolean', 'currency', 'string'],
    description: 'Run-of-show timeline, interactive readiness checklist, collaborative group poll, and vendor/task board.',
  },
  project_execution: {
    id: 'project_execution',
    primaryBlock: 'kanban',
    recommendedBlocks: assertRegistered(['kanban', 'progress-bar', 'chart', 'checklist', 'living-doc']),
    calendarMode: null,
    fieldHints: ['string', 'progress', 'date', 'tags'],
    description: 'Stage-based execution board, milestone progress bar, workload chart, and launch runbook.',
  },
  curation_library: {
    id: 'curation_library',
    primaryBlock: 'gallery',
    recommendedBlocks: assertRegistered(['gallery', 'filter-bar', 'quick-log', 'chart']),
    calendarMode: null,
    fieldHints: ['string', 'rating', 'tags', 'textarea'],
    description: 'Rated visual collection gallery with facet filter bar, quick-add capture, and rating/genre breakdown.',
  },
});

const ROUTE_RULES = [
  {
    bundleId: 'spaced_learning',
    test: (t) =>
      /\b(spaced\s*(repetition|review)|flash\s*cards?|anki|active\s*recall|study\s*deck|vocab(ulary)?\s*drill|memoriz(e|ation)\s*(cards?|deck|schedule)|review\s*intervals?|due\s*cards?\s*queue)\b/i.test(
        t
      ),
    contrastReason: 'Selected spaced-review for active recall / interval-based study instead of a static table or checklist.',
  },
  {
    bundleId: 'time_tracking',
    test: (t) =>
      /\b(time\s*track(er|ing)?|stopwatch|start[\s/-]+stop\s*timer|clock\s*(in|out)|billable\s*(hours?|time|timer)|pomodoro\s*timer|session\s*timer|track\s*(my\s*)?(hours?|work\s*sessions?|elapsed\s*time)|timesheet\s*timer)\b/i.test(
        t
      ),
    contrastReason: 'Selected time-tracker for live start/stop duration sessions instead of quick-log.',
  },
  {
    bundleId: 'dependency_plan',
    test: (t) =>
      /\b(gantt|dependenc(y|ies)|predecessor|blocked[\s-]*by|blocker\s*chain|task\s*dependencies|sequenced\s*tasks?\s*with\s*(start|end)|critical\s*sequence|waterfall\s*schedule|phase\s*dependencies)\b/i.test(
        t
      ),
    contrastReason: 'Selected dependency-gantt because predecessor/dependency links between start-end tasks were requested (distinct from simple timeline).',
  },
  {
    bundleId: 'spatial_coordinates',
    test: (t) =>
      /\b(lat(itude)?\s*(and|&|\/|,)?\s*lon(g|gitude)?|gps\s*(coordinates?|pins?|points?|stops?)|coordinate[\s-]*only\s*map|plot\s*coordinates|map\s*(with\s*)?(lat|lng|coordinates?|pins?)|field\s*stops?\s*(with\s*)?(gps|coordinates?|map)|geo[\s-]*coordinates?)\b/i.test(
        t
      ) && !/\b(geocod(e|ing)|street\s*address\s*only|no\s*coordinates)\b/i.test(t),
    contrastReason: 'Selected coordinate-only map because explicit latitude/longitude coordinates were requested (never geocodes addresses).',
  },
  {
    bundleId: 'capture_triage',
    test: (t) =>
      /\b(capture\s*(and|&)?\s*review\s*queue|triage\s*(queue|inbox|board|requests?)|intake\s*(queue|inbox)|review\s*queue|classify\s*(and|&)?\s*(assign|defer|resolve)|unclassified\s*(items?|requests?|leads?|inbox)|inbox\s*to\s*(triage|classify|assign|convert))\b/i.test(
        t
      ),
    contrastReason: 'Selected capture-queue for intake classification, assignment, deferral, and resolution (distinct from quick-log).',
  },
  {
    bundleId: 'calendar_agenda',
    test: (t) =>
      /\b(agenda(\s*mode|\s*view)?|recurring\s*(events?|appointments?|meetings?|reminders?|shifts?)|daily\s*agenda|weekly\s*agenda|upcoming\s*agenda|reminder(s)?\s*(for|on)\s*(events?|appointments?|schedule|meds?|bills?)|appointment\s*reminders?|repeat(s|ing)?\s*(daily|weekly|monthly))\b/i.test(
        t
      ),
    contrastReason: 'Selected calendar in agenda mode with recurrence/reminders enabled.',
  },
  {
    bundleId: 'calendar_grid',
    test: (t) =>
      /\b(calendar|appointments?|bookings?\s*schedule|event\s*schedule|monthly\s*schedule|content\s*calendar|shift\s*calendar)\b/i.test(
        t
      ),
    contrastReason: 'Selected calendar for date-based scheduling.',
  },
  {
    bundleId: 'simple_timeline',
    test: (t) =>
      /\b(timeline|milestone(s)?\s*(tracker|list|roadmap|history)?|chronological\s*(history|events?|log)|launch\s*milestones?|trip\s*itinerary\s*timeline|life\s*events?\s*timeline)\b/i.test(
        t
      ),
    contrastReason: 'Selected timeline for chronological milestones without predecessor dependencies.',
  },
  {
    bundleId: 'habit_quick_log',
    test: (t) =>
      /\b(quick[\s-]*log|one[\s-]*tap\s*log|daily\s*habit|water\s*intake|streak\s*(counter|tracker)|mood\s*check[\s-]*in|workout\s*quick\s*log|tap\s*to\s*log)\b/i.test(
        t
      ),
    contrastReason: 'Selected quick-log + streak-badge for one-tap personal logging (distinct from capture-queue).',
  },
  {
    bundleId: 'card_navigation',
    test: (t) =>
      /\b(jump\s*to\s*(another\s*)?card|card[\s-]*link|link\s*between\s*cards|navigate\s*to\s*(the\s*)?(card|view)|shortcut\s*to\s*(another\s*)?card)\b/i.test(
        t
      ) && !/\b(link\s*records?|related\s*records?|relation\s*(picker|field)|foreign\s*key|many[\s-]*to[\s-]*many|one[\s-]*to[\s-]*many)\b/i.test(t),
    contrastReason: 'Selected card-link for intra-Space Card/View navigation (distinct from record relation fields).',
  },
  {
    bundleId: 'pipeline_board',
    test: (t) =>
      /\b(kanban|pipeline\s*board|columns?\s*by\s*(stage|status)|move\s*cards?\s*across\s*stages|sprint\s*board)\b/i.test(
        t
      ),
    contrastReason: 'Selected kanban board for stage-based workflow.',
  },
  {
    bundleId: 'visual_catalog',
    test: (t) =>
      /\b(gallery|photo\s*(grid|catalog|board|album)|recipe\s*(cards?|catalog|photos?)|mood\s*board|portfolio\s*grid|visual\s*catalog|place\s*photos?)\b/i.test(
        t
      ) && !/\b(private\s*attachments?|pdf\s*attachments?|upload\s*(receipts?|invoices?|contracts?|documents?|files?))\b/i.test(t),
    contrastReason: 'Selected gallery for visual image-led browsing (distinct from private record attachments).',
  },
  {
    bundleId: 'living_doc_space',
    test: (t) =>
      /\b(living\s*doc|guide\s*and\s*checklist|handbook|runbook|wiki\s*notes?|meeting\s*notes?\s*doc)\b/i.test(t),
    contrastReason: 'Selected living-doc paired with structured tracking.',
  },
  {
    bundleId: 'travel_itinerary',
    test: (t) =>
      /\b(trip|travel|vacation|getaway|itinerary|holiday|road\s*trip|weekend\s+in|flight|hotel|sightseeing|backpacking|city\s*guide)\b/i.test(
        t
      ),
    contrastReason: 'Selected travel_itinerary (timeline + gallery + packing checklist + budget chart) instead of generic table.',
  },
  {
    bundleId: 'finance_budget',
    test: (t) =>
      /\b(budget|expense|expenses|spending|finance|financial|savings|subscription|subscriptions|bills?|split\s*cost|invoice|invoices|net\s*worth|cash\s*flow|ledger)\b/i.test(
        t
      ) && !/\b(compact|dense\s*(records?|table|scan))\b/i.test(t),
    contrastReason: 'Selected finance_budget (progress-bar + chart + quick-log + metric-row) instead of plain table.',
  },
  {
    bundleId: 'wellness_nutrition',
    test: (t) =>
      /\b(workout|fitness|gym|exercise|training|running|marathon|meal\s*plan|nutrition|macro|macros|calorie|calories|diet|sleep|meditation|wellness|hydration|yoga)\b/i.test(
        t
      ),
    contrastReason: 'Selected wellness_nutrition (streak-badge + quick-log + progress-bar + calendar/checklist) instead of plain table.',
  },
  {
    bundleId: 'event_planning',
    test: (t) =>
      /\b(wedding|party|birthday|conference|offsite|retreat|meetup|dinner\s*party|reunion|festival|baby\s*shower|hosting|guest\s*list)\b/i.test(
        t
      ),
    contrastReason: 'Selected event_planning (timeline + checklist + poll + kanban) instead of plain table.',
  },
  {
    bundleId: 'curation_library',
    test: (t) =>
      /\b(books?|reading|movies?|films?|watchlist|shows?|restaurants?|cafes?|coffee\s*shops?|recipes?|cookbook|gifts?|wishlist|vinyl|music|albums?|games?|courses?|bookmarks?)\b/i.test(
        t
      ) && !/\b(compact|dense\s*(records?|table)|table\s+of)\b/i.test(t),
    contrastReason: 'Selected curation_library (gallery + filter-bar + rating chart + quick-log) instead of plain table.',
  },
  {
    bundleId: 'project_execution',
    test: (t) =>
      /\b(project|launch|roadmap|crm|deals?|sales|pipeline|clients?|hiring|recruiting|candidates?|bugs?|issues?|campaign|content|editorial|okr|startup|sprint)\b/i.test(
        t
      ) && !/\b(compact|dense\s*(records?|table))\b/i.test(t),
    contrastReason: 'Selected project_execution (kanban + progress-bar + chart + checklist) instead of plain table.',
  },
];

export function detectFieldExtensions(prompt) {
  const text = String(prompt || '');
  const extensions = [];
  if (
    /\b(related\s*records?|relation\s*(picker|field)|link\s*(customers?|orders?|tasks?|projects?|records?|contacts?|invoices?)\s*(to|with)|one[\s-]*to[\s-]*many|one[\s-]*to[\s-]*one|linked\s*(items?|records?))\b/i.test(
      text
    )
  ) {
    extensions.push('relation');
  }
  if (
    /\b(private\s*attachments?|record\s*attachments?|attach\s*(files?|pdfs?|receipts?|contracts?|invoices?|documents?)|upload\s*(receipts?|pdfs?|files?|documents?|contracts?)|file\s*attachments?|safe\s*preview)\b/i.test(
      text
    )
  ) {
    extensions.push('attachments');
  }
  return extensions;
}

export function routePromptToBlockBundle(prompt) {
  const text = String(prompt || '').trim();
  const fieldExtensions = detectFieldExtensions(text);
  const compactRequested = /\b(compact|dense\s*(records?|table|scan)|narrow\s*screen|320px|quick\s*scan\s*list|record\s*detail)\b/i.test(
    text
  );

  for (const rule of ROUTE_RULES) {
    if (rule.test(text)) {
      const bundle = CAPABILITY_BUNDLES[rule.bundleId];
      return {
        bundleId: bundle.id,
        primaryBlock: bundle.primaryBlock,
        recommendedBlocks: [...bundle.recommendedBlocks],
        calendarMode: bundle.calendarMode,
        tableDensity: compactRequested ? 'compact' : 'comfortable',
        fieldExtensions,
        contrastReason: rule.contrastReason,
      };
    }
  }

  const fallback = CAPABILITY_BUNDLES.compact_records;
  return {
    bundleId: fallback.id,
    primaryBlock: fallback.primaryBlock,
    recommendedBlocks: [...fallback.recommendedBlocks],
    calendarMode: null,
    tableDensity: compactRequested ? 'compact' : 'comfortable',
    fieldExtensions,
    contrastReason: 'Selected compact_records default (metric-row + filter-bar + table with shared detail).',
  };
}

export function formatRoutingHintForPrompt(prompt) {
  const route = routePromptToBlockBundle(prompt);
  const parts = [
    `Pre-routed capability bundle: "${route.bundleId}"`,
    `Primary block: "${route.primaryBlock}"`,
    `Recommended block set: [${route.recommendedBlocks.map((b) => `"${b}"`).join(', ')}]`,
  ];
  if (route.calendarMode) parts.push(`Calendar mode: "${route.calendarMode}"`);
  if (route.tableDensity === 'compact') parts.push('Table density: "compact"');
  if (route.fieldExtensions.length) {
    parts.push(`Recommended special field types: [${route.fieldExtensions.map((f) => `"${f}"`).join(', ')}]`);
  }
  parts.push(`Reason: ${route.contrastReason}`);
  return parts.join(' | ');
}
