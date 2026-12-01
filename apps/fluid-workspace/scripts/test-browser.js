import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';
import { createWorkspaceServer } from '../server.js';
import { compileTaskSpec } from '../task-spec.js';
import { kneePainTaskSpec, taskSpecs } from '../test/fixtures/task-specs.js';

const engines = { chromium, firefox, webkit };
const output = resolve(import.meta.dirname, '../../../output/playwright');
await mkdir(output, { recursive: true });
const spec = structuredClone(taskSpecs[0]);
// A large valid form exercises Worker layout while the small list uses the main path.
for (let i = 0; i < 10; i++) spec.resources[0].fields.push({ name: `extra${i}`, label: `Optional equipment context ${i} for detailed workspace acceptance`, type: 'string', required: false, options: null });
spec.resources[0].reports = [{ id: 'lowstock', label: 'Low stock', query: { where: [{ field: 'quantity', op: 'lt', value: 3 }], timeZone: 'UTC', groupBy: null, aggregates: [], orderBy: [], offset: 0, limit: 100 } }];
const surfaceOutput = compiled => {
  assert.equal(compiled.valid, true, compiled.issues?.join(' '));
  const proposal = compiled.proposal, revision = proposal.document.revisions.at(-1);
  return { name: proposal.name, summary: proposal.summary, screens: Object.values(revision.screens), routes: revision.routes, entities: proposal.entities, actionBindings: proposal.actionBindings };
};
const inventorySurface = surfaceOutput(compileTaskSpec(spec));
const kneeSurface = surfaceOutput(compileTaskSpec(kneePainTaskSpec));
const results = [];
for (const engine of (process.env.FLUID_BROWSER_ENGINES || 'chromium').split(',')) {
  if (!engines[engine]) throw new Error(`Unknown browser ${engine}`);
  for (const worker of [true, false]) {
    const directory = await mkdtemp(join(tmpdir(), 'fluid-browser-'));
    let calls = 0, aborted = 0, surfaceGrammarObserved = false;
    const server = await createWorkspaceServer({ databasePath: join(directory, 'workspace.sqlite'), env: { FLUID_OPENROUTER_API_KEY: 'synthetic-browser-test-key', FLUID_AGENT_MODEL: 'test/browser' }, agentFetchImpl: async (url, init) => {
      if (url.endsWith('/endpoints')) return Response.json({ data: { endpoints: [{ supported_parameters: ['response_format', 'structured_outputs'] }] } });
      calls++;
      const body = JSON.parse(init.body);
      if (body.messages.some(message => message.content.includes('deliberately slow'))) await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 15000);
        const cancel = () => { clearTimeout(timer); aborted++; reject(new DOMException('Cancelled', 'AbortError')); };
        if (init.signal.aborted) cancel(); else init.signal.addEventListener('abort', cancel, { once: true });
      });
      let value = spec;
      if (body.response_format.json_schema.name === 'fluid_task_spec') {
        const request = JSON.parse(body.messages.find(message => message.role === 'user').content);
        if (/knee/i.test(request.intent)) value = kneePainTaskSpec;
      }
      if (body.response_format.json_schema.name === 'fluid_surface_proposal') {
        const request = body.messages.find(message => message.role === 'user')?.content || '';
        const system = body.messages.find(message => message.role === 'system')?.content || '';
        assert.match(system, /SCREEN INTENT GRAMMAR/);
        assert.match(system, /chart-/);
        assert.match(request, /USER INTENT:/);
        surfaceGrammarObserved = true;
        value = /knee/i.test(request) ? kneeSurface : inventorySurface;
      }
      if (body.response_format.json_schema.name === 'fluid_surface_patch') {
        const context = JSON.parse(body.messages[1].content.match(/CURRENT ACTIVE SURFACE TO REFINE[^\n]*\n([^\n]+)/)[1]);
        value = { version: 1, baseRevisionId: context.baseRevisionId, name: null, summary: 'Updated screen title', upsertScreens: [{ ...context.screens[0], title: 'Updated inventory' }], removeScreens: [], upsertRoutes: [], removeRoutes: [], upsertEntities: [], removeEntities: [], upsertFields: [], removeFields: [], upsertActions: [], removeActions: [] };
      }
      return Response.json({ id: 'synthetic-browser', model: 'test/browser', choices: [{ message: { content: JSON.stringify(value) }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 100 } });
    } });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    let browser, page;
    const errors = [];
    try {
      browser = await engines[engine].launch({ headless: true });
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
      await context.addInitScript(({ worker }) => {
        window.__samples = []; window.__draws = {}; window.__workerRequests = 0;
        addEventListener('fluid:generation-sample', event => window.__samples.push(event.detail));
        const original = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function(text, x, y, ...rest) {
          if (this.canvas.id === 'interface-canvas') { const point = this.getTransform().transformPoint(new DOMPoint(x, y)); window.__draws[text] = { x: point.x / devicePixelRatio, y: point.y / devicePixelRatio }; }
          return original.call(this, text, x, y, ...rest);
        };
        if (!worker) window.Worker = undefined;
        else { const Original = window.Worker; window.Worker = class extends Original { postMessage(...args) { window.__workerRequests++; return super.postMessage(...args); } }; }
      }, { worker });
      page = await context.newPage();
      page.on('pageerror', error => errors.push(error.message));
      page.setDefaultTimeout(12000);
      const base = `http://127.0.0.1:${server.address().port}`;
      await page.goto(base);
      await page.locator('#health-label').filter({ hasText: /SQLite|Local/ }).waitFor();
      const snapshot = await page.locator('body').ariaSnapshot();
      assert.match(snapshot, /Interface request/);
      await page.locator('#connector').selectOption('openrouter');
      await page.locator('#model').fill('test/browser');
      await page.locator('#api-key').fill('synthetic-browser-key-only');
      await page.locator('#prompt').fill('Create an inventory workspace with name, quantity, location, CRUD and a low stock report.');
      await page.locator('#send-button').click();
      await page.waitForFunction(() => window.__samples.some(sample => sample.outcome === 'success'));
      assert.equal(calls, 1);
      assert.equal(await page.locator('#screen-count').textContent(), '4');
      const bridge = page.locator('#accessibility-bridge');
      const keyboard = async label => { const button = bridge.getByRole('button', { name: label, exact: true }); await button.focus(); await button.press('Enter'); };
      const action = async (name, label) => {
        const response = page.waitForResponse(response => response.url().endsWith('/action') && response.request().postDataJSON()?.event === name);
        await keyboard(label); const result = await response; return { status: result.status(), data: await result.json() };
      };
      // Actual pointer hit against visible Canvas text, then native keyboard/IME bridge.
      const point = await page.evaluate(() => window.__draws['Add record']);
      assert.ok(point, 'Add record must be drawn on Canvas');
      const bounds = await page.locator('#interface-canvas').boundingBox();
      await page.mouse.click(bounds.x + point.x + 3, bounds.y + point.y - 5);
      await page.waitForFunction(() => document.querySelector('.stage-wrap').dataset.renderedScreen === 'assets.create');
      await bridge.locator('[data-field-key="name"]').waitFor({ state: 'attached' });
      await bridge.locator('[data-field-key="name"]').dispatchEvent('compositionstart', { data: '' });
      await bridge.locator('[data-field-key="name"]').fill('Chair 椅子');
      await bridge.locator('[data-field-key="name"]').dispatchEvent('compositionend', { data: '椅子' });
      await page.waitForFunction(() => document.querySelector('#accessibility-bridge [data-field-key="name"]')?.value === 'Chair 椅子');
      await bridge.locator('[data-field-key="quantity"]').fill('2');
      await bridge.locator('[data-field-key="location"]').fill('HQ');
      const created = await action('assets.create', 'Save');
      assert.equal(created.status, 200, JSON.stringify(created));
      assert.equal(created.data.result.quantity, 2);
      const recordId = created.data.result.id;
      await bridge.getByRole('row').filter({ hasText: 'Chair' }).waitFor({ state: 'attached' });
      const row = bridge.getByRole('row').filter({ hasText: 'Chair' });
      await row.focus(); await row.press('Enter');
      assert.equal((await action('assets.get', 'Open selected record')).data.result.id, recordId);
      await bridge.locator('[data-field-key="quantity"]').waitFor({ state: 'attached' });
      await page.waitForFunction(() => document.querySelector('#accessibility-bridge [data-field-key="name"]')?.value === 'Chair 椅子');
      await bridge.locator('[data-field-key="quantity"]').fill('4');
      assert.equal((await action('assets.update', 'Save changes')).data.result.quantity, 4);
      await bridge.getByRole('button', { name: 'Low stock', exact: true }).waitFor({ state: 'attached' });
      await keyboard('Low stock');
      await bridge.getByRole('button', { name: 'Run report', exact: true }).waitFor({ state: 'attached' });
      const report = await action('report.assets_lowstock', 'Run report');
      assert.equal(report.status, 200, JSON.stringify(report));
      assert.deepEqual(report.data.result, []);
      assert.equal(calls, 1, 'Local navigation, CRUD and reports must not call the agent');
      await page.locator('#pin-button').click();
      await page.locator('#stage-badge-text').filter({ hasText: 'PINNED' }).waitFor();
      await page.locator('#prompt').fill('Rename this screen title.'); await page.locator('#send-button').click();
      await page.waitForFunction(() => document.querySelector('#revision-count').textContent === '2');
      await page.locator('.restore-button').first().click();
      await page.waitForFunction(() => document.querySelector('#revision-count').textContent === '3');
      assert.equal(calls, 2);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForFunction(() => { const c = document.querySelector('#interface-canvas'); return parseFloat(c.style.width) <= 390; });
      await page.screenshot({ path: join(output, `${engine}-${worker ? 'worker' : 'main'}-narrow.png`) });
      const samples = await page.evaluate(() => window.__samples);
      const workerRequests = await page.evaluate(() => window.__workerRequests);
      if (worker) assert.ok(workerRequests > 0, 'Large form must exercise the Worker'); else assert.equal(workerRequests, 0);
      await page.reload();
      await page.locator('.applet-item').first().click();
      await page.waitForFunction(() => document.querySelector('#revision-count').textContent === '3');
      assert.equal(calls, 2, 'Reopening a pinned flow must not call the model');
      // Reload clears credentials; cancellation test uses another explicit synthetic key.
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.locator('#new-flow').click();
      await page.locator('#connector').selectOption('openrouter');
      await page.locator('#model').fill('test/browser');
      await page.locator('#api-key').fill('synthetic-browser-key-only');
      await page.locator('#prompt').fill('Create an unrelated deliberately slow astronomy workspace');
      await page.locator('#send-button').click();
      await page.waitForFunction(() => document.querySelector('#command-status').textContent.includes('Planning'));
      await new Promise(resolve => setTimeout(resolve, 50));
      await page.locator('#cancel-generation').click();
      await page.waitForFunction(() => window.__samples.some(sample => sample.outcome === 'cancelled'));
      assert.equal(await page.locator('#interface-canvas').isVisible(), false);
      for (let retry = 0; retry < 20 && !aborted; retry++) await new Promise(resolve => setTimeout(resolve, 25));
      assert.equal(aborted, 1);
      // The central /assistant prompt exposes the full V2 surface grammar, then
      // renders, records, saves, and reopens a synthetic compiled surface.
      await page.goto(`${base}/assistant`);
      for (const selector of ['#assistant-connector', '#assistant-model', '#assistant-key']) assert.equal(await page.locator(selector).count(), 0, `${selector} must not be part of the user interface`);
      await page.locator('#assistant-prompt').fill('I have knee pain. I need an app to monitor it.');
      const proposalResponse = page.waitForResponse(response => response.url().endsWith('/api/agent/propose'));
      await page.locator('#assistant-send').click();
      assert.equal((await proposalResponse).status(), 200);
      assert.equal(surfaceGrammarObserved, true);
      await page.waitForFunction(() => document.querySelector('#assistant-stage').dataset.renderedScreen === 'knee_checkins.create');
      const assistantBridge = page.locator('#assistant-bridge');
      const appButton = async label => { const button = assistantBridge.getByRole('button', { name: label, exact: true }); await button.focus(); await button.press('Enter'); };
      await assistantBridge.locator('[data-field-key="reported_on"]').waitFor({ state: 'attached' });
      await assistantBridge.locator('[data-field-key="reported_on"]').fill('2026-11-06');
      const slider = assistantBridge.locator('[data-field-key="pain_score"]');
      assert.equal(await slider.getAttribute('type'), 'range');
      await slider.focus(); for (let step = 0; step < 6; step++) await slider.press('ArrowRight');
      assert.equal(await slider.inputValue(), '6');
      await assistantBridge.locator('[data-field-key="activity"]').fill('Walking');
      await assistantBridge.locator('[data-field-key="notes"]').fill('Stiff in the morning');
      const checkinResponse = page.waitForResponse(response => response.url().endsWith('/action') && response.request().postDataJSON()?.event === 'knee_checkins.create');
      await appButton('Save');
      const checkin = await checkinResponse;
      assert.equal(checkin.status(), 200);
      assert.equal((await checkin.json()).result.pain_score, 6);
      await appButton('Monthly pain trend');
      await assistantBridge.getByRole('button', { name: 'Run report', exact: true }).waitFor({ state: 'attached' });
      const trendResponse = page.waitForResponse(response => response.url().endsWith('/action') && response.request().postDataJSON()?.event === 'report.knee_checkins_monthly');
      await appButton('Run report');
      const trend = await trendResponse;
      assert.equal(trend.status(), 200);
      assert.equal((await trend.json()).result[0].average_pain, 6);
      await page.locator('#assistant-save-app').click();
      await page.locator('#assistant-save-app').waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.querySelectorAll('#assistant-saved-apps option').length > 1);
      const savedAppId = await page.locator('#assistant-saved-apps').inputValue();
      assert.ok(savedAppId);
      await page.reload();
      await page.locator('#workspace-tools').evaluate(element => { element.open = true; });
      await page.locator('#saved-tasks').evaluate(element => { element.open = true; });
      await page.waitForFunction(() => document.querySelectorAll('#assistant-saved-apps option').length > 1);
      await page.locator('#assistant-saved-apps').selectOption(savedAppId);
      await page.waitForFunction(() => document.querySelector('#assistant-stage').dataset.renderedScreen === 'knee_checkins.create');
      await page.locator('#assistant-thread-messages').getByText('I have knee pain. I need an app to monitor it.', { exact: true }).waitFor();
      await page.locator('#workspace-tools').evaluate(element => { element.open = true; });
      await page.locator('#saved-tasks').evaluate(element => { element.open = true; });
      page.once('dialog', dialog => dialog.accept());
      await page.locator('#assistant-delete-app').click();
      await page.waitForFunction(() => document.body.dataset.spaceState === 'home');
      assert.equal(await page.locator(`#assistant-saved-apps option[value="${savedAppId}"]`).count(), 0);
      assert.equal(await page.evaluate(async id => (await fetch(`/api/applets/${id}`)).status, savedAppId), 404);
      assert.deepEqual(errors, []);
      results.push({ engine, worker, passed: true, providerMode: 'synthetic', workerRequests, cases: ['Canvas pointer', 'keyboard entry', 'synthetic composition events', 'row selection', 'create/read/update', 'typed report', 'local routes', 'pin/reopen', 'revision/restore', 'narrow viewport', 'high DPI', 'cancellation', 'central V2 grammar app creation', 'native date and bounded slider input', 'check-in create', 'monthly trend report', 'app save/reopen', 'saved app conversation resume', 'saved app deletion'], samples: samples.map(({ firstUsefulMs, totalMs, generationMs, renderMs, outcome }) => ({ firstUsefulMs, totalMs, generationMs, renderMs, outcome })) });
    } catch (error) {
      if (page) { await page.screenshot({ path: join(output, `${engine}-${worker}-failure.png`) }).catch(() => {}); await writeFile(join(output, `${engine}-${worker}-failure.txt`), await page.locator('body').ariaSnapshot().catch(() => '') + '\n' + errors.join('\n')); }
      results.push({ engine, worker, passed: false, error: error.message, errors });
      process.exitCode = 1;
    } finally {
      await browser?.close();
      await server.closeAssistant?.();
      const stopped = new Promise(resolve => server.close(resolve)); server.closeAllConnections(); await stopped;
      await rm(directory, { recursive: true, force: true });
    }
  }
}
await writeFile(join(output, 'workspace-acceptance.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
