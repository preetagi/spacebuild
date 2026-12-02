import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CompactBlueprintSchema,
  evaluateFormula,
  expandCompactBlueprint,
  generateBuilderBlockCatalog,
  generatePrunedBlockCatalog,
  SAMPLE_GOA_SPACE_V3,
  sanitizeDocumentForRemix,
  selectBlocksForPrompt,
  SpaceActionSchema,
  SpaceActionStepSchema,
  SpaceBlockSchema,
  SpaceFieldSchema,
  SpaceQuerySchema,
  summarizeSpaceOutline,
  validateFormulaSyntax,
  validateSpaceDocumentV3,
} from '../packages/space-spec/dist/index.js';

test('FB-01.1: evaluateFormula & validateFormulaSyntax evaluate safely without eval', () => {
  assert.equal(evaluateFormula('qty * unit_price', { qty: 3, unit_price: 12.5 }), 37.5);
  assert.equal(evaluateFormula('budget - spent', { budget: 1000, spent: 275 }), 725);
  assert.equal(evaluateFormula('-(a + b) * 2', { a: 4, b: 6 }), -20);
  assert.equal(evaluateFormula('17 % 5', {}), 2);

  assert.equal(evaluateFormula('round(12.3456, 2)', {}), 12.35);
  assert.equal(evaluateFormula('min(10, 4, 22)', {}), 4);
  assert.equal(evaluateFormula('max(10, 4, 22)', {}), 22);
  assert.equal(evaluateFormula('abs(-42)', {}), 42);
  assert.equal(evaluateFormula("coalesce(nick, first_name, 'Guest')", { nick: null, first_name: 'Aria' }), 'Aria');
  assert.equal(
    evaluateFormula("if(qty > 0 && price >= 10, round(total / qty, 2), 0)", {
      qty: 3,
      price: 15,
      total: 100,
    }),
    33.33
  );
  assert.equal(
    evaluateFormula("if(status == 'done' || urgent == true, 'Ready', 'Pending')", {
      status: 'open',
      urgent: true,
    }),
    'Ready'
  );

  assert.equal(
    evaluateFormula("days_until('2026-12-10')", {}, { now: '2026-12-01T15:30:00Z' }),
    9
  );
  assert.equal(
    evaluateFormula("days_until('2026-11-28')", {}, { now: '2026-12-01T00:00:00Z' }),
    -3
  );

  // Division by zero & missing/non-numeric inputs never return NaN/Infinity or throw
  const divZero = evaluateFormula('amount / count', { amount: 100, count: 0 });
  assert.equal(divZero, 0);
  assert.equal(Number.isNaN(divZero), false);
  assert.equal(evaluateFormula('10 % 0', {}), 0);

  const nonNumeric = evaluateFormula('qty * price', { qty: 'not-a-number', price: 10 });
  assert.ok(nonNumeric === 0 || nonNumeric === null);
  assert.equal(evaluateFormula('missing_field', {}), null);
  assert.equal(evaluateFormula('if(count > 0, total / count, 0)', { count: 0, total: 50 }), 0);

  assert.deepEqual(validateFormulaSyntax('round(qty * unit_price, 2)'), { valid: true });
  assert.equal(validateFormulaSyntax('qty * (1 +').valid, false);
  assert.equal(validateFormulaSyntax('eval("1+1")').valid, false);
  assert.equal(validateFormulaSyntax('round()').valid, false);
  assert.equal(evaluateFormula('eval("1+1")', {}), null);
});

test('FB-01.2: generatePrunedBlockCatalog achieves >70% reduction and stays <= 2,400 chars across diverse prompts', () => {
  const fullCatalog = generateBuilderBlockCatalog();
  assert.ok(fullCatalog.length > 7000, `Expected full catalog > 7000 chars, got ${fullCatalog.length}`);

  const prompts = [
    {
      text: 'Monthly household budget and sales analytics with action buttons',
      expectedBlocks: ['chart', 'button-row'],
    },
    {
      text: 'Daily water intake and wellness habits tracker with streaks and checklist',
      expectedBlocks: ['quick-log', 'streak-badge', 'checklist', 'progress-bar'],
    },
    {
      text: 'Engineering sprint tasks and roadmap with dependencies',
      expectedBlocks: ['kanban', 'dependency-gantt'],
    },
    {
      text: 'Spanish vocabulary flashcards study deck and pomodoro hours billing',
      expectedBlocks: ['spaced-review', 'time-tracker'],
    },
    {
      text: 'Travel locations map, support inbox triage queue, and group dinner vote',
      expectedBlocks: ['map', 'capture-queue', 'poll'],
    },
  ];

  const coreEssentials = ['stack', 'columns', 'table', 'form', 'metric-row', 'living-doc'];

  for (const { text, expectedBlocks } of prompts) {
    const selectedDefault = selectBlocksForPrompt(text);
    assert.ok(selectedDefault.length <= 8, 'selectBlocksForPrompt default maxBlocks=8 must be respected');
    for (const core of coreEssentials) {
      assert.ok(selectedDefault.includes(core), `Missing core essential "${core}"`);
    }

    const pruned = generatePrunedBlockCatalog(text);
    assert.ok(
      pruned.length <= 2400,
      `Pruned catalog too large (${pruned.length} chars) for prompt "${text}"`
    );
    const reduction = 1 - pruned.length / fullCatalog.length;
    assert.ok(
      reduction > 0.7,
      `Expected >70% reduction vs full catalog, got ${(reduction * 100).toFixed(1)}%`
    );

    for (const block of expectedBlocks) {
      assert.ok(
        pruned.includes(`"${block}"`),
        `Expected "${block}" in pruned catalog for "${text}", got:\n${pruned}`
      );
    }
  }
});

test('FB-01.3: expandCompactBlueprint expands terse tuples into valid SpaceDocumentV3 v4.0 with Add Entry view', () => {
  const blueprint = {
    name: 'Indie Studio Budget',
    subtitle: 'Q4 Expenses & Invoices',
    entities: {
      ent_expenses: {
        fields: [
          ['fld_item_name', 'string', true],
          ['fld_category', 'string', true, ['Software', 'Hardware', 'Travel']],
          ['fld_qty', 'number', true],
          ['fld_unit_cost', 'currency', true, 'USD'],
          ['fld_line_total', 'currency', false, 'round(fld_qty * fld_unit_cost, 2)'],
        ],
      },
    },
    queries: {
      qry_expense_total: {
        entityId: 'ent_expenses',
        aggregate: 'sum',
        fieldId: 'fld_line_total',
      },
    },
    actions: {
      act_mark_reviewed: {
        kind: 'deterministic.steps',
        entityId: 'ent_expenses',
        label: 'Mark Reviewed',
        steps: [
          { kind: 'set_fields', values: { fld_category: 'Software' } },
          { kind: 'increment_field', fieldId: 'fld_qty', delta: 1 },
        ],
      },
    },
    cards: [
      {
        id: 'crd_expenses',
        title: 'Expenses Ledger',
        blocks: [
          [
            'stack',
            { gap: 'md' },
            [
              ['metric-row', { items: [{ label: 'Total Spend', queryId: 'qry_expense_total' }] }],
              ['table', { title: 'Line Items', entityId: 'ent_expenses' }],
              [
                'chart',
                {
                  chartType: 'bar',
                  entityId: 'ent_expenses',
                  xFieldId: 'fld_category',
                  yFieldId: 'fld_line_total',
                  aggregate: 'sum',
                  dateBucket: 'month',
                },
              ],
            ],
          ],
        ],
      },
    ],
  };

  assert.equal(CompactBlueprintSchema.safeParse(blueprint).success, true);

  const doc = expandCompactBlueprint(blueprint, 'studio expense budget tracker');
  assert.equal(doc.version, '4.0');
  assert.equal(doc.entities.ent_expenses.label, 'Expenses');
  assert.equal(doc.entities.ent_expenses.fields.fld_item_name.label, 'Item Name');
  assert.equal(doc.entities.ent_expenses.fields.fld_unit_cost.currencyCode, 'USD');
  assert.equal(
    doc.entities.ent_expenses.fields.fld_line_total.formula,
    'round(fld_qty * fld_unit_cost, 2)'
  );

  // Auto-wired "Add Entry" form view because crd_expenses had a table without a form
  const addEntryView = doc.cards[0].views.find((v) => v.label === 'Add Entry');
  assert.ok(addEntryView, 'Expected auto-wired Add Entry view');
  const formBlock = addEntryView.blocks.find((b) => b.type === 'form');
  assert.ok(formBlock);
  assert.equal(formBlock.props.fieldIds.includes('fld_line_total'), false);
  assert.deepEqual(formBlock.props.fieldIds, ['fld_item_name', 'fld_category', 'fld_qty', 'fld_unit_cost']);

  const validation = validateSpaceDocumentV3(doc);
  assert.deepEqual(validation, { valid: true, errors: [] });
});

test('FB-01.4: summarizeSpaceOutline stays <= 1,200 chars on a 4-card Space while preserving key IDs', () => {
  const baseDoc = expandCompactBlueprint({
    name: 'Operations Hub',
    docs: {
      doc_handbook: { title: 'Team Handbook', initialMarkdown: '# Welcome' },
    },
    entities: {
      ent_tasks: {
        fields: [
          ['fld_title', 'string', true],
          ['fld_status', 'string', true, ['Todo', 'Doing', 'Done']],
          ['fld_hours', 'number', false],
        ],
      },
      ent_expenses: {
        fields: [
          ['fld_vendor', 'string', true],
          ['fld_amount', 'currency', true],
        ],
      },
    },
    queries: {
      qry_tasks_count: { entityId: 'ent_tasks', aggregate: 'count' },
      qry_spend_sum: { entityId: 'ent_expenses', aggregate: 'sum', fieldId: 'fld_amount' },
    },
    actions: {
      act_add_hour: {
        kind: 'deterministic.steps',
        entityId: 'ent_tasks',
        steps: [{ kind: 'increment_field', fieldId: 'fld_hours' }],
      },
    },
    cards: [
      {
        id: 'crd_board',
        title: 'Sprint Board',
        blocks: [['kanban', { entityId: 'ent_tasks', groupByFieldId: 'fld_status' }]],
      },
      {
        id: 'crd_budget',
        title: 'Vendor Spend',
        blocks: [
          ['metric-row', { items: [{ label: 'Spend', queryId: 'qry_spend_sum' }] }],
          ['table', { entityId: 'ent_expenses', fieldIds: ['fld_vendor', 'fld_amount'] }],
        ],
      },
      {
        id: 'crd_docs',
        title: 'Handbook',
        blocks: [['living-doc', { docId: 'doc_handbook' }]],
      },
      {
        id: 'crd_actions',
        title: 'Quick Controls',
        blocks: [
          [
            'button-row',
            {
              buttons: [
                { label: '+1 Hour', actionId: 'act_add_hour', recordId: 'current' },
                { label: 'Go Board', targetCardId: 'crd_board' },
              ],
            },
          ],
        ],
      },
    ],
  });

  const outline = summarizeSpaceOutline(baseDoc);
  assert.ok(outline.length <= 1200, `Expected outline <= 1200 chars, got ${outline.length}`);
  assert.ok(outline.includes('ent_tasks'));
  assert.ok(outline.includes('ent_expenses'));
  assert.ok(outline.includes('doc_handbook'));
  assert.ok(outline.includes('qry_tasks_count'));
  assert.ok(outline.includes('act_add_hour'));
  assert.ok(outline.includes('crd_board'));
  assert.ok(outline.includes('crd_actions'));
});

test('FB-01.5: SpaceActionStepSchema, connectorSource, chart aggregate/dateBucket, button-row actionId, and sanitizeDocumentForRemix', () => {
  // SpaceActionStepSchema variants
  const steps = [
    { kind: 'set_fields', entityId: 'ent_tasks', values: { fld_done: true } },
    { kind: 'increment_field', fieldId: 'fld_count', delta: 2 },
    { kind: 'create_record', entityId: 'ent_tasks', values: { fld_title: 'Follow up' } },
    { kind: 'navigate_card', targetCardId: 'crd_home_base', targetViewId: 'vw_settling' },
    { kind: 'sync_connector', queryId: 'qry_settling_count' },
  ];
  for (const step of steps) {
    assert.equal(SpaceActionStepSchema.safeParse(step).success, true);
  }
  assert.equal(
    SpaceActionStepSchema.safeParse({ kind: 'unknown_step' }).success,
    false
  );

  assert.equal(
    SpaceActionSchema.safeParse({
      kind: 'deterministic.steps',
      label: 'Log & Navigate',
      steps,
    }).success,
    true
  );

  // SpaceFieldSchema with formula & precision
  assert.equal(
    SpaceFieldSchema.safeParse({
      slug: 'margin',
      type: 'currency',
      label: 'Margin',
      formula: 'revenue - cost',
      precision: 2,
    }).success,
    true
  );

  // SpaceQuerySchema with connectorSource
  const queryWithConnector = {
    entityId: 'ent_tasks',
    aggregate: 'list',
    connectorSource: {
      connectorId: 'github',
      operation: 'list_issues',
      params: { repo: 'space-mango/core' },
      fieldMap: { title: 'fld_title' },
      ttlSec: 300,
    },
  };
  assert.equal(SpaceQuerySchema.safeParse(queryWithConnector).success, true);

  // chart aggregate & dateBucket
  assert.equal(
    SpaceBlockSchema.safeParse({
      id: 'blk_chart_1',
      schemaVersion: 1,
      type: 'chart',
      props: {
        chartType: 'area',
        entityId: 'ent_tasks',
        xFieldId: 'fld_due',
        yFieldId: 'fld_done',
        aggregate: 'count',
        dateBucket: 'week',
      },
    }).success,
    true
  );

  // button-row actionId & recordId & aiTaskId
  assert.equal(
    SpaceBlockSchema.safeParse({
      id: 'blk_btns_1',
      schemaVersion: 1,
      type: 'button-row',
      props: {
        buttons: [
          { label: 'Run Step', actionId: 'act_add_task', recordId: 'current' },
          { label: 'Open Notes', targetCardId: 'crd_home_base', targetViewId: 'vw_guide_doc' },
        ],
      },
    }).success,
    true
  );

  // Full document validation rejects unknown button-row actionId and invalid formula
  const invalidDoc = structuredClone(SAMPLE_GOA_SPACE_V3);
  invalidDoc.version = '4.0';
  invalidDoc.entities.ent_tasks.fields.fld_title.formula = 'bad(((';
  invalidDoc.cards[0].views = [
    {
      id: 'vw_main',
      label: 'Main',
      blocks: [
        {
          id: 'blk_bad_btn',
          schemaVersion: 1,
          type: 'button-row',
          props: {
            buttons: [{ label: 'Missing', actionId: 'act_does_not_exist' }],
          },
        },
      ],
    },
  ];
  invalidDoc.cards[0].defaultViewId = 'vw_main';
  const badResult = validateSpaceDocumentV3(invalidDoc);
  assert.equal(badResult.valid, false);
  assert.ok(badResult.errors.some((e) => e.includes('formula')));
  assert.ok(badResult.errors.some((e) => e.includes('act_does_not_exist')));

  // sanitizeDocumentForRemix preserves docs/actions/companion/outcomes/version and strips private keys
  const source = structuredClone(SAMPLE_GOA_SPACE_V3);
  source.ownerId = 'usr_private_owner';
  source.queries.qry_settling_count.connectorSource = {
    connectorId: 'notion',
    operation: 'fetch',
    params: { databaseId: 'db_123', apiKey: 'secret_key_do_not_leak' },
  };
  const remixedDefault = sanitizeDocumentForRemix(source, { preserveDocs: true });
  assert.ok(remixedDefault.docs?.doc_notes);
  assert.ok(remixedDefault.actions?.act_add_task);
  assert.ok(remixedDefault.companion?.enabled);
  assert.equal(remixedDefault.subtitle, 'Sancoale, Goa');
  assert.equal(remixedDefault.headline, 'Feel rejuvenated');
  assert.equal(remixedDefault.version, '3.5');
  assert.deepEqual(remixedDefault.outcomes, source.outcomes);
  assert.equal('ownerId' in remixedDefault, false);
  assert.equal('apiKey' in remixedDefault.queries.qry_settling_count.connectorSource.params, false);
  assert.equal(remixedDefault.queries.qry_settling_count.connectorSource.params.databaseId, 'db_123');

  const remixedNoDocs = sanitizeDocumentForRemix(source, { preserveDocs: false });
  assert.equal(remixedNoDocs.docs, undefined);
  assert.equal(validateSpaceDocumentV3(remixedNoDocs).valid, true);
});
