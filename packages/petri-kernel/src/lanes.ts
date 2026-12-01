import {
  L0DispatchTokenSchema,
  type AgenticLane,
  type BlockErrorPatch,
  type BlockPatch,
  type ContextBundle,
  type InterruptCard,
  type L0DispatchToken,
  type LayoutInit,
  type PaidFeature,
  type TokenEnvelope,
  type UpgradeRequiredCard,
} from './contracts.js';
import type {
  AuthzProvider,
  ComputeRunner,
  EnqueueTransitionInput,
  EntitlementGate,
  OntologyProvider,
  PetriStoreAdapter,
  PetriTransitionRecord,
} from './interfaces.js';
import {
  CatalogOntologyProvider,
  DefaultEntitlementGate,
  PostgresRebacAuthzProvider,
  ReadOnlyConnectorRunner,
} from './providers-default.js';
import {
  claimTransition,
  executeTransition,
  type TransitionHandlerRegistry,
} from './scheduler.js';

export type UtteranceClassifier = (
  envelope: TokenEnvelope,
  utterance: string,
  activeEntityIds: string[],
  requestedPaidFeature?: PaidFeature
) => L0DispatchToken | Promise<L0DispatchToken>;

export interface TargetBlockSpec {
  blockId: string;
  cardId?: string;
  type: string;
  skeletonProps?: Record<string, unknown>;
}

export interface PermissionAdminPayload {
  kind: 'card_permission' | 'space_member' | 'context_grant';
  targetRef: string;
  cardId?: string;
  role?: string;
  access?: string;
  userId?: string;
  ownerShareEnabled?: boolean;
  recipientAssistantEnabled?: boolean;
  revoked?: boolean;
  summary?: string;
}

export interface DispatchUtteranceInput {
  store: PetriStoreAdapter;
  envelope: Omit<TokenEnvelope, 'runId' | 'branchId'> & { runId?: string; branchId?: string };
  utterance: string;
  activeEntityIds?: string[];
  requestedPaidFeature?: PaidFeature;
  clientRequestKey?: string;
  classifier?: UtteranceClassifier;
  entitlementGate?: EntitlementGate;
  ontologyProvider?: OntologyProvider;
  authzProvider?: AuthzProvider;
  computeRunner?: ComputeRunner;
  permissionAction?: PermissionAdminPayload;
  targetBlocks?: TargetBlockSpec[];
  selectedOptionId?: string;
  autoExecute?: boolean;
}

export interface DispatchUtteranceResult {
  runId: string;
  dispatchToken: L0DispatchToken;
  blockedByEntitlement?: boolean;
  upgradeCard?: Omit<UpgradeRequiredCard, keyof TokenEnvelope>;
  interrupted?: boolean;
  interruptCard?: InterruptCard;
  joinKey?: string;
  contextBundle?: ContextBundle;
  transitions: PetriTransitionRecord[];
}

export interface LaneHandlerDeps {
  ontologyProvider?: OntologyProvider;
  authzProvider?: AuthzProvider;
  computeRunner?: ComputeRunner;
  entitlementGate?: EntitlementGate;
}

export interface ConfirmOperationInput {
  store: PetriStoreAdapter;
  actorId: string;
  tenantId: string;
  spaceId: string;
  operationId?: string;
  runId?: string;
  selectedOptionId?: string;
  authzProvider?: AuthzProvider;
  ontologyProvider?: OntologyProvider;
  autoExecute?: boolean;
  computeRunner?: ComputeRunner;
}

function newId(prefix: string): string {
  const uuid =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}_${uuid}`;
}

function hashPayloadHex(value: unknown): string {
  const str = JSON.stringify(value) ?? '';
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function extractEnvelopeFromTransition(t: PetriTransitionRecord): TokenEnvelope {
  const inp = t.inputTokenJson ?? {};
  return {
    runId: t.runId,
    branchId: t.branchId,
    inputRevision: typeof inp.inputRevision === 'number' ? inp.inputRevision : 0,
    traceId: typeof inp.traceId === 'string' && inp.traceId ? inp.traceId : t.runId,
    spaceId: t.spaceId ?? (typeof inp.spaceId === 'string' ? inp.spaceId : ''),
    actorId: typeof inp.actorId === 'string' && inp.actorId ? inp.actorId : 'system',
    tenantId: t.tenantId,
  };
}

/**
 * Fast deterministic multi-label L0_Dispatch classifier (<1ms, zero LLM latency).
 */
export function classifyUtterance(
  envelope: TokenEnvelope,
  utterance: string,
  activeEntityIds: string[] = [],
  requestedPaidFeature?: PaidFeature
): L0DispatchToken {
  const text = utterance.trim();
  const lanes: AgenticLane[] = [];

  if (/\b(share|grant|revoke|permission|access|role|invite|restrict|unshare)\b/i.test(text)) {
    lanes.push('PERMISSION_ADMIN');
  }
  if (
    requestedPaidFeature !== undefined ||
    /\b(build|create|add|generate|make|plot|chart|table|dashboard|metric|kpi|board|hydrate|analyze|analyse)\b/i.test(
      text
    )
  ) {
    lanes.push('SPACE_BUILD');
  }
  if (/\b(remember|recall|memory|previous|source|catalog|lineage|definition|provenance|history)\b/i.test(text)) {
    lanes.push('MEMORY_RETRIEVE');
  }
  if (
    /\b(find|search|filter|highlight|show me|which block|on this board|in this space|where is|list blocks)\b/i.test(
      text
    ) ||
    (activeEntityIds.length > 0 && !lanes.includes('SPACE_BUILD') && /\b(show|compare|check|inspect)\b/i.test(text))
  ) {
    lanes.push('SPACE_QUERY');
  }
  if (lanes.length === 0) {
    lanes.push('DIRECT_QA');
  }

  const needsDiscovery = lanes.includes('SPACE_BUILD');

  return L0DispatchTokenSchema.parse({
    ...envelope,
    lanes,
    needsDiscovery,
    utterance: text,
    activeEntityIds,
    requestedPaidFeature,
  });
}

function buildDefaultTargetBlocks(
  runId: string,
  utterance: string,
  requestedBlocks?: TargetBlockSpec[]
): Array<Required<Pick<TargetBlockSpec, 'blockId' | 'type'>> & { cardId?: string; skeletonProps: Record<string, unknown> }> {
  if (requestedBlocks && requestedBlocks.length > 0) {
    return requestedBlocks.map((b) => ({
      blockId: b.blockId,
      cardId: b.cardId,
      type: b.type,
      skeletonProps: { ...(b.skeletonProps ?? {}), prompt: utterance, loading: true },
    }));
  }
  const suffix = runId.replace(/[^a-zA-Z0-9]/g, '').slice(-8) || '1';
  return [
    {
      blockId: `blk_table_${suffix}`,
      type: 'table',
      skeletonProps: { title: 'Summary Table', prompt: utterance, loading: true, rows: [] },
    },
    {
      blockId: `blk_chart_${suffix}`,
      type: 'chart',
      skeletonProps: { title: 'Trend Chart', prompt: utterance, loading: true, series: [] },
    },
  ];
}

async function fanOutSpaceBuild(input: {
  store: PetriStoreAdapter;
  envelope: TokenEnvelope;
  utterance: string;
  requestedPaidFeature?: PaidFeature;
  contextBundle: ContextBundle;
  targetBlocks?: TargetBlockSpec[];
}): Promise<{ joinKey: string; transitions: PetriTransitionRecord[] }> {
  const { store, envelope, utterance, requestedPaidFeature, contextBundle } = input;
  const joinKey = `join_${envelope.runId}`;
  const specs = buildDefaultTargetBlocks(envelope.runId, utterance, input.targetBlocks);

  const pinnedBlocks = await Promise.all(
    specs.map(async (spec) => {
      const existing = await store.getBlock(envelope.spaceId, spec.blockId);
      const targetVersion = existing && !existing.tombstone ? existing.version : 1;
      return {
        ...spec,
        targetVersion,
      };
    })
  );

  const expiresAt = new Date(Date.now() + 30_000);
  const branchA: EnqueueTransitionInput = {
    runId: envelope.runId,
    spaceId: envelope.spaceId,
    tenantId: envelope.tenantId,
    branchId: 'branch_ui_compile',
    joinKey,
    lane: 'build',
    name: 'ui_compile',
    inputTokenJson: {
      ...envelope,
      branchId: 'branch_ui_compile',
      kind: 'ui_compile_input',
      blocks: pinnedBlocks.map((b) => ({
        blockId: b.blockId,
        cardId: b.cardId,
        type: b.type,
        skeletonProps: b.skeletonProps,
        targetVersion: b.targetVersion,
      })),
      contextBundle,
    },
    expiresAt,
  };

  const hydrateLane = requestedPaidFeature === 'serverless_notebooks' ? 'compute_paid' : 'build';
  const branchBs: EnqueueTransitionInput[] = pinnedBlocks.map((b) => ({
    runId: envelope.runId,
    spaceId: envelope.spaceId,
    tenantId: envelope.tenantId,
    branchId: `branch_hydrate_${b.blockId}`,
    joinKey,
    lane: hydrateLane,
    name: 'data_hydrate',
    inputTokenJson: {
      ...envelope,
      branchId: `branch_hydrate_${b.blockId}`,
      kind: 'data_hydrate_input',
      blockId: b.blockId,
      blockType: b.type,
      expectedVersion: b.targetVersion,
      skeletonProps: b.skeletonProps,
      context: contextBundle,
    },
    expiresAt: new Date(Date.now() + 3000),
  }));

  const transitions = await store.enqueueTransitions([branchA, ...branchBs]);
  return { joinKey, transitions };
}

/**
 * Creates the Petri transition handler registry for all 5 agentic lanes + join_commit.
 */
export function createLaneTransitionHandlers(
  store: PetriStoreAdapter,
  deps: LaneHandlerDeps = {}
): TransitionHandlerRegistry {
  const authzProvider = deps.authzProvider ?? new PostgresRebacAuthzProvider({ store });
  const computeRunner = deps.computeRunner ?? new ReadOnlyConnectorRunner();

  return {
    async direct_qa({ transition }) {
      const env = extractEnvelopeFromTransition(transition);
      const utterance = String(transition.inputTokenJson?.utterance ?? '');
      const message = utterance
        ? `Ready: ${utterance}`
        : 'Everything is up to date.';
      if (env.spaceId) {
        await store.appendSpaceEvent({
          spaceId: env.spaceId,
          tenantId: env.tenantId,
          runId: env.runId,
          actorUserId: env.actorId,
          eventType: 'AG_UI_TOAST',
          payloadJson: { kind: 'ag_ui_toast', title: 'Answer', message },
        });
      }
      await store.updateRunStatus?.({
        runId: env.runId,
        status: 'completed',
        resultJson: { lane: 'DIRECT_QA', message },
      });
      return { kind: 'direct_qa_result', message };
    },

    async space_query({ transition }) {
      const env = extractEnvelopeFromTransition(transition);
      const utterance = String(transition.inputTokenJson?.utterance ?? '').toLowerCase();
      const activeEntityIds = Array.isArray(transition.inputTokenJson?.activeEntityIds)
        ? (transition.inputTokenJson.activeEntityIds as string[])
        : [];
      const auth = await authzProvider.authorizeSpaceRead(env.actorId, env.tenantId, env.spaceId);
      if (!auth.allowed) {
        await store.appendSpaceEvent({
          spaceId: env.spaceId,
          tenantId: env.tenantId,
          runId: env.runId,
          actorUserId: env.actorId,
          eventType: 'AG_UI_TOAST',
          payloadJson: {
            kind: 'ag_ui_toast',
            title: 'Access required',
            message: 'You do not currently have permission to view this Space.',
          },
        });
        await store.updateRunStatus?.({ runId: env.runId, status: 'completed', resultJson: { allowed: false } });
        return { kind: 'space_query_result', matchedBlockIds: [] };
      }

      const allBlocks = await store.listBlocks(env.spaceId, false);
      const visible = await authzProvider.filterBlocksForRecipient(
        env.actorId,
        env.tenantId,
        env.spaceId,
        allBlocks
      );
      const terms = utterance.split(/[^a-z0-9_]+/).filter((w) => w.length >= 3);
      const matched = visible.filter((b) => {
        if (activeEntityIds.includes(b.blockId)) return true;
        if (terms.length === 0) return true;
        const haystack = JSON.stringify({ blockId: b.blockId, type: b.type, props: b.propsJson }).toLowerCase();
        return terms.some((term) => haystack.includes(term));
      });
      const matchedBlockIds = matched.map((b) => b.blockId);

      await store.appendSpaceEvent({
        spaceId: env.spaceId,
        tenantId: env.tenantId,
        runId: env.runId,
        actorUserId: env.actorId,
        eventType: 'SPACE_QUERY_RESULT',
        payloadJson: {
          kind: 'space_query_result',
          matchedBlockIds,
          blocks: matched.map((b) => ({ blockId: b.blockId, type: b.type, cardId: b.cardId, props: b.propsJson })),
        },
      });
      await store.appendSpaceEvent({
        spaceId: env.spaceId,
        tenantId: env.tenantId,
        runId: env.runId,
        actorUserId: env.actorId,
        eventType: 'HIGHLIGHT',
        payloadJson: { kind: 'highlight', blockIds: matchedBlockIds },
      });
      await store.updateRunStatus?.({
        runId: env.runId,
        status: 'completed',
        resultJson: { lane: 'SPACE_QUERY', matchedBlockIds },
      });
      return { kind: 'space_query_result', matchedBlockIds };
    },

    async permission_admin({ transition }) {
      const env = extractEnvelopeFromTransition(transition);
      const action = (transition.inputTokenJson?.permissionAction ?? {}) as PermissionAdminPayload;
      const authorized = await authzProvider.authorizeAdminAction(
        env.actorId,
        env.tenantId,
        env.spaceId,
        action.kind ?? 'permission_admin'
      );
      if (!authorized) {
        const message = 'Only a Space owner can change sharing or permissions.';
        await store.appendSpaceEvent({
          spaceId: env.spaceId,
          tenantId: env.tenantId,
          runId: env.runId,
          actorUserId: env.actorId,
          eventType: 'AG_UI_TOAST',
          payloadJson: { kind: 'ag_ui_toast', title: 'Owner permission required', message },
        });
        await store.updateRunStatus?.({
          runId: env.runId,
          status: 'failed',
          errorJson: { code: 'FORBIDDEN', message },
        });
        return { kind: 'permission_denied', message };
      }

      const payloadJson: Record<string, unknown> = { ...action };
      const confirmation = await store.createConfirmation?.({
        requestId: env.runId,
        tenantId: env.tenantId,
        actorUserId: env.actorId,
        spaceId: env.spaceId,
        actionKind: action.kind ?? 'card_permission',
        targetRef: action.targetRef ?? action.cardId ?? action.userId ?? env.spaceId,
        payloadJson,
        permissionSnapshotHash: hashPayloadHex({ actorId: env.actorId, role: 'owner', spaceId: env.spaceId }),
        expiresAt: new Date(Date.now() + 10 * 60_000),
      });
      const operationId = confirmation?.id ?? newId('op');
      const interruptCard: InterruptCard = {
        ...env,
        kind: 'interrupt_card',
        reason: 'confirmation_required',
        operationId,
        options: [
          { optionId: 'approve', label: 'Confirm change', description: action.summary ?? 'Apply this permission update' },
          { optionId: 'cancel', label: 'Cancel', description: 'Keep existing permissions unchanged' },
        ],
      };

      await store.appendSpaceEvent({
        spaceId: env.spaceId,
        tenantId: env.tenantId,
        runId: env.runId,
        actorUserId: env.actorId,
        eventType: 'INTERRUPT',
        payloadJson: interruptCard,
      });
      await store.updateRunStatus?.({
        runId: env.runId,
        status: 'awaiting_confirmation',
        resultJson: { operationId, pendingPermissionAction: payloadJson },
      });
      return interruptCard;
    },

    async memory_retrieve({ transition }) {
      const env = extractEnvelopeFromTransition(transition);
      const auth = await authzProvider.authorizeSpaceRead(env.actorId, env.tenantId, env.spaceId);
      if (!auth.allowed) {
        await store.updateRunStatus?.({ runId: env.runId, status: 'completed', resultJson: { sources: [] } });
        return { kind: 'memory_retrieve_result', sources: [] };
      }

      const utterance = String(transition.inputTokenJson?.utterance ?? '');
      const terms = utterance.toLowerCase().split(/[^a-z0-9_]+/).filter((w) => w.length >= 3);
      const assets =
        (await store.queryAssetCatalog?.({
          tenantId: env.tenantId,
          spaceId: env.spaceId,
          terms,
        })) ?? [];
      const lineage = (await store.listBoardLineage?.(env.spaceId)) ?? [];
      const visibleBlocks = await authzProvider.filterBlocksForRecipient(
        env.actorId,
        env.tenantId,
        env.spaceId,
        await store.listBlocks(env.spaceId, false)
      );
      const visibleBlockIds = new Set(visibleBlocks.map((b) => b.blockId));

      const filteredLineage = lineage.filter((l) => visibleBlockIds.has(l.blockId));
      const allowedSet = auth.allowedCardIds ? new Set(auth.allowedCardIds) : null;
      const filteredAssets = assets.filter((a) => {
        const scopedCardId = typeof a.rebacScopeJson?.cardId === 'string' ? a.rebacScopeJson.cardId : null;
        if (scopedCardId && allowedSet && !allowedSet.has(scopedCardId)) return false;
        return true;
      });

      await store.appendSpaceEvent({
        spaceId: env.spaceId,
        tenantId: env.tenantId,
        runId: env.runId,
        actorUserId: env.actorId,
        eventType: 'SOURCE_PREVIEW_BLOCK',
        payloadJson: {
          kind: 'source_preview_block',
          assets: filteredAssets.map((a) => ({
            assetId: a.assetId,
            canonicalName: a.canonicalName,
            providerSource: a.providerSource,
          })),
          lineage: filteredLineage,
        },
      });
      await store.updateRunStatus?.({
        runId: env.runId,
        status: 'completed',
        resultJson: { lane: 'MEMORY_RETRIEVE', assetCount: filteredAssets.length },
      });
      return { kind: 'memory_retrieve_result', assetCount: filteredAssets.length };
    },

    async ui_compile({ transition }) {
      const env = extractEnvelopeFromTransition(transition);
      const rawBlocks = Array.isArray(transition.inputTokenJson?.blocks)
        ? (transition.inputTokenJson.blocks as Array<{
            blockId: string;
            cardId?: string;
            type: string;
            skeletonProps?: Record<string, unknown>;
            targetVersion?: number;
          }>)
        : [];

      const compiledBlocks: LayoutInit['blocks'] = [];
      for (const b of rawBlocks) {
        const pinned = await store.initBlockOrPinVersion({
          spaceId: env.spaceId,
          blockId: b.blockId,
          tenantId: env.tenantId,
          cardId: b.cardId ?? null,
          type: b.type,
          propsJson: b.skeletonProps ?? { loading: true },
          targetVersion: b.targetVersion ?? 1,
          provenanceJson: { runId: env.runId, source: 'ui_compile' },
        });
        compiledBlocks.push({
          blockId: pinned.blockId,
          cardId: pinned.cardId ?? undefined,
          type: pinned.type,
          skeletonProps: b.skeletonProps ?? pinned.propsJson,
          targetVersion: pinned.version,
        });
      }

      const layoutInit: LayoutInit = {
        ...env,
        kind: 'layout_init',
        blocks: compiledBlocks,
      };

      await store.appendSpaceEvent({
        spaceId: env.spaceId,
        tenantId: env.tenantId,
        runId: env.runId,
        actorUserId: env.actorId,
        eventType: 'STATE_DELTA',
        payloadJson: {
          kind: 'state_delta',
          deltaType: 'layout_init',
          layoutInit,
        },
      });

      return layoutInit;
    },

    async data_hydrate({ transition }) {
      const env = extractEnvelopeFromTransition(transition);
      const inp = transition.inputTokenJson ?? {};
      const blockId = String(inp.blockId ?? env.branchId);
      const blockType = String(inp.blockType ?? 'table');
      const expectedVersion = typeof inp.expectedVersion === 'number' ? inp.expectedVersion : 1;
      const skeletonProps =
        inp.skeletonProps && typeof inp.skeletonProps === 'object'
          ? (inp.skeletonProps as Record<string, unknown>)
          : {};
      const context = inp.context as ContextBundle | undefined;

      return computeRunner.hydrateBlock({
        envelope: env,
        blockId,
        blockType,
        expectedVersion,
        skeletonProps,
        context,
        transitionId: transition.transitionId,
      });
    },

    async join_commit({ transition }) {
      const env = extractEnvelopeFromTransition(transition);
      const inp = transition.inputTokenJson ?? {};
      const layoutInits = Array.isArray(inp.layoutInits) ? (inp.layoutInits as LayoutInit[]) : [];
      const blockPatches = Array.isArray(inp.blockPatches) ? (inp.blockPatches as BlockPatch[]) : [];
      const blockErrorPatches = Array.isArray(inp.blockErrorPatches)
        ? (inp.blockErrorPatches as BlockErrorPatch[])
        : [];

      // Always ensure LayoutInit blocks are persisted first, even if Branch B finished before Branch A.
      for (const layoutInit of layoutInits) {
        for (const b of layoutInit.blocks ?? []) {
          await store.initBlockOrPinVersion({
            spaceId: env.spaceId,
            blockId: b.blockId,
            tenantId: env.tenantId,
            cardId: b.cardId ?? null,
            type: b.type,
            propsJson: b.skeletonProps ?? {},
            targetVersion: b.targetVersion ?? 1,
            provenanceJson: { runId: env.runId, source: 'join_commit' },
          });
        }
      }

      let appliedPatches = 0;
      let discardedPatches = 0;

      for (const patch of blockPatches) {
        const cas = await store.applyBlockPatchCas({
          spaceId: env.spaceId,
          blockId: patch.blockId,
          expectedVersion: patch.expectedVersion,
          propsJson: patch.props,
          dataRefJson: patch.dataRef ?? null,
          provenanceJson: patch.provenance,
        });
        if (cas.applied) {
          appliedPatches += 1;
          await store.appendSpaceEvent({
            spaceId: env.spaceId,
            tenantId: env.tenantId,
            runId: env.runId,
            actorUserId: env.actorId,
            targetBlockId: patch.blockId,
            eventType: 'STATE_DELTA',
            payloadJson: {
              kind: 'state_delta',
              deltaType: 'block_patch',
              block: cas.block,
              patch,
            },
          });
        } else {
          discardedPatches += 1;
          await store.appendSpaceEvent({
            spaceId: env.spaceId,
            tenantId: env.tenantId,
            runId: env.runId,
            actorUserId: env.actorId,
            targetBlockId: patch.blockId,
            eventType: 'stale_patch_discarded',
            payloadJson: {
              kind: 'stale_patch_discarded',
              blockId: patch.blockId,
              expectedVersion: patch.expectedVersion,
              actualVersion: cas.block?.version ?? null,
              tombstoned: cas.block?.tombstone ?? false,
            },
          });
        }
      }

      for (const errPatch of blockErrorPatches) {
        const current = await store.getBlock(env.spaceId, errPatch.blockId);
        if (!current?.tombstone) {
          await store.appendSpaceEvent({
            spaceId: env.spaceId,
            tenantId: env.tenantId,
            runId: env.runId,
            actorUserId: env.actorId,
            targetBlockId: errPatch.blockId,
            eventType: 'STATE_DELTA',
            payloadJson: {
              kind: 'state_delta',
              deltaType: 'block_error',
              blockId: errPatch.blockId,
              error: errPatch,
            },
          });
        }
      }

      await store.updateRunStatus?.({
        runId: env.runId,
        status: 'completed',
        resultJson: {
          lane: 'SPACE_BUILD',
          joinKey: transition.joinKey,
          appliedPatches,
          discardedPatches,
          errorPatches: blockErrorPatches.length,
        },
      });

      return {
        kind: 'join_commit_result',
        appliedPatches,
        discardedPatches,
        errorPatches: blockErrorPatches.length,
      };
    },
  };
}

/**
 * Drains all pending transitions for a run using the provided handler registry.
 */
export async function drainRunTransitions(
  store: PetriStoreAdapter,
  registry: TransitionHandlerRegistry,
  options: { workerId?: string; entitlementGate?: EntitlementGate } = {}
): Promise<number> {
  const workerId = options.workerId ?? 'inprocess_worker';
  let executed = 0;
  for (;;) {
    const claimed = await claimTransition(
      store,
      workerId,
      ['interactive', 'build', 'compute_paid', 'ontology_paid'],
      30_000
    );
    if (!claimed) break;
    await executeTransition(store, claimed, registry, {
      entitlementGate: options.entitlementGate,
    });
    executed += 1;
  }
  return executed;
}

/**
 * L0_Dispatch entrypoint: classifies an utterance (<20ms), checks paid entitlements upfront,
 * runs ContextDiscovery for SPACE_BUILD, and fans out Petri transitions across the 5 agentic lanes.
 */
export async function dispatchUtterance(
  input: DispatchUtteranceInput
): Promise<DispatchUtteranceResult> {
  const {
    store,
    utterance,
    activeEntityIds = [],
    requestedPaidFeature,
  } = input;

  const clientRequestKey = input.clientRequestKey ?? newId('req');
  const runCreated = await store.createRun({
    runId: input.envelope.runId,
    tenantId: input.envelope.tenantId,
    actorUserId: input.envelope.actorId,
    clientRequestKey,
    payloadHash: hashPayloadHex({ utterance, activeEntityIds, requestedPaidFeature }),
    spaceId: input.envelope.spaceId || null,
    intent: 'petri_dispatch',
    promptText: utterance,
  });

  const envelope: TokenEnvelope = {
    ...input.envelope,
    runId: runCreated.runId,
    branchId: input.envelope.branchId ?? 'l0_dispatch',
  };

  const entitlementGate = input.entitlementGate ?? new DefaultEntitlementGate({ store });
  const ontologyProvider = input.ontologyProvider ?? new CatalogOntologyProvider({ store });
  const authzProvider = input.authzProvider ?? new PostgresRebacAuthzProvider({ store });
  const computeRunner = input.computeRunner ?? new ReadOnlyConnectorRunner();

  const dispatchToken = await (input.classifier ?? classifyUtterance)(
    envelope,
    utterance,
    activeEntityIds,
    requestedPaidFeature
  );

  // Upfront entitlement gate for requested paid features (0 compute spend on free tier).
  if (requestedPaidFeature) {
    const check = await entitlementGate.checkFeature(
      envelope.tenantId,
      envelope.actorId,
      requestedPaidFeature
    );
    if (!check.allowed) {
      if (envelope.spaceId) {
        await store.appendSpaceEvent({
          spaceId: envelope.spaceId,
          tenantId: envelope.tenantId,
          runId: envelope.runId,
          actorUserId: envelope.actorId,
          eventType: 'UPGRADE_REQUIRED',
          payloadJson: {
            ...(check.upgradeCard ?? {}),
            feature: requestedPaidFeature,
          },
        });
      }
      await store.updateRunStatus?.({
        runId: envelope.runId,
        status: 'cancelled',
        resultJson: {
          blockedByEntitlement: true,
          feature: requestedPaidFeature,
          planTier: check.planTier,
        },
      });
      return {
        runId: envelope.runId,
        dispatchToken,
        blockedByEntitlement: true,
        upgradeCard: check.upgradeCard,
        transitions: [],
      };
    }
  }

  let joinKey: string | undefined;
  let contextBundle: ContextBundle | undefined;
  const enqueued: PetriTransitionRecord[] = [];

  if (dispatchToken.lanes.includes('SPACE_BUILD')) {
    const resolved = await ontologyProvider.resolveContext({
      envelope,
      utterance,
      activeEntityIds,
      selectedOptionId: input.selectedOptionId,
    });

    if (resolved.kind === 'interrupt_card') {
      if (envelope.spaceId) {
        await store.appendSpaceEvent({
          spaceId: envelope.spaceId,
          tenantId: envelope.tenantId,
          runId: envelope.runId,
          actorUserId: envelope.actorId,
          eventType: 'INTERRUPT',
          payloadJson: resolved,
        });
      }
      await store.updateRunStatus?.({
        runId: envelope.runId,
        status: 'awaiting_confirmation',
        resultJson: {
          pendingBuild: {
            utterance,
            activeEntityIds,
            requestedPaidFeature,
            targetBlocks: input.targetBlocks,
            envelope,
          },
          interruptCard: resolved,
        },
      });
      return {
        runId: envelope.runId,
        dispatchToken,
        interrupted: true,
        interruptCard: resolved,
        transitions: [],
      };
    }

    contextBundle = resolved;
    const fanout = await fanOutSpaceBuild({
      store,
      envelope,
      utterance,
      requestedPaidFeature,
      contextBundle,
      targetBlocks: input.targetBlocks,
    });
    joinKey = fanout.joinKey;
    enqueued.push(...fanout.transitions);
  }

  const interactiveInputs: EnqueueTransitionInput[] = [];
  const expiresAt = new Date(Date.now() + 15_000);

  for (const lane of dispatchToken.lanes) {
    if (lane === 'SPACE_BUILD') continue;
    const nameMap: Record<Exclude<AgenticLane, 'SPACE_BUILD'>, string> = {
      DIRECT_QA: 'direct_qa',
      SPACE_QUERY: 'space_query',
      PERMISSION_ADMIN: 'permission_admin',
      MEMORY_RETRIEVE: 'memory_retrieve',
    };
    const name = nameMap[lane];
    const branchId = `branch_${name}`;
    interactiveInputs.push({
      runId: envelope.runId,
      spaceId: envelope.spaceId || null,
      tenantId: envelope.tenantId,
      branchId,
      lane: 'interactive',
      name,
      inputTokenJson: {
        ...envelope,
        branchId,
        utterance,
        activeEntityIds,
        permissionAction: input.permissionAction,
      },
      expiresAt,
    });
  }

  if (interactiveInputs.length > 0) {
    enqueued.push(...(await store.enqueueTransitions(interactiveInputs)));
  }

  if (input.autoExecute) {
    const registry = createLaneTransitionHandlers(store, {
      ontologyProvider,
      authzProvider,
      computeRunner,
      entitlementGate,
    });
    await drainRunTransitions(store, registry, { entitlementGate });
  }

  return {
    runId: envelope.runId,
    dispatchToken,
    joinKey,
    contextBundle,
    transitions: enqueued,
  };
}

/**
 * Confirms and commits a pending bound permission operation or resumes an interrupted SPACE_BUILD.
 */
export async function confirmOperation(input: ConfirmOperationInput): Promise<{
  applied: boolean;
  status: string;
  operationId?: string;
  runId?: string;
}> {
  const { store, actorId, tenantId, spaceId, operationId, runId, selectedOptionId } = input;
  const authzProvider = input.authzProvider ?? new PostgresRebacAuthzProvider({ store });

  if (operationId) {
    if (selectedOptionId === 'cancel' || selectedOptionId === 'reject') {
      const rejected = await store.rejectConfirmation?.({ confirmationId: operationId, actorUserId: actorId });
      await store.appendSpaceEvent({
        spaceId,
        tenantId,
        runId: rejected?.requestId ?? runId ?? null,
        actorUserId: actorId,
        eventType: 'AG_UI_TOAST',
        payloadJson: { kind: 'ag_ui_toast', title: 'Cancelled', message: 'No permission changes were made.' },
      });
      if (rejected?.requestId ?? runId) {
        await store.updateRunStatus?.({ runId: (rejected?.requestId ?? runId)!, status: 'cancelled' });
      }
      return { applied: false, status: 'cancelled', operationId };
    }

    const authorized = await authzProvider.authorizeAdminAction(actorId, tenantId, spaceId, 'confirm_permission');
    if (!authorized) {
      throw new Error('Only a Space owner may confirm permission changes.');
    }

    const confirmation = await store.consumeConfirmation?.({
      confirmationId: operationId,
      actorUserId: actorId,
    });
    if (!confirmation) {
      throw new Error('Confirmation store is not available.');
    }

    const action = confirmation.payloadJson as unknown as PermissionAdminPayload;
    if (action.kind === 'card_permission' && action.cardId && action.role && action.access) {
      await store.setCardPermission?.({
        spaceId,
        cardId: action.cardId,
        role: action.role,
        access: action.access,
      });
    } else if (action.kind === 'space_member' && action.userId && action.role) {
      await store.setSpaceMember?.({
        spaceId,
        userId: action.userId,
        role: action.role,
        invitedBy: actorId,
      });
    } else if (action.kind === 'context_grant' && action.userId) {
      await store.upsertContextGrant?.({
        tenantId,
        spaceId,
        ownerUserId: actorId,
        recipientUserId: action.userId,
        ownerShareEnabled: action.ownerShareEnabled ?? true,
        recipientAssistantEnabled: action.recipientAssistantEnabled ?? true,
        revokedAt: action.revoked ? new Date() : null,
      });
    }

    await store.appendSpaceEvent({
      spaceId,
      tenantId,
      runId: confirmation.requestId,
      actorUserId: actorId,
      eventType: 'PERMISSION_UPDATED',
      payloadJson: {
        kind: 'permission_updated',
        operationId,
        action,
      },
    });
    await store.appendSpaceEvent({
      spaceId,
      tenantId,
      runId: confirmation.requestId,
      actorUserId: actorId,
      eventType: 'AG_UI_TOAST',
      payloadJson: { kind: 'ag_ui_toast', title: 'Permissions updated', message: 'Sharing settings were updated.' },
    });
    await store.updateRunStatus?.({
      runId: confirmation.requestId,
      status: 'completed',
      resultJson: { lane: 'PERMISSION_ADMIN', operationId, applied: true },
    });

    return { applied: true, status: 'completed', operationId, runId: confirmation.requestId };
  }

  if (runId) {
    const run = await store.getRun?.(runId);
    const pending = run?.resultJson?.pendingBuild as
      | {
          utterance: string;
          activeEntityIds: string[];
          requestedPaidFeature?: PaidFeature;
          targetBlocks?: TargetBlockSpec[];
          envelope: TokenEnvelope;
        }
      | undefined;
    if (!run || !pending) {
      throw new Error('Pending operation or run not found.');
    }
    const ontologyProvider = input.ontologyProvider ?? new CatalogOntologyProvider({ store });
    const resolved = await ontologyProvider.resolveContext({
      envelope: pending.envelope,
      utterance: pending.utterance,
      activeEntityIds: pending.activeEntityIds,
      selectedOptionId,
    });
    if (resolved.kind === 'interrupt_card') {
      return { applied: false, status: 'awaiting_confirmation', runId };
    }
    await store.updateRunStatus?.({ runId, status: 'running' });
    await fanOutSpaceBuild({
      store,
      envelope: pending.envelope,
      utterance: pending.utterance,
      requestedPaidFeature: pending.requestedPaidFeature,
      contextBundle: resolved,
      targetBlocks: pending.targetBlocks,
    });
    if (input.autoExecute) {
      const registry = createLaneTransitionHandlers(store, {
        ontologyProvider,
        authzProvider,
        computeRunner: input.computeRunner,
      });
      await drainRunTransitions(store, registry);
    }
    return { applied: true, status: 'resumed', runId };
  }

  throw new Error('Either operationId or runId is required.');
}
