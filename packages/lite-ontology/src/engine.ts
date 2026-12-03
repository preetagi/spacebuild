import type {
  AnswerabilityResult, LiteOntologyStore, OntologyConcept,
  OntologyJoinPath, OntologyMetric,
} from './contracts.js';

const rank = { draft: 0, validated: 1, certified: 2 } as const;
const aliases: Record<string, string[]> = {
  client: ['customer', 'account'], customer: ['client', 'account'],
  meal: ['food', 'grocery'], food: ['meal', 'grocery'], grocery: ['food', 'meal'],
  expense: ['spend', 'cost', 'budget'], spend: ['expense', 'cost'],
  cost: ['expense', 'spend'], budget: ['expense', 'cost'],
  revenue: ['sales', 'income'], sales: ['revenue', 'income'],
};

function stem(word: string): string {
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

function words(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).map(stem);
}

function expanded(text: string): Set<string> {
  return new Set(words(text).flatMap(word => [word, ...(aliases[word] ?? [])]));
}

function matches(label: string, query: Set<string>): boolean {
  return [...expanded(label)].some(word => word.length > 2 && query.has(word));
}

function sameName(left: string, right: string): boolean {
  return words(left).join(' ') === words(right).join(' ');
}

function quantitativeQuestion(question: string): boolean {
  return /how much|total|average|sum|cost|price|budget|revenue|spend|expense|sales|income|count|amount/i
    .test(question);
}

export function createLiteOntologyEngine(store: LiteOntologyStore) {
  async function graph(tenantId: string, allowed: Set<string>) {
    const tenant = await store.getTenantGraph(tenantId);
    const concepts = tenant.concepts
      .filter(concept => concept.tenantId === tenantId && concept.bindings.some(binding => allowed.has(binding.spaceId)))
      .map(concept => ({
        ...concept,
        bindings: concept.bindings.filter(binding => allowed.has(binding.spaceId)),
      }));
    const ids = new Set(concepts.map(concept => concept.conceptId));
    return {
      concepts,
      metrics: tenant.metrics.filter(metric => metric.tenantId === tenantId && allowed.has(metric.spaceId)),
      actions: tenant.actions.filter(action => action.tenantId === tenantId && allowed.has(action.spaceId)),
      joinPaths: tenant.joinPaths.filter(path =>
        path.tenantId === tenantId && allowed.has(path.fromSpaceId) && allowed.has(path.toSpaceId) &&
        ids.has(path.fromConceptId) && ids.has(path.toConceptId)),
    };
  }

  async function resolveConcepts(
    queryTerms: string[], allowedSpaceIds: Set<string>, tenantId = '',
  ): Promise<OntologyConcept[]> {
    const visible = await graph(tenantId, allowedSpaceIds);
    const query = new Set(queryTerms.flatMap(term => [...expanded(term)]));
    return visible.concepts.filter(concept =>
      [concept.canonicalName, ...concept.synonyms].some(label => matches(label, query)));
  }

  async function findJoinPaths(
    conceptIds: string[], allowedSpaceIds: Set<string>, maxHops = 2, tenantId = '',
  ): Promise<OntologyJoinPath[]> {
    const visible = await graph(tenantId, allowedSpaceIds);
    const found = new Map<string, OntologyJoinPath>();
    const seedSet = new Set(conceptIds);
    const entityKeys = new Set(
      visible.concepts
        .filter(c => seedSet.has(c.conceptId))
        .flatMap(c => c.bindings.map(b => `${b.spaceId}:${b.entityId}`)),
    );
    let frontier = new Set([
      ...conceptIds,
      ...visible.concepts
        .filter(c => c.bindings.some(b => entityKeys.has(`${b.spaceId}:${b.entityId}`)))
        .map(c => c.conceptId),
    ]);
    const ordered = [...visible.joinPaths].sort((a, b) =>
      rank[b.status] - rank[a.status] || a.linkId.localeCompare(b.linkId));

    for (let depth = 0; depth < Math.min(2, maxHops); depth++) {
      const next = new Set<string>();
      for (const edge of ordered) {
        const from = frontier.has(edge.fromConceptId);
        const to = frontier.has(edge.toConceptId);
        if (!from && !to) continue;
        found.set(edge.linkId, edge);
        next.add(from ? edge.toConceptId : edge.fromConceptId);
      }
      frontier = next;
    }
    return [...found.values()];
  }

  async function certifyMetricChoice(
    tenantId: string, competingGroupKey: string, chosenMetricId: string,
  ): Promise<void> {
    await store.certifyMetric(tenantId, competingGroupKey, chosenMetricId);
  }

  async function checkAnswerable(input: {
    question: string;
    tenantId: string;
    allowedSpaceIds: Set<string>;
    requiredMetricTerms?: string[];
    requiredConceptTerms?: string[];
  }): Promise<AnswerabilityResult> {
    const visible = await graph(input.tenantId, input.allowedSpaceIds);
    const conceptQuery = new Set(
      [input.question, ...(input.requiredConceptTerms ?? [])].flatMap(term => [...expanded(term)]),
    );
    const metricQuery = new Set(
      [input.question, ...(input.requiredMetricTerms ?? [])].flatMap(term => [...expanded(term)]),
    );
    const concepts = visible.concepts.filter(concept =>
      [concept.canonicalName, ...concept.synonyms].some(label => matches(label, conceptQuery)));
    const matchedMetrics = visible.metrics.filter(metric =>
      matches(metric.canonicalName, metricQuery) ||
      matches(metric.competingGroupKey, metricQuery) ||
      (quantitativeQuestion(input.question) && matches(metric.entityId, metricQuery)));

    for (const key of new Set(matchedMetrics.map(metric => metric.competingGroupKey))) {
      const candidates = matchedMetrics.filter(metric => metric.competingGroupKey === key);
      const distinct = new Set(candidates.map(metric => metric.definitionHash));
      if (distinct.size > 1 && !candidates.some(metric => metric.status === 'certified')) {
        return {
          verdict: 'ambiguous_metric', competingGroupKey: key, candidates,
          userPrompt: `Which ${candidates[0].canonicalName} definition should I use?`,
        };
      }
    }

    const quantitative = quantitativeQuestion(input.question);
    if ((!concepts.length && !matchedMetrics.length) || (quantitative && !matchedMetrics.length)) {
      return {
        verdict: 'missing_data', matchedConcepts: concepts,
        missingTerms: quantitative ? ['a matching measure'] : words(input.question).filter(word => word.length > 3),
        suggestion: 'Add a matching measure or connect the relevant records, then try again.',
      };
    }

    const metrics: OntologyMetric[] = matchedMetrics.filter(metric => {
      const group = matchedMetrics.filter(candidate => candidate.competingGroupKey === metric.competingGroupKey);
      return !group.some(candidate => candidate.status === 'certified') || metric.status === 'certified';
    });
    const joinPaths = await findJoinPaths(
      concepts.map(concept => concept.conceptId), input.allowedSpaceIds, 2, input.tenantId,
    );
    const linkStr = joinPaths
      .map(p => `${p.fromSpaceId}.${p.fromFieldId}->${p.toSpaceId}.${p.toFieldId}(${p.relationName})`)
      .join(', ');
    const compactSubgraphPrompt = [
      `Concepts: ${concepts.map(concept => concept.canonicalName).join(', ')}`,
      `Measures: ${metrics.map(metric => `${metric.canonicalName}=${metric.formula}`).join('; ')}`,
      `Links: ${linkStr}`,
    ].join('. ').slice(0, 800);
    return { verdict: 'answerable', matchedConcepts: concepts, joinPaths, metrics, compactSubgraphPrompt };
  }

  async function resolveObjectAction(
    tenantId: string, conceptName: string, verb: string, allowedSpaceIds: Set<string>,
  ) {
    const visible = await graph(tenantId, allowedSpaceIds);
    return visible.actions.find(action =>
      sameName(action.targetConceptName, conceptName) && matches(action.actionKey, expanded(verb))) ?? null;
  }

  return { resolveConcepts, findJoinPaths, certifyMetricChoice, checkAnswerable, resolveObjectAction };
}
