import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function loadUseDeskDerived() {
  let src = readRepoFile('apps/space-mango-web/src/features/v3-desk/desk/useDeskDerived.ts');
  src = stripTypeScriptTypes(src, { mode: 'strip' });
  src = src
    .replace(/^import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, '')
    .replace(/\bexport\s+(type|interface)\s+[\s\S]*?\n\}/g, '')
    .replace(/\bexport\s+(const|function)\b/g, '$1');

  const mod = { exports: {} };
  vm.runInNewContext(
    `const useMemo = (fn) => fn();
     const canShapeRole = (role) => role === "owner" || role === "editor";
     const cardAccessForRole = (card, role) => card?.permissions?.[role] ?? "view";
     ${src}
     module.exports = { useDeskDerived };`,
    {
      module: mod,
      exports: mod.exports,
      Object,
      Array,
      Math,
      Boolean,
    },
  );
  return mod.exports;
}

function loadUseDeskEffects() {
  let src = readRepoFile('apps/space-mango-web/src/features/v3-desk/desk/useDeskEffects.ts');
  src = stripTypeScriptTypes(src, { mode: 'strip' });
  src = src
    .replace(/^import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, '')
    .replace(/\bexport\s+(const|function)\b/g, '$1');

  const refs = [];
  let refCursor = 0;
  let capturedEffects = [];
  let capturedShortcutOpts = null;

  const mod = { exports: {} };
  const context = {
    module: mod,
    exports: mod.exports,
    Promise,
    Set,
    Map,
    Object,
    Array,
    Math,
    Boolean,
    useMemo: (fn) => fn(),
    useRef: (init) => {
      if (!refs[refCursor]) {
        refs[refCursor] = { current: init };
      }
      const r = refs[refCursor];
      refCursor += 1;
      return r;
    },
    useEffect: (fn) => {
      capturedEffects.push(fn);
    },
    flushTelemetry: async () => {},
    trackRecordSaved: () => 'record_saved',
    trackReturnRetention: () => {},
    trackSpaceAction: () => {},
    listConnectors: async () => [],
    listMemoryPrinciples: async () => ({ principles: [] }),
    canShapeRole: (role) => role === 'owner' || role === 'editor',
    useKeyboardShortcuts: (opts) => {
      capturedShortcutOpts = opts;
    },
  };
  vm.runInNewContext(
    `${src}
     module.exports = { useDeskEffects };`,
    context,
  );

  return {
    runRender(opts) {
      refCursor = 0;
      capturedEffects = [];
      capturedShortcutOpts = null;
      mod.exports.useDeskEffects(opts);
      for (const effectFn of capturedEffects) {
        effectFn();
      }
      return { shortcutOpts: capturedShortcutOpts };
    },
  };
}

function makeSampleSpaceDetail(cardCount = 3, focusedCardId = null) {
  const cards = Array.from({ length: cardCount }, (_, i) => ({
    id: `crd_${i + 1}`,
    title: `Card ${i + 1}`,
    defaultViewId: `vw_${i + 1}`,
    views: [{ id: `vw_${i + 1}`, label: 'Main', kind: 'overview', blocks: [] }],
    permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
    social: { reactionsEnabled: true, celebrateMilestones: false },
    schemaVersion: 1,
  }));
  return {
    space: { id: 'spc_1', name: 'Test Space', role: 'owner' },
    document: {
      format: 'space-mango-document',
      version: '4.0',
      spaceId: 'spc_1',
      name: 'Test Space',
      icon: 'projects',
      theme: 'cream',
      remixable: true,
      entities: {},
      docs: {},
      actions: {},
      queries: {},
      approvalRules: [],
      aiTasks: {},
      cards,
    },
    hasDraft: false,
    recordsByEntity: {},
    queries: {},
    reactionsByCard: {},
    revisions: [],
    shareLinks: [],
    members: [],
    tasks: [],
    desk: {
      openCardIds: cards.map((c) => c.id),
      minimizedCardIds: [],
      activeViewMap: {},
      focusedCardId,
    },
  };
}

test('CSS invariants: preserves overscroll-behavior: none, 3-pane desktop Sidebar rules, Canvas cluster rules, and < 768px mobile rules', () => {
  const css = readRepoFile('apps/space-mango-web/src/features/v3-desk/v3-desk.css');

  // Guardrail: overscroll-behavior: none on .v3-desk and .v3-infinite-canvas
  assert.match(css, /\.v3-desk\s*\{[\s\S]*?overscroll-behavior:\s*none;/);
  assert.match(css, /\.v3-infinite-canvas\s*\{[\s\S]*?overscroll-behavior:\s*none;/);

  // Desktop 3-pane Sidebar mode (>= 768px)
  assert.match(css, /\.v3-desk--sidebar-3pane\s*\{/);
  assert.match(css, /\.v3-space-rail\s*\{[\s\S]*?width:\s*64px;/);
  assert.match(css, /\.v3-space-rail-add\s*\{/);
  assert.match(css, /\.v3-space-rail-list\s*\{/);
  assert.match(
    css,
    /\.v3-space-rail-item\s*\{[\s\S]*?width:\s*40px;[\s\S]*?height:\s*40px;[\s\S]*?border-radius:\s*10px;/,
  );
  assert.match(css, /\.v3-space-rail-item--active\s*\{/);
  assert.match(css, /\.v3-space-rail-footer\s*\{/);
  assert.match(
    css,
    /\.v3-desk--sidebar-3pane\s+\.v3-chat-panel--center\s*\{[\s\S]*?position:\s*static;[\s\S]*?width:\s*clamp\(340px,\s*34vw,\s*460px\);[\s\S]*?height:\s*100dvh;/,
  );
  assert.match(
    css,
    /\.v3-desk--sidebar-3pane\s+\.v3-desk-main\s*\{[\s\S]*?flex:\s*1;[\s\S]*?min-width:\s*0;[\s\S]*?height:\s*100dvh;[\s\S]*?overflow-y:\s*auto;/,
  );
  // Right corner anchor stays at right: 16px in 3-pane mode even when chat is open
  assert.match(
    css,
    /\.v3-desk--sidebar-3pane\.v3-desk--chat-open\s+\.v3-corner-anchor--right\s*\{[\s\S]*?right:\s*16px;/,
  );

  // Infinite Canvas multi-space cluster & animation styles
  assert.match(css, /\.v3-canvas-space-cluster\s*\{/);
  assert.match(css, /\.v3-canvas-space-cluster-head\s*\{/);
  assert.match(css, /\.v3-canvas-space-cluster--active\s*\{/);
  assert.match(css, /\.v3-canvas-space-remove[\s\S]*?\{/);
  assert.match(
    css,
    /\.v3-infinite-canvas-stage--animating\s*\{[\s\S]*?transition:\s*transform 280ms var\(--v3-ease\);/,
  );
  assert.match(css, /\.v3-canvas-strip-add[\s\S]*?\{/);

  // Mobile (< 768px) hides SpaceRail and prevents horizontal overflow
  assert.match(css, /@media\s*\(max-width:\s*767px\)\s*\{[\s\S]*?\.v3-space-rail\s*\{[\s\S]*?display:\s*none;/);
  assert.match(css, /@media\s*\(max-width:\s*767px\)\s*\{[\s\S]*?\.v3-desk--sidebar-3pane\s*\{[\s\S]*?overflow-x:\s*hidden;/);
  assert.match(css, /@media\s*\(max-width:\s*767px\)\s*\{[\s\S]*?\.v3-cards-grid[\s\S]*?minmax\(0,\s*1fr\)/);
  assert.match(css, /@media\s*\(max-width:\s*767px\)\s*\{[\s\S]*?\.v3-card\s*\{[\s\S]*?touch-action:\s*pan-y;/);
  assert.match(css, /\.v3-infinite-canvas\s*\{[\s\S]*?touch-action:\s*none;/);
});

test('useDeskDerived: focuses single primary/selected Card in 3-pane Sidebar mode with Chat open and allows multi-card grid when Chat is collapsed', () => {
  const { useDeskDerived } = loadUseDeskDerived();
  const detail = makeSampleSpaceDetail(3, null);

  // Default (legacy / non-3pane): renders up to 3 cards
  const legacy = useDeskDerived(detail, [detail.space], null, 0, 0);
  assert.equal(legacy.renderedDesktopCards.length, 3);
  assert.equal(legacy.desktopGridClass, 'v3-cards-grid v3-cards-grid--three');

  // 3-pane Sidebar mode with Chat open: focuses primary card cleanly
  const sidebar3PaneOpen = useDeskDerived(detail, [detail.space], null, 0, 0, {
    isSidebar3Pane: true,
    layoutMode: 'sidebar',
    chatExpanded: true,
  });
  assert.equal(sidebar3PaneOpen.renderedDesktopCards.length, 1);
  assert.equal(sidebar3PaneOpen.renderedDesktopCards[0].id, 'crd_1');
  assert.equal(sidebar3PaneOpen.desktopGridClass, 'v3-cards-grid v3-cards-grid--one');

  // 3-pane Sidebar mode with Chat open and explicit focusedCardId: shows selected card
  const detailFocused = makeSampleSpaceDetail(3, 'crd_2');
  const sidebar3PaneSelected = useDeskDerived(detailFocused, [detailFocused.space], null, 0, 0, {
    isSidebar3Pane: true,
    layoutMode: 'sidebar',
    chatExpanded: true,
  });
  assert.equal(sidebar3PaneSelected.renderedDesktopCards.length, 1);
  assert.equal(sidebar3PaneSelected.renderedDesktopCards[0].id, 'crd_2');

  // 3-pane Sidebar mode with Chat collapsed: restores multi-card grid
  const sidebar3PaneCollapsed = useDeskDerived(detail, [detail.space], null, 0, 0, {
    isSidebar3Pane: true,
    layoutMode: 'sidebar',
    chatExpanded: false,
  });
  assert.equal(sidebar3PaneCollapsed.renderedDesktopCards.length, 3);
  assert.equal(sidebar3PaneCollapsed.desktopGridClass, 'v3-cards-grid v3-cards-grid--three');

  // Canvas mode does not restrict desktop cards
  const canvasDerived = useDeskDerived(detail, [detail.space], null, 0, 0, {
    isSidebar3Pane: false,
    layoutMode: 'canvas',
    chatExpanded: true,
  });
  assert.equal(canvasDerived.renderedDesktopCards.length, 3);
});

test('useDeskEffects: defaults chatExpanded to true once on entering desktop Sidebar Space while preserving manual toggle', () => {
  const detail = makeSampleSpaceDetail(2);

  // Desktop authenticated Sidebar Space -> auto-expands once
  {
    const harness = loadUseDeskEffects();
    let chatExpanded = false;
    const setField = (field, val) => {
      if (field === 'chatExpanded') chatExpanded = val;
    };
    const baseOpts = () => ({
      state: {
        spaceDetail: detail,
        shareToken: '',
        chatExpanded,
        spaceMenuOpen: false,
        shareMenuOpen: false,
        cardOptionsOpenId: null,
        commandPaletteOpen: false,
        shortcutHelpOpen: false,
        cardTransferModal: null,
        transferBusy: false,
        directAddCard: null,
        directAddBusy: false,
        addCardModalOpen: false,
        addCardBusy: false,
        homePins: [],
      },
      setField,
      patch: () => {},
      actorId: 'usr_1',
      initialSpaceId: 'spc_1',
      layoutMode: 'sidebar',
      isMobileViewport: false,
      showNebula: true,
      currentRole: 'owner',
      visibleCards: detail.document.cards,
      minimizedCards: [],
      activeContextCard: detail.document.cards[0],
      focusedCardId: null,
      chatBusy: false,
      chatMessagesLength: 0,
      chatScrollRef: { current: null },
      reqOpts: () => ({}),
      loadWorkspace: async () => {},
      refreshHomePins: async () => {},
      hydratePollsForSpace: async () => {},
      refreshInbox: async () => {},
      toggleChatDrawer: () => {
        chatExpanded = !chatExpanded;
      },
      expandTile: () => {},
      minimizeCard: () => {},
      openHomePin: async () => {},
      selectCardView: () => {},
      persistDesk: async () => {},
    });

    const { shortcutOpts } = harness.runRender(baseOpts());
    assert.equal(chatExpanded, true, 'chatExpanded should default to true once on desktop Sidebar');

    // User toggles Chat closed via Mod+J / Hide Chat panel
    shortcutOpts.onToggleChat();
    assert.equal(chatExpanded, false);

    // Subsequent re-render must NOT force chatExpanded back to true
    harness.runRender(baseOpts());
    assert.equal(chatExpanded, false, 'manual Chat collapse must be preserved');
  }

  // Mobile, Share view, and Canvas mode must NOT auto-expand chatExpanded
  for (const overrides of [
    { isMobileViewport: true },
    { layoutMode: 'canvas' },
    { shareToken: 'tok_shared' },
  ]) {
    const harness = loadUseDeskEffects();
    let chatExpanded = false;
    harness.runRender({
      state: {
        spaceDetail: detail,
        shareToken: overrides.shareToken ?? '',
        chatExpanded,
        spaceMenuOpen: false,
        shareMenuOpen: false,
        cardOptionsOpenId: null,
        commandPaletteOpen: false,
        shortcutHelpOpen: false,
        cardTransferModal: null,
        transferBusy: false,
        directAddCard: null,
        directAddBusy: false,
        addCardModalOpen: false,
        addCardBusy: false,
        homePins: [],
      },
      setField: (field, val) => {
        if (field === 'chatExpanded') chatExpanded = val;
      },
      patch: () => {},
      actorId: 'usr_1',
      initialSpaceId: 'spc_1',
      layoutMode: overrides.layoutMode ?? 'sidebar',
      isMobileViewport: overrides.isMobileViewport ?? false,
      showNebula: true,
      currentRole: 'owner',
      visibleCards: detail.document.cards,
      minimizedCards: [],
      activeContextCard: detail.document.cards[0],
      focusedCardId: null,
      chatBusy: false,
      chatMessagesLength: 0,
      chatScrollRef: { current: null },
      reqOpts: () => ({}),
      loadWorkspace: async () => {},
      refreshHomePins: async () => {},
      hydratePollsForSpace: async () => {},
      refreshInbox: async () => {},
      toggleChatDrawer: () => {},
      expandTile: () => {},
      minimizeCard: () => {},
      openHomePin: async () => {},
      selectCardView: () => {},
      persistDesk: async () => {},
    });
    assert.equal(
      chatExpanded,
      false,
      `chatExpanded should remain false for ${JSON.stringify(overrides)}`,
    );
  }
});

test('SpaceDesk.tsx wiring: 3-pane mode, useCanvasSpaces, useChatRuntime, useJobPolling, and lazy chunk isolation', () => {
  const spaceDeskSrc = readRepoFile('apps/space-mango-web/src/features/v3-desk/SpaceDesk.tsx');
  const spaceRailSrc = readRepoFile('apps/space-mango-web/src/features/v3-desk/desk/SpaceRail.tsx');
  const deskCanvasSrc = readRepoFile('apps/space-mango-web/src/features/v3-desk/desk/DeskCanvas.tsx');

  // 3-pane detection & root classes
  assert.match(
    spaceDeskSrc,
    /isDesktopSidebar3Pane\s*=\s*layoutMode\s*===\s*"sidebar"\s*&&\s*!shareToken\s*&&\s*Boolean\(spaceDetail\)\s*&&\s*!isMobileViewport/,
  );
  assert.match(spaceDeskSrc, /v3-desk--sidebar-3pane/);
  assert.match(spaceDeskSrc, /v3-desk--chat-open/);

  // SpaceRail, SpaceMenu hideTrigger, ChatPanel center pane, DeskCanvas canvas props
  assert.match(spaceDeskSrc, /<SpaceRail[\s\S]*?onOpenSpaceMenu=/);
  assert.match(spaceDeskSrc, /hideTrigger=\{isDesktopSidebar3Pane\}/);
  assert.match(spaceDeskSrc, /<ChatPanel[\s\S]*?isSidebarPane=/);
  assert.match(spaceDeskSrc, /<DeskCanvas[\s\S]*?canvasClusters=\{canvasClusters\}/);
  assert.match(spaceDeskSrc, /canvasPan=\{canvasSpaces\.pan\}/);
  assert.match(spaceDeskSrc, /canvasZoom=\{canvasSpaces\.zoom\}/);
  assert.match(spaceDeskSrc, /onFocusCanvasSpace=/);
  assert.match(spaceDeskSrc, /onRemoveCanvasSpace=/);
  assert.match(spaceDeskSrc, /onFitAllCanvas=\{canvasSpaces\.fitAll\}/);

  // useCanvasSpaces + syncSpaceDetailToCanvas + useChatRuntime + useSpaceActions/useRecordActions
  assert.match(spaceDeskSrc, /useCanvasSpaces\(/);
  assert.match(spaceDeskSrc, /syncSpaceDetailToCanvas\(spaceDetail\)/);
  assert.match(spaceDeskSrc, /canvasContext:\s*canvasSpaces\.buildCanvasContext\(layoutMode\)/);
  assert.match(spaceDeskSrc, /executeCanvasCommands\(commands,/);
  assert.match(spaceDeskSrc, /canvasSpacesById:\s*canvasSpaces\.canvasSpacesById/);
  assert.match(spaceDeskSrc, /onCanvasSpaceUpdated:\s*canvasSpaces\.patchCanvasSpace/);

  // Preserve hasPendingJobs fix in useJobPolling
  assert.match(spaceDeskSrc, /const hasPendingJobs = state\.activeJobs\.some/);
  assert.match(spaceDeskSrc, /enabled:\s*!shareToken && \(!sseStream\.connected \|\| hasPendingJobs\)/);

  // Lazy chunk isolation: no static imports of forbidden chunks in SpaceDesk / SpaceRail / DeskCanvas
  for (const [name, src] of [
    ['SpaceDesk.tsx', spaceDeskSrc],
    ['SpaceRail.tsx', spaceRailSrc],
    ['DeskCanvas.tsx', deskCanvasSrc],
  ]) {
    const staticImports = [...src.matchAll(/^import\s+(?!type\b)[\s\S]*?from\s+["']([^"']+)["']/gm)].map(
      (m) => m[1],
    );
    for (const modName of staticImports) {
      assert.ok(
        !/InfiniteCanvas|LivingDocCard|CommandPalette|recharts|@tiptap|@tanstack/i.test(modName),
        `${name} must not statically import lazy chunk/vendor "${modName}"`,
      );
    }
  }

  // If dist/index.html is built, verify initial Desk JS closure excludes lazy chunks & stays <= 220 KB gzip
  const distDir = path.join(ROOT, 'apps', 'space-mango-web', 'dist');
  const indexHtmlPath = path.join(distDir, 'index.html');
  const assetsDir = path.join(distDir, 'assets');
  if (fs.existsSync(indexHtmlPath) && fs.existsSync(assetsDir)) {
    const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
    const assetFiles = fs.readdirSync(assetsDir);
    const spaceDeskChunk = assetFiles.find((f) => /^SpaceDesk-[^/]+\.js$/.test(f));
    assert.ok(spaceDeskChunk, 'Expected SpaceDesk-*.js in dist/assets');

    const seeds = new Set([
      ...[...indexHtml.matchAll(/<script[^>]+type=["']module["'][^>]+src=["']\/assets\/([^"']+\.js)["'][^>]*>/gi)].map((m) => m[1]),
      ...[...indexHtml.matchAll(/<link[^>]+rel=["']modulepreload["'][^>]+href=["']\/assets\/([^"']+\.js)["'][^>]*>/gi)].map((m) => m[1]),
      spaceDeskChunk,
    ]);
    const visited = new Set();
    const queue = [...seeds];
    const importRe = /\bimport\s*(?:[^"';()]+\s*from\s*)?["']\.\/([^"']+\.js)["']/g;
    let totalGzip = 0;

    while (queue.length > 0) {
      const chunk = queue.shift();
      if (visited.has(chunk)) continue;
      visited.add(chunk);
      for (const forbidden of [
        'InfiniteCanvas',
        'LivingDocCard',
        'vendor-recharts',
        'vendor-tiptap',
        'vendor-tanstack',
        'CommandPalette',
      ]) {
        assert.equal(
          chunk.startsWith(`${forbidden}-`) || chunk === `${forbidden}.js`,
          false,
          `Forbidden lazy chunk "${chunk}" must not appear in initial Desk ESM closure`,
        );
      }
      const buf = fs.readFileSync(path.join(assetsDir, chunk));
      totalGzip += zlib.gzipSync(buf).length;
      const content = buf.toString('utf8');
      for (const match of content.matchAll(importRe)) {
        if (!visited.has(match[1])) queue.push(match[1]);
      }
    }

    assert.ok(
      totalGzip <= 220 * 1024,
      `Initial Desk JS gzip (${(totalGzip / 1024).toFixed(2)} KB) must be <= 220.00 KB`,
    );
  }
});
