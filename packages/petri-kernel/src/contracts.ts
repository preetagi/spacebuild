import { z } from 'zod';

/**
 * Maximum serialized UTF-8 byte length allowed for any Petri token JSON payload.
 * Enforced both in TypeScript contracts and PostgreSQL CHECK constraints.
 */
export const MAX_TOKEN_BYTES = 16_384;

const UTF8_ENCODER = new TextEncoder();

/**
 * Validates that a token payload serializes within MAX_TOKEN_BYTES UTF-8 bytes.
 * Throws a descriptive error if the limit is exceeded; returns the measured byte length.
 */
export function assertTokenByteLimit(value: unknown): number {
  const serialized = JSON.stringify(value) ?? 'null';
  const byteLength = UTF8_ENCODER.encode(serialized).byteLength;
  if (byteLength > MAX_TOKEN_BYTES) {
    throw new Error(
      `Petri token payload exceeds ${MAX_TOKEN_BYTES} byte limit (got ${byteLength} bytes). Store large outputs out-of-band and pass an ArtifactPointer.`
    );
  }
  return byteLength;
}

export const ArtifactPointerSchema = z.object({
  uri: z.string().min(1),
  sha256: z.string().min(1),
  rowCount: z.number().int().nonnegative().optional(),
  schema: z.record(z.string(), z.string()).optional(),
});
export type ArtifactPointer = z.infer<typeof ArtifactPointerSchema>;

export const TokenEnvelopeSchema = z.object({
  runId: z.string().min(1),
  branchId: z.string().min(1),
  inputRevision: z.number().int().nonnegative(),
  traceId: z.string().min(1),
  spaceId: z.string().min(1),
  actorId: z.string().min(1),
  tenantId: z.string().min(1),
});
export type TokenEnvelope = z.infer<typeof TokenEnvelopeSchema>;

export const AgenticLaneSchema = z.enum([
  'DIRECT_QA',
  'SPACE_QUERY',
  'PERMISSION_ADMIN',
  'MEMORY_RETRIEVE',
  'SPACE_BUILD',
]);
export type AgenticLane = z.infer<typeof AgenticLaneSchema>;

export const TransitionStatusSchema = z.enum([
  'pending',
  'claimed',
  'done',
  'failed',
  'timeout',
  'cancelled',
]);
export type TransitionStatus = z.infer<typeof TransitionStatusSchema>;

export const TransitionLaneSchema = z.enum([
  'interactive',
  'build',
  'compute_paid',
  'ontology_paid',
]);
export type TransitionLane = z.infer<typeof TransitionLaneSchema>;

export const PaidFeatureSchema = z.enum(['serverless_notebooks', 'nvidia_auto_ontology']);
export type PaidFeature = z.infer<typeof PaidFeatureSchema>;

export const FeatureFlagSchema = z.enum([
  'core_spaces',
  'serverless_notebooks',
  'nvidia_auto_ontology',
]);
export type FeatureFlag = z.infer<typeof FeatureFlagSchema>;

export const PlanTierSchema = z.enum(['free', 'pro', 'enterprise']);
export type PlanTier = z.infer<typeof PlanTierSchema>;

export const ProviderSourceSchema = z.enum(['catalog', 'nvidia_auto_ontology']);
export type ProviderSource = z.infer<typeof ProviderSourceSchema>;

export const L0DispatchTokenSchema = TokenEnvelopeSchema.extend({
  lanes: z.array(AgenticLaneSchema).min(1),
  needsDiscovery: z.boolean(),
  utterance: z.string(),
  activeEntityIds: z.array(z.string()),
  requestedPaidFeature: PaidFeatureSchema.optional(),
});
export type L0DispatchToken = z.infer<typeof L0DispatchTokenSchema>;

export const ContextBundleSchema = TokenEnvelopeSchema.extend({
  kind: z.literal('context_bundle'),
  activeFilters: z.record(z.string(), z.unknown()),
  resolvedAssets: z.array(
    z.object({
      assetId: z.string(),
      canonicalName: z.string(),
      definitionHash: z.string(),
      providerSource: ProviderSourceSchema,
    })
  ),
  lineageEdges: z.array(
    z.object({
      blockId: z.string(),
      assetId: z.string(),
      transformRef: z.string().nullable().optional(),
    })
  ),
  rebacScope: z.object({
    role: z.string(),
    allowedCardIds: z.array(z.string()).nullable(),
  }),
});
export type ContextBundle = z.infer<typeof ContextBundleSchema>;

export const InterruptCardSchema = TokenEnvelopeSchema.extend({
  kind: z.literal('interrupt_card'),
  reason: z.enum(['competing_definitions', 'confirmation_required']),
  competingGroupKey: z.string().optional(),
  options: z
    .array(
      z.object({
        optionId: z.string(),
        label: z.string(),
        description: z.string().optional(),
      })
    )
    .min(1),
  operationId: z.string().optional(),
});
export type InterruptCard = z.infer<typeof InterruptCardSchema>;

export const UpgradeRequiredCardSchema = TokenEnvelopeSchema.extend({
  kind: z.literal('upgrade_required_card'),
  feature: PaidFeatureSchema,
  requiredTier: z.enum(['pro', 'enterprise']),
  title: z.string(),
  message: z.string(),
});
export type UpgradeRequiredCard = z.infer<typeof UpgradeRequiredCardSchema>;

export const UIMutationDeltaSchema = z.object({
  commandType: z.literal('ui_mutation'),
  blockId: z.string().min(1),
  cardId: z.string().optional(),
  blockType: z.string().optional(),
  expectedVersion: z.number().int().nonnegative(),
  operation: z.enum(['upsert_props', 'filter', 'move', 'delete']),
  propsPatch: z.record(z.string(), z.unknown()).optional(),
});
export type UIMutationDelta = z.infer<typeof UIMutationDeltaSchema>;

export const LayoutInitSchema = TokenEnvelopeSchema.extend({
  kind: z.literal('layout_init'),
  blocks: z
    .array(
      z.object({
        blockId: z.string().min(1),
        cardId: z.string().optional(),
        type: z.string().min(1),
        skeletonProps: z.record(z.string(), z.unknown()),
        targetVersion: z.number().int().min(1),
      })
    )
    .min(1),
});
export type LayoutInit = z.infer<typeof LayoutInitSchema>;

export const BlockPatchSchema = TokenEnvelopeSchema.extend({
  kind: z.literal('block_patch'),
  blockId: z.string().min(1),
  expectedVersion: z.number().int().min(1),
  props: z.record(z.string(), z.unknown()),
  dataRef: ArtifactPointerSchema.nullable().optional(),
  provenance: z.record(z.string(), z.unknown()).optional(),
});
export type BlockPatch = z.infer<typeof BlockPatchSchema>;

export const BlockErrorPatchSchema = TokenEnvelopeSchema.extend({
  kind: z.literal('block_error_patch'),
  blockId: z.string().min(1),
  errorCode: z.enum([
    'TRANSITION_TIMEOUT',
    'CONNECTOR_FORBIDDEN',
    'CONNECTOR_FAILED',
    'SANDBOX_ERROR',
  ]),
  // Plain human-language explanation suitable for direct display in the UI.
  userMessage: z.string().min(1),
  retryable: z.boolean(),
});
export type BlockErrorPatch = z.infer<typeof BlockErrorPatchSchema>;

export const ConfirmOperationCommandSchema = z.object({
  commandType: z.literal('confirm_operation'),
  operationId: z.string().min(1),
  selectedOptionId: z.string().optional(),
});
export type ConfirmOperationCommand = z.infer<typeof ConfirmOperationCommandSchema>;

export const DispatchUtteranceCommandSchema = z.object({
  commandType: z.literal('dispatch_utterance'),
  clientRequestKey: z.string().min(1),
  utterance: z.string().min(1),
  activeEntityIds: z.array(z.string()).default([]),
  requestedPaidFeature: PaidFeatureSchema.optional(),
});
export type DispatchUtteranceCommand = z.infer<typeof DispatchUtteranceCommandSchema>;

export const SpaceCommandPayloadSchema = z.discriminatedUnion('commandType', [
  UIMutationDeltaSchema,
  ConfirmOperationCommandSchema,
  DispatchUtteranceCommandSchema,
]);
export type SpaceCommandPayload = z.infer<typeof SpaceCommandPayloadSchema>;
