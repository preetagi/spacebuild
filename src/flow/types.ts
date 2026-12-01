import type { ASTNode } from '../types.js';

export const FLOW_FORMAT = 'agent-interface-flow' as const;
export const FLOW_VERSION = 2 as const;

export interface FlowScreen {
  id: string;
  title?: string;
  /** Compact V2 screen intent. Kept as source so flows remain portable and editable. */
  intent: string;
}

export interface FlowRoute {
  from: string;
  event: string;
  to: string;
}

/** An immutable snapshot. New edits create another revision rather than mutating this one. */
export interface FlowRevision {
  id: string;
  parentIds: string[];
  createdAt: string;
  summary: string;
  screens: Record<string, FlowScreen>;
  routes: FlowRoute[];
}

export interface FlowDocument {
  format: typeof FLOW_FORMAT;
  version: typeof FLOW_VERSION;
  id: string;
  defaultBranch: string;
  branches: Record<string, string>;
  revisions: FlowRevision[];
}

export interface FlowPatch {
  summary: string;
  upsertScreens?: FlowScreen[];
  removeScreens?: string[];
  /** When supplied, replaces the branch revision's route set. */
  routes?: FlowRoute[];
}

export interface FlowRuntimeEvent {
  name: string;
  screenId: string;
  componentId?: string;
  payload?: Record<string, unknown>;
}

export type FlowResolution =
  | { status: 'routed'; screen: FlowScreen; revisionId: string }
  | { status: 'intent-needed'; screenId: string; revisionId: string }
  | { status: 'unhandled'; event: FlowRuntimeEvent; revisionId: string };

export interface FlowValidationIssue {
  code: string;
  message: string;
}

export interface FlowValidationResult {
  valid: boolean;
  issues: FlowValidationIssue[];
}

export interface LegacyImportResult {
  document: FlowDocument;
  warnings: string[];
  ast: ASTNode[];
}
