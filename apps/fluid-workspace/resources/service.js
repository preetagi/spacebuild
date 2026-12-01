import { createHash } from 'node:crypto';
import { ResourceStore } from './store.js';
import { resourceConnection } from './postgres.js';
import { BUILTIN_APPLETS, OPERATION_PINS, compileAppletPackage, exportAppletPackage, normalizeCalendarResult, parseStrictJson } from './contracts.js';
import { planAssistant } from './assistant-agent.js';
import { describeGrammar, grammarTools, validateWorkspaceSurface } from './grammar.js';
import { AgentTaskRuntime } from './orchestration.js';
import { validateAppletState } from '../domain.js';
import { createContextGateway } from './context-gateway.js';
const fail = (message, code='INVALID_ARGUMENT',status=400) => Object.assign(new Error(message),{code,status});
const hash = value => createHash('sha256').update(value).digest('hex').slice(0,24);
export function resourceNamespaceForWorkspace(databasePath, env = process.env) {
  const namespace = env.FLUID_RESOURCE_NAMESPACE || `flow_${hash(databasePath).slice(0,16)}`;
  if (!/^flow_[a-f0-9]+$/.test(namespace) || namespace.length > 60) throw fail('Workspace resource namespace is invalid.');
  return namespace;
}
export async function ensureGeneratedAppOwnerResourceScope(collaborationStore, appId, principal, ctx) {
  if (!collaborationStore || !principal) return false;
  await collaborationStore.ensureOwner(appId, principal);
  return collaborationStore.setResourceScope(appId, principal, ctx);
}
const actorIdFromOpaqueIdentity = value => /^([a-f0-9]{64})$/i.test(String(value || ''))
  ? `usr_${String(value).slice(0,24)}`
  : `usr_${hash(value)}`;
function only(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key=>!keys.includes(key))) throw fail('Request contains unsupported fields.');
  return value;
}
function grammarQuery(url, extras=[]) {
  const query=only(Object.fromEntries(url.searchParams),['tenant_id','workspace_id','collection_id','instance_id',...extras]);
  if([...url.searchParams.keys()].length!==Object.keys(query).length)throw fail('Grammar query fields must not repeat.');
  return query;
}
function grammarInstance(query,body) {
  if(query.instance_id!==undefined&&body.instance_id!==undefined&&query.instance_id!==body.instance_id)throw fail('Grammar query and body installations must match.');
  return body.instance_id??query.instance_id;
}
export async function readAssistantJson(request, limit=65536) {
  const chunks=[];let size=0;
  for await (const chunk of request) {size+=chunk.length;if(size>limit)throw fail('Request is too large.','INVALID_ARGUMENT',413);chunks.push(chunk);}
  let text;try{text=new TextDecoder('utf8',{fatal:true}).decode(Buffer.concat(chunks));}catch{throw fail('Request must be valid UTF-8 JSON.');}
  const value=parseStrictJson(text,{maxBytes:limit,maxDepth:16,maxNodes:10000});
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail('Request must be an object.');
  return value;
}
export function resourceBindingsForGeneratedApp(bindings) {
  return bindings.filter(binding => binding.operation !== 'ai.run');
}
export function createAssistantService({databasePath,env=process.env,connectionConfig,agentFetchImpl,calendarReadImpl,legacyImport,generatedAppImport,contextGateway:providedContextGateway,collaborationStore}) {
  let pending, closing;const taskRuntimes=new Map();
  const contextGateway=providedContextGateway||createContextGateway({env,fetchImpl:agentFetchImpl||globalThis.fetch});
  async function store() {
    if(!pending) pending=(async()=>{
      const config=connectionConfig || (await resourceConnection({databasePath,env})).connectionConfig;
      const poolMax=Number(env.FLUID_DATABASE_POOL_MAX || (env.VERCEL === '1' ? 1 : 10));
      return ResourceStore.open({connectionConfig:{...config,max:poolMax},namespace:resourceNamespaceForWorkspace(databasePath, env)});
    })().catch(error=>{pending=null;throw error;});
    return pending;
  }
  async function identity(principal, selection) {
    const actor_id=`usr_${hash(principal ? `${principal.issuer}\0${principal.subject}` : 'loopback-development-user')}`;
    const runtime=await store();const personal=await runtime.bootstrap(actor_id);
    const boot=selection?await runtime.bootstrapScope(actor_id,selection):{...personal,workspaces:await runtime.workspaces(actor_id),collections:await runtime.collections({actor_id,...personal.scope}),collection_role:'owner'};
    const personalScope=boot.scope.tenant_id===personal.scope.tenant_id&&boot.scope.workspace_id===personal.scope.workspace_id;
    return {runtime,boot,ctx:{actor_id,...boot.scope},personalScope};
  }
  async function sharedGeneratedScope(principal, app_id) {
    const base=await identity(principal);
    const access=await collaborationStore?.resourceAccess(app_id,principal);
    if(!access)return {...base,access:null};
    const ctx={...base.ctx,tenant_id:access.tenant_id,workspace_id:access.workspace_id};
    if(access.role!=='owner')await base.runtime.grantGeneratedAppAccess(ctx,app_id,access.role);
    return {...base,ctx,access,personalScope:false};
  }
  async function revokeSharedGeneratedMember(app_id, memberIdentity, ownerPrincipal) {
    const access=await collaborationStore?.resourceAccess(app_id,ownerPrincipal);
    if(!access||access.role!=='owner')return {revoked:0};
    const actor_id=actorIdFromOpaqueIdentity(memberIdentity);
    const base=await identity(ownerPrincipal);
    const ctx={...base.ctx,actor_id,tenant_id:access.tenant_id,workspace_id:access.workspace_id};
    return base.runtime.revokeGeneratedAppAccess(ctx,app_id,actor_id);
  }
  async function deleteSharedGeneratedApp(app_id, ownerPrincipal) {
    const access=await collaborationStore?.resourceAccess(app_id,ownerPrincipal);
    if(!access||access.role!=='owner')return {deleted:false};
    const base=await identity(ownerPrincipal),ctx={...base.ctx,tenant_id:access.tenant_id,workspace_id:access.workspace_id};
    try { await base.runtime.deleteGeneratedApp(ctx,app_id); } catch(error) { if(error.status!==404&&error.code!=='NOT_AVAILABLE')throw error; }
    await collaborationStore.deleteApp(app_id,ownerPrincipal);
    return {deleted:true};
  }
  async function calendar({ctx,connector,query,allowed=true}) {
    const now=new Date();const start_at=query?.start_at || new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())).toISOString();
    const end_at=query?.end_at || new Date(Date.parse(start_at)+7*86400000).toISOString();
    const source_binding_id=`src_${hash(`${ctx.actor_id}:unconnected-calendar`)}`;
    const collection_id=`col_${hash(`${ctx.actor_id}:calendar-projection`)}`;
    const fallback={scope:ctx,collection_id,source_binding_id,container_id:'primary',start_at,end_at};
    try {
      if(!allowed)return normalizeCalendarResult({...fallback,availability:'denied'});
      if(!calendarReadImpl && !connector.status().capabilities.includes('google_calendar.list')) return normalizeCalendarResult({...fallback,availability:'denied'});
      const raw=calendarReadImpl ? await calendarReadImpl({ctx,start_at,end_at}) : await connector.readCalendarWindow({start_at,end_at});
      // Bind identity to the actual provider calendar/account, not a transient token generation.
      if(typeof raw.account_id!=='string'||!raw.account_id||typeof raw.container_id!=='string'||!raw.container_id)throw fail('Calendar source identity is unavailable.');
      const binding=`src_${hash(`${ctx.actor_id}:google.calendar:${raw.account_id}:${raw.container_id}`)}`;
      return normalizeCalendarResult({...fallback,...raw,scope:ctx,collection_id,source_binding_id:binding,account_binding_id:binding,start_at,end_at});
    } catch {return normalizeCalendarResult({...fallback,availability:'unavailable'});}
  }
  async function capabilities({runtime,boot,ctx,personalScope,googleConnector,instance_id}) {
    const collections=await runtime.collections(ctx);
    const collection=collections.find(item=>item.collection_ref.collection_id===boot.collection_ref.collection_id);
    if(!collection)throw fail('Resource or operation is not available.','NOT_AVAILABLE',404);
    const instances=(await runtime.instances(ctx)).filter(item=>item.lifecycle==='installed'&&item.datasets.some(dataset=>dataset.alias==='commitments'&&dataset.collection.collection_id===boot.collection_ref.collection_id));
    const instance=instance_id===undefined?(instances.find(item=>item.applet.id.endsWith('/today'))||instances[0]):instances.find(item=>item.instance_id===instance_id);
    if(!instance)throw fail('Install an enabled applet for this collection first.','CAPABILITY_UNAVAILABLE',409);
    const dataset=instance.datasets.find(item=>item.alias==='commitments'&&item.collection.collection_id===boot.collection_ref.collection_id);
    const availableOperations=Object.values(OPERATION_PINS).filter(pin=>dataset.requested_operations.some(offered=>offered.id===pin.id&&offered.version===pin.version&&offered.sha256===pin.sha256)).filter(pin=>collection.role!=='reader'||[OPERATION_PINS.get.id,OPERATION_PINS.list.id].includes(pin.id)).map(pin=>pin.id);
    const compiled=await runtime.packageForInstance(ctx,instance.instance_id);
    const calendarAllowed=personalScope&&!!(calendarReadImpl||googleConnector.status().capabilities.includes('google_calendar.list'))&&compiled.manifest.optional_operations.some(pin=>pin.id===OPERATION_PINS.calendarList.id&&pin.sha256===OPERATION_PINS.calendarList.sha256);
    if(calendarAllowed)availableOperations.push(OPERATION_PINS.calendarList.id);
    return {instance,availableOperations,calendarAllowed,canWrite:collection.role!=='reader'&&[OPERATION_PINS.create,OPERATION_PINS.complete,OPERATION_PINS.reschedule].some(pin=>availableOperations.includes(pin.id))};
  }
  function checkedSurface(checkpoint,profile) {
    const checked=validateWorkspaceSurface(checkpoint.surface,{...profile,grammar_digest:checkpoint.grammar_digest});
    if(!checked.valid)throw Object.assign(fail(checked.issues[0]?.message||'Surface is unavailable in this scope.',checked.issues[0]?.code||'INVALID_SURFACE',checked.issues[0]?.code==='STALE_GRAMMAR'?409:400),{issues:checked.issues});
    if(!Array.isArray(checkpoint.sections)||!checkpoint.sections.length||new Set(checkpoint.sections).size!==checkpoint.sections.length||checkpoint.sections.some(section=>!['metrics','commitments','calendar'].includes(section))||checkpoint.sections.includes('calendar')&&!profile.calendarAllowed)throw fail('Surface sections require currently offered capabilities.','CAPABILITY_UNAVAILABLE',409);
    if(!['open','completed','all'].includes(checkpoint.focus))throw fail('Surface focus is invalid.');
    if(checkpoint.surface_document!==undefined)throw fail('Custom checkpoints store only the validated surface, not an alternate flow document.');
    return checked;
  }
  async function revalidateRuns(runs,scope) {
    return Promise.all(runs.map(async run=>{
      const instance_id=await scope.runtime.runInstanceId(scope.ctx,run.id);
      if(run.checkpoint?.view!=='custom') {
        const checkpoint=Object.fromEntries(Object.entries(run.checkpoint||{}).filter(([key])=>['view','focus','sections'].includes(key)));
        return {...run,instance_id,checkpoint};
      }
      try {
        if(run.checkpoint.instance_id!==instance_id)throw fail('Checkpoint installation changed.');
        const checked=checkedSurface({...run.checkpoint,grammar_digest:undefined},await capabilities({...scope,instance_id}));
        return {...run,instance_id,checkpoint:{...run.checkpoint,grammar_digest:checked.grammar_digest}};
      } catch(error) {
        if(!error.status||error.status>=500)throw error;
        return {...run,instance_id,checkpoint:{view:'unavailable',reason:'SURFACE_UNAVAILABLE'}};
      }
    }));
  }
  return {
    async handle(request,response,url,{principal,googleConnector,send}) {
      if(!url.pathname.startsWith('/api/assistant/'))return false;
      const start=performance.now();
      try {
        const selecting=['tenant_id','workspace_id','collection_id'].some(key=>url.searchParams.has(key));
        if(selecting&&(!url.searchParams.get('tenant_id')||!url.searchParams.get('workspace_id')))throw fail('Select both tenant and workspace explicitly.');
        const selection=selecting?Object.fromEntries(['tenant_id','workspace_id','collection_id'].filter(key=>url.searchParams.has(key)).map(key=>[key,url.searchParams.get(key)])):null;
        const {runtime,boot,ctx,personalScope}=await identity(principal,selection);
        const action=url.pathname.slice('/api/assistant/'.length);
        const reply=(data,status=200)=>{send(response,status,data);return true;};
        const scope={runtime,boot,ctx,personalScope,googleConnector};
        if(action==='context/memory/status'&&request.method==='GET')return reply(await contextGateway.health());
        if(action==='context/memory/search'&&request.method==='POST'){
          const body=only(await readAssistantJson(request),['query','limit']);
          return reply(await contextGateway.search(ctx,body.query,{limit:body.limit??5}));
        }
        if(action==='context/memory/episodes'&&request.method==='GET'){
          const query=only(Object.fromEntries(url.searchParams),['tenant_id','workspace_id','collection_id','limit','kind']);
          if([...url.searchParams.keys()].length!==Object.keys(query).length)throw fail('Context query fields must not repeat.');
          const limit=query.limit===undefined?30:Number(query.limit);
          const kind=query.kind===undefined?'all':query.kind;
          if(!['all','project_principle','user_context'].includes(kind))throw fail('Context kind is invalid.');
          return reply(await contextGateway.list(ctx,{limit,kind}));
        }
        if(action==='context/memory/episodes'&&request.method==='POST'){
          const body=only(await readAssistantJson(request),['content','consent']);
          return reply(await contextGateway.remember(ctx,body),201);
        }
        const memoryEpisode=action.match(/^context\/memory\/episodes\/([0-9a-f-]{36})$/i);
        if(memoryEpisode&&request.method==='DELETE')return reply(await contextGateway.forget(ctx,memoryEpisode[1]));
        if(action==='generated-apps/register'&&request.method==='POST'){
          const body=only(await readAssistantJson(request,5*1024*1024),['app_id','state','confirm_destructive']);
          if(body.confirm_destructive!==undefined&&typeof body.confirm_destructive!=='boolean')throw fail('Destructive-change confirmation must be a boolean.');
          const checked=validateAppletState(body.state);
          if(!checked.valid)throw Object.assign(fail(checked.issues[0]||'Generated app state is invalid.'),{issues:checked.issues});
          const state=checked.state,revision_id=state.document.branches[state.document.defaultBranch];
          if(!revision_id)throw fail('Generated app has no active revision.');
          const entities=state.entitiesByRevision[revision_id],bindings=state.bindingsByRevision[revision_id];
          const legacy_records=generatedAppImport?await generatedAppImport({app_id:body.app_id,entities}):{};
          const access=await collaborationStore?.resourceAccess(body.app_id,principal);
          if(access?.role==='view'){
            const shared=await sharedGeneratedScope(principal,body.app_id);
            await shared.runtime.generatedAppData(shared.ctx,body.app_id,revision_id);
            return reply({app_id:body.app_id,revision_id,datasets:[],readOnly:true},200);
          }
          let target=ctx;
          if(access){
            const shared=await sharedGeneratedScope(principal,body.app_id);
            target=shared.ctx;
          }
          // AI tasks execute through the workspace action host, not ResourceStore CRUD.
          const result=await runtime.registerGeneratedApp(target,{app_id:body.app_id,revision_id,entities,bindings:resourceBindingsForGeneratedApp(bindings),legacy_records,confirm_destructive:body.confirm_destructive===true});
          if(!access)await ensureGeneratedAppOwnerResourceScope(collaborationStore,body.app_id,principal,ctx);
          return reply(result,201);
        }
        const generatedAppMatch=action.match(/^generated-apps\/([A-Za-z0-9_-]+)(?:\/(data|action))?$/);
        if(generatedAppMatch){
          const [,app_id,endpoint]=generatedAppMatch;
          if(endpoint==='data'&&request.method==='GET'){
            const query=only(Object.fromEntries(url.searchParams),['revision_id']);
            if([...url.searchParams.keys()].length!==Object.keys(query).length)throw fail('Generated app query fields must not repeat.');
            const shared=await sharedGeneratedScope(principal,app_id);
            return reply(await shared.runtime.generatedAppData(shared.ctx,app_id,query.revision_id));
          }
          if(endpoint==='action'&&request.method==='POST'){
            const body=only(await readAssistantJson(request),['revision_id','event','values','invocation_id']);
            const shared=await sharedGeneratedScope(principal,app_id);
            if(shared.access?.role==='view')throw fail('View-only collaborators cannot change shared app records.','CAPABILITY_UNAVAILABLE',403);
            return reply(await shared.runtime.generatedAppAction(shared.ctx,app_id,body));
          }
          if(!endpoint&&request.method==='DELETE'){
            const shared=await sharedGeneratedScope(principal,app_id);
            if(shared.access&&shared.access.role!=='owner')throw fail('Only the app owner can delete its shared data.','CAPABILITY_UNAVAILABLE',403);
            const result=await shared.runtime.deleteGeneratedApp(shared.ctx,app_id);
            await collaborationStore?.deleteApp(app_id,principal);
            return reply(result);
          }
          throw fail('Generated app route was not found.','NOT_FOUND',404);
        }
        if(action==='tasks'||action.startsWith('tasks/')){
          let agentTasks=taskRuntimes.get(ctx.actor_id);
          if(!agentTasks){agentTasks=new AgentTaskRuntime(runtime,{
            profile:async(context,instance_id,collection_id)=>{
              const selected=await runtime.bootstrapScope(context.actor_id,{tenant_id:context.tenant_id,workspace_id:context.workspace_id,collection_id});
              const personal=await runtime.bootstrap(context.actor_id);
              return capabilities({runtime,ctx:context,boot:selected,personalScope:context.tenant_id===personal.scope.tenant_id&&context.workspace_id===personal.scope.workspace_id,googleConnector,instance_id});
            },
            calendar:async context=>{const personal=await runtime.bootstrap(context.actor_id);return calendar({ctx:context,connector:googleConnector,allowed:context.tenant_id===personal.scope.tenant_id&&context.workspace_id===personal.scope.workspace_id});},fetchImpl:agentFetchImpl
          });taskRuntimes.set(ctx.actor_id,agentTasks);}
          const segments=action.split('/');
          if(action==='tasks'&&request.method==='GET')return reply({tasks:await agentTasks.list(ctx)});
          if(action==='tasks'&&request.method==='POST'){
            const body=only(await readAssistantJson(request),['prompt','kind','request_key','target_ref','instance_id','connector','model','apiKey','time_zone']);
            const abort=new AbortController();response.once('close',()=>{if(!response.writableEnded)abort.abort();});
            return reply({task:await agentTasks.start(ctx,{...body,apiKey:body.apiKey||env.FLUID_OPENROUTER_API_KEY,model:body.model||env.FLUID_AGENT_MODEL,collection_id:boot.collection_ref.collection_id,signal:abort.signal})});
          }
          if(segments.length===2&&request.method==='GET')return reply({task:await agentTasks.inspect(ctx,segments[1])});
          if(segments.length===3&&request.method==='POST'&&['resume','cancel'].includes(segments[2])){
            const body=only(await readAssistantJson(request),segments[2]==='resume'?['approved','apiKey']:[]);
            if(body.approved!==undefined&&typeof body.approved!=='boolean')throw fail('Approval must be a boolean.');
            const abort=new AbortController();response.once('close',()=>{if(!response.writableEnded)abort.abort();});
            return reply({task:segments[2]==='cancel'?await agentTasks.cancel(ctx,segments[1]):await agentTasks.invoke(ctx,segments[1],{...body,apiKey:body.apiKey||env.FLUID_OPENROUTER_API_KEY,signal:abort.signal})});
          }
          throw fail('Task route was not found.','NOT_FOUND',404);
        }
        if(['grammar','grammar/tools'].includes(action)&&request.method==='GET') {
          const query=grammarQuery(url,['topic','components']);
          const profile=await capabilities({...scope,instance_id:query.instance_id});
          const metadata={instance_id:profile.instance.instance_id,collection_ref:boot.collection_ref};
          if(action==='grammar/tools')return reply({...metadata,grammar_digest:describeGrammar(profile).digest,tools:grammarTools});
          return reply({...describeGrammar({...profile,...(query.topic!==undefined?{topic:query.topic}:{}),...(query.components!==undefined?{components:query.components.split(',')}:{} )}),...metadata});
        }
        if(['grammar/validate','grammar/tool'].includes(action)&&request.method==='POST') {
          const body=only(await readAssistantJson(request),action==='grammar/tool'?['name','arguments','instance_id']:['surface','grammar_digest','instance_id']);
          const profile=await capabilities({...scope,instance_id:grammarInstance(grammarQuery(url),body)});
          const metadata={instance_id:profile.instance.instance_id,collection_ref:boot.collection_ref};
          if(action==='grammar/validate')return reply({...validateWorkspaceSurface(body.surface,{...profile,grammar_digest:body.grammar_digest}),...metadata});
          const args=body.arguments===undefined?{}:body.arguments;
          if(body.name==='flow_describe_grammar') {
            only(args,['topic','components']);
            return reply({...describeGrammar({...profile,...args}),...metadata});
          }
          if(body.name==='flow_validate_surface') {
            only(args,['surface','grammar_digest']);
            return reply({...validateWorkspaceSurface(args.surface,{...profile,grammar_digest:args.grammar_digest}),...metadata});
          }
          throw fail('Grammar tool is not registered.','UNKNOWN_TOOL');
        }
        if(action==='bootstrap'&&request.method==='GET') return reply({...boot,applet_sources:{today:exportAppletPackage(BUILTIN_APPLETS.today),review:exportAppletPackage(BUILTIN_APPLETS.review)},auth_mode:principal?'authenticated':'local-development',calendar_allowed:personalScope,google:personalScope?googleConnector.status():{configured:false,connected:false,capabilities:[]}});
        if(['context','resources'].includes(action)&&request.method==='GET') {
          const status=url.searchParams.get('status')||undefined;
          const calendarResult=action==='context'?await calendar({ctx,connector:googleConnector,allowed:personalScope}):null;
          const [resources,instances,runs]=await Promise.all([runtime.list(ctx,{collection_ref:boot.collection_ref,...(status&&status!=='all'?{status}:{}),limit:100,...(url.searchParams.get('cursor')?{cursor:url.searchParams.get('cursor')}:{})}),runtime.instances(ctx),runtime.runs(ctx).then(runs=>revalidateRuns(runs,scope))]);
          return reply({scope:boot.scope,collection_ref:boot.collection_ref,collection_role:boot.collection_role,resources,calendar:calendarResult,calendar_authority:{allowed:personalScope&&!!(calendarReadImpl||googleConnector.status().capabilities.includes('google_calendar.list')),generation:googleConnector.tokenGeneration||0},instances,runs,timings:{contextMs:performance.now()-start}});
        }
        if(action==='runs'&&request.method==='GET')return reply({runs:await revalidateRuns(await runtime.runs(ctx),scope)});
        if(action==='messages') {
          const query=only(Object.fromEntries(url.searchParams),['tenant_id','workspace_id','collection_id','run_id']);
          if([...url.searchParams.keys()].length!==Object.keys(query).length)throw fail('Task message query fields must not repeat.');
          if(request.method==='GET') {
            if(typeof query.run_id!=='string')throw fail('A task ID is required.');
            return reply({messages:await runtime.listRunMessages(ctx,query.run_id)});
          }
          if(request.method==='POST') {
            const body=only(await readAssistantJson(request),['run_id','messages']);
            return reply({messages:await runtime.appendRunMessages(ctx,body.run_id,body.messages)});
          }
          return reply({error:'Method not allowed.',code:'METHOD_NOT_ALLOWED'},405);
        }
        if(action==='commands'&&request.method==='POST') return reply(await runtime.command(ctx,await readAssistantJson(request)));
        if(action==='ask'&&request.method==='POST') {
          const body=only(await readAssistantJson(request),['prompt','connector','apiKey','model','time_zone','run_id','mode','instance_id']);
          if(typeof body.prompt!=='string'||!body.prompt.trim()||body.prompt.length>4000)throw fail('Enter a task of at most 4000 characters.');
          if(body.mode!==undefined&&!['auto','compose','navigate'].includes(body.mode))throw fail('Unknown grammar mode.');
          const previous=body.run_id?await runtime.getRun(ctx,body.run_id):null;
          const boundInstance=previous?await runtime.runInstanceId(ctx,previous.id):undefined;
          if(body.instance_id!==undefined&&boundInstance!==undefined&&body.instance_id!==boundInstance)throw fail('Choose a new run before changing the applet installation.','CAPABILITY_UNAVAILABLE',409);
          const initialProfile=await capabilities({...scope,instance_id:boundInstance||body.instance_id});
          const abort=new AbortController();response.once('close',()=>{if(!response.writableEnded)abort.abort();});
          const planned=await planAssistant({prompt:body.prompt,connector:body.connector||'mock',apiKey:body.apiKey||env.FLUID_OPENROUTER_API_KEY,model:body.model||env.FLUID_AGENT_MODEL,timeZone:body.time_zone||'UTC',signal:abort.signal,fetchImpl:agentFetchImpl,availableOperations:initialProfile.availableOperations,mode:body.mode||'auto'});
          if(abort.signal.aborted)throw fail('Planning cancelled.','CANCELLED',499);
          const profile=await capabilities({...scope,instance_id:initialProfile.instance.instance_id});
          if(planned.plan.view==='capture'&&!profile.availableOperations.includes(OPERATION_PINS.create.id))throw fail('Capture is not available in this scope.','CAPABILITY_UNAVAILABLE',409);
          if(planned.plan.sections.includes('calendar')&&!profile.calendarAllowed)throw fail('Calendar is no longer available in this scope.','CAPABILITY_UNAVAILABLE',409);
          const checkpoint={view:planned.plan.view==='capture'?'today':planned.plan.view,focus:planned.plan.focus,sections:planned.plan.sections,...(planned.plan.view==='custom'?{surface:planned.plan.surface,grammar_digest:planned.plan.grammar_digest,instance_id:profile.instance.instance_id}:{})};
          if(planned.plan.view==='custom')checkedSurface(checkpoint,profile);
          const run=previous||await runtime.createRun(ctx,{objective:body.prompt,instance_id:profile.instance.instance_id});
          const saved=await runtime.checkpointRun(ctx,run.id,checkpoint,{expected_version:run.record_version});
          return reply({...planned,instance_id:profile.instance.instance_id,run:{...saved,instance_id:profile.instance.instance_id},timings:{...planned.timings,totalMs:performance.now()-start}});
        }
        if(action==='checkpoint'&&request.method==='POST') {
          const body=only(await readAssistantJson(request),['run_id','checkpoint']);
          if(body.checkpoint?.view==='custom') {
            const instance_id=await runtime.runInstanceId(ctx,body.run_id);
            if(body.checkpoint.instance_id!==instance_id)throw fail('Checkpoint installation does not match this run.','CAPABILITY_UNAVAILABLE',409);
            checkedSurface(body.checkpoint,await capabilities({...scope,instance_id}));
          }
          return reply({run:await runtime.checkpointRun(ctx,body.run_id,body.checkpoint)});
        }
        if(action==='packages/install'&&request.method==='POST') {
          const body=only(await readAssistantJson(request),['source','collection_ref']);
          const compiled=compileAppletPackage(body.source);
          return reply({instance:await runtime.installPackage(ctx,compiled,{collection_ref:body.collection_ref||boot.collection_ref})},201);
        }
        if(action==='packages/inspect'&&request.method==='POST') {
          const body=only(await readAssistantJson(request),['instance_id']);
          const compiled=await runtime.packageForInstance(ctx,body.instance_id);return reply({manifest:compiled.manifest,pin:compiled.pin});
        }
        if(action==='packages/export'&&request.method==='POST') {
          const body=only(await readAssistantJson(request),['instance_id']);
          const source=exportAppletPackage(await runtime.packageForInstance(ctx,body.instance_id));
          return reply({source});
        }
        if(action==='packages/uninstall'&&request.method==='POST') {
          const body=only(await readAssistantJson(request),['instance_id']);return reply({instance:await runtime.uninstall(ctx,body.instance_id)});
        }
        if(action==='import-legacy'&&request.method==='POST') {
          const body=only(await readAssistantJson(request),['applet_id','entity','title_field','due_field','notes_field','time_zone']);
          if(!legacyImport)throw fail('Legacy import is unavailable.');
          const records=await legacyImport(body);
          return reply(await runtime.importLegacy(ctx,{source_id:`legacy:${ctx.actor_id}:${body.applet_id}:${body.entity}`,records,collection_ref:boot.collection_ref}));
        }
        if(action==='grants'&&request.method==='POST') {
          const body=only(await readAssistantJson(request),['collection_ref','actor_id','role']);
          return reply(await runtime.grant(ctx,body));
        }
        if(action==='grants/revoke'&&request.method==='POST') {
          const body=only(await readAssistantJson(request),['collection_ref','actor_id']);
          return reply(await runtime.revoke(ctx,body));
        }
        if(action==='google/connect'&&request.method==='POST'&&!personalScope)throw fail('Calendar bindings are personal; select your private workspace first.','CAPABILITY_UNAVAILABLE',403);
        if(action==='google/connect'&&request.method==='POST')return reply({url:googleConnector.createAuthorizationUrl({readOnly:true})});
        return reply({error:'Assistant route was not found.',code:'NOT_FOUND'},404);
      } catch(error) {
        const status=Number.isInteger(error.status)?error.status:500;
        const issues=status<500&&Array.isArray(error.issues)?error.issues.slice(0,32).map(issue=>({code:String(issue.code||'INVALID_SURFACE').slice(0,80),path:String(issue.path||'/surface').slice(0,256),message:String(issue.message||'Invalid surface.').slice(0,512)})):undefined;
        send(response,status,{error:status>=500?'Assistant operation is unavailable. Check storage/source configuration and retry.':error.message,code:error.code||'INTERNAL_ERROR',...(issues?{issues}:{})});
        return true;
      }
    },
    async revokeGeneratedAppMember(app_id,memberIdentity,ownerPrincipal){return revokeSharedGeneratedMember(app_id,memberIdentity,ownerPrincipal);},
    async deleteSharedGeneratedApp(app_id,ownerPrincipal){return deleteSharedGeneratedApp(app_id,ownerPrincipal);},
    async close(){for(const tasks of taskRuntimes.values())for(const active of tasks.active.values())active.abort();if(!closing&&pending)closing=pending.then(runtime=>runtime.close());if(closing)await closing;}
  };
}
