import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  RESOURCE_NAMESPACE,
  buildResourceVerificationSql,
  migrateResourceSchemas,
  parsePostgresUrl,
} from '../scripts/import-resource-postgres.js';

const sourceUrl = 'postgresql://flow_local@localhost:55432/postgres?host=%2Ftmp%2Fflowpg&sslmode=disable';
const targetUrl = 'postgresql://postgres:very-secret%2Fvalue@db.example.supabase.co:5432/postgres?sslmode=require';
const oneSchema = schema => ({
  schema,
  tables: ['items'], counts: { items: '2' },
  sequences: ['items_id_seq'], sequenceStates: { items_id_seq: { lastValue: '2', isCalled: true } },
  constraints: [{ table_name: 'items', name: 'items_pkey', type: 'p', validated: true, deferrable: false, deferred: false }],
  indexes: [{ name: 'items_pkey', valid: true, ready: true }],
});

function fakeClients({ targetSchemas = [] } = {}) {
  return class FakeClient {
    constructor({ connectionString }) { this.source = connectionString === sourceUrl; }
    async connect() {}
    async end() {}
    async query(sql) {
      if (sql.includes('from pg_namespace where nspname = any')) return { rows: (this.source ? [RESOURCE_NAMESPACE, `${RESOURCE_NAMESPACE}_agent`] : targetSchemas).map(nspname => ({ nspname })) };
      throw new Error('unexpected query');
    }
  };
}

function env(extra = {}) {
  return { FLUID_RESOURCE_MIGRATION_SOURCE_URL: sourceUrl, FLUID_RESOURCE_MIGRATION_TARGET_URL: targetUrl, FLUID_RESOURCE_NAMESPACE: RESOURCE_NAMESPACE, ...extra };
}

function fakeSpawn({ restoreExit = 0, capture = {} } = {}) {
  return (binary, args, options) => {
    capture.calls ||= [];
    capture.calls.push({ binary, args, env: options.env });
    if (binary === 'pg_dump') {
      const child = new EventEmitter(); child.kill = () => {};
      const dumpPath = args.find(arg => arg.startsWith('--file=')).slice('--file='.length);
      writeFile(dumpPath, 'SELECT 1;\n', {mode:0o600}).then(async () => {
        capture.dumpPermissions = (await stat(dumpPath)).mode & 0o777;
        child.emit('close', 0);
      }, error => child.emit('error', error));
      return child;
    }
    const child = new EventEmitter(); child.kill = () => {};
    const dumpPath = args.find(arg => arg.startsWith('--file=')).slice('--file='.length);
    readFile(dumpPath, 'utf8').then(sql => { capture.sql = sql; child.emit('close', restoreExit); }, error => child.emit('error', error));
    return child;
  };
}

test('requires explicit stopped-writer acknowledgement before opening connections', async () => {
  class NeverConnect { constructor() { throw new Error('should not create a connection'); } }
  await assert.rejects(migrateResourceSchemas({ env: env(), args: [], ClientCtor: NeverConnect }), /--writers-stopped/);
});

test('refuses either occupied target schema before running a restore', async () => {
  let restored = false;
  await assert.rejects(migrateResourceSchemas({
    env: env(), args: ['--writers-stopped'], ClientCtor: fakeClients({ targetSchemas: [`${RESOURCE_NAMESPACE}_agent`] }),
    inspect: async (_client, schema) => oneSchema(schema), runRestore: async () => { restored = true; }, log: () => {},
  }), /already exists/);
  assert.equal(restored, false);
});

test('refuses namespace drift and transaction pooling without exposing the URL', async () => {
  await assert.rejects(migrateResourceSchemas({ env: env({ FLUID_RESOURCE_NAMESPACE: 'flow_deadbeef' }), args: ['--writers-stopped'], ClientCtor: fakeClients() }), /source namespace/);
  assert.throws(() => parsePostgresUrl('postgresql://user:topsecret@pooler.example:6543/postgres', 'Target URL'), error => !error.message.includes('topsecret') && /transaction pooling/.test(error.message));
});

test('writes a private service file, uses the stable schemas, and cleans it after success', async t => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'resource-migration-test-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));
  let servicePermissions, serviceContent;
  const result = await migrateResourceSchemas({
    env: env(), args: ['--writers-stopped'], ClientCtor: fakeClients(), tempRoot,
    inspect: async (_client, schema) => oneSchema(schema),
    runRestore: async ({ serviceFile, verifySql }) => {
      servicePermissions = (await stat(serviceFile)).mode & 0o777;
      serviceContent = await readFile(serviceFile, 'utf8');
      assert.match(verifySql, new RegExp(RESOURCE_NAMESPACE));
    }, log: () => {},
  });
  assert.deepEqual(result, { schemas: 2, tables: 2, rows: '4' });
  assert.equal(servicePermissions, 0o600);
  assert.equal(serviceContent.includes('very-secret/value'), true);
  assert.deepEqual(await readdir(tempRoot), []);
});

test('verifies table rows, sequence state, and constraint/index validity inside the transaction', () => {
  const sql = buildResourceVerificationSql([oneSchema(RESOURCE_NAMESPACE)]);
  assert.match(sql, /resource row count mismatch/);
  assert.match(sql, /resource sequence state mismatch/);
  assert.match(sql, /resource constraint verification failed/);
  assert.match(sql, /resource index verification failed/);
  assert.match(sql, /last_value::text,is_called/);
});

test('a post-restore mismatch aborts the single psql transaction and redacts connection details', async t => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'resource-migration-failure-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));
  const capture = {};
  await assert.rejects(migrateResourceSchemas({
    env: env(), args: ['--writers-stopped'], ClientCtor: fakeClients(), tempRoot,
    inspect: async (_client, schema) => oneSchema(schema),
    spawnFn: fakeSpawn({ restoreExit: 1, capture }), log: () => {},
  }), error => !error.message.includes('very-secret') && /rolled back/.test(error.message));
  const psqlCall = capture.calls.find(call => call.binary === 'psql');
  assert.ok(psqlCall.args.includes('--single-transaction'));
  assert.equal(capture.dumpPermissions, 0o600);
  assert.match(capture.sql, /resource row count mismatch/);
  assert.deepEqual(await readdir(tempRoot), []);
});

test('restore failures never print secrets from driver errors', async t => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'resource-migration-redaction-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));
  await assert.rejects(migrateResourceSchemas({
    env: env(), args: ['--writers-stopped'], ClientCtor: fakeClients(), tempRoot,
    inspect: async (_client, schema) => oneSchema(schema),
    runRestore: async () => { throw new Error(`connection failed: ${targetUrl}`); }, log: () => {},
  }), error => !error.message.includes('very-secret') && !error.message.includes('db.example.supabase.co'));
});
