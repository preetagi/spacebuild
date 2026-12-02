import assert from 'node:assert/strict';
import test from 'node:test';
import { createPostgresEphemeralStore, resolveSharedPool } from '../modules/v3/ephemeral-store.js';
import { resolveTelemetryPool } from '../modules/v3/subagent-runtime.js';
import { runNebulaTurn, stopNebulaTurn } from '../modules/v3/nebula-orchestrator.js';
import { createV3SpaceStore } from '../modules/v3/store.js';
import { EventEmitter } from 'node:events';
import { getOrCreatePetriContext, handlePetriRoutes, writeSseFrame } from '../modules/petri-runtime/router-petri.js';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';

test('SC-01 telemetry and ephemeral stores reuse one bounded fallback pool', async (t) => {
  const env = { FLUID_WORKSPACE_DATABASE_URL: 'postgres://test:test@localhost:5432/sc01_pool' };
  const first = resolveTelemetryPool({ env });
  const second = resolveTelemetryPool({ env });
  const ephemeral = resolveSharedPool(env);
  assert.ok(first);
  assert.strictEqual(second, first, 'repeated telemetry resolution must return the same Pool instance');
  assert.strictEqual(ephemeral, first, 'ephemeral and telemetry stores must share the fallback Pool');
  assert.equal(first.options.max, 5);
  t.after(() => first.end());
});

test('SC-01 100 concurrent SSE recipient authorizations share lightweight ACL reads and support immediate invalidation', async (t) => {
  let role = 'member';
  let reads = 0;
  let expensiveReads = 0;
  const pool = { async query(sql) { reads += 1; if (/space_members/.test(sql)) return { rows: [{ role }] }; if (/card_permissions/.test(sql)) return { rows: [{ cardId: 'card-a', access: 'view' }] }; if (/nebula_context_grants/.test(sql)) return { rows: [], rowCount: 0 }; throw new Error(`unexpected query ${sql}`); } };
  const store = { async getSpace() { expensiveReads += 1; throw new Error('detail read should not run'); } };
  const ctx = getOrCreatePetriContext({ store, pool });
  t.after(() => ctx.fanout.close());
  const scopes = await Promise.all(Array.from({ length: 100 }, () => ctx.authzProvider.authorizeSpaceRead('member-1', 'tenant-1', 'space-1')));
  assert.ok(scopes.every((scope) => scope.allowed));
  assert.equal(reads, 2, 'one membership + one permission query are shared by all concurrent recipients');
  for (let i = 0; i < 50; i += 1) {
    const filtered = await ctx.authzProvider.filterEventForRecipient('member-1', 'tenant-1', { spaceId: 'space-1', eventSeq: i + 1, eventType: 'STATE_DELTA', payloadJson: { cardId: 'card-a' } }, scopes[0]);
    assert.ok(filtered);
  }
  assert.equal(reads, 2, 'pre-resolved auth scope prevents per-event ACL reads');
  role = null;
  ctx.petriStore.invalidateAcl('space-1');
  assert.equal((await ctx.authzProvider.authorizeSpaceRead('member-1', 'tenant-1', 'space-1')).allowed, false);
  assert.equal(expensiveReads, 0, 'fanout never calls getSpace detail');
});

test('SC-01 100 live SSE subscribers receive a batch without detail reads or ACL amplification', async (t) => {
  let aclReads = 0;
  let detailReads = 0;
  let storeId = 0;
  const store = {
    async getLightweightSpaceAcl({ userId }) { aclReads += 1; return { role: 'member' }; },
    async getSpace() { detailReads += 1; throw new Error('getSpace detail read'); },
  };
  const ctx = getOrCreatePetriContext({ store });
  t.after(() => ctx.fanout.close());
  const connections = [];
  const matcher = (path, pattern) => {
    const a = path.split('/').filter(Boolean); const b = pattern.split('/').filter(Boolean);
    if (a.length !== b.length) return null;
    const params = {}; for (let i = 0; i < a.length; i += 1) { if (b[i].startsWith(':')) params[b[i].slice(1)] = a[i]; else if (a[i] !== b[i]) return null; }
    return params;
  };
  for (let i = 0; i < 100; i += 1) {
    const req = new EventEmitter(); req.url = '/api/v3/spaces/space-100/stream'; req.headers = {};
    const res = new EventEmitter(); res.writableEnded = false; res.destroyed = false; res.socket = { setNoDelay() {} }; res.frames = [];
    res.writeHead = () => {}; res.flushHeaders = () => {}; res.write = (frame) => { res.frames.push(String(frame)); return true; }; res.end = () => { res.writableEnded = true; res.emit('close'); };
    await handlePetriRoutes({ req, res, method: 'GET', pathname: req.url.split('?')[0], url: new URL(req.url, 'http://localhost'), actor: { id: `member-${i}` }, store, matchPath: matcher, readJsonBody: async () => ({}), sendJson: () => {}, env: {} });
    connections.push({ req, res });
  }
  assert.equal(aclReads, 100, 'each subscriber uses one lightweight ACL read for initial snapshot');
  for (let i = 0; i < 5; i += 1) await ctx.petriStore.appendSpaceEvent({ spaceId: 'space-100', tenantId: 'tnt_default', actorUserId: 'publisher', eventType: 'STATE_DELTA', payloadJson: { deltaType: 'block_patch', cardId: null } });
  ctx.fanout.publishLocal({ spaceId: 'space-100', eventSeq: 5 });
  for (let i = 0; i < 100 && connections.some(({ res }) => (res.frames.join('').match(/event: STATE_DELTA/g) || []).length < 5); i += 1) await delay(5);
  assert.ok(connections.every(({ res }) => (res.frames.join('').match(/event: STATE_DELTA/g) || []).length === 5));
  assert.ok(aclReads <= 105, `expected <=105 ACL reads, got ${aclReads}`);
  assert.equal(detailReads, 0);
  for (const { req } of connections) req.emit('close');
});

test('SC-01 slow SSE consumer waits for drain', async () => {
  const res = new EventEmitter();
  res.writableEnded = false;
  res.destroyed = false;
  res.write = () => false;
  const pending = writeSseFrame(res, { event: 'STATE_DELTA', id: 1, data: { ok: true } });
  let settled = false;
  pending.then(() => { settled = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  res.emit('drain');
  assert.equal(await pending, true);
});

test('SC-01 rate limiter uses one consume RPC and maps its result', async () => {
  const calls = [];
  const store = createPostgresEphemeralStore({ pool: { async query(sql, values) { calls.push({ sql, values }); return { rows: [{ allowed: true, remaining_tokens: '3.5', retry_after_seconds: 0, daily_spend_microcents: '12', budget_exceeded: false }] }; } } });
  const result = await store.consumeToken({ bucketKey: 'user:nebula', capacity: 5, refillPerSec: 1, cost: 1.5, userId: '11111111-1111-4111-8111-111111111111', dailyBudgetMicrocents: 100 });
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /consume_rate_limit_token/);
  assert.equal(result.allowed, true);
  assert.equal(result.remainingTokens, 3.5);
  assert.equal(result.dailySpendMicrocents, 12);
});

test('SC-01 stop turn publishes cancellation for another instance', async () => {
  const recorded = [];
  const ephemeralStore = { async setTurnCancelFlag(value) { recorded.push(value); return true; } };
  const store = { async getThreadMessages() { return { messages: [{ turnId: 'turn-1', role: 'assistant', status: 'in_progress', id: 'message-1' }] }; } };
  const result = await stopNebulaTurn({ store, actor: 'actor-1', threadId: 'thread-1', turnId: 'turn-1', ephemeralStore });
  assert.deepEqual(recorded, [{ turnId: 'turn-1', ttlSeconds: 300 }]);
  assert.equal(result.status, 'cancelled');
});

test('SC-01 running turn polls shared cancellation state and aborts on a later stream chunk', async () => {
  let polls = 0;
  const ephemeralStore = { async isTurnCancelled() { polls += 1; return polls >= 2; } };
  const result = await runNebulaTurn({
    store: createV3SpaceStore({ seedSamples: false }), actor: 'scale-user', content: 'What is on my schedule?',
    turnId: 'cross-instance-turn', ephemeralStore,
    env: { FLUID_OPENROUTER_API_KEY: 'synthetic-test-key', NEMOTRON_BACKUP_MODEL: 'nvidia/nemotron-3-ultra-550b' },
    streamTextImpl() {
      return { fullStream: (async function* () { yield { type: 'text-delta', text: 'Starting.' }; yield { type: 'text-delta', text: ' should not be delivered' }; })(), totalUsage: async () => ({ promptTokens: 1, completionTokens: 1, totalTokens: 2 }) };
    },
  });
  assert.equal(result.status, 'cancelled');
  assert.equal(polls, 2);
});

test('SC-01 server applies immutable caching only to hashed Vite assets', async () => {
  const source = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(source, /function isImmutableViteAsset\(pathname\)/);
  assert.match(source, /hashedAsset \? 'public, max-age=31536000, immutable' : 'no-store'/);
  assert.match(source, /startsWith\('\/assets\/'\)/);
  assert.match(source, /\\\.\(\?:js\|css/);
});
