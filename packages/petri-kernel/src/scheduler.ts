import {
  assertTokenByteLimit,
  type BlockErrorPatch,
  type PaidFeature,
  type TokenEnvelope,
  type TransitionLane,
  type TransitionStatus,
} from './contracts.js';
import type { EntitlementGate, PetriStoreAdapter, PetriTransitionRecord } from './interfaces.js';

export type TerminalTransitionStatus = Extract<TransitionStatus, 'done' | 'failed' | 'timeout' | 'cancelled'>;

export interface TransitionContext {
  store: PetriStoreAdapter;
  transition: PetriTransitionRecord;
  signal: AbortSignal;
  entitlementGate?: EntitlementGate;
}

export type TransitionHandler = (ctx: TransitionContext) => Promise<Record<string, unknown> | null | void>;
export type TransitionHandlerRegistry = Record<string, TransitionHandler>;
export interface ExecuteTransitionOptions {
  entitlementGate?: EntitlementGate;
  timeoutMs?: number;
}

const PAID_LANE_FEATURE: Partial<Record<TransitionLane, PaidFeature>> = {
  compute_paid: 'serverless_notebooks',
  ontology_paid: 'nvidia_auto_ontology',
};
const TERMINAL = new Set<TransitionStatus>(['done', 'failed', 'timeout', 'cancelled']);

function extractEnvelope(t: PetriTransitionRecord): TokenEnvelope {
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

function mapErrorToPatch(
  t: PetriTransitionRecord,
  err: unknown
): { patch: BlockErrorPatch; status: 'failed' | 'timeout' } {
  const e = err as { status?: number; statusCode?: number; code?: string; name?: string };
  const env = extractEnvelope(t);
  const blockId = typeof t.inputTokenJson?.blockId === 'string' && t.inputTokenJson.blockId ? t.inputTokenJson.blockId : t.branchId;
  const forbidden = e?.status === 403 || e?.statusCode === 403 || e?.code === 'FORBIDDEN' || e?.code === 'CONNECTOR_FORBIDDEN';
  const timedOut = e?.name === 'AbortError' || e?.name === 'TimeoutError' || e?.code === 'ETIMEDOUT' || e?.code === 'TRANSITION_TIMEOUT';
  const errorCode = forbidden ? 'CONNECTOR_FORBIDDEN' : timedOut ? 'TRANSITION_TIMEOUT' : e?.code === 'SANDBOX_ERROR' ? 'SANDBOX_ERROR' : 'CONNECTOR_FAILED';
  const userMessage = forbidden
    ? 'Access to this data source was denied. Please check permissions and try again.'
    : timedOut
      ? 'This item took longer than expected to load. Please try again in a moment.'
      : 'We could not finish loading this item right now. Please try again in a moment.';
  return {
    status: timedOut ? 'timeout' : 'failed',
    patch: { ...env, kind: 'block_error_patch', blockId, errorCode, userMessage, retryable: !forbidden },
  };
}

/** Atomically claims one pending transition for the given worker and lanes. */
export async function claimTransition(
  store: PetriStoreAdapter,
  workerId: string,
  lanes: TransitionLane[],
  leaseDurationMs = 30_000
): Promise<PetriTransitionRecord | null> {
  return lanes.length === 0 ? null : store.claimNextTransition(lanes, workerId, leaseDurationMs);
}

/** Enforces token byte limits, completes a transition with lease fencing, and advances join if ready. */
export async function commitToken(
  store: PetriStoreAdapter,
  transition: PetriTransitionRecord,
  outputToken: Record<string, unknown> | null,
  status: TerminalTransitionStatus = 'done'
): Promise<boolean> {
  if (outputToken !== null) assertTokenByteLimit(outputToken);
  const committed = await store.completeTransitionFenced({
    transitionId: transition.transitionId,
    leaseOwner: transition.leaseOwner ?? '',
    leaseGeneration: transition.leaseGeneration,
    status,
    outputTokenJson: outputToken,
  });
  if (committed && transition.joinKey && transition.name !== 'join_commit') {
    await checkJoin(store, transition.runId, transition.joinKey);
  }
  return committed;
}

/** Enqueues the idempotent `join_commit` transition once all non-join siblings reach terminal status. */
export async function checkJoin(
  store: PetriStoreAdapter,
  runId: string,
  joinKey: string
): Promise<PetriTransitionRecord | null> {
  const siblings = await store.listRunJoinSiblings(runId, joinKey);
  if (siblings.some((s) => s.name === 'join_commit')) return null;
  const branches = siblings.filter((s) => s.name !== 'join_commit');
  if (branches.length === 0 || !branches.every((b) => TERMINAL.has(b.status))) return null;

  const layoutInits: Record<string, unknown>[] = [];
  const blockPatches: Record<string, unknown>[] = [];
  const blockErrorPatches: Record<string, unknown>[] = [];
  for (const { outputTokenJson: out } of branches) {
    if (out?.kind === 'layout_init') layoutInits.push(out);
    else if (out?.kind === 'block_patch') blockPatches.push(out);
    else if (out?.kind === 'block_error_patch') blockErrorPatches.push(out);
  }
  const first = branches[0];
  const inputTokenJson: Record<string, unknown> = {
    ...extractEnvelope(first),
    kind: 'join_commit_input',
    joinKey,
    layoutInits,
    blockPatches,
    blockErrorPatches,
    branchCount: branches.length,
  };
  assertTokenByteLimit(inputTokenJson);
  return store.ensureJoinTransition({
    runId, spaceId: first.spaceId, tenantId: first.tenantId,
    branchId: `${joinKey}:join`, joinKey, lane: 'build',
    inputTokenJson, expiresAt: new Date(Date.now() + 30_000),
  });
}

/** Executes a claimed transition with entitlement gating, timeout/error mapping, and fenced commit. */
export async function executeTransition(
  store: PetriStoreAdapter,
  transition: PetriTransitionRecord,
  registry: TransitionHandlerRegistry,
  options: ExecuteTransitionOptions = {}
): Promise<boolean> {
  const paidFeature = PAID_LANE_FEATURE[transition.lane];
  const env = extractEnvelope(transition);
  if (paidFeature && options.entitlementGate) {
    const check = await options.entitlementGate.checkFeature(transition.tenantId, env.actorId, paidFeature);
    if (!check.allowed) {
      if (transition.spaceId) {
        await store.appendSpaceEvent({
          spaceId: transition.spaceId, tenantId: transition.tenantId, runId: transition.runId,
          actorUserId: env.actorId, eventType: 'UPGRADE_REQUIRED',
          payloadJson: { ...(check.upgradeCard ?? {}), feature: paidFeature },
        });
      }
      return commitToken(store, transition, { kind: 'cancelled', reason: 'upgrade_required', feature: paidFeature }, 'cancelled');
    }
  }
  const handler = registry[transition.name];
  if (!handler) {
    const { patch } = mapErrorToPatch(transition, new Error('Handler unavailable'));
    return commitToken(store, transition, patch, 'failed');
  }
  const remaining = Math.max(1, transition.expiresAt.getTime() - Date.now());
  const timeoutMs = options.timeoutMs ? Math.min(options.timeoutMs, remaining) : remaining;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(Object.assign(new Error('Transition timed out'), { name: 'TimeoutError' })), timeoutMs);
  try {
    const result = await Promise.race([
      handler({ store, transition, signal: ac.signal, entitlementGate: options.entitlementGate }),
      new Promise<never>((_, reject) => ac.signal.addEventListener('abort', () => reject(ac.signal.reason), { once: true })),
    ]);
    return await commitToken(store, transition, result ?? null, 'done');
  } catch (err) {
    const { patch, status } = mapErrorToPatch(transition, err);
    return commitToken(store, transition, patch, status);
  } finally {
    clearTimeout(timer);
  }
}

/** Sweeps expired pending/claimed transitions as timeout and advances any blocked joins. */
export async function sweepExpiredTransitions(store: PetriStoreAdapter, now = new Date()): Promise<PetriTransitionRecord[]> {
  const expired = await store.sweepExpired(now);
  const seen = new Set<string>();
  for (const t of expired) {
    if (!t.joinKey || t.name === 'join_commit') continue;
    const key = `${t.runId}::${t.joinKey}`;
    if (!seen.has(key)) {
      seen.add(key);
      await checkJoin(store, t.runId, t.joinKey);
    }
  }
  return expired;
}
