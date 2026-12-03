import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { register, stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

if (!fs.existsSync(path.join(ROOT, 'node_modules', '@space-mango', 'spec'))) {
  const loaderSource = `
    export async function resolve(specifier, context, nextResolve) {
      if (specifier.endsWith('/dist/db/index.js')) {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,' + encodeURIComponent(
            'export const getPool = () => null; export const getCloudSqlPool = () => null; export const createCloudSqlDedicatedClient = () => null; export const isCloudSqlConfigured = () => false; export const query = async () => ({ rows: [] });'
          ),
        };
      }
      if (specifier === '@space-mango/spec' || specifier.endsWith('/dist/v3/index.js')) {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,' + encodeURIComponent(
            'export const redactRestrictedDocEmbeds = (d) => d; ' +
            'export const sanitizeDocumentForRemix = (d) => d; ' +
            'export const validateSpaceDocumentV3 = () => ({ valid: true, errors: [] }); ' +
            'export const applyAppSpecDiff = (d) => d; ' +
            'export const VALID_BLOCK_TYPES = ["metric-row","calendar","table","living-doc","checklist","chart","streak-badge","progress-bar","quick-log","kanban","poll"]; ' +
            'export const SpaceBlockSchema = { safeParse: (b) => ({ success: true, data: b }) }; ' +
            'export const CompactBlueprintSchema = { safeParse: (b) => ({ success: true, data: b }) }; ' +
            'export const CONSUMER_WARM_THEMES = ["cream","mango"]; ' +
            'export const ENTERPRISE_CRISP_THEMES = ["cream","slate"]; ' +
            'export const expandCompactBlueprint = (b) => b; ' +
            'export const generateGroupedCompactBlockCatalog = () => ""; ' +
            'export const generatePrunedBlockCatalog = () => ""; ' +
            'export const inferDefaultTheme = () => "cream"; ' +
            'export const MAX_BLOCK_TREE_DEPTH = 4; ' +
            'export const summarizeSpaceOutline = () => "";'
          ),
        };
      }
      if (specifier === '@space-mango/petri-kernel') {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,' + encodeURIComponent(
            'export class PetriRuntime { constructor() {} } ' +
            'export class CatalogOntologyProvider {} ' +
            'export class DefaultEntitlementGate {} ' +
            'export class PostgresRebacAuthzProvider {} ' +
            'export class ReadOnlyConnectorRunner {} ' +
            'export const SpaceCommandPayloadSchema = { safeParse: (v) => ({ success: true, data: v }) }; ' +
            'export const confirmOperation = async () => ({}); ' +
            'export const createLaneTransitionHandlers = () => ({}); ' +
            'export const dispatchUtterance = async () => ({}); ' +
            'export const drainRunTransitions = async () => ({}); ' +
            'export const sweepExpiredTransitions = async () => ({}); ' +
            'export const createPetriKernel = () => ({});'
          ),
        };
      }
      if (specifier === '@space-mango/lite-ontology' || specifier.endsWith('/lite-ontology/dist/index.js')) {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,' + encodeURIComponent(
            'export const createLiteOntologyStore = () => ({}); ' +
            'export const createLiteOntologyEngine = () => ({ discoverTurnContext: async () => ({ canonicalBuilderHint: null }), onSpaceCreatedOrUpdated: () => {} }); ' +
            'export const autoDraftSemanticEnrichment = async () => ({}); ' +
            'export const importPortableOntologyYaml = () => ({}); ' +
            'export const ingestSpaceProfile = () => ({}); ' +
            'export const recordBehavioralJoinUsage = () => ({}); ' +
            'export const discoverTurnContext = async () => ({ canonicalBuilderHint: null });'
          ),
        };
      }
      if (
        specifier === 'ai' ||
        specifier.startsWith('@ai-sdk/') ||
        specifier === '@google/genai' ||
        specifier === '@openrouter/ai-sdk-provider'
      ) {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,' + encodeURIComponent(
            'export class GoogleGenAI { constructor() { throw new Error("LLM disabled in test"); } } ' +
            'export const ThinkingLevel = { LOW: "LOW", MEDIUM: "MEDIUM", HIGH: "HIGH" }; ' +
            'export const createOpenRouter = () => () => { throw new Error("LLM disabled in test"); }; ' +
            'export const streamText = () => { throw new Error("LLM disabled in test"); }; ' +
            'export const generateText = () => { throw new Error("LLM disabled in test"); }; ' +
            'export const tool = (t) => t; ' +
            'export const stepCountIs = () => () => false;'
          ),
        };
      }
      if (specifier === 'zero-dom-virtual-layout') {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,' + encodeURIComponent('export const isValidImageDataUrl = () => false; export default {};'),
        };
      }
      if (specifier === 'ajv' || specifier === 'ajv-formats') {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,' + encodeURIComponent(
            'export default class Ajv { compile() { return () => true; } };'
          ),
        };
      }
      if (specifier === 'pg') {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,' + encodeURIComponent(
            'export class Pool { constructor() {} async query() { return { rows: [] }; } } ' +
            'export default { Pool };'
          ),
        };
      }
      if (specifier === 'zod') {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,' + encodeURIComponent(
            'const chain = () => new Proxy(() => chain(), { get: () => () => chain() }); ' +
            'export const z = new Proxy({}, { get: () => () => chain() }); ' +
            'export default z;'
          ),
        };
      }
      return nextResolve(specifier, context);
    }
  `;
  register(`data:text/javascript,${encodeURIComponent(loaderSource)}`);
}

const { createV3SpaceStore } = await import('../apps/fluid-workspace/modules/v3/store.js');
const { createV3Router } = await import('../apps/fluid-workspace/modules/v3/router.js');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function loadDeskHelpers() {
  let src = readRepoFile('apps/space-mango-web/src/features/v3-desk/desk/desk-helpers.ts');
  src = stripTypeScriptTypes(src, { mode: 'strip' });
  src = src
    .replace(/^import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, '')
    .replace(/export\s+type\s+[\s\S]*?\n\}/g, '')
    .replace(/\bexport\s+(const|function)\b/g, '$1');

  const mod = { exports: {} };
  vm.runInNewContext(
    `${src}\nmodule.exports = { resolveEffectiveLayoutMode, STARTER_TEMPLATES, getStarterTemplateById, STARTER_IDEAS };`,
    {
      module: mod,
      exports: mod.exports,
      Set,
      Object,
      Array,
      String,
      Number,
      Boolean,
    },
  );
  return mod.exports;
}

/**
 * Pure structural & referential SpaceDocumentSchema validator matching `@space-mango/spec`
 * (`SpaceDocumentV3`) for Node test execution without workspace `node_modules`.
 */
const SpaceDocumentSchema = {
  safeParse(doc) {
    const errors = [];
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
      return { success: false, error: { issues: ['document must be a non-null object'] } };
    }
    if (doc.format !== 'space-mango-document') errors.push('format must be "space-mango-document"');
    if (!['3.1', '3.5', '3.6', '4.0'].includes(doc.version)) errors.push('invalid version');
    if (typeof doc.spaceId !== 'string' || !doc.spaceId.trim()) errors.push('spaceId required');
    if (typeof doc.name !== 'string' || !doc.name.trim()) errors.push('name required');
    if (typeof doc.icon !== 'string' || !doc.icon.trim()) errors.push('icon required');
    if (typeof doc.remixable !== 'boolean') errors.push('remixable must be boolean');

    const entities = doc.entities && typeof doc.entities === 'object' ? doc.entities : {};
    const docs = doc.docs && typeof doc.docs === 'object' ? doc.docs : {};
    const queries = doc.queries && typeof doc.queries === 'object' ? doc.queries : {};

    if (!Array.isArray(doc.cards) || doc.cards.length === 0) {
      errors.push('cards must be a non-empty array');
    } else {
      for (const card of doc.cards) {
        if (!card.id || !card.title) errors.push(`card missing id/title`);
        if (!Number.isInteger(card.schemaVersion) || card.schemaVersion < 1) {
          errors.push(`card ${card.id} invalid schemaVersion`);
        }
        for (const role of ['owner', 'editor', 'member', 'viewer']) {
          if (!['none', 'view', 'use', 'shape'].includes(card.permissions?.[role])) {
            errors.push(`card ${card.id} invalid permission for ${role}`);
          }
        }
        if (
          typeof card.social?.reactionsEnabled !== 'boolean' ||
          typeof card.social?.celebrateMilestones !== 'boolean'
        ) {
          errors.push(`card ${card.id} invalid social config`);
        }
        const viewIds = new Set((card.views || []).map((v) => v.id));
        if (!viewIds.has(card.defaultViewId)) {
          errors.push(`card ${card.id} defaultViewId "${card.defaultViewId}" not found in views`);
        }
        for (const view of card.views || []) {
          if (view.entityId && !(view.entityId in entities)) {
            errors.push(`view ${view.id} unknown entityId "${view.entityId}"`);
          }
          if (view.docId && !(view.docId in docs)) {
            errors.push(`view ${view.id} unknown docId "${view.docId}"`);
          }
          if (view.badgeQueryId && !(view.badgeQueryId in queries)) {
            errors.push(`view ${view.id} unknown badgeQueryId "${view.badgeQueryId}"`);
          }
          if (!Array.isArray(view.blocks) || view.blocks.length === 0) {
            errors.push(`view ${view.id} must have non-empty blocks`);
          }
          for (const blk of view.blocks || []) {
            if (!blk.id || !blk.type || !blk.props || typeof blk.props !== 'object') {
              errors.push(`block in view ${view.id} missing id/type/props`);
              continue;
            }
            if (blk.props.entityId && !(blk.props.entityId in entities)) {
              errors.push(`block ${blk.id} unknown entityId "${blk.props.entityId}"`);
            }
            if (blk.props.docId && !(blk.props.docId in docs)) {
              errors.push(`block ${blk.id} unknown docId "${blk.props.docId}"`);
            }
            if (blk.props.queryId && !(blk.props.queryId in queries)) {
              errors.push(`block ${blk.id} unknown queryId "${blk.props.queryId}"`);
            }
          }
        }
      }
    }

    return errors.length === 0
      ? { success: true, data: doc }
      : { success: false, error: { issues: errors } };
  },
};

function createMockReq(method, url, body = null, headers = {}) {
  const payload = body === null ? '' : JSON.stringify(body);
  const req = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json', ...headers };
  return req;
}

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    headersSent: false,
    writeHead(code, hdrs = {}) {
      res.statusCode = code;
      Object.assign(res.headers, hdrs);
    },
    setHeader(k, v) {
      res.headers[k] = v;
    },
    end(chunk = '') {
      res.body += chunk;
      res.headersSent = true;
    },
    json() {
      return JSON.parse(res.body || '{}');
    },
  };
  return res;
}

test('Positive 1: All 3 starter templates pass SpaceDocumentSchema.safeParse with 0 errors and distinct block compositions', () => {
  const { STARTER_TEMPLATES } = loadDeskHelpers();
  assert.equal(STARTER_TEMPLATES.length, 3);

  const expectedTitles = [
    'Weekend Trip Planner',
    'Daily Fitness & Habit Log',
    'Team Launch Sprint',
  ];
  assert.deepEqual(
    Array.from(STARTER_TEMPLATES, (t) => t.title),
    expectedTitles,
  );

  const blockSetsByTemplate = {};
  for (const template of STARTER_TEMPLATES) {
    const parsed = SpaceDocumentSchema.safeParse(template.document);
    assert.equal(
      parsed.success,
      true,
      `Template "${template.title}" failed SpaceDocumentSchema.safeParse: ${JSON.stringify(parsed.error?.issues)}`,
    );

    const blockTypes = new Set();
    for (const card of template.document.cards) {
      for (const view of card.views) {
        for (const blk of view.blocks || []) {
          blockTypes.add(blk.type);
        }
      }
    }
    blockSetsByTemplate[template.id] = blockTypes;
    assert.ok(blockTypes.size >= 3, `Template "${template.title}" should compose >= 3 block types`);
  }

  // Distinct consumer vs team block compositions
  assert.equal(blockSetsByTemplate['weekend-trip-planner'].has('calendar'), true);
  assert.equal(blockSetsByTemplate['weekend-trip-planner'].has('checklist'), true);
  assert.equal(blockSetsByTemplate['daily-fitness-habit-log'].has('streak-badge'), true);
  assert.equal(blockSetsByTemplate['daily-fitness-habit-log'].has('quick-log'), true);
  assert.equal(blockSetsByTemplate['team-launch-sprint'].has('kanban'), true);
  assert.equal(blockSetsByTemplate['team-launch-sprint'].has('poll'), true);
});

test('Positive 2: < 768px viewport forces single-card swipe mode even when localStorage has "canvas", while >= 768px preserves "canvas"', () => {
  const { resolveEffectiveLayoutMode } = loadDeskHelpers();

  // Simulated localStorage preference set to "canvas"
  const storedPreference = 'canvas';
  assert.equal(resolveEffectiveLayoutMode(storedPreference, true), 'sidebar');
  assert.equal(resolveEffectiveLayoutMode('sidebar', true), 'sidebar');

  // Desktop >= 768px preserves "canvas"
  assert.equal(resolveEffectiveLayoutMode(storedPreference, false), 'canvas');
  assert.equal(resolveEffectiveLayoutMode('sidebar', false), 'sidebar');

  // Verify DeskCanvas.tsx & v3-desk.css wiring
  const deskCanvasSrc = readRepoFile('apps/space-mango-web/src/features/v3-desk/desk/DeskCanvas.tsx');
  assert.match(deskCanvasSrc, /window\.matchMedia\(MOBILE_VIEWPORT_MEDIA_QUERY\)|matchMedia\(['"]\(max-width:\s*767px\)['"]\)/);
  assert.match(deskCanvasSrc, /resolveEffectiveLayoutMode\(props\.layoutMode,\s*isMobileViewport\)/);
  assert.match(deskCanvasSrc, /effectiveLayoutMode === ["']canvas["']/);
  assert.match(deskCanvasSrc, /export \{ resolveEffectiveLayoutMode \}/);

  const cssSrc = readRepoFile('apps/space-mango-web/src/features/v3-desk/v3-desk.css');
  assert.match(cssSrc, /@media \(max-width: 767px\)[\s\S]*?\.v3-cards-grid[\s\S]*?minmax\(0,\s*1fr\)/);
  assert.match(cssSrc, /@media \(max-width: 767px\)[\s\S]*?\.v3-card[\s\S]*?touch-action:\s*pan-y/);
  // Desktop pan/zoom behavior on .v3-infinite-canvas remains intact
  assert.match(cssSrc, /\.v3-infinite-canvas\s*\{[\s\S]*?touch-action:\s*none;/);
});

test('Positive 3: DeskCanvas renders all 3 1-click starter templates alongside the freeform Nebula prompt bar', () => {
  const deskCanvasSrc = readRepoFile('apps/space-mango-web/src/features/v3-desk/desk/DeskCanvas.tsx');
  assert.match(deskCanvasSrc, /v3-empty-hero/);
  assert.match(deskCanvasSrc, /v3-empty-form/);
  assert.match(deskCanvasSrc, /STARTER_TEMPLATES\.map/);
  assert.match(deskCanvasSrc, /createSpace\(/);
  assert.match(deskCanvasSrc, /props\.onSelectSpace\(created\.space\.id\)/);
});

test('Negative: Starter template creation requires 0 LLM API calls (passes with empty OPENROUTER_API_KEY and GEMINI_API_KEY in < 300ms)', async () => {
  const { STARTER_TEMPLATES } = loadDeskHelpers();
  const store = createV3SpaceStore();
  const actor = { id: 'usr_starter_01', email: 'starter@spacemango.test', name: 'Starter User' };

  let fetchCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('LLM API fetch must not be called for 1-click starter templates');
  };

  try {
    const router = createV3Router({
      store,
      resolveActor: async () => actor,
      env: {
        OPENROUTER_API_KEY: '',
        GEMINI_API_KEY: '',
      },
    });

    for (const template of STARTER_TEMPLATES) {
      const startMs = performance.now();
      const req = createMockReq('POST', '/api/v3/spaces', template.document);
      const res = createMockRes();
      const handled = await router(req, res, new URL('http://localhost/api/v3/spaces'));
      const elapsedMs = performance.now() - startMs;

      assert.equal(handled, true);
      assert.equal(res.statusCode, 201, `Expected 201 for ${template.id}, got ${res.statusCode}: ${res.body}`);
      assert.ok(elapsedMs < 300, `Expected < 300ms load for ${template.id}, got ${elapsedMs.toFixed(1)}ms`);

      const payload = res.json();
      assert.equal(payload.space.name, template.title);
      assert.equal(payload.document.cards.length, template.document.cards.length);
      assert.ok(
        Object.keys(payload.recordsByEntity || {}).length > 0,
        `Expected seeded records for ${template.id}`,
      );
    }

    assert.equal(fetchCalls, 0, 'Expected 0 LLM fetch calls across all 3 starter templates');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
