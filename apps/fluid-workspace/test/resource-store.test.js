import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { ResourceStore } from '../resources/store.js';
import { OPERATION_PINS, TYPE_PINS, BUILTIN_APPLETS, forkAppletPackage, normalizeCalendarResult, RELATIONSHIP_PINS } from '../resources/contracts.js';

const configuration = process.env.FLUID_RESOURCE_TEST_URL ? { connectionString:process.env.FLUID_RESOURCE_TEST_URL }
  : process.env.FLUID_RESOURCE_TEST_CONFIG ? JSON.parse(await readFile(process.env.FLUID_RESOURCE_TEST_CONFIG,'utf8')) : null;
const actor='usr_owner000001',other='usr_reader00001',outsider='usr_outsider001';
async function fixture(t) {
  assert.ok(configuration,'Resource integration tests require FLUID_RESOURCE_TEST_URL or FLUID_RESOURCE_TEST_CONFIG; no database behavior is inferred from a skipped test.');
  const namespace=`flow_${randomBytes(10).toString('hex')}`;
  const store=await ResourceStore.open({connectionConfig:configuration,namespace});
  t.after(async()=>{await store.pool.query(`DROP SCHEMA "${namespace}" CASCADE`);await store.close();});
  const boot=await store.bootstrap(actor),ctx={actor_id:actor,...boot.scope};
  const input=(op,key,target=boot.collection_ref,expected=null,data={title:'Send proposal',notes:'Private notes',due:{date:'2026-11-01',time_zone:'UTC'}})=>({request_key:key,instance_id:boot.instances[0].instance_id,run_id:null,operation:OPERATION_PINS[op],target,expected_version:expected,input:data});
  return {store,boot,ctx,input,namespace};
}

// These tests are selected by the resource acceptance command, not the legacy-only test glob.
if(configuration) {
  test('two applets share a resource; replay resolves before domain/version checks; conflicts and no-change are atomic',async t=>{
    const {store,boot,ctx,input}=await fixture(t);
    assert.equal(boot.instances.length,2);assert.deepEqual(boot.instances[0].datasets[0].collection,boot.instances[1].datasets[0].collection);
    const created=await store.command(ctx,input('create','create_request_00001'));
    const r=created.resource;
    const complete=input('complete','complete_request_0001',r.ref,1,{});
    const [a,b]=await Promise.all([store.command(ctx,complete),store.command(ctx,complete)]);
    assert.equal(a.resource.record_version,2);assert.equal(b.resource.record_version,2);assert.equal([a,b].filter(x=>x.replayed).length,1);
    const count=await store.pool.query(`SELECT count(*) FROM ${store.table('outbox')}`);assert.equal(Number(count.rows[0].count),2);
    await assert.rejects(store.command(ctx,{...complete,input:{},expected_version:2}),{code:'IDEMPOTENCY_CONFLICT'});
    await assert.rejects(store.command(ctx,{...complete,request_key:'different_request_01',expected_version:2}),{code:'PRECONDITION_FAILED'});
    const second=(await store.command(ctx,input('create','create_request_00002'))).resource;
    const move=input('reschedule','move_request_000001',second.ref,1,{due:{date:'2026-11-03',time_zone:'UTC'}});
    const results=await Promise.allSettled([store.command(ctx,move),store.command(ctx,{...move,request_key:'move_request_000002'})]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.find(r=>r.status==='rejected').reason.code,'VERSION_CONFLICT');
    const current=await store.get(ctx,second.ref);const noChange=await store.command(ctx,input('reschedule','move_nochange_00001',second.ref,current.record_version,{due:current.state.due}));
    assert.equal(noChange.no_change,true);assert.equal(noChange.resource.record_version,current.record_version);
    await store.uninstall(ctx,boot.instances[0].instance_id);assert.equal((await store.list(ctx,{collection_ref:boot.collection_ref})).items.length,2);
    const otherInstance=boot.instances[1];assert.equal((await store.packageForInstance(ctx,otherInstance.instance_id)).pin.id,otherInstance.applet.id);
  });
  test('permissions, instance scope, cursor signatures, and revoked replay do not leak foreign data',async t=>{
    const {store,boot,ctx,input}=await fixture(t);
    const r=(await store.command(ctx,input('create','create_scope_000001'))).resource;
    const second=(await store.command(ctx,input('create','create_scope_000002'))).resource;
    const query={collection_ref:boot.collection_ref,limit:1};const page=await store.list(ctx,query);assert.ok(page.next_cursor);
    await assert.rejects(store.list(ctx,{...query,cursor:page.next_cursor+'x'}),{code:'INVALID_ARGUMENT'});
    await store.grant(ctx,{collection_ref:boot.collection_ref,actor_id:other,role:'writer'});
    const otherCtx={...ctx,actor_id:other};assert.equal((await store.get(otherCtx,r.ref)).ref.resource_id,r.ref.resource_id);
    const complete={...input('complete','other_complete_0001',r.ref,1,{}),instance_id:boot.instances[1].instance_id};
    await store.command(otherCtx,complete);
    await store.revoke(ctx,{collection_ref:boot.collection_ref,actor_id:other});
    await assert.rejects(store.get(otherCtx,r.ref),{code:'NOT_AVAILABLE'});await assert.rejects(store.command(otherCtx,complete),{code:'NOT_AVAILABLE'});
    await assert.rejects(store.list(ctx,{...query,cursor:page.next_cursor}),{code:'VERSION_CONFLICT'});
    await assert.rejects(store.get({...ctx,actor_id:outsider},second.ref),{code:'NOT_AVAILABLE'});
    const privateBoot=await store.bootstrap(other);
    await assert.rejects(store.get({...privateBoot.scope,actor_id:other},r.ref),{code:'NOT_AVAILABLE'});
    await assert.rejects(store.command(ctx,{...input('complete','forged_handler_00001',second.ref,1,{}),operation:{...OPERATION_PINS.complete,sha256:'0'.repeat(64)}}),{code:'CAPABILITY_UNAVAILABLE'});
  });
  test('durable executions, protected receipts, package install and interrupted legacy import preserve ownership',async t=>{
    const {store,boot,ctx,input,namespace}=await fixture(t);
    const run=await store.createRun(ctx,{objective:'Prepare tomorrow',instance_id:boot.instances[0].instance_id});
    assert.equal(run.status,'waiting');assert.equal(run.steps[0].status,'succeeded');
    const messages=await store.appendRunMessages(ctx,run.id,[{message_id:'msg_user00000001',role:'user',content:'Prepare tomorrow'},{message_id:'msg_assistant0001',role:'assistant',content:'I prepared the supported task view.'}]);
    assert.equal(messages.length,2);assert.equal((await store.listRunMessages(ctx,run.id))[1].role,'assistant');
    await assert.rejects(store.listRunMessages({...ctx,actor_id:other},run.id),{code:'NOT_AVAILABLE'});
    await assert.rejects(store.appendRunMessages(ctx,run.id,[{message_id:'msg_user00000001',role:'user',content:'Different content'}]),{code:'IDEMPOTENCY_CONFLICT'});
    await assert.rejects(store.appendRunMessages(ctx,run.id,[{message_id:'msg_invalid0001',role:'system',content:'Spoof'}]),{code:'INVALID_ARGUMENT'});
    const created=await store.command(ctx,{...input('create','run_create_0000001'),run_id:run.id});
    const current=await store.getRun(ctx,run.id);assert.equal(current.steps.length,2);assert.equal(current.steps[1].invocation_id,created.receipt.invocation_id);
    const saved=await store.checkpointRun(ctx,run.id,{view:'weekly-review',sections:['commitments'],focus:'open'},{expected_version:current.record_version});
    const second=await ResourceStore.open({connectionConfig:configuration,namespace});t.after(()=>second.close());
    assert.equal((await second.getRun(ctx,run.id)).checkpoint.view,'weekly-review');
    const forged=structuredClone(saved);delete forged.checkpoint;forged.record_version++;forged.status='succeeded';forged.steps[1].invocation_id=null;
    await assert.rejects(store.saveRun(ctx,forged,{expected_version:saved.record_version}),{code:'PRECONDITION_FAILED'});
    const fork=forkAppletPackage(BUILTIN_APPLETS.today,{id:'community.test/my-today',name:'My Today'});
    const installed=await store.installPackage(ctx,fork,{collection_ref:boot.collection_ref});assert.equal((await store.packageForInstance(ctx,installed.instance_id)).pin.id,'community.test/my-today');
    const state={title:'Imported record',notes:'',due:null,status:'open',completed_at:null};
    const spec={source_id:'legacy-private-applet-1',collection_ref:boot.collection_ref,records:[{id:'legacy1',state},{id:'legacy2',state}]};
    await assert.rejects(store.importLegacy(ctx,{...spec,fail_after:1}),{code:'IMPORT_INTERRUPTED'});
    assert.equal((await store.list(ctx,{collection_ref:boot.collection_ref})).items.length,1);
    const imported=await store.importLegacy(ctx,spec);assert.equal(imported.imported,2);assert.equal((await store.importLegacy(ctx,spec)).imported,0);
    assert.equal((await store.list(ctx,{collection_ref:boot.collection_ref})).items.length,3);
    assert.equal((await second.getRun(ctx,run.id)).steps[1].invocation_id,created.receipt.invocation_id);
  });

  test('source-qualified calendar references reject dataset contamination and relationships preserve scope',async t=>{
    const {store,boot,ctx,input}=await fixture(t);
    const local=(await store.command(ctx,input('create','source_local_000001'))).resource;
    const window={scope:boot.scope,collection_id:'col_calendar0001',source_binding_id:'src_account0001',start_at:'2026-11-01T00:00:00Z',end_at:'2026-11-02T00:00:00Z',now:new Date('2026-10-31T00:00:00Z'),observed_at:'2026-10-31T00:00:00Z'};
    const event={id:'same-external-id',summary:'Meeting',start:{dateTime:'2026-11-01T09:00:00Z',timeZone:'UTC'},end:{dateTime:'2026-11-01T10:00:00Z'}};
    const first=normalizeCalendarResult({...window,events:[event]});
    const second=normalizeCalendarResult({...window,source_binding_id:'src_account0002',events:[event]});assert.notEqual(first.items[0].ref.resource_id,second.items[0].ref.resource_id);
    await store.putCalendar(ctx,first);await store.putCalendar(ctx,second);
    const bad=normalizeCalendarResult({...window,collection_id:boot.collection_ref.collection_id,events:[event]});
    await assert.rejects(store.putCalendar(ctx,bad),{code:'INVALID_ARGUMENT'});
    assert.equal((await store.list(ctx,{collection_ref:boot.collection_ref})).items.length,1);
    const relation={id:'rel_meeting0001',type:RELATIONSHIP_PINS.concernsMeeting,from:local.ref,to:first.items[0].ref,record_version:1,provenance:{kind:'user_confirmed',actor_ref:actor,recorded_at:'2026-10-31T00:00:00Z'}};
    await store.link(ctx,relation);assert.equal((await store.relationships(ctx,local.ref)).length,1);
    await store.grant(ctx,{collection_ref:boot.collection_ref,actor_id:other,role:'reader'});
    assert.equal((await store.relationships({...ctx,actor_id:other},local.ref)).length,0,'Endpoint/relationship exposure requires target rights too');
    await assert.rejects(store.link(ctx,{...relation,id:'rel_forged00001',type:{...relation.type,sha256:'0'.repeat(64)}}),{code:'CAPABILITY_UNAVAILABLE'});
  });
  test('temporal assertions retain recorded history, deletion suppresses derived content, and current policy wins',async t=>{
    const {store,boot,ctx,input}=await fixture(t);
    let now='2026-10-01T00:00:00Z';store.clock=()=>new Date(now);
    const resource=(await store.command(ctx,input('create','assertion_resource01'))).resource;
    const evidence=await store.putEvidence(ctx,{content:'User-confirmed preference'});
    const assertion=await store.putAssertion(ctx,{resource_ref:resource.ref,evidence_id:evidence.evidence_id,value:{preference:'Morning'},valid_from:'2026-09-01T00:00:00Z'});
    now='2026-10-10T00:00:00Z';
    await store.putAssertion(ctx,{assertion_id:assertion.assertion_id,resource_ref:resource.ref,evidence_id:evidence.evidence_id,value:{preference:'Afternoon'},valid_from:'2026-09-01T00:00:00Z'});
    const query={resource_ref:resource.ref,valid_at:'2026-09-15T00:00:00Z',recorded_at:'2026-10-05T00:00:00Z'};
    assert.equal((await store.assertionHistory(ctx,query))[0].value.preference,'Morning');
    assert.equal((await store.assertionHistory(ctx,{...query,recorded_at:'2026-10-11T00:00:00Z'}))[0].value.preference,'Afternoon');
    await store.deleteEvidence(ctx,evidence.evidence_id);assert.deepEqual(await store.assertionHistory(ctx,query),[]);
    await store.grant(ctx,{collection_ref:boot.collection_ref,actor_id:other,role:'reader'});await store.revoke(ctx,{collection_ref:boot.collection_ref,actor_id:other});
    await assert.rejects(store.assertionHistory({...ctx,actor_id:other},query),{code:'NOT_AVAILABLE'});
  });

  test('workspace selection lists only current grants and never treats scope IDs as identity',async t=>{
    const {store,boot,ctx,input}=await fixture(t);
    const ownOther=await store.bootstrap(other);
    assert.equal((await store.workspaces(other)).length,1);
    await assert.rejects(store.bootstrapScope(other,boot.scope),{code:'NOT_AVAILABLE'});
    const resource=(await store.command(ctx,input('create','scope_create_000001'))).resource;
    await store.grant(ctx,{collection_ref:boot.collection_ref,actor_id:other,role:'reader'});
    const selected=await store.bootstrapScope(other,boot.scope);
    assert.deepEqual(selected.collection_ref,boot.collection_ref);assert.equal(selected.actor_id,other);assert.equal(selected.collection_role,'reader');
    assert.equal(selected.workspaces.length,2);assert.equal(selected.collections.length,1);
    assert.equal(selected.collections[0].role,'reader');
    assert.equal((await store.get({...selected.scope,actor_id:other},resource.ref)).state.title,'Send proposal');
    const proposal={...input('complete','scope_readonly_00001',resource.ref,1,{}),instance_id:selected.instances[0].instance_id};
    await assert.rejects(store.command({...selected.scope,actor_id:other},proposal),{code:'NOT_AVAILABLE'});
    await assert.rejects(store.uninstall({...selected.scope,actor_id:other},selected.instances[0].instance_id),{code:'NOT_AVAILABLE'});
    await assert.rejects(store.bootstrapScope(other,{...boot.scope,actor_id:actor}),{code:'INVALID_ARGUMENT'});
    await store.revoke(ctx,{collection_ref:boot.collection_ref,actor_id:other});
    assert.equal((await store.workspaces(other)).length,1);assert.deepEqual(await store.collections({...boot.scope,actor_id:other}),[]);
    await assert.rejects(store.bootstrapScope(other,boot.scope),{code:'NOT_AVAILABLE'});
    const privateSelection=await store.bootstrapScope(other,ownOther.scope);assert.deepEqual(privateSelection.collection_ref,ownOther.collection_ref);
    await assert.rejects(store.grant(ctx,{collection_ref:boot.collection_ref,actor_id:actor,role:'reader'}),{code:'INVALID_ARGUMENT'});
    const extraRef={...boot.scope,collection_id:'col_extra000001'};
    await store.pool.query(`INSERT INTO ${store.table('collections')}(tenant_id,workspace_id,collection_id,owner_actor_id,type_pin) VALUES($1,$2,$3,$4,$5)`,[extraRef.tenant_id,extraRef.workspace_id,extraRef.collection_id,actor,TYPE_PINS.commitment]);
    await store.pool.query(`INSERT INTO ${store.table('grants')} VALUES($1,$2,$3,$4,'owner')`,[extraRef.tenant_id,extraRef.workspace_id,extraRef.collection_id,actor]);
    await assert.rejects(store.bootstrapScope(actor,boot.scope),{code:'SELECTION_REQUIRED'});
    assert.deepEqual((await store.bootstrapScope(actor,{...boot.scope,collection_id:boot.collection_ref.collection_id})).collection_ref,boot.collection_ref);
  });

  test('generated app schemas register in PostgreSQL, import legacy rows once, and execute versioned CRUD',async t=>{
    const {store,ctx}=await fixture(t),app_id=`app_${randomBytes(16).toString('hex')}`;
    const entity={name:'checkins',label:'Check-ins',fields:[
      {name:'title',label:'Title',type:'string',required:true,options:null},
      {name:'score',label:'Score',type:'number',required:true,options:null,minimum:0,maximum:10,step:1},
      {name:'recorded_on',label:'Recorded on',type:'date',required:false,options:null}
    ]};
    const bindings=[
      {event:'checkins.list',operation:'list',entity:'checkins'},
      {event:'checkins.create',operation:'create',entity:'checkins'},
      {event:'checkins.get',operation:'get',entity:'checkins',idField:'item_id'},
      {event:'checkins.update',operation:'update',entity:'checkins',idField:'item_id'},
      {event:'checkins.archive',operation:'archive',entity:'checkins',idField:'item_id'},
      {event:'checkins.report',operation:'report',entity:'checkins',resultKey:'all_checkins',query:{where:[],timeZone:'UTC',groupBy:null,aggregates:[],orderBy:[],offset:0,limit:20}}
    ];
    const imported={id:'legacy_1',title:'Older check-in',score:4,recorded_on:'2026-11-01',archived:false,version:2,createdAt:'2026-11-01T09:00:00.000Z',updatedAt:'2026-11-01T09:00:00.000Z'};
    const registered=await store.registerGeneratedApp(ctx,{app_id,revision_id:'rev_1',entities:[entity],bindings,legacy_records:{checkins:[imported]}});
    assert.equal(registered.datasets.length,1);
    let data=await store.generatedAppData(ctx,app_id,'rev_1');
    assert.equal(data.viewModel.checkins.length,1);assert.equal(data.viewModel.checkins[0].id,'legacy_1');
    const create={revision_id:'rev_1',event:'checkins.create',values:{title:'New check-in',score:7,recorded_on:'2026-11-07'},invocation_id:`invoke_${randomBytes(16).toString('hex')}`};
    const created=await store.generatedAppAction(ctx,app_id,create);assert.equal(created.result.title,'New check-in');
    assert.equal((await store.generatedAppAction(ctx,app_id,create)).replayed,true);
    assert.equal((await store.generatedAppAction(ctx,app_id,{revision_id:'rev_1',event:'checkins.list',values:{}})).result.length,2);
    assert.equal((await store.generatedAppAction(ctx,app_id,{revision_id:'rev_1',event:'checkins.get',values:{item_id:created.result.id}})).result.id,created.result.id);
    const updated=await store.generatedAppAction(ctx,app_id,{revision_id:'rev_1',event:'checkins.update',values:{item_id:created.result.id,expectedVersion:1,title:'Updated check-in',score:8},invocation_id:`invoke_${randomBytes(16).toString('hex')}`});
    assert.equal(updated.result.version,2);
    await assert.rejects(store.generatedAppAction(ctx,app_id,{revision_id:'rev_1',event:'checkins.update',values:{item_id:created.result.id,expectedVersion:1,title:'Stale',score:8},invocation_id:`invoke_${randomBytes(16).toString('hex')}`}),{code:'VERSION_CONFLICT'});
    const report=await store.generatedAppAction(ctx,app_id,{revision_id:'rev_1',event:'checkins.report',values:{}});
    assert.equal(report.result.length,2);
    const changed={...entity,fields:[...entity.fields,{name:'notes',label:'Notes',type:'string',required:false,options:null}]};
    await store.registerGeneratedApp(ctx,{app_id,revision_id:'rev_2',entities:[changed],bindings,legacy_records:{checkins:[imported]}});
    data=await store.generatedAppData(ctx,app_id,'rev_2');
    assert.equal(data.viewModel.checkins.length,2,'Legacy input is not imported a second time.');
    assert.equal(data.viewModel.checkins.find(item=>item.title==='Updated check-in').score,8,'Schema migration preserves compatible values.');
    const removedField={...changed,fields:changed.fields.filter(field=>field.name!=='score')};
    await store.registerGeneratedApp(ctx,{app_id,revision_id:'rev_3',entities:[removedField],bindings,legacy_records:{checkins:[imported]}});
    data=await store.generatedAppData(ctx,app_id,'rev_3');
    assert.equal(data.viewModel.checkins.length,2);
    const removedRecord=data.viewModel.checkins.find(item=>item.title==='Updated check-in');
    assert.equal(Object.hasOwn(removedRecord,'score'),false,'Removed field stays hidden in the active view.');
    const edited=await store.generatedAppAction(ctx,app_id,{revision_id:'rev_3',event:'checkins.update',values:{item_id:removedRecord.id,expectedVersion:removedRecord.version,title:'Edited while score is dormant'},invocation_id:`invoke_${randomBytes(16).toString('hex')}`});
    assert.equal(edited.result.title,'Edited while score is dormant','A record missing a newly required historic field can still be edited.');
    const reintroduced={...changed,fields:changed.fields.map(field=>field.name==='score'?{...field,label:'Points'}:field)};
    await store.registerGeneratedApp(ctx,{app_id,revision_id:'rev_4',entities:[reintroduced],bindings});
    data=await store.generatedAppData(ctx,app_id,'rev_4');
    assert.equal(data.viewModel.checkins.find(item=>item.title==='Edited while score is dormant').score,8,'Removed values restore after compatible reintroduction, even when the label changes.');
    const incompatible={...reintroduced,fields:reintroduced.fields.map(field=>field.name==='score'?{name:'score',label:'Score text',type:'string',required:false,options:null}:field)};
    await store.registerGeneratedApp(ctx,{app_id,revision_id:'rev_5',entities:[incompatible],bindings});
    data=await store.generatedAppData(ctx,app_id,'rev_5');
    const stringRecord=data.viewModel.checkins.find(item=>item.title==='Edited while score is dormant');
    assert.equal(Object.hasOwn(stringRecord,'score'),false,'Incompatible variants remain hidden without coercion.');
    await store.generatedAppAction(ctx,app_id,{revision_id:'rev_5',event:'checkins.update',values:{item_id:stringRecord.id,expectedVersion:stringRecord.version,score:'narrative'},invocation_id:`invoke_${randomBytes(16).toString('hex')}`});
    await store.registerGeneratedApp(ctx,{app_id,revision_id:'rev_6',entities:[reintroduced],bindings});
    data=await store.generatedAppData(ctx,app_id,'rev_6');
    assert.equal(data.viewModel.checkins.find(item=>item.title==='Edited while score is dormant').score,8,'An incompatible type cycle preserves the original typed value.');
    const widened={...reintroduced,fields:reintroduced.fields.map(field=>field.name==='score'?{...field,maximum:20}:field)};
    await store.registerGeneratedApp(ctx,{app_id,revision_id:'rev_6a',entities:[widened],bindings});
    data=await store.generatedAppData(ctx,app_id,'rev_6a');
    const widenedRecord=data.viewModel.checkins.find(item=>item.title==='Edited while score is dormant');
    await store.generatedAppAction(ctx,app_id,{revision_id:'rev_6a',event:'checkins.update',values:{item_id:widenedRecord.id,expectedVersion:widenedRecord.version,score:9},invocation_id:`invoke_${randomBytes(16).toString('hex')}`});
    await store.registerGeneratedApp(ctx,{app_id,revision_id:'rev_6b',entities:[removedField],bindings});
    await store.registerGeneratedApp(ctx,{app_id,revision_id:'rev_6c',entities:[reintroduced],bindings});
    data=await store.generatedAppData(ctx,app_id,'rev_6c');
    assert.equal(data.viewModel.checkins.find(item=>item.title==='Edited while score is dormant').score,9,'A newer compatible value wins over an older exact-shape value.');
    await store.registerGeneratedApp(ctx,{app_id,revision_id:'rev_7',entities:[incompatible],bindings});
    data=await store.generatedAppData(ctx,app_id,'rev_7');
    assert.equal(data.viewModel.checkins.find(item=>item.title==='Edited while score is dormant').score,'narrative','A later reintroduction restores the newer value for its compatible type.');
    await store.registerGeneratedApp(ctx,{app_id,revision_id:'rev_8',entities:[],bindings:[]});
    await store.registerGeneratedApp(ctx,{app_id,revision_id:'rev_9',entities:[incompatible],bindings});
    data=await store.generatedAppData(ctx,app_id,'rev_9');
    assert.equal(data.viewModel.checkins.find(item=>item.title==='Edited while score is dormant').score,'narrative');
    await store.registerGeneratedApp(ctx,{app_id,revision_id:'rev_10',entities:[reintroduced],bindings});
    data=await store.generatedAppData(ctx,app_id,'rev_10');
    assert.equal(data.viewModel.checkins.find(item=>item.title==='Edited while score is dormant').score,9,'Removing and restoring an entity preserves its dataset.');
    const otherCtx={...ctx,actor_id:other};
    await assert.rejects(store.generatedAppData(otherCtx,app_id,'rev_10'),{code:'NOT_AVAILABLE'},'A different actor cannot read the owner app data.');
    const memberCtx={...ctx,actor_id:'usr_appmember0001'};
    await store.grantGeneratedAppAccess(memberCtx,app_id,'view');
    assert.equal((await store.generatedAppData(memberCtx,app_id,'rev_10')).viewModel.checkins.length,2,'A member reads the owner app dataset in the shared scope.');
    await assert.rejects(store.generatedAppAction(memberCtx,app_id,{revision_id:'rev_10',event:'checkins.create',values:{title:'Viewer write',score:1},invocation_id:`invoke_${randomBytes(16).toString('hex')}`}),{code:'NOT_AVAILABLE'},'View membership cannot create records.');
    await store.grantGeneratedAppAccess(memberCtx,app_id,'contribute');
    await store.registerGeneratedApp(memberCtx,{app_id,revision_id:'rev_11',entities:[reintroduced],bindings});
    const sharedCreate=await store.generatedAppAction(memberCtx,app_id,{revision_id:'rev_11',event:'checkins.create',values:{title:'Shared write',score:6},invocation_id:`invoke_${randomBytes(16).toString('hex')}`});
    assert.equal((await store.generatedAppData(ctx,app_id,'rev_11')).viewModel.checkins.some(item=>item.id===sharedCreate.result.id),true,'Contributor writes are visible to the owner.');
    await store.revokeGeneratedAppAccess(memberCtx,app_id,'usr_appmember0001');
    await assert.rejects(store.generatedAppData(memberCtx,app_id,'rev_11'),{code:'NOT_AVAILABLE'},'Removing the app grant blocks the member read.');
    await store.deleteGeneratedApp(ctx,app_id);
    await assert.rejects(store.generatedAppData(ctx,app_id),{code:'NOT_AVAILABLE'});
  });
}
