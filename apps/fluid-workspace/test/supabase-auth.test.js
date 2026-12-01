import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SupabaseWorkspaceAuth } from '../supabase-auth.js';
import { createWorkspaceServer } from '../server.js';
import { createMockProposal } from '../agent.js';

const env = { FLUID_SUPABASE_URL: 'http://127.0.0.1:54321', FLUID_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic' };
const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
const c = '33333333-3333-4333-8333-333333333333';
const jwt = id => `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: id })).toString('base64url')}.synthetic`;
const tokenA = jwt(a), tokenB = jwt(b), tokenC = jwt(c);
const user = id => ({ id, role: 'authenticated', email: `${id}@example.test`, email_confirmed_at: '2026-01-01T00:00:00.000Z', is_anonymous: false, user_metadata: { full_name: 'Test account' } });
const authFetch = async (url, init) => {
  assert.equal(String(url), env.FLUID_SUPABASE_URL + '/auth/v1/user');
  const token = new Headers(init.headers).get('authorization')?.slice(7);
  const id = token === tokenA ? a : token === tokenB ? b : token === tokenC ? c : null;
  return Response.json(id ? user(id) : { message: 'Invalid token', code: 'bad_jwt' }, { status: id ? 200 : 401 });
};

test('Supabase configuration accepts public keys, rejects partial and privileged configuration', () => {
  assert.equal(new SupabaseWorkspaceAuth({ env: {} }).configured, false);
  for (const invalid of [
    { FLUID_SUPABASE_URL: env.FLUID_SUPABASE_URL },
    { ...env, FLUID_SUPABASE_URL: 'http://example.com' },
    { ...env, FLUID_SUPABASE_URL: 'https://example.com/other' },
    { ...env, FLUID_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_do_not_expose' },
    { ...env, FLUID_SUPABASE_PUBLISHABLE_KEY: jwt('service_role') },
  ]) assert.throws(() => new SupabaseWorkspaceAuth({ env: invalid }));
  const anon = `e30.${Buffer.from('{"role":"anon"}').toString('base64url')}.signature`;
  assert.equal(new SupabaseWorkspaceAuth({ env: { ...env, FLUID_SUPABASE_PUBLISHABLE_KEY: anon } }).configured, true);
});

test('shared app invitation grants task-only view/contribute access and persists human authorship', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'mango-shared-app-'));
  let server, base;
  const stop = async () => { if (!server) return; const closed = new Promise(resolve => server.close(resolve)); server.closeAllConnections(); await closed; server = null; };
  const start = async () => {
    server = await createWorkspaceServer({ databasePath: join(directory, 'workspace.sqlite'), env, supabaseFetchImpl: authFetch });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  };
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  await start();
  const request = async (path, token, method = 'GET', body) => {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const appId = 'session_shared_test001';
  const proposal = createMockProposal('Build a shared household planner');
  proposal.document.id = appId;
  assert.equal((await request('/api/sessions', tokenA, 'POST', { id: appId, proposal })).status, 201);
  assert.equal((await request(`/api/sessions/${appId}/pin`, tokenA, 'POST', { messages: [] })).status, 201);
  const ownerInfo = await request(`/api/applets/${appId}/collaboration`, tokenA);
  assert.equal(ownerInfo.body.role, 'owner');
  const viewerInvite = await request(`/api/applets/${appId}/invites`, tokenA, 'POST', { email: user(b).email, role: 'view' });
  const viewerToken = new URL(viewerInvite.body.invite.inviteLink, base).searchParams.get('invite');
  assert.equal((await request(`/api/applets/${appId}`, tokenB)).status, 404);
  assert.equal((await request(`/api/collaboration/invites/${viewerToken}/accept`, tokenB, 'POST', {})).status, 200);
  assert.equal((await request(`/api/applets/${appId}`, tokenB)).status, 200);
  assert.equal((await request(`/api/applets/${appId}/collaboration`, tokenB)).body.role, 'view');
  assert.equal((await request(`/api/applets/${appId}/messages`, tokenB, 'POST', { message_id: 'msg_viewer000001', content: 'Cannot post' })).status, 403);
  const contributorInvite = await request(`/api/applets/${appId}/invites`, tokenA, 'POST', { email: user(c).email, role: 'contribute' });
  const contributorToken = new URL(contributorInvite.body.invite.inviteLink, base).searchParams.get('invite');
  assert.equal((await request(`/api/collaboration/invites/${contributorToken}/accept`, tokenC, 'POST', {})).status, 200);
  const sent = await request(`/api/applets/${appId}/messages`, tokenC, 'POST', { message_id: 'msg_collab000001', content: 'Add a shared notes field.' });
  assert.equal(sent.status, 201);
  assert.ok(sent.body.message.author_id);
  assert.equal(sent.body.message.author_name, 'Test account');
  assert.equal((await request(`/api/applets/${appId}/messages`, tokenA)).body.messages[0].content, 'Add a shared notes field.');
  const memberId = (await request(`/api/applets/${appId}/collaboration`, tokenA)).body.members.find(item => item.email === user(c).email).id;
  assert.equal((await request(`/api/applets/${appId}/members/${memberId}`, tokenA, 'DELETE')).status, 200);
  assert.equal((await request(`/api/applets/${appId}`, tokenC)).status, 404);
});

test('Supabase verifies bearer identity at Auth server and ignores claimed actor/tenant metadata', async () => {
  let calls = 0;
  const auth = new SupabaseWorkspaceAuth({ env, fetchImpl: async (...args) => { calls++; return authFetch(...args); } });
  assert.equal(await auth.principal({ headers: {} }), null);
  for (const header of ['Bearer invalid', 'Basic credentials', `Bearer ${tokenA},${tokenB}`]) await assert.rejects(auth.principal({ headers: { authorization: header } }), { status: 401 });
  assert.equal(calls, 0);
  const principal = await auth.principal({ headers: { authorization: `Bearer ${tokenA}`, 'x-user-id': b, 'x-tenant-id': 'other' } });
  assert.equal(principal.subject, a);
  assert.equal(principal.issuer, env.FLUID_SUPABASE_URL + '/auth/v1');
  assert.equal(calls, 1);
  await assert.rejects(auth.principal({ headers: { authorization: `Bearer ${jwt('forged')}` } }), { status: 401 });
  for (const extra of [{ is_anonymous: true }, { role: 'service_role' }, { id: 'malformed' }, { banned_until: '2099-01-01' }]) {
    const denied = new SupabaseWorkspaceAuth({ env, fetchImpl: async () => Response.json({ ...user(a), ...extra }) });
    await assert.rejects(denied.principal({ headers: { authorization: `Bearer ${tokenA}` } }), { status: 401 });
  }
});

test('connector API scopes Google authorization to the initiating Supabase user', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'mango-connectors-'));
  const googleEnv = {
    ...env,
    GOOGLE_OAUTH_CLIENT_ID: 'client-id',
    GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret',
    GOOGLE_OAUTH_REDIRECT_URI: 'http://localhost:8766/oauth/google/callback',
  };
  const server = await createWorkspaceServer({
    databasePath: join(directory, 'workspace.sqlite'),
    env: googleEnv,
    supabaseFetchImpl: authFetch,
    googleFetchImpl: async (url) => {
      assert.equal(String(url), 'https://oauth2.googleapis.com/token');
      return Response.json({ access_token: 'private-access', refresh_token: 'private-refresh', expires_in: 3600, scope: 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/tasks' });
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const stop = async () => { const closed = new Promise(resolve => server.close(resolve)); server.closeAllConnections(); await closed; await rm(directory, { recursive: true, force: true }); };
  t.after(stop);
  const request = async (path, token, method = 'GET') => {
    const response = await fetch(base + path, { method, redirect: 'manual', headers: token ? { authorization: `Bearer ${token}` } : {} });
    const body = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
    return { response, body };
  };
  assert.equal((await request('/api/connectors', tokenA)).body.connectors.length, 13);
  const before = await request('/api/connectors', tokenB);
  assert.equal(before.body.connectors.find(item => item.id === 'google').connected, false);
  const connect = await request('/api/connectors/google/connect', tokenA, 'POST');
  assert.equal(connect.response.status, 200);
  const state = new URL(connect.body.url).searchParams.get('state');
  assert.ok(state);
  const stateCookie = connect.response.headers.get('set-cookie')?.split(';', 1)[0];
  assert.ok(stateCookie?.startsWith('fluid_oauth_google_state='));
  const callback = await fetch(`${base}/oauth/google/callback?state=${encodeURIComponent(state)}&code=synthetic-code`, { redirect: 'manual', headers: { cookie: stateCookie } });
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get('location'), '/?settings=1&settingsReturn=home&connector=google&oauth=connected');
  const afterA = await request('/api/connectors', tokenA);
  const afterB = await request('/api/connectors', tokenB);
  assert.equal(afterA.body.connectors.find(item => item.id === 'google').connected, true);
  assert.equal(afterB.body.connectors.find(item => item.id === 'google').connected, false);
  assert.equal(JSON.stringify(afterA.body).includes('private-refresh'), false);
});

test('Supabase host isolates saved apps, records, messages and drafts across two verified users and restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'mango-supabase-'));
  let server, base;
  const stop = async () => { if (!server) return; const closed = new Promise(resolve => server.close(resolve)); server.closeAllConnections(); await closed; server = null; };
  const start = async () => {
    server = await createWorkspaceServer({ databasePath: join(directory, 'workspace.sqlite'), env, supabaseFetchImpl: authFetch });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  };
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  await start();
  const request = async (path, token, method = 'GET', body) => {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  const shell = await fetch(base + '/');
  assert.ok(shell.headers.get('content-security-policy')?.includes("connect-src 'self' http://127.0.0.1:54321;"));
  assert.equal((await request('/api/auth/config')).body.publishableKey, env.FLUID_SUPABASE_PUBLISHABLE_KEY);
  assert.equal((await request('/api/applets')).status, 401);
  assert.equal((await request('/api/applets', jwt('forged'))).status, 401);
  const proposal = createMockProposal('Make a simple tracker');
  const id = 'private_supabase_test';
  assert.equal((await request('/api/sessions', tokenA, 'POST', { id, proposal })).status, 201);
  assert.equal((await request(`/api/sessions/${id}`, tokenB)).status, 404);
  assert.equal((await request(`/api/sessions/${id}/pin`, tokenA, 'POST', { messages: [{ message_id: 'msg_private_00001', role: 'user', content: 'Private synthetic note' }] })).status, 201);
  assert.equal((await request('/api/applets', tokenA)).body.applets.length, 1);
  assert.deepEqual((await request('/api/applets', tokenB)).body.applets, []);
  for (const suffix of ['', '/messages', '/data']) assert.equal((await request(`/api/applets/${id}${suffix}`, tokenB)).status, 404);
  assert.equal((await request(`/api/applets/${id}`, tokenB, 'DELETE')).status, 404);
  assert.equal((await request('/api/agent/builds', tokenB)).body.drafts.length, 0);
  await stop(); await start();
  assert.equal((await request(`/api/applets/${id}`, tokenA)).status, 200);
  assert.equal((await request(`/api/applets/${id}/messages`, tokenA)).body.messages[0].content, 'Private synthetic note');
  assert.equal((await request(`/api/applets/${id}`, tokenB)).status, 404);
});
