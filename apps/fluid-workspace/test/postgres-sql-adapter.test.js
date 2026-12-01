import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaceServer, initializePostgresOwner, postgresSqliteQuery, postgresSqliteStatement, resolveResourceDatabaseUrl, resolveWorkspaceDatabaseUrl, verifyWorkspacePostgres } from '../server.js';
import { postgresConnectionConfig } from '../resources/postgres.js';
import { resourceNamespaceForWorkspace } from '../resources/service.js';
import { workspaceOwnerId, workspaceSchemaName } from '../resources/workspace-owner.js';

test('Postgres adapter translates transaction, JSON, and metadata statements', () => {
  assert.deepEqual(postgresSqliteStatement('BEGIN IMMEDIATE;', 0), { sql: 'BEGIN' });
  assert.equal(postgresSqliteStatement("SELECT json_extract(document_json,'$.id') AS flow_id", 0).sql,
    "SELECT (document_json::jsonb ->> 'id') AS flow_id");
  assert.match(postgresSqliteStatement('PRAGMA table_info(applets);', 0).sql, /information_schema\.columns/);
});

test('Postgres adapter preserves conflict semantics for ignored and replaced rows', () => {
  const ignored = postgresSqliteStatement('INSERT OR IGNORE INTO applet_messages(applet_id,message_id) VALUES(\'a\',\'b\');', 0);
  assert.equal(ignored.sql, "INSERT INTO applet_messages(applet_id,message_id) VALUES('a','b') ON CONFLICT DO NOTHING");
  const replaced = postgresSqliteStatement('INSERT OR REPLACE INTO records(applet_id,entity,id,data_json,version) VALUES(\'a\',\'e\',\'r\',\'{}\',2);', 0);
  assert.match(replaced.sql, /ON CONFLICT \(applet_id,entity,id\) DO UPDATE SET data_json=EXCLUDED\.data_json,version=EXCLUDED\.version$/);
});

test('Postgres adapter maps SQLite changes() and ignores guarded writes after a no-op', () => {
  assert.deepEqual(postgresSqliteStatement('SELECT changes() AS changed;', 1), { changes: true, lastChanges: 1 });
  assert.deepEqual(postgresSqliteStatement('INSERT INTO applets(id) SELECT NULL WHERE changes()=0;', 1), { skip: true });
  assert.equal(postgresSqliteStatement('INSERT INTO applets(id) SELECT NULL WHERE changes()=0;', 0).sql, 'INSERT INTO applets(id) SELECT NULL');
  assert.deepEqual(postgresSqliteStatement("UPDATE action_receipts SET status='completed' WHERE applet_id='a' AND changes()=1;", 0), { skip: true });
  assert.equal(postgresSqliteStatement("UPDATE action_receipts SET status='completed' WHERE applet_id='a' AND changes()=1;", 1).sql,
    "UPDATE action_receipts SET status='completed' WHERE applet_id='a'");
});

test('Postgres adapter scopes each checkout to the derived tenant schema and preserves transaction results', async () => {
  const calls = [];
  const client = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.startsWith('UPDATE')) return { command: 'UPDATE', rowCount: 1, rows: [] };
      return { command: sql.toUpperCase(), rowCount: 0, rows: [] };
    },
    release() { calls.push({ sql: 'RELEASE' }); },
  };
  const pool = { async connect() { return client; } };
  const rows = await postgresSqliteQuery(pool,
    "BEGIN IMMEDIATE; UPDATE records SET archived=1 WHERE id='r1'; SELECT changes() AS changed; COMMIT;",
    '/tmp/workspace.sqlite.users/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.sqlite');
  assert.deepEqual(rows, [{ changed: 1 }]);
  assert.deepEqual(calls[1], { sql: "select set_config('search_path', $1, true)", values: ['ws_0123456789abcdef0123456789abcdef0123456789abcdef, public'] });
  assert.deepEqual(calls.map(call => call.sql), [
    'BEGIN', "select set_config('search_path', $1, true)", "UPDATE records SET archived=1 WHERE id='r1'", 'COMMIT', 'RELEASE',
  ]);
});

test('Postgres adapter rolls back a failed batch before releasing its client', async () => {
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql.startsWith('INSERT')) throw new Error('constraint failure');
      return { command: sql.toUpperCase(), rowCount: 0, rows: [] };
    },
    release() { calls.push('RELEASE'); },
  };
  await assert.rejects(postgresSqliteQuery({ connect: async () => client }, "BEGIN IMMEDIATE; INSERT INTO records(id) VALUES('x');", '/tmp/workspace.sqlite'), /constraint failure/);
  assert.deepEqual(calls.slice(-2), ['ROLLBACK', 'RELEASE']);
});

test('production startup requires the deployed HTTPS origin before database setup', async () => {
  await assert.rejects(createWorkspaceServer({ databasePath: '/tmp/workspace.sqlite', env: { NODE_ENV: 'production' } }),
    /FLUID_PUBLIC_ORIGIN or the Vercel deployment URL/);
});

test('production rejects non-HTTPS or path-bearing public origins', async () => {
  for (const origin of ['http://space-mango.onrender.com', 'https://space-mango.onrender.com/path']) {
    await assert.rejects(createWorkspaceServer({ databasePath: '/tmp/workspace.sqlite', env: { NODE_ENV: 'production', FLUID_PUBLIC_ORIGIN: origin } }),
      /configured public origin must be a bare HTTPS origin/);
  }
});

test('production startup fails closed without both Postgres database URLs', async () => {
  await assert.rejects(createWorkspaceServer({ databasePath: '/tmp/workspace.sqlite', env: { NODE_ENV: 'production', FLUID_PUBLIC_ORIGIN: 'https://space-mango.onrender.com' } }),
    /FLUID_WORKSPACE_DATABASE_URL, FLUID_RESOURCE_DATABASE_URL, and FLUID_RESOURCE_NAMESPACE/);
});

test('production requires an explicit ResourceStore database URL', async () => {
  await assert.rejects(createWorkspaceServer({ databasePath: '/tmp/workspace.sqlite', env: {
    NODE_ENV: 'production', FLUID_PUBLIC_ORIGIN: 'https://space-mango.onrender.com',
    FLUID_WORKSPACE_DATABASE_URL: 'postgres://localhost/workspace', POSTGRES_URL: 'postgres://localhost/integration',
    FLUID_RESOURCE_NAMESPACE: 'flow_0123456789abcdef',
  } }), /FLUID_WORKSPACE_DATABASE_URL, FLUID_RESOURCE_DATABASE_URL, and FLUID_RESOURCE_NAMESPACE/);
});

test('explicit Supabase database URLs take precedence over integration URLs', () => {
  const managed = { VERCEL: '1', POSTGRES_URL: 'postgres://integration/pool?sslmode=require', FLUID_WORKSPACE_DATABASE_URL: 'postgres://workspace/target', FLUID_RESOURCE_DATABASE_URL: 'postgres://resource/target' };
  assert.equal(resolveWorkspaceDatabaseUrl(managed), 'postgres://workspace/target');
  assert.equal(resolveResourceDatabaseUrl(managed), 'postgres://resource/target');
  assert.equal(resolveWorkspaceDatabaseUrl({ VERCEL: '1', POSTGRES_URL: 'postgres://integration/pool' }), 'postgres://integration/pool');
  assert.equal(resolveResourceDatabaseUrl({ VERCEL: '1', POSTGRES_URL: 'postgres://integration/pool' }), 'postgres://integration/pool');
  assert.equal(resolveWorkspaceDatabaseUrl({ NODE_ENV: 'production', FLUID_WORKSPACE_DATABASE_URL: 'postgres://render/workspace' }), 'postgres://render/workspace');
});

test('Postgres connection config uses the supplied CA and verifies the certificate and hostname', () => {
  const ca = '-----BEGIN CERTIFICATE-----\nTEST ROOT CA\n-----END CERTIFICATE-----';
  const config = postgresConnectionConfig('postgres://user:pass@pooler.example:6543/postgres?sslmode=require&application_name=fluid', { FLUID_DATABASE_SSL_CA: ca });
  const url = new URL(config.connectionString);
  assert.equal(url.searchParams.get('sslmode'), null);
  assert.equal(url.searchParams.get('application_name'), 'fluid');
  assert.deepEqual(config.ssl, { ca, rejectUnauthorized: true });
});

test('Postgres connection config leaves connection URI untouched until a CA is configured', () => {
  const connectionString = 'postgres://user:pass@pooler.example:6543/postgres?sslmode=require';
  assert.deepEqual(postgresConnectionConfig(connectionString, {}), { connectionString });
  assert.throws(() => postgresConnectionConfig(connectionString, { FLUID_DATABASE_SSL_CA: 'not a certificate' }), /must contain the Supabase root CA PEM certificate/);
});

test('production startup fails closed when no identity provider is configured', async () => {
  await assert.rejects(createWorkspaceServer({ databasePath: '/tmp/workspace.sqlite', env: {
    NODE_ENV: 'production', FLUID_PUBLIC_ORIGIN: 'https://space-mango.onrender.com', FLUID_WORKSPACE_DATABASE_URL: 'postgres://localhost/workspace',
    FLUID_RESOURCE_DATABASE_URL: 'postgres://localhost/resources', FLUID_RESOURCE_NAMESPACE: 'flow_0123456789abcdef',
  } }), /requires Supabase Auth or organization OIDC/);
});

test('resource namespace stays stable when the app moves from local storage to Render', () => {
  const stable = 'flow_0123456789abcdef';
  assert.equal(resourceNamespaceForWorkspace('/Users/dev/workspace.sqlite', { FLUID_RESOURCE_NAMESPACE: stable }), stable);
  assert.equal(resourceNamespaceForWorkspace('/opt/render/project/workspace.sqlite', { FLUID_RESOURCE_NAMESPACE: stable }), stable);
  assert.throws(() => resourceNamespaceForWorkspace('/tmp/workspace.sqlite', { FLUID_RESOURCE_NAMESPACE: 'flow_not-hex' }), /namespace is invalid/);
});

test('Postgres startup preflights public tables and owner schema grants', async () => {
  const calls = [];
  const ownerId = workspaceOwnerId(null), schema = workspaceSchemaName(ownerId);
  const pool = { async query(sql, values) {
    calls.push({ sql, values });
    return sql.includes('workspace_initialize_owner') ? { rows: [{ schema_name: schema }] } : { rows: [] };
  } };
  assert.deepEqual(await verifyWorkspacePostgres(pool), { schema, ownerId });
  assert.equal(calls.length, 4, 'all public and tenant grant probes use two batches, plus owner readiness/initialization');
  assert.ok(calls.some(call => call.sql.includes('select 1 from public.workspace_shared_applet_messages limit 0')));
  assert.ok(calls.some(call => call.sql.includes('select lease_owner,lease_expires_at from public.workspace_app_build_runs limit 0')));
  assert.ok(calls.some(call => call.sql.includes(`select 1 from "${schema}"."task_contexts" limit 0`)));
  await assert.rejects(verifyWorkspacePostgres({ query: async () => ({ rows: [{ schema_name: 'public' }] }) }), /unexpected schema/);
});

test('existing Postgres owners skip DDL only when all required versions and full owner hash match', async () => {
  const ownerId = workspaceOwnerId({ issuer: 'https://auth.example.test', subject: 'alice' });
  const schema = workspaceSchemaName(ownerId), calls = [];
  const pool = { async query(sql, values) {
    calls.push({ sql, values });
    return { rows: sql.includes('count(*)') ? [{ applied: 4 }] : [{ owner_hash: ownerId }] };
  } };
  assert.equal(await initializePostgresOwner(pool, ownerId), schema);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].values, [ownerId, [1, 2, 3, 4]]);
  assert.ok(!calls.some(call => call.sql.includes('workspace_initialize_owner')));
  await assert.rejects(initializePostgresOwner({ query: async sql => ({ rows: sql.includes('count(*)') ? [{ applied: 4 }] : [{ owner_hash: 'f'.repeat(64) }] }) }, ownerId), /hash collision/);
});

test('missing owner versions retain initialization and migration failures fail closed', async () => {
  const ownerId = workspaceOwnerId(null), calls = [];
  const pool = { async query(sql, values) {
    calls.push({ sql, values });
    if (sql.includes('count(*)')) return { rows: [{ applied: 3 }] };
    throw new Error('migration permissions denied');
  } };
  await assert.rejects(initializePostgresOwner(pool, ownerId), /migration permissions denied/);
  assert.equal(calls[1].sql, 'select public.workspace_initialize_owner($1) as schema_name');
  assert.deepEqual(calls[1].values, [ownerId]);
});
