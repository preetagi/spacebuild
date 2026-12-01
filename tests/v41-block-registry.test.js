import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  applyAppSpecDiff,
  blockRegistry,
  generateBuilderBlockCatalog,
  MAX_BLOCK_TREE_DEPTH,
  migrateLegacyOpenUiView,
  SAMPLE_GOA_SPACE_V3,
  sanitizeDocumentForRemix,
  SpaceBlockSchema,
  validateSpaceBlockTree,
  validateSpaceDocumentV3,
} from '@space-mango/spec';

import {
  dryRunDiffOps,
  synthesizeAppSpecDiff,
  VALID_BLOCK_TYPES_V4,
} from '../apps/fluid-workspace/modules/v3/builder.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

test('V41-17: packages/space-spec has zero React/DB/network/app imports and legacy duplicates are deleted', () => {
  const specSrcDir = path.join(repoRoot, 'packages', 'space-spec', 'src');
  const files = fs.readdirSync(specSrcDir).filter((f) => f.endsWith('.ts'));
  assert.ok(files.length >= 3, 'Expected index.ts, block-registry.ts, space-document.ts');

  const forbiddenImportPattern = /from\s+['"](?:react|react-dom|pg|node:http|node:https|apps\/|\.\.\/\.\.\/apps)/;
  for (const file of files) {
    const content = fs.readFileSync(path.join(specSrcDir, file), 'utf8');
    assert.equal(
      forbiddenImportPattern.test(content),
      false,
      `Forbidden import found in packages/space-spec/src/${file}`
    );
  }

  assert.equal(
    fs.existsSync(path.join(repoRoot, 'apps/space-mango-web/src/features/v3-desk/types.ts')),
    false,
    'v3-desk/types.ts must be deleted'
  );
  assert.equal(
    fs.existsSync(path.join(repoRoot, 'apps/space-mango-web/src/features/v3-desk/OpenUiViewRenderer.tsx')),
    false,
    'v3-desk/OpenUiViewRenderer.tsx must be deleted'
  );
});

test('V41-14: blockRegistry covers all 4 categories and rejects invalid/hallucinated props deterministically', () => {
  assert.equal(MAX_BLOCK_TREE_DEPTH, 3);
  for (const requiredType of [
    'stack',
    'columns',
    'section',
    'living-doc',
    'callout',
    'rich-text',
    'divider',
    'table',
    'kanban',
    'calendar',
    'gallery',
    'timeline',
    'chart',
    'metric-row',
    'form',
    'quick-log',
    'checklist',
    'progress-bar',
    'streak-badge',
    'filter-bar',
    'poll',
    'card-link',
    'button-row',
    'reaction-bar',
    'custom-widget',
  ]) {
    assert.ok(requiredType in blockRegistry, `Missing block "${requiredType}" in blockRegistry`);
    assert.ok(VALID_BLOCK_TYPES_V4.has(requiredType), `Missing "${requiredType}" in builder VALID_BLOCK_TYPES_V4`);
  }

  const badUnknownProp = SpaceBlockSchema.safeParse({
    id: 'blk_bad_1',
    schemaVersion: 1,
    type: 'callout',
    props: {
      title: 'Hello',
      hallucinatedProp: true,
    },
  });
  assert.equal(badUnknownProp.success, false, 'Unknown props must fail strict Zod validation');

  const badChart = SpaceBlockSchema.safeParse({
    id: 'blk_bad_chart',
    schemaVersion: 1,
    type: 'chart',
    props: {
      chartType: 'pie-3d',
      entityId: 'ent_tasks',
      xFieldId: 'fld_title',
    },
  });
  assert.equal(badChart.success, false, 'Invalid chartType must fail Zod validation');
});

test('V41-14: nested layout containers validate up to depth 3 and reject depth > 3', () => {
  const baseDoc = structuredClone(SAMPLE_GOA_SPACE_V3);
  baseDoc.version = '4.0';
  const docId = Object.keys(baseDoc.docs || {})[0];
  const queryId = Object.keys(baseDoc.queries || {})[0];
  const taskFields = Object.keys(baseDoc.entities.ent_tasks.fields);
  const firstField = taskFields[0];
  const groupField = taskFields[1] || taskFields[0];

  // Depth 2: columns([living-doc, table])
  const depth2Tree = {
    id: 'blk_cols_root',
    schemaVersion: 1,
    type: 'columns',
    props: { columns: 2, gap: 'md' },
    children: [
      {
        id: 'blk_ldoc',
        schemaVersion: 1,
        type: 'living-doc',
        props: { docId },
      },
      {
        id: 'blk_tbl',
        schemaVersion: 1,
        type: 'table',
        props: { entityId: 'ent_tasks', fieldIds: [firstField, groupField] },
      },
    ],
  };

  // Depth 3: stack([metric-row, columns([chart, kanban])])
  const depth3Tree = {
    id: 'blk_stack_root',
    schemaVersion: 1,
    type: 'stack',
    props: { gap: 'md' },
    children: [
      {
        id: 'blk_metrics',
        schemaVersion: 1,
        type: 'metric-row',
        props: { items: [{ label: 'Open', queryId }] },
      },
      {
        id: 'blk_inner_cols',
        schemaVersion: 1,
        type: 'columns',
        props: { columns: 2 },
        children: [
          {
            id: 'blk_chart',
            schemaVersion: 1,
            type: 'chart',
            props: { chartType: 'bar', entityId: 'ent_tasks', xFieldId: groupField },
          },
          {
            id: 'blk_kanban',
            schemaVersion: 1,
            type: 'kanban',
            props: { entityId: 'ent_tasks', groupFieldId: groupField },
          },
        ],
      },
    ],
  };

  baseDoc.cards[0].views[0].blocks = [depth2Tree];
  assert.deepEqual(validateSpaceDocumentV3(baseDoc), { valid: true, errors: [] });

  baseDoc.cards[0].views[0].blocks = [depth3Tree];
  assert.deepEqual(validateSpaceDocumentV3(baseDoc), { valid: true, errors: [] });

  // Depth 4: reject (> MAX_BLOCK_TREE_DEPTH)
  const depth4Tree = {
    id: 'blk_d1',
    schemaVersion: 1,
    type: 'stack',
    props: {},
    children: [
      {
        id: 'blk_d2',
        schemaVersion: 1,
        type: 'section',
        props: { title: 'D2' },
        children: [
          {
            id: 'blk_d3',
            schemaVersion: 1,
            type: 'columns',
            props: { columns: 2 },
            children: [
              {
                id: 'blk_d4_too_deep',
                schemaVersion: 1,
                type: 'divider',
                props: { label: 'Depth 4' },
              },
            ],
          },
        ],
      },
    ],
  };

  const depth4Check = validateSpaceBlockTree(depth4Tree, 'cards[0].views[0].blocks[0]');
  assert.equal(depth4Check.valid, false);
  assert.ok(depth4Check.errors.some((e) => e.includes('maximum layout nesting depth of 3')));
});

test('V41-14: tree-aware AppSpecDiff ops (insert_block, update_block, move_block, remove_block)', () => {
  const baseDoc = structuredClone(SAMPLE_GOA_SPACE_V3);
  baseDoc.version = '4.0';
  baseDoc.cards[0].views[0].blocks = [
    {
      id: 'blk_sec_1',
      schemaVersion: 1,
      type: 'section',
      props: { title: 'Overview' },
      children: [],
    },
    {
      id: 'blk_tbl_1',
      schemaVersion: 1,
      type: 'table',
      props: { title: 'Tasks', entityId: 'ent_tasks', fieldIds: ['fld_title'] },
    },
  ];

  const evolved = applyAppSpecDiff(baseDoc, [
    {
      op: 'insert_block',
      cardId: baseDoc.cards[0].id,
      viewId: baseDoc.cards[0].views[0].id,
      parentBlockId: 'blk_sec_1',
      block: {
        id: 'blk_note_1',
        schemaVersion: 1,
        type: 'callout',
        props: { title: 'Tip', body: 'Initial', variant: 'info' },
      },
    },
    {
      op: 'update_block',
      cardId: baseDoc.cards[0].id,
      viewId: baseDoc.cards[0].views[0].id,
      blockId: 'blk_note_1',
      props: { body: 'Updated tip' },
    },
    {
      op: 'move_block',
      cardId: baseDoc.cards[0].id,
      viewId: baseDoc.cards[0].views[0].id,
      blockId: 'blk_tbl_1',
      targetParentBlockId: 'blk_sec_1',
    },
  ]);

  const sec = evolved.cards[0].views[0].blocks[0];
  assert.equal(sec.type, 'section');
  assert.equal(sec.children.length, 2);
  assert.equal(sec.children[0].props.body, 'Updated tip');
  assert.equal(sec.children[1].id, 'blk_tbl_1');

  const removed = applyAppSpecDiff(evolved, [
    {
      op: 'remove_block',
      cardId: evolved.cards[0].id,
      viewId: evolved.cards[0].views[0].id,
      blockId: 'blk_note_1',
    },
  ]);
  assert.equal(removed.cards[0].views[0].blocks[0].children.length, 1);
  assert.equal(removed.cards[0].views[0].blocks[0].children[0].id, 'blk_tbl_1');
  assert.deepEqual(validateSpaceDocumentV3(removed), { valid: true, errors: [] });
});

test('V41-14: migrateLegacyOpenUiView converts legacy openui strings cleanly', () => {
  const doc = structuredClone(SAMPLE_GOA_SPACE_V3);
  const legacyView = {
    id: 'vw_legacy',
    label: 'Legacy',
    openui: `
      SectionHero(title="Goa Tasks" subtitle="Stay on top of things")
      MetricRow()
      EntityQuickAdd(entity="ent_tasks" buttonLabel="New Task")
      EntityTable(entity="ent_tasks")
    `,
  };

  const migrated = migrateLegacyOpenUiView(legacyView, doc);
  assert.equal(migrated.length, 4);
  assert.deepEqual(
    migrated.map((b) => b.type),
    ['callout', 'metric-row', 'form', 'table']
  );

  doc.cards[0].views = [{ id: 'vw_legacy', label: 'Legacy', blocks: migrated }];
  doc.cards[0].defaultViewId = 'vw_legacy';
  assert.deepEqual(validateSpaceDocumentV3(doc), { valid: true, errors: [] });
});

test('V41-14: generateBuilderBlockCatalog & builder.js 1-shot error-path delta repair', async () => {
  const catalog = generateBuilderBlockCatalog();
  assert.ok(catalog.includes('Layout Containers'));
  assert.ok(catalog.includes('"living-doc"'));
  assert.ok(catalog.includes('"custom-widget"'));
  assert.equal(catalog.includes('"space-embed"'), false, 'Legacy blocks should be excluded from Builder catalog');

  const docV1 = structuredClone(SAMPLE_GOA_SPACE_V3);
  const capturedPayloads = [];
  let callIndex = 0;

  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    capturedPayloads.push(body);
    callIndex += 1;

    if (callIndex === 1) {
      // First pass returns an invalid block (dangling entityId)
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  ops: [
                    {
                      op: 'insert_block',
                      cardId: docV1.cards[0].id,
                      viewId: docV1.cards[0].views[0].id,
                      block: {
                        id: 'blk_bad_tbl',
                        schemaVersion: 1,
                        type: 'table',
                        props: {
                          entityId: 'ent_does_not_exist',
                          fieldIds: ['fld_title'],
                        },
                      },
                    },
                  ],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 10 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    // Second pass (1-shot repair) fixes entityId to ent_tasks
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                ops: [
                  {
                    op: 'insert_block',
                    cardId: docV1.cards[0].id,
                    viewId: docV1.cards[0].views[0].id,
                    block: {
                      id: 'blk_bad_tbl',
                      schemaVersion: 1,
                      type: 'table',
                      props: {
                        entityId: 'ent_tasks',
                        fieldIds: ['fld_title'],
                      },
                    },
                  },
                ],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 5, completion_tokens: 5 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  const resultOps = await synthesizeAppSpecDiff({
    docV1,
    prompt: 'Add a task table',
    env: { OPENROUTER_API_KEY: 'sk-or-test-key-1234567890' },
    fetchImpl: mockFetch,
  });

  assert.equal(capturedPayloads.length, 2, 'Expected initial synthesis + 1-shot repair pass');
  const repairUserMsg = capturedPayloads[1].messages.find((m) => m.role === 'user')?.content || '';
  assert.ok(repairUserMsg.includes('ent_does_not_exist'), 'Repair prompt must include failing error-path delta');
  assert.equal(repairUserMsg.includes('Sancoale, Goa'), false, 'Repair prompt must NOT resend full AppSpec');

  const dryRun = dryRunDiffOps(docV1, resultOps);
  assert.equal(dryRun.valid, true);
  assert.equal(resultOps._llmMeta?.repairCount, 1);
  assert.deepEqual(resultOps._llmMeta?.usage, {
    promptTokens: 15,
    completionTokens: 15,
    totalTokens: 30,
  });
});

test('V41-14: kanban accepts groupByFieldId and sanitizeDocumentForRemix strips nested private card-links', () => {
  const kanbanWithGroupBy = SpaceBlockSchema.safeParse({
    id: 'blk_kb_groupby',
    schemaVersion: 1,
    type: 'kanban',
    props: { entityId: 'ent_tasks', groupByFieldId: 'fld_assignee' },
  });
  assert.equal(kanbanWithGroupBy.success, true);

  const kanbanMissingGroup = SpaceBlockSchema.safeParse({
    id: 'blk_kb_missing',
    schemaVersion: 1,
    type: 'kanban',
    props: { entityId: 'ent_tasks' },
  });
  assert.equal(kanbanMissingGroup.success, false);

  const doc = structuredClone(SAMPLE_GOA_SPACE_V3);
  doc.version = '4.0';
  const privateCard = structuredClone(doc.cards[0]);
  privateCard.id = 'crd_private_only';
  privateCard.permissions = { owner: 'shape', editor: 'none', member: 'none', viewer: 'none' };
  doc.cards.push(privateCard);

  doc.cards[0].views[0].blocks = [
    {
      id: 'blk_stack_remix',
      schemaVersion: 1,
      type: 'stack',
      props: { gap: 'md' },
      children: [
        {
          id: 'blk_private_link',
          schemaVersion: 1,
          type: 'card-link',
          props: { label: 'Secret', targetCardId: 'crd_private_only' },
        },
        {
          id: 'blk_public_link',
          schemaVersion: 1,
          type: 'card-link',
          props: { label: 'Self', targetCardId: doc.cards[0].id },
        },
      ],
    },
  ];

  const remixed = sanitizeDocumentForRemix(doc, 'spc_remixed', 'Remixed');
  assert.equal(remixed.cards.length, 1);
  const stackChildren = remixed.cards[0].views[0].blocks[0].children;
  assert.equal(stackChildren.length, 1);
  assert.equal(stackChildren[0].id, 'blk_public_link');
});
