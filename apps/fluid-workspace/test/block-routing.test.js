import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateBuilderBlockCatalog,
  getBuilderBlockCatalogEntries,
  VALID_BLOCK_TYPES,
  validateSpaceDocumentV3,
} from '@space-mango/spec';
import {
  CAPABILITY_BUNDLES,
  routePromptToBlockBundle,
} from '../modules/v3/intent-block-router.js';
import { synthesizeSpaceDocument } from '../modules/v3/builder.js';

const BLOCK_ROUTING_EVAL_CASES = [
  // 20 cases: dependency-gantt (positive + contrast vs timeline)
  ...Array.from({ length: 14 }, (_, i) => ({
    category: 'dependency-gantt',
    prompt: [
      'Build a kitchen remodel Gantt chart with task dependencies and start/end dates',
      'Project schedule with predecessor tasks and blocked-by chains',
      'Launch plan Gantt showing task dependencies and milestones',
      'Construction phases with predecessor links and blocker chain',
      'Software release waterfall schedule with phase dependencies',
      'Event setup Gantt with sequenced tasks and start/end dates',
      'Office move dependency timeline with blocked-by tasks',
      'Product launch Gantt chart with task dependencies',
      'Book publishing schedule with predecessor tasks and milestones',
      'Home renovation dependency timeline where tiling is blocked by plumbing',
      'Marketing campaign Gantt with phase dependencies',
      'Client onboarding Gantt chart with task dependencies',
      'Warehouse buildout waterfall schedule with predecessor dependencies',
      'Film shoot schedule Gantt with blocked-by prep tasks',
    ][i],
    expectedPrimary: 'dependency-gantt',
  })),
  ...Array.from({ length: 6 }, (_, i) => ({
    category: 'dependency-gantt',
    contrast: 'timeline-not-gantt',
    prompt: [
      'Simple trip itinerary timeline with dates',
      'Company milestone history timeline',
      'Baby first year milestone tracker timeline',
      'Chronological history of home repairs timeline',
      'Career milestones timeline without dependencies',
      'Wedding day chronological events timeline',
    ][i],
    expectedPrimary: 'timeline',
  })),

  // 20 cases: calendar agenda/recurrence (positive + contrast)
  ...Array.from({ length: 14 }, (_, i) => ({
    category: 'calendar-agenda',
    prompt: [
      'Daily agenda for recurring therapy appointments with reminders',
      'Weekly agenda for recurring team meetings and reminders',
      'Upcoming agenda view for repeating monthly bill reminders',
      'Medication schedule with recurring reminders and daily agenda',
      'Recurring shifts calendar in agenda mode',
      'Family appointment reminders in a weekly agenda',
      'Personal agenda mode for recurring workouts',
      'Client call schedule with recurring events and reminders',
      'School pickup weekly agenda with recurring events',
      'Rent and utility recurring reminders agenda',
      'Pet medicine recurring reminders and upcoming agenda',
      'Dentist and doctor appointment reminders agenda view',
      'Weekly trash and recycling recurring reminders agenda',
      'Recurring standup meetings agenda with reminders',
    ][i],
    expectedPrimary: 'calendar',
    expectedCalendarMode: 'agenda',
  })),
  ...Array.from({ length: 6 }, (_, i) => ({
    category: 'calendar-agenda',
    contrast: 'calendar-grid',
    prompt: [
      'Monthly content calendar for blog posts',
      'Simple bookings schedule calendar for studio room',
      'Shift calendar for coffee shop baristas',
      'Monthly schedule calendar for guest house',
      'Event schedule calendar for community center',
      'Monthly calendar of local farmer markets',
    ][i],
    expectedPrimary: 'calendar',
    expectedCalendarMode: 'month',
  })),

  // 20 cases: coordinate-only map (positive + negative geocoding contrast)
  ...Array.from({ length: 14 }, (_, i) => ({
    category: 'map',
    prompt: [
      'Plot coordinates on a map with latitude and longitude for field stops',
      'Coordinate-only map of trailheads with GPS coordinates',
      'Map with lat and lng pins for delivery drops',
      'Hiking campsites plotted by latitude and longitude coordinates',
      'Birdwatching spots map with GPS pins',
      'Charging stations coordinate-only map with lat/lng',
      'Well inspection field stops with GPS coordinates',
      'Food truck locations map with latitude and longitude',
      'Surf breaks map plotting GPS coordinates',
      'Community garden plots map with geo-coordinates',
      'Farm sensor locations map with lat/lng coordinates',
      'Emergency rally points coordinate-only map',
      'Geocaching log map with latitude and longitude pins',
      'Solar panel site survey field stops with GPS coordinates',
    ][i],
    expectedPrimary: 'map',
  })),
  ...Array.from({ length: 6 }, (_, i) => ({
    category: 'map',
    contrast: 'no-geocode-negative',
    prompt: [
      'Favorite cafes with street address only and no coordinates',
      'Photo catalog of restaurants with street address only',
      'Client directory with street address only and no coordinates',
      'Recipe cards gallery with photos',
      'Store locations table without geocoding or coordinates',
      'Real estate photo board with street address only and no coordinates',
    ][i],
    forbiddenPrimary: 'map',
  })),

  // 20 cases: capture-queue (positive + contrast vs quick-log)
  ...Array.from({ length: 14 }, (_, i) => ({
    category: 'capture-queue',
    prompt: [
      'Customer support capture and review queue to classify and assign tickets',
      'Intake queue for incoming maintenance requests to classify and resolve',
      'Triage inbox for bug reports to assign, defer, or resolve',
      'Lead intake queue where unclassified items are assigned to reps',
      'Editorial review queue for pitched articles to classify and assign',
      'Household capture and review queue for errands to defer or resolve',
      'HR candidate intake inbox to triage and assign reviewers',
      'Design feedback review queue to classify and resolve',
      'IT helpdesk triage queue for unclassified requests',
      'Vendor quote intake queue to classify, defer, or resolve',
      'Community moderation triage board for incoming flags',
      'Legal contract intake inbox to classify and assign counsel',
      'Feature request review queue with unclassified items',
      'Clinic referral capture and review queue to triage patients',
    ][i],
    expectedPrimary: 'capture-queue',
  })),
  ...Array.from({ length: 6 }, (_, i) => ({
    category: 'capture-queue',
    contrast: 'quick-log-not-queue',
    prompt: [
      'One-tap log for daily water intake',
      'Quick-log daily habit tracker with streak counter',
      'Tap to log mood check-in every morning',
      'Workout quick log with daily streak tracker',
      'Daily habit quick-log for meditation minutes',
      'Simple water intake streak counter and quick log',
    ][i],
    expectedPrimary: 'quick-log',
  })),

  // 20 cases: spaced-review (positive + contrast)
  ...Array.from({ length: 14 }, (_, i) => ({
    category: 'spaced-review',
    prompt: [
      'Japanese vocabulary flashcards with spaced repetition',
      'Medical exam spaced review deck with due cards queue',
      'Anki style study deck for Spanish verbs',
      'Active recall flashcards for AWS certification',
      'Spaced repetition schedule for guitar chords',
      'History dates memorization deck with review intervals',
      'Biology flashcards with spaced review',
      'Coding interview active recall study deck',
      'Law bar exam spaced repetition flashcards',
      'French vocabulary drill with review intervals',
      'Chemistry formulas memorization schedule',
      'Anatomy flashcards due cards queue',
      'Geography capitals spaced review deck',
      'GRE words spaced repetition study deck',
    ][i],
    expectedPrimary: 'spaced-review',
  })),
  ...Array.from({ length: 6 }, (_, i) => ({
    category: 'spaced-review',
    contrast: 'not-spaced-review',
    prompt: [
      'Reading list table of books and authors',
      'Compact inventory list of lab supplies',
      'Podcast episodes kanban board by stage',
      'Home moving boxes compact table',
      'Recipe photo gallery with ratings',
      'Wedding vendor budget ledger',
    ][i],
    forbiddenPrimary: 'spaced-review',
  })),

  // 20 cases: time-tracker (positive + contrast)
  ...Array.from({ length: 14 }, (_, i) => ({
    category: 'time-tracker',
    prompt: [
      'Freelance billable hours time tracker with start/stop timer',
      'Stopwatch session timer for client design work',
      'Clock in and clock out timesheet timer for contractors',
      'Pomodoro timer and session tracker for deep work',
      'Track my work sessions and elapsed time per project',
      'Agency billable time tracker with live stopwatch',
      'Consulting hours time tracking with start-stop timer',
      'Law firm billable hours stopwatch tracker',
      'Study session timer tracking elapsed time',
      'Tutoring billable time tracker per student',
      'Handyman job clock in timesheet timer',
      'Freelance developer time tracker for sprint tasks',
      'Podcast editing session timer and work log',
      'Architecture studio billable hours time tracker',
    ][i],
    expectedPrimary: 'time-tracker',
  })),
  ...Array.from({ length: 6 }, (_, i) => ({
    category: 'time-tracker',
    contrast: 'not-time-tracker',
    prompt: [
      'Quick-log daily water intake',
      'Monthly appointment calendar',
      'Flashcards spaced repetition study deck',
      'Task dependencies Gantt chart',
      'GPS coordinates map of parks',
      'Support triage capture and review queue',
    ][i],
    forbiddenPrimary: 'time-tracker',
  })),

  // 20 cases: relation vs card-link + attachments vs image
  ...Array.from({ length: 10 }, (_, i) => ({
    category: 'relation-vs-card-link',
    prompt: [
      'CRM with related records linking customers to orders (one-to-many)',
      'Project tracker with a relation picker linking tasks to projects',
      'Invoicing app with linked records connecting invoices to clients',
      'School database with relation field linking students to classes',
      'Inventory app with one-to-many relation from suppliers to parts',
      'Jump to another card with a card-link shortcut button',
      'Add a card-link to navigate to the Budget card',
      'Dashboard overview with shortcut to another card',
      'Home view with link between cards for quick navigation',
      'Create a card-link navigating to the weekly view',
    ][i],
    expectedRelation: i < 5,
    expectedPrimary: i >= 5 ? 'card-link' : undefined,
  })),
  ...Array.from({ length: 10 }, (_, i) => ({
    category: 'attachments-vs-image',
    prompt: [
      'Expense tracker with private attachments to upload receipts and PDFs',
      'Property manager with record attachments for lease contracts',
      'Medical records with file attachments and safe preview for lab PDFs',
      'Vendor portal to attach invoices and contracts securely',
      'HR onboarding with private attachments to upload documents',
      'Recipe photo catalog gallery with cover images',
      'Travel mood board photo grid',
      'Interior design portfolio grid with room photos',
      'Local bakery pastry photo catalog gallery',
      'Plant care visual catalog with cover photos',
    ][i],
    expectedAttachments: i < 5,
    expectedPrimary: i >= 5 ? 'gallery' : undefined,
  })),
];

test('#5/#24 registry catalog exposes schema-derived required and optional props with zero dead router keys', () => {
  const entries = getBuilderBlockCatalogEntries();
  assert.ok(entries.length >= 25, `Expected >=25 non-legacy blocks, got ${entries.length}`);
  const registeredSet = new Set(VALID_BLOCK_TYPES);

  for (const bundle of Object.values(CAPABILITY_BUNDLES)) {
    assert.ok(registeredSet.has(bundle.primaryBlock), `Dead primaryBlock: ${bundle.primaryBlock}`);
    for (const blk of bundle.recommendedBlocks) {
      assert.ok(registeredSet.has(blk), `Dead recommendedBlock: ${blk}`);
    }
  }

  const catalogText = generateBuilderBlockCatalog();
  for (const expectedType of ['dependency-gantt', 'map', 'capture-queue', 'spaced-review', 'time-tracker']) {
    assert.ok(catalogText.includes(`"${expectedType}"`), `Catalog missing ${expectedType}`);
    assert.ok(catalogText.includes('Required: ['), 'Catalog missing Required props');
    assert.ok(catalogText.includes('Optional: ['), 'Catalog missing Optional props');
  }
  assert.ok(catalogText.includes('Disambiguation Rules'), 'Catalog missing contrast rules');
});

test('#5/#24 block routing eval suite meets >=90% accuracy across 140 positive, contrast, and negative prompts', () => {
  let passed = 0;
  const misses = [];

  for (const tc of BLOCK_ROUTING_EVAL_CASES) {
    const res = routePromptToBlockBundle(tc.prompt);
    let ok = true;
    if (tc.expectedPrimary && res.primaryBlock !== tc.expectedPrimary) ok = false;
    if (tc.forbiddenPrimary && res.primaryBlock === tc.forbiddenPrimary) ok = false;
    if (tc.expectedCalendarMode && res.calendarMode !== tc.expectedCalendarMode) ok = false;
    if (tc.expectedRelation === true && !res.fieldExtensions.includes('relation')) ok = false;
    if (tc.expectedRelation === false && res.fieldExtensions.includes('relation')) ok = false;
    if (tc.expectedAttachments === true && !res.fieldExtensions.includes('attachments')) ok = false;
    if (tc.expectedAttachments === false && res.fieldExtensions.includes('attachments')) ok = false;

    if (ok) passed += 1;
    else misses.push({ category: tc.category, prompt: tc.prompt, got: res });
  }

  const rate = passed / BLOCK_ROUTING_EVAL_CASES.length;
  assert.ok(
    rate >= 0.9,
    `Routing accuracy ${(rate * 100).toFixed(1)}% (${passed}/${BLOCK_ROUTING_EVAL_CASES.length}) < 90%. Misses: ${JSON.stringify(misses.slice(0, 5))}`
  );
});

test('#5/#24 deterministic offline Space synthesis produces >=95% schema-valid Spaces for every new specialist block', async () => {
  const prompts = [
    'Kitchen remodel Gantt chart with task dependencies',
    'Daily agenda with recurring medication reminders',
    'Trailhead locations coordinate-only map with latitude and longitude',
    'Support intake capture and review queue to classify and assign',
    'Spanish vocabulary spaced repetition flashcards',
    'Freelance billable hours stopwatch time tracker',
    'Expense ledger with private attachments to upload receipts',
  ];

  let validCount = 0;
  for (const prompt of prompts) {
    const doc = await synthesizeSpaceDocument({ prompt, env: {} });
    const validation = validateSpaceDocumentV3({ spaceId: 'spc_eval_test', ...doc });
    assert.equal(validation.valid, true, `Invalid synthesized doc for "${prompt}": ${validation.errors.join('; ')}`);
    validCount += 1;
  }
  assert.equal(validCount, prompts.length);
});
