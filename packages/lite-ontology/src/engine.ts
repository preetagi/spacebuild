import type { LiteOntologyStore, OntologyConcept, OntologyJoinPath, OntologyMetric, OntologyAction, AnswerabilityResult } from './contracts.js';

const rank = { draft: 0, validated: 1, certified: 2 } as const;
const aliases: Record<string, string[]> = { client: ['customer', 'account'], customer: ['client', 'account'], spend: ['expense', 'cost'], expense: ['spend', 'cost'], revenue: ['sales', 'income'], sales: ['revenue', 'income'], cost: ['expense', 'spend'] };
const words = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];
const norm = (s: string) => words(s).join(' ');

export function createLiteOntologyEngine(store: LiteOntologyStore) {
  async function graph(tenantId: string, allowed: Set<string>) {
    const g = await store.getTenantGraph(tenantId);
    const concepts = g.concepts.filter(c => c.bindings.some(b => allowed.has(b.spaceId)));
    const ids = new Set(concepts.map(c => c.conceptId));
    return { concepts, metrics: g.metrics.filter(m => allowed.has(m.spaceId)), joinPaths: g.joinPaths.filter(j => allowed.has(j.fromSpaceId) && allowed.has(j.toSpaceId) && ids.has(j.fromConceptId) && ids.has(j.toConceptId)), actions: g.actions.filter(a => allowed.has(a.spaceId)) };
  }
  async function resolveConcepts(queryTerms: string[], allowedSpaceIds: Set<string>, tenantId = '') {
    const g = await graph(tenantId, allowedSpaceIds), q = queryTerms.flatMap(t => [norm(t), ...(aliases[norm(t)] ?? [])]);
    return g.concepts.filter(c => [c.canonicalName, ...c.synonyms].some(n => q.some(t => norm(n) === t || norm(n).split(' ').some(w => t === w))));
  }
  async function findJoinPaths(conceptIds: string[], allowedSpaceIds: Set<string>, maxHops = 2, tenantId = '') {
    const g = await graph(tenantId, allowedSpaceIds), starts = new Set(conceptIds), found = new Map<string, OntologyJoinPath>();
    let frontier = new Set(conceptIds);
    for (let depth = 0; depth < Math.min(2, maxHops); depth++) {
      const next = new Set<string>();
      for (const edge of g.joinPaths.filter(e => frontier.has(e.fromConceptId) || frontier.has(e.toConceptId)).sort((a,b) => rank[b.status]-rank[a.status] || a.linkId.localeCompare(b.linkId))) {
        found.set(edge.linkId, edge); const other = frontier.has(edge.fromConceptId) ? edge.toConceptId : edge.fromConceptId;
        if (!starts.has(other)) next.add(other);
      }
      frontier = next;
    }
    return [...found.values()];
  }
  async function certifyMetricChoice(tenantId: string, competingGroupKey: string, chosenMetricId: string) { await store.certifyMetric(tenantId, competingGroupKey, chosenMetricId); }
  async function checkAnswerable(input: { question: string; tenantId: string; allowedSpaceIds: Set<string>; requiredMetricTerms?: string[]; requiredConceptTerms?: string[] }): Promise<AnswerabilityResult> {
    const g = await graph(input.tenantId, input.allowedSpaceIds), tokens = words(input.question), terms = [...(input.requiredConceptTerms ?? []), ...tokens];
    const concepts = g.concepts.filter(c => [c.canonicalName, ...c.synonyms].some(n => { const nwords = words(n); return nwords.some(w => terms.includes(w) || terms.some(t => aliases[t]?.includes(w))); }));
    const metricTerms = [...(input.requiredMetricTerms ?? []), ...tokens];
    const metrics = g.metrics.filter(m => metricTerms.some(t => norm(m.canonicalName).includes(norm(t)) || norm(m.competingGroupKey).includes(norm(t))));
    for (const key of new Set(metrics.map(m => m.competingGroupKey))) { const candidates = metrics.filter(m => m.competingGroupKey === key); if (new Set(candidates.map(m => m.definitionHash)).size > 1 && !candidates.some(m => m.status === 'certified')) return { verdict: 'ambiguous_metric', competingGroupKey: key, candidates, userPrompt: `Which ${candidates[0].canonicalName} definition should I use?` }; }
    const quantitative = /how much|total|average|sum|cost|price|budget|revenue|spend|expense|sales|income|count|amount/i.test(input.question);
    if ((!concepts.length && !metrics.length) || (quantitative && concepts.length > 0 && !metrics.length)) return { verdict: 'missing_data', matchedConcepts: concepts, missingTerms: quantitative && concepts.length ? ['a matching measure'] : tokens.filter(t => t.length > 3), suggestion: 'Add a matching measure or connect the relevant records, then try again.' };
    const paths = await findJoinPaths(concepts.map(c => c.conceptId), input.allowedSpaceIds, 2, input.tenantId);
    const compact = `Concepts: ${concepts.map(c=>c.canonicalName).join(', ')}. Measures: ${metrics.map(m=>`${m.canonicalName}=${m.formula}`).join('; ')}. Links: ${paths.map(p=>p.relationName).join(', ')}.`.slice(0, 800);
    return { verdict: 'answerable', matchedConcepts: concepts, joinPaths: paths, metrics, compactSubgraphPrompt: compact };
  }
  async function resolveObjectAction(tenantId: string, conceptName: string, verb: string, allowedSpaceIds: Set<string>) { const g = await graph(tenantId, allowedSpaceIds); return g.actions.find(a => norm(a.targetConceptName) === norm(conceptName) && norm(a.actionKey).includes(norm(verb))) ?? null; }
  return { resolveConcepts, findJoinPaths, certifyMetricChoice, checkAnswerable, resolveObjectAction };
}
