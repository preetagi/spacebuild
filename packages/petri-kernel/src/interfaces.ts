import type {
  ArtifactPointer,
  BlockErrorPatch,
  BlockPatch,
  ContextBundle,
  FeatureFlag,
  InterruptCard,
  PlanTier,
  TokenEnvelope,
  TransitionLane,
  TransitionStatus,
  UIMutationDelta,
  UpgradeRequiredCard,
} from './contracts.js';

/**
 * Canonical persisted row for `public.space_blocks`.
 */
export interface SpaceBlockRecord {
  spaceId: string;
  blockId: string;
  tenantId: string;
  cardId: string | null;
  type: string;
  propsJson: Record<string, unknown>;
  dataRefJson: ArtifactPointer | null;
  version: number;
  tombstone: boolean;
  provenanceJson: Record<string, unknown>;
  updatedAt: Date;
}

/**
 * Canonical persisted row for `public.petri_transitions`.
 */
export interface PetriTransitionRecord {
  transitionId: string;
  runId: string;
  spaceId: string | null;
  tenantId: string;
  branchId: string;
  joinKey: string | null;
  lane: TransitionLane;
  name: string;
  status: TransitionStatus;
  leaseOwner: string | null;
  leaseGeneration: number;
  inputTokenJson: Record<string, unknown>;
  outputTokenJson: Record<string, unknown> | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Canonical persisted row for `public.space_event_log`.
 */
export interface SpaceEventRecord {
  eventSeq: number;
  spaceId: string;
  tenantId: string;
  runId: string | null;
  actorUserId: string | null;
  targetBlockId: string | null;
  eventType: string;
  payloadJson: Record<string, unknown>;
  createdAt: Date;
}

export interface OntologyResolveInput {
  envelope: TokenEnvelope;
  utterance: string;
  activeEntityIds: string[];
  selectedOptionId?: string;
  activeFilters?: Record<string, unknown>;
}

/**
 * Resolves semantic entities, catalog assets, and lineage for a dispatch/query token.
 */
export interface OntologyProvider {
  resolveContext(input: OntologyResolveInput): Promise<ContextBundle | InterruptCard>;
}

export interface ComputeHydrateInput {
  envelope: TokenEnvelope;
  blockId: string;
  blockType: string;
  expectedVersion: number;
  skeletonProps: Record<string, unknown>;
  context?: ContextBundle;
  transitionId?: string;
}

/**
 * Executes sandboxed/connector hydration for a block and yields a CAS patch or human error patch.
 */
export interface ComputeRunner {
  hydrateBlock(input: ComputeHydrateInput): Promise<BlockPatch | BlockErrorPatch>;
}

export interface SpaceReadAuthorization {
  allowed: boolean;
  role: string;
  allowedCardIds: string[] | null;
}

/**
 * ReBAC and card-level authorization provider for Space reads, SSE filtering, and admin mutations.
 */
export interface AuthzProvider {
  authorizeSpaceRead(
    actorId: string,
    tenantId: string,
    spaceId: string
  ): Promise<SpaceReadAuthorization>;
  filterBlocksForRecipient(
    actorId: string,
    tenantId: string,
    spaceId: string,
    blocks: SpaceBlockRecord[]
  ): Promise<SpaceBlockRecord[]>;
  filterEventForRecipient(
    actorId: string,
    tenantId: string,
    event: SpaceEventRecord
  ): Promise<SpaceEventRecord | null>;
  authorizeAdminAction(
    actorId: string,
    tenantId: string,
    spaceId: string,
    action: string
  ): Promise<boolean>;
}

export interface FeatureCheckResult {
  allowed: boolean;
  planTier: PlanTier;
  upgradeCard?: Omit<UpgradeRequiredCard, keyof TokenEnvelope>;
}

/**
 * Plan-tier entitlement gate for core and paid Space Mango capabilities.
 */
export interface EntitlementGate {
  checkFeature(
    tenantId: string,
    actorId: string,
    feature: FeatureFlag
  ): Promise<FeatureCheckResult>;
}

export interface CreateRunInput {
  runId?: string;
  tenantId: string;
  actorUserId: string;
  clientRequestKey: string;
  payloadHash: string;
  spaceId: string | null;
  baseRevisionId?: string | null;
  intent: string;
  promptText: string;
}

export interface CreateRunResult {
  runId: string;
  deduplicated: boolean;
}

export interface EnqueueTransitionInput {
  runId: string;
  spaceId: string | null;
  tenantId: string;
  branchId: string;
  joinKey?: string | null;
  lane: TransitionLane;
  name: string;
  inputTokenJson: Record<string, unknown>;
  expiresAt: Date;
}

export interface CompleteTransitionInput {
  transitionId: string;
  leaseOwner: string;
  leaseGeneration: number;
  status: Extract<TransitionStatus, 'done' | 'failed' | 'timeout' | 'cancelled'>;
  outputTokenJson?: Record<string, unknown> | null;
}

export interface EnsureJoinTransitionInput {
  runId: string;
  spaceId: string | null;
  tenantId: string;
  branchId: string;
  joinKey: string;
  lane: TransitionLane;
  inputTokenJson: Record<string, unknown>;
  expiresAt: Date;
}

export interface InitBlockInput {
  spaceId: string;
  blockId: string;
  tenantId: string;
  cardId?: string | null;
  type: string;
  propsJson: Record<string, unknown>;
  targetVersion: number;
  provenanceJson?: Record<string, unknown>;
}

export interface ApplyBlockPatchInput {
  spaceId: string;
  blockId: string;
  expectedVersion: number;
  propsJson: Record<string, unknown>;
  dataRefJson?: ArtifactPointer | null;
  provenanceJson?: Record<string, unknown>;
}

export interface MutateBlockCasInput {
  spaceId: string;
  tenantId: string;
  delta: UIMutationDelta;
}

export interface CasMutationResult {
  applied: boolean;
  conflict: boolean;
  block: SpaceBlockRecord | null;
}

export interface AppendSpaceEventInput {
  spaceId: string;
  tenantId: string;
  runId?: string | null;
  actorUserId?: string | null;
  targetBlockId?: string | null;
  eventType: string;
  payloadJson: Record<string, unknown>;
}

export interface RecordUsageMetricsInput {
  requestId: string;
  jobId?: string | null;
  tenantId: string;
  actorUserId: string;
  spaceId?: string | null;
  intent: string;
  provider: string;
  modelId: string;
  inputTokens?: number;
  outputTokens?: number;
  costMicrocents?: number;
  latencyMs?: number;
  outcome?: string;
  computeCpuMs?: number;
  computeMemMbSec?: number;
  gpuMs?: number;
  artifactUri?: string | null;
}

export interface NebulaRunRecord {
  runId: string;
  tenantId: string;
  actorUserId: string;
  clientRequestKey: string;
  spaceId: string | null;
  intent: string;
  status: string;
  promptText: string;
  resultJson: Record<string, unknown> | null;
  errorJson: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpdateRunStatusInput {
  runId: string;
  status: string;
  resultJson?: Record<string, unknown> | null;
  errorJson?: Record<string, unknown> | null;
}

export interface CreateConfirmationInput {
  requestId: string;
  tenantId: string;
  actorUserId: string;
  spaceId: string | null;
  actionKind: string;
  targetRef: string;
  payloadJson: Record<string, unknown>;
  permissionSnapshotHash?: string;
  expiresAt?: Date;
}

export interface ConsumeConfirmationInput {
  confirmationId: string;
  actorUserId: string;
}

export interface ConfirmationRecord {
  id: string;
  requestId: string;
  tenantId: string;
  actorUserId: string;
  spaceId: string | null;
  actionKind: string;
  targetRef: string;
  payloadHash: string;
  permissionSnapshotHash: string;
  payloadJson: Record<string, unknown>;
  status: string;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

export interface AssetCatalogRecord {
  assetId: string;
  tenantId: string;
  spaceId: string | null;
  canonicalName: string;
  competingGroupKey: string | null;
  definitionJson: Record<string, unknown>;
  definitionHash: string;
  providerSource: 'catalog' | 'nvidia_auto_ontology';
  rebacScopeJson: Record<string, unknown>;
}

export interface BoardLineageRecord {
  lineageId: string;
  spaceId: string;
  blockId: string;
  assetId: string;
  transformRef: string | null;
}

export interface ContextGrantRecord {
  id: string;
  tenantId: string;
  spaceId: string;
  ownerUserId: string;
  recipientUserId: string;
  ownerShareEnabled: boolean;
  recipientAssistantEnabled: boolean;
  revokedAt: Date | null;
}

export interface TenantEntitlementRecord {
  tenantId: string;
  planTier: PlanTier;
  featuresJson: Record<string, boolean>;
  monthlyComputeBudgetMicrocents: number;
  updatedAt: Date;
}

/**
 * Persistence adapter required by the Petri scheduler, CAS block store, and SSE event log.
 */
export interface PetriStoreAdapter {
  createRun(input: CreateRunInput): Promise<CreateRunResult>;
  enqueueTransitions(transitions: EnqueueTransitionInput[]): Promise<PetriTransitionRecord[]>;
  claimNextTransition(
    lanes: TransitionLane[],
    leaseOwner: string,
    leaseDurationMs: number
  ): Promise<PetriTransitionRecord | null>;
  completeTransitionFenced(input: CompleteTransitionInput): Promise<boolean>;
  listRunJoinSiblings(runId: string, joinKey: string): Promise<PetriTransitionRecord[]>;
  ensureJoinTransition(input: EnsureJoinTransitionInput): Promise<PetriTransitionRecord | null>;
  sweepExpired(now: Date): Promise<PetriTransitionRecord[]>;
  getBlock(spaceId: string, blockId: string): Promise<SpaceBlockRecord | null>;
  listBlocks(spaceId: string, includeTombstones?: boolean): Promise<SpaceBlockRecord[]>;
  initBlockOrPinVersion(input: InitBlockInput): Promise<SpaceBlockRecord>;
  applyBlockPatchCas(input: ApplyBlockPatchInput): Promise<CasMutationResult>;
  mutateBlockCas(input: MutateBlockCasInput): Promise<CasMutationResult>;
  appendSpaceEvent(input: AppendSpaceEventInput): Promise<SpaceEventRecord>;
  listSpaceEventsAfter(
    spaceId: string,
    afterEventSeq: number,
    limit?: number
  ): Promise<SpaceEventRecord[]>;
  recordUsageMetrics(input: RecordUsageMetricsInput): Promise<void>;
  getRun?(runId: string): Promise<NebulaRunRecord | null>;
  updateRunStatus?(input: UpdateRunStatusInput): Promise<void>;
  createConfirmation?(input: CreateConfirmationInput): Promise<ConfirmationRecord>;
  consumeConfirmation?(input: ConsumeConfirmationInput): Promise<ConfirmationRecord>;
  rejectConfirmation?(input: ConsumeConfirmationInput): Promise<ConfirmationRecord>;
  queryAssetCatalog?(input: {
    tenantId: string;
    spaceId?: string | null;
    terms?: string[];
  }): Promise<AssetCatalogRecord[]>;
  listBoardLineage?(spaceId: string): Promise<BoardLineageRecord[]>;
  recordBoardLineage?(input: {
    spaceId: string;
    blockId: string;
    assetId: string;
    transformRef?: string | null;
  }): Promise<void>;
  getSpaceMembership?(input: { spaceId: string; userId: string }): Promise<{ role: string } | null>;
  setSpaceMember?(input: {
    spaceId: string;
    userId: string;
    role: string;
    invitedBy?: string | null;
  }): Promise<void>;
  listCardPermissions?(input: {
    spaceId: string;
    role: string;
  }): Promise<Array<{ cardId: string; access: string }>>;
  setCardPermission?(input: {
    spaceId: string;
    cardId: string;
    role: string;
    access: string;
  }): Promise<void>;
  getContextGrant?(input: {
    spaceId: string;
    recipientUserId: string;
  }): Promise<ContextGrantRecord | null>;
  upsertContextGrant?(input: {
    tenantId: string;
    spaceId: string;
    ownerUserId: string;
    recipientUserId: string;
    ownerShareEnabled: boolean;
    recipientAssistantEnabled: boolean;
    revokedAt?: Date | null;
  }): Promise<void>;
  getTenantEntitlement?(tenantId: string): Promise<TenantEntitlementRecord | null>;
  upsertTenantEntitlement?(input: {
    tenantId: string;
    planTier: PlanTier;
    featuresJson?: Record<string, boolean>;
    monthlyComputeBudgetMicrocents?: number;
  }): Promise<TenantEntitlementRecord>;
}
