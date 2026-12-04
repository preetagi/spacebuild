import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

let cachedDeskHelpers = null;
async function loadDeskHelpers() {
  if (cachedDeskHelpers) return cachedDeskHelpers;
  let src = readRepoFile('apps/space-mango-web/src/features/v3-desk/desk/desk-helpers.ts');
  src = stripTypeScriptTypes(src, { mode: 'strip' });
  cachedDeskHelpers = await import(`data:text/javascript,${encodeURIComponent(src)}`);
  return cachedDeskHelpers;
}

function loadUseDeskState() {
  let src = readRepoFile('apps/space-mango-web/src/features/v3-desk/desk/useDeskState.ts');
  src = stripTypeScriptTypes(src, { mode: 'strip' });
  src = src
    .replace(/^import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, '')
    .replace(/\bexport\s+(const|function)\b/g, '$1');

  const mod = { exports: {} };
  vm.runInNewContext(
    `const useCallback = (fn) => fn;
     const useReducer = (_reducer, arg, init) => [init ? init(arg) : arg, () => {}];
     const detectShareToken = (t) => t || "";
     ${src}
     module.exports = { createInitialDeskState, useDeskState };`,
    {
      module: mod,
      exports: mod.exports,
    },
  );
  return mod.exports;
}

function loadApiWithMockFetch(mockFetch) {
  let src = readRepoFile('apps/space-mango-web/src/features/v3-desk/api.ts');
  src = stripTypeScriptTypes(src, { mode: 'strip' });
  src = src
    .replace(/^import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, '')
    .replace(/\bexport\s+(async\s+function|function|class|const)\b/g, '$1');

  const mod = { exports: {} };
  vm.runInNewContext(
    `const authenticatedFetch = mockFetch;
     const publicOrAuthenticatedFetch = mockFetch;
     ${src}
     module.exports = { sendNebulaTurn, decideNebulaAction };`,
    {
      module: mod,
      exports: mod.exports,
      mockFetch,
      Headers,
      JSON,
      encodeURIComponent,
      Error,
      Number,
      Array,
      TextDecoder,
      URL,
    },
  );
  return mod.exports;
}

test('computeNextLeftSpaceOrigin places spaces left-adjacently (0 -> -1240 -> -2480)', async () => {
  const { DEFAULT_SPACE_CLUSTER_WIDTH, computeNextLeftSpaceOrigin } = await loadDeskHelpers();
  assert.equal(DEFAULT_SPACE_CLUSTER_WIDTH, 1240);

  const origins = {};
  const first = computeNextLeftSpaceOrigin(origins);
  assert.deepEqual(first, { x: 0, y: 0 });

  origins.spc_1 = first;
  const second = computeNextLeftSpaceOrigin(origins);
  assert.deepEqual(second, { x: -1240, y: 0 });

  origins.spc_2 = second;
  const third = computeNextLeftSpaceOrigin(origins);
  assert.deepEqual(third, { x: -2480, y: 0 });

  origins.spc_3 = third;
  // Custom cluster width still aligns relative to minimum X
  assert.deepEqual(computeNextLeftSpaceOrigin(origins, 1000), { x: -3480, y: 0 });
});

test('computeNextLeftSpaceOrigin handles empty or non-finite origin maps safely', async () => {
  const { computeNextLeftSpaceOrigin } = await loadDeskHelpers();

  assert.deepEqual(computeNextLeftSpaceOrigin({}), { x: 0, y: 0 });
  assert.deepEqual(
    computeNextLeftSpaceOrigin({ broken: { x: Number.NaN, y: 0 } }),
    { x: 0, y: 0 },
  );
});

test('computePanToSpaceOrigin pans to origin and clamps NaN / out-of-range zoom to [0.45, 1.5]', async () => {
  const { computePanToSpaceOrigin } = await loadDeskHelpers();

  // Normal zoom with default padding { x: 48, y: 24 }
  assert.deepEqual(computePanToSpaceOrigin({ x: -1240, y: 0 }, 1), { x: 1288, y: 24 });
  assert.deepEqual(computePanToSpaceOrigin({ x: -2480, y: 100 }, 0.5), { x: 1288, y: -26 });

  // Low zoom clamps to 0.45
  assert.deepEqual(computePanToSpaceOrigin({ x: -1000, y: 0 }, 0.1), { x: 498, y: 24 });
  assert.deepEqual(computePanToSpaceOrigin({ x: -1000, y: 0 }, -5), { x: 498, y: 24 });

  // High zoom clamps to 1.5
  assert.deepEqual(computePanToSpaceOrigin({ x: -1000, y: 0 }, 3.2), { x: 1548, y: 24 });

  // NaN / Infinity / undefined fall back to safe zoom 1 within [0.45, 1.5]
  assert.deepEqual(computePanToSpaceOrigin({ x: -1240, y: 0 }, Number.NaN), { x: 1288, y: 24 });
  assert.deepEqual(computePanToSpaceOrigin({ x: -1240, y: 0 }, Number.POSITIVE_INFINITY), {
    x: 1288,
    y: 24,
  });
  assert.deepEqual(computePanToSpaceOrigin({ x: -1240, y: 0 }, undefined), { x: 1288, y: 24 });

  // Custom padding and zero origin never produce -0
  const zeroPan = computePanToSpaceOrigin({ x: 0, y: 0 }, 1, { x: 0, y: 0 });
  assert.equal(Object.is(zeroPan.x, 0), true);
  assert.equal(Object.is(zeroPan.y, 0), true);
});

test('computeFitAllViewport bounds zoom within [0.45, 1.5] and handles empty/invalid inputs safely', async () => {
  const { computeFitAllViewport } = await loadDeskHelpers();

  // Empty origin map
  const emptyFit = computeFitAllViewport({}, 1440, 900);
  assert.deepEqual(emptyFit, { pan: { x: 0, y: 0 }, zoom: 1 });

  // Single space in large viewport -> bounded at <= 1.5
  const largeFit = computeFitAllViewport({ spc_1: { x: 0, y: 0 } }, 4000, 3000);
  assert.equal(largeFit.zoom, 1.5);
  assert.ok(Number.isFinite(largeFit.pan.x) && Number.isFinite(largeFit.pan.y));

  // Many spaces across wide span -> bounded at >= 0.45
  const wideFit = computeFitAllViewport(
    {
      spc_1: { x: 0, y: 0 },
      spc_2: { x: -1240, y: 0 },
      spc_3: { x: -2480, y: 0 },
      spc_4: { x: -3720, y: 0 },
    },
    1280,
    800,
  );
  assert.equal(wideFit.zoom, 0.45);
  assert.ok(Number.isFinite(wideFit.pan.x) && Number.isFinite(wideFit.pan.y));

  // Invalid viewport dimensions remain safe and finite
  for (const [w, h] of [
    [0, 800],
    [1200, -10],
    [Number.NaN, 900],
    [1200, Number.NaN],
  ]) {
    const res = computeFitAllViewport({ spc_1: { x: -1240, y: 0 } }, w, h);
    assert.ok(res.zoom >= 0.45 && res.zoom <= 1.5);
    assert.ok(Number.isFinite(res.pan.x) && Number.isFinite(res.pan.y));
  }
});

test('resolveEffectiveLayoutMode preserves mobile sidebar lock', async () => {
  const { resolveEffectiveLayoutMode } = await loadDeskHelpers();

  assert.equal(resolveEffectiveLayoutMode('canvas', true), 'sidebar');
  assert.equal(resolveEffectiveLayoutMode('sidebar', true), 'sidebar');
  assert.equal(resolveEffectiveLayoutMode('canvas', false), 'canvas');
  assert.equal(resolveEffectiveLayoutMode('sidebar', false), 'sidebar');
});

test('createInitialDeskState preserves default chatExpanded=false and supports optional initialChatExpanded', () => {
  const { createInitialDeskState } = loadUseDeskState();

  const defaultState = createInitialDeskState('spc_1', 'tok_1');
  assert.equal(defaultState.activeSpaceId, 'spc_1');
  assert.equal(defaultState.shareToken, 'tok_1');
  assert.equal(defaultState.chatExpanded, false);

  const expandedState = createInitialDeskState('spc_1', 'tok_1', true);
  assert.equal(expandedState.chatExpanded, true);
});

test('sendNebulaTurn forwards layoutMode and canvasContext and preserves canvasCommands', async () => {
  const captured = [];
  const mockCanvasCommands = [
    { type: 'set_layout_mode', layoutMode: 'canvas' },
    { type: 'focus_canvas_space', spaceId: 'spc_2' },
  ];
  const mockFetch = async (url, init) => {
    captured.push({ url, init: { ...init, body: JSON.parse(init.body) } });
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        reply: 'Focused on your canvas space.',
        canvasCommands: mockCanvasCommands,
      }),
    };
  };

  const { sendNebulaTurn } = loadApiWithMockFetch(mockFetch);
  const canvasContext = {
    layoutMode: 'canvas',
    pan: { x: 1288, y: 24 },
    zoom: 1,
    openSpaceIds: ['spc_1', 'spc_2'],
    spaces: [
      { spaceId: 'spc_1', name: 'Trip', x: 0, y: 0, openCardIds: ['crd_1'] },
      { spaceId: 'spc_2', name: 'Budget', x: -1240, y: 0, openCardIds: ['crd_2'] },
    ],
  };

  const result = await sendNebulaTurn({
    threadId: 'thr_1',
    message: 'Focus Budget space on canvas',
    layoutMode: 'canvas',
    canvasContext,
  });

  assert.equal(captured.length, 1);
  assert.equal(captured[0].url, '/api/v3/nebula/turn');
  assert.equal(captured[0].init.body.layoutMode, 'canvas');
  assert.deepEqual(captured[0].init.body.canvasContext, canvasContext);
  assert.deepEqual(result.canvasCommands, mockCanvasCommands);
});
