import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { createV3Router } from '../modules/v3/router.js';
import { createV3SpaceStore } from '../modules/v3/store.js';
import { getOrCreateAutoOntology } from '../modules/ontology-runtime/auto-ontology.js';
import { autoDraftSemanticEnrichment } from '../../../packages/lite-ontology/dist/profiler.js';

function harness({ llmDraftFn = null } = {}) {
  const store = createV3SpaceStore({ seedSamples: false });
  const ontology = getOrCreateAutoOntology({ store, llmDraftFn });
  const route = createV3Router({ store, resolveActor: req => ({
    id: req.headers['x-space-mango-actor'] || 'owner',
    name: 'Tester', entitlement: req.headers['x-test-plan'] || 'free',
  }) });
  async function request(method, path, body = {}, actor = 'owner', plan = 'free') {
    const req = new PassThrough();
    req.method = method; req.url = path;
    req.headers = { 'x-space-mango-actor': actor, 'x-test-plan': plan };
    const res = new PassThrough();
    res.headersSent = false;
    res.writeHead = (status, headers) => { res.statusCode = status; res.headersSent = true; res.headers = headers; };
    const chunks = [];
    res.on('data', chunk => chunks.push(chunk));
    const done = new Promise(resolve => res.on('end', resolve));
    const handling = route(req, res, new URL(path, 'http://localhost'));
    req.end(JSON.stringify(body));
    await Promise.all([handling, done]);
    return { status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) };
  }
  return { store, ontology, request };
}

function doc(name, entityId, fields, queries = {}) {
  return { format: 'space-mango-document', version: '4.0', name,
    entities: { [entityId]: { label: entityId, fields: Object.fromEntries(fields.map(([id, type = 'string', extra = {}]) =>
      [id, { slug: id, label: id, type, ...extra }])) } }, queries,
    cards: [{ id: 'main', title: name, permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
      defaultViewId: 'v1', views: [{ id: 'v1', label: 'Main', blocks: [] }] }],
  };
}

test('zero-touch records induce a value-overlap bridge across unrelated field names', async () => {
  const h = harness();
  const first = await h.request('POST', '/api/v3/spaces', doc('Client Directory', 'clients', [['primary_email', 'email']]));
  const second = await h.request('POST', '/api/v3/spaces', doc('Retainer Ledger', 'retainers', [
    ['contact_addr', 'email'], ['retainer_amt', 'currency'],
  ]));
  assert.equal(first.status, 201); assert.equal(second.status, 201);
  const a = first.body.space.spaceId; const b = second.body.space.spaceId;
  for (const email of ['ops@aurora.design', 'billing@kestrel.ai', 'hello@vanta.io'])
    assert.equal((await h.request('POST', `/api/v3/spaces/${a}/entities/clients/records`, { values: { primary_email: email } })).status, 201);
  for (const email of ['ops@aurora.design', 'billing@kestrel.ai'])
    assert.equal((await h.request('POST', `/api/v3/spaces/${b}/entities/retainers/records`,
      { values: { contact_addr: email, retainer_amt: 100 } })).status, 201);
  const check = await h.request('POST', `/api/v3/spaces/${a}/semantic/check-answerable`,
    { question: 'Which clients primary email have retainer contact addr, and what is the retainer amount?' });
  assert.equal(check.status, 200);
  assert.equal(check.body.answerability.verdict, 'answerable');
  assert.ok(check.body.answerability.joinPaths.some(p => p.relationName === 'inferred_value_join' &&
    new Set([p.fromSpaceId, p.toSpaceId]).size === 2));
  const records = await h.request('GET', `/api/v3/spaces/${b}/entities/retainers/records`);
  const removed = records.body.records.find(record => record.values.contact_addr === 'billing@kestrel.ai');
  assert.equal((await h.request('DELETE', `/api/v3/spaces/${b}/entities/retainers/records/${removed.id}`)).status, 200);
  const afterDelete = await h.request('POST', `/api/v3/spaces/${a}/semantic/check-answerable`,
    { question: 'Which clients primary email have retainer contact addr, and what is the retainer amount?' });
  assert.equal(afterDelete.body.answerability.joinPaths.filter(p => p.relationName === 'inferred_value_join').length, 0);
});

test('cryptic fields gain deterministic and optional drafted names for future builds', async () => {
  const h = harness({ llmDraftFn: async ({ concepts }) => ({ concepts: concepts.filter(c => c.bindings[0]?.fieldId === 'cust_ref')
    .map(c => ({ conceptId: c.conceptId, canonicalName: 'Customer Reference', synonyms: ['client account'],
      competingGroupKey: 'customer' })) }) });
  const space = await h.request('POST', '/api/v3/spaces', doc('Connector Data', 'metrics', [
    ['cust_ref'], ['mrr_usd', 'currency'],
  ]));
  assert.equal(space.status, 201);
  const context = await h.ontology.discoverTurnContext({ tenantId: 'default', actorId: 'owner', question: 'customer monthly recurring revenue' });
  assert.match(context.canonicalBuilderHint, /Customer Reference/);
  const graph = await h.ontology.store.getTenantGraph('default');
  assert.ok(graph.concepts.find(c => c.bindings[0]?.fieldId === 'cust_ref').synonyms.includes('customer'));
  assert.ok(graph.concepts.find(c => c.bindings[0]?.fieldId === 'mrr_usd').synonyms.includes('monthly recurring revenue'));
  assert.equal(graph.concepts.find(c => c.bindings[0]?.fieldId === 'cust_ref').status, 'draft');
  const deterministic = await autoDraftSemanticEnrichment({ concepts: graph.concepts });
  assert.ok(deterministic.length > 0);
});

test('missing measure is explicit and current Space membership controls visibility', async () => {
  const h = harness();
  const created = await h.request('POST', '/api/v3/spaces', doc('Sales', 'sales', [['amount', 'currency']]));
  const spaceId = created.body.space.spaceId;
  const missing = await h.request('POST', `/api/v3/spaces/${spaceId}/semantic/check-answerable`,
    { question: 'How much carbon did we emit?' });
  assert.equal(missing.body.answerability.verdict, 'missing_data');
  assert.doesNotMatch(JSON.stringify(missing.body.answerability), /ontology/i);
  assert.equal((await h.request('POST', `/api/v3/spaces/${spaceId}/members`,
    { userId: 'outsider', role: 'viewer' })).status, 201);
  const visible = await h.ontology.discoverTurnContext({ tenantId: 'default', actorId: 'outsider', question: 'sales amount' });
  assert.match(visible.canonicalBuilderHint, /amount/i);
  assert.equal((await h.request('DELETE', `/api/v3/spaces/${spaceId}/members/outsider`)).status, 200);
  const outsider = await h.ontology.discoverTurnContext({ tenantId: 'default', actorId: 'outsider', question: 'sales amount' });
  assert.equal(outsider.answerability.verdict, 'missing_data');
  assert.equal(outsider.canonicalBuilderHint, '');
});

test('competing formulas interrupt until certified; OSI import requires enterprise entitlement', async () => {
  const h = harness();
  const one = await h.request('POST', '/api/v3/spaces', doc('Margin One', 'orders', [['revenue', 'currency']], {
    margin: { name: 'Net Margin', entityId: 'orders', formula: 'revenue - cost' },
  }));
  const two = await h.request('POST', '/api/v3/spaces', doc('Margin Two', 'orders', [['revenue', 'currency']], {
    margin: { name: 'Net Margin', entityId: 'orders', formula: '(revenue - cost) / revenue' },
  }));
  assert.equal(one.status, 201); assert.equal(two.status, 201);
  const query = { tenantId: 'default', actorId: 'owner', question: 'What is net margin?' };
  const context = await h.ontology.discoverTurnContext(query);
  assert.equal(context.answerability.verdict, 'ambiguous_metric');
  const chosen = context.answerability.candidates[0];
  const envelope = { tenantId: 'default', actorId: 'owner', spaceId: one.body.space.spaceId,
    runId: 'run-1', branchId: 'main', inputRevision: 0, traceId: 'trace-1' };
  const interrupted = await h.ontology.provider.resolveContext({ envelope, utterance: query.question });
  assert.equal(interrupted.kind, 'interrupt_card');
  await h.ontology.provider.resolveContext({ envelope, utterance: query.question, selectedOptionId: chosen.metricId });
  assert.equal((await h.ontology.discoverTurnContext(query)).answerability.verdict, 'answerable');
  const payload = { text: JSON.stringify({ concepts: [], joinPaths: [], metrics: [], actions: [] }), entitlement: 'enterprise' };
  assert.equal((await h.request('POST', '/api/v3/semantic/import-osi', payload)).status, 403);
  assert.equal((await h.request('POST', '/api/v3/semantic/import-osi', payload, 'owner', 'enterprise')).status, 200);
  const graph = await h.ontology.store.getTenantGraph('default');
  const foreign = { ...graph.concepts[0], conceptId: 'forged', bindings: [{ spaceId: 'foreign', entityId: 'x' }] };
  const forgedPayload = { text: JSON.stringify({ concepts: [foreign], joinPaths: [], metrics: [], actions: [] }) };
  assert.equal((await h.request('POST', '/api/v3/semantic/import-osi', forgedPayload, 'owner', 'enterprise')).status, 403);
});
