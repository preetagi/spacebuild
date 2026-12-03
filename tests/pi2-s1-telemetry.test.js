import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  flushTelemetry,
  getQueuedTelemetryCount,
  setTelemetryEnabled,
  track,
  trackRecordSaved,
  trackReturnRetention,
  trackSpaceAction,
} from '../apps/space-mango-web/src/lib/track.ts';
import {
  WEB_VITALS_ENDPOINT,
  buildVitalPayload,
  sanitizeVitalRoute,
  shouldSampleVitals,
} from '../apps/space-mango-web/src/lib/vitals.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
  };
}

function installFetchMock() {
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    requests.push({
      url: String(url),
      method: init.method ?? 'GET',
      headers: init.headers ?? {},
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
      rawBody: typeof init.body === 'string' ? init.body : '',
    });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  return {
    requests,
    restore() {
      globalThis.fetch = originalFetch;
    },
  };
}

test('PI2-S1-03 Positive: Day-0 -> Day-1 -> Day-7 lifecycle emits allow-listed product_events batches', async () => {
  setTelemetryEnabled(false);
  setTelemetryEnabled(true);

  const fetchMock = installFetchMock();
  const storage = createMemoryStorage();
  const actorId = 'actor_test_123';
  const DAY_MS = 24 * 60 * 60 * 1000;
  const day0 = Date.UTC(2026, 0, 1, 10, 0, 0);

  try {
    // Day-0: first-seen sets cohort baseline without emitting retention events
    const r0 = trackReturnRetention(actorId, { nowMs: day0, storage });
    assert.deepEqual(r0, { d1Emitted: false, d7Emitted: false });

    // Day-0 product lifecycle actions
    trackSpaceAction('prompt_submitted', { spaceId: 'sp_1', source: 'desk_chat' });
    trackSpaceAction('space_build_dispatched', { spaceId: 'sp_1', modelUsed: 'gemini-2.5-flash' });
    trackSpaceAction('space_ready', { spaceId: 'sp_1', cardCount: 3, latencyMs: 420 });

    const firstSaveEvent = trackRecordSaved({
      spaceId: 'sp_1',
      cardId: 'card_1',
      existingRowCount: 0,
      entityCount: 1,
    });
    assert.equal(firstSaveEvent, 'first_record_added');

    const secondSaveEvent = trackRecordSaved({
      spaceId: 'sp_1',
      cardId: 'card_1',
      existingRowCount: 1,
      entityCount: 2,
    });
    assert.equal(secondSaveEvent, 'record_saved');

    trackSpaceAction('doc_saved', { spaceId: 'sp_1', cardId: 'card_2' });
    trackSpaceAction('poll_voted', { spaceId: 'sp_1', cardId: 'card_3' });
    trackSpaceAction('widget_action_run', { spaceId: 'sp_1', actionKind: 'refresh' });
    trackSpaceAction('share_link_created', { spaceId: 'sp_1' });
    trackSpaceAction('remix_completed', { spaceId: 'sp_1' });
    trackSpaceAction('build_failed', { spaceId: 'sp_1', errorCode: 'TIMEOUT' });
    trackSpaceAction('diff_draft_discarded', { spaceId: 'sp_1' });

    await flushTelemetry();

    assert.equal(fetchMock.requests.length, 1);
    assert.equal(fetchMock.requests[0].url, '/api/v3/telemetry/events');
    assert.equal(fetchMock.requests[0].method, 'POST');

    const day0Events = fetchMock.requests[0].body.events;
    assert.deepEqual(
      day0Events.map((e) => e.event_name),
      [
        'prompt_submitted',
        'space_build_dispatched',
        'space_ready',
        'first_record_added',
        'record_saved',
        'doc_saved',
        'poll_voted',
        'widget_action_run',
        'share_link_created',
        'remix_completed',
        'build_failed',
        'diff_draft_discarded',
      ]
    );
    // Helper-only flags like existingRowCount must not leak into props_json
    assert.equal('existingRowCount' in day0Events[3].props_json, false);
    assert.equal('existingRowCount' in day0Events[4].props_json, false);

    // Day-1: emits returned_d1 once, idempotently
    const day1 = day0 + DAY_MS + 60_000;
    const r1a = trackReturnRetention(actorId, { nowMs: day1, storage });
    const r1b = trackReturnRetention(actorId, { nowMs: day1 + 3_600_000, storage });
    assert.deepEqual(r1a, { d1Emitted: true, d7Emitted: false });
    assert.deepEqual(r1b, { d1Emitted: false, d7Emitted: false });

    await flushTelemetry();
    assert.equal(fetchMock.requests.length, 2);
    assert.deepEqual(
      fetchMock.requests[1].body.events.map((e) => e.event_name),
      ['returned_d1']
    );

    // Day-7: emits returned_d7 once, idempotently
    const day7 = day0 + 7 * DAY_MS + 60_000;
    const r7a = trackReturnRetention(actorId, { nowMs: day7, storage });
    const r7b = trackReturnRetention(actorId, { nowMs: day7 + DAY_MS, storage });
    assert.deepEqual(r7a, { d1Emitted: false, d7Emitted: true });
    assert.deepEqual(r7b, { d1Emitted: false, d7Emitted: false });

    await flushTelemetry();
    assert.equal(fetchMock.requests.length, 3);
    assert.deepEqual(
      fetchMock.requests[2].body.events.map((e) => e.event_name),
      ['returned_d7']
    );
  } finally {
    setTelemetryEnabled(false);
    fetchMock.restore();
  }
});

test('PI2-S1-03 Negative: PII keys are stripped 100% and setTelemetryEnabled(false) drops all events', async () => {
  setTelemetryEnabled(false);
  setTelemetryEnabled(true);

  const fetchMock = installFetchMock();
  const storage = createMemoryStorage();

  try {
    track('prompt_submitted', {
      spaceId: 'sp_safe',
      promptText: 'secret',
      email: 'a@b.com',
      values: { salary: 100 },
    });

    assert.equal(getQueuedTelemetryCount(), 1);
    await flushTelemetry();

    assert.equal(fetchMock.requests.length, 1);
    const [{ body, rawBody }] = fetchMock.requests;
    assert.equal(body.events.length, 1);
    assert.deepEqual(body.events[0].props_json, { spaceId: 'sp_safe' });

    for (const forbidden of ['promptText', 'secret', 'email', 'a@b.com', 'values', 'salary']) {
      assert.equal(rawBody.includes(forbidden), false, `Payload must not contain "${forbidden}"`);
    }

    // Queue an event, then disable telemetry -> queue is cleared and subsequent events are dropped
    track('space_ready', { spaceId: 'sp_safe' });
    assert.equal(getQueuedTelemetryCount(), 1);

    setTelemetryEnabled(false);
    assert.equal(getQueuedTelemetryCount(), 0);

    track('record_saved', { spaceId: 'sp_safe' });
    trackSpaceAction('doc_saved', { spaceId: 'sp_safe' });
    trackRecordSaved({ spaceId: 'sp_safe', existingRowCount: 0 });
    trackReturnRetention('actor_disabled', { nowMs: Date.now(), storage });

    assert.equal(getQueuedTelemetryCount(), 0);
    await flushTelemetry();
    assert.equal(fetchMock.requests.length, 1);
  } finally {
    setTelemetryEnabled(false);
    fetchMock.restore();
  }
});

test('PI2-S1-03 Wiring & Vitals: main.tsx boots web vitals, useDeskEffects wires retention & 12 emitters', () => {
  const mainSrc = fs.readFileSync(
    path.join(repoRoot, 'apps', 'space-mango-web', 'src', 'main.tsx'),
    'utf8'
  );
  assert.match(mainSrc, /initWebVitalsReporter\s*\(\s*\)/);

  const deskEffectsSrc = fs.readFileSync(
    path.join(repoRoot, 'apps', 'space-mango-web', 'src', 'features', 'v3-desk', 'desk', 'useDeskEffects.ts'),
    'utf8'
  );
  assert.match(deskEffectsSrc, /trackReturnRetention\s*\(\s*actorId\s*\)/);

  const requiredEvents = [
    'prompt_submitted',
    'space_build_dispatched',
    'space_ready',
    'first_record_added',
    'record_saved',
    'doc_saved',
    'poll_voted',
    'widget_action_run',
    'share_link_created',
    'remix_completed',
    'build_failed',
    'diff_draft_discarded',
  ];
  for (const eventName of requiredEvents) {
    assert.ok(
      deskEffectsSrc.includes(`"${eventName}"`),
      `useDeskEffects.ts must expose emitter for ${eventName}`
    );
  }

  assert.equal(WEB_VITALS_ENDPOINT, '/api/v3/telemetry/vitals');
  assert.equal(sanitizeVitalRoute('/space/a@b.com/cards?token=secret#hash'), '/space/:redacted/cards');
  assert.equal(shouldSampleVitals(() => 0.05, 0.1), true);
  assert.equal(shouldSampleVitals(() => 0.5, 0.1), false);
  assert.deepEqual(buildVitalPayload('LCP', 1800.4, '/desk?foo=bar'), {
    metric: 'LCP',
    value: 1800,
    rating: 'good',
    route: '/desk',
  });
});
