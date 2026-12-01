import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkspaceServer } from '../server.js';
import { createMockProposal } from '../agent.js';

const accounts = [['alice','11111111-1111-4111-8111-111111111111'],['bob','22222222-2222-4222-8222-222222222222']];
const tokenFor = id => `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({sub:id})).toString('base64url')}.synthetic`;
const tokens = new Map(accounts.map(([name,id]) => [name,tokenFor(id)]));
const authFetch = async (_url, init) => {
  const token = new Headers(init.headers).get('authorization')?.slice(7);
  const account = accounts.find(([name]) => tokens.get(name) === token);
  if (!account) return Response.json({ message: 'Invalid token', code: 'bad_jwt' }, { status: 401 });
  const [name,id] = account;
  return Response.json({ id, role:'authenticated', email:`${name}@example.test`, email_confirmed_at:'2026-11-01T00:00:00.000Z', is_anonymous:false, user_metadata:{full_name:name} });
};
const decision = (calls = [], reply = 'Ready.') => ({ reply, calls: calls.map(([name,args]) => ({ name, arguments: JSON.stringify(args) })) });

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'mango-nebula-http-'));
  const decisions = [];
  const agentFetchImpl = async (url, init = {}) => {
    if (String(url).endsWith('/endpoints')) return Response.json({ data:{endpoints:[{supported_parameters:['response_format','structured_outputs','reasoning']}]}});
    if (String(url).endsWith('/chat/completions')) {
      const selected = decisions.shift();
      if (!selected) throw new Error('Nebula test decision queue was empty.');
      const body = JSON.parse(init.body);
      assert.equal(body.model, 'nvidia/nemotron-3-ultra-550b-a55b');
      return Response.json({ id:'test', model:body.model, choices:[{message:{content:JSON.stringify(selected)},finish_reason:'stop'}] });
    }
    if (String(url).includes('hacker-news.firebaseio.com')) return Response.json(String(url).endsWith('/topstories.json?print=pretty') ? [1] : { id:1, type:'story', title:'Public story', score:4, url:'https://example.test' });
    throw new Error(`Unexpected provider request: ${url}`);
  };
  const env = { FLUID_SUPABASE_URL:'http://127.0.0.1:54321', FLUID_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_synthetic', FLUID_OPENROUTER_API_KEY:'sk-test-key', NEBULA_MODEL:'nvidia/nemotron-3-ultra-550b-a55b', FLUID_AGENT_MODEL:'nvidia/nemotron-3-ultra-550b-a55b' };
  const server = await createWorkspaceServer({ databasePath:join(directory,'workspace.sqlite'), env, supabaseFetchImpl:authFetch, agentFetchImpl });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(async () => { const closed = new Promise(resolve => server.close(resolve)); server.closeAllConnections(); await closed; await rm(directory,{recursive:true,force:true}); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, actor='alice', method='GET', body) {
    const response = await fetch(base+path,{method,headers:{authorization:`Bearer ${tokens.get(actor)}`,...(body===undefined?{}:{'content-type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    return { status:response.status, body:await response.json() };
  }
  return { request, decisions };
}

test('Nebula API enforces per-user app access and explicit collection consent', async t => {
  const {request,decisions}=await fixture(t);
  const appId='app_nebula_access_0001';
  const proposal=createMockProposal('A private project tracker');
  const created=await request('/api/apps','alice','POST',{id:appId,proposal});
  assert.equal(created.status,201,JSON.stringify(created.body));
  const revisionId=created.body.state.document.branches[created.body.state.document.defaultBranch];
  const entity=created.body.state.entitiesByRevision[revisionId][0].name;
  const record=await request(`/api/applets/${appId}/action`,'alice','POST',{event:`${entity}.create`,revisionId,invocationId:'nebula_seed_record_001',values:{name:'Private row',status:'Open',quantity:2}});
  assert.equal(record.status,200,JSON.stringify(record.body));
  assert.equal((await request('/api/nebula/apps','bob')).body.apps.length,0);
  const appList=await request('/api/nebula/apps','alice');
  assert.ok(appList.body.apps.some(app=>app.id===appId && app.entities.includes(entity)));

  const denied=await request('/api/nebula/consents','alice','POST',{appId,entity,allow:false});
  assert.equal(denied.status,400);
  decisions.push(decision([['read_app_data',{appId,entity,limit:5}]]),decision([], 'I need your approval before reading that collection.'));
  const withoutConsent=await request('/api/nebula/chat','alice','POST',{message:'Recover my project rows.'});
  assert.equal(withoutConsent.status,200);
  assert.equal(withoutConsent.body.toolResults[0].result.code,'NEBULA_INVALID_TOOL_ARGUMENTS');

  const consent=await request('/api/nebula/consents','alice','POST',{appId,entity,allow:true});
  assert.equal(consent.status,201,JSON.stringify(consent.body));
  decisions.push(decision([['read_app_data',{appId,entity,limit:5}]]),decision([], 'I found your saved row.'));
  const allowed=await request('/api/nebula/chat','alice','POST',{message:'Recover my project rows.'});
  assert.equal(allowed.status,200,JSON.stringify(allowed.body));
  assert.equal(allowed.body.toolResults[0].result.records[0].name,'Private row');
  assert.equal((await request('/api/nebula/consents','alice','GET')).body.grants.length,1);
  assert.equal((await request(`/api/nebula/consents/${consent.body.grant.id}`,'alice','DELETE')).body.revoked,true);
  decisions.push(decision([['read_app_data',{appId,entity,limit:5}]]),decision([], 'Access is needed.'));
  const revoked=await request('/api/nebula/chat','alice','POST',{message:'Read it again.'});
  assert.equal(revoked.body.toolResults[0].result.code,'NEBULA_INVALID_TOOL_ARGUMENTS');
});

test('Nebula transfer proposal requires explicit owner confirmation and copies records once', async t => {
  const {request,decisions}=await fixture(t);
  const sourceId='app_nebula_source_0001',targetId='app_nebula_target_0001';
  const sourceProposal=createMockProposal('Source project tracker');
  const targetProposal=createMockProposal('Target project tracker');
  const source=await request('/api/apps','alice','POST',{id:sourceId,proposal:sourceProposal});
  const target=await request('/api/apps','alice','POST',{id:targetId,proposal:targetProposal});
  assert.equal(source.status,201);assert.equal(target.status,201);
  const revisionId=source.body.state.document.branches[source.body.state.document.defaultBranch];
  const entity=source.body.state.entitiesByRevision[revisionId][0];
  const seed=await request(`/api/applets/${sourceId}/action`,'alice','POST',{event:`${entity.name}.create`,revisionId,invocationId:'nebula_bridge_seed_001',values:{name:'Copy this item',status:'Open',quantity:7}});
  assert.equal(seed.status,200,JSON.stringify(seed.body));
  const targetRev=target.body.state.document.branches[target.body.state.document.defaultBranch];
  const targetEntity=target.body.state.entitiesByRevision[targetRev][0];
  decisions.push(decision([['propose_data_bridge',{sourceAppId:sourceId,sourceEntity:entity.name,targetAppId:targetId,targetEntity:targetEntity.name,fieldMap:[{sourceField:'name',targetField:'name'},{sourceField:'status',targetField:'status'},{sourceField:'quantity',targetField:'quantity'}]}]]),decision([], 'Review and confirm the transfer.'));
  const proposed=await request('/api/nebula/chat','alice','POST',{message:'Copy my source items into the target app.'});
  assert.equal(proposed.status,200,JSON.stringify(proposed.body));
  const tool=proposed.body.toolResults.find(item=>item.name==='propose_data_bridge');
  assert.equal(tool.result.requiresUserConfirmation,true);
  assert.equal(tool.result.proposal.status,'awaiting_user_confirmation');
  const proposalId=tool.result.proposal.id;
  const [confirm1,confirm2]=await Promise.all([
    request(`/api/nebula/bridges/${proposalId}/confirm`,'alice','POST',{confirm:true}),
    request(`/api/nebula/bridges/${proposalId}/confirm`,'alice','POST',{confirm:true}),
  ]);
  assert.equal([confirm1.status,confirm2.status].filter(status=>status===200).length,1);
  const copied=await request(`/api/applets/${targetId}/data?revisionId=${encodeURIComponent(targetRev)}`,'alice');
  assert.deepEqual(copied.body.viewModel[targetEntity.name].map(row=>({name:row.name,status:row.status,quantity:row.quantity})),[{name:'Copy this item',status:'Open',quantity:7}]);
  const replay=await request(`/api/nebula/bridges/${proposalId}/confirm`,'alice','POST',{confirm:true});
  assert.notEqual(replay.status,200);
});

test('Nebula validates every source row before writing any target rows', async t => {
  const {request,decisions}=await fixture(t);
  const sourceId='app_nebula_batch_source_0001',targetId='app_nebula_batch_target_0001';
  const sourceProposal=createMockProposal('Source project tracker');
  const targetDefinition=createMockProposal('Target project tracker');
  targetDefinition.entities[0].fields.find(field=>field.name==='status').options=['Open'];
  const source=await request('/api/apps','alice','POST',{id:sourceId,proposal:sourceProposal});
  const target=await request('/api/apps','alice','POST',{id:targetId,proposal:targetDefinition});
  assert.equal(source.status,201);assert.equal(target.status,201);
  const sourceRevision=source.body.state.document.branches[source.body.state.document.defaultBranch];
  const sourceEntity=source.body.state.entitiesByRevision[sourceRevision][0];
  for (const [index,status] of ['Open','Done'].entries()) {
    const seeded=await request(`/api/applets/${sourceId}/action`,'alice','POST',{event:`${sourceEntity.name}.create`,revisionId:sourceRevision,invocationId:`nebula_batch_seed_${index+1}01`,values:{name:`Item ${index+1}`,status,quantity:index+1}});
    assert.equal(seeded.status,200,JSON.stringify(seeded.body));
  }
  const targetRevision=target.body.state.document.branches[target.body.state.document.defaultBranch];
  const targetEntity=target.body.state.entitiesByRevision[targetRevision][0];
  decisions.push(decision([['propose_data_bridge',{sourceAppId:sourceId,sourceEntity:sourceEntity.name,targetAppId:targetId,targetEntity:targetEntity.name,fieldMap:[{sourceField:'name',targetField:'name'},{sourceField:'status',targetField:'status'},{sourceField:'quantity',targetField:'quantity'}]}]]),decision([], 'Review and confirm the transfer.'));
  const proposed=await request('/api/nebula/chat','alice','POST',{message:'Copy these rows into the target app.'});
  const proposal=proposed.body.toolResults.find(item=>item.name==='propose_data_bridge').result.proposal;
  const confirmation=await request(`/api/nebula/bridges/${proposal.id}/confirm`,'alice','POST',{confirm:true});
  assert.equal(confirmation.status,409,JSON.stringify(confirmation.body));
  const rows=await request(`/api/applets/${targetId}/data?revisionId=${encodeURIComponent(targetRevision)}`,'alice');
  assert.deepEqual(rows.body.viewModel[targetEntity.name],[]);
});
