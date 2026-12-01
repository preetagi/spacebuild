import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileTaskSpec } from '../task-spec.js';
import { taskSpecs } from './fixtures/task-specs.js';
import { compileKeyedPatch } from '../surface-patch.js';
import { compileSurfaceProposal, proposalToState, validateAppletState } from '../domain.js';
import { createWorkspaceServer } from '../server.js';
import { build } from '../../../node_modules/esbuild/lib/main.js';
import { pathToFileURL, fileURLToPath } from 'node:url';

for (const [initialTheme, nextTheme] of [['paper', 'forest'], ['linen', 'studio'], ['studio', 'mono']]) test(`theme-only refinement preserves ${initialTheme}/${nextTheme} and records through save and reopen`, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'mango-theme-'));
  let server;
  const stop = async () => { if (!server) return; const closed = new Promise(resolve => server.close(resolve)); server.closeAllConnections(); await closed; server = null; };
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  // Exercise the same TypeScript helper used by the React workspace, without a browser.
  const helperPath = join(directory, 'workspace-api.mjs');
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  await build({ entryPoints: [join(root, 'apps/space-mango-web/src/features/task-workspace/api.ts')], outfile: helperPath, bundle: true, platform: 'node', format: 'esm', alias: { '@': join(root, 'apps/space-mango-web/src') }, packages: 'external' });
  // Resolve package imports from the repository rather than the temporary fixture directory.
  const { readFile, writeFile } = await import('node:fs/promises');
  await writeFile(helperPath, (await readFile(helperPath, 'utf8')).replaceAll('from "zero-dom-virtual-layout"', `from ${JSON.stringify(pathToFileURL(join(root, 'dist/index.js')).href)}`));
  const { proposalState, normalizeGeneratedFieldValues } = await import(pathToFileURL(helperPath).href);
  const inputFields = [{ name: 'count', type: 'number' }, { name: 'enabled', type: 'boolean' }];
  assert.deepEqual(normalizeGeneratedFieldValues({ count: '2.5', enabled: 'false', title: 'Keep text' }, inputFields), { count: 2.5, enabled: false, title: 'Keep text' });
  assert.deepEqual(normalizeGeneratedFieldValues({ count: ' ', enabled: '' }, inputFields), {}, 'Empty new fields must not invent zero or false historical answers.');
  assert.equal(normalizeGeneratedFieldValues({ count: 'Infinity' }, inputFields).count, 'Infinity', 'Invalid numeric input remains invalid for host rejection.');
  const initial = compileTaskSpec({ ...structuredClone(taskSpecs[0]), theme: initialTheme }, { flowId: 'theme_recovery' });
  assert.equal(initial.valid, true, initial.issues.join(' '));
  const state = proposalToState(initial.proposal), oldId = state.document.branches.main;
  const revision = state.document.revisions[0];
  const current = { theme: initialTheme, name: state.name, summary: state.summary, flowId: state.document.id, baseRevisionId: oldId, activeScreenId: Object.keys(revision.screens)[0], screens: Object.values(revision.screens), routes: revision.routes, entities: initial.proposal.entities, actionBindings: initial.proposal.actionBindings };
  const patch = { version: 1, baseRevisionId: oldId, name: null, theme: nextTheme, summary: 'A calmer green appearance', upsertScreens: [], removeScreens: [], upsertRoutes: [], removeRoutes: [], upsertEntities: [], removeEntities: [], upsertFields: [], removeFields: [], upsertActions: [], removeActions: [] };
  for (const unchanged of [null, undefined]) {
    const preservingPatch = { ...patch, theme: unchanged };
    if (unchanged === undefined) delete preservingPatch.theme;
    const preserved = compileKeyedPatch(preservingPatch, current);
    assert.equal(preserved.valid, true, preserved.issues.join(' '));
    assert.equal(preserved.proposal.theme, initialTheme);
  }
  const result = compileKeyedPatch(patch, current);
  assert.equal(result.valid, true, result.issues.join(' '));
  assert.deepEqual(result.proposal.entities, initial.proposal.entities);
  assert.deepEqual(result.proposal.actionBindings, initial.proposal.actionBindings);
  const next = proposalState(state, result.proposal), nextId = next.document.branches.main;
  assert.equal(next.document.revisions.length, 2);
  assert.notEqual(nextId, oldId);
  assert.equal(next.themesByRevision[oldId], initialTheme);
  assert.equal(next.themesByRevision[nextId], nextTheme);
  assert.equal(validateAppletState(next).valid, true);
  const start = async () => {
    server = await createWorkspaceServer({ env: {}, databasePath: join(directory, 'workspace.sqlite') });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  };
  const api = async (path, method = 'GET', body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const value = await response.json(); assert.ok(response.ok, JSON.stringify(value)); return value;
  };
  await start();
  await api('/sessions', 'POST', { id: 'theme_recovery', proposal: initial.proposal });
  await api('/sessions/theme_recovery/action', 'POST', { event: 'assets.create', values: { name: 'Chair', quantity: '2', location: 'HQ' }, revisionId: oldId, invocationId: 'theme_record_create' });
  await api('/sessions/theme_recovery/pin', 'POST', {});
  await api('/applets/theme_recovery', 'PUT', { state: next, expectedBaseRevisionId: oldId });
  await stop(); await start();
  const reopened = await api('/applets/theme_recovery');
  assert.deepEqual(reopened.applet.themesByRevision, next.themesByRevision);
  assert.equal(reopened.applet.document.revisions.length, 2);
  assert.equal((await api('/applets/theme_recovery/data')).viewModel.assets[0].name, 'Chair');
  const restored = structuredClone(reopened.applet); restored.document.branches.main = oldId;
  const currentHeadId = reopened.applet.document.branches.main;
  await api('/applets/theme_recovery', 'PUT', { state: restored, expectedBaseRevisionId: currentHeadId });
  assert.equal((await api('/applets/theme_recovery')).applet.themesByRevision[oldId], initialTheme);
  assert.equal((await api('/applets/theme_recovery/data')).viewModel.assets[0].quantity, 2);
  assert.equal(compileKeyedPatch({ ...patch, theme: 'url(https://invalid.test)' }, current).valid, false);
  assert.equal(compileSurfaceProposal({ name: 'Bad', summary: 'Bad theme', theme: 'unknown', screens: [], routes: [], entities: [], actionBindings: [] }).valid, false);
});


test('initial compact theme selection respects subjects and explicit presets', async () => {
  const { selectAppTheme } = await import('../app-appearance.js');
  for (const [name, expected] of [['Book lending library', 'linen'], ['Music studio', 'studio'], ['Health tracker', 'mono'], ['A dark music app', 'midnight'], ['Something else', 'mango']]) {
    assert.equal(selectAppTheme(name), expected);
    const spec = { ...structuredClone(taskSpecs[0]), name, summary: name };
    delete spec.theme;
    const result = compileTaskSpec(spec);
    assert.equal(result.valid, true, result.issues.join(' '));
    assert.equal(result.proposal.theme, expected);
    assert.equal(compileTaskSpec({ ...spec, theme: 'forest' }).proposal.theme, 'forest');
  }
});
