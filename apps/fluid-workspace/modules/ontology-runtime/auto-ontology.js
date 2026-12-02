import { createHash } from 'node:crypto';
import { createLiteOntologyEngine } from '../../../../packages/lite-ontology/dist/index.js';
import {
  autoDraftSemanticEnrichment, importPortableOntologyYaml, ingestSpaceProfile,
  recordBehavioralJoinUsage,
} from '../../../../packages/lite-ontology/dist/index.js';
import { actorToUuid } from '../v3/store/shared.js';

const instances = new WeakMap();
const id = (value) => createHash('sha256').update(value).digest('hex').slice(0, 32);
const uuid = (value) => id(value).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
const actorFor = (actorId) => ({ id: actorId, name: actorId });
const tenantFor = (tenantId) => String(tenantId || 'default');

export function getOrCreateAutoOntology({ store, pool = null, env = process.env, llmDraftFn = null }) {
  if (!store || typeof store !== 'object') throw new Error('A Space store is required.');
  if (instances.has(store)) return instances.get(store);
  const db = pool || store.pool || null;
  const graph = { concepts: new Map(), joinPaths: new Map(), metrics: new Map(), actions: new Map() };
  const indexed = new Set();
  const pending = new Map();
  const timers = new Map();
  const scheduled = new Map();
  const loaded = new Set();
  const upsert = (kind, key, items) => items.forEach(item => graph[kind].set(item[key], item));
  const snapshot = (tenantId) => Object.fromEntries(Object.entries(graph).map(([kind, map]) =>
    [kind, [...map.values()].filter(item => item.tenantId === tenantId)]));
  const query = async (sql, args) => db?.query(sql, args);
  async function resolveTenant(tenantId, spaceId) {
    if (!db || tenantId !== 'default' || !spaceId) return tenantId;
    const result = await query('SELECT tenant_id FROM public.spaces WHERE id=$1', [spaceId]);
    return result.rows[0]?.tenant_id || tenantId;
  }

  async function hydrate(tenantId) {
    if (!db || loaded.has(tenantId)) return;
    const [assets, links, actions] = await Promise.all([
      query('SELECT definition_json FROM public.asset_catalog WHERE tenant_id = $1', [tenantId]),
      query('SELECT * FROM public.ontology_links WHERE tenant_id = $1', [tenantId]),
      query('SELECT * FROM public.ontology_actions WHERE tenant_id = $1', [tenantId]),
    ]);
    for (const row of assets.rows) {
      const item = row.definition_json;
      if (item?.conceptId) graph.concepts.set(item.conceptId, item);
      if (item?.metricId) graph.metrics.set(item.metricId, item);
    }
    for (const row of links.rows) {
      const from = [...graph.concepts.values()].find(c => c.tenantId === tenantId && c.bindings.some(b =>
        b.spaceId === row.from_space_id && b.entityId === row.from_entity_id && b.fieldId === row.from_field_id));
      const to = [...graph.concepts.values()].find(c => c.tenantId === tenantId && c.bindings.some(b =>
        b.spaceId === row.to_space_id && b.entityId === row.to_entity_id && b.fieldId === row.to_field_id));
      if (from && to) graph.joinPaths.set(row.link_id, {
        linkId: row.link_id, tenantId, fromConceptId: from.conceptId, toConceptId: to.conceptId,
        fromSpaceId: row.from_space_id, fromEntityId: row.from_entity_id, fromFieldId: row.from_field_id,
        toSpaceId: row.to_space_id, toEntityId: row.to_entity_id, toFieldId: row.to_field_id,
        relationName: row.relation_name, confidence: row.confidence, status: row.certification_status,
      });
    }
    for (const row of actions.rows) graph.actions.set(row.action_id, {
      tenantId, spaceId: row.space_id, actionKey: row.action_key,
      targetConceptName: row.target_concept, specActionId: row.spec_action_id,
      requiresConfirmation: row.requires_confirmation,
    });
    loaded.add(tenantId);
  }

  const ontologyStore = {
    async getTenantGraph(tenantId) { await hydrate(tenantId); return snapshot(tenantId); },
    async upsertConcepts(items) {
      upsert('concepts', 'conceptId', items);
      for (const item of items) await query(`INSERT INTO public.asset_catalog
        (asset_id,tenant_id,space_id,canonical_name,competing_group_key,definition_json,definition_hash,
         provider_source,certification_status,synonyms_json,profile_json)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10::jsonb,$11::jsonb)
        ON CONFLICT(asset_id) DO UPDATE SET canonical_name=EXCLUDED.canonical_name,
        definition_json=EXCLUDED.definition_json,certification_status=EXCLUDED.certification_status,
        synonyms_json=EXCLUDED.synonyms_json,profile_json=EXCLUDED.profile_json,updated_at=now()`,
      [uuid(`concept:${item.tenantId}:${item.conceptId}`),item.tenantId,item.bindings[0]?.spaceId,
       item.canonicalName,item.competingGroupKey || null,JSON.stringify(item),item.conceptId,
       item.providerSource === 'nvidia_auto_ontology' ? 'nvidia_auto_ontology' : 'catalog',
       item.status,JSON.stringify(item.synonyms),JSON.stringify(item.bindings[0]?.profile || null)]);
    },
    async upsertJoinPaths(items) {
      upsert('joinPaths', 'linkId', items);
      for (const item of items) await query(`INSERT INTO public.ontology_links
        (link_id,tenant_id,from_space_id,from_entity_id,from_field_id,to_space_id,to_entity_id,to_field_id,
         relation_name,confidence,certification_status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT(link_id) DO UPDATE SET relation_name=EXCLUDED.relation_name,
        confidence=EXCLUDED.confidence,certification_status=EXCLUDED.certification_status`,
      [item.linkId,item.tenantId,item.fromSpaceId,item.fromEntityId,item.fromFieldId,
       item.toSpaceId,item.toEntityId,item.toFieldId,item.relationName,item.confidence,item.status]);
    },
    async upsertMetrics(items) {
      upsert('metrics', 'metricId', items);
      for (const item of items) await query(`INSERT INTO public.asset_catalog
        (asset_id,tenant_id,space_id,canonical_name,competing_group_key,definition_json,definition_hash,
         provider_source,certification_status) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,'catalog',$8)
        ON CONFLICT(asset_id) DO UPDATE SET definition_json=EXCLUDED.definition_json,
        certification_status=EXCLUDED.certification_status,updated_at=now()`,
      [uuid(`metric:${item.tenantId}:${item.metricId}`),item.tenantId,item.spaceId,item.canonicalName,
       item.competingGroupKey,JSON.stringify(item),item.definitionHash,item.status]);
    },
    async upsertActions(items) {
      for (const item of items) graph.actions.set(id(`${item.tenantId}:${item.spaceId}:${item.specActionId}`), item);
      for (const item of items) await query(`INSERT INTO public.ontology_actions
        (action_id,tenant_id,space_id,target_concept,action_key,spec_action_id,requires_confirmation)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(action_id) DO UPDATE SET
        target_concept=EXCLUDED.target_concept,action_key=EXCLUDED.action_key,
        requires_confirmation=EXCLUDED.requires_confirmation`,
      [id(`${item.tenantId}:${item.spaceId}:${item.specActionId}`),item.tenantId,item.spaceId,
       item.targetConceptName,item.actionKey,item.specActionId,item.requiresConfirmation]);
    },
    async certifyMetric(tenantId, group, chosen) {
      const items = [...graph.metrics.values()].filter(m => m.tenantId === tenantId && m.competingGroupKey === group);
      if (!items.some(m => m.metricId === chosen)) throw new Error('Metric choice is unavailable.');
      await this.upsertMetrics(items.map(m => ({ ...m, status: m.metricId === chosen ? 'certified' : 'draft' })));
    },
  };
  const engine = createLiteOntologyEngine(ontologyStore);

  async function indexSpace({ tenantId, actorId, spaceId, document, recordsByEntity }) {
    const tenant = await resolveTenant(tenantFor(tenantId), spaceId);
    const key = `${tenant}:${spaceId}`;
    if (pending.has(key)) return pending.get(key);
    const job = (async () => {
      const detail = document ? { document, recordsByEntity } : await store.getSpaceDetail(actorFor(actorId), spaceId);
      await hydrate(tenant);
      for (const [linkId, path] of graph.joinPaths)
        if (path.tenantId === tenant && path.relationName === 'inferred_value_join' &&
          (path.fromSpaceId === spaceId || path.toSpaceId === spaceId)) graph.joinPaths.delete(linkId);
      await query(`DELETE FROM public.ontology_links WHERE tenant_id=$1 AND relation_name='inferred_value_join'
        AND (from_space_id=$2 OR to_space_id=$2)`, [tenant, spaceId]);
      const result = await ingestSpaceProfile({ tenantId: tenant, spaceId,
        document: detail.document || detail.space, recordsByEntity: detail.recordsByEntity }, ontologyStore);
      const enriched = await autoDraftSemanticEnrichment({ concepts: result.concepts,
        sampleRows: detail.recordsByEntity, llmDraftFn }).catch(async () =>
        autoDraftSemanticEnrichment({ concepts: result.concepts, sampleRows: detail.recordsByEntity }));
      await ontologyStore.upsertConcepts(enriched);
      indexed.add(key);
      return result;
    })().finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
  }

  function schedule(input, delay = 0) {
    const key = `${tenantFor(input.tenantId)}:${input.spaceId}`;
    if (timers.has(key)) clearTimeout(timers.get(key));
    scheduled.set(key, input);
    timers.set(key, setTimeout(() => {
      timers.delete(key);
      const latest = scheduled.get(key);
      scheduled.delete(key);
      void indexSpace(latest).catch(error => console.error('[auto-ontology] Profile failed:', error));
    }, delay));
  }

  async function allowedSpaces(tenantId, actorId) {
    const spaces = await store.listSpaces(actorFor(actorId));
    const ids = new Set((Array.isArray(spaces) ? spaces : []).map(space => space.spaceId || space.id));
    if (db && ids.size) {
      const grants = await query(`SELECT space_id FROM public.nebula_context_grants
        WHERE recipient_user_id=$1::uuid AND owner_share_enabled AND recipient_assistant_enabled
        AND revoked_at IS NULL AND space_id=ANY($2::text[])`, [actorToUuid(actorId),[...ids]]);
      // Membership is the authoritative read permission. Context grants may narrow it for shared assistant use.
      const granted = new Set(grants.rows.map(row => row.space_id));
      for (const space of spaces) if (space.role !== 'owner' && !granted.has(space.spaceId || space.id)) ids.delete(space.spaceId || space.id);
    }
    return ids;
  }

  async function discoverTurnContext({ tenantId, actorId, question }) {
    const allowedSpaceIds = await allowedSpaces(tenantFor(tenantId), actorId);
    const tenant = await resolveTenant(tenantFor(tenantId), allowedSpaceIds.values().next().value);
    for (const spaceId of allowedSpaceIds) {
      const key = scheduled.has(`${tenant}:${spaceId}`) ? `${tenant}:${spaceId}` : `${tenantFor(tenantId)}:${spaceId}`;
      if (!scheduled.has(key)) continue;
      clearTimeout(timers.get(key));
      timers.delete(key);
      const input = scheduled.get(key);
      scheduled.delete(key);
      if (pending.has(key)) await pending.get(key);
      await indexSpace(input);
    }
    await Promise.all([...allowedSpaceIds].filter(spaceId => !indexed.has(`${tenant}:${spaceId}`))
      .map(spaceId => indexSpace({ tenantId: tenant, actorId, spaceId })));
    const answerability = await engine.checkAnswerable({ tenantId: tenant, allowedSpaceIds, question });
    const concepts = await ontologyStore.getTenantGraph(tenant);
    const canonicalBuilderHint = concepts.concepts.filter(c => c.bindings.some(b => allowedSpaceIds.has(b.spaceId) && b.fieldId))
      .slice(0, 12).map(c => `${c.bindings[0].fieldId}: ${c.canonicalName}`).join('; ').slice(0, 600);
    if (answerability.verdict === 'answerable' && answerability.joinPaths.length)
      await recordBehavioralJoinUsage(ontologyStore, tenant, answerability.joinPaths.map(p => p.linkId));
    return { answerability,
      compactSubgraphPrompt: answerability.verdict === 'answerable' ? answerability.compactSubgraphPrompt :
        answerability.verdict === 'missing_data' ? `Missing data: ${answerability.suggestion}` : answerability.userPrompt,
      canonicalBuilderHint };
  }

  const provider = {
    async resolveContext({ envelope, utterance, selectedOptionId }) {
      let context = await discoverTurnContext({ tenantId: envelope.tenantId, actorId: envelope.actorId, question: utterance });
      const result = context.answerability;
      if (result.verdict === 'ambiguous_metric') {
        if (selectedOptionId && result.candidates.some(m => m.metricId === selectedOptionId)) {
          await engine.certifyMetricChoice(result.candidates[0].tenantId, result.competingGroupKey, selectedOptionId);
          context = await discoverTurnContext({ tenantId: envelope.tenantId, actorId: envelope.actorId, question: utterance });
        } else return { ...envelope, kind: 'interrupt_card', reason: 'competing_definitions',
          competingGroupKey: result.competingGroupKey,
          options: result.candidates.map(m => ({ optionId: m.metricId, label: m.canonicalName,
            description: m.formula })) };
      }
      return { ...envelope, kind: 'context_bundle', activeFilters: {},
        resolvedAssets: context.answerability.verdict === 'answerable' ? context.answerability.metrics.map(m => ({
          assetId: m.metricId, canonicalName: m.canonicalName, definitionHash: m.definitionHash,
          providerSource: 'catalog',
        })) : [],
        lineageEdges: [], rebacScope: { role: 'member', allowedCardIds: null } };
    },
  };

  async function importNvidiaAutoOntologyBatch({ tenantId, actorId, entitlement, text }) {
    const allowed = await allowedSpaces(tenantFor(tenantId), actorId);
    const actualTenant = await resolveTenant(tenantFor(tenantId), allowed.values().next().value);
    const tier = db ? (await query('SELECT plan_tier FROM public.tenant_entitlements WHERE tenant_id=$1',
      [actualTenant])).rows[0]?.plan_tier : entitlement;
    if (tier !== 'enterprise') throw Object.assign(new Error('Enterprise plan required.'), { status: 403 });
    const imported = importPortableOntologyYaml(text, actualTenant);
    const referenced = [
      ...imported.concepts.flatMap(c => c.bindings.map(b => b.spaceId)),
      ...imported.joinPaths.flatMap(p => [p.fromSpaceId, p.toSpaceId]),
      ...imported.metrics.map(m => m.spaceId), ...imported.actions.map(a => a.spaceId),
    ];
    if (referenced.some(spaceId => !allowed.has(spaceId)))
      throw Object.assign(new Error('Import references a Space you cannot access.'), { status: 403 });
    await ontologyStore.upsertConcepts(imported.concepts.map(c => ({ ...c, providerSource: 'nvidia_auto_ontology' })));
    await ontologyStore.upsertJoinPaths(imported.joinPaths);
    await ontologyStore.upsertMetrics(imported.metrics);
    await ontologyStore.upsertActions(imported.actions);
    return { imported: Object.fromEntries(Object.entries(imported).map(([key, items]) => [key, items.length])) };
  }

  const instance = {
    store: ontologyStore, engine, provider, discoverTurnContext, importNvidiaAutoOntologyBatch,
    onSpaceCreatedOrUpdated(input) { schedule(input); },
    onRecordsMutated(input) { schedule(input, 30); },
    waitForIdle: async () => { await new Promise(resolve => setTimeout(resolve, 50)); await Promise.all([...pending.values()]); },
  };
  instances.set(store, instance);
  return instance;
}
