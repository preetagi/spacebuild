import type { ValidationOptions } from './validator.js';
import type { FlowCatalog, FlowCatalogEntry } from '../flow/catalog.js';
import type { FlowDocument } from '../flow/types.js';
import { validateFlowDocument } from '../flow/validate.js';

export type AgentFlowDecision =
  | { kind: 'select'; flowId: string; revisionId: string; screenId: string }
  | { kind: 'propose'; document: FlowDocument };

export type FlowDecisionValidation =
  | { valid: true; decision: AgentFlowDecision }
  | { valid: false; issues: string[] };

/** Validate provider-neutral agent output against only the choices offered by the host. */
export async function validateAgentFlowDecision(
  value: unknown,
  offered: FlowCatalogEntry[] | FlowCatalog,
  options: ValidationOptions & { authorizeProposal?: (document: FlowDocument) => boolean } = {}
): Promise<FlowDecisionValidation> {
  try {
    const entries = Array.isArray(offered) ? offered : await offered.list();
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { valid: false, issues: ['Decision must be an object.'] };
    const decision = value as Record<string, unknown>;
    if (decision.kind === 'select') {
      const entry = entries.find((candidate) => candidate.flowId === decision.flowId && candidate.revisionId === decision.revisionId);
      if (!entry) return { valid: false, issues: ['Selection must reference a flow and revision offered by the host.'] };
      if (typeof decision.screenId !== 'string' || !entry.screenIds.includes(decision.screenId)) return { valid: false, issues: ['Selection must reference a screen offered for that flow revision.'] };
      return { valid: true, decision: { kind: 'select', flowId: entry.flowId, revisionId: entry.revisionId, screenId: decision.screenId } };
    }
    if (decision.kind === 'propose') {
      const result = validateFlowDocument(decision.document, options);
      if (!result.valid) return { valid: false, issues: result.issues.map((issue) => issue.message) };
      const document = decision.document as FlowDocument;
      if (entries.some((entry) => entry.flowId === document.id)) return { valid: false, issues: ['A new proposal cannot replace a saved flow with the same id.'] };
      if (!(options.authorizeProposal?.(document) ?? false)) return { valid: false, issues: ['New flow proposals are not authorized by host policy.'] };
      return { valid: true, decision: { kind: 'propose', document: structuredClone(document) } };
    }
    return { valid: false, issues: ["Decision kind must be 'select' or 'propose'."] };
  } catch (error) {
    return { valid: false, issues: [`Decision validation failed: ${error instanceof Error ? error.message : 'unknown error'}.`] };
  }
}

export const AGENT_FLOW_DECISION_JSON_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  oneOf: [
    { type: 'object', additionalProperties: false, required: ['kind', 'flowId', 'revisionId', 'screenId'], properties: { kind: { const: 'select' }, flowId: { type: 'string' }, revisionId: { type: 'string' }, screenId: { type: 'string' } } },
    { type: 'object', additionalProperties: false, required: ['kind', 'document'], properties: { kind: { const: 'propose' }, document: { type: 'object' } } }
  ]
} as const;

export function buildFlowDecisionPrompt(offered: FlowCatalogEntry[]): string {
  return [
    'Choose the next interface flow for the host application.',
    'Return one JSON object matching this schema, with no markdown or surrounding text:',
    JSON.stringify(AGENT_FLOW_DECISION_JSON_SCHEMA),
    'Select only an exact flow id, revision id, and screen id from the offered list. Propose a complete new version-2 flow document only when none of the offered flows fits. A proposal is a suggestion and is not stored until the host authorizes it.',
    `OFFERED FLOWS\n${JSON.stringify(offered)}`
  ].join('\n\n');
}
