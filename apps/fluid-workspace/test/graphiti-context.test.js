import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { contextScopeForPrincipal } from '../resources/context-gateway.js';
import { createWorkspaceServer } from '../server.js';

async function withServer(t, options, run) {
  const directory = await mkdtemp(join(tmpdir(), 'fluid-graphiti-context-'));
  const server = await createWorkspaceServer({ env: {}, databasePath: join(directory, 'workspace.sqlite'), graphHistoryRetentionDays: 0, ...options });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(async () => {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections?.();
    await closed;
    await rm(directory, { recursive: true, force: true });
  });
  const endpoint = `http://127.0.0.1:${server.address().port}/api/agent/propose`;
  const propose = async body => {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, value: await response.json() };
  };
  await run(propose);
}

test('project principles are automatically retrieved and curated with host-derived scope', async t => {
  const searches = [];
  const learningCalls = [];
  const contextGateway = {
    status: () => ({ configured: true, provider: 'graphiti', state: 'configured' }),
    health: async () => ({ configured: true, provider: 'graphiti', state: 'ready', ready: true }),
    search: async (scope, query, options) => {
      searches.push({ scope, query, options });
      return { results: [{ fact: 'Keep the main workflow focused.', episode_id: '3dd789f1-ef81-4758-9f51-79d90af3321d', valid_at: null, invalid_at: null }] };
    },
  };
  const projectPrincipleCurator = {
    learn: async input => {
      learningCalls.push(input);
      return { learned: [{ statement: 'The agent should learn durable preferences from natural corrections.', confidence: 0.94, basis: 'explicit_rule', episode_id: '4dd789f1-ef81-4758-9f51-79d90af3321d' }] };
    },
  };
  const env = { FLUID_OPENROUTER_API_KEY: 'test-openrouter-api-key', FLUID_AGENT_MODEL: 'test/model' };
  await withServer(t, { contextGateway, projectPrincipleCurator, env }, async propose => {
    const response = await propose({
      connector: 'mock', generationFormat: 'surface', prompt: 'The user should not need to learn how to prompt the agent.',
      recentUserMessages: ['Please keep the app simple.', 'It should learn from my corrections.'], tenant_id: 'ten_forged',
    });
    assert.equal(response.status, 200);
    assert.ok(response.value.proposal);
    assert.equal(response.value.memoryState, 'ready');
    assert.deepEqual(response.value.learnedPrinciples.map(item => item.statement), ['The agent should learn durable preferences from natural corrections.']);
  });

  assert.equal(searches.length, 1);
  assert.equal(searches[0].query, 'The user should not need to learn how to prompt the agent.');
  assert.deepEqual(searches[0].scope, contextScopeForPrincipal(null));
  assert.equal(searches[0].options.limit, 4);
  assert.equal(learningCalls.length, 1);
  assert.deepEqual(learningCalls[0].scope, contextScopeForPrincipal(null));
  assert.deepEqual(learningCalls[0].recentPrompts, ['Please keep the app simple.', 'It should learn from my corrections.']);
  assert.deepEqual(learningCalls[0].knownPrinciples, ['Keep the main workflow focused.']);
});

test('app generation continues when Graphiti is unavailable', async t => {
  let searchCalled = false;
  let curatorCalled = false;
  const contextGateway = {
    status: () => ({ configured: true, provider: 'graphiti', state: 'configured' }),
    health: async () => ({ configured: true, provider: 'graphiti', state: 'unavailable', ready: false }),
    search: async () => { searchCalled = true; throw new Error('should be skipped'); },
  };
  const projectPrincipleCurator = { learn: async () => { curatorCalled = true; return { learned: [] }; } };
  await withServer(t, { contextGateway, projectPrincipleCurator, env: { FLUID_OPENROUTER_API_KEY: 'test-openrouter-api-key', FLUID_AGENT_MODEL: 'test/model' } }, async propose => {
    const response = await propose({ connector: 'mock', generationFormat: 'surface', prompt: 'Make a simple weekly planning app.' });
    assert.equal(response.status, 200);
    assert.ok(response.value.proposal);
    assert.equal(response.value.memoryState, 'unavailable');
  });
  assert.equal(searchCalled, false);
  assert.equal(curatorCalled, false);
});

test('sensitive app requests skip memory search and curation while generation continues', async t => {
  let searchCalled = false;
  let curatorCalled = false;
  const contextGateway = {
    status: () => ({ configured: true, provider: 'graphiti', state: 'configured' }),
    health: async () => ({ configured: true, provider: 'graphiti', state: 'ready', ready: true }),
    search: async () => { searchCalled = true; return { results: [] }; },
  };
  const projectPrincipleCurator = { learn: async () => { curatorCalled = true; return { learned: [] }; } };
  await withServer(t, { contextGateway, projectPrincipleCurator, env: { FLUID_OPENROUTER_API_KEY: 'test-openrouter-api-key', FLUID_AGENT_MODEL: 'test/model' } }, async propose => {
    const response = await propose({ connector: 'mock', generationFormat: 'surface', prompt: 'Make a private medical symptom tracker.' });
    assert.equal(response.status, 200);
    assert.ok(response.value.proposal);
    assert.equal(response.value.memoryState, 'ready');
  });
  assert.equal(searchCalled, false);
  assert.equal(curatorCalled, false);
});

test('a curator provider failure does not repeat or block the app proposal', async t => {
  const contextGateway = {
    status: () => ({ configured: true, provider: 'graphiti', state: 'configured' }),
    health: async () => ({ configured: true, provider: 'graphiti', state: 'ready', ready: true }),
    search: async () => ({ results: [] }),
  };
  const projectPrincipleCurator = { learn: async () => { throw new Error('curator provider failed'); } };
  const env = { FLUID_OPENROUTER_API_KEY: 'test-openrouter-api-key', FLUID_AGENT_MODEL: 'test/model' };
  await withServer(t, { contextGateway, projectPrincipleCurator, env }, async propose => {
    const response = await propose({ connector: 'mock', generationFormat: 'surface', prompt: 'The app should keep the main task simple.' });
    assert.equal(response.status, 200);
    assert.ok(response.value.proposal);
  });
});

test('recent user context is bounded and malformed history is rejected', async t => {
  await withServer(t, {}, async propose => {
    const response = await propose({ connector: 'mock', generationFormat: 'surface', prompt: 'Make a weekly planning app.', recentUserMessages: Array(7).fill('too much') });
    assert.equal(response.status, 400);
    assert.match(response.value.error, /at most six user messages/);
  });
});
