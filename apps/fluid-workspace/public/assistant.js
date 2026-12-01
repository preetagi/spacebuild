import { FlowRuntime, InterfaceRuntime, ActionCapabilityRegistry, appRenderTheme } from 'zero-dom-virtual-layout';
import { GENERAL_APP_KIT } from 'zero-dom-virtual-layout/kits/general';
import { BUSINESS_APP_KIT } from 'zero-dom-virtual-layout/kits/business';
import { isTaskAppRequest, taskAppFailureMessage } from './task-intent.js';
const EMBED_MODE=document.documentElement.dataset.embed==='true';
function reportEmbedded(type,detail={}){if(EMBED_MODE&&window.parent!==window)window.parent.postMessage({source:'space-mango-workspace',type,...detail},window.location.origin);}
const $=id=>document.getElementById(id),canvas=$('assistant-canvas'),stage=$('assistant-stage');
let theme='dark';
try{const savedTheme=localStorage.getItem('space-mango-theme');if(savedTheme==='light'||savedTheme==='dark')theme=savedTheme;}catch{}
function setTheme(next,save=false){theme=next;document.documentElement.dataset.theme=theme;document.querySelector('meta[name="theme-color"]').content=theme==='dark'?'#080b16':'#f5f2ec';const button=$('assistant-theme-toggle');button.setAttribute('aria-pressed',String(theme==='light'));button.setAttribute('aria-label',`Switch to ${theme==='dark'?'light':'dark'} theme`);button.title=`Switch to ${theme==='dark'?'light':'dark'} theme`;if(save)try{localStorage.setItem('space-mango-theme',theme);}catch{}}
setTheme(theme);
$('assistant-theme-toggle').onclick=()=>setTheme(theme==='dark'?'light':'dark',true);
function createAssistantLayoutWorker(){if(typeof Worker!=='function')return undefined;try{return new Worker('/apps/fluid-workspace/public/layout-worker.js',{type:'module',name:'fluid-assistant-layout'});}catch{return undefined;}}
const assistantLayoutWorker=createAssistantLayoutWorker();
let spaceActive=false;
function setActivePanel(panel){
 const conversation=panel==='conversation',mobile=matchMedia('(max-width: 700px)').matches;
 const layout=$('workspace-layout');layout.dataset.activePanel=conversation?'conversation':'workspace';
 $('thread-tab').setAttribute('aria-selected',String(conversation));$('thread-tab').tabIndex=conversation?0:-1;
 $('workspace-tab').setAttribute('aria-selected',String(!conversation));$('workspace-tab').tabIndex=conversation?-1:0;
 const hideThread=mobile&&!conversation,hideWorkspace=mobile&&conversation;
 $('assistant-thread-panel').setAttribute('aria-hidden',String(hideThread));$('assistant-thread-panel').inert=hideThread;
 stage.setAttribute('aria-hidden',String(hideWorkspace));stage.inert=hideWorkspace;
}
function setSpaceView(active){spaceActive=active;document.body.dataset.spaceState=active?'workspace':'home';$('assistant-empty').hidden=active;$('workspace-layout').hidden=!active;$('assistant-new-space').hidden=!active;if(!active){$('assistant-save-app').hidden=true;$('assistant-delete-app').hidden=true;}$('assistant-send').setAttribute('aria-label',active?'Send message':'Build space');$('assistant-send').title=active?'Send message':'Build space';$('assistant-prompt').placeholder=active?'Message or change this space…':'Describe your task…';setActivePanel($('workspace-layout').dataset.activePanel||'workspace');}
setActivePanel('workspace');
setSpaceView(false);
function resizePrompt(){const prompt=$('assistant-prompt');prompt.style.height='auto';prompt.style.height=`${Math.min(prompt.scrollHeight,160)}px`;}
$('assistant-prompt').addEventListener('input',resizePrompt);
$('thread-tab').onclick=()=>setActivePanel('conversation');$('workspace-tab').onclick=()=>setActivePanel('workspace');
for(const tab of [$('thread-tab'),$('workspace-tab')])tab.addEventListener('keydown',event=>{
 const tabs=[$('thread-tab'),$('workspace-tab')],current=tabs.indexOf(event.currentTarget);let next=current;
 if(event.key==='ArrowRight'||event.key==='ArrowDown')next=(current+1)%tabs.length;else if(event.key==='ArrowLeft'||event.key==='ArrowUp')next=(current+tabs.length-1)%tabs.length;else if(event.key==='Home')next=0;else if(event.key==='End')next=tabs.length-1;else return;
 event.preventDefault();const panel=next===0?'conversation':'workspace';setActivePanel(panel);tabs[next].focus();
});
window.addEventListener('resize',()=>setActivePanel($('workspace-layout').dataset.activePanel||'workspace'));
 $('assistant-new-space').onclick=()=>{if(taskApp?.kind==='session'&&(conversationMessages.length||taskApp.entities.some(entity=>(taskApp.viewModel[entity.name]||[]).length))&&!window.confirm('Leave this temporary app and conversation? Save app to keep them after a restart.'))return;abort?.abort();intentVersion++;if(taskApp?.kind==='session')void appApi(`/sessions/${encodeURIComponent(taskApp.id)}`,{method:'DELETE'}).catch(()=>{});taskApp=null;ui?.dispose();ui=null;setSpaceView(false);$('workspace-tools').open=false;$('saved-tasks').open=false;$('assistant-prompt').value='';resizePrompt();runId=null;runInstance=null;activeInstance=null;selected=null;approvedSurface=null;flow=null;screen='today';conversationMessages=[];renderConversation(conversationMessages);$('thread-title').textContent='Task conversation';$('thread-subtitle').textContent='Your task, its decisions, and its app stay together.';$('assistant-save-app').hidden=true;status('');$('assistant-prompt').focus();reportEmbedded('space-mango:home');};
$('assistant-prompt').addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();$('assistant-command').requestSubmit();}});
const zone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';$('assistant-timezone').value=zone;
let boot,data,ui,flow,screen='today',selected=null,runId=null,activeInstance=null,busy=false,abort=null,renderToken=0,taskApp=null,renderPromise=null,queuedRender=null;
let selectedScope=null,scopeVersion=0,intentVersion=0,retryCommand=null;
let pageCursor=null,checkpointQueue=Promise.resolve(),checkpointEpoch=0,pendingCheckpoints=0;
let searchQuery='',approvedSurface=null,runInstance=null,focusEpoch=0,composing=false,pendingSearch=false;
const presentationHistory=new Map();
let agentTask=null,taskList=[],pageRequests=new AbortController(),conversationMessages=[],conversationGeneration=0;
window.addEventListener('pagehide',()=>pageRequests.abort());
window.addEventListener('pageshow',event=>{if(event.persisted){pageRequests=new AbortController();void loadAgentTasks().catch(()=>{});}});
document.addEventListener('focusin',()=>{focusEpoch++;});
$('assistant-bridge').addEventListener('compositionstart',()=>{composing=true;});
$('assistant-bridge').addEventListener('compositionend',()=>{composing=false;if(pendingSearch){pendingSearch=false;void render(screen,{preserveControls:true}).catch(error=>status(error.message,true));}});
let capture={title:'',notes:'',due:'',timezone:zone},edit={due:'',timezone:zone};
let presentation={view:'today',focus:'open',sections:['metrics','commitments','calendar']};
const q=value=>`'${String(value).replaceAll('\\','\\\\').replaceAll("'","\\'").replaceAll(';','\\;').replaceAll('[','\\[').replaceAll(']','\\]')}'`;
const button=(label,action)=>`button-${q(label)};${action};secondary`;
const metric=(label,value)=>`metric-${q(label)};${value}`;
let statusTimer;
const status=(message,error=false)=>{const output=$('assistant-status');clearTimeout(statusTimer);output.textContent=message;output.style.color=error?'#ffb8aa':'';if(message&&!error)statusTimer=setTimeout(()=>{if(output.textContent===message)output.textContent='';},5000);reportEmbedded('space-mango:status',{message,error});};
async function api(path,{body,signal}={}){
 const requestScope=scopeVersion;
 const scopeQuery=selectedScope?new URLSearchParams(selectedScope).toString():'';
 const endpoint=`/api/assistant/${path}${scopeQuery?(path.includes('?')?'&':'?')+scopeQuery:''}`;
 const response=await fetch(endpoint,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:signal?AbortSignal.any([signal,pageRequests.signal]):pageRequests.signal});
 const value=await response.json();if(requestScope!==scopeVersion)throw Object.assign(new Error('Workspace changed while the request was pending.'),{code:'STALE_REQUEST',status:409});if(!response.ok)throw Object.assign(new Error(value.error||'Request failed.'),{code:value.code,status:response.status});return value;
}
async function appApi(path,{method='GET',body,signal}={}){
 const requestScope=scopeVersion,response=await fetch(`/api${path}`,{method,headers:body===undefined?{}:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:signal?AbortSignal.any([signal,pageRequests.signal]):pageRequests.signal});
 const value=await response.json();if(requestScope!==scopeVersion)throw Object.assign(new Error('Workspace changed while the request was pending.'),{code:'STALE_REQUEST',status:409});
 if(!response.ok)throw Object.assign(new Error([value.error,...(value.issues||[])].filter(Boolean).join(' ')||'Request failed.'),{code:value.code,status:response.status,payload:value});return value;
}
function renderConversation(messages){
 const host=$('assistant-thread-messages');
 const entries=messages.map(message=>{
  const role=message.role==='user'?'user':'assistant',article=document.createElement('article');article.className='thread-message';article.dataset.role=role;
  const author=document.createElement('span');author.className='thread-message-author';author.textContent=role==='user'?'You':'Space Mango';
  const body=document.createElement('p');body.className='thread-message-body';body.textContent=message.content;
  article.append(author,body);
  if(message.created_at){const time=document.createElement('time');time.className='thread-message-time';time.dateTime=message.created_at;const date=new Date(message.created_at);if(Number.isFinite(date.valueOf()))time.textContent=new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'}).format(date);article.append(time);}
  return article;
 });
 host.replaceChildren(...entries);requestAnimationFrame(()=>{$('thread-scroll').scrollTop=$('thread-scroll').scrollHeight;});
}
function createTaskMessage(role,content){return {message_id:`msg_${crypto.randomUUID().replaceAll('-','')}`,role,content};}
function taskAppCapabilities(bindings){const capabilities=new ActionCapabilityRegistry();for(const binding of bindings||[])capabilities.register(binding.event);return capabilities;}
function taskAppViewModel(){
 if(!taskApp)return {};
 const vm=structuredClone(taskApp.viewModel||{}),revisionId=taskApp.flow.currentRevision().id;
 for(const filter of Object.values(taskApp.searchFilters||{})){
  if(filter.screenId!==screen||!Array.isArray(vm[filter.collection]))continue;
  const query=filter.query.trim().toLocaleLowerCase();if(!query)continue;
  const entity=taskApp.entities.find(item=>item.name===filter.collection),fields=filter.fields.length?filter.fields:(entity?.fields||[]).map(item=>item.name);
  vm[filter.collection]=vm[filter.collection].filter(row=>fields.some(field=>String(row[field]??'').toLocaleLowerCase().includes(query)));
 }
 if(Object.keys(taskApp.selectedItems||{}).length)vm.selectedItems={...(vm.selectedItems||{}),...taskApp.selectedItems};
 if(taskApp.lastSelectedItem)vm.selectedItem=taskApp.lastSelectedItem;
 const detail=taskApp.entities.find(entity=>screen===`${entity.name}.detail`),selectedItem=detail&&taskApp.selectedItems?.[detail.name];
 if(detail&&selectedItem)for(const field of detail.fields)vm[field.name]=selectedItem[field.name]??'';
 const report=(taskApp.bindings||[]).find(binding=>binding.query&&screen===`${binding.entity}.report.${binding.resultKey.slice(binding.entity.length+1)}`);
 if(report)vm._reportOffset=vm.reportInfo?.[report.resultKey]?.offset??report.query.offset;
 return vm;
}
async function renderTaskApp(target=screen,{preserveControls=false}={}){
 if(!taskApp)return;
 const revision=taskApp.flow.currentRevision();if(!revision.screens[target])target=Object.keys(revision.screens)[0];
 screen=target;flow=taskApp.flow;const token=++renderToken,started=performance.now(),reuse=preserveControls&&ui&&stage.dataset.renderedScreen===screen;
 if(!reuse){ui?.dispose();const capabilities=taskAppCapabilities(taskApp.bindings);ui=new InterfaceRuntime({flow,renderTheme:appRenderTheme(taskApp?.state?.themesByRevision?.[flow.currentRevision().id]||'midnight'),kits:[GENERAL_APP_KIT,BUSINESS_APP_KIT],actionCapabilities:capabilities,requireRegisteredActions:true,shouldRouteActionLocally:()=>false,onEvent:event=>{void handleTaskAppEvent(event).catch(error=>status(error.message,true));}});}
 const narrow=matchMedia('(max-width: 700px)').matches,width=Math.max(280,Math.min(1060,stage.clientWidth-2)),height=Math.max(narrow?360:440,Math.min(narrow?620:760,innerHeight-(narrow?220:260)));
 canvas.style.width=`${width}px`;canvas.style.height=`${height}px`;
 await ui.renderScreenAsync(canvas.getContext('2d'),screen,{containerWidth:width,viewportHeight:height,viewModel:taskAppViewModel(),viewModelVersion:String(taskApp.viewModelVersion||0),accessibilityHost:$('assistant-bridge')});
 if(token!==renderToken||!taskApp)return;
 canvas.hidden=false;stage.dataset.renderedScreen=screen;$('assistant-instances').value='';$('assistant-metrics').textContent=`${taskApp.name} · ${Object.keys(revision.screens).length} screens`;
 $('assistant-history').replaceChildren(new Option('Current app',''));
 $('assistant-save-app').hidden=taskApp.kind!=='session';$('assistant-save-app').textContent='Save app';$('assistant-delete-app').hidden=taskApp.kind!=='applet';$('assistant-new-space').hidden=false;
 await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 window.dispatchEvent(new CustomEvent('fluid:assistant-render',{detail:{screen,renderMs:performance.now()-started}}));
}
function taskAppOwnerPath(){return taskApp.kind==='applet'?`/applets/${encodeURIComponent(taskApp.id)}`:`/sessions/${encodeURIComponent(taskApp.id)}`;}
function taskAppActionValues(binding,raw={}){
 const entity=taskApp.entities.find(candidate=>candidate.name===binding.entity),fields=(entity?.fields||[]).map(field=>field.name),idField=binding.idField||'id';let allowed;
 switch(binding.operation){case'ai.run':allowed=new Set(Object.keys(binding.aiTask?.inputSchema?.properties||{}));break;case'list':case'google_calendar.list':case'google_tasks.list':allowed=new Set();break;case'get':case'google_tasks.get':case'google_tasks.complete':allowed=new Set([idField]);break;case'create':case'google_calendar.create':allowed=new Set(fields);break;case'update':allowed=new Set([...fields,idField,'expectedVersion']);break;case'archive':allowed=new Set([idField,'expectedVersion']);break;case'report':case'export':allowed=new Set([...(binding.filterFields?.length?binding.filterFields:fields),'_query',...(binding.query?['_reportOffset']:[])]);break;default:allowed=new Set();}
 return Object.fromEntries(Object.entries(raw).filter(([key])=>allowed.has(key)));
}
function taskAppValuesWithBindings(binding,values){
 if(binding.operation!=='ai.run')return values;
 const result={...values};
 for(const [field,path] of Object.entries(binding.inputBindings||{})){
  if(typeof path!=='string'||!path.startsWith('viewModel.'))continue;
  let current=taskApp.viewModel||{};
  for(const part of path.slice('viewModel.'.length).split('.'))current=current&&typeof current==='object'?current[part]:undefined;
  if(current!==undefined)result[field]=current;
 }
 for(const [field,definition] of Object.entries(binding.aiTask?.inputSchema?.properties||{})){
  const value=result[field];
  if((definition.type==='number'||definition.type==='integer')&&typeof value==='string'&&value.trim())result[field]=Number(value);
  else if(definition.type==='boolean'&&(value==='true'||value==='false'))result[field]=value==='true';
 }
 return result;
}
async function handleTaskAppEvent(event){
 const owner=taskApp;if(!owner)return;
 if(event.kind==='selection'){
  const collection=String(event.payload?.collectionKey||'').replace(/^viewModel\./,'');
  if(owner.entities.some(entity=>entity.name===collection)){owner.selectedItems[collection]=event.value&&typeof event.value==='object'?event.value:null;owner.lastSelectedItem=owner.selectedItems[collection];owner.lastSelectedEntity=collection;owner.viewModelVersion++;}
  return;
 }
 if(event.kind==='input'){
  const collection=String(event.payload?.dataKey||'').replace(/^viewModel\./,'').split('.')[0];
  if(event.fieldKey==='_query'&&owner.entities.some(entity=>entity.name===collection)){
   owner.searchFilters[`${screen}:${collection}`]={screenId:screen,collection,query:String(event.value??''),fields:Array.isArray(event.payload?.filterFields)?event.payload.filterFields:[]};owner.viewModelVersion++;
   if(composing){pendingSearch=true;return;}await renderTaskApp(screen,{preserveControls:true});
  }
  return;
 }
 if(!['action','submit'].includes(event.kind))return;
 const binding=owner.bindings.find(candidate=>candidate.event===event.name);if(!binding){status('This app action is not in its saved contract.',true);return;}
 const sourceRevisionId=event.revisionId||owner.flow.currentRevision().id;
 if(sourceRevisionId!==owner.flow.currentRevision().id){status('This action came from an older app screen and was ignored.',true);return;}
 if(binding.operation==='none'){
  const routed=owner.flow.resolve(event);if(routed.status==='routed')await renderTaskApp(routed.screen.id);return;
 }
 if(busy)return;
 setBusy(true);const actionAbort=new AbortController();abort=actionAbort;
 const values=taskAppValuesWithBindings(binding,taskAppActionValues(binding,event.values||{})),selectedItem=owner.selectedItems[binding.entity];
 if(['get','update','archive','google_tasks.complete'].includes(binding.operation)){
  const idField=binding.idField||'id';if(!values[idField]&&selectedItem?.id)values[idField]=selectedItem.id;
  if(['update','archive'].includes(binding.operation)&&selectedItem?.id===values[idField]&&Number.isSafeInteger(selectedItem.version))values.expectedVersion=selectedItem.version;
 }
 const requestKey=`${sourceRevisionId}:${event.screenId||screen}:${event.componentId||''}:${event.name}`,fingerprint=JSON.stringify(values),pending=owner.pendingActions[requestKey];
 if(pending&&pending.fingerprint!==fingerprint){setBusy(false);status('The previous save outcome is uncertain. Retry the same action and values before starting another write.',true);return;}
 const invocationId=pending?.invocationId||`invoke_${crypto.randomUUID().replaceAll('-','')}`;owner.pendingActions[requestKey]={invocationId,fingerprint};
 try{
  const response=await appApi(`${taskAppOwnerPath()}/action`,{method:'POST',signal:actionAbort.signal,body:{event:event.name,values,revisionId:sourceRevisionId,screenId:event.screenId||screen,componentId:event.componentId||'',invocationId}});
  if(owner!==taskApp)return;
  delete owner.pendingActions[requestKey];
  const priorAiTaskResults=owner.viewModel?.aiTasks;
  owner.viewModel=response.viewModel||owner.viewModel;
  if(binding.operation==='ai.run'&&typeof binding.taskId==='string')owner.viewModel.aiTasks={...(priorAiTaskResults||{}),...(owner.viewModel.aiTasks||{}),[binding.taskId]:response.result};
  if(['list','google_calendar.list','google_tasks.list','slack.conversations.list','notion.search','github.repositories.list','microsoft365.calendar.list','google_drive.files.list','dropbox.files.list','linear.issues.list','trello.boards.list','jira.issues.search','airtable.bases.list','hubspot.contacts.list','zoom.meetings.list'].includes(binding.operation)&&Array.isArray(response.result))owner.viewModel[binding.entity]=response.result;
  if(['get','create','update','google_calendar.create','google_tasks.get','google_tasks.complete'].includes(binding.operation)&&response.result&&typeof response.result==='object'&&!Array.isArray(response.result)){
   owner.selectedItems[binding.entity]=response.result;owner.lastSelectedItem=response.result;owner.lastSelectedEntity=binding.entity;
  }
  if(binding.operation==='archive')owner.selectedItems[binding.entity]=null;
  if(binding.operation==='export'&&response.result?.csv){const url=URL.createObjectURL(new Blob([response.result.csv],{type:'text/csv'})),anchor=document.createElement('a');anchor.href=url;anchor.download=response.result.filename||`${binding.entity}.csv`;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  owner.viewModelVersion++;await renderTaskApp(screen);
  const route=owner.flow.resolve({kind:'custom',name:`${event.name}.succeeded`,invocationId,revisionId:sourceRevisionId,screenId:event.screenId||screen,componentId:event.componentId||''});
  if(route.status==='routed')await renderTaskApp(route.screen.id);
  status(response.replayed?'The saved action was confirmed without a duplicate write.':`${binding.operation} completed.`);
 }catch(error){if(owner===taskApp){if((error.status&&error.status<500&&!error.payload?.outcomeUnknown)||error.payload?.receipt?.status==='failed')delete owner.pendingActions[requestKey];owner.viewModel.actionError=error.message;owner.viewModelVersion++;status(error.payload?.outcomeUnknown?'The save may have completed. Retry the same action to confirm without duplicating it.':error.message,true);}}
 finally{if(owner===taskApp)setBusy(false);if(abort===actionAbort)abort=null;}
}
async function generateApp(prompt){
 const connector='openrouter';
 status('Designing your app…',true);
 const generated=await appApi('/agent/propose',{method:'POST',signal:abort.signal,body:{generationFormat:'surface',prompt,connector}});
 if(!generated.proposal)throw new Error(taskAppFailureMessage(generated));
 const id=`session_${crypto.randomUUID().replaceAll('-','')}`,created=await appApi('/sessions',{method:'POST',signal:abort.signal,body:{id,proposal:generated.proposal}}),state=created.state;
 const revisionId=state.document.branches[state.document.defaultBranch],bindings=state.bindingsByRevision[revisionId]||[],entities=state.entitiesByRevision[revisionId]||[],capabilities=taskAppCapabilities(Object.values(nextState.bindingsByRevision).flat());
 const instance={id,kind:'session',name:state.name,summary:state.summary,state,flow:new FlowRuntime(state.document,{validation:{actions:capabilities,requireRegisteredActions:true},canExtend:()=>true}),bindings,entities,selectedItems:{},searchFilters:{},pendingActions:{},viewModel:{},viewModelVersion:1};
 try{instance.viewModel=(await appApi(`/sessions/${encodeURIComponent(id)}/data?revisionId=${encodeURIComponent(revisionId)}`,{signal:abort.signal})).viewModel||{};}catch(error){await appApi(`/sessions/${encodeURIComponent(id)}`,{method:'DELETE'}).catch(()=>{});throw error;}
 if(taskApp?.kind==='session')void appApi(`/sessions/${encodeURIComponent(taskApp.id)}`,{method:'DELETE'}).catch(()=>{});
 taskApp=instance;flow=instance.flow;presentation={view:'task-app',focus:'all',sections:[]};activeInstance=null;runId=null;runInstance=null;selected=null;approvedSurface=null;searchQuery='';screen=Object.keys(instance.flow.currentRevision().screens)[0];
 setSpaceView(true);$('workspace-tools').open=false;$('assistant-prompt').value='';resizePrompt();$('thread-title').textContent=state.name;$('thread-subtitle').textContent='Your task and its app stay together.';
 const reply=`${state.name} is ready. ${state.summary} Save app to keep this task and its data after a restart.`;
 conversationMessages=[createTaskMessage('user',prompt),createTaskMessage('assistant',reply)];renderConversation(conversationMessages);setActivePanel('workspace');await renderTaskApp(screen);
 await loadSavedApps().catch(()=>{});status(`${state.name} is ready. Save the app to keep this task and its check-ins after a restart.`);reportEmbedded('space-mango:ready',{name:state.name});
}
async function refineTaskApp(prompt){
 const owner=taskApp,revision=owner.flow.currentRevision();status('Updating your app…',true);
 const generated=await appApi('/agent/propose',{method:'POST',signal:abort.signal,body:{generationFormat:'surface',prompt,connector:'openrouter',current:{ownerId:owner.id,ownerKind:owner.kind,flowId:owner.state.document.id,baseRevisionId:revision.id,activeScreenId:screen}}});
 if(owner!==taskApp)throw new Error('The active app changed while its update was being generated.');
 const proposal=generated.proposal;if(!proposal)throw new Error('The model response did not compile as an app update.');
 const proposed=proposal.document.revisions.find(item=>item.id===proposal.document.branches[proposal.document.defaultBranch]),oldEntities=owner.entities;
 if(!proposed)throw new Error('The proposed app has no active revision.');
 const destructive=oldEntities.some(entity=>!proposal.entities.some(next=>next.name===entity.name)||entity.fields.some(field=>!proposal.entities.find(next=>next.name===entity.name)?.fields.some(candidate=>candidate.name===field.name&&candidate.type===field.type)));
 if(destructive&&!window.confirm('This app update removes or changes data fields. The host will save a recovery snapshot before changing records. Continue?'))throw new Error('App update cancelled. Your current app and records are unchanged.');
 const allCapabilities=taskAppCapabilities([...Object.values(owner.state.bindingsByRevision).flat(),...proposal.actionBindings]);
 const updatedFlow=new FlowRuntime(owner.state.document,{validation:{actions:allCapabilities,requireRegisteredActions:true},canExtend:()=>true});
 const nextRevisionId=updatedFlow.applyPatch({summary:proposal.summary,upsertScreens:Object.values(proposed.screens),removeScreens:Object.keys(revision.screens).filter(id=>!proposed.screens[id]),routes:structuredClone(proposed.routes)}).id;
 const nextState={...owner.state,name:proposal.name,summary:proposal.summary,document:updatedFlow.snapshot(),themesByRevision:{...owner.state.themesByRevision,[nextRevisionId]:proposal.theme||owner.state.themesByRevision?.[revision.id]||'midnight'},bindingsByRevision:{...owner.state.bindingsByRevision,[nextRevisionId]:structuredClone(proposal.actionBindings)},entitiesByRevision:{...owner.state.entitiesByRevision,[nextRevisionId]:structuredClone(proposal.entities)}};
 const reply=`Updated ${owner.name}. ${owner.summary}`,turnMessages=[createTaskMessage('user',prompt),createTaskMessage('assistant',reply)];
 await appApi(taskAppOwnerPath(),{method:'PUT',body:{state:nextState,confirmDestructive:destructive,...(owner.kind==='applet'?{messages:turnMessages}:{})}});
 const bindings=nextState.bindingsByRevision[nextRevisionId],entities=nextState.entitiesByRevision[nextRevisionId],capabilities=taskAppCapabilities(bindings);
 owner.state=nextState;owner.name=nextState.name;owner.summary=nextState.summary;owner.bindings=bindings;owner.entities=entities;owner.flow=new FlowRuntime(nextState.document,{validation:{actions:capabilities,requireRegisteredActions:true},canExtend:()=>true});
 flow=owner.flow;owner.searchFilters={};screen=owner.flow.currentRevision().screens[screen]?screen:Object.keys(owner.flow.currentRevision().screens)[0];
 owner.viewModel=(await appApi(`${taskAppOwnerPath()}/data?revisionId=${encodeURIComponent(nextRevisionId)}`)).viewModel||{};owner.viewModelVersion++;
 conversationMessages=[...conversationMessages,...turnMessages];$('thread-title').textContent=prompt;renderConversation(conversationMessages);$('assistant-prompt').value='';resizePrompt();ui?.dispose();ui=null;await renderTaskApp(screen);status(`${owner.name} updated. Your records are still in this app.`);reportEmbedded('space-mango:ready',{name:owner.name});
}
async function loadSavedApps(){
 const select=$('assistant-saved-apps');if(!select)return;const {applets=[]}=await appApi('/applets');select.replaceChildren(new Option('Choose an app',''));
 for(const applet of applets)select.add(new Option(applet.name,applet.id));
 if(taskApp?.kind==='applet')select.value=taskApp.id;
}
async function openSavedApp(id){
 if(!id)return;
 if(taskApp?.kind==='session'&&!window.confirm('Leave this temporary app and conversation? Save app to keep them after a restart.')){$('assistant-saved-apps').value='';return;}
 const {applet:state}=await appApi(`/applets/${encodeURIComponent(id)}`),revisionId=state.document.branches[state.document.defaultBranch],bindings=state.bindingsByRevision[revisionId]||[],entities=state.entitiesByRevision[revisionId]||[],capabilities=taskAppCapabilities(Object.values(state.bindingsByRevision).flat());
 const instance={id,kind:'applet',name:state.name,summary:state.summary,state,flow:new FlowRuntime(state.document,{validation:{actions:capabilities,requireRegisteredActions:true},canExtend:()=>true}),bindings,entities,selectedItems:{},searchFilters:{},pendingActions:{},viewModel:{},viewModelVersion:1};
 const [dataResult,threadResult]=await Promise.all([
  appApi(`/applets/${encodeURIComponent(id)}/data?revisionId=${encodeURIComponent(revisionId)}`),
  appApi(`/applets/${encodeURIComponent(id)}/messages`).then(value=>({value}),error=>({error}))
 ]);
 instance.viewModel=dataResult.viewModel||{};
 if(taskApp?.kind==='session')void appApi(`/sessions/${encodeURIComponent(taskApp.id)}`,{method:'DELETE'}).catch(()=>{});
 taskApp=instance;flow=instance.flow;presentation={view:'task-app',focus:'all',sections:[]};activeInstance=null;runId=null;runInstance=null;screen=Object.keys(instance.flow.currentRevision().screens)[0];
 setSpaceView(true);$('workspace-tools').open=false;$('thread-title').textContent=state.name;$('thread-subtitle').textContent='Your saved app and its records.';conversationMessages=threadResult.value?.messages?.length?threadResult.value.messages:[{role:'assistant',content:`${state.name} is open. Your saved records are ready.`}];renderConversation(conversationMessages);setActivePanel('workspace');await renderTaskApp(screen);status(threadResult.error?`${state.name} is open, but its conversation could not load.`:`${state.name} is open.`);
}
async function saveTaskApp(){
 if(taskApp?.kind!=='session')return;
 const messages=conversationMessages.filter(message=>['user','assistant'].includes(message.role)).slice(-500).map(message=>({message_id:message.message_id||createTaskMessage(message.role,message.content).message_id,role:message.role,content:message.content}));
 const {applet}=await appApi(`/sessions/${encodeURIComponent(taskApp.id)}/pin`,{method:'POST',body:{messages}});
 taskApp.kind='applet';taskApp.id=applet.id;taskApp.state=applet;await loadSavedApps();$('assistant-save-app').hidden=true;$('assistant-delete-app').hidden=false;status(`${applet.name} saved. Its check-ins and conversation will persist on this device.`);reportEmbedded('space-mango:saved',{name:applet.name});
}
async function loadConversation(run){
 const selectedRun=run?.id||runId;if(!selectedRun)return;
 const generation=++conversationGeneration;
 try{
  const result=await api(`messages?run_id=${encodeURIComponent(selectedRun)}`);
  if(generation!==conversationGeneration||selectedRun!==runId)return;
  conversationMessages=result.messages;
  if(!conversationMessages.length&&run?.objective)conversationMessages=[
   {role:'user',content:run.objective},
   {role:'assistant',content:'I reopened this saved task. Its workspace is ready for your next change.'}
  ];
  $('thread-title').textContent=run?.objective||'Task conversation';renderConversation(conversationMessages);
 }catch(error){if(error.code!=='STALE_REQUEST')status(`Task conversation could not load: ${error.message}`,true);}
}
async function saveConversationTurn(prompt,reply){
 if(!runId)return false;
 const selectedRun=runId,generation=++conversationGeneration;
 const messages=[
  {message_id:`msg_${crypto.randomUUID().replaceAll('-','')}`,role:'user',content:prompt},
  {message_id:`msg_${crypto.randomUUID().replaceAll('-','')}`,role:'assistant',content:reply}
 ];
 try{
  const result=await api('messages',{body:{run_id:selectedRun,messages}});
  if(generation!==conversationGeneration||selectedRun!==runId)return false;
  conversationMessages=result.messages;$('thread-title').textContent=prompt;renderConversation(conversationMessages);return true;
 }catch(error){
  if(error.code==='STALE_REQUEST')return false;
  conversationMessages=[...conversationMessages,...messages.map(message=>({...message,created_at:new Date().toISOString()}))];
  $('thread-title').textContent=prompt;renderConversation(conversationMessages);return false;
 }
}
function setBusy(value){busy=value;$('assistant-workspaces').disabled=value;$('assistant-send').disabled=value;$('assistant-new-space').disabled=value;$('assistant-save-app').disabled=value;$('assistant-delete-app').disabled=value;$('assistant-cancel').hidden=!value;reportEmbedded(value?'space-mango:busy':'space-mango:idle');}
function chooseInstance(view=presentation.view){
 const instances=data?.instances||boot?.instances||[];
 const current=instances.find(item=>item.instance_id===activeInstance&&item.lifecycle==='installed');
 if(current)return current;
 const id=view==='weekly-review'?'/weekly-review':'/today';
 return instances.find(item=>item.lifecycle==='installed'&&item.applet.id.endsWith(id))||instances.find(item=>item.lifecycle==='installed');
}
function operationAllowed(kind){const instance=chooseInstance();return boot?.collection_role!=='reader'&&!!instance?.datasets.some(dataset=>dataset.requested_operations.some(pin=>pin.id===boot.operation_pins[kind].id));}
const homeScreen=()=>presentation.view==='custom'?'custom':presentation.view==='weekly-review'?'weekly-review':'today';
const surfaceIdentity=surface=>JSON.stringify([scopeVersion,activeInstance,surface]);
async function validateSurface(surface,{refreshGrammar=false,digest}={}){
 const instance_id=activeInstance||chooseInstance()?.instance_id;
 if(refreshGrammar){const grammar=await api(`grammar?topic=index${instance_id?'&instance_id='+encodeURIComponent(instance_id):''}`);digest=grammar.digest;}
 const checked=await api('grammar/validate',{body:{surface,...(digest?{grammar_digest:digest}:{}),...(instance_id?{instance_id}:{})}});
 if(!checked.valid)throw new Error(checked.issues?.map(issue=>issue.message).join(' ')||'This interface is unavailable under the current grammar.');
 return checked.grammar_digest;
}
async function resumeRun(run){
 const saved=run?.checkpoint;if(!saved||saved.view==='unavailable')return false;
 if(!['today','weekly-review','capture','custom'].includes(saved.view))return false;
 const previousInstance=activeInstance;activeInstance=saved.instance_id||run.instance_id||null;
 try{
  if(saved.view==='custom'){
   // Persisted text is rechecked by the host; a browser snapshot is never an authority.
   const digest=await validateSurface(saved.surface,{digest:saved.grammar_digest});
   presentation={...saved,grammar_digest:digest};approvedSurface=surfaceIdentity(saved.surface);flow=null;
  }else{
   // Legacy flow snapshots are untrusted presentation data. Regenerate known
   // screens from the bounded host preferences instead of executing their intent.
   presentation={view:saved.view,focus:['open','completed','all'].includes(saved.focus)?saved.focus:'open',sections:Array.isArray(saved.sections)?saved.sections.filter(section=>['metrics','commitments','calendar'].includes(section)):['metrics','commitments']};approvedSurface=null;flow=null;
  }
  runId=run.id;runInstance=run.instance_id||(saved.view==='custom'?saved.instance_id:null);searchQuery='';conversationMessages=[];renderConversation(conversationMessages);setActivePanel('workspace');await render(homeScreen());await loadConversation(run);return true;
 }catch(error){activeInstance=previousInstance;throw error;}
}
function createDocument(){
 const sections=presentation.sections||['metrics','commitments','calendar'];
 const items=`table-'Commitments';viewModel.commitments;'title,due,status'`;
 const controls=`row-[ ${operationAllowed('create')?button('Add commitment','nav.capture'):''} ${button('Open selected','nav.detail')} ]`;
 const body=view=>`card-[ heading-${q(view==='today'?'Your commitments':'Weekly review')};1 ${sections.includes('metrics')?`row-[ ${metric('Open on page','{{viewModel.openCount}}')} ${metric('Completed on page','{{viewModel.completedCount}}')} ]`:''} ${sections.includes('commitments')?`${items} ${controls}`:''} ${sections.includes('calendar')?`box-'{{viewModel.calendarSummary}}' table-'Meetings';viewModel.meetings;'title,when'`:''} ]`;
 const screens={today:{id:'today',title:'Today',intent:body('today')},'weekly-review':{id:'weekly-review',title:'Weekly Review',intent:body('weekly-review')},capture:{id:'capture',title:'New commitment',intent:`card-[ heading-'Capture a commitment';1 input-'Title';title;text textarea-'Notes';notes input-'Due date (YYYY-MM-DD, optional)';due;text input-'Timezone';timezone;text row-[ ${button('Save commitment','commitment.create')} ${button('Cancel','nav.today')} ] ]`},detail:{id:'detail',title:'Selected commitment',intent:`card-[ heading-'Selected commitment';1 box-'{{viewModel.selectedTitle}}' box-'{{viewModel.selectedState}}' input-'Due date (YYYY-MM-DD, optional)';due;text input-'Timezone';timezone;text row-[ ${operationAllowed('complete')?button('Complete selected','commitment.complete'):''} ${operationAllowed('reschedule')?button('Reschedule selected','commitment.reschedule'):''} ${button('Back','nav.today')} ] ]`}};
 if(presentation.view==='custom'){
  if(!presentation.surface||approvedSurface!==surfaceIdentity(presentation.surface))throw new Error('The host must validate this custom interface before it can render.');
  screens.custom={id:'custom',title:presentation.surface.title,intent:presentation.surface.intent};
 }
 const routes=[];for(const from of Object.keys(screens))for(const [event,to]of [['nav.capture','capture'],['nav.detail','detail'],['nav.today','today'],['nav.review','weekly-review']])routes.push({from,event,to});
 const revision={id:`rev_${crypto.randomUUID()}`,parentIds:[],createdAt:new Date().toISOString(),summary:'Resource-backed personal workspace',screens,routes};
 return {format:'agent-interface-flow',version:2,id:`flow_${crypto.randomUUID()}`,defaultBranch:'main',branches:{main:revision.id},revisions:[revision]};
}
function rebuild(){
 const next=createDocument();
 if(flow){const current=flow.currentRevision();if(JSON.stringify(current.screens)===JSON.stringify(next.revisions[0].screens))return;flow.applyPatch({summary:presentation.view==='custom'?`Compose ${presentation.surface.title}`:'Adapt presentation',upsertScreens:Object.values(next.revisions[0].screens),removeScreens:Object.keys(current.screens).filter(id=>!next.revisions[0].screens[id]),routes:next.revisions[0].routes});}
 else flow=new FlowRuntime(next,{canExtend:()=>true,validation:{enabledKits:['general','business']}});
 presentationHistory.set(flow.currentRevision().id,structuredClone(presentation));
 updateHistory();
}
function updateHistory(){const snapshot=flow.snapshot(),select=$('assistant-history');select.replaceChildren(new Option('Restore a presentation',''));for(const rev of [...snapshot.revisions].reverse())select.add(new Option(`${rev.summary} · ${rev.id.slice(-8)}`,rev.id));}
function viewModel(){
 let resources=data?.resources?.items||[];
 const focus=presentation.focus||'open';
 if(focus!=='all')resources=resources.filter(item=>item.state.status===focus);
 const all=data?.resources?.items||[];
 const calendar=data?.calendar;
 const limited=data?.resources?.next_cursor?' · first page; use More commitments':'';
 const findSearch=records=>{for(const record of records||[]){if(record.type==='search'&&record.fieldKey==='_query')return record;const nested=findSearch(record.children);if(nested)return nested;}};
 const search=findSearch(ui?.getCurrentFrame()?.records),collection=String(search?.meta?.dataKey||'viewModel.commitments').replace(/^viewModel\./,'');
 const filter=(name,items)=>!searchQuery||collection!==name?items:items.filter(item=>(search?.meta?.filterFields?.length?search.meta.filterFields:Object.keys(item).filter(key=>key!=='id')).some(key=>String(item[key]??'').toLocaleLowerCase().includes(searchQuery.toLocaleLowerCase())));
 return {commitments:filter('commitments',resources.map(resource=>({id:resource.ref.resource_id,title:resource.state.title,due:resource.state.due?.date||'No date',status:resource.state.status}))),meetings:filter('meetings',(calendar?.items||[]).map(resource=>({id:resource.ref.resource_id,title:resource.state.summary,when:resource.state.time.kind==='all_day'?resource.state.time.start_date:resource.state.time.start_at}))),openCount:all.filter(item=>item.state.status==='open').length,completedCount:all.filter(item=>item.state.status==='completed').length,calendarSummary:!calendar||calendar.availability==='denied'?'Connect your calendar to include meetings.':calendar.availability!=='available'?'Calendar is unavailable. Your commitments remain usable.':calendar.freshness==='stale'?'Calendar snapshot is older. Refresh to update meetings.':calendar.completeness!=='complete'?'Calendar coverage is partial; some meetings may be missing.':'Calendar is up to date for the displayed window.',selectedTitle:selected?.state.title||'Select a commitment from the table first.',selectedState:selected?`${selected.state.status} · version ${selected.record_version}`:'',...(screen==='detail'?edit:capture),_query:searchQuery,limited};
}
// A single InterfaceRuntime owns the canvas; coalesce concurrent resize and
// navigation renders so an older async render cannot invalidate a newer one.
async function render(target=screen,options={}){
 if(renderPromise){queuedRender={target,options};return renderPromise;}
 const run=async()=>{let next={target,options},lastError=null;while(next){queuedRender=null;try{await renderNow(next.target,next.options);lastError=null;}catch(error){lastError=error;}next=queuedRender;}if(lastError)throw lastError;};
 renderPromise=run();try{await renderPromise;}finally{renderPromise=null;}
}
async function renderNow(target=screen,{preserveControls=false}={}){
 if(taskApp)return renderTaskApp(target,{preserveControls});
 if(!data)return;setSpaceView(true);const reuse=preserveControls&&ui&&screen===target;screen=target;const token=++renderToken;
 const focused=reuse&&$('assistant-bridge').contains(document.activeElement)?document.activeElement:null;
 const savedFocus=focused?.dataset.fieldKey?{field:focused.dataset.fieldKey,start:focused.selectionStart,end:focused.selectionEnd,direction:focused.selectionDirection,epoch:focusEpoch}:null;
 const started=performance.now();rebuild();
 const capabilities=new ActionCapabilityRegistry();for(const action of ['nav.capture','nav.detail','nav.today','nav.review','commitment.create','commitment.complete','commitment.reschedule'])capabilities.register(action);
 if(!reuse){ui?.dispose();canvas.dataset.scroll='0';ui=new InterfaceRuntime({flow,layoutWorker:assistantLayoutWorker,workerIntentThreshold:0,kits:[GENERAL_APP_KIT,BUSINESS_APP_KIT],actionCapabilities:capabilities,requireRegisteredActions:true,shouldRouteActionLocally:()=>false,onEvent:event=>{void handleEvent(event).catch(error=>status(error.message,true));}});}
 const narrow=matchMedia('(max-width: 700px)').matches,width=Math.max(280,Math.min(1060,stage.clientWidth-2)),height=Math.max(narrow?360:440,Math.min(narrow?620:760,innerHeight-(narrow?220:260)));canvas.style.width=`${width}px`;canvas.style.height=`${height}px`;
 await ui.renderScreenAsync(canvas.getContext('2d'),screen,{containerWidth:width,viewportHeight:height,viewModel:viewModel(),accessibilityHost:$('assistant-bridge')});
 if(token!==renderToken)return;
 // Reconciliation may move the native field in its semantic parent. Keep the
 // user's caret unless they deliberately focused another control meanwhile.
 if(savedFocus&&savedFocus.epoch===focusEpoch){const field=[...$('assistant-bridge').querySelectorAll('[data-field-key]')].find(element=>element.dataset.fieldKey===savedFocus.field);field?.focus({preventScroll:true});if(savedFocus.start!==null&&typeof field?.setSelectionRange==='function')try{field.setSelectionRange(savedFocus.start,savedFocus.end,savedFocus.direction);}catch{}}
 await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 canvas.hidden=false;stage.dataset.renderedScreen=screen;$('assistant-instances').value=activeInstance||chooseInstance()?.instance_id||'';$('view-today').classList.toggle('active',screen==='today');$('view-today').setAttribute('aria-pressed',String(screen==='today'));$('view-review').classList.toggle('active',screen==='weekly-review');$('view-review').setAttribute('aria-pressed',String(screen==='weekly-review'));
 $('assistant-metrics').textContent=`render ${Math.round(performance.now()-started)} ms · ${flow.snapshot().revisions.length} presentation revisions`;
 window.dispatchEvent(new CustomEvent('fluid:assistant-render',{detail:{screen,renderMs:performance.now()-started}}));
}
async function refresh({draw=true,sources=true}={}){
 const origin=scopeVersion,previous=data,requestCheckpointEpoch=checkpointEpoch,hadPendingCheckpoints=pendingCheckpoints>0;const incoming=await api(`${sources?'context':'resources'}${pageCursor?'?cursor='+encodeURIComponent(pageCursor):''}`);
 if(origin!==scopeVersion)return;
 // A context read that overlaps a newer checkpoint can contain stale run
 // validation. Preserve the latest known run state until a fresh read starts.
 if(previous?.runs&&(hadPendingCheckpoints||pendingCheckpoints>0||requestCheckpointEpoch!==checkpointEpoch))incoming.runs=previous.runs;
 if(!sources&&previous){incoming.calendar=incoming.calendar_authority.allowed&&incoming.calendar_authority.generation===previous.calendar_authority?.generation?previous.calendar:null;if(incoming.calendar?.expires_at&&Date.parse(incoming.calendar.expires_at)<=Date.now())incoming.calendar={...incoming.calendar,freshness:'stale'};}
 data=incoming;if(data.collection_role)boot.collection_role=data.collection_role;
 const currentRun=data.runs?.find(run=>run.id===runId);
 if(presentation.view==='custom'&&currentRun?.checkpoint?.view==='unavailable'){
  presentation={view:'today',focus:'open',sections:['metrics','commitments']};approvedSurface=null;searchQuery='';flow=null;screen='today';ui?.dispose();ui=null;canvas.hidden=true;$('assistant-bridge').replaceChildren();status('The saved interface is unavailable with current permissions. Showing the permitted commitment view.',true);
 }else if(presentation.view==='custom'&&currentRun?.checkpoint?.view==='custom'&&JSON.stringify(currentRun.checkpoint.surface)===JSON.stringify(presentation.surface))presentation.grammar_digest=currentRun.checkpoint.grammar_digest;
 $('assistant-next').hidden=!data.resources.next_cursor;$('assistant-first').hidden=!pageCursor;
 const count=data.resources.items.length,more=data.resources.next_cursor;
 $('resource-count').textContent=`${count}${more?'+':''} commitments · shared resources`;
 const c=data.calendar||{availability:'denied',freshness:'unknown',completeness:'unknown',items:[]};$('calendar-state').textContent=c.availability==='available'?`Calendar ${c.freshness==='stale'?'needs refresh':c.completeness==='complete'?'up to date':'partially loaded'}`:`Calendar ${c.availability==='denied'?'not connected':'unavailable'} · commitments stay usable`;
 $('assistant-runs').replaceChildren(new Option('Choose a saved task',''));
 for(const run of data.runs||[])$('assistant-runs').add(new Option(run.objective,run.id));if(runId)$('assistant-runs').value=runId;
 $('assistant-instances').replaceChildren();for(const item of data.instances.filter(item=>item.lifecycle==='installed'))$('assistant-instances').add(new Option(`${item.applet.id} · ${item.instance_id.slice(-6)}`,item.instance_id));
 $('assistant-instances').value=activeInstance||chooseInstance()?.instance_id||'';
 if(selected&&screen!=='detail')selected=data.resources.items.find(item=>item.ref.resource_id===selected.ref.resource_id)||null;
 if(draw&&spaceActive)await render();
}
async function checkpoint(){
 if(!runId)return;const instance_id=activeInstance||chooseInstance()?.instance_id;
 const body={run_id:runId,checkpoint:{view:presentation.view==='custom'?'custom':presentation.view==='weekly-review'?'weekly-review':'today',focus:presentation.focus,sections:presentation.sections,...(presentation.view==='custom'?{surface:presentation.surface,grammar_digest:presentation.grammar_digest,instance_id}:{})}};
 checkpointEpoch++;pendingCheckpoints++;
 const next=checkpointQueue.catch(()=>{}).then(()=>api('checkpoint',{body}));
 checkpointQueue=next.finally(()=>{pendingCheckpoints=Math.max(0,pendingCheckpoints-1);});return checkpointQueue;
}

async function handleEvent(event){
 if(taskApp)return handleTaskAppEvent(event);
 if(event.kind==='input'){
  if(event.fieldKey==='_query'){searchQuery=String(event.value??'');selected=null;if(composing){pendingSearch=true;return;}await render(screen,{preserveControls:true});return;}
  const draft=screen==='detail'?edit:capture;if(['title','notes','due','timezone'].includes(event.fieldKey))draft[event.fieldKey]=String(event.value??'');return;
 }
 if(event.kind==='selection'){selected=data.resources.items.find(item=>item.ref.resource_id===event.value?.id)||null;if(screen==='custom')await render(screen,{preserveControls:true});return;}
 if(event.kind!=='action')return;
 if(event.name.startsWith('nav.')){
  const result=flow.resolve(event);if(result.status!=='routed')return;
  if(result.screen.id==='detail'){if(!selected){status('Select a commitment row first.',true);return;}edit={due:selected.state.due?.date||'',timezone:selected.state.due?.time_zone||$('assistant-timezone').value};}
  await render(result.screen.id);await checkpoint();return;
 }
 if(busy)return;
 const kind=event.name.split('.')[1],instance=chooseInstance();if(!instance){status('Install an applet before editing resources.',true);return;}
 if(kind!=='create'&&!selected){status('Select a commitment first.',true);return;}
 const values=event.values||{},due=String(values.due??'').trim();
 const input=kind==='create'?{title:String(values.title??''),notes:String(values.notes??''),due:due?{date:due,time_zone:String(values.timezone||$('assistant-timezone').value)}:null}:kind==='reschedule'?{due:due?{date:due,time_zone:String(values.timezone||$('assistant-timezone').value)}:null}:{};
 const proposal={instance_id:instance.instance_id,run_id:null,operation:boot.operation_pins[kind],target:kind==='create'?boot.collection_ref:selected.ref,expected_version:kind==='create'?null:selected.record_version,input};
 const fingerprint=JSON.stringify(proposal);
 if(retryCommand&&retryCommand.fingerprint!==fingerprint){status('The previous request outcome is uncertain. Retry it unchanged before starting another write.',true);return;}
 const request=retryCommand?.request||{request_key:`req_${crypto.randomUUID()}`,...proposal};
 retryCommand={fingerprint,request};let released=false;
 setBusy(true);
 try{
  const confirmed=await api('commands',{body:request});retryCommand=null;
  const index=data.resources.items.findIndex(item=>item.ref.resource_id===confirmed.resource.ref.resource_id);if(index<0)data.resources.items.push(confirmed.resource);else data.resources.items[index]=confirmed.resource;
  if(kind==='create')capture={title:'',notes:'',due:'',timezone:$('assistant-timezone').value};
  selected=null;pageCursor=null;let refreshFailed=false;try{await refresh({draw:false,sources:false});}catch{refreshFailed=true;}
  status(refreshFailed?'Saved durably. Refresh could not load the latest list; try Refresh.':kind==='create'?'Commitment saved. Both views use the same resource.':kind==='complete'?'Commitment completed.':'Due date updated.');
  // Persistence is confirmed. Do not hold the next visible action behind metadata work.
  setBusy(false);released=true;
  await render(homeScreen());
  void checkpoint().catch(()=>status('Saved. The presentation checkpoint could not update; your resource is durable.',true));
 }catch(error){
  if(error.status&&error.status<500)retryCommand=null;
  status(`${error.message}${error.code==='VERSION_CONFLICT'?' Refresh to see the latest version before retrying.':!error.status?' Retry unchanged to check the original request safely.':''}`,true);
 }finally{if(!released)setBusy(false);}

}
canvas.addEventListener('click',event=>{const box=canvas.getBoundingClientRect();ui?.handlePointerClick(event.clientX-box.x,event.clientY-box.y);});
function scrollCanvas(delta){const limit=Math.max(0,(ui?.getCurrentFrame()?.containerHeight||0)-parseFloat(canvas.style.height||'0'));const current=Number(canvas.dataset.scroll)||0,next=Math.max(0,Math.min(limit,current+delta));if(next===current)return false;canvas.dataset.scroll=String(next);ui?.setScrollTop(next);return true;}
canvas.addEventListener('wheel',event=>{if(scrollCanvas(event.deltaY))event.preventDefault();},{passive:false});
let touchY=null,touchMoved=false;
canvas.addEventListener('touchstart',event=>{touchY=event.touches[0]?.clientY;touchMoved=false;},{passive:true});
canvas.addEventListener('touchmove',event=>{const y=event.touches[0]?.clientY;if(touchY!==null&&Number.isFinite(y)){const delta=touchY-y;if(scrollCanvas(delta)){touchMoved=true;event.preventDefault();}touchY=y;}},{passive:false});
canvas.addEventListener('click',event=>{if(touchMoved){event.stopImmediatePropagation();touchMoved=false;}},true);
 $('view-today').onclick=async()=>{abort?.abort();intentVersion++;presentation.view='today';activeInstance=null;searchQuery='';approvedSurface=null;const saved=checkpoint();await render('today');await saved;};
 $('view-review').onclick=async()=>{abort?.abort();intentVersion++;presentation.view='weekly-review';presentation.focus='all';activeInstance=null;searchQuery='';approvedSurface=null;const saved=checkpoint();await render('weekly-review');await saved;};
$('new-commitment').onclick=()=>{abort?.abort();intentVersion++;return render('capture');};$('refresh-assistant').onclick=async()=>{try{boot=await api('bootstrap');showWorkspaces();await refresh();}catch(error){clearRevoked(error);}};
$('assistant-command').onsubmit=async event=>{
 event.preventDefault();if(busy)return;const prompt=$('assistant-prompt').value.trim();if(!prompt)return;
 const origin=scopeVersion,requestIntent=++intentVersion;setBusy(true);abort=new AbortController();status('Planning a supported workspace…');
 try{
 if(taskApp){await refineTaskApp(prompt);return;}
 if(isTaskAppRequest(prompt)){await generateApp(prompt);return;}
 const instance_id=activeInstance||chooseInstance()?.instance_id;
 const execution=$('assistant-execution').value;
 if(runId&&runInstance===instance_id)await checkpointQueue.catch(()=>{});
 if(execution!=='direct'){
  if(execution==='complete'&&!selected)throw new Error('Select an open commitment row before requesting completion.');
  const response=await api('tasks',{body:{prompt,kind:execution,request_key:`task_${crypto.randomUUID().replaceAll('-','')}`,instance_id,connector:'openrouter',time_zone:$('assistant-timezone').value,...(execution==='complete'?{target_ref:selected.ref}:{})},signal:abort.signal});
  if(origin!==scopeVersion||requestIntent!==intentVersion)return;
  await showAgentTask(response.task);await loadAgentTasks();return;
 }
 const result=await api('ask',{body:{prompt,connector:'openrouter',mode:$('assistant-mode').value,time_zone:$('assistant-timezone').value,...(instance_id?{instance_id}:{}),...(runId&&runInstance===instance_id?{run_id:runId}:{})},signal:abort.signal});
 if(origin!==scopeVersion||requestIntent!==intentVersion)return;
 await activatePlan(result,prompt);
 }catch(error){status(error.name==='AbortError'?'Request stopped locally. Check saved tasks and the workspace before retrying.':error.message,true);void loadAgentTasks().catch(()=>{});}finally{setBusy(false);abort=null;}
};
async function activatePlan(result,userPrompt=null){
 setSpaceView(true);$('workspace-tools').open=false;$('assistant-prompt').value='';resizePrompt();pageCursor=null;selected=null;
 presentation=result.plan;runId=result.run.id;runInstance=result.instance_id||result.run.checkpoint?.instance_id||null;activeInstance=runInstance;searchQuery='';approvedSurface=result.plan.view==='custom'?surfaceIdentity(result.plan.surface):null;conversationMessages=[];$('thread-title').textContent=result.run.objective||userPrompt||'Task conversation';setActivePanel('workspace');
 if(result.plan.view==='capture')capture={title:result.plan.title||'',notes:'',due:result.plan.due_date||'',timezone:$('assistant-timezone').value};
 await refresh({draw:false,sources:false});await render(result.plan.view==='capture'?'capture':result.plan.view);
 let conversationSaved=true;if(userPrompt)conversationSaved=await saveConversationTurn(userPrompt,result.plan.explanation);else await loadConversation(result.run);
 await checkpoint();status(conversationSaved?'Your space is ready.':'Your space is ready. Conversation history could not be saved.',!conversationSaved);void refreshSources();
}
async function loadAgentTasks(){
 const result=await api('tasks');taskList=result.tasks;
 $('agent-tasks').replaceChildren(new Option('Choose an agent task',''));
 for(const task of taskList)$('agent-tasks').add(new Option(`${task.status} · ${task.prompt}`,task.id));
 if(agentTask)$('agent-tasks').value=agentTask.id;
 const waiting=taskList.filter(task=>task.status==='waiting').length;const summaryLabel=$('workspace-summary-text'),summary=$('workspace-summary');summaryLabel.textContent=waiting?`${waiting} task${waiting===1?'':'s'} need review`:'Options';summary.setAttribute('aria-label',waiting?`${waiting} task${waiting===1?'':'s'} need review`:'Options');summary.title=waiting?'Tasks need review':'Options';if(waiting){$('workspace-tools').open=true;$('saved-tasks').open=true;}
}
async function showAgentTask(task){
 agentTask=task;$('agent-tasks').value=task.id;
 $('agent-task-status').textContent=`${task.status}${task.target?' · '+task.target.title:''}${task.receipt?' · change confirmed':''}${task.summary?' · '+task.summary.loadedCount+' commitments on page · calendar '+task.summary.calendarAvailability:''}`;
 $('agent-task-approve').hidden=task.status!=='waiting';$('agent-task-decline').hidden=task.status!=='waiting';$('agent-task-resume').hidden=!['failed','pending','running'].includes(task.status);$('agent-task-cancel').hidden=['completed','cancelled','expired','unavailable'].includes(task.status);
 if(task.plan&&task.run)await activatePlan(task);
 if(task.status==='waiting'){$('workspace-tools').open=true;$('saved-tasks').open=true;$('workspace-summary-text').textContent='Review task';$('workspace-summary').setAttribute('aria-label','Review task');$('workspace-summary').title='Review task';}
 else status(`Agent task ${task.status}.`);
}
$('agent-tasks').onchange=async()=>{try{const id=$('agent-tasks').value;if(id)await showAgentTask((await api('tasks/'+encodeURIComponent(id))).task);}catch(error){status(error.message,true);}};
async function continueAgentTask(approved){
 if(!agentTask||busy)return;setBusy(true);abort=new AbortController();
 try{const body={...(typeof approved==='boolean'?{approved}:{})};await showAgentTask((await api(`tasks/${agentTask.id}/resume`,{body,signal:abort.signal})).task);await loadAgentTasks();}catch(error){status(error.message,true);await loadAgentTasks().catch(()=>{});}finally{setBusy(false);abort=null;}
}
$('agent-task-approve').onclick=()=>continueAgentTask(true);$('agent-task-decline').onclick=()=>continueAgentTask(false);$('agent-task-resume').onclick=()=>continueAgentTask();
$('agent-task-cancel').onclick=async()=>{try{if(agentTask){await showAgentTask((await api(`tasks/${agentTask.id}/cancel`,{body:{}})).task);await loadAgentTasks();}}catch(error){status(error.message,true);}};
$('assistant-cancel').onclick=()=>abort?.abort();
$('assistant-save-app').onclick=async()=>{if(busy)return;setBusy(true);try{await saveTaskApp();}catch(error){status(error.message,true);}finally{setBusy(false);}};
$('assistant-delete-app').onclick=async()=>{if(busy||taskApp?.kind!=='applet')return;const id=taskApp.id,name=taskApp.name;if(!window.confirm(`Delete ${name}, its records, and its conversation from this device? This cannot be undone.`))return;setBusy(true);try{await appApi(`/applets/${encodeURIComponent(id)}`,{method:'DELETE'});taskApp=null;flow=null;ui?.dispose();ui=null;conversationMessages=[];renderConversation(conversationMessages);$('thread-title').textContent='Task conversation';$('thread-subtitle').textContent='Your task, its decisions, and its app stay together.';$('assistant-save-app').hidden=true;$('assistant-delete-app').hidden=true;setSpaceView(false);await loadSavedApps();status('Saved app, records, and conversation deleted from this device.');}catch(error){status(error.message,true);}finally{setBusy(false);}};
$('assistant-saved-apps').onchange=async()=>{try{await openSavedApp($('assistant-saved-apps').value);}catch(error){status(error.message,true);$('assistant-saved-apps').value=taskApp?.kind==='applet'?taskApp.id:'';}};
$('assistant-google-connect').onclick=async()=>{try{const result=await api('google/connect',{body:{}});location.assign(result.url);}catch(error){status(error.message,true);}};
$('assistant-runs').onchange=async()=>{const run=data.runs.find(item=>item.id===$('assistant-runs').value);if(!run)return;status(await resumeRun(run)?`Resumed: ${run.objective}`:'This saved interface is unavailable with current permissions. Ask for a compatible interface.',run.checkpoint?.view==='unavailable');};
$('assistant-history').onchange=async()=>{
 const previousInstance=activeInstance;
 try{
  const id=$('assistant-history').value;if(!id)return;const revision=flow.snapshot().revisions.find(item=>item.id===id);if(!revision)return;
  const prior=presentationHistory.get(id),custom=revision.screens.custom;
  let restored;
  if(custom){const surface={title:custom.title,intent:custom.intent};activeInstance=runInstance||activeInstance;let digest;try{digest=await validateSurface(surface,{refreshGrammar:true});}catch(error){activeInstance=previousInstance;throw error;}restored={...(prior||presentation),view:'custom',surface,grammar_digest:digest};}
  else {const intent=revision.screens.today?.intent||'';restored={...(prior||presentation),view:prior?.view==='weekly-review'?'weekly-review':'today',sections:[...(intent.includes('metric-')?['metrics']:[]),...(intent.includes("table-'Commitments'")?['commitments']:[]),...(intent.includes("table-'Meetings'")?['calendar']:[])]};}
  // Validate the candidate before changing the immutable active revision.
  flow.restore(id);presentation=restored;searchQuery='';approvedSurface=custom?surfaceIdentity(restored.surface):null;
  const saved=checkpoint();await render(homeScreen());await saved;status('Presentation restored as a new revision. Your records are unchanged.');
 }catch(error){status(`Could not restore this presentation: ${error.message}`,true);}
};
$('package-export').onclick=async()=>{try{const instance=activeInstance||chooseInstance()?.instance_id||$('assistant-instances').value;const result=await api('packages/export',{body:{instance_id:instance}});$('package-source').value=result.source;$('package-status').textContent='Exported the contract definition only.';}catch(error){$('package-status').textContent=error.message;}};
$('package-install').onclick=async()=>{try{const result=await api('packages/install',{body:{source:$('package-source').value,collection_ref:boot.collection_ref}});activeInstance=result.instance.instance_id;await refresh();await activatePackage(activeInstance);$('assistant-instances').value=activeInstance;$('package-status').textContent='Validated and installed against your explicit commitment collection.';}catch(error){$('package-status').textContent=error.message;}};
async function activatePackage(instance_id){activeInstance=instance_id;const compiled=await api('packages/inspect',{body:{instance_id}});presentation.view=compiled.manifest.view;presentation.focus=presentation.view==='weekly-review'?'all':'open';presentation.sections=['metrics','commitments',...(compiled.manifest.optional_operations.some(pin=>pin.id===boot.operation_pins.calendarList.id)?['calendar']:[])];approvedSurface=null;searchQuery='';await render(presentation.view);}
$('assistant-instances').onchange=()=>activatePackage($('assistant-instances').value).catch(error=>status(error.message,true));
$('legacy-import').onsubmit=async event=>{event.preventDefault();try{const values=Object.fromEntries(new FormData(event.target));const result=await api('import-legacy',{body:{...values,time_zone:$('assistant-timezone').value}});await refresh();status(`Imported ${result.imported} records. Original studio records are unchanged.`);}catch(error){status(error.message,true);}};
$('assistant-next').onclick=async()=>{pageCursor=data.resources.next_cursor;selected=null;await refresh();};
$('assistant-first').onclick=async()=>{pageCursor=null;selected=null;await refresh();};
for(const id of ['view-today','view-review','new-commitment','refresh-assistant','assistant-runs','assistant-history','assistant-next','assistant-first']){
 const element=$(id);for(const name of ['onclick','onchange']){const handler=element[name];if(handler)element[name]=event=>Promise.resolve(handler(event)).catch(error=>status(error.message,true));}
}
function showWorkspaces(){
 $('assistant-workspaces').replaceChildren();
 for(const scope of boot.workspaces||[{...boot.scope,owner_actor_id:boot.actor_id}]){
  const own=scope.owner_actor_id===boot.actor_id;
  const key=JSON.stringify({tenant_id:scope.tenant_id,workspace_id:scope.workspace_id});
  $('assistant-workspaces').add(new Option(own?'Your private workspace':`Shared workspace · ${scope.workspace_id.slice(-6)}`,key));
 }
 $('assistant-workspaces').value=JSON.stringify(boot.scope);$('assistant-member-id').textContent=boot.actor_id;
 $('assistant-google-connect').disabled=boot.calendar_allowed===false;
 $('new-commitment').disabled=boot.collection_role==='reader';
 for(const item of $('assistant-grant').elements)item.disabled=boot.collection_role!=='owner';
}
$('assistant-workspaces').onchange=async()=>{try{if(taskApp?.kind==='session'&&(conversationMessages.length||taskApp.entities.some(entity=>(taskApp.viewModel[entity.name]||[]).length))&&!window.confirm('Leave this temporary app and conversation? Save the app before changing workspaces.')){$('assistant-workspaces').value=JSON.stringify(selectedScope||boot.scope);return;}selectedScope=JSON.parse($('assistant-workspaces').value);scopeVersion++;intentVersion++;abort?.abort();retryCommand=null;if(taskApp?.kind==='session')void appApi(`/sessions/${encodeURIComponent(taskApp.id)}`,{method:'DELETE'}).catch(()=>{});taskApp=null;$('assistant-save-app').hidden=true;setSpaceView(false);$('workspace-tools').open=false;$('assistant-prompt').value='';data=null;$('assistant-bridge').replaceChildren();canvas.hidden=true;pageCursor=null;selected=null;runId=null;runInstance=null;activeInstance=null;agentTask=null;taskList=[];$('agent-tasks').replaceChildren();$('agent-task-status').textContent='';for(const id of ['agent-task-approve','agent-task-decline','agent-task-resume','agent-task-cancel'])$(id).hidden=true;flow=null;ui?.dispose();ui=null;approvedSurface=null;searchQuery='';presentationHistory.clear();presentation={view:'today',focus:'open',sections:['metrics','commitments','calendar']};screen='today';capture={title:'',notes:'',due:'',timezone:$('assistant-timezone').value};edit={due:'',timezone:$('assistant-timezone').value};boot=await api('bootstrap');showWorkspaces();await refresh({draw:false,sources:false});void refreshSources();void loadAgentTasks().catch(error=>status(error.message,true));status('Workspace changed. Only explicitly granted resources are available.');}catch(error){status(error.message,true);}};
$('assistant-grant').onsubmit=async event=>{event.preventDefault();try{const body=Object.fromEntries(new FormData(event.target));await api('grants',{body:{...body,collection_ref:boot.collection_ref}});status('Collection access granted. Calendar and other personal data remain separate.');}catch(error){status(error.message,true);}};
$('assistant-revoke').onclick=async()=>{try{const actor_id=new FormData($('assistant-grant')).get('actor_id');await api('grants/revoke',{body:{actor_id,collection_ref:boot.collection_ref}});status('Collection access revoked.');}catch(error){status(error.message,true);}};
function clearRevoked(error){if(error.code==='STALE_REQUEST')return;if(error.code==='NOT_AVAILABLE'||[401,403].includes(error.status)){data=null;selected=null;setSpaceView(false);canvas.hidden=true;$('assistant-bridge').replaceChildren();}status(error.message,true);}
async function refreshSources(){try{const origin=scopeVersion;await refresh({draw:false,sources:true});if(spaceActive&&origin===scopeVersion&&data&&!['capture','detail'].includes(screen))await render(screen,{preserveControls:screen==='custom'});}catch(error){clearRevoked(error);}}
setInterval(()=>{if(document.hidden||busy||taskApp||!data||['capture','detail'].includes(screen))return;const version=data.resources.collection_version;void refresh({draw:false,sources:false}).then(()=>{if(spaceActive&&data&&(canvas.hidden||data.resources.collection_version!==version))return render(screen,{preserveControls:screen==='custom'});}).catch(clearRevoked);},10000);
let resizeTimer;new ResizeObserver(()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if((data||taskApp)&&spaceActive)void render(screen,{preserveControls:true}).catch(error=>status(error.message,true));},80);}).observe(stage);
if(EMBED_MODE){
 window.addEventListener('message',event=>{
  if(event.source!==window.parent||event.origin!==window.location.origin||event.data?.source!=='space-mango-shell')return;
  const message=event.data;
  if(message.type==='space-mango:prompt'){
   if(typeof message.prompt!=='string'||!message.prompt.trim()||message.prompt.length>2000)return;
   $('assistant-prompt').value=message.prompt.trim();resizePrompt();$('assistant-command').requestSubmit();
  }else if(message.type==='space-mango:save-app')$('assistant-save-app').click();
  else if(message.type==='space-mango:new-task')$('assistant-new-space').click();
 });
}
try{boot=await api('bootstrap');showWorkspaces();$('assistant-scope').textContent=boot.auth_mode==='local-development'?'Local development identity · private durable resource collection. Configure OIDC before shared deployment.':'Authenticated personal workspace · explicit private dataset bindings.';await refresh({draw:false,sources:false});setSpaceView(false);status('');void refreshSources();void loadAgentTasks().catch(error=>status(error.message,true));void loadSavedApps().catch(()=>{});}catch(error){status(error.message,true);}
