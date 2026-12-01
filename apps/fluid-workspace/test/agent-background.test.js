import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkspaceServer } from '../server.js';

test('app generation acknowledges independently and task chat remains available during the build', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'fluid-agent-background-'));
  let releaseBuild;
  let buildStarted;
  const buildGate = new Promise((resolve) => { releaseBuild = resolve; });
  const buildStartedGate = new Promise((resolve) => { buildStarted = resolve; });
  const server = await createWorkspaceServer({
    env: { FLUID_OPENROUTER_API_KEY: 'synthetic-test-only', FLUID_AGENT_MODEL: 'test/synthetic' },
    databasePath: join(directory, 'workspace.sqlite'),
    agentFetchImpl: async (_url, init) => {
      if (_url.endsWith('/endpoints')) return Response.json({ data: { endpoints: [{ supported_parameters: ['response_format', 'structured_outputs'] }] } });
      const body = JSON.parse(init.body);
      if (body.max_tokens === 500) {
        return Response.json({ choices: [{ message: { content: 'Sure, I can keep discussing your app while it is being built.' } }] });
      }
      buildStarted();
      await buildGate;
      return new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    releaseBuild();
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections?.();
    await closed;
    await rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const started = await fetch(base + '/api/agent/build', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: 'Build a meal tracker.' }),
  });
  assert.equal(started.status, 202);
  const { buildId } = await started.json();
  await buildStartedGate;

  const chat = await fetch(base + '/api/agent/chat', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ appPrompt: 'Build a meal tracker.', messages: [], prompt: 'Can I also set my daily calorie target?' }),
  });
  assert.equal(chat.status, 200);
  assert.match((await chat.json()).reply, /keep discussing/);

  const snapshot = await fetch(base + `/api/agent/builds/${buildId}`);
  assert.equal(snapshot.status, 200);
  assert.equal((await snapshot.json()).status, 'building');
  releaseBuild();
  let finished;
  for (let attempt = 0; attempt < 40; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    const response = await fetch(base + `/api/agent/builds/${buildId}`);
    finished = await response.json();
    if (finished.status === 'paused') break;
  }
  assert.equal(finished.status, 'paused', 'the background run reached a durable checkpoint after the request returned');
});
