import { AgentOutputValidator, type ValidationOptions } from '../agent/validator.js';
import { isValidActionName } from '../agent/schema.js';
import { FLOW_FORMAT, FLOW_VERSION, type FlowDocument, type FlowValidationResult } from './types.js';

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value);
const hasOwn = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);
const issue = (issues: FlowValidationResult['issues'], code: string, message: string) => issues.push({ code, message });

export function validateFlowDocument(value: unknown, options: ValidationOptions = {}): FlowValidationResult {
  const issues: FlowValidationResult['issues'] = [];
  try {
    if (!isRecord(value)) return { valid: false, issues: [{ code: 'flow.type', message: 'Flow must be a JSON object.' }] };
    if (new TextEncoder().encode(JSON.stringify(value)).byteLength > 4_194_304) return { valid: false, issues: [{ code: 'flow.size', message: 'Flow document exceeds the 4 MiB safety limit.' }] };
    const flow = value as Partial<FlowDocument>;
    if (flow.format !== FLOW_FORMAT) issue(issues, 'flow.format', `Expected format '${FLOW_FORMAT}'.`);
    if (flow.version !== FLOW_VERSION) issue(issues, 'flow.version', `Only flow version ${FLOW_VERSION} is supported.`);
    if (!validId(flow.id)) issue(issues, 'flow.id', 'Flow id must be a valid identifier of at most 128 characters.');
    if (!isRecord(flow.branches)) issue(issues, 'flow.branches', 'Branches must be an object mapping branch names to revision ids.');
    if (typeof flow.defaultBranch !== 'string' || !flow.defaultBranch.trim() || !isRecord(flow.branches) || !hasOwn(flow.branches, flow.defaultBranch)) {
      issue(issues, 'flow.branch.default', 'Default branch must point to a declared branch.');
    }
    if (!Array.isArray(flow.revisions) || flow.revisions.length === 0 || flow.revisions.length > 10_000) {
      issue(issues, 'flow.revisions', 'Flow must contain between 1 and 10000 revisions.');
      return { valid: false, issues };
    }
    const revisions = new Map<string, Record<string, unknown>>();
    for (let index = 0; index < flow.revisions.length; index++) {
      const revision: unknown = flow.revisions[index];
      if (!isRecord(revision)) { issue(issues, 'revision.shape', `Revision at index ${index} must be an object.`); continue; }
      if (!validId(revision.id) || revisions.has(revision.id)) { issue(issues, 'revision.id', 'Revision ids must be valid, present, and unique.'); continue; }
      revisions.set(revision.id, revision);
    }
    for (const revision of revisions.values()) {
      const id = String(revision.id);
      if (!Array.isArray(revision.parentIds) || revision.parentIds.some((parent) => !validId(parent))) issue(issues, 'revision.parents', `Revision '${id}' must contain a parentIds array of valid ids.`);
      else {
        if (new Set(revision.parentIds).size !== revision.parentIds.length) issue(issues, 'revision.parents.duplicate', `Revision '${id}' has duplicate parent ids.`);
        for (const parent of revision.parentIds) if (!revisions.has(parent)) issue(issues, 'revision.parent', `Revision '${id}' refers to missing parent '${parent}'.`);
      }
      if (typeof revision.createdAt !== 'string' || !Number.isFinite(Date.parse(revision.createdAt))) issue(issues, 'revision.createdAt', `Revision '${id}' has an invalid timestamp.`);
      if (typeof revision.summary !== 'string' || revision.summary.length > 2048) issue(issues, 'revision.summary', `Revision '${id}' needs a summary of at most 2048 characters.`);
      if (!isRecord(revision.screens) || Object.keys(revision.screens).length === 0 || Object.keys(revision.screens).length > 1000) {
        issue(issues, 'revision.screens', `Revision '${id}' must contain between 1 and 1000 screens.`);
      } else for (const [key, rawScreen] of Object.entries(revision.screens)) {
        if (!validId(key) || !isRecord(rawScreen) || rawScreen.id !== key || typeof rawScreen.intent !== 'string' || !rawScreen.intent.trim() || (rawScreen.title !== undefined && (typeof rawScreen.title !== 'string' || rawScreen.title.length > 512))) {
          issue(issues, 'screen.shape', `Screen '${key}' needs a matching id, optional bounded title, and non-empty intent string.`);
          continue;
        }
        const result = AgentOutputValidator.validate(rawScreen.intent, options);
        if (!result.valid) issue(issues, 'screen.intent', `Screen '${key}' has invalid intent: ${result.errors.join(' ')}`);
      }
      if (!Array.isArray(revision.routes) || revision.routes.length > 10_000) {
        issue(issues, 'revision.routes', `Revision '${id}' routes must be an array of at most 10000 entries.`);
        continue;
      }
      const screenMap = isRecord(revision.screens) ? revision.screens : {};
      const routeKeys = new Set<string>();
      for (const rawRoute of revision.routes) {
        if (!isRecord(rawRoute)) { issue(issues, 'route.shape', `Revision '${id}' contains a malformed route.`); continue; }
        const { from, event, to } = rawRoute;
        if (!validId(from) || typeof event !== 'string' || !isValidActionName(event) || !validId(to)) {
          issue(issues, 'route.shape', `Revision '${id}' contains an incomplete or invalid route.`); continue;
        }
        const key = `${from}\u0000${event}`;
        if (routeKeys.has(key)) issue(issues, 'route.duplicate', `Revision '${id}' has duplicate route for '${from}' + '${event}'.`);
        routeKeys.add(key);
        if (!hasOwn(screenMap, from)) issue(issues, 'route.source', `Route source '${from}' does not exist in revision '${id}'.`);
        if (!hasOwn(screenMap, to)) issue(issues, 'route.target', `Route target '${to}' does not exist in revision '${id}'.`);
      }
    }
    // Revision parents form a DAG; cycles make branch restore semantics ambiguous.
    const visiting = new Set<string>(), visited = new Set<string>();
    const visit = (id: string) => {
      if (visiting.has(id)) { issue(issues, 'revision.cycle', `Revision parent links contain a cycle at '${id}'.`); return; }
      if (visited.has(id)) return;
      visiting.add(id);
      const parents = revisions.get(id)?.parentIds;
      if (Array.isArray(parents)) for (const parent of parents) if (typeof parent === 'string' && revisions.has(parent)) visit(parent);
      visiting.delete(id); visited.add(id);
    };
    for (const id of revisions.keys()) visit(id);
    if (isRecord(flow.branches)) for (const [branch, head] of Object.entries(flow.branches)) {
      if (!validId(branch) || !validId(head) || !revisions.has(head)) issue(issues, 'branch.head', `Branch '${branch}' refers to an invalid or missing revision '${String(head)}'.`);
    }
    return { valid: issues.length === 0, issues };
  } catch (error) {
    return { valid: false, issues: [...issues, { code: 'flow.malformed', message: `Malformed flow document: ${error instanceof Error ? error.message : 'unsupported object shape'}.` }] };
  }
}

export function validateFlowPatch(value: unknown, options: ValidationOptions = {}): FlowValidationResult {
  const issues: FlowValidationResult['issues'] = [];
  try {
    if (!isRecord(value)) return { valid: false, issues: [{ code: 'patch.type', message: 'Patch must be a JSON object.' }] };
    if (typeof value.summary !== 'string' || !value.summary.trim() || value.summary.length > 2048) issue(issues, 'patch.summary', 'Patch summary is required and must be at most 2048 characters.');
    const upserts = value.upsertScreens === undefined ? [] : value.upsertScreens;
    const removals = value.removeScreens === undefined ? [] : value.removeScreens;
    const routes = value.routes === undefined ? undefined : value.routes;
    if (!Array.isArray(upserts) || !Array.isArray(removals) || (routes !== undefined && !Array.isArray(routes))) {
      issue(issues, 'patch.shape', 'Patch screens, removals, and routes must be arrays when supplied.');
      return { valid: false, issues };
    }
    if (!upserts.length && !removals.length && routes === undefined) issue(issues, 'patch.empty', 'Patch must contain at least one change.');
    const screenIds = new Set<string>();
    for (const rawScreen of upserts) {
      if (!isRecord(rawScreen) || !validId(rawScreen.id) || typeof rawScreen.intent !== 'string' || !rawScreen.intent.trim() || (rawScreen.title !== undefined && (typeof rawScreen.title !== 'string' || rawScreen.title.length > 512))) {
        issue(issues, 'patch.screen', 'Patch screen must have a valid id, optional bounded title, and non-empty intent.'); continue;
      }
      if (screenIds.has(rawScreen.id)) issue(issues, 'patch.screen.duplicate', `Patch contains duplicate screen '${rawScreen.id}'.`);
      screenIds.add(rawScreen.id);
      const result = AgentOutputValidator.validate(rawScreen.intent, options);
      if (!result.valid) issue(issues, 'patch.intent', `Screen '${rawScreen.id}' has invalid intent: ${result.errors.join(' ')}`);
    }
    const removed = new Set<string>();
    for (const id of removals) {
      if (!validId(id)) issue(issues, 'patch.remove', 'Removed screen ids must be valid identifiers.');
      else if (removed.has(id)) issue(issues, 'patch.remove.duplicate', `Patch removes screen '${id}' more than once.`);
      else removed.add(id);
    }
    if (routes !== undefined) {
      const routeKeys = new Set<string>();
      for (const rawRoute of routes) {
        if (!isRecord(rawRoute) || !validId(rawRoute.from) || typeof rawRoute.event !== 'string' || !isValidActionName(rawRoute.event) || !validId(rawRoute.to)) {
          issue(issues, 'patch.route', 'Patch routes need valid source, event, and target identifiers.'); continue;
        }
        const key = `${rawRoute.from}\u0000${rawRoute.event}`;
        if (routeKeys.has(key)) issue(issues, 'patch.route.duplicate', `Patch contains duplicate route '${rawRoute.from}' + '${rawRoute.event}'.`);
        routeKeys.add(key);
      }
    }
    return { valid: issues.length === 0, issues };
  } catch (error) {
    return { valid: false, issues: [...issues, { code: 'patch.malformed', message: `Malformed flow patch: ${error instanceof Error ? error.message : 'unsupported object shape'}.` }] };
  }
}
