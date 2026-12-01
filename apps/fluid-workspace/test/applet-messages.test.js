import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockProposal } from '../agent.js';
import { createWorkspaceServer } from '../server.js';

test('pinned app conversations append atomically, reject message ID reuse, and survive restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'fluid-applet-thread-'));
  const databasePath = join(directory, 'workspace.sqlite');
  let server;
  async function start() {
    const instance = await createWorkspaceServer({ env: {}, databasePath });
    await new Promise(resolve => instance.listen(0, '127.0.0.1', resolve));
    return instance;
  }
  async function stop(instance) {
    const closed = new Promise(resolve => instance.close(resolve));
    instance.closeAllConnections?.();
    await closed;
  }
  server = await start();
  let base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await stop(server);
    await rm(directory, { recursive: true, force: true });
  });
  async function request(path, { method = 'GET', body } = {}) {
    const response = await fetch(`${base}${path}`, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, value: await response.json() };
  }

  const sessionId = 'session_thread_test';
  const proposal = createMockProposal('Build a personal check-in tracker');
  proposal.theme = 'linen';
  proposal.appIcon = 'notes';
  proposal.document.id = sessionId;
  assert.equal((await request('/api/sessions', { method: 'POST', body: { id: sessionId, proposal } })).status, 201);
  const initial = [
    { message_id: 'msg_thread_user0001', role: 'user', content: 'I need a daily knee check-in.' },
    { message_id: 'msg_thread_asst0001', role: 'assistant', content: 'Your tracker is ready.' }
  ];
  const pinned = await request(`/api/sessions/${sessionId}/pin`, { method: 'POST', body: { messages: initial } });
  assert.equal(pinned.status, 201);
  assert.equal(pinned.value.applet.id, sessionId);
  const galleryEntry = (await request('/api/applets')).value.applets[0];
  assert.equal(galleryEntry.appIcon, 'notes');
  assert.equal(galleryEntry.theme, 'linen');
  const iconResponse = await fetch(`${base}/assets/app-icons/notes.svg`);
  assert.equal(iconResponse.status, 200);
  assert.match(await iconResponse.text(), /^<svg\b/);
  assert.deepEqual((await request(`/api/applets/${sessionId}/messages`)).value.messages.map(message => message.content), initial.map(message => message.content));

  const turn = [
    { message_id: 'msg_thread_user0002', role: 'user', content: 'Add an activity field.' },
    { message_id: 'msg_thread_asst0002', role: 'assistant', content: 'Added an activity field.' }
  ];
  const baseRevisionId = pinned.value.applet.document.branches[pinned.value.applet.document.defaultBranch];
  const update = await request(`/api/applets/${sessionId}`, { method: 'PUT', body: { state: pinned.value.applet, expectedBaseRevisionId: baseRevisionId, messages: turn } });
  assert.equal(update.status, 200);
  const retry = await request(`/api/applets/${sessionId}`, { method: 'PUT', body: { state: pinned.value.applet, expectedBaseRevisionId: baseRevisionId, messages: turn } });
  assert.equal(retry.status, 200);
  assert.equal((await request(`/api/applets/${sessionId}/messages`)).value.messages.length, 4, 'same message IDs retry idempotently');

  const changedState = { ...pinned.value.applet, name: 'must not commit' };
  const conflict = await request(`/api/applets/${sessionId}`, { method: 'PUT', body: { state: changedState, expectedBaseRevisionId: baseRevisionId, messages: [{ ...turn[0], content: 'Different content under the same ID.' }] } });
  assert.equal(conflict.status, 409);
  assert.notEqual((await request(`/api/applets/${sessionId}`)).value.applet.name, 'must not commit');
  const invalidRole = await request(`/api/applets/${sessionId}`, { method: 'PUT', body: { state: pinned.value.applet, expectedBaseRevisionId: baseRevisionId, messages: [{ message_id: 'msg_thread_spoof001', role: 'system', content: 'Spoofed.' }] } });
  assert.equal(invalidRole.status, 400);

  await stop(server);
  server = await start();
  base = `http://127.0.0.1:${server.address().port}`;
  const restored = await request(`/api/applets/${sessionId}/messages`);
  assert.equal(restored.status, 200);
  assert.deepEqual(restored.value.messages.map(message => message.message_id), initial.concat(turn).map(message => message.message_id));
  const deleted = await request(`/api/applets/${sessionId}`, { method: 'DELETE' });
  assert.deepEqual(deleted.value, { id: sessionId, deleted: true });
  assert.equal((await request(`/api/applets/${sessionId}/messages`)).status, 404, 'deleting an applet also deletes its conversation');
  assert.deepEqual((await request('/api/applets')).value.applets, []);
});
