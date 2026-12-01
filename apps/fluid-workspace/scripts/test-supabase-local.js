// Real local Auth + PostgreSQL acceptance; never creates hosted accounts or sends email.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { parseEnv } from 'node:util';
import { AuthClient } from '@supabase/auth-js';
import pg from 'pg';
import { createWorkspaceServer } from '../server.js';
import { workspaceOwnerId, workspaceSchemaName } from '../resources/workspace-owner.js';
import { contextScopeForPrincipal } from '../resources/context-gateway.js';
import { createPostgresAppBuildStore } from '../resources/postgres-app-build-store.js';
import { compileTaskSpec } from '../task-spec.js';
import { taskSpecs } from '../test/fixtures/task-specs.js';

const env = parseEnv(await readFile(new URL('../.env.supabase.local', import.meta.url), 'utf8'));
const workspaceUrl = env.FLUID_WORKSPACE_DATABASE_URL || env.FLUID_RESOURCE_DATABASE_URL;
if (new URL(env.FLUID_SUPABASE_URL).hostname !== '127.0.0.1' || !['127.0.0.1', 'localhost'].includes(new URL(env.FLUID_RESOURCE_DATABASE_URL).hostname) || !['127.0.0.1', 'localhost'].includes(new URL(workspaceUrl).hostname)) throw new Error('Acceptance requires the generated loopback Supabase environment.');
const directory = await mkdtemp(join(tmpdir(), 'space-mango-local-auth-'));
const databasePath = join(directory, 'workspace.sqlite');
const schema = `flow_${createHash('sha256').update(databasePath).digest('hex').slice(0, 16)}`;
const users = [], userEmails = [], clients = [];
const cleanup = new pg.Client({ connectionString: workspaceUrl });
let server, cleanupConnected = false, cleanupAttempted = false;
try {
  for (const label of ['a', 'b']) {
    const client = new AuthClient({ url: env.FLUID_SUPABASE_URL + '/auth/v1', headers: { apikey: env.FLUID_SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${env.FLUID_SUPABASE_PUBLISHABLE_KEY}` }, autoRefreshToken: false, persistSession: false, detectSessionInUrl: false });
    clients.push(client);
    const result = await client.signUp({ email: `sam-${label}-${randomUUID()}@example.test`, password: `TestOnly-${randomUUID()}` });
    assert.equal(result.error, null, result.error?.message);
    if (result.data.user) {
      users.push(result.data.user.id);
      userEmails.push(result.data.user.email);
    }
    assert.ok(result.data.session, 'Local email confirmation must be disabled for the synthetic fixture.');
  }
  server = await createWorkspaceServer({ env, databasePath, agentFetchImpl: async () => { throw new Error('This acceptance must not call an LLM.'); } });
  await cleanup.connect();
  cleanupConnected = true;
  const buildPrincipal = { issuer: `${new URL(env.FLUID_SUPABASE_URL).origin}/auth/v1`, subject: users[0] };
  const buildScope = { ...contextScopeForPrincipal(buildPrincipal), owner_id: workspaceOwnerId(buildPrincipal) };
  const buildStore = createPostgresAppBuildStore(cleanup);
  const buildId = `build_${randomUUID().replaceAll('-', '')}`;
  const leaseA = randomUUID(), leaseB = randomUUID();
  await buildStore.create({ id: buildId, scope: buildScope, prompt: 'local lease acceptance', state: { checkpoint: 'created' } });
  await buildStore.claim({ id: buildId, scope: buildScope, leaseOwner: leaseA });
  await assert.rejects(buildStore.claim({ id: buildId, scope: buildScope, leaseOwner: leaseB }), error => error.code === 'BUILD_ALREADY_RUNNING');
  await buildStore.checkpoint({ id: buildId, scope: buildScope, leaseOwner: leaseA, state: { checkpoint: 'lease-a' } });
  await cleanup.query('update public.workspace_app_build_runs set lease_expires_at=$1 where owner_id=$2 and id=$3', [Date.now() - 1, buildScope.owner_id, buildId]);
  await buildStore.claim({ id: buildId, scope: buildScope, leaseOwner: leaseB });
  await assert.rejects(buildStore.checkpoint({ id: buildId, scope: buildScope, leaseOwner: leaseA, state: { checkpoint: 'stale-a' } }), error => error.code === 'BUILD_LEASE_LOST');
  await buildStore.checkpoint({ id: buildId, scope: buildScope, leaseOwner: leaseB, state: { checkpoint: 'lease-b' } });
  assert.equal(await buildStore.release({ id: buildId, scope: buildScope, leaseOwner: leaseB }), true);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const api = async (index, path, method = 'GET', body) => {
    const { data } = await clients[index].getSession();
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: { authorization: `Bearer ${data.session.access_token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const checked = compileTaskSpec({ ...structuredClone(taskSpecs[0]), theme: 'forest' }, { flowId: 'session_local_auth_probe' });
  assert.equal(checked.valid, true, checked.issues.join(' '));
  const appId = 'session_local_auth_probe';
  const created = await api(0, '/apps', 'POST', { id: appId, proposal: checked.proposal });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const state = created.body.state;
  assert.equal((await api(0, `/applets/${appId}`)).status, 200, 'The definition is already durable before data registration.');
  assert.equal((await api(1, `/applets/${appId}`)).status, 404, 'Another account cannot read the automatically saved app.');
  const revision_id = state.document.branches.main;
  const register = index => api(index, '/assistant/generated-apps/register', 'POST', { app_id: appId, state });
  const registeredA = await register(0);
  assert.equal(registeredA.status, 201, JSON.stringify(registeredA.body));
  assert.equal((await api(1, `/assistant/generated-apps/${appId}/data?revision_id=${revision_id}`)).status, 404);
  assert.equal((await api(1, `/sessions/${appId}`)).status, 404);
  const registeredB = await register(1);
  assert.equal(registeredB.status, 201, JSON.stringify(registeredB.body));
  for (const [index, name] of [[0, 'Account A chair'], [1, 'Account B lamp']]) {
    const write = await api(index, `/assistant/generated-apps/${appId}/action`, 'POST', { event: 'assets.create', values: { name, quantity: 2, location: 'Test' }, revision_id, invocation_id: `invoke_${index}_${randomUUID().replaceAll('-', '')}` });
    assert.equal(write.status, 200, JSON.stringify(write.body));
  }
  for (const [index, name] of [[0, 'Account A chair'], [1, 'Account B lamp']]) {
    const read = await api(index, `/assistant/generated-apps/${appId}/data?revision_id=${revision_id}`);
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.deepEqual(read.body.viewModel.assets.map(item => item.name), [name]);
    assert.equal(read.body.viewModel.assets[0].quantity, 2);
  }

  // Collaboration uses a distinct saved app so the CRUD isolation assertions
  // above remain independent of shared ownership and resource grants.
  const sharedAppId = `app_${randomUUID().replaceAll('-', '')}`;
  const sharedProposal = compileTaskSpec({ ...structuredClone(taskSpecs[0]), theme: 'linen' }, { flowId: sharedAppId });
  assert.equal(sharedProposal.valid, true, sharedProposal.issues.join(' '));
  const sharedCreated = await api(0, '/apps', 'POST', { id: sharedAppId, proposal: sharedProposal.proposal });
  assert.equal(sharedCreated.status, 201, JSON.stringify(sharedCreated.body));
  const sharedState = sharedCreated.body.applet;
  const sharedRevisionId = sharedState.document.branches.main;
  const sharedRegistered = await api(0, '/assistant/generated-apps/register', 'POST', { app_id: sharedAppId, state: sharedState });
  assert.equal(sharedRegistered.status, 201, JSON.stringify(sharedRegistered.body));
  const invite = await api(0, `/applets/${sharedAppId}/invites`, 'POST', { email: userEmails[1], role: 'contribute' });
  assert.equal(invite.status, 201, JSON.stringify(invite.body));
  const inviteToken = new URL(invite.body.invite.inviteLink, `http://127.0.0.1:${server.address().port}`).searchParams.get('invite');
  assert.ok(inviteToken);
  const accepted = await api(1, `/collaboration/invites/${inviteToken}/accept`, 'POST', {});
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.appletId, sharedAppId);
  assert.equal((await api(1, `/applets/${sharedAppId}`)).status, 200, 'An accepted collaborator can read the shared app.');
  const memberInfo = await api(0, `/applets/${sharedAppId}/collaboration`);
  assert.equal(memberInfo.status, 200, JSON.stringify(memberInfo.body));
  const contributor = memberInfo.body.members.find(member => member.email === userEmails[1]);
  assert.equal(contributor?.role, 'contribute');
  assert.equal((await api(1, `/applets/${sharedAppId}`, 'PUT', { state: sharedState })).status, 200, 'A contributor can save the shared app.');
  const sharedWrite = await api(1, `/assistant/generated-apps/${sharedAppId}/action`, 'POST', { event: 'assets.create', values: { name: 'Shared contributor item', quantity: 1, location: 'Test' }, revision_id: sharedRevisionId, invocation_id: `invoke_${randomUUID().replaceAll('-', '')}` });
  assert.equal(sharedWrite.status, 200, JSON.stringify(sharedWrite.body));
  const sharedData = await api(0, `/assistant/generated-apps/${sharedAppId}/data?revision_id=${sharedRevisionId}`);
  assert.equal(sharedData.status, 200, JSON.stringify(sharedData.body));
  assert.deepEqual(sharedData.body.viewModel.assets.map(item => item.name), ['Shared contributor item']);

  const sharedMessage = { message_id: `msg_${randomUUID().replaceAll('-', '').slice(0, 16)}`, content: 'Add a neighborhood field.' };
  const sent = await api(1, `/applets/${sharedAppId}/messages`, 'POST', sharedMessage);
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.equal(sent.body.message.content, sharedMessage.content);
  assert.equal(sent.body.message.author_name, userEmails[1]);
  const ownerMessages = await api(0, `/applets/${sharedAppId}/messages`);
  assert.equal(ownerMessages.status, 200, JSON.stringify(ownerMessages.body));
  const attributed = ownerMessages.body.messages.find(message => message.message_id === sharedMessage.message_id);
  assert.equal(attributed?.author_name, userEmails[1]);
  assert.equal(attributed?.author_id, workspaceOwnerId({ issuer: `${new URL(env.FLUID_SUPABASE_URL).origin}/auth/v1`, subject: users[1] }));
  assert.equal((await api(1, `/applets/${sharedAppId}/messages`)).body.messages.filter(message => message.message_id === sharedMessage.message_id).length, 1, 'Chat reads are de-duplicated by message ID.');

  const removed = await api(0, `/applets/${sharedAppId}/members/${contributor.id}`, 'DELETE');
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  const viewerInvite = await api(0, `/applets/${sharedAppId}/invites`, 'POST', { email: userEmails[1], role: 'view' });
  assert.equal(viewerInvite.status, 201, JSON.stringify(viewerInvite.body));
  const viewerToken = new URL(viewerInvite.body.invite.inviteLink, `http://127.0.0.1:${server.address().port}`).searchParams.get('invite');
  assert.equal((await api(1, `/collaboration/invites/${viewerToken}/accept`, 'POST', {})).status, 200);
  assert.equal((await api(1, `/applets/${sharedAppId}`)).status, 200, 'A viewer can read the shared app.');
  const viewerData = await api(1, `/assistant/generated-apps/${sharedAppId}/data?revision_id=${sharedRevisionId}`);
  assert.equal(viewerData.status, 200, JSON.stringify(viewerData.body));
  assert.deepEqual(viewerData.body.viewModel.assets.map(item => item.name), ['Shared contributor item']);
  assert.equal((await api(1, `/assistant/generated-apps/${sharedAppId}/action`, 'POST', { event: 'assets.create', values: { name: 'Viewer item', quantity: 1, location: 'Test' }, revision_id: sharedRevisionId, invocation_id: `invoke_${randomUUID().replaceAll('-', '')}` })).status, 403, 'A viewer cannot write shared records.');
  assert.equal((await api(1, `/applets/${sharedAppId}`, 'PUT', { state: sharedState })).status, 403, 'A viewer cannot change the shared app.');
  assert.equal((await api(1, `/applets/${sharedAppId}/messages`, 'POST', { message_id: `msg_${randomUUID().replaceAll('-', '').slice(0, 16)}`, content: 'This should be blocked.' })).status, 403, 'A viewer cannot post to the shared thread.');
  assert.equal((await api(1, `/applets/${sharedAppId}/copy`, 'POST', {})).status, 403, 'A viewer cannot copy the shared app.');

  const deleted = await api(0, `/applets/${sharedAppId}`, 'DELETE');
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.equal((await api(0, `/applets/${sharedAppId}`)).status, 404);
  assert.equal((await api(1, `/applets/${sharedAppId}`)).status, 404, 'Deleting the app removes shared access.');
  for (const table of ['workspace_shared_applets','workspace_applet_members','workspace_applet_resource_scopes','workspace_applet_invites','workspace_shared_applet_messages']) {
    const rows = await cleanup.query(`select count(*)::int as count from public.${table} where owner_id=$1 and applet_id=$2`, [workspaceOwnerId({ issuer: `${new URL(env.FLUID_SUPABASE_URL).origin}/auth/v1`, subject: users[0] }), sharedAppId]);
    assert.equal(rows.rows[0].count, 0, `Deleting the shared app cascades ${table}.`);
  }
  console.log('PASS: two real local Supabase users sign in; private generated-app CRUD remains isolated; PostgreSQL build leases enforce single claim, renewal/checkpoint ownership, expiry reclaim, stale-owner rejection, and release; shared-app invite/accept, contributor writes, verified role attribution, viewer read-only denial, shared chat read/write, and delete cascades pass; no LLM request was made.');
} finally {
  if (server) {
    await server.closeAssistant();
    const closed = new Promise(resolve => server.close(resolve)); server.closeAllConnections(); await closed;
  }
  for (const client of clients) await client.signOut({ scope: 'local' }).catch(() => {});
  if (!cleanupAttempted && !cleanupConnected) cleanupConnected = await cleanup.connect().then(() => true).catch(() => false);
  try {
    if (cleanupConnected) {
      const ownerIds = users.map(subject => workspaceOwnerId({ issuer: `${new URL(env.FLUID_SUPABASE_URL).origin}/auth/v1`, subject }));
      if (ownerIds.length) {
        await cleanup.query('delete from public.workspace_shared_applets where owner_id = any($1::text[])', [ownerIds]);
        await cleanup.query('delete from public.workspace_app_build_runs where owner_id = any($1::text[])', [ownerIds]);
        await cleanup.query('delete from public.workspace_schema_versions where owner_hash = any($1::text[])', [ownerIds]);
        for (const ownerId of ownerIds) await cleanup.query(`drop schema if exists "${workspaceSchemaName(ownerId)}" cascade`);
        await cleanup.query('delete from auth.users where id = any($1::uuid[])', [users]);
      }
      await cleanup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    }
  } finally {
    await cleanup.end().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
}
