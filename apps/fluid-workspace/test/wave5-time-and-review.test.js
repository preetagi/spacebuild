import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createV3SpaceStore } from '../modules/v3/store.js';
import { expandRecurrenceOccurrences } from '../modules/v3/store/recurrence.js';

function createStudyAndOpsSpace() {
  const store = createV3SpaceStore({ seedSamples: false });
  const owner = { id: 'usr_owner', name: 'Owner' };
  const member = { id: 'usr_member', name: 'Member' };
  const viewer = { id: 'usr_viewer', name: 'Viewer' };

  const created = store.createSpace(owner, {
    name: 'Study & Schedule',
    entities: {
      ent_events: {
        slug: 'events',
        label: 'Events',
        fields: { title: { slug: 'title', label: 'Title', type: 'string', required: true } },
      },
      ent_cards: {
        slug: 'cards',
        label: 'Flashcards',
        fields: {
          front: { slug: 'front', label: 'Front', type: 'string', required: true },
          back: { slug: 'back', label: 'Back', type: 'string', required: true },
        },
      },
      ent_sessions: {
        slug: 'sessions',
        label: 'Focus Sessions',
        fields: { label: { slug: 'label', label: 'Label', type: 'string' } },
      },
    },
    members: [
      { userId: member.id, name: member.name, role: 'member' },
      { userId: viewer.id, name: viewer.name, role: 'viewer' },
    ],
    cards: [
      {
        id: 'card_main',
        title: 'Main',
        entityId: 'ent_cards',
        permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        views: [
          {
            id: 'v1',
            label: 'Deck',
            blocks: [
              { id: 'b1', type: 'spaced-review', props: { entityId: 'ent_cards', promptFieldId: 'front', answerFieldId: 'back' } },
              { id: 'b2', type: 'calendar', props: { entityId: 'ent_events', dateFieldId: 'title', mode: 'agenda' } },
              { id: 'b3', type: 'time-tracker', props: { entityId: 'ent_sessions' } },
            ],
          },
        ],
      },
    ],
  });

  const spaceId = created.spaceId;
  return { store, spaceId, owner, member, viewer };
}

describe('Ticket #10 — Recurrence DST safety, edit-one/edit-series, and idempotent opt-in reminders', () => {
  it('preserves local wall-clock hour across America/New_York spring-forward DST transition', () => {
    // 2026-03-08 is US DST spring-forward day (09:00 EST = 14:00Z -> 09:00 EDT = 13:00Z)
    const occs = expandRecurrenceOccurrences({
      rrule: 'FREQ=DAILY;COUNT=4',
      dtstartUtc: '2026-03-07T14:00:00.000Z', // 09:00 EST
      timezone: 'America/New_York',
      rangeStartUtc: '2026-03-07T00:00:00.000Z',
      rangeEndUtc: '2026-03-12T00:00:00.000Z',
    });
    assert.equal(occs.length, 4);
    assert.equal(occs[0].scheduledAtUtc, '2026-03-07T14:00:00.000Z'); // 09:00 EST
    assert.equal(occs[1].scheduledAtUtc, '2026-03-08T13:00:00.000Z'); // 09:00 EDT
    assert.equal(occs[2].scheduledAtUtc, '2026-03-09T13:00:00.000Z'); // 09:00 EDT
  });

  it('supports edit-one cancellation without mutating series and idempotent opt-in reminders', async () => {
    const { store, spaceId, owner } = createStudyAndOpsSpace();
    const ev = store.createRecord(owner, spaceId, 'ent_events', { title: 'Weekly Sync' }).record;

    await store.upsertCalendarRule(owner, spaceId, {
      entityId: 'ent_events',
      recordId: ev.id,
      rrule: 'FREQ=WEEKLY;COUNT=3',
      timezone: 'UTC',
      dtstartUtc: '2026-05-01T10:00:00.000Z',
    });

    // Cancel middle occurrence only
    await store.upsertCalendarRule(owner, spaceId, {
      recordId: ev.id,
      editScope: 'one',
      occurrenceKey: '2026-05-08',
      cancelOccurrence: true,
    });

    const listed = await store.listCalendarOccurrences(owner, spaceId, {
      rangeStartUtc: '2026-05-01T00:00:00.000Z',
      rangeEndUtc: '2026-05-30T00:00:00.000Z',
    });
    assert.deepEqual(listed.occurrences.map((o) => o.occurrenceKey), ['2026-05-01', '2026-05-15']);

    // Reminders require optIn=true
    await assert.rejects(
      () => store.scheduleReminder(owner, spaceId, {
        entityId: 'ent_events',
        recordId: ev.id,
        remindAtUtc: '2026-05-01T09:45:00.000Z',
        optIn: false,
      }),
      (err) => err.code === 'REMINDER_OPT_IN_REQUIRED'
    );

    const r1 = await store.scheduleReminder(owner, spaceId, {
      entityId: 'ent_events',
      recordId: ev.id,
      remindAtUtc: '2026-05-01T09:45:00.000Z',
      idempotencyKey: 'rem_sync_1',
      optIn: true,
    });
    const r2 = await store.scheduleReminder(owner, spaceId, {
      entityId: 'ent_events',
      recordId: ev.id,
      remindAtUtc: '2026-05-01T09:45:00.000Z',
      idempotencyKey: 'rem_sync_1',
      optIn: true,
    });
    assert.equal(r1.reminder.id, r2.reminder.id);
    assert.equal(r2.deduplicated, true);

    // Deliver due reminders once (zero duplicates on retry)
    const d1 = await store.deliverDueReminders(owner, spaceId, { nowIsoOverride: '2026-05-01T09:50:00.000Z' });
    const d2 = await store.deliverDueReminders(owner, spaceId, { nowIsoOverride: '2026-05-01T09:55:00.000Z' });
    assert.equal(d1.delivered.length, 1);
    assert.equal(d2.delivered.length, 0);
  });
});

describe('Ticket #15 — Spaced Review SM-2 schedule, immutable history & pagination', () => {
  it('computes deterministic SM-2 intervals, appends history, excludes archived cards, and rejects stale versions', async () => {
    const { store, spaceId, owner, viewer } = createStudyAndOpsSpace();
    const c1 = store.createRecord(owner, spaceId, 'ent_cards', { front: 'Bonjour', back: 'Hello' }).record;
    const c2 = store.createRecord(owner, spaceId, 'ent_cards', { front: 'Merci', back: 'Thank you' }).record;
    store.deleteRecord(owner, spaceId, 'ent_cards', c2.id); // Archive c2

    const due = await store.listDueReviews(owner, spaceId, { entityId: 'ent_cards', asOfUtc: '2030-01-01T00:00:00.000Z' });
    assert.equal(due.totalDue, 1);
    assert.equal(due.items[0].record.id, c1.id);

    // Viewer cannot rate
    await assert.rejects(
      () => store.rateReviewRecord(viewer, spaceId, c1.id, { rating: 3 }),
      (err) => err.status === 403
    );

    const r1 = await store.rateReviewRecord(owner, spaceId, c1.id, {
      rating: 3,
      expectedVersion: 0,
      nowUtcOverride: '2026-05-01T12:00:00.000Z',
    });
    assert.equal(r1.schedule.intervalDays, 1);
    assert.equal(r1.schedule.dueAtUtc, '2026-05-02T12:00:00.000Z');

    // Stale expectedVersion -> 409
    await assert.rejects(
      () => store.rateReviewRecord(owner, spaceId, c1.id, { rating: 3, expectedVersion: 0 }),
      (err) => err.status === 409 && err.code === 'REVIEW_VERSION_CONFLICT'
    );

    const r2 = await store.rateReviewRecord(owner, spaceId, c1.id, {
      rating: 3,
      expectedVersion: 1,
      nowUtcOverride: '2026-05-02T12:00:00.000Z',
    });
    assert.equal(r2.schedule.intervalDays, 6);

    const hist = await store.listReviewHistory(owner, spaceId, c1.id);
    assert.equal(hist.history.length, 2);
  });
});

describe('Ticket #16 — Durable Time Tracker with idempotent start/stop & versioned corrections', () => {
  it('enforces single active timer, server elapsed math, idempotency, and versioned adjustments', async () => {
    const { store, spaceId, owner, viewer } = createStudyAndOpsSpace();

    await assert.rejects(
      () => store.startTimeSession(viewer, spaceId, { entityId: 'ent_sessions' }),
      (err) => err.status === 403
    );

    const s1 = await store.startTimeSession(owner, spaceId, {
      entityId: 'ent_sessions',
      idempotencyKey: 'start_k1',
      nowUtcOverride: '2026-05-01T10:00:00.000Z',
    });
    const s1Retry = await store.startTimeSession(owner, spaceId, {
      entityId: 'ent_sessions',
      idempotencyKey: 'start_k1',
      nowUtcOverride: '2026-05-01T10:00:05.000Z',
    });
    assert.equal(s1.session.id, s1Retry.session.id);
    assert.equal(s1Retry.deduplicated, true);

    // Concurrent second timer blocked with 409
    await assert.rejects(
      () => store.startTimeSession(owner, spaceId, { entityId: 'ent_sessions', idempotencyKey: 'start_k2' }),
      (err) => err.status === 409 && err.code === 'ACTIVE_TIMER_EXISTS'
    );

    // Reload recovery returns active session
    const listed = await store.listTimeSessions(owner, spaceId);
    assert.equal(listed.activeSession?.id, s1.session.id);

    // Stop computes exact server elapsed seconds (15 minutes = 900s)
    const stopped = await store.stopTimeSession(owner, spaceId, s1.session.id, {
      idempotencyKey: 'stop_k1',
      nowUtcOverride: '2026-05-01T10:15:00.000Z',
    });
    assert.equal(stopped.session.elapsedSeconds, 900);

    // Versioned attributable correction
    const corrected = await store.correctTimeSession(owner, spaceId, s1.session.id, {
      correctionSeconds: 1200,
      correctionNote: 'Included 5m offline prep',
      expectedVersion: stopped.session.version,
    });
    assert.equal(corrected.session.elapsedSeconds, 1200);
    assert.equal(corrected.session.correctedBy, owner.id);
  });
});
