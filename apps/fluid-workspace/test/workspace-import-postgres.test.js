import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import Database from 'better-sqlite3';
import { createOwnerMappings, importWorkspacePostgres, ownerIdForIdentity } from '../scripts/import-workspace-postgres.js';

const sharedTables = ['workspace_shared_applets','workspace_applet_members','workspace_applet_resource_scopes','workspace_applet_invites','workspace_shared_applet_messages'];

class FakePostgresClient {
  schemas = new Map();
  publicRows = new Map([['workspace_app_build_runs', []], ...sharedTables.map(table => [table, []])]);
  ledger = new Map();
  calls = [];
  snapshot = null;
  async query(sql, values = []) {
    this.calls.push({ sql, values });
    if (sql === 'begin') { this.snapshot = structuredClone({ schemas: this.schemas, publicRows: this.publicRows, ledger: this.ledger }); return { rows: [] }; }
    if (sql === 'commit') { this.snapshot = null; return { rows: [] }; }
    if (sql === 'rollback') {
      if (this.snapshot) Object.assign(this, structuredClone(this.snapshot));
      this.snapshot = null;
      return { rows: [] };
    }
    if (sql.startsWith('select sha256,row_counts from public.workspace_import_ledger')) {
      const row = this.ledger.get(values[0]); return { rows: row ? [structuredClone(row)] : [] };
    }
    if (sql.startsWith('select public.workspace_initialize_owner')) {
      const schema = `ws_${values[0].slice(0,48)}`;
      if (!this.schemas.has(schema)) this.schemas.set(schema, new Map());
      return { rows: [{ schema_name: schema }] };
    }
    if (sql.startsWith('select (select count(*) from') && sql.includes('"ws_')) {
      const schema = sql.match(/from "(ws_[a-f0-9]{48})"\."applets"/)[1];
      const tables = this.schemas.get(schema);
      const count = [...tables.values()].reduce((sum, rows) => sum + rows.length, 0)
        + this.publicRows.get('workspace_app_build_runs').filter(row => row.owner_id === values[0]).length;
      return { rows: [{ count }] };
    }
    if (sql.startsWith('select (select count(*) from public.')) {
      const count = sharedTables.reduce((sum, table) => sum + this.publicRows.get(table).length, 0);
      return { rows: [{ count }] };
    }
    if (sql.startsWith('insert into public.workspace_import_ledger')) {
      this.ledger.set(values[0], { owner_id: values[1], sha256: values[2], row_counts: JSON.parse(values[3]) });
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('insert into ')) {
      const match = sql.match(/^insert into (?:(public)|"([a-z0-9_]+)")\."([a-z_]+)"/);
      assert.ok(match, `unexpected insert SQL: ${sql}`);
      const [, isPublic, schemaName, table] = match;
      const columns = sql.match(/\(([^)]+)\) values/)[1].split(',').map(column => column.trim().replaceAll('"',''));
      const row = Object.fromEntries(columns.map((column, i) => [column, values[i]]));
      if (isPublic) this.publicRows.get(table).push(row);
      else {
        const tables = this.schemas.get(schemaName);
        if (!tables.has(table)) tables.set(table, []);
        tables.get(table).push(row);
      }
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('select 1 from "ws_') && sql.includes('"applets" where id=$1')) {
      const schema = sql.match(/from "(ws_[a-f0-9]{48})"/)[1];
      const applets = this.schemas.get(schema)?.get('applets') || [];
      return { rows: applets.some(row => row.id === values[0]) ? [{ '?column?': 1 }] : [] };
    }
    if (sql.startsWith('select count(*)::bigint as count from')) {
      const schema = sql.match(/from "(ws_[a-f0-9]{48})"\."([a-z_]+)"/);
      if (schema) return { rows: [{ count: this.schemas.get(schema[1])?.get(schema[2])?.length || 0 }] };
      const table = sql.match(/from public\."([a-z_]+)"/)[1];
      const rows = this.publicRows.get(table) || [];
      const count = sql.includes('where owner_id=$1') ? rows.filter(row => row.owner_id === values[0]).length : rows.length;
      return { rows: [{ count }] };
    }
    if (sql.startsWith('select setval(')) return { rows: [{ setval: 1 }] };
    throw new Error(`Fake Postgres does not recognize query: ${sql}`);
  }
}

function createSource(path, { appId = 'app_test_1', ownerIdentity = null, withAllTables = false } = {}) {
  const database = new Database(path);
  database.exec(`
    create table applets(id text primary key,name text not null,summary text not null,document_json text not null,bindings_json text not null,entities_json text not null,graph_json text,created_at text not null,updated_at text not null,themes_json text not null default '{}',app_icon text not null default 'dashboard');
    create table records(applet_id text,entity text,id text,data_json text,archived integer,version integer,created_at text,updated_at text,primary key(applet_id,entity,id));
    insert into applets values('${appId}','Library','Book loans','{}','[]','[]',null,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z','{}','dashboard');
    insert into records values('${appId}','books','book_1','{"title":"Dune"}',0,1,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');
  `);
  if (ownerIdentity) {
    database.exec(`create table shared_applets(applet_id text,owner_identity text,owner_database text,created_at text,primary key(applet_id,owner_identity));`);
  }
  if (withAllTables) database.exec(`
    create table record_data_migrations(id text primary key,applet_id text,source_revision_id text,target_revision_id text,source_schema_hash text,target_schema_hash text,snapshot_json text,record_count integer,created_at text);
    insert into record_data_migrations values('data_fixture_1','${appId}','rev_old','rev_new','hash_old','hash_new','{"entities":[],"records":[]}',0,'2026-01-02T00:00:00.000Z');
    create table action_receipts(applet_id text,invocation_id text,revision_id text,event text,screen_id text,component_id text,contract_version integer,contract_hash text,operation text,status text,error_status integer,resource_id text,claim_token text,created_at text,updated_at text,primary key(applet_id,invocation_id));
    insert into action_receipts values('${appId}','inv_fixture_1','rev_new','save','main','button_save',1,'hash','create','completed',null,'rec_1',null,'2026-01-02T00:00:00.000Z','2026-01-02T00:00:01.000Z');
    create table applet_messages(sequence integer primary key autoincrement,applet_id text,message_id text,role text,content text,author_id text,author_name text,created_at text,unique(applet_id,message_id));
    insert into applet_messages(sequence,applet_id,message_id,role,content,author_id,author_name,created_at) values(7,'${appId}','msg_fixture01','user','Please add a category.','actor_fixture','Owner','2026-01-02T00:00:00.000Z');
    create table user_memories(id text primary key,kind text,label text,content text,status text,provenance text,source_ref text,observed_at text,expires_at text,version integer,created_at text,updated_at text);
    insert into user_memories values('mem_fixture01','preference','Tone','Use short labels.','active','user',null,'2026-01-02T00:00:00.000Z',null,1,'2026-01-02T00:00:00.000Z','2026-01-02T00:00:00.000Z');
    create table task_contexts(id text primary key,owner_kind text,owner_id text,flow_id text,revision_id text,screen_id text,goal text,next_step text,status text,expires_at text,version integer,created_at text,updated_at text,unique(owner_kind,owner_id));
    insert into task_contexts values('task_fixture01','applet','${appId}','${appId}','rev_new','main','Add category','Update form','active','2027-01-02T00:00:00.000Z',1,'2026-01-02T00:00:00.000Z','2026-01-02T00:00:00.000Z');
    create table app_build_runs(id text primary key,actor_id text,tenant_id text,prompt text,state_json text,status text,error_text text,created_at integer,updated_at integer,expires_at integer);
    insert into app_build_runs values('build_0123456789abcdef0123456789abcdef','actor_fixture','tenant_fixture','build a library','{}','paused',null,100,200,300);
  `);
  database.close();
}

test('owner mapping rejects hashed user databases that do not match the verified identity', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'space-mango-import-map-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const dbPath = join(directory, 'workspace.sqlite');
  const userDir = `${dbPath}.users`;
  await mkdir(userDir);
  const actualOwner = { issuer: 'https://tenant.supabase.co/auth/v1', subject: 'verified-user' };
  const mismatchedOwner = { issuer: actualOwner.issuer, subject: 'different-user' };
  const userPath = join(userDir, `${ownerIdForIdentity(actualOwner.issuer, actualOwner.subject)}.sqlite`);
  createSource(userPath);
  await assert.rejects(createOwnerMappings({ dbPath, manifestOwners: [{ database: `workspace.sqlite.users/${basename(userPath)}`, ...mismatchedOwner }] }), /does not match hashed SQLite filename/);
});

test('importer initializes an owner schema and copies applets and records into migration-defined tables', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'space-mango-import-core-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const dbPath = join(directory, 'workspace.sqlite');
  const identity = { issuer: 'https://tenant.supabase.co/auth/v1', subject: 'user-1' };
  createSource(dbPath);
  const client = new FakePostgresClient();
  const result = await importWorkspacePostgres({ dbPath, manifestOwners: [{ database: 'workspace.sqlite', ...identity }], client, hostStopped: true });
  const ownerId = ownerIdForIdentity(identity.issuer, identity.subject);
  const schema = `ws_${ownerId.slice(0,48)}`;
  assert.deepEqual(result.importedSources, [dbPath]);
  assert.equal(client.schemas.get(schema).get('applets')[0].id, 'app_test_1');
  assert.equal(client.schemas.get(schema).get('records')[0].data_json, '{"title":"Dune"}');
  assert.ok(client.ledger.has(dbPath));
  assert.equal(client.calls.filter(({ sql }) => sql.startsWith('select public.workspace_initialize_owner')).length, 1);
});

test('two verified owners import into isolated schemas with no cross-owner rows', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'space-mango-import-isolation-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const dbPath = join(directory, 'workspace.sqlite');
  const ownerA = { issuer: 'https://tenant.supabase.co/auth/v1', subject: 'owner-a' };
  const ownerB = { issuer: 'https://tenant.supabase.co/auth/v1', subject: 'owner-b' };
  const userDir = `${dbPath}.users`;
  await mkdir(userDir);
  const userPath = join(userDir, `${ownerIdForIdentity(ownerA.issuer, ownerA.subject)}.sqlite`);
  createSource(dbPath, { appId: 'app_local_a' });
  createSource(userPath, { appId: 'app_private_a' });
  const client = new FakePostgresClient();
  await importWorkspacePostgres({
    dbPath,
    manifestOwners: [
      { database: 'workspace.sqlite', ...ownerB },
      { database: `workspace.sqlite.users/${basename(userPath)}`, ...ownerA },
    ],
    client,
    hostStopped: true,
  });
  const schemaA = `ws_${ownerIdForIdentity(ownerA.issuer, ownerA.subject).slice(0,48)}`;
  const schemaB = `ws_${ownerIdForIdentity(ownerB.issuer, ownerB.subject).slice(0,48)}`;
  assert.deepEqual(client.schemas.get(schemaA).get('applets').map(row => row.id), ['app_private_a']);
  assert.deepEqual(client.schemas.get(schemaB).get('applets').map(row => row.id), ['app_local_a']);
  assert.equal(client.schemas.get(schemaA).get('records')[0].applet_id, 'app_private_a');
  assert.equal(client.schemas.get(schemaB).get('records')[0].applet_id, 'app_local_a');
});

test('importer carries conversations, recovery, receipts, memories, task state, and build checkpoints', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'space-mango-import-state-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const dbPath = join(directory, 'workspace.sqlite');
  const identity = { issuer: 'https://tenant.supabase.co/auth/v1', subject: 'state-owner' };
  createSource(dbPath, { appId: 'app_state_1', withAllTables: true });
  const client = new FakePostgresClient();
  await importWorkspacePostgres({ dbPath, manifestOwners: [{ database: 'workspace.sqlite', ...identity }], client, hostStopped: true });
  const schema = `ws_${ownerIdForIdentity(identity.issuer, identity.subject).slice(0,48)}`;
  assert.equal(client.schemas.get(schema).get('applet_messages')[0].content, 'Please add a category.');
  assert.equal(client.schemas.get(schema).get('record_data_migrations')[0].record_count, 0);
  assert.equal(client.schemas.get(schema).get('action_receipts')[0].status, 'completed');
  assert.equal(client.schemas.get(schema).get('user_memories')[0].label, 'Tone');
  assert.equal(client.schemas.get(schema).get('task_contexts')[0].next_step, 'Update form');
  assert.equal(client.publicRows.get('workspace_app_build_runs')[0].owner_id, ownerIdForIdentity(identity.issuer, identity.subject));
  assert.equal(client.publicRows.get('workspace_app_build_runs')[0].id, 'build_0123456789abcdef0123456789abcdef');
});

test('import is idempotent for unchanged sources and refuses source changes after the recorded cutover', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'space-mango-import-retry-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const dbPath = join(directory, 'workspace.sqlite');
  const identity = { issuer: 'https://tenant.supabase.co/auth/v1', subject: 'user-retry' };
  createSource(dbPath);
  const client = new FakePostgresClient();
  const input = { dbPath, manifestOwners: [{ database: 'workspace.sqlite', ...identity }], client, hostStopped: true };
  await importWorkspacePostgres(input);
  const retry = await importWorkspacePostgres(input);
  assert.deepEqual(retry.importedSources, []);
  assert.deepEqual(retry.skippedSources, [dbPath]);
  assert.equal(retry.rowCounts[`${dbPath}:records`], 1);

  const source = new Database(dbPath);
  source.prepare('update applets set summary=? where id=?').run('Changed after cutover','app_test_1');
  source.close();
  await assert.rejects(importWorkspacePostgres(input), /Source changed after import/);
  assert.ok(client.calls.some(({ sql }) => sql === 'rollback'));
});

test('a previously imported owner can receive a later collaboration import', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'space-mango-import-late-share-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const dbPath = join(directory, 'workspace.sqlite');
  const identity = { issuer: 'https://tenant.supabase.co/auth/v1', subject: 'user-late-share' };
  createSource(dbPath);
  const client = new FakePostgresClient();
  const input = { dbPath, manifestOwners: [{ database: 'workspace.sqlite', ...identity }], client, hostStopped: true };
  await importWorkspacePostgres(input);

  const sharedPath = `${dbPath}.shared.sqlite`;
  const collaboration = new Database(sharedPath);
  collaboration.exec('create table shared_applets(applet_id text,owner_identity text,owner_database text,created_at text,primary key(applet_id,owner_identity))');
  collaboration.prepare('insert into shared_applets values(?,?,?,?)').run('app_test_1',`${identity.issuer}\u0000${identity.subject}`,dbPath,'2026-01-01T00:00:00.000Z');
  collaboration.close();

  const result = await importWorkspacePostgres(input);
  assert.deepEqual(result.skippedSources, [dbPath]);
  assert.ok(result.importedSources.includes(sharedPath));
  assert.equal(client.publicRows.get('workspace_shared_applets')[0].owner_id, ownerIdForIdentity(identity.issuer, identity.subject));
});

test('collaboration rows use hashed identities and must point at a present owner app', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'space-mango-import-chat-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const dbPath = join(directory, 'workspace.sqlite');
  const identity = { issuer: 'https://tenant.supabase.co/auth/v1', subject: 'owner' };
  const member = { issuer: 'https://tenant.supabase.co/auth/v1', subject: 'member' };
  createSource(dbPath);
  const sharedPath = `${dbPath}.shared.sqlite`;
  const collaboration = new Database(sharedPath);
  collaboration.exec(`
    create table shared_applets(applet_id text,owner_identity text,owner_database text,created_at text,primary key(applet_id,owner_identity));
    create table applet_members(applet_id text,owner_identity text,member_identity text,member_name text,member_email text,role text,joined_at text,primary key(applet_id,owner_identity,member_identity));
  `);
  collaboration.prepare('insert into shared_applets values(?,?,?,?)').run('app_test_1',`${identity.issuer}\u0000${identity.subject}`,dbPath,'2026-01-01T00:00:00.000Z');
  collaboration.prepare('insert into applet_members values(?,?,?,?,?,?,?)').run('app_test_1',`${identity.issuer}\u0000${identity.subject}`,`${member.issuer}\u0000${member.subject}`,'Member','member@example.test','view','2026-01-02T00:00:00.000Z');
  collaboration.close();
  const client = new FakePostgresClient();
  const result = await importWorkspacePostgres({ dbPath, manifestOwners: [{ database: 'workspace.sqlite', ...identity }], client, hostStopped: true });
  assert.equal(client.publicRows.get('workspace_shared_applets')[0].owner_id, ownerIdForIdentity(identity.issuer, identity.subject));
  assert.equal(client.publicRows.get('workspace_applet_members')[0].member_id, ownerIdForIdentity(member.issuer, member.subject));
  assert.ok(result.importedSources.includes(sharedPath));

  const invalidClient = new FakePostgresClient();
  const bad = new Database(sharedPath);
  bad.prepare('update shared_applets set applet_id=?').run('missing_app');
  bad.close();
  await assert.rejects(importWorkspacePostgres({ dbPath, manifestOwners: [{ database: 'workspace.sqlite', ...identity }], client: invalidClient, hostStopped: true }), /missing from its owner's Postgres schema/);
  assert.ok(invalidClient.calls.some(({ sql }) => sql === 'rollback'));
});
