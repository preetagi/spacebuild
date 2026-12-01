import test from 'node:test';
import assert from 'node:assert/strict';

// Exercise the helpers used by the React gallery and workspace without a browser.
let frontendHelpers;
async function helpers() {
  if (!frontendHelpers) frontendHelpers = (async () => {
    const { mkdtemp, readFile, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { pathToFileURL, fileURLToPath } = await import('node:url');
    const { build } = await import('../../../node_modules/esbuild/lib/main.js');
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const directory = await mkdtemp(join(tmpdir(), 'mango-loading-'));
    const path = join(directory, 'workspace-api.mjs');
    await build({ entryPoints: [join(root, 'apps/space-mango-web/src/features/task-workspace/api.ts')], outfile: path, bundle: true, platform: 'node', format: 'esm', alias: { '@': join(root, 'apps/space-mango-web/src') }, packages: 'external' });
    await writeFile(path, (await readFile(path, 'utf8')).replaceAll('from "zero-dom-virtual-layout"', `from ${JSON.stringify(pathToFileURL(join(root, 'dist/index.js')).href)}`));
    const result = await import(pathToFileURL(path).href);
    const { rm } = await import('node:fs/promises');
    await rm(directory, { recursive: true, force: true });
    return result;
  })();
  return frontendHelpers;
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

for (const first of ['saved', 'drafts']) test(`gallery publishes ${first} while the other request remains pending`, async t => {
  const { loadAppGallery } = await helpers();
  const saved = deferred(), drafts = deferred(), calls = [], published = [];
  const controller = new AbortController();
  let finished = false;
  const loading = loadAppGallery({ signal: controller.signal, saved: value => published.push(['saved', value]), drafts: value => published.push(['drafts', value]), error: error => assert.fail(error) }, (path, options) => {
    calls.push({ path, signal: options.signal });
    return path === '/applets' ? saved.promise : drafts.promise;
  }).then(() => { finished = true; });
  assert.deepEqual(calls.map(call => call.path), ['/applets', '/agent/builds?limit=50']);
  assert.ok(calls.every(call => call.signal === controller.signal));
  const apps = [{ id: 'saved', name: 'Inventory' }], page = { drafts: [{ id: 'draft' }], hasMore: false, nextOffset: 1 };
  if (first === 'saved') saved.resolve({ applets: apps }); else drafts.resolve(page);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(published, [[first, first === 'saved' ? apps : page]]);
  assert.equal(finished, false);
  if (first === 'saved') drafts.resolve(page); else saved.resolve({ applets: apps });
  await loading;
  assert.equal(published.length, 2);
});

test('failed drafts preserve published saved apps and report the error', async t => {
  const { loadAppGallery } = await helpers();
  const drafts = deferred(), published = [], errors = [], failure = new Error('Draft service unavailable');
  const loading = loadAppGallery({ signal: new AbortController().signal, saved: value => published.push(value), drafts: () => assert.fail('failed drafts must not publish'), error: value => errors.push(value) }, path => path === '/applets' ? Promise.resolve({ applets: [{ id: 'saved' }] }) : drafts.promise);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(published, [[{ id: 'saved' }]]);
  drafts.reject(failure);
  await loading;
  assert.deepEqual(published, [[{ id: 'saved' }]]);
  assert.deepEqual(errors, [failure]);
});

test('gallery ignores successful and failed responses after its account or view aborts', async t => {
  const { loadAppGallery } = await helpers();
  const saved = deferred(), drafts = deferred(), controller = new AbortController();
  const unexpected = () => assert.fail('Aborted gallery must not update the current view');
  const loading = loadAppGallery({ signal: controller.signal, saved: unexpected, drafts: unexpected, error: unexpected }, path => path === '/applets' ? saved.promise : drafts.promise);
  controller.abort();
  saved.resolve({ applets: [{ id: 'previous-account' }] });
  drafts.reject(new DOMException('Aborted', 'AbortError'));
  await loading;
});

const registeredState = { document: { defaultBranch: 'main', branches: { main: 'rev/1' } } };
test('opening a registered app reads data without registering and preserves request encoding', async t => {
  const { generatedAppData } = await helpers();
  const calls = [], signal = new AbortController().signal;
  const result = await generatedAppData('app/id', registeredState, { preferRegistered: true, signal }, async (path, options) => { calls.push({ path, options }); return { viewModel: { assets: [{ id: 'chair' }] } }; });
  assert.deepEqual(result, { assets: [{ id: 'chair' }] });
  assert.deepEqual(calls, [{ path: '/assistant/generated-apps/app%2Fid/data?revision_id=rev%2F1', options: { signal } }]);
});

for (const [status, code] of [[404, 'NOT_AVAILABLE'], [409, 'VERSION_CONFLICT']]) test(`opening an app recovers ${status} ${code} with registration and a fresh read`, async t => {
  const { generatedAppData, HostApiError } = await helpers();
  const calls = [], signal = new AbortController().signal;
  const result = await generatedAppData('saved', registeredState, { preferRegistered: true, signal }, async (path, options) => {
    calls.push({ path, options });
    if (calls.length === 1) throw new HostApiError('Requires registration', status, { code });
    return { viewModel: { restored: true } };
  });
  assert.deepEqual(result, { restored: true });
  assert.deepEqual(calls.map(call => call.options.method || 'GET'), ['GET', 'POST', 'GET']);
  assert.equal(calls[1].path, '/assistant/generated-apps/register');
  assert.deepEqual(calls[1].options.body, { app_id: 'saved', state: registeredState, confirm_destructive: false });
  assert.ok(calls.every(call => call.options.signal === signal));
});

test('opening an app never retries authorization, storage, unknown or aborted failures', async t => {
  const { generatedAppData, HostApiError } = await helpers();
  const failures = [new HostApiError('Sign in', 401, {}), new HostApiError('Forbidden', 403, {}), new HostApiError('Storage offline', 503, { code: 'NOT_AVAILABLE' }), new HostApiError('Unknown missing route', 404, {}), new HostApiError('Wrong missing code', 404, { code: 'VERSION_CONFLICT' }), new HostApiError('Wrong conflict code', 409, { code: 'NOT_AVAILABLE' }), new HostApiError('Other conflict', 409, { code: 'OTHER' }), new Error('Network failed'), new DOMException('Aborted', 'AbortError')];
  for (const failure of failures) {
    let count = 0;
    await assert.rejects(generatedAppData('saved', registeredState, { preferRegistered: true }, async () => { count++; throw failure; }), error => error === failure);
    assert.equal(count, 1, `${failure.name}: ${failure.message}`);
  }
});

test('mutating an app registers its current state before reading data', async t => {
  const { generatedAppData } = await helpers();
  const calls = [];
  assert.deepEqual(await generatedAppData('saved', registeredState, { confirmDestructive: true }, async (path, options) => { calls.push({ path, options }); return {}; }), {});
  assert.deepEqual(calls.map(call => call.options.method || 'GET'), ['POST', 'GET']);
  assert.deepEqual(calls[0].options.body, { app_id: 'saved', state: registeredState, confirm_destructive: true });
});

test('live proposal state preserves all seven themes and defaults legacy proposals to midnight', async t => {
  const { initialProposalState } = await helpers();
  const { compileTaskSpec } = await import('../task-spec.js');
  const { taskSpecs } = await import('./fixtures/task-specs.js');
  const { validateAppletState } = await import('../domain.js');
  for (const theme of ['midnight', 'mango', 'paper', 'forest', 'linen', 'studio', 'mono']) {
    const compiled = compileTaskSpec({ ...structuredClone(taskSpecs[0]), theme });
    assert.equal(compiled.valid, true, compiled.issues.join(' '));
    const state = initialProposalState(compiled.proposal), revision = state.document.branches[state.document.defaultBranch];
    assert.deepEqual(state.themesByRevision, { [revision]: theme });
    assert.deepEqual(state.entitiesByRevision[revision], compiled.proposal.entities);
    assert.deepEqual(state.bindingsByRevision[revision], compiled.proposal.actionBindings);
    assert.notEqual(state.entitiesByRevision[revision], compiled.proposal.entities);
    assert.notEqual(state.bindingsByRevision[revision], compiled.proposal.actionBindings);
    assert.equal(validateAppletState(state).valid, true);
    delete compiled.proposal.theme;
    assert.deepEqual(initialProposalState(compiled.proposal).themesByRevision, { [revision]: 'midnight' });
  }
});


test('failed registration or recovery reads propagate without a retry loop', async () => {
  const { generatedAppData, HostApiError } = await helpers();
  for (const failureAt of [2, 3]) {
    const failure = new HostApiError('Storage unavailable', 503, {});
    let calls = 0;
    await assert.rejects(generatedAppData('saved', registeredState, { preferRegistered: true }, async () => {
      calls++;
      if (calls === 1) throw new HostApiError('Missing registration', 404, { code: 'NOT_AVAILABLE' });
      if (calls === failureAt) throw failure;
      return {};
    }), error => error === failure);
    assert.equal(calls, failureAt);
  }
});
