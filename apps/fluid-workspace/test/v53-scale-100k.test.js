import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createPostgresRecordsDomain } from '../modules/v3/store/records.js';
import { createPetriStoreAdapter } from '../modules/petri-runtime/store-adapter.js';
import { createEventFanout } from '../modules/petri-runtime/pg-fanout.js';

test('normal writes avoid full scans on a 5000-row entity and record pages are bounded', async () => {
  const rows = Array.from({ length: 5000 }, (_, n) => ({
    id: `rec_${String(n).padStart(5, '0')}`, space_id: 'sp', entity_id: 'ent',
    values_json: { title: `Row ${n}` }, record_version: 1, archived: false,
    updated_at: new Date(2025, 0, 1, 0, 0, n),
  }));
  const queries = [];
  const pool = { async query(sql, args) {
    queries.push(sql);
    if (sql.startsWith('INSERT INTO public.space_records')) {
      const row = { ...rows[0], id: args[0], values_json: JSON.parse(args[4]) };
      rows.push(row);
      return { rows: [row] };
    }
    if (sql.startsWith('UPDATE public.space_records')) {
      const row = rows.find((r) => r.id === args[0]);
      row.values_json = JSON.parse(args[1]);
      return { rows: [row] };
    }
    if (sql.includes('WHERE id = $1 AND space_id = $2')) return { rows: [rows.find((r) => r.id === args[0])] };
    if (sql.includes('FROM public.space_records')) {
      const page = [...rows].sort((a, b) => b.updated_at - a.updated_at || b.id.localeCompare(a.id))
        .filter((r) => !sql.includes('AND (updated_at, id) <') || r.updated_at < new Date(args[2]) || (r.updated_at.getTime() === new Date(args[2]).getTime() && r.id < args[3]));
      return { rows: page.slice(0, args.at(-1)) };
    }
    throw new Error(sql);
  } };
  const doc = { entities: { ent: { fields: { title: { type: 'string' } } } } };
  const domain = createPostgresRecordsDomain({
    pool, loadSpaceWithRole: async () => ({ published_revision_id: 'rev', member_role: 'owner', tenant_id: 'tn' }),
    loadRevisionDoc: async () => ({ document_json: doc }), evaluateApprovalPredicate: () => false,
  });
  const created = await domain.createRecord('owner', 'sp', 'ent', { title: 'New' });
  await domain.updateRecord('owner', 'sp', 'ent', created.record.id, { title: 'Edited' });
  assert.equal(queries.filter((q) => q.includes('SELECT * FROM public.space_records') && q.includes('ORDER BY')).length, 0);
  assert.equal(queries.filter((q) => q.includes('SELECT id, values_json')).length, 0);
  const first = await domain.listRecords('owner', 'sp', 'ent', { limit: 2 });
  const second = await domain.listRecords('owner', 'sp', 'ent', { limit: 2, cursor: { updated_at: first.at(-1).updated_at, id: first.at(-1).id } });
  assert.equal(first.length, 2);
  assert.equal(second.length, 2);
  assert.notEqual(first.at(-1).id, second[0].id);
  await domain.listRecords('owner', 'sp', 'ent', { limit: 100000 });
  assert.equal(queries.at(-1).includes('LIMIT $3'), true);
});

test('seven-day event pruning runs in bounded batches and reports compaction', async () => {
  const store = createPetriStoreAdapter();
  const events = [];
  for (let i = 0; i < 5; i++) events.push(await store.appendSpaceEvent({ spaceId: 'sp', tenantId: 'tn', eventType: 'test' }));
  await delay(5);
  const result = await store.pruneOldSpaceEvents({ maxAgeMs: 0, batchLimit: 2 });
  assert.equal(result.pruneCount, 2);
  const remaining = await store.listSpaceEventsAfter('sp', 1);
  assert.equal(remaining.compacted, true);
  assert.deepEqual(remaining.map((e) => e.eventSeq), [3, 4, 5]);
  assert.equal(await store.getCompactedHorizonSeq('sp'), 2);
});

test('Postgres pruning deletes only an ordered, bounded expired batch', async () => {
  const now = Date.now();
  const rows = [
    { space_id: 'sp', event_seq: 1, created_at: new Date(now - 9 * 86400000) },
    { space_id: 'sp', event_seq: 2, created_at: new Date(now - 8 * 86400000) },
    { space_id: 'sp', event_seq: 3, created_at: new Date(now - 1 * 86400000) },
  ];
  const pool = { async query(sql, args) {
    if (!sql.startsWith('DELETE FROM public.space_event_log')) throw new Error(sql);
    assert.match(sql, /ORDER BY event_seq ASC LIMIT \$2/);
    const expired = rows.filter((r) => r.created_at < args[0]).slice(0, args[1]);
    for (const row of expired) rows.splice(rows.indexOf(row), 1);
    return { rows: expired, rowCount: expired.length };
  } };
  const store = createPetriStoreAdapter({ pool });
  assert.equal((await store.pruneOldSpaceEvents({ batchLimit: 1 })).pruneCount, 1);
  assert.deepEqual(rows.map((r) => r.event_seq), [2, 3]);
  assert.equal((await store.pruneOldSpaceEvents({ batchLimit: 1 })).pruneCount, 1);
  assert.deepEqual(rows.map((r) => r.event_seq), [3]);
});

test('dedicated LISTEN client never borrows a query-pool connection', async () => {
  let poolBorrows = 0;
  let dedicatedConnections = 0;
  const client = new EventEmitter();
  client.connect = async () => { dedicatedConnections++; };
  client.query = async () => ({ rows: [] });
  client.end = async () => {};
  const fanout = createEventFanout({ pool: { connect: async () => { poolBorrows++; } }, dedicatedClientFactory: () => client });
  await fanout.ensureListening();
  assert.equal(dedicatedConnections, 1);
  assert.equal(poolBorrows, 0);
  await fanout.close();
});

test('external fanout subscribes only to open space topics', async () => {
  const subscriptions = new Map();
  const published = [];
  const fanout = createEventFanout({ mode: 'external', externalAdapter: {
    subscribeSpace(topic, cb) { subscriptions.set(topic, cb); return () => subscriptions.delete(topic); },
    publishSpace(topic, payload) { published.push([topic, payload]); },
  } });
  const received = [];
  const unsubscribe = fanout.subscribe('a', (event) => received.push(event));
  assert.deepEqual([...subscriptions.keys()], ['space:a']);
  subscriptions.get('space:a')({ spaceId: 'b', eventSeq: 1 });
  subscriptions.get('space:a')({ spaceId: 'a', eventSeq: 2 });
  assert.deepEqual(received.map((e) => e.eventSeq), [2]);
  fanout.publishLocal({ spaceId: 'a', eventSeq: 3 });
  assert.equal(published[0][0], 'space:a');
  unsubscribe();
  assert.equal(subscriptions.size, 0);
  await fanout.close();
});
