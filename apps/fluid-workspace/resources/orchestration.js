// Host-only orchestration. The SDK grammar, data model and operation gateway remain authoritative.
import { createHash, randomUUID } from 'node:crypto';
import { Annotation, Command, END, START, StateGraph, interrupt } from '@langchain/langgraph';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { OPERATION_PINS, canonicalStringify, contractError } from './contracts.js';
import { validateWorkspaceSurface } from './grammar.js';
import { planAssistant } from './assistant-agent.js';
const hash=value=>createHash('sha256').update(value).digest('hex');
const fail=(message,code='INVALID_ARGUMENT',status=400)=>contractError(message,code,status);
const State=Annotation.Root({taskId:Annotation(),summary:Annotation(),expectedVersion:Annotation(),plan:Annotation(),timings:Annotation(),approved:Annotation(),receipt:Annotation(),runId:Annotation(),observedVersion:Annotation()});
const setupPromises=new WeakMap(),executionSlots=new WeakMap();
const TASK_AGE_MS=30*60*1000;
function abortable(promise,signal){
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(fail(signal.reason?.name==='TimeoutError'?'Task deadline exceeded.':'Task cancelled.',signal.reason?.name==='TimeoutError'?'DEADLINE_EXCEEDED':'CANCELLED',signal.reason?.name==='TimeoutError'?504:499));
    if(signal?.aborted){abort();return;}
    signal?.addEventListener('abort',abort,{once:true});
    Promise.resolve(promise).then(resolve,reject).finally(()=>signal?.removeEventListener('abort',abort));
  });
}
const idPattern=/^agt_[a-f0-9]{32}$/;
export class AgentTaskRuntime {
  constructor(runtime,{profile,calendar,fetchImpl,fault}={}) {
    this.runtime=runtime;this.profile=profile;this.calendar=calendar;this.fetchImpl=fetchImpl;this.fault=fault;
    this.schema=`${runtime.namespace}_agent`;this.table=`"${this.schema}".tasks`;this.active=new Map();
    this.saver=new PostgresSaver(runtime.pool,undefined,{schema:this.schema});
  }
  async setup(){
    if(!setupPromises.has(this.runtime))setupPromises.set(this.runtime,(async()=>{
      const c=await this.runtime.pool.connect();
      try{
        await c.query('SELECT pg_advisory_lock(hashtext($1))',[this.schema]);
        await this.saver.setup();
        await c.query(`CREATE TABLE IF NOT EXISTS ${this.table} (id text PRIMARY KEY, actor_id text NOT NULL, tenant_id text NOT NULL, workspace_id text NOT NULL, collection_id text NOT NULL, instance_id text NOT NULL, request_key text NOT NULL, fingerprint text NOT NULL, prompt text NOT NULL, kind text NOT NULL, target_ref jsonb, settings jsonb NOT NULL, status text NOT NULL DEFAULT 'pending', error_code text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, UNIQUE(actor_id,tenant_id,workspace_id,request_key))`);
      }finally{await c.query('SELECT pg_advisory_unlock(hashtext($1))',[this.schema]);c.release();}
    })().catch(error=>{setupPromises.delete(this.runtime);throw error;}));
    return setupPromises.get(this.runtime);
  }
  config(ctx,id){return {configurable:{thread_id:hash(`${this.schema}:${ctx.actor_id}:${ctx.tenant_id}:${ctx.workspace_id}:${id}`)},recursionLimit:16};}
  async row(ctx,id){
    await this.setup();if(!idPattern.test(id||''))throw fail('Task is unavailable.','NOT_AVAILABLE',404);
    const row=(await this.runtime.pool.query(`SELECT * FROM ${this.table} WHERE id=$1 AND actor_id=$2 AND tenant_id=$3 AND workspace_id=$4`,[id,ctx.actor_id,ctx.tenant_id,ctx.workspace_id])).rows[0];
    if(!row)throw fail('Task is unavailable.','NOT_AVAILABLE',404);
    await this.runtime.tx(c=>this.runtime.authorize(c,ctx,{tenant_id:row.tenant_id,workspace_id:row.workspace_id,collection_id:row.collection_id}));
    return row;
  }
  async current(ctx,row,{allowExpired=false}={}){
    const latest=await this.row(ctx,row.id);
    if(latest.status==='cancelled')throw fail('Task cancelled.','CANCELLED',409);
    if(!allowExpired&&Date.parse(latest.expires_at)<=Date.now())throw fail('Task context expired. Start a fresh task.','TASK_EXPIRED',409);
    const profile=await this.profile(ctx,row.instance_id,row.collection_id);
    if(!profile.availableOperations.includes(OPERATION_PINS.list.id)||row.kind==='complete'&&![OPERATION_PINS.complete.id,OPERATION_PINS.get.id].every(id=>profile.availableOperations.includes(id)))throw fail('Task capability is no longer available.','CAPABILITY_UNAVAILABLE',403);
    return profile;
  }
  graph(ctx,row,options={}){
    const check=async()=>{options.signal?.throwIfAborted();return this.current(ctx,row);};
    const builder=new StateGraph(State)
      .addNode('read',async()=>{
        const profile=await check();
        const page=await this.runtime.list(ctx,{collection_ref:{tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id,collection_id:row.collection_id},limit:100});
        const source=profile.calendarAllowed?await abortable(this.calendar(ctx),options.signal):{availability:'denied',completeness:'unknown'};
        let expectedVersion=null;
        if(row.kind==='complete'){
          const target=await this.runtime.get(ctx,row.target_ref);
          if(target.state.status!=='open')throw fail('Select an open commitment.','PRECONDITION_FAILED',409);
          expectedVersion=target.record_version;
        }
        // Persist only counts, coverage and the selected resource version. No source rows or calendar contents.
        return {expectedVersion,summary:{loadedCount:page.items.length,openCount:page.items.filter(item=>item.state.status==='open').length,completeness:page.completeness,calendarAvailability:source.availability,calendarCompleteness:source.completeness}};
      })
      .addNode('propose',async state=>{
        const profile=await check();
        const planned=await planAssistant({prompt:row.prompt,connector:row.settings.connector,apiKey:options.apiKey,model:row.settings.model,mode:'compose',timeZone:row.settings.timeZone,availableOperations:profile.availableOperations,fetchImpl:this.fetchImpl,signal:options.signal,contextSummary:state.summary});
        await check();
        return {plan:planned.plan,timings:planned.timings};
      })
      .addNode('review',async()=>{
        await check();
        return {approved:row.kind==='complete'?interrupt({kind:'confirm-complete',task_id:row.id,target_ref:row.target_ref,expires_at:new Date(row.expires_at).toISOString()}).approved===true:false};
      })
      .addNode('execute',async state=>{
        const profile=await check();
        const valid=validateWorkspaceSurface(state.plan.surface,profile);
        if(!valid.valid||state.plan.sections.includes('calendar')&&!profile.calendarAllowed)throw fail('The proposed interface is no longer permitted.','SURFACE_UNAVAILABLE',409);
        if(row.kind!=='complete'||!state.approved)return {};
        const result=await this.runtime.command(ctx,{request_key:`agent_${row.id}`,instance_id:row.instance_id,run_id:null,operation:OPERATION_PINS.complete,target:row.target_ref,expected_version:state.expectedVersion,input:{}},{beforeExecute:async c=>{
          const current=(await c.query(`SELECT status,expires_at FROM ${this.table} WHERE id=$1 FOR UPDATE`,[row.id])).rows[0];
          if(current.status==='cancelled'||Date.parse(current.expires_at)<=Date.now())throw fail('Task cancelled or expired.','CANCELLED',409);
        }});
        // Fault hook exercises the commit/checkpoint crash gap; never exposed to agents or HTTP requests.
        await this.fault?.('after-command',row.id);
        return {receipt:{invocation_id:result.receipt.invocation_id,resource_version:result.receipt.resource_version,outcome:result.receipt.outcome}};
      })
      .addNode('observe',async state=>{
        await check();if(!state.receipt)return {};
        const resource=await this.runtime.get(ctx,row.target_ref);
        if(resource.state.status!=='completed'||resource.record_version<state.receipt.resource_version)throw fail('Confirmed operation could not be read back.','OBSERVATION_FAILED',409);
        return {observedVersion:resource.record_version};
      })
      .addNode('publish',async state=>{
        const profile=await check();
        const checked=validateWorkspaceSurface(state.plan.surface,profile);
        if(!checked.valid)throw fail('The interface is no longer permitted.','SURFACE_UNAVAILABLE',409);
        if(state.plan.sections.includes('calendar')&&!profile.calendarAllowed)throw fail('Calendar capability changed.','CAPABILITY_UNAVAILABLE',409);
        const run=await this.runtime.createRun(ctx,{objective:row.prompt,instance_id:row.instance_id,run_id:`run_${hash(row.id).slice(0,32)}`});
        await this.runtime.checkpointRun(ctx,run.id,{view:'custom',focus:state.plan.focus,sections:state.plan.sections,surface:state.plan.surface,grammar_digest:checked.grammar_digest,instance_id:row.instance_id});
        return {runId:run.id,plan:{...state.plan,grammar_digest:checked.grammar_digest}};
      })
      .addEdge(START,'read').addEdge('read','propose').addEdge('propose','review').addEdge('review','execute').addEdge('execute','observe').addEdge('observe','publish').addEdge('publish',END);
    return builder.compile({checkpointer:this.saver});
  }
  async start(ctx,body){
    await this.setup();
    if(typeof body.prompt!=='string'||!body.prompt.trim()||body.prompt.length>2000||!['review','complete'].includes(body.kind)||typeof body.request_key!=='string'||!/^[A-Za-z0-9_-]{8,128}$/.test(body.request_key))throw fail('Enter a bounded task, kind and request key.');
    const profile=await this.profile(ctx,body.instance_id,body.collection_id);
    if(!profile.availableOperations.includes(OPERATION_PINS.list.id)||body.kind==='complete'&&![OPERATION_PINS.get.id,OPERATION_PINS.complete.id].every(id=>profile.availableOperations.includes(id)))throw fail('Task capability is unavailable.','CAPABILITY_UNAVAILABLE',403);
    const collection=profile.instance.datasets.find(dataset=>dataset.alias==='commitments').collection;
    if(body.kind==='complete'){
      const ref=body.target_ref;
      if(!ref||Object.keys(ref).sort().join(',')!=='collection_id,resource_id,tenant_id,workspace_id'||ref.tenant_id!==ctx.tenant_id||ref.workspace_id!==ctx.workspace_id||ref.collection_id!==collection.collection_id)throw fail('Select an authorized commitment.');
      await this.runtime.get(ctx,ref);
    }else if(body.target_ref!==undefined)throw fail('Review tasks do not accept a write target.');
    const settings={connector:body.connector||'mock',model:body.model||null,timeZone:body.time_zone||'UTC'};
    if(!['mock','openrouter'].includes(settings.connector)||settings.connector==='openrouter'&&(typeof settings.model!=='string'||!/^[a-zA-Z0-9_.:/-]{1,200}$/.test(settings.model)))throw fail('Invalid task connector/model.');
    try{new Intl.DateTimeFormat('en',{timeZone:settings.timeZone}).format();}catch{throw fail('Invalid task timezone.');}
    const fingerprint=hash(canonicalStringify({settings,prompt:body.prompt,kind:body.kind,target_ref:body.target_ref||null,instance_id:profile.instance.instance_id,collection}));
    const result=await this.runtime.pool.query(`INSERT INTO ${this.table}(id,actor_id,tenant_id,workspace_id,collection_id,instance_id,request_key,fingerprint,prompt,kind,target_ref,settings,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT(actor_id,tenant_id,workspace_id,request_key) DO UPDATE SET request_key=excluded.request_key RETURNING *`,[`agt_${randomUUID().replaceAll('-','')}`,ctx.actor_id,ctx.tenant_id,ctx.workspace_id,collection.collection_id,profile.instance.instance_id,body.request_key,fingerprint,body.prompt,body.kind,body.target_ref||null,settings,new Date(Date.now()+TASK_AGE_MS)]);
    const row=result.rows[0];if(row.fingerprint!==fingerprint)throw fail('Task request key was reused with different content.','IDEMPOTENCY_CONFLICT',409);
    return this.invoke(ctx,row.id,{...body,initial:true});
  }
  async invoke(ctx,id,options={}){
    const row=await this.row(ctx,id);
    if((executionSlots.get(this.runtime)||0)>=2)throw fail('Two agent tasks are already running. Retry shortly.','TASK_BUSY',409);
    executionSlots.set(this.runtime,(executionSlots.get(this.runtime)||0)+1);
    let lock;
    const key=`agent:${this.config(ctx,id).configurable.thread_id}`;let acquired=false,running=false;
    const controller=new AbortController(),signal=options.signal?AbortSignal.any([controller.signal,options.signal,AbortSignal.timeout(30000)]):AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]);
    try{
      lock=await this.runtime.pool.connect();
      acquired=(await lock.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok',[key])).rows[0].ok;
      if(!acquired)throw fail('Task is already running.','TASK_BUSY',409);
      await this.current(ctx,row);
      if(row.status==='completed')return this.inspect(ctx,id);
      this.active.set(id,controller);
      const graph=this.graph(ctx,row,{...options,signal}),config={...this.config(ctx,id),signal,durability:'sync'};
      const snapshot=await graph.getState(config);
      let input;
      if(!snapshot.values?.taskId)input={taskId:id};
      else if(snapshot.tasks?.some(task=>task.interrupts?.length)){
        if(options.initial||options.approved===undefined)return this.inspect(ctx,id);
        if(typeof options.approved!=='boolean')throw fail('Review the pending action before continuing.');
        input=new Command({resume:{approved:options.approved}});
      }else input=null;
      await this.runtime.pool.query(`UPDATE ${this.table} SET status='running',error_code=NULL,updated_at=now() WHERE id=$1 AND status<>'cancelled'`,[id]);
      running=true;await graph.invoke(input,config);
      const next=await graph.getState(config),waiting=next.tasks?.some(task=>task.interrupts?.length);
      await this.runtime.pool.query(`UPDATE ${this.table} SET status=$2,updated_at=now() WHERE id=$1 AND status<>'cancelled'`,[id,waiting?'waiting':'completed']);
      return this.inspect(ctx,id);
    }catch(error){
      if(acquired&&running)await this.runtime.pool.query(`UPDATE ${this.table} SET status='failed',error_code=$2,updated_at=now() WHERE id=$1 AND status NOT IN ('cancelled','completed')`,[id,error.code||'EXECUTION_FAILED']);
      throw error;
    }finally{
      if(this.active.get(id)===controller)this.active.delete(id);
      try{if(acquired)await lock.query('SELECT pg_advisory_unlock(hashtext($1))',[key]);}finally{lock?.release();executionSlots.set(this.runtime,(executionSlots.get(this.runtime)||1)-1);}
    }
  }
  async inspect(ctx,id){
    const row=await this.row(ctx,id),profile=await this.profile(ctx,row.instance_id,row.collection_id);
    const snapshot=await this.graph(ctx,row).getState(this.config(ctx,id)),state=snapshot.values||{};
    const effect=(await this.runtime.pool.query(`SELECT result->'receipt' AS receipt FROM ${this.runtime.table('invocations')} WHERE tenant_id=$1 AND actor_id=$2 AND request_key=$3`,[ctx.tenant_id,ctx.actor_id,`agent_${row.id}`])).rows[0]?.receipt;
    const result={id,kind:row.kind,prompt:row.prompt,status:row.status,instance_id:row.instance_id,expires_at:new Date(row.expires_at).toISOString(),error_code:row.error_code,summary:state.summary?{...state.summary,...(!profile.calendarAllowed?{calendarAvailability:'denied',calendarCompleteness:'unknown'}:{})}:null,timings:state.timings||null,receipt:state.receipt||(effect?{invocation_id:effect.invocation_id,resource_version:effect.resource_version,outcome:effect.outcome}:null)};
    // Current policy is rechecked for every read. Checkpoint data is never returned wholesale.
    if(Date.parse(row.expires_at)<=Date.now()){result.status='expired';return result;}
    if(row.kind==='complete'){
      if(!profile.availableOperations.includes(OPERATION_PINS.complete.id))throw fail('Task capability is no longer available.','CAPABILITY_UNAVAILABLE',403);
      const target=await this.runtime.get(ctx,row.target_ref);
      result.target={ref:target.ref,title:target.state.title,status:target.state.status,expected_version:state.expectedVersion};
    }
    if(row.status==='completed'&&state.plan){
      const valid=validateWorkspaceSurface(state.plan.surface,profile);
      if(valid.valid&&(!state.plan.sections.includes('calendar')||profile.calendarAllowed)){result.plan={...state.plan,grammar_digest:valid.grammar_digest};result.run=await this.runtime.getRun(ctx,state.runId);}
      else result.status='unavailable';
    }
    return result;
  }
  async list(ctx){
    await this.setup();const rows=(await this.runtime.pool.query(`SELECT id FROM ${this.table} WHERE actor_id=$1 AND tenant_id=$2 AND workspace_id=$3 ORDER BY created_at DESC LIMIT 25`,[ctx.actor_id,ctx.tenant_id,ctx.workspace_id])).rows;
    const result=[];for(const row of rows){try{result.push(await this.inspect(ctx,row.id));}catch(error){if(![403,404,409].includes(error.status))throw error;}}return result;
  }
  async cancel(ctx,id){
    const row=await this.row(ctx,id);
    await this.runtime.pool.query(`UPDATE ${this.table} SET status='cancelled',updated_at=now() WHERE id=$1 AND status<>'completed'`,[row.id]);this.active.get(id)?.abort();
    return this.inspect(ctx,id);
  }
}
