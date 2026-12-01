import type { ActionCapabilityRegistry } from '../agent/action-capabilities.js';
import { isValidActionName } from '../agent/schema.js';

export const FLOW_GRAPH_FORMAT = 'agent-interface-flow-graph' as const;
export const FLOW_GRAPH_SCHEMA_VERSION = 1 as const;

export type JSONValue = null | boolean | number | string | JSONValue[] | { [key: string]: JSONValue };
export interface ActiveFlowPointer {
  flowId: string;
  revisionId: string;
  screenId: string;
  screenIds: string[];
  selectionId: string;
  updatedAt: string;
}
export interface FlowActionNode {
  id: string;
  kind: 'action';
  invocationId?: string;
  flowId: string;
  revisionId: string;
  screenId: string;
  componentId: string;
  actionName: string;
  timestamp: string;
}
export interface FlowOutputNode {
  id: string;
  kind: 'output';
  value: JSONValue;
  sourceActionId: string;
  createdAt: string;
  expiresAt: string;
}
export interface FlowSelectionNode {
  id: string;
  kind: 'selection';
  flowId: string;
  revisionId: string;
  screenId: string;
  timestamp: string;
}
export interface FlowGraphEdge { fromId: string; toId: string; kind: 'action-output' | 'action-selection'; }
export interface FlowOutputTombstone {
  id: string;
  sourceActionId: string;
  expiresAt: string;
  deletedAt: string;
  reason: 'expired';
}
export interface FlowGraphSnapshot {
  format: typeof FLOW_GRAPH_FORMAT;
  schemaVersion: typeof FLOW_GRAPH_SCHEMA_VERSION;
  revision: number;
  activeFlow: ActiveFlowPointer | null;
  actions: FlowActionNode[];
  outputs: FlowOutputNode[];
  selections: FlowSelectionNode[];
  edges: FlowGraphEdge[];
  tombstones: FlowOutputTombstone[];
}

/** Implement this with the host's durable, user-isolated storage. Commits must be atomic CAS. */
export interface FlowGraphStorageAdapter {
  load(): Promise<FlowGraphSnapshot | null>;
  commit(expectedRevision: number, next: FlowGraphSnapshot): Promise<void>;
  /** Atomically persist the pruned snapshot after verifying all expired output values are gone. */
  purgeExpiredOutputs(expectedRevision: number, next: FlowGraphSnapshot, now: string): Promise<void>;
}

export interface FlowGraphRuntimeOptions {
  now?: () => Date;
  createId?: () => string;
  maxOutputBytes?: number;
}
export interface FlowGraphCompactionResult {
  actionsRemoved: number;
  selectionsRemoved: number;
  tombstonesRemoved: number;
}
export interface FlowGraphCompaction {
  snapshot: FlowGraphSnapshot;
  result: FlowGraphCompactionResult;
  changed: boolean;
}
export interface RecordActionInput {
  invocationId?: string;
  flowId: string;
  revisionId: string;
  screenId: string;
  componentId: string;
  actionName: string;
  timestamp?: string;
}
export interface SetActiveFlowInput {
  flowId: string;
  revisionId: string;
  screenId: string;
  screenIds: string[];
  sourceActionId?: string;
  timestamp?: string;
}

const emptySnapshot = (): FlowGraphSnapshot => ({ format: FLOW_GRAPH_FORMAT, schemaVersion: FLOW_GRAPH_SCHEMA_VERSION, revision: 0, activeFlow: null, actions: [], outputs: [], selections: [], edges: [], tombstones: [] });
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value);
const iso = (value: string) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const clone = <T>(value: T): T => structuredClone(value);
const hasExactKeys = (object: Record<string, unknown>, expected: string[]) => Object.keys(object).sort().join('\u0000') === [...expected].sort().join('\u0000');

function isJSONValue(value: unknown, depth = 0): value is JSONValue {
  if (depth > 64) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => isJSONValue(item, depth + 1));
  if (!isRecord(value)) return false;
  return Object.entries(value).every(([key, item]) => key !== '__proto__' && key !== 'constructor' && isJSONValue(item, depth + 1));
}

export function validateFlowGraphSnapshot(value: unknown): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  try {
    if (!isRecord(value)) return { valid: false, issues: ['Graph snapshot must be an object.'] };
    if (value.format !== FLOW_GRAPH_FORMAT || value.schemaVersion !== FLOW_GRAPH_SCHEMA_VERSION) issues.push('Graph format or schema version is unsupported.');
    if (!Number.isSafeInteger(value.revision) || Number(value.revision) < 0) issues.push('Graph revision must be a non-negative safe integer.');
    for (const key of ['actions', 'outputs', 'selections', 'edges', 'tombstones']) if (!Array.isArray(value[key])) issues.push(`Graph '${key}' must be an array.`);
    if (issues.length) return { valid: false, issues };
    const ids = new Set<string>();
    const actionIds = new Set<string>();
    const outputIds = new Set<string>();
    const selectionIds = new Set<string>();
    const selectionsById = new Map<string, FlowSelectionNode>();
    for (const raw of value.actions as unknown[]) {
      if (!isRecord(raw) || !(hasExactKeys(raw, ['id', 'kind', 'flowId', 'revisionId', 'screenId', 'componentId', 'actionName', 'timestamp']) || hasExactKeys(raw, ['id', 'kind', 'invocationId', 'flowId', 'revisionId', 'screenId', 'componentId', 'actionName', 'timestamp'])) || raw.kind !== 'action' || !isId(raw.id) || (raw.invocationId !== undefined && !isId(raw.invocationId)) || !isId(raw.flowId) || !isId(raw.revisionId) || !isId(raw.screenId) || !isId(raw.componentId) || typeof raw.actionName !== 'string' || !isValidActionName(raw.actionName) || !iso(String(raw.timestamp))) {
        issues.push('Graph contains an invalid action node or action node contains disallowed fields.'); continue;
      }
      if (ids.has(raw.id)) issues.push(`Graph node id '${raw.id}' is duplicated.`);
      ids.add(raw.id); actionIds.add(raw.id);
    }
    for (const raw of value.outputs as unknown[]) {
      if (!isRecord(raw) || !hasExactKeys(raw, ['id', 'kind', 'value', 'sourceActionId', 'createdAt', 'expiresAt']) || raw.kind !== 'output' || !isId(raw.id) || !isId(raw.sourceActionId) || !isJSONValue(raw.value) || !iso(String(raw.createdAt)) || !iso(String(raw.expiresAt)) || Date.parse(String(raw.expiresAt)) <= Date.parse(String(raw.createdAt))) {
        issues.push('Graph contains an invalid output node.'); continue;
      }
      if (ids.has(raw.id)) issues.push(`Graph node id '${raw.id}' is duplicated.`);
      ids.add(raw.id); outputIds.add(raw.id);
      if (!actionIds.has(String(raw.sourceActionId))) issues.push(`Output '${raw.id}' refers to missing source action '${raw.sourceActionId}'.`);
    }
    for (const raw of value.selections as unknown[]) {
      if (!isRecord(raw) || !hasExactKeys(raw, ['id', 'kind', 'flowId', 'revisionId', 'screenId', 'timestamp']) || raw.kind !== 'selection' || !isId(raw.id) || !isId(raw.flowId) || !isId(raw.revisionId) || !isId(raw.screenId) || !iso(String(raw.timestamp))) {
        issues.push('Graph contains an invalid flow selection node.'); continue;
      }
      if (ids.has(raw.id)) issues.push(`Graph node id '${raw.id}' is duplicated.`);
      ids.add(raw.id); selectionIds.add(raw.id); selectionsById.set(raw.id, raw as unknown as FlowSelectionNode);
    }
    const tombstoneIds = new Set<string>();
    for (const raw of value.tombstones as unknown[]) {
      if (!isRecord(raw) || !hasExactKeys(raw, ['id', 'sourceActionId', 'expiresAt', 'deletedAt', 'reason']) || !isId(raw.id) || !isId(raw.sourceActionId) || !iso(String(raw.expiresAt)) || !iso(String(raw.deletedAt)) || raw.reason !== 'expired') {
        issues.push('Graph contains an invalid value-free output tombstone.'); continue;
      }
      if (ids.has(raw.id) || tombstoneIds.has(raw.id)) issues.push(`Tombstone id '${raw.id}' is duplicated.`);
      tombstoneIds.add(raw.id);
      if (!actionIds.has(String(raw.sourceActionId))) issues.push(`Tombstone '${raw.id}' refers to a missing source action.`);
    }
    const edges = new Set<string>();
    for (const raw of value.edges as unknown[]) {
      if (!isRecord(raw) || !hasExactKeys(raw, ['fromId', 'toId', 'kind']) || !isId(raw.fromId) || !isId(raw.toId) || !['action-output', 'action-selection'].includes(String(raw.kind))) { issues.push('Graph contains an invalid edge.'); continue; }
      const key = `${raw.fromId}\u0000${raw.toId}\u0000${raw.kind}`;
      if (edges.has(key)) issues.push(`Graph edge '${key}' is duplicated.`);
      edges.add(key);
      const targetExists = raw.kind === 'action-output' ? outputIds.has(raw.toId) || tombstoneIds.has(raw.toId) : selectionIds.has(raw.toId);
      if (!actionIds.has(raw.fromId) || !targetExists) issues.push(`Graph edge '${key}' refers to a missing or wrong-kind node.`);
    }
    if (value.activeFlow !== null) {
      const active = value.activeFlow;
      if (!isRecord(active) || !hasExactKeys(active, ['flowId', 'revisionId', 'screenId', 'screenIds', 'selectionId', 'updatedAt']) || !isId(active.flowId) || !isId(active.revisionId) || !isId(active.screenId) || !Array.isArray(active.screenIds) || !active.screenIds.length || !active.screenIds.every(isId) || !active.screenIds.includes(active.screenId) || !selectionIds.has(String(active.selectionId)) || !iso(String(active.updatedAt))) issues.push('Active flow pointer is invalid.');
      else {
        const selection = selectionsById.get(String(active.selectionId));
        if (!selection || selection.flowId !== active.flowId || selection.revisionId !== active.revisionId || selection.screenId !== active.screenId) issues.push('Active flow pointer does not match its selection node.');
      }
    }
    return { valid: issues.length === 0, issues };
  } catch (error) { return { valid: false, issues: [...issues, `Malformed graph snapshot: ${error instanceof Error ? error.message : 'unknown error'}.`] }; }
}

/** Test/demo implementation only. It serializes compare-and-swap writes in memory. */
export class InMemoryFlowGraphStorageAdapter implements FlowGraphStorageAdapter {
  private snapshot: FlowGraphSnapshot | null = null;
  public async load(): Promise<FlowGraphSnapshot | null> { return this.snapshot ? clone(this.snapshot) : null; }
  public async commit(expectedRevision: number, next: FlowGraphSnapshot): Promise<void> { this.commitChecked(expectedRevision, next); }
  public async purgeExpiredOutputs(expectedRevision: number, next: FlowGraphSnapshot, now: string): Promise<void> {
    if (next.outputs.some((output) => Date.parse(output.expiresAt) <= Date.parse(now))) throw new Error('Purge commit must not retain expired output values.');
    this.commitChecked(expectedRevision, next);
  }
  private commitChecked(expectedRevision: number, next: FlowGraphSnapshot): void {
    const currentRevision = this.snapshot?.revision ?? 0;
    if (currentRevision !== expectedRevision || next.revision !== expectedRevision + 1) throw new Error('Flow graph storage conflict: expected revision changed.');
    const validation = validateFlowGraphSnapshot(next);
    if (!validation.valid) throw new Error(`Invalid graph commit: ${validation.issues.join(' ')}`);
    this.snapshot = clone(next);
  }
}

/** Pure snapshot compaction helper for hosts that maintain a graph outside this runtime. */
export function compactFlowGraphSnapshot(value: FlowGraphSnapshot, olderThan: string): FlowGraphCompaction {
  if (!iso(olderThan)) throw new Error('Graph history cutoff must be a valid timestamp.');
  const validation = validateFlowGraphSnapshot(value);
  if (!validation.valid) throw new Error(`Cannot compact graph history: ${validation.issues.join(' ')}`);
  const cutoff = Date.parse(olderThan);
  const next = clone(value);
  const oldTombstoneIds = new Set(next.tombstones.filter((node) => Date.parse(node.deletedAt) < cutoff).map((node) => node.id));
  next.tombstones = next.tombstones.filter((node) => !oldTombstoneIds.has(node.id));

  const oldSelectionIds = new Set(next.selections
    .filter((node) => node.id !== next.activeFlow?.selectionId && Date.parse(node.timestamp) < cutoff)
    .map((node) => node.id));
  next.selections = next.selections.filter((node) => !oldSelectionIds.has(node.id));

  const retainedOutputSources = new Set(next.outputs.map((node) => node.sourceActionId));
  const retainedTombstoneSources = new Set(next.tombstones.map((node) => node.sourceActionId));
  const actionsById = new Map(next.actions.map((action) => [action.id, action]));
  const activeSelectionEdges = next.activeFlow
    ? next.edges.filter((edge) => edge.kind === 'action-selection' && edge.toId === next.activeFlow!.selectionId)
    : [];
  let latestActiveAction: FlowActionNode | undefined;
  for (const edge of activeSelectionEdges) {
    const action = actionsById.get(edge.fromId);
    if (action && (!latestActiveAction || Date.parse(action.timestamp) > Date.parse(latestActiveAction.timestamp))) latestActiveAction = action;
  }
  const protectedActionIds = new Set([
    ...retainedOutputSources,
    ...retainedTombstoneSources,
    ...(latestActiveAction ? [latestActiveAction.id] : [])
  ]);
  const removedActionIds = new Set(next.actions
    .filter((node) => Date.parse(node.timestamp) < cutoff && !protectedActionIds.has(node.id))
    .map((node) => node.id));
  next.actions = next.actions.filter((node) => !removedActionIds.has(node.id));

  const retainedSelectionIds = new Set(next.selections.map((node) => node.id));
  const outputIds = new Set(next.outputs.map((node) => node.id));
  const tombstoneIds = new Set(next.tombstones.map((node) => node.id));
  next.edges = next.edges.filter((edge) => {
    if (removedActionIds.has(edge.fromId)) return false;
    if (edge.kind === 'action-output') return outputIds.has(edge.toId) || tombstoneIds.has(edge.toId);
    return retainedSelectionIds.has(edge.toId);
  });

  const result = {
    actionsRemoved: removedActionIds.size,
    selectionsRemoved: oldSelectionIds.size,
    tombstonesRemoved: oldTombstoneIds.size
  };
  const changed = result.actionsRemoved + result.selectionsRemoved + result.tombstonesRemoved > 0;
  if (!changed) return { snapshot: clone(value), result, changed };
  next.revision++;
  const nextValidation = validateFlowGraphSnapshot(next);
  if (!nextValidation.valid) throw new Error(`Cannot compact graph history: ${nextValidation.issues.join(' ')}`);
  return { snapshot: next, result, changed };
}

/** Separate linked runtime graph. It intentionally has no method accepting field/input values. */
export class FlowGraphRuntime {
  private snapshot: FlowGraphSnapshot;
  private readonly now: () => Date;
  private readonly createId: () => string;
  private readonly maxOutputBytes: number;
  private writeQueue: Promise<void> = Promise.resolve();

  private constructor(private readonly storage: FlowGraphStorageAdapter, private readonly actions: ActionCapabilityRegistry, snapshot: FlowGraphSnapshot, options: FlowGraphRuntimeOptions = {}) {
    const validation = validateFlowGraphSnapshot(snapshot);
    if (!validation.valid) throw new Error(`Invalid flow graph: ${validation.issues.join(' ')}`);
    this.snapshot = clone(snapshot);
    this.now = options.now ?? (() => new Date());
    this.createId = options.createId ?? (() => `graph_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`);
    this.maxOutputBytes = options.maxOutputBytes ?? 1_048_576;
  }

  public static async open(storage: FlowGraphStorageAdapter, actions: ActionCapabilityRegistry, options: FlowGraphRuntimeOptions = {}): Promise<FlowGraphRuntime> {
    const saved = await storage.load();
    return new FlowGraphRuntime(storage, actions, saved || emptySnapshot(), options);
  }
  public readSnapshot(): FlowGraphSnapshot { return clone(this.snapshot); }
  public isActionEnabled(name: string): boolean { return this.actions.isEnabled(name); }
  public enabledActionNames(): string[] { return this.actions.list(); }
  public isEnabled(name: string): boolean { return this.isActionEnabled(name); }
  public async flush(): Promise<void> { await this.writeQueue; }

  public recordAction(input: RecordActionInput): Promise<string> {
    if (!this.actions.isEnabled(input.actionName)) return Promise.reject(new Error(`Action '${input.actionName}' is not registered and enabled.`));
    if (![input.flowId, input.revisionId, input.screenId, input.componentId].every(isId) || (input.invocationId !== undefined && !isId(input.invocationId))) return Promise.reject(new Error('Action metadata contains an invalid identifier.'));
    const action: FlowActionNode = {
      id: this.createId(), kind: 'action', ...(input.invocationId ? { invocationId: input.invocationId } : {}), flowId: input.flowId, revisionId: input.revisionId,
      screenId: input.screenId, componentId: input.componentId, actionName: input.actionName,
      timestamp: input.timestamp ?? this.now().toISOString()
    };
    return this.update((next) => { next.actions.push(action); }).then(() => action.id);
  }

  public setActiveFlow(input: SetActiveFlowInput): Promise<void> {
    if (![input.flowId, input.revisionId, input.screenId].every(isId) || !Array.isArray(input.screenIds) || !input.screenIds.length || !input.screenIds.every(isId) || !input.screenIds.includes(input.screenId)) return Promise.reject(new Error('Active flow metadata is invalid.'));
    if (input.sourceActionId && !this.snapshot.actions.some((action) => action.id === input.sourceActionId)) return Promise.reject(new Error(`Unknown source action '${input.sourceActionId}'.`));
    const current = this.snapshot.activeFlow;
    if (current?.flowId === input.flowId && current.revisionId === input.revisionId && current.screenId === input.screenId && current.screenIds.join('\u0000') === input.screenIds.join('\u0000')) {
      if (!input.sourceActionId || this.snapshot.edges.some((edge) => edge.fromId === input.sourceActionId && edge.toId === current.selectionId && edge.kind === 'action-selection')) return Promise.resolve();
      return this.update((next) => { next.edges.push({ fromId: input.sourceActionId!, toId: current.selectionId, kind: 'action-selection' }); });
    }
    const selection: FlowSelectionNode = { id: this.createId(), kind: 'selection', flowId: input.flowId, revisionId: input.revisionId, screenId: input.screenId, timestamp: input.timestamp ?? this.now().toISOString() };
    return this.update((next) => {
      next.selections.push(selection);
      if (input.sourceActionId) next.edges.push({ fromId: input.sourceActionId, toId: selection.id, kind: 'action-selection' });
      next.activeFlow = { flowId: selection.flowId, revisionId: selection.revisionId, screenId: selection.screenId, screenIds: [...input.screenIds], selectionId: selection.id, updatedAt: selection.timestamp };
    });
  }

  public storeOutput(value: JSONValue, sourceActionId: string, expiresAt: string): Promise<string> {
    if (!this.snapshot.actions.some((action) => action.id === sourceActionId)) return Promise.reject(new Error(`Unknown source action '${sourceActionId}'.`));
    if (!iso(expiresAt) || Date.parse(expiresAt) <= this.now().getTime()) return Promise.reject(new Error('Output expiry must be a future timestamp.'));
    if (!isJSONValue(value)) return Promise.reject(new Error('Output value must be finite, acyclic JSON data.'));
    const bytes = new TextEncoder().encode(JSON.stringify(value)).byteLength;
    if (bytes > this.maxOutputBytes) return Promise.reject(new Error(`Output value exceeds the ${this.maxOutputBytes}-byte limit.`));
    const output: FlowOutputNode = { id: this.createId(), kind: 'output', value: clone(value), sourceActionId, createdAt: this.now().toISOString(), expiresAt };
    return this.update((next) => { next.outputs.push(output); next.edges.push({ fromId: sourceActionId, toId: output.id, kind: 'action-output' }); }).then(() => output.id);
  }

  /** Explicit ids and an independent host allowlist are both required for retrieval. */
  public async retrieveOutputs(ids: string[], allowedIds: ReadonlySet<string> | string[]): Promise<Array<{ id: string; value: JSONValue; sourceActionId: string; expiresAt: string }>> {
    if (!Array.isArray(ids) || !ids.length || ids.some((id) => !isId(id))) throw new Error('Output retrieval requires explicit valid node ids.');
    const allowed = allowedIds instanceof Set ? allowedIds : new Set(allowedIds);
    if (ids.some((id) => !allowed.has(id))) throw new Error('Output retrieval includes a node not allowlisted by the host.');
    await this.purgeExpiredOutputs();
    const result = ids.map((id) => {
      const node = this.snapshot.outputs.find((candidate) => candidate.id === id);
      if (!node || Date.parse(node.expiresAt) <= this.now().getTime()) throw new Error(`Output '${id}' is missing or expired.`);
      return { id: node.id, value: clone(node.value), sourceActionId: node.sourceActionId, expiresAt: node.expiresAt };
    });
    return result;
  }

  public async purgeExpiredOutputs(): Promise<number> {
    return this.enqueue(async () => {
      const now = this.now().toISOString();
      const expired = this.snapshot.outputs.filter((output) => Date.parse(output.expiresAt) <= Date.parse(now));
      if (!expired.length) return 0;
      const next = clone(this.snapshot);
      next.revision++;
      next.outputs = next.outputs.filter((output) => Date.parse(output.expiresAt) > Date.parse(now));
      for (const output of expired) next.tombstones.push({ id: output.id, sourceActionId: output.sourceActionId, expiresAt: output.expiresAt, deletedAt: now, reason: 'expired' });
      const validation = validateFlowGraphSnapshot(next);
      if (!validation.valid) throw new Error(`Cannot purge outputs: ${validation.issues.join(' ')}`);
      await this.storage.purgeExpiredOutputs(this.snapshot.revision, next, now);
      this.snapshot = next;
      return expired.length;
    });
  }

  /**
   * Prunes history older than the host's retention cutoff. Active flow state and
   * action metadata referenced by retained outputs/tombstones are preserved.
   * Hosts should purge expired outputs first, then call this on their schedule.
   */
  public compactHistory(olderThan: string): Promise<FlowGraphCompactionResult> {
    if (!iso(olderThan)) return Promise.reject(new Error('Graph history cutoff must be a valid timestamp.'));
    return this.enqueue(async () => {
      const compacted = compactFlowGraphSnapshot(this.snapshot, olderThan);
      if (!compacted.changed) return compacted.result;
      await this.storage.commit(this.snapshot.revision, compacted.snapshot);
      this.snapshot = compacted.snapshot;
      return compacted.result;
    });
  }

  private update(change: (next: FlowGraphSnapshot) => void): Promise<void> {
    return this.enqueue(async () => {
      const next = clone(this.snapshot); next.revision++;
      change(next);
      const validation = validateFlowGraphSnapshot(next);
      if (!validation.valid) throw new Error(`Graph update rejected: ${validation.issues.join(' ')}`);
      await this.storage.commit(this.snapshot.revision, next);
      this.snapshot = next;
    });
  }
  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.writeQueue.then(operation);
    this.writeQueue = result.then(() => undefined, () => undefined);
    return result;
  }
}
