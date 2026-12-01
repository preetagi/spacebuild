import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';
import { createWorkspaceServer } from '../server.js';

const configFile = process.env.FLUID_RESOURCE_TEST_CONFIG;
if (!configFile) throw new Error('Set FLUID_RESOURCE_TEST_CONFIG to an isolated PostgreSQL connection JSON file before browser acceptance.');
const rawConfig = JSON.parse(await readFile(configFile, 'utf8'));
const resourceConnectionConfig = Object.fromEntries(['connectionString', 'host', 'port', 'database', 'user', 'password', 'ssl'].filter(key => rawConfig[key] !== undefined).map(key => [key, rawConfig[key]]));
const engines = { chromium, firefox, webkit };
const output = resolve(import.meta.dirname, '../../../output/playwright');
await mkdir(output, { recursive: true });
const results = [];
for (const engine of (process.env.FLUID_BROWSER_ENGINES || 'chromium').split(',')) {
  if (!engines[engine]) throw new Error(`Unknown browser ${engine}`);
  const directory = await mkdtemp(join(tmpdir(), `flow-assistant-${engine}-`));
  let providerCalls = 0, askCalls = 0;
  let rejectNextComposition = false;
  let expectRejectedComposition = false;
  const agentFetchImpl = async (url, options) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions', 'The injected router model must not need capability preflight');
    providerCalls++;
    const request = JSON.parse(options.body), system = request.messages.find(message => message.role === 'system').content;
    const digest = /grammar_digest:([a-f0-9]{64})/.exec(system)?.[1];
    const navigation = system.includes('Navigation profile:');
    const offeredMatch = /Offered operation IDs: (\[[^\n]+\])/.exec(system);
    if (!navigation) assert.ok(offeredMatch, 'The composition provider must receive the current operation allowlist');
    const offered = offeredMatch ? JSON.parse(offeredMatch[1]) : [];
    const canCreateCommitments = offered.some(operation => operation === 'flow.core/commitment.create' || operation.endsWith('/commitment.create'));
    if (!navigation) assert.ok(digest, 'The agent must receive the current scoped grammar identity');
    if (!navigation) for (const syntax of ['search-', 'table-', 'chart-']) assert.ok(system.includes(syntax), `The composition prompt must describe ${syntax}`);
    if (!navigation && canCreateCommitments) assert.ok(system.includes('commitment.create'), 'The composition prompt must describe the offered create action');
    const surface = { title: 'Agent command desk', intent: canCreateCommitments
      ? "card-[ heading-'Agent command desk';1 search-'Find commitments';_query;viewModel.commitments;'title,status' table-'Agent commitments';viewModel.commitments;'title,due,status' chart-'bar';'Status frequency';viewModel.commitments.status input-'Title';title;text textarea-'Notes';notes input-'Due date';due;text input-'Timezone';timezone;text row-[ button-'Save from custom';commitment.create;primary button-'Open selected';nav.detail;secondary button-'New form';nav.capture;secondary ] ]"
      : "card-[ heading-'Agent command desk';1 table-'Agent commitments';viewModel.commitments;'title,due,status' ]" };
    if (rejectNextComposition) surface.intent = "button-'Escalate';administrator.deleteAll;primary";
    const userPrompt = request.messages.find(message => message.role === 'user').content;
    const plan = navigation
      ? { view: /week|review/i.test(userPrompt) ? 'weekly-review' : 'today', focus: /completed/i.test(userPrompt) ? 'completed' : 'open', sections: ['metrics', 'commitments'], title: null, due_date: null, explanation: 'Showing the requested commitments view.', surface: null, grammar_digest: null }
      : { view: 'custom', focus: 'all', sections: ['metrics', 'commitments'], title: null, due_date: null, explanation: 'A custom search, status chart and explicit commitment form over the offered resource collection.', surface, grammar_digest: digest };
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) }, finish_reason: 'stop' }] }), { headers: { 'content-type': 'application/json' } });
  };
  const server = await createWorkspaceServer({ databasePath: join(directory, 'workspace.sqlite'), resourceConnectionConfig, env: { FLUID_OPENROUTER_API_KEY: 'synthetic-browser-test-key', FLUID_AGENT_MODEL: 'openrouter/free' }, agentFetchImpl });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser, page;
  let releaseStaleContext;
  let customRestoreDiagnostics=null;
  let pendingOperation = 'browser acceptance startup';
  const observedRequests = [];
  const errors = [];
  const cspStyleWarnings = [];
  const started = performance.now();
  try {
    browser = await engines[engine].launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
    page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() !== 'error' || message.text().startsWith('Failed to load resource:')) return;
      if (message.text().startsWith('Refused to apply a stylesheet because its hash, its nonce, or')) { cspStyleWarnings.push(message.text()); return; }
      errors.push(message.text());
    });
    page.on('response', response => {
      if (response.status() < 400) return;
      const path = new URL(response.url()).pathname;
      if (expectRejectedComposition && path === '/api/assistant/ask' && response.status() === 400) { expectRejectedComposition = false; return; }
      errors.push(`Unexpected HTTP ${response.status()} ${path}`);
    });
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      observedRequests.push(`${request.method()} ${path}`);
      if (path === '/api/assistant/ask') askCalls++;
    });
    const api = async (path, body) => page.evaluate(async ({ path, body }) => {
      const response = await fetch('/api/assistant' + path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    }, { path, body });
    const waitForResponse = (operation, predicate) => { pendingOperation = operation; return page.waitForResponse(predicate); };
    const startupContextResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/assistant/context');
    await page.goto(base + '/assistant');
    for (const selector of ['#assistant-connector', '#assistant-model', '#assistant-key']) assert.equal(await page.locator(selector).count(), 0, `${selector} must not be part of the user interface`);
    await page.locator('#assistant-empty').waitFor({ state: 'visible' });
    await startupContextResponse;
    await page.locator('#assistant-prompt').fill('Help me prepare for tomorrow');
    const plannedResponse = waitForResponse('initial task plan request', response => new URL(response.url()).pathname === '/api/assistant/ask');
    await page.locator('#assistant-send').click();
    const planned = await plannedResponse;
    assert.equal(planned.status(), 200, await planned.text());
    await page.locator('#assistant-canvas').waitFor({ state: 'visible' });
    await page.waitForFunction(() => !!document.querySelector('#assistant-stage')?.dataset.renderedScreen);
    const calendarText = await page.locator('#calendar-state').textContent();
    assert.match(calendarText, /unavailable|not connected|connect|denied|disconnected/i);
    await page.waitForFunction(() => document.querySelector('#assistant-send')?.disabled === false);
    await page.locator('#workspace-tools').evaluate(element => { element.open = true; });
    await page.locator('.secondary-panel > summary').filter({ hasText: 'Workspace & settings' }).evaluate(element => { element.parentElement.open = true; });
    await page.locator('.secondary-panel > summary').filter({ hasText: 'Workspace controls' }).evaluate(element => { element.parentElement.open = true; });
    await page.locator('#new-commitment').waitFor({ state: 'visible' });
    const bridge = page.locator('#assistant-bridge');
    const field = name => bridge.locator(`[data-field-key="${name}"]`);
    const button = label => bridge.getByRole('button', { name: label, exact: true });
    const keyboard = async label => { await button(label).focus(); await button(label).press('Enter'); };
    const action = async label => {
      const responsePromise = waitForResponse(`canvas action: ${label}`, response => {
        const path = new URL(response.url()).pathname;
        return path === '/api/assistant/commands'
          || /^\/api\/assistant\/generated-apps\/[^/]+\/action$/.test(path)
          || /^\/api\/(?:applets|sessions)\/[^/]+\/action$/.test(path);
      });
      await keyboard(label);
      const response = await responsePromise;
      const result = await response.json();
      assert.equal(response.status(), 200, JSON.stringify(result));
      return result;
    };
    async function create(title) {
      await page.locator('#new-commitment').click();
      await page.waitForFunction(() => document.querySelector('#assistant-stage')?.dataset.renderedScreen === 'capture');
      await field('title').waitFor({ state: 'attached' });
      await field('title').dispatchEvent('compositionstart', { data: '' });
      await field('title').fill(title);
      await field('title').dispatchEvent('compositionend', { data: '椅子' });
      await field('notes').fill('Private browser acceptance note');
      await field('due').fill('2026-11-01');
      await field('timezone').fill('UTC');
      // The semantic bridge is the supported deterministic browser target. It
      // is clipped to a one-pixel accessibility region, so its DOM bounds do
      // not map to the button painted on Canvas.
      await action('Save commitment');
      await bridge.getByRole('row').filter({ hasText: title }).waitFor({ state: 'attached' });
    }
    const title = 'Browser follow-up 椅子';
    await create(title);
    let result = await api('/context');
    assert.equal(result.status, 200);
    const first = result.data.resources.items.find(item => item.state.title === title);
    assert.ok(first);
    const initialAskCalls = askCalls;
    const initialProviderCalls = providerCalls;
    await page.locator('#view-review').click();
    const row = bridge.getByRole('row').filter({ hasText: title });
    await row.waitFor({ state: 'attached' });
    await row.focus(); await row.press('Enter');
    await keyboard('Open selected');
    await page.waitForFunction(() => document.querySelector('#assistant-stage')?.dataset.renderedScreen === 'detail');
    await action('Complete selected');
    result = await api('/context');
    const completed = result.data.resources.items.find(item => item.ref.resource_id === first.ref.resource_id);
    assert.equal(completed.state.status, 'completed');
    assert.equal(completed.record_version, 2);
    await page.locator('#view-today').click();
    await create('Reschedule browser item');
    const selected = bridge.getByRole('row').filter({ hasText: 'Reschedule browser item' });
    await selected.focus(); await selected.press('Enter');
    await keyboard('Open selected');
    await page.waitForFunction(() => document.querySelector('#assistant-stage')?.dataset.renderedScreen === 'detail');
    await field('due').fill('2026-11-03');
    await action('Reschedule selected');
    result = await api('/context');
    assert.equal(result.data.resources.items.find(item => item.state.title === 'Reschedule browser item').state.due.date, '2026-11-03');
    assert.equal(askCalls, initialAskCalls, 'Known navigation, create, complete and reschedule must not ask the agent');
    assert.equal(providerCalls, initialProviderCalls, 'Known navigation, create, complete and reschedule must not call the model');
    const beforeRestore = result.data.resources.items.map(item => ({ ref: item.ref, version: item.record_version, state: item.state }));
    await page.locator('#assistant-mode').selectOption('navigate');
    const changedPresentation = waitForResponse('changed presentation request', response => new URL(response.url()).pathname === '/api/assistant/ask');
    await page.locator('#assistant-prompt').fill('Show my completed commitments');
    await page.locator('#assistant-send').click();
    const changedResponse = await changedPresentation;
    const changedPlan = await changedResponse.json();
    assert.equal(changedResponse.status(), 200, JSON.stringify(changedPlan));
    assert.equal(changedPlan.plan.view, 'today', JSON.stringify(changedPlan.plan));
    await page.waitForFunction(() => document.querySelector('#assistant-send')?.disabled === false);
    await bridge.getByRole('heading', { name: 'Agent command desk', exact: true }).waitFor({ state: 'detached' });
    await page.locator('#workspace-tools').evaluate(element => { element.open = true; });
    await page.locator('#saved-tasks').evaluate(element => { element.open = true; });
    const oldest = await page.locator('#assistant-history').evaluate(select => select.options[select.options.length - 1].value);
    assert.ok(oldest, 'Adaptation must preserve a restorable prior presentation');
    await page.locator('#assistant-history').selectOption(oldest);
    await bridge.getByRole('heading', { name: 'Agent command desk', exact: true }).waitFor({ state: 'attached' });
    const afterRestore = (await api('/context')).data.resources.items.map(item => ({ ref: item.ref, version: item.record_version, state: item.state }));
    assert.deepEqual(afterRestore, beforeRestore, 'Restoring presentation must not restore or mutate business records');
    await page.locator('#view-review').click();
    await page.locator('#workspace-tools').evaluate(element => { element.open = true; });
    await page.locator('#workspace-tools > .options-panel > .secondary-panel > summary').filter({ hasText: 'Workspace & settings' }).evaluate(element => { element.parentElement.open = true; });
    await page.locator('#workspace-tools .secondary-panel > summary').filter({ hasText: 'Reusable applet' }).evaluate(element => { element.parentElement.open = true; });
    await page.locator('#package-export').waitFor({ state: 'visible' });
    await page.locator('#package-export').click();
    await page.waitForFunction(() => document.querySelector('#package-source')?.value.includes('flow-applet'));
    const source = await page.locator('#package-source').inputValue();
    for (const secret of [title, first.ref.resource_id, 'Private browser acceptance note']) assert.equal(source.includes(secret), false, 'Package export must exclude private resources');
    await page.locator('#package-install').click();
    await page.waitForFunction(() => /installed/i.test(document.querySelector('#package-status')?.textContent || ''));
    assert.equal((await api('/context')).data.resources.items.length, 2, 'Installing a view must not duplicate resources');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => parseFloat(document.querySelector('#assistant-canvas')?.style.width) <= 390);
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: join(output, `assistant-${engine}-narrow.png`) });
    await page.reload();
    await page.locator('#assistant-empty').waitFor({ state: 'visible' });
    const runs = await api('/runs');
    const runItems = Array.isArray(runs.data) ? runs.data : runs.data.runs;
    assert.ok(runItems.length > 0, 'Assistant execution history must survive reload');
    const savedReviewRun = runItems.find(run => run.checkpoint?.view === 'weekly-review');
    assert.ok(savedReviewRun, 'Saved review checkpoint must be available after reopening');
    await page.locator('#workspace-tools').evaluate(element => { element.open = true; });
    await page.locator('#saved-tasks').evaluate(element => { element.open = true; });
    await page.locator('#assistant-runs').selectOption(savedReviewRun.id);
    await page.locator('#assistant-canvas').waitFor({ state: 'visible' });
    // The Options panel is deliberately closed for a clean initial workspace;
    // reopen the existing settings disclosure before changing the view mode.
    await page.locator('#workspace-tools').evaluate(element => { element.open = true; });
    await page.locator('.secondary-panel > summary').filter({ hasText: 'Workspace & settings' }).evaluate(element => { element.parentElement.open = true; });
    result = await api('/context');
    assert.equal(result.data.resources.items.length, 2);
    assert.equal(result.data.resources.items.find(item => item.ref.resource_id === first.ref.resource_id).state.status, 'completed');
    // Exercise novel grammar through the server-selected provider with deterministic
    // transport. No external account or live model is required.
    // Capture the natural background context refresh triggered after activation;
    // hold it until the later custom-history restore has committed.
    let targetRunId;
    let targetRunIdResolve;
    let staleContextCapturedResolve;
    const targetRunIdReady = new Promise(resolve => { targetRunIdResolve = resolve; });
    const staleContextGate = new Promise(resolve => { releaseStaleContext = resolve; });
    const staleContextCaptured = new Promise(resolve => { staleContextCapturedResolve = resolve; });
    let heldStaleContext = false, capturingStaleContext = false, heldStaleRequest;
    await page.route('**/api/assistant/context*', async route => {
      if (heldStaleContext || capturingStaleContext) return route.continue();
      capturingStaleContext = true;
      try {
        const response = await route.fetch();
        const payload = await response.json();
        if (!targetRunId) await targetRunIdReady;
        const runs = Array.isArray(payload.runs) ? payload.runs : payload.runs?.runs || [];
        const staleRun = runs.find(run => run.id === targetRunId);
        if (!staleRun) { capturingStaleContext = false; return route.fulfill({ response, json: payload }); }
        // Simulate a context read that began before restore but was classified
        // unavailable by a stale authorization/revalidation snapshot.
        staleRun.checkpoint = { view: 'unavailable', reason: 'SURFACE_UNAVAILABLE' };
        heldStaleRequest = route.request();
        heldStaleContext = true;
        staleContextCapturedResolve();
        await staleContextGate;
        await route.fulfill({ response, json: payload });
      } catch (error) { capturingStaleContext = false; throw error; }
    });
    await page.locator('#assistant-mode').selectOption('compose');
    await page.locator('#assistant-prompt').fill('Design a search desk with a status chart and a form');
    const compositionResponse = waitForResponse('second composition request', response => new URL(response.url()).pathname === '/api/assistant/ask');
    await page.locator('#assistant-send').click();
    const composition = await compositionResponse;
    const compositionBody = await composition.json();
    assert.equal(composition.status(), 200, JSON.stringify(compositionBody));
    targetRunId = compositionBody.run.id;
    targetRunIdResolve();
    await page.waitForFunction(() => document.querySelector('#assistant-stage')?.dataset.renderedScreen === 'custom' && document.querySelector('#assistant-send')?.disabled === false);
    await staleContextCaptured;
    await bridge.getByRole('heading', { name: 'Agent command desk', exact: true }).waitFor({ state: 'attached' });
    const customAskCalls = askCalls;
    const customProviderCalls = providerCalls;
    await field('_query').fill('Reschedule');
    await page.waitForFunction(() => document.activeElement?.dataset.fieldKey === '_query' && [...document.querySelectorAll('#assistant-bridge tr[data-selection-index]')].length === 1);
    assert.equal(await field('_query').inputValue(), 'Reschedule');
    assert.equal(await bridge.getByRole('row').filter({ hasText: title }).count(), 0, 'Search filters the bound collection locally');
    await field('_query').fill('');
    await bridge.getByRole('row').filter({ hasText: title }).waitFor({ state: 'attached' });
    await field('title').fill('Custom grammar write');
    await field('notes').fill('Transient custom form notes');
    await field('due').fill('2026-11-05');
    await field('timezone').fill('UTC');
    await action('Save from custom');
    await bridge.getByRole('row').filter({ hasText: 'Custom grammar write' }).waitFor({ state: 'attached' });
    result = await api('/context');
    assert.equal(result.data.resources.items.find(item => item.state.title === 'Custom grammar write').state.due.date, '2026-11-05');
    const customRow = bridge.getByRole('row').filter({ hasText: 'Custom grammar write' });
    await customRow.focus(); await customRow.press('Enter');
    await keyboard('Open selected');
    await page.waitForFunction(() => document.querySelector('#assistant-stage')?.dataset.renderedScreen === 'detail');
    assert.equal(askCalls, customAskCalls, 'Custom known routes and form actions must remain local');
    assert.equal(providerCalls, customProviderCalls, 'Custom known routes and form actions must remain local');
    const customHistoryId = await page.locator('#assistant-history').evaluate(select => [...select.options].find(option => option.text.includes('Compose Agent command desk'))?.value || select.options[1]?.value);
    await page.locator('#workspace-tools').evaluate(element => { element.open = true; });
    await page.locator('.secondary-panel > summary').filter({ hasText: 'Workspace & settings' }).evaluate(element => { element.parentElement.open = true; });
    await page.locator('.secondary-panel > summary').filter({ hasText: 'Workspace controls' }).evaluate(element => { element.parentElement.open = true; });
    const todayCheckpointResponse = waitForResponse('persist Today checkpoint', response => {
      if (new URL(response.url()).pathname !== '/api/assistant/checkpoint') return false;
      return response.request().postDataJSON()?.checkpoint?.view === 'today';
    });
    await page.locator('#view-today').click();
    assert.equal((await todayCheckpointResponse).status(), 200);
    await page.waitForFunction(() => document.querySelector('#assistant-stage')?.dataset.renderedScreen === 'today');
    const historySelector = page.locator('#assistant-history');
    let historyState = await historySelector.evaluate(select => ({ value: select.value, values: [...select.options].map(option => option.value) }));
    assert.ok(historyState.values.includes(customHistoryId), `Today render must retain custom history revision ${customHistoryId}; options: ${historyState.values.join(', ')}`);
    if (historyState.value === customHistoryId) await historySelector.selectOption('');
    historyState = await historySelector.evaluate(select => ({ value: select.value, values: [...select.options].map(option => option.value) }));
    assert.notEqual(historyState.value, customHistoryId, 'History selection must change before restoring the custom revision');
    try {
      const customCheckpointResponse = waitForResponse('persist custom checkpoint', response => {
        if (new URL(response.url()).pathname !== '/api/assistant/checkpoint') return false;
        const checkpoint = response.request().postDataJSON()?.checkpoint;
        return checkpoint?.view === 'custom' && checkpoint.surface?.intent?.includes('search-');
      });
      await page.locator('#assistant-history').selectOption(customHistoryId);
      const customCheckpoint = await customCheckpointResponse;
      const savedCheckpointResponse = await customCheckpoint.json();
      assert.equal(customCheckpoint.status(), 200, JSON.stringify(savedCheckpointResponse));
      assert.ok(savedCheckpointResponse.run?.checkpoint?.surface?.intent.includes('search-'), 'Custom checkpoint response must contain the restored surface');
      try{await page.waitForFunction(() => document.querySelector('#assistant-stage')?.dataset.renderedScreen === 'custom');}
      catch(error){customRestoreDiagnostics=await page.evaluate(()=>({renderedScreen:document.querySelector('#assistant-stage')?.dataset.renderedScreen||null,status:document.querySelector('#assistant-status')?.textContent||'',historyValue:document.querySelector('#assistant-history')?.value||'',historyOptions:[...(document.querySelector('#assistant-history')?.options||[])].map(option=>option.text),canvasHidden:document.querySelector('#assistant-canvas')?.hidden,workspaceHidden:document.querySelector('#workspace-layout')?.hidden,activePanel:document.querySelector('#workspace-layout')?.dataset.activePanel})).catch(()=>null);throw error;}
      pendingOperation = 'release stale context and verify response';
      const staleContextResponse = page.waitForResponse(response => response.request() === heldStaleRequest);
      releaseStaleContext();
      const stalePayload = await (await staleContextResponse).json();
      const staleRuns = Array.isArray(stalePayload.runs) ? stalePayload.runs : stalePayload.runs?.runs || [];
      assert.equal(staleRuns.find(run => run.id === targetRunId)?.checkpoint?.view, 'unavailable', 'Fixture must deliver the stale unavailable checkpoint');
      // The held request may belong to an earlier scope; the app can correctly
      // discard it. Pagination controls are unrelated to that stale-response
      // contract, so verify the visible presentation and its history instead.
      assert.equal(await page.locator('#assistant-stage').getAttribute('data-rendered-screen'), 'custom', 'A stale unavailable context response must not replace the active custom screen');
      assert.ok((await page.locator('#assistant-history option').allTextContents()).some(option => option.includes('Compose Agent command desk')), 'A stale unavailable context response must preserve presentation history');
    } finally {
      releaseStaleContext();
      await page.unroute('**/api/assistant/context*');
    }
    const checkpoints = (await api('/runs')).data;
    const savedCustom = (Array.isArray(checkpoints) ? checkpoints : checkpoints.runs).find(run => run.checkpoint?.view === 'custom');
    assert.ok(savedCustom?.checkpoint.surface?.intent.includes('search-'));
    assert.equal(savedCustom.checkpoint.surface_document, undefined, 'Custom resume cannot bypass policy through an alternate flow snapshot');
    assert.equal(JSON.stringify(savedCustom.checkpoint).includes('Transient custom form notes'), false, 'Checkpoint must not persist keyboard-entered values');
    pendingOperation = 'resume saved custom presentation after reload';
    await page.reload();
    await page.locator('#assistant-empty').waitFor({ state: 'visible' });
    await page.locator('#workspace-tools').evaluate(element => { element.open = true; });
    await page.locator('#saved-tasks').evaluate(element => { element.open = true; });
    const restoredRuns = await api('/runs');
    const restoredRunItems = Array.isArray(restoredRuns.data) ? restoredRuns.data : restoredRuns.data.runs;
    const restoredCustomRun = restoredRunItems.find(run => run.id === savedCustom.id && run.checkpoint?.view === 'custom');
    assert.ok(restoredCustomRun, 'The saved custom run must remain available after reload');
    await page.waitForFunction(id => [...document.querySelector('#assistant-runs').options].some(option => option.value === id), restoredCustomRun.id);
    await page.locator('#assistant-runs').selectOption(restoredCustomRun.id);
    await page.waitForFunction(() => document.querySelector('#assistant-stage')?.dataset.renderedScreen === 'custom');
    pendingOperation = 'verify transient custom drafts after resume';
    assert.equal(await field('_query').inputValue(), '', 'Search is transient across reloads');
    assert.equal(await field('title').inputValue(), '', 'Form drafts are transient across reloads');
    assert.equal(askCalls, customAskCalls, 'Validated custom resume must not ask the agent');
    await page.locator('#workspace-tools').evaluate(element => { element.open = true; });
    await page.locator('.secondary-panel > summary').filter({ hasText: 'Workspace & settings' }).evaluate(element => { element.parentElement.open = true; });
    await page.locator('.secondary-panel > summary').filter({ hasText: 'Workspace controls' }).evaluate(element => { element.parentElement.open = true; });
    await page.locator('#assistant-mode').selectOption('compose');
    rejectNextComposition = true;
    expectRejectedComposition = true;
    await page.locator('#assistant-prompt').fill('Try an unauthorized composition');
    const invalidResponse = waitForResponse('invalid composition request', response => new URL(response.url()).pathname === '/api/assistant/ask');
    expectRejectedComposition = true;
    await page.locator('#assistant-send').click();
    assert.equal((await invalidResponse).status(), 400);
    rejectNextComposition = false;
    await page.waitForFunction(() => document.querySelector('#assistant-send')?.disabled === false);
    await bridge.getByRole('heading', { name: 'Agent command desk', exact: true }).waitFor({ state: 'attached' });
    assert.equal((await api('/context')).data.resources.items.length, 3, 'Rejected grammar cannot mutate resource data');
    assert.equal(providerCalls, customProviderCalls + 1, 'Rejected composition is validated after one provider proposal');
    rejectNextComposition = false;
    // Exercise persistent LangGraph interrupt/resume through the actual host UI.
    await page.locator('#view-today').click();
    const taskRow=bridge.getByRole('row').filter({hasText:'Custom grammar write'});
    await taskRow.waitFor({state:'attached'});await taskRow.focus();await taskRow.press('Enter');
    await page.locator('#assistant-execution').selectOption('complete');
    await page.locator('#assistant-prompt').fill('Review this selected commitment before completion');
    const beforeTaskCreateProviderCalls=providerCalls;
    const taskResponse=waitForResponse('agent task create request',response=>new URL(response.url()).pathname==='/api/assistant/tasks'&&response.request().method()==='POST');
    const beforeTaskCreateProviderCalls=providerCalls;
    await page.locator('#assistant-send').click();
    const taskCreated=await taskResponse;const taskPayload=await taskCreated.json();assert.equal(taskCreated.status(),200,JSON.stringify(taskPayload));
    const pendingTask=taskPayload;assert.equal(pendingTask.task.status,'waiting',JSON.stringify(pendingTask));
    assert.ok(providerCalls > beforeTaskCreateProviderCalls, 'The task must be proposed through the configured model');
    await page.locator('#agent-task-approve').waitFor({state:'visible'});
    assert.equal((await api('/resources')).data.resources.items.find(item=>item.state.title==='Custom grammar write').state.status,'open');
    await page.waitForFunction(()=>document.querySelector('#assistant-send').disabled===false);
    await page.reload();
    await page.locator('#assistant-empty').waitFor({state:'visible'});
    await page.locator('#workspace-tools').evaluate(element=>{element.open=true;});
    await page.locator('#saved-tasks').evaluate(element=>{element.open=true;});
    const resumedRuns=await api('/runs');
    const resumedRunItems=Array.isArray(resumedRuns.data)?resumedRuns.data:resumedRuns.data.runs;
    const savedRun=resumedRunItems.find(run=>run.id===savedCustom.id);
    assert.ok(savedRun,'The active presentation run must survive reload');
    await page.waitForFunction(id=>[...document.querySelector('#assistant-runs').options].some(option=>option.value===id),savedRun.id);
    await page.locator('#assistant-runs').selectOption(savedRun.id);
    await page.waitForFunction(()=>['today','weekly-review','capture','custom'].includes(document.querySelector('#assistant-stage')?.dataset.renderedScreen)&&document.querySelector('#assistant-send').disabled===false);
    await page.waitForFunction(id=>[...document.querySelector('#agent-tasks').options].some(option=>option.value===id),pendingTask.task.id);
    await page.locator('#agent-tasks').selectOption(pendingTask.task.id);
    await page.locator('#agent-task-approve').waitFor({state:'visible'});
    const beforeTaskResumeProviderCalls=providerCalls;
    const resumed=waitForResponse('agent task resume request',response=>new URL(response.url()).pathname.endsWith('/resume'));
    await page.locator('#agent-task-approve').click();
    const finishedTask=await (await resumed).json();assert.equal(finishedTask.task.status,'completed',JSON.stringify(finishedTask));
    await page.waitForFunction(()=>['today','weekly-review','capture','custom'].includes(document.querySelector('#assistant-stage')?.dataset.renderedScreen)&&document.querySelector('#assistant-send').disabled===false);
    assert.equal((await api('/resources')).data.resources.items.find(item=>item.state.title==='Custom grammar write').state.status,'completed');
    assert.equal(providerCalls, beforeTaskResumeProviderCalls, 'Approval resumes the persisted plan without asking the model to propose again');
    assert.deepEqual(errors, []);
    results.push({ engine, passed: true, cspStyleWarnings, provider: 'deterministic mock and injected structured-provider transport; no external calls', askCalls, providerCalls, elapsedMs: performance.now() - started, cases: ['accessible controls', 'synthetic composition', 'shared Today/Weekly Review resource identity', 'create/complete/reschedule read-back', 'local operations without agent calls', 'calendar unavailable state', 'private package export/install', 'presentation adaptation/restore without data mutation', 'narrow viewport', 'DPR 2', 'reload and execution checkpoint', 'agent-composed V2 search/table/chart/form', 'search focus preservation', 'custom typed writes and local routes', 'host-validated history restore and resume', 'transient draft isolation', 'unauthorized composition rejection', 'LangGraph interrupt/reload/approved execution'] });
  } catch (error) {
    let uiDiagnostics = null;
    if (page) {
      await page.screenshot({ path: join(output, `assistant-${engine}-failure.png`) }).catch(() => {});
      uiDiagnostics = await page.evaluate(() => ({
        renderedScreen: document.querySelector('#assistant-stage')?.dataset.renderedScreen || null,
        status: document.querySelector('#assistant-status')?.textContent || '',
        historyValue: document.querySelector('#assistant-history')?.value || '',
        historyOptions: [...(document.querySelector('#assistant-history')?.options || [])].map(option => option.text),
      })).catch(() => null);
      await writeFile(join(output, `assistant-${engine}-failure.txt`), await page.locator('body').ariaSnapshot().catch(() => '') + '\n' + JSON.stringify(uiDiagnostics) + '\n' + errors.join('\n'));
    }
    results.push({ engine, passed: false, cspStyleWarnings, error: `${pendingOperation}: ${error.message}`, errors, uiDiagnostics, customRestoreDiagnostics, recentRequests: observedRequests.slice(-40) });
    process.exitCode = 1;
  } finally {
    releaseStaleContext?.();
    await browser?.close();
    const closed = new Promise(resolve => server.close(resolve)); server.closeAllConnections(); await closed;
    await rm(directory, { recursive: true, force: true });
  }
}
await writeFile(join(output, 'assistant-acceptance.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
