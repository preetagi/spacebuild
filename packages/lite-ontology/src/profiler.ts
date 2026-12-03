import type {
  ColumnProfile, LiteOntologyStore, OntologyAction, OntologyConcept,
  OntologyJoinPath, OntologyMetric,
} from './contracts.js';
import {
  OntologyActionSchema, OntologyConceptSchema, OntologyJoinPathSchema,
  OntologyMetricSchema,
} from './contracts.js';

type Entry = Record<string, unknown>;
type Graph = {
  concepts: OntologyConcept[];
  joinPaths: OntologyJoinPath[];
  metrics: OntologyMetric[];
  actions: OntologyAction[];
};

function entries(value: unknown): Array<[string, Entry]> {
  if (Array.isArray(value)) {
    return value.filter(v => v && typeof v === 'object')
      .map((v, i) => [String(v.id ?? i), v as Entry]);
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).filter(([, v]) => v && typeof v === 'object') as Array<[string, Entry]>;
  }
  return [];
}

function hash(value: string): string {
  let result = 2166136261;
  for (const char of value) result = Math.imul(result ^ char.charCodeAt(0), 16777619);
  return (result >>> 0).toString(16).padStart(8, '0');
}

function name(value: unknown): string {
  return String(value ?? '');
}

function stem(value: string): string {
  const word = value.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

const STRUCTURAL_STOPWORDS = new Set([
  'fld', 'ent', 'qry', 'act', 'crd', 'spc', 'doc', 'blk', 'vw', 'field', 'entity', 'record', 'item', 'val', 'col',
]);

function terms(value: string): Set<string> {
  const aliases: Record<string, string[]> = {
    grocery: ['food', 'meal'], food: ['grocery', 'meal'], meal: ['food', 'grocery'],
    expense: ['cost', 'spend', 'budget'], cost: ['expense', 'spend'],
    client: ['customer'], customer: ['client'],
  };
  const stripped = value.replace(/\b(fld|ent|qry|act|crd|spc|doc|blk|vw)_/gi, '');
  const parts = stripped.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const normalized = parts.map(stem).filter(part => part.length > 2 && !STRUCTURAL_STOPWORDS.has(part));
  return new Set(normalized.flatMap(part => [part, ...(aliases[part] ?? [])]));
}

function related(left: string, right: string): boolean {
  const a = terms(left);
  const b = terms(right);
  return [...a].some(term => term.length > 2 && b.has(term));
}

function usefulValues(profile?: ColumnProfile): Set<string> {
  return new Set((profile?.sampleValues ?? []).flatMap(value => {
    const normalized = value.trim().toLowerCase();
    if (!normalized || normalized.length < 3 || /^(true|false|null|undefined|yes|no|0|1)$/.test(normalized)) return [];
    return [normalized];
  }));
}

function overlap(left?: ColumnProfile, right?: ColumnProfile): { count: number; jaccard: number } {
  const a = usefulValues(left);
  const b = usefulValues(right);
  if (a.size < 2 || b.size < 2) return { count: 0, jaccard: 0 };
  const count = [...a].filter(value => b.has(value)).length;
  return { count, jaccard: count / (a.size + b.size - count) };
}

const expansions: Record<string, string[]> = {
  cust: ['customer'], amt: ['amount', 'spend'], mrr: ['monthly recurring revenue'],
  arr: ['annual recurring revenue'], qty: ['quantity'], dt: ['date'], cat: ['category'],
  ref: ['reference'], usd: ['US dollars'],
};

function expandedFieldName(field: string): { human: string; words: string[] } {
  const clean = field.replace(/^fld_/i, '');
  const parts = clean.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const words = parts.flatMap(part => expansions[part] ?? [part]);
  return { human: words.join(' ').replace(/\b\w/g, char => char.toUpperCase()), words };
}

export async function autoDraftSemanticEnrichment(input: {
  concepts: OntologyConcept[];
  sampleRows?: Record<string, Entry[]>;
  llmDraftFn?: ((input: { concepts: OntologyConcept[]; sampleRows?: Record<string, Entry[]> }) => Promise<unknown>) | null;
}): Promise<OntologyConcept[]> {
  const deterministic = input.concepts.map(concept => {
    const field = concept.bindings[0]?.fieldId;
    if (!field) return concept;
    const { human, words: expanded } = expandedFieldName(field);
    return OntologyConceptSchema.parse({
      ...concept, canonicalName: concept.canonicalName === field ? human : concept.canonicalName,
      synonyms: [...new Set([...concept.synonyms, human, ...expanded])],
    });
  });
  if (!input.llmDraftFn) return deterministic;
  const draft = await input.llmDraftFn({ concepts: deterministic, sampleRows: input.sampleRows });
  const suggestions = Array.isArray(draft) ? draft : (draft && typeof draft === 'object' ? (draft as Entry).concepts : []);
  if (!Array.isArray(suggestions)) return deterministic;
  const byId = new Map(suggestions.filter(item => item && typeof item === 'object')
    .map(item => [String(item.conceptId), item as Entry]));
  return deterministic.map(concept => {
    const suggestion = byId.get(concept.conceptId);
    if (!suggestion) return concept;
    const parsed = OntologyConceptSchema.safeParse({
      ...concept,
      canonicalName: suggestion.canonicalName ?? concept.canonicalName,
      synonyms: [...new Set([...concept.synonyms, ...(Array.isArray(suggestion.synonyms) ? suggestion.synonyms : [])])],
      competingGroupKey: suggestion.competingGroupKey ?? concept.competingGroupKey,
      status: 'draft',
    });
    return parsed.success ? parsed.data : concept;
  });
}

export async function recordBehavioralJoinUsage(
  store: LiteOntologyStore, tenantId: string, linkIds: string[], boost = 0.1,
): Promise<void> {
  const graph = await store.getTenantGraph(tenantId);
  const used = new Set(linkIds);
  await store.upsertJoinPaths(graph.joinPaths.filter(path => used.has(path.linkId)).map(path => ({
    ...path, confidence: Math.min(1, path.confidence + Math.max(0, boost)),
    status: path.status === 'draft' ? 'validated' as const : path.status,
  })));
}

function profile(values: unknown[]): ColumnProfile {
  const present = values.filter(value => value !== null && value !== undefined);
  const numeric = present.filter(value => typeof value === 'number' && Number.isFinite(value)) as number[];
  return {
    distinctCount: new Set(present.map(name)).size,
    nullRate: values.length ? (values.length - present.length) / values.length : 0,
    sampleValues: [...new Set(present.map(name))].slice(0, 10),
    ...(numeric.length ? { numericRange: { min: Math.min(...numeric), max: Math.max(...numeric) } } : {}),
  };
}

function link(
  tenantId: string, from: OntologyConcept, to: OntologyConcept,
  fromFieldId: string, toFieldId: string, relationName: string, confidence: number,
): OntologyJoinPath {
  const a = from.bindings[0];
  const b = to.bindings[0];
  return {
    linkId: hash(`${tenantId}:${a.spaceId}:${a.entityId}:${fromFieldId}:${b.spaceId}:${b.entityId}:${toFieldId}`),
    tenantId, fromConceptId: from.conceptId, toConceptId: to.conceptId, relationName,
    fromSpaceId: a.spaceId, fromEntityId: a.entityId, fromFieldId,
    toSpaceId: b.spaceId, toEntityId: b.entityId, toFieldId,
    confidence, status: from.status === 'draft' || to.status === 'draft' ? 'draft' : 'validated',
  };
}

export async function ingestSpaceProfile(input: {
  tenantId: string;
  spaceId: string;
  document: Entry;
  recordsByEntity?: Record<string, Entry[]>;
  singleOwnerAutoValidate?: boolean;
}, store?: LiteOntologyStore): Promise<Graph> {
  const status = input.singleOwnerAutoValidate === false ? 'draft' : 'validated';
  const graph: Graph = { concepts: [], joinPaths: [], metrics: [], actions: [] };
  const fieldConcepts = new Map<string, OntologyConcept>();
  const entityConcepts = new Map<string, OntologyConcept>();
  const entityEntries = entries(input.document.entities);

  for (const [entityId, entity] of entityEntries) {
    const entityName = name(entity.label ?? entity.name ?? entityId);
    const entityConcept: OntologyConcept = {
      conceptId: hash(`${input.tenantId}:${input.spaceId}:${entityId}`),
      tenantId: input.tenantId, canonicalName: entityName,
      synonyms: [entityId, name(entity.slug)].filter(Boolean),
      bindings: [{ spaceId: input.spaceId, entityId }], status, providerSource: 'lite_profiler',
    };
    graph.concepts.push(entityConcept);
    entityConcepts.set(entityId, entityConcept);

    for (const [fieldId, field] of entries(entity.fields)) {
      const fieldName = name(field.label ?? field.name ?? fieldId);
      const rows = input.recordsByEntity?.[entityId] ?? [];
      const values = rows.map(row => {
        const envelope = row.values;
        return envelope && typeof envelope === 'object' && !Array.isArray(envelope)
          ? (envelope as Entry)[fieldId] : row[fieldId];
      });
      const concept: OntologyConcept = {
        conceptId: hash(`${input.tenantId}:${input.spaceId}:${entityId}:${fieldId}`),
        tenantId: input.tenantId, canonicalName: fieldName,
        synonyms: [...new Set([fieldId, name(field.slug), ...(Array.isArray(field.synonyms) ? field.synonyms.map(name) : [])])],
        bindings: [{ spaceId: input.spaceId, entityId, fieldId, profile: profile(values) }],
        status, providerSource: 'lite_profiler',
      };
      graph.concepts.push(concept);
      fieldConcepts.set(`${entityId}:${fieldId}`, concept);
      const formula = typeof field.formula === 'string' ? field.formula
        : ['number', 'currency', 'rating', 'progress'].includes(name(field.type)) ? fieldId : null;
      if (formula) {
        graph.metrics.push({
          metricId: hash(`${input.tenantId}:${input.spaceId}:${entityId}:${fieldId}:${formula}`),
          tenantId: input.tenantId, spaceId: input.spaceId,
          canonicalName: fieldName === fieldId ? expandedFieldName(fieldId).human : fieldName,
          competingGroupKey: name(field.competingGroupKey ?? fieldName).toLowerCase(),
          formula, entityId, definitionHash: hash(formula), status,
        });
      }
    }
  }

  for (const [entityId, entity] of entityEntries) {
    for (const [fieldId, field] of entries(entity.fields)) {
      const relation = field.relation;
      const targetId = typeof relation === 'string' ? relation
        : relation && typeof relation === 'object' ? name((relation as Entry).targetEntityId) : '';
      const target = entityConcepts.get(targetId || name(field.relationTargetEntityId));
      const from = fieldConcepts.get(`${entityId}:${fieldId}`);
      if (from && target) {
        const displayField = relation && typeof relation === 'object'
          ? name((relation as Entry).displayFieldId) : '';
        graph.joinPaths.push(link(input.tenantId, from, target, fieldId, displayField, from.canonicalName, 0.95));
      }
    }
  }

  for (const [queryId, query] of entries(input.document.queries)) {
    const formula = name(query.formula ?? query.sql ??
      `${name(query.aggregate ?? query.kind ?? 'list')}(${name(query.fieldId ?? '*')})`);
    const queryName = name(query.name ?? query.label ?? queryId);
    graph.metrics.unshift({
      metricId: hash(`${input.tenantId}:${input.spaceId}:${queryId}:${formula}`),
      tenantId: input.tenantId, spaceId: input.spaceId, canonicalName: queryName,
      competingGroupKey: name(query.competingGroupKey ?? queryName).toLowerCase(),
      formula, entityId: name(query.entityId), definitionHash: hash(formula), status,
    });
  }
  for (const [actionId, action] of entries(input.document.actions)) {
    graph.actions.push({
      actionKey: name(action.actionKey ?? action.label ?? actionId), tenantId: input.tenantId,
      targetConceptName: name(action.targetConceptName ?? entityConcepts.get(name(action.entityId))?.canonicalName),
      spaceId: input.spaceId, specActionId: name(action.specActionId ?? actionId),
      requiresConfirmation: Boolean(action.requiresConfirmation ?? action.requiresApproval),
    });
  }

  if (store) {
    const prior = await store.getTenantGraph(input.tenantId);
    for (const from of graph.concepts) {
      const a = from.bindings[0];
      if (!a.fieldId) continue;
      for (const to of prior.concepts) {
        if (to.tenantId !== input.tenantId || to.conceptId === from.conceptId) continue;
        const b = to.bindings.find(binding => binding.spaceId !== input.spaceId && binding.fieldId);
        if (!b?.fieldId) continue;
        if (related(a.fieldId, b.fieldId) || related(from.canonicalName, to.canonicalName)) {
          graph.joinPaths.push(link(input.tenantId, from, to, a.fieldId, b.fieldId, from.canonicalName, 0.75));
        } else {
          const match = overlap(a.profile, b.profile);
          if (match.count >= 2 && match.jaccard >= 0.4) {
            graph.joinPaths.push(link(input.tenantId, from, to, a.fieldId, b.fieldId,
              'inferred_value_join', Math.min(0.98, 0.5 + match.jaccard * 0.4 + match.count * 0.02)));
          }
        }
      }
    }
    await store.upsertConcepts(graph.concepts);
    await store.upsertJoinPaths(graph.joinPaths);
    await store.upsertMetrics(graph.metrics);
    await store.upsertActions(graph.actions);
  }
  return graph;
}

function yamlScalar(value: unknown): string {
  return JSON.stringify(value);
}

function writeYaml(value: unknown, indent = 0): string[] {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    if (!value.length) return [`${pad}[]`];
    return value.flatMap(item => {
      if (item && typeof item === 'object') {
        const nested = writeYaml(item, indent + 2);
        return [`${pad}-`, ...nested];
      }
      return [`${pad}- ${yamlScalar(item)}`];
    });
  }
  if (value && typeof value === 'object') {
    const pairs = Object.entries(value);
    if (!pairs.length) return [`${pad}{}`];
    return pairs.flatMap(([key, item]) => {
      if (item && typeof item === 'object') {
        const child = writeYaml(item, indent + 2);
        if (child.length === 1 && /^(\[\]|\{\})$/.test(child[0].trim())) {
          return [`${pad}${key}: ${child[0].trim()}`];
        }
        return [`${pad}${key}:`, ...child];
      }
      return [`${pad}${key}: ${yamlScalar(item)}`];
    });
  }
  return [`${pad}${yamlScalar(value)}`];
}

export function exportPortableOntologyYaml(graph: Graph): string {
  return `${writeYaml({ apiVersion: 'osi.space-mango/v1', kind: 'Ontology', ...graph }).join('\n')}\n`;
}

function parseYaml(text: string): unknown {
  const lines = text.split(/\r?\n/).filter(line => line.trim() && !line.trimStart().startsWith('#'));
  let position = 0;
  function parseBlock(indent: number): unknown {
    const array = lines[position]?.trimStart().startsWith('-');
    const result: unknown = array ? [] : {};
    while (position < lines.length) {
      const line = lines[position];
      const current = line.length - line.trimStart().length;
      if (current < indent) break;
      if (current !== indent) throw new Error(`Invalid YAML indentation at line ${position + 1}`);
      const content = line.trim();
      if (array) {
        if (!content.startsWith('-')) throw new Error('Expected YAML sequence item');
        const scalar = content.slice(1).trim();
        position++;
        (result as unknown[]).push(scalar ? JSON.parse(scalar) : parseBlock(indent + 2));
      } else {
        const match = content.match(/^([A-Za-z][A-Za-z0-9]*):(?:\s+(.*))?$/);
        if (!match) throw new Error(`Invalid YAML mapping at line ${position + 1}`);
        position++;
        (result as Entry)[match[1]] = match[2] === undefined ? parseBlock(indent + 2)
          : match[2] === '[]' ? [] : match[2] === '{}' ? {} : JSON.parse(match[2]);
      }
    }
    return result;
  }
  return parseBlock(0);
}

export function importPortableOntologyYaml(yamlOrJsonText: string, tenantId: string): Graph {
  const parsed: unknown = yamlOrJsonText.trimStart().startsWith('{')
    ? JSON.parse(yamlOrJsonText) : parseYaml(yamlOrJsonText);
  if (!parsed || typeof parsed !== 'object') throw new Error('Expected ontology object');
  const data = parsed as Entry;
  if (data.apiVersion !== undefined && data.apiVersion !== 'osi.space-mango/v1') {
    throw new Error('Unsupported ontology version');
  }
  if (data.kind !== undefined && data.kind !== 'Ontology') throw new Error('Expected Ontology kind');
  const list = (key: string): Entry[] => {
    if (!Array.isArray(data[key])) throw new Error(`Expected ${key} array`);
    return data[key] as Entry[];
  };
  return {
    concepts: list('concepts').map(item => OntologyConceptSchema.parse({ ...item, tenantId })),
    joinPaths: list('joinPaths').map(item => OntologyJoinPathSchema.parse({ ...item, tenantId })),
    metrics: list('metrics').map(item => OntologyMetricSchema.parse({ ...item, tenantId })),
    actions: list('actions').map(item => OntologyActionSchema.parse({ ...item, tenantId })),
  };
}
