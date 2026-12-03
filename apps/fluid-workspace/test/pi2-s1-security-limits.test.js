import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { createV3SpaceStore } from '../modules/v3/store.js';
import { createV3Router } from '../modules/v3/router.js';
import { createEphemeralStore } from '../modules/v3/ephemeral-store.js';
import {
  CALM_RATE_LIMIT_MESSAGE,
  CALM_BUDGET_LIMIT_MESSAGE,
  enforceAiEndpointGate,
} from '../modules/v3/rate-limit.js';
import { createNebulaCoreStore } from '../modules/nebula-core/store.js';
import { handleNebulaV5Routes } from '../modules/nebula-core/router-nebula-v5.js';
import { getOrCreatePetriContext, handlePetriRoutes } from '../modules/petri-runtime/router-petri.js';
import { getCloudSqlPool, closeCloudSqlPool } from '../../../dist/db/index.js';

function matchPath(pathname, pattern) {
  const pathParts = pathname.split('/').filter(Boolean);
  const patternParts = pattern.split('/').filter(Boolean);
  if (pathParts.length !== patternParts.length) return null;
  const params = {};
  for (let i = 0; i < patternParts.length; i += 1) {
    const pat = patternParts[i];
    const actual = pathParts[i];
    if (pat.startsWith(':')) {
      params[pat.slice(1)] = decodeURIComponent(actual);
    } else if (pat !== actual) {
      return null;
    }
  }
  return params;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function createInProcessResponse() {
  let statusCode = 200;
  const headers = {};
  const chunks = [];
  let ended = false;
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  return {
    get statusCode() {
      return statusCode;
    },
    set statusCode(code) {
      statusCode = code;
    },
    get writableEnded() {
      return ended;
    },
    headersSent: false,
    setHeader(name, value) {
      headers[String(name).toLowerCase()] = String(value);
    },
    getHeader(name) {
      return headers[String(name).toLowerCase()];
    },
    writeHead(code, hdrs = {}) {
      statusCode = code;
      this.headersSent = true;
      for (const [k, v] of Object.entries(hdrs)) {
        headers[String(k).toLowerCase()] = String(v);
      }
    },
    write(chunk) {
      if (chunk !== undefined && chunk !== null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      return true;
    },
    end(chunk) {
      if (chunk !== undefined && chunk !== null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      ended = true;
      this.headersSent = true;
      resolveDone();
    },
    async result() {
      await done;
      const text = Buffer.concat(chunks).toString('utf8');
      return {
        status: statusCode,
        headers,
        data: text ? JSON.parse(text) : null,
      };
    },
  };
}

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

async function callHandler(handlerFn, { method, path, actorId = 'usr_owner', body = undefined, headers = {} }) {
  const url = new URL(path, 'http://localhost');
  const req = new PassThrough();
  req.method = method;
  req.url = path;
  req.headers = {
    'content-type': 'application/json',
    ...(actorId ? { 'x-space-mango-actor': actorId } : {}),
    ...headers,
  };
  if (body !== undefined) {
    req.end(JSON.stringify(body));
  } else {
    req.end();
  }
  const res = createInProcessResponse();
  const handled = await handlerFn({ req, res, method, pathname: url.pathname, url, actor: actorId ? { id: actorId } : null });
  if (!handled && !res.writableEnded) {
    sendJson(res, 404, { error: 'NOT_FOUND' });
  }
  return res.result();
}

describe('PI2-S1-02 Security Limits: DB Pool Ceiling, AI Rate/Budget Gate & Petri Role Check', () => {
  it('enforces bounded Cloud SQL pool max ceiling in src/db/index.ts', async () => {
    const baseEnv = {
      SQL_HOST: '127.0.0.1',
      SQL_DB_NAME: 'test_db',
      SQL_USER: 'test_user',
      SQL_PASSWORD: 'pw',
    };

    await closeCloudSqlPool();
    const prodPool = getCloudSqlPool({ ...baseEnv, NODE_ENV: 'production' });
    assert.equal(prodPool.options.max, 5);
    await closeCloudSqlPool();

    const devPool = getCloudSqlPool({ ...baseEnv, NODE_ENV: 'development' });
    assert.equal(devPool.options.max, 10);
    await closeCloudSqlPool();

    const cappedPool = getCloudSqlPool({ ...baseEnv, NODE_ENV: 'production', SQL_POOL_MAX: '100' });
    assert.equal(cappedPool.options.max, 20);
    await closeCloudSqlPool();

    const flooredPool = getCloudSqlPool({ ...baseEnv, NODE_ENV: 'production', SQL_POOL_MAX: '-3' });
    assert.equal(flooredPool.options.max, 1);
    await closeCloudSqlPool();
  });

  it('enforceAiEndpointGate returns calm 429 JSON for rate limit and daily budget', async () => {
    const ephemeralStore = createEphemeralStore();
    const env = { RATE_LIMIT_NEBULA_PER_MIN: '2', DAILY_AI_BUDGET_MICROCENTS: '50' };

    const g1 = await enforceAiEndpointGate({ ephemeralStore, actorId: 'usr_gate', bucketKind: 'nebula', env });
    assert.equal(g1.allowed, true);
    const g2 = await enforceAiEndpointGate({ ephemeralStore, actorId: 'usr_gate', bucketKind: 'nebula', env });
    assert.equal(g2.allowed, true);

    const rateBlocked = await enforceAiEndpointGate({ ephemeralStore, actorId: 'usr_gate', bucketKind: 'nebula', env });
    assert.equal(rateBlocked.allowed, false);
    assert.equal(rateBlocked.status, 429);
    assert.equal(rateBlocked.budgetExceeded, false);
    assert.ok(rateBlocked.retryAfterSeconds >= 1);
    assert.equal(rateBlocked.headers['Retry-After'], String(rateBlocked.retryAfterSeconds));
    assert.equal(rateBlocked.body.message, CALM_RATE_LIMIT_MESSAGE);

    await ephemeralStore.incrementDailySpend({ userId: 'usr_gate', deltaMicrocents: 50 });
    const budgetBlocked = await enforceAiEndpointGate({ ephemeralStore, actorId: 'usr_gate', bucketKind: 'nebula', env });
    assert.equal(budgetBlocked.allowed, false);
    assert.equal(budgetBlocked.status, 429);
    assert.equal(budgetBlocked.budgetExceeded, true);
    assert.equal(budgetBlocked.body.error, 'DAILY_AI_BUDGET_EXCEEDED');
    assert.equal(budgetBlocked.body.message, CALM_BUDGET_LIMIT_MESSAGE);
  });

  it('positive: authorized owner/member/editor requests succeed across V3, V5, and Petri /command and increment spend', async () => {
    const store = createV3SpaceStore();
    const nebulaStore = createNebulaCoreStore({ pool: null });
    const ephemeralStore = createEphemeralStore();
    const env = { RATE_LIMIT_NEBULA_PER_MIN: '10', DAILY_AI_BUDGET_MICROCENTS: '1000' };

    const v3Handler = createV3Router({ store, ephemeralStore, env });
    const createdSpace = await store.createSpace({ id: 'usr_owner' }, { name: 'Team Space' });
    const space = createdSpace.space || createdSpace;
    const spaceId = space.id || space.spaceId;
    await store.addMember({ id: 'usr_owner' }, spaceId, { userId: 'usr_editor', role: 'editor' });

    const threadRes = await callHandler(
      ({ req, res, url }) => v3Handler(req, res, url),
      { method: 'POST', path: '/api/v3/nebula/threads', actorId: 'usr_editor', body: { title: 'Positive Thread' } }
    );
    assert.equal(threadRes.status, 201);

    const v3Turn = await callHandler(
      ({ req, res, url }) => v3Handler(req, res, url),
      {
        method: 'POST',
        path: '/api/v3/nebula/turn',
        actorId: 'usr_editor',
        body: { threadId: threadRes.data.thread.id, message: 'Summarize notes' },
      }
    );
    assert.equal(v3Turn.status, 201);

    const v5Res = await callHandler(
      ({ req, res, method, pathname, url, actor }) =>
        handleNebulaV5Routes({
          req,
          res,
          method,
          pathname,
          url,
          actor,
          store,
          nebulaStore,
          ephemeralStore,
          matchPath,
          readJsonBody,
          sendJson,
          env,
        }),
      {
        method: 'POST',
        path: '/api/v3/nebula/requests',
        actorId: 'usr_editor',
        body: { clientRequestKey: 'v5_pos_1', promptText: 'Draft a quick summary', spaceId: spaceId },
      }
    );
    assert.ok(v5Res.status === 200 || v5Res.status === 202, `expected 200/202, got ${v5Res.status}`);
    const spendAfterV5 = await ephemeralStore.getDailySpend({ userId: 'usr_editor' });
    assert.ok(spendAfterV5 >= 15, `expected spend >= 15 after V5, got ${spendAfterV5}`);

    const petriCtx = getOrCreatePetriContext({ store, pool: null, env });
    await petriCtx.petriStore.setSpaceMember({ spaceId: spaceId, userId: 'usr_editor', role: 'editor' });

    const petriRes = await callHandler(
      ({ req, res, method, pathname, url, actor }) =>
        handlePetriRoutes({
          req,
          res,
          method,
          pathname,
          url,
          actor,
          store,
          ephemeralStore,
          pool: null,
          matchPath,
          readJsonBody,
          sendJson,
          env,
        }),
      {
        method: 'POST',
        path: `/api/v3/spaces/${spaceId}/command`,
        actorId: 'usr_editor',
        headers: { 'x-petri-drain-mode': 'manual' },
        body: {
          commandType: 'dispatch_utterance',
          clientRequestKey: 'petri_pos_1',
          utterance: 'Organize tasks',
        },
      }
    );
    assert.equal(petriRes.status, 202);
    const spendAfterPetri = await ephemeralStore.getDailySpend({ userId: 'usr_editor' });
    assert.ok(spendAfterPetri > spendAfterV5, `expected spend to increment after Petri dispatch_utterance`);
  });

  it('negative 1: bursting V5 /nebula/requests and Petri dispatch_utterance returns 429 + Retry-After + calm message', async () => {
    const store = createV3SpaceStore();
    const nebulaStore = createNebulaCoreStore({ pool: null });
    const ephemeralStore = createEphemeralStore();
    const env = { RATE_LIMIT_NEBULA_PER_MIN: '2' };
    const createdSpace = await store.createSpace({ id: 'usr_burst' }, { name: 'Burst Space' });
    const space = createdSpace.space || createdSpace;
    const spaceId = space.id || space.spaceId;

    for (let i = 0; i < 2; i += 1) {
      const ok = await callHandler(
        ({ req, res, method, pathname, url, actor }) =>
          handleNebulaV5Routes({
            req,
            res,
            method,
            pathname,
            url,
            actor,
            store,
            nebulaStore,
            ephemeralStore,
            matchPath,
            readJsonBody,
            sendJson,
            env,
          }),
        {
          method: 'POST',
          path: '/api/v3/nebula/requests',
          actorId: 'usr_burst',
          body: { clientRequestKey: `v5_burst_${i}`, promptText: `Request ${i}`, spaceId: spaceId },
        }
      );
      assert.ok(ok.status === 200 || ok.status === 202);
    }

    const v5Blocked = await callHandler(
      ({ req, res, method, pathname, url, actor }) =>
        handleNebulaV5Routes({
          req,
          res,
          method,
          pathname,
          url,
          actor,
          store,
          nebulaStore,
          ephemeralStore,
          matchPath,
          readJsonBody,
          sendJson,
          env,
        }),
      {
        method: 'POST',
        path: '/api/v3/nebula/requests',
        actorId: 'usr_burst',
        body: { clientRequestKey: 'v5_burst_3', promptText: 'Request 3', spaceId: spaceId },
      }
    );
    assert.equal(v5Blocked.status, 429);
    assert.ok(Number(v5Blocked.headers['retry-after']) >= 1);
    assert.equal(v5Blocked.data.message, CALM_RATE_LIMIT_MESSAGE);
    assert.equal(v5Blocked.data.budgetExceeded, false);

    // Same actor on Petri dispatch_utterance is also throttled by the shared bucket
    const petriCtx = getOrCreatePetriContext({ store, pool: null, env });
    await petriCtx.petriStore.setSpaceMember({ spaceId: spaceId, userId: 'usr_burst', role: 'owner' });

    const petriBlocked = await callHandler(
      ({ req, res, method, pathname, url, actor }) =>
        handlePetriRoutes({
          req,
          res,
          method,
          pathname,
          url,
          actor,
          store,
          ephemeralStore,
          pool: null,
          matchPath,
          readJsonBody,
          sendJson,
          env,
        }),
      {
        method: 'POST',
        path: `/api/v3/spaces/${spaceId}/command`,
        actorId: 'usr_burst',
        headers: { 'x-petri-drain-mode': 'manual' },
        body: {
          commandType: 'dispatch_utterance',
          clientRequestKey: 'petri_burst_1',
          utterance: 'Burst utterance',
        },
      }
    );
    assert.equal(petriBlocked.status, 429);
    assert.ok(Number(petriBlocked.headers['retry-after']) >= 1);
    assert.equal(petriBlocked.data.message, CALM_RATE_LIMIT_MESSAGE);
  });

  it('negative 2: exceeding DAILY_AI_BUDGET_MICROCENTS blocks V3, V5 & Petri AI while $0-LLM ui_mutation and record reads stay 200', async () => {
    const store = createV3SpaceStore();
    const nebulaStore = createNebulaCoreStore({ pool: null });
    const ephemeralStore = createEphemeralStore();
    const env = { RATE_LIMIT_NEBULA_PER_MIN: '50', DAILY_AI_BUDGET_MICROCENTS: '100' };
    const v3Handler = createV3Router({ store, ephemeralStore, env });

    const createdSpace = await store.createSpace(
      { id: 'usr_budget' },
      {
        name: 'Budget Space',
        entities: {
          ent_items: { id: 'ent_items', name: 'Items', fields: [{ id: 'title', name: 'Title', type: 'string' }] },
        },
      }
    );
    const space = createdSpace.space || createdSpace;
    const spaceId = space.id || space.spaceId;
    const threadRes = await callHandler(
      ({ req, res, url }) => v3Handler(req, res, url),
      { method: 'POST', path: '/api/v3/nebula/threads', actorId: 'usr_budget', body: { title: 'Budget Thread' } }
    );
    assert.equal(threadRes.status, 201);

    await ephemeralStore.incrementDailySpend({ userId: 'usr_budget', deltaMicrocents: 100 });

    const v3Blocked = await callHandler(
      ({ req, res, url }) => v3Handler(req, res, url),
      {
        method: 'POST',
        path: '/api/v3/nebula/turn',
        actorId: 'usr_budget',
        body: { threadId: threadRes.data.thread.id, message: 'Blocked turn' },
      }
    );
    assert.equal(v3Blocked.status, 429);
    assert.equal(v3Blocked.data.budgetExceeded, true);
    assert.equal(v3Blocked.data.message, CALM_BUDGET_LIMIT_MESSAGE);

    const v5Blocked = await callHandler(
      ({ req, res, method, pathname, url, actor }) =>
        handleNebulaV5Routes({
          req,
          res,
          method,
          pathname,
          url,
          actor,
          store,
          nebulaStore,
          ephemeralStore,
          matchPath,
          readJsonBody,
          sendJson,
          env,
        }),
      {
        method: 'POST',
        path: '/api/v3/nebula/requests',
        actorId: 'usr_budget',
        body: { clientRequestKey: 'v5_budget_1', promptText: 'Blocked V5 request', spaceId: spaceId },
      }
    );
    assert.equal(v5Blocked.status, 429);
    assert.equal(v5Blocked.data.budgetExceeded, true);
    assert.equal(v5Blocked.data.message, CALM_BUDGET_LIMIT_MESSAGE);

    const petriCtx = getOrCreatePetriContext({ store, pool: null, env });
    await petriCtx.petriStore.setSpaceMember({ spaceId: spaceId, userId: 'usr_budget', role: 'owner' });

    const petriBlocked = await callHandler(
      ({ req, res, method, pathname, url, actor }) =>
        handlePetriRoutes({
          req,
          res,
          method,
          pathname,
          url,
          actor,
          store,
          ephemeralStore,
          pool: null,
          matchPath,
          readJsonBody,
          sendJson,
          env,
        }),
      {
        method: 'POST',
        path: `/api/v3/spaces/${spaceId}/command`,
        actorId: 'usr_budget',
        headers: { 'x-petri-drain-mode': 'manual' },
        body: {
          commandType: 'dispatch_utterance',
          clientRequestKey: 'petri_budget_1',
          utterance: 'Blocked utterance',
        },
      }
    );
    assert.equal(petriBlocked.status, 429);
    assert.equal(petriBlocked.data.budgetExceeded, true);
    assert.equal(petriBlocked.data.message, CALM_BUDGET_LIMIT_MESSAGE);

    // $0-LLM record read still returns 200
    const recordsRead = await callHandler(
      ({ req, res, url }) => v3Handler(req, res, url),
      { method: 'GET', path: `/api/v3/spaces/${spaceId}/entities/ent_items/records`, actorId: 'usr_budget' }
    );
    assert.equal(recordsRead.status, 200);

    // $0-LLM Petri ui_mutation still returns 200
    const uiMutationRes = await callHandler(
      ({ req, res, method, pathname, url, actor }) =>
        handlePetriRoutes({
          req,
          res,
          method,
          pathname,
          url,
          actor,
          store,
          ephemeralStore,
          pool: null,
          matchPath,
          readJsonBody,
          sendJson,
          env,
        }),
      {
        method: 'POST',
        path: `/api/v3/spaces/${spaceId}/command`,
        actorId: 'usr_budget',
        body: {
          commandType: 'ui_mutation',
          blockId: 'blk_1',
          expectedVersion: 0,
          operation: 'filter',
          propsPatch: { title: 'Still works!' },
        },
      }
    );
    assert.equal(uiMutationRes.status, 200);
    assert.equal(uiMutationRes.data.ok, true);
  });

  it('negative 3: viewer role calling dispatch_utterance receives 403 FORBIDDEN', async () => {
    const store = createV3SpaceStore();
    const ephemeralStore = createEphemeralStore();
    const env = { RATE_LIMIT_NEBULA_PER_MIN: '10' };

    const createdSpace = await store.createSpace({ id: 'usr_owner' }, { name: 'Viewer Space' });
    const space = createdSpace.space || createdSpace;
    const spaceId = space.id || space.spaceId;
    await store.addMember({ id: 'usr_owner' }, spaceId, { userId: 'usr_viewer', role: 'viewer' });

    const petriCtx = getOrCreatePetriContext({ store, pool: null, env });
    await petriCtx.petriStore.setSpaceMember({ spaceId: spaceId, userId: 'usr_viewer', role: 'viewer' });

    const res = await callHandler(
      ({ req, res, method, pathname, url, actor }) =>
        handlePetriRoutes({
          req,
          res,
          method,
          pathname,
          url,
          actor,
          store,
          ephemeralStore,
          pool: null,
          matchPath,
          readJsonBody,
          sendJson,
          env,
        }),
      {
        method: 'POST',
        path: `/api/v3/spaces/${spaceId}/command`,
        actorId: 'usr_viewer',
        headers: { 'x-petri-drain-mode': 'manual' },
        body: {
          commandType: 'dispatch_utterance',
          clientRequestKey: 'petri_viewer_1',
          utterance: 'Viewer trying to run agent',
        },
      }
    );
    assert.equal(res.status, 403);
    assert.equal(res.data.error.code, 'FORBIDDEN');
  });
});
