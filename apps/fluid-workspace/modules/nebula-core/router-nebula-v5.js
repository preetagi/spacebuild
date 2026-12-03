import { CONNECTOR_CONTRACT_V1, computePermissionSnapshotHash, resolvePrimaryLlmProvider } from './contracts.js';
import { createPersonalNebulaCoordinator, setSpaceClosedState } from './coordinator.js';
import {
  forgetUnifiedMemory,
  recallUnifiedContext,
  rememberUnifiedFact,
  revokeSpaceMemoryAcrossStores,
} from './contextual-memory.js';
import { executeClaimedNebulaJob } from './worker-loop.js';
import { V3StoreError } from '../v3/store/shared.js';
import { normalizeUserUuid } from '../v3/ephemeral-store.js';
import { enforceAiEndpointGate, resolveAiEphemeralStore } from '../v3/rate-limit.js';

/**
 * Modular Host API routes for Personal Nebula Assistant (T2–T21).
 * Controlled by feature flag `NEBULA_V5_ENABLED` (default enabled; set `0` for rollback).
 */
export async function handleNebulaV5Routes({
  req,
  res,
  method,
  pathname,
  url,
  actor,
  store,
  nebulaStore,
  ephemeralStore = null,
  matchPath,
  readJsonBody,
  sendJson,
  env = process.env,
}) {
  if (env.NEBULA_V5_ENABLED === '0') {
    return false;
  }

  const coordinator = createPersonalNebulaCoordinator({ spaceStore: store, nebulaStore, env });
  let params;

  // =========================================================================
  // T2 / T5 / T6 / T7 / T9 / T12 / T15: Unified Personal Nebula Request Entry
  // =========================================================================
  if (pathname === '/api/v3/nebula/requests' && method === 'GET') {
    const requests = await nebulaStore.listRequests(actor, { limit: url.searchParams.get('limit') || 25 });
    sendJson(res, 200, { requests });
    return true;
  }

  if (pathname === '/api/v3/nebula/requests' && method === 'POST') {
    const activeEphemeralStore = resolveAiEphemeralStore({
      ephemeralStore,
      store,
      pool: store?.pool || nebulaStore?.pool || null,
      env,
    });
    const gate = await enforceAiEndpointGate({
      ephemeralStore: activeEphemeralStore,
      actorId: actor?.id,
      bucketKind: 'nebula',
      env,
    });
    if (!gate.allowed) {
      sendJson(res, gate.status, gate.body, gate.headers);
      return true;
    }

    const body = await readJsonBody(req);
    const out = await coordinator.handleUserRequest(actor, {
      clientRequestKey: body.clientRequestKey || req.headers['idempotency-key'],
      promptText: body.promptText || body.message || body.prompt,
      spaceId: body.spaceId || null,
      expectedBaseRevisionId: body.expectedBaseRevisionId || null,
      explicitAction: body.explicitAction || null,
    });
    // Optional synchronous drain for single-node dev/test when requested explicitly
    if (body.drainJobInline === true && out.job && !out.deduplicated) {
      const claimed = await nebulaStore.claimNextJob({ workerId: 'inline_host', lanes: ['interactive', 'build', 'routine'] });
      if (claimed) {
        await executeClaimedNebulaJob({ job: claimed, spaceStore: store, nebulaStore, env });
        const snap = await nebulaStore.getRequestSnapshot(actor, out.request.id);
        if (actor?.id) {
          await activeEphemeralStore.incrementDailySpend({
            userId: String(actor.id),
            deltaMicrocents: 15,
          });
        }
        sendJson(res, 200, { ...out, request: snap.request, job: snap.job, events: snap.events, latestSeq: snap.latestSeq });
        return true;
      }
    }
    if (!out.deduplicated && actor?.id) {
      await activeEphemeralStore.incrementDailySpend({
        userId: String(actor.id),
        deltaMicrocents: 15,
      });
    }
    sendJson(res, out.deduplicated ? 200 : out.job ? 202 : 200, out);
    return true;
  }

  params = matchPath(pathname, '/api/v3/nebula/requests/:requestId');
  if (params && method === 'GET') {
    const afterSeq = Number(url.searchParams.get('afterSeq') || 0);
    const snap = await nebulaStore.getRequestSnapshot(actor, params.requestId, { afterSeq });
    sendJson(res, 200, snap);
    return true;
  }

  params = matchPath(pathname, '/api/v3/nebula/requests/:requestId/cancel');
  if (params && method === 'POST') {
    const result = await nebulaStore.requestCancel(actor, params.requestId);
    sendJson(res, 200, result);
    return true;
  }

  // =========================================================================
  // T10: Host Confirmation Approve / Reject
  // =========================================================================
  params = matchPath(pathname, '/api/v3/nebula/confirmations/:confirmationId/approve');
  if (params && method === 'POST') {
    const body = await readJsonBody(req);
    const spaceId = body.spaceId || null;
    let permHash = body.permissionSnapshotHash || null;
    if (!permHash && spaceId) {
      const detail = await Promise.resolve().then(() => store.getSpaceDetail(actor, spaceId)).catch(() => null);
      const role = detail?.space?.role || 'none';
      const grant = await nebulaStore.evaluateDualGrant({ spaceId, actor, isOwner: role === 'owner' });
      permHash = computePermissionSnapshotHash({
        actorId: actor.id,
        spaceId,
        role,
        ownerShareEnabled: grant.ownerShareEnabled,
        recipientAssistantEnabled: grant.recipientAssistantEnabled,
      });
    }
    const consumed = await nebulaStore.consumeConfirmation(actor, params.confirmationId, {
      expectedPayload: body.expectedPayload ?? null,
      currentPermissionSnapshotHash: permHash,
    });
    await nebulaStore.updateRequestState(consumed.requestId, {
      status: 'completed',
      result: {
        confirmed: true,
        confirmationId: consumed.id,
        actionKind: consumed.actionKind,
        reply: `Confirmed and executed "${consumed.actionKind.replace(/_/g, ' ')}".`,
      },
      eventType: 'confirmation.consumed',
      stage: 'completed',
      eventPayload: { confirmationId: consumed.id },
    });
    sendJson(res, 200, { approved: true, confirmation: consumed });
    return true;
  }

  params = matchPath(pathname, '/api/v3/nebula/confirmations/:confirmationId/reject');
  if (params && method === 'POST') {
    const rejected = await nebulaStore.rejectConfirmation(actor, params.confirmationId);
    await nebulaStore.updateRequestState(rejected.requestId, {
      status: 'cancelled',
      result: { confirmed: false, reply: 'Action cancelled by user.' },
      eventType: 'confirmation.rejected',
      stage: 'cancelled',
      eventPayload: { confirmationId: rejected.id },
    });
    sendJson(res, 200, { rejected: true, confirmation: rejected });
    return true;
  }

  // =========================================================================
  // T4 / T8 / T11: Dual-Grant Permissions, Provenance Context & Space Closure
  // =========================================================================
  if (pathname === '/api/v3/nebula/grants' && method === 'POST') {
    const body = await readJsonBody(req);
    if (!body.spaceId || !body.recipientUserId) {
      throw new V3StoreError(400, 'INVALID_GRANT', 'spaceId and recipientUserId are required.');
    }
    const detail = await store.getSpaceDetail(actor, body.spaceId);
    const isOwner = detail?.space?.role === 'owner';
    const isSelfRecipient = normalizeUserUuid(body.recipientUserId) === normalizeUserUuid(actor.id);
    if (!isOwner && !isSelfRecipient) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only the Space owner or the recipient themselves may update this grant.');
    }
    const existing = await nebulaStore.evaluateDualGrant({
      spaceId: body.spaceId,
      actor: { id: body.recipientUserId },
      isOwner: false,
    });
    const nextOwnerShare = isOwner
      ? (body.ownerShareEnabled ?? existing.ownerShareEnabled ?? true)
      : existing.ownerShareEnabled;
    const nextRecipientAssist = isSelfRecipient
      ? (body.recipientAssistantEnabled ?? existing.recipientAssistantEnabled ?? true)
      : (isOwner && body.recipientAssistantEnabled !== undefined ? Boolean(body.recipientAssistantEnabled) : existing.recipientAssistantEnabled);

    const grant = await nebulaStore.upsertContextGrant({
      spaceId: body.spaceId,
      ownerUserId: isOwner ? actor : body.ownerUserId || actor,
      recipientUserId: body.recipientUserId,
      ownerShareEnabled: Boolean(nextOwnerShare),
      recipientAssistantEnabled: Boolean(nextRecipientAssist),
    });
    sendJson(res, 200, { grant });
    return true;
  }

  if (pathname === '/api/v3/nebula/grants/revoke' && method === 'POST') {
    const body = await readJsonBody(req);
    if (!body.spaceId || !body.recipientUserId) {
      throw new V3StoreError(400, 'INVALID_REVOKE', 'spaceId and recipientUserId are required.');
    }
    const detail = await Promise.resolve().then(() => store.getSpaceDetail(actor, body.spaceId)).catch(() => null);
    const isOwner = detail?.space?.role === 'owner';
    const isSelfRecipient = normalizeUserUuid(body.recipientUserId) === normalizeUserUuid(actor.id);
    if (!isOwner && !isSelfRecipient) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You are not allowed to revoke this grant.');
    }
    const resRevoke = await revokeSpaceMemoryAcrossStores({
      spaceStore: store,
      nebulaStore,
      spaceId: body.spaceId,
      recipientUserId: body.recipientUserId,
      revokedBy: isOwner ? 'owner' : 'recipient',
    });
    sendJson(res, 200, resRevoke);
    return true;
  }

  if (pathname === '/api/v3/nebula/context' && method === 'GET') {
    const items = await recallUnifiedContext({
      spaceStore: store,
      nebulaStore,
      actor,
      query: '',
      limit: 50,
    });
    sendJson(res, 200, { items });
    return true;
  }

  if (pathname === '/api/v3/nebula/context' && method === 'POST') {
    const body = await readJsonBody(req);
    const saved = await rememberUnifiedFact({
      spaceStore: store,
      nebulaStore,
      actor,
      sourceSpaceId: body.sourceSpaceId || null,
      sourceRecordId: body.sourceRecordId || null,
      ownershipKind: body.ownershipKind || 'user_preference',
      content: body.summaryText,
    });
    sendJson(res, 201, { item: saved });
    return true;
  }

  params = matchPath(pathname, '/api/v3/nebula/context/:contextId');
  if (params && method === 'DELETE') {
    const out = await forgetUnifiedMemory({
      spaceStore: store,
      nebulaStore,
      actor,
      memoryId: params.contextId,
    });
    sendJson(res, 200, out);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/close');
  if (params && method === 'POST') {
    const space = await setSpaceClosedState({ actor, spaceId: params.spaceId, closed: true, spaceStore: store });
    sendJson(res, 200, { space });
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/reopen');
  if (params && method === 'POST') {
    const space = await setSpaceClosedState({ actor, spaceId: params.spaceId, closed: false, spaceStore: store });
    sendJson(res, 200, { space });
    return true;
  }

  // =========================================================================
  // T18 / T19: User-Enabled Proactive Routines
  // =========================================================================
  if (pathname === '/api/v3/nebula/routines' && method === 'GET') {
    const routines = await nebulaStore.listRoutines(actor);
    sendJson(res, 200, { routines });
    return true;
  }

  if (pathname === '/api/v3/nebula/routines' && method === 'POST') {
    const body = await readJsonBody(req);
    const routine = await nebulaStore.createRoutine(actor, body);
    sendJson(res, 201, { routine });
    return true;
  }

  params = matchPath(pathname, '/api/v3/nebula/routines/:routineId');
  if (params && method === 'PATCH') {
    const body = await readJsonBody(req);
    const routine = await nebulaStore.setRoutineEnabled(actor, params.routineId, {
      enabled: body.enabled,
      notificationChannel: body.notificationChannel,
    });
    sendJson(res, 200, { routine });
    return true;
  }

  params = matchPath(pathname, '/api/v3/nebula/routines/:routineId/run');
  if (params && method === 'POST') {
    const body = await readJsonBody(req);
    // Re-check live Space authorization before routine run (T18/T19)
    const routines = await nebulaStore.listRoutines(actor);
    const rt = routines.find((r) => r.id === params.routineId);
    if (!rt) throw new V3StoreError(404, 'ROUTINE_NOT_FOUND', 'Routine not found.');
    if (rt.spaceId) {
      const detail = await Promise.resolve().then(() => store.getSpaceDetail(actor, rt.spaceId)).catch(() => null);
      const isOwner = detail?.space?.role === 'owner';
      const grant = await nebulaStore.evaluateDualGrant({ spaceId: rt.spaceId, actor, isOwner });
      if (!grant.allowed) {
        throw new V3StoreError(403, 'ROUTINE_ACCESS_REVOKED', 'Access to this Space was revoked; routine run blocked.');
      }
    }
    const out = await nebulaStore.recordRoutineOccurrenceRun(actor, params.routineId, {
      scheduledForUtc: body.scheduledForUtc || new Date().toISOString(),
      status: 'completed',
      outcome: { summary: `Routine "${rt.name}" completed deterministically.` },
    });
    sendJson(res, out.deduplicated ? 200 : 201, out);
    return true;
  }

  // =========================================================================
  // T20 & T3/T21: Connector Contract & Efficiency Ledger
  // =========================================================================
  if (pathname === '/api/v3/nebula/connectors/contract' && method === 'GET') {
    sendJson(res, 200, {
      ...CONNECTOR_CONTRACT_V1,
      activePrimaryProvider: resolvePrimaryLlmProvider(env),
    });
    return true;
  }

  if (pathname === '/api/v3/nebula/efficiency' && method === 'GET') {
    const report = await nebulaStore.getEfficiencyReport(actor);
    sendJson(res, 200, report);
    return true;
  }

  return false;
}
