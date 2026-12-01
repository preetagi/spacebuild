import test from 'node:test';
import assert from 'node:assert/strict';
import { CONNECTOR_CATALOG, connectorActorKey, createActorScopedConnectorPool, serializeConnectorStatus } from '../connectors/registry.js';

const alice = { issuer: 'https://auth.example.test', subject: 'alice-id' };
const bob = { issuer: 'https://auth.example.test', subject: 'bob-id' };

function fakeAdapter() {
  return {
    configured: true,
    connected: false,
    status() {
      return {
        configured: this.configured,
        connected: this.connected,
        capabilities: this.connected ? ['google_calendar.list', 'google_tasks.list'] : [],
        accessToken: 'never-return-this',
        refreshToken: 'never-return-this-either',
        clientSecret: 'also-secret',
        scopes: ['private.scope'],
        email: 'private@example.test',
      };
    },
    connect() { this.connected = true; return { url: 'https://accounts.example.test/authorize' }; },
    disconnect() { this.connected = false; },
  };
}

test('connector catalog is capped, stable, and contains the explicitly implemented adapters', () => {
  assert.equal(CONNECTOR_CATALOG.length, 13);
  assert.equal(new Set(CONNECTOR_CATALOG.map((entry) => entry.id)).size, 13);
  assert.equal(CONNECTOR_CATALOG.filter((entry) => entry.adapter === 'ready').length, 13);
  assert.equal(CONNECTOR_CATALOG.filter((entry) => entry.adapter === 'required').length, 0);
});

test('connector actor keys require verified identity and do not expose raw principal data', () => {
  assert.throws(() => connectorActorKey(null), (error) => error.status === 401 && error.code === 'AUTH_REQUIRED');
  assert.notEqual(connectorActorKey(alice), connectorActorKey(bob));
  assert.match(connectorActorKey(alice), /^[a-f0-9]{64}$/);
  assert.notEqual(connectorActorKey(alice), `${alice.issuer}\u0000${alice.subject}`);
});

test('actor connector instances and connection state are isolated across shared-app users', async () => {
  const created = [];
  const pool = createActorScopedConnectorPool({
    adapterFactory: (id, actorKey) => { const adapter = fakeAdapter(); created.push({ id, actorKey, adapter }); return adapter; },
  });
  const aliceStatus = pool.status(alice, 'google');
  assert.equal(aliceStatus.state, 'ready');
  assert.equal(aliceStatus.authorizationScope, 'user');
  assert.equal(aliceStatus.credentialsShared, false);
  assert.deepEqual(await pool.connect(alice, 'google'), { url: 'https://accounts.example.test/authorize' });
  assert.equal(pool.status(alice, 'google').connected, true);
  assert.equal(pool.status(bob, 'google').connected, false);
  assert.equal(created.length, 2);
  assert.notEqual(created[0].actorKey, created[1].actorKey);
  assert.deepEqual(pool.capabilities(alice, 'google'), ['google_calendar.list', 'google_tasks.list']);
  await pool.disconnect(alice, 'google');
  assert.equal(pool.status(alice, 'google').connected, false);
});

test('catalog serializer omits token, scope, account, and arbitrary adapter fields', () => {
  const entry = CONNECTOR_CATALOG.find((item) => item.id === 'google');
  const serialized = serializeConnectorStatus(entry, fakeAdapter());
  assert.deepEqual(Object.keys(serialized).sort(), [
    'authorizationScope', 'capabilities', 'category', 'connectable', 'connected', 'credentialsShared', 'description', 'configured', 'id', 'name', 'state', 'statusMessage',
  ].sort());
  assert.equal(JSON.stringify(serialized).includes('never-return-this'), false);
  assert.equal(JSON.stringify(serialized).includes('private.scope'), false);
  assert.equal(JSON.stringify(serialized).includes('private@example.test'), false);
});

test('connectors not registered in the active host remain unavailable and cannot pretend to connect', async () => {
  const pool = createActorScopedConnectorPool({ adapterIds: ['google'], adapterFactory: () => fakeAdapter() });
  const notion = pool.status(alice, 'notion');
  assert.equal(notion.state, 'adapter_required');
  assert.equal(notion.configured, false);
  assert.equal(notion.connected, false);
  assert.deepEqual(notion.capabilities, []);
  await assert.rejects(pool.connect(alice, 'notion'), (error) => error.status === 501 && error.code === 'CONNECTOR_ADAPTER_REQUIRED');
});
