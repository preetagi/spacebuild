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

const SEMANTIC_STOPWORDS = new Set([
  'a', 'an', 'the', 'my', 'me', 'our', 'your', 'for', 'and', 'or', 'of', 'with', 'to', 'in', 'on', 'at', 'is', 'are',
  'be', 'do', 'i', 'it', 'this', 'that', 'want', 'need', 'please', 'help', 'build', 'building', 'create', 'creating',
  'make', 'making', 'set', 'setting', 'up', 'spin', 'spinning', 'design', 'designing', 'start', 'new', 'separate',
  'another', 'brand', 'duplicate', 'second', 'copy', 'track', 'tracking', 'manage', 'managing', 'organize',
  'organizing', 'monitor', 'monitoring', 'plan', 'planning', 'space', 'workspace', 'app', 'tracker', 'planner',
  'dashboard', 'hub', 'board', 'crm', 'ledger', 'studio', 'manager', 'system', 'ops', 'list',
  'fld', 'ent', 'qry', 'act', 'crd', 'spc', 'doc', 'blk', 'vw', 'field', 'entity', 'record', 'item', 'val', 'col',
]);

const SEMANTIC_SYNONYM_GROUPS = [
  ['remodel', 'renovation', 'renovate', 'renovat', 'refurbish'],
  ['home', 'house', 'apartment', 'condo'],
  ['meal', 'food', 'grocery', 'recipe', 'menu', 'kitchen'],
  ['expense', 'budget', 'spend', 'spending', 'cost'],
  ['trip', 'travel', 'vacation', 'itinerary', 'flight'],
  ['client', 'customer', 'account'],
  ['invoice', 'bill', 'billing', 'retainer', 'payment'],
  ['workout', 'fitness', 'exercise', 'gym'],
  ['wedding', 'marriage', 'ceremony'],
];

function stemSemanticWord(raw) {
  let word = String(raw || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!word) return '';
  if (word.length > 4 && word.endsWith('ies')) {
    word = `${word.slice(0, -3)}y`;
  } else if (word.length > 4 && /(?:sh|ch|x|z|ss)es$/.test(word)) {
    word = word.slice(0, -2);
  } else if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) {
    word = word.slice(0, -1);
  } else if (word.length > 5 && word.endsWith('ing')) {
    word = word.slice(0, -3).replace(/(.)\1$/, '$1');
  } else if (word.length > 4 && word.endsWith('ed')) {
    word = word.slice(0, -2).replace(/(.)\1$/, '$1');
  }
  return word;
}

const SEMANTIC_SYNONYM_MAP = (() => {
  const map = new Map();
  for (const group of SEMANTIC_SYNONYM_GROUPS) {
    const stems = [...new Set(group.map(stemSemanticWord).filter(Boolean))];
    for (const term of stems) {
      const existing = map.get(term) || new Set();
      for (const sibling of stems) existing.add(sibling);
      map.set(term, existing);
    }
  }
  return map;
})();

function tokenizeSemanticTerms(text, { dropStopwords = true } = {}) {
  const cleaned = String(text || '')
    .replace(/\b(?:fld|ent|qry|act|crd|spc|doc|blk|vw)_/gi, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2');
  const rawParts = cleaned.toLowerCase().match(/[a-z0-9]+/g) || [];
  const out = [];
  for (const part of rawParts) {
    if (part.length < 2) continue;
    if (dropStopwords && SEMANTIC_STOPWORDS.has(part)) continue;
    const stemmed = stemSemanticWord(part);
    if (!stemmed || stemmed.length < 2) continue;
    if (dropStopwords && SEMANTIC_STOPWORDS.has(stemmed)) continue;
    out.push(stemmed);
  }
  return [...new Set(out)];
}

function expandSemanticSynonyms(term) {
  const expanded = new Set([term]);
  const group = SEMANTIC_SYNONYM_MAP.get(term);
  if (group) {
    for (const sibling of group) expanded.add(sibling);
  }
  return expanded;
}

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

  /**
   * Matches normalized/stemmed prompt terms and domain synonyms against indexed concepts
   * of Spaces the actor is authorized to access in the resolved tenant graph.
   */
  async function findSemanticSpaceMatches({ tenantId, actorId, prompt, existingSpaces = [] } = {}) {
    const promptTerms = tokenizeSemanticTerms(prompt, { dropStopwords: true });
    if (promptTerms.length === 0) return [];

    const requestedTenant = tenantFor(tenantId);
    const allowedSpaceIds = await allowedSpaces(requestedTenant, actorId);
    if (allowedSpaceIds.size === 0) return [];

    const tenant = await resolveTenant(requestedTenant, allowedSpaceIds.values().next().value);

    for (const spaceId of allowedSpaceIds) {
      const key = `${tenant}:${spaceId}`;
      const fallbackKey = `${requestedTenant}:${spaceId}`;
      const schedKey = scheduled.has(key)
        ? key
        : (tenant === requestedTenant && scheduled.has(fallbackKey) ? fallbackKey : null);
      if (schedKey) {
        clearTimeout(timers.get(schedKey));
        timers.delete(schedKey);
        const input = scheduled.get(schedKey);
        scheduled.delete(schedKey);
        if (pending.has(schedKey)) await pending.get(schedKey);
        await indexSpace(input);
      } else if (pending.has(key)) {
        await pending.get(key);
      }
    }

    if (typeof store.getSpaceDetail === 'function') {
      const knownElsewhere = new Set(
        [...indexed, ...scheduled.keys(), ...pending.keys()]
          .filter(k => !k.startsWith(`${tenant}:`))
          .map(k => k.slice(k.indexOf(':') + 1))
      );
      for (const c of graph.concepts.values()) {
        if (c.tenantId !== tenant) {
          for (const b of c.bindings || []) {
            if (b?.spaceId) knownElsewhere.add(b.spaceId);
          }
        }
      }
      await Promise.all(
        [...allowedSpaceIds]
          .filter(spaceId => !indexed.has(`${tenant}:${spaceId}`) && !knownElsewhere.has(spaceId))
          .map(spaceId => indexSpace({ tenantId: tenant, actorId, spaceId }).catch(() => null))
      );
    }

    const tenantGraph = await ontologyStore.getTenantGraph(tenant);
    const concepts = Array.isArray(tenantGraph?.concepts) ? tenantGraph.concepts : [];
    if (concepts.length === 0) return [];

    const spaceNameById = new Map();
    const listedSpaces = await Promise.resolve(store.listSpaces(actorFor(actorId))).catch(() => []);
    for (const sp of Array.isArray(listedSpaces) ? listedSpaces : []) {
      const sid = sp?.spaceId || sp?.id;
      const sname = String(sp?.name || sp?.title || '').trim();
      if (sid && sname) spaceNameById.set(sid, sname);
    }

    const explicitSpaceIds = new Set();
    for (const sp of Array.isArray(existingSpaces) ? existingSpaces : []) {
      const sid = sp?.spaceId || sp?.id;
      const sname = String(sp?.name || sp?.title || '').trim();
      if (sid) {
        explicitSpaceIds.add(sid);
        if (sname) spaceNameById.set(sid, sname);
      }
    }

    const candidateIds = explicitSpaceIds.size > 0
      ? [...allowedSpaceIds].filter(sid => explicitSpaceIds.has(sid))
      : [...allowedSpaceIds];
    if (candidateIds.length === 0) return [];

    const conceptsBySpace = new Map();
    for (const concept of concepts) {
      if (!concept || !Array.isArray(concept.bindings)) continue;
      for (const binding of concept.bindings) {
        const sid = binding?.spaceId;
        if (!sid || !allowedSpaceIds.has(sid)) continue;
        if (!conceptsBySpace.has(sid)) conceptsBySpace.set(sid, []);
        conceptsBySpace.get(sid).push(concept);
      }
    }

    const expandedPrompt = promptTerms.map(term => ({
      term,
      expanded: expandSemanticSynonyms(term),
    }));

    const matches = [];
    for (const spaceId of candidateIds) {
      const spaceConcepts = conceptsBySpace.get(spaceId);
      if (!spaceConcepts || spaceConcepts.length === 0) continue;

      const matchedConcepts = new Set();
      const promptBestWeight = new Map();

      for (const concept of spaceConcepts) {
        const conceptTexts = [
          concept.canonicalName,
          ...(Array.isArray(concept.synonyms) ? concept.synonyms : []),
        ].filter(Boolean);
        const directTerms = new Set(conceptTexts.flatMap(t => tokenizeSemanticTerms(t, { dropStopwords: false })));
        if (directTerms.size === 0) continue;

        const conceptExpanded = new Set();
        for (const dt of directTerms) {
          for (const sib of expandSemanticSynonyms(dt)) conceptExpanded.add(sib);
        }

        let conceptMatched = false;
        for (const { term, expanded } of expandedPrompt) {
          if (directTerms.has(term)) {
            conceptMatched = true;
            promptBestWeight.set(term, Math.max(promptBestWeight.get(term) || 0, 1));
          } else {
            let synonymHit = false;
            for (const ex of expanded) {
              if (conceptExpanded.has(ex)) {
                synonymHit = true;
                break;
              }
            }
            if (synonymHit) {
              conceptMatched = true;
              promptBestWeight.set(term, Math.max(promptBestWeight.get(term) || 0, 0.85));
            }
          }
        }

        if (conceptMatched && concept.canonicalName) {
          matchedConcepts.add(String(concept.canonicalName));
        }
      }

      if (promptBestWeight.size === 0) continue;

      let totalWeight = 0;
      for (const w of promptBestWeight.values()) totalWeight += w;
      const promptCoverage = totalWeight / promptTerms.length;
      const conceptBreadth = Math.min(1, matchedConcepts.size / 2);
      const score = Number(Math.min(1, promptCoverage * 0.85 + conceptBreadth * 0.15).toFixed(4));

      if (score >= 0.35) {
        matches.push({
          spaceId,
          spaceName: spaceNameById.get(spaceId) || spaceId,
          matchedConcepts: [...matchedConcepts],
          score,
        });
      }
    }

    matches.sort((a, b) =>
      b.score - a.score ||
      b.matchedConcepts.length - a.matchedConcepts.length ||
      a.spaceName.localeCompare(b.spaceName)
    );
    return matches.slice(0, 3);
  }

  const instance = {
    store: ontologyStore, engine, provider, discoverTurnContext, findSemanticSpaceMatches, importNvidiaAutoOntologyBatch,
    onSpaceCreatedOrUpdated(input) { schedule(input); },
    onRecordsMutated(input) { schedule(input, 30); },
    waitForIdle: async () => { await new Promise(resolve => setTimeout(resolve, 50)); await Promise.all([...pending.values()]); },
  };
  instances.set(store, instance);
  return instance;
}
