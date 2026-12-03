import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
}

function extractEmbeddableBlockTypesFromRegistry() {
  const src = readRepoFile('packages/space-spec/src/block-registry.ts');
  const matches = [];
  const blockPattern = /type:\s*'([a-z0-9-]+)'[\s\S]*?embeddableInDoc:\s*(true|false)/g;
  let match;
  while ((match = blockPattern.exec(src)) !== null) {
    if (match[2] === 'true') {
      matches.push(match[1]);
    }
  }
  return Array.from(new Set(matches));
}

async function loadEmbedCatalogModule(embeddableTypes) {
  const rawTs = readRepoFile('apps/space-mango-web/src/features/v3-desk/blocks/living-doc/embedCatalog.ts');
  const strippedJs = stripTypeScriptTypes(rawTs, { mode: 'strip' });
  const registryObj = Object.fromEntries(
    embeddableTypes.map((type) => [
      type,
      { type, embeddableInDoc: true, description: `Mock ${type} block` },
    ]),
  );
  const rewrittenJs = strippedJs.replace(
    /import\s*\{[\s\S]*?\}\s*from\s*["']@space-mango\/spec["'];?/,
    `const blockRegistry = ${JSON.stringify(registryObj)};`,
  );
  const dataUrl = `data:text/javascript;base64,${Buffer.from(rewrittenJs, 'utf8').toString('base64')}`;
  return import(dataUrl);
}

async function loadLivingDocPureHelpers() {
  const src = readRepoFile('apps/space-mango-web/src/features/v3-desk/LivingDocCard.tsx');
  const helperStart = src.indexOf('export function isSlashTriggerAtSelection(');
  const helperEnd = src.indexOf('function SpaceEmbedNodeView(');
  assert.ok(helperStart !== -1 && helperEnd !== -1 && helperEnd > helperStart, 'Expected pure helpers before SpaceEmbedNodeView');
  const helperTs = src.slice(helperStart, helperEnd);
  const helperJs = stripTypeScriptTypes(helperTs, { mode: 'strip' });
  const dataUrl = `data:text/javascript;base64,${Buffer.from(helperJs, 'utf8').toString('base64')}`;
  return import(dataUrl);
}

test('PI2-S3-02 Positive: All 26 embeddableInDoc block types produce valid blocks matching their exact type (0 callout fallbacks)', async () => {
  const embeddableTypes = extractEmbeddableBlockTypesFromRegistry();
  assert.equal(
    embeddableTypes.length,
    26,
    `Expected 26 embeddableInDoc types in block-registry.ts, found ${embeddableTypes.length}: ${embeddableTypes.join(', ')}`,
  );

  for (const required of ['dependency-gantt', 'map', 'capture-queue', 'spaced-review', 'time-tracker']) {
    assert.ok(embeddableTypes.includes(required), `Missing ${required} in embeddableInDoc registry`);
  }

  const embedCatalog = await loadEmbedCatalogModule(embeddableTypes);
  assert.equal(embedCatalog.DOC_EMBED_MENU_ITEMS.length, 26);

  const sampleDoc = {
    schemaVersion: 3,
    spaceId: 'spc_living_test',
    entities: {
      tasks: {
        label: 'Tasks',
        fields: {
          title: { type: 'string', label: 'Title' },
          status: { type: 'select', label: 'Status', options: ['Todo', 'Doing', 'Done'] },
          dueDate: { type: 'date', label: 'Due Date' },
          points: { type: 'number', label: 'Points' },
          latitude: { type: 'number', label: 'Latitude' },
          longitude: { type: 'number', label: 'Longitude' },
        },
      },
    },
    queries: {
      qry_open: { entityId: 'tasks', op: 'count' },
    },
    cards: [{ id: 'crd_main', title: 'Main Card', views: [] }],
  };

  for (const type of embeddableTypes) {
    const block = embedCatalog.buildDefaultEmbedBlock(type, sampleDoc);
    assert.equal(block.type, type, `Expected exact type "${type}", got "${block.type}"`);
    assert.equal(block.schemaVersion, 1);
    assert.ok(typeof block.id === 'string' && block.id.length > 0);
    assert.ok(block.props && typeof block.props === 'object');
    if (type !== 'callout') {
      assert.notEqual(block.type, 'callout', `Non-callout type "${type}" fell back to callout`);
    }
  }

  // Verify the 5 newly added builders have their required entity/field props populated
  const gantt = embedCatalog.buildDefaultEmbedBlock('dependency-gantt', sampleDoc);
  assert.equal(gantt.props.entityId, 'tasks');
  assert.ok(gantt.props.startDateFieldId);
  assert.ok(gantt.props.endDateFieldId);

  const mapBlock = embedCatalog.buildDefaultEmbedBlock('map', sampleDoc);
  assert.equal(mapBlock.props.entityId, 'tasks');
  assert.equal(mapBlock.props.latitudeFieldId, 'latitude');
  assert.equal(mapBlock.props.longitudeFieldId, 'longitude');

  const queue = embedCatalog.buildDefaultEmbedBlock('capture-queue', sampleDoc);
  assert.equal(queue.props.entityId, 'tasks');
  assert.equal(queue.props.statusFieldId, 'status');

  const review = embedCatalog.buildDefaultEmbedBlock('spaced-review', sampleDoc);
  assert.equal(review.props.entityId, 'tasks');
  assert.equal(review.props.promptFieldId, 'title');

  const tracker = embedCatalog.buildDefaultEmbedBlock('time-tracker', sampleDoc);
  assert.equal(tracker.props.entityId, 'tasks');
});

test('PI2-S3-02 Positive: Mid-document "/" detection triggers at paragraph index 2 of a 5-paragraph doc', async () => {
  const { isSlashTriggerAtSelection } = await loadLivingDocPureHelpers();

  const paragraphs = [
    { type: { name: 'paragraph' }, textContent: 'Meeting intro' },
    { type: { name: 'paragraph' }, textContent: 'Agenda items' },
    { type: { name: 'paragraph' }, textContent: '/' },
    { type: { name: 'paragraph' }, textContent: 'Follow-up notes' },
    { type: { name: 'paragraph' }, textContent: 'Closing summary' },
  ];

  // Paragraph index 2 triggers slash menu
  assert.equal(
    isSlashTriggerAtSelection({ selection: { $from: { parent: paragraphs[2] } } }),
    true,
  );

  // Other paragraphs do not trigger slash menu
  for (const idx of [0, 1, 3, 4]) {
    assert.equal(
      isSlashTriggerAtSelection({ selection: { $from: { parent: paragraphs[idx] } } }),
      false,
    );
  }

  // Non-paragraph nodes (e.g. heading) with "/" do not trigger slash menu
  assert.equal(
    isSlashTriggerAtSelection({
      selection: { $from: { parent: { type: { name: 'heading' }, textContent: '/' } } },
    }),
    false,
  );

  // Verify LivingDocCard.tsx uses isSlashTriggerAtSelection and $from.start()/$from.end()
  const livingDocSrc = readRepoFile('apps/space-mango-web/src/features/v3-desk/LivingDocCard.tsx');
  assert.match(livingDocSrc, /setSlashOpen\(isSlashTriggerAtSelection\(ed\.state\)\)/);
  assert.match(livingDocSrc, /deleteRange\(\{\s*from:\s*\$from\.start\(\),\s*to:\s*\$from\.end\(\)\s*\}\)/);
});

test('PI2-S3-02 Positive: spacemango:insert-doc-block custom event is wired between NebulaMessageBlocks and LivingDocCard', () => {
  const nebulaSrc = readRepoFile('apps/space-mango-web/src/features/v3-desk/NebulaMessageBlocks.tsx');
  const livingDocSrc = readRepoFile('apps/space-mango-web/src/features/v3-desk/LivingDocCard.tsx');

  assert.match(nebulaSrc, /INSERT_DOC_BLOCK_EVENT\s*=\s*["']spacemango:insert-doc-block["']/);
  assert.match(nebulaSrc, /new CustomEvent\(INSERT_DOC_BLOCK_EVENT,\s*\{\s*detail:\s*\{\s*block/);
  assert.match(nebulaSrc, /Insert into Doc/);

  assert.match(livingDocSrc, /window\.addEventListener\(["']spacemango:insert-doc-block["'],\s*handleInsertDocBlock\)/);
  assert.match(livingDocSrc, /type:\s*["']spaceEmbed["'],\s*attrs:\s*\{\s*block\s*\}/);
});

test('PI2-S3-02 Negative: Simulated 409 VERSION_CONFLICT preserves unsaved editor text and exposes conflict recovery', async () => {
  const { isVersionConflictError, shouldApplyRemoteDocContent } = await loadLivingDocPureHelpers();

  assert.equal(isVersionConflictError({ status: 409, code: 'VERSION_CONFLICT' }), true);
  assert.equal(isVersionConflictError({ payload: { code: 'VERSION_CONFLICT' } }), true);
  assert.equal(isVersionConflictError(new Error('409 VERSION_CONFLICT')), true);
  assert.equal(isVersionConflictError({ status: 500, code: 'INTERNAL_ERROR' }), false);

  // Background re-renders must NOT overwrite unsaved local edits or active conflicts
  assert.equal(
    shouldApplyRemoteDocContent({ hasUnsavedLocalChanges: true, hasConflict: false }),
    false,
  );
  assert.equal(
    shouldApplyRemoteDocContent({ hasUnsavedLocalChanges: false, hasConflict: true }),
    false,
  );
  // Explicit "Reload latest" forces reload
  assert.equal(
    shouldApplyRemoteDocContent({ hasUnsavedLocalChanges: true, hasConflict: true, forceReload: true }),
    true,
  );

  const livingDocSrc = readRepoFile('apps/space-mango-web/src/features/v3-desk/LivingDocCard.tsx');
  assert.match(
    livingDocSrc,
    /A teammate updated these notes — Reload latest or Copy your changes/,
  );
  assert.match(livingDocSrc, /Reload latest/);
  assert.match(livingDocSrc, /Copy your changes/);
  assert.match(livingDocSrc, /track\(["']doc_saved["'],\s*\{\s*spaceId\s*\}\)/);
});

test('PI2-S3-02 Negative: Restricted embed_placeholder nodes render redacted without leaking entity data', () => {
  const livingDocSrc = readRepoFile('apps/space-mango-web/src/features/v3-desk/LivingDocCard.tsx');
  const spaceDocSpecSrc = readRepoFile('packages/space-spec/src/space-document.ts');

  // Client-side LivingDocCard renders locked placeholder for restricted / embed_placeholder nodes
  assert.match(livingDocSrc, /if\s*\(attrs\.restricted\s*\|\|\s*attrs\.type\s*===\s*["']embed_placeholder["']\)/);
  assert.match(livingDocSrc, /v3-doc-embed-wrap--locked/);
  assert.match(livingDocSrc, /This live element is visible only to permitted Space members\./);

  // Server-side redactRestrictedDocEmbeds remains intact
  assert.match(spaceDocSpecSrc, /export function redactRestrictedDocEmbeds\(/);
  assert.match(spaceDocSpecSrc, /RESTRICTED_EMBED_NODE/);
  assert.match(spaceDocSpecSrc, /Content restricted/);
});
