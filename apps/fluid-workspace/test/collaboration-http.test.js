import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { createWorkspaceServer } from '../server.js';
import { createMockProposal } from '../agent.js';

const env = { FLUID_SUPABASE_URL: 'http://127.0.0.1:54321', FLUID_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic' };
const accounts = [
  ['owner', '11111111-1111-4111-8111-111111111111'],
  ['contributor', '22222222-2222-4222-8222-222222222222'],
  ['viewer', '33333333-3333-4333-8333-333333333333'],
];
const tokenFor = id => `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: id })).toString('base64url')}.synthetic`;
const tokens = new Map(accounts.map(([name, id]) => [name, tokenFor(id)]));
const authFetch = async (_url, init) => {
  const token = new Headers(init.headers).get('authorization')?.slice(7);
  const account = accounts.find(([name]) => tokens.get(name) === token);
  if (!account) return Response.json({ message: 'Invalid token', code: 'bad_jwt' }, { status: 401 });
  const [name, id] = account;
  return Response.json({ id, role: 'authenticated', email: `${name}@example.test`, email_confirmed_at: '2026-11-01T00:00:00.000Z', is_anonymous: false, user_metadata: { full_name: name } });
};

test('shared app HTTP routes enforce invitation identity, roles, attribution and config-only copy', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'mango-collaboration-http-'));
  const server = await createWorkspaceServer({ databasePath: join(directory, 'workspace.sqlite'), env, supabaseFetchImpl: authFetch });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await closed;
    await rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, actor, method = 'GET', body) {
    const response = await fetch(base + path, {
      method,
      headers: { authorization: `Bearer ${tokens.get(actor)}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  const appletId = 'app_collaboration_test_12345678';
  const proposal = createMockProposal('A shared Kyoto trip planner');
  proposal.document.id = appletId;
  const create = await request('/api/apps', 'owner', 'POST', { id: appletId, proposal, messages: [{ message_id: 'msg_owner001', role: 'assistant', content: 'Trip planner ready.' }] });
  assert.equal(create.status, 201);

  const invite = await request(`/api/applets/${appletId}/invites`, 'owner', 'POST', { email: 'contributor@example.test', role: 'contribute' });
  assert.equal(invite.status, 201);
  const token = new URL(invite.body.invite.inviteLink, base).searchParams.get('invite');
  assert.ok(token);
  assert.equal((await request(`/api/collaboration/invites/${token}/accept`, 'viewer', 'POST', {})).status, 403);
  assert.equal((await request(`/api/collaboration/invites/${token}/accept`, 'contributor', 'POST', {})).status, 200);

  // Simulate a row imported from the prior shared chat store.
  const collaborationDb = new Database(join(directory, 'workspace.sqlite.shared.sqlite'));
  const ownerIdentity = `http://127.0.0.1:54321/auth/v1\u0000${accounts[0][1]}`;
  const contributorIdentity = `http://127.0.0.1:54321/auth/v1\u0000${accounts[1][1]}`;
  collaborationDb.prepare(`INSERT INTO shared_applet_messages(message_id,applet_id,owner_identity,author_identity,author_name,content,created_at)
    VALUES(?,?,?,?,?,?,?)`).run('msg_imported001', appletId, ownerIdentity, contributorIdentity, 'contributor', 'Imported planning note.', '2026-11-08T10:00:00.000Z');
  collaborationDb.close();

  const shared = await request(`/api/applets/${appletId}`, 'contributor');
  assert.equal(shared.status, 200);
  const sharedRevisionId = shared.body.applet.document.branches[shared.body.applet.document.defaultBranch];
  const ownerRecord = await request(`/api/applets/${appletId}/action`, 'owner', 'POST', {
    event: 'items.create', revisionId: sharedRevisionId, invocationId: 'shared_owner_record_001',
    values: { name: 'Owner planned temple visit', status: 'Open', quantity: 1 },
  });
  assert.equal(ownerRecord.status, 200, JSON.stringify(ownerRecord.body));
  const contributorRecord = await request(`/api/applets/${appletId}/action`, 'contributor', 'POST', {
    event: 'items.create', revisionId: sharedRevisionId, invocationId: 'shared_contributor_record_001',
    values: { name: 'Contributor booked hotel', status: 'Open', quantity: 2 },
  });
  assert.equal(contributorRecord.status, 200, JSON.stringify(contributorRecord.body));
  const ownerData = await request(`/api/applets/${appletId}/data?revisionId=${encodeURIComponent(sharedRevisionId)}`, 'owner');
  const contributorData = await request(`/api/applets/${appletId}/data?revisionId=${encodeURIComponent(sharedRevisionId)}`, 'contributor');
  const sharedRecordNames = ['Owner planned temple visit', 'Contributor booked hotel'];
  assert.deepEqual(ownerData.body.viewModel.items.map(item => item.name).sort(), sharedRecordNames.sort());
  assert.deepEqual(contributorData.body.viewModel.items.map(item => item.name).sort(), sharedRecordNames.sort());
  const initialThread = (await request(`/api/applets/${appletId}/messages`, 'contributor')).body.messages;
  assert.deepEqual(initialThread.map(message => message.message_id), ['msg_imported001', 'msg_owner001']);
  assert.equal(initialThread[0].content, 'Imported planning note.');
  assert.equal((await request(`/api/applets/${appletId}/messages`, 'owner')).body.messages[0].author_name, 'contributor');
  const message = await request(`/api/applets/${appletId}/messages`, 'contributor', 'POST', { message_id: 'msg_member0001', content: 'Add a temple walk.' });
  assert.equal(message.status, 201, JSON.stringify(message.body));
  assert.equal(message.body.message.author_name, 'contributor');
  const ownerThread = (await request(`/api/applets/${appletId}/messages`, 'owner')).body.messages;
  assert.equal(ownerThread.at(-1).author_name, 'contributor');
  assert.equal(ownerThread.filter(item => item.message_id === 'msg_member0001').length, 1);
  assert.equal((await request(`/api/applets/${appletId}`, 'contributor', 'PUT', { state: shared.body.applet, expectedBaseRevisionId: shared.body.applet.document.branches[shared.body.applet.document.defaultBranch] })).status, 200);

  const concurrentBase = (await request(`/api/applets/${appletId}`, 'owner')).body.applet;
  const baseHead = concurrentBase.document.branches[concurrentBase.document.defaultBranch];
  function nextRevision(label) {
    const state = structuredClone(concurrentBase);
    const previous = state.document.revisions.find(revision => revision.id === baseHead);
    const revisionId = `rev_${label}`;
    state.document.revisions.push({ ...structuredClone(previous), id: revisionId, parentIds: [baseHead], createdAt: new Date().toISOString(), summary: label });
    state.document.branches[state.document.defaultBranch] = revisionId;
    state.summary = label;
    state.bindingsByRevision[revisionId] = structuredClone(state.bindingsByRevision[baseHead]);
    state.entitiesByRevision[revisionId] = structuredClone(state.entitiesByRevision[baseHead]);
    state.themesByRevision[revisionId] = state.themesByRevision[baseHead];
    return state;
  }
  const outcomes = await Promise.all([
    request(`/api/applets/${appletId}`, 'owner', 'PUT', { state: nextRevision('owner-edit'), expectedBaseRevisionId: baseHead }),
    request(`/api/applets/${appletId}`, 'contributor', 'PUT', { state: nextRevision('contributor-edit'), expectedBaseRevisionId: baseHead }),
  ]);
  assert.deepEqual(outcomes.map(result => result.status).sort(), [200, 409]);
  const winner = outcomes.find(result => result.status === 200);
  const conflict = outcomes.find(result => result.status === 409);
  assert.equal(conflict.body.code, 'APP_REVISION_CONFLICT');
  const winningHead = winner.body.applet.document.branches[winner.body.applet.document.defaultBranch];
  assert.equal(conflict.body.currentRevisionId, winningHead);
  const afterRace = (await request(`/api/applets/${appletId}`, 'owner')).body.applet;
  assert.equal(afterRace.summary, afterRace.document.revisions.find(revision => revision.id === winningHead).summary);

  const viewerInvite = await request(`/api/applets/${appletId}/invites`, 'owner', 'POST', { email: 'viewer@example.test', role: 'view' });
  const viewerToken = new URL(viewerInvite.body.invite.inviteLink, base).searchParams.get('invite');
  assert.equal((await request(`/api/collaboration/invites/${viewerToken}/accept`, 'viewer', 'POST', {})).status, 200);
  assert.equal((await request(`/api/applets/${appletId}`, 'viewer')).status, 200);
  assert.equal((await request(`/api/applets/${appletId}`, 'viewer', 'PUT', { state: shared.body.applet })).status, 403);
  assert.equal((await request(`/api/applets/${appletId}/messages`, 'viewer', 'POST', { message_id: 'msg_viewer001', content: 'Should be blocked.' })).status, 403);
  assert.equal((await request(`/api/applets/${appletId}/copy`, 'viewer', 'POST', {})).status, 403);

  const copy = await request(`/api/applets/${appletId}/copy`, 'contributor', 'POST', {});
  assert.equal(copy.status, 201);
  assert.match(copy.body.appletId, /^app_[A-Za-z0-9_-]{8,64}$/);
  const copied = await request(`/api/applets/${copy.body.appletId}`, 'contributor');
  assert.equal(copied.status, 200);
  assert.equal((await request(`/api/applets/${copy.body.appletId}/messages`, 'contributor')).body.messages.length, 0);
});
