import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaceServer } from '../server.js';
import { workspaceSchemaName } from '../resources/workspace-owner.js';

test('parallel first gallery requests share owner setup and one maintenance pass without per-app graph reads', async t => {
  const calls = [], owners = new Map();
  const pool = {
    async query(sql, values) {
      calls.push(sql);
      if (sql.includes('count(*)::int as applied')) {
        owners.set(workspaceSchemaName(values[0]), values[0]);
        return { rows: [{ applied: 4 }] };
      }
      if (sql.startsWith('select owner_hash from')) {
        return { rows: [{ owner_hash: owners.get(sql.split('"')[1]) }] };
      }
      if (sql === 'SELECT id,graph_json FROM applets WHERE graph_json IS NOT NULL') {
        return { rows: Array.from({ length: 8 }, (_, i) => ({ id: `saved_${i}`, graph_json: '{"outputs":[]}' })) };
      }
      return { rows: [], command: sql.split(' ')[0], rowCount: 0 };
    },
    async connect() { return { query: pool.query, release() {} }; },
  };
  const env = { FLUID_SUPABASE_URL: 'http://127.0.0.1:54321', FLUID_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' };
  const server = await createWorkspaceServer({
    env, databasePath: '/tmp/loading-query-count.sqlite', workspacePool: pool, graphHistoryRetentionDays: 0,
    supabaseFetchImpl: async () => Response.json({
      id: '11111111-1111-4111-8111-111111111111', email: 'loading@example.test',
      role: 'authenticated', is_anonymous: false, user_metadata: {},
    }),
  });
  t.after(async () => {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await closed;
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/applets`;
  const token = `e30.${Buffer.from(JSON.stringify({ sub: '11111111-1111-4111-8111-111111111111' })).toString('base64url')}.synthetic`;
  calls.length = 0;
  for (const response of await Promise.all(Array.from({ length: 3 }, () => fetch(url, { headers: { authorization: `Bearer ${token}` } })))) {
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { applets: [] });
  }
  assert.equal(calls.filter(sql => sql.includes('count(*)::int as applied')).length, 1, 'principal initialization is shared');
  assert.equal(calls.filter(sql => sql.startsWith('UPDATE user_memories')).length, 1, 'first request maintenance is not repeated');
  assert.equal(calls.filter(sql => sql.startsWith('SELECT id,graph_json FROM applets')).length, 1, 'all graphs are loaded in one scan');
  assert.equal(calls.filter(sql => sql.startsWith('SELECT graph_json FROM applets')).length, 0, 'unchanged graphs need no extra round trips');
});
