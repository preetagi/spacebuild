import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockProposal } from '../agent.js';
import { createWorkspaceServer } from '../server.js';

test('agent-generated app suggestions are validated, saved, and restored from the same app', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'mango-suggested-prompts-'));
  const server = await createWorkspaceServer({ env: {}, databasePath: join(directory, 'workspace.sqlite') });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
    await rm(directory, { recursive: true, force: true });
  });
  const request = async (path, method = 'GET', body) => {
    const response = await fetch(base + path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const appId = 'app_suggestions_001';
  const suggestions = [
    { label: 'Complete setup', prompt: 'Help complete the remaining setup.', description: 'Fill in missing project details.' },
    { label: 'Work out a budget', prompt: 'Help estimate a realistic budget.', description: 'Plan a budget before adding figures.' },
  ];
  const proposal = createMockProposal('Build a project tracker');
  proposal.document.id = appId;
  const created = await request('/api/apps', 'POST', { id: appId, proposal, messages: [], suggestedPrompts: suggestions });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.deepEqual(created.body.state.suggestedPrompts, suggestions);

  const reopened = await request(`/api/applets/${appId}`);
  assert.equal(reopened.status, 200);
  assert.deepEqual(reopened.body.applet.suggestedPrompts, suggestions, 'suggestions survive saving and reopening the same app instance');

  for (const [invalidId, malformed] of [
    ['app_suggestions_many', [...suggestions, suggestions[0], suggestions[1]]],
    ['app_suggestions_shape', [{ ...suggestions[0], script: '<img src=x>' }]],
    ['app_suggestions_empty', [{ ...suggestions[0], label: ' ' }]],
  ]) {
    const invalidProposal = createMockProposal('Build another project tracker');
    invalidProposal.document.id = invalidId;
    const invalid = await request('/api/apps', 'POST', { id: invalidId, proposal: invalidProposal, messages: [], suggestedPrompts: malformed });
    assert.equal(invalid.status, 400, JSON.stringify(invalid.body));
    assert.equal((await request(`/api/applets/${invalidId}`)).status, 404, 'rejected suggestion metadata cannot partially create an app');
  }
});
