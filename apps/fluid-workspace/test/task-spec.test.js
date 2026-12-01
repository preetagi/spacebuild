import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FlowRuntime } from 'zero-dom-virtual-layout';
import { compileTaskSpec, taskSpecSchema, taskSpecPrompt } from '../task-spec.js';
import { proposeFlow } from '../agent.js';
import { createWorkspaceServer } from '../server.js';
import { kneePainTaskSpec, taskSpecs } from './fixtures/task-specs.js';

test('task compiler derives complete local routes across unrelated schemas', () => {
  for (const spec of taskSpecs) {
    const result = compileTaskSpec(spec);
    assert.equal(result.valid, true, result.issues.join(' '));
    const flow = new FlowRuntime(result.proposal.document);
    const name = spec.initialResource;
    assert.equal(flow.resolve({ screenId: `${name}.create`, name: `${name}.create` }).status, 'unhandled');
    assert.equal(flow.resolve({ screenId: `${name}.create`, name: `${name}.create.succeeded` }).screen.id, `${name}.list`);
    assert.equal(flow.resolve({ screenId: `${name}.list`, name: `${name}.get.succeeded` }).screen.id, `${name}.detail`);
    assert.equal(Object.keys(flow.currentRevision().screens).length, 3);
  }
});

test('compiler rejects invented operations and disconnected resources, and preserves explicit unsupported outcomes', () => {
  for (const mutate of [spec => spec.resources[0].operations.push('send_money'), spec => spec.resources[0].source = 'google_tasks', spec => spec.resources[0].fields[0].type = 'code']) {
    const spec = structuredClone(taskSpecs[0]); mutate(spec);
    assert.equal(compileTaskSpec(spec).valid, false);
  }
  assert.equal(taskSpecSchema().properties.resources.items.anyOf.length, 1);
  const blocked = compileTaskSpec({ ...taskSpecs[0], resources: [], initialResource: 'none', status: 'unsupported', summary: 'Connect an authorized CRM first.' });
  assert.equal(blocked.failureKind, 'unsupported');
});

test('bounded numeric task fields compile to a native slider and reject invalid bounds', () => {
  const result = compileTaskSpec(kneePainTaskSpec);
  assert.equal(result.valid, true, result.issues.join(' '));
  const create = result.proposal.document.revisions[0].screens['knee_checkins.create'];
  assert.match(create.intent, /range-'Pain score \(0 = no pain, 10 = worst pain\)';pain_score;0;10;0;1/);
  assert.match(create.intent, /input-'Reported_on';reported_on;date/);
  assert.doesNotMatch(create.intent, /YYYY-MM-DD/, 'native date control owns formatting instead of asking the user to learn it');
  for (const change of [
    field => { field.minimum = 11; },
    field => { field.maximum = 0; },
    field => { field.minimum = 1; delete field.maximum; },
    field => { field.step = 0; },
    field => { field.type = 'string'; }
  ]) {
    const spec = structuredClone(kneePainTaskSpec), pain = spec.resources[0].fields[1]; change(pain);
    assert.equal(compileTaskSpec(spec).valid, false);
  }
  assert.match(taskSpecPrompt(), /numeric minimum and maximum/);
  assert.match(taskSpecPrompt(), /required date field and a required typed measure field/);
  assert.match(taskSpecPrompt(), /include the create operation/);
  assert.match(taskSpecPrompt(), /use initialView create/);
  assert.match(taskSpecPrompt(), /Do not invent units, labels, or limits/);
  assert.match(taskSpecPrompt(), /unsupported conclusions or recommendations/);
  assert.match(taskSpecPrompt(), /date-grouped average report/);
});

test('initial agent request uses a compact task contract without screen grammar or disconnected provider instructions', async () => {
  let calls = 0;
  const result = await proposeFlow({ prompt: 'Track office equipment', apiKey: 'synthetic-test-only', model: 'test/task', fetchImpl: async (url, init) => {
    if (url.endsWith('/endpoints')) return Response.json({ data: { endpoints: [{ supported_parameters: ['response_format', 'structured_outputs'] }] } });
    calls++;
    const request = JSON.parse(init.body);
    assert.equal(request.response_format.json_schema.name, 'fluid_task_spec');
    assert.equal(request.messages.some(message => message.content.includes('SCREEN INTENT GRAMMAR')), false);
    assert.equal(request.messages.some(message => message.content.includes('google_calendar')), false);
    return Response.json({ choices: [{ message: { content: JSON.stringify(taskSpecs[0]) }, finish_reason: 'stop' }] });
  } });
  assert.equal(calls, 1);
  assert.equal(result.valid, true, result.issues.join(' '));
  assert.equal(result.timings.responseMode, 'task');
  assert.equal(result.compilation.screens, 3);
});

test('JSON-object-only endpoint receives the TaskSpec schema in prompt and still compiles locally', async () => {
  let completionCalls = 0;
  const result = await proposeFlow({ prompt: 'Track office equipment', apiKey: 'synthetic-test-only', model: 'test/json-only-task', fetchImpl: async (url, init) => {
    if (url.endsWith('/endpoints')) return Response.json({ data: { endpoints: [{ supported_parameters: ['response_format', 'reasoning'] }] } });
    completionCalls++;
    const request = JSON.parse(init.body);
    assert.deepEqual(request.response_format, { type: 'json_object' });
    assert.deepEqual(request.reasoning, { exclude: true });
    assert.equal(request.provider.require_parameters, true);
    assert.equal(request.tools, undefined);
    const schemaMessage = request.messages.find(message => message.content.startsWith('Return one JSON object matching this schema exactly.'));
    assert.deepEqual(JSON.parse(schemaMessage.content.split('\n').slice(1).join('\n')), taskSpecSchema());
    return Response.json({ choices: [{ message: { content: JSON.stringify(taskSpecs[0]) }, finish_reason: 'stop' }] });
  } });
  assert.equal(completionCalls, 1);
  assert.equal(result.valid, true, result.issues.join(' '));
  assert.equal(result.timings.outputMode, 'json');
  assert.equal(result.timings.schemaTransport, 'prompt');
});

test('compiled task executes typed CRUD with read-back and rejects bad writes before mutation', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'fluid-compiled-'));
  const server = await createWorkspaceServer({ env: {}, databasePath: join(directory, 'workspace.sqlite') });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { const done = new Promise(resolve => server.close(resolve)); server.closeAllConnections(); await done; await rm(directory, { recursive: true, force: true }); });
  const request = async (path, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const spec = structuredClone(taskSpecs[0]);
  spec.resources[0].reports = [{ id: 'lowstock', label: 'Low stock', query: { where: [{ field: 'quantity', op: 'lt', value: 3 }], timeZone: 'UTC', groupBy: null, aggregates: [], orderBy: [], offset: 0, limit: 1 } }];
  const checked = compileTaskSpec(spec, { flowId: 'compiled_test' });
  assert.equal(checked.valid, true, checked.issues.join(' '));
  const proposal = checked.proposal;
  assert.equal((await request('/api/sessions', { id: 'compiled_test', proposal })).status, 201);
  const revisionId = proposal.document.revisions[0].id;
  let sequence = 0;
  const action = (event, values) => request('/api/sessions/compiled_test/action', { event, values, revisionId, invocationId: `compiled_${++sequence}` });
  assert.equal((await action('assets.create', { name: '  ', quantity: 1, location: 'HQ' })).status, 400);
  assert.equal((await action('assets.list', {})).data.result.length, 0);
  const created = await action('assets.create', { name: 'Chair', quantity: '2', location: 'HQ' });
  assert.equal(created.status, 200, JSON.stringify(created));
  assert.equal(created.data.result.quantity, 2);
  const id = created.data.result.id;
  const report = await action('report.assets_lowstock', {});
  assert.equal(report.status, 200, JSON.stringify(report));
  assert.equal(report.data.result[0].id, id);
  assert.equal(report.data.viewModel.reportInfo.assets_lowstock.matched, 1);
  assert.equal((await action('report.assets_lowstock', { _reportOffset: 1 })).data.result.length, 0);
  assert.equal((await action('report.assets_lowstock', { _reportOffset: -1 })).status, 400);
  assert.match((await action('export.assets_lowstock', {})).data.result.csv, /Chair/);
  const updated = await action('assets.update', { id, expectedVersion: 1, quantity: '4' });
  assert.equal(updated.status, 200, JSON.stringify(updated));
  assert.equal((await action('assets.get', { id })).data.result.quantity, 4);
  assert.equal((await request('/api/sessions/compiled_test/data')).data.viewModel.reports.assets_lowstock.length, 0);
  assert.equal((await action('assets.update', { id, expectedVersion: 1, quantity: 99 })).status, 409);
  assert.equal((await action('assets.archive', { id, expectedVersion: 2 })).status, 200);
  assert.equal((await action('assets.list', {})).data.result.length, 0);
});

test('knee check-in task saves bounded scores and reports monthly trends through host CRUD', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'fluid-knee-checkins-'));
  const server = await createWorkspaceServer({ env: {}, databasePath: join(directory, 'workspace.sqlite') });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { const done = new Promise(resolve => server.close(resolve)); server.closeAllConnections(); await done; await rm(directory, { recursive: true, force: true }); });
  const request = async (path, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  const compiled = compileTaskSpec(kneePainTaskSpec, { flowId: 'knee_checkins_test' });
  assert.equal(compiled.valid, true, compiled.issues.join(' '));
  const proposal = compiled.proposal;
  assert.equal((await request('/api/sessions', { id: 'knee_checkins_test', proposal })).status, 201);
  const revisionId = proposal.document.revisions[0].id;
  let sequence = 0;
  const action = (event, values) => request('/api/sessions/knee_checkins_test/action', { event, values, revisionId, invocationId: `knee_${++sequence}` });
  const fields = { reported_on: '2026-11-06', pain_score: 11, activity: 'Walking', notes: '' };
  assert.equal((await action('knee_checkins.create', fields)).status, 400);
  assert.equal((await action('knee_checkins.list', {})).data.result.length, 0);
  assert.equal((await action('knee_checkins.create', { ...fields, pain_score: 4.5 })).status, 400);
  const first = await action('knee_checkins.create', { ...fields, pain_score: '6' });
  assert.equal(first.status, 200, JSON.stringify(first));
  assert.equal(first.data.result.pain_score, 6);
  const second = await action('knee_checkins.create', { ...fields, reported_on: '2026-11-07', pain_score: '4', activity: 'Rest' });
  assert.equal(second.status, 200, JSON.stringify(second));
  const trend = await action('report.knee_checkins_monthly', {});
  assert.equal(trend.status, 200, JSON.stringify(trend));
  assert.equal(trend.data.result.length, 1);
  assert.equal(trend.data.result[0].reported_on, '2026-11');
  assert.equal(trend.data.result[0].average_pain, 5);
  assert.equal(trend.data.result[0].check_ins, 2);
  assert.equal((await action('knee_checkins.update', { id: first.data.result.id, expectedVersion: 1, pain_score: '-1' })).status, 400);
  assert.equal((await action('knee_checkins.get', { id: first.data.result.id })).data.result.pain_score, 6);
});
