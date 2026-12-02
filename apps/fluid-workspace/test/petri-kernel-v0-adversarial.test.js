import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import {
  ReadOnlyConnectorRunner,
  claimTransition,
  createLaneTransitionHandlers,
  executeTransition,
  sweepExpiredTransitions,
} from '@space-mango/petri-kernel';
import {
  drainPetriTransitions,
  getOrCreatePetriContext,
  handlePetriRoutes,
} from '../modules/petri-runtime/router-petri.js';

let harnessCounter = 0;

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

function sendJson(res, status, payload) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function createMockPgNotifyPool() {
  const activeClients = new Set();
  const emitter = new EventEmitter();
  return {
    getActiveClientCount: () => activeClients.size,
    async connect() {
      const listeners = new Map();
      const client = {
        on(ev, fn) {
          if (!listeners.has(ev)) listeners.set(ev, []);
          listeners.get(ev).push(fn);
          emitter.on(ev, fn);
        },
        removeAllListeners(ev) {
          const fns = listeners.get(ev) || [];
          for (const fn of fns) emitter.off(ev, fn);
          listeners.delete(ev);
        },
        async query(sql) {
          if (/^LISTEN\b/i.test(sql)) {
            activeClients.add(client);
          } else if (/^UNLISTEN\b/i.test(sql)) {
            activeClients.delete(client);
          }
          return { rows: [], rowCount: 0 };
        },
        release() {
          activeClients.delete(client);
        },
      };
      return client;
    },
    async query() {
      return { rows: [], rowCount: 0 };
    },
  };
}

function normalizeHeaders(headers = {}) {
  const out = {};
  for (const [k, v] of Object.entries(headers)) {
    if (v !== undefined) out[k.toLowerCase()] = v;
  }
  return out;
}

function createInProcessResponse() {
  const res = new PassThrough();
  res.statusCode = 200;
  res.headers = {};
  res.socket = { setNoDelay() {} };
  let headResolved = false;
  let resolveHead;
  const headPromise = new Promise((r) => {
    resolveHead = r;
  });

  res.writeHead = (status, headers = {}) => {
    res.statusCode = status;
    res.headers = normalizeHeaders(headers);
    if (!headResolved) {
      headResolved = true;
      resolveHead();
    }
    return res;
  };
  res.flushHeaders = () => {
    if (!headResolved) {
      headResolved = true;
      resolveHead();
    }
  };
  const origEnd = res.end.bind(res);
  res.end = (...args) => {
    if (!headResolved) {
      headResolved = true;
      resolveHead();
    }
    return origEnd(...args);
  };
  res.waitForHead = () => headPromise;
  return res;
}

async function createTestHarness(t, options = {}) {
  const storeKey = { id: `test_store_${++harnessCounter}` };
  const overrides = {};
  if (options.computeRunner) overrides.computeRunner = options.computeRunner;
  if (options.ontologyProvider) overrides.ontologyProvider = options.ontologyProvider;
  if (options.fanout) overrides.fanout = options.fanout;

  const ctx = getOrCreatePetriContext({
    store: storeKey,
    pool: options.pool ?? null,
    overrides,
  });

  if (options.fanoutPool) {
    // Allow testing single LISTEN connection fanout alongside in-memory petriStore.
    const { createPgNotifyFanout } = await import('../modules/petri-runtime/pg-fanout.js');
    const pgFanout = createPgNotifyFanout({ pool: options.fanoutPool, channel: 'space_events_test' });
    await pgFanout.ensureListening();
    const unsubBridge = ctx.fanout.subscribe('*', (ev) => pgFanout.publishLocal(ev));
    const origClose = pgFanout.close.bind(pgFanout);
    t.after(async () => {
      unsubBridge();
      await origClose();
    });
    ctx.pgFanout = pgFanout;
  }

  const spaceId = options.spaceId ?? `sp_adv_${harnessCounter}`;
  const tenantId = options.tenantId ?? 'tnt_default';

  for (const m of options.members ?? [{ userId: 'owner_1', role: 'owner' }]) {
    await ctx.petriStore.setSpaceMember({
      spaceId,
      userId: m.userId,
      role: m.role,
      invitedBy: 'owner_1',
    });
  }

  for (const p of options.cardPermissions ?? []) {
    await ctx.petriStore.setCardPermission({
      spaceId,
      cardId: p.cardId,
      role: p.role,
      access: p.access,
    });
  }

  if (options.planTier) {
    await ctx.petriStore.upsertTenantEntitlement({
      tenantId,
      planTier: options.planTier,
    });
  }

  const sseConnections = new Set();

  t.after(async () => {
    for (const conn of sseConnections) {
      conn.close();
    }
    await ctx.fanout.close();
  });

  async function dispatchInProcess({ method, reqPath, body = null, reqOptions = {} }) {
    const url = new URL(reqPath, 'http://localhost');
    const headers = normalizeHeaders({
      ...(reqOptions.actor ? { 'x-space-mango-actor': reqOptions.actor } : {}),
      ...(reqOptions.tenantId ? { 'x-space-mango-tenant': reqOptions.tenantId } : {}),
      ...(reqOptions.headers ?? {}),
    });
    const req = new PassThrough();
    req.method = method;
    req.url = reqPath;
    req.headers = headers;
    if (body !== null) {
      req.end(JSON.stringify(body));
    } else {
      req.end();
    }

    const res = createInProcessResponse();
    const actorHeader = headers['x-space-mango-actor'];
    const headerTenant = headers['x-space-mango-tenant'];
    const actor = actorHeader ? { id: actorHeader, tenantId: headerTenant || tenantId } : null;

    const routePromise = handlePetriRoutes({
      req,
      res,
      method,
      pathname: url.pathname,
      url,
      actor,
      store: storeKey,
      pool: null,
      matchPath,
      readJsonBody,
      sendJson,
    }).then((handled) => {
      if (!handled) {
        sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
      }
    });

    return { req, res, routePromise };
  }

  async function requestJson(method, reqPath, body = null, reqOptions = {}) {
    const { res, routePromise } = await dispatchInProcess({ method, reqPath, body, reqOptions });
    const chunks = [];
    const done = new Promise((resolve, reject) => {
      res.on('data', (c) => chunks.push(c));
      res.on('end', resolve);
      res.on('error', reject);
    });
    await Promise.all([routePromise, done]);
    const raw = Buffer.concat(chunks).toString('utf8');
    let parsed = raw;
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      // keep raw text
    }
    return { status: res.statusCode, body: parsed, headers: res.headers };
  }

  async function openSse(reqPath, reqOptions = {}) {
    const { req, res, routePromise } = await dispatchInProcess({
      method: 'GET',
      reqPath,
      body: null,
      reqOptions: {
        ...reqOptions,
        headers: { accept: 'text/event-stream', ...(reqOptions.headers ?? {}) },
      },
    });
    await Promise.race([res.waitForHead(), routePromise]);

    if (res.statusCode !== 200) {
      const chunks = [];
      for await (const c of res) chunks.push(c);
      throw new Error(`SSE connection failed (${res.statusCode}): ${Buffer.concat(chunks).toString('utf8')}`);
    }

    const frames = [];
    const waiters = [];
    let buffer = '';
    let ended = false;

    const conn = {
      status: res.statusCode,
      frames,
      get ended() {
        return ended;
      },
      waitForFrame(predicate, timeoutMs = 4000) {
        const existing = frames.find(predicate);
        if (existing) return Promise.resolve(existing);
        return new Promise((resWait, rejWait) => {
          const timer = setTimeout(() => {
            const idx = waiters.indexOf(entry);
            if (idx >= 0) waiters.splice(idx, 1);
            rejWait(new Error(`Timed out waiting for SSE frame after ${timeoutMs}ms`));
          }, timeoutMs);
          const entry = {
            predicate,
            resolve: (frame) => {
              clearTimeout(timer);
              resWait(frame);
            },
          };
          waiters.push(entry);
        });
      },
      waitForEnd(timeoutMs = 4000) {
        if (ended) return Promise.resolve();
        return new Promise((resEnd, rejEnd) => {
          const timer = setTimeout(() => rejEnd(new Error('Timed out waiting for SSE close')), timeoutMs);
          res.once('end', () => {
            clearTimeout(timer);
            resEnd();
          });
        });
      },
      close() {
        if (ended) return;
        ended = true;
        req.emit('close');
        res.destroy();
      },
    };
    sseConnections.add(conn);

    res.on('data', (chunk) => {
      buffer += chunk.toString('utf8').replace(/\r\n/g, '\n');
      const parts = buffer.split('\n\n');
      buffer = parts.pop() ?? '';
      for (const part of parts) {
        const lines = part.split('\n');
        let event = 'message';
        let id = null;
        const dataLines = [];
        for (const line of lines) {
          if (!line || line.startsWith(':')) continue;
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('id:')) id = line.slice(3).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length === 0) continue;
        const data = JSON.parse(dataLines.join('\n'));
        const frame = { event, id: id !== null ? Number(id) : null, data };
        frames.push(frame);
        for (let i = waiters.length - 1; i >= 0; i -= 1) {
          if (waiters[i].predicate(frame)) {
            const [w] = waiters.splice(i, 1);
            w.resolve(frame);
          }
        }
      }
    });
    res.on('end', () => {
      ended = true;
    });

    return conn;
  }

  return { ctx, spaceId, tenantId, requestJson, openSse };
}

test('Adversarial 1: Reverse-order parallel join (Branch B data_hydrate before Branch A ui_compile)', async (t) => {
  const connector = new ReadOnlyConnectorRunner({
    connectors: {
      table_connector: async () => ({
        columns: ['Region', 'Revenue'],
        rows: [
          ['EMEA', 1200],
          ['NA', 2400],
        ],
      }),
      chart_connector: async () => ({
        chartType: 'bar',
        series: [
          { label: 'Q1', value: 1200 },
          { label: 'Q2', value: 2400 },
        ],
      }),
    },
  });

  const h = await createTestHarness(t, { computeRunner: connector });
  const sse = await h.openSse(`/api/v3/spaces/${h.spaceId}/stream`, { actor: 'owner_1' });
  const snap = await sse.waitForFrame((f) => f.event === 'STATE_SNAPSHOT');
  assert.equal(snap.data.blocks.length, 0);

  const tableId = 'blk_table_adv1';
  const chartId = 'blk_chart_adv1';

  const dispatchRes = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'dispatch_utterance',
      clientRequestKey: 'req_adv1',
      utterance: 'Build revenue table and trend chart',
      targetBlocks: [
        { blockId: tableId, type: 'table', skeletonProps: { connectorId: 'table_connector', title: 'Revenue Table' } },
        { blockId: chartId, type: 'chart', skeletonProps: { connectorId: 'chart_connector', title: 'Revenue Chart' } },
      ],
    },
    { actor: 'owner_1', headers: { 'x-petri-drain-mode': 'manual' } }
  );
  assert.equal(dispatchRes.status, 202);
  const { runId, dispatched } = dispatchRes.body;
  const joinKey = dispatched.joinKey;
  assert.ok(joinKey);

  // Claim all 3 branches, then execute Branch B (data_hydrate) BEFORE Branch A (ui_compile).
  const claimed = [];
  for (;;) {
    const tr = await claimTransition(h.ctx.petriStore, 'manual_worker', ['build'], 30_000);
    if (!tr) break;
    claimed.push(tr);
  }
  assert.equal(claimed.length, 3);

  const uiCompile = claimed.find((tr) => tr.name === 'ui_compile');
  const hydrations = claimed.filter((tr) => tr.name === 'data_hydrate');
  assert.ok(uiCompile);
  assert.equal(hydrations.length, 2);

  const registry = createLaneTransitionHandlers(h.ctx.petriStore, {
    ontologyProvider: h.ctx.ontologyProvider,
    authzProvider: h.ctx.authzProvider,
    computeRunner: h.ctx.computeRunner,
    entitlementGate: h.ctx.entitlementGate,
  });

  // Execute Branch B first
  for (const hyd of hydrations) {
    const ok = await executeTransition(h.ctx.petriStore, hyd, registry);
    assert.equal(ok, true);
  }

  // join_commit MUST NOT fire prematurely while ui_compile is not terminal!
  const siblingsMid = await h.ctx.petriStore.listRunJoinSiblings(runId, joinKey);
  assert.equal(
    siblingsMid.some((s) => s.name === 'join_commit'),
    false,
    'join_commit must not enqueue before Branch A ui_compile finishes'
  );

  // Now execute Branch A (ui_compile)
  const uiOk = await executeTransition(h.ctx.petriStore, uiCompile, registry);
  assert.equal(uiOk, true);

  // Now join_commit MUST be enqueued!
  const siblingsAfterA = await h.ctx.petriStore.listRunJoinSiblings(runId, joinKey);
  assert.equal(siblingsAfterA.some((s) => s.name === 'join_commit'), true);

  // Execute join_commit and publish fanout
  await drainPetriTransitions(h.ctx);
  const latestSeq = await h.ctx.petriStore.getLatestEventSeq(h.spaceId);
  h.ctx.fanout.publishLocal({ spaceId: h.spaceId, eventSeq: latestSeq });

  await sse.waitForFrame(
    (f) =>
      f.event === 'STATE_DELTA' &&
      f.data.payloadJson?.deltaType === 'block_patch' &&
      f.data.targetBlockId === chartId
  );

  const tableBlock = await h.ctx.petriStore.getBlock(h.spaceId, tableId);
  const chartBlock = await h.ctx.petriStore.getBlock(h.spaceId, chartId);
  assert.equal(tableBlock.version, 2);
  assert.deepEqual(tableBlock.propsJson.rows, [
    ['EMEA', 1200],
    ['NA', 2400],
  ]);
  assert.equal(tableBlock.propsJson.loading, false);

  assert.equal(chartBlock.version, 2);
  assert.deepEqual(chartBlock.propsJson.series, [
    { label: 'Q1', value: 1200 },
    { label: 'Q2', value: 2400 },
  ]);
  assert.equal(chartBlock.propsJson.loading, false);

  const run = await h.ctx.petriStore.getRun(runId);
  assert.equal(run.status, 'completed');
});

test('Adversarial 2: Mid-flight user edit, 409 VERSION_CONFLICT, and tombstone delete discard stale AI patches', async (t) => {
  const connector = new ReadOnlyConnectorRunner({
    connectors: {
      table_connector: async () => ({ rows: [['AI_STALE', 999]], title: 'AI Overwrite' }),
      chart_connector: async () => ({ series: [{ label: 'AI_STALE', value: 999 }] }),
    },
  });

  const h = await createTestHarness(t, { computeRunner: connector });
  const tableId = 'blk_table_adv2';
  const chartId = 'blk_chart_adv2';

  const dispatchRes = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'dispatch_utterance',
      clientRequestKey: 'req_adv2',
      inputRevision: 1,
      utterance: 'Build table and chart',
      targetBlocks: [
        { blockId: tableId, type: 'table', skeletonProps: { connectorId: 'table_connector', title: 'Table v1' } },
        { blockId: chartId, type: 'chart', skeletonProps: { connectorId: 'chart_connector', title: 'Chart v1' } },
      ],
    },
    { actor: 'owner_1', headers: { 'x-petri-drain-mode': 'manual' } }
  );
  assert.equal(dispatchRes.status, 202);

  const registry = createLaneTransitionHandlers(h.ctx.petriStore, {
    ontologyProvider: h.ctx.ontologyProvider,
    authzProvider: h.ctx.authzProvider,
    computeRunner: h.ctx.computeRunner,
    entitlementGate: h.ctx.entitlementGate,
  });

  // Execute ONLY ui_compile first so Table v1 & Chart v1 exist
  const uiTr = await claimTransition(h.ctx.petriStore, 'worker_ui', ['build'], 30_000);
  assert.equal(uiTr.name, 'ui_compile');
  await executeTransition(h.ctx.petriStore, uiTr, registry);

  assert.equal((await h.ctx.petriStore.getBlock(h.spaceId, tableId)).version, 1);
  assert.equal((await h.ctx.petriStore.getBlock(h.spaceId, chartId)).version, 1);

  // Mid-flight user edits Table (v1 -> v2) with custom filter
  const editRes = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'ui_mutation',
      blockId: tableId,
      expectedVersion: 1,
      operation: 'filter',
      propsPatch: { filter: { region: 'EMEA' }, customNote: 'User wins' },
    },
    { actor: 'owner_1' }
  );
  assert.equal(editRes.status, 200);
  assert.equal(editRes.body.block.version, 2);

  // Stale expectedVersion: 1 POST /command MUST return 409 VERSION_CONFLICT
  const conflictRes = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'ui_mutation',
      blockId: tableId,
      expectedVersion: 1,
      operation: 'filter',
      propsPatch: { filter: { region: 'APAC' } },
    },
    { actor: 'owner_1' }
  );
  assert.equal(conflictRes.status, 409);
  assert.equal(conflictRes.body.error.code, 'VERSION_CONFLICT');

  // Mid-flight user deletes Chart (tombstone = true)
  const deleteRes = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'ui_mutation',
      blockId: chartId,
      expectedVersion: 1,
      operation: 'delete',
    },
    { actor: 'owner_1' }
  );
  assert.equal(deleteRes.status, 200);
  assert.equal(deleteRes.body.block.tombstone, true);

  // Now complete remaining data_hydrate + join_commit
  await drainPetriTransitions(h.ctx);

  const finalTable = await h.ctx.petriStore.getBlock(h.spaceId, tableId);
  const finalChart = await h.ctx.petriStore.getBlock(h.spaceId, chartId);

  assert.equal(finalTable.version, 2);
  assert.deepEqual(finalTable.propsJson.filter, { region: 'EMEA' });
  assert.equal(finalTable.propsJson.customNote, 'User wins');
  assert.equal(finalTable.propsJson.rows, undefined);

  assert.equal(finalChart.tombstone, true);

  const events = await h.ctx.petriStore.listSpaceEventsAfter(h.spaceId, 0, 100);
  const staleDiscards = events.filter((e) => e.eventType === 'stale_patch_discarded');
  assert.equal(staleDiscards.length, 2);
  assert.deepEqual(
    staleDiscards.map((e) => e.targetBlockId).sort(),
    [chartId, tableId].sort()
  );
});

test('Adversarial 3: Live per-recipient revocation mid-stream (card suppression + ACCESS_REVOKED + <=1 LISTEN)', async (t) => {
  const mockPgPool = createMockPgNotifyPool();
  const h = await createTestHarness(t, {
    fanoutPool: mockPgPool,
    members: [
      { userId: 'owner_1', role: 'owner' },
      { userId: 'member_1', role: 'member' },
    ],
    cardPermissions: [
      { cardId: 'card_public', role: 'member', access: 'use' },
      { cardId: 'card_secret', role: 'member', access: 'use' },
    ],
  });

  await h.ctx.petriStore.initBlockOrPinVersion({
    spaceId: h.spaceId,
    blockId: 'blk_pub_table',
    tenantId: h.tenantId,
    cardId: 'card_public',
    type: 'table',
    propsJson: { title: 'Public Table', rows: [] },
    targetVersion: 1,
  });
  await h.ctx.petriStore.initBlockOrPinVersion({
    spaceId: h.spaceId,
    blockId: 'blk_sec_chart',
    tenantId: h.tenantId,
    cardId: 'card_secret',
    type: 'chart',
    propsJson: { title: 'Secret Chart', series: [] },
    targetVersion: 1,
  });

  const ownerSse = await h.openSse(`/api/v3/spaces/${h.spaceId}/stream`, { actor: 'owner_1' });
  const memberSse = await h.openSse(`/api/v3/spaces/${h.spaceId}/stream`, { actor: 'member_1' });

  const ownerSnap = await ownerSse.waitForFrame((f) => f.event === 'STATE_SNAPSHOT');
  const memberSnap = await memberSse.waitForFrame((f) => f.event === 'STATE_SNAPSHOT');
  assert.equal(ownerSnap.data.blocks.length, 2);
  assert.equal(memberSnap.data.blocks.length, 2);

  // Initial mutation visible to both Owner and Member
  const initMut = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'ui_mutation',
      blockId: 'blk_pub_table',
      expectedVersion: 1,
      operation: 'upsert_props',
      propsPatch: { rows: [['Init', 10]] },
    },
    { actor: 'owner_1' }
  );
  assert.equal(initMut.status, 200);

  await ownerSse.waitForFrame(
    (f) => f.event === 'STATE_DELTA' && f.data.targetBlockId === 'blk_pub_table'
  );
  await memberSse.waitForFrame(
    (f) => f.event === 'STATE_DELTA' && f.data.targetBlockId === 'blk_pub_table'
  );

  // Part A: Revoke member card access to card_secret via PERMISSION_ADMIN + confirm_operation
  const cardPermDispatch = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'dispatch_utterance',
      clientRequestKey: 'req_perm_card',
      utterance: 'Revoke member access to secret card',
      permissionAction: {
        kind: 'card_permission',
        cardId: 'card_secret',
        role: 'member',
        access: 'none',
        targetRef: 'card_secret',
      },
    },
    { actor: 'owner_1', headers: { 'x-petri-drain-mode': 'sync' } }
  );
  assert.equal(cardPermDispatch.status, 200);
  const cardInterrupt = await ownerSse.waitForFrame((f) => f.event === 'INTERRUPT');
  const cardOpId = cardInterrupt.data.payloadJson.operationId;
  assert.ok(cardOpId);

  const cardConfirm = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    { commandType: 'confirm_operation', operationId: cardOpId, selectedOptionId: 'approve' },
    { actor: 'owner_1' }
  );
  assert.equal(cardConfirm.status, 200);

  // Mutate secret card block, then public card block as a barrier
  const secMut = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'ui_mutation',
      blockId: 'blk_sec_chart',
      expectedVersion: 1,
      operation: 'upsert_props',
      propsPatch: { secretMarker: 'TOP_SECRET_999' },
    },
    { actor: 'owner_1' }
  );
  assert.equal(secMut.status, 200);

  const pubMut = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'ui_mutation',
      blockId: 'blk_pub_table',
      expectedVersion: 2,
      operation: 'upsert_props',
      propsPatch: { publicMarker: 'AFTER_SECRET' },
    },
    { actor: 'owner_1' }
  );
  assert.equal(pubMut.status, 200);

  await ownerSse.waitForFrame(
    (f) => f.event === 'STATE_DELTA' && f.data.targetBlockId === 'blk_sec_chart'
  );
  await ownerSse.waitForFrame(
    (f) =>
      f.event === 'STATE_DELTA' &&
      f.data.payloadJson?.block?.propsJson?.publicMarker === 'AFTER_SECRET'
  );
  await memberSse.waitForFrame(
    (f) =>
      f.event === 'STATE_DELTA' &&
      f.data.payloadJson?.block?.propsJson?.publicMarker === 'AFTER_SECRET'
  );

  // Member must have received ZERO restricted secret payloads!
  const leakedToMember = memberSse.frames.filter(
    (f) => f.data.targetBlockId === 'blk_sec_chart' || JSON.stringify(f).includes('TOP_SECRET_999')
  );
  assert.equal(leakedToMember.length, 0);

  // Part B: Revoke member Space membership via PERMISSION_ADMIN + confirm_operation
  const spaceRevokeDispatch = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'dispatch_utterance',
      clientRequestKey: 'req_perm_space',
      utterance: 'Revoke member access from this space',
      permissionAction: {
        kind: 'space_member',
        userId: 'member_1',
        role: 'none',
        targetRef: 'member_1',
      },
    },
    { actor: 'owner_1', headers: { 'x-petri-drain-mode': 'sync' } }
  );
  assert.equal(spaceRevokeDispatch.status, 200);
  const spaceInterrupt = await ownerSse.waitForFrame(
    (f) => f.event === 'INTERRUPT' && f.data.payloadJson?.operationId !== cardOpId
  );
  const spaceOpId = spaceInterrupt.data.payloadJson.operationId;

  const spaceConfirm = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    { commandType: 'confirm_operation', operationId: spaceOpId, selectedOptionId: 'approve' },
    { actor: 'owner_1' }
  );
  assert.equal(spaceConfirm.status, 200);

  // Member immediately receives ACCESS_REVOKED and connection closes
  const revokedFrame = await memberSse.waitForFrame((f) => f.event === 'ACCESS_REVOKED');
  assert.equal(revokedFrame.data.spaceId, h.spaceId);
  await memberSse.waitForEnd();
  const memberFrameCountAfterRevoke = memberSse.frames.length;

  // Subsequent mutation is delivered to Owner, zero frames to Member
  const postRevokeMut = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'ui_mutation',
      blockId: 'blk_pub_table',
      expectedVersion: 3,
      operation: 'upsert_props',
      propsPatch: { publicMarker: 'OWNER_ONLY_LIVE' },
    },
    { actor: 'owner_1' }
  );
  assert.equal(postRevokeMut.status, 200);

  await ownerSse.waitForFrame(
    (f) =>
      f.event === 'STATE_DELTA' &&
      f.data.payloadJson?.block?.propsJson?.publicMarker === 'OWNER_ONLY_LIVE'
  );
  assert.equal(memberSse.frames.length, memberFrameCountAfterRevoke);

  assert.ok(h.ctx.fanout.getStats().activeListenConnections <= 1);
  assert.ok(h.ctx.pgFanout.getStats().activeListenConnections <= 1);
  assert.equal(mockPgPool.getActiveClientCount(), 1);
});

test('Adversarial 4: Worker crash / lease expiry & after_seq + Last-Event-ID gapless replay', async (t) => {
  const connector = new ReadOnlyConnectorRunner({
    connectors: {
      table_connector: async () => ({ rows: [['T1', 1]] }),
      chart_connector: async () => ({ series: [{ label: 'C1', value: 1 }] }),
    },
  });

  const h = await createTestHarness(t, { computeRunner: connector });
  const tableId = 'blk_table_adv4';
  const chartId = 'blk_chart_adv4';

  const dispatchRes = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'dispatch_utterance',
      clientRequestKey: 'req_adv4',
      utterance: 'Build table and chart',
      targetBlocks: [
        { blockId: tableId, type: 'table', skeletonProps: { connectorId: 'table_connector' } },
        { blockId: chartId, type: 'chart', skeletonProps: { connectorId: 'chart_connector' } },
      ],
    },
    { actor: 'owner_1', headers: { 'x-petri-drain-mode': 'manual' } }
  );
  assert.equal(dispatchRes.status, 202);

  const registry = createLaneTransitionHandlers(h.ctx.petriStore, {
    ontologyProvider: h.ctx.ontologyProvider,
    authzProvider: h.ctx.authzProvider,
    computeRunner: h.ctx.computeRunner,
    entitlementGate: h.ctx.entitlementGate,
  });

  // Execute ui_compile so event N exists
  const uiTr = await claimTransition(h.ctx.petriStore, 'worker_1', ['build'], 30_000);
  await executeTransition(h.ctx.petriStore, uiTr, registry);

  // Client connects and receives snapshot at event_seq = N, then disconnects
  const sseInitial = await h.openSse(`/api/v3/spaces/${h.spaceId}/stream`, { actor: 'owner_1' });
  const snap = await sseInitial.waitForFrame((f) => f.event === 'STATE_SNAPSHOT');
  const N = snap.data.latestSeq;
  assert.ok(N >= 1);
  sseInitial.close();

  // Claim t_table with short 40ms lease and simulate worker crash (never commits before expiry)
  const crashedClaim = await claimTransition(h.ctx.petriStore, 'crashed_worker', ['build'], 40);
  assert.equal(crashedClaim.name, 'data_hydrate');
  await delay(70);

  // Sweep expired transitions -> marks crashedClaim as timeout; crashed worker cannot commit later
  const expired = await sweepExpiredTransitions(h.ctx.petriStore);
  assert.equal(expired.length, 1);
  assert.equal(expired[0].transitionId, crashedClaim.transitionId);
  assert.equal(expired[0].status, 'timeout');

  // Verify crashed worker attempting late commit is rejected (fenced) -> zero duplicate execution
  const lateCommit = await h.ctx.petriStore.completeTransitionFenced({
    transitionId: crashedClaim.transitionId,
    leaseOwner: crashedClaim.leaseOwner,
    leaseGeneration: crashedClaim.leaseGeneration,
    status: 'done',
    outputTokenJson: { kind: 'block_patch' },
  });
  assert.equal(lateCommit, false);

  // Complete remaining chart hydration + join_commit (emits N+1 chart block_patch & N+2 table error)
  await drainPetriTransitions(h.ctx);

  // Emit 3rd post-disconnect event (N+3) via ui_mutation
  const mutRes = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'ui_mutation',
      blockId: chartId,
      expectedVersion: 2,
      operation: 'upsert_props',
      propsPatch: { postReplayCheck: true },
    },
    { actor: 'owner_1' }
  );
  assert.equal(mutRes.status, 200);
  assert.equal(mutRes.body.eventSeq, N + 3);

  // Reconnect with ?after_seq=N and assert exact ordered gapless replay [N+1, N+2, N+3]
  const sseAfterSeq = await h.openSse(`/api/v3/spaces/${h.spaceId}/stream?after_seq=${N}`, {
    actor: 'owner_1',
  });
  await sseAfterSeq.waitForFrame((f) => f.id === N + 3);
  assert.deepEqual(
    sseAfterSeq.frames.map((f) => f.id),
    [N + 1, N + 2, N + 3]
  );

  // Reconnect with Last-Event-ID: N header and assert exact ordered gapless replay [N+1, N+2, N+3]
  const sseLastEventId = await h.openSse(`/api/v3/spaces/${h.spaceId}/stream`, {
    actor: 'owner_1',
    headers: { 'Last-Event-ID': String(N) },
  });
  await sseLastEventId.waitForFrame((f) => f.id === N + 3);
  assert.deepEqual(
    sseLastEventId.frames.map((f) => f.id),
    [N + 1, N + 2, N + 3]
  );
});

test('Adversarial 5: Connector 3s hard timeout (5a) & 403 partial degradation (5b)', async (t) => {
  // 5a: Table resolves in 30ms, Chart hangs past 3s SLA -> TRANSITION_TIMEOUT
  const runner5a = new ReadOnlyConnectorRunner({
    connectors: {
      table_ok: async () => {
        await delay(30);
        return { rows: [['US', 500]] };
      },
      chart_hang: (_id, _params, signal) =>
        new Promise((resolve) => {
          const timer = setTimeout(() => resolve({ series: [] }), 10_000);
          signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
        }),
    },
  });

  const h5a = await createTestHarness(t, { computeRunner: runner5a });
  const t5aStart = Date.now();
  const res5a = await h5a.requestJson(
    'POST',
    `/api/v3/spaces/${h5a.spaceId}/command`,
    {
      commandType: 'dispatch_utterance',
      clientRequestKey: 'req_adv5a',
      utterance: 'Build table and hanging chart',
      targetBlocks: [
        { blockId: 'blk_table_5a', type: 'table', skeletonProps: { connectorId: 'table_ok' } },
        { blockId: 'blk_chart_5a', type: 'chart', skeletonProps: { connectorId: 'chart_hang' } },
      ],
    },
    { actor: 'owner_1', headers: { 'x-petri-drain-mode': 'sync' } }
  );
  const elapsed5a = Date.now() - t5aStart;
  assert.equal(res5a.status, 200);
  assert.ok(elapsed5a >= 2900 && elapsed5a < 5500, `Expected ~3s SLA timeout, got ${elapsed5a}ms`);

  const table5a = await h5a.ctx.petriStore.getBlock(h5a.spaceId, 'blk_table_5a');
  assert.equal(table5a.version, 2);
  assert.deepEqual(table5a.propsJson.rows, [['US', 500]]);

  const events5a = await h5a.ctx.petriStore.listSpaceEventsAfter(h5a.spaceId, 0, 50);
  const errEvent5a = events5a.find(
    (e) => e.eventType === 'STATE_DELTA' && e.payloadJson?.deltaType === 'block_error'
  );
  assert.ok(errEvent5a);
  assert.equal(errEvent5a.targetBlockId, 'blk_chart_5a');
  assert.equal(errEvent5a.payloadJson.error.errorCode, 'TRANSITION_TIMEOUT');
  assert.equal(errEvent5a.payloadJson.error.retryable, true);
  assert.doesNotMatch(errEvent5a.payloadJson.error.userMessage, /sql|stack|etimedout|403|postgres/i);
  assert.equal((await h5a.ctx.petriStore.getRun(res5a.body.runId)).status, 'completed');

  // 5b: Table resolves in 30ms, Chart throws 403 Forbidden -> CONNECTOR_FORBIDDEN
  const runner5b = new ReadOnlyConnectorRunner({
    connectors: {
      table_ok: async () => {
        await delay(30);
        return { rows: [['EU', 900]] };
      },
      chart_forbidden: async () => {
        throw Object.assign(new Error('403 Forbidden from connector'), { status: 403 });
      },
    },
  });

  const h5b = await createTestHarness(t, { computeRunner: runner5b });
  const res5b = await h5b.requestJson(
    'POST',
    `/api/v3/spaces/${h5b.spaceId}/command`,
    {
      commandType: 'dispatch_utterance',
      clientRequestKey: 'req_adv5b',
      utterance: 'Build table and forbidden chart',
      targetBlocks: [
        { blockId: 'blk_table_5b', type: 'table', skeletonProps: { connectorId: 'table_ok' } },
        { blockId: 'blk_chart_5b', type: 'chart', skeletonProps: { connectorId: 'chart_forbidden' } },
      ],
    },
    { actor: 'owner_1', headers: { 'x-petri-drain-mode': 'sync' } }
  );
  assert.equal(res5b.status, 200);

  const table5b = await h5b.ctx.petriStore.getBlock(h5b.spaceId, 'blk_table_5b');
  assert.equal(table5b.version, 2);
  assert.deepEqual(table5b.propsJson.rows, [['EU', 900]]);

  const events5b = await h5b.ctx.petriStore.listSpaceEventsAfter(h5b.spaceId, 0, 50);
  const errEvent5b = events5b.find(
    (e) => e.eventType === 'STATE_DELTA' && e.payloadJson?.deltaType === 'block_error'
  );
  assert.ok(errEvent5b);
  assert.equal(errEvent5b.targetBlockId, 'blk_chart_5b');
  assert.equal(errEvent5b.payloadJson.error.errorCode, 'CONNECTOR_FORBIDDEN');
  assert.equal(errEvent5b.payloadJson.error.retryable, false);
  assert.doesNotMatch(errEvent5b.payloadJson.error.userMessage, /sql|stack|etimedout|403|postgres/i);
  assert.equal((await h5b.ctx.petriStore.getRun(res5b.body.runId)).status, 'completed');
});

test('Adversarial 6: Paid entitlement gate (free blocked at 0 spend; enterprise disambiguates + records CPU/GPU)', async (t) => {
  let computeInvocations = 0;
  let ontologyInvocations = 0;

  const runner = new ReadOnlyConnectorRunner({
    connectors: {
      table_connector: async () => {
        computeInvocations += 1;
        await delay(5);
        return { rows: [['Net Revenue', 4200]] };
      },
      chart_connector: async () => {
        computeInvocations += 1;
        await delay(5);
        return { series: [{ label: 'Q1', value: 4200 }] };
      },
    },
  });

  const h = await createTestHarness(t, {
    tenantId: 'tnt_paid_adv6',
    planTier: 'free',
    computeRunner: runner,
  });

  // Spy on ontologyProvider.resolveContext
  const origResolve = h.ctx.ontologyProvider.resolveContext.bind(h.ctx.ontologyProvider);
  h.ctx.ontologyProvider.resolveContext = async (input) => {
    ontologyInvocations += 1;
    await delay(3);
    return origResolve(input);
  };

  // Free tier: dispatch serverless_notebooks & nvidia_auto_ontology
  const freeNbRes = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'dispatch_utterance',
      clientRequestKey: 'req_free_nb',
      utterance: 'Run serverless notebook revenue analysis',
      requestedPaidFeature: 'serverless_notebooks',
    },
    { actor: 'owner_1', headers: { 'x-petri-drain-mode': 'sync' } }
  );
  assert.equal(freeNbRes.status, 200);
  assert.equal(freeNbRes.body.dispatched.blockedByEntitlement, true);

  const freeOntRes = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'dispatch_utterance',
      clientRequestKey: 'req_free_ont',
      utterance: 'Auto-discover revenue ontology',
      requestedPaidFeature: 'nvidia_auto_ontology',
    },
    { actor: 'owner_1', headers: { 'x-petri-drain-mode': 'sync' } }
  );
  assert.equal(freeOntRes.status, 200);
  assert.equal(freeOntRes.body.dispatched.blockedByEntitlement, true);

  // Also directly enqueue compute_paid & ontology_paid transitions on free tier and drain
  await h.ctx.petriStore.enqueueTransitions([
    {
      runId: 'run_direct_paid_free',
      spaceId: h.spaceId,
      tenantId: h.tenantId,
      branchId: 'b_compute',
      lane: 'compute_paid',
      name: 'data_hydrate',
      inputTokenJson: { runId: 'run_direct_paid_free', branchId: 'b_compute', actorId: 'owner_1', spaceId: h.spaceId, tenantId: h.tenantId },
      expiresAt: new Date(Date.now() + 10_000),
    },
    {
      runId: 'run_direct_paid_free',
      spaceId: h.spaceId,
      tenantId: h.tenantId,
      branchId: 'b_ont',
      lane: 'ontology_paid',
      name: 'ontology_resolve',
      inputTokenJson: { runId: 'run_direct_paid_free', branchId: 'b_ont', actorId: 'owner_1', spaceId: h.spaceId, tenantId: h.tenantId },
      expiresAt: new Date(Date.now() + 10_000),
    },
  ]);
  await drainPetriTransitions(h.ctx);

  const freeEvents = await h.ctx.petriStore.listSpaceEventsAfter(h.spaceId, 0, 50);
  const upgradeEvents = freeEvents.filter((e) => e.eventType === 'UPGRADE_REQUIRED');
  assert.equal(upgradeEvents.length, 4);
  assert.equal(computeInvocations, 0);
  assert.equal(ontologyInvocations, 0);
  assert.equal(h.ctx.petriStore.listUsageLedger().length, 0);

  // Upgrade tenant to enterprise and seed competing metric definitions in asset_catalog
  await h.ctx.petriStore.upsertTenantEntitlement({
    tenantId: h.tenantId,
    planTier: 'enterprise',
  });
  await h.ctx.petriStore.upsertAssetCatalog({
    assetId: 'asset_rev_gross',
    tenantId: h.tenantId,
    spaceId: h.spaceId,
    canonicalName: 'Gross Revenue',
    competingGroupKey: 'metric_revenue',
    definitionJson: { formula: 'SUM(gross_usd)', description: 'Total billed before refunds' },
    definitionHash: 'hash_gross_rev',
    providerSource: 'nvidia_auto_ontology',
  });
  await h.ctx.petriStore.upsertAssetCatalog({
    assetId: 'asset_rev_net',
    tenantId: h.tenantId,
    spaceId: h.spaceId,
    canonicalName: 'Net Revenue',
    competingGroupKey: 'metric_revenue',
    definitionJson: { formula: 'SUM(net_usd)', description: 'Revenue net of refunds and discounts' },
    definitionHash: 'hash_net_rev',
    providerSource: 'nvidia_auto_ontology',
  });

  // Re-run with nvidia_auto_ontology -> triggers competing metric definition INTERRUPT disambiguation
  const entOntRes = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'dispatch_utterance',
      clientRequestKey: 'req_ent_ont',
      utterance: 'Build revenue table and chart',
      requestedPaidFeature: 'nvidia_auto_ontology',
      targetBlocks: [
        { blockId: 'blk_table_ent', type: 'table', skeletonProps: { connectorId: 'table_connector' } },
        { blockId: 'blk_chart_ent', type: 'chart', skeletonProps: { connectorId: 'chart_connector' } },
      ],
    },
    { actor: 'owner_1', headers: { 'x-petri-drain-mode': 'sync' } }
  );
  assert.equal(entOntRes.status, 200);
  assert.equal(entOntRes.body.dispatched.interrupted, true);
  assert.equal(entOntRes.body.dispatched.interruptCard.reason, 'competing_definitions');
  assert.equal(entOntRes.body.dispatched.interruptCard.options.length, 2);

  // Confirm chosen metric definition -> OntologyProvider + ComputeRunner execute and log gpuMs
  const confirmOnt = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'confirm_operation',
      operationId: entOntRes.body.runId,
      selectedOptionId: 'asset_rev_net',
    },
    { actor: 'owner_1', headers: { 'x-petri-drain-mode': 'sync' } }
  );
  assert.equal(confirmOnt.status, 200);
  assert.equal(confirmOnt.body.applied, true);

  // Also run serverless_notebooks paid compute_paid flow -> logs computeCpuMs
  const entNbRes = await h.requestJson(
    'POST',
    `/api/v3/spaces/${h.spaceId}/command`,
    {
      commandType: 'dispatch_utterance',
      clientRequestKey: 'req_ent_nb',
      utterance: 'Build notebook forecast table and chart',
      requestedPaidFeature: 'serverless_notebooks',
      targetBlocks: [
        { blockId: 'blk_table_nb', type: 'table', skeletonProps: { connectorId: 'table_connector' } },
        { blockId: 'blk_chart_nb', type: 'chart', skeletonProps: { connectorId: 'chart_connector' } },
      ],
    },
    { actor: 'owner_1', headers: { 'x-petri-drain-mode': 'sync' } }
  );
  assert.equal(entNbRes.status, 200);

  assert.ok(ontologyInvocations >= 2);
  assert.equal(computeInvocations, 4);

  const ledger = h.ctx.petriStore.listUsageLedger();
  const cpuTotal = ledger.reduce((sum, row) => sum + (row.computeCpuMs ?? 0), 0);
  const gpuTotal = ledger.reduce((sum, row) => sum + (row.gpuMs ?? 0), 0);
  assert.ok(cpuTotal > 0, `Expected positive computeCpuMs in usage ledger, got ${cpuTotal}`);
  assert.ok(gpuTotal > 0, `Expected positive gpuMs in usage ledger, got ${gpuTotal}`);
});
