import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { ResourceStore } from '../resources/store.js';
import { AgentTaskRuntime } from '../resources/orchestration.js';
import { OPERATION_PINS } from '../resources/contracts.js';
const configFile=process.env.FLUID_RESOURCE_TEST_CONFIG;
const skip=configFile?false:'Requires isolated PostgreSQL; run test:resources.';
async function fixture(t){
 const config=JSON.parse(await readFile(configFile,'utf8')),namespace=`flow_${randomUUID().replaceAll('-','')}`;
 const runtime=await ResourceStore.open({connectionConfig:config,namespace});
 t.after(async()=>{await runtime.pool.query(`DROP SCHEMA IF EXISTS "${namespace}_agent" CASCADE`);await runtime.pool.query(`DROP SCHEMA "${namespace}" CASCADE`);await runtime.close();});
 const boot=await runtime.bootstrap('usr_taskowner0001'),ctx={actor_id:boot.actor_id,...boot.scope};
 const instance=boot.instances.find(instance=>instance.applet.id.endsWith('/today'));
 const profile=async(context,instance_id,collection_id)=>{
  const b=await runtime.bootstrapScope(context.actor_id,{tenant_id:context.tenant_id,workspace_id:context.workspace_id,collection_id});
  const selected=b.instances.find(item=>item.instance_id===instance_id)||(!instance_id?b.instances[0]:null);
  if(!selected)throw Object.assign(new Error('Unavailable'),{code:'NOT_AVAILABLE',status:404});
  const pins=selected.datasets[0].requested_operations.filter(pin=>b.collection_role!=='reader'||[OPERATION_PINS.list.id,OPERATION_PINS.get.id].includes(pin.id));
  return {instance:selected,availableOperations:pins.map(pin=>pin.id),calendarAllowed:false,canWrite:b.collection_role!=='reader'};
 };
 const tasks=(options={})=>new AgentTaskRuntime(runtime,{profile,calendar:async()=>({availability:'denied',completeness:'unknown'}),...options});
 const create=async(title='Protected commitment')=>(await runtime.command(ctx,{request_key:`req_${randomUUID()}`,instance_id:instance.instance_id,run_id:null,operation:OPERATION_PINS.create,target:boot.collection_ref,expected_version:null,input:{title,notes:'private field never in graph',due:null}})).resource;
 const request=(target,extra={})=>({prompt:'Review my commitments and prepare an interface',kind:target?'complete':'review',request_key:`task_${randomUUID().replaceAll('-','')}`,instance_id:instance.instance_id,collection_id:boot.collection_ref.collection_id,...(target?{target_ref:target.ref}:{}),...extra});
 return {runtime,boot,ctx,instance,profile,tasks,create,request};
}
test('LangGraph review publishes our V2 grammar and keeps source records/keys out of durable checkpoints',{skip},async t=>{
 const f=await fixture(t);await f.create('Never serialize this record title');
 const tasks=f.tasks(),body=f.request(null,{apiKey:'synthetic-secret-never-store'});
 const result=await tasks.start(f.ctx,body);
 assert.equal(result.status,'completed');assert.equal(result.plan.view,'custom');assert.match(result.plan.surface.intent,/table-/);assert.equal(result.summary.loadedCount,1);
 assert.equal(result.run.checkpoint.view,'custom');
 const snapshot=await tasks.graph(f.ctx,await tasks.row(f.ctx,result.id)).getState(tasks.config(f.ctx,result.id));
 const persisted=JSON.stringify(snapshot);
 for(const value of ['Never serialize this record title','private field never in graph','synthetic-secret-never-store'])assert.equal(persisted.includes(value),false);
 assert.equal((await tasks.start(f.ctx,body)).run.id,result.run.id,'Exact start replay does not publish another run');
 await assert.rejects(tasks.start(f.ctx,{...body,prompt:'Changed'}),{code:'IDEMPOTENCY_CONFLICT'});
});
test('completion interrupts, survives restart, replays the commit/checkpoint crash gap exactly once',{skip},async t=>{
 const f=await fixture(t),resource=await f.create();let crashes=1;
 const tasks=f.tasks({fault:async()=>{if(crashes-- >0)throw new Error('simulated process crash after operation commit');}});
 const pending=await tasks.start(f.ctx,f.request(resource));assert.equal(pending.status,'waiting');
 assert.equal((await f.runtime.get(f.ctx,resource.ref)).state.status,'open');
 await assert.rejects(tasks.invoke(f.ctx,pending.id,{approved:true}),/simulated process crash/);
 assert.equal((await f.runtime.get(f.ctx,resource.ref)).record_version,2);
 const afterCrash=await tasks.inspect(f.ctx,pending.id);assert.ok(afterCrash.receipt,'Confirmed operation receipt is visible despite missing graph checkpoint');
 const reopened=f.tasks();const finished=await reopened.invoke(f.ctx,pending.id);
 assert.equal(finished.status,'completed');assert.equal(finished.receipt.invocation_id,afterCrash.receipt.invocation_id);
 assert.equal((await f.runtime.get(f.ctx,resource.ref)).record_version,2);
 assert.equal((await reopened.invoke(f.ctx,pending.id,{approved:true})).run.id,finished.run.id);
 assert.equal((await f.runtime.pool.query(`SELECT count(*)::int AS count FROM ${f.runtime.table('invocations')} WHERE request_key=$1`,[`agent_${pending.id}`])).rows[0].count,1);
});
test('approval cannot exceed current grants; task IDs cannot cross actor scope',{skip},async t=>{
 const f=await fixture(t),resource=await f.create(),other='usr_taskwriter0002';
 await f.runtime.bootstrap(other);await f.runtime.grant(f.ctx,{collection_ref:f.boot.collection_ref,actor_id:other,role:'writer'});
 const context={...f.ctx,actor_id:other},tasks=f.tasks();
 const pending=await tasks.start(context,f.request(resource));assert.equal(pending.status,'waiting');
 await assert.rejects(tasks.inspect(f.ctx,pending.id),{code:'NOT_AVAILABLE'});
 await f.runtime.grant(f.ctx,{collection_ref:f.boot.collection_ref,actor_id:other,role:'reader'});
 await assert.rejects(tasks.invoke(context,pending.id,{approved:true}),{code:'CAPABILITY_UNAVAILABLE'});
 assert.equal((await f.runtime.get(f.ctx,resource.ref)).record_version,1);
});
test('cancel, decline, expiry and stale selected versions never execute a new write',{skip},async t=>{
 const f=await fixture(t),tasks=f.tasks();
 const resource=await f.create();
 const cancelled=await tasks.start(f.ctx,f.request(resource));await tasks.cancel(f.ctx,cancelled.id);
 await assert.rejects(tasks.invoke(f.ctx,cancelled.id,{approved:true}),{code:'CANCELLED'});
 const declined=await tasks.start(f.ctx,f.request(resource));const no=await tasks.invoke(f.ctx,declined.id,{approved:false});assert.equal(no.receipt,null);
 const expired=await tasks.start(f.ctx,f.request(resource));await f.runtime.pool.query(`UPDATE ${tasks.table} SET expires_at=now()-interval '1 second' WHERE id=$1`,[expired.id]);
 await assert.rejects(tasks.invoke(f.ctx,expired.id,{approved:true}),{code:'TASK_EXPIRED'});
 const stale=await tasks.start(f.ctx,f.request(resource));
 await f.runtime.command(f.ctx,{request_key:`req_${randomUUID()}`,instance_id:f.instance.instance_id,run_id:null,operation:OPERATION_PINS.reschedule,target:resource.ref,expected_version:1,input:{due:{date:'2026-11-05',time_zone:'UTC'}}});
 await assert.rejects(tasks.invoke(f.ctx,stale.id,{approved:true}),{code:'VERSION_CONFLICT'});
 assert.equal((await f.runtime.get(f.ctx,resource.ref)).state.status,'open');
});

test('cancellation winning the operation gate prevents a concurrent write',{skip},async t=>{
 const f=await fixture(t),resource=await f.create(),tasks=f.tasks();
 const pending=await tasks.start(f.ctx,f.request(resource));
 const original=f.runtime.command.bind(f.runtime);let enter,release;
 const entered=new Promise(resolve=>enter=resolve),gate=new Promise(resolve=>release=resolve);
 f.runtime.command=async(...args)=>{enter();await gate;return original(...args);};
 const running=tasks.invoke(f.ctx,pending.id,{approved:true});
 const rejection=assert.rejects(running);
 await entered;const cancelled=await tasks.cancel(f.ctx,pending.id);assert.equal(cancelled.status,'cancelled');release();await rejection;
 assert.equal((await f.runtime.get(f.ctx,resource.ref)).record_version,1);
});


test('concurrent graph tasks leave database capacity for ordinary app actions',{skip,timeout:5000},async t=>{
 const f=await fixture(t);let count=0,entered,release;
 const ready=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);t.after(()=>release());
 const tasks=f.tasks({profile:async(...args)=>{const result=await f.profile(...args);return {...result,calendarAllowed:true,availableOperations:[...result.availableOperations,OPERATION_PINS.calendarList.id]};},calendar:async()=>{if(++count===2)entered();await gate;return {availability:'available',completeness:'partial'};}});
 const requests=[tasks.start(f.ctx,f.request(null)),tasks.start(f.ctx,f.request(null))];
 await ready;
 await assert.rejects(tasks.start(f.ctx,f.request(null)),{code:'TASK_BUSY'});
 assert.ok(await f.create('An ordinary action still works during agent tasks'));
 release();const completed=await Promise.all(requests);assert.equal(completed.every(task=>task.status==='completed'),true);
});
