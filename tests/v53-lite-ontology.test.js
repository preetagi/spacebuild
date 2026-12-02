import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { expandCompactBlueprint, validateSpaceDocumentV3 } from '../packages/space-spec/dist/index.js';
import { createLiteOntologyEngine } from '../packages/lite-ontology/dist/engine.js';
import {
  ingestSpaceProfile, exportPortableOntologyYaml, importPortableOntologyYaml,
} from '../packages/lite-ontology/dist/profiler.js';
import {
  OntologyConceptSchema, OntologyJoinPathSchema, OntologyMetricSchema, OntologyActionSchema,
} from '../packages/lite-ontology/dist/contracts.js';

function makeStore() {
  const graph = { concepts: [], joinPaths: [], metrics: [], actions: [] };
  return {
    graph,
    upsertConcepts(items) { graph.concepts.push(...items); },
    upsertJoinPaths(items) { graph.joinPaths.push(...items); },
    upsertMetrics(items) { graph.metrics.push(...items); },
    upsertActions(items) { graph.actions.push(...items); },
    certifyMetric(tenantId, group, chosen) {
      graph.metrics = graph.metrics.map(metric =>
        metric.tenantId === tenantId && metric.competingGroupKey === group && metric.metricId === chosen
          ? { ...metric, status: 'certified' } : metric);
    },
    getTenantGraph(tenantId) {
      return structuredClone({
        concepts: graph.concepts.filter(item => item.tenantId === tenantId),
        joinPaths: graph.joinPaths.filter(item => item.tenantId === tenantId),
        metrics: graph.metrics.filter(item => item.tenantId === tenantId),
        actions: graph.actions.filter(item => item.tenantId === tenantId),
      });
    },
  };
}

function document(name, entityId, fields, queries = {}) {
  const doc = expandCompactBlueprint({
    name,
    entities: { [entityId]: { label: entityId, fields } },
    queries,
    actions: { add_record: { kind: 'record.create', entityId, label: `Add ${entityId}` } },
    cards: [{ id: 'main', title: name, blocks: [
      ['table', { entityId, fieldIds: fields.map(field => field[0]) }],
    ] }],
  });
  assert.deepEqual(validateSpaceDocumentV3(doc), { valid: true, errors: [] });
  return doc;
}

test('ONT-01 profiles real SpaceDocumentV3 maps and protects revoked Spaces', async () => {
  const source = await readFile(new URL('../packages/lite-ontology/src/engine.ts', import.meta.url), 'utf8');
  const lines = source.trimEnd().split('\n');
  assert.ok(lines.length <= 200, `${lines.length} lines`);
  assert.ok(lines.every(line => line.length <= 130), 'engine lines must be readable');

  const mealDoc = document('Meal Planner', 'Meal', [
    ['grocery_category', 'string', true], ['planned_meals', 'string', true],
  ]);
  const budgetDoc = document('Household Budget', 'Expense', [
    ['category', 'string', true], ['amount', 'currency', true],
  ], {
    monthly_burn: { entityId: 'Expense', aggregate: 'sum', fieldId: 'amount', name: 'Monthly Burn' },
  });
  const store = makeStore();
  const meal = await ingestSpaceProfile({
    tenantId: 'family', spaceId: 'meal', document: mealDoc,
    recordsByEntity: { Meal: [{ id: 'm1', values: { grocery_category: 'produce', planned_meals: 'salad' } }] },
  }, store);
  const budget = await ingestSpaceProfile({
    tenantId: 'family', spaceId: 'budget', document: budgetDoc,
    recordsByEntity: { Expense: [{ id: 'e1', values: { category: 'produce', amount: 20 } }] },
  }, store);
  assert.ok(meal.concepts.some(item => item.canonicalName === 'Meal' && !item.bindings[0].fieldId));
  assert.equal(meal.concepts.find(item => item.bindings[0].fieldId === 'grocery_category')
    .bindings[0].profile.sampleValues[0], 'produce');
  assert.ok(budget.joinPaths.some(item => item.fromSpaceId === 'budget' && item.toSpaceId === 'meal'));
  const api = createLiteOntologyEngine(store);
  const allowed = new Set(['meal', 'budget']);
  const paths = await api.findJoinPaths(
    budget.concepts.map(item => item.conceptId), allowed, 2, 'family');
  assert.ok(paths.some(item => item.toSpaceId === 'meal'));
  const crossSpace = await api.checkAnswerable({
    question: 'How do our planned meals affect grocery expenses?',
    tenantId: 'family', allowedSpaceIds: allowed,
  });
  assert.equal(crossSpace.verdict, 'answerable');
  assert.ok(crossSpace.joinPaths.some(item => item.fromSpaceId !== item.toSpaceId));
  assert.ok(crossSpace.metrics.some(item => item.entityId === 'Expense'));
  const revoked = new Set(['meal']);
  assert.ok((await api.resolveConcepts(['expenses'], revoked, 'family'))
    .every(item => item.bindings.every(binding => binding.spaceId === 'meal')));
  assert.deepEqual(await api.findJoinPaths(budget.concepts.map(item => item.conceptId), revoked, 2, 'family'), []);
  assert.equal((await api.checkAnswerable({
    question: 'How do our planned meals affect grocery expenses?',
    tenantId: 'family', allowedSpaceIds: revoked,
  })).verdict, 'missing_data');
  assert.equal(await api.resolveObjectAction('family', 'Expense', 'Add', revoked), null);

  store.upsertMetrics([{ ...budget.metrics[0], metricId: 'alternate', formula: 'AVG(amount)',
    definitionHash: 'alternate', status: 'draft' }]);
  const question = { question: 'What is our monthly burn?', tenantId: 'family', allowedSpaceIds: allowed };
  const ambiguous = await api.checkAnswerable(question);
  assert.equal(ambiguous.verdict, 'ambiguous_metric');
  await api.certifyMetricChoice('family', budget.metrics[0].competingGroupKey, budget.metrics[0].metricId);
  const answered = await api.checkAnswerable(question);
  assert.equal(answered.verdict, 'answerable');
  assert.ok(answered.compactSubgraphPrompt.length <= 800);
  assert.equal(answered.metrics.length, 1);
  const missing = await api.checkAnswerable({
    question: 'How much carbon did our meals emit?', tenantId: 'family', allowedSpaceIds: allowed,
  });
  assert.equal(missing.verdict, 'missing_data');
  assert.doesNotMatch(missing.suggestion, /ontology/i);

  const yaml = exportPortableOntologyYaml(store.graph);
  assert.match(yaml, /^apiVersion: "osi\.space-mango\/v1"\nkind: "Ontology"\nconcepts:/);
  assert.match(yaml, /\n    bindings:\n/);
  assert.match(yaml, /\n    synonyms:/);
  const imported = importPortableOntologyYaml(yaml, 'new-tenant');
  assert.deepEqual(imported.concepts.map(item => ({ ...item, tenantId: 'family' })), store.graph.concepts);
  assert.equal(imported.joinPaths.length, store.graph.joinPaths.length);
  assert.equal(imported.metrics.length, store.graph.metrics.length);
  assert.equal(imported.actions.length, store.graph.actions.length);
  for (const item of imported.concepts) OntologyConceptSchema.parse(item);
  for (const item of imported.joinPaths) OntologyJoinPathSchema.parse(item);
  for (const item of imported.metrics) OntologyMetricSchema.parse(item);
  for (const item of imported.actions) OntologyActionSchema.parse(item);
  assert.deepEqual(importPortableOntologyYaml(JSON.stringify(store.graph), 'family'), store.graph);
});


test('ONT-01 accepts array definitions and relation object targets', async () => {
  const graph = await ingestSpaceProfile({
    tenantId: 't', spaceId: 's',
    document: { entities: [
      { id: 'Client', label: 'Client', fields: [{ id: 'email', label: 'Email' }] },
      { id: 'Invoice', label: 'Invoice', fields: [
        { id: 'client_email', label: 'Client Email', type: 'relation',
          relation: { targetEntityId: 'Client', displayFieldId: 'email' } },
      ] },
    ], queries: [], actions: [] },
    recordsByEntity: { Client: [{ email: 'a@example.com' }] },
  });
  const draft = await ingestSpaceProfile({
    tenantId: 't', spaceId: 'draft', singleOwnerAutoValidate: false,
    document: { entities: { Note: { label: 'Note', fields: { title: { label: 'Title' } } } },
      queries: {}, actions: {} },
  });
  assert.ok(draft.concepts.every(item => item.status === 'draft'));
  assert.ok(graph.concepts.every(item => item.status === 'validated'));
  assert.equal(graph.joinPaths.length, 1);
  assert.equal(graph.joinPaths[0].toEntityId, 'Client');
  assert.equal(graph.joinPaths[0].toFieldId, 'email');
});
