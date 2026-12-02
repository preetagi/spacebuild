import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createLiteOntologyEngine } from '../packages/lite-ontology/dist/engine.js';
import { ingestSpaceProfile, exportPortableOntologyYaml, importPortableOntologyYaml } from '../packages/lite-ontology/dist/profiler.js';

test('lite ontology stays compact, scoped, answerable and portable', async () => {
  const engineSource = await readFile(new URL('../packages/lite-ontology/src/engine.ts', import.meta.url), 'utf8');
  assert.ok(engineSource.trimEnd().split('\n').length <= 200);
  const graph = { concepts: [], joinPaths: [], metrics: [], actions: [] };
  const store = {
    upsertConcepts(xs) { graph.concepts.push(...xs); }, upsertJoinPaths(xs) { graph.joinPaths.push(...xs); }, upsertMetrics(xs) { graph.metrics.push(...xs); }, upsertActions(xs) { graph.actions.push(...xs); },
    certifyMetric(_tenant, group, chosen) { graph.metrics = graph.metrics.map(m => m.competingGroupKey === group ? { ...m, status: m.metricId === chosen ? 'certified' : m.status } : m); },
    getTenantGraph() { return structuredClone(graph); },
  };
  const meal = await ingestSpaceProfile({ tenantId: 't', spaceId: 'meal', document: { entities: [{ id: 'Meal', fields: [{ id: 'grocery', label: 'Grocery', synonyms: ['item'] }, { id: 'category', label: 'Category' }] }], queries: [] }, recordsByEntity: { Meal: [{ grocery: 'rice', category: 'grain' }, { grocery: 'tea', category: 'drink' }] } }, store);
  const budget = await ingestSpaceProfile({ tenantId: 't', spaceId: 'budget', document: { entities: [{ id: 'Budget', fields: [{ id: 'grocery', label: 'Grocery' }, { id: 'cost', label: 'Cost' }, { id: 'customer', label: 'Client', synonyms: ['customer'] }] }], queries: [{ name: 'Meal cost', formula: 'SUM(cost)', competingGroupKey: 'meal-cost', entityId: 'Budget' }] }, recordsByEntity: { Budget: [{ grocery: 'rice', cost: 10 }, { grocery: 'tea', cost: 4 }] } }, store);
  assert.ok(graph.joinPaths.some(e => e.fromSpaceId !== e.toSpaceId && e.fromFieldId === 'grocery' && e.toFieldId === 'grocery'));
  graph.metrics.push({ ...budget.metrics[0], metricId: 'alt', definitionHash: 'different', formula: 'AVG(cost)', status: 'draft' });
  const api = createLiteOntologyEngine(store), allowed = new Set(['meal', 'budget']);
  assert.ok((await api.resolveConcepts(['customer'], allowed, 't')).some(c => c.canonicalName === 'Client'));
  assert.equal((await api.findJoinPaths([meal.concepts[0].conceptId, budget.concepts[0].conceptId], new Set(['meal']), 2, 't')).length, 0);
  const ambiguous = await api.checkAnswerable({ question: 'meal cost total', tenantId: 't', allowedSpaceIds: allowed, requiredMetricTerms: ['meal cost'] });
  assert.equal(ambiguous.verdict, 'ambiguous_metric');
  await api.certifyMetricChoice('t', 'meal-cost', budget.metrics[0].metricId);
  assert.equal((await api.checkAnswerable({ question: 'meal cost total', tenantId: 't', allowedSpaceIds: allowed, requiredMetricTerms: ['meal cost'] })).verdict, 'answerable');
  const revoked = await api.checkAnswerable({ question: 'client total cost', tenantId: 't', allowedSpaceIds: new Set(['meal']) });
  assert.equal(revoked.verdict, 'missing_data');
  assert.ok(!revoked.suggestion.toLowerCase().includes('ontology'));
  const portable = exportPortableOntologyYaml(graph), imported = importPortableOntologyYaml(portable, 'new-tenant');
  assert.equal(imported.concepts.length, graph.concepts.length);
  assert.equal(imported.joinPaths.length, graph.joinPaths.length);
  assert.equal(imported.metrics[0].tenantId, 'new-tenant');
});
