import { spawn } from 'node:child_process';
import { mkdtemp, chmod, writeFile, appendFile, open, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

const { Client } = pg;
export const RESOURCE_NAMESPACE = 'flow_24ef4fbb8c05dcf1';
const RESOURCE_SCHEMAS = [RESOURCE_NAMESPACE, `${RESOURCE_NAMESPACE}_agent`];

function quoteIdentifier(value) {
  if (typeof value !== 'string' || !/^[a-z_][a-z0-9_]*$/.test(value)) throw new Error('Unexpected PostgreSQL identifier in resource schema.');
  return `"${value}"`;
}

function quoteLiteral(value) { return `'${String(value).replaceAll("'", "''")}'`; }

function serviceValue(value) {
  if (/[\r\n\0]/.test(String(value))) throw new Error('PostgreSQL connection settings contain invalid control characters.');
  return `'${String(value).replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
}

export function parsePostgresUrl(raw, label) {
  let parsed;
  try { parsed = new URL(raw); }
  catch { throw new Error(`${label} must be a PostgreSQL URL.`); }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname || !parsed.pathname || parsed.pathname === '/') {
    throw new Error(`${label} must be a PostgreSQL URL with host and database.`);
  }
  const query = parsed.searchParams;
  if (query.get('pgbouncer')?.toLowerCase() === 'true' || parsed.port === '6543') {
    throw new Error(`${label} must use a direct or session-pooled PostgreSQL connection, not transaction pooling.`);
  }
  const fields = {
    host: query.get('host') || parsed.hostname,
    port: parsed.port || '5432',
    dbname: decodeURIComponent(parsed.pathname.slice(1)),
    user: decodeURIComponent(parsed.username),
  };
  const password = decodeURIComponent(parsed.password);
  if (password) fields.password = password;
  for (const key of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'connect_timeout', 'application_name']) {
    const value = query.get(key);
    if (value) fields[key] = value;
  }
  return fields;
}

export function serviceFileContent(source, target) {
  const render = fields => Object.entries(fields).map(([key, value]) => `${key}=${serviceValue(value)}`).join('\n');
  return `[resource_migration_source]\n${render(source)}\n\n[resource_migration_target]\n${render(target)}\n`;
}

async function schemaExists(client, schemas) {
  const result = await client.query('select nspname from pg_namespace where nspname = any($1::text[]) order by nspname', [schemas]);
  return result.rows.map(row => row.nspname);
}

async function inventorySchema(client, schema) {
  const relationRows = (await client.query(
    "select c.relname as name, c.relkind as kind from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname=$1 order by c.relkind,c.relname",
    [schema],
  )).rows;
  if (relationRows.some(row => !['r','p','S','i','I'].includes(row.kind))) throw new Error(`Source resource schema ${schema} contains an unsupported database object.`);
  const tables = relationRows.filter(row => row.kind === 'r' || row.kind === 'p').map(row => row.name);
  const sequences = relationRows.filter(row => row.kind === 'S').map(row => row.name);
  for (const name of [...tables, ...sequences]) quoteIdentifier(name);
  const counts = {};
  for (const table of tables) {
    const result = await client.query(`select count(*)::text as count from ${quoteIdentifier(schema)}.${quoteIdentifier(table)}`);
    counts[table] = result.rows[0].count;
  }
  const sequenceStates = {};
  for (const sequence of sequences) {
    const result = await client.query(`select last_value::text as last_value, is_called from ${quoteIdentifier(schema)}.${quoteIdentifier(sequence)}`);
    sequenceStates[sequence] = { lastValue: result.rows[0].last_value, isCalled: result.rows[0].is_called };
  }
  const constraints = (await client.query(
    'select coalesce(rc.relname,\'\') as table_name, co.conname as name, co.contype as type, co.convalidated as validated, co.condeferrable as deferrable, co.condeferred as deferred from pg_constraint co left join pg_class rc on rc.oid=co.conrelid where co.connamespace=(select oid from pg_namespace where nspname=$1) order by table_name,co.conname',
    [schema],
  )).rows;
  const indexes = (await client.query(
    'select ci.relname as name, ix.indisvalid as valid, ix.indisready as ready from pg_index ix join pg_class ci on ci.oid=ix.indexrelid join pg_namespace n on n.oid=ci.relnamespace where n.nspname=$1 order by ci.relname',
    [schema],
  )).rows;
  if (!tables.length) throw new Error(`Source resource schema ${schema} has no tables.`);
  if (constraints.some(row => !row.validated) || indexes.some(row => !row.valid || !row.ready)) {
    throw new Error(`Source resource schema ${schema} contains an invalid constraint or index.`);
  }
  return { schema, tables, counts, sequences, sequenceStates, constraints, indexes };
}

export function buildResourceVerificationSql(inventories) {
  const blocks = [];
  for (const inventory of inventories) {
    const { schema } = inventory;
    const qSchema = quoteLiteral(schema);
    const qSchemaId = quoteIdentifier(schema);
    const expectedTables = quoteLiteral(JSON.stringify(inventory.tables));
    const expectedSequences = quoteLiteral(JSON.stringify(inventory.sequences));
    const expectedConstraints = quoteLiteral(JSON.stringify(inventory.constraints.map(({ table_name, name, type, validated, deferrable, deferred }) => [table_name, name, type, validated, deferrable, deferred])));
    const expectedIndexes = quoteLiteral(JSON.stringify(inventory.indexes.map(({ name, valid, ready }) => [name, valid, ready])));
    blocks.push(`
  actual := (select coalesce(jsonb_agg(c.relname order by c.relname),'[]'::jsonb) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname=${qSchema} and c.relkind in ('r','p'));
  if actual is distinct from ${expectedTables}::jsonb then raise exception 'resource table inventory mismatch'; end if;
  actual := (select coalesce(jsonb_agg(c.relname order by c.relname),'[]'::jsonb) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname=${qSchema} and c.relkind='S');
  if actual is distinct from ${expectedSequences}::jsonb then raise exception 'resource sequence inventory mismatch'; end if;
  actual := (select coalesce(jsonb_agg(jsonb_build_array(coalesce(rc.relname,''),co.conname,co.contype,co.convalidated,co.condeferrable,co.condeferred) order by coalesce(rc.relname,''),co.conname),'[]'::jsonb) from pg_constraint co left join pg_class rc on rc.oid=co.conrelid where co.connamespace=(select oid from pg_namespace where nspname=${qSchema}));
  if actual is distinct from ${expectedConstraints}::jsonb or exists(select 1 from pg_constraint where connamespace=(select oid from pg_namespace where nspname=${qSchema}) and not convalidated) then raise exception 'resource constraint verification failed'; end if;
  actual := (select coalesce(jsonb_agg(jsonb_build_array(ci.relname,ix.indisvalid,ix.indisready) order by ci.relname),'[]'::jsonb) from pg_index ix join pg_class ci on ci.oid=ix.indexrelid join pg_namespace n on n.oid=ci.relnamespace where n.nspname=${qSchema});
  if actual is distinct from ${expectedIndexes}::jsonb or exists(select 1 from pg_index ix join pg_class ci on ci.oid=ix.indexrelid join pg_namespace n on n.oid=ci.relnamespace where n.nspname=${qSchema} and (not ix.indisvalid or not ix.indisready)) then raise exception 'resource index verification failed'; end if;
${inventory.tables.map(table => `  if (select count(*)::text from ${qSchemaId}.${quoteIdentifier(table)}) <> ${quoteLiteral(inventory.counts[table])} then raise exception 'resource row count mismatch'; end if;`).join('\n')}
${inventory.sequences.map(sequence => `  execute 'select last_value::text,is_called from ${qSchemaId}.${quoteIdentifier(sequence)}' into seq_last,seq_called; if seq_last <> ${quoteLiteral(inventory.sequenceStates[sequence].lastValue)} or seq_called is distinct from ${inventory.sequenceStates[sequence].isCalled} then raise exception 'resource sequence state mismatch'; end if;`).join('\n')}
`);
  }
  return `DO $resource_migration_verify$\nDECLARE actual jsonb; seq_last text; seq_called boolean;\nBEGIN${blocks.join('')}END\n$resource_migration_verify$;\n`;
}

function waitForChild(child, stage) {
  return new Promise((resolve, reject) => {
    child.once('error', () => reject(new Error('Resource schema migration command could not start.')));
    child.once('close', code => {
      if (code === 0) resolve();
      else if (stage === 'restore') reject(new Error('Resource schema restore failed; the target transaction was rolled back.'));
      else reject(new Error('Resource schema dump failed; the target was not modified.'));
    });
  });
}

async function runDumpAndRestore({ pgDumpBin, psqlBin, serviceFile, tempDirectory, verifySql, spawnFn = spawn }) {
  const sharedEnv = { ...process.env, PGSERVICEFILE: serviceFile };
  for (const key of ['PGPASSWORD','PGPASSFILE','PGSERVICE']) delete sharedEnv[key];
  const dumpFile = join(tempDirectory, 'resource-schemas.sql');
  const handle = await open(dumpFile, 'wx', 0o600);
  await handle.close();
  await chmod(dumpFile, 0o600);
  const dumpStat = await stat(dumpFile);
  if ((dumpStat.mode & 0o777) !== 0o600) throw new Error('Could not protect the temporary resource dump.');
  const dump = spawnFn(pgDumpBin, [
    '--format=plain', '--no-owner', '--no-acl',
    `--schema=${RESOURCE_NAMESPACE}`, `--schema=${RESOURCE_NAMESPACE}_agent`,
    `--file=${dumpFile}`,
    '--dbname=service=resource_migration_source',
  ], { env: sharedEnv, stdio: 'ignore' });
  await waitForChild(dump, 'dump');
  await appendFile(dumpFile, `\n${verifySql}\n`, { encoding: 'utf8' });
  const restore = spawnFn(psqlBin, [
    '--no-psqlrc', '--quiet', '--single-transaction', '--set=ON_ERROR_STOP=1',
    `--file=${dumpFile}`,
    '--dbname=service=resource_migration_target',
  ], { env: sharedEnv, stdio: 'ignore' });
  await waitForChild(restore, 'restore');
}

export async function migrateResourceSchemas({
  env = process.env,
  args = process.argv.slice(2),
  ClientCtor = Client,
  spawnFn = spawn,
  tempRoot = tmpdir(),
  inspect = inventorySchema,
  runRestore = runDumpAndRestore,
  log = console.log,
} = {}) {
  if (!args.includes('--writers-stopped')) throw new Error('Refusing migration until --writers-stopped explicitly confirms the host is stopped.');
  if (env.FLUID_RESOURCE_NAMESPACE !== RESOURCE_NAMESPACE) throw new Error(`Set FLUID_RESOURCE_NAMESPACE to the source namespace ${RESOURCE_NAMESPACE} to prevent data drift.`);
  if (!env.FLUID_RESOURCE_MIGRATION_SOURCE_URL || !env.FLUID_RESOURCE_MIGRATION_TARGET_URL) throw new Error('Set FLUID_RESOURCE_MIGRATION_SOURCE_URL and FLUID_RESOURCE_MIGRATION_TARGET_URL.');
  const sourceConfig = parsePostgresUrl(env.FLUID_RESOURCE_MIGRATION_SOURCE_URL, 'Source URL');
  const targetConfig = parsePostgresUrl(env.FLUID_RESOURCE_MIGRATION_TARGET_URL, 'Target URL');
  const dir = await mkdtemp(join(tempRoot, 'resource-pg-migration-'));
  await chmod(dir, 0o700);
  const serviceFile = join(dir, 'pg_service.conf');
  const sourceClient = new ClientCtor({ connectionString: env.FLUID_RESOURCE_MIGRATION_SOURCE_URL });
  const targetClient = new ClientCtor({ connectionString: env.FLUID_RESOURCE_MIGRATION_TARGET_URL });
  let connectedSource = false, connectedTarget = false;
  try {
    await writeFile(serviceFile, serviceFileContent(sourceConfig, targetConfig), { mode: 0o600, flag: 'wx' });
    await chmod(serviceFile, 0o600);
    const serviceStat = await stat(serviceFile);
    if ((serviceStat.mode & 0o777) !== 0o600) throw new Error('Could not protect the temporary PostgreSQL service file.');
    await sourceClient.connect(); connectedSource = true;
    await targetClient.connect(); connectedTarget = true;
    const sourceFound = await schemaExists(sourceClient, RESOURCE_SCHEMAS);
    if (sourceFound.length !== RESOURCE_SCHEMAS.length) throw new Error('The configured source database does not contain both expected resource schemas.');
    const occupied = await schemaExists(targetClient, RESOURCE_SCHEMAS);
    if (occupied.length) throw new Error('Target resource schema already exists; refusing merge or overwrite.');
    const inventories = [];
    for (const schema of RESOURCE_SCHEMAS) inventories.push(await inspect(sourceClient, schema));
    const verifySql = buildResourceVerificationSql(inventories);
    await runRestore({
      pgDumpBin: env.PG_DUMP_BIN || 'pg_dump',
      psqlBin: env.PSQL_BIN || 'psql',
      serviceFile,
      tempDirectory: dir,
      verifySql,
      spawnFn,
    });
    // Re-read committed state as a second confirmation after the in-transaction checks.
    for (const expected of inventories) {
      const actual = await inspect(targetClient, expected.schema);
      if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Post-restore resource schema verification mismatch.');
    }
    const tableCount = inventories.reduce((sum, item) => sum + item.tables.length, 0);
    const rowCount = inventories.flatMap(item => Object.values(item.counts)).reduce((sum, count) => sum + BigInt(count), 0n);
    log(`Resource migration verified: schemas=${RESOURCE_SCHEMAS.length}, tables=${tableCount}, rows=${rowCount}.`);
    return { schemas: RESOURCE_SCHEMAS.length, tables: tableCount, rows: rowCount.toString() };
  } catch (error) {
    // Do not forward driver/CLI errors: they can contain hostnames or connection details.
    const safeMessage = error?.message?.startsWith('Refusing') || error?.message?.startsWith('Set ') || error?.message?.startsWith('The configured') || error?.message?.startsWith('Target resource') || error?.message?.startsWith('Source resource') || error?.message?.startsWith('Resource schema') || error?.message?.startsWith('Could not protect') || error?.message?.startsWith('Post-restore')
      ? error.message
      : 'Resource schema migration failed; details were suppressed to protect connection information.';
    throw new Error(safeMessage);
  } finally {
    if (connectedSource) await sourceClient.end().catch(() => {});
    if (connectedTarget) await targetClient.end().catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  migrateResourceSchemas().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
