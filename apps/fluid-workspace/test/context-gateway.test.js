import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { contextScopeForPrincipal, createContextGateway } from '../resources/context-gateway.js';

const secret = 'context-hmac-secret-that-is-at-least-32-characters';
const token = 'private-graphiti-service-token-at-least-32-characters';
const env = {
  SPACE_MANGO_GRAPHITI_URL: 'http://127.0.0.1:8787',
  SPACE_MANGO_GRAPHITI_SERVICE_TOKEN: token,
  SPACE_MANGO_CONTEXT_HMAC_SECRET: secret,
};
const context = { actor_id: 'usr_user-a', tenant_id: 'ten_private-a' };
const expectedGroup = `sm_${createHmac('sha256', secret).update('space-mango-context:v1\0ten_private-a\0usr_user-a').digest('hex')}`;

test('Graphiti remains disabled until the host configuration is complete', async () => {
  const gateway = createContextGateway({ env: {}, fetchImpl: async () => assert.fail('disabled gateway must not call fetch') });
  assert.deepEqual(gateway.status(), { configured: false, provider: 'graphiti', state: 'disabled' });
  assert.deepEqual(await gateway.health(), { configured: false, provider: 'graphiti', state: 'disabled', ready: false });
  await assert.rejects(gateway.search(context, 'work'), error => error.code === 'CONTEXT_UNAVAILABLE' && error.status === 503);
});

test('Graphiti scope helper matches the ResourceStore actor and personal tenant derivation', () => {
  const scope = contextScopeForPrincipal({ issuer: 'https://identity.example', subject: 'person-42' });
  assert.match(scope.actor_id, /^usr_[a-f0-9]{24}$/);
  assert.match(scope.tenant_id, /^ten_[a-f0-9]{32}$/);
  assert.deepEqual(scope, contextScopeForPrincipal({ issuer: 'https://identity.example', subject: 'person-42' }));
  assert.notDeepEqual(scope, contextScopeForPrincipal({ issuer: 'https://identity.example', subject: 'person-43' }));
});

test('Graphiti gateway requires explicit consent before episode writes', async () => {
  const gateway = createContextGateway({ env, fetchImpl: async () => assert.fail('unconsented write must not call fetch') });
  await assert.rejects(gateway.remember(context, { content: 'keep this', consent: false }), error => error.code === 'CONSENT_REQUIRED' && error.status === 400);
});

test('Graphiti calls use only host-derived tenant scope and authenticated bounded operations', async () => {
  const calls = [];
  const gateway = createContextGateway({ env, fetchImpl: async (url, request) => {
    calls.push({ url, request, body: request.body ? JSON.parse(request.body) : undefined });
    if (url.endsWith('/search')) return { ok: true, status: 200, json: async () => ({ results: [{ fact: 'User prefers morning planning.', episode_id: '3dd789f1-ef81-4758-9f51-79d90af3321d', valid_at: null, invalid_at: null }] }) };
    if (url.endsWith('/episodes/list')) return { ok: true, status: 200, json: async () => ({ episodes: [{ episode_id: '3dd789f1-ef81-4758-9f51-79d90af3321d', content: 'A saved preference.', kind: 'user_context', created_at: null }] }) };
    if (url.endsWith('/episodes') && request.method === 'POST') return { ok: true, status: 201, json: async () => ({ episode_id: calls.at(-1).body.episode_id }) };
    if (request.method === 'DELETE') return { ok: true, status: 200, json: async () => ({ deleted: true }) };
    throw new Error('unexpected request');
  } });

  assert.deepEqual(gateway.status(), { configured: true, provider: 'graphiti', state: 'configured' });
  const found = await gateway.search(context, 'planning', { limit: 3 });
  assert.equal(found.results[0].fact, 'User prefers morning planning.');
  assert.equal(calls[0].body.group_id, expectedGroup);
  assert.equal(calls[0].body.limit, 3);
  assert.deepEqual(Object.keys(calls[0].body).sort(), ['group_id', 'limit', 'query']);
  assert.equal(calls[0].request.headers.authorization, `Bearer ${token}`);

  const listed = await gateway.list(context, { limit: 10 });
  assert.equal(listed.episodes[0].content, 'A saved preference.');
  assert.equal(listed.episodes[0].kind, 'user_context');
  assert.equal(calls[1].body.group_id, expectedGroup);
  assert.equal(calls[1].body.limit, 10);
  assert.equal(calls[1].body.kind, 'all');

  const saved = await gateway.remember(context, { content: 'I like a short morning review.', consent: true });
  assert.match(saved.episode_id, /^[0-9a-f-]{36}$/);
  assert.equal(calls[2].body.group_id, expectedGroup);
  assert.equal(calls[2].body.content, 'I like a short morning review.');
  const replayedSave = await gateway.remember(context, { content: '  I like a short morning review.  ', consent: true });
  assert.equal(replayedSave.episode_id, saved.episode_id);
  assert.equal(calls[2].body.kind, 'user_context');

  const learned = await gateway.learnProjectPrinciple(context, {
    statement: 'Keep app creation understandable for nontechnical people.', confidence: 0.95, basis: 'explicit_rule',
  });
  assert.match(learned.episode_id, /^[0-9a-f-]{36}$/);
  assert.equal(calls[4].body.kind, 'project_principle');
  assert.equal(calls[4].body.content, 'Keep app creation understandable for nontechnical people.');
  assert.equal(calls[4].body.group_id, expectedGroup);
  await assert.rejects(gateway.learnProjectPrinciple(context, {
    statement: 'The user has knee pain.', confidence: 0.99, basis: 'explicit_rule',
  }), error => error.code === 'INVALID_PRINCIPLE');

  const removed = await gateway.forget(context, saved.episode_id);
  assert.deepEqual(removed, { episode_id: saved.episode_id, deleted: true });
  assert.equal(calls[5].request.method, 'DELETE');
  assert.equal(calls[5].body.group_id, expectedGroup);
  assert.equal(calls.some(call => JSON.stringify(call.body).includes(context.actor_id)), false);
});

test('Graphiti gateway rejects unbounded and malformed requests', async () => {
  let called = false;
  const gateway = createContextGateway({ env, fetchImpl: async () => { called = true; throw new Error('unexpected'); } });
  await assert.rejects(gateway.search(context, 'query', { limit: 9 }), error => error.code === 'INVALID_ARGUMENT');
  await assert.rejects(gateway.search(context, 'x'.repeat(2001)), error => error.code === 'INVALID_ARGUMENT');
  await assert.rejects(gateway.forget(context, 'not-an-episode-id'), error => error.code === 'INVALID_ARGUMENT');
  assert.equal(called, false);
});
