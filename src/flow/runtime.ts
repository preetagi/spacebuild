import { LayoutParser } from '../parser/parser.js';
import type { ASTNode } from '../types.js';
import { FLOW_FORMAT, FLOW_VERSION, type FlowDocument, type FlowPatch, type FlowResolution, type FlowRuntimeEvent, type FlowRevision, type FlowScreen, type LegacyImportResult } from './types.js';
import { validateFlowDocument, validateFlowPatch } from './validate.js';
import { FlowPatchCodec } from './patch-codec.js';
import type { ValidationOptions } from '../agent/validator.js';

export interface FlowRuntimeOptions {
  now?: () => Date;
  createId?: () => string;
  canExtend?: (patch: FlowPatch) => boolean;
  validation?: ValidationOptions;
}

export class FlowRuntime {
  private document: FlowDocument;
  private readonly now: () => Date;
  private readonly createId: () => string;
  private readonly canExtend: (patch: FlowPatch) => boolean;
  private readonly validation: ValidationOptions;

  constructor(document: FlowDocument, options: FlowRuntimeOptions = {}) {
    this.validation = options.validation ?? {};
    const checked = validateFlowDocument(document, this.validation);
    if (!checked.valid) throw new Error(`Invalid flow: ${checked.issues.map((issue) => issue.message).join(' ')}`);
    this.document = structuredClone(document);
    this.now = options.now ?? (() => new Date());
    this.createId = options.createId ?? (() => `rev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
    this.canExtend = options.canExtend ?? (() => false);
  }

  public snapshot(): FlowDocument { return structuredClone(this.document); }
  public currentRevision(branch = this.document.defaultBranch): FlowRevision {
    const head = this.document.branches[branch];
    const revision = this.document.revisions.find((candidate) => candidate.id === head);
    if (!revision) throw new Error(`Unknown branch '${branch}'.`);
    return structuredClone(revision);
  }

  public getScreen(screenId: string, branch = this.document.defaultBranch): FlowScreen | undefined {
    return this.currentRevision(branch).screens[screenId];
  }

  public resolve(event: FlowRuntimeEvent, branch = this.document.defaultBranch): FlowResolution {
    const revision = this.currentRevision(branch);
    const route = revision.routes.find((candidate) => candidate.from === event.screenId && candidate.event === event.name);
    if (!route) return { status: 'unhandled', event, revisionId: revision.id };
    const screen = revision.screens[route.to];
    if (!screen) return { status: 'intent-needed', screenId: route.to, revisionId: revision.id };
    return { status: 'routed', screen, revisionId: revision.id };
  }

  public applyPatchText(source: string, branch = this.document.defaultBranch): FlowRevision { return this.applyPatch(FlowPatchCodec.fromText(source), branch); }

  public applyPatch(patch: FlowPatch, branch = this.document.defaultBranch): FlowRevision {
    if (!this.canExtend(patch)) throw new Error('Flow extension is not permitted by host policy.');
    const patchValidation = validateFlowPatch(patch, this.validation);
    if (!patchValidation.valid) throw new Error(`Patch rejected: ${patchValidation.issues.map((issue) => issue.message).join(' ')}`);
    const parent = this.currentRevision(branch);
    const screens = structuredClone(parent.screens);
    for (const id of patch.removeScreens ?? []) delete screens[id];
    for (const screen of patch.upsertScreens ?? []) screens[screen.id] = structuredClone(screen);
    const routes = structuredClone(patch.routes ?? parent.routes);
    const revision: FlowRevision = {
      id: this.createId(), parentIds: [parent.id], createdAt: this.now().toISOString(),
      summary: patch.summary, screens, routes
    };
    const next = structuredClone(this.document);
    next.revisions.push(revision);
    next.branches[branch] = revision.id;
    const checked = validateFlowDocument(next, this.validation);
    if (!checked.valid) throw new Error(`Patch rejected: ${checked.issues.map((issue) => issue.message).join(' ')}`);
    this.document = next;
    return structuredClone(revision);
  }

  public createBranch(name: string, fromRevisionId = this.currentRevision().id): void {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(name)) throw new Error('Branch name must be a valid identifier.');
    if (!this.document.revisions.some((revision) => revision.id === fromRevisionId)) throw new Error(`Unknown revision '${fromRevisionId}'.`);
    if (Object.prototype.hasOwnProperty.call(this.document.branches, name)) throw new Error(`Branch '${name}' already exists.`);
    this.document.branches[name] = fromRevisionId;
  }

  public restore(revisionId: string, branch = this.document.defaultBranch, summary = `Restore ${revisionId}`): FlowRevision {
    const source = this.document.revisions.find((revision) => revision.id === revisionId);
    if (!source) throw new Error(`Unknown revision '${revisionId}'.`);
    const parent = this.currentRevision(branch);
    const restored: FlowRevision = {
      id: this.createId(), parentIds: [parent.id], createdAt: this.now().toISOString(),
      summary, screens: structuredClone(source.screens), routes: structuredClone(source.routes)
    };
    const next = structuredClone(this.document);
    next.revisions.push(restored);
    next.branches[branch] = restored.id;
    const checked = validateFlowDocument(next, this.validation);
    if (!checked.valid) throw new Error(`Restore rejected: ${checked.issues.map((issue) => issue.message).join(' ')}`);
    this.document = next;
    return structuredClone(restored);
  }

  public static create(flowId: string, screens: FlowScreen[], routes: FlowRevision['routes'] = [], options: FlowRuntimeOptions = {}): FlowRuntime {
    if (!flowId.trim() || screens.length === 0) throw new Error('Flow id and at least one screen are required.');
    const now = options.now ?? (() => new Date());
    const createId = options.createId ?? (() => `rev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
    const revision: FlowRevision = {
      id: createId(), parentIds: [], createdAt: now().toISOString(), summary: 'Initial flow',
      screens: Object.fromEntries(screens.map((screen) => [screen.id, structuredClone(screen)])), routes: structuredClone(routes)
    };
    return new FlowRuntime({ format: FLOW_FORMAT, version: FLOW_VERSION, id: flowId, defaultBranch: 'main', branches: { main: revision.id }, revisions: [revision] }, options);
  }

  public static importLegacyIntent(intent: string, flowId = 'imported-flow'): LegacyImportResult {
    const ast: ASTNode[] = new LayoutParser().parse(intent).nodes;
    const warnings = ['Imported as a single-screen V2 flow; review any unsupported or malformed legacy tokens.'];
    const runtime = FlowRuntime.create(flowId, [{ id: 'main', title: 'Main', intent }]);
    return { document: runtime.snapshot(), warnings, ast };
  }
}
