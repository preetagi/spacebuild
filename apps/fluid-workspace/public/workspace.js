import { GenerationOperation } from './generation.js';
import {
  ActionCapabilityRegistry,
  FlowGraphRuntime,
  FlowRuntime,
  InMemoryFlowGraphStorageAdapter,
  InterfaceRuntime,
  validateAgentFlowDecision,
  validateFlowDocument
} from 'zero-dom-virtual-layout';
import { GENERAL_APP_KIT } from 'zero-dom-virtual-layout/kits/general';
import { BUSINESS_APP_KIT } from 'zero-dom-virtual-layout/kits/business';
import { validateAppletProposal, proposalToState } from '../domain.js';

const $ = (id) => document.getElementById(id);
const canvas = $('interface-canvas');
const stage = $('stage-wrap');
const ctx = canvas.getContext('2d');
const layoutWorker = createLayoutWorker();
const promptInput = $('prompt');
const metrics = [];
const MAX_METRICS = 50;
const ACTION_CONTRACT_VERSION = 1;
const GOOGLE_WRITE_OPERATIONS_UI = new Set(['google_calendar.create', 'google_tasks.complete']);
const PROVIDER_READ_OPERATIONS_UI = new Set(['slack.conversations.list', 'notion.search', 'github.repositories.list', 'microsoft365.calendar.list', 'google_drive.files.list', 'dropbox.files.list', 'linear.issues.list', 'trello.boards.list', 'jira.issues.search', 'airtable.bases.list', 'hubspot.contacts.list', 'zoom.meetings.list']);
const sessionGraphAdapters = new Map();
const pendingActionReceiptsByOwner = new Map();
const inFlightActionKeys = new Set();
const ownerOperationCounts = new WeakMap();
const selectedMemoryIds = new Set();
let editingTask = null;
let active = null;
let activeTransitionSequence = 0;
let apiKeyInMemory = '';
let googleConnectorStatus = { configured: false, connected: false, capabilities: [] };
let renderTimer = 0;
let connectorCallInFlight = false;
let generationOperation = null;
let autoIntentAttempts = new Set();
let outputExpiryTimer = 0;

class RemoteGraphStorageAdapter {
  constructor(appletId) { this.appletId = appletId; }
  async load() {
    const data = await api(`/api/applets/${encodeURIComponent(this.appletId)}/graph/runtime`);
    return data.snapshot || null;
  }
  async commit(expectedRevision, next) {
    await api(`/api/applets/${encodeURIComponent(this.appletId)}/graph/commit`, { method: 'POST', body: { expectedRevision, next } });
  }
  async purgeExpiredOutputs(expectedRevision, next, now) {
    await api(`/api/applets/${encodeURIComponent(this.appletId)}/graph/commit`, { method: 'POST', body: { expectedRevision, next, purge: true, now } });
  }
}

async function api(path, { method = 'GET', body, headers = {}, signal } = {}) {
  const response = await fetch(path, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store', signal
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && data.authRequired) {
    location.assign('/auth/login');
    throw new Error('Your organization session expired. Redirecting to sign in…');
  }
  if (!response.ok) {
    const details = Array.isArray(data.issues) ? ` ${data.issues.join(' ')}` : '';
    const error = new Error(`${data.error || `Request failed (${response.status}).`}${details}`);
    error.status = response.status;
    error.payload = data;
    throw error;
  }
  return data;
}

function randomId(prefix) {
  return `${prefix}_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`;
}

function sessionGraphAdapter(id) {
  let adapter = sessionGraphAdapters.get(id);
  if (!adapter) { adapter = new InMemoryFlowGraphStorageAdapter(); sessionGraphAdapters.set(id, adapter); }
  return adapter;
}

function discardTemporarySession(owner) {
  if (!owner || owner.kind !== 'session') return;
  if (hasOwnerOperations(owner)) { owner.discardWhenIdle = true; return; }
  if (owner.discarded) return;
  owner.discarded = true;
  sessionGraphAdapters.delete(owner.id);
  pendingActionReceiptsByOwner.delete(`session:${owner.id}`);
  void api(`/api/sessions/${encodeURIComponent(owner.id)}`, { method: 'DELETE' }).catch(() => {});
}

function hasOwnerOperations(owner) { return (ownerOperationCounts.get(owner) || 0) > 0; }

function beginOwnerOperation(owner) { ownerOperationCounts.set(owner, (ownerOperationCounts.get(owner) || 0) + 1); }

function finishOwnerOperation(owner) {
  const remaining = Math.max(0, (ownerOperationCounts.get(owner) || 1) - 1);
  if (remaining) ownerOperationCounts.set(owner, remaining);
  else {
    ownerOperationCounts.delete(owner);
    if (owner.discardWhenIdle) discardTemporarySession(owner);
  }
}

async function acquireOwnerOperation(owner) {
  const previous = owner.operationTail || Promise.resolve();
  let unlock;
  const hold = new Promise((resolve) => { unlock = resolve; });
  owner.operationTail = previous.then(() => hold);
  beginOwnerOperation(owner);
  await previous;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    finishOwnerOperation(owner);
    unlock();
  };
}

function notify(message, error = false) {
  const toast = document.createElement('div');
  toast.className = `toast${error ? ' error' : ''}`;
  toast.textContent = message;
  $('toast-region').append(toast);
  setTimeout(() => toast.remove(), 4200);
}

function setStatus(message, busy = false) {
  $('command-status').textContent = message;
  $('workspace-state').textContent = busy ? 'SHAPING YOUR INTERFACE' : active ? (active.kind === 'applet' ? 'SAVED APPLET' : 'TEMPORARY SESSION') : 'READY WHEN YOU ARE';
  $('send-button').disabled = busy;
  $('send-button').innerHTML = busy ? '<span class="spinner"></span>' : '<span>↑</span>';
  $('send-button').setAttribute('aria-label', busy ? 'Working' : 'Generate interface');
}

function capsForState(state) {
  const capabilities = new ActionCapabilityRegistry();
  const bindings = Object.values(state.bindingsByRevision || {}).flat();
  for (const binding of bindings) capabilities.register(binding.event);
  return capabilities;
}

function activeRevisionId() { return active.flow.currentRevision().id; }
function activeRevision() { return active.flow.currentRevision(); }
function currentBindings() { return active.bindingsByRevision[activeRevisionId()] || []; }
function currentEntities() { return active.entitiesByRevision[activeRevisionId()] || []; }

function validateState(state) {
  const capabilities = capsForState(state);
  const checked = validateFlowDocument(state.document, { actions: capabilities, requireRegisteredActions: true });
  if (!checked.valid) throw new Error(`Flow validation failed: ${checked.issues.map((issue) => issue.message).join(' ')}`);
  return capabilities;
}

function stateSnapshot(owner = active) {
  return {
    name: owner.name,
    summary: owner.summary,
    document: owner.flow.snapshot(),
    bindingsByRevision: structuredClone(owner.bindingsByRevision),
    entitiesByRevision: structuredClone(owner.entitiesByRevision),
    themesByRevision: structuredClone(owner.themesByRevision || {})
  };
}

function activeHead(state) {
  return state.document.revisions.find((revision) => revision.id === state.document.branches[state.document.defaultBranch]);
}

function transformViewModel(base, owner, screenId, revisionId) {
  const vm = structuredClone(base || {});
  for (const filter of Object.values(owner.searchFilters || {})) {
    if (filter.revisionId !== revisionId || filter.screenId !== screenId) continue;
    const collection = String(filter.dataKey || '').replace(/^viewModel\./, '');
    if (!Array.isArray(vm[collection])) continue;
    const query = String(filter.query || '').trim().toLocaleLowerCase();
    if (!query) continue;
    const entity = (owner.entitiesByRevision[revisionId] || []).find((candidate) => candidate.name === collection);
    const fields = filter.filterFields?.length ? filter.filterFields : (entity?.fields || []).map((field) => field.name);
    vm[collection] = vm[collection].filter((row) => fields.some((field) => String(row[field] ?? '').toLocaleLowerCase().includes(query)));
  }
  if (owner.selectedItems && Object.keys(owner.selectedItems).length) vm.selectedItems = structuredClone(owner.selectedItems);
  if (owner.lastSelectedItem) vm.selectedItem = structuredClone(owner.lastSelectedItem);
  // Compiler-owned detail screens receive selected field defaults; transient edits
  // remain in the InterfaceRuntime and take precedence on subsequent renders.
  const editEntity = (owner.entitiesByRevision[revisionId] || []).find(entity => screenId === `${entity.name}.detail`);
  if (editEntity && owner.selectedItems?.[editEntity.name]) {
    for (const field of editEntity.fields) vm[field.name] = owner.selectedItems[editEntity.name][field.name] ?? '';
  }
  const reportBinding = (owner.bindingsByRevision[revisionId] || []).find(binding => binding.query && screenId === `${binding.entity}.report.${binding.resultKey.slice(binding.entity.length + 1)}`);
  if (reportBinding) vm._reportOffset = vm.reportInfo?.[reportBinding.resultKey]?.offset ?? reportBinding.query.offset;
  return vm;
}

function pendingViewModel(owner, status, message) {
  const model = Object.fromEntries((owner.entitiesByRevision[owner.flow.currentRevision().id] || []).map((entity) => [
    entity.name,
    status === 'error' ? { status, message } : { status }
  ]));
  model.reports = {};
  for (const binding of owner.bindingsByRevision[owner.flow.currentRevision().id] || []) if (binding.query) model.reports[binding.resultKey] = status === 'error' ? { status, message } : { status };
  return model;
}

async function render(screenId = active?.screenId) {
  const owner = active;
  if (!owner || !screenId) return Promise.resolve({ durationMs: null, error: new Error('No active screen is available to render.') });
  const revision = owner.flow.currentRevision();
  if (!revision.screens[screenId]) screenId = Object.keys(revision.screens)[0];
  const previousScreenId = owner.screenId;
  owner.screenId = screenId;
  if (previousScreenId !== screenId || owner.task?.revisionId !== revision.id) checkpointTaskLocation(owner, screenId, revision.id);
  const width = Math.max(280, Math.min(820, stage.clientWidth - 28));
  const height = Math.max(250, stage.clientHeight - 20);
  owner.viewportHeight = height;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const viewModel = transformViewModel(owner.viewModel, owner, screenId, revision.id);
  const start = performance.now();
  const revisionId = revision.id;
  let renderError = null;
  try {
    await owner.ui.renderScreenAsync(ctx, screenId, {
      containerWidth: width,
      viewportHeight: height,
      viewModel,
      viewModelVersion: String(owner.viewModelVersion || 0),
      accessibilityHost: $('accessibility-bridge')
    });
    canvas.hidden = false;
    $('stage-empty').hidden = true;
  } catch (error) {
    renderError = error;
    notify(error instanceof Error ? error.message : String(error), true);
  }
  if (active !== owner || owner.flow.currentRevision().id !== revisionId) return { durationMs: null, screenId, revisionId, discarded: true };
  stage.dataset.renderedScreen = screenId;
  updateScreenSwitcher();
  renderInspector();
  if (renderError) return { durationMs: null, screenId, revisionId, error: renderError };
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve({
    durationMs: performance.now() - start, completedAt: performance.now(),
    screenId,
    revisionId: revision.id
  }))));
}

function createLayoutWorker() {
  if (typeof Worker !== 'function') return undefined;
  try { return new Worker('/apps/fluid-workspace/public/layout-worker.js', { type: 'module', name: 'fluid-layout' }); }
  catch { return undefined; }
}

function updateScreenSwitcher() {
  const revision = activeRevision();
  const host = $('screen-switcher');
  host.replaceChildren();
  host.hidden = false;
  for (const screen of Object.values(revision.screens)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = screen.title || screen.id;
    button.classList.toggle('active', screen.id === active.screenId);
    button.addEventListener('click', () => render(screen.id));
    host.append(button);
  }
}

function renderInspector() {
  if (!active) return;
  const doc = active.flow.snapshot();
  const revision = activeRevision();
  const screens = Object.values(revision.screens);
  $('inspector-empty').hidden = true;
  $('flow-inspector').hidden = false;
  $('screen-count').textContent = String(screens.length);
  $('revision-count').textContent = String(doc.revisions.length);
  $('screen-list').replaceChildren();
  screens.forEach((screen, index) => {
    const row = document.createElement('button'); row.type = 'button'; row.className = `screen-row${screen.id === active.screenId ? ' active' : ''}`;
    const count = document.createElement('span'); count.className = 'screen-index'; count.textContent = String(index + 1).padStart(2, '0');
    const name = document.createElement('span'); name.className = 'screen-name'; name.textContent = screen.title || screen.id;
    row.append(count, name);
    if (screen.id === active.screenId) { const dot = document.createElement('span'); dot.className = 'active-dot'; row.append(dot); }
    row.addEventListener('click', () => render(screen.id));
    $('screen-list').append(row);
  });

  $('route-list').replaceChildren();
  if (!revision.routes.length) {
    const empty = document.createElement('div'); empty.className = 'route-empty'; empty.textContent = 'No saved local routes'; $('route-list').append(empty);
  } else revision.routes.forEach((route) => {
    const row = document.createElement('div'); row.className = 'route-row';
    const from = document.createElement('span'); from.className = 'route-end'; from.textContent = revision.screens[route.from]?.title || route.from;
    const arrow = document.createElement('span'); arrow.className = 'route-arrow'; arrow.textContent = '→';
    const event = document.createElement('span'); event.className = 'route-event'; event.textContent = route.event;
    const to = document.createElement('span'); to.className = 'route-end'; to.textContent = revision.screens[route.to]?.title || route.to;
    row.append(from, arrow, event, to); $('route-list').append(row);
  });

  $('revision-list').replaceChildren();
  [...doc.revisions].reverse().forEach((revisionItem, reverseIndex) => {
    const row = document.createElement('div'); row.className = 'revision-row';
    const number = document.createElement('span'); number.className = 'revision-index'; number.textContent = `r${String(doc.revisions.length - reverseIndex).padStart(2, '0')}`;
    const copy = document.createElement('span'); copy.className = 'revision-copy';
    const summary = document.createElement('strong'); summary.textContent = revisionItem.summary || 'Flow revision';
    const date = document.createElement('small'); date.textContent = `${revisionItem.id} · ${new Date(revisionItem.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
    copy.append(summary, date); row.append(number, copy);
    if (revisionItem.id !== activeRevisionId()) {
      const restore = document.createElement('button'); restore.className = 'restore-button'; restore.type = 'button'; restore.textContent = 'Restore';
      restore.addEventListener('click', () => restoreRevision(revisionItem.id)); row.append(restore);
    } else {
      const current = document.createElement('span'); current.className = 'local-tag'; current.textContent = 'HEAD'; row.append(current);
    }
    $('revision-list').append(row);
  });

  const migrationSection = $('data-migrations-section');
  const migrationList = $('data-migration-list');
  const migrations = active.dataMigrations || [];
  $('data-migration-count').textContent = String(migrations.length);
  migrationSection.hidden = migrations.length === 0;
  migrationList.replaceChildren();
  for (const migration of migrations) {
    const row = document.createElement('div'); row.className = 'data-migration-row';
    const copy = document.createElement('div'); copy.className = 'data-migration-copy';
    const title = document.createElement('strong'); title.textContent = `Before r${migration.sourceRevisionId}`;
    const details = document.createElement('small'); details.textContent = `${migration.recordCount} records · ${new Date(migration.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
    copy.append(title, details);
    const actions = document.createElement('div'); actions.className = 'data-migration-actions';
    const restoreData = document.createElement('button'); restoreData.type = 'button'; restoreData.className = 'restore-button'; restoreData.textContent = 'Restore data'; restoreData.disabled = !migration.compatible;
    restoreData.title = migration.compatible ? 'Restore the saved records without changing this flow revision.' : 'Restore the matching flow schema first.';
    restoreData.addEventListener('click', () => restoreDataMigration(migration));
    const forgetData = document.createElement('button'); forgetData.type = 'button'; forgetData.className = 'restore-button'; forgetData.textContent = 'Forget'; forgetData.title = 'Delete this recovery snapshot.';
    forgetData.addEventListener('click', () => forgetDataMigration(migration));
    actions.append(restoreData, forgetData); row.append(copy, actions); migrationList.append(row);
  }

  const entities = currentEntities();
  const graph = active.graph.readSnapshot();
  $('contract-info').innerHTML = '';
  const items = [
    ['Data types', String(entities.length)],
    ['Registered actions', String(currentBindings().length)],
    ['Action contract', `v${ACTION_CONTRACT_VERSION} · host-bound`],
    ['Action history', String(graph.actions.length)],
    ['Storage', active.kind === 'applet' ? 'SQLite · pinned' : 'In-memory · session'],
    ['SDK kits', `${GENERAL_APP_KIT.name} + ${BUSINESS_APP_KIT.name}`],
    ['Agent calls', 'Host controlled']
  ];
  for (const [label, value] of items) {
    const left = document.createElement('span'); left.textContent = label;
    const right = document.createElement('strong'); right.textContent = value;
    $('contract-info').append(left, right);
  }
  const receiptEntries = [...active.pendingActionReceipts.entries()];
  $('receipt-section').hidden = receiptEntries.length === 0;
  $('receipt-list').replaceChildren();
  for (const [receiptKey, receipt] of receiptEntries) {
    const row = document.createElement('div'); row.className = 'receipt-row';
    const copy = document.createElement('div'); copy.className = 'receipt-copy';
    const name = document.createElement('strong'); name.textContent = `${receipt.operation} · ${receipt.event}`;
    const status = document.createElement('small'); status.textContent = `${receipt.status} · ${receipt.invocationId}`;
    copy.append(name, status);
    const actions = document.createElement('div'); actions.className = 'receipt-actions';
    const googleWrite = GOOGLE_WRITE_OPERATIONS_UI.has(receipt.operation);
    const check = document.createElement('button'); check.type = 'button'; check.className = 'receipt-check'; check.textContent = googleWrite ? 'Reconcile Google' : 'Check';
    check.addEventListener('click', () => googleWrite
      ? resolvePendingActionReceipt(active, receiptKey, receipt, 'reconcile-google')
      : reconcileActionReceipt(active, receiptKey, receipt, check));
    actions.append(check);
    if (!googleWrite) {
      const done = document.createElement('button'); done.type = 'button'; done.className = 'receipt-check'; done.textContent = 'Done';
      done.title = 'Confirm after checking that the local write exists.';
      done.addEventListener('click', () => resolvePendingActionReceipt(active, receiptKey, receipt, 'confirm-completed'));
      const noWrite = document.createElement('button'); noWrite.type = 'button'; noWrite.className = 'receipt-check'; noWrite.textContent = 'No write';
      noWrite.title = 'Confirm after checking that no local write occurred.';
      noWrite.addEventListener('click', () => resolvePendingActionReceipt(active, receiptKey, receipt, 'confirm-not-applied'));
      actions.append(done, noWrite);
    }
    row.append(copy, actions); $('receipt-list').append(row);
  }
}

function updateTimingLabels() {
  if (!metrics.length) return;
  const latest = metrics.at(-1);
  const state = latest.catalogReuse ? 'reused' : latest.outcome === 'success' ? 'complete' : latest.outcome === 'failed' ? 'failed' : 'discarded';
  $('timing-summary').textContent = `${state} · agent ${fmt(latest.generationMs)} · check ${fmt(latest.validationMs)} · render ${fmt(latest.renderMs)} · total ${fmt(latest.totalMs)}`;
  $('benchmark-strip').hidden = false;
  const providerRequests = metrics.filter((sample) => sample.connector === 'openrouter' && sample.model === latest.model && sample.responseMode === latest.responseMode && sample.attempts.length > 0);
  const gen = percentile(providerRequests.map((sample) => sample.generationMs));
  const firstTokenAttempts = providerRequests.flatMap((sample) => sample.attempts).filter((attempt) => Number.isFinite(attempt.firstTokenMs));
  const firstToken = percentile(firstTokenAttempts.map((attempt) => attempt.firstTokenMs));
  const completedPaints = metrics.filter((sample) => sample.outcome === 'success' && Number.isFinite(sample.renderMs));
  const renderP = percentile(completedPaints.map((sample) => sample.renderMs));
  const total = percentile(metrics.map((sample) => sample.totalMs));
  const validationSamples = metrics.filter((sample) => sample.validationMeasured === true && Number.isFinite(sample.validationMs));
  const validation = percentile(validationSamples.map((sample) => sample.validationMs));
  const successes = metrics.filter((sample) => sample.outcome === 'success').length;
  const failures = metrics.filter((sample) => sample.outcome === 'failed').length;
  const discarded = metrics.length - successes - failures;
  const attempts = providerRequests.reduce((sum, sample) => sum + sample.attempts.length, 0);
  const invalidAttempts = providerRequests.reduce((sum, sample) => sum + sample.attempts.filter((attempt) => attempt.outcome === 'invalid').length, 0);
  const failedAttempts = providerRequests.reduce((sum, sample) => sum + sample.attempts.filter((attempt) => ['provider-error', 'deadline'].includes(attempt.outcome)).length, 0);
  const catalogSamples = metrics.filter((sample) => Number.isFinite(sample.catalogSearchMs));
  const reuseHits = catalogSamples.filter((sample) => sample.catalogReuse).length;
  const cacheHits = catalogSamples.filter((sample) => sample.catalogCacheHit).length;
  const averageCandidates = catalogSamples.length ? catalogSamples.reduce((sum, sample) => sum + (sample.catalogCandidates || 0), 0) / catalogSamples.length : 0;
  const catalogLookup = percentile(catalogSamples.map((sample) => sample.catalogSearchMs));
  $('benchmark-values').textContent = `${metrics.length} requests · ${successes} complete / ${failures} failed / ${discarded} discarded · saved-flow reuse ${reuseHits}/${catalogSamples.length} · cache hits ${cacheHits} · ${averageCandidates.toFixed(1)} candidates/lookup · lookup p50 ${fmt(catalogLookup.p50)} · provider attempts ${attempts} (${invalidAttempts} invalid, ${failedAttempts} errors/deadlines) · validation n=${validationSamples.length} p50 ${fmt(validation.p50)} / p95 ${fmt(validation.p95)} · total p50 ${fmt(total.p50)} / p95 ${fmt(total.p95)} · ${latest.connector === 'openrouter' ? `${latest.model} ${latest.responseMode}` : 'OpenRouter'} n=${providerRequests.length} p50 ${fmt(gen.p50)} / p95 ${fmt(gen.p95)} · first token n=${firstTokenAttempts.length} p50 ${fmt(firstToken.p50)} / p95 ${fmt(firstToken.p95)} · render n=${completedPaints.length} p50 ${fmt(renderP.p50)} / p95 ${fmt(renderP.p95)}`;
  $('generation-diagnostics').textContent = JSON.stringify({ requestId: latest.requestId, phases: latest.phases, attempts: latest.attempts }, null, 2);
  const modelGroups = new Map();
  for (const sample of metrics) {
    if (sample.connector !== 'openrouter' || !sample.attempts.length) continue;
    const key = `${sample.model} · ${sample.responseMode}`;
    if (!modelGroups.has(key)) modelGroups.set(key, []);
    modelGroups.get(key).push(sample);
  }
  const comparisons = [...modelGroups.entries()].slice(-4).map(([label, samples]) => {
    const modelTimes = percentile(samples.map((sample) => sample.generationMs));
    const valid = samples.filter((sample) => sample.attempts.some((attempt) => attempt.outcome === 'accepted')).length;
    return `${label}: n=${samples.length}, valid ${valid}/${samples.length}, provider p50/p95 ${fmt(modelTimes.p50)}/${fmt(modelTimes.p95)}`;
  });
  $('benchmark-models').textContent = comparisons.length
    ? `MODEL COMPARISON · ${comparisons.join(' · ')}${modelGroups.size > 4 ? ` · latest ${comparisons.length} of ${modelGroups.size} model/mode groups` : ''}`
    : 'MODEL COMPARISON · Run OpenRouter models to compare provider latency.';
}

function applyGenerationTimings(sample, timings) {
  if (!timings || typeof timings !== 'object') return;
  if (Number.isFinite(timings.generationMs)) sample.generationMs = timings.generationMs;
  if (Number.isFinite(timings.deadlineMs)) sample.deadlineMs = timings.deadlineMs;
  if (Number.isSafeInteger(timings.promptChars)) sample.promptChars = timings.promptChars;
  if (Number.isSafeInteger(timings.schemaChars)) sample.schemaChars = timings.schemaChars;
  if (typeof timings.responseMode === 'string') sample.responseMode = timings.responseMode;
  if (Number.isFinite(timings.validationMs)) {
    sample.serverValidationMs = timings.validationMs;
    sample.validationMeasured = sample.connector === 'mock' || timings.attempts?.some((attempt) => ['accepted', 'invalid'].includes(attempt?.outcome)) === true;
  }
  if (Array.isArray(timings.attempts)) sample.attempts = timings.attempts.filter((attempt) => attempt && typeof attempt === 'object').map((attempt) => ({
    number: Number.isSafeInteger(attempt.number) ? attempt.number : 0,
    durationMs: Number.isFinite(attempt.durationMs) ? attempt.durationMs : 0,
    ...(Number.isFinite(attempt.firstTokenMs) ? { firstTokenMs: attempt.firstTokenMs } : {}),
    ...(Number.isSafeInteger(attempt.promptChars) ? { promptChars: attempt.promptChars } : {}),
    diagnostics: { code: attempt.code, outputMode: attempt.outputMode, resolvedModel: attempt.resolvedModel, provider: attempt.provider, generationId: attempt.generationId, finishReason: attempt.finishReason, usage: attempt.usage, issues: attempt.issues, issueDetails: attempt.issueDetails },
    outcome: typeof attempt.outcome === 'string' ? attempt.outcome : 'unknown'
  }));
  sample.validationMs = sample.serverValidationMs + sample.clientValidationMs;
}

function recordGenerationSample(sample) {
  const immutable = Object.freeze({
    ...sample,
    attempts: Object.freeze(sample.attempts.map((attempt) => Object.freeze({ ...attempt })))
  });
  metrics.push(immutable);
  window.dispatchEvent(new CustomEvent('fluid:generation-sample', { detail: immutable }));
  if (metrics.length > MAX_METRICS) metrics.shift();
  updateTimingLabels();
}

async function tryReuseSavedFlow(prompt, sample, expectedTransition, operation) {
  const searchStart = performance.now();
  let catalog;
  try { catalog = await api(`/api/catalog/search?query=${encodeURIComponent(prompt)}`, { signal: operation.signal }); }
  catch (error) {
    sample.catalogSearchMs = performance.now() - searchStart;
    console.warn('Saved-flow lookup failed; continuing with agent generation:', error);
    return { used: false };
  }
  operation.signal.throwIfAborted();
  sample.catalogSearchMs = performance.now() - searchStart;
  sample.catalogCacheHit = catalog.cacheHit === true;
  sample.catalogCandidates = Array.isArray(catalog.candidates) ? catalog.candidates.length : 0;
  const candidate = catalog.recommended;
  if (!candidate || !candidate.confident || !candidate.compatible || expectedTransition !== activeTransitionSequence || active !== null) return { used: false };

  const decision = { kind: 'select', flowId: candidate.flowId, revisionId: candidate.revisionId, screenId: candidate.screenId };
  const validationStart = performance.now();
  const checked = await validateAgentFlowDecision(decision, catalog.candidates);
  sample.clientValidationMs += performance.now() - validationStart;
  sample.validationMs = sample.serverValidationMs + sample.clientValidationMs;
  sample.validationMeasured = true;
  if (!checked.valid) {
    console.warn('Saved-flow lookup returned an invalid selection:', checked.issues);
    return { used: false };
  }

  let selected;
  try { selected = await api('/api/catalog/select', { method: 'POST', signal: operation.signal, body: { decision: checked.decision } }); }
  catch (error) {
    console.warn('The saved-flow selection changed or is no longer authorized; continuing with agent generation:', error);
    return { used: false };
  }
  if (expectedTransition !== activeTransitionSequence || active !== null) return { used: false, discarded: true };
  await refreshGoogleConnector();
  if (expectedTransition !== activeTransitionSequence || active !== null) return { used: false, discarded: true };
  operation.signal.throwIfAborted();
  operation.advance('activating');
  $('cancel-generation').hidden = true;
  const transition = ++activeTransitionSequence;
  const activated = await activateState(selected.state, 'applet', checked.decision.flowId, transition, checked.decision.screenId);
  if (!activated || active?.id !== checked.decision.flowId) return { used: false, discarded: transition !== activeTransitionSequence };
  const target = active;
  const revisionId = target.flow.currentRevision().id;
  const renderResult = await target.activationRenderPromise;
  if (renderResult?.error) throw renderResult.error;
  if (active !== target || target.flow.currentRevision().id !== revisionId) return { used: false, discarded: true };
  if (!Number.isFinite(renderResult?.durationMs)) throw new Error('The saved interface opened, but its render did not complete.');

  sample.useful = target.activationDataReady !== false;
  sample.catalogReuse = true;
  sample.reusedFlowId = checked.decision.flowId;
  sample.responseMode = 'reuse';
  sample.renderMs = renderResult.durationMs;
  sample.firstUsefulMs = target.activationDataReady !== false ? renderResult.completedAt - sample.startedAt : null;
  const startsNewTask = !target.task || ['completed', 'expired', 'forgotten'].includes(target.task.status);
  await saveTaskCheckpoint(target, prompt, startsNewTask);
  sample.outcome = 'success';
  if (active === target) setStatus(`Reused ${target.name} from your saved interfaces. Current records and connector permissions were refreshed.`);
  return { used: true };
}

function percentile(values) {
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!sorted.length) return { p50: null, p95: null };
  return { p50: sorted[Math.floor((sorted.length - 1) * .5)], p95: sorted[Math.ceil((sorted.length - 1) * .95)] };
}
function fmt(value) { return Number.isFinite(value) ? `${Math.max(0, value).toFixed(0)} ms` : '—'; }

function recordSkippedGenerationAttempt(connector = $('connector').value) {
  recordGenerationSample({
    startedAt: performance.now(), requestId: randomId('request'), connector,
    model: connector === 'openrouter' ? $('model').value.trim() : '',
    responseMode: active ? 'patch' : 'full', outcome: 'discarded', generationMs: 0,
    serverValidationMs: 0, clientValidationMs: 0, validationMs: 0,
    validationMeasured: false, renderMs: null, totalMs: 0, attempts: [], skippedReason: 'another-generation-is-in-flight'
  });
}

function prepareActive(state, kind, id, graph = null) {
  const capabilities = validateState(state);
  const flow = new FlowRuntime(state.document, {
    validation: { actions: capabilities, requireRegisteredActions: true },
    canExtend: () => true
  });
  return { kind, id, name: state.name, summary: state.summary, flow, capabilities,
    bindingsByRevision: structuredClone(state.bindingsByRevision), entitiesByRevision: structuredClone(state.entitiesByRevision), themesByRevision: structuredClone(state.themesByRevision || {}),
    graph, ui: null, screenId: Object.keys(flow.currentRevision().screens)[0], viewModel: {}, viewModelVersion: 0, task: null, dataMigrations: [],
    pendingActionReceipts: pendingReceiptMap(kind, id) };
}

function pendingReceiptMap(kind, id) {
  const key = `${kind}:${id}`;
  if (!pendingActionReceiptsByOwner.has(key)) pendingActionReceiptsByOwner.set(key, new Map());
  return pendingActionReceiptsByOwner.get(key);
}

function actionReceiptKey(revisionId, eventName, screenId = '', componentId = '') { return `${revisionId}:${screenId}:${componentId}:${eventName}`; }

function makeInterfaceRuntime(owner = active) {
  if (!owner) return;
  owner.ui?.dispose();
  owner.ui = new InterfaceRuntime({
    flow: owner.flow,
    appTheme: owner.themesByRevision?.[owner.flow.currentRevision().id] || 'midnight',
    layoutWorker,
    kits: [GENERAL_APP_KIT, BUSINESS_APP_KIT],
    actionCapabilities: owner.capabilities,
    graph: owner.graph,
    requireRegisteredActions: true,
    allowAgentExtensions: true,
    shouldRouteActionLocally: (event) => {
      if (active !== owner) return false;
      const bindings = owner.bindingsByRevision[event.revisionId || owner.flow.currentRevision().id] || [];
      const binding = bindings.find((candidate) => candidate.event === event.name);
      return !binding || binding.operation === 'none';
    },
    canApplyPatch: () => true,
    onEvent: (event) => handleInterfaceEvent(event, owner),
    onIntentNeeded: (event) => handleIntentNeeded(event, owner),
    onScreenChange: (screenId) => {
      owner.screenId = screenId;
      checkpointTaskLocation(owner, screenId, owner.flow.currentRevision().id);
      if (active === owner) {
        renderInspector();
        void render(screenId);
      }
    },
    onGraphError: (error) => { if (active === owner) notify(`Flow history could not be saved: ${error.message}`, true); },
    onPolicyViolation: (message) => { if (active === owner) notify(message, true); }
  });
}

async function activateState(state, kind, id, transition = ++activeTransitionSequence, preferredScreenId = null) {
  const candidate = prepareActive(state, kind, id);
  const graphAdapter = kind === 'applet' ? new RemoteGraphStorageAdapter(id) : sessionGraphAdapter(id);
  candidate.graph = await FlowGraphRuntime.open(graphAdapter, candidate.capabilities);
  await candidate.graph.purgeExpiredOutputs();
  try {
    const { receipts = [] } = await api(`${ownerPath(candidate)}/receipts`);
    for (const receipt of receipts) candidate.pendingActionReceipts.set(actionReceiptKey(receipt.revisionId, receipt.event, receipt.screenId, receipt.componentId), receipt);
  } catch (error) { console.warn('Pending action receipts could not be loaded:', error); }
  try {
    const query = new URLSearchParams({ ownerKind: kind, ownerId: id });
    const { tasks = [] } = await api(`/api/tasks?${query}`);
    candidate.task = tasks[0] || null;
  } catch (error) { console.warn('Task context could not be loaded:', error); }
  if (transition !== activeTransitionSequence) return false;
  const previous = active;
  active?.ui?.dispose();
  active = candidate;
  updateTaskIndicator();
  window.clearInterval(outputExpiryTimer);
  outputExpiryTimer = window.setInterval(async () => {
    if (!active?.graph) return;
    try { if (await active.graph.purgeExpiredOutputs()) renderInspector(); }
    catch (error) { notify(`Expired flow outputs could not be removed: ${error.message}`, true); }
  }, 30_000);
  const route = candidate.graph.readSnapshot().activeFlow;
  const revision = candidate.flow.currentRevision();
  if (preferredScreenId && revision.screens[preferredScreenId]) candidate.screenId = preferredScreenId;
  else if (route?.flowId === candidate.flow.snapshot().id && revision.screens[route.screenId]) candidate.screenId = route.screenId;
  makeInterfaceRuntime();
  document.body.classList.add('has-flow');
  $('active-title').textContent = active.name;
  $('active-summary').textContent = active.summary;
  $('stage-badge').hidden = false;
  $('stage-badge-text').textContent = kind === 'applet' ? 'PINNED APPLET · SAVED TO SQLITE' : 'TEMPORARY SESSION · MEMORY ONLY';
  $('pin-button').disabled = kind === 'applet';
  $('pin-button').innerHTML = kind === 'applet' ? '★ <span>Pinned</span>' : '☆ <span>Pin</span>';
  canvas.hidden = false;
  $('stage-empty').hidden = true;
  const endpoint = kind === 'applet' ? `/api/applets/${encodeURIComponent(id)}` : `/api/sessions/${encodeURIComponent(id)}`;
  candidate.viewModel = pendingViewModel(candidate, 'loading');
  candidate.viewModelVersion++;
  const loadingRender = render(candidate.screenId);
  const dataRequest = api(`${endpoint}/data?revisionId=${encodeURIComponent(revision.id)}`).then(
    (data) => ({ data }),
    (error) => ({ error })
  );
  await loadingRender;
  if (transition !== activeTransitionSequence || active !== candidate) return false;
  const dataResult = await dataRequest;
  if (transition !== activeTransitionSequence || active !== candidate) return false;
  const dataLoadError = dataResult.error || null;
  candidate.activationDataReady = !dataLoadError;
  if (dataLoadError) {
    candidate.viewModel = pendingViewModel(candidate, 'error', 'Could not load records. Reopen this interface to retry.');
    notify('The interface is active, but its records could not be loaded.', true);
  } else candidate.viewModel = dataResult.data.viewModel || {};
  candidate.viewModelVersion++;
  await refreshDataMigrations(candidate, false);
  candidate.activationRenderPromise = render(candidate.screenId);
  checkpointTaskLocation(candidate, candidate.screenId, revision.id);
  await refreshApplets();
  if (transition !== activeTransitionSequence || active !== candidate) return false;
  const status = kind === 'applet' ? 'Saved flow active. Known routes stay local; use the command bar to evolve it.' : 'Temporary flow active. Pin it if you want it to persist and return to the library.';
  setStatus(dataLoadError ? `${status} Records are unavailable; reopen this interface to retry.` : status);
  if (previous?.kind === 'session' && previous.id !== id) discardTemporarySession(previous);
  return true;
}

async function refreshApplets() {
  const data = await api('/api/applets');
  const list = $('applet-list'); list.replaceChildren();
  if (!data.applets.length) {
    const empty = document.createElement('div'); empty.className = 'empty-library'; empty.textContent = 'Useful interfaces you pin will live here.'; list.append(empty); return;
  }
  for (const applet of data.applets) {
    const button = document.createElement('button'); button.type = 'button'; button.className = `applet-item${active?.kind === 'applet' && active.id === applet.id ? ' active' : ''}`;
    const name = document.createElement('strong'); name.textContent = applet.name;
    const summary = document.createElement('small'); summary.textContent = applet.summary;
    button.append(name, summary); button.addEventListener('click', () => loadApplet(applet.id)); list.append(button);
  }
}

async function loadApplet(id) {
  const transition = ++activeTransitionSequence;
  try {
    setStatus('Opening pinned interface…', true);
    const { applet } = await api(`/api/applets/${encodeURIComponent(id)}`);
    if (transition !== activeTransitionSequence) return;
    const activated = await activateState(applet, 'applet', id, transition);
    if (activated) notify(`Reopened ${applet.name}.`);
  } catch (error) { if (transition === activeTransitionSequence) { setStatus(error.message); notify(error.message, true); } }
}

function resetWorkspace() {
  generationOperation?.cancel();
  const previous = active;
  activeTransitionSequence++;
  active?.ui?.dispose();
  window.clearInterval(outputExpiryTimer);
  outputExpiryTimer = 0;
  active = null;
  if (previous?.kind === 'applet' && previous.task?.status === 'active') void api(`/api/tasks/${encodeURIComponent(previous.task.id)}`, { method: 'PATCH', body: { status: 'paused', expectedVersion: previous.task.version } }).catch(() => {});
  discardTemporarySession(previous);
  canvas.hidden = true;
  $('stage-empty').hidden = false;
  $('flow-inspector').hidden = true;
  $('inspector-empty').hidden = false;
  $('stage-badge').hidden = true;
  $('screen-switcher').hidden = true;
  $('pin-button').disabled = true;
  $('pin-button').innerHTML = '☆ <span>Pin</span>';
  $('active-title').textContent = 'Fluid workspace';
  $('active-summary').textContent = 'Ask for an interface around the work you need to do.';
  $('task-indicator').textContent = 'Natural language in; a usable flow out.';
  $('timing-summary').textContent = '';
  setStatus('Describe a task. The host validates the flow before rendering it.');
  void refreshApplets();
}

function currentDataForAgent(owner) {
  const revision = owner.flow.currentRevision();
  return {
    flowId: owner.id,
    ownerKind: owner.kind,
    ownerId: owner.id,
    taskId: owner.task?.status === 'active' ? owner.task.id : null,
    baseRevisionId: revision.id,
    theme: owner.themesByRevision?.[revision.id] || 'midnight',
    name: owner.name,
    summary: owner.summary,
    screens: Object.values(revision.screens),
    routes: structuredClone(revision.routes),
    entities: structuredClone(owner.entitiesByRevision[revision.id] || []),
    actionBindings: structuredClone(owner.bindingsByRevision[revision.id] || []),
    activeScreenId: owner.screenId,
    providerCapabilities: googleConnectorStatus.capabilities
  };
}

function updateTaskIndicator() {
  if (!active?.task || active.task.status === 'forgotten' || active.task.status === 'expired') {
    $('task-indicator').textContent = selectedMemoryIds.size ? `${selectedMemoryIds.size} saved item${selectedMemoryIds.size === 1 ? '' : 's'} selected for the next request.` : 'Natural language in; a usable flow out.';
    return;
  }
  const goal = active.task.goal || 'Task goal was forgotten';
  const suffix = selectedMemoryIds.size ? ` · ${selectedMemoryIds.size} memory item${selectedMemoryIds.size === 1 ? '' : 's'} selected` : '';
  $('task-indicator').textContent = `${active.task.status} · ${goal.slice(0, 100)}${suffix}`;
}

async function saveTaskCheckpoint(owner, prompt, initialGoal = false) {
  const releaseOperation = await acquireOwnerOperation(owner);
  try {
    if (active !== owner || owner.discarded) return;
    const revision = owner.flow.currentRevision();
    const body = {
      ownerKind: owner.kind, ownerId: owner.id, flowId: owner.flow.snapshot().id,
      revisionId: revision.id, screenId: owner.screenId,
      ...(owner.task ? { expectedVersion: owner.task.version } : {}),
      ...(initialGoal ? { goal: prompt.trim().slice(0, 1_000) } : {}), nextStep: initialGoal ? null : prompt.trim().slice(0, 1_000)
    };
    const { task } = await api('/api/tasks/checkpoint', { method: 'POST', body });
    owner.task = task;
    if (active === owner) updateTaskIndicator();
  } catch (error) {
    console.warn('The interface is ready, but its task context could not be saved:', error);
    if (active === owner) notify('The interface is ready, but its task context could not be saved.', true);
  } finally { releaseOperation(); }
}

function checkpointTaskLocation(owner, screenId, revisionId) {
  if (!owner?.task || owner.task.status !== 'active' || !screenId || !revisionId || (owner.task.screenId === screenId && owner.task.revisionId === revisionId)) return;
  const previous = owner.taskLocationTail || Promise.resolve();
  owner.taskLocationTail = previous.catch(() => {}).then(async () => {
    if (active !== owner || owner.discarded || owner.task?.status !== 'active') return;
    if (owner.flow.currentRevision().id !== revisionId || !owner.flow.currentRevision().screens[screenId]) return;
    const releaseOperation = await acquireOwnerOperation(owner);
    try {
      if (active !== owner || owner.discarded || owner.task?.status !== 'active') return;
      const currentRevision = owner.flow.currentRevision();
      if (currentRevision.id !== revisionId || !currentRevision.screens[screenId]) return;
      if (owner.task.screenId === screenId && owner.task.revisionId === revisionId) return;
      const { task } = await api(`/api/tasks/${encodeURIComponent(owner.task.id)}`, {
        method: 'PATCH', body: { expectedVersion: owner.task.version, revisionId, screenId }
      });
      owner.task = task;
      if (active === owner) updateTaskIndicator();
    } catch (error) {
      if (active === owner) console.warn('The task checkpoint screen could not be refreshed:', error);
    } finally { releaseOperation(); }
  }).catch((error) => console.warn('The task checkpoint screen could not be refreshed:', error));
}

async function generateOrRefine(prompt, reason = '', memoryIds = []) {
  if (!prompt.trim()) return;
  if (connectorCallInFlight) { recordSkippedGenerationAttempt(); return; }
  connectorCallInFlight = true;
  const totalStart = performance.now();
  const connector = $('connector').value;
  const sample = {
    startedAt: totalStart, requestId: randomId('request'), connector, model: connector === 'openrouter' ? $('model').value.trim() : '', responseMode: active ? 'patch' : 'full', outcome: 'pending', generationMs: 0,
    serverValidationMs: 0, clientValidationMs: 0, validationMs: 0, catalogCandidates: 0, catalogCacheHit: false, catalogReuse: false,
    renderMs: null, totalMs: 0, attempts: []
  };
  if (connector === 'openrouter' && !apiKeyInMemory) apiKeyInMemory = $('api-key').value.trim();
  const submittedPrompt = prompt.slice(0, 4000);
  const origin = active;
  const originRevisionId = origin?.flow.currentRevision().id || null;
  const originTransition = activeTransitionSequence;
  const operation = new GenerationOperation(sample.requestId, originRevisionId);
  generationOperation = operation;
  $('cancel-generation').hidden = false;
  try {
    if (!origin) {
      setStatus('Searching saved interfaces before asking the agent…', true);
      const reuse = await tryReuseSavedFlow(submittedPrompt, sample, originTransition, operation);
      if (reuse.discarded) { sample.outcome = 'discarded'; return; }
      if (reuse.used) { operation.advance('ready'); return; }
    }
    if (activeTransitionSequence !== originTransition || active !== origin) { sample.outcome = 'discarded'; return; }
    if (connector === 'openrouter' && !apiKeyInMemory) {
      sample.outcome = 'failed';
      setStatus('Enter your OpenRouter key; it remains in memory for this tab only.'); notify('OpenRouter needs an API key.', true); $('api-key').focus();
      return;
    }
    operation.signal.throwIfAborted();
    operation.advance('generating');
    setStatus('Planning your task and compiling its interface…', true);
    if (origin?.task?.status === 'paused') {
      const { task } = await api(`/api/tasks/${encodeURIComponent(origin.task.id)}`, { method: 'PATCH', body: {
        status: 'active', expectedVersion: origin.task.version,
        revisionId: origin.flow.currentRevision().id, screenId: origin.screenId
      } });
      origin.task = task;
      if (active === origin) updateTaskIndicator();
    }
    const response = await api('/api/agent/propose', {
      method: 'POST', signal: operation.signal,
      body: { generationFormat: $('generation-format').value, requestId: sample.requestId, prompt: submittedPrompt, reason, memoryIds, current: origin ? currentDataForAgent(origin) : null, connector, apiKey: connector === 'openrouter' ? apiKeyInMemory : undefined, model: $('model').value.trim() }
    });
    operation.signal.throwIfAborted();
    operation.advance('validating');
    applyGenerationTimings(sample, response.timings);
    if (activeTransitionSequence !== originTransition || active !== origin || (origin && origin.flow.currentRevision().id !== originRevisionId)) {
      if (active === origin) setStatus('The generated proposal was discarded because this flow changed while it was being generated. Please submit it again.');
      sample.outcome = 'discarded';
      return;
    }
    const validationStart = performance.now();
    const checked = validateAppletProposal(response.proposal);
    sample.clientValidationMs = performance.now() - validationStart;
    sample.validationMs = sample.serverValidationMs + sample.clientValidationMs;
    sample.validationMeasured = true;
    if (!checked.valid) throw new Error(`Rejected before rendering: ${checked.issues.join(' ')}`);
    operation.signal.throwIfAborted();
    operation.advance('activating');
    $('cancel-generation').hidden = true;
    const applied = origin
      ? await applyProposal(checked.proposal, { owner: origin, expectedRevisionId: originRevisionId })
      : await createSession(checked.proposal, { expectedActive: null });
    const target = applied?.target;
    if (!target || active !== target) { sample.outcome = 'discarded'; return; }
    const renderedRevisionId = target.flow.currentRevision().id;
    const renderResult = await applied.renderPromise;
    if (renderResult?.error) throw renderResult.error;
    if (active !== target || target.flow.currentRevision().id !== renderedRevisionId) {
      if (active === target) setStatus('The flow changed before its render measurement completed; the interface is active, but that timing sample was discarded.');
      sample.outcome = 'discarded';
      return;
    }
    if (!Number.isFinite(renderResult?.durationMs)) throw new Error('The screen render did not complete. The flow is saved; retry to redraw it.');
    sample.renderMs = renderResult.durationMs;
    sample.firstUsefulMs = target.activationDataReady !== false ? renderResult.completedAt - totalStart : null;
    const startsNewTask = !origin || !origin.task || ['completed', 'expired', 'forgotten'].includes(origin.task.status);
    await saveTaskCheckpoint(target, prompt, startsNewTask);
    sample.outcome = 'success';
    sample.useful = target.activationDataReady !== false;
    operation.advance('ready');
    const revisions = target.flow.snapshot().revisions.length;
    if (active === target) setStatus(`${target.name} is ready. ${revisions} immutable revision${revisions === 1 ? '' : 's'} available.`);
  } catch (error) {
    applyGenerationTimings(sample, error?.payload?.timings);
    sample.outcome = operation.signal.aborted ? 'cancelled' : 'failed';
    if (!operation.signal.aborted) operation.advance('failed');
    if (active === origin && activeTransitionSequence === originTransition) {
      const message = operation.signal.aborted ? 'Generation cancelled. Your current interface is unchanged.' : error instanceof Error ? error.message : String(error);
      setStatus(message);
      if (!operation.signal.aborted) notify(message, true);
    }
  } finally {
    $('cancel-generation').hidden = true;
    sample.phases = operation.phases;
    if (generationOperation === operation) generationOperation = null;
    if (sample.outcome === 'pending') sample.outcome = 'discarded';
    sample.totalMs = performance.now() - totalStart;
    recordGenerationSample(sample);
    connectorCallInFlight = false;
  }
}

async function createSession(proposal, { expectedActive = active } = {}) {
  if (active !== expectedActive) return null;
  const transition = ++activeTransitionSequence;
  const id = randomId('session');
  const draft = structuredClone(proposal);
  draft.document.id = id;
  proposalToState(draft);
  let response;
  try { response = await api('/api/sessions', { method: 'POST', body: { id, proposal: draft } }); }
  catch (error) {
    if (transition === activeTransitionSequence && active === expectedActive) { setStatus(error instanceof Error ? error.message : String(error)); notify(error instanceof Error ? error.message : String(error), true); }
    throw error;
  }
  if (transition !== activeTransitionSequence || active !== expectedActive) {
    await api(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    return null;
  }
  let activated;
  try { activated = await activateState(response.state, 'session', id, transition); }
  catch (error) {
    sessionGraphAdapters.delete(id);
    await api(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    if (transition === activeTransitionSequence && active?.id === id) {
      resetWorkspace();
      setStatus(error instanceof Error ? error.message : String(error));
      notify(error instanceof Error ? error.message : String(error), true);
    } else if (transition === activeTransitionSequence && active === expectedActive) {
      setStatus(error instanceof Error ? error.message : String(error));
      notify(error instanceof Error ? error.message : String(error), true);
    }
    throw error;
  }
  if (!activated || active?.id !== id) {
    sessionGraphAdapters.delete(id);
    await api(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    return null;
  }
  return { target: active, renderPromise: active.activationRenderPromise };
}

function hasDestructiveSchemaChange(before, after) {
  const next = new Map(after.map((entity) => [entity.name, entity]));
  return before.some((entity) => {
    const updated = next.get(entity.name);
    return !updated || entity.fields.some((field) => !updated.fields.some((candidate) => candidate.name === field.name && candidate.type === field.type));
  });
}

async function applyProposal(proposal, { confirmDestructive = false, owner = active, expectedRevisionId } = {}) {
  if (!owner || active !== owner) return null;
  const releaseOperation = await acquireOwnerOperation(owner);
  if (active !== owner) { releaseOperation(); return null; }
  try {
  const startedRevisionId = owner.flow.currentRevision().id;
  if (expectedRevisionId && expectedRevisionId !== startedRevisionId) throw new Error('This flow changed while the proposal was being generated. Submit the request again.');
  const checked = validateAppletProposal(proposal);
  if (!checked.valid) throw new Error(`Proposal rejected: ${checked.issues.join(' ')}`);
  const before = stateSnapshot(owner);
  const oldRevision = owner.flow.currentRevision();
  const proposed = checked.proposal.document.revisions.find((revision) => revision.id === checked.proposal.document.branches[checked.proposal.document.defaultBranch]);
  if (!proposed) throw new Error('Proposal has no active flow revision.');
  const oldEntities = owner.entitiesByRevision[oldRevision.id] || [];
  if (hasDestructiveSchemaChange(oldEntities, checked.proposal.entities) && !confirmDestructive) {
    const confirmed = window.confirm('This schema change removes or changes fields. The host will save a bounded recovery snapshot before updating records; restoring that data is a separate action in Data Recovery. Continue?');
    if (!confirmed) throw new Error('Schema change cancelled. The current interface remains active.');
    confirmDestructive = true;
  }
  for (const binding of checked.proposal.actionBindings) owner.capabilities.register(binding.event);
  const proposedIds = new Set(Object.keys(proposed.screens));
  const patch = {
    summary: checked.proposal.summary,
    upsertScreens: Object.values(proposed.screens),
    removeScreens: Object.keys(oldRevision.screens).filter((id) => !proposedIds.has(id)),
    routes: structuredClone(proposed.routes)
  };
  const revision = owner.flow.applyPatch(patch);
  owner.bindingsByRevision[revision.id] = structuredClone(checked.proposal.actionBindings);
  owner.entitiesByRevision[revision.id] = structuredClone(checked.proposal.entities);
  owner.themesByRevision[revision.id] = checked.proposal.theme || 'midnight';
  owner.name = checked.proposal.name;
  owner.summary = checked.proposal.summary;
  if (!revision.screens[owner.screenId]) owner.screenId = Object.keys(revision.screens)[0];
  let persisted = false;
  try {
    await persistActive(confirmDestructive, owner);
    persisted = true;
    await refreshDataMigrations(owner, false);
    if (active !== owner) return { target: owner, renderPromise: null };
    const path = owner.kind === 'applet' ? `/api/applets/${encodeURIComponent(owner.id)}` : `/api/sessions/${encodeURIComponent(owner.id)}`;
    const data = await api(`${path}/data?revisionId=${encodeURIComponent(revision.id)}`);
    if (active !== owner) return { target: owner, renderPromise: null };
    owner.viewModel = data.viewModel || {};
    owner.viewModelVersion++;
    makeInterfaceRuntime();
    const renderPromise = render(owner.screenId);
    $('active-title').textContent = owner.name;
    $('active-summary').textContent = owner.summary;
    return { target: owner, renderPromise };
  } catch (error) {
    if (persisted) {
      if (active === owner) { makeInterfaceRuntime(); render(owner.screenId); }
      throw error;
    }
    owner.flow = new FlowRuntime(before.document, { validation: { actions: owner.capabilities, requireRegisteredActions: true }, canExtend: () => true });
    owner.bindingsByRevision = before.bindingsByRevision;
    owner.entitiesByRevision = before.entitiesByRevision; owner.themesByRevision = before.themesByRevision;
    owner.name = before.name; owner.summary = before.summary;
    if (active === owner) { makeInterfaceRuntime(); render(owner.screenId); }
    throw error;
  }
  } finally { releaseOperation(); }
}

async function persistActive(confirmDestructive = false, owner = active) {
  if (!owner) return;
  const state = stateSnapshot(owner);
  if (owner.kind === 'applet') {
    await api(`/api/applets/${encodeURIComponent(owner.id)}`, { method: 'PUT', body: { state, confirmDestructive } });
  } else {
    await api(`/api/sessions/${encodeURIComponent(owner.id)}`, { method: 'PUT', body: { state, confirmDestructive } });
  }
}

async function refreshDataMigrations(owner = active, redraw = true) {
  if (!owner) return;
  try {
    const { migrations = [] } = await api(`${ownerPath(owner)}/data-migrations`);
    owner.dataMigrations = migrations;
    if (redraw && active === owner) renderInspector();
  } catch (error) { console.warn('Data recovery history could not be loaded:', error); }
}

async function restoreDataMigration(migration) {
  const owner = active;
  if (!owner || !migration.compatible) return;
  const confirmed = window.confirm(`Restore the ${migration.recordCount} local records saved before this schema change? This replaces the current record set and increments record versions. It does not change the interface revision.`);
  if (!confirmed) return;
  const releaseOperation = await acquireOwnerOperation(owner);
  if (active !== owner) { releaseOperation(); return; }
  try {
    await api(`${ownerPath(owner)}/data-migrations/${encodeURIComponent(migration.id)}/restore`, {
      method: 'POST', body: { confirm: true, expectedSchemaHash: migration.sourceSchemaHash }
    });
    if (active !== owner) return;
    const revisionId = owner.flow.currentRevision().id;
    const { viewModel = {} } = await api(`${ownerPath(owner)}/data?revisionId=${encodeURIComponent(revisionId)}`);
    if (active !== owner) return;
    owner.viewModel = viewModel; owner.viewModelVersion++;
    await refreshDataMigrations(owner, false);
    render(owner.screenId);
    notify(`Restored ${migration.recordCount} records. The current UI revision was left unchanged.`);
  } catch (error) { if (active === owner) notify(error instanceof Error ? error.message : String(error), true); }
  finally { releaseOperation(); }
}

async function forgetDataMigration(migration) {
  const owner = active;
  if (!owner || !window.confirm('Permanently delete this data recovery snapshot? This does not change current records.')) return;
  const releaseOperation = await acquireOwnerOperation(owner);
  if (active !== owner) { releaseOperation(); return; }
  try {
    await api(`${ownerPath(owner)}/data-migrations/${encodeURIComponent(migration.id)}`, { method: 'DELETE' });
    owner.dataMigrations = (owner.dataMigrations || []).filter((item) => item.id !== migration.id);
    if (active === owner) renderInspector();
  } catch (error) { if (active === owner) notify(error instanceof Error ? error.message : String(error), true); }
  finally { releaseOperation(); }
}

async function restoreRevision(revisionId) {
  const owner = active;
  if (!owner) return;
  const releaseOperation = await acquireOwnerOperation(owner);
  if (active !== owner) { releaseOperation(); return; }
  try {
  const sourceBindings = owner.bindingsByRevision[revisionId];
  const sourceEntities = owner.entitiesByRevision[revisionId];
  if (!sourceBindings || !sourceEntities) { notify('This revision does not have a compatible host contract.', true); return; }
  const currentEntitiesForOwner = owner.entitiesByRevision[owner.flow.currentRevision().id] || [];
  if (hasDestructiveSchemaChange(currentEntitiesForOwner, sourceEntities) && !window.confirm('Restoring this UI revision changes the active data schema. The host will preserve a recovery snapshot; record data will not be restored unless you choose it separately in Data Recovery. Continue?')) return;
  const before = stateSnapshot(owner);
  let persisted = false;
  try {
    const revision = owner.flow.restore(revisionId, undefined, `Restored ${revisionId}`);
    owner.bindingsByRevision[revision.id] = structuredClone(sourceBindings);
    owner.entitiesByRevision[revision.id] = structuredClone(sourceEntities);
    owner.themesByRevision[revision.id] = owner.themesByRevision[revisionId] || 'midnight';
    if (!revision.screens[owner.screenId]) owner.screenId = Object.keys(revision.screens)[0];
    await persistActive(true, owner);
    persisted = true;
    await refreshDataMigrations(owner, false);
    if (active !== owner) return;
    const endpoint = owner.kind === 'applet' ? `/api/applets/${encodeURIComponent(owner.id)}` : `/api/sessions/${encodeURIComponent(owner.id)}`;
    const data = await api(`${endpoint}/data?revisionId=${encodeURIComponent(revision.id)}`);
    if (active !== owner) return;
    owner.viewModel = data.viewModel || {}; owner.viewModelVersion++;
    makeInterfaceRuntime(); render(owner.screenId);
    notify(`Restored as a new revision from ${revisionId}.`);
  } catch (error) {
    if (persisted) {
      if (active === owner) { makeInterfaceRuntime(); render(owner.screenId); notify(`Revision restored, but its data refresh failed: ${error instanceof Error ? error.message : String(error)}`, true); }
      return;
    }
    owner.flow = new FlowRuntime(before.document, { validation: { actions: owner.capabilities, requireRegisteredActions: true }, canExtend: () => true });
    owner.bindingsByRevision = before.bindingsByRevision; owner.entitiesByRevision = before.entitiesByRevision; owner.themesByRevision = before.themesByRevision;
    owner.name = before.name; owner.summary = before.summary;
    if (active === owner) { makeInterfaceRuntime(); render(owner.screenId); notify(error instanceof Error ? error.message : String(error), true); }
  }
  } finally { releaseOperation(); }
}

async function pinActive() {
  if (!active || active.kind !== 'session') return;
  const owner = active;
  setStatus(hasOwnerOperations(owner) ? 'Waiting for the current action to finish before pinning…' : 'Pinning this interface…', true);
  const releaseOperation = await acquireOwnerOperation(owner);
  if (active !== owner || owner.kind !== 'session') { releaseOperation(); return; }
  try {
    await owner.ui.flushGraphUpdates();
    const graphSnapshot = owner.graph.readSnapshot();
    const data = await api(`/api/sessions/${encodeURIComponent(owner.id)}/pin`, { method: 'POST', body: { graphSnapshot } });
    pendingActionReceiptsByOwner.delete(`session:${owner.id}`);
    pendingActionReceiptsByOwner.set(`applet:${owner.id}`, owner.pendingActionReceipts);
    if (active !== owner) { sessionGraphAdapters.delete(owner.id); await refreshApplets(); return; }
    const capabilities = owner.capabilities;
    owner.kind = 'applet';
    const remoteGraph = await FlowGraphRuntime.open(new RemoteGraphStorageAdapter(owner.id), capabilities);
    if (active !== owner) { sessionGraphAdapters.delete(owner.id); await refreshApplets(); return; }
    owner.graph = remoteGraph;
    sessionGraphAdapters.delete(owner.id);
    await refreshDataMigrations(owner, false);
    try {
      const query = new URLSearchParams({ ownerKind: 'applet', ownerId: owner.id });
      const { tasks = [] } = await api(`/api/tasks?${query}`);
      owner.task = tasks.find((task) => task.id === owner.task?.id) || null;
    } catch (error) { console.warn('Pinned task context could not be reloaded:', error); }
    if (active !== owner) { await refreshApplets(); return; }
    makeInterfaceRuntime();
    updateTaskIndicator();
    $('stage-badge-text').textContent = 'PINNED APPLET · SAVED TO SQLITE';
    $('pin-button').disabled = true; $('pin-button').innerHTML = '★ <span>Pinned</span>';
    render(active.screenId);
    await refreshApplets();
    notify(`${data.applet.name} pinned. Its flow, graph, and records now persist locally.`);
    if (active === owner) setStatus(`${data.applet.name} is pinned and ready.`);
  } catch (error) {
    if (active === owner) { const message = error instanceof Error ? error.message : String(error); notify(message, true); setStatus(message); }
    else console.warn('Pin operation ended after its workspace changed:', error);
  } finally { releaseOperation(); }
}

function ownerPath(owner) { return owner.kind === 'applet' ? `/api/applets/${encodeURIComponent(owner.id)}` : `/api/sessions/${encodeURIComponent(owner.id)}`; }
function scopePath() { return ownerPath(active); }

function valuesForAction(binding, entities, values) {
  const entity = entities.find((candidate) => candidate.name === binding.entity);
  const fields = (entity?.fields || []).map((field) => field.name);
  const idField = binding.idField || 'id';
  let allowed;
  switch (binding.operation) {
    case 'ai.run': allowed = new Set(Object.keys(binding.aiTask?.inputSchema?.properties || {})); break;
    case 'list': case 'google_calendar.list': case 'google_tasks.list': allowed = new Set(); break;
    case 'get': case 'google_tasks.get': case 'google_tasks.complete': allowed = new Set([idField]); break;
    case 'create': case 'google_calendar.create': allowed = new Set(fields); break;
    case 'update': allowed = new Set([...fields, idField, 'expectedVersion']); break;
    case 'archive': allowed = new Set([idField, 'expectedVersion']); break;
    case 'report': case 'export': allowed = new Set([...(binding.filterFields?.length ? binding.filterFields : fields), '_query', ...(binding.query ? ['_reportOffset'] : [])]); break;
    default: allowed = new Set();
  }
  return Object.fromEntries(Object.entries(values).filter(([key]) => allowed.has(key)));
}

function valuesWithAiTaskBindings(binding, values, viewModel) {
  if (binding.operation !== 'ai.run') return values;
  const result = { ...values };
  for (const [field, path] of Object.entries(binding.inputBindings || {})) {
    if (typeof path !== 'string' || !path.startsWith('viewModel.')) continue;
    let current = viewModel;
    for (const part of path.slice('viewModel.'.length).split('.')) current = current && typeof current === 'object' ? current[part] : undefined;
    if (current !== undefined) result[field] = current;
  }
  for (const [field, definition] of Object.entries(binding.aiTask?.inputSchema?.properties || {})) {
    const value = result[field];
    if ((definition.type === 'number' || definition.type === 'integer') && typeof value === 'string' && value.trim()) result[field] = Number(value);
    else if (definition.type === 'boolean' && (value === 'true' || value === 'false')) result[field] = value === 'true';
  }
  return result;
}

async function handleInterfaceEvent(event, owner = active) {
  if (!owner || active !== owner) return;
  if (event.kind === 'selection') {
    const collection = String(event.payload?.collectionKey || '').replace(/^viewModel\./, '');
    if (collection && (owner.entitiesByRevision[owner.flow.currentRevision().id] || []).some((entity) => entity.name === collection)) {
      owner.selectedItems ||= {};
      owner.selectedItems[collection] = event.value && typeof event.value === 'object' && !Array.isArray(event.value) ? event.value : null;
      owner.lastSelectedItem = owner.selectedItems[collection];
      owner.lastSelectedEntity = collection;
    }
    return;
  }
  if (event.kind === 'input') {
    if (typeof event.payload?.dataKey === 'string') {
      owner.searchFilters ||= {};
      owner.searchFilters[`${event.revisionId || owner.flow.currentRevision().id}:${event.screenId}:${event.componentId}`] = {
        revisionId: event.revisionId || owner.flow.currentRevision().id,
        screenId: event.screenId,
        dataKey: event.payload.dataKey,
        filterFields: Array.isArray(event.payload.filterFields) ? event.payload.filterFields.filter((field) => typeof field === 'string') : [],
        query: String(event.value ?? '')
      };
      window.clearTimeout(renderTimer);
      renderTimer = window.setTimeout(() => { if (active === owner) { owner.viewModelVersion++; render(owner.screenId); } }, 90);
    }
    return;
  }
  if (!['action', 'submit'].includes(event.kind)) return;
  const sourceRevisionId = event.revisionId || owner.flow.currentRevision().id;
  const bindings = owner.bindingsByRevision[sourceRevisionId] || [];
  const binding = bindings.find((candidate) => candidate.event === event.name);
  if (!binding || binding.operation === 'none') return;
  if (owner.flow.currentRevision().id !== sourceRevisionId) {
    if (active === owner) setStatus('This action came from an older screen revision and was ignored.');
    return;
  }
  const valuesAtDispatch = { ...(event.values || {}) };
  const selectedAtDispatch = owner.selectedItems?.[binding.entity] ? structuredClone(owner.selectedItems[binding.entity]) : null;
  const receiptKey = actionReceiptKey(sourceRevisionId, event.name, event.screenId, event.componentId);
  const sourceOwnerKind = owner.kind;
  const inFlightKey = `${owner.kind}:${owner.id}:${receiptKey}`;
  if (inFlightActionKeys.has(inFlightKey)) return;
  inFlightActionKeys.add(inFlightKey);
  const releaseOperation = await acquireOwnerOperation(owner);
  try {
  if (active !== owner || owner.discarded) return;
  if (owner.kind !== sourceOwnerKind) {
    if (active === owner) setStatus('This action was not run because the interface changed while it was queued.');
    return;
  }
  if (owner.flow.currentRevision().id !== sourceRevisionId) {
    if (active === owner) setStatus('This action came from an older screen revision and was ignored.');
    return;
  }
  const endpoint = `${ownerPath(owner)}/action`;
  const runtime = owner.ui;
  const existingReceipt = owner.pendingActionReceipts.get(receiptKey);
  const invocationId = existingReceipt?.invocationId || event.invocationId || randomId('invoke');
  const values = valuesWithAiTaskBindings(binding, valuesForAction(binding, owner.entitiesByRevision[sourceRevisionId] || [], valuesAtDispatch), owner.viewModel || {});
  if (['get', 'google_tasks.get', 'update', 'archive', 'google_tasks.complete'].includes(binding.operation)) {
    const idField = binding.idField || 'id';
    const selected = selectedAtDispatch;
    if (!values[idField] && selected?.id) values[idField] = selected.id;
    if (['update', 'archive'].includes(binding.operation) && selected?.id && selected.id === values[idField] && Number.isSafeInteger(selected.version)) values.expectedVersion = selected.version;
  }
  if (['google_calendar.create', 'google_tasks.complete'].includes(binding.operation)) {
    if (owner.kind !== 'applet') { setStatus('Pin this interface before sending a write to Google so the receipt can be checked after a restart.'); return; }
    const details = binding.operation === 'google_calendar.create'
      ? `Create “${String(values.summary || 'Untitled event')}” on your primary Google Calendar?`
      : 'Mark this Google Task complete?';
    if (!window.confirm(`${details}\n\nThis sends an approved write to Google. The host records a receipt and can reconcile uncertain results with the provider.`)) return;
  }
  if (active === owner) setStatus(`Running ${binding.operation}…`, true);
  let response;
  const started = performance.now();
  try {
    response = await api(endpoint, { method: 'POST', body: { event: event.name, invocationId, values, revisionId: sourceRevisionId, screenId: event.screenId, componentId: event.componentId } });
  } catch (error) {
    const mayHaveWritten = ['create', 'update', 'archive', 'google_calendar.create', 'google_tasks.complete'].includes(binding.operation);
    const actionCompleted = error.payload?.actionCompleted || error.payload?.receipt?.status === 'completed';
    const outcomeUnknown = mayHaveWritten && !actionCompleted && (!!error.payload?.outcomeUnknown || !Number.isInteger(error.status) || error.status >= 500);
    if (outcomeUnknown || actionCompleted) {
      owner.pendingActionReceipts.set(receiptKey, error.payload?.receipt || {
        invocationId, revisionId: sourceRevisionId, event: event.name, screenId: event.screenId,
        componentId: event.componentId, operation: binding.operation, status: 'unknown', updatedAt: new Date().toISOString()
      });
      if (active === owner) {
        renderInspector();
        if (actionCompleted) {
          notify('The host completed the action, but could not refresh its data. Check the receipt to reload.', true);
          setStatus('Action completed; waiting to refresh current data.');
        } else {
          notify(`The ${binding.operation} result is uncertain. Check its host receipt before trying again.`, true);
          setStatus('Action outcome needs reconciliation; retry is held to the same invocation ID.');
        }
      }
      return;
    }
    owner.pendingActionReceipts.delete(receiptKey);
    if (active === owner && owner.ui === runtime) {
      owner.viewModel.actionError = error instanceof Error ? error.message : String(error);
      owner.viewModelVersion++;
      try { render(owner.screenId); } catch {}
      if (owner.flow.currentRevision().id === sourceRevisionId) runtime?.dispatchHostEvent({ kind: 'custom', name: `${event.name}.failed`, invocationId, revisionId: sourceRevisionId, screenId: event.screenId, componentId: event.componentId, payload: { actionName: event.name } });
      notify(error instanceof Error ? error.message : String(error), true);
      setStatus(`Could not complete ${binding.operation}. The result was not reported as successful.`);
      renderInspector();
    }
    return;
  }

  owner.pendingActionReceipts.delete(receiptKey);
  renderInspector();
  const actionMs = performance.now() - started;
  const revisionChanged = owner.flow.currentRevision().id !== sourceRevisionId;
  if (revisionChanged) {
    try {
      const path = owner.kind === 'applet' ? `/api/applets/${encodeURIComponent(owner.id)}` : `/api/sessions/${encodeURIComponent(owner.id)}`;
      const data = await api(`${path}/data?revisionId=${encodeURIComponent(owner.flow.currentRevision().id)}`);
      owner.viewModel = data.viewModel || owner.viewModel;
    } catch (error) { console.warn('The action succeeded, but the current flow data could not be refreshed:', error); }
  } else {
    const priorAiTaskResults = owner.viewModel?.aiTasks;
    owner.viewModel = response.viewModel || owner.viewModel;
    if (binding.operation === 'ai.run' && typeof binding.taskId === 'string') {
      owner.viewModel.aiTasks = { ...(priorAiTaskResults || {}), ...(owner.viewModel.aiTasks || {}), [binding.taskId]: response.result };
    }
    if (!binding.query && (['list', 'report', 'google_calendar.list', 'google_tasks.list'].includes(binding.operation) || PROVIDER_READ_OPERATIONS_UI.has(binding.operation)) && Array.isArray(response.result)) {
      owner.viewModel[binding.entity] = response.result;
    }
    if (['get', 'create', 'update', 'google_calendar.create', 'google_tasks.get', 'google_tasks.complete'].includes(binding.operation) && response.result && typeof response.result === 'object' && !Array.isArray(response.result)) {
      owner.selectedItems ||= {};
      owner.selectedItems[binding.entity] = response.result;
      owner.lastSelectedItem = response.result;
      owner.lastSelectedEntity = binding.entity;
    }
    if (binding.operation === 'archive') {
      owner.selectedItems ||= {}; owner.selectedItems[binding.entity] = null;
      if (owner.lastSelectedEntity === binding.entity && owner.lastSelectedItem?.id === values[binding.idField || 'id']) owner.lastSelectedItem = null;
    }
  }
  delete owner.viewModel.actionError;
  owner.viewModelVersion++;
  if (binding.operation === 'export' && response.result?.csv) downloadCsv(response.result.filename, response.result.csv);
  await storeGraphOutput({ ...event, invocationId }, response.result, owner);
  if (active !== owner || owner.ui !== runtime) return;
  try { render(owner.screenId); } catch (error) { notify(`The action succeeded, but the screen could not refresh: ${error instanceof Error ? error.message : String(error)}`, true); }
  if (revisionChanged) {
    setStatus('The action completed on an earlier flow revision. Data was refreshed; its old route was skipped.');
    return;
  }
  runtime?.dispatchHostEvent({ kind: 'custom', name: `${event.name}.succeeded`, invocationId, revisionId: sourceRevisionId, screenId: event.screenId, componentId: event.componentId, payload: { actionName: event.name } });
  $('timing-summary').textContent += ` · tool ${fmt(actionMs)}`;
  setStatus(response.replayed ? `${binding.operation} receipt confirmed; no duplicate write was made.` : `${binding.operation} completed successfully.`);
  } finally {
    inFlightActionKeys.delete(inFlightKey);
    releaseOperation();
  }
}

async function reconcileActionReceipt(owner, receiptKey, knownReceipt, button, operationHeld = false) {
  if (!owner || !knownReceipt?.invocationId) return;
  if (button) button.disabled = true;
  const releaseOperation = operationHeld ? () => {} : await acquireOwnerOperation(owner);
  try {
    if (active !== owner || owner.discarded) return;
    const { receipt } = await api(`${ownerPath(owner)}/receipts/${encodeURIComponent(knownReceipt.invocationId)}`);
    if (receipt.status === 'completed') {
      const revisionChanged = owner.flow.currentRevision().id !== receipt.revisionId;
      if (!GOOGLE_WRITE_OPERATIONS_UI.has(receipt.operation)) {
        const data = await api(`${ownerPath(owner)}/data?revisionId=${encodeURIComponent(owner.flow.currentRevision().id)}`);
        owner.viewModel = data.viewModel || owner.viewModel;
      }
      owner.viewModelVersion++;
      owner.pendingActionReceipts.delete(receiptKey);
      if (!revisionChanged && active === owner) owner.ui?.dispatchHostEvent({ kind: 'custom', name: `${receipt.event}.succeeded`, invocationId: receipt.invocationId, revisionId: receipt.revisionId, screenId: receipt.screenId || owner.screenId, componentId: receipt.componentId, payload: { actionName: receipt.event } });
      if (active === owner) {
        render(owner.screenId);
        setStatus(GOOGLE_WRITE_OPERATIONS_UI.has(receipt.operation) ? 'Google confirmed the write; its saved receipt is reconciled.' : 'Action receipt confirms the write completed; current data was refreshed.');
      }
      if (active === owner) notify('The host confirmed this action completed.');
    } else if (receipt.status === 'failed') {
      owner.pendingActionReceipts.delete(receiptKey);
      if (!owner.viewModel.actionError) owner.viewModel.actionError = GOOGLE_WRITE_OPERATIONS_UI.has(receipt.operation) ? 'Google confirmed the write did not complete. You can submit it again.' : 'The host confirmed this action failed before completion. You can submit it again.';
      owner.viewModelVersion++;
      if (owner.flow.currentRevision().id === receipt.revisionId) owner.ui?.dispatchHostEvent({ kind: 'custom', name: `${receipt.event}.failed`, invocationId: receipt.invocationId, revisionId: receipt.revisionId, screenId: receipt.screenId || owner.screenId, componentId: receipt.componentId, payload: { actionName: receipt.event } });
      if (active === owner) { render(owner.screenId); setStatus('Action failed before completion. It is safe to submit it again.'); }
      if (active === owner) notify('The host confirmed the action did not complete; you can retry it.', true);
    } else {
      owner.pendingActionReceipts.set(receiptKey, receipt);
      if (active === owner) setStatus(`Receipt is ${receipt.status}; the action remains held until its outcome is known.`);
    }
    if (active === owner) renderInspector();
  } catch (error) {
    if (active === owner) notify(`Could not check the action receipt: ${error.message}`, true);
  } finally {
    releaseOperation();
    if (button?.isConnected) button.disabled = false;
  }
}

async function resolvePendingActionReceipt(owner, receiptKey, receipt, decision) {
  if (!owner || !receipt?.invocationId) return;
  if (decision !== 'reconcile-google') {
    const statement = decision === 'confirm-completed'
      ? 'Confirm only if you inspected the local data and found the write.'
      : 'Confirm only if you inspected the local data and verified the write did not happen.';
    if (!window.confirm(`${statement} This decision affects whether the workspace allows a retry.`)) return;
  }
  const releaseOperation = await acquireOwnerOperation(owner);
  try {
    if (active !== owner || owner.discarded) return;
    const result = await api(`${ownerPath(owner)}/receipts/${encodeURIComponent(receipt.invocationId)}`, { method: 'POST', body: { decision } });
    owner.pendingActionReceipts.set(receiptKey, result.receipt);
    if (result.result && typeof result.result === 'object') {
      const binding = (owner.bindingsByRevision[receipt.revisionId] || []).find((candidate) => candidate.event === receipt.event);
      if (binding?.entity) { owner.selectedItems ||= {}; owner.selectedItems[binding.entity] = result.result; owner.lastSelectedItem = result.result; owner.lastSelectedEntity = binding.entity; }
    }
    if (active === owner) renderInspector();
    await reconcileActionReceipt(owner, receiptKey, result.receipt, undefined, true);
  } catch (error) {
    if (active === owner) notify(`Could not resolve action receipt: ${error.message}`, true);
  } finally { releaseOperation(); }
}

async function refreshGoogleConnector() {
  try {
    googleConnectorStatus = await api('/api/connectors/google/status');
    const capabilities = googleConnectorStatus.capabilities || [];
    const summary = capabilities.length ? `Connected · ${capabilities.map((item) => item.replace('google_', '').replaceAll('_', ' ')).join(', ')}`
      : googleConnectorStatus.configured ? 'Not connected · authorization is in memory only' : 'Set Google OAuth client credentials on the host';
    $('google-connector-status').textContent = summary;
    $('google-connect').hidden = !googleConnectorStatus.configured || capabilities.length === 5;
    $('google-connect').textContent = capabilities.length ? 'Authorize missing tools' : 'Connect Google';
    $('google-disconnect').hidden = !googleConnectorStatus.connected;
    $('google-connect').disabled = !googleConnectorStatus.configured;
  } catch (error) {
    $('google-connector-status').textContent = `Connector status unavailable · ${error.message}`;
    $('google-connect').disabled = true;
  }
}

function clearMemoryEditor() {
  $('memory-id').value = '';
  $('memory-kind').value = 'preference';
  $('memory-label').value = '';
  $('memory-content').value = '';
  $('memory-retention').value = '90';
  $('memory-save').textContent = 'Save memory';
  $('memory-cancel').hidden = true;
}

function editMemory(memory) {
  $('memory-id').value = memory.id;
  $('memory-kind').value = memory.kind;
  $('memory-label').value = memory.label;
  $('memory-content').value = memory.content || '';
  $('memory-retention').value = memory.expiresAt ? String(Math.max(1, Math.round((Date.parse(memory.expiresAt) - Date.now()) / 86_400_000))) : 'never';
  $('memory-save').textContent = 'Update memory';
  $('memory-cancel').hidden = false;
  $('memory-label').focus();
}

async function renderMemoryList() {
  const { memories = [] } = await api('/api/memory');
  const host = $('memory-list'); host.replaceChildren();
  if (!memories.length) {
    const empty = document.createElement('p'); empty.className = 'memory-empty'; empty.textContent = 'No saved preferences or goals.'; host.append(empty);
  }
  for (const memory of memories) {
    const entry = document.createElement('article'); entry.className = 'memory-entry';
    const head = document.createElement('div'); head.className = 'memory-entry-head';
    const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = selectedMemoryIds.has(memory.id); checkbox.setAttribute('aria-label', `Include ${memory.label} in the next request`);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked && selectedMemoryIds.size >= 8) { checkbox.checked = false; notify('Select up to eight memory items per request.', true); return; }
      if (checkbox.checked) selectedMemoryIds.add(memory.id); else selectedMemoryIds.delete(memory.id);
      $('memory-open').textContent = selectedMemoryIds.size ? `Memory (${selectedMemoryIds.size})` : 'Memory & goals';
      updateTaskIndicator();
    });
    const copy = document.createElement('div'); copy.className = 'memory-entry-copy';
    const label = document.createElement('strong'); label.textContent = `${memory.kind} · ${memory.label}`;
    const details = document.createElement('small'); details.textContent = `${memory.content} · ${memory.expiresAt ? `expires ${new Date(memory.expiresAt).toLocaleDateString()}` : 'kept until forgotten'}`;
    copy.append(label, details); head.append(checkbox, copy); entry.append(head);
    const actions = document.createElement('div'); actions.className = 'memory-entry-actions';
    const edit = document.createElement('button'); edit.type = 'button'; edit.textContent = 'Edit'; edit.addEventListener('click', () => editMemory(memory));
    const forget = document.createElement('button'); forget.type = 'button'; forget.textContent = 'Forget'; forget.addEventListener('click', async () => {
      if (!window.confirm(`Forget “${memory.label}”? Its content will be deleted and only a value-free tombstone retained.`)) return;
      try { await api(`/api/memory/${encodeURIComponent(memory.id)}`, { method: 'DELETE' }); selectedMemoryIds.delete(memory.id); await renderMemoryList(); }
      catch (error) { notify(error.message, true); }
    });
    actions.append(edit, forget); entry.append(actions); host.append(entry);
  }
}

function fillTaskEditor(task) {
  editingTask = task;
  $('task-id').value = task.id;
  $('task-version').value = String(task.version);
  $('task-goal').value = task.goal || '';
  $('task-next-step').value = task.nextStep || '';
  $('task-form').hidden = false;
  $('task-goal').focus();
}

async function updateTask(task, changes) {
  const { task: updated } = await api(`/api/tasks/${encodeURIComponent(task.id)}`, { method: 'PATCH', body: { ...changes, expectedVersion: task.version } });
  if (active?.task?.id === updated.id) { active.task = updated; updateTaskIndicator(); }
  await renderTaskList();
}

async function renderTaskList() {
  const { tasks = [] } = await api('/api/tasks');
  const host = $('task-list'); host.replaceChildren();
  if (!tasks.length) {
    const empty = document.createElement('p'); empty.className = 'memory-empty'; empty.textContent = 'Generated task goals appear here after a flow is ready.'; host.append(empty);
  }
  for (const task of tasks) {
    const entry = document.createElement('article'); entry.className = 'task-entry';
    const head = document.createElement('div'); head.className = 'task-entry-head';
    const copy = document.createElement('div'); copy.className = 'task-entry-copy';
    const label = document.createElement('strong'); label.textContent = `${task.status} · ${task.goal || 'Goal forgotten'}`;
    const details = document.createElement('small'); details.textContent = `${task.ownerKind} · ${task.ownerId} · ${task.nextStep || 'No next step saved'} · refreshes by ${new Date(task.expiresAt).toLocaleDateString()}`;
    if (!task.ownerAvailable) details.textContent += ' · flow unavailable; pin a temporary flow before closing to resume it';
    copy.append(label, details); head.append(copy); entry.append(head);
    const actions = document.createElement('div'); actions.className = 'task-entry-actions';
    const edit = document.createElement('button'); edit.type = 'button'; edit.textContent = 'Edit'; edit.addEventListener('click', () => fillTaskEditor(task));
    const status = document.createElement('button'); status.type = 'button'; status.textContent = task.status === 'active' ? 'Pause' : task.status === 'paused' ? 'Resume' : 'Reopen';
    status.disabled = task.status !== 'active' && !task.ownerAvailable;
    if (status.disabled) status.title = 'This temporary flow is no longer available. Pin the flow before closing to resume it later.';
    status.addEventListener('click', () => updateTask(task, { status: task.status === 'active' ? 'paused' : 'active' }).catch((error) => notify(error.message, true)));
    const complete = document.createElement('button'); complete.type = 'button'; complete.textContent = 'Complete'; complete.disabled = task.status === 'completed';
    complete.addEventListener('click', () => updateTask(task, { status: 'completed' }).catch((error) => notify(error.message, true)));
    const forget = document.createElement('button'); forget.type = 'button'; forget.textContent = 'Forget'; forget.addEventListener('click', async () => {
      if (!window.confirm('Forget this task goal and next-step context? The flow may remain pinned.')) return;
      try { await api(`/api/tasks/${encodeURIComponent(task.id)}`, { method: 'DELETE' }); if (active?.task?.id === task.id) { active.task = null; updateTaskIndicator(); } await renderTaskList(); }
      catch (error) { notify(error.message, true); }
    });
    actions.append(edit, status, complete, forget); entry.append(actions); host.append(entry);
  }
}

async function openMemoryDialog() {
  $('memory-dialog').showModal();
  try { await Promise.all([renderMemoryList(), renderTaskList()]); }
  catch (error) { notify(`Could not load memory and goals: ${error.message}`, true); }
}

async function storeGraphOutput(event, output, owner = active) {
  if (output === undefined || !owner?.graph) return;
  try {
    await owner.ui.flushGraphUpdates();
    const action = event.invocationId && owner.graph.readSnapshot().actions.find((item) => item.invocationId === event.invocationId);
    if (action) await owner.graph.storeOutput(output, action.id, new Date(Date.now() + 5 * 60_000).toISOString());
    await owner.graph.flush();
    if (active === owner) renderInspector();
  } catch (error) { console.warn('Flow output was not stored:', error); }
}

function downloadCsv(filename, csv) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = filename || 'report.csv'; link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function handleIntentNeeded(request, owner = active) {
  if (!owner || active !== owner) return;
  const binding = request.sourceEvent && (owner.bindingsByRevision[request.sourceEvent.revisionId || owner.flow.currentRevision().id] || []).find((candidate) => candidate.event === request.sourceEvent.name || candidate.event === request.sourceEvent.name.replace(/\.(succeeded|failed)$/, ''));
  if (binding && binding.operation !== 'none') return;
  const key = `${owner.id}:${request.flowId}:${request.revisionId}:${request.reason}:${request.sourceEvent?.name || request.screenId}:${request.sourceEvent?.screenId || ''}`;
  if (autoIntentAttempts.has(key)) { setStatus(`The current flow still has no local route for ${request.sourceEvent?.name || request.screenId}. Add a direction in the command bar.`); return; }
  autoIntentAttempts.add(key);
  const prompt = `Continue the active task after event ${request.sourceEvent?.name || 'screen request'}; add the missing screen or local route needed to complete the user's workflow.`;
  void generateOrRefine(prompt, `SDK intentNeeded: ${request.reason}; active screen ${request.screenId}; event ${request.sourceEvent?.name || 'none'}.`);
}

function saveKeyFromInput() {
  const enteredKey = $('api-key').value.trim();
  if (enteredKey) apiKeyInMemory = enteredKey;
  $('api-key').value = '';
  $('clear-key').disabled = !apiKeyInMemory;
}

async function handlePrompt(event) {
  event.preventDefault();
  const prompt = promptInput.value.trim();
  if (!prompt) return;
  if (connectorCallInFlight) {
    recordSkippedGenerationAttempt($('connector').value);
    notify('A generation is still running. Your prompt is still in the command bar; submit it again when the current request finishes.');
    return;
  }
  const memoryIds = [...selectedMemoryIds];
  selectedMemoryIds.clear();
  updateTaskIndicator();
  $('memory-open').textContent = 'Memory & goals';
  if ($('connector').value === 'openrouter') saveKeyFromInput();
  promptInput.value = '';
  promptInput.style.height = 'auto';
  await generateOrRefine(prompt, '', memoryIds);
}

async function boot() {
  try {
    const auth = await api('/api/auth/status');
    if (auth.required && auth.authenticated) {
      $('sign-out').hidden = false;
      $('health-label').textContent = auth.identity?.name || auth.identity?.email || 'Organization account';
    }
    const authResult = new URLSearchParams(location.search).get('auth');
    if (authResult === 'error') { setStatus('Organization sign-in did not complete. Check the OIDC configuration and try again.'); notify('Organization sign-in did not complete.', true); }
    const health = await api('/api/health');
    if (!auth.required) $('health-label').textContent = health.ok ? 'SQLite host ready' : 'Local host';
    await Promise.all([refreshApplets(), refreshGoogleConnector()]);
    const googleResult = new URLSearchParams(location.search).get('google');
    if (googleResult === 'error') { setStatus('Google authorization did not complete. Check the OAuth configuration and try again.'); notify('Google authorization did not complete.', true); }
    if (googleResult || authResult) history.replaceState(null, '', location.pathname);
  } catch (error) {
    $('health-label').textContent = 'Host not connected';
    setStatus(error.message);
    notify('Start the local workspace server to continue.', true);
  }
}

$('sign-out').addEventListener('click', async () => {
  try { await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' }); }
  finally { location.assign('/auth/login'); }
});

function sizeRender() {
  if (!active) return;
  window.clearTimeout(renderTimer);
  renderTimer = window.setTimeout(() => { if (active) void render(active.screenId); }, 60);
}

$('cancel-generation').addEventListener('click', () => generationOperation?.cancel());
$('command-form').addEventListener('submit', handlePrompt);
$('prompt').addEventListener('input', () => { promptInput.style.height = 'auto'; promptInput.style.height = `${Math.min(promptInput.scrollHeight, 100)}px`; });
$('prompt').addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); $('command-form').requestSubmit(); } });
$('connector').addEventListener('change', () => {
  const live = $('connector').value === 'openrouter';
  $('model-field').hidden = !live; $('key-field').hidden = !live;
  $('clear-key').hidden = !live; $('clear-key').disabled = !apiKeyInMemory && !$('api-key').value.trim();
  if (live) { $('api-key').focus(); setStatus(apiKeyInMemory ? 'OpenRouter selected. The key is only held in this tab.' : 'Paste a temporary OpenRouter key; it will not be saved.'); }
  else setStatus('Deterministic mock connector selected. No model or network call will be made.');
});
$('api-key').addEventListener('input', () => { $('clear-key').disabled = !apiKeyInMemory && !$('api-key').value.trim(); });
$('clear-key').addEventListener('click', () => {
  apiKeyInMemory = '';
  $('api-key').value = '';
  $('clear-key').disabled = true;
  setStatus('OpenRouter key cleared from this tab’s memory.');
});
$('google-connect').addEventListener('click', async () => {
  try {
    const { url } = await api('/api/connectors/google/authorize-url');
    window.location.assign(url);
  } catch (error) { notify(error.message, true); $('google-connector-status').textContent = error.message; }
});
$('google-disconnect').addEventListener('click', async () => {
  if (!window.confirm('Disconnect Google and clear the in-memory access and refresh tokens?')) return;
  try { await api('/api/connectors/google/disconnect', { method: 'POST', body: {} }); await refreshGoogleConnector(); notify('Google disconnected.'); }
  catch (error) { await refreshGoogleConnector(); notify(error.message, true); }
});
$('memory-open').addEventListener('click', openMemoryDialog);
$('memory-close').addEventListener('click', () => $('memory-dialog').close());
$('memory-cancel').addEventListener('click', clearMemoryEditor);
$('memory-retention').addEventListener('change', () => {
  if ($('memory-retention').value === 'never' && $('memory-kind').value !== 'preference') $('memory-kind').value = 'preference';
});
$('memory-kind').addEventListener('change', () => {
  if ($('memory-kind').value !== 'preference' && $('memory-retention').value === 'never') $('memory-retention').value = '90';
});
$('memory-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = $('memory-id').value;
  const body = {
    kind: $('memory-kind').value, label: $('memory-label').value.trim(), content: $('memory-content').value.trim(),
    retentionDays: $('memory-retention').value === 'never' ? null : Number($('memory-retention').value)
  };
  try {
    if (id) {
      const { memories = [] } = await api('/api/memory');
      const current = memories.find((candidate) => candidate.id === id);
      if (!current) { notify('This memory is no longer available.', true); await renderMemoryList(); return; }
      body.expectedVersion = current.version;
    }
    await api(id ? `/api/memory/${encodeURIComponent(id)}` : '/api/memory', { method: id ? 'PUT' : 'POST', body });
    clearMemoryEditor(); await renderMemoryList();
  } catch (error) { notify(error.message, true); }
});
$('task-cancel').addEventListener('click', () => { editingTask = null; $('task-form').hidden = true; });
$('task-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!editingTask) return;
  try {
    await updateTask(editingTask, { goal: $('task-goal').value.trim(), nextStep: $('task-next-step').value.trim() || null });
    editingTask = null; $('task-form').hidden = true;
  } catch (error) { notify(error.message, true); }
});
$('pin-button').addEventListener('click', pinActive);
$('new-flow').addEventListener('click', resetWorkspace);
$('refresh-button').addEventListener('click', renderInspector);
window.addEventListener('resize', sizeRender);
new ResizeObserver(sizeRender).observe(stage);
canvas.addEventListener('pointerup', (event) => {
  if (!active?.ui) return;
  const rect = canvas.getBoundingClientRect();
  const frame = active.ui.getCurrentFrame();
  if (!frame || rect.width <= 0 || rect.height <= 0) return;
  const x = (event.clientX - rect.left) * frame.containerWidth / rect.width;
  const y = (event.clientY - rect.top) * active.viewportHeight / rect.height;
  active.ui.handlePointerClick(x, y);
});

boot();

