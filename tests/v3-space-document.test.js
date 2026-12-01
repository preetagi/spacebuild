import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CUSTOM_WIDGET_MAX_HTML_BYTES,
  SAMPLE_GROCERY_SPACE_V3,
  SAMPLE_HEALTH_SPACE_V3,
  SAMPLE_GOA_SPACE_V3,
  validateSpaceDocumentV3,
  evaluateApprovalPredicate,
  sanitizeDocumentForRemix,
  applyAppSpecDiff,
  redactRestrictedDocEmbeds,
} from '../dist/v3/index.js';

test('canonical grocery and health SpaceDocument v3.1 fixtures pass validation', () => {
  const groceryResult = validateSpaceDocumentV3(SAMPLE_GROCERY_SPACE_V3);
  assert.equal(groceryResult.valid, true, `Grocery errors: ${groceryResult.errors.join('; ')}`);
  assert.deepEqual(groceryResult.errors, []);

  const healthResult = validateSpaceDocumentV3(SAMPLE_HEALTH_SPACE_V3);
  assert.equal(healthResult.valid, true, `Health errors: ${healthResult.errors.join('; ')}`);
  assert.deepEqual(healthResult.errors, []);
});

test('validateSpaceDocumentV3 rejects dangling entityId, queryId, fieldId, aiTaskId, and detailViewId', () => {
  const brokenEntityDoc = structuredClone(SAMPLE_GROCERY_SPACE_V3);
  brokenEntityDoc.queries.qry_sku_count.entityId = 'ent_missing';
  const r1 = validateSpaceDocumentV3(brokenEntityDoc);
  assert.equal(r1.valid, false);
  assert.ok(r1.errors.some((e) => e.includes('qry_sku_count.entityId') && e.includes('ent_missing')));

  const brokenQueryDoc = structuredClone(SAMPLE_GROCERY_SPACE_V3);
  brokenQueryDoc.cards[0].views[0].blocks[0].props.items[0].queryId = 'qry_missing';
  const r2 = validateSpaceDocumentV3(brokenQueryDoc);
  assert.equal(r2.valid, false);
  assert.ok(r2.errors.some((e) => e.includes('qry_missing')));

  const brokenFieldDoc = structuredClone(SAMPLE_GROCERY_SPACE_V3);
  brokenFieldDoc.approvalRules[0].predicate = {
    op: 'gt',
    fieldId: 'fld_does_not_exist',
    value: 500,
  };
  const r3 = validateSpaceDocumentV3(brokenFieldDoc);
  assert.equal(r3.valid, false);
  assert.ok(r3.errors.some((e) => e.includes('fld_does_not_exist')));

  const brokenBlockFieldDoc = structuredClone(SAMPLE_GROCERY_SPACE_V3);
  brokenBlockFieldDoc.cards[0].views[0].blocks[1].props.fieldIds.push('fld_ghost');
  const r4 = validateSpaceDocumentV3(brokenBlockFieldDoc);
  assert.equal(r4.valid, false);
  assert.ok(r4.errors.some((e) => e.includes('fld_ghost')));

  const brokenDetailViewDoc = structuredClone(SAMPLE_GROCERY_SPACE_V3);
  brokenDetailViewDoc.cards[0].views[0].blocks[2].props.detailViewId = 'vw_nonexistent';
  const r5 = validateSpaceDocumentV3(brokenDetailViewDoc);
  assert.equal(r5.valid, false);
  assert.ok(r5.errors.some((e) => e.includes('vw_nonexistent')));

  const brokenDefaultViewDoc = structuredClone(SAMPLE_GROCERY_SPACE_V3);
  brokenDefaultViewDoc.cards[0].defaultViewId = 'vw_missing_default';
  const r6 = validateSpaceDocumentV3(brokenDefaultViewDoc);
  assert.equal(r6.valid, false);
  assert.ok(r6.errors.some((e) => e.includes('vw_missing_default')));

  const brokenAiTaskDoc = structuredClone(SAMPLE_GROCERY_SPACE_V3);
  brokenAiTaskDoc.cards[0].views[0].blocks[1].props.aiTaskId = 'ai_missing';
  const r7 = validateSpaceDocumentV3(brokenAiTaskDoc);
  assert.equal(r7.valid, false);
  assert.ok(r7.errors.some((e) => e.includes('ai_missing')));
});

test('validateSpaceDocumentV3 rejects unsafe free-text string condition fields', () => {
  const withRuleCondition = structuredClone(SAMPLE_GROCERY_SPACE_V3);
  withRuleCondition.approvalRules[0].condition = 'amount > 500';
  const r1 = validateSpaceDocumentV3(withRuleCondition);
  assert.equal(r1.valid, false);
  assert.ok(r1.errors.some((e) => e.includes('condition')));

  const withStringPredicate = structuredClone(SAMPLE_GROCERY_SPACE_V3);
  withStringPredicate.approvalRules[0].predicate = 'values.fld_amount > 500';
  const r2 = validateSpaceDocumentV3(withStringPredicate);
  assert.equal(r2.valid, false);
  assert.ok(r2.errors.some((e) => e.includes('free-text string conditions')));

  const withQueryCondition = structuredClone(SAMPLE_GROCERY_SPACE_V3);
  withQueryCondition.queries.qry_sku_count.condition = 'qty > 0';
  const r3 = validateSpaceDocumentV3(withQueryCondition);
  assert.equal(r3.valid, false);
  assert.ok(r3.errors.some((e) => e.includes('condition')));
});

test('evaluateApprovalPredicate deterministically evaluates gt, lte, in, and, or, and null safety', () => {
  const gtPredicate = { op: 'gt', fieldId: 'fld_amount', value: 500 };
  assert.equal(evaluateApprovalPredicate(gtPredicate, { fld_amount: 500 }), false);
  assert.equal(evaluateApprovalPredicate(gtPredicate, { fld_amount: 500.01 }), true);
  assert.equal(evaluateApprovalPredicate(gtPredicate, { fld_amount: null }), false);
  assert.equal(evaluateApprovalPredicate(gtPredicate, {}), false);

  const ltePredicate = { op: 'lte', fieldId: 'fld_qty', value: 5 };
  assert.equal(evaluateApprovalPredicate(ltePredicate, { fld_qty: 5 }), true);
  assert.equal(evaluateApprovalPredicate(ltePredicate, { fld_qty: 0 }), true);
  assert.equal(evaluateApprovalPredicate(ltePredicate, { fld_qty: 6 }), false);
  // Ensure null does not coerce to 0 in JS comparisons
  assert.equal(evaluateApprovalPredicate(ltePredicate, { fld_qty: null }), false);

  const inPredicate = { op: 'in', fieldId: 'fld_category', value: ['Produce', 'Dairy'] };
  assert.equal(evaluateApprovalPredicate(inPredicate, { fld_category: 'Dairy' }), true);
  assert.equal(evaluateApprovalPredicate(inPredicate, { fld_category: 'Pantry' }), false);

  const compoundAnd = {
    op: 'and',
    predicates: [
      { op: 'gt', fieldId: 'fld_amount', value: 500 },
      { op: 'in', fieldId: 'fld_supplier', value: ['FreshFarms', 'ValleyDairy'] },
    ],
  };
  assert.equal(
    evaluateApprovalPredicate(compoundAnd, { fld_amount: 750, fld_supplier: 'FreshFarms' }),
    true
  );
  assert.equal(
    evaluateApprovalPredicate(compoundAnd, { fld_amount: 750, fld_supplier: 'OtherCo' }),
    false
  );

  const compoundOr = {
    op: 'or',
    predicates: [
      { op: 'gt', fieldId: 'fld_amount', value: 1000 },
      { op: 'eq', fieldId: 'fld_urgent', value: true },
    ],
  };
  assert.equal(evaluateApprovalPredicate(compoundOr, { fld_amount: 100, fld_urgent: true }), true);
  assert.equal(evaluateApprovalPredicate(compoundOr, { fld_amount: 100, fld_urgent: false }), false);
});

test('sanitizeDocumentForRemix strips owner-only private cards and preserves shared blueprint', () => {
  const source = structuredClone(SAMPLE_GROCERY_SPACE_V3);
  source.cards[0].views[0].blocks.push({
    id: 'b_link_private',
    schemaVersion: 1,
    type: 'card-link',
    props: { title: 'Open Margin', targetCardId: 'crd_profit' },
  });

  const remixed = sanitizeDocumentForRemix(source, 'spc_grocery_remix_99', "Sara's Market");

  assert.equal(remixed.spaceId, 'spc_grocery_remix_99');
  assert.equal(remixed.name, "Sara's Market");
  assert.deepEqual(
    remixed.cards.map((c) => c.id),
    ['crd_stock']
  );
  assert.equal(remixed.cards.some((c) => c.id === 'crd_profit'), false);
  assert.ok(remixed.entities.ent_inventory);
  assert.ok(remixed.queries.qry_sku_count);
  assert.equal(remixed.cards[0].views.length, 2);
  // Dangling card-link pointing to stripped crd_profit was removed cleanly
  assert.equal(
    remixed.cards[0].views[0].blocks.some((b) => b.id === 'b_link_private'),
    false
  );

  // Original document remains untouched
  assert.equal(source.spaceId, 'spc_grocery_01');
  assert.equal(source.cards.length, 2);

  // Remixed output remains referentially valid
  const validation = validateSpaceDocumentV3(remixed);
  assert.equal(validation.valid, true, validation.errors.join('; '));
});

test('canonical Goa Home Base SpaceDocument v3.5 fixture with Living Docs & Companion passes validation', () => {
  const goaResult = validateSpaceDocumentV3(SAMPLE_GOA_SPACE_V3);
  assert.equal(goaResult.valid, true, `Goa errors: ${goaResult.errors.join('; ')}`);
  assert.deepEqual(goaResult.errors, []);
  assert.equal(SAMPLE_GOA_SPACE_V3.version, '3.5');
  assert.ok(SAMPLE_GOA_SPACE_V3.docs?.doc_notes);
  assert.ok(SAMPLE_GOA_SPACE_V3.companion?.enabled);
  assert.ok(SAMPLE_GOA_SPACE_V3.cards[0].minimizedTile?.statusText);
});

test('validateSpaceDocumentV3 rejects invalid docId in views and invalid statusQueryId in minimizedTile', () => {
  const brokenDocView = structuredClone(SAMPLE_GOA_SPACE_V3);
  brokenDocView.cards[0].views[1].docId = 'doc_missing';
  const r1 = validateSpaceDocumentV3(brokenDocView);
  assert.equal(r1.valid, false);
  assert.ok(r1.errors.some((e) => e.includes('doc_missing')));

  const brokenTile = structuredClone(SAMPLE_GOA_SPACE_V3);
  brokenTile.cards[0].minimizedTile.statusQueryId = 'qry_missing_count';
  const r2 = validateSpaceDocumentV3(brokenTile);
  assert.equal(r2.valid, false);
  assert.ok(r2.errors.some((e) => e.includes('qry_missing_count')));
});

test('applyAppSpecDiff applies additive evolution ops deterministically', () => {
  const initial = structuredClone(SAMPLE_GOA_SPACE_V3);

  const diffOps = [
    {
      op: 'update_meta',
      headline: 'Rest, recharge and flourish in Goa',
      outcomes: ['Track tasks', 'Keep notes', 'Plan weekend trips'],
    },
    {
      op: 'add_entity',
      entityId: 'ent_places',
      entity: {
        slug: 'places',
        label: 'Local Places',
        fields: {
          fld_place_name: { slug: 'place_name', type: 'string', label: 'Place', required: true },
          fld_area: { slug: 'area', type: 'string', label: 'Area' },
        },
      },
    },
    {
      op: 'add_field',
      entityId: 'ent_tasks',
      fieldId: 'fld_priority',
      field: {
        slug: 'priority',
        type: 'string',
        label: 'Priority',
        options: ['High', 'Normal', 'Low'],
      },
    },
    {
      op: 'update_field_meta',
      entityId: 'ent_tasks',
      fieldId: 'fld_title',
      label: 'Task Summary',
    },
    {
      op: 'upsert_doc',
      docId: 'doc_cafes',
      title: 'Best Work Cafes in South Goa',
      initialMarkdown: '## Top Spots\n- [ ] Carpe Diem\n- [ ] Verandah',
    },
    {
      op: 'upsert_query',
      queryId: 'qry_places_count',
      query: {
        entityId: 'ent_places',
        aggregate: 'count',
      },
    },
    {
      op: 'upsert_approval_rule',
      rule: {
        id: 'rule_high_priority_approval',
        entityId: 'ent_tasks',
        trigger: ['create', 'update'],
        predicate: { op: 'eq', fieldId: 'fld_priority', value: 'High' },
        approverRole: 'owner',
        naturalLanguage: 'Require owner approval for high-priority tasks',
      },
    },
    {
      op: 'upsert_view',
      cardId: 'crd_home_base',
      view: {
        id: 'vw_cafes_doc',
        label: 'Cafes Guide',
        kind: 'doc',
        docId: 'doc_cafes',
        openui: "LivingDoc(docId='doc_cafes', allowEmbeds=true)",
      },
    },
    {
      op: 'update_card_meta',
      cardId: 'crd_home_base',
      subtitle: 'Sancoale & South Goa Hub',
    },
  ];

  const evolved = applyAppSpecDiff(initial, diffOps);

  assert.equal(evolved.headline, 'Rest, recharge and flourish in Goa');
  assert.equal(evolved.entities.ent_places.label, 'Local Places');
  assert.equal(evolved.entities.ent_tasks.fields.fld_priority.label, 'Priority');
  assert.equal(evolved.entities.ent_tasks.fields.fld_title.label, 'Task Summary');
  assert.equal(evolved.docs.doc_cafes.title, 'Best Work Cafes in South Goa');
  assert.ok(evolved.queries.qry_places_count);
  assert.equal(evolved.approvalRules.length, 1);
  assert.equal(evolved.cards[0].subtitle, 'Sancoale & South Goa Hub');
  assert.equal(evolved.cards[0].views.length, 3);
  assert.equal(evolved.cards[0].views[2].id, 'vw_cafes_doc');

  // Validate that evolved document is strictly schema-valid
  const validation = validateSpaceDocumentV3(evolved);
  assert.equal(validation.valid, true, `Evolved validation errors: ${validation.errors.join('; ')}`);
});

test('applyAppSpecDiff strictly rejects non-additive / drop operations', () => {
  const initial = structuredClone(SAMPLE_GOA_SPACE_V3);

  assert.throws(
    () => {
      applyAppSpecDiff(initial, [{ op: 'drop_entity', entityId: 'ent_tasks' }]);
    },
    /Non-additive operation "drop_entity" is strictly rejected/
  );

  assert.throws(
    () => {
      applyAppSpecDiff(initial, [{ op: 'drop_field', entityId: 'ent_tasks', fieldId: 'fld_done' }]);
    },
    /Non-additive operation "drop_field" is strictly rejected/
  );

  assert.throws(
    () => {
      applyAppSpecDiff(initial, [{ op: 'delete_doc', docId: 'doc_notes' }]);
    },
    /Non-additive operation "delete_doc" is strictly rejected/
  );
});

test('redactRestrictedDocEmbeds replaces restricted embeds with locked placeholder', () => {
  const docJson = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'Welcome to the team notes.' }],
      },
      {
        type: 'spaceEmbed',
        attrs: {
          embedId: 'emb_public_tasks',
          component: 'EntityTable',
          entityId: 'ent_tasks',
          queryIds: ['qry_settling_count'],
        },
      },
      {
        type: 'spaceEmbed',
        attrs: {
          embedId: 'emb_owner_profit',
          component: 'MetricRow',
          entityId: 'ent_profit_margins',
          queryIds: ['qry_margin_sum'],
        },
      },
    ],
  };

  const allowedEntities = new Set(['ent_tasks']);
  const allowedQueries = new Set(['qry_settling_count']);

  const redacted = redactRestrictedDocEmbeds(docJson, allowedEntities, allowedQueries);

  assert.equal(redacted.content[0].type, 'paragraph');
  assert.equal(redacted.content[1].type, 'spaceEmbed');
  assert.equal(redacted.content[1].attrs.entityId, 'ent_tasks');
  // Restricted embed was redacted to a locked paragraph
  assert.equal(redacted.content[2].type, 'paragraph');
  assert.equal(redacted.content[2].content[0].text, '🔒 Content restricted');
});

function createV4SampleDocument() {
  return {
    format: 'space-mango-document',
    version: '4.0',
    spaceId: 'spc_renovation_v4',
    name: 'Home Renovation Studio',
    icon: 'home',
    theme: 'mango',
    companion: {
      enabled: true,
      name: 'Sol',
      agentIcon: 'sun',
      cheersCount: 19,
    },
    remixable: true,
    entities: {
      ent_projects: {
        slug: 'renovation_projects',
        label: 'Renovation Projects',
        fields: {
          fld_title: { slug: 'title', type: 'string', label: 'Project', required: true, placeholder: 'Kitchen remodel' },
          fld_notes: { slug: 'notes', type: 'textarea', label: 'Scope Notes', placeholder: 'Add contractor details' },
          fld_qty: { slug: 'rooms', type: 'number', label: 'Rooms', minimum: 1, step: 1 },
          fld_budget: { slug: 'budget', type: 'currency', label: 'Budget', currencyCode: 'USD', minimum: 0, step: 50 },
          fld_priority: { slug: 'priority_stars', type: 'rating', label: 'Priority', maxRating: 5 },
          fld_completion: { slug: 'completion', type: 'progress', label: 'Completion', minimum: 0, maximum: 100, step: 5 },
          fld_approved: { slug: 'approved', type: 'boolean', label: 'Approved' },
          fld_target_date: { slug: 'target_date', type: 'date', label: 'Target Date' },
          fld_walkthrough_at: { slug: 'walkthrough_at', type: 'datetime', label: 'Walkthrough' },
          fld_contractor_email: { slug: 'contractor_email', type: 'email', label: 'Contractor Email' },
          fld_quote_url: { slug: 'quote_url', type: 'url', label: 'Quote Link' },
          fld_tags: { slug: 'tags', type: 'tags', label: 'Tags', options: ['Kitchen', 'Plumbing', 'Permits'] },
          fld_moodboard_photo: { slug: 'moodboard_photo', type: 'image', label: 'Moodboard Photo' },
        },
      },
    },
    queries: {
      qry_project_count: { entityId: 'ent_projects', aggregate: 'count' },
      qry_budget_sum: { entityId: 'ent_projects', aggregate: 'sum', fieldId: 'fld_budget' },
    },
    approvalRules: [
      {
        id: 'rule_tag_permits',
        entityId: 'ent_projects',
        trigger: ['create', 'update'],
        predicate: { op: 'in', fieldId: 'fld_tags', value: ['Permits'] },
        approverRole: 'owner',
      },
    ],
    aiTasks: {},
    cards: [
      {
        id: 'crd_hub',
        title: 'Renovation Hub',
        schemaVersion: 1,
        permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        social: { reactionsEnabled: true, celebrateMilestones: true },
        defaultViewId: 'vw_all_blocks',
        views: [
          {
            id: 'vw_all_blocks',
            label: 'Workspace',
            entityId: 'ent_projects',
            blocks: [
              {
                id: 'blk_filter',
                schemaVersion: 1,
                type: 'filter-bar',
                props: { entityId: 'ent_projects', fieldIds: ['fld_tags', 'fld_approved'], searchEnabled: true },
              },
              {
                id: 'blk_progress',
                schemaVersion: 1,
                type: 'progress-bar',
                props: { title: 'Total Spend vs Budget', queryId: 'qry_budget_sum', targetValue: 25000, unit: 'USD' },
              },
              {
                id: 'blk_quick_log',
                schemaVersion: 1,
                type: 'quick-log',
                props: { title: 'Quick Completion Bump', entityId: 'ent_projects', fieldId: 'fld_completion', increment: 10 },
              },
              {
                id: 'blk_streak',
                schemaVersion: 1,
                type: 'streak-badge',
                props: { title: 'Site Check-In Streak', entityId: 'ent_projects', dateFieldId: 'fld_target_date', targetDays: 14 },
              },
              {
                id: 'blk_calendar',
                schemaVersion: 1,
                type: 'calendar',
                props: { title: 'Schedule', entityId: 'ent_projects', dateFieldId: 'fld_target_date', titleFieldId: 'fld_title' },
              },
              {
                id: 'blk_gallery',
                schemaVersion: 1,
                type: 'gallery',
                props: {
                  title: 'Moodboard',
                  entityId: 'ent_projects',
                  imageFieldId: 'fld_moodboard_photo',
                  titleFieldId: 'fld_title',
                  tagFieldId: 'fld_tags',
                  ratingFieldId: 'fld_priority',
                },
              },
              {
                id: 'blk_timeline',
                schemaVersion: 1,
                type: 'timeline',
                props: {
                  title: 'Phases',
                  entityId: 'ent_projects',
                  startDateFieldId: 'fld_target_date',
                  endDateFieldId: 'fld_walkthrough_at',
                  titleFieldId: 'fld_title',
                },
              },
              {
                id: 'blk_poll',
                schemaVersion: 1,
                type: 'poll',
                props: {
                  pollId: 'pol_tiles_01',
                  question: 'Which kitchen tile finish?',
                  options: ['Matte Cream', 'Sage Zellige', 'Warm Terracotta'],
                  allowMultiple: false,
                  anonymous: false,
                },
              },
              {
                id: 'blk_embed',
                schemaVersion: 1,
                type: 'space-embed',
                props: {
                  embedId: 'emb_summary',
                  component: 'MetricRow',
                  entityId: 'ent_projects',
                  queryIds: ['qry_project_count'],
                },
              },
              {
                id: 'blk_widget',
                schemaVersion: 1,
                type: 'custom-widget',
                props: {
                  widgetId: 'w_budget_calc',
                  title: 'Tile & Paint Estimator',
                  version: 1,
                  html: '<div>Estimator</div><script>window.__spaceMango.ready();</script>',
                  heightMode: 'auto',
                  minHeightPx: 240,
                  maxHeightPx: 720,
                  boundEntityIds: ['ent_projects'],
                  capabilities: ['read', 'write', 'request_action'],
                  themeTokens: ['--sm-accent', '--sm-surface'],
                  previewSummary: 'Interactive material estimator bound to Renovation Projects.',
                },
              },
            ],
          },
        ],
      },
      {
        id: 'crd_owner_bids',
        title: 'Private Contractor Bids',
        schemaVersion: 1,
        permissions: { owner: 'shape', editor: 'none', member: 'none', viewer: 'none' },
        social: { reactionsEnabled: false, celebrateMilestones: false },
        defaultViewId: 'vw_bids',
        views: [
          {
            id: 'vw_bids',
            label: 'Bids',
            entityId: 'ent_projects',
            blocks: [
              {
                id: 'blk_private_widget',
                schemaVersion: 1,
                type: 'custom-widget',
                props: {
                  widgetId: 'w_private_bids',
                  title: 'Private Margin Sheet',
                  version: 1,
                  html: '<div>Private</div>',
                  heightMode: 'fixed',
                  minHeightPx: 300,
                  maxHeightPx: 600,
                  boundEntityIds: ['ent_projects'],
                  capabilities: ['read'],
                },
              },
            ],
          },
        ],
      },
    ],
  };
}

test('SpaceDocument v4.0 supports all 13 field types, metadata, 8 new Tier-A blocks, and Tier-B custom-widget', () => {
  const v4Doc = createV4SampleDocument();
  const fieldTypes = Object.values(v4Doc.entities.ent_projects.fields).map((f) => f.type);
  assert.equal(fieldTypes.length, 13);
  assert.deepEqual(new Set(fieldTypes), new Set([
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
  ]));

  const result = validateSpaceDocumentV3(v4Doc);
  assert.equal(result.valid, true, `V4 validation errors: ${result.errors.join('; ')}`);
  assert.deepEqual(result.errors, []);

  // Tags array predicate evaluation works cleanly with 'in'
  assert.equal(
    evaluateApprovalPredicate(v4Doc.approvalRules[0].predicate, { fld_tags: ['Kitchen', 'Permits'] }),
    true
  );
  assert.equal(
    evaluateApprovalPredicate(v4Doc.approvalRules[0].predicate, { fld_tags: ['Kitchen'] }),
    false
  );
});

test('validateSpaceDocumentV3 rejects oversized custom-widget HTML (>98304 UTF-8 bytes), dangling boundEntityIds, invalid capabilities, and invalid V4 block refs', () => {
  assert.equal(CUSTOM_WIDGET_MAX_HTML_BYTES, 98304);

  // Oversized ASCII HTML
  const oversizedDoc = createV4SampleDocument();
  oversizedDoc.cards[0].views[0].blocks.find((b) => b.id === 'blk_widget').props.html =
    'a'.repeat(98305);
  const rOversized = validateSpaceDocumentV3(oversizedDoc);
  assert.equal(rOversized.valid, false);
  assert.ok(rOversized.errors.some((e) => e.includes('98304') && e.includes('props.html')));

  // Multi-byte UTF-8 HTML exceeding 98304 bytes even when string.length < 98304
  const multibyteDoc = createV4SampleDocument();
  // '😀' is 4 UTF-8 bytes and length 2; 24577 * 4 = 98308 bytes (string.length = 49154)
  multibyteDoc.cards[0].views[0].blocks.find((b) => b.id === 'blk_widget').props.html =
    '😀'.repeat(24577);
  const rMultibyte = validateSpaceDocumentV3(multibyteDoc);
  assert.equal(rMultibyte.valid, false);
  assert.ok(rMultibyte.errors.some((e) => e.includes('98304') && e.includes('props.html')));

  // Dangling boundEntityIds
  const danglingEntityWidget = createV4SampleDocument();
  danglingEntityWidget.cards[0].views[0].blocks.find((b) => b.id === 'blk_widget').props.boundEntityIds =
    ['ent_projects', 'ent_ghost'];
  const rDangling = validateSpaceDocumentV3(danglingEntityWidget);
  assert.equal(rDangling.valid, false);
  assert.ok(rDangling.errors.some((e) => e.includes('boundEntityIds[1]') && e.includes('ent_ghost')));

  // Invalid capability & heightMode & bounds
  const badCapDoc = createV4SampleDocument();
  const badWidgetProps = badCapDoc.cards[0].views[0].blocks.find((b) => b.id === 'blk_widget').props;
  badWidgetProps.capabilities = ['read', 'fetch_network'];
  badWidgetProps.heightMode = 'fullscreen';
  badWidgetProps.minHeightPx = 500;
  badWidgetProps.maxHeightPx = 300;
  const rBadWidget = validateSpaceDocumentV3(badCapDoc);
  assert.equal(rBadWidget.valid, false);
  assert.ok(rBadWidget.errors.some((e) => e.includes('capabilities[1]')));
  assert.ok(rBadWidget.errors.some((e) => e.includes('heightMode')));
  assert.ok(rBadWidget.errors.some((e) => e.includes('maxHeightPx')));

  // Dangling field/query references across new Tier-A V4 blocks
  const badTierABlocks = createV4SampleDocument();
  const blocks = badTierABlocks.cards[0].views[0].blocks;
  blocks.find((b) => b.id === 'blk_calendar').props.dateFieldId = 'fld_missing_cal';
  blocks.find((b) => b.id === 'blk_gallery').props.imageFieldId = 'fld_missing_img';
  blocks.find((b) => b.id === 'blk_timeline').props.startDateFieldId = 'fld_missing_start';
  blocks.find((b) => b.id === 'blk_progress').props.queryId = 'qry_missing_prog';
  blocks.find((b) => b.id === 'blk_quick_log').props.fieldId = 'fld_missing_log';
  blocks.find((b) => b.id === 'blk_streak').props.dateFieldId = 'fld_missing_streak';
  blocks.find((b) => b.id === 'blk_filter').props.fieldIds = ['fld_missing_filter'];
  blocks.find((b) => b.id === 'blk_poll').props.options = ['Yes', ''];
  const rTierA = validateSpaceDocumentV3(badTierABlocks);
  assert.equal(rTierA.valid, false);
  for (const needle of [
    'fld_missing_cal',
    'fld_missing_img',
    'fld_missing_start',
    'qry_missing_prog',
    'fld_missing_log',
    'fld_missing_streak',
    'fld_missing_filter',
    'options[1]',
  ]) {
    assert.ok(rTierA.errors.some((e) => e.includes(needle)), `Expected error containing ${needle}`);
  }
});

test('applyAppSpecDiff supports V4 ops (upsert_custom_widget, remove_block, reorder_cards) without entity/field/record loss', () => {
  const doc = createV4SampleDocument();

  const updated = applyAppSpecDiff(doc, [
    {
      op: 'update_field_meta',
      entityId: 'ent_projects',
      fieldId: 'fld_budget',
      currencyCode: 'EUR',
      step: 100,
      placeholder: 'Enter euro amount',
    },
    {
      op: 'upsert_custom_widget',
      cardId: 'crd_hub',
      viewId: 'vw_all_blocks',
      block: {
        id: 'blk_widget',
        schemaVersion: 1,
        type: 'custom-widget',
        props: {
          widgetId: 'w_budget_calc',
          title: 'Updated Tile & Paint Estimator',
          version: 2,
          html: '<div>Estimator v2</div><script>window.__spaceMango.ready();</script>',
          heightMode: 'auto',
          minHeightPx: 260,
          maxHeightPx: 800,
          boundEntityIds: ['ent_projects'],
          capabilities: ['read', 'write'],
        },
      },
    },
    {
      op: 'upsert_custom_widget',
      cardId: 'crd_hub',
      viewId: 'vw_all_blocks',
      block: {
        id: 'blk_widget_2',
        schemaVersion: 1,
        type: 'custom-widget',
        props: {
          widgetId: 'w_timeline_calc',
          title: 'Permit Checklist Helper',
          version: 1,
          html: '<div>Helper</div>',
          heightMode: 'fixed',
          minHeightPx: 240,
          maxHeightPx: 480,
          boundEntityIds: ['ent_projects'],
          capabilities: ['read'],
        },
      },
    },
    {
      op: 'remove_block',
      cardId: 'crd_hub',
      viewId: 'vw_all_blocks',
      blockId: 'blk_poll',
    },
    {
      op: 'reorder_cards',
      // Intentionally omit unknown card and test deduplication
      cardOrder: ['crd_owner_bids', 'crd_nonexistent', 'crd_owner_bids'],
    },
  ]);

  // Field meta updated without losing entity/fields
  assert.equal(updated.entities.ent_projects.fields.fld_budget.currencyCode, 'EUR');
  assert.equal(updated.entities.ent_projects.fields.fld_budget.step, 100);
  assert.equal(updated.entities.ent_projects.fields.fld_budget.placeholder, 'Enter euro amount');

  const viewBlocks = updated.cards.find((c) => c.id === 'crd_hub').views[0].blocks;
  const widgetBlocks = viewBlocks.filter((b) => b.type === 'custom-widget');
  assert.equal(widgetBlocks.length, 2);
  assert.equal(widgetBlocks[0].props.version, 2);
  assert.equal(widgetBlocks[0].props.title, 'Updated Tile & Paint Estimator');
  assert.equal(viewBlocks.some((b) => b.id === 'blk_poll'), false);

  // reorder_cards puts crd_owner_bids first and preserves unmentioned crd_hub safely
  assert.deepEqual(
    updated.cards.map((c) => c.id),
    ['crd_owner_bids', 'crd_hub']
  );

  // Entities and fields are preserved intact
  assert.equal(Object.keys(updated.entities.ent_projects.fields).length, 13);
  const validation = validateSpaceDocumentV3(updated);
  assert.equal(validation.valid, true, validation.errors.join('; '));

  // Record/entity/field drop ops remain strictly rejected
  assert.throws(
    () => applyAppSpecDiff(doc, [{ op: 'drop_record', entityId: 'ent_projects', recordId: 'rec_1' }]),
    /Non-additive operation "drop_record" is strictly rejected/
  );
  assert.throws(
    () => applyAppSpecDiff(doc, [{ op: 'remove_entity', entityId: 'ent_projects' }]),
    /Non-additive operation "remove_entity" is strictly rejected/
  );
});

test('sanitizeDocumentForRemix preserves shared custom-widget blocks and clears runtime cheersCount/records while stripping private cards', () => {
  const source = createV4SampleDocument();
  source.seedRecords = { ent_projects: [{ fld_title: 'Owner private note' }] };
  source.cards[0].cheersCount = 42;
  source.cards[0].views[0].blocks.push({
    id: 'blk_rxn',
    schemaVersion: 1,
    type: 'reaction-bar',
    props: { title: 'Cheers', cheersCount: 15, viewerEmojis: ['🎉'] },
  });

  const remixed = sanitizeDocumentForRemix(source, 'spc_remix_v4', 'Remixed Renovation');

  assert.equal(remixed.spaceId, 'spc_remix_v4');
  assert.equal(remixed.name, 'Remixed Renovation');
  assert.equal('seedRecords' in remixed, false);
  assert.equal('cheersCount' in remixed.companion, false);
  assert.deepEqual(
    remixed.cards.map((c) => c.id),
    ['crd_hub']
  );
  assert.equal('cheersCount' in remixed.cards[0], false);

  const keptBlocks = remixed.cards[0].views[0].blocks;
  const keptWidget = keptBlocks.find((b) => b.id === 'blk_widget');
  assert.ok(keptWidget);
  assert.equal(keptWidget.props.widgetId, 'w_budget_calc');
  assert.equal(keptWidget.props.html, source.cards[0].views[0].blocks.find((b) => b.id === 'blk_widget').props.html);
  assert.deepEqual(keptWidget.props.boundEntityIds, ['ent_projects']);

  const keptReactionBar = keptBlocks.find((b) => b.id === 'blk_rxn');
  assert.ok(keptReactionBar);
  assert.equal('cheersCount' in keptReactionBar.props, false);
  assert.equal('viewerEmojis' in keptReactionBar.props, false);

  // Calling sanitizeDocumentForRemix with 1 arg preserves existing spaceId
  const remixedOneArg = sanitizeDocumentForRemix(source);
  assert.equal(remixedOneArg.spaceId, source.spaceId);

  const validation = validateSpaceDocumentV3(remixed);
  assert.equal(validation.valid, true, validation.errors.join('; '));
});

test('V41-15: redactRestrictedDocEmbeds inspects attrs.block, nested children, boundEntityIds, queries, and card refs', () => {
  const docJson = {
    type: 'doc',
    content: [
      {
        type: 'spaceEmbed',
        attrs: {
          block: {
            id: 'blk_allowed_table',
            schemaVersion: 1,
            type: 'table',
            props: { entityId: 'ent_tasks' },
          },
        },
      },
      {
        type: 'spaceEmbed',
        attrs: {
          block: {
            id: 'blk_secret_table',
            schemaVersion: 1,
            type: 'table',
            props: { entityId: 'ent_margins' },
          },
        },
      },
      {
        type: 'spaceEmbed',
        attrs: {
          block: {
            id: 'blk_secret_metrics',
            schemaVersion: 1,
            type: 'metric-row',
            props: {
              items: [{ label: 'Revenue', queryId: 'qry_secret_rev' }],
            },
          },
        },
      },
      {
        type: 'spaceEmbed',
        attrs: {
          block: {
            id: 'blk_secret_widget',
            schemaVersion: 1,
            type: 'custom-widget',
            props: {
              widgetId: 'w_1',
              title: 'Calc',
              version: 1,
              html: '<div></div>',
              heightMode: 'auto',
              boundEntityIds: ['ent_tasks', 'ent_margins'],
              capabilities: ['read'],
            },
          },
        },
      },
      {
        type: 'spaceEmbed',
        attrs: {
          block: {
            id: 'blk_nested_cols',
            schemaVersion: 1,
            type: 'columns',
            props: { columns: 2 },
            children: [
              {
                id: 'blk_child_ok',
                schemaVersion: 1,
                type: 'callout',
                props: { body: 'Public note' },
              },
              {
                id: 'blk_child_secret_link',
                schemaVersion: 1,
                type: 'card-link',
                props: { label: 'Owner Margins', targetCardId: 'crd_owner_only' },
              },
            ],
          },
        },
      },
    ],
  };

  const redacted = redactRestrictedDocEmbeds(
    docJson,
    new Set(['ent_tasks']),
    new Set(['qry_public']),
    new Set(['crd_public'])
  );

  assert.equal(redacted.content[0].type, 'spaceEmbed');
  assert.equal(redacted.content[0].attrs.block.id, 'blk_allowed_table');
  for (const idx of [1, 2, 3, 4]) {
    assert.equal(redacted.content[idx].type, 'paragraph', `expected node ${idx} to be redacted`);
    assert.equal(redacted.content[idx].content[0].text, '🔒 Content restricted');
  }
});
