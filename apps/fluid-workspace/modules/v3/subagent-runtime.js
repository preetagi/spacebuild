import crypto from 'node:crypto';
import { synthesizeSpaceDocument, synthesizeAppSpecDiff } from './builder.js';
import { getOrCreateAutoOntology } from '../ontology-runtime/auto-ontology.js';
import { runCodeModeReport } from './codemode.js';
import { synthesizeCustomWidget, validateCustomWidgetHtml } from './widget-synthesizer.js';
import { normalizeUserUuid, resolveSharedPool } from './ephemeral-store.js';
import { applyAppSpecDiff } from '../../../../dist/v3/index.js';

export function resolveTelemetryPool({ store = null, telemetryPool = null, env = process.env } = {}) {
  if (telemetryPool && typeof telemetryPool.query === 'function') {
    return telemetryPool;
  }
  if (store?.pool && typeof store.pool.query === 'function') {
    return store.pool;
  }
  const dbUrl = env?.FLUID_WORKSPACE_DATABASE_URL || env?.FLUID_RESOURCE_DATABASE_URL;
  return resolveSharedPool(env, dbUrl);
}

export function resolveTelemetryTenantAndUser(actor) {
  const actorId = typeof actor === 'string' ? actor : actor?.id;
  const userUuid = normalizeUserUuid(actorId);
  const tenantId =
    typeof actor === 'object' && actor?.tenantId
      ? actor.tenantId
      : userUuid
        ? `ten_${userUuid.replace(/-/g, '').slice(0, 16)}`
        : `ten_${actorId || 'anon'}`;
  return { userUuid, tenantId };
}

export async function recordAiUsageToPostgres(pool, actor, entry = {}) {
  if (!pool || typeof pool.query !== 'function') return false;
  const { userUuid, tenantId } = resolveTelemetryTenantAndUser(actor);
  if (!userUuid) return false;

  const tokensIn = Math.max(0, Math.trunc(Number(entry.tokensIn ?? entry.promptTokens ?? 0) || 0));
  const tokensOut = Math.max(0, Math.trunc(Number(entry.tokensOut ?? entry.completionTokens ?? 0) || 0));
  const ttftMs =
    entry.ttftMs !== undefined && entry.ttftMs !== null
      ? Math.max(0, Math.trunc(Number(entry.ttftMs) || 0))
      : null;
  const totalMs =
    entry.totalMs !== undefined && entry.totalMs !== null
      ? Math.max(0, Math.trunc(Number(entry.totalMs) || 0))
      : null;
  const modelUsed = String(entry.modelUsed || entry.model || 'unknown');
  const fallbackCount = Math.max(0, Math.trunc(Number(entry.fallbackCount || 0) || 0));
  const costMicrocents = Math.max(
    0,
    Math.trunc(Number(entry.costMicrocents ?? Math.ceil((tokensIn + tokensOut) * 0.05)) || 0)
  );

  try {
    await pool.query(
      `INSERT INTO public.tenants (id, kind, name, owner_user_id)
       VALUES ($1, 'personal', 'Personal Workspace', $2::uuid)
       ON CONFLICT (id) DO NOTHING`,
      [tenantId, userUuid]
    );
    await pool.query(
      `INSERT INTO public.ai_usage_ledger (
         tenant_id, space_id, user_id, purpose, model,
         prompt_tokens, completion_tokens, cost_microcents,
         ttft_ms, total_ms, tokens_in, tokens_out, model_used, fallback_count
       )
       VALUES ($1, $2, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        tenantId,
        entry.spaceId || null,
        userUuid,
        String(entry.purpose || 'nebula_turn'),
        modelUsed,
        tokensIn,
        tokensOut,
        costMicrocents,
        ttftMs,
        totalMs,
        tokensIn,
        tokensOut,
        modelUsed,
        fallbackCount,
      ]
    );
    return true;
  } catch {
    return false;
  }
}

export async function recordJobTelemetryToPostgres(
  pool,
  { jobId, startedAt = null, readyAt = null, repairCount = 0 } = {}
) {
  if (!pool || typeof pool.query !== 'function' || !jobId) return false;
  try {
    await pool.query(
      `UPDATE public.v3_subagent_jobs
       SET started_at = COALESCE($2::timestamptz, started_at),
           ready_at = COALESCE($3::timestamptz, ready_at),
           repair_count = $4
       WHERE id = $1`,
      [jobId, startedAt, readyAt, Math.max(0, Math.trunc(Number(repairCount) || 0))]
    );
    return true;
  } catch {
    return false;
  }
}

export async function recordSubAgentLlmUsage(pool, actor, { spaceId = null, purpose, meta, elapsedMs = 0 } = {}) {
  if (!meta) return false;
  const u = meta.usage || {};
  const tokensIn = meta.tokensIn ?? meta.promptTokens ?? u.promptTokens ?? u.prompt_tokens ?? u.inputTokens ?? 0;
  const tokensOut = meta.tokensOut ?? meta.completionTokens ?? u.completionTokens ?? u.completion_tokens ?? u.outputTokens ?? 0;
  return recordAiUsageToPostgres(pool, actor, {
    spaceId,
    purpose,
    modelUsed: meta.modelUsed || 'offline-fallback',
    fallbackCount: meta.fallbackCount || 0,
    tokensIn,
    tokensOut,
    ttftMs: meta.ttftMs ?? meta.latencyMs ?? elapsedMs,
    totalMs: meta.latencyMs ?? elapsedMs,
  });
}

const activeAbortControllers = new Map();

function scheduleBackgroundWork(promise) {
  if (typeof globalThis.waitUntil === 'function') {
    globalThis.waitUntil(promise);
    return;
  }
  void promise.catch((err) => {
    console.error('[SubAgentRuntime] Unhandled background job error:', err?.message || err);
  });
}

function collectPetriBlocksFromDoc(doc) {
  const collected = [];
  const visit = (blocks, cardId) => {
    if (!Array.isArray(blocks)) return;
    for (const blk of blocks) {
      if (!blk || typeof blk !== 'object' || !blk.id || !blk.type) continue;
      collected.push({
        blockId: blk.id,
        cardId: cardId || null,
        type: blk.type,
        skeletonProps: blk.props && typeof blk.props === 'object' ? { ...blk.props } : {},
        targetVersion: 1,
      });
      if (Array.isArray(blk.children) && blk.children.length > 0) {
        visit(blk.children, cardId);
      }
    }
  };
  for (const card of doc?.cards || []) {
    for (const view of card?.views || []) {
      visit(view?.blocks, card.id);
    }
  }
  return collected;
}

async function emitPetriLayoutInit({ petriStore, spaceId, tenantId, actorId, runId, doc }) {
  if (!petriStore || !spaceId || !doc) return [];
  try {
    const compiledBlocks = collectPetriBlocksFromDoc(doc);
    for (const b of compiledBlocks) {
      if (typeof petriStore.initBlockOrPinVersion === 'function') {
        await petriStore.initBlockOrPinVersion({
          spaceId,
          blockId: b.blockId,
          tenantId,
          cardId: b.cardId,
          type: b.type,
          propsJson: b.skeletonProps,
          targetVersion: b.targetVersion,
          provenanceJson: { runId, source: 'stage_a_layout_init' },
        });
      }
    }
    if (typeof petriStore.appendSpaceEvent === 'function') {
      await petriStore.appendSpaceEvent({
        spaceId,
        tenantId,
        runId,
        actorUserId: actorId,
        eventType: 'STATE_DELTA',
        payloadJson: {
          kind: 'state_delta',
          deltaType: 'layout_init',
          layoutInit: {
            runId,
            spaceId,
            tenantId,
            actorId,
            kind: 'layout_init',
            blocks: compiledBlocks,
          },
        },
      });
    }
    return compiledBlocks;
  } catch {
    return [];
  }
}

async function emitPetriStageBPatch({ petriStore, spaceId, tenantId, actorId, runId, doc, compiledBlocks }) {
  if (!petriStore || !spaceId || !Array.isArray(compiledBlocks) || compiledBlocks.length === 0) return;
  try {
    const seedMap = doc?.seedRecords && typeof doc.seedRecords === 'object' ? doc.seedRecords : {};
    for (const b of compiledBlocks) {
      const entityId = typeof b.skeletonProps?.entityId === 'string' ? b.skeletonProps.entityId : null;
      const seedRows = entityId && Array.isArray(seedMap[entityId]) ? seedMap[entityId] : null;
      if (!entityId && !seedRows) continue;
      const seedRecordCount = seedRows ? seedRows.length : 0;
      const nextProps = { ...b.skeletonProps, hydrated: true, seedRecordCount };
      const dataRef = { entityId, recordCount: seedRecordCount };
      let cas = { applied: false, block: null };
      if (typeof petriStore.applyBlockPatchCas === 'function') {
        cas = await petriStore.applyBlockPatchCas({
          spaceId,
          blockId: b.blockId,
          expectedVersion: 1,
          propsJson: nextProps,
          dataRefJson: dataRef,
          provenanceJson: { runId, source: 'stage_b_data_hydrate' },
        });
      }
      if (cas.applied && typeof petriStore.appendSpaceEvent === 'function') {
        await petriStore.appendSpaceEvent({
          spaceId,
          tenantId,
          runId,
          actorUserId: actorId,
          targetBlockId: b.blockId,
          eventType: 'STATE_DELTA',
          payloadJson: {
            kind: 'state_delta',
            deltaType: 'block_patch',
            block: cas.block,
            patch: {
              blockId: b.blockId,
              expectedVersion: 1,
              props: nextProps,
              dataRef,
            },
          },
        });
      }
    }
  } catch {
    // Non-fatal Petri notification failure
  }
}

export function abortRunningJob(taskId) {
  const controller = activeAbortControllers.get(taskId);
  if (controller) {
    controller.abort();
    activeAbortControllers.delete(taskId);
    return true;
  }
  return false;
}

async function syncBuildCardStatus(store, actor, { threadId, messageId, taskId, status, spaceId = null, cardId = null, title = null, summary = null } = {}) {
  if (!threadId || !messageId || !taskId) return;
  if (typeof store?.getThreadMessages !== 'function' || typeof store?.updateMessageBlocks !== 'function') return;
  try {
    const threadData = await store.getThreadMessages(actor, threadId);
    const msg = (threadData?.messages || []).find((m) => m.id === messageId);
    if (!msg) return;
    const blocks = Array.isArray(msg.blocks) ? msg.blocks : Array.isArray(msg.blocksJson) ? msg.blocksJson : [];
    let touched = false;
    const nextBlocks = blocks.map((block) => {
      if (block?.type === 'build_card' && block.taskId === taskId) {
        touched = true;
        return {
          ...block,
          status,
          ...(spaceId ? { spaceId } : {}),
          ...(cardId ? { cardId } : {}),
          ...(title ? { title } : {}),
          ...(summary ? { summary } : {}),
        };
      }
      return block;
    });
    if (touched) {
      await store.updateMessageBlocks(actor, threadId, messageId, { blocks: nextBlocks, incrementRevision: true });
    }
  } catch {
    // Non-fatal UI sync failure; polling/receipt endpoints still expose task state
  }
}

/**
 * Non-blocking Sub-Agent Job Dispatcher (<50ms handoff).
 * Stores immutable ContextSnapshot in Postgres v3_subagent_jobs, kicks off background execution
 * kept alive via @vercel/functions waitUntil(), and returns the running job handle immediately.
 */
export async function dispatchSubAgentJob(
  store,
  actor,
  {
    spaceId = null,
    kind = 'subagent_job',
    progressStage = 'planning',
    agentIcon = 'constellation',
    contextSnapshot = {},
    dependsOnTaskId = null,
    leaseDurationMs = 90000,
    payload = {},
    threadId = null,
    messageId = null,
    telemetryPool = null,
    env = process.env,
  } = {}
) {
  const pgPool = resolveTelemetryPool({ store, telemetryPool, env });
  const autoOntology = getOrCreateAutoOntology({ store, pool: store.pool || null, env });
  const ontologyIdentity = { tenantId: actor.tenantId || 'default', actorId: actor.id };
  const hintFor = async (question) => (await autoOntology.discoverTurnContext({
    ...ontologyIdentity, question: String(question || ''),
  }).catch(() => ({ canonicalBuilderHint: '' }))).canonicalBuilderHint;
  const resolvedThreadId = threadId || contextSnapshot?.threadId || payload?.threadId || null;
  const resolvedMessageId = messageId || contextSnapshot?.messageId || payload?.messageId || null;

  // Capture immutable snapshot to guarantee zero cross-space context bleed
  const frozenSnapshot = Object.freeze({
    actorId: actor.id,
    actorName: actor.name,
    originSpaceId: spaceId,
    threadId: resolvedThreadId,
    messageId: resolvedMessageId,
    dispatchedAt: new Date().toISOString(),
    ...contextSnapshot,
  });

  const icon = kind === 'codemode_subagent' ? 'spiral-galaxy' : 'constellation';
  const jobStartedAt = new Date().toISOString();

  const task = await store.createSubAgentJob(actor, {
    spaceId,
    kind,
    progressStage,
    agentIcon: agentIcon || icon,
    contextSnapshot: frozenSnapshot,
    dependsOnTaskId,
    leaseDurationMs,
    payload,
    threadId: resolvedThreadId,
    messageId: resolvedMessageId,
    startedAt: jobStartedAt,
    repairCount: 0,
  });

  await recordJobTelemetryToPostgres(pgPool, {
    jobId: task.id,
    startedAt: task?.startedAt || jobStartedAt,
    readyAt: null,
    repairCount: 0,
  });

  const abortController = new AbortController();
  activeAbortControllers.set(task.id, abortController);

  // Background execution (Vercel Fluid Compute waitUntil semantics)
  const backgroundWork = (async () => {
    const startedAt = task?.startedAt || jobStartedAt;
    const jobStartedMs = Date.now();
    let repairCount = Number(task?.repairCount || 0);
    try {
      // If chained behind another build, wait for parent task completion
      if (dependsOnTaskId) {
        let attempts = 0;
        while (attempts < 60) {
          if (abortController.signal.aborted) break;
          const parentTasks = spaceId
            ? await store.listSpaceTasks(actor, spaceId)
            : await store.listActiveJobs(actor);
          const parent = parentTasks.find((t) => t.id === dependsOnTaskId);
          if (!parent || parent.status === 'completed' || parent.status === 'failed' || parent.status === 'cancelled') {
            break;
          }
          await new Promise((r) => setTimeout(r, 50));
          attempts++;
        }
      }

      if (abortController.signal.aborted) {
        await store.updateSubAgentJob(actor, task.id, {
          status: 'cancelled',
          progressStage: 'cancelled',
          startedAt,
          readyAt: null,
          repairCount,
        });
        await recordJobTelemetryToPostgres(pgPool, { jobId: task.id, startedAt, readyAt: null, repairCount });
        await syncBuildCardStatus(store, actor, {
          threadId: resolvedThreadId,
          messageId: resolvedMessageId,
          taskId: task.id,
          status: 'cancelled',
        });
        return;
      }

      await store.updateSubAgentJob(actor, task.id, {
        progressStage: 'synthesizing',
        startedAt,
        repairCount,
      });
      await recordJobTelemetryToPostgres(pgPool, { jobId: task.id, startedAt, readyAt: null, repairCount });

      const memoryFacts = Array.isArray(payload?.memoryFacts)
        ? payload.memoryFacts
        : Array.isArray(frozenSnapshot?.memoryFacts)
          ? frozenSnapshot.memoryFacts
          : [];
      const petriStore = store?._petriContext?.petriStore || null;
      const { tenantId: actorTenantId, userId: actorUserId } = resolveTelemetryTenantAndUser(actor);

      if (kind === 'builder_subagent' || kind === 'subagent_job') {
        if (payload.action === 'diff' && spaceId) {
          // AppSpecDiff evolution
          const spaceDetail = await store.getSpaceDetail(actor, spaceId);
          const diffOps = await synthesizeAppSpecDiff({
            canonicalBuilderHint: await hintFor(payload.prompt),
            docV1: spaceDetail.document,
            prompt: payload.prompt,
            memoryFacts,
            env,
          });
          if (diffOps?._llmMeta?.repairCount) {
            repairCount += Number(diffOps._llmMeta.repairCount) || 0;
          }

          if (abortController.signal.aborted) {
            await store.updateSubAgentJob(actor, task.id, {
              status: 'cancelled',
              progressStage: 'cancelled',
              startedAt,
              readyAt: null,
              repairCount,
            });
            await recordJobTelemetryToPostgres(pgPool, { jobId: task.id, startedAt, readyAt: null, repairCount });
            await syncBuildCardStatus(store, actor, { threadId: resolvedThreadId, messageId: resolvedMessageId, taskId: task.id, status: 'cancelled' });
            return;
          }

          const evolvedDoc = applyAppSpecDiff(spaceDetail.document, diffOps);
          await store.saveDraft(actor, spaceId, evolvedDoc);

          const readyAt = new Date().toISOString();
          const summary = `Evolved Space "${evolvedDoc.name}" with ${diffOps.length} additive changes`;
          await store.updateSubAgentJob(actor, task.id, {
            status: 'completed',
            progressStage: 'ready',
            spaceId,
            startedAt,
            readyAt,
            repairCount,
            result: { spaceId, diffOps, document: evolvedDoc },
            receipt: {
              summary,
              spaceId,
              spaceName: evolvedDoc.name,
              diffCount: diffOps.length,
            },
          });
          await recordJobTelemetryToPostgres(pgPool, { jobId: task.id, startedAt, readyAt, repairCount });
          await recordSubAgentLlmUsage(pgPool, actor, {
            spaceId,
            purpose: 'builder_diff',
            meta: diffOps?._llmMeta,
            elapsedMs: Date.now() - jobStartedMs,
          });
          await syncBuildCardStatus(store, actor, {
            threadId: resolvedThreadId,
            messageId: resolvedMessageId,
            taskId: task.id,
            status: 'completed',
            spaceId,
            cardId: payload?.targetCardId || null,
            summary,
          });
        } else {
          // New Space Synthesis (Two-stage fast builder + live Petri layout_init / block_patch)
          let compiledPetriBlocks = [];
          let stageAPetriSpaceId = spaceId || null;

          const doc = await synthesizeSpaceDocument({
            canonicalBuilderHint: await hintFor(payload.prompt),
            prompt: payload.prompt,
            name: payload.name,
            icon: payload.icon,
            theme: payload.theme,
            memoryFacts,
            env,
            onStageA: async (stageADoc) => {
              if (!petriStore) return;
              stageAPetriSpaceId = stageADoc?.spaceId || stageAPetriSpaceId;
              if (stageAPetriSpaceId) {
                compiledPetriBlocks = await emitPetriLayoutInit({
                  petriStore,
                  spaceId: stageAPetriSpaceId,
                  tenantId: actorTenantId,
                  actorId: actorUserId,
                  runId: task.id,
                  doc: stageADoc,
                });
              }
            },
          });
          if (doc?._llmMeta?.repairCount) {
            repairCount += Number(doc._llmMeta.repairCount) || 0;
          }

          if (abortController.signal.aborted) {
            await store.updateSubAgentJob(actor, task.id, {
              status: 'cancelled',
              progressStage: 'cancelled',
              startedAt,
              readyAt: null,
              repairCount,
            });
            await recordJobTelemetryToPostgres(pgPool, { jobId: task.id, startedAt, readyAt: null, repairCount });
            await syncBuildCardStatus(store, actor, { threadId: resolvedThreadId, messageId: resolvedMessageId, taskId: task.id, status: 'cancelled' });
            return;
          }

          let createdSpace;
          if (spaceId && payload.targetExisting) {
            createdSpace = await store.saveDraft(actor, spaceId, doc);
          } else {
            createdSpace = await store.createSpace(actor, doc);
          }

          const resolvedSpaceId = createdSpace?.spaceId || createdSpace?.id || spaceId;
          autoOntology.onSpaceCreatedOrUpdated({ ...ontologyIdentity, spaceId: resolvedSpaceId,
            document: doc, recordsByEntity: doc.seedRecords });
          if (petriStore && resolvedSpaceId) {
            if (compiledPetriBlocks.length === 0 || stageAPetriSpaceId !== resolvedSpaceId) {
              compiledPetriBlocks = await emitPetriLayoutInit({
                petriStore,
                spaceId: resolvedSpaceId,
                tenantId: actorTenantId,
                actorId: actorUserId,
                runId: task.id,
                doc,
              });
            }
            await emitPetriStageBPatch({
              petriStore,
              spaceId: resolvedSpaceId,
              tenantId: actorTenantId,
              actorId: actorUserId,
              runId: task.id,
              doc,
              compiledBlocks: compiledPetriBlocks,
            });
          }
          const readyAt = new Date().toISOString();
          const summary = `Created Space "${doc.name}"`;

          await store.updateSubAgentJob(actor, task.id, {
            status: 'completed',
            progressStage: 'ready',
            spaceId: resolvedSpaceId,
            startedAt,
            readyAt,
            repairCount,
            result: { spaceId: resolvedSpaceId, document: doc },
            receipt: {
              summary,
              spaceId: resolvedSpaceId,
              spaceName: doc.name,
            },
          });
          await recordJobTelemetryToPostgres(pgPool, { jobId: task.id, startedAt, readyAt, repairCount });
          await recordSubAgentLlmUsage(pgPool, actor, {
            spaceId: resolvedSpaceId,
            purpose: 'builder_space',
            meta: doc?._llmMeta,
            elapsedMs: Date.now() - jobStartedMs,
          });
          await syncBuildCardStatus(store, actor, {
            threadId: resolvedThreadId,
            messageId: resolvedMessageId,
            taskId: task.id,
            status: 'completed',
            spaceId: resolvedSpaceId,
            title: doc.name,
            summary,
          });
        }
      } else if (kind === 'widget_subagent') {
        let targetSpaceId = spaceId;
        let spaceDetail = null;

        if (!targetSpaceId) {
          const seedDoc = await synthesizeSpaceDocument({
            canonicalBuilderHint: await hintFor(payload.widgetPrompt || payload.prompt),
            prompt: payload.widgetPrompt || payload.prompt || payload.title || 'Interactive Tool',
            name: payload.spaceName || payload.title || undefined,
            icon: payload.icon,
            theme: payload.theme,
          });
          if (seedDoc?._llmMeta?.repairCount) {
            repairCount += Number(seedDoc._llmMeta.repairCount) || 0;
          }
          if (abortController.signal.aborted) {
            await store.updateSubAgentJob(actor, task.id, {
              status: 'cancelled',
              progressStage: 'cancelled',
              startedAt,
              readyAt: null,
              repairCount,
            });
            await recordJobTelemetryToPostgres(pgPool, { jobId: task.id, startedAt, readyAt: null, repairCount });
            await syncBuildCardStatus(store, actor, { threadId: resolvedThreadId, messageId: resolvedMessageId, taskId: task.id, status: 'cancelled' });
            return;
          }
          const created = await store.createSpace(actor, seedDoc);
          targetSpaceId = created?.spaceId || created?.id;
          autoOntology.onSpaceCreatedOrUpdated({ ...ontologyIdentity, spaceId: targetSpaceId,
            document: seedDoc, recordsByEntity: seedDoc.seedRecords });
        }

        spaceDetail = await store.getSpaceDetail(actor, targetSpaceId, { includeDraft: true });

        const widget = await synthesizeCustomWidget({
          prompt: payload.widgetPrompt || payload.prompt || payload.title || 'Interactive tool',
          title: payload.title || undefined,
          entities: spaceDetail.document?.entities || {},
          boundEntityIds: Array.isArray(payload.boundEntityIds) ? payload.boundEntityIds : undefined,
          theme: spaceDetail.document?.theme || payload.theme || 'cream',
          capabilities: Array.isArray(payload.capabilities) && payload.capabilities.length > 0
            ? payload.capabilities
            : ['read', 'write'],
          signal: abortController.signal,
        });

        if (widget?._llmMeta?.repairCount) {
          repairCount += Number(widget._llmMeta.repairCount) || 0;
        }
        if (abortController.signal.aborted) {
          await store.updateSubAgentJob(actor, task.id, {
            status: 'cancelled',
            progressStage: 'cancelled',
            startedAt,
            readyAt: null,
            repairCount,
          });
          await recordJobTelemetryToPostgres(pgPool, { jobId: task.id, startedAt, readyAt: null, repairCount });
          await syncBuildCardStatus(store, actor, { threadId: resolvedThreadId, messageId: resolvedMessageId, taskId: task.id, status: 'cancelled' });
          return;
        }

        const validation = validateCustomWidgetHtml(widget.html);
        if (!validation.valid) {
          throw new Error(`Interactive Card markup validation failed: ${validation.errors.join('; ')}`);
        }

        const widgetBlock = {
          id: payload.blockId || `blk_${crypto.randomBytes(6).toString('hex')}`,
          schemaVersion: 1,
          type: 'custom-widget',
          props: {
            widgetId: widget.widgetId,
            title: widget.title,
            version: widget.version,
            html: widget.html,
            heightMode: widget.heightMode,
            minHeightPx: widget.minHeightPx,
            maxHeightPx: widget.maxHeightPx,
            boundEntityIds: widget.boundEntityIds,
            capabilities: widget.capabilities,
            ...(widget.previewSummary ? { previewSummary: widget.previewSummary } : {}),
          },
        };

        const diffOps = [];
        const existingCard = payload.cardId
          ? (spaceDetail.document?.cards || []).find((c) => c.id === payload.cardId)
          : null;

        let targetCardId;
        let targetViewId;

        if (!existingCard) {
          targetCardId =
            payload.cardId && /^crd_[a-zA-Z0-9_]+$/.test(String(payload.cardId))
              ? payload.cardId
              : `crd_${crypto.randomBytes(6).toString('hex')}`;
          targetViewId = payload.viewId || 'vw_widget';
          diffOps.push({
            op: 'add_card',
            card: {
              id: targetCardId,
              title: widget.title,
              subtitle: payload.subtitle || 'Interactive Card',
              icon: payload.icon || 'constellation',
              surface: 'elevated',
              minimizedTile: { statusText: 'Interactive', accentTone: 'tinted' },
              schemaVersion: 1,
              permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
              social: { reactionsEnabled: true, celebrateMilestones: false },
              defaultViewId: targetViewId,
              views: [
                {
                  id: targetViewId,
                  label: widget.title,
                  kind: 'custom',
                  ...(widget.boundEntityIds[0] ? { entityId: widget.boundEntityIds[0] } : {}),
                  blocks: [],
                },
              ],
            },
          });
        } else {
          targetCardId = existingCard.id;
          const requestedView = payload.viewId
            ? (existingCard.views || []).find((v) => v.id === payload.viewId)
            : null;
          if (requestedView) {
            targetViewId = requestedView.id;
          } else if (Array.isArray(existingCard.views) && existingCard.views.length > 0) {
            targetViewId = payload.viewId && !existingCard.views.some((v) => v.id === payload.viewId)
              ? payload.viewId
              : existingCard.views[0].id;
            if (targetViewId === payload.viewId && !existingCard.views.some((v) => v.id === targetViewId)) {
              diffOps.push({
                op: 'upsert_view',
                cardId: targetCardId,
                view: {
                  id: targetViewId,
                  label: widget.title,
                  kind: 'custom',
                  ...(widget.boundEntityIds[0] ? { entityId: widget.boundEntityIds[0] } : {}),
                  blocks: [],
                },
              });
            }
          } else {
            targetViewId = payload.viewId || 'vw_widget';
            diffOps.push({
              op: 'upsert_view',
              cardId: targetCardId,
              view: {
                id: targetViewId,
                label: widget.title,
                kind: 'custom',
                ...(widget.boundEntityIds[0] ? { entityId: widget.boundEntityIds[0] } : {}),
                blocks: [],
              },
            });
          }
        }

        diffOps.push({
          op: 'upsert_custom_widget',
          cardId: targetCardId,
          viewId: targetViewId,
          block: widgetBlock,
        });

        const nextDoc = applyAppSpecDiff(spaceDetail.document, diffOps);
        const summary = `Added interactive Card "${widget.title}" to ${nextDoc.name || 'your Space'}`;

        if (payload.draftOnly === true) {
          await store.saveDraft(actor, targetSpaceId, nextDoc);
        } else if (typeof store.updateSpaceDocumentDirect === 'function') {
          await store.updateSpaceDocumentDirect(actor, targetSpaceId, nextDoc, { summary });
        } else {
          await store.saveDraft(actor, targetSpaceId, nextDoc);
          await store.publishDraft(actor, targetSpaceId);
        }

        const widgetReadyAt = new Date().toISOString();
        await store.updateSubAgentJob(actor, task.id, {
          status: 'completed',
          progressStage: 'ready',
          spaceId: targetSpaceId,
          startedAt,
          readyAt: widgetReadyAt,
          repairCount,
          result: {
            spaceId: targetSpaceId,
            cardId: targetCardId,
            viewId: targetViewId,
            widget,
            document: nextDoc,
          },
          receipt: {
            summary,
            spaceId: targetSpaceId,
            spaceName: nextDoc.name,
            cardId: targetCardId,
            viewId: targetViewId,
            widgetId: widget.widgetId,
            title: widget.title,
          },
        });
        await recordJobTelemetryToPostgres(pgPool, { jobId: task.id, startedAt, readyAt: widgetReadyAt, repairCount });
        await recordSubAgentLlmUsage(pgPool, actor, {
          spaceId: targetSpaceId,
          purpose: 'widget_synthesizer',
          meta: widget?._llmMeta,
          elapsedMs: Date.now() - jobStartedMs,
        });
        await syncBuildCardStatus(store, actor, {
          threadId: resolvedThreadId,
          messageId: resolvedMessageId,
          taskId: task.id,
          status: 'completed',
          spaceId: targetSpaceId,
          cardId: targetCardId,
          title: widget.title,
          summary,
        });
      } else if (kind === 'codemode_subagent') {
        const spaceDetail = spaceId ? await store.getSpaceDetail(actor, spaceId) : { document: {}, recordsByEntity: {} };
        const report = await runCodeModeReport({
          prompt: payload.prompt,
          spaceId,
          document: spaceDetail.document,
          recordsByEntity: spaceDetail.recordsByEntity,
        });

        if (report?._llmMeta?.repairCount) {
          repairCount += Number(report._llmMeta.repairCount) || 0;
        }
        if (abortController.signal.aborted) {
          await store.updateSubAgentJob(actor, task.id, {
            status: 'cancelled',
            progressStage: 'cancelled',
            startedAt,
            readyAt: null,
            repairCount,
          });
          await recordJobTelemetryToPostgres(pgPool, { jobId: task.id, startedAt, readyAt: null, repairCount });
          await syncBuildCardStatus(store, actor, { threadId: resolvedThreadId, messageId: resolvedMessageId, taskId: task.id, status: 'cancelled' });
          return;
        }

        const approvalTasks = [];
        if (spaceId && Array.isArray(report.proposedWrites) && report.proposedWrites.length > 0 && typeof store.createApprovalProposal === 'function') {
          for (const writeProposal of report.proposedWrites) {
            const approvalTask = await store.createApprovalProposal(actor, spaceId, writeProposal);
            approvalTasks.push(approvalTask);
          }
        }

        const codemodeReadyAt = new Date().toISOString();
        await store.updateSubAgentJob(actor, task.id, {
          status: 'completed',
          progressStage: approvalTasks.length > 0 ? 'awaiting_approval' : 'ready',
          spaceId,
          startedAt,
          readyAt: codemodeReadyAt,
          repairCount,
          result: { ...report, approvalTasks },
          receipt: {
            summary: report.summary,
            openui: report.openui,
            metrics: report.metrics,
            chartData: report.chartData,
            approvalTaskIds: approvalTasks.map((t) => t.id),
          },
        });
        await recordJobTelemetryToPostgres(pgPool, { jobId: task.id, startedAt, readyAt: codemodeReadyAt, repairCount });
        await recordSubAgentLlmUsage(pgPool, actor, {
          spaceId,
          purpose: 'codemode_analyst',
          meta: report?._llmMeta,
          elapsedMs: Date.now() - jobStartedMs,
        });
        await syncBuildCardStatus(store, actor, {
          threadId: resolvedThreadId,
          messageId: resolvedMessageId,
          taskId: task.id,
          status: 'completed',
          spaceId,
          summary: report.summary,
        });
      }
    } catch (err) {
      const wasAborted = abortController.signal.aborted;
      try {
        await store.updateSubAgentJob(actor, task.id, {
          status: wasAborted ? 'cancelled' : 'failed',
          progressStage: wasAborted ? 'cancelled' : 'failed',
          startedAt,
          readyAt: null,
          repairCount,
          error: wasAborted ? 'Cancelled' : (err?.message || 'Background build failed'),
        });
        await recordJobTelemetryToPostgres(pgPool, { jobId: task.id, startedAt, readyAt: null, repairCount });
        await syncBuildCardStatus(store, actor, {
          threadId: resolvedThreadId,
          messageId: resolvedMessageId,
          taskId: task.id,
          status: wasAborted ? 'cancelled' : 'failed',
          summary: wasAborted ? 'Stopped by you.' : (err?.message || 'Could not finish that update.'),
        });
      } catch {
        // Ignore secondary failure while updating failed status
      }
    } finally {
      activeAbortControllers.delete(task.id);
    }
  })();

  scheduleBackgroundWork(backgroundWork);

  return task;
}
