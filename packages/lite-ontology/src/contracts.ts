import { z } from "zod";

export const CertificationStatusSchema = z.enum([
  "draft",
  "validated",
  "certified",
]);
export const ColumnProfileSchema = z.object({
  distinctCount: z.number().int().nonnegative(),
  nullRate: z.number().min(0).max(1),
  sampleValues: z.array(z.string()).max(10),
  numericRange: z
    .object({ min: z.number(), max: z.number() })
    .nullable()
    .optional(),
});
export const OntologyConceptSchema = z.object({
  conceptId: z.string(),
  tenantId: z.string(),
  canonicalName: z.string(),
  synonyms: z.array(z.string()),
  competingGroupKey: z.string().optional(),
  bindings: z.array(
    z.object({
      spaceId: z.string(),
      entityId: z.string(),
      fieldId: z.string().optional(),
      profile: ColumnProfileSchema.optional(),
    }),
  ),
  status: CertificationStatusSchema,
  providerSource: z
    .enum(["lite_profiler", "nvidia_auto_ontology"])
    .default("lite_profiler"),
});
export const OntologyJoinPathSchema = z.object({
  linkId: z.string(),
  tenantId: z.string(),
  fromConceptId: z.string(),
  toConceptId: z.string(),
  relationName: z.string(),
  fromSpaceId: z.string(),
  fromEntityId: z.string(),
  fromFieldId: z.string(),
  toSpaceId: z.string(),
  toEntityId: z.string(),
  toFieldId: z.string(),
  confidence: z.number().min(0).max(1),
  status: CertificationStatusSchema,
});
export const OntologyMetricSchema = z.object({
  metricId: z.string(),
  tenantId: z.string(),
  spaceId: z.string(),
  canonicalName: z.string(),
  competingGroupKey: z.string(),
  formula: z.string(),
  entityId: z.string(),
  definitionHash: z.string(),
  status: CertificationStatusSchema,
});
export const OntologyActionSchema = z.object({
  actionKey: z.string(),
  tenantId: z.string(),
  targetConceptName: z.string(),
  spaceId: z.string(),
  specActionId: z.string(),
  requiresConfirmation: z.boolean().default(false),
});
export const AnswerabilityResultSchema = z.discriminatedUnion("verdict", [
  z.object({
    verdict: z.literal("answerable"),
    matchedConcepts: z.array(OntologyConceptSchema),
    joinPaths: z.array(OntologyJoinPathSchema),
    metrics: z.array(OntologyMetricSchema),
    compactSubgraphPrompt: z.string().max(800),
  }),
  z.object({
    verdict: z.literal("ambiguous_metric"),
    competingGroupKey: z.string(),
    candidates: z.array(OntologyMetricSchema),
    userPrompt: z.string(),
  }),
  z.object({
    verdict: z.literal("missing_data"),
    matchedConcepts: z.array(OntologyConceptSchema),
    missingTerms: z.array(z.string()),
    suggestion: z.string(),
  }),
]);
export type CertificationStatus = z.infer<typeof CertificationStatusSchema>;
export type ColumnProfile = z.infer<typeof ColumnProfileSchema>;
export type OntologyConcept = z.infer<typeof OntologyConceptSchema>;
export type OntologyJoinPath = z.infer<typeof OntologyJoinPathSchema>;
export type OntologyMetric = z.infer<typeof OntologyMetricSchema>;
export type OntologyAction = z.infer<typeof OntologyActionSchema>;
export type AnswerabilityResult = z.infer<typeof AnswerabilityResultSchema>;
export interface LiteOntologyStore {
  upsertConcepts(items: OntologyConcept[]): Promise<void> | void;
  upsertJoinPaths(items: OntologyJoinPath[]): Promise<void> | void;
  upsertMetrics(items: OntologyMetric[]): Promise<void> | void;
  upsertActions(items: OntologyAction[]): Promise<void> | void;
  certifyMetric(
    tenantId: string,
    competingGroupKey: string,
    chosenMetricId: string,
  ): Promise<void> | void;
  getTenantGraph(
    tenantId: string,
  ):
    | Promise<{
        concepts: OntologyConcept[];
        joinPaths: OntologyJoinPath[];
        metrics: OntologyMetric[];
        actions: OntologyAction[];
      }>
    | {
        concepts: OntologyConcept[];
        joinPaths: OntologyJoinPath[];
        metrics: OntologyMetric[];
        actions: OntologyAction[];
      };
}
