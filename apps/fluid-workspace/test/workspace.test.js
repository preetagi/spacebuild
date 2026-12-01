import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import {
  ActionCapabilityRegistry,
  FlowGraphRuntime,
  FlowRuntime,
  InMemoryFlowGraphStorageAdapter,
  LayoutParser,
  validateFlowDocument
} from 'zero-dom-virtual-layout';
import { createMockProposal } from '../agent.js';
import { compileSurfaceProposal, proposalToState, validateAppletProposal, validateAppletState } from '../domain.js';
import { createWorkspaceServer } from '../server.js';

test('local host serves its legacy assistant route and reports unavailable connectors without OAuth setup', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'mango-local-assistant-'));
  const server = await createWorkspaceServer({ env: {}, databasePath: join(directory, 'workspace.sqlite') });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await closed;
    await rm(directory, { recursive: true, force: true });
  });

  const response = await fetch(`http://127.0.0.1:${server.address().port}/assistant`, { redirect: 'manual' });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /id="assistant-canvas"/);
  const base = `http://127.0.0.1:${server.address().port}`;
  const catalog = await fetch(`${base}/api/connectors`).then(result => result.json());
  const google = catalog.connectors.find(item => item.id === 'google');
  assert.equal(google.state, 'setup_required');
  assert.equal(google.connectable, false);
  assert.match(google.statusMessage, /setup is needed/i);
  const connect = await fetch(`${base}/api/connectors/google/connect`, { method: 'POST' });
  assert.equal(connect.status, 503);
});

test('mock agent proposal is a validated multi-screen FlowDocument with host tool bindings', () => {
  const proposal = createMockProposal('Build an inventory interface for my team');
  assert.equal(validateFlowDocument(proposal.document, { requireRegisteredActions: false }).valid, true);
  assert.ok(Object.keys(proposal.document.revisions[0].screens).length >= 4);
  assert.ok(proposal.document.revisions[0].routes.length >= 4);
  assert.ok(proposal.actionBindings.some((binding) => binding.operation === 'create'));
  assert.ok(proposal.actionBindings.some((binding) => binding.operation === 'export'));
});

test('host rejects undeclared collection, field, filter, and chart bindings before flow activation', () => {
  const base = createMockProposal('Build an inventory manager with a report');
  const mutations = [
    ['overview', "list-'Missing items';viewModel.unknown_items", /undeclared collection/],
    ['overview', "table-'Items';viewModel.items;'name,unknown_column'", /not declared by entity/],
    ['overview', "search-'Filter items';items_query;viewModel.items;'unknown_filter'", /search.*unknown field/],
    ['report', "chart-'bar';'Missing measure';viewModel.items.unknown_measure", /chart binding.*must resolve/],
    ['report', "heading-'{{viewModel.items.private_field}}';1", /unknown view-model binding/]
  ];
  for (const [screenId, intent, issuePattern] of mutations) {
    const proposal = structuredClone(base);
    proposal.document.revisions[0].screens[screenId].intent = intent;
    const result = validateAppletProposal(proposal);
    assert.equal(result.valid, false, `Expected ${screenId} binding to be rejected.`);
    assert.ok(result.issues.some((issue) => issuePattern.test(issue)), `${result.issues.join(' ')} did not match ${issuePattern}`);
  }

  const valid = structuredClone(base);
  valid.document.revisions[0].screens.overview.intent = "list-'Items';viewModel.items";
  assert.equal(validateAppletProposal(valid).valid, true, 'a declared collection remains valid even when it contains no records yet');
});

test('malformed proposal and state nesting returns structured validation issues without throwing', () => {
  const base = createMockProposal('Build a small planning workspace');
  const malformedProposals = [
    { ...structuredClone(base), actionBindings: [null] },
    { ...structuredClone(base), document: { ...structuredClone(base.document), revisions: [{ ...structuredClone(base.document.revisions[0]), routes: {} }] } },
    { ...structuredClone(base), document: { ...structuredClone(base.document), revisions: {} } },
    { ...structuredClone(base), entities: {} }
  ];
  for (const proposal of malformedProposals) {
    let result;
    assert.doesNotThrow(() => { result = validateAppletProposal(proposal); });
    assert.equal(result.valid, false);
    assert.ok(result.issues.length > 0);
    assert.throws(() => proposalToState(proposal), (error) => error.status === 400 && Array.isArray(error.issues) && error.issues.length > 0);
  }

  const state = proposalToState(base);
  for (const malformed of [
    { ...structuredClone(state), document: { ...structuredClone(state.document), revisions: {} } },
    { ...structuredClone(state), bindingsByRevision: { ...state.bindingsByRevision, [state.document.revisions[0].id]: [null] } }
  ]) {
    let result;
    assert.doesNotThrow(() => { result = validateAppletState(malformed); });
    assert.equal(result.valid, false);
    assert.ok(result.issues.length > 0);
  }
});

test('local host generates, validates, routes, performs typed actions, pins, and reopens a flow', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'fluid-workspace-'));
  const databasePath = join(directory, 'workspace.sqlite');
  let providerResponseContent = '';
  const providerRequests = [];
  const agentFetchImpl = async (_url, init) => {
    if (_url.endsWith('/endpoints')) return Response.json({ data: { endpoints: [{ supported_parameters: ['response_format', 'structured_outputs'] }] } });
    providerRequests.push(JSON.parse(init.body));
    return Response.json({ choices: [{ message: { content: providerResponseContent } }] });
  };
  async function startServer() {
    const instance = await createWorkspaceServer({ env: {}, databasePath, graphHistoryRetentionDays: 1, agentFetchImpl });
    await new Promise((resolve) => instance.listen(0, '127.0.0.1', resolve));
    return instance;
  }
  async function stopServer(instance) {
    const closed = new Promise((resolve) => instance.close(resolve));
    instance.closeAllConnections?.();
    await closed;
  }
  let server = await startServer();
  let base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await stopServer(server);
    await rm(directory, { recursive: true, force: true });
  });

  async function request(path, { method = 'GET', body } = {}) {
    const response = await fetch(`${base}${path}`, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const value = await response.json();
    return { response, value };
  }

  const health = await request('/api/health');
  assert.equal(health.value.database, 'sqlite');
  assert.deepEqual((await request('/api/applets')).value.applets, []);
  const generated = await request('/api/agent/propose', { method: 'POST', body: { connector: 'mock', prompt: 'Build a small inventory manager with a report' } });
  assert.equal(generated.response.status, 200);
  const proposal = generated.value.proposal;
  const sessionId = `session_test_${Date.now().toString(36)}`;
  proposal.document.id = sessionId;
  const created = await request('/api/sessions', { method: 'POST', body: { id: sessionId, proposal } });
  assert.equal(created.response.status, 201);

  const document = created.value.state.document;
  const revisionId = document.branches[document.defaultBranch];
  const revision = document.revisions.find((candidate) => candidate.id === revisionId);

  const preference = await request('/api/memory', { method: 'POST', body: { kind: 'preference', label: 'Work hours', content: '9:00–17:00', retentionDays: null } });
  const unselectedContext = await request('/api/memory', { method: 'POST', body: { kind: 'context', label: 'Private project note', content: 'Only include this after explicit selection.', retentionDays: 30 } });
  const expiringContext = await request('/api/memory', { method: 'POST', body: { kind: 'context', label: 'Expiring note', content: 'This must be cleared after expiry.', retentionDays: 30 } });
  assert.equal(preference.response.status, 201);
  assert.equal(unselectedContext.response.status, 201);
  assert.deepEqual((await request('/api/memory/context', { method: 'POST', body: { ids: [] } })).value.memories, []);
  const selectedMemory = await request('/api/memory/context', { method: 'POST', body: { ids: [preference.value.memory.id] } });
  assert.deepEqual(selectedMemory.value.memories.map((item) => item.id), [preference.value.memory.id]);
  const correctedPreference = await request(`/api/memory/${preference.value.memory.id}`, { method: 'PUT', body: { kind: 'preference', label: 'Work hours', content: '10:00–18:00', retentionDays: null, expectedVersion: 1 } });
  assert.equal(correctedPreference.value.memory.version, 2);
  assert.equal(correctedPreference.value.memory.content, '10:00–18:00');
  assert.equal((await request(`/api/memory/${preference.value.memory.id}`, { method: 'PUT', body: { kind: 'preference', label: 'Work hours', content: 'stale value', retentionDays: null, expectedVersion: 1 } })).response.status, 409);

  const checkpoint = await request('/api/tasks/checkpoint', { method: 'POST', body: {
    ownerKind: 'session', ownerId: sessionId, flowId: sessionId, revisionId, screenId: 'overview',
    goal: 'Prepare the inventory workflow', nextStep: 'Review the open items report'
  } });
  assert.equal(checkpoint.response.status, 200, JSON.stringify(checkpoint.value));
  const agentCurrent = {
    flowId: sessionId, baseRevisionId: revisionId,
    ownerKind: 'session', ownerId: sessionId, taskId: checkpoint.value.task.id,
    name: proposal.name, summary: proposal.summary, activeScreenId: 'overview',
    screens: Object.values(revision.screens), routes: revision.routes,
    entities: proposal.entities, actionBindings: proposal.actionBindings
  };
  const overview = revision.screens.overview;
  providerResponseContent = JSON.stringify({
    version: 1, baseRevisionId: revisionId, name: proposal.name, summary: 'Continue the inventory workflow',
    upsertScreens: [{ id: overview.id, title: overview.title, intent: overview.intent }],
    removeScreens: [], upsertRoutes: [], removeRoutes: [], upsertEntities: [], removeEntities: [], upsertFields: [], removeFields: [], upsertActions: [], removeActions: []
  });
  const agentProposal = await request('/api/agent/propose', { method: 'POST', body: {
    connector: 'openrouter', apiKey: 'unit-test-key-not-a-credential', model: 'test/mock',
    prompt: 'Continue the inventory workflow', memoryIds: [preference.value.memory.id], current: agentCurrent
  } });
  assert.equal(agentProposal.response.status, 200, JSON.stringify(agentProposal.value));
  assert.equal(providerRequests.length, 1);
  const agentPrompt = providerRequests[0].messages.find((message) => message.role === 'user').content;
  assert.match(agentPrompt, /10:00–18:00/);
  assert.match(agentPrompt, /Prepare the inventory workflow/);
  assert.match(agentPrompt, /Review the open items report/);
  assert.doesNotMatch(agentPrompt, /Private project note|Only include this after explicit selection/);
  const foreignFlowTaskUse = await request('/api/agent/propose', { method: 'POST', body: {
    connector: 'mock', prompt: 'Continue another app', current: {
      ownerKind: 'applet', ownerId: 'other_flow', flowId: 'other_flow', taskId: checkpoint.value.task.id
    }
  } });
  assert.equal(foreignFlowTaskUse.response.status, 404, 'private or invalid app identifiers are not disclosed to another account');
  assert.equal(providerRequests.length, 1, 'invalid task ownership must be rejected before calling the agent');

  const movedTask = await request(`/api/tasks/${checkpoint.value.task.id}`, { method: 'PATCH', body: {
    expectedVersion: checkpoint.value.task.version, revisionId, screenId: 'new-item'
  } });
  assert.equal(movedTask.response.status, 200, JSON.stringify(movedTask.value));
  assert.equal(movedTask.value.task.screenId, 'new-item');
  assert.equal(movedTask.value.task.revisionId, revisionId);
  assert.equal(movedTask.value.task.goal, 'Prepare the inventory workflow');
  assert.equal(movedTask.value.task.nextStep, 'Review the open items report');
  assert.equal((await request(`/api/tasks/${checkpoint.value.task.id}`, { method: 'PATCH', body: { expectedVersion: checkpoint.value.task.version, screenId: 'report' } })).response.status, 409);
  const forgottenMemory = await request(`/api/memory/${unselectedContext.value.memory.id}`, { method: 'DELETE' });
  assert.equal(forgottenMemory.value.status, 'forgotten');
  const memoryTombstone = (await request('/api/memory?includeTombstones=1')).value.memories.find((item) => item.id === unselectedContext.value.memory.id);
  assert.equal(memoryTombstone.status, 'forgotten');
  assert.equal(memoryTombstone.content, null);
  assert.equal((await request('/api/memory/context', { method: 'POST', body: { ids: [unselectedContext.value.memory.id] } })).response.status, 409);

  const discardedId = `session_discard_${Date.now().toString(36)}`;
  const discardedProposal = createMockProposal('Build a disposable planning interface');
  discardedProposal.document.id = discardedId;
  assert.equal((await request('/api/sessions', { method: 'POST', body: { id: discardedId, proposal: discardedProposal } })).response.status, 201);
  const discardedCheckpoint = await request('/api/tasks/checkpoint', { method: 'POST', body: {
    ownerKind: 'session', ownerId: discardedId, flowId: discardedId,
    revisionId: discardedProposal.document.revisions[0].id, screenId: 'overview', goal: 'Temporary task'
  } });
  assert.equal(discardedCheckpoint.response.status, 200);
  assert.equal((await request(`/api/sessions/${discardedId}`, { method: 'DELETE' })).response.status, 200);
  const pausedDiscardedTask = (await request(`/api/tasks?ownerKind=session&ownerId=${encodeURIComponent(discardedId)}`)).value.tasks[0];
  assert.equal(pausedDiscardedTask.status, 'paused');
  assert.equal(pausedDiscardedTask.ownerAvailable, false);
  const forbiddenResume = await request(`/api/tasks/${pausedDiscardedTask.id}`, { method: 'PATCH', body: { expectedVersion: pausedDiscardedTask.version, status: 'active' } });
  assert.equal(forbiddenResume.response.status, 409);

  assert.equal(new FlowRuntime(document).resolve({ name: 'items.new', screenId: 'overview' }).status, 'routed');

  const whitespaceOnlyRequiredName = await request(`/api/sessions/${sessionId}/action`, {
    method: 'POST', body: { event: 'items.create', revisionId, invocationId: 'inv_test_blank_name', values: { name: '   ', status: 'Open', quantity: '1' } }
  });
  assert.equal(whitespaceOnlyRequiredName.response.status, 400, JSON.stringify(whitespaceOnlyRequiredName.value));
  assert.match(whitespaceOnlyRequiredName.value.error, /Field 'name' is required/);
  assert.equal(whitespaceOnlyRequiredName.value.receipt, undefined, 'invalid input is rejected before reserving a write receipt');
  const emptyAfterRejectedCreate = await request(`/api/sessions/${sessionId}/action`, {
    method: 'POST', body: { event: 'items.refresh', revisionId, values: {} }
  });
  assert.deepEqual(emptyAfterRejectedCreate.value.result, [], 'a whitespace-only required value does not create a record');

  const createdRecord = await request(`/api/sessions/${sessionId}/action`, {
    method: 'POST', body: { event: 'items.create', revisionId, invocationId: 'inv_test_create_1', values: { name: 'Desk lamp', status: 'Open', quantity: '3' } }
  });
  assert.equal(createdRecord.response.status, 200, JSON.stringify(createdRecord.value));
  assert.equal(createdRecord.value.result.name, 'Desk lamp');
  assert.equal(createdRecord.value.result.quantity, 3);
  assert.equal(createdRecord.value.viewModel.items.length, 1);

  const listed = await request(`/api/sessions/${sessionId}/action`, { method: 'POST', body: { event: 'items.refresh', revisionId, values: {} } });
  assert.equal(listed.value.result[0].id, createdRecord.value.result.id);
  const fetched = await request(`/api/sessions/${sessionId}/action`, { method: 'POST', body: { event: 'items.get', revisionId, values: { item_id: createdRecord.value.result.id } } });
  assert.equal(fetched.value.result.name, 'Desk lamp');
  const updated = await request(`/api/sessions/${sessionId}/action`, { method: 'POST', body: { event: 'items.update', revisionId, invocationId: 'inv_test_update_1', values: { item_id: createdRecord.value.result.id, expectedVersion: createdRecord.value.result.version, name: 'Desk lamp v2' } } });
  assert.equal(updated.value.result?.name, 'Desk lamp v2', JSON.stringify(updated.value));

  const unauthorized = await request(`/api/sessions/${sessionId}/action`, {
    method: 'POST', body: { event: 'records.run-sql', revisionId, values: {} }
  });
  assert.equal(unauthorized.response.status, 403);
  const invalidProposal = await request('/api/sessions', {
    method: 'POST', body: { id: `session_bad_${Date.now().toString(36)}`, proposal: { ...proposal, document: { format: 'bad' } } }
  });
  assert.equal(invalidProposal.response.status, 400, JSON.stringify(invalidProposal.value));
  const malformedProposalId = `session_malformed_${Date.now().toString(36)}`;
  const malformedProposal = structuredClone(proposal);
  malformedProposal.actionBindings = [null];
  const malformedResponse = await request('/api/sessions', { method: 'POST', body: { id: malformedProposalId, proposal: malformedProposal } });
  assert.equal(malformedResponse.response.status, 400);
  assert.ok(Array.isArray(malformedResponse.value.issues));
  assert.equal((await request(`/api/sessions/${malformedProposalId}/data`)).response.status, 404, 'rejected malformed flows must not create a partial session');

  const capabilities = new ActionCapabilityRegistry();
  proposal.actionBindings.forEach((binding) => capabilities.register(binding.event));
  const memoryGraph = await FlowGraphRuntime.open(new InMemoryFlowGraphStorageAdapter(), capabilities);
  await memoryGraph.setActiveFlow({ flowId: sessionId, revisionId, screenId: 'overview', screenIds: Object.keys(revision.screens) });
  const parsedForm = new LayoutParser().parse(revision.screens['new-item'].intent).nodes;
  const findComponent = (nodes) => {
    for (const node of nodes) {
      if (node.type === 'button' && node.actionCallback === 'items.create') return node.id;
      if (node.children) { const found = findComponent(node.children); if (found) return found; }
    }
    return null;
  };
  const componentId = findComponent(parsedForm);
  assert.ok(componentId);
  const actionId = await memoryGraph.recordAction({ flowId: sessionId, revisionId, screenId: 'new-item', componentId, actionName: 'items.create' });
  await memoryGraph.storeOutput({ id: createdRecord.value.result.id, name: 'Desk lamp' }, actionId, new Date(Date.now() + 60_000).toISOString());
  await memoryGraph.recordAction({ flowId: sessionId, revisionId, screenId: 'new-item', componentId, actionName: 'items.create', timestamp: '2020-01-01T00:00:00.000Z' });
  await memoryGraph.flush();
  const pinned = await request(`/api/sessions/${sessionId}/pin`, { method: 'POST', body: { graphSnapshot: memoryGraph.readSnapshot() } });
  assert.equal(pinned.response.status, 201, JSON.stringify(pinned.value));
  await stopServer(server);
  const expiredAt = '2000-01-01T00:00:00.000Z';
  const expiryDatabase = new Database(databasePath);
  expiryDatabase.prepare('UPDATE user_memories SET expires_at=? WHERE id=?').run(expiredAt, expiringContext.value.memory.id);
  expiryDatabase.prepare('UPDATE task_contexts SET expires_at=? WHERE id=?').run(expiredAt, discardedCheckpoint.value.task.id);
  expiryDatabase.close();
  server = await startServer();
  base = `http://127.0.0.1:${server.address().port}`;
  const expiredMemory = (await request('/api/memory?includeTombstones=1')).value.memories.find((item) => item.id === expiringContext.value.memory.id);
  assert.equal(expiredMemory.status, 'expired');
  assert.equal(expiredMemory.content, null);
  assert.equal((await request('/api/memory/context', { method: 'POST', body: { ids: [expiringContext.value.memory.id] } })).response.status, 409);
  const expiredTaskDb = new Database(databasePath);
  const expiredTaskRow = expiredTaskDb.prepare('SELECT id,status,goal,next_step,version FROM task_contexts WHERE id=?').get(discardedCheckpoint.value.task.id);
  expiredTaskDb.close();
  assert.equal(expiredTaskRow.status, 'expired');
  assert.equal(expiredTaskRow.goal, null);
  assert.equal(expiredTaskRow.next_step, null);
  assert.deepEqual((await request(`/api/tasks?ownerKind=session&ownerId=${encodeURIComponent(discardedId)}`)).value.tasks, []);
  assert.equal((await request(`/api/tasks/${expiredTaskRow.id}`, { method: 'PATCH', body: { expectedVersion: expiredTaskRow.version, status: 'active' } })).response.status, 410);
  const loaded = await request(`/api/applets/${sessionId}`);
  assert.equal(loaded.response.status, 200);
  assert.equal(loaded.value.applet.graphSnapshot.activeFlow.screenId, 'overview');
  assert.equal(loaded.value.applet.graphSnapshot.actions.length, 1);
  assert.equal(loaded.value.applet.graphSnapshot.outputs.length, 1);
  const reopenedTask = (await request(`/api/tasks?ownerKind=applet&ownerId=${encodeURIComponent(sessionId)}`)).value.tasks[0];
  assert.equal(reopenedTask.status, 'active');
  assert.equal(reopenedTask.ownerAvailable, true);
  assert.equal(reopenedTask.screenId, 'new-item');
  assert.equal(reopenedTask.goal, 'Prepare the inventory workflow');
  assert.equal(reopenedTask.nextStep, 'Review the open items report');
  const reopenedAgentCurrent = { ...agentCurrent, ownerKind: 'applet', taskId: reopenedTask.id };
  const reopenedProposal = await request('/api/agent/propose', { method: 'POST', body: {
    connector: 'openrouter', apiKey: 'unit-test-key-not-a-credential', model: 'test/mock',
    prompt: 'Resume the pinned inventory workflow', memoryIds: [preference.value.memory.id], current: reopenedAgentCurrent
  } });
  assert.equal(reopenedProposal.response.status, 200, JSON.stringify(reopenedProposal.value));
  assert.equal(providerRequests.length, 2);
  const reopenedPrompt = providerRequests[1].messages.find((message) => message.role === 'user').content;
  assert.match(reopenedPrompt, /Prepare the inventory workflow/);
  assert.match(reopenedPrompt, /Review the open items report/);
  assert.equal((await request(`/api/applets/${sessionId}/data?revisionId=${revisionId}`)).value.viewModel.items[0].name, 'Desk lamp v2');
  const replayedPinnedCreate = await request(`/api/applets/${sessionId}/action`, { method: 'POST', body: { event: 'items.create', revisionId, invocationId: 'inv_test_create_1', values: { name: 'Desk lamp', status: 'Open', quantity: '3' } } });
  assert.equal(replayedPinnedCreate.response.status, 200);
  assert.equal(replayedPinnedCreate.value.replayed, true, 'a pinned receipt must survive restart and suppress duplicate writes');
  assert.equal(replayedPinnedCreate.value.result.id, createdRecord.value.result.id);
  assert.equal(replayedPinnedCreate.value.viewModel.items.length, 1);
  const receiptContractConflict = await request(`/api/applets/${sessionId}/action`, { method: 'POST', body: { event: 'items.update', revisionId, invocationId: 'inv_test_create_1', values: { item_id: createdRecord.value.result.id, expectedVersion: updated.value.result.version, name: 'Should not change' } } });
  assert.equal(receiptContractConflict.response.status, 409);
  assert.equal((await request(`/api/applets/${sessionId}/data?revisionId=${revisionId}`)).value.viewModel.items[0].name, 'Desk lamp v2');

  const savedGraph = await request(`/api/applets/${sessionId}/graph/runtime`);
  const nextGraph = structuredClone(savedGraph.value.snapshot);
  nextGraph.revision++;
  const committed = await request(`/api/applets/${sessionId}/graph/commit`, { method: 'POST', body: { expectedRevision: savedGraph.value.snapshot.revision, next: nextGraph } });
  assert.equal(committed.response.status, 200);
  const conflicted = await request(`/api/applets/${sessionId}/graph/commit`, { method: 'POST', body: { expectedRevision: savedGraph.value.snapshot.revision, next: { ...nextGraph, revision: nextGraph.revision + 1 } } });
  assert.equal(conflicted.response.status, 409);

  const report = await request(`/api/applets/${sessionId}/action`, {
    method: 'POST', body: { event: 'reports.export', revisionId, values: {} }
  });
  assert.equal(report.response.status, 200);
  assert.match(report.value.result.csv, /Desk lamp v2/);
  const archived = await request(`/api/applets/${sessionId}/action`, { method: 'POST', body: { event: 'items.archive', revisionId, invocationId: 'inv_test_archive_1', values: { item_id: createdRecord.value.result.id, expectedVersion: updated.value.result.version } } });
  assert.equal(archived.value.result.archived, true);
  assert.equal((await request(`/api/applets/${sessionId}/data?revisionId=${revisionId}`)).value.viewModel.items.length, 0);

  const query = 'inventory manager report';
  const initialCatalog = await request(`/api/catalog/search?query=${encodeURIComponent(query)}`);
  assert.equal(initialCatalog.value.recommended.flowId, sessionId);
  assert.equal((await request(`/api/catalog/search?query=${encodeURIComponent(query)}`)).value.cacheHit, true);
  const selected = await request('/api/catalog/select', { method: 'POST', body: { decision: { kind: 'select', flowId: sessionId, revisionId: initialCatalog.value.recommended.revisionId, screenId: initialCatalog.value.recommended.screenId } } });
  assert.equal(selected.response.status, 200);
  assert.equal(selected.value.state.document.id, sessionId);
  const currentApplet = (await request(`/api/applets/${sessionId}`)).value.applet;
  const previousRevisionId = currentApplet.document.branches[currentApplet.document.defaultBranch];
  const previousRevision = currentApplet.document.revisions.find((item) => item.id === previousRevisionId);
  const nextRevisionId = `catalog_rev_${Date.now().toString(36)}`;
  const nextRevision = { ...structuredClone(previousRevision), id: nextRevisionId, parentIds: [previousRevisionId], createdAt: new Date().toISOString(), summary: 'Catalog head freshness check' };
  const updatedState = {
    name: currentApplet.name,
    summary: currentApplet.summary,
    document: {
      ...currentApplet.document,
      revisions: [...currentApplet.document.revisions, nextRevision],
      branches: { ...currentApplet.document.branches, [currentApplet.document.defaultBranch]: nextRevisionId }
    },
    bindingsByRevision: { ...currentApplet.bindingsByRevision, [nextRevisionId]: structuredClone(currentApplet.bindingsByRevision[previousRevisionId]) },
    entitiesByRevision: { ...currentApplet.entitiesByRevision, [nextRevisionId]: structuredClone(currentApplet.entitiesByRevision[previousRevisionId]) }
  };
  assert.equal((await request(`/api/applets/${sessionId}`, { method: 'PUT', body: { state: updatedState, expectedBaseRevisionId: revisionId } })).response.status, 200);
  const staleSelection = await request('/api/catalog/select', { method: 'POST', body: { decision: { kind: 'select', flowId: sessionId, revisionId: initialCatalog.value.recommended.revisionId, screenId: initialCatalog.value.recommended.screenId } } });
  assert.equal(staleSelection.response.status, 409);

  const broadQuery = 'inventory manager';
  assert.equal((await request(`/api/catalog/search?query=${encodeURIComponent(broadQuery)}`)).value.recommended.flowId, sessionId);
  const competitorId = `session_catalog_${Date.now().toString(36)}`;
  const competitorProposal = createMockProposal('Create an inventory manager for purchasing workflows');
  competitorProposal.document.id = competitorId;
  const competitor = await request('/api/sessions', { method: 'POST', body: { id: competitorId, proposal: competitorProposal } });
  assert.equal(competitor.response.status, 201);
  const competitorPinned = await request(`/api/sessions/${competitorId}/pin`, { method: 'POST', body: {} });
  assert.equal(competitorPinned.response.status, 201);
  const originalGraph = await request(`/api/applets/${sessionId}/graph/runtime`);
  const forgedGraphSeed = await request(`/api/applets/${competitorId}/graph/seed`, { method: 'POST', body: { snapshot: originalGraph.value.snapshot } });
  assert.equal(forgedGraphSeed.response.status, 400, 'a graph owned by another flow cannot seed this applet');
  assert.equal((await request(`/api/applets/${competitorId}/graph`)).value.snapshot, null, 'rejected graph seeds must not leave partial graph state');
  const competitorState = competitor.value.state;
  const competitorRevisionId = competitorState.document.branches[competitorState.document.defaultBranch];
  const competitorGraph = await FlowGraphRuntime.open(new InMemoryFlowGraphStorageAdapter(), new ActionCapabilityRegistry());
  await competitorGraph.setActiveFlow({ flowId: competitorId, revisionId: competitorRevisionId, screenId: 'overview', screenIds: Object.keys(competitorState.document.revisions[0].screens) });
  const validCompetitorSeed = await request(`/api/applets/${competitorId}/graph/seed`, { method: 'POST', body: { snapshot: competitorGraph.readSnapshot() } });
  assert.equal(validCompetitorSeed.response.status, 200);
  const [mainGraphMetadata, competitorGraphMetadata] = await Promise.all([
    request(`/api/applets/${sessionId}/graph`), request(`/api/applets/${competitorId}/graph`)
  ]);
  assert.equal(mainGraphMetadata.value.snapshot.activeFlow.flowId, sessionId);
  assert.equal(competitorGraphMetadata.value.snapshot.activeFlow.flowId, competitorId);
  const ambiguousCatalog = await request(`/api/catalog/search?query=${encodeURIComponent(broadQuery)}`);
  assert.equal(ambiguousCatalog.value.cacheHit, false, 'saving a new applet invalidates cached catalog rankings');
  assert.equal(ambiguousCatalog.value.candidates.length, 2);
  assert.equal(ambiguousCatalog.value.recommended, null, 'equal lexical matches must not be auto-selected');
  const synonymSearch = await request('/api/catalog/search?query=stock%20control%20dashboard');
  assert.equal(synonymSearch.value.recommended, null, 'lexical search must abstain when synonyms do not match');

  const multiEntityResult = compileSurfaceProposal({
    name: 'Vendor and invoice desk',
    summary: 'Manage customers and invoices with separate reports.',
    screens: [{
      id: 'overview', title: 'Overview',
      intent: "card-[ heading-'Operations';1 table-'Customers';viewModel.customers;'name,segment' table-'Invoices';viewModel.invoices;'code,customer_name,amount' metric-'Customer count';'{{viewModel.customers.length}}';'declared collection' chart-'bar';'Invoice amounts';viewModel.invoices.amount ]"
    }],
    routes: [],
    entities: [
      { name: 'customers', label: 'Customers', fields: [{ name: 'name', type: 'string', required: true }, { name: 'segment', type: 'string', required: true }] },
      { name: 'invoices', label: 'Invoices', fields: [{ name: 'code', type: 'string', required: true }, { name: 'customer_name', type: 'string', required: true }, { name: 'amount', type: 'number', required: true }] }
    ],
    actionBindings: [
      { event: 'customers.create', operation: 'create', entity: 'customers' },
      { event: 'customers.list', operation: 'list', entity: 'customers' },
      { event: 'invoices.create', operation: 'create', entity: 'invoices' },
      { event: 'invoices.report', operation: 'report', entity: 'invoices', filterFields: ['customer_name', 'code'] },
      { event: 'invoices.export', operation: 'export', entity: 'invoices', filterFields: ['customer_name', 'code'] }
    ]
  }, { flowId: 'flow_multi_entity_test' });
  assert.equal(multiEntityResult.valid, true, multiEntityResult.issues.join(' '));
  const multiSessionId = 'session_multi_entity_test';
  const multiCreated = await request('/api/sessions', { method: 'POST', body: { id: multiSessionId, proposal: multiEntityResult.proposal } });
  assert.equal(multiCreated.response.status, 201, JSON.stringify(multiCreated.value));
  const multiRevisionId = multiCreated.value.state.document.branches[multiCreated.value.state.document.defaultBranch];
  const customer = await request(`/api/sessions/${multiSessionId}/action`, { method: 'POST', body: { event: 'customers.create', revisionId: multiRevisionId, invocationId: 'inv_test_create_1', values: { name: 'Acme', segment: 'Strategic' } } });
  assert.equal(customer.response.status, 200, JSON.stringify(customer.value));
  const customerReplay = await request(`/api/sessions/${multiSessionId}/action`, { method: 'POST', body: { event: 'customers.create', revisionId: multiRevisionId, invocationId: 'inv_test_create_1', values: { name: 'Acme', segment: 'Strategic' } } });
  assert.equal(customerReplay.response.status, 200);
  assert.equal(customerReplay.value.replayed, true);
  assert.equal(customerReplay.value.result.id, customer.value.result.id);
  assert.equal(customerReplay.value.viewModel.customers.length, 1, 'replaying one invocation must not duplicate its record');
  const invocationCollision = await request(`/api/sessions/${multiSessionId}/action`, { method: 'POST', body: { event: 'invoices.create', revisionId: multiRevisionId, invocationId: 'inv_test_create_1', values: { code: 'INV-X', customer_name: 'Acme', amount: 999 } } });
  assert.equal(invocationCollision.response.status, 409, 'one invocation ID cannot be reused for a different action in the same session');
  const firstInvoice = await request(`/api/sessions/${multiSessionId}/action`, { method: 'POST', body: { event: 'invoices.create', revisionId: multiRevisionId, invocationId: 'multi_invoice_1', values: { code: 'INV-A', customer_name: 'Acme', amount: 125 } } });
  const secondInvoice = await request(`/api/sessions/${multiSessionId}/action`, { method: 'POST', body: { event: 'invoices.create', revisionId: multiRevisionId, invocationId: 'multi_invoice_2', values: { code: 'INV-B', customer_name: 'Beta', amount: 80 } } });
  assert.equal(firstInvoice.value.viewModel.customers.length, 1);
  assert.equal(firstInvoice.value.viewModel.invoices.length, 1);
  assert.equal(secondInvoice.value.viewModel.invoices.length, 2);
  assert.equal(Object.hasOwn(secondInvoice.value.viewModel, 'items'), false);
  assert.equal(Object.hasOwn(secondInvoice.value.viewModel, 'count'), false);
  const filteredInvoices = await request(`/api/sessions/${multiSessionId}/action`, { method: 'POST', body: { event: 'invoices.report', revisionId: multiRevisionId, values: { customer_name: 'Acme' } } });
  assert.deepEqual(filteredInvoices.value.result.map((row) => row.code), ['INV-A']);
  const invoiceExport = await request(`/api/sessions/${multiSessionId}/action`, { method: 'POST', body: { event: 'invoices.export', revisionId: multiRevisionId, values: { customer_name: 'Acme' } } });
  assert.match(invoiceExport.value.result.csv, /INV-A/);
  assert.doesNotMatch(invoiceExport.value.result.csv, /INV-B/);
  const multiViewModel = (await request(`/api/sessions/${multiSessionId}/data?revisionId=${multiRevisionId}`)).value.viewModel;
  assert.equal(multiViewModel.customers[0].name, 'Acme');
  assert.equal(multiViewModel.invoices.length, 2);
  assert.equal(Object.hasOwn(multiViewModel, 'chart'), false);

  const oldMultiRevision = multiCreated.value.state.document.revisions[0];
  const newMultiRevisionId = 'multi_entity_rev_2';
  const updatedMultiState = {
    ...multiCreated.value.state,
    document: {
      ...multiCreated.value.state.document,
      revisions: [...multiCreated.value.state.document.revisions, { ...structuredClone(oldMultiRevision), id: newMultiRevisionId, parentIds: [multiRevisionId], createdAt: new Date().toISOString(), summary: 'Stale action check' }],
      branches: { ...multiCreated.value.state.document.branches, [multiCreated.value.state.document.defaultBranch]: newMultiRevisionId }
    },
    bindingsByRevision: { ...multiCreated.value.state.bindingsByRevision, [newMultiRevisionId]: structuredClone(multiCreated.value.state.bindingsByRevision[multiRevisionId]) },
    entitiesByRevision: { ...multiCreated.value.state.entitiesByRevision, [newMultiRevisionId]: structuredClone(multiCreated.value.state.entitiesByRevision[multiRevisionId]) }
  };
  assert.equal((await request(`/api/sessions/${multiSessionId}`, { method: 'PUT', body: { state: updatedMultiState, expectedBaseRevisionId: multiRevisionId } })).response.status, 200);
  const staleWrite = await request(`/api/sessions/${multiSessionId}/action`, { method: 'POST', body: { event: 'invoices.create', revisionId: multiRevisionId, invocationId: 'multi_stale_write', values: { code: 'INV-STALE', customer_name: 'Acme', amount: 999 } } });
  assert.equal(staleWrite.response.status, 409);
  const afterStaleWrite = await request(`/api/sessions/${multiSessionId}/data?revisionId=${newMultiRevisionId}`);
  assert.equal(afterStaleWrite.value.viewModel.invoices.length, 2, 'stale actions must not change host records');
});

test('refining and restoring a session create immutable history and preserve bindings', () => {
  const initial = createMockProposal('Build a planning interface');
  const first = initial.document.revisions[0];
  const capabilities = new ActionCapabilityRegistry();
  initial.actionBindings.forEach((binding) => capabilities.register(binding.event));
  const runtime = new FlowRuntime(initial.document, { validation: { actions: capabilities, requireRegisteredActions: true }, canExtend: () => true });
  const refinement = createMockProposal('Add a clearer summary', initial);
  const proposed = refinement.document.revisions[0];
  const next = runtime.applyPatch({ summary: refinement.summary, upsertScreens: Object.values(proposed.screens), routes: proposed.routes });
  assert.equal(runtime.snapshot().revisions.length, 2);
  assert.equal(next.parentIds[0], first.id);
  const restored = runtime.restore(first.id);
  assert.equal(runtime.snapshot().revisions.length, 3);
  assert.notEqual(restored.id, first.id);
  assert.equal(Object.keys(restored.screens).length, Object.keys(first.screens).length);
});

test('pinned schema migration rolls back atomically and restores archived data under a compatible revision', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'fluid-schema-recovery-'));
  const databasePath = join(directory, 'workspace.sqlite');
  const server = await createWorkspaceServer({ env: {}, databasePath, graphHistoryRetentionDays: 0 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections?.();
    await closed;
    await rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, { method = 'GET', body } = {}) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { response, value: await response.json() };
  }

  const appletId = 'applet_migration_atomic_test';
  const proposalResponse = await request('/api/agent/propose', { method: 'POST', body: { connector: 'mock', prompt: 'Build an inventory app' } });
  assert.equal(proposalResponse.response.status, 200);
  const proposal = proposalResponse.value.proposal;
  proposal.document.id = appletId;
  assert.equal((await request('/api/sessions', { method: 'POST', body: { id: appletId, proposal } })).response.status, 201);
  const sourceRevisionId = proposal.document.branches[proposal.document.defaultBranch];
  const firstRecord = await request(`/api/sessions/${appletId}/action`, { method: 'POST', body: {
    event: 'items.create', revisionId: sourceRevisionId, invocationId: 'migration_create_active',
    values: { name: 'Active row', status: 'Open', quantity: 3 }
  } });
  const archivedRecord = await request(`/api/sessions/${appletId}/action`, { method: 'POST', body: {
    event: 'items.create', revisionId: sourceRevisionId, invocationId: 'migration_create_archived',
    values: { name: 'Archived row', status: 'Done', quantity: 8 }
  } });
  assert.equal(firstRecord.response.status, 200);
  assert.equal(archivedRecord.response.status, 200);
  const archived = await request(`/api/sessions/${appletId}/action`, { method: 'POST', body: {
    event: 'items.archive', revisionId: sourceRevisionId, invocationId: 'migration_archive_row',
    values: { item_id: archivedRecord.value.result.id, expectedVersion: archivedRecord.value.result.version }
  } });
  assert.equal(archived.response.status, 200);
  assert.equal((await request(`/api/sessions/${appletId}/pin`, { method: 'POST', body: {} })).response.status, 201);

  const current = (await request(`/api/applets/${appletId}`)).value.applet;
  const branchName = current.document.defaultBranch;
  const oldEntities = structuredClone(current.entitiesByRevision[sourceRevisionId]);
  const oldBindings = structuredClone(current.bindingsByRevision[sourceRevisionId]);
  const targetRevisionId = 'migration_rev_without_quantity';
  const sourceRevision = current.document.revisions.find((revision) => revision.id === sourceRevisionId);
  const targetRevision = structuredClone(sourceRevision);
  targetRevision.id = targetRevisionId;
  targetRevision.parentIds = [sourceRevisionId];
  targetRevision.createdAt = new Date().toISOString();
  targetRevision.summary = 'Remove the quantity field';
  targetRevision.screens.report.intent = targetRevision.screens.report.intent.replaceAll('viewModel.items.quantity', 'viewModel.items.status');
  const targetEntities = oldEntities.map((entity) => ({
    ...entity,
    fields: entity.name === 'items' ? entity.fields.filter((field) => field.name !== 'quantity') : entity.fields
  }));
  const destructiveState = {
    name: current.name,
    summary: current.summary,
    document: {
      ...current.document,
      revisions: [...current.document.revisions, targetRevision],
      branches: { ...current.document.branches, [current.document.defaultBranch]: targetRevisionId }
    },
    bindingsByRevision: { ...current.bindingsByRevision, [targetRevisionId]: oldBindings },
    entitiesByRevision: { ...current.entitiesByRevision, [targetRevisionId]: targetEntities }
  };
  const deniedDestructiveChange = await request(`/api/applets/${appletId}`, { method: 'PUT', body: { state: destructiveState, expectedBaseRevisionId: sourceRevisionId } });
  assert.equal(deniedDestructiveChange.response.status, 409);
  assert.equal((await request(`/api/applets/${appletId}`)).value.applet.document.branches[branchName], sourceRevisionId);

  const triggerDb = new Database(databasePath);
  triggerDb.exec(`CREATE TRIGGER fail_test_schema_prune BEFORE UPDATE OF data_json ON records WHEN OLD.applet_id='${appletId}' BEGIN SELECT RAISE(ABORT, 'forced test migration failure'); END;`);
  triggerDb.close();
  const rolledBackMigration = await request(`/api/applets/${appletId}`, { method: 'PUT', body: { state: destructiveState, expectedBaseRevisionId: sourceRevisionId, confirmDestructive: true } });
  assert.equal(rolledBackMigration.response.status, 500);
  const rollbackDb = new Database(databasePath);
  const rollbackRows = rollbackDb.prepare('SELECT id,data_json,archived FROM records WHERE applet_id=? AND entity=? ORDER BY id').all(appletId, 'items');
  assert.equal(rollbackDb.prepare('SELECT COUNT(*) AS count FROM record_data_migrations WHERE applet_id=?').get(appletId).count, 0);
  rollbackDb.exec('DROP TRIGGER fail_test_schema_prune;');
  rollbackDb.close();
  assert.equal(rollbackRows.length, 2);
  assert.ok(rollbackRows.every((row) => Object.hasOwn(JSON.parse(row.data_json), 'quantity')));
  assert.equal((await request(`/api/applets/${appletId}`)).value.applet.document.branches[branchName], sourceRevisionId);

  const migrated = await request(`/api/applets/${appletId}`, { method: 'PUT', body: { state: destructiveState, expectedBaseRevisionId: sourceRevisionId, confirmDestructive: true } });
  assert.equal(migrated.response.status, 200, JSON.stringify(migrated.value));
  const migrationList = await request(`/api/applets/${appletId}/data-migrations`);
  assert.equal(migrationList.value.migrations.length, 1);
  const migration = migrationList.value.migrations[0];
  assert.equal(migration.recordCount, 2, 'snapshot includes both active and archived rows');
  const migratedDb = new Database(databasePath);
  const savedSnapshot = JSON.parse(migratedDb.prepare('SELECT snapshot_json FROM record_data_migrations WHERE id=?').get(migration.id).snapshot_json);
  const migratedRows = migratedDb.prepare('SELECT id,data_json,archived,version FROM records WHERE applet_id=? AND entity=? ORDER BY id').all(appletId, 'items');
  const migratedVersions = new Map(migratedRows.map((row) => [row.id, row.version]));
  assert.equal(savedSnapshot.records[0].rows.length, 2);
  assert.ok(savedSnapshot.records[0].rows.find((row) => row.id === archivedRecord.value.result.id).archived);
  assert.equal(savedSnapshot.records[0].rows.find((row) => row.id === archivedRecord.value.result.id).data.quantity, 8);
  assert.equal(migratedRows.length, 2);
  assert.ok(migratedRows.every((row) => !Object.hasOwn(JSON.parse(row.data_json), 'quantity')));
  assert.equal((await request(`/api/applets/${appletId}/data?revisionId=${targetRevisionId}`)).value.viewModel.items[0].name, 'Active row');
  const blockedRestore = await request(`/api/applets/${appletId}/data-migrations/${migration.id}/restore`, { method: 'POST', body: { confirm: true, expectedSchemaHash: migration.sourceSchemaHash } });
  assert.equal(blockedRestore.response.status, 409, 'data restore requires the compatible source schema revision to be active first');

  const restoreRevisionId = 'migration_rev_restore_quantity';
  const restoreRevision = structuredClone(sourceRevision);
  restoreRevision.id = restoreRevisionId;
  restoreRevision.parentIds = [targetRevisionId];
  restoreRevision.createdAt = new Date().toISOString();
  restoreRevision.summary = 'Restore source schema';
  const restoreState = {
    ...destructiveState,
    document: {
      ...destructiveState.document,
      revisions: [...destructiveState.document.revisions, restoreRevision],
      branches: { ...destructiveState.document.branches, [destructiveState.document.defaultBranch]: restoreRevisionId }
    },
    bindingsByRevision: { ...destructiveState.bindingsByRevision, [restoreRevisionId]: oldBindings },
    entitiesByRevision: { ...destructiveState.entitiesByRevision, [restoreRevisionId]: oldEntities }
  };
  assert.equal((await request(`/api/applets/${appletId}`, { method: 'PUT', body: { state: restoreState, expectedBaseRevisionId: targetRevisionId } })).response.status, 200);
  assert.equal((await request(`/api/applets/${appletId}/data?revisionId=${restoreRevisionId}`)).value.viewModel.items[0].quantity, undefined);
  const wrongHash = await request(`/api/applets/${appletId}/data-migrations/${migration.id}/restore`, { method: 'POST', body: { confirm: true, expectedSchemaHash: migration.targetSchemaHash } });
  assert.equal(wrongHash.response.status, 409);
  const missingConfirmation = await request(`/api/applets/${appletId}/data-migrations/${migration.id}/restore`, { method: 'POST', body: { expectedSchemaHash: migration.sourceSchemaHash } });
  assert.equal(missingConfirmation.response.status, 409);
  const restored = await request(`/api/applets/${appletId}/data-migrations/${migration.id}/restore`, { method: 'POST', body: { confirm: true, expectedSchemaHash: migration.sourceSchemaHash } });
  assert.equal(restored.response.status, 200, JSON.stringify(restored.value));
  assert.equal(restored.value.recordCount, 2);
  const afterRestoreDb = new Database(databasePath);
  const restoredRows = afterRestoreDb.prepare('SELECT id,data_json,archived,version FROM records WHERE applet_id=? AND entity=? ORDER BY id').all(appletId, 'items');
  afterRestoreDb.close();
  assert.equal(restoredRows.length, 2);
  assert.ok(restoredRows.every((row) => Object.hasOwn(JSON.parse(row.data_json), 'quantity')));
  assert.ok(restoredRows.every((row) => row.version > migratedVersions.get(row.id)));
  assert.equal(restoredRows.find((row) => row.id === archivedRecord.value.result.id).archived, 1);
  const afterRestore = await request(`/api/applets/${appletId}/data?revisionId=${restoreRevisionId}`);
  assert.equal(afterRestore.value.viewModel.items[0].quantity, 3);
  assert.equal((await request(`/api/applets/${appletId}`)).value.applet.document.branches[branchName], restoreRevisionId, 'data restore does not change the active UI revision');
});

test('saved-flow catalog ranks curated task prompts and abstains on ambiguous or unrelated requests', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'fluid-catalog-eval-'));
  const databasePath = join(directory, 'workspace.sqlite');
  const server = await createWorkspaceServer({ env: {}, databasePath, graphHistoryRetentionDays: 0 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections?.();
    await closed;
    await rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, { method = 'GET', body } = {}) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { response, value: await response.json() };
  }

  const fixtures = [
    { id: 'vendors', name: 'Vendor Invoice Desk', summary: 'Approve vendor invoices and track due payments' },
    { id: 'travel', name: 'Travel Planner', summary: 'Plan itineraries for flights and lodging' },
    { id: 'support', name: 'Customer Support Queue', summary: 'Prioritize incoming customer tickets' },
    { id: 'hiring', name: 'Hiring Pipeline', summary: 'Review candidates interviews and offers' },
    { id: 'research', name: 'Research Briefing', summary: 'Collect sources and write literature summaries' },
    { id: 'budget', name: 'Budget Planner', summary: 'Track household income expenses and savings' }
  ];
  for (const fixture of fixtures) {
    const id = `session_catalog_eval_${fixture.id}`;
    const proposal = createMockProposal(`Build a ${fixture.name}`);
    proposal.name = fixture.name;
    proposal.summary = fixture.summary;
    proposal.document.id = id;
    proposal.document.revisions[0].screens.overview.title = fixture.name;
    const created = await request('/api/sessions', { method: 'POST', body: { id, proposal } });
    assert.equal(created.response.status, 201, JSON.stringify(created.value));
    assert.equal((await request(`/api/sessions/${id}/pin`, { method: 'POST', body: {} })).response.status, 201);
  }

  const positiveQueries = [
    ['show me vendor invoices', 'vendors'],
    ['track payment due dates for vendors', 'vendors'],
    ['plan travel itinerary and hotel', 'travel'],
    ['manage customer support tickets', 'support'],
    ['review candidate interviews and hiring', 'hiring'],
    ['research literature summary', 'research'],
    ['track household expenses and savings', 'budget']
  ];
  const positiveResults = [];
  for (const [query, expectedFixture] of positiveQueries) {
    const result = await request(`/api/catalog/search?query=${encodeURIComponent(query)}`);
    positiveResults.push({ query, expectedFixture, recommendedFixture: result.value.recommended?.flowId?.replace('session_catalog_eval_', '') || null });
  }
  const topOneHits = positiveResults.filter((result) => result.expectedFixture === result.recommendedFixture).length;
  assert.equal(topOneHits, positiveQueries.length, JSON.stringify(positiveResults));

  const abstentionQueries = ['manage invoices and candidates', 'organize sailing lessons'];
  const abstentions = [];
  for (const query of abstentionQueries) {
    const result = await request(`/api/catalog/search?query=${encodeURIComponent(query)}`);
    abstentions.push({ query, recommended: result.value.recommended?.flowId || null, candidates: result.value.candidates.length });
  }
  assert.equal(abstentions[0].recommended, null, 'ambiguous matches must produce no automatic choice');
  assert.ok(abstentions[0].candidates >= 2, 'ambiguous matches should remain visible to the host/user');
  assert.equal(abstentions[1].recommended, null, 'unrelated prompts must not auto-select a saved flow');
  assert.equal(abstentions[1].candidates, 0);
});

test('concurrent local writes honor record versions and coalesce duplicate invocation receipts', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'fluid-action-concurrency-'));
  const databasePath = join(directory, 'workspace.sqlite');
  const server = await createWorkspaceServer({ env: {}, databasePath, graphHistoryRetentionDays: 0 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections?.();
    await closed;
    await rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, { method = 'GET', body } = {}) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { response, value: await response.json() };
  }

  const appletId = 'applet_action_concurrency_test';
  const proposal = createMockProposal('Build a record editor');
  proposal.document.id = appletId;
  assert.equal((await request('/api/sessions', { method: 'POST', body: { id: appletId, proposal } })).response.status, 201);
  const revisionId = proposal.document.branches[proposal.document.defaultBranch];
  const created = await request(`/api/sessions/${appletId}/action`, { method: 'POST', body: {
    event: 'items.create', revisionId, invocationId: 'concurrency_seed_create',
    values: { name: 'Original', status: 'Open', quantity: 1 }
  } });
  assert.equal(created.response.status, 200);
  assert.equal((await request(`/api/sessions/${appletId}/pin`, { method: 'POST', body: {} })).response.status, 201);

  const racedUpdates = await Promise.all(['Update A', 'Update B'].map((name, index) => request(`/api/applets/${appletId}/action`, { method: 'POST', body: {
    event: 'items.update', revisionId, invocationId: `concurrent_update_${index + 1}`,
    values: { item_id: created.value.result.id, expectedVersion: created.value.result.version, name }
  } })));
  assert.deepEqual(racedUpdates.map((result) => result.response.status).sort(), [200, 409]);
  const winningUpdate = racedUpdates.find((result) => result.response.status === 200);
  assert.ok(['Update A', 'Update B'].includes(winningUpdate.value.result.name));
  assert.equal(winningUpdate.value.result.version, created.value.result.version + 1);
  const afterRace = await request(`/api/applets/${appletId}/data?revisionId=${revisionId}`);
  assert.equal(afterRace.value.viewModel.items.length, 1);
  assert.equal(afterRace.value.viewModel.items[0].name, winningUpdate.value.result.name);

  const duplicatePayload = {
    event: 'items.create', revisionId, invocationId: 'concurrent_duplicate_create',
    values: { name: 'Created once', status: 'Open', quantity: 2 }
  };
  const duplicateDeliveries = await Promise.all([
    request(`/api/applets/${appletId}/action`, { method: 'POST', body: duplicatePayload }),
    request(`/api/applets/${appletId}/action`, { method: 'POST', body: duplicatePayload })
  ]);
  assert.deepEqual(duplicateDeliveries.map((result) => result.response.status), [200, 200]);
  assert.equal(duplicateDeliveries.filter((result) => result.value.replayed).length, 1);
  assert.equal(duplicateDeliveries[0].value.result.id, duplicateDeliveries[1].value.result.id);
  const afterDuplicate = await request(`/api/applets/${appletId}/data?revisionId=${revisionId}`);
  assert.equal(afterDuplicate.value.viewModel.items.length, 2, 'concurrent duplicate invocation must not create an extra record');
});

test('malformed updates leave existing session and applet flow heads and records unchanged', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'fluid-invalid-update-'));
  const databasePath = join(directory, 'workspace.sqlite');
  const server = await createWorkspaceServer({ env: {}, databasePath, graphHistoryRetentionDays: 0 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections?.();
    await closed;
    await rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, { method = 'GET', body } = {}) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { response, value: await response.json() };
  }

  const flowId = 'session_malformed_update_test';
  const proposal = createMockProposal('Build a small inventory app');
  proposal.document.id = flowId;
  const createdSession = await request('/api/sessions', { method: 'POST', body: { id: flowId, proposal } });
  assert.equal(createdSession.response.status, 201);
  const branchName = createdSession.value.state.document.defaultBranch;
  const revisionId = createdSession.value.state.document.branches[branchName];
  const createdRecord = await request(`/api/sessions/${flowId}/action`, { method: 'POST', body: {
    event: 'items.create', revisionId, invocationId: 'invalid_update_seed',
    values: { name: 'Keep this record', status: 'Open', quantity: 2 }
  } });
  assert.equal(createdRecord.response.status, 200);

  const malformedSessionState = structuredClone(createdSession.value.state);
  malformedSessionState.bindingsByRevision[revisionId] = [null];
  const rejectedSessionUpdate = await request(`/api/sessions/${flowId}`, { method: 'PUT', body: { state: malformedSessionState } });
  assert.equal(rejectedSessionUpdate.response.status, 400);
  assert.ok(Array.isArray(rejectedSessionUpdate.value.issues) && rejectedSessionUpdate.value.issues.length > 0);
  const sessionAfterReject = await request(`/api/sessions/${flowId}/data?revisionId=${revisionId}`);
  assert.equal(sessionAfterReject.value.viewModel.items.length, 1);
  assert.equal(sessionAfterReject.value.viewModel.items[0].name, 'Keep this record');

  assert.equal((await request(`/api/sessions/${flowId}/pin`, { method: 'POST', body: {} })).response.status, 201);
  const applet = (await request(`/api/applets/${flowId}`)).value.applet;
  const malformedAppletState = {
    name: applet.name, summary: applet.summary, document: structuredClone(applet.document),
    bindingsByRevision: structuredClone(applet.bindingsByRevision), entitiesByRevision: structuredClone(applet.entitiesByRevision)
  };
  malformedAppletState.bindingsByRevision[revisionId] = [null];
  const rejectedAppletUpdate = await request(`/api/applets/${flowId}`, { method: 'PUT', body: { state: malformedAppletState } });
  assert.equal(rejectedAppletUpdate.response.status, 400);
  assert.ok(Array.isArray(rejectedAppletUpdate.value.issues) && rejectedAppletUpdate.value.issues.length > 0);
  const appletAfterReject = (await request(`/api/applets/${flowId}`)).value.applet;
  assert.equal(appletAfterReject.document.branches[branchName], revisionId);
  const appletDataAfterReject = await request(`/api/applets/${flowId}/data?revisionId=${revisionId}`);
  assert.equal(appletDataAfterReject.value.viewModel.items.length, 1);
  assert.equal(appletDataAfterReject.value.viewModel.items[0].name, 'Keep this record');
});

