import { randomUUID } from 'node:crypto';
import {
  CatalogOntologyProvider,
  DefaultEntitlementGate,
  PostgresRebacAuthzProvider,
  ReadOnlyConnectorRunner,
  SpaceCommandPayloadSchema,
  confirmOperation,
  createLaneTransitionHandlers,
  dispatchUtterance,
  drainRunTransitions,
  sweepExpiredTransitions,
} from '@space-mango/petri-kernel';
import { createPetriStoreAdapter } from './store-adapter.js';
import { createPgNotifyFanout } from './pg-fanout.js';
import { execQueryConnector } from '../v3/tools/query-connector.js';

const contextByStore = new WeakMap();
let fallbackContext = null;

function resolveActorIdentity(actor) {
  if (!actor) return { actorId: '', tenantId: '' };
  if (typeof actor === 'string') {
    return { actorId: actor.trim(), tenantId: '' };
  }
  const actorId = String(actor.id || actor.subject || actor.userId || '').trim();
  const tenantId = typeof actor.tenantId === 'string' ? actor.tenantId.trim() : '';
  return { actorId, tenantId };
}

async function resolveTenantId({ actorTenantId, spaceId, pool }) {
  if (actorTenantId) return actorTenantId;
  if (pool && spaceId) {
    try {
      const res = await pool.query(`SELECT tenant_id FROM public.spaces WHERE id = $1 LIMIT 1`, [spaceId]);
      if (res.rowCount > 0 && res.rows[0]?.tenant_id) {
        return String(res.rows[0].tenant_id);
      }
    } catch {
      // fall through to default tenant
    }
  }
  return 'tnt_default';
}

async function getLatestEventSeqSafe(petriStore, spaceId) {
  if (typeof petriStore.getLatestEventSeq === 'function') {
    return petriStore.getLatestEventSeq(spaceId);
  }
  let cursor = 0;
  for (;;) {
    const batch = await petriStore.listSpaceEventsAfter(spaceId, cursor, 1000);
    if (!batch || batch.length === 0) break;
    cursor = batch[batch.length - 1].eventSeq;
    if (batch.length < 1000) break;
  }
  return cursor;
}

function isSpaceNotFoundError(err) {
  return err?.code === 'SPACE_NOT_FOUND' || err?.status === 404;
}

function isSpaceForbiddenError(err) {
  return err?.code === 'FORBIDDEN' || err?.status === 403;
}

/**
 * Bridges `apps/fluid-workspace` Space membership and Card permissions (`spaceStore`)
 * into `PetriStoreAdapter` so `PostgresRebacAuthzProvider` reflects live Space ACLs.
 */
function createBridgedPetriStore({ baseStore, spaceStore }) {
  if (!spaceStore || typeof spaceStore.getSpace !== 'function') {
    return baseStore;
  }

  const lastActorBySpaceRole = new Map();
  const lastOwnerBySpace = new Map();
  const unsyncedCardPerms = new Map();

  async function getSpaceMembership({ spaceId, userId }) {
    try {
      const space = await spaceStore.getSpace({ id: userId }, spaceId);
      if (space && space.role) {
        lastActorBySpaceRole.set(`${spaceId}::${space.role}`, userId);
        if (space.role === 'owner') {
          lastOwnerBySpace.set(spaceId, userId);
        }
        return { role: space.role };
      }
    } catch (err) {
      if (isSpaceForbiddenError(err)) {
        return null;
      }
      if (!isSpaceNotFoundError(err)) {
        throw err;
      }
    }
    return baseStore.getSpaceMembership({ spaceId, userId });
  }

  async function setSpaceMember({ spaceId, userId, role, invitedBy = null }) {
    await baseStore.setSpaceMember({ spaceId, userId, role, invitedBy });
    const ownerId = invitedBy || lastOwnerBySpace.get(spaceId);
    if (!ownerId) return;
    try {
      if (role === 'none' || role === null) {
        await spaceStore.removeMember?.({ id: ownerId }, spaceId, userId);
      } else {
        try {
          await spaceStore.updateMemberRole?.({ id: ownerId }, spaceId, userId, { role });
        } catch {
          await spaceStore.addMember?.({ id: ownerId }, spaceId, { userId, role });
        }
      }
    } catch {
      // spaceStore may not manage synthetic test spaces or actor may not be owner
    }
  }

  async function listCardPermissions({ spaceId, role }) {
    const ownerId = lastOwnerBySpace.get(spaceId);
    const roleActorId = lastActorBySpaceRole.get(`${spaceId}::${role}`) ?? ownerId;

    if (roleActorId) {
      try {
        const space = await spaceStore.getSpace({ id: roleActorId }, spaceId);
        const cards = Array.isArray(space?.cards) ? space.cards : [];
        const byCard = new Map();

        if (space?.role === 'owner' && role !== 'owner') {
          for (const card of cards) {
            const access = card?.permissions?.[role] ?? 'none';
            byCard.set(card.id, access);
          }
        } else {
          for (const card of cards) {
            const access = card?.access || card?.permissions?.[role] || 'view';
            byCard.set(card.id, access);
          }
        }

        const prefix = `${spaceId}::`;
        for (const [key, access] of unsyncedCardPerms.entries()) {
          if (!key.startsWith(prefix)) continue;
          const [, cardId, permRole] = key.split('::');
          if (permRole === role) {
            byCard.set(cardId, access);
          }
        }

        return Array.from(byCard.entries()).map(([cardId, access]) => ({ cardId, access }));
      } catch (err) {
        if (!isSpaceNotFoundError(err) && !isSpaceForbiddenError(err)) {
          throw err;
        }
      }
    }

    return baseStore.listCardPermissions({ spaceId, role });
  }

  async function setCardPermission({ spaceId, cardId, role, access }) {
    await baseStore.setCardPermission({ spaceId, cardId, role, access });
    let synced = false;
    const ownerId = lastOwnerBySpace.get(spaceId);
    if (ownerId && typeof spaceStore.updateCardPermissions === 'function') {
      try {
        await spaceStore.updateCardPermissions({ id: ownerId }, spaceId, cardId, { [role]: access });
        synced = true;
      } catch {
        synced = false;
      }
    }
    const key = `${spaceId}::${cardId}::${role}`;
    if (synced) {
      unsyncedCardPerms.delete(key);
    } else {
      unsyncedCardPerms.set(key, access);
    }
  }

  return {
    ...baseStore,
    getSpaceMembership,
    setSpaceMember,
    listCardPermissions,
    setCardPermission,
  };
}

function createConnectorPoolComputeRunner(connectorRef, slaMs = 3000) {
  return {
    async hydrateBlock(input) {
      const skeletonProps =
        input?.skeletonProps && typeof input.skeletonProps === 'object' ? input.skeletonProps : {};
      const runner = new ReadOnlyConnectorRunner({
        slaMs,
        connectors: {
          '*': async (connId, params, signal) => {
            if (!connectorRef.connectorPool || connId === 'default') {
              return {
                rows: Array.isArray(skeletonProps.rows) ? skeletonProps.rows : [],
                summary: 'Ready',
              };
            }
            const actorId = input?.envelope?.actorId || '';
            const storedPrincipal = actorId ? connectorRef.principalsByActorId.get(actorId) : null;
            const resolvedPrincipal =
              storedPrincipal ||
              (typeof connectorRef.resolvePrincipal === 'function'
                ? connectorRef.resolvePrincipal(actorId, input)
                : null) ||
              (actorId ? { id: actorId } : null);

            const result = await execQueryConnector({
              actor: actorId ? { id: actorId } : null,
              principal: resolvedPrincipal,
              connectorPool: connectorRef.connectorPool,
              capOutput: false,
              throwOnError: true,
              signal,
              args: {
                connectorId: connId,
                operation:
                  typeof params?.operation === 'string'
                    ? params.operation
                    : typeof skeletonProps.operation === 'string'
                      ? skeletonProps.operation
                      : 'read',
                query: typeof params?.query === 'string' ? params.query : '',
                params: params && typeof params === 'object' ? params : {},
                fieldMap: params?.fieldMap ?? skeletonProps.fieldMap,
                limit: params?.limit ?? skeletonProps.limit,
              },
            });

            if (!result.ok) {
              const err = new Error(result.message || `Connector ${connId} failed.`);
              err.status = result.status || (result.error === 'CONNECTOR_FORBIDDEN' ? 403 : 502);
              err.code = result.error;
              throw err;
            }
            if (!result.connected) {
              return {
                connected: false,
                rows: [],
                items: [],
                summary: result.message || `${connId} is not connected.`,
              };
            }
            return {
              connected: true,
              rows: result.items,
              items: result.items,
              ...(result.data !== null && result.data !== undefined ? { data: result.data } : {}),
              summary: result.message || 'Ready',
            };
          },
        },
      });
      return runner.hydrateBlock(input);
    },
  };
}

/**
 * Returns or creates the per-store Petri runtime context (store adapter, fanout, authz, providers).
 */
export function getOrCreatePetriContext({
  store = null,
  pool = null,
  env = process.env,
  connectorPool = null,
  resolvePrincipal = null,
  overrides = {},
} = {}) {
  const hasOverrides = overrides && Object.keys(overrides).length > 0;
  const cached = store && typeof store === 'object' ? contextByStore.get(store) : fallbackContext;

  if (cached && !hasOverrides) {
    if (connectorPool && !cached._connectorRef.connectorPool) {
      cached._connectorRef.connectorPool = connectorPool;
    }
    if (resolvePrincipal && !cached._connectorRef.resolvePrincipal) {
      cached._connectorRef.resolvePrincipal = resolvePrincipal;
    }
    return cached;
  }

  const effectivePool = pool ?? store?.pool ?? cached?.pool ?? null;
  const fanout =
    overrides.fanout ??
    cached?.fanout ??
    createPgNotifyFanout({
      pool: effectivePool,
      channel: env.PETRI_NOTIFY_CHANNEL || 'space_events',
    });

  const basePetriStore =
    overrides.petriStore ??
    cached?.basePetriStore ??
    createPetriStoreAdapter({
      pool: effectivePool,
      onLocalNotify: (ev) => fanout.publishLocal(ev),
    });

  const petriStore = createBridgedPetriStore({
    baseStore: basePetriStore,
    spaceStore: store,
  });

  const connectorRef = {
    connectorPool: overrides.connectorPool ?? connectorPool ?? cached?._connectorRef?.connectorPool ?? null,
    resolvePrincipal: overrides.resolvePrincipal ?? resolvePrincipal ?? cached?._connectorRef?.resolvePrincipal ?? null,
    principalsByActorId: cached?._connectorRef?.principalsByActorId ?? new Map(),
  };

  const authzProvider =
    overrides.authzProvider ?? new PostgresRebacAuthzProvider({ store: petriStore });
  const entitlementGate =
    overrides.entitlementGate ?? new DefaultEntitlementGate({ store: petriStore });
  const ontologyProvider =
    overrides.ontologyProvider ?? new CatalogOntologyProvider({ store: petriStore });
  const computeRunner =
    overrides.computeRunner ?? cached?.computeRunner ?? createConnectorPoolComputeRunner(connectorRef);

  const ctx = {
    pool: effectivePool,
    fanout,
    basePetriStore,
    petriStore,
    authzProvider,
    entitlementGate,
    ontologyProvider,
    computeRunner,
    principalsByActorId: connectorRef.principalsByActorId,
    _connectorRef: connectorRef,
  };

  if (store && typeof store === 'object') {
    contextByStore.set(store, ctx);
  } else {
    fallbackContext = ctx;
  }
  return ctx;
}

export async function drainPetriTransitions(ctx) {
  const registry = createLaneTransitionHandlers(ctx.petriStore, {
    ontologyProvider: ctx.ontologyProvider,
    authzProvider: ctx.authzProvider,
    computeRunner: ctx.computeRunner,
    entitlementGate: ctx.entitlementGate,
  });

  if (typeof registry.data_hydrate === 'function') {
    const baseHydrate = registry.data_hydrate;
    registry.data_hydrate = async (tCtx) => {
      const startMs = Date.now();
      const out = await baseHydrate(tCtx);
      const t = tCtx.transition;
      if (t.lane === 'compute_paid' || t.inputTokenJson?.requestedPaidFeature === 'serverless_notebooks') {
        const latencyMs = Math.max(1, Date.now() - startMs);
        const computeCpuMs =
          typeof out?.provenance?.computeCpuMs === 'number' ? out.provenance.computeCpuMs : latencyMs;
        await ctx.petriStore.recordUsageMetrics?.({
          requestId: t.runId,
          jobId: t.transitionId,
          tenantId: t.tenantId,
          actorUserId: typeof t.inputTokenJson?.actorId === 'string' && t.inputTokenJson.actorId ? t.inputTokenJson.actorId : 'system',
          spaceId: t.spaceId,
          intent: 'serverless_notebooks',
          provider: 'petri_compute_paid',
          modelId: 'serverless_notebook_runner',
          latencyMs,
          outcome: out?.kind === 'block_error_patch' ? 'failed' : 'succeeded',
          computeCpuMs,
          artifactUri: out?.dataRef?.uri ?? null,
        });
      }
      return out;
    };
  }

  if (!registry.ontology_resolve) {
    registry.ontology_resolve = async ({ transition }) => {
      const startMs = Date.now();
      const inp = transition.inputTokenJson ?? {};
      const actorId = typeof inp.actorId === 'string' && inp.actorId ? inp.actorId : 'system';
      const resolved = await ctx.ontologyProvider.resolveContext({
        envelope: {
          runId: transition.runId,
          branchId: transition.branchId,
          inputRevision: typeof inp.inputRevision === 'number' ? inp.inputRevision : 0,
          traceId: typeof inp.traceId === 'string' && inp.traceId ? inp.traceId : transition.runId,
          spaceId: transition.spaceId ?? String(inp.spaceId ?? ''),
          actorId,
          tenantId: transition.tenantId,
        },
        utterance: String(inp.utterance ?? ''),
        activeEntityIds: Array.isArray(inp.activeEntityIds) ? inp.activeEntityIds : [],
        selectedOptionId: typeof inp.selectedOptionId === 'string' ? inp.selectedOptionId : undefined,
      });
      const latencyMs = Math.max(1, Date.now() - startMs);
      if (resolved?.kind === 'context_bundle') {
        await ctx.petriStore.recordUsageMetrics?.({
          requestId: transition.runId,
          jobId: transition.transitionId,
          tenantId: transition.tenantId,
          actorUserId: actorId,
          spaceId: transition.spaceId,
          intent: 'nvidia_auto_ontology',
          provider: 'nvidia_auto_ontology',
          modelId: 'nvidia_auto_ontology',
          latencyMs,
          outcome: 'succeeded',
          gpuMs: typeof inp.gpuMs === 'number' ? inp.gpuMs : latencyMs,
        });
      }
      return resolved;
    };
  }

  let total = 0;
  total += await drainRunTransitions(ctx.petriStore, registry, {
    entitlementGate: ctx.entitlementGate,
  });
  const expired = await sweepExpiredTransitions(ctx.petriStore);
  if (expired.length > 0) {
    total += await drainRunTransitions(ctx.petriStore, registry, {
      entitlementGate: ctx.entitlementGate,
    });
  }
  return total;
}

function sendSseFrame(res, { event, id, data }) {
  if (res.writableEnded) return;
  let frame = '';
  if (event) frame += `event: ${event}\n`;
  if (id !== undefined && id !== null) frame += `id: ${id}\n`;
  frame += `data: ${JSON.stringify(data)}\n\n`;
  res.write(frame);
}

function formatErrorJson(res, sendJson, status, code, message, extra = {}) {
  sendJson(res, status, {
    error: {
      code,
      message,
      ...extra,
    },
  });
}

function matchPetriPath(matchPath, pathname) {
  let params = matchPath(pathname, '/api/v3/spaces/:spaceId/stream');
  if (params) return { kind: 'stream', spaceId: params.spaceId };
  params = matchPath(pathname, '/spaces/:spaceId/stream');
  if (params) return { kind: 'stream', spaceId: params.spaceId };

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/command');
  if (params) return { kind: 'command', spaceId: params.spaceId };
  params = matchPath(pathname, '/spaces/:spaceId/command');
  if (params) return { kind: 'command', spaceId: params.spaceId };

  return null;
}

async function handleStreamRoute({ req, res, url, spaceId, actorId, tenantId, ctx, sendJson }) {
  const { petriStore, authzProvider, fanout } = ctx;

  if (!actorId) {
    formatErrorJson(res, sendJson, 403, 'FORBIDDEN', 'You do not have access to this Space.');
    return true;
  }

  const initialAuth = await authzProvider.authorizeSpaceRead(actorId, tenantId, spaceId);
  if (!initialAuth.allowed) {
    formatErrorJson(res, sendJson, 403, 'FORBIDDEN', 'You do not have access to this Space.');
    return true;
  }

  const rawLastEventId = req.headers['last-event-id'];
  const headerAfter = Array.isArray(rawLastEventId) ? rawLastEventId[0] : rawLastEventId;
  const rawAfter = url.searchParams.get('after_seq') ?? headerAfter;
  const hasAfter =
    rawAfter !== undefined &&
    rawAfter !== null &&
    String(rawAfter).trim() !== '' &&
    Number.isFinite(Number(rawAfter));

  res.socket?.setNoDelay?.(true);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();

  let cursorSeq = 0;
  let closed = false;
  let draining = false;
  let pendingDrain = false;
  let unsubscribe = () => {};
  let heartbeat = null;

  function cleanup() {
    if (closed) return;
    closed = true;
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
    unsubscribe();
  }

  function revokeAndClose() {
    if (!res.writableEnded) {
      sendSseFrame(res, {
        event: 'ACCESS_REVOKED',
        data: { spaceId, message: 'Your access to this Space has changed.' },
      });
      res.end();
    }
    cleanup();
  }

  req.on('close', cleanup);
  res.on('close', cleanup);

  if (!hasAfter) {
    const latestSeq = await getLatestEventSeqSafe(petriStore, spaceId);
    const rawBlocks = await petriStore.listBlocks(spaceId, false);
    const blocks = await authzProvider.filterBlocksForRecipient(actorId, tenantId, spaceId, rawBlocks);
    sendSseFrame(res, {
      event: 'STATE_SNAPSHOT',
      id: latestSeq,
      data: { spaceId, latestSeq, blocks },
    });
    cursorSeq = latestSeq;
  } else {
    cursorSeq = Math.max(0, Number(rawAfter));
    while (!closed && !res.writableEnded) {
      const missed = await petriStore.listSpaceEventsAfter(spaceId, cursorSeq, 200);
      if (!missed || missed.length === 0) break;
      for (const ev of missed) {
        if (closed || res.writableEnded) break;
        const auth = await authzProvider.authorizeSpaceRead(actorId, tenantId, spaceId);
        if (!auth.allowed) {
          revokeAndClose();
          return true;
        }
        cursorSeq = Math.max(cursorSeq, ev.eventSeq);
        const filteredEv = await authzProvider.filterEventForRecipient(actorId, tenantId, ev);
        if (filteredEv && !res.writableEnded) {
          sendSseFrame(res, {
            event: filteredEv.eventType,
            id: filteredEv.eventSeq,
            data: filteredEv,
          });
        }
      }
      if (missed.length < 200) break;
    }
  }

  if (closed || res.writableEnded) {
    cleanup();
    return true;
  }

  async function drainPump() {
    if (closed || res.writableEnded) return;
    if (draining) {
      pendingDrain = true;
      return;
    }
    draining = true;
    try {
      do {
        pendingDrain = false;
        if (closed || res.writableEnded) break;

        const auth = await authzProvider.authorizeSpaceRead(actorId, tenantId, spaceId);
        if (!auth.allowed) {
          revokeAndClose();
          break;
        }

        while (!closed && !res.writableEnded) {
          const events = await petriStore.listSpaceEventsAfter(spaceId, cursorSeq, 200);
          if (!events || events.length === 0) break;
          for (const ev of events) {
            if (closed || res.writableEnded) break;
            const reAuth = await authzProvider.authorizeSpaceRead(actorId, tenantId, spaceId);
            if (!reAuth.allowed) {
              revokeAndClose();
              return;
            }
            cursorSeq = Math.max(cursorSeq, ev.eventSeq);
            const filteredEv = await authzProvider.filterEventForRecipient(actorId, tenantId, ev);
            if (filteredEv && !res.writableEnded) {
              sendSseFrame(res, {
                event: filteredEv.eventType,
                id: filteredEv.eventSeq,
                data: filteredEv,
              });
            }
          }
          if (events.length < 200) break;
        }
      } while (pendingDrain && !closed && !res.writableEnded);
    } catch (err) {
      if (!closed) {
        console.error(`[SpaceStream] Drain error for ${spaceId}:`, err?.message || String(err));
      }
    } finally {
      draining = false;
    }
  }

  unsubscribe = fanout.subscribe(spaceId, () => {
    void drainPump();
  });

  heartbeat = setInterval(() => {
    if (!closed && !res.writableEnded) {
      res.write(': heartbeat\n\n');
    }
  }, 20_000);
  if (typeof heartbeat.unref === 'function') {
    heartbeat.unref();
  }

  // Catch any events emitted between snapshot/replay and subscription registration.
  void drainPump();
  return true;
}

async function checkWritePermission({ petriStore, authzProvider, actorId, tenantId, spaceId, delta }) {
  if (!actorId) {
    return { allowed: false, message: 'You do not have permission to edit this Space.' };
  }
  const auth = await authzProvider.authorizeSpaceRead(actorId, tenantId, spaceId);
  if (!auth.allowed || auth.role === 'viewer' || auth.role === 'grant_viewer' || auth.role === 'none') {
    return { allowed: false, message: 'You do not have permission to edit this Space.' };
  }

  if (auth.allowedCardIds !== null) {
    let targetCardId = delta.cardId ?? null;
    if (!targetCardId) {
      const existing = await petriStore.getBlock(spaceId, delta.blockId);
      targetCardId = existing?.cardId ?? null;
    }
    if (targetCardId) {
      const perms = (await petriStore.listCardPermissions?.({ spaceId, role: auth.role })) ?? [];
      const cardPerm = perms.find((p) => p.cardId === targetCardId);
      const access = cardPerm?.access ?? (auth.allowedCardIds.includes(targetCardId) ? 'use' : 'none');
      if (access !== 'use' && access !== 'shape') {
        return { allowed: false, message: 'You do not have permission to edit this Card.' };
      }
    }
  }

  return { allowed: true };
}

async function handleCommandRoute({ req, res, spaceId, actorId, tenantId, ctx, readJsonBody, sendJson }) {
  const { petriStore, authzProvider, entitlementGate, ontologyProvider, computeRunner, fanout } = ctx;
  const body = await readJsonBody(req);

  const parsed = SpaceCommandPayloadSchema.safeParse(body);
  if (!parsed.success) {
    formatErrorJson(res, sendJson, 400, 'INVALID_COMMAND', 'Invalid command payload.', {
      issues: parsed.error.issues,
    });
    return true;
  }

  const cmd = parsed.data;
  const drainHeader = req.headers['x-petri-drain-mode'];
  const drainMode = Array.isArray(drainHeader) ? drainHeader[0] : drainHeader;

  if (cmd.commandType === 'ui_mutation') {
    const perm = await checkWritePermission({
      petriStore,
      authzProvider,
      actorId,
      tenantId,
      spaceId,
      delta: cmd,
    });
    if (!perm.allowed) {
      formatErrorJson(res, sendJson, 403, 'FORBIDDEN', perm.message);
      return true;
    }

    const cas = await petriStore.mutateBlockCas({
      spaceId,
      tenantId,
      delta: cmd,
    });
    if (!cas.applied || cas.conflict) {
      formatErrorJson(
        res,
        sendJson,
        409,
        'VERSION_CONFLICT',
        'This Card was updated elsewhere. Refreshing latest state.'
      );
      return true;
    }

    const ev = await petriStore.appendSpaceEvent({
      spaceId,
      tenantId,
      actorUserId: actorId,
      targetBlockId: cas.block.blockId,
      eventType: 'STATE_DELTA',
      payloadJson: {
        kind: 'state_delta',
        deltaType: cmd.operation === 'delete' ? 'block_delete' : 'block_patch',
        cardId: cas.block.cardId ?? null,
        block: cas.block,
        operation: cmd.operation,
      },
    });
    fanout.publishLocal({ spaceId, eventSeq: ev.eventSeq });
    sendJson(res, 200, { ok: true, block: cas.block, eventSeq: ev.eventSeq });
    return true;
  }

  if (cmd.commandType === 'confirm_operation') {
    if (!actorId) {
      formatErrorJson(res, sendJson, 403, 'FORBIDDEN', 'You do not have access to this Space.');
      return true;
    }

    const maybeRun = await petriStore.getRun?.(cmd.operationId);
    if (maybeRun && maybeRun.status === 'awaiting_confirmation' && maybeRun.resultJson?.pendingBuild) {
      const pendingPaidFeature = maybeRun.resultJson?.pendingBuild?.requestedPaidFeature;
      const resumeStartMs = Date.now();
      const resumed = await confirmOperation({
        store: petriStore,
        actorId,
        tenantId,
        spaceId,
        runId: cmd.operationId,
        selectedOptionId: cmd.selectedOptionId,
        authzProvider,
        ontologyProvider,
        computeRunner,
        autoExecute: false,
      });
      if (resumed.applied && pendingPaidFeature === 'nvidia_auto_ontology') {
        const latencyMs = Math.max(1, Date.now() - resumeStartMs);
        await petriStore.recordUsageMetrics?.({
          requestId: cmd.operationId,
          tenantId,
          actorUserId: actorId,
          spaceId,
          intent: 'nvidia_auto_ontology',
          provider: 'nvidia_auto_ontology',
          modelId: 'nvidia_auto_ontology',
          latencyMs,
          outcome: 'succeeded',
          gpuMs: latencyMs,
        });
      }
      if (drainMode === 'sync') {
        await drainPetriTransitions(ctx);
      } else if (drainMode !== 'manual') {
        setImmediate(() => {
          void drainPetriTransitions(ctx)
            .then(async () => {
              const latestSeq = await getLatestEventSeqSafe(petriStore, spaceId);
              fanout.publishLocal({ spaceId, eventSeq: latestSeq });
            })
            .catch((err) => {
              console.error('[SpaceCommand] Async resume drain failed:', err?.message || String(err));
            });
        });
      }
      const latestSeq = await getLatestEventSeqSafe(petriStore, spaceId);
      fanout.publishLocal({ spaceId, eventSeq: latestSeq });
      sendJson(res, 200, { ok: true, ...resumed });
      return true;
    }

    try {
      const confirmed = await confirmOperation({
        store: petriStore,
        actorId,
        tenantId,
        spaceId,
        operationId: cmd.operationId,
        selectedOptionId: cmd.selectedOptionId,
        authzProvider,
        ontologyProvider,
        computeRunner,
      });
      const latestSeq = await getLatestEventSeqSafe(petriStore, spaceId);
      fanout.publishLocal({ spaceId, eventSeq: latestSeq });
      sendJson(res, 200, { ok: true, ...confirmed });
      return true;
    } catch (err) {
      const msg = String(err?.message || 'Unable to confirm operation.');
      if (/owner|requesting user|forbidden/i.test(msg)) {
        formatErrorJson(res, sendJson, 403, 'FORBIDDEN', msg);
        return true;
      }
      if (/not found|expired|already/i.test(msg)) {
        formatErrorJson(res, sendJson, 409, 'CONFIRMATION_INVALID', msg);
        return true;
      }
      throw err;
    }
  }

  if (cmd.commandType === 'dispatch_utterance') {
    if (!actorId) {
      formatErrorJson(res, sendJson, 403, 'FORBIDDEN', 'You do not have access to this Space.');
      return true;
    }
    const auth = await authzProvider.authorizeSpaceRead(actorId, tenantId, spaceId);
    if (!auth.allowed) {
      formatErrorJson(res, sendJson, 403, 'FORBIDDEN', 'You do not have access to this Space.');
      return true;
    }

    const dispatchStartMs = Date.now();
    const dispatched = await dispatchUtterance({
      store: petriStore,
      envelope: {
        spaceId,
        actorId,
        tenantId,
        inputRevision: typeof body.inputRevision === 'number' ? body.inputRevision : 0,
        traceId:
          typeof body.traceId === 'string' && body.traceId
            ? body.traceId
            : `trc_${randomUUID().replace(/-/g, '')}`,
      },
      utterance: cmd.utterance,
      activeEntityIds: cmd.activeEntityIds,
      requestedPaidFeature: cmd.requestedPaidFeature,
      clientRequestKey: cmd.clientRequestKey,
      entitlementGate,
      ontologyProvider,
      authzProvider,
      computeRunner,
      permissionAction: body.permissionAction,
      targetBlocks: body.targetBlocks,
      selectedOptionId: typeof body.selectedOptionId === 'string' ? body.selectedOptionId : undefined,
      autoExecute: false,
    });

    if (
      cmd.requestedPaidFeature === 'nvidia_auto_ontology' &&
      !dispatched.blockedByEntitlement &&
      !dispatched.interrupted
    ) {
      const latencyMs = Math.max(1, Date.now() - dispatchStartMs);
      await petriStore.recordUsageMetrics?.({
        requestId: dispatched.runId,
        tenantId,
        actorUserId: actorId,
        spaceId,
        intent: 'nvidia_auto_ontology',
        provider: 'nvidia_auto_ontology',
        modelId: 'nvidia_auto_ontology',
        latencyMs,
        outcome: 'succeeded',
        gpuMs: latencyMs,
      });
    }

    if (dispatched.blockedByEntitlement || dispatched.interrupted) {
      const latestSeq = await getLatestEventSeqSafe(petriStore, spaceId);
      fanout.publishLocal({ spaceId, eventSeq: latestSeq });
    }

    if (drainMode === 'manual') {
      sendJson(res, 202, { ok: true, runId: dispatched.runId, dispatched });
      return true;
    }

    if (drainMode === 'sync') {
      await drainPetriTransitions(ctx);
      const latestSeq = await getLatestEventSeqSafe(petriStore, spaceId);
      fanout.publishLocal({ spaceId, eventSeq: latestSeq });
      sendJson(res, 200, { ok: true, runId: dispatched.runId, dispatched });
      return true;
    }

    setImmediate(() => {
      void drainPetriTransitions(ctx)
        .then(async () => {
          const latestSeq = await getLatestEventSeqSafe(petriStore, spaceId);
          fanout.publishLocal({ spaceId, eventSeq: latestSeq });
        })
        .catch((err) => {
          console.error('[SpaceCommand] Background transition drain failed:', err?.message || String(err));
        });
    });

    sendJson(res, 202, { ok: true, runId: dispatched.runId, dispatched });
    return true;
  }

  formatErrorJson(res, sendJson, 400, 'INVALID_COMMAND', 'Unsupported command type.');
  return true;
}

/**
 * Handles Space stream (SSE) and command routes.
 * Feature-flagged via `PETRI_KERNEL_V1_ENABLED` (default enabled; set `'0'` to disable).
 */
export async function handlePetriRoutes({
  req,
  res,
  method,
  pathname,
  url,
  actor,
  store,
  pool = null,
  connectorPool = null,
  principal = null,
  resolvePrincipal = null,
  matchPath,
  readJsonBody,
  sendJson,
  env = process.env,
}) {
  if (env.PETRI_KERNEL_V1_ENABLED === '0') {
    return false;
  }

  const matched = matchPetriPath(matchPath, pathname);
  if (!matched) {
    return false;
  }

  const parsedUrl = url instanceof URL ? url : new URL(req.url || '/', 'http://localhost');
  const ctx = getOrCreatePetriContext({
    store,
    pool: pool ?? store?.pool ?? null,
    env,
    connectorPool,
    resolvePrincipal,
  });
  const { actorId, tenantId: actorTenantId } = resolveActorIdentity(actor);
  const effectivePrincipal =
    principal ||
    (typeof resolvePrincipal === 'function' ? resolvePrincipal(req, actor) : null) ||
    (actor && typeof actor === 'object' && actor.issuer && actor.subject ? actor : null);
  if (actorId && effectivePrincipal && ctx.principalsByActorId) {
    ctx.principalsByActorId.set(actorId, effectivePrincipal);
  }
  const tenantId = await resolveTenantId({
    actorTenantId,
    spaceId: matched.spaceId,
    pool: ctx.pool,
  });

  if (matched.kind === 'stream' && method === 'GET') {
    return handleStreamRoute({
      req,
      res,
      url: parsedUrl,
      spaceId: matched.spaceId,
      actorId,
      tenantId,
      ctx,
      sendJson,
    });
  }

  if (matched.kind === 'command' && method === 'POST') {
    return handleCommandRoute({
      req,
      res,
      spaceId: matched.spaceId,
      actorId,
      tenantId,
      ctx,
      readJsonBody,
      sendJson,
    });
  }

  return false;
}
