import type { LiteOntologyStore, OntologyConcept, OntologyJoinPath, OntologyMetric, OntologyAction, ColumnProfile } from './contracts.js';

const id = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(16).padStart(8, '0'); };
const str = (v: unknown) => typeof v === 'string' ? v : String(v ?? '');
function profile(values: unknown[]): ColumnProfile {
  const present = values.filter(v => v != null), nums = present.map(Number).filter(Number.isFinite);
  return { distinctCount: new Set(present.map(str)).size, nullRate: values.length ? (values.length-present.length)/values.length : 0, sampleValues: [...new Set(present.map(str))].slice(0,10), ...(nums.length ? { numericRange: { min: Math.min(...nums), max: Math.max(...nums) } } : {}) };
}
export async function ingestSpaceProfile(input: { tenantId: string; spaceId: string; document: any; recordsByEntity?: Record<string, Record<string, unknown>[]>; singleOwnerAutoValidate?: boolean }, store?: LiteOntologyStore) {
  const status = input.singleOwnerAutoValidate === false ? 'draft' : 'validated', concepts: OntologyConcept[] = [], joinPaths: OntologyJoinPath[] = [], metrics: OntologyMetric[] = [], actions: OntologyAction[] = [];
  for (const entity of input.document?.entities ?? []) for (const field of entity.fields ?? []) {
    const values = (input.recordsByEntity?.[entity.id] ?? []).map(r => r[field.id]), p = profile(values);
    const concept: OntologyConcept = { conceptId: id(`${input.tenantId}:${input.spaceId}:${entity.id}:${field.id}`), tenantId: input.tenantId, canonicalName: field.label ?? field.name ?? field.id, synonyms: field.synonyms ?? [], bindings: [{ spaceId: input.spaceId, entityId: entity.id, fieldId: field.id, profile: p }], status, providerSource: 'lite_profiler' };
    concepts.push(concept);
    if (field.formula) metrics.push({ metricId: id(`${concept.conceptId}:${field.formula}`), tenantId: input.tenantId, spaceId: input.spaceId, canonicalName: concept.canonicalName, competingGroupKey: field.competingGroupKey ?? normName(concept.canonicalName), formula: String(field.formula), entityId: entity.id, definitionHash: id(String(field.formula)), status });
    if (field.relation) { const target = concepts.find(c => c.canonicalName.toLowerCase() === String(field.relation).toLowerCase()); if (target) joinPaths.push({ linkId: id(`${concept.conceptId}:${target.conceptId}`), tenantId: input.tenantId, fromConceptId: concept.conceptId, toConceptId: target.conceptId, relationName: String(field.relation), fromSpaceId: input.spaceId, fromEntityId: entity.id, fromFieldId: field.id, toSpaceId: input.spaceId, toEntityId: target.bindings[0].entityId, toFieldId: target.bindings[0].fieldId ?? '', confidence: 0.8, status }); }
  }
  for (const q of input.document?.queries ?? []) metrics.push({ metricId: id(`${input.spaceId}:${q.name}`), tenantId: input.tenantId, spaceId: input.spaceId, canonicalName: q.name, competingGroupKey: q.competingGroupKey ?? normName(q.name), formula: q.formula ?? q.sql ?? '', entityId: q.entityId ?? '', definitionHash: id(q.formula ?? q.sql ?? ''), status });
  for (const a of input.document?.actions ?? []) actions.push({ actionKey: a.actionKey ?? a.name, tenantId: input.tenantId, targetConceptName: a.targetConceptName ?? a.entityId ?? '', spaceId: input.spaceId, specActionId: a.specActionId ?? a.id, requiresConfirmation: Boolean(a.requiresConfirmation) });
  if (store) {
    const prior = await store.getTenantGraph(input.tenantId);
    for (const concept of concepts) for (const binding of concept.bindings) for (const other of prior.concepts) {
      const target = other.bindings.find(b => b.spaceId !== input.spaceId && (b.fieldId?.toLowerCase() === binding.fieldId?.toLowerCase() || other.canonicalName.toLowerCase() === concept.canonicalName.toLowerCase()));
      if (target) joinPaths.push({ linkId: id(`${concept.conceptId}:${other.conceptId}`), tenantId: input.tenantId, fromConceptId: concept.conceptId, toConceptId: other.conceptId, relationName: concept.canonicalName, fromSpaceId: input.spaceId, fromEntityId: binding.entityId, fromFieldId: binding.fieldId ?? '', toSpaceId: target.spaceId, toEntityId: target.entityId, toFieldId: target.fieldId ?? '', confidence: 0.75, status });
    }
  }
  if (store) { await store.upsertConcepts(concepts); await store.upsertJoinPaths(joinPaths); await store.upsertMetrics(metrics); await store.upsertActions(actions); }
  return { concepts, joinPaths, metrics, actions };
}
const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g,'_');

export function exportPortableOntologyYaml(graph: { concepts: OntologyConcept[]; joinPaths: OntologyJoinPath[]; metrics: OntologyMetric[]; actions: OntologyAction[] }): string {
  return JSON.stringify({ apiVersion: 'osi.space-mango/v1', kind: 'Ontology', ...graph }, null, 2);
}
export function importPortableOntologyYaml(yamlOrJsonText: string, tenantId: string) {
  let data: any;
  try { data = JSON.parse(yamlOrJsonText); } catch {
    // Accept the deterministic YAML subset emitted as simple key/value blocks.
    const parseScalar = (v: string) => v === 'true' ? true : v === 'false' ? false : v === 'null' ? null : v.replace(/^['"]|['"]$/g,'');
    const rows: any[] = []; let row: any;
    for (const line of yamlOrJsonText.split(/\r?\n/)) { const m = line.match(/^\s*-\s*([\w]+):\s*(.*)$/) ?? line.match(/^\s+([\w]+):\s*(.*)$/); if (!m) continue; if (line.trimStart().startsWith('- ')) { row = {}; rows.push(row); } if (row) row[m[1]] = parseScalar(m[2]); }
    data = { concepts: rows.filter(r=>r.conceptId), joinPaths: rows.filter(r=>r.linkId), metrics: rows.filter(r=>r.metricId), actions: rows.filter(r=>r.actionKey) };
  }
  const concepts = (data.concepts ?? []).map((x: any)=>({ ...x, tenantId })), joinPaths=(data.joinPaths??[]).map((x:any)=>({...x,tenantId})), metrics=(data.metrics??[]).map((x:any)=>({...x,tenantId})), actions=(data.actions??[]).map((x:any)=>({...x,tenantId}));
  return { concepts, joinPaths, metrics, actions };
}
