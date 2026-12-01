import test from 'node:test';
import assert from 'node:assert/strict';
import { createProjectPrincipleCurator } from '../resources/project-principle-curator.js';

const scope = { actor_id: 'usr_test', tenant_id: 'ten_test' };
const valid = { statement: 'Keep app creation understandable for nontechnical people.', confidence: 0.96, basis: 'explicit_rule' };

test('LangGraph curator persists only the concise validated principle', async () => {
  const persisted = [];
  const contextGateway = {
    learnProjectPrinciple: async (receivedScope, candidate) => {
      persisted.push({ scope: receivedScope, candidate });
      return { episode_id: 'episode-1' };
    },
  };
  const curator = createProjectPrincipleCurator({
    contextGateway,
    classify: async input => {
      assert.equal(input.prompt, 'The agent should adapt to nontechnical people.');
      return [valid];
    },
  });

  const result = await curator.learn({ scope, prompt: 'The agent should adapt to nontechnical people.', apiKey: 'test-key', model: 'test/model' });
  assert.equal(persisted.length, 1);
  assert.deepEqual(persisted[0], { scope, candidate: valid });
  assert.deepEqual(result.learned.map(({ statement }) => statement), [valid.statement]);
  assert.equal(JSON.stringify(persisted).includes('adapt to nontechnical'), false);
});

test('curator skips personal, low-confidence, and unsupported statements', async () => {
  const persisted = [];
  const curator = createProjectPrincipleCurator({
    contextGateway: { learnProjectPrinciple: async (_scope, item) => { persisted.push(item); return { episode_id: 'episode-2' }; } },
    classify: async () => [
      valid,
      { statement: 'The user has knee pain and takes medication.', confidence: 0.99, basis: 'explicit_rule' },
      { statement: 'Maybe the user might like a different color.', confidence: 0.61, basis: 'repeated_pattern' },
      { statement: 'Keep this application approachable for all people.', confidence: 0.91, basis: 'guess' },
    ],
  });
  const result = await curator.learn({ scope, prompt: 'The agent should adapt to nontechnical people.', apiKey: 'test-key', model: 'test/model' });
  assert.equal(persisted.length, 1);
  assert.equal(result.learned.length, 1);
});

test('curator does not call the model for ordinary one-off requests', async () => {
  let classifyCalled = false;
  const curator = createProjectPrincipleCurator({
    contextGateway: { learnProjectPrinciple: async () => assert.fail('no candidate expected') },
    classify: async () => { classifyCalled = true; return []; },
  });
  const result = await curator.learn({ scope, prompt: 'Make an app to track the next two deliveries.', apiKey: 'test-key', model: 'test/model' });
  assert.deepEqual(result, { learned: [] });
  assert.equal(classifyCalled, false);
});

test('curator does not submit sensitive requests or history to its curation model', async () => {
  const curator = createProjectPrincipleCurator({
    contextGateway: { learnProjectPrinciple: async () => assert.fail('sensitive context must not be persisted') },
    fetchImpl: async () => assert.fail('sensitive text must not be sent to the curation model'),
  });
  const result = await curator.learn({
    scope,
    prompt: 'I have knee pain and the app should help me track it.',
    apiKey: 'test-key',
    model: 'test/model',
  });
  assert.deepEqual(result, { learned: [] });
});
