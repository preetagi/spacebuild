import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import pg from 'pg';
import { workspaceOwnerId } from '../resources/workspace-owner.js';

const { Client } = pg;
const DEFAULT_DB_PATH = fileURLToPath(new URL('../data/fluid-workspace.sqlite', import.meta.url));
const WORKSPACE_TABLES = [
  ['applets', 'applets'],
  ['records', 'records'],
  ['record_data_migrations', 'record_data_migrations'],
  ['action_receipts', 'action_receipts'],
  ['applet_messages', 'applet_messages'],
  ['user_memories', 'user_memories'],
  ['task_contexts', 'task_contexts'],
];
const COLLABORATION_TABLES = [
  ['shared_applets', 'workspace_shared_applets'],
  ['applet_members', 'workspace_applet_members'],
  ['applet_resource_scopes', 'workspace_applet_resource_scopes'],
  ['applet_invites', 'workspace_applet_invites'],
  ['shared_applet_messages', 'workspace_shared_applet_messages'],
];
const COLLABORATION_LEDGER_OWNER = createHash('sha256').update('space-mango-collaboration').digest('hex');

export const ownerIdForIdentity = (issuer, subject) => workspaceOwnerId({ issuer, subject });
const dirnameOf = path => resolve(path, '..');

export async function exists(path) {
  try { await stat(path); return true; }
  catch (error) { if (error?.code === 'ENOENT') return false; throw error; }
}

export async function sha256SqliteSource(path) {
  const hash = createHash('sha256');
  for (const file of [path, `${path}-wal`]) {
    if (!(await exists(file))) continue;
    hash.update(`\u0000${file}\u0000`);
    await new Promise((resolveHash, reject) => {
      const stream = createReadStream(file);
      stream.on('data', chunk => hash.update(chunk));
      stream.on('error', reject);
      stream.on('end', resolveHash);
    });
  }
  return hash.digest('hex');
}

function opaqueIdentity(value) {
  if (typeof value !== 'string' || !value.includes('\u0000')) throw new Error('Collaboration identity is malformed; expected issuer and subject.');
  const [issuer, subject, ...rest] = value.split('\u0000');
  if (!issuer || !subject || rest.length) throw new Error('Collaboration identity is malformed.');
  return ownerIdForIdentity(issuer, subject);
}

function safeSchemaIdentifier(value) {
  if (typeof value !== 'string' || !/^ws_[a-f0-9]{48}$/.test(value)) throw new Error('Supabase returned an invalid owner schema name.');
  return `"${value}"`;
}

function targetInsert(table, columns, schema = null) {
  const tablePath = schema ? `${safeSchemaIdentifier(schema)}."${table}"` : `public."${table}"`;
  if (!/^[a-z_]+$/.test(table) || columns.some(column => !/^[a-z_]+$/.test(column))) throw new Error('Invalid migration table mapping.');
  const names = columns.map(column => `"${column}"`).join(',');
  const parameters = columns.map((_, index) => `$${index + 1}`).join(',');
  return `insert into ${tablePath} (${names}) values (${parameters}) on conflict do nothing`;
}

function sqliteHasTable(database, table) {
  return Boolean(database.prepare("select 1 from sqlite_master where type='table' and name=?").get(table));
}

function readSourceTable(database, table) {
  return sqliteHasTable(database, table) ? database.prepare(`select * from "${table}"`).all() : [];
}

function addCount(counts, sourcePath, table, count) {
  counts[`${sourcePath}:${table}`] = count;
}

async function insertSourceRows({ client, schema, ownerId, sourcePath, sourceTable, targetTable = sourceTable, columns, mapRow, counts, publicOwnerTable = false, DatabaseCtor }) {
  const database = new DatabaseCtor(sourcePath, { readonly: true, fileMustExist: true });
  try {
    const rows = readSourceTable(database, sourceTable);
    const sql = targetInsert(targetTable, columns, publicOwnerTable ? null : schema);
    for (const row of rows) {
      const values = mapRow(row, ownerId);
      await client.query(sql, values);
    }
    addCount(counts, sourcePath, sourceTable, rows.length);
  } finally { database.close(); }
}

async function sourceCount(DatabaseCtor, path, table) {
  const database = new DatabaseCtor(path, { readonly: true, fileMustExist: true });
  try { return readSourceTable(database, table).length; }
  finally { database.close(); }
}

async function targetCount(client, table, ownerId, schema = null, scopeByOwner = true) {
  const relation = schema ? `${safeSchemaIdentifier(schema)}."${table}"` : `public."${table}"`;
  const query = schema
    ? `select count(*)::bigint as count from ${relation}`
    : `select count(*)::bigint as count from ${relation}${scopeByOwner ? ' where owner_id=$1' : ''}`;
  const result = await client.query(query, !schema && scopeByOwner ? [ownerId] : []);
  return Number(result.rows[0].count);
}

function rowCountSubset(counts, prefix) {
  return Object.fromEntries(Object.entries(counts).filter(([key]) => key.startsWith(prefix)));
}

async function ledgerEntry(client, sourcePath) {
  const result = await client.query('select sha256,row_counts from public.workspace_import_ledger where source_path=$1', [sourcePath]);
  return result.rows[0] || null;
}

async function assertOwnerTargetEmpty(client, ownerId, schema) {
  const ownerSchema = safeSchemaIdentifier(schema);
  const relations = WORKSPACE_TABLES.map(([, name]) => `${ownerSchema}."${name}"`);
  const publicBuilds = 'public."workspace_app_build_runs"';
  const predicates = relations.map(relation => `(select count(*) from ${relation})`).concat([`(select count(*) from ${publicBuilds} where owner_id=$1)`]);
  const result = await client.query(`select ${predicates.join(' + ')} as count`, [ownerId]);
  if (Number(result.rows[0].count) !== 0) throw new Error(`Target already has workspace rows for owner ${ownerId}; refusing to merge or overwrite them.`);
}

async function assertCollaborationTargetEmpty(client) {
  const predicates = COLLABORATION_TABLES.map(([, table]) => `(select count(*) from public."${table}")`);
  const result = await client.query(`select ${predicates.join(' + ')} as count`);
  if (Number(result.rows[0].count) !== 0) throw new Error('Target already has collaboration rows; refusing to merge or overwrite them.');
}

async function verifyCollaborationImport(client, counts, sharedPath) {
  for (const [sourceTable,targetTable] of COLLABORATION_TABLES) {
    const expected = counts[`${sharedPath}:${sourceTable}`] || 0;
    const actual = await targetCount(client,targetTable,null,null,false);
    if (actual !== expected) throw new Error(`Recorded collaboration row count mismatch for ${sourceTable} (${expected} ledger, ${actual} target).`);
  }
}

async function importOwnerDatabase({ client, DatabaseCtor, owner, counts }) {
  const schema = owner.schema;
  safeSchemaIdentifier(schema);
  await assertOwnerTargetEmpty(client, owner.ownerId, schema);

  const database = new DatabaseCtor(owner.sourcePath, { readonly: true, fileMustExist: true });
  try {
    const applets = readSourceTable(database, 'applets');
    const appletSql = targetInsert('applets', ['id','name','summary','document_json','bindings_json','entities_json','graph_json','themes_json','created_at','updated_at','app_icon'], schema);
    for (const row of applets) {
      await client.query(appletSql, [row.id,row.name,row.summary,row.document_json,row.bindings_json,row.entities_json,row.graph_json,row.themes_json || '{}',row.created_at,row.updated_at,row.app_icon || 'dashboard']);
    }
    addCount(counts, owner.sourcePath, 'applets', applets.length);
  } finally { database.close(); }

  await insertSourceRows({ client,schema,ownerId:owner.ownerId,sourcePath:owner.sourcePath,sourceTable:'records',columns:['applet_id','entity','id','data_json','archived','version','created_at','updated_at'],mapRow:row=>[row.applet_id,row.entity,row.id,row.data_json,Number(row.archived) ? 1 : 0,row.version || 1,row.created_at,row.updated_at],counts,DatabaseCtor });
  await insertSourceRows({ client,schema,ownerId:owner.ownerId,sourcePath:owner.sourcePath,sourceTable:'record_data_migrations',columns:['id','applet_id','source_revision_id','target_revision_id','source_schema_hash','target_schema_hash','snapshot_json','record_count','created_at'],mapRow:row=>[row.id,row.applet_id,row.source_revision_id,row.target_revision_id,row.source_schema_hash,row.target_schema_hash,row.snapshot_json,row.record_count,row.created_at],counts,DatabaseCtor });
  await insertSourceRows({ client,schema,ownerId:owner.ownerId,sourcePath:owner.sourcePath,sourceTable:'action_receipts',columns:['applet_id','invocation_id','revision_id','event','screen_id','component_id','contract_version','contract_hash','operation','status','error_status','resource_id','claim_token','created_at','updated_at'],mapRow:row=>[row.applet_id,row.invocation_id,row.revision_id,row.event,row.screen_id || '',row.component_id || '',row.contract_version,row.contract_hash,row.operation,row.status,row.error_status,row.resource_id,row.claim_token,row.created_at,row.updated_at],counts,DatabaseCtor });
  await insertSourceRows({ client,schema,ownerId:owner.ownerId,sourcePath:owner.sourcePath,sourceTable:'applet_messages',columns:['sequence','applet_id','message_id','role','content','author_id','author_name','created_at'],mapRow:row=>[row.sequence,row.applet_id,row.message_id,row.role,row.content,row.author_id,row.author_name,row.created_at],counts,DatabaseCtor });
  await insertSourceRows({ client,schema,ownerId:owner.ownerId,sourcePath:owner.sourcePath,sourceTable:'user_memories',columns:['id','kind','label','content','status','provenance','source_ref','observed_at','expires_at','version','created_at','updated_at'],mapRow:row=>[row.id,row.kind,row.label,row.content,row.status,row.provenance,row.source_ref,row.observed_at,row.expires_at,row.version,row.created_at,row.updated_at],counts,DatabaseCtor });
  await insertSourceRows({ client,schema,ownerId:owner.ownerId,sourcePath:owner.sourcePath,sourceTable:'task_contexts',columns:['id','owner_kind','owner_id','flow_id','revision_id','screen_id','goal','next_step','status','expires_at','version','created_at','updated_at'],mapRow:row=>[row.id,row.owner_kind,row.owner_id,row.flow_id,row.revision_id,row.screen_id,row.goal,row.next_step,row.status,row.expires_at,row.version,row.created_at,row.updated_at],counts,DatabaseCtor });
  await insertSourceRows({ client,schema,ownerId:owner.ownerId,sourcePath:owner.sourcePath,sourceTable:'app_build_runs',targetTable:'workspace_app_build_runs',publicOwnerTable:true,columns:['owner_id','id','actor_id','tenant_id','prompt','state_json','status','error_text','created_at','updated_at','expires_at'],mapRow:row=>[owner.ownerId,row.id,row.actor_id,row.tenant_id,row.prompt,row.state_json,row.status,row.error_text,row.created_at,row.updated_at,row.expires_at],counts,DatabaseCtor });

  for (const [sourceTable,targetTable] of [...WORKSPACE_TABLES,['app_build_runs','workspace_app_build_runs']]) {
    const expected = counts[`${owner.sourcePath}:${sourceTable}`] || 0;
    const actual = await targetCount(client,targetTable,owner.ownerId,targetTable === 'workspace_app_build_runs' ? null : schema);
    if (actual !== expected) throw new Error(`Imported row count mismatch for ${owner.sourcePath}:${sourceTable} (${expected} source, ${actual} target).`);
  }

  const sequence = `${schema}.applet_messages`;
  await client.query("select setval(pg_get_serial_sequence($1, 'sequence'), coalesce(max(sequence),1), count(*)>0) from " + `${safeSchemaIdentifier(schema)}."applet_messages"`, [sequence]);
  return schema;
}

async function verifyOwnerImport(client, owner, counts) {
  for (const [sourceTable,targetTable] of [...WORKSPACE_TABLES,['app_build_runs','workspace_app_build_runs']]) {
    const expected = counts[`${owner.sourcePath}:${sourceTable}`] || 0;
    const actual = await targetCount(client,targetTable,owner.ownerId,targetTable === 'workspace_app_build_runs' ? null : owner.schema);
    if (actual !== expected) throw new Error(`Recorded import row count mismatch for ${owner.sourcePath}:${sourceTable} (${expected} ledger, ${actual} target).`);
  }
}

async function importCollaboration({ client, DatabaseCtor, sharedPath, ownersByIdentity, ownersByDatabase, counts }) {
  const database = new DatabaseCtor(sharedPath, { readonly: true, fileMustExist: true });
  try {
    const sharedApps = readSourceTable(database, 'shared_applets');
    for (const row of sharedApps) {
      const ownerId = opaqueIdentity(row.owner_identity);
      const sourcePath = resolve(row.owner_database);
      const owner = ownersByDatabase.get(sourcePath);
      if (!owner || owner.ownerId !== ownerId || ownersByIdentity.get(row.owner_identity) !== ownerId) {
        throw new Error(`Unmapped or inconsistent collaboration owner/source database for app ${row.applet_id}.`);
      }
      const schema = owner.schema;
      const appExists = await client.query(`select 1 from ${safeSchemaIdentifier(schema)}."applets" where id=$1`, [row.applet_id]);
      if (!appExists.rows.length) throw new Error(`Shared app ${row.applet_id} is missing from its owner's Postgres schema.`);
      await client.query(targetInsert('workspace_shared_applets',['owner_id','applet_id','created_at']),[ownerId,row.applet_id,row.created_at]);
    }
    addCount(counts, sharedPath, 'shared_applets', sharedApps.length);

    const members = readSourceTable(database, 'applet_members');
    for (const row of members) {
      const ownerId = opaqueIdentity(row.owner_identity), memberId = opaqueIdentity(row.member_identity);
      if (!ownersByIdentity.has(row.owner_identity)) throw new Error(`Unmapped collaboration owner for app ${row.applet_id}.`);
      await client.query(targetInsert('workspace_applet_members',['owner_id','applet_id','member_id','member_name','member_email','role','joined_at']),[ownerId,row.applet_id,memberId,row.member_name,row.member_email,row.role,row.joined_at]);
    }
    addCount(counts, sharedPath, 'applet_members', members.length);

    const scopes = readSourceTable(database, 'applet_resource_scopes');
    for (const row of scopes) {
      const ownerId = opaqueIdentity(row.owner_identity);
      if (!ownersByIdentity.has(row.owner_identity)) throw new Error(`Unmapped collaboration owner for app ${row.applet_id}.`);
      await client.query(targetInsert('workspace_applet_resource_scopes',['owner_id','applet_id','tenant_id','workspace_id']),[ownerId,row.applet_id,row.tenant_id,row.workspace_id]);
    }
    addCount(counts, sharedPath, 'applet_resource_scopes', scopes.length);

    const invites = readSourceTable(database, 'applet_invites');
    for (const row of invites) {
      const ownerId = opaqueIdentity(row.owner_identity);
      if (!ownersByIdentity.has(row.owner_identity)) throw new Error(`Unmapped invite owner for app ${row.applet_id}.`);
      await client.query(targetInsert('workspace_applet_invites',['invite_id','token_hash','owner_id','applet_id','email','role','expires_at','accepted_by','created_at']),[row.invite_id,row.token_hash,ownerId,row.applet_id,row.email,row.role,row.expires_at,row.accepted_by ? opaqueIdentity(row.accepted_by) : null,row.created_at]);
    }
    addCount(counts, sharedPath, 'applet_invites', invites.length);

    const messages = readSourceTable(database, 'shared_applet_messages');
    for (const row of messages) {
      const ownerId = opaqueIdentity(row.owner_identity), authorId = opaqueIdentity(row.author_identity);
      if (!ownersByIdentity.has(row.owner_identity)) throw new Error(`Unmapped chat owner for app ${row.applet_id}.`);
      await client.query(targetInsert('workspace_shared_applet_messages',['sequence','owner_id','applet_id','message_id','author_id','author_name','content','created_at']),[row.sequence,ownerId,row.applet_id,row.message_id,authorId,row.author_name,row.content,row.created_at]);
    }
    addCount(counts, sharedPath, 'shared_applet_messages', messages.length);
  } finally { database.close(); }

  await verifyCollaborationImport(client,counts,sharedPath);
  await client.query("select setval(pg_get_serial_sequence('public.workspace_shared_applet_messages', 'sequence'), coalesce(max(sequence),1), count(*)>0) from public.workspace_shared_applet_messages");
}

export async function createOwnerMappings({ dbPath, manifestOwners, existsFn = exists, readdirFn = readdir }) {
  if (!Array.isArray(manifestOwners) || manifestOwners.length === 0) throw new Error('The owner manifest must contain a non-empty owners array.');
  const ownersByDatabase = new Map(), ownersByIdentity = new Map();
  for (const entry of manifestOwners) {
    if (typeof entry.database !== 'string' || typeof entry.issuer !== 'string' || typeof entry.subject !== 'string' || !entry.issuer || !entry.subject) throw new Error('Each owner requires database, issuer, and subject strings.');
    const sourcePath = resolve(dirnameOf(dbPath), entry.database);
    const identity = `${entry.issuer}\u0000${entry.subject}`;
    const ownerId = ownerIdForIdentity(entry.issuer, entry.subject);
    if (ownersByDatabase.has(sourcePath) || ownersByIdentity.has(identity)) throw new Error('The owner manifest contains duplicate database or identity mappings.');
    const perUserMatch = sourcePath.match(/\.users[/\\]([a-f0-9]{64})\.sqlite$/);
    if (perUserMatch && perUserMatch[1] !== ownerId) throw new Error(`Owner identity does not match hashed SQLite filename ${basename(sourcePath)}.`);
    ownersByDatabase.set(sourcePath, { sourcePath, ownerId, identity, schema: null });
    ownersByIdentity.set(identity, ownerId);
  }

  const baseExists = await existsFn(dbPath);
  if (baseExists && !ownersByDatabase.has(dbPath)) throw new Error(`No verified owner mapping for base database ${dbPath}.`);
  if (!baseExists && ownersByDatabase.has(dbPath)) throw new Error(`Manifest maps a base database that does not exist: ${dbPath}.`);
  const userDirectory = `${dbPath}.users`;
  if (await existsFn(userDirectory)) {
    for (const file of await readdirFn(userDirectory)) {
      if (!/^[a-f0-9]{64}\.sqlite$/.test(file)) continue;
      const sourcePath = resolve(userDirectory, file);
      if (!ownersByDatabase.has(sourcePath)) throw new Error(`No verified owner mapping for ${sourcePath}.`);
    }
  }
  for (const sourcePath of ownersByDatabase.keys()) if (!(await existsFn(sourcePath))) throw new Error(`Mapped SQLite source does not exist: ${sourcePath}.`);
  return { ownersByDatabase, ownersByIdentity };
}

export async function importWorkspacePostgres({ dbPath, manifestOwners, client, DatabaseCtor = Database, hostStopped = false, existsFn = exists, readdirFn = readdir }) {
  if (!hostStopped) throw new Error('Stop the workspace host and set FLUID_WORKSPACE_IMPORT_HOST_STOPPED=1 before import.');
  if (!client || typeof client.query !== 'function') throw new Error('A connected PostgreSQL client is required.');
  const { ownersByDatabase, ownersByIdentity } = await createOwnerMappings({ dbPath, manifestOwners, existsFn, readdirFn });
  const sharedPath = `${dbPath}.shared.sqlite`;
  const counts = {}, importedSources = [], skippedSources = [], sourceHashes = new Map();
  let transactionOpen = false;
  try {
    await client.query('begin');
    transactionOpen = true;
    for (const owner of ownersByDatabase.values()) {
      const init = await client.query('select public.workspace_initialize_owner($1) as schema_name', [owner.ownerId]);
      owner.schema = init.rows[0]?.schema_name;
      safeSchemaIdentifier(owner.schema);
      const sha256 = await sha256SqliteSource(owner.sourcePath);
      sourceHashes.set(owner.sourcePath, sha256);
      const prior = await ledgerEntry(client, owner.sourcePath);
      if (prior && prior.sha256 !== sha256) throw new Error(`Source changed after import: ${owner.sourcePath}. Reconcile it before retrying.`);
      if (prior) {
        Object.assign(counts, prior.row_counts || {});
        await verifyOwnerImport(client, owner, counts);
        skippedSources.push(owner.sourcePath);
        continue;
      }

      await importOwnerDatabase({ client, DatabaseCtor, owner, counts });

      const rowCounts = rowCountSubset(counts, `${owner.sourcePath}:`);
      await client.query('insert into public.workspace_import_ledger(source_path,owner_id,sha256,row_counts) values($1,$2,$3,$4::jsonb)', [owner.sourcePath,owner.ownerId,sha256,JSON.stringify(rowCounts)]);
      importedSources.push(owner.sourcePath);
    }

    if (await existsFn(sharedPath)) {
      const sharedSha = await sha256SqliteSource(sharedPath);
      sourceHashes.set(sharedPath, sharedSha);
      const prior = await ledgerEntry(client, sharedPath);
      if (prior && prior.sha256 !== sharedSha) throw new Error(`Collaboration source changed after import: ${sharedPath}. Reconcile it before retrying.`);
      if (prior) {
        Object.assign(counts, prior.row_counts || {});
        await verifyCollaborationImport(client,counts,sharedPath);
        skippedSources.push(sharedPath);
      }
      else {
        await assertCollaborationTargetEmpty(client);
        await importCollaboration({ client,DatabaseCtor,sharedPath,ownersByIdentity,ownersByDatabase,counts });
        const rowCounts = rowCountSubset(counts, `${sharedPath}:`);
        await client.query('insert into public.workspace_import_ledger(source_path,owner_id,sha256,row_counts) values($1,$2,$3,$4::jsonb)', [sharedPath,COLLABORATION_LEDGER_OWNER,sharedSha,JSON.stringify(rowCounts)]);
        importedSources.push(sharedPath);
      }
    }

    for (const [sourcePath, expectedHash] of sourceHashes) {
      if (await sha256SqliteSource(sourcePath) !== expectedHash) throw new Error(`SQLite source changed during import: ${sourcePath}. No target changes were committed.`);
    }
    await client.query('commit');
    transactionOpen = false;
    return { importedSources, skippedSources, rowCounts: counts };
  } catch (error) {
    if (transactionOpen) await client.query('rollback').catch(() => {});
    throw error;
  }
}

async function main() {
  const dbPath = resolve(process.env.FLUID_WORKSPACE_DB || DEFAULT_DB_PATH);
  const manifestPath = process.env.FLUID_WORKSPACE_OWNER_MANIFEST;
  const connectionString = process.env.FLUID_WORKSPACE_DATABASE_URL;
  if (!manifestPath || !connectionString) throw new Error('Set FLUID_WORKSPACE_OWNER_MANIFEST and FLUID_WORKSPACE_DATABASE_URL.');
  const manifest = JSON.parse(await readFile(resolve(manifestPath), 'utf8'));
  const client = new Client({ connectionString, application_name: 'space-mango-workspace-import' });
  await client.connect();
  try {
    const result = await importWorkspacePostgres({ dbPath,manifestOwners:manifest.owners,client,hostStopped:process.env.FLUID_WORKSPACE_IMPORT_HOST_STOPPED === '1' });
    console.log(JSON.stringify(result, null, 2));
  } finally { await client.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
