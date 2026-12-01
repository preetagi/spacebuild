import test from 'node:test';
import assert from 'node:assert/strict';
import { createNebulaAgent, createNebulaOpenRouterModelCall, resolveNebulaModel, NEBULA_DEFAULT_MODEL, NEBULA_SYSTEM_PROMPT } from '../agents/nebula-agent.js';

const alice = { issuer: 'https://auth.example.test', subject: 'alice' };
const bob = { issuer: 'https://auth.example.test', subject: 'bob' };
const env = { NEBULA_MODEL: 'nvidia/nemotron-3.5-super-vl' };
const decide = (calls = [], reply = 'Done.') => ({ reply, calls: calls.map(([name, args]) => ({ name, arguments: JSON.stringify(args) })) });

test('Nebula defaults to the selected Nemotron model and only accepts an explicit OpenRouter model override', () => {
  assert.equal(resolveNebulaModel({}), NEBULA_DEFAULT_MODEL);
  assert.equal(resolveNebulaModel({ NEBULA_MODEL: 'provider/custom-model' }), 'provider/custom-model');
  assert.throws(() => resolveNebulaModel({ NEBULA_MODEL: 'not-a-provider-slug' }), (error) => error.code === 'NEBULA_MODEL_INVALID');
  assert.match(NEBULA_SYSTEM_PROMPT, /Nemotron 3 Ultra/);
  assert.doesNotMatch(NEBULA_SYSTEM_PROMPT, /Flash model|Nemotron 3\.5 Super VL/i);
});

test('Nebula OpenRouter requests use low reasoning effort, exclude reasoning, and bound total output', async () => {
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    if (String(url).endsWith('/endpoints')) return Response.json({ data: { endpoints: [{ supported_parameters: ['response_format','structured_outputs','reasoning','reasoning_effort','max_tokens'] }] } });
    requests.push(JSON.parse(init.body));
    return Response.json({ id: 'synthetic', model: NEBULA_DEFAULT_MODEL, choices: [{ message: { content: JSON.stringify({ reply: 'Hello.', calls: [] }) }, finish_reason: 'stop' }] });
  };
  const call = createNebulaOpenRouterModelCall({ apiKey: 'sk-test-123456789', fetchImpl });
  await call({ model: NEBULA_DEFAULT_MODEL, messages: [{ role: 'user', content: 'Hello' }] });
  assert.equal(requests[0].model, NEBULA_DEFAULT_MODEL);
  assert.equal(requests[0].reasoning_effort, 'low');
  assert.deepEqual(requests[0].reasoning, { exclude: true });
  assert.equal(requests[0].max_tokens, 4096);
});

test('Nebula surfaces only accessible app metadata and uses the configured model', async () => {
  const modelCalls = [];
  const agent = createNebulaAgent({ env, modelCall: async (input) => {
    modelCalls.push(input);
    return modelCalls.length === 1
      ? decide([['search_apps', { query: 'renovation', limit: 10 }]], '')
      : decide([], 'I found your renovation tracker.');
  }, tools: {
    searchAccessibleApps: async ({ principal, userKey, metadataOnly }) => {
      assert.equal(principal, alice);
      assert.match(userKey, /^[a-f0-9]{64}$/);
      assert.equal(metadataOnly, true);
      return [{ id: 'app_1', name: 'Renovation Tracker', summary: 'Track quotes and costs', screenTitles: ['Overview'], entities: ['quotes'], rows: [{ amount: 9000 }], secret: 'should not leak' }];
    },
  } });
  const result = await agent.run({ principal: alice, message: 'Find my renovation app.' });
  assert.equal(result.model, env.NEBULA_MODEL);
  assert.equal(modelCalls[0].model, env.NEBULA_MODEL);
  assert.match(modelCalls[0].messages[0].content, /search_apps/);
  assert.equal(modelCalls[1].messages.at(-1).content.includes('should not leak'), false);
  assert.equal(modelCalls[1].messages.at(-1).content.includes('9000'), false);
  assert.equal(result.reply, 'I found your renovation tracker.');
});

test('Nebula refuses unauthenticated users and requires a host grant before reading records', async () => {
  let dataReads = 0;
  const agent = createNebulaAgent({ env, modelCall: async ({ messages }) => messages.some((item) => item.role === 'tool') ? decide([], 'I need your approval before reading records.') : decide([['read_app_data', { appId: 'app_1', entity: 'items', limit: 10 }]]), tools: {
    readAppData: async () => { dataReads++; throw Object.assign(new Error('Consent not found'), { code: 'CONSENT_REQUIRED' }); },
  } });
  await assert.rejects(agent.run({ message: 'Recover records' }), (error) => error.code === 'AUTH_REQUIRED');
  const result = await agent.run({ principal: alice, message: 'Read the items.' });
  assert.equal(dataReads, 0, 'without a host-provided grant, the data dependency is never called');
  assert.equal(result.toolResults[0].result.code, 'NEBULA_INVALID_TOOL_ARGUMENTS');
  const granted = await agent.run({ principal: alice, message: 'Read the items.', context: { dataReadConsentIds: { app_1: 'host-consent-token' } } });
  assert.equal(dataReads, 1);
  assert.deepEqual(granted.toolResults[0].result, { error: 'Tool action could not be completed.', code: 'CONSENT_REQUIRED' });
});

test('Nebula proposes app bridges first, then executes only with host confirmation', async () => {
  let executed = 0;
  let modelRound = 0;
  const source = { id: 'app_src', name: 'Source app', summary: 'Source', entities: ['items'] };
  const target = { id: 'app_dst', name: 'Target app', summary: 'Target', entities: ['entries'] };
  const agent = createNebulaAgent({ env, modelCall: async () => ++modelRound === 1
    ? decide([['propose_data_bridge', { sourceAppId: 'app_src', sourceEntity: 'items', targetAppId: 'app_dst', targetEntity: 'entries', fieldMap: [{ sourceField: 'title', targetField: 'name' }] }]])
    : decide([], 'I prepared a transfer proposal. Confirm it before I move data.'), tools: {
    loadAccessibleApp: async ({ appId }) => appId === source.id ? source : appId === target.id ? target : null,
    proposeDataBridge: async ({ sourceAppId, targetAppId }) => ({ id: 'proposal_1', sourceAppId, targetAppId, sampleRecord: { title: 'private' } }),
    consumeBridgeConfirmation: async ({ principal, userKey, confirmationId }) => {
      assert.equal(principal, alice);
      assert.equal(confirmationId, 'x'.repeat(32));
      return { userKey, sourceAppId: source.id, targetAppId: target.id };
    },
    executeConfirmedDataBridge: async () => { executed++; return { transferred: 2 }; },
  } });
  const result = await agent.run({ principal: alice, message: 'Connect the source to the target.' });
  assert.equal(result.toolResults[0].result.requiresUserConfirmation, true);
  assert.equal(JSON.stringify(result.toolResults[0].result).includes('private'), false);
  assert.equal(executed, 0, 'proposal does not read or write app records');
  let confirmedTurns = 0;
  const confirmed = createNebulaAgent({ env, modelCall: async () => ++confirmedTurns === 1 ? decide([['execute_confirmed_data_bridge', {}]]) : decide([], 'Transfer complete.'), tools: {
    loadAccessibleApp: async ({ appId }) => appId === source.id ? source : appId === target.id ? target : null,
    consumeBridgeConfirmation: async ({ userKey, confirmationId }) => ({ userKey, confirmationId, sourceAppId: source.id, targetAppId: target.id }),
    executeConfirmedDataBridge: async () => { executed++; return { transferred: 2 }; },
  } });
  await confirmed.run({ principal: alice, message: 'Confirm the transfer.', context: { confirmedBridgeId: 'x'.repeat(32) } });
  assert.equal(executed, 1, 'execution happens only after the injected host confirms the action');
});

test('Nebula scopes confirmation to the caller and delegates bounded tasks without connector secrets', async () => {
  let execution = 0;
  let delegation;
  const agent = createNebulaAgent({ env, modelCall: async ({ messages }) => messages.some((item) => item.role === 'tool')
    ? decide([['delegate_thinking_agent', { task: 'Inspect whether the transfer needs data migration.', reason: 'It spans two apps and needs deeper analysis.' }]])
    : decide([['execute_confirmed_data_bridge', {}]]),
  tools: {
    consumeBridgeConfirmation: async ({ userKey }) => ({ userKey: userKey === 'wrong' ? userKey : '0'.repeat(64), sourceAppId: 'app_src', targetAppId: 'app_dst' }),
    executeConfirmedDataBridge: async () => { execution++; },
    loadAccessibleApp: async ({ appId }) => ({ id: appId, name: appId }),
  },
  delegateThinkingAgent: async (request) => { delegation = request; return { delegated: true, taskId: 'agent-task-1' }; },
  });
  const result = await agent.run({ principal: bob, message: 'Analyze the transfer then make it.', context: { confirmedBridgeId: 'c'.repeat(32) } });
  assert.equal(execution, 0, 'confirmation from a different user cannot execute');
  assert.deepEqual(result.toolResults[0].result, { error: 'Tool action could not be completed.', code: 'NEBULA_CONFIRMATION_REQUIRED' });
  assert.equal(result.toolResults[1].result.delegated, true);
  assert.equal(delegation.principal, bob);
  assert.equal(Object.hasOwn(delegation, 'credentials'), false);
});

test('Nebula rejects malformed or unknown tools before calling host dependencies', async () => {
  let loaded = 0;
  const agent = createNebulaAgent({ env, modelCall: async () => ({ reply: '', calls: [{ name: 'delete_everything', arguments: '{}' }] }), tools: { loadAccessibleApp: async () => { loaded++; } } });
  await assert.rejects(agent.run({ principal: alice, message: 'Search apps' }), (error) => error.code === 'NEBULA_INVALID_TOOL_CALL');
  assert.equal(loaded, 0);
});
