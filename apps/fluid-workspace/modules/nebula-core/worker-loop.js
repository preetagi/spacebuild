import { applyAppSpecDiff, validateSpaceDocumentV3 } from '@space-mango/spec';
import { synthesizeAppSpecDiff, synthesizeSpaceDocument } from '../v3/builder.js';
import { getOrCreateAutoOntology } from '../ontology-runtime/auto-ontology.js';
import { V3StoreError } from '../v3/store/shared.js';
import { buildScopedUpgradeDocument } from './coordinator.js';
import { estimateWorkerCapacity } from './contracts.js';

function summarizeDiffOps(ops = []) {
  const summaries = [];
  for (const op of ops) {
    if (!op || typeof op !== 'object') continue;
    if (op.op === 'add_card') {
      summaries.push(`Added card "${op.card?.title || op.card?.id || 'New Card'}"`);
    } else if (op.op === 'add_entity') {
      summaries.push(`Added tracker "${op.entity?.label || op.entityId || 'New Entity'}"`);
    } else if (op.op === 'add_field') {
      summaries.push(`Added field "${op.field?.label || op.fieldId || 'Field'}"`);
    } else if (op.op === 'upsert_view') {
      summaries.push(`Added view "${op.view?.label || op.view?.id || 'View'}"`);
    } else if (op.op === 'insert_block') {
      summaries.push(`Added ${op.block?.type || 'visual'} block`);
    } else if (op.op === 'upsert_doc') {
      summaries.push(`Updated Living Doc "${op.title || op.docId || 'Notes'}"`);
    } else if (op.op === 'upsert_query') {
      summaries.push(`Added KPI query "${op.queryId || 'metric'}"`);
    } else if (op.op === 'update_meta') {
      summaries.push('Updated Space title/theme');
    }
  }
  return summaries.length > 0 ? summaries.slice(0, 6) : ['Upgraded Space structure and cards'];
}

/**
 * Processes ONE claimed durable job from `nebula_jobs` using:
 * - Atomic lease-generation fencing (stale worker cannot publish)
 * - Progressive preview checkpoints (`preview.checkpoint` events for #34/T13)
 * - Cancellation flag check before commit
 * - Expected revision compare-and-swap before upgrade commit (T16/T17)
 * - Parent-attributed usage ledger entry (T3/T21)
 */
export async function executeClaimedNebulaJob({
  job,
  spaceStore,
  nebulaStore,
  env = process.env,
}) {
  const started = performance.now();
  const actor = {
    id: job.payload?.actorId || job.actorUserId,
    name: job.payload?.actorName || 'User',
    tenantId: job.tenantId,
  };

  try {
    if (job.kind === 'build_space') {
      const promptText = String(job.payload?.promptText || 'Personal Tracker');
      await nebulaStore.saveJobCheckpoint({
        jobId: job.id,
        leaseGeneration: job.leaseGeneration,
        stage: 'planning',
        checkpoint: { phase: 'planning', promptText },
        previewPayload: { stage: 'planning', message: 'Designing your Space structure and fields…' },
      });

      // Synthesize Space document via existing vetted builder + Auto-Ontology canonical field hints
      const autoOntology = getOrCreateAutoOntology({ store: spaceStore, pool: spaceStore.pool || null, env });
      const ontologyCtx = await autoOntology
        .discoverTurnContext({ tenantId: actor.tenantId || 'default', actorId: actor.id, question: promptText })
        .catch(() => ({ canonicalBuilderHint: '' }));
      const synthesized = await synthesizeSpaceDocument({
        prompt: promptText,
        canonicalBuilderHint: ontologyCtx.canonicalBuilderHint || '',
        env,
      });
      const doc = synthesized?.document || synthesized;
      if (!doc || !doc.entities || !doc.cards) {
        throw new V3StoreError(500, 'SYNTHESIS_INVALID', 'Builder produced an invalid Space proposal.');
      }
      const spaceTitle = String(doc.name || doc.title || 'Personal Space').trim();
      doc.name = spaceTitle;

      // Emit progressive preview checkpoint (#34/T13) BEFORE final commit so user sees partial preview
      await nebulaStore.saveJobCheckpoint({
        jobId: job.id,
        leaseGeneration: job.leaseGeneration,
        stage: 'preview_ready',
        checkpoint: {
          phase: 'preview_ready',
          title: spaceTitle,
          cardCount: doc.cards.length,
          firstCardPreview: doc.cards[0] || null,
        },
        previewPayload: {
          stage: 'preview_ready',
          title: spaceTitle,
          cardCount: doc.cards.length,
          firstCardTitle: doc.cards[0]?.title || 'Overview',
        },
      });

      // Re-check cancellation right before committing Space to Cloud SQL
      const snap = await nebulaStore.getRequestSnapshot(actor, job.requestId);
      if (snap.request.cancelRequestedAt || snap.request.status === 'cancelled') {
        throw new V3StoreError(409, 'REQUEST_CANCELLED', 'Build cancelled before commit.');
      }

      // Commit validated Space via host store + trigger zero-touch Auto-Ontology profiling
      const seedSnapshot = doc.seedRecords;
      const created = await spaceStore.createSpace(actor, doc);
      const spaceId = created.spaceId || created.space?.spaceId;
      const revisionId = created.publishedRevisionId || created.space?.publishedRevisionId || 'rev_1';
      autoOntology.onSpaceCreatedOrUpdated({
        tenantId: actor.tenantId || 'default',
        actorId: actor.id,
        spaceId,
        document: doc,
        recordsByEntity: seedSnapshot,
      });

      const result = {
        spaceId,
        title: spaceTitle,
        name: spaceTitle,
        revisionId,
        cardCount: doc.cards.length,
        reply: `Built "${spaceTitle}" with ${doc.cards.length} card(s). It is ready to use!`,
      };

      const completed = await nebulaStore.completeJobWithFencing({
        jobId: job.id,
        leaseGeneration: job.leaseGeneration,
        spaceId,
        committedRevisionId: revisionId,
        result,
      });

      const llmMeta = synthesized?._llmMeta || {};
      const inputTokens = Number(llmMeta?.usage?.promptTokens ?? llmMeta?.usage?.inputTokens ?? 0);
      const outputTokens = Number(llmMeta?.usage?.completionTokens ?? llmMeta?.usage?.outputTokens ?? 0);
      await nebulaStore.recordUsage({
        requestId: job.requestId,
        jobId: job.id,
        tenantId: job.tenantId,
        actor,
        spaceId,
        intent: 'build',
        provider: llmMeta.provider || (llmMeta.modelUsed ? 'openrouter' : 'deterministic'),
        modelId: llmMeta.modelUsed || 'deterministic/host',
        inputTokens,
        outputTokens,
        latencyMs: performance.now() - started,
        outcome: 'succeeded',
      });

      return completed;
    }

    if (job.kind === 'upgrade_space') {
      const spaceId = job.payload?.spaceId || job.spaceId;
      const promptText = String(job.payload?.promptText || '');
      const expectedBaseRevisionId = job.payload?.expectedBaseRevisionId || null;
      if (!spaceId) {
        throw new V3StoreError(400, 'SPACE_ID_REQUIRED', 'Upgrade job requires a target spaceId.');
      }

      const detail = await spaceStore.getSpaceDetail(actor, spaceId);
      const currentHeadRev = detail?.space?.publishedRevisionId || detail?.space?.revisionId || 'rev_1';

      if (expectedBaseRevisionId && expectedBaseRevisionId !== currentHeadRev) {
        throw new V3StoreError(
          409,
          'REVISION_CONFLICT',
          `Space revision changed (${expectedBaseRevisionId} != ${currentHeadRev}). Reload latest revision before upgrading.`,
        );
      }

      await nebulaStore.saveJobCheckpoint({
        jobId: job.id,
        leaseGeneration: job.leaseGeneration,
        stage: 'planning',
        checkpoint: { phase: 'planning', baseRevisionId: currentHeadRev, promptText },
        previewPayload: { stage: 'planning', message: 'Designing new Cards and improvements for your Space…' },
      });

      let nextDoc = null;
      let changes = [];
      let upgradeLlmMeta = {};

      // Try rich LLM Space Architect diff first (adds bespoke Cards, KPIs, charts, calendars, boards, Living Docs)
      const isSimpleDeterministicCol =
        /\badd(?:ing)? (?:a )?(?:new )?(?:column|field)(?: called| named)?\s+["']?[a-zA-Z0-9 _-]{2,32}["']?/i.test(
          promptText.trim(),
        ) && !/\b(card|cards|chart|calendar|kanban|board|better|improve|redesign)\b/i.test(promptText);
      if (!isSimpleDeterministicCol) {
        try {
          const ops = await synthesizeAppSpecDiff({ docV1: detail.document, prompt: promptText, env });
          upgradeLlmMeta = ops?._llmMeta || {};
          if (upgradeLlmMeta.modelUsed && Array.isArray(ops) && ops.length > 0) {
            const candidate = applyAppSpecDiff(detail.document, ops);
            const validation = validateSpaceDocumentV3(candidate);
            const existingEntityIds = Object.keys(detail.document?.entities || {});
            const preservesEntities = existingEntityIds.every((eid) => Boolean(candidate?.entities?.[eid]));
            if (validation.valid && preservesEntities) {
              nextDoc = candidate;
              changes = summarizeDiffOps(ops);
            }
          }
        } catch (diffErr) {
          if (env?.NODE_ENV !== 'test') {
            console.warn('[worker-loop] synthesizeAppSpecDiff failed; using scoped upgrade fallback:', diffErr?.message || String(diffErr));
          }
        }
      }

      if (!nextDoc) {
        const scoped = buildScopedUpgradeDocument({ document: detail.document, promptText });
        nextDoc = scoped.nextDoc;
        changes = scoped.changes;
      }

      // Progressive preview checkpoint before commit (T13/T15)
      await nebulaStore.saveJobCheckpoint({
        jobId: job.id,
        leaseGeneration: job.leaseGeneration,
        stage: 'preview_ready',
        checkpoint: { phase: 'preview_ready', baseRevisionId: currentHeadRev, changes },
        previewPayload: { stage: 'preview_ready', changes, baseRevisionId: currentHeadRev },
      });

      // Re-verify revision & cancellation immediately before commit (T16/T17)
      const latest = await spaceStore.getSpaceDetail(actor, spaceId);
      const latestHeadRev = latest?.space?.publishedRevisionId || latest?.space?.revisionId || 'rev_1';
      if (latestHeadRev !== currentHeadRev) {
        throw new V3StoreError(
          409,
          'REVISION_CONFLICT',
          `Concurrent upgrade detected (${currentHeadRev} -> ${latestHeadRev}). Last committed revision preserved.`,
        );
      }

      const snap = await nebulaStore.getRequestSnapshot(actor, job.requestId);
      if (snap.request.cancelRequestedAt || snap.request.status === 'cancelled') {
        throw new V3StoreError(409, 'REQUEST_CANCELLED', 'Upgrade cancelled before commit.');
      }

      await spaceStore.saveDraft(actor, spaceId, nextDoc);
      const pub = await spaceStore.publishDraft(actor, spaceId);
      const committedRevisionId = pub?.revision?.id || pub?.space?.publishedRevisionId || pub?.publishedRevisionId || null;
      const upgradeAutoOntology = getOrCreateAutoOntology({ store: spaceStore, pool: spaceStore.pool || null, env });
      upgradeAutoOntology.onSpaceCreatedOrUpdated({
        tenantId: actor.tenantId || 'default',
        actorId: actor.id,
        spaceId,
        document: nextDoc,
      });

      // Auto-open newly added Cards on the desk so the user immediately sees the upgraded multi-card experience
      if (typeof spaceStore.updateDeskState === 'function' && Array.isArray(nextDoc.cards)) {
        const oldCardIds = new Set((detail.document?.cards || []).map((c) => c.id));
        const addedCardIds = nextDoc.cards.filter((c) => c?.id && !oldCardIds.has(c.id)).map((c) => c.id);
        if (addedCardIds.length > 0) {
          const prevOpen = Array.isArray(detail.desk?.openCardIds) ? detail.desk.openCardIds : [];
          const mergedOpen = [...new Set([...prevOpen, ...addedCardIds])].slice(0, 3);
          await Promise.resolve(spaceStore.updateDeskState(actor, spaceId, { openCardIds: mergedOpen })).catch(() => {});
        }
      }

      const spaceTitle = detail.space?.name || detail.space?.title || 'your Space';
      const result = {
        spaceId,
        baseRevisionId: currentHeadRev,
        committedRevisionId,
        cardCount: Array.isArray(nextDoc.cards) ? nextDoc.cards.length : undefined,
        changes,
        reply: `Upgraded "${spaceTitle}": ${changes.join('; ')}. All existing records were preserved.`,
      };

      const completed = await nebulaStore.completeJobWithFencing({
        jobId: job.id,
        leaseGeneration: job.leaseGeneration,
        spaceId,
        committedRevisionId,
        result,
      });

      const upInTok = Number(upgradeLlmMeta?.usage?.promptTokens ?? upgradeLlmMeta?.usage?.inputTokens ?? 0);
      const upOutTok = Number(upgradeLlmMeta?.usage?.completionTokens ?? upgradeLlmMeta?.usage?.outputTokens ?? 0);
      await nebulaStore.recordUsage({
        requestId: job.requestId,
        jobId: job.id,
        tenantId: job.tenantId,
        actor,
        spaceId,
        intent: 'edit',
        provider: upgradeLlmMeta.provider || (upgradeLlmMeta.modelUsed ? 'openrouter' : 'deterministic'),
        modelId: upgradeLlmMeta.modelUsed || 'deterministic/host',
        inputTokens: upInTok,
        outputTokens: upOutTok,
        latencyMs: performance.now() - started,
        outcome: 'succeeded',
      });

      return completed;
    }

    throw new V3StoreError(400, 'UNKNOWN_JOB_KIND', `Unsupported job kind "${job.kind}".`);
  } catch (err) {
    const isConflict = err?.code === 'REVISION_CONFLICT' || err?.status === 409;
    const isStaleLease = err?.code === 'STALE_LEASE_GENERATION';
    const isCancelled = err?.code === 'REQUEST_CANCELLED';

    await nebulaStore
      .recordUsage({
        requestId: job.requestId,
        jobId: job.id,
        tenantId: job.tenantId,
        actor,
        spaceId: job.spaceId,
        intent: job.kind === 'build_space' ? 'build' : 'edit',
        provider: 'deterministic',
        modelId: 'deterministic/host',
        latencyMs: performance.now() - started,
        outcome: 'failed',
      })
      .catch(() => {});

    if (isStaleLease || isCancelled) {
      throw err;
    }

    await nebulaStore.failOrRetryJob({
      jobId: job.id,
      leaseGeneration: job.leaseGeneration,
      errorText: err?.message || 'Worker execution failed.',
      retryable: !isConflict && err?.status !== 400 && err?.status !== 403,
      conflict: isConflict,
    });
    return { failed: true, conflict: isConflict, error: err?.message };
  }
}

/**
 * Starts a polling background worker loop with separate interactive vs background slots.
 */
export function startNebulaWorkerLoop({
  spaceStore,
  nebulaStore,
  workerId = `worker_${process.pid}`,
  pollIntervalMs = 1500,
  env = process.env,
}) {
  const capacity = estimateWorkerCapacity({
    dbMaxConnections: Number(env.SQL_POOL_MAX || 10),
    providerMaxConcurrency: Number(env.NEBULA_PROVIDER_MAX_CONCURRENCY || 6),
    interactiveReservedSlots: Number(env.NEBULA_INTERACTIVE_RESERVED_SLOTS || 2),
  });

  let stopped = false;
  let inFlightInteractive = 0;
  let inFlightBackground = 0;

  async function tick() {
    if (stopped) return;
    // 1. Always reserve interactive slots first
    while (!stopped && inFlightInteractive < capacity.interactiveReservedSlots) {
      const job = await nebulaStore.claimNextJob({ workerId, lanes: ['interactive'] });
      if (!job) break;
      inFlightInteractive += 1;
      executeClaimedNebulaJob({ job, spaceStore, nebulaStore, env })
        .catch(() => {})
        .finally(() => {
          inFlightInteractive -= 1;
        });
    }

    // 2. Drain build & routine lanes within background capacity
    while (!stopped && inFlightBackground < capacity.backgroundSlots) {
      const job = await nebulaStore.claimNextJob({ workerId, lanes: ['build', 'routine'] });
      if (!job) break;
      inFlightBackground += 1;
      executeClaimedNebulaJob({ job, spaceStore, nebulaStore, env })
        .catch(() => {})
        .finally(() => {
          inFlightBackground -= 1;
        });
    }
  }

  const timer = setInterval(() => {
    void tick();
  }, pollIntervalMs);
  if (typeof timer.unref === 'function') timer.unref();

  return {
    workerId,
    capacity,
    tick,
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
