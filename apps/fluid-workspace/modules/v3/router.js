import crypto from 'node:crypto';
import { V3StoreError } from './store.js';
import { resolveV3LlmConfig, runNebulaLlmTurn } from './nebula-llm.js';
import { runNebulaTurn, stopNebulaTurn } from './nebula-orchestrator.js';
import { dispatchSubAgentJob, abortRunningJob, resolveTelemetryPool } from './subagent-runtime.js';
import { executePendingDecision } from './nebula-tools.js';
import {
  moveCard,
  copyCard,
  listHomePins,
  pinCardToHome,
  unpinHomeCard,
  reorderHomePins,
} from './card-portability.js';
import {
  createPoll,
  listPolls,
  votePoll,
  closePoll,
} from './poll-service.js';
import { synthesizeSpaceDocument } from './builder.js';
import { createEphemeralStore, normalizeUserUuid } from './ephemeral-store.js';
import { createAiRateLimiter } from './rate-limit.js';
import { CONNECTOR_CATALOG, serializeConnectorStatus } from '../../connectors/registry.js';
import { runAiTask } from '../../resources/ai-task-runtime.js';
import { handleV3ExtensionRoutes } from './router-extensions.js';
import { createNebulaCoreStore } from '../nebula-core/store.js';
import { handleNebulaV5Routes } from '../nebula-core/router-nebula-v5.js';
import { getOrCreatePetriContext, handlePetriRoutes } from '../petri-runtime/router-petri.js';
import { execQueryConnector } from './tools/query-connector.js';
import { collectCardEntityIds, collectCardQueryIds, getActorQueryAccess } from './store/shared.js';
import { getOrCreateAutoOntology } from '../ontology-runtime/auto-ontology.js';

const MAX_BODY_BYTES = 256 * 1024;
const MAX_TELEMETRY_BATCH = 50;

const ALLOWED_PRODUCT_EVENTS = new Set([
  'prompt_submitted',
  'space_build_dispatched',
  'space_ready',
  'first_record_added',
  'returned_d1',
  'returned_d7',
  'share_link_created',
  'remix_completed',
  'build_failed',
  'build_cancelled',
  'diff_draft_discarded',
  'decision_confirmed',
  'decision_cancelled',
  'widget_rejected_by_validator',
  'rate_limited_shown',
  'retry_clicked',
  'record_saved',
  'doc_saved',
  'poll_voted',
  'widget_action_run',
]);

const ALLOWED_TELEMETRY_PROP_KEYS = new Set([
  'spaceId',
  'cardId',
  'cardCount',
  'entityCount',
  'durationMs',
  'latencyMs',
  'errorCode',
  'modelUsed',
  'fallbackCount',
  'source',
  'viewType',
  'actionKind',
  'retryAfterSeconds',
  'budgetExceeded',
  'offline',
]);

const ALLOWED_VITAL_METRICS = new Set(['LCP', 'INP', 'CLS']);
const ALLOWED_VITAL_RATINGS = new Set(['good', 'needs-improvement', 'poor']);
const ALLOWED_VITAL_NAV_TYPES = new Set(['navigate', 'reload', 'back-forward', 'back_forward', 'prerender', 'restore']);
const ALLOWED_VITAL_KEYS = new Set([
  'metric',
  'name',
  'value',
  'rating',
  'route',
  'navigationType',
  'spaceId',
  'space_id',
  'clientTs',
  'client_ts',
]);

const DEMO_ACTOR_NAMES = {
  usr_john: 'John',
  usr_ravi: 'Ravi',
  usr_rahul: 'Rahul',
};

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  if (res.headersSent) {
    if (!res.writableEnded) {
      res.end(`data: ${JSON.stringify({ type: 'error', status, ...payload })}\n\n`);
    }
    return;
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function sendCsv(res, filename, csvText) {
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename.replace(/"/g, '')}"`,
    'Content-Length': Buffer.byteLength(csvText),
  });
  res.end(csvText);
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) {
        return;
      }
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        settled = true;
        req.pause();
        reject(new V3StoreError(413, 'PAYLOAD_TOO_LARGE', `Request body exceeds ${maxBytes} bytes.`));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) {
        return;
      }
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new V3StoreError(400, 'INVALID_JSON', 'JSON body must be an object.'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new V3StoreError(400, 'INVALID_JSON', 'Malformed JSON request body.'));
      }
    });

    req.on('error', (err) => {
      if (settled) {
        return;
      }
      settled = true;
      reject(new V3StoreError(400, 'REQUEST_READ_ERROR', err.message));
    });
  });
}

function defaultResolveDemoActor(req) {
  const headerVal = req.headers['x-space-mango-actor'];
  const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  const actorId = typeof raw === 'string' && raw.trim() ? raw.trim() : 'usr_john';
  return {
    id: actorId,
    name: DEMO_ACTOR_NAMES[actorId] || actorId,
  };
}

function matchPath(pathname, pattern) {
  const pathParts = pathname.split('/').filter(Boolean);
  const patternParts = pattern.split('/').filter(Boolean);
  if (pathParts.length !== patternParts.length) {
    return null;
  }
  const params = {};
  for (let i = 0; i < patternParts.length; i++) {
    const pat = patternParts[i];
    const seg = pathParts[i];
    if (pat.startsWith(':')) {
      params[pat.slice(1)] = decodeURIComponent(seg);
    } else if (pat !== seg) {
      return null;
    }
  }
  return params;
}

async function executeWidgetAction(store, actor, spaceId, cardId, body = {}) {
  const { requestId = null, actionKind, title = null, payload = {}, widgetId = null } = body || {};
  const cleanKind = typeof actionKind === 'string' ? actionKind.trim() : '';
  if (!cleanKind) {
    throw new V3StoreError(400, 'INVALID_WIDGET_ACTION', 'actionKind is required.');
  }

  const detail = await store.getSpaceDetail(actor, spaceId);
  const spaceRole = detail?.space?.role || 'viewer';
  if (spaceRole === 'viewer') {
    throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot perform write actions on a Card.');
  }

  const card = (detail?.document?.cards || []).find((c) => c.id === cardId);
  if (!card) {
    if (spaceRole !== 'owner') {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to that Card.');
    }
    throw new V3StoreError(404, 'CARD_NOT_FOUND', `Card "${cardId}" not found.`);
  }

  const cardAccess = card.access || card.permissions?.[spaceRole] || (spaceRole === 'owner' ? 'shape' : 'none');
  if (cardAccess !== 'use' && cardAccess !== 'shape') {
    throw new V3StoreError(403, 'FORBIDDEN', 'You do not have write permission on this Card.');
  }

  const widgetBlocks = [];
  for (const view of card.views || []) {
    for (const blk of view?.blocks || []) {
      if (blk?.type === 'custom-widget') {
        if (!widgetId || blk.props?.widgetId === widgetId) {
          widgetBlocks.push(blk);
        }
      }
    }
  }

  if (widgetBlocks.length > 0) {
    const allowedCapabilities = new Set();
    const boundEntityIds = new Set();
    for (const blk of widgetBlocks) {
      for (const cap of blk.props?.capabilities || []) allowedCapabilities.add(cap);
      for (const eid of blk.props?.boundEntityIds || []) boundEntityIds.add(eid);
    }
    if (
      allowedCapabilities.size > 0 &&
      !allowedCapabilities.has('write') &&
      !allowedCapabilities.has('request_action')
    ) {
      throw new V3StoreError(403, 'FORBIDDEN', 'This interactive Card is read-only.');
    }
    if (payload?.entityId && boundEntityIds.size > 0 && !boundEntityIds.has(payload.entityId)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'This Card is not connected to that list.');
    }
  }

  const normalizedKind = cleanKind.toLowerCase();
  if (payload?.requireApproval === true || normalizedKind === 'request_approval' || normalizedKind === 'approval_proposal') {
    if (payload?.entityId && typeof store.createApprovalProposal === 'function') {
      const task = await store.createApprovalProposal(actor, spaceId, {
        entityId: payload.entityId,
        values: payload.values || {},
        naturalLanguage: String(title || cleanKind),
      });
      return { status: 'awaiting_approval', task };
    }
    return {
      status: 'awaiting_approval',
      task: {
        id: `tsk_${crypto.randomBytes(6).toString('hex')}`,
        spaceId,
        cardId,
        kind: 'approval',
        status: 'awaiting_approval',
        title: String(title || cleanKind),
        requestId: requestId || null,
        payload: payload && typeof payload === 'object' ? payload : {},
        createdAt: new Date().toISOString(),
      },
    };
  }

  if (normalizedKind === 'create_record' || normalizedKind === 'record.create') {
    if (!payload?.entityId) {
      throw new V3StoreError(400, 'INVALID_WIDGET_ACTION', 'payload.entityId is required.');
    }
    const res = await store.createRecord(actor, spaceId, payload.entityId, payload.values || {}, {
      idempotencyKey: requestId || null,
    });
    if (res.status === 'awaiting_approval') {
      return { status: 'awaiting_approval', task: res.task };
    }
    return { status: 'executed', result: res };
  }

  if (normalizedKind === 'update_record' || normalizedKind === 'record.update') {
    if (!payload?.entityId || !payload?.recordId) {
      throw new V3StoreError(400, 'INVALID_WIDGET_ACTION', 'payload.entityId and payload.recordId are required.');
    }
    const res = await store.updateRecord(actor, spaceId, payload.entityId, payload.recordId, payload.values || {}, {
      expectedVersion: payload.expectedVersion ?? null,
    });
    if (res.status === 'awaiting_approval') {
      return { status: 'awaiting_approval', task: res.task };
    }
    return { status: 'executed', result: res };
  }

  if (normalizedKind === 'delete_record' || normalizedKind === 'record.delete') {
    if (!payload?.entityId || !payload?.recordId) {
      throw new V3StoreError(400, 'INVALID_WIDGET_ACTION', 'payload.entityId and payload.recordId are required.');
    }
    const res = await store.deleteRecord(actor, spaceId, payload.entityId, payload.recordId);
    return { status: 'executed', result: res };
  }

  if (normalizedKind === 'run_query' || normalizedKind === 'query.run') {
    if (!payload?.queryId) {
      throw new V3StoreError(400, 'INVALID_WIDGET_ACTION', 'payload.queryId is required.');
    }
    const res = await store.runQuery(actor, spaceId, payload.queryId);
    return { status: 'executed', result: res };
  }

  if (payload?.entityId && payload?.values && typeof payload.values === 'object') {
    const res = payload.recordId
      ? await store.updateRecord(actor, spaceId, payload.entityId, payload.recordId, payload.values, {
          expectedVersion: payload.expectedVersion ?? null,
        })
      : await store.createRecord(actor, spaceId, payload.entityId, payload.values, {
          idempotencyKey: requestId || null,
        });
    if (res.status === 'awaiting_approval') {
      return { status: 'awaiting_approval', task: res.task };
    }
    return { status: 'executed', result: res };
  }

  return {
    status: 'executed',
    result: {
      requestId: requestId || null,
      actionKind: cleanKind,
      title: title || cleanKind,
      cardId,
      acknowledged: true,
      payload: payload && typeof payload === 'object' ? payload : {},
    },
  };
}

export function createV3Router({
  store,
  resolveActor,
  connectorPool = null,
  resolvePrincipal = null,
  env = process.env,
  ephemeralStore = null,
  rateLimiter = null,
  telemetrySink = null,
  telemetryPool = null,
  nebulaCoreStore = null,
} = {}) {
  const activeNebulaCoreStore = nebulaCoreStore || createNebulaCoreStore({ pool: store?.pool || null });
  if (!store) {
    throw new Error('createV3Router requires a store instance.');
  }

  const activeEphemeralStore = ephemeralStore || createEphemeralStore({ pool: store.pool || null, env });
  const activeTelemetryPool = resolveTelemetryPool({ store, telemetryPool, env });
  const autoOntology = getOrCreateAutoOntology({ store, pool: store.pool || null, env });
  const identity = (actor) => ({ tenantId: actor.tenantId || 'default', actorId: actor.id });
  const dispatchJobWithTelemetry = (storeArg, actorArg, jobOpts = {}) =>
    dispatchSubAgentJob(storeArg, actorArg, {
      ...jobOpts,
      telemetryPool: jobOpts.telemetryPool ?? activeTelemetryPool,
      env: jobOpts.env ?? env,
    });
  const aiRateLimiter = rateLimiter || createAiRateLimiter({ ephemeralStore: activeEphemeralStore, env });

  async function recordTurnSpend(actor, turnResult) {
    if (!turnResult?.usedLlm) return;
    const totalTokens = Number(turnResult.usage?.totalTokens || 0);
    const microcents = Math.max(10, Math.ceil(totalTokens * 0.05));
    await aiRateLimiter.recordSpend({ actor, microcents });
  }

  async function recordBuildSpend(actor, microcents = 25) {
    if (!resolveV3LlmConfig(env).configured) return;
    await aiRateLimiter.recordSpend({ actor, microcents });
  }

  async function enforceAiRateLimit(res, actor, bucketKind) {
    const limit = await aiRateLimiter.checkLimit({ actor, bucketKind });
    if (limit.allowed) {
      return true;
    }
    sendJson(
      res,
      429,
      {
        error: limit.code,
        message: limit.message,
        retryAfterSeconds: limit.retryAfterSeconds,
        budgetExceeded: limit.budgetExceeded,
      },
      { 'Retry-After': String(limit.retryAfterSeconds) }
    );
    return false;
  }

  function listConnectorsForActor(principal) {
    if (connectorPool && principal?.issuer && principal?.subject) {
      try {
        return connectorPool.list(principal);
      } catch {
        // Fall back to catalog summary when principal has no external issuer
      }
    }
    return CONNECTOR_CATALOG.map((entry) => serializeConnectorStatus(entry, null));
  }

  function resolveCallerPrincipal(req, actor) {
    const resolved = typeof resolvePrincipal === 'function' ? resolvePrincipal(req, actor) : null;
    if (resolved) return resolved;
    if (actor && typeof actor === 'object' && actor.issuer && actor.subject) {
      return actor;
    }
    return null;
  }

  function actorWithPrincipal(actor, principal) {
    if (principal?.issuer && principal?.subject && actor && typeof actor === 'object' && !actor.issuer) {
      return { ...actor, issuer: principal.issuer, subject: principal.subject };
    }
    return actor;
  }

  async function getActor(req, parsedUrl) {
    if (typeof resolveActor === 'function') {
      const principal = await resolveActor(req, parsedUrl);
      if (principal) {
        return principal;
      }
      const headerVal = req.headers['x-space-mango-actor'];
      if (headerVal) {
        return defaultResolveDemoActor(req);
      }
      throw new V3StoreError(401, 'UNAUTHORIZED', 'Authentication is required.');
    }
    return defaultResolveDemoActor(req);
  }

  return async function handleV3Request(req, res, url) {
    const parsedUrl = url instanceof URL ? url : new URL(req.url || '/', 'http://localhost');
    const pathname = parsedUrl.pathname;

    const isPetriAliasRoute = /^\/spaces\/[^/]+\/(?:stream|command)$/.test(pathname);
    if (!pathname.startsWith('/api/v3/') && !isPetriAliasRoute) {
      return false;
    }

    const method = (req.method || 'GET').toUpperCase();

    try {
      // Public Share Resolve (does not require actor)
      let params = matchPath(pathname, '/api/v3/share/:token/resolve');
      if (params && method === 'POST') {
        await readJsonBody(req);
        const resolved = await store.resolveShareToken(params.token);
        sendJson(res, 200, resolved);
        return true;
      }

      const actor = await getActor(req, parsedUrl);

      params = matchPath(pathname, '/api/v3/spaces/:spaceId/semantic/check-answerable');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        await store.getSpace(actor, params.spaceId);
        const context = await autoOntology.discoverTurnContext({ ...identity(actor), question: String(body.question || '') });
        sendJson(res, 200, context);
        return true;
      }

      if (pathname === '/api/v3/semantic/import-osi' && method === 'POST') {
        const body = await readJsonBody(req);
        let imported;
        try {
          imported = await autoOntology.importNvidiaAutoOntologyBatch({
            ...identity(actor), entitlement: actor.entitlement, text: String(body.text || ''),
          });
        } catch (error) {
          throw new V3StoreError(error?.status === 403 ? 403 : 400,
            error?.status === 403 ? 'FORBIDDEN' : 'INVALID_ONTOLOGY_BATCH', error.message);
        }
        sendJson(res, 200, imported);
        return true;
      }

      // Spaces collection
      if (pathname === '/api/v3/config' && method === 'GET') {
        const cfg = resolveV3LlmConfig();
        sendJson(res, 200, {
          provider: cfg.provider,
          model: cfg.model,
          configured: cfg.configured,
          storage: typeof store.isConnected === 'function' ? 'postgres' : 'memory',
          features: {
            realtime: true,
            codemode: true,
            docs: true,
            memory: true,
            v4Tools: true,
            customWidgets: true,
            polls: true,
            portability: true,
          },
        });
        return true;
      }

      if (pathname === '/api/v3/spaces') {
        if (method === 'GET') {
          sendJson(res, 200, { spaces: await store.listSpaces(actor) });
          return true;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const usesLlmBuild =
            Boolean(body.async) ||
            (!(Array.isArray(body.cards) && body.cards.length > 0) && Boolean(body.prompt || body.name));
          if (usesLlmBuild && !(await enforceAiRateLimit(res, actor, 'builds'))) {
            return true;
          }
          if (body.async) {
            const task = await dispatchJobWithTelemetry(store, actor, {
              spaceId: null,
              kind: 'builder_subagent',
              dependsOnTaskId: body.dependsOnTaskId || null,
              payload: body,
            });
            await recordBuildSpend(actor, 25);
            sendJson(res, 202, { status: 'building', task });
            return true;
          }
          const spaceDoc =
            Array.isArray(body.cards) && body.cards.length > 0
              ? body
              : body.prompt || body.name
                ? await synthesizeSpaceDocument({
                    prompt: body.prompt || body.name,
                    name: body.name || null,
                    icon: body.icon || null,
                    theme: body.theme || null,
                    canonicalBuilderHint: (await autoOntology.discoverTurnContext({ ...identity(actor), question: body.prompt || body.name })).canonicalBuilderHint,
                    env,
                  })
                : body;
          if (usesLlmBuild) {
            await recordBuildSpend(actor, 25);
          }
          const seedSnapshot = spaceDoc?.seedRecords;
          const space = await store.createSpace(actor, spaceDoc);
          const createdDetail = store.getSpaceDetail ? await store.getSpaceDetail(actor, space.spaceId) : {};
          autoOntology.onSpaceCreatedOrUpdated({ ...identity(actor), spaceId: space.spaceId, document: createdDetail.document || spaceDoc,
            recordsByEntity: createdDetail.recordsByEntity || seedSnapshot });
          const detail = createdDetail;
          sendJson(res, 201, { ...detail, space: detail.space || space });
          return true;
        }
      }

      // Single Space
      params = matchPath(pathname, '/api/v3/spaces/:spaceId');
      if (params && method === 'GET') {
        const includeDraft = ['1', 'true', 'yes'].includes(
          String(parsedUrl.searchParams.get('includeDraft') || '').toLowerCase()
        );
        const detail = store.getSpaceDetail
          ? await store.getSpaceDetail(actor, params.spaceId, { includeDraft })
          : { space: await store.getSpace(actor, params.spaceId, { includeDraft }) };
        sendJson(res, 200, detail);
        return true;
      }

      // Desk State
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/desk');
      if (params) {
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody(req);
          const deskState = await store.updateDeskState(actor, params.spaceId, body);
          sendJson(res, 200, { desk: deskState, deskState });
          return true;
        }
        if (method === 'GET') {
          const space = await store.getSpace(actor, params.spaceId);
          sendJson(res, 200, { desk: space.deskState, deskState: space.deskState });
          return true;
        }
      }

      // Manual $0-LLM Card/Doc Creation
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/cards');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        const detail = await store.createManualCard(actor, params.spaceId, body);
        sendJson(res, 201, detail);
        return true;
      }

      // Card permissions
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/cards/:cardId/permissions');
      if (params && method === 'PATCH') {
        const body = await readJsonBody(req);
        const result = await store.updateCardPermissions(actor, params.spaceId, params.cardId, body.permissions ?? body);
        sendJson(res, 200, result);
        return true;
      }

      // Living Docs
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/docs/:docId');
      if (params) {
        if (method === 'GET') {
          const doc = await store.getDoc(actor, params.spaceId, params.docId);
          sendJson(res, 200, doc);
          return true;
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          const doc = await store.saveDoc(actor, params.spaceId, params.docId, body);
          sendJson(res, 200, doc);
          return true;
        }
      }

      params = matchPath(pathname, '/api/v3/spaces/:spaceId/docs');
      if (params && method === 'GET') {
        const docs = await store.listDocs(actor, params.spaceId);
        sendJson(res, 200, { docs });
        return true;
      }

      // Draft -> Publish -> Revisions -> Rollback -> Archive
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/draft');
      if (params) {
        if (method === 'PUT' || method === 'POST') {
          const body = await readJsonBody(req);
          const draft = await store.saveDraft(actor, params.spaceId, body.document ?? body);
          sendJson(res, 200, {
            draft,
            hasDraft: true,
            draftDocument: draft.document,
            revisionNumber: draft.revisionNumber,
          });
          return true;
        }
        if (method === 'DELETE') {
          const space = await store.discardDraft(actor, params.spaceId);
          const detail = store.getSpaceDetail ? await store.getSpaceDetail(actor, space.spaceId) : {};
          sendJson(res, 200, { ...detail, space: detail.space || space, hasDraft: false });
          return true;
        }
      }

      params = matchPath(pathname, '/api/v3/spaces/:spaceId/publish');
      if (params && method === 'POST') {
        await readJsonBody(req);
        const space = await store.publishDraft(actor, params.spaceId);
        autoOntology.onSpaceCreatedOrUpdated({ ...identity(actor), spaceId: params.spaceId });
        const detail = store.getSpaceDetail ? await store.getSpaceDetail(actor, space.spaceId) : {};
        sendJson(res, 200, { ...detail, space: detail.space || space });
        return true;
      }

      params = matchPath(pathname, '/api/v3/spaces/:spaceId/revisions');
      if (params && method === 'GET') {
        const revisions = await store.listRevisions(actor, params.spaceId);
        sendJson(res, 200, { revisions });
        return true;
      }

      params = matchPath(pathname, '/api/v3/spaces/:spaceId/rollback');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        const space = await store.rollbackSpace(actor, params.spaceId, body.revisionId);
        const detail = store.getSpaceDetail ? await store.getSpaceDetail(actor, space.spaceId) : {};
        sendJson(res, 200, { ...detail, space: detail.space || space });
        return true;
      }

      params = matchPath(pathname, '/api/v3/spaces/:spaceId/archive');
      if (params && method === 'POST') {
        await readJsonBody(req);
        const result = await store.archiveSpace(actor, params.spaceId);
        sendJson(res, 200, result);
        return true;
      }

      // Records & CSV export
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/entities/:entityId/export.csv');
      if (params && method === 'GET') {
        const { filename, csv } = await store.exportEntityCsv(actor, params.spaceId, params.entityId);
        sendCsv(res, filename, csv);
        return true;
      }

      params = matchPath(pathname, '/api/v3/spaces/:spaceId/entities/:entityId/records');
      if (params) {
        if (method === 'GET') {
          const records = await store.listRecords(actor, params.spaceId, params.entityId);
          sendJson(res, 200, { records });
          return true;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const idempotencyKey =
            body.idempotencyKey ||
            req.headers['idempotency-key'] ||
            req.headers['x-idempotency-key'] ||
            null;
          const values = body.values && typeof body.values === 'object' ? body.values : body;
          const result = await store.createRecord(actor, params.spaceId, params.entityId, values, {
            idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : null,
          });
          autoOntology.onRecordsMutated({ ...identity(actor), spaceId: params.spaceId, entityId: params.entityId });
          const detail = store.getSpaceDetail ? await store.getSpaceDetail(actor, params.spaceId) : null;
          const record = result.record
            ? {
                ...result.record,
                recordVersion: result.record.record_version ?? result.record.recordVersion ?? 1,
                createdByName: result.record.created_by ?? result.record.createdByName ?? null,
                updatedByName: result.record.updated_by ?? result.record.updatedByName ?? null,
                updatedAt: result.record.updated_at ?? result.record.updatedAt ?? new Date().toISOString(),
              }
            : undefined;
          sendJson(res, 201, {
            ...result,
            ...(record ? { record } : {}),
            queries: detail?.queries || {},
          });
          return true;
        }
      }

      params = matchPath(pathname, '/api/v3/spaces/:spaceId/entities/:entityId/records/:recordId');
      if (params) {
        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          const values = body.values && typeof body.values === 'object' ? body.values : body;
          const expectedVersion = body.expectedVersion ?? body.record_version ?? null;
          const result = await store.updateRecord(
            actor,
            params.spaceId,
            params.entityId,
            params.recordId,
            values,
            { expectedVersion }
          );
          autoOntology.onRecordsMutated({ ...identity(actor), spaceId: params.spaceId, entityId: params.entityId });
          const detail = store.getSpaceDetail ? await store.getSpaceDetail(actor, params.spaceId) : null;
          const record = result.record
            ? {
                ...result.record,
                recordVersion: result.record.record_version ?? result.record.recordVersion ?? 1,
                createdByName: result.record.created_by ?? result.record.createdByName ?? null,
                updatedByName: result.record.updated_by ?? result.record.updatedByName ?? null,
                updatedAt: result.record.updated_at ?? result.record.updatedAt ?? new Date().toISOString(),
              }
            : undefined;
          sendJson(res, 200, {
            ...result,
            ...(record ? { record } : {}),
            queries: detail?.queries || {},
          });
          return true;
        }
        if (method === 'DELETE') {
          const result = await store.deleteRecord(actor, params.spaceId, params.entityId, params.recordId);
          autoOntology.onRecordsMutated({ ...identity(actor), spaceId: params.spaceId, entityId: params.entityId });
          const detail = store.getSpaceDetail ? await store.getSpaceDetail(actor, params.spaceId) : null;
          sendJson(res, 200, { ...result, deletedId: params.recordId, queries: detail?.queries || {} });
          return true;
        }
      }

      // Queries
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/queries/:queryId/run');
      if (params && method === 'POST') {
        await readJsonBody(req);
        const result = await store.runQuery(actor, params.spaceId, params.queryId);
        sendJson(res, 200, result);
        return true;
      }

      params = matchPath(pathname, '/api/v3/spaces/:spaceId/queries/:queryId/sync');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        const detail = store.getSpaceDetail
          ? await store.getSpaceDetail(actor, params.spaceId)
          : { space: await store.getSpace(actor, params.spaceId), document: await store.getSpace(actor, params.spaceId) };
        const spaceRole = detail?.space?.role || 'viewer';
        if (!['owner', 'editor', 'member'].includes(spaceRole)) {
          throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot sync connector queries.');
        }
        const doc = detail?.document || detail?.space;
        const queryDef = doc?.queries?.[params.queryId];
        if (!queryDef) {
          throw new V3StoreError(404, 'QUERY_NOT_FOUND', `Query "${params.queryId}" not found.`);
        }
        if (getActorQueryAccess(doc, spaceRole, params.queryId) === 'none') {
          throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to query "${params.queryId}".`);
        }
        const connectorSource = queryDef.connectorSource;
        if (!connectorSource || typeof connectorSource !== 'object' || !connectorSource.connectorId) {
          throw new V3StoreError(400, 'NO_CONNECTOR_SOURCE', `Query "${params.queryId}" does not have a connectorSource.`);
        }

        const principal = resolveCallerPrincipal(req, actor);
        const slaMs = 3000;
        const ac = new AbortController();
        const timer = setTimeout(
          () =>
            ac.abort(
              Object.assign(new Error('Connector sync timed out.'), {
                name: 'TimeoutError',
                status: 504,
                code: 'TRANSITION_TIMEOUT',
              })
            ),
          slaMs
        );

        let execResult;
        try {
          execResult = await execQueryConnector({
            actor,
            principal,
            connectorPool,
            connectors: listConnectorsForActor(principal),
            capOutput: false,
            throwOnError: true,
            signal: ac.signal,
            args: {
              connectorId: connectorSource.connectorId,
              operation: connectorSource.operation || 'read',
              query:
                typeof body?.query === 'string'
                  ? body.query
                  : typeof connectorSource.params?.query === 'string'
                    ? connectorSource.params.query
                    : '',
              params: {
                ...(connectorSource.params && typeof connectorSource.params === 'object' ? connectorSource.params : {}),
                ...(body?.params && typeof body.params === 'object' ? body.params : {}),
              },
              fieldMap: connectorSource.fieldMap,
              limit: body?.limit ?? connectorSource.params?.limit ?? 50,
            },
          });
        } catch (err) {
          const status = err?.status || err?.statusCode;
          if (status === 403 || err?.code === 'FORBIDDEN' || err?.code === 'CONNECTOR_FORBIDDEN') {
            throw new V3StoreError(403, 'CONNECTOR_FORBIDDEN', err?.message || 'Access to this connector was denied.');
          }
          if (
            ac.signal.aborted ||
            err?.name === 'TimeoutError' ||
            err?.name === 'AbortError' ||
            err?.code === 'TRANSITION_TIMEOUT'
          ) {
            throw new V3StoreError(504, 'TRANSITION_TIMEOUT', 'Connector sync timed out after 3s SLA.');
          }
          throw new V3StoreError(
            status >= 400 && status < 600 ? status : 502,
            err?.code || 'CONNECTOR_FAILED',
            err?.message || 'Connector sync failed.'
          );
        } finally {
          clearTimeout(timer);
        }

        if (!execResult.ok) {
          throw new V3StoreError(
            execResult.status || 400,
            execResult.error || 'CONNECTOR_FAILED',
            execResult.message || 'Connector sync failed.'
          );
        }

        const rows = Array.isArray(execResult.items) ? execResult.items : [];
        const targetEntityId = queryDef.targetEntityId || connectorSource.targetEntityId || body?.targetEntityId || null;
        const upsertedRecords = [];

        if (execResult.connected && targetEntityId && doc?.entities?.[targetEntityId]) {
          const existingRecords = Array.isArray(detail.recordsByEntity?.[targetEntityId])
            ? detail.recordsByEntity[targetEntityId]
            : [];
          const targetFields = doc.entities[targetEntityId].fields || {};
          const extKeyFieldId =
            Object.entries(targetFields).find(
              ([fid, fdef]) => fid === 'fld_external_id' || fdef?.slug === 'external_id' || fdef?.slug === 'externalId'
            )?.[0] || null;

          for (const row of rows.slice(0, 100)) {
            if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
            const extVal = extKeyFieldId ? row[extKeyFieldId] : null;
            const existing =
              extKeyFieldId && extVal !== undefined && extVal !== null
                ? existingRecords.find((r) => r.values?.[extKeyFieldId] === extVal)
                : null;
            const saved = existing
              ? await store.updateRecord(actor, params.spaceId, targetEntityId, existing.id, row)
              : await store.createRecord(actor, params.spaceId, targetEntityId, row);
            if (saved?.record) {
              upsertedRecords.push(saved.record);
            }
          }
          autoOntology.onRecordsMutated({ ...identity(actor), spaceId: params.spaceId, entityId: targetEntityId });
        }

        const syncedAt = new Date().toISOString();
        const ownerCard = (doc?.cards || []).find(
          (card) =>
            collectCardQueryIds(card).has(params.queryId) ||
            (queryDef.entityId && collectCardEntityIds(card, doc.queries).has(queryDef.entityId))
        );

        const petriCtx = getOrCreatePetriContext({
          store,
          pool: store?.pool || null,
          env,
          connectorPool,
          resolvePrincipal,
        });
        const actorId = typeof actor === 'string' ? actor : String(actor?.id || actor?.subject || '');
        const tenantId = typeof actor?.tenantId === 'string' && actor.tenantId ? actor.tenantId : 'tnt_default';
        const ev = await petriCtx.petriStore.appendSpaceEvent({
          spaceId: params.spaceId,
          tenantId,
          actorUserId: actorId,
          eventType: 'STATE_DELTA',
          payloadJson: {
            kind: 'state_delta',
            deltaType: 'query_sync',
            cardId: ownerCard?.id ?? null,
            queryId: params.queryId,
            connectorId: connectorSource.connectorId,
            entityId: targetEntityId || queryDef.entityId || null,
            rowCount: rows.length,
            upsertedCount: upsertedRecords.length,
            rows,
            syncedAt,
            llmTokens: 0,
          },
        });
        petriCtx.fanout.publishLocal({ spaceId: params.spaceId, eventSeq: ev.eventSeq });

        sendJson(res, 200, {
          ok: true,
          queryId: params.queryId,
          connectorId: connectorSource.connectorId,
          connected: Boolean(execResult.connected),
          rows,
          ...(targetEntityId ? { targetEntityId, upsertedCount: upsertedRecords.length, records: upsertedRecords } : {}),
          llmTokens: 0,
          eventSeq: ev.eventSeq,
          syncedAt,
        });
        return true;
      }

      // Social Reactions
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/reactions');
      if (params) {
        if (method === 'GET') {
          const cardId = parsedUrl.searchParams.get('cardId') || '';
          const summary = await store.listReactions(actor, params.spaceId, cardId);
          sendJson(res, 200, summary);
          return true;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const result = await store.addReaction(actor, params.spaceId, body);
          const detail = store.getSpaceDetail ? await store.getSpaceDetail(actor, params.spaceId) : null;
          const summary =
            detail?.reactionsByCard?.[body.cardId] || {
              cardId: body.cardId,
              recordId: body.recordId || null,
              counts: result.counts || {},
              viewerEmojis: [body.emoji].filter(Boolean),
              totalCheers: result.total || 0,
            };
          sendJson(res, 201, { ...result, summary });
          return true;
        }
      }

      // Share Links & Remix
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/share-links');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        const result = await store.createShareLink(actor, params.spaceId, body);
        sendJson(res, 201, {
          ...result,
          shareLink: {
            ...result.link,
            token: result.token,
            urlPath: result.sharePath,
            requiresAuth: Boolean(body.requiresAuth),
          },
        });
        return true;
      }

      params = matchPath(pathname, '/api/v3/spaces/:spaceId/share-links/:linkId');
      if (params && method === 'DELETE') {
        const link = await store.revokeShareLink(actor, params.spaceId, params.linkId);
        sendJson(res, 200, { link, revokedId: params.linkId });
        return true;
      }

      params = matchPath(pathname, '/api/v3/share/:token/remix');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        const space = await store.remixFromShareToken(actor, params.token, body);
        const detail = store.getSpaceDetail ? await store.getSpaceDetail(actor, space.spaceId) : {};
        sendJson(res, 201, { ...detail, space: detail.space || space });
        return true;
      }

      params = matchPath(pathname, '/api/v3/share/:token/join');
      if (params && method === 'POST') {
        await readJsonBody(req);
        if (typeof store.joinViaShareToken !== 'function') {
          throw new V3StoreError(501, 'NOT_SUPPORTED', 'Joining via Share link is unavailable.');
        }
        const detail = await store.joinViaShareToken(actor, params.token);
        sendJson(res, 200, detail);
        return true;
      }

      // Multi-User Space Members
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/members');
      if (params) {
        if (method === 'GET') {
          const members = await store.listMembers(actor, params.spaceId);
          sendJson(res, 200, { members });
          return true;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const members = await store.addMember(actor, params.spaceId, body);
          sendJson(res, 201, { members });
          return true;
        }
      }

      params = matchPath(pathname, '/api/v3/spaces/:spaceId/members/:userId');
      if (params) {
        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          const members = await store.updateMemberRole(actor, params.spaceId, params.userId, body);
          sendJson(res, 200, { members });
          return true;
        }
        if (method === 'DELETE') {
          const members = await store.removeMember(actor, params.spaceId, params.userId);
          sendJson(res, 200, { members, removedUserId: params.userId });
          return true;
        }
      }

      // Inbox Notifications & Approvals
      if (pathname === '/api/v3/inbox/notifications' && method === 'GET') {
        const notifications = await store.listNotifications(actor);
        sendJson(res, 200, { notifications, pendingApprovalsCount: notifications.length });
        return true;
      }

      params = matchPath(pathname, '/api/v3/spaces/:spaceId/tasks');
      if (params && method === 'GET') {
        const tasks = await store.listSpaceTasks(actor, params.spaceId);
        sendJson(res, 200, { tasks });
        return true;
      }

      // Active Background Jobs
      if (pathname === '/api/v3/jobs/active' && method === 'GET') {
        const jobs = await store.listActiveJobs(actor);
        sendJson(res, 200, { jobs });
        return true;
      }

      // Code Mode Analyst Execution
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/codemode/run');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        if (!(await enforceAiRateLimit(res, actor, 'builds'))) {
          return true;
        }
        const task = await dispatchJobWithTelemetry(store, actor, {
          spaceId: params.spaceId,
          kind: 'codemode_subagent',
          payload: { prompt: body.prompt, cardId: body.cardId },
        });
        await recordBuildSpend(actor, 20);
        sendJson(res, 200, { status: 'started', task });
        return true;
      }

      // AI Tasks
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/ai-tasks/:taskId/run');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        if (!(await enforceAiRateLimit(res, actor, 'builds'))) {
          return true;
        }
        const detail = store.getSpaceDetail
          ? await store.getSpaceDetail(actor, params.spaceId)
          : { document: await store.getSpace(actor, params.spaceId) };
        const aiTask = detail?.document?.aiTasks?.[params.taskId];
        if (!aiTask) {
          sendJson(res, 404, { error: 'AI_TASK_NOT_FOUND', message: `AI task "${params.taskId}" not found.` });
          return true;
        }
        const cfg = resolveV3LlmConfig(env);
        if (cfg.configured) {
          const result = await runAiTask({ aiTask }, body.input || {}, { env });
          await aiRateLimiter.recordSpend({ actor, microcents: 15 });
          sendJson(res, 200, { result, usage: { costMicrocents: 15, model: cfg.model } });
          return true;
        }
        sendJson(res, 200, {
          result: { summary: `Completed "${aiTask.label}"`, output: `Completed ${aiTask.label}` },
          usage: { costMicrocents: 0, offline: true },
        });
        return true;
      }

      // Temporal Hybrid Memory Principles
      if (pathname === '/api/v3/memory/principles' && method === 'GET') {
        const result = await store.listMemoryPrinciples(actor);
        sendJson(res, 200, result);
        return true;
      }

      params = matchPath(pathname, '/api/v3/memory/principles/:id');
      if (params && method === 'DELETE') {
        const result = await store.forgetMemoryPrinciple(actor, params.id);
        sendJson(res, 200, result);
        return true;
      }

      // Connected Tools (Real 13-Adapter Catalog)
      if (pathname === '/api/v3/connectors' && method === 'GET') {
        const principal = resolveCallerPrincipal(req, actor);
        sendJson(res, 200, { connectors: listConnectorsForActor(principal) });
        return true;
      }

      // Task Cancellation
      params = matchPath(pathname, '/api/v3/tasks/:taskId/cancel');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        abortRunningJob(params.taskId);
        const result = await store.cancelTask(actor, params.taskId, body);
        sendJson(res, 200, result);
        return true;
      }

      params = matchPath(pathname, '/api/v3/tasks/:taskId/approve');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        const result = await store.decideTask(actor, params.taskId, {
          decision: 'approve',
          note: body.note ?? null,
        });
        sendJson(res, 200, result);
        return true;
      }

      params = matchPath(pathname, '/api/v3/tasks/:taskId/reject');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        const result = await store.decideTask(actor, params.taskId, {
          decision: 'reject',
          note: body.note ?? null,
        });
        sendJson(res, 200, result);
        return true;
      }

      // Persistent Nebula Threads
      if (pathname === '/api/v3/nebula/threads') {
        if (method === 'GET') {
          const spaceId = parsedUrl.searchParams.get('spaceId') || null;
          const threads = await store.listThreads(actor, { spaceId });
          sendJson(res, 200, { threads });
          return true;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const thread = await store.createThread(actor, body);
          sendJson(res, 201, { thread });
          return true;
        }
      }

      params = matchPath(pathname, '/api/v3/nebula/threads/:threadId/messages');
      if (params && method === 'GET') {
        const result = await store.getThreadMessages(actor, params.threadId);
        sendJson(res, 200, result);
        return true;
      }

      params = matchPath(pathname, '/api/v3/nebula/threads/:threadId/turns');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        if (!(await enforceAiRateLimit(res, actor, 'nebula'))) {
          return true;
        }
        const principal = resolveCallerPrincipal(req, actor);
        const turnResult = await runNebulaTurn({
          store,
          nebulaStore: activeNebulaCoreStore,
          actor: actorWithPrincipal(actor, principal),
          threadId: params.threadId,
          parentMessageId: body.parentMessageId,
          content: body.content ?? body.message ?? body.prompt,
          activeSpaceId: body.activeSpaceId,
          openCardIds: body.openCardIds,
          activeCardId: body.activeCardId ?? null,
          activeViewId: body.activeViewId ?? null,
          layoutMode: body.layoutMode ?? 'sidebar',
          canvasContext: body.canvasContext ?? null,
          clientId: body.clientId ?? null,
          turnId: body.turnId ?? null,
          connectors: listConnectorsForActor(principal),
          connectorPool,
          dispatchJob: dispatchJobWithTelemetry,
          telemetryPool: activeTelemetryPool,
          env,
        });
        await recordTurnSpend(actor, turnResult);
        sendJson(res, 201, turnResult);
        return true;
      }

      if (pathname === '/api/v3/nebula/turn' && method === 'POST') {
        const body = await readJsonBody(req);
        if (!(await enforceAiRateLimit(res, actor, 'nebula'))) {
          return true;
        }
        const principal = resolveCallerPrincipal(req, actor);
        const wantsSse = String(req.headers.accept || '').includes('text/event-stream');
        if (wantsSse) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
          });
          const sseAbort = new AbortController();
          res.on('close', () => {
            if (!res.writableEnded) {
              sseAbort.abort('client_disconnected');
            }
          });
          const emit = (obj) => {
            if (!res.writableEnded) {
              res.write(`data: ${JSON.stringify(obj)}\n\n`);
            }
          };
          const turnResult = await runNebulaTurn({
            store,
            nebulaStore: activeNebulaCoreStore,
            actor: actorWithPrincipal(actor, principal),
            threadId: body.threadId,
            parentMessageId: body.parentMessageId,
            content: body.content ?? body.message ?? body.prompt,
            activeSpaceId: body.activeSpaceId,
            openCardIds: body.openCardIds,
            activeCardId: body.activeCardId ?? null,
            activeViewId: body.activeViewId ?? null,
            layoutMode: body.layoutMode ?? 'sidebar',
            canvasContext: body.canvasContext ?? null,
            clientId: body.clientId ?? null,
            turnId: body.turnId ?? null,
            connectors: listConnectorsForActor(principal),
            connectorPool,
            abortSignal: sseAbort.signal,
            dispatchJob: dispatchJobWithTelemetry,
            telemetryPool: activeTelemetryPool,
            env,
            onStatus: (status) => emit({ type: 'status', status }),
            onDelta: (delta) => emit({ type: 'delta', delta }),
            onEvent: (frame) => emit(frame),
          });
          await recordTurnSpend(actor, turnResult);
          emit({ type: 'done', result: turnResult });
          if (!res.writableEnded) {
            res.end();
          }
          return true;
        }
        const turnResult = await runNebulaTurn({
          store,
          nebulaStore: activeNebulaCoreStore,
          actor: actorWithPrincipal(actor, principal),
          threadId: body.threadId,
          parentMessageId: body.parentMessageId,
          content: body.content ?? body.message ?? body.prompt,
          activeSpaceId: body.activeSpaceId,
          openCardIds: body.openCardIds,
          activeCardId: body.activeCardId ?? null,
          activeViewId: body.activeViewId ?? null,
          layoutMode: body.layoutMode ?? 'sidebar',
          canvasContext: body.canvasContext ?? null,
          clientId: body.clientId ?? null,
          turnId: body.turnId ?? null,
          connectors: listConnectorsForActor(principal),
          connectorPool,
          dispatchJob: dispatchJobWithTelemetry,
          telemetryPool: activeTelemetryPool,
          env,
        });
        await recordTurnSpend(actor, turnResult);
        sendJson(res, 201, turnResult);
        return true;
      }

      // V4.0 Nebula Interactive Decisions & Stop Control
      if (pathname === '/api/v3/nebula/decisions' && method === 'POST') {
        const body = await readJsonBody(req);
        let isLlmBuildDecision = false;
        if ((body.outcome ?? 'confirmed') === 'confirmed' && body.threadId && body.messageId && body.toolUseId) {
          try {
            const threadRes = await store.getThreadMessages(actor, body.threadId);
            const msg = (threadRes?.messages || []).find((m) => m.id === body.messageId);
            const blocks = Array.isArray(msg?.blocks) ? msg.blocks : Array.isArray(msg?.blocks_json) ? msg.blocks_json : [];
            const block = blocks.find(
              (b) => b?.toolUseId === body.toolUseId && (b.type === 'action_card' || b.type === 'question_card')
            );
            let actionName = String(
              block?.actionKind || block?.nextTool || block?.payload?.actionKind || block?.payload?.nextTool || ''
            );
            if (!actionName && block?.type === 'question_card' && Array.isArray(block.choices)) {
              const matchedChoice = body.choiceId
                ? block.choices.find((c) => c?.id === body.choiceId)
                : block.choices[0];
              actionName = String(matchedChoice?.actionKind || matchedChoice?.nextTool || '');
            }
            isLlmBuildDecision = ['create_space', 'evolve_space', 'create_custom_widget'].includes(actionName);
          } catch {
            // Let executePendingDecision handle missing thread/message errors
          }
        }
        if (isLlmBuildDecision && !(await enforceAiRateLimit(res, actor, 'builds'))) {
          return true;
        }
        const result = await executePendingDecision({
          store,
          actor,
          threadId: body.threadId,
          messageId: body.messageId,
          toolUseId: body.toolUseId,
          confirmationToken: body.confirmationToken ?? null,
          outcome: body.outcome ?? 'confirmed',
          choiceId: body.choiceId ?? null,
          dispatchJob: dispatchJobWithTelemetry,
        });
        if (isLlmBuildDecision) {
          await recordBuildSpend(actor, 25);
        }
        sendJson(res, 200, {
          ...result,
          canvasCommands: Array.isArray(result?.canvasCommands) ? result.canvasCommands : [],
          createdSpace: result?.createdSpace ?? null,
          updatedSpace: result?.updatedSpace ?? null,
        });
        return true;
      }

      params = matchPath(pathname, '/api/v3/nebula/turns/:turnId/stop');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        const result = await stopNebulaTurn({
          store,
          actor,
          threadId: body.threadId ?? null,
          turnId: params.turnId,
        });
        sendJson(res, 200, result);
        return true;
      }

      // V4.0 Card Portability (Move / Copy)
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/cards/:cardId/move');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        const result = await moveCard(store, actor, {
          sourceSpaceId: params.spaceId,
          cardId: params.cardId,
          targetSpaceId: body.targetSpaceId,
          targetIndex: body.targetIndex ?? null,
        });
        sendJson(res, 200, result);
        return true;
      }

      params = matchPath(pathname, '/api/v3/spaces/:spaceId/cards/:cardId/copy');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        const result = await copyCard(store, actor, {
          sourceSpaceId: params.spaceId,
          cardId: params.cardId,
          targetSpaceId: body.targetSpaceId,
          includeData: Boolean(body.includeData),
        });
        sendJson(res, 200, result);
        return true;
      }

      // V4.0 Home Desk Pins
      if (pathname === '/api/v3/home/pins') {
        if (method === 'GET') {
          const pins = await listHomePins(store, actor);
          sendJson(res, 200, { pins });
          return true;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const result = await pinCardToHome(store, actor, {
            spaceId: body.spaceId,
            cardId: body.cardId,
          });
          sendJson(res, 201, result);
          return true;
        }
      }

      if (pathname === '/api/v3/home/pins/order' && method === 'PATCH') {
        const body = await readJsonBody(req);
        const pins = await reorderHomePins(store, actor, body);
        sendJson(res, 200, { pins });
        return true;
      }

      params = matchPath(pathname, '/api/v3/home/pins/:pinId');
      if (params && method === 'DELETE') {
        const result = await unpinHomeCard(store, actor, params.pinId);
        sendJson(res, 200, result);
        return true;
      }

      // V4.0 Quick Space Polls
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/polls');
      if (params) {
        if (method === 'GET') {
          const cardId = parsedUrl.searchParams.get('cardId') || null;
          const polls = await listPolls(store, actor, params.spaceId, { cardId });
          sendJson(res, 200, { polls });
          return true;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const poll = await createPoll(store, actor, params.spaceId, body);
          sendJson(res, 201, { poll });
          return true;
        }
      }

      params = matchPath(pathname, '/api/v3/spaces/:spaceId/polls/:pollId/vote');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        const poll = await votePoll(store, actor, params.spaceId, params.pollId, body);
        sendJson(res, 200, { poll });
        return true;
      }

      params = matchPath(pathname, '/api/v3/spaces/:spaceId/polls/:pollId/close');
      if (params && method === 'POST') {
        await readJsonBody(req);
        const poll = await closePoll(store, actor, params.spaceId, params.pollId);
        sendJson(res, 200, { poll });
        return true;
      }

      // V4.0 Interactive Card Action (ACL-gated deterministic write or approval proposal)
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/cards/:cardId/widget-action');
      if (params && method === 'POST') {
        const body = await readJsonBody(req);
        const result = await executeWidgetAction(store, actor, params.spaceId, params.cardId, body);
        sendJson(res, 200, result);
        return true;
      }

      // V4.1 Product Telemetry Batched Ingestion (V41-11)
      if (pathname === '/api/v3/telemetry/events' && method === 'POST') {
        const body = await readJsonBody(req);
        const telemetryEnabled = String(env?.ENABLE_PRODUCT_TELEMETRY ?? 'true').toLowerCase() !== 'false';
        if (!telemetryEnabled) {
          sendJson(res, 202, { accepted: 0, disabled: true });
          return true;
        }
        const events = Array.isArray(body.events) ? body.events : null;
        if (!events || events.length === 0 || events.length > MAX_TELEMETRY_BATCH) {
          throw new V3StoreError(
            400,
            'INVALID_TELEMETRY_BATCH',
            `events must be a non-empty array of at most ${MAX_TELEMETRY_BATCH} items.`
          );
        }

        const userUuid = normalizeUserUuid(actor.id);
        const tenantId = actor.tenantId || (userUuid ? `ten_${userUuid.replace(/-/g, '').slice(0, 16)}` : `ten_${actor.id}`);
        const rows = [];

        for (const item of events) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw new V3StoreError(400, 'INVALID_TELEMETRY_EVENT', 'Each telemetry event must be an object.');
          }
          const eventName = typeof item.event_name === 'string'
            ? item.event_name.trim()
            : typeof item.eventName === 'string'
              ? item.eventName.trim()
              : '';
          if (!ALLOWED_PRODUCT_EVENTS.has(eventName)) {
            throw new V3StoreError(400, 'INVALID_TELEMETRY_EVENT', `Unsupported telemetry event "${eventName}".`);
          }

          const rawProps = item.props_json ?? item.props ?? {};
          if (!rawProps || typeof rawProps !== 'object' || Array.isArray(rawProps)) {
            throw new V3StoreError(400, 'INVALID_TELEMETRY_PROPS', 'props_json must be a plain object.');
          }
          const cleanProps = {};
          for (const [k, v] of Object.entries(rawProps)) {
            if (!ALLOWED_TELEMETRY_PROP_KEYS.has(k)) {
              throw new V3StoreError(
                400,
                'INVALID_TELEMETRY_PROPS',
                `Disallowed or PII telemetry property "${k}" rejected.`
              );
            }
            if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') {
              throw new V3StoreError(
                400,
                'INVALID_TELEMETRY_PROPS',
                `Telemetry property "${k}" must be a primitive value.`
              );
            }
            cleanProps[k] = typeof v === 'string' ? v.slice(0, 128) : v;
          }

          const rawSpaceId = item.space_id ?? item.spaceId ?? cleanProps.spaceId ?? null;
          rows.push({
            tenant_id: tenantId,
            user_id: userUuid,
            space_id: rawSpaceId ? String(rawSpaceId) : null,
            event_name: eventName,
            props_json: cleanProps,
          });
        }

        if (typeof telemetrySink === 'function') {
          await telemetrySink(rows);
        } else {
          await activeEphemeralStore.insertProductEvents(rows);
        }

        sendJson(res, 202, { accepted: rows.length });
        return true;
      }

      // V4.1 Web Vitals Telemetry Ingestion (V41-05)
      if (pathname === '/api/v3/telemetry/vitals' && method === 'POST') {
        const body = await readJsonBody(req);
        const telemetryEnabled = String(env?.ENABLE_PRODUCT_TELEMETRY ?? 'true').toLowerCase() !== 'false';
        if (!telemetryEnabled) {
          sendJson(res, 202, { accepted: 0, disabled: true });
          return true;
        }

        const items = Array.isArray(body?.vitals)
          ? body.vitals
          : body && typeof body === 'object' && !Array.isArray(body)
            ? [body]
            : null;

        if (!items || items.length === 0 || items.length > MAX_TELEMETRY_BATCH) {
          throw new V3StoreError(
            400,
            'INVALID_VITAL_BATCH',
            `vitals must be a non-empty object or array of at most ${MAX_TELEMETRY_BATCH} items.`
          );
        }

        const userUuid = normalizeUserUuid(actor.id);
        const tenantId = actor.tenantId || (userUuid ? `ten_${userUuid.replace(/-/g, '').slice(0, 16)}` : `ten_${actor.id}`);
        const rows = [];

        for (const item of items) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw new V3StoreError(400, 'INVALID_VITAL_PAYLOAD', 'Each vital payload must be an object.');
          }
          for (const key of Object.keys(item)) {
            if (!ALLOWED_VITAL_KEYS.has(key)) {
              throw new V3StoreError(400, 'INVALID_VITAL_PAYLOAD', `Disallowed or PII vital property "${key}" rejected.`);
            }
          }

          const metric = typeof item.metric === 'string'
            ? item.metric.trim()
            : typeof item.name === 'string'
              ? item.name.trim()
              : '';
          if (!ALLOWED_VITAL_METRICS.has(metric)) {
            throw new V3StoreError(400, 'INVALID_VITAL_PAYLOAD', `Unsupported Web Vital metric "${metric}".`);
          }

          if (typeof item.value !== 'number' || !Number.isFinite(item.value) || item.value < 0) {
            throw new V3StoreError(400, 'INVALID_VITAL_PAYLOAD', 'Web Vital value must be a finite non-negative number.');
          }

          const props = {
            metric,
            value: item.value,
          };

          if (item.rating !== undefined) {
            if (typeof item.rating !== 'string' || !ALLOWED_VITAL_RATINGS.has(item.rating)) {
              throw new V3StoreError(400, 'INVALID_VITAL_PAYLOAD', `Invalid Web Vital rating "${item.rating}".`);
            }
            props.rating = item.rating;
          }

          if (item.route !== undefined) {
            if (
              typeof item.route !== 'string' ||
              !item.route.startsWith('/') ||
              item.route.length > 128 ||
              item.route.includes('?') ||
              item.route.includes('#') ||
              item.route.includes('@')
            ) {
              throw new V3StoreError(400, 'INVALID_VITAL_PAYLOAD', 'Invalid or unsafe route path in Web Vital payload.');
            }
            props.route = item.route;
          }

          if (item.navigationType !== undefined) {
            if (typeof item.navigationType !== 'string' || !ALLOWED_VITAL_NAV_TYPES.has(item.navigationType)) {
              throw new V3StoreError(400, 'INVALID_VITAL_PAYLOAD', `Invalid navigationType "${item.navigationType}".`);
            }
            props.navigationType = item.navigationType;
          }

          const rawSpaceId = item.space_id ?? item.spaceId ?? null;
          if (rawSpaceId !== null && (typeof rawSpaceId !== 'string' || rawSpaceId.length > 64)) {
            throw new V3StoreError(400, 'INVALID_VITAL_PAYLOAD', 'Invalid spaceId in Web Vital payload.');
          }

          rows.push({
            tenant_id: tenantId,
            user_id: userUuid,
            space_id: rawSpaceId ? String(rawSpaceId) : null,
            event_name: 'web_vital',
            props_json: props,
          });
        }

        if (typeof telemetrySink === 'function') {
          await telemetrySink(rows);
        } else {
          await activeEphemeralStore.insertProductEvents(rows);
        }

        sendJson(res, 202, { accepted: rows.length });
        return true;
      }

      // Audit Logs
      params = matchPath(pathname, '/api/v3/spaces/:spaceId/audit');
      if (params && method === 'GET') {
        const logs = await store.listAuditLogs(actor, params.spaceId);
        sendJson(res, 200, { logs });
        return true;
      }

      // Personal Nebula Assistant V5 modular host routes (T2–T21, feature-flagged via NEBULA_V5_ENABLED)
      if (
        await handleNebulaV5Routes({
          req,
          res,
          method,
          pathname,
          url,
          actor,
          store,
          nebulaStore: activeNebulaCoreStore,
          matchPath,
          readJsonBody,
          sendJson,
          env,
        })
      ) {
        return true;
      }

      // Unified Petri Kernel SSE stream & command routes (PK-03)
      if (
        await handlePetriRoutes({
          req,
          res,
          method,
          pathname,
          url: parsedUrl,
          actor,
          store,
          pool: store?.pool || null,
          connectorPool,
          principal: resolveCallerPrincipal(req, actor),
          resolvePrincipal,
          matchPath,
          readJsonBody,
          sendJson,
          env,
        })
      ) {
        return true;
      }

      // Wave 5 & Wave 6 extension routes (#7, #8, #10, #13, #15, #16, #17-#20)
      if (
        await handleV3ExtensionRoutes({
          req,
          res,
          method,
          pathname,
          url,
          actor,
          store,
          matchPath,
          readJsonBody,
          sendJson,
        })
      ) {
        return true;
      }

      sendJson(res, 404, {
        error: 'NOT_FOUND',
        message: `No V3 route matches ${method} ${pathname}`,
      });
      return true;
    } catch (err) {
      if (err instanceof V3StoreError) {
        if (err.status >= 500) {
          console.error(`[V3Router] ${method} ${pathname} (${err.status} ${err.code}): ${err.message}`);
        }
        const extraHeaders = err.status === 413 ? { Connection: 'close' } : {};
        sendJson(res, err.status, {
          error: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
        }, extraHeaders);
        return true;
      }
      console.error(`[V3Router] Internal error ${method} ${pathname}: ${err?.message || String(err)}`);
      sendJson(res, 500, {
        error: 'INTERNAL_ERROR',
        message: err?.message || 'Unexpected server error.',
      });
      return true;
    }
  };
}
