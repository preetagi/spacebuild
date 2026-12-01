import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { ResourceStore } from '../resources/store.js';
import { createWorkspaceServer } from '../server.js';
import { createVercelRequestHandler } from '../vercel-handler.js';

const configFile = process.env.FLUID_RESOURCE_TEST_CONFIG;
const skip = configFile ? false : 'Set FLUID_RESOURCE_TEST_CONFIG to an isolated PostgreSQL connection JSON file.';
async function host(t, directory, options = {}) {
  const { vercelRewrites = false, ...serverOptions } = options;
  const config = JSON.parse(await readFile(configFile, 'utf8'));
  const resourceConnectionConfig = Object.fromEntries(['connectionString', 'host', 'port', 'database', 'user', 'password', 'ssl'].filter(key => config[key] !== undefined).map(key => [key, config[key]]));
  let providerCalls = 0;
  const server = await createWorkspaceServer({ env: {}, databasePath: join(directory, 'workspace.sqlite'), resourceConnectionConfig, agentFetchImpl: async () => { providerCalls++; throw new Error('Mock assistant must not call a provider'); }, ...serverOptions });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { const closed = new Promise(resolve => server.close(resolve)); server.closeAllConnections(); await closed; });
  if (vercelRewrites) {
    const config = JSON.parse(await readFile(new URL('../../../vercel.json', import.meta.url), 'utf8'));
    const rewrite = config.rewrites.find(rule => rule.source.startsWith('/api/:'));
    const captureName = rewrite.source.match(/:([\w]+)\*/)[1];
    const handler = createVercelRequestHandler(() => server);
    const transport = createServer((request, response) => {
      const original = new URL(request.url, base);
      const capture = original.pathname.slice('/api/'.length);
      const target = new URL(rewrite.destination.replace(`:${captureName}*`, capture), base);
      for (const [key, value] of original.searchParams) target.searchParams.append(key, value);
      // Match the named-capture query forwarding observed on hosted Vercel.
      target.searchParams.append(captureName, capture);
      request.url = target.pathname + target.search;
      return handler(request, response);
    });
    await new Promise(resolve => transport.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${transport.address().port}`;
    t.after(async () => { const closed = new Promise(resolve => transport.close(resolve)); transport.closeAllConnections(); await closed; });
  }
  const api = async (path, value, extraHeaders = {}) => {
    const response = await fetch(base + '/api/assistant' + path, value === undefined ? { headers: extraHeaders } : { method: 'POST', headers: { 'Content-Type': 'application/json', ...extraHeaders }, body: JSON.stringify(value) });
    return { status: response.status, body: await response.json() };
  };
  return { api, base, server, providerCalls: () => providerCalls };
}
const key = () => `http_${randomUUID().replaceAll('-', '')}`;
const selectedInstance = (bootstrap, name = 'today') => bootstrap.instances.find(item => item.applet.id.endsWith('/' + name)) || bootstrap.instances[0];
function command(bootstrap, operation, target, input, version = null, request_key = key()) {
  return { request_key, instance_id: selectedInstance(bootstrap).instance_id, run_id: null, operation: bootstrap.operation_pins[operation], target, expected_version: version, input };
}

test('assistant HTTP: shared resources, replay ordering, conflict, validation, context and private package export', { skip }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'flow-assistant-http-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const h = await host(t, directory);
  const bootstrap = await h.api('/bootstrap');
  assert.equal(bootstrap.status, 200, JSON.stringify(bootstrap.body));
  const b = bootstrap.body;
  assert.ok(b.actor_id.startsWith('usr_'));
  assert.ok(b.instances.length >= 2);
  const today = selectedInstance(b), review = selectedInstance(b, 'weekly-review');
  assert.notEqual(today.instance_id, review.instance_id);
  assert.deepEqual(today.datasets[0].collection, review.datasets[0].collection);
  const title = `Private HTTP commitment ${randomUUID()}`;
  const proposal = command(b, 'create', b.collection_ref, { title, notes: 'Private material must not be published', due: { date: '2026-11-01', time_zone: 'UTC' } });
  const created = await h.api('/commands', proposal);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  let context = await h.api('/context');
  assert.equal(context.status, 200, JSON.stringify(context.body));
  const resource = context.body.resources.items.find(item => item.state.title === title);
  assert.ok(resource, JSON.stringify(context.body));
  assert.equal(resource.record_version, 1);
  assert.ok(['unavailable', 'denied'].includes(context.body.calendar.availability), 'Disconnected calendar must not look available and empty');
  assert.notEqual(context.body.calendar.completeness, 'complete');
  const complete = command(b, 'complete', resource.ref, {}, 1);
  assert.equal((await h.api('/commands', complete)).status, 200);
  // Original version is now stale, but exact replay must resolve before that precondition.
  assert.equal((await h.api('/commands', complete)).status, 200);
  const changedReplay = { ...complete, input: {}, expected_version: 2 };
  assert.equal((await h.api('/commands', changedReplay)).status, 409);
  assert.equal((await h.api('/commands', command(b, 'reschedule', resource.ref, { due: null }, 1))).status, 409);
  context = await h.api('/context');
  const completed = context.body.resources.items.find(item => item.ref.resource_id === resource.ref.resource_id);
  assert.equal(completed.state.status, 'completed');
  assert.equal(completed.record_version, 2, 'Replay and rejected stale writes must not add versions');
  const before = context.body.resources.items.length;
  const foreignTarget = { ...resource.ref, tenant_id: 'ten_unrelated001', workspace_id: 'wsp_unrelated001' };
  assert.equal((await h.api('/commands', command(b, 'complete', foreignTarget, {}, 2))).status, 404);
  const forgedPin = { ...proposal, request_key: key(), operation: { ...proposal.operation, sha256: '0'.repeat(64) } };
  assert.equal((await h.api('/commands', forgedPin)).status, 409);
  const injected = { ...proposal, request_key: key(), actor_id: 'usr_forged0001' };
  assert.equal((await h.api('/commands', injected)).status, 400);
  assert.equal((await h.api('/commands', { ...proposal, request_key: key(), input: { title: '  ', notes: '', due: null } })).status, 400);
  assert.equal((await h.api('/commands', { ...proposal, request_key: key(), input: { title: 'Impossible date', notes: '', due: { date: '2026-02-30', time_zone: 'UTC' } } })).status, 400);
  assert.equal((await h.api('/context')).body.resources.items.length, before);
  const crossSite = await h.api('/commands', proposal, { Origin: 'https://untrusted.example' });
  assert.equal(crossSite.status, 403);
  const duplicateKey = await fetch(h.base + '/api/assistant/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"request_key":"duplicate_key_0001","request_key":"different_key_0001"}' });
  assert.equal(duplicateKey.status, 400, 'Duplicate JSON keys must fail before the request becomes an action');
  const exported = await h.api('/packages/export', { instance_id: today.instance_id });
  assert.equal(exported.status, 200, JSON.stringify(exported.body));
  assert.equal(typeof exported.body.source, 'string');
  for (const privateValue of [title, resource.ref.resource_id, b.actor_id, 'Private material must not be published']) assert.equal(exported.body.source.includes(privateValue), false, `Export leaked ${privateValue}`);
  const installed = await h.api('/packages/install', { source: exported.body.source, collection_ref: b.collection_ref });
  assert.equal(installed.status, 201, JSON.stringify(installed.body));
  assert.equal((await h.api('/context')).body.resources.items.length, before, 'Installing a view must not duplicate business data');
  const badPackage = await h.api('/packages/install', { source: exported.body.source.replace('flow.core/commitment', 'malicious/unknown-resource'), collection_ref: b.collection_ref });
  assert.ok(badPackage.status >= 400, JSON.stringify(badPackage));
  assert.equal(h.providerCalls(), 0, 'Known operations and mock planning must not contact a model provider');
});

test('assistant HTTP: mock planning checkpoints survive server restart without duplicating resources', { skip }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'flow-assistant-resume-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const h = await host(t, directory);
  const b = (await h.api('/bootstrap')).body;
  assert.equal((await h.api('/commands', command(b, 'create', b.collection_ref, { title: 'Resume commitment', notes: '', due: null }))).status, 200);
  const planned = await h.api('/ask', { prompt: 'Help me prepare for tomorrow and show a weekly review', connector: 'mock', time_zone: 'UTC' });
  assert.equal(planned.status, 200, JSON.stringify(planned.body));
  assert.ok(planned.body.run?.id?.startsWith('run_'), JSON.stringify(planned.body));
  const runId = planned.body.run.id;
  const refined = await h.api('/ask', { prompt: 'Show this as a weekly review', connector: 'mock', time_zone: 'UTC', run_id: runId });
  assert.equal(refined.status, 200, JSON.stringify(refined.body));
  assert.equal(refined.body.run.id, runId, 'Refinement must preserve the selected execution identity');
  assert.equal((await h.api('/runs')).body.runs.length, 1, 'Refinement must not create a duplicate execution');
  const checkpoint = { view: 'weekly-review', focus: 'open', sections: ['metrics', 'commitments', 'calendar'] };
  const saved = await h.api('/checkpoint', { run_id: runId, checkpoint });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const stopped = new Promise(resolve => h.server.close(resolve)); h.server.closeAllConnections(); await stopped;
  const reopened = await host(t, directory);
  const context = await reopened.api('/context');
  assert.equal(context.status, 200, JSON.stringify(context.body));
  assert.equal(context.body.resources.items.filter(item => item.state.title === 'Resume commitment').length, 1);
  const runs = await reopened.api('/runs');
  assert.equal(runs.status, 200, JSON.stringify(runs.body));
  const items = Array.isArray(runs.body) ? runs.body : runs.body.runs;
  const run = items.find(item => item.id === runId);
  assert.ok(run, JSON.stringify(runs.body));
  assert.deepEqual(run.checkpoint, checkpoint);
  assert.equal(h.providerCalls() + reopened.providerCalls(), 0);
});


test('assistant HTTP: calendar coverage, partial failures and account-qualified identity', { skip }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'flow-assistant-calendar-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let mode = 'empty', account = 'provider_account_A';
  const event = { id: 'same_provider_event_id', summary: 'Meeting', start: { dateTime: '2026-11-01T10:00:00Z', timeZone: 'UTC' }, end: { dateTime: '2026-11-01T10:30:00Z' } };
  const h = await host(t, directory, { assistantCalendarReadImpl: async () => {
    if (mode === 'timeout') throw new Error('Synthetic provider timeout');
    return { account_id: account, container_id: 'primary', events: mode === 'empty' ? [] : mode === 'partial' ? [event, { id: 'broken' }] : [event] };
  } });
  const empty = await h.api('/context');
  assert.equal(empty.status, 200, JSON.stringify(empty.body));
  assert.equal(empty.body.calendar.availability, 'available');
  assert.equal(empty.body.calendar.completeness, 'complete');
  assert.deepEqual(empty.body.calendar.items, []);
  mode = 'partial';
  const partial = (await h.api('/context')).body.calendar;
  assert.equal(partial.availability, 'available');
  assert.equal(partial.completeness, 'partial');
  assert.equal(partial.items.length, 1);
  mode = 'event';
  const first = (await h.api('/context')).body.calendar.items[0];
  account = 'provider_account_B';
  const second = (await h.api('/context')).body.calendar.items[0];
  assert.notEqual(first.source.account_binding_id, second.source.account_binding_id, 'Reconnecting another provider account must create a distinct source binding');
  assert.notEqual(first.ref.resource_id, second.ref.resource_id, 'Same provider event/calendar IDs across accounts are distinct identities');
  mode = 'timeout';
  const timedOut = (await h.api('/context')).body.calendar;
  assert.equal(timedOut.availability, 'unavailable');
  assert.equal(timedOut.completeness, 'unknown');
  assert.equal(timedOut.freshness, 'unknown');
});


test('assistant HTTP: explicit shared selection, reader denial, revocation and personal-calendar boundary', { skip }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'flow-assistant-shared-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let calendarReads = 0;
  const h = await host(t, directory, { assistantCalendarReadImpl: async () => { calendarReads++; return { account_id: 'personal_provider_account', container_id: 'primary', events: [] }; } });
  const personal = (await h.api('/bootstrap')).body;
  assert.equal((await h.api('/context')).body.calendar.availability, 'available');
  const config = JSON.parse(await readFile(configFile, 'utf8'));
  const namespace = `flow_${createHash('sha256').update(join(directory, 'workspace.sqlite')).digest('hex').slice(0, 16)}`;
  const fixture = await ResourceStore.open({ connectionConfig: config, namespace });
  t.after(() => fixture.close());
  // Trusted fixture setup creates a second identity; the HTTP client still has only
  // its server-established development identity. No authentication bypass is added.
  const owner = await fixture.bootstrap('usr_fixture_owner01');
  const ownerCtx = { actor_id: owner.actor_id, ...owner.scope };
  const create = command(owner, 'create', owner.collection_ref, { title: 'Shared fixture commitment', notes: '', due: null });
  await fixture.command(ownerCtx, create);
  await fixture.grant(ownerCtx, { collection_ref: owner.collection_ref, actor_id: personal.actor_id, role: 'reader' });
  const selection = new URLSearchParams(owner.collection_ref).toString();
  const selected = await h.api('/bootstrap?' + selection);
  assert.equal(selected.status, 200, JSON.stringify(selected.body));
  assert.equal(selected.body.collection_role, 'reader');
  assert.deepEqual(selected.body.collection_ref, owner.collection_ref);
  const readsBeforeShared = calendarReads;
  const shared = await h.api('/context?' + selection);
  assert.equal(shared.status, 200, JSON.stringify(shared.body));
  assert.equal(shared.body.resources.items[0].state.title, 'Shared fixture commitment');
  assert.equal(calendarReads, readsBeforeShared, "Selecting another workspace must not read the actor's private calendar");
  assert.equal(shared.body.calendar.availability, 'denied');
  const write = command(selected.body, 'create', owner.collection_ref, { title: 'Forbidden reader write', notes: '', due: null });
  write.operation = owner.operation_pins.create;
  assert.equal((await h.api('/commands?' + selection, write)).status, 404);
  const escalate = await h.api('/grants?' + selection, { collection_ref: owner.collection_ref, actor_id: personal.actor_id, role: 'writer' });
  assert.ok(escalate.status >= 400, JSON.stringify(escalate.body));
  const deniedRun = await h.api('/ask?' + selection, { prompt: 'Remember to send the proposal tomorrow', connector: 'mock', time_zone: 'UTC' });
  assert.equal(deniedRun.status, 200, JSON.stringify(deniedRun.body));
  assert.notEqual(deniedRun.body.plan.view, 'capture', 'Read-only actor must not be offered a writable capture operation');
  const sharedGrammar=await h.api('/grammar?topic=full&'+selection);
  assert.equal(sharedGrammar.status,200,JSON.stringify(sharedGrammar.body));
  assert.equal(sharedGrammar.body.policy.can_write,false);
  assert.equal(sharedGrammar.body.policy.calendar_allowed,false);
  assert.equal(sharedGrammar.body.actions.some(action=>action.name==='nav.capture'||action.name.startsWith('commitment.')),false);
  assert.equal(sharedGrammar.body.bindings.collections.meetings,undefined);
  assert.equal(calendarReads,readsBeforeShared,'Grammar discovery must not call a personal data source');
  await fixture.revoke(ownerCtx, { collection_ref: owner.collection_ref, actor_id: personal.actor_id });
  assert.equal((await h.api('/context?' + selection)).status, 404, 'Revocation must take effect for subsequent HTTP retrieval');
  assert.equal((await h.api('/commands?' + selection, write)).status, 404);
  const guessed = new URLSearchParams({ tenant_id: 'ten_guessed0001', workspace_id: 'wsp_guessed0001', collection_id: 'col_guessed0001' });
  const denied = await h.api('/bootstrap?' + guessed);
  assert.equal(denied.status, 404);
  assert.equal(JSON.stringify(denied.body).includes('Shared fixture commitment'), false);
});

test('assistant legacy import is explicit, repeat-safe, atomic on invalid records, and preserves the SQLite source', {skip},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'flow-assistant-legacy-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const h=await host(t,directory);await h.api('/bootstrap');
  const {createMockProposal}=await import('../agent.js');
  const {proposalToState}=await import('../domain.js');
  const {default:Database}=await import('better-sqlite3');
  const state=proposalToState(createMockProposal('A local tracker'));
  const db=new Database(join(directory,'workspace.sqlite'));t.after(()=>db.close());
  const timestamp=new Date().toISOString(),appletId='legacy_import_fixture';
  db.prepare('INSERT INTO applets(id,name,summary,document_json,bindings_json,entities_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(appletId,state.name,state.summary,JSON.stringify(state.document),JSON.stringify(state.bindingsByRevision),JSON.stringify(state.entitiesByRevision),timestamp,timestamp);
  const head=state.document.branches[state.document.defaultBranch];
  const entity=state.entitiesByRevision[head][0];
  const field=entity.fields.find(field=>field.type==='string');
  const insert=db.prepare('INSERT INTO records(applet_id,entity,id,data_json,archived,version,created_at,updated_at) VALUES(?,?,?,?,0,1,?,?)');
  const original=JSON.stringify({[field.name]:'Legacy commitment'});
  insert.run(appletId,entity.name,'legacy_good',original,timestamp,timestamp);
  insert.run(appletId,entity.name,'legacy_bad',JSON.stringify({[field.name]:'  '}),timestamp,timestamp);
  const request={applet_id:appletId,entity:entity.name,title_field:field.name,time_zone:'UTC'};
  const invalid=await h.api('/import-legacy',request);assert.equal(invalid.status,400,JSON.stringify(invalid.body));
  assert.equal((await h.api('/context')).body.resources.items.length,0,'Invalid batch must not partially copy valid rows');
  db.prepare('DELETE FROM records WHERE applet_id=? AND id=?').run(appletId,'legacy_bad');
  const imported=await h.api('/import-legacy',request);assert.equal(imported.status,200,JSON.stringify(imported.body));assert.equal(imported.body.imported,1);
  const repeated=await h.api('/import-legacy',request);assert.equal(repeated.body.imported,0);
  assert.equal((await h.api('/context')).body.resources.items.length,1);
  assert.equal(db.prepare('SELECT data_json FROM records WHERE applet_id=? AND id=?').get(appletId,'legacy_good').data_json,original);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM applets WHERE id=?').get(appletId).count,1);
});

test('Vercel generated-app HTTP actions use PostgreSQL while save, reopen, and legacy reads preserve the SQLite app', {skip}, async t => {
  const directory=await mkdtemp(join(tmpdir(),'flow-assistant-generated-app-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const h=await host(t,directory,{vercelRewrites:true});
  const {createMockProposal}=await import('../agent.js');
  const app_id=`session_${randomUUID().replaceAll('-','')}`;
  const proposal=createMockProposal('A generic saved items tracker');
  const createdSession=await fetch(h.base+'/api/sessions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:app_id,proposal})});
  assert.equal(createdSession.status,201);
  const state=(await createdSession.json()).state;
  const revision_id=state.document.branches[state.document.defaultBranch];
  const entity=state.entitiesByRevision[revision_id][0];
  const bindings=state.bindingsByRevision[revision_id];
  const createBinding=bindings.find(binding=>binding.operation==='create');
  const values=Object.fromEntries(entity.fields.filter(field=>field.required).map(field=>[
    field.name,
    field.type==='string'?field.options?.[0]||'Legacy row':field.type==='number'?field.minimum??1:field.type==='boolean'?false:'2026-11-07'
  ]));
  const legacyWrite=await fetch(`${h.base}/api/sessions/${app_id}/action`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({event:createBinding.event,revisionId:revision_id,invocationId:`inv_${randomUUID().replaceAll('-','')}`,values})});
  assert.equal(legacyWrite.status,200,await legacyWrite.text());
  const legacyRecord=(await fetch(`${h.base}/api/sessions/${app_id}/data?revisionId=${encodeURIComponent(revision_id)}`)).json();
  const registered=await h.api('/generated-apps/register',{app_id,state});
  assert.equal(registered.status,201,JSON.stringify(registered.body));
  let data=await h.api(`/generated-apps/${app_id}/data?revision_id=${encodeURIComponent(revision_id)}`);
  assert.equal(data.status,200,JSON.stringify(data.body));
  const invalidQuery=await h.api(`/generated-apps/${app_id}/data?revision_id=${encodeURIComponent(revision_id)}&path=unexpected`);
  assert.equal(invalidQuery.status,400,'Caller query fields must still be rejected after stripping rewrite metadata.');
  assert.equal(data.body.viewModel[entity.name].length,1,'The existing SQLite row is copied on first registration.');
  assert.ok((await legacyRecord).viewModel[entity.name].length===1,'The legacy SQLite row remains readable after import.');

  const pgValues=Object.fromEntries(entity.fields.filter(field=>field.required).map(field=>[
    field.name,
    field.type==='string'?field.options?.[0]||'PostgreSQL row':field.type==='number'?field.minimum??2:field.type==='boolean'?false:'2026-11-08'
  ]));
  const pgWrite=await h.api(`/generated-apps/${app_id}/action`,{revision_id,event:createBinding.event,values:pgValues,invocation_id:`invoke_${randomUUID().replaceAll('-','')}`});
  assert.equal(pgWrite.status,200,JSON.stringify(pgWrite.body));
  assert.equal(pgWrite.body.result[entity.fields[0].name],pgValues[entity.fields[0].name]);
  const pinned=await fetch(`${h.base}/api/sessions/${app_id}/pin`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:[]})});
  assert.equal(pinned.status,201,await pinned.text());
  const stopped=new Promise(resolve=>h.server.close(resolve));h.server.closeAllConnections();await stopped;

  const reopened=await host(t,directory,{vercelRewrites:true});
  const saved=await fetch(`${reopened.base}/api/applets/${app_id}`);
  assert.equal(saved.status,200);
  const savedState=(await saved.json()).applet;
  const repeated=await reopened.api('/generated-apps/register',{app_id,state:savedState});
  assert.equal(repeated.status,201,JSON.stringify(repeated.body));
  data=await reopened.api(`/generated-apps/${app_id}/data?revision_id=${encodeURIComponent(revision_id)}`);
  assert.equal(data.body.viewModel[entity.name].length,2,'PostgreSQL records survive host restart and legacy records are not imported twice.');
  const legacy=await fetch(`${reopened.base}/api/applets/${app_id}/data?revisionId=${encodeURIComponent(revision_id)}`);
  assert.equal(legacy.status,200);
  assert.equal((await legacy.json()).viewModel[entity.name].length,1,'The original app record remains readable from SQLite.');
});

test('durable app creation is idempotent, persists the initial conversation, and never replaces a later revision', {skip}, async t => {
  const directory=await mkdtemp(join(tmpdir(),'flow-assistant-durable-app-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const h=await host(t,directory);
  const {createMockProposal}=await import('../agent.js');
  const id=`session_${randomUUID().replaceAll('-','')}`;
  const proposal=createMockProposal('A durable household tracker');
  const draft=await fetch(`${h.base}/api/sessions`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,proposal})});
  assert.equal(draft.status,201);
  const draftState=(await draft.json()).state;
  const revisionId=draftState.document.branches[draftState.document.defaultBranch];
  const entity=draftState.entitiesByRevision[revisionId][0];
  const binding=draftState.bindingsByRevision[revisionId].find(item=>item.operation==='create');
  const values=Object.fromEntries(entity.fields.filter(field=>field.required).map(field=>[field.name,field.type==='string'?field.options?.[0]||'Historic row':field.type==='number'?field.minimum??1:field.type==='boolean'?false:'2026-11-07']));
  const historicWrite=await fetch(`${h.base}/api/sessions/${id}/action`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({event:binding.event,revisionId,invocationId:`inv_${randomUUID().replaceAll('-','')}`,values})});
  assert.equal(historicWrite.status,200,await historicWrite.text());
  const messages=[
    {message_id:'msg_initialuser0001',role:'user',content:'Make a household tracker'},
    {message_id:'msg_initialasst0001',role:'assistant',content:'Your household tracker is ready.'},
  ];
  const create=()=>fetch(`${h.base}/api/apps`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,proposal,messages})});
  const first=await create();assert.equal(first.status,201);
  const created=await first.json();assert.equal(created.id,id);assert.equal(created.reused,undefined);
  const repeated=await create();assert.equal(repeated.status,200);
  const reused=await repeated.json();assert.equal(reused.reused,true);assert.deepEqual(reused.state,created.state);
  let thread=await fetch(`${h.base}/api/applets/${id}/messages`).then(response=>response.json());
  assert.deepEqual(thread.messages.map(({message_id,content})=>({message_id,content})),messages.map(({message_id,content})=>({message_id,content})));
  const legacyData=await fetch(`${h.base}/api/applets/${id}/data?revisionId=${encodeURIComponent(revisionId)}`).then(response=>response.json());
  assert.equal(legacyData.viewModel[entity.name].length,1,'Promotion preserves already-entered temporary-session data.');
  const stopped=new Promise(resolve=>h.server.close(resolve));h.server.closeAllConnections();await stopped;
  const reopened=await host(t,directory);
  const durableRead=await fetch(`${reopened.base}/api/applets/${id}`).then(response=>response.json());
  assert.equal(durableRead.applet.summary,created.state.summary,'The durable definition survives a host restart.');
  thread=await fetch(`${reopened.base}/api/applets/${id}/messages`).then(response=>response.json());
  assert.equal(thread.messages.length,2,'The initial conversation survives a host restart.');
  const later={...created.state,summary:'A later saved revision'};
  const saved=await fetch(`${reopened.base}/api/applets/${id}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({state:later,expectedBaseRevisionId:revisionId})});
  assert.equal(saved.status,200,await saved.text());
  const afterRetry=await fetch(`${reopened.base}/api/apps`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,proposal,messages})}).then(response=>response.json());
  assert.equal(afterRetry.state.summary,'A later saved revision','A retry cannot overwrite a revision saved after initial creation.');
  thread=await fetch(`${reopened.base}/api/applets/${id}/messages`).then(response=>response.json());
  assert.equal(thread.messages.length,2,'A retry does not duplicate the initial conversation.');
});

test('assistant grammar HTTP tools expose scoped syntax without data and respect installation ceilings', {skip},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'flow-assistant-grammar-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  let calendarReads=0;
  const h=await host(t,directory,{assistantCalendarReadImpl:async()=>{calendarReads++;return {account_id:'grammar_account',container_id:'primary',events:[]};}});
  const b=(await h.api('/bootstrap')).body;
  const secret=`Private record ${randomUUID()}`;
  assert.equal((await h.api('/commands',command(b,'create',b.collection_ref,{title:secret,notes:'not part of any grammar guide',due:null}))).status,200);
  const full=await h.api('/grammar?topic=full');
  assert.equal(full.status,200,JSON.stringify(full.body));
  assert.match(full.body.digest,/^[a-f0-9]{64}$/);
  assert.equal(full.body.grammar_version,2);
  assert.equal(full.body.policy.calendar_allowed,true);
  assert.equal(JSON.stringify(full.body).includes(secret),false);
  assert.equal(JSON.stringify(full.body).includes('not part of any grammar guide'),false);
  assert.equal(calendarReads,0,'Discovery is metadata-only even when a calendar source is authorized');
  const tools=await h.api('/grammar/tools');
  assert.deepEqual(tools.body.tools.map(tool=>tool.name),['flow_describe_grammar','flow_validate_surface']);
  assert.equal(tools.body.grammar_digest,full.body.digest);
  const describe=await h.api('/grammar/tool',{name:'flow_describe_grammar',arguments:{topic:'components',components:['table','chart']}});
  assert.equal(describe.status,200,JSON.stringify(describe.body));
  assert.deepEqual(describe.body.components.map(component=>component.name).sort(),['chart','table']);
  assert.equal(describe.body.digest,full.body.digest);
  const surface={title:'Loaded commitments',intent:"table-'Commitments';viewModel.commitments;'title,due,status'"};
  const valid=await h.api('/grammar/tool',{name:'flow_validate_surface',arguments:{surface,grammar_digest:full.body.digest}});
  assert.equal(valid.status,200);assert.equal(valid.body.valid,true,JSON.stringify(valid.body));
  const stale=await h.api('/grammar/validate',{surface,grammar_digest:'0'.repeat(64)});
  assert.equal(stale.body.valid,false);assert.equal(stale.body.issues[0].code,'STALE_GRAMMAR');
  assert.equal((await h.api('/grammar/tool',{name:'flow_run_code',arguments:{}})).status,400);
  assert.equal((await h.api('/grammar/tool',{name:'flow_describe_grammar',arguments:{topic:'full',availableOperations:['anything']}})).status,400);
  assert.equal((await h.api('/grammar?topic=full&topic=index')).status,400);
  const manifest=JSON.parse(b.applet_sources.today.match(/```flow-applet\n([\s\S]+?)\n```/)[1]);
  manifest.id='demo/read-only-grammar';manifest.name='Read only grammar';
  manifest.bindings[0].operations=manifest.bindings[0].operations.filter(pin=>[b.operation_pins.get.id,b.operation_pins.list.id].includes(pin.id));manifest.optional_operations=[];
  const installed=await h.api('/packages/install',{source:'# Read only grammar\n\n```flow-applet\n'+JSON.stringify(manifest)+'\n```\n',collection_ref:b.collection_ref});
  assert.equal(installed.status,201,JSON.stringify(installed.body));
  const instance_id=installed.body.instance.instance_id;
  const limited=await h.api('/grammar?topic=full&instance_id='+instance_id);
  assert.equal(limited.status,200,JSON.stringify(limited.body));
  assert.equal(limited.body.policy.can_write,false,'Owner role must not exceed the selected applet operation ceiling');
  assert.equal(limited.body.policy.calendar_allowed,false,'An applet without an optional source request receives no calendar capability');
  assert.equal(limited.body.actions.some(action=>action.name==='commitment.create'||action.name==='nav.capture'),false);
  const denied=await h.api('/grammar/validate',{instance_id,surface:{title:'Denied',intent:"button-'Create';commitment.create"}});
  assert.equal(denied.body.valid,false);
  const deniedByQuery=await h.api('/grammar/validate?instance_id='+instance_id,{surface:{title:'Denied',intent:"button-'Create';commitment.create"}});
  assert.equal(deniedByQuery.body.valid,false,'POST discovery must respect the installation selected in its query');
  assert.equal(deniedByQuery.body.instance_id,instance_id);
  assert.equal((await h.api('/grammar/validate?instance_id='+instance_id,{instance_id:selectedInstance(b).instance_id,surface})).status,400);
  assert.equal((await h.api('/grammar/tool?instance_id='+instance_id,{name:'flow_describe_grammar',arguments:{topic:'actions'}})).body.policy.can_write,false);
  assert.equal((await h.api('/grammar/validate?unknown=true',{surface})).status,400);
  assert.equal((await h.api('/ask',{prompt:'Remember a task',mode:'navigate',instance_id})).body.plan.view,'today');
  assert.equal((await h.api('/ask',{prompt:'Overview',mode:'unregistered'})).status,400);
  assert.equal(h.providerCalls(),0);
});

test('custom checkpoints survive restart and are revalidated against current installation policy', {skip},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'flow-assistant-custom-resume-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const h=await host(t,directory),b=(await h.api('/bootstrap')).body;
  const first=await h.api('/ask',{prompt:'Show a custom overview',mode:'compose',connector:'mock'});
  const second=await h.api('/ask',{prompt:'Show another overview',mode:'compose',connector:'mock'});
  assert.equal(first.status,200,JSON.stringify(first.body));assert.equal(second.status,200,JSON.stringify(second.body));
  const checkpoint=first.body.run.checkpoint;
  assert.equal(checkpoint.view,'custom');assert.deepEqual(checkpoint.surface,first.body.plan.surface);
  assert.equal(checkpoint.instance_id,first.body.instance_id);
  assert.equal((await h.api('/checkpoint',{run_id:first.body.run.id,checkpoint:{...checkpoint,surface_document:{screens:{}}}})).status,400);
  assert.equal((await h.api('/checkpoint',{run_id:first.body.run.id,checkpoint:{...checkpoint,grammar_digest:'0'.repeat(64)}})).status,409);
  const invalid=await h.api('/checkpoint',{run_id:first.body.run.id,checkpoint:{...checkpoint,surface:{title:'Invalid',intent:"table-'Private';viewModel.privateRecords;'password'"}}});
  assert.equal(invalid.status,400,JSON.stringify(invalid.body));
  let runs=(await h.api('/runs')).body.runs;
  assert.equal(runs.find(run=>run.id===first.body.run.id).record_version,first.body.run.record_version,'Rejected checkpoint must not increment run version');
  const safeCheckpoint={...checkpoint,surface:{title:'Read-only overview',intent:"table-'Commitments';viewModel.commitments;'title,due,status'"}};
  assert.equal((await h.api('/checkpoint',{run_id:first.body.run.id,checkpoint:safeCheckpoint})).status,200);
  const writable={...second.body.run.checkpoint,surface:{title:'Write control',intent:"card-[ button-'Add';nav.capture button-'Save';commitment.create ]"}};
  assert.equal((await h.api('/checkpoint',{run_id:second.body.run.id,checkpoint:writable})).status,200);
  const known=await h.api('/ask',{prompt:'Show commitments',mode:'navigate',connector:'mock'});
  assert.equal(known.status,200,JSON.stringify(known.body));
  assert.equal((await h.api('/checkpoint',{run_id:known.body.run.id,checkpoint:{view:'today',surface_document:{inputValues:{title:'should never persist'}}}})).status,400,'Known checkpoints cannot smuggle alternate flow definitions or typed values');
  const config=JSON.parse(await readFile(configFile,'utf8'));
  const namespace=`flow_${createHash('sha256').update(join(directory,'workspace.sqlite')).digest('hex').slice(0,16)}`;
  const fixture=await ResourceStore.open({connectionConfig:config,namespace});t.after(()=>fixture.close());
  const legacySecret=`legacy-input-${randomUUID()}`;
  const legacyCheckpoint={view:'today',focus:'open',sections:['commitments'],surface_document:{inputValues:{title:legacySecret},revisions:{unsafe:{screens:{today:{intent:"button-'Execute';unknown.action"}}}}}};
  await fixture.pool.query(`UPDATE ${fixture.table('runs')} SET checkpoint=$4 WHERE tenant_id=$1 AND workspace_id=$2 AND run_id=$3`,[b.scope.tenant_id,b.scope.workspace_id,known.body.run.id,legacyCheckpoint]);
  const instance=selectedInstance(b);
  const narrowed={...instance,datasets:instance.datasets.map(dataset=>({...dataset,requested_operations:dataset.requested_operations.filter(pin=>[b.operation_pins.get.id,b.operation_pins.list.id].includes(pin.id))}))};
  await fixture.pool.query(`UPDATE ${fixture.table('instances')} SET document=$4 WHERE tenant_id=$1 AND workspace_id=$2 AND instance_id=$3`,[b.scope.tenant_id,b.scope.workspace_id,instance.instance_id,narrowed]);
  const stopped=new Promise(resolve=>h.server.close(resolve));h.server.closeAllConnections();await stopped;
  const reopened=await host(t,directory);
  runs=(await reopened.api('/context')).body.runs;
  const safe=runs.find(run=>run.id===first.body.run.id),blocked=runs.find(run=>run.id===second.body.run.id);
  assert.deepEqual(safe.checkpoint.surface,safeCheckpoint.surface,'A still-compatible surface remains resumable after policy changes');
  assert.notEqual(safe.checkpoint.grammar_digest,checkpoint.grammar_digest,'Resume returns a freshly validated scoped grammar digest');
  assert.deepEqual(blocked.checkpoint,{view:'unavailable',reason:'SURFACE_UNAVAILABLE'},'Revoked controls must never be returned for rendering');
  const legacy=runs.find(run=>run.id===known.body.run.id);
  assert.deepEqual(legacy.checkpoint,{view:'today',focus:'open',sections:['commitments']},'Legacy arbitrary flow snapshots are stripped before known-screen resume');
  assert.equal(JSON.stringify(runs).includes(legacySecret),false,'Legacy typed input values are never returned by the checkpoint API');
  assert.equal((await reopened.api('/checkpoint',{run_id:blocked.id,checkpoint:writable})).status,409);
  assert.equal(h.providerCalls()+reopened.providerCalls(),0);
});

test('invalid agent custom proposals cannot create runs or mutate an existing checkpoint', {skip},async t=>{
  const directory=await mkdtemp(join(tmpdir(),'flow-assistant-invalid-surface-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  let proposal;
  const h=await host(t,directory,{agentFetchImpl:async url=>url.endsWith('/endpoints')?Response.json({data:{endpoints:[{supported_parameters:['response_format','structured_outputs']}]}}):Response.json({id:'synthetic-invalid',model:'test/http-surface',choices:[{message:{content:JSON.stringify(proposal)},finish_reason:'stop'}]})});
  const grammar=(await h.api('/grammar')).body;
  proposal={view:'custom',focus:'open',sections:['commitments'],title:null,due_date:null,explanation:'Invalid fixture.',grammar_digest:grammar.digest,surface:{title:'Unauthorized',intent:"button-'Execute';host.arbitrary-code"}};
  const ask={prompt:'Create a new overview',connector:'openrouter',apiKey:'synthetic-key-only',model:'test/http-surface',mode:'compose'};
  const rejected=await h.api('/ask',ask);
  assert.equal(rejected.status,400,JSON.stringify(rejected.body));
  assert.ok(rejected.body.issues.length>0,'External agents receive bounded grammar issues to repair an invalid proposal');
  assert.equal((await h.api('/runs')).body.runs.length,0,'Invalid proposals must be rejected before any run is created');
  const created=await h.api('/ask',{prompt:'Show an overview',mode:'compose',connector:'mock'});
  assert.equal(created.status,200,JSON.stringify(created.body));
  const refined=await h.api('/ask',{...ask,run_id:created.body.run.id});
  assert.equal(refined.status,400,JSON.stringify(refined.body));
  const run=(await h.api('/runs')).body.runs[0];
  assert.equal(run.record_version,created.body.run.record_version);
  assert.deepEqual(run.checkpoint,created.body.run.checkpoint);
  assert.equal((await h.api('/resources')).body.resources.items.length,0,'Grammar validation must not execute actions');
});

test('assistant HTTP: task messages persist under their owning run and reject malformed messages',{skip},async t=>{
 const directory=await mkdtemp(join(tmpdir(),'flow-assistant-messages-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const h=await host(t,directory);
 const plan=await h.api('/ask',{prompt:'Show my current commitments',connector:'mock',mode:'navigate',time_zone:'UTC'});
 assert.equal(plan.status,200,JSON.stringify(plan.body));
 const run_id=plan.body.run.id;
 const write=await h.api('/messages',{run_id,messages:[
  {message_id:'msg_user00000001',role:'user',content:'Show my current commitments'},
  {message_id:'msg_assistant0001',role:'assistant',content:plan.body.plan.explanation}
 ]});
 assert.equal(write.status,200,JSON.stringify(write.body));assert.equal(write.body.messages.length,2);
 const read=await h.api(`/messages?run_id=${encodeURIComponent(run_id)}`);
 assert.equal(read.status,200,JSON.stringify(read.body));assert.deepEqual(read.body.messages.map(message=>message.role),['user','assistant']);
 const invalid=await h.api('/messages',{run_id,messages:[{message_id:'msg_badrole0001',role:'system',content:'Spoofed'}]});
 assert.equal(invalid.status,400);
});

test('LangGraph task HTTP lifecycle persists interrupts, enforces approvals, and publishes existing V2 contracts',{skip},async t=>{
 const directory=await mkdtemp(join(tmpdir(),'flow-agent-http-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const h=await host(t,directory),b=(await h.api('/bootstrap')).body;
 const created=await h.api('/commands',command(b,'create',b.collection_ref,{title:'Complete after restart',notes:'A private form value',due:null}));
 const request={prompt:'Prepare a review before completing the selected commitment',kind:'complete',request_key:key(),instance_id:selectedInstance(b).instance_id,target_ref:created.body.resource.ref};
 const pending=await h.api('/tasks',request);assert.equal(pending.status,200,JSON.stringify(pending.body));assert.equal(pending.body.task.status,'waiting');
 const id=pending.body.task.id;
 assert.equal((await h.api('/resources')).body.resources.items[0].state.status,'open');
 assert.equal((await h.api(`/tasks/${id}/resume`,{approved:'yes'})).status,400);
 const stopped=new Promise(resolve=>h.server.close(resolve));h.server.closeAllConnections();await stopped;await h.server.closeAssistant();
 const reopened=await host(t,directory);
 assert.equal((await reopened.api('/tasks')).body.tasks[0].status,'waiting');
 const approved=await reopened.api(`/tasks/${id}/resume`,{approved:true});
 assert.equal(approved.status,200,JSON.stringify(approved.body));assert.equal(approved.body.task.status,'completed');assert.equal(approved.body.task.plan.view,'custom');assert.ok(approved.body.task.receipt.invocation_id);
 assert.equal((await reopened.api('/resources')).body.resources.items[0].record_version,2);
 assert.equal((await reopened.api('/tasks',request)).body.task.receipt.invocation_id,approved.body.task.receipt.invocation_id);
 assert.equal((await reopened.api('/tasks',{...request,request_key:key(),kind:'execute-sql'})).status,400);
 assert.equal((await reopened.api(`/tasks/${id}/resume`,{approved:true,tenant_id:'forged'})).status,400);
 assert.equal((await reopened.api('/tasks/agt_00000000000000000000000000000000')).status,404);
 assert.equal(h.providerCalls()+reopened.providerCalls(),0);
});
