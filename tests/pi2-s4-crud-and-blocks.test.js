import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

if (!fs.existsSync(path.join(ROOT, 'node_modules', '@space-mango', 'spec'))) {
  const loaderSource = `
    export async function resolve(specifier, context, nextResolve) {
      if (specifier === '@space-mango/spec') {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,' + encodeURIComponent('export const redactRestrictedDocEmbeds = (d) => d; export const sanitizeDocumentForRemix = (d) => d;'),
        };
      }
      return nextResolve(specifier, context);
    }
  `;
  register(`data:text/javascript,${encodeURIComponent(loaderSource)}`);
}

const { createV3SpaceStore, V3StoreError } = await import(
  '../apps/fluid-workspace/modules/v3/store.js'
);

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

/**
 * Loads `executeDeterministicAction` directly from `actionRunner.ts` for Node unit testing
 * without requiring a bundler or workspace `node_modules`.
 */
function loadActionRunner() {
  let src = readRepoFile('apps/space-mango-web/src/features/v3-desk/desk/actionRunner.ts');
  src = src
    .replace(/^import\s+type\s+[\s\S]*?from\s+["'][^"']+["']\s*$/gm, '')
    .replace(/^import\s+\{[^}]*\}\s+from\s+["']@\/auth\/client["']\s*$/gm, 'const authenticatedFetch = async () => { throw new Error("not mocked"); };')
    .replace(/export\s+interface\s+\w+\s*\{[\s\S]*?\n\}/g, '')
    .replace(/function\s+resolveTargetRecord\s*\([\s\S]*?\):\s*\{[^}]+\}\s*\|\s*null\s*\{/g, 'function resolveTargetRecord(entityId, currentRecord, updatedRecordsByKey) {')
    .replace(/function\s+isWriteResultWithRecord\s*\([^)]*\):\s*result\s+is\s+\{[^}]+\}\s*\{/g, 'function isWriteResultWithRecord(result) {')
    .replace(/export\s+async\s+function\s+executeDeterministicAction\s*\(\{([\s\S]*?)\}:\s*ExecuteDeterministicActionParams\):\s*Promise<ExecuteDeterministicActionResult>\s*\{/, 'async function executeDeterministicAction({$1}) {')
    .replace(/\(result\s+as\s+Record<string,\s*unknown>\)/g, 'result')
    .replace(/\(result\s+as\s+\{\s*record\?:\s*SpaceRecord\s*\}\)/g, 'result')
    .replace(/const\s+steps\s*=\s*\(Array\.isArray\(action\.steps\)\s*\?\s*action\.steps\s*:\s*\[\]\)\s*as\s*Array<[\s\S]*?\n\s*>/g, 'const steps = Array.isArray(action.steps) ? action.steps : []')
    .replace(/const\s+updatedRecordsByKey\s*=\s*new\s+Map<[^>]+>\(\)/g, 'const updatedRecordsByKey = new Map()')
    .replace(/let\s+activeRecord\s*=\s*currentRecord\s*\?\?\s*null/g, 'let activeRecord = currentRecord ?? null')
    .replace(/const\s+nextRecord:\s*SpaceRecord\s*=/g, 'const nextRecord =')
    .replace(/let\s+parsed:\s*URL/g, 'let parsed');

  const mod = { exports: {} };
  vm.runInNewContext(`${src}\nmodule.exports = { executeDeterministicAction };`, {
    module: mod,
    exports: mod.exports,
    URL,
    Map,
    Error,
    Number,
    Array,
    String,
    Boolean,
    Object,
  });
  return mod.exports.executeDeterministicAction;
}

/**
 * Loads `sliceCalendarWeek` directly from `blocks/calendar/index.tsx`.
 */
function loadSliceCalendarWeek() {
  const src = readRepoFile('apps/space-mango-web/src/features/v3-desk/blocks/calendar/index.tsx');
  const match = src.match(/export\s+function\s+sliceCalendarWeek[\s\S]*?\n\}/);
  assert.ok(match, 'sliceCalendarWeek must be exported from calendar/index.tsx');
  const js = match[0]
    .replace(/export\s+function\s+sliceCalendarWeek<[^>]+>\(cells:\s*T\[\],\s*anchorKey:\s*string\):\s*T\[\]\s*\{/, 'function sliceCalendarWeek(cells, anchorKey) {');
  const mod = { exports: {} };
  vm.runInNewContext(`${js}\nmodule.exports = { sliceCalendarWeek };`, { module: mod, exports: mod.exports, Math });
  return mod.exports.sliceCalendarWeek;
}

/**
 * Loads `validateImageFileCandidate` and `validateImageDataUrl` directly from `FieldInputs.tsx`.
 */
function loadImageValidators() {
  const src = readRepoFile('apps/space-mango-web/src/features/v3-desk/blocks/shared/FieldInputs.tsx');
  const start = src.indexOf('export const MAX_IMAGE_INPUT_BYTES');
  const end = src.indexOf('export async function compressImageFileToDataUrl');
  assert.ok(start >= 0 && end > start, 'Image validator constants/functions must exist in FieldInputs.tsx');
  const slice = src
    .slice(start, end)
    .replace(/^export\s+/gm, '')
    .replace(/:\s*\{\s*type\?:\s*string;\s*size\?:\s*number;\s*name\?:\s*string\s*\}\s*\|\s*null\s*\|\s*undefined,?/g, ',')
    .replace(/\):\s*\{\s*ok:\s*true\s*\}\s*\|\s*\{\s*ok:\s*false;\s*error:\s*string\s*\}\s*\{/g, ') {')
    .replace(/dataUrl:\s*string,\s*maxBytes\s*=\s*MAX_IMAGE_DATA_URL_BYTES,?/g, 'dataUrl, maxBytes = MAX_IMAGE_DATA_URL_BYTES');

  const mod = { exports: {} };
  vm.runInNewContext(
    `${slice}\nmodule.exports = { validateImageFileCandidate, validateImageDataUrl, MAX_IMAGE_INPUT_BYTES, MAX_IMAGE_DATA_URL_BYTES };`,
    { module: mod, exports: mod.exports, TextEncoder, String },
  );
  return mod.exports;
}

/**
 * Loads `parseAndValidateCsv` directly from `useSpaceActions.ts`.
 */
function loadCsvParser() {
  const src = readRepoFile('apps/space-mango-web/src/features/v3-desk/desk/useSpaceActions.ts');
  const start = src.indexOf('function parseCsvLines');
  const end = src.indexOf('export type UseSpaceActionsOptions');
  assert.ok(start >= 0 && end > start, 'parseCsvLines and parseAndValidateCsv must exist in useSpaceActions.ts');
  const slice = src
    .slice(start, end)
    .replace(/^export\s+/gm, '')
    .replace(/function\s+parseCsvLines\(text:\s*string\):\s*string\[\]\[\]\s*\{/, 'function parseCsvLines(text) {')
    .replace(/function\s+parseAndValidateCsv\([\s\S]*?\):\s*ParsedCsvImport\s*\{/, 'function parseAndValidateCsv(csvText, fields, maxRows = 500) {')
    .replace(/:\s*string\[\]\[\]\s*=/g, ' =')
    .replace(/:\s*string\[\]\s*=/g, ' =')
    .replace(/const\s+matchedColumns:\s*Array<[\s\S]*?>\s*=/g, 'const matchedColumns =')
    .replace(/const\s+rows:\s*Array<[\s\S]*?>\s*=/g, 'const rows =')
    .replace(/const\s+recordValues:\s*Record<[\s\S]*?>\s*=/g, 'const recordValues =')
    .replace(/let\s+inQuotes\s*=\s*false/g, 'let inQuotes = false')
    .replace(/new\s+Map<[^>]+>\(\)/g, 'new Map()');

  const mod = { exports: {} };
  vm.runInNewContext(`${slice}\nmodule.exports = { parseAndValidateCsv };`, {
    module: mod,
    exports: mod.exports,
    Map,
    Error,
    Number,
    Object,
    String,
    Boolean,
  });
  return mod.exports.parseAndValidateCsv;
}

/**
 * Loads `resolveCaptureQueueStatuses` directly from `blocks/capture-queue/index.tsx`.
 */
function loadCaptureQueueHelper() {
  const src = readRepoFile('apps/space-mango-web/src/features/v3-desk/blocks/capture-queue/index.tsx');
  const start = src.indexOf('export function resolveCaptureQueueStatuses');
  const end = src.indexOf('export default function CaptureQueueBlock');
  assert.ok(start >= 0 && end > start, 'resolveCaptureQueueStatuses must exist in capture-queue/index.tsx');
  const slice = src
    .slice(start, end)
    .replace(/^export\s+/gm, '')
    .replace(/function\s+resolveCaptureQueueStatuses\([\s\S]*?\):\s*\{[^}]+\}\s*\{/, 'function resolveCaptureQueueStatuses(entity, statusFieldId, props) {');
  const mod = { exports: {} };
  vm.runInNewContext(`${slice}\nmodule.exports = { resolveCaptureQueueStatuses };`, {
    module: mod,
    exports: mod.exports,
    Array,
    String,
  });
  return mod.exports.resolveCaptureQueueStatuses;
}

const OWNER = { id: 'owner-1', name: 'Owner', email: 'owner@example.com' };
const EDITOR = { id: 'editor-1', name: 'Editor', email: 'editor@example.com' };
const MEMBER = { id: 'member-1', name: 'Member', email: 'member@example.com' };
const VIEWER = { id: 'viewer-1', name: 'Viewer', email: 'viewer@example.com' };

async function createTestSpaceWithRoles() {
  const store = createV3SpaceStore({ seedSamples: false });
  const detail = await store.createSpace(OWNER, { name: 'Sprint 4 Space' });
  const spaceId = detail.spaceId || detail.space.id;
  const afterCard = await store.createManualCard(OWNER, spaceId, {
    kind: 'tracker',
    title: 'Initial Card',
  });
  const cardId = afterCard.document.cards[afterCard.document.cards.length - 1].id;
  await store.addMember(OWNER, spaceId, { userId: EDITOR.id, name: EDITOR.name, email: EDITOR.email, role: 'editor' });
  await store.addMember(OWNER, spaceId, { userId: MEMBER.id, name: MEMBER.name, email: MEMBER.email, role: 'member' });
  await store.addMember(OWNER, spaceId, { userId: VIEWER.id, name: VIEWER.name, email: VIEWER.email, role: 'viewer' });
  return { store, spaceId, cardId };
}

// ============================================================================
// POSITIVE TESTS
// ============================================================================

test('Positive: Rename Space, Rename Card, Delete Card, and Archive Space succeed with owner/editor RBAC', async () => {
  const { store, spaceId, cardId } = await createTestSpaceWithRoles();

  // 1. Rename Space (owner)
  const renamedSpace = await store.updateSpace(OWNER, spaceId, { name: 'Renamed Sprint 4 Space' });
  assert.equal(renamedSpace.name, 'Renamed Sprint 4 Space');
  const fetched = await store.getSpace(OWNER, spaceId);
  assert.equal(fetched.name, 'Renamed Sprint 4 Space');

  // 2. Rename Card (editor with shape access)
  const renamedCard = await store.renameCard(EDITOR, spaceId, cardId, 'Renamed Card Title');
  assert.equal(renamedCard.title, 'Renamed Card Title');
  const detailAfterRename = await store.getSpaceDetail(OWNER, spaceId);
  assert.equal(detailAfterRename.document.cards.find((c) => c.id === cardId).title, 'Renamed Card Title');

  // 3. Delete Card (owner)
  const deletedCard = await store.deleteCard(OWNER, spaceId, cardId);
  assert.equal(deletedCard.deleted, true);
  const detailAfterDelete = await store.getSpaceDetail(OWNER, spaceId);
  assert.equal(detailAfterDelete.document.cards.some((c) => c.id === cardId), false);

  // 4. Archive Space (owner)
  const archived = await store.archiveSpace(OWNER, spaceId);
  assert.equal(archived.spaceId, spaceId);
  assert.ok(archived.archivedAt);
  const visibleSpaces = await store.listSpaces(OWNER);
  assert.equal(visibleSpaces.some((s) => s.id === spaceId), false);
});

test('Positive: CSV Import parses 10 rows and maps headers to entity fields', () => {
  const parseAndValidateCsv = loadCsvParser();
  const fields = {
    title: { label: 'Task Title', type: 'text', required: true },
    points: { label: 'Points', type: 'number' },
    done: { label: 'Completed', type: 'boolean' },
    tags: { label: 'Tags', type: 'tags' },
  };
  const lines = ['Task Title,Points,Completed,Tags'];
  for (let i = 1; i <= 10; i += 1) {
    lines.push(`"Task ${i}",${i * 2},${i % 2 === 0 ? 'true' : 'false'},alpha;beta`);
  }
  const result = parseAndValidateCsv(lines.join('\n'), fields, 500);
  assert.equal(result.rows.length, 10);
  assert.equal(result.capped, false);
  assert.deepEqual(JSON.parse(JSON.stringify(result.rows[0])), {
    title: 'Task 1',
    points: 2,
    done: false,
    tags: ['alpha', 'beta'],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(result.rows[9])), {
    title: 'Task 10',
    points: 20,
    done: true,
    tags: ['alpha', 'beta'],
  });
});

test('Positive: Calendar Week slice on day 22 of month returns the week containing day 22', () => {
  const sliceCalendarWeek = loadSliceCalendarWeek();
  // Build a 35-cell month grid (e.g. starts Sunday day 1 .. 31 + 4 trailing)
  const cells = [];
  for (let d = 1; d <= 31; d += 1) {
    cells.push({ key: `2026-03-${String(d).padStart(2, '0')}`, dayNum: d, inMonth: true });
  }
  for (let d = 1; d <= 4; d += 1) {
    cells.push({ key: `2026-04-${String(d).padStart(2, '0')}`, dayNum: d, inMonth: false });
  }
  const week = sliceCalendarWeek(cells, '2026-03-22');
  assert.equal(week.length, 7);
  assert.equal(week[0].key, '2026-03-22');
  assert.equal(week[6].key, '2026-03-28');
});

test('Positive: Client image validator accepts valid image file & <= 120 KB data URL', () => {
  const { validateImageFileCandidate, validateImageDataUrl } = loadImageValidators();
  assert.equal(validateImageFileCandidate({ type: 'image/png', size: 51200, name: 'photo.png' }).ok, true);
  assert.equal(validateImageFileCandidate({ type: 'image/webp', size: 1024, name: 'cam.webp' }).ok, true);
  const smallDataUrl = `data:image/webp;base64,${'A'.repeat(1024)}`;
  assert.equal(validateImageDataUrl(smallDataUrl).ok, true);
});

test('Positive: Capture Queue reads status options dynamically from entity schema & passes record version', () => {
  const resolveCaptureQueueStatuses = loadCaptureQueueHelper();
  const res = resolveCaptureQueueStatuses(
    {
      label: 'Inbox',
      fields: {
        status: { label: 'Status', type: 'select', options: ['New', 'In Review', 'Approved'] },
      },
    },
    'status',
    {},
  );
  assert.equal(res.unclassifiedValue, 'New');
  assert.deepEqual(
    res.triageOptions.map((o) => o.value),
    ['In Review', 'Approved'],
  );

  const cqSource = readRepoFile('apps/space-mango-web/src/features/v3-desk/blocks/capture-queue/index.tsx');
  assert.match(cqSource, /rec\.recordVersion/);
});

test('Positive: PopoutCardPage passes spaceId, readOnly, pollsById, onRunQuery, and uses useSpaceEventStream', () => {
  const popoutSrc = readRepoFile('apps/space-mango-web/src/features/v3-desk/PopoutCardPage.tsx');
  assert.match(popoutSrc, /spaceId=\{spaceId\}/);
  assert.match(popoutSrc, /readOnly=\{currentRole === "viewer"\}/);
  assert.match(popoutSrc, /pollsById=\{pollsById\}/);
  assert.match(popoutSrc, /onRunQuery=\{handleRunQuery\}/);
  assert.match(popoutSrc, /useSpaceEventStream\(/);
});

// ============================================================================
// NEGATIVE TESTS
// ============================================================================

test('Negative 1: viewer and member roles receive 403 FORBIDDEN on Space archive/rename and Card delete/rename', async () => {
  const { store, spaceId, cardId } = await createTestSpaceWithRoles();

  for (const actor of [VIEWER, MEMBER]) {
    await assert.rejects(
      async () => store.updateSpace(actor, spaceId, { name: 'Hacked Space' }),
      (err) => err instanceof V3StoreError && err.status === 403 && err.code === 'FORBIDDEN',
    );
    await assert.rejects(
      async () => store.archiveSpace(actor, spaceId),
      (err) => err instanceof V3StoreError && err.status === 403 && err.code === 'FORBIDDEN',
    );
    await assert.rejects(
      async () => store.renameCard(actor, spaceId, cardId, 'Hacked Card'),
      (err) => err instanceof V3StoreError && err.status === 403 && err.code === 'FORBIDDEN',
    );
    await assert.rejects(
      async () => store.deleteCard(actor, spaceId, cardId),
      (err) => err instanceof V3StoreError && err.status === 403 && err.code === 'FORBIDDEN',
    );
  }
});

test('Negative 2: actionRunner rejects unsafe open_url protocol and returns calm no-selection notice without mutating row 0', async () => {
  const executeDeterministicAction = loadActionRunner();
  let updateCalled = false;

  // Unsafe protocol
  await assert.rejects(
    () =>
      executeDeterministicAction({
        action: {
          id: 'act_xss',
          label: 'Open',
          steps: [{ kind: 'open_url', url: 'javascript:alert(1)' }],
        },
        currentRecord: null,
        recordsByEntity: {},
        onCreateRecord: async () => ({}),
        onUpdateRecord: async () => {
          updateCalled = true;
          return {};
        },
        onNavigateCard: () => {},
      }),
    /Only https:\/\/ URLs are allowed/,
  );

  // set_fields with no selected record must NOT mutate row 0
  const row0 = {
    id: 'rec_0',
    entityId: 'tasks',
    recordVersion: 1,
    values: { title: 'Row Zero', status: 'Open' },
  };
  const result = await executeDeterministicAction({
    action: {
      id: 'act_set',
      label: 'Mark Done',
      entityId: 'tasks',
      steps: [{ kind: 'set_fields', entityId: 'tasks', values: { status: 'Done' } }],
    },
    currentRecord: null,
    recordsByEntity: { tasks: [row0] },
    onCreateRecord: async () => ({}),
    onUpdateRecord: async () => {
      updateCalled = true;
      return {};
    },
    onNavigateCard: () => {},
  });

  assert.equal(updateCalled, false);
  assert.equal(result.executedSteps, 0);
  assert.ok(result.notice && result.notice.toLowerCase().includes('select a record'));
});

test('Negative 3: Oversized and non-image file uploads reject cleanly before write', () => {
  const { validateImageFileCandidate, validateImageDataUrl, MAX_IMAGE_INPUT_BYTES, MAX_IMAGE_DATA_URL_BYTES } =
    loadImageValidators();

  const nonImage = validateImageFileCandidate({ type: 'application/pdf', size: 1024, name: 'doc.pdf' });
  assert.equal(nonImage.ok, false);

  const emptyFile = validateImageFileCandidate({ type: 'image/png', size: 0, name: 'empty.png' });
  assert.equal(emptyFile.ok, false);

  const oversizedRaw = validateImageFileCandidate({
    type: 'image/jpeg',
    size: MAX_IMAGE_INPUT_BYTES + 1,
    name: 'huge.jpg',
  });
  assert.equal(oversizedRaw.ok, false);

  const oversizedDataUrl = `data:image/webp;base64,${'A'.repeat(MAX_IMAGE_DATA_URL_BYTES + 10)}`;
  const dataCheck = validateImageDataUrl(oversizedDataUrl);
  assert.equal(dataCheck.ok, false);
});
