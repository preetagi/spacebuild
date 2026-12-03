import 'dotenv/config';
import { createAssistantService } from './resources/service.js';
import { postgresConnectionConfig } from './resources/postgres.js';
import { executeReportQuery, reportFields } from './report-query.js';
import { createServer } from 'node:http';
import { createV3SpaceStore } from './modules/v3/store.js';
import { createV3PostgresStore } from './modules/v3/postgres-store.js';
import { createV3Router } from './modules/v3/router.js';
import { enforceAiEndpointGate, resolveAiEphemeralStore } from './modules/v3/rate-limit.js';
import { resolveOpenAiCompatKey, resolvePrimaryLlmProvider } from './modules/nebula-core/contracts.js';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { access, chmod, mkdir, readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { validateAppletState, proposalToState, validateRecordInput, CONNECTOR_OPERATIONS, CONNECTOR_OPERATION_ENTITIES } from './domain.js';
import { LayoutParser, compactFlowGraphSnapshot, isAppThemePreset, isValidImageDataUrl, validateAgentFlowDecision, validateFlowGraphSnapshot } from 'zero-dom-virtual-layout';
import { proposeFlow } from './agent.js';
import { APP_BUILD_MAX_REPAIR_ROUNDS, createAppBuilder } from './resources/app-builder.js';
import { createPostgresAppBuildStore } from './resources/postgres-app-build-store.js';
import { workspaceOwnerId, workspaceSchemaName } from './resources/workspace-owner.js';
import { verifySecondaryInstruction } from './resources/instruction-handover.js';
import { contextScopeForPrincipal, createContextGateway } from './resources/context-gateway.js';
import { createProjectPrincipleCurator, isSensitivePrincipleInput } from './resources/project-principle-curator.js';
import { GOOGLE_CONNECTOR_SCOPES, GoogleWorkspaceConnector, googleCalendarEventId } from './google.js';
import { SingleOrganizationOidc } from './oidc.js';
import { FirebaseWorkspaceAuth } from './firebase-auth.js';
import { closeCloudSqlPool, getCloudSqlPool, isCloudSqlConfigured } from '../../dist/db/index.js';
import { createPostgresCollaborationStore } from './resources/postgres-collaboration-store.js';
import { runAiTask } from './resources/ai-task-runtime.js';
import { isAppIconId } from './resources/app-icon-catalog.js';
import { connectorActorKey, createActorScopedConnectorPool } from './connectors/registry.js';
import { createGoogleOAuthStore } from './connectors/google-oauth-store.js';
import { GoogleDriveConnector, Microsoft365Connector } from './connectors/enterprise-adapters.js';
import { DevelopmentProductivityConnector } from './connectors/dev-productivity-adapters.js';
import { AirtableConnector, HubSpotConnector, JiraConnector, ZoomConnector } from './connectors/business-adapters.js';
import { LinearConnector, NotionConnector, SlackConnector } from './connectors/productivity-adapters.js';
import { createNebulaHost } from './agents/nebula-host.js';
import { nebulaActorKey } from './agents/nebula-agent.js';

const appRoot = fileURLToPath(new URL('.', import.meta.url));
const { Pool } = pg;
try {
  process.loadEnvFile(resolve(appRoot, '.env.local'));
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}
const projectRoot = resolve(appRoot, '../..');
const dataRoot = resolve(appRoot, 'data');
const databasePath = process.env.FLUID_WORKSPACE_DB || resolve(dataRoot, 'fluid-workspace.sqlite');
let activeDatabasePath = databasePath;
const workspaceContext = new AsyncLocalStorage();
const host = process.env.HOST || process.env.FLUID_HOST || '0.0.0.0';
const port = Number(process.env.PORT || 3000);
const ephemeralByPrincipal = new Map();
const savedFlowSearchCache = new Map();
const activeProviderWrites = new Set();
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const MAX_GRAPH_SNAPSHOT_BYTES = 16 * 1024 * 1024;
const MAX_GRAPH_REQUEST_BYTES = MAX_GRAPH_SNAPSHOT_BYTES + MAX_BODY_BYTES;
const MAX_REQUEST_JSON_DEPTH = 80;
const MAX_REQUEST_JSON_NODES = 250_000;
const MAX_GRAPH_JSON_NODES = 1_000_000;
const MAX_DATA_MIGRATION_BYTES = 16 * 1024 * 1024;
const MAX_DATA_MIGRATION_RECORDS = 25_000;
const MAX_APPLET_MESSAGES = 500;
const MAX_APPLET_MESSAGE_CHARS = 4_000;
const APPLET_MESSAGE_ID = /^msg_[A-Za-z0-9_-]{8,64}$/;
const DEFAULT_GRAPH_HISTORY_RETENTION_DAYS = 90;
const ACTION_CONTRACT_VERSION = 1;
const ACTION_RECEIPT_STATES = new Set(['started', 'completed', 'failed', 'unknown']);
const GOOGLE_OPERATIONS = new Set(['google_calendar.list', 'google_calendar.create', 'google_tasks.list', 'google_tasks.get', 'google_tasks.complete']);
const PROVIDER_BY_OPERATION = new Map([...CONNECTOR_OPERATIONS].map((operation) => [operation, operation.startsWith('microsoft365.') ? 'microsoft-365' : operation.startsWith('google_drive.') ? 'google-drive' : operation.split('.')[0]]));
const PROVIDER_RESULT_KEYS = Object.freeze({
  'slack.conversations.list': null, 'notion.search': null, 'github.repositories.list': 'repositories',
  'microsoft365.calendar.list': 'events', 'google_drive.files.list': 'files', 'dropbox.files.list': 'entries',
  'linear.issues.list': null, 'trello.boards.list': 'boards', 'jira.issues.search': 'issues',
  'airtable.bases.list': 'bases', 'hubspot.contacts.list': 'contacts', 'zoom.meetings.list': 'meetings',
});
const CONNECTOR_ACTION_INPUTS = Object.freeze({
  'slack.conversations.list': ['limit', 'cursor'], 'notion.search': ['query', 'pageSize'],
  'microsoft365.calendar.list': ['pageSize'], 'google_drive.files.list': ['pageSize', 'pageToken'],
  'dropbox.files.list': ['path'], 'linear.issues.list': ['limit'], 'jira.issues.search': ['siteId', 'jql', 'limit'],
  'hubspot.contacts.list': ['limit', 'after'],
});
const GOOGLE_WRITE_OPERATIONS = new Set(['google_calendar.create', 'google_tasks.complete']);
const MUTATING_OPERATIONS = new Set(['create', 'update', 'archive', ...GOOGLE_WRITE_OPERATIONS]);
const MEMORY_KINDS = new Set(['goal', 'preference', 'context']);
const MEMORY_ID = /^mem_[a-zA-Z0-9]{8,32}$/;
const TASK_ID = /^task_[a-zA-Z0-9]{8,32}$/;
export function isImmutableViteAsset(pathname) {
  const assetPath = String(pathname || '');
  return assetPath.startsWith('/assets/') &&
    /-[A-Za-z0-9_-]{8,}\.(?:js|css|woff2?|webp|png|svg)$/i.test(assetPath);
}

function boundedMapSet(map, key, value, max = 2048) {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json'
};

const sqlText = (value) => `'${String(value).replaceAll("'", "''")}'`;
const sqlInt = (value) => Number(value) ? 1 : 0;
const now = () => new Date().toISOString();

function requestPrincipal() { return workspaceContext.getStore()?.principal || null; }
function currentDatabasePath() { return workspaceContext.getStore()?.databasePath || activeDatabasePath; }
function currentGoogleConnector() {
  const connector = workspaceContext.getStore()?.googleConnector;
  if (!connector) throw new Error('Google connector access must be scoped to a workspace request.');
  return connector;
}
function currentConnector(connectorId) {
  const context = workspaceContext.getStore();
  if (!context?.connectorPool || !context.connectorPrincipal) {
    if (connectorId === 'google') return currentGoogleConnector();
    throw Object.assign(new Error('Connector access must be scoped to a signed-in workspace request.'), { status: 401, code: 'AUTH_REQUIRED' });
  }
  return context.connectorPool.adapter(context.connectorPrincipal, connectorId);
}
function currentProviderCapabilities() {
  const context = workspaceContext.getStore();
  if (!context?.connectorPool || !context.connectorPrincipal) return currentGoogleConnector().status().capabilities;
  return context.connectorPool.list(context.connectorPrincipal).flatMap((item) => item.capabilities).sort();
}
function principalIdentityKey(principal) { return principal ? `${principal.issuer}\u0000${principal.subject}` : '__loopback__'; }
function messageAuthorId(principal) { return principal ? createHash('sha256').update(principalIdentityKey(principal)).digest('hex') : 'local'; }

function principalDatabasePath(basePath, principal) {
  if (!principal) return basePath;
  const key = createHash('sha256').update(`${principal.issuer}\u0000${principal.subject}`).digest('hex');
  return resolve(`${basePath}.users`, `${key}.sqlite`);
}

function parseCookies(request) {
  const result = new Map();
  for (const part of String(request.headers.cookie || '').split(';')) {
    const separator = part.indexOf('=');
    if (separator < 1) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!result.has(name)) result.set(name, value);
  }
  return result;
}

function constantCookieEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && timingSafeEqual(a, b);
}

function sessionCookie(name, value, { secure, maxAge } = {}) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

function oauthCookieName(providerId) {
  if (typeof providerId !== 'string' || !/^[a-z0-9-]{1,64}$/.test(providerId)) throw new TypeError('Invalid connector ID.');
  return `fluid_oauth_${providerId.replaceAll('-', '_')}_state`;
}

function legacySqliteRuntime() {
  const runtime = workspaceContext.getStore()?.legacySqliteRuntime;
  if (!runtime) throw new Error('Workspace PostgreSQL is required; archived SQLite compatibility is not enabled.');
  return runtime;
}

function workspaceSchemaForDatabasePath(dbPath) {
  const explicit = /^ws_[a-f0-9]{48}$/.exec(String(dbPath));
  if (explicit) return explicit[0];
  const userFile = String(dbPath).match(/\.users[/\\]([a-f0-9]{64})\.sqlite$/);
  return workspaceSchemaName(userFile?.[1] || workspaceOwnerId(null));
}

export async function verifyWorkspacePostgres(pool) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('A PostgreSQL pool is required for workspace schema preflight.');
  const publicTables = [
    'workspace_app_build_runs', 'workspace_shared_applets', 'workspace_applet_members',
    'workspace_applet_resource_scopes', 'workspace_applet_invites',
    'workspace_shared_applet_messages', 'workspace_import_ledger', 'workspace_schema_versions',
  ];
  // Keep the real SELECT/grant checks, but send them in one wire round trip.
  // A pool with max=1 otherwise serializes every startup probe across the network.
  await pool.query([
    ...publicTables.map(table => `select 1 from public.${table} limit 0`),
    'select lease_owner,lease_expires_at from public.workspace_app_build_runs limit 0',
  ].join(';\n'));
  const ownerId = workspaceOwnerId(null);
  const expected = workspaceSchemaName(ownerId);
  await initializePostgresOwner(pool, ownerId);
  const tenantTables = [
    'workspace_owner_metadata', 'workspace_schema_migrations', 'applets', 'records',
    'record_data_migrations', 'action_receipts', 'applet_messages', 'user_memories', 'task_contexts',
  ];
  await pool.query(tenantTables.map(table => `select 1 from "${expected}"."${table}" limit 0`).join(';\n'));
  return { schema: expected, ownerId };
}

export async function initializePostgresOwner(pool, ownerId) {
  const schema = workspaceSchemaName(ownerId);
  // These are the versions applied by workspace_initialize_owner in the checked-in
  // workspace-state migration. Missing versions still go through that initializer.
  const { rows } = await pool.query('select count(*)::int as applied from public.workspace_schema_versions where owner_hash=$1 and version=any($2::int[])', [ownerId, [1, 2, 3, 4]]);
  if (Number(rows?.[0]?.applied) === 4) {
    const metadata = await pool.query(`select owner_hash from "${schema}".workspace_owner_metadata limit 1`);
    if (metadata.rows?.[0]?.owner_hash !== ownerId) throw new Error('Workspace schema hash collision');
    return schema;
  }
  const initialized = await pool.query('select public.workspace_initialize_owner($1) as schema_name', [ownerId]);
  if (initialized.rows?.[0]?.schema_name !== schema) throw new Error('Workspace owner schema initializer returned an unexpected schema.');
  return schema;
}

function splitSqlStatements(sql) {
  const statements = [];
  let start = 0;
  let quote = null;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < sql.length; index++) {
    const character = sql[index];
    const next = sql[index + 1];
    if (lineComment) { if (character === '\n') lineComment = false; continue; }
    if (blockComment) { if (character === '*' && next === '/') { blockComment = false; index++; } continue; }
    if (quote) {
      if (quote === ']' && character === ']') quote = null;
      else if (character === quote) {
        if (next === quote && quote !== ']') index++;
        else quote = null;
      }
      continue;
    }
    if (character === '-' && next === '-') { lineComment = true; index++; continue; }
    if (character === '/' && next === '*') { blockComment = true; index++; continue; }
    if (character === "'" || character === '"' || character === '`') { quote = character; continue; }
    if (character === '[') { quote = ']'; continue; }
    if (character === ';') {
      const statement = sql.slice(start, index).trim();
      if (statement) statements.push(statement);
      start = index + 1;
    }
  }
  const tail = sql.slice(start).trim();
  if (tail) statements.push(tail);
  return statements;
}

export function postgresSqliteStatement(source, lastChanges) {
  const statement = source.trim().replace(/;+$/, '');
  if (!statement || /^CREATE\s+TRIGGER\b/i.test(statement)) return { skip: true };
  const tableInfo = statement.match(/^PRAGMA\s+table_info\((\w+)\)$/i);
  if (tableInfo) return { sql: `SELECT column_name AS name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='${tableInfo[1]}' ORDER BY ordinal_position` };
  if (/^PRAGMA\b/i.test(statement)) return { skip: true };
  if (/^SELECT\s+changes\(\)\s+AS\s+changed$/i.test(statement)) return { changes: true, lastChanges };
  if (/^INSERT\s+INTO\s+applets\s*\(id\)\s+SELECT\s+NULL\s+WHERE\s+changes\(\)\s*=\s*0$/i.test(statement)) {
    return lastChanges === 0 ? { sql: 'INSERT INTO applets(id) SELECT NULL' } : { skip: true };
  }
  if (/\bchanges\(\)\s*=\s*1\b/i.test(statement) && lastChanges !== 1) return { skip: true };
  let translated = statement
    .replace(/\s+AND\s+changes\(\)\s*=\s*1/gi, '')
    .replace(/^BEGIN\s+IMMEDIATE\b/i, 'BEGIN')
    .replace(/^INSERT\s+OR\s+IGNORE\s+INTO\b/i, 'INSERT INTO')
    .replace(/\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b/gi, 'BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY')
    .replace(/json_extract\((\w+),\s*'\$\.([A-Za-z0-9_.]+)'\)/gi, (_, column, path) => {
      const fields = path.split('.');
      return fields.length === 1 ? `(${column}::jsonb ->> '${fields[0]}')` : `(${column}::jsonb #>> '{${fields.join(',')}}')`;
    })
    .replace(/json_array_length\((\w+),\s*'\$\.([A-Za-z0-9_.]+)'\)/gi, (_, column, path) => `jsonb_array_length(${column}::jsonb #> '{${path.split('.').join(',')}}')`)
    .replace(/length\(CAST\((\w+)\s+AS\s+BLOB\)\)/gi, (_, column) => `octet_length(convert_to(${column}, 'UTF8'))`);
  const replaceIntoRecords = /^INSERT\s+OR\s+REPLACE\s+INTO\s+records\s*\(([^)]+)\)([\s\S]*)$/i.exec(statement);
  if (replaceIntoRecords) {
    const columns = replaceIntoRecords[1].split(',').map(column => column.trim());
    translated = `INSERT INTO records (${columns.join(',')})${replaceIntoRecords[2]} ON CONFLICT (applet_id,entity,id) DO UPDATE SET ${columns.filter(column => !['applet_id','entity','id'].includes(column)).map(column => `${column}=EXCLUDED.${column}`).join(',')}`;
  }
  if (/^INSERT\s+INTO\b/i.test(translated) && /\bOR\s+IGNORE\b/i.test(statement) && !/\bON\s+CONFLICT\b/i.test(translated)) translated += ' ON CONFLICT DO NOTHING';
  return { sql: translated };
}

export async function postgresSqliteQuery(pool, sql, dbPath) {
  const client = await pool.connect();
  let rows = [], lastChanges = 0, transactionOpen = false;
  try {
    const schema = workspaceSchemaForDatabasePath(dbPath);
    const statements = splitSqlStatements(sql);
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query("select set_config('search_path', $1, true)", [`${schema}, public`]);
    for (const source of statements) {
      const translated = postgresSqliteStatement(source, lastChanges);
      if (translated.skip) continue;
      if (/^BEGIN\b/i.test(translated.sql || '')) continue;
      if (translated.changes) { rows = [{ changed: lastChanges }]; continue; }
      const result = await client.query(translated.sql);
      if (/^COMMIT\b/i.test(translated.sql)) transactionOpen = false;
      if (['INSERT','UPDATE','DELETE','MERGE'].includes(result.command)) lastChanges = result.rowCount || 0;
      if (result.rows?.length) rows = result.rows;
    }
    if (transactionOpen) {
      await client.query('COMMIT');
      transactionOpen = false;
    }
    return rows;
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function workspaceDatabasePool() { return workspaceContext.getStore()?.workspacePool || null; }

// Historical names remain for the PostgreSQL SQL-compatibility bridge and callers.
export async function sqliteQuery(sql, dbPath = currentDatabasePath()) {
  const pool = workspaceDatabasePool();
  if (pool) return postgresSqliteQuery(pool, sql, dbPath);
  return legacySqliteRuntime().query(sql, dbPath);
}

export async function sqliteWrite(sql, dbPath = currentDatabasePath()) {
  const pool = workspaceDatabasePool();
  if (pool) { await postgresSqliteQuery(pool, sql, dbPath); return; }
  await legacySqliteRuntime().write(sql, dbPath);
}

export async function initializeDatabase(dbPath = activeDatabasePath) {
  const pool = workspaceDatabasePool();
  if (process.env.NODE_ENV === 'production' && !process.env.FLUID_RESOURCE_DATABASE_URL && !pool) {
    throw new Error('Production database initialization requires FLUID_RESOURCE_DATABASE_URL or an initialized PostgreSQL pool.');
  }
  if (pool) {
    const userFile = String(dbPath).match(/\.users[/\\]([a-f0-9]{64})\.sqlite$/);
    const ownerId = userFile?.[1] || workspaceOwnerId(null);
    const schema = await initializePostgresOwner(pool, ownerId);
    await pool.query(`CREATE TABLE IF NOT EXISTS "${schema}".nebula_authorizations (
      id text primary key, kind text not null check(kind in ('read','bridge')), actor_id text not null,
      applet_id text, entity text, payload_json text not null default '{}',
      status text not null check(status in ('active','pending','confirmed','executing','consumed','revoked')),
      expires_at text not null, created_at text not null
    ); CREATE INDEX IF NOT EXISTS nebula_authorizations_actor_status ON "${schema}".nebula_authorizations(actor_id,kind,status,expires_at);
    CREATE TABLE IF NOT EXISTS "${schema}".nebula_bridge_receipts (
      proposal_id text not null, source_record_id text not null, target_applet_id text not null,
      target_record_id text not null, created_at text not null, primary key(proposal_id,source_record_id)
    ); CREATE INDEX IF NOT EXISTS nebula_bridge_receipts_target ON "${schema}".nebula_bridge_receipts(target_applet_id,created_at desc);`);
    return;
  }
  await legacySqliteRuntime().initialize(dbPath);
}

function parseJson(value, fallback) {
  try { return JSON.parse(value); } catch { return fallback; }
}

function appletFromRow(row) {
  if (!row) return null;
  const graph = parseJson(row.graph_json, null);
  return {
    id: row.id, name: row.name, summary: row.summary,
    document: parseJson(row.document_json, null),
    bindingsByRevision: parseJson(row.bindings_json, {}),
    entitiesByRevision: parseJson(row.entities_json, {}),
    themesByRevision: parseJson(row.themes_json, {}),
    suggestedPrompts: parseJson(row.suggested_prompts_json, []),
    appIcon: row.app_icon || 'dashboard',
    graphSnapshot: graphMetadataSnapshot(graph),
    createdAt: row.created_at, updatedAt: row.updated_at
  };
}

function graphMetadataSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.outputs)) return snapshot;
  return {
    ...snapshot,
    outputs: snapshot.outputs.map((output) => {
      if (!output || typeof output !== 'object' || Array.isArray(output)) return { id: null, kind: 'invalid' };
      return {
        id: typeof output.id === 'string' ? output.id : null,
        kind: typeof output.kind === 'string' ? output.kind : null,
        sourceActionId: typeof output.sourceActionId === 'string' ? output.sourceActionId : null,
        createdAt: typeof output.createdAt === 'string' ? output.createdAt : null,
        expiresAt: typeof output.expiresAt === 'string' ? output.expiresAt : null
      };
    })
  };
}

async function getApplet(id) {
  const local = appletFromRow((await sqliteQuery(`SELECT * FROM applets WHERE id=${sqlText(id)} LIMIT 1;`))[0]);
  if (local) return local;
  const context = workspaceContext.getStore();
  const shared = await context?.collaborationStore?.member(id, context.principal);
  if (!shared) return null;
  return workspaceContext.run({ ...context, databasePath: shared.owner_database, sharedRole: shared.role, sharedOwner: shared.owner_identity }, async () => appletFromRow((await sqliteQuery(`SELECT * FROM applets WHERE id=${sqlText(id)} LIMIT 1;`))[0]));
}

async function withNebulaAccessibleApplet(id, principal, callback) {
  const local = await getApplet(id);
  if (local) return callback({ ...local, collaborationRole: 'owner' });
  const context = workspaceContext.getStore();
  const member = await context?.collaborationStore?.member(id, principal);
  if (!member) return null;
  await initializeDatabase(member.owner_database);
  return workspaceContext.run({ ...context, databasePath: member.owner_database, sharedRole: member.role, sharedOwner: member.owner_identity }, async () => {
    const app = appletFromRow((await sqliteQuery(`SELECT * FROM applets WHERE id=${sqlText(id)} LIMIT 1;`))[0]);
    return app ? callback({ ...app, collaborationRole: member.role }) : null;
  });
}

function nebulaAppDescription(app) {
  const revisionId = app.document?.branches?.[app.document?.defaultBranch];
  return { ...app, updatedAt: app.updatedAt, entities: activeEntities(app, revisionId).map((entity) => entity.name), screenTitles: Object.values(activeRevision(app, revisionId)?.screens || {}).map((screen) => screen.title).filter(Boolean) };
}

async function listNebulaAccessibleApps(principal, query = '') {
  const local = await sqliteQuery('SELECT id,name,summary FROM applets ORDER BY updated_at DESC LIMIT 100;');
  const shared = await workspaceContext.getStore()?.collaborationStore?.listForPrincipal?.(principal) || [];
  const byId = new Map(local.map((row) => [row.id, 'owner']));
  for (const row of shared) if (!byId.has(row.applet_id)) byId.set(row.applet_id, row.role);
  const terms = catalogTerms(query);
  const results = [];
  for (const [id, role] of byId) {
    const app = await withNebulaAccessibleApplet(id, principal, (state) => nebulaAppDescription({ ...state, collaborationRole: role }));
    if (!app) continue;
    const haystack = catalogTerms(`${app.name} ${app.summary} ${app.entities.join(' ')} ${app.screenTitles.join(' ')}`);
    const score = terms.reduce((total, term) => total + (haystack.includes(term) ? 1 : 0), 0);
    if (!terms.length || score) results.push({ ...app, relevance: score });
  }
  return results.sort((left, right) => right.relevance - left.relevance).slice(0, 50).map(({ relevance, ...app }) => app);
}

function nebulaAuthorizationId(prefix) { return `${prefix}_${randomBytes(24).toString('base64url')}`; }

async function createNebulaHostForWorkspace({ env, fetchImpl, connectorPool, principal }) {
  const actorId = nebulaActorKey(principal);
  const apps = {
    search: async ({ query }) => listNebulaAccessibleApps(principal, query),
    load: async ({ appId }) => withNebulaAccessibleApplet(appId, principal, (app) => nebulaAppDescription(app)),
    read: async ({ appId, entity, limit, consentId }) => {
      const grant = (await sqliteQuery(`SELECT id,applet_id,entity,actor_id,status,expires_at FROM nebula_authorizations WHERE id=${sqlText(consentId)} AND kind='read' AND actor_id=${sqlText(actorId)} LIMIT 1;`))[0];
      if (!grant || grant.applet_id !== appId || grant.entity !== entity || grant.status !== 'active' || Date.parse(grant.expires_at) <= Date.now()) throw Object.assign(new Error('Data access approval is missing, expired, or scoped to a different app or collection.'), { status: 403, code: 'NEBULA_CONSENT_REQUIRED' });
      return withNebulaAccessibleApplet(appId, principal, async (app) => {
        const revisionId = app.document.branches[app.document.defaultBranch];
        const schema = activeEntities(app, revisionId).find((candidate) => candidate.name === entity);
        if (!schema) throw Object.assign(new Error('Data collection changed after approval.'), { status: 409, code: 'NEBULA_CONSENT_REQUIRED' });
        const rows = await rowsFromSql(appId, entity, false, Math.min(100, limit));
        return rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => schema.fields.some((field) => field.name === key) || ['id','createdAt','updatedAt','version'].includes(key))));
      });
    },
  };
  const bridges = {
    propose: async ({ source, target, sourceEntity, targetEntity, fieldMap }) => {
      const sourceSchema = activeEntities(source, source.document.branches[source.document.defaultBranch]).find((item) => item.name === sourceEntity);
      const targetSchema = activeEntities(target, target.document.branches[target.document.defaultBranch]).find((item) => item.name === targetEntity);
      if (!sourceSchema || !targetSchema || target.collaborationRole === 'view') throw Object.assign(new Error('Both collections must be accessible and the target app must allow edits.'), { status: 403, code: 'NEBULA_APP_NOT_ACCESSIBLE' });
      for (const mapping of fieldMap) {
        const sourceField = sourceSchema.fields.find((field) => field.name === mapping.sourceField);
        const targetField = targetSchema.fields.find((field) => field.name === mapping.targetField);
        if (!sourceField || !targetField || sourceField.type !== targetField.type) throw Object.assign(new Error(`The field mapping for ${mapping.sourceField} is not compatible with the target.`), { status: 400, code: 'NEBULA_INVALID_TOOL_ARGUMENTS' });
      }
      const proposalId = nebulaAuthorizationId('nbp');
      const timestamp = now();
      const proposal = { proposalId, sourceAppId: source.id, sourceEntity, targetAppId: target.id, targetEntity, fieldMap, actorId };
      await sqliteWrite(`INSERT INTO nebula_authorizations(id,kind,actor_id,applet_id,entity,payload_json,status,expires_at,created_at) VALUES(${sqlText(proposalId)},'bridge',${sqlText(actorId)},${sqlText(target.id)},${sqlText(targetEntity)},${sqlText(JSON.stringify(proposal))},'pending',${sqlText(new Date(Date.now()+15*60_000).toISOString())},${sqlText(timestamp)});`);
      return { id: proposalId };
    },
    confirm: async ({ confirmationId }) => {
      const rows = await sqliteQuery(`SELECT id,payload_json,expires_at FROM nebula_authorizations WHERE kind='bridge' AND actor_id=${sqlText(actorId)} AND status='confirmed' AND expires_at>${sqlText(now())} ORDER BY created_at DESC LIMIT 100;`);
      const row = rows.find((item) => parseJson(item.payload_json, {}).confirmationId === confirmationId);
      if (!row) return null;
      const payload = parseJson(row.payload_json, {});
      if (payload.status !== 'confirmed') return null;
      const claimed = (await sqliteQuery(`UPDATE nebula_authorizations SET status='executing' WHERE id=${sqlText(row.id)} AND actor_id=${sqlText(actorId)} AND status='confirmed'; SELECT changes() AS changed;`))[0]?.changed;
      if (Number(claimed) !== 1) return null;
      return { ...payload, userKey: actorId, sourceAppId: payload.sourceAppId, targetAppId: payload.targetAppId };
    },
    execute: async ({ confirmation }) => {
      const proposalId = confirmation.proposalId;
      let transferred = 0;
      const source = await withNebulaAccessibleApplet(confirmation.sourceAppId, principal, (app) => app);
      const target = await withNebulaAccessibleApplet(confirmation.targetAppId, principal, (app) => app);
      if (!source || !target || target.collaborationRole === 'view') throw Object.assign(new Error('App access or edit permission changed after confirmation.'), { status: 403, code: 'NEBULA_APP_NOT_ACCESSIBLE' });
      const sourceRevisionId = source.document.branches[source.document.defaultBranch];
      const targetRevisionId = target.document.branches[target.document.defaultBranch];
      const sourceSchema = activeEntities(source, sourceRevisionId).find((item) => item.name === confirmation.sourceEntity);
      const targetSchema = activeEntities(target, targetRevisionId).find((item) => item.name === confirmation.targetEntity);
      if (!sourceSchema || !targetSchema) throw Object.assign(new Error('A collection changed after confirmation. Review the mapping again.'), { status: 409, code: 'NEBULA_APP_NOT_ACCESSIBLE' });
      const sourceRows = (await withNebulaAccessibleApplet(source.id, principal, async () => rowsFromSql(source.id, confirmation.sourceEntity, false, 100)) || []).slice(0, 100);
      const preparedRows = sourceRows.map((sourceRow) => {
        const input = Object.fromEntries(confirmation.fieldMap.map(({ sourceField, targetField }) => [targetField, sourceRow[sourceField]]).filter(([, value]) => value !== undefined));
        const checked = validateRecordInput(targetSchema, input);
        if (!checked.valid) throw Object.assign(new Error(`Mapped data does not satisfy the target app: ${checked.issues.join(' ')}`), { status: 409, code: 'NEBULA_BRIDGE_VALIDATION_FAILED' });
        return { sourceRecordId: sourceRow.id, data: checked.data };
      });
      // The proposal claim is single-use, so receipts here are a defensive
      // replay guard. Keep the bounded batch atomic with the target records.
      await withNebulaAccessibleApplet(target.id, principal, async () => {
        const statements = ['BEGIN IMMEDIATE;'];
        for (const { sourceRecordId, data } of preparedRows) {
          const already = (await sqliteQuery(`SELECT target_record_id FROM nebula_bridge_receipts WHERE proposal_id=${sqlText(proposalId)} AND source_record_id=${sqlText(sourceRecordId)} LIMIT 1;`))[0];
          if (already) continue;
          const timestamp = now(), targetRecordId = `rec_${randomUUID().replaceAll('-', '').slice(0,20)}`;
          statements.push(`INSERT INTO records(applet_id,entity,id,data_json,archived,version,created_at,updated_at) VALUES(${sqlText(target.id)},${sqlText(confirmation.targetEntity)},${sqlText(targetRecordId)},${sqlText(JSON.stringify(data))},0,1,${sqlText(timestamp)},${sqlText(timestamp)});`);
          statements.push(`INSERT INTO nebula_bridge_receipts(proposal_id,source_record_id,target_applet_id,target_record_id,created_at) VALUES(${sqlText(proposalId)},${sqlText(sourceRecordId)},${sqlText(target.id)},${sqlText(targetRecordId)},${sqlText(timestamp)});`);
          transferred++;
        }
        statements.push('COMMIT;');
        await sqliteWrite(statements.join('\n'));
      });
      await sqliteWrite(`UPDATE nebula_authorizations SET status='consumed' WHERE id=${sqlText(proposalId)} AND actor_id=${sqlText(actorId)} AND status='executing';`);
      return { transferred, limit: 100, status: 'completed' };
    },
  };
  const getHackerNewsTopStories = async ({ limit = 5 } = {}) => {
    const fetchJson = async (url, maxBytes) => {
      const response = await fetchImpl(url, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(5_000) });
      if (!response.ok) throw Object.assign(new Error('Hacker News could not be reached.'), { status: 502, code: 'NEBULA_PUBLIC_DATA_FAILED' });
      const declaredLength = Number(response.headers.get('content-length'));
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) throw Object.assign(new Error('Hacker News response exceeded its size limit.'), { status: 502, code: 'NEBULA_PUBLIC_DATA_LIMIT' });
      const reader = response.body?.getReader();
      if (!reader) throw Object.assign(new Error('Hacker News returned no response body.'), { status: 502, code: 'NEBULA_PUBLIC_DATA_FAILED' });
      const chunks = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw Object.assign(new Error('Hacker News response exceeded its size limit.'), { status: 502, code: 'NEBULA_PUBLIC_DATA_LIMIT' });
        }
        chunks.push(value);
      }
      const text = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), total).toString('utf8');
      try { return JSON.parse(text); } catch { throw Object.assign(new Error('Hacker News returned invalid data.'), { status: 502, code: 'NEBULA_PUBLIC_DATA_FAILED' }); }
    };
    const ids = await fetchJson('https://hacker-news.firebaseio.com/v0/topstories.json?print=pretty', 64 * 1024);
    if (!Array.isArray(ids)) throw Object.assign(new Error('Hacker News returned an invalid story list.'), { status: 502, code: 'NEBULA_PUBLIC_DATA_FAILED' });
    const selected = ids.filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, Math.min(5, Math.max(1, limit)));
    const items = await Promise.all(selected.map((id) => fetchJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json?print=pretty`, 32 * 1024)));
    const cleanText = (value, max) => String(value || '').replace(/<[^>]*>/g, ' ').replace(/&(?:lt|gt|amp|quot|#39);/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
    return items.filter((item) => item && item.type === 'story' && !item.deleted && !item.dead).map((item) => ({
      id: item.id,
      title: cleanText(item.title, 300),
      url: typeof item.url === 'string' && /^https:\/\//i.test(item.url) ? item.url.slice(0, 1000) : `https://news.ycombinator.com/item?id=${item.id}`,
      score: Number.isSafeInteger(item.score) ? item.score : null,
      text: cleanText(item.text, 500),
    }));
  };
  const delegateThinkingAgent = async ({ task, reason }) => {
    if (!env.FLUID_AGENT_MODEL) return { delegated: false, reason: 'No thinking model is configured for delegated analysis.' };
    const binding = { aiTask: {
      instructions: 'You are a deeper analysis agent delegated by Nebula. Analyze the task and return concise, evidence-based guidance. Do not perform writes, claim actions were completed, or request secrets.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['task','reason'], properties: { task: { type: 'string', maxLength: 2000 }, reason: { type: 'string', maxLength: 500 } } },
      outputSchema: { type: 'object', additionalProperties: false, required: ['analysis','nextSteps'], properties: { analysis: { type: 'string', maxLength: 3000 }, nextSteps: { type: 'array', maxItems: 6, items: { type: 'string', maxLength: 300 } } } },
    } };
    return { delegated: true, result: await runAiTask(binding, { task, reason }, { env, fetchImpl }) };
  };
  return createNebulaHost({ env, apiKey: env.OPENROUTER_API_KEY || env.FLUID_OPENROUTER_API_KEY, fetchImpl, apps, bridges, connectorPool, publicData: { getHackerNewsTopStories }, delegateThinkingAgent });
}

function validateAppletMessages(messages, { maxCount = 10 } = {}) {
  if (messages === undefined) return [];
  if (!Array.isArray(messages) || messages.length > maxCount) throw Object.assign(new Error(`Add at most ${maxCount} task messages.`), { status: 400 });
  if (!messages.length) return [];
  const ids = new Set();
  return messages.map(message => {
    if (!message || typeof message !== 'object' || Array.isArray(message) || Object.keys(message).some(key => !['message_id','role','content'].includes(key)) || typeof message.message_id !== 'string' || !APPLET_MESSAGE_ID.test(message.message_id) || ids.has(message.message_id) || !['user','assistant'].includes(message.role) || typeof message.content !== 'string' || !message.content.trim() || message.content.length > MAX_APPLET_MESSAGE_CHARS) {
      throw Object.assign(new Error('Task messages need unique IDs, supported roles, and non-empty text up to 4,000 characters.'), { status: 400 });
    }
    ids.add(message.message_id);
    return { message_id: message.message_id, role: message.role, content: message.content.trim() };
  });
}

async function listAppletMessages(id, principal = requestPrincipal()) {
  const appMessages = (await sqliteQuery(`SELECT message_id,role,content,author_id,author_name,created_at FROM applet_messages WHERE applet_id=${sqlText(id)} ORDER BY sequence;`)).map(row => ({
    message_id: row.message_id, role: row.role, content: row.content, author_id: row.author_id, author_name: row.author_name, created_at: row.created_at
  }));
  const sharedMessages = await workspaceContext.getStore()?.collaborationStore?.messages(id, principal) || [];
  const byId = new Map(appMessages.map(message => [message.message_id, message]));
  // Shared records carry the authenticated collaborator identity; prefer them when
  // the same user message was also persisted with the app revision.
  for (const message of sharedMessages) byId.set(message.message_id, message);
  return [...byId.values()].sort((a, b) => {
    const time = Date.parse(a.created_at) - Date.parse(b.created_at);
    if (Number.isFinite(time) && time !== 0) return time;
    if (a.role !== b.role) return a.role === 'user' ? -1 : 1;
    return a.message_id.localeCompare(b.message_id);
  }).slice(-MAX_APPLET_MESSAGES);
}

async function appletMessageInsertSql(id, messages) {
  if (!messages.length) return [];
  const ids = messages.map(message => sqlText(message.message_id)).join(',');
  const previous = new Map((await sqliteQuery(`SELECT message_id,role,content,author_id FROM applet_messages WHERE applet_id=${sqlText(id)} AND message_id IN (${ids});`)).map(row => [row.message_id, row]));
  for (const message of messages) {
    const existing = previous.get(message.message_id);
    const expectedAuthor = message.role === 'assistant' ? 'agent' : messageAuthorId(requestPrincipal());
    if (existing && (existing.role !== message.role || existing.content !== message.content || existing.author_id && existing.author_id !== expectedAuthor)) throw Object.assign(new Error('A task message ID was already used for different content.'), { status: 409 });
  }
  const timestamp = now();
  const principal = requestPrincipal();
  return [
    ...messages.map(message => `INSERT OR IGNORE INTO applet_messages(applet_id,message_id,role,content,author_id,author_name,created_at) VALUES(${sqlText(id)},${sqlText(message.message_id)},${sqlText(message.role)},${sqlText(message.content)},${sqlText(message.role === 'assistant' ? 'agent' : messageAuthorId(principal))},${message.role === 'assistant' ? sqlText('Space Mango') : principal?.name || principal?.email ? sqlText(principal.name || principal.email) : sqlText('You')},${sqlText(timestamp)});`),
    `DELETE FROM applet_messages WHERE applet_id=${sqlText(id)} AND sequence NOT IN (SELECT sequence FROM applet_messages WHERE applet_id=${sqlText(id)} ORDER BY sequence DESC LIMIT ${MAX_APPLET_MESSAGES});`
  ];
}

async function getRawGraphSnapshot(id) {
  const row = (await sqliteQuery(`SELECT graph_json FROM applets WHERE id=${sqlText(id)} LIMIT 1;`))[0];
  return parseJson(row?.graph_json, null);
}

function serializeGraphSnapshot(snapshot) {
  let json;
  try { json = JSON.stringify(snapshot); }
  catch { throw Object.assign(new Error('Flow graph could not be serialized as JSON.'), { status: 400 }); }
  if (typeof json !== 'string') throw Object.assign(new Error('Flow graph must be a JSON object.'), { status: 400 });
  const bytes = Buffer.byteLength(json, 'utf8');
  if (bytes > MAX_GRAPH_SNAPSHOT_BYTES) throw Object.assign(new Error(`Flow graph exceeds the ${MAX_GRAPH_SNAPSHOT_BYTES}-byte storage limit.`), { status: 413 });
  return json;
}

function pruneExpiredGraphSnapshot(snapshot, at = now()) {
  if (!snapshot || !Array.isArray(snapshot.outputs)) return { snapshot, changed: false };
  const expired = snapshot.outputs.filter((output) => !output || typeof output !== 'object' || !Number.isFinite(Date.parse(output.expiresAt)) || Date.parse(output.expiresAt) <= Date.parse(at));
  if (!expired.length) return { snapshot, changed: false };
  const next = structuredClone(snapshot);
  next.revision++;
  next.outputs = next.outputs.filter((output) => output && typeof output === 'object' && Number.isFinite(Date.parse(output.expiresAt)) && Date.parse(output.expiresAt) > Date.parse(at));
  for (const output of expired) next.tombstones.push({ id: typeof output?.id === 'string' ? output.id : `invalid_${randomUUID().replaceAll('-', '').slice(0, 12)}`, sourceActionId: typeof output?.sourceActionId === 'string' ? output.sourceActionId : null, expiresAt: typeof output?.expiresAt === 'string' ? output.expiresAt : at, deletedAt: at, reason: 'expired' });
  const checked = validateFlowGraphSnapshot(next);
  if (!checked.valid) throw Object.assign(new Error(`Expired flow outputs could not be purged: ${checked.issues.join(' ')}`), { status: 500 });
  return { snapshot: next, changed: true };
}

async function purgeExpiredGraphOutputs(id, at = now(), initialSnapshot) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = attempt === 0 && initialSnapshot !== undefined ? initialSnapshot : await getRawGraphSnapshot(id);
    if (!current) return null;
    const pruned = pruneExpiredGraphSnapshot(current, at);
    if (!pruned.changed) return current;
    const graphJson = serializeGraphSnapshot(pruned.snapshot);
    const changed = (await sqliteQuery(`BEGIN IMMEDIATE; UPDATE applets SET graph_json=${sqlText(graphJson)} WHERE id=${sqlText(id)} AND COALESCE(CAST(json_extract(graph_json,'$.revision') AS INTEGER),0)=${current.revision}; SELECT changes() AS changed; COMMIT;`))[0]?.changed;
    if (Number(changed) === 1) return pruned.snapshot;
  }
  throw Object.assign(new Error('Flow graph changed repeatedly while expired outputs were being purged.'), { status: 409 });
}

async function purgeExpiredOutputsForAllApplets() {
  const applets = await sqliteQuery('SELECT id,graph_json FROM applets WHERE graph_json IS NOT NULL;');
  for (const { id, graph_json } of applets) {
    try { await purgeExpiredGraphOutputs(id, now(), parseJson(graph_json, null)); }
    catch (error) { console.warn(`Could not purge expired outputs for applet '${id}':`, error); }
  }
}

async function compactGraphHistory(id, olderThan, initialSnapshot) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = attempt === 0 && initialSnapshot !== undefined ? initialSnapshot : await getRawGraphSnapshot(id);
    if (!current) return false;
    const compacted = compactFlowGraphSnapshot(current, olderThan);
    if (!compacted.changed) return false;
    const graphJson = serializeGraphSnapshot(compacted.snapshot);
    const changed = (await sqliteQuery(`BEGIN IMMEDIATE; UPDATE applets SET graph_json=${sqlText(graphJson)} WHERE id=${sqlText(id)} AND COALESCE(CAST(json_extract(graph_json,'$.revision') AS INTEGER),0)=${current.revision}; SELECT changes() AS changed; COMMIT;`))[0]?.changed;
    if (Number(changed) === 1) return true;
  }
  throw Object.assign(new Error('Flow graph changed repeatedly while history was being compacted.'), { status: 409 });
}

async function compactGraphHistoryForAllApplets(retentionDays) {
  if (!Number.isSafeInteger(retentionDays) || retentionDays <= 0) return;
  const olderThan = new Date(Date.now() - retentionDays * 86_400_000).toISOString();
  const applets = await sqliteQuery('SELECT id,graph_json FROM applets WHERE graph_json IS NOT NULL;');
  for (const { id, graph_json } of applets) {
    try { await compactGraphHistory(id, olderThan, parseJson(graph_json, null)); }
    catch (error) { console.warn(`Could not compact flow history for applet '${id}':`, error); }
  }
}

async function runWorkspaceMaintenance({ compactHistory = false, retentionDays = DEFAULT_GRAPH_HISTORY_RETENTION_DAYS } = {}) {
  try { await expireHostContext(); }
  catch (error) { console.warn('Could not expire host memory/task context:', error); }
  try { await pauseOrphanedSessionTasks(); }
  catch (error) { console.warn('Could not pause task contexts whose temporary session ended:', error); }
  await purgeExpiredOutputsForAllApplets();
  if (compactHistory) await compactGraphHistoryForAllApplets(retentionDays);
}

function ephemeralSessions() {
  const runtimeId = workspaceContext.getStore()?.runtimeId || '__default__';
  const key = `${runtimeId}\u0000${principalIdentityKey(requestPrincipal())}`;
  let sessions = ephemeralByPrincipal.get(key);
  if (!sessions) { sessions = new Map(); ephemeralByPrincipal.set(key, sessions); }
  return sessions;
}

function getSession(id) { return ephemeralSessions().get(id) || null; }

async function getScope(id) {
  const applet = await getApplet(id);
  if (applet) return { kind: 'applet', state: applet, id };
  const session = getSession(id);
  if (session) return { kind: 'session', state: session.state, records: session.records, receipts: session.receipts, dataMigrations: session.dataMigrations || [], id };
  return null;
}

async function expireHostContext() {
  const timestamp = now();
  await sqliteWrite(`UPDATE user_memories SET content=NULL,status='expired',version=version+1,updated_at=${sqlText(timestamp)} WHERE status='active' AND expires_at IS NOT NULL AND expires_at<=${sqlText(timestamp)};
UPDATE task_contexts SET goal=NULL,next_step=NULL,status='expired',version=version+1,updated_at=${sqlText(timestamp)} WHERE status IN ('active','paused','completed') AND expires_at<=${sqlText(timestamp)};`);
}

async function pauseOrphanedSessionTasks() {
  const timestamp = now();
  const rows = await sqliteQuery(`SELECT id,owner_id FROM task_contexts WHERE owner_kind='session' AND status='active';`);
  for (const row of rows) {
    if (ephemeralSessions().has(row.owner_id)) continue;
    await sqliteWrite(`UPDATE task_contexts SET status='paused',version=version+1,updated_at=${sqlText(timestamp)} WHERE id=${sqlText(row.id)} AND status='active';`);
  }
}

function memoryFromRow(row) {
  return {
    id: row.id, kind: row.kind, label: row.label, content: row.content, status: row.status,
    provenance: row.provenance, sourceRef: row.source_ref || null, observedAt: row.observed_at,
    expiresAt: row.expires_at || null, version: Number(row.version) || 1,
    createdAt: row.created_at, updatedAt: row.updated_at
  };
}

async function listUserMemories({ includeTombstones = false } = {}) {
  await expireHostContext();
  const where = includeTombstones ? '' : " WHERE status='active'";
  return (await sqliteQuery(`SELECT * FROM user_memories${where} ORDER BY updated_at DESC LIMIT 200;`)).map(memoryFromRow);
}

function validateMemoryInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('Memory input must be an object.'), { status: 400 });
  if (Object.keys(body).some((key) => !['kind', 'label', 'content', 'retentionDays', 'expectedVersion'].includes(key))) throw Object.assign(new Error('Memory input contains unsupported fields.'), { status: 400 });
  const kind = body.kind;
  const label = typeof body.label === 'string' ? body.label.trim() : '';
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!MEMORY_KINDS.has(kind)) throw Object.assign(new Error('Choose goal, preference, or context.'), { status: 400 });
  if (!label || label.length > 100 || !content || content.length > 2_000) throw Object.assign(new Error('Memory needs a label of at most 100 characters and content of at most 2,000 characters.'), { status: 400 });
  if (body.sourceRef !== undefined && body.sourceRef !== null) throw Object.assign(new Error('External-source memory is unavailable until a connector and its current authorization are registered.'), { status: 403 });
  let expiresAt = null;
  if (body.retentionDays !== null) {
    const retentionDays = Number(body.retentionDays);
    if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 365) throw Object.assign(new Error('Memory expiry must be between 1 and 365 days, or null for a preference kept until forgotten.'), { status: 400 });
    expiresAt = new Date(Date.now() + retentionDays * 86_400_000).toISOString();
  } else if (kind !== 'preference') {
    throw Object.assign(new Error('Goals and context require an expiry. Only preferences can be kept until forgotten.'), { status: 400 });
  }
  return { kind, label, content, expiresAt };
}

async function saveUserMemory(body, id = null) {
  const value = validateMemoryInput(body);
  await expireHostContext();
  const timestamp = now();
  if (!id) {
    const memoryId = `mem_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
    await sqliteWrite(`INSERT INTO user_memories(id,kind,label,content,status,provenance,source_ref,observed_at,expires_at,version,created_at,updated_at) VALUES(${sqlText(memoryId)},${sqlText(value.kind)},${sqlText(value.label)},${sqlText(value.content)},'active','user',NULL,${sqlText(timestamp)},${value.expiresAt ? sqlText(value.expiresAt) : 'NULL'},1,${sqlText(timestamp)},${sqlText(timestamp)});`);
    return memoryFromRow((await sqliteQuery(`SELECT * FROM user_memories WHERE id=${sqlText(memoryId)};`))[0]);
  }
  if (!MEMORY_ID.test(id)) throw Object.assign(new Error('Memory id is invalid.'), { status: 400 });
  const current = (await sqliteQuery(`SELECT * FROM user_memories WHERE id=${sqlText(id)} AND status='active' LIMIT 1;`))[0];
  if (!current) throw Object.assign(new Error('Active memory was not found.'), { status: 404 });
  if (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion !== Number(current.version)) throw Object.assign(new Error('Memory changed. Reload it before editing.'), { status: 409 });
  const changed = (await sqliteQuery(`BEGIN IMMEDIATE; UPDATE user_memories SET kind=${sqlText(value.kind)},label=${sqlText(value.label)},content=${sqlText(value.content)},provenance='user',source_ref=NULL,observed_at=${sqlText(timestamp)},expires_at=${value.expiresAt ? sqlText(value.expiresAt) : 'NULL'},version=version+1,updated_at=${sqlText(timestamp)} WHERE id=${sqlText(id)} AND status='active' AND version=${Number(current.version)}; SELECT changes() AS changed; COMMIT;`))[0]?.changed;
  if (Number(changed) !== 1) throw Object.assign(new Error('Memory changed while it was being edited. Reload it before saving.'), { status: 409 });
  return memoryFromRow((await sqliteQuery(`SELECT * FROM user_memories WHERE id=${sqlText(id)};`))[0]);
}

async function forgetUserMemory(id) {
  if (!MEMORY_ID.test(id)) throw Object.assign(new Error('Memory id is invalid.'), { status: 400 });
  await expireHostContext();
  const timestamp = now();
  const changed = (await sqliteQuery(`UPDATE user_memories SET content=NULL,status='forgotten',version=version+1,updated_at=${sqlText(timestamp)} WHERE id=${sqlText(id)} AND status='active'; SELECT changes() AS changed;`))[0]?.changed;
  if (Number(changed) !== 1) throw Object.assign(new Error('Active memory was not found.'), { status: 404 });
  return { id, status: 'forgotten', updatedAt: timestamp };
}

async function selectedMemoryContext(ids) {
  await expireHostContext();
  if (!Array.isArray(ids) || ids.length > 8 || ids.some((id) => typeof id !== 'string' || !MEMORY_ID.test(id)) || new Set(ids).size !== ids.length) {
    throw Object.assign(new Error('Select at most eight valid memory IDs explicitly.'), { status: 400 });
  }
  if (!ids.length) return [];
  const values = (await Promise.all(ids.map(async (id) => (await sqliteQuery(`SELECT * FROM user_memories WHERE id=${sqlText(id)} AND status='active' AND provenance='user' AND source_ref IS NULL AND (expires_at IS NULL OR expires_at>${sqlText(now())}) LIMIT 1;`))[0]))).filter(Boolean);
  if (values.length !== ids.length) throw Object.assign(new Error('One or more selected memories expired or are no longer available. Refresh the memory list.'), { status: 409 });
  const totalChars = values.reduce((total, row) => total + String(row.label).length + String(row.content).length, 0);
  if (totalChars > 8_000) throw Object.assign(new Error('Selected memory exceeds the 8,000-character context limit.'), { status: 413 });
  return values.map(memoryFromRow);
}

async function taskFromRow(row, ownerAvailableOverride) {
  const scope = row && ownerAvailableOverride === undefined ? await getScope(row.owner_id) : null;
  return row ? {
    id: row.id, ownerKind: row.owner_kind, ownerId: row.owner_id, flowId: row.flow_id,
    revisionId: row.revision_id, screenId: row.screen_id, goal: row.goal, nextStep: row.next_step,
    status: row.status, expiresAt: row.expires_at, version: Number(row.version) || 1,
    ownerAvailable: ownerAvailableOverride === undefined
      ? !!scope && scope.kind === row.owner_kind && scope.state.document.id === row.flow_id
      : ownerAvailableOverride,
    createdAt: row.created_at, updatedAt: row.updated_at
  } : null;
}

async function listTaskContexts(filters = {}) {
  await expireHostContext();
  const predicates = ["status IN ('active','paused','completed')"];
  if (filters.ownerKind) predicates.push(`owner_kind=${sqlText(filters.ownerKind)}`);
  if (filters.ownerId) predicates.push(`owner_id=${sqlText(filters.ownerId)}`);
  const rows = await sqliteQuery(`SELECT * FROM task_contexts WHERE ${predicates.join(' AND ')} ORDER BY updated_at DESC LIMIT 100;`);
  const availableOwners = new Map([...ephemeralSessions()].map(([id, session]) => [`session:${id}`, session.state.document.id]));
  for (const applet of await sqliteQuery("SELECT id,json_extract(document_json,'$.id') AS flow_id FROM applets;")) availableOwners.set(`applet:${applet.id}`, applet.flow_id);
  return Promise.all(rows.map((row) => taskFromRow(row, availableOwners.get(`${row.owner_kind}:${row.owner_id}`) === row.flow_id)));
}

async function taskContextForAgent(current) {
  if (!current || typeof current !== 'object' || current.taskId == null) return null;
  if (typeof current.taskId !== 'string' || !TASK_ID.test(current.taskId) || !['session', 'applet'].includes(current.ownerKind) || typeof current.ownerId !== 'string' || current.flowId !== current.ownerId) {
    throw Object.assign(new Error('Active task context reference is invalid.'), { status: 400 });
  }
  await expireHostContext();
  const row = (await sqliteQuery(`SELECT * FROM task_contexts WHERE id=${sqlText(current.taskId)} AND owner_kind=${sqlText(current.ownerKind)} AND owner_id=${sqlText(current.ownerId)} AND flow_id=${sqlText(current.flowId)} AND status='active' AND expires_at>${sqlText(now())} LIMIT 1;`))[0];
  const scope = await getScope(current.ownerId);
  const revision = row && scope?.state.document.revisions.find((item) => item.id === row.revision_id);
  if (!row || !scope || scope.kind !== current.ownerKind || scope.state.document.id !== current.flowId || !revision?.screens?.[row.screen_id]) {
    throw Object.assign(new Error('The active task context is expired or no longer belongs to this flow. Refresh the workspace before continuing.'), { status: 409 });
  }
  return {
    goal: typeof row.goal === 'string' ? row.goal.slice(0, 1_000) : null,
    nextStep: typeof row.next_step === 'string' ? row.next_step.slice(0, 1_000) : null,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at
  };
}

async function saveTaskCheckpoint(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !['ownerKind', 'ownerId', 'flowId', 'revisionId', 'screenId', 'goal', 'nextStep', 'expectedVersion'].includes(key))) throw Object.assign(new Error('Task checkpoint contains an invalid shape or unsupported fields.'), { status: 400 });
  if (!body || !['session', 'applet'].includes(body.ownerKind) || typeof body.ownerId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(body.ownerId)) throw Object.assign(new Error('Task checkpoint needs a valid flow owner.'), { status: 400 });
  const scope = await getScope(body.ownerId);
  if (!scope || scope.kind !== body.ownerKind || scope.state.document.id !== body.flowId) throw Object.assign(new Error('Task checkpoint does not match an active host flow.'), { status: 409 });
  await expireHostContext();
  const revision = scope.state.document.revisions.find((item) => item.id === body.revisionId);
  if (!revision || !revision.screens?.[body.screenId]) throw Object.assign(new Error('Task checkpoint references an unknown revision or screen.'), { status: 400 });
  const goal = body.goal === undefined ? null : typeof body.goal === 'string' ? body.goal.trim() : '';
  const nextStep = body.nextStep === undefined ? null : typeof body.nextStep === 'string' ? body.nextStep.trim() : '';
  if (goal !== null && (!goal || goal.length > 1_000)) throw Object.assign(new Error('Task goal must contain at most 1,000 characters.'), { status: 400 });
  if (nextStep !== null && nextStep.length > 1_000) throw Object.assign(new Error('Task next step must contain at most 1,000 characters.'), { status: 400 });
  const current = (await sqliteQuery(`SELECT * FROM task_contexts WHERE owner_kind=${sqlText(body.ownerKind)} AND owner_id=${sqlText(body.ownerId)} LIMIT 1;`))[0];
  const startsTask = !current || ['forgotten', 'expired'].includes(current.status);
  if (startsTask && !goal) throw Object.assign(new Error('A new task checkpoint needs its original goal.'), { status: 400 });
  if (current && !startsTask && (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion !== Number(current.version))) throw Object.assign(new Error('Task context changed. Reload it before saving this checkpoint.'), { status: 409 });
  if (!current && body.expectedVersion !== undefined && body.expectedVersion !== null) throw Object.assign(new Error('Task context changed. Reload it before saving this checkpoint.'), { status: 409 });
  const taskId = current?.id || `task_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
  const timestamp = now();
  const expiresAt = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const expectedStoredVersion = current ? Number(current.version) : 0;
  const changed = (await sqliteQuery(`BEGIN IMMEDIATE;
INSERT INTO task_contexts(id,owner_kind,owner_id,flow_id,revision_id,screen_id,goal,next_step,status,expires_at,version,created_at,updated_at) VALUES(${sqlText(taskId)},${sqlText(body.ownerKind)},${sqlText(body.ownerId)},${sqlText(body.flowId)},${sqlText(body.revisionId)},${sqlText(body.screenId)},${goal ? sqlText(goal) : 'NULL'},${nextStep ? sqlText(nextStep) : 'NULL'},'active',${sqlText(expiresAt)},1,${sqlText(timestamp)},${sqlText(timestamp)}) ON CONFLICT(owner_kind,owner_id) DO UPDATE SET flow_id=excluded.flow_id,revision_id=excluded.revision_id,screen_id=excluded.screen_id,goal=COALESCE(excluded.goal,task_contexts.goal),next_step=excluded.next_step,status='active',expires_at=excluded.expires_at,version=task_contexts.version+1,updated_at=excluded.updated_at WHERE task_contexts.version=${expectedStoredVersion};
SELECT changes() AS changed;
COMMIT;`))[0]?.changed;
  if (Number(changed) !== 1) throw Object.assign(new Error('Task context changed while saving. Reload it before continuing.'), { status: 409 });
  return taskFromRow((await sqliteQuery(`SELECT * FROM task_contexts WHERE id=${sqlText(taskId)};`))[0]);
}

async function updateTaskContext(id, body) {
  if (!TASK_ID.test(id)) throw Object.assign(new Error('Task id is invalid.'), { status: 400 });
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !['expectedVersion', 'status', 'goal', 'nextStep', 'revisionId', 'screenId'].includes(key))) throw Object.assign(new Error('Task update contains an invalid shape or unsupported fields.'), { status: 400 });
  await expireHostContext();
  const current = (await sqliteQuery(`SELECT * FROM task_contexts WHERE id=${sqlText(id)} AND status!='forgotten' LIMIT 1;`))[0];
  if (!current) throw Object.assign(new Error('Task context was not found.'), { status: 404 });
  if (current.status === 'expired') throw Object.assign(new Error('Task context has expired. Create a new checkpoint from the active flow.'), { status: 410 });
  if (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion !== Number(current.version)) throw Object.assign(new Error('Task context changed. Reload it before updating.'), { status: 409 });
  const status = body.status === undefined ? current.status : body.status;
  if (!['active', 'paused', 'completed'].includes(status)) throw Object.assign(new Error('Task status must be active, paused, or completed.'), { status: 400 });
  let revisionId = current.revision_id;
  let screenId = current.screen_id;
  if (body.revisionId !== undefined || body.screenId !== undefined) {
    if (status !== 'active') throw Object.assign(new Error('Only an active task can update its flow location.'), { status: 409 });
    const scope = await getScope(current.owner_id);
    if (!scope || scope.kind !== current.owner_kind || scope.state.document.id !== current.flow_id) throw Object.assign(new Error('This task cannot update its location because its flow is no longer available.'), { status: 409 });
    revisionId = body.revisionId === undefined ? current.revision_id : body.revisionId;
    screenId = body.screenId === undefined ? current.screen_id : body.screenId;
    const revision = typeof revisionId === 'string' && scope.state.document.revisions.find((item) => item.id === revisionId);
    if (!revision || typeof screenId !== 'string' || !revision.screens?.[screenId]) throw Object.assign(new Error('Task location must reference a screen in an available flow revision.'), { status: 400 });
  }
  if (status === 'active') {
    const scope = await getScope(current.owner_id);
    if (!scope || scope.kind !== current.owner_kind || scope.state.document.id !== current.flow_id) throw Object.assign(new Error('This task cannot resume because its temporary flow is no longer available. Pin the flow before closing it to resume later.'), { status: 409 });
  }
  const goal = body.goal === undefined ? current.goal : typeof body.goal === 'string' ? body.goal.trim() : null;
  const nextStep = body.nextStep === undefined ? current.next_step : typeof body.nextStep === 'string' ? body.nextStep.trim() || null : null;
  if (goal !== null && (!goal || goal.length > 1_000)) throw Object.assign(new Error('Task goal must contain at most 1,000 characters.'), { status: 400 });
  if (nextStep !== null && nextStep.length > 1_000) throw Object.assign(new Error('Task next step must contain at most 1,000 characters.'), { status: 400 });
  const timestamp = now(); const expiresAt = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const changed = (await sqliteQuery(`UPDATE task_contexts SET goal=${goal ? sqlText(goal) : 'NULL'},next_step=${nextStep ? sqlText(nextStep) : 'NULL'},revision_id=${sqlText(revisionId)},screen_id=${sqlText(screenId)},status=${sqlText(status)},expires_at=${sqlText(expiresAt)},version=version+1,updated_at=${sqlText(timestamp)} WHERE id=${sqlText(id)} AND version=${Number(current.version)}; SELECT changes() AS changed;`))[0]?.changed;
  if (Number(changed) !== 1) throw Object.assign(new Error('Task context changed while updating.'), { status: 409 });
  return taskFromRow((await sqliteQuery(`SELECT * FROM task_contexts WHERE id=${sqlText(id)};`))[0]);
}

async function forgetTaskContext(id) {
  if (!TASK_ID.test(id)) throw Object.assign(new Error('Task id is invalid.'), { status: 400 });
  const timestamp = now();
  const changed = (await sqliteQuery(`UPDATE task_contexts SET goal=NULL,next_step=NULL,status='forgotten',version=version+1,updated_at=${sqlText(timestamp)} WHERE id=${sqlText(id)} AND status!='forgotten'; SELECT changes() AS changed;`))[0]?.changed;
  if (Number(changed) !== 1) throw Object.assign(new Error('Task context was not found.'), { status: 404 });
  return { id, status: 'forgotten', updatedAt: timestamp };
}

function graphMatchesFlow(snapshot, state) {
  try {
    const document = state?.document;
    if (!snapshot || !document || snapshot.activeFlow?.flowId !== document.id || !Array.isArray(document.revisions)) return false;
    const revisions = new Map(document.revisions.map((revision) => [revision.id, revision]));
    const parsedComponentIds = new Map();
    const screenFor = (revisionId, screenId) => revisions.get(revisionId)?.screens?.[screenId] || null;
    const componentIdsFor = (revisionId, screenId) => {
      const key = `${revisionId}:${screenId}`;
      if (parsedComponentIds.has(key)) return parsedComponentIds.get(key);
      const screen = screenFor(revisionId, screenId);
      if (!screen || typeof screen.intent !== 'string') return null;
      const ids = new Set();
      const visit = (nodes) => {
        for (const node of nodes) {
          if (typeof node.id === 'string') ids.add(node.id);
          if (Array.isArray(node.children)) visit(node.children);
        }
      };
      visit(new LayoutParser().parse(screen.intent).nodes);
      parsedComponentIds.set(key, ids);
      return ids;
    };
    const actionMatches = (action) => {
      if (action.flowId !== document.id || !screenFor(action.revisionId, action.screenId)) return false;
      const allowedEvents = state.bindingsByRevision?.[action.revisionId];
      if (!Array.isArray(allowedEvents) || !allowedEvents.some((binding) => binding?.event === action.actionName)) return false;
      if (action.componentId === 'host') return true;
      return componentIdsFor(action.revisionId, action.screenId)?.has(action.componentId) || false;
    };
    const selectionMatches = (selection) => selection.flowId === document.id && !!screenFor(selection.revisionId, selection.screenId);
    if (!snapshot.actions.every(actionMatches) || !snapshot.selections.every(selectionMatches)) return false;
    const active = snapshot.activeFlow;
    const activeRevision = revisions.get(active.revisionId);
    if (!activeRevision?.screens?.[active.screenId]) return false;
    const expectedScreenIds = Object.keys(activeRevision.screens);
    return active.screenIds.length === expectedScreenIds.length &&
      new Set(active.screenIds).size === expectedScreenIds.length &&
      active.screenIds.every((screenId) => expectedScreenIds.includes(screenId));
  } catch { return false; }
}

function activeRevision(state, revisionId) {
  const revision = state.document.revisions.find((candidate) => candidate.id === revisionId);
  if (revision) return revision;
  const headId = state.document.branches[state.document.defaultBranch];
  return state.document.revisions.find((candidate) => candidate.id === headId);
}

function activeBindings(state, revisionId) {
  return state.bindingsByRevision[revisionId] || state.bindingsByRevision[state.document.branches[state.document.defaultBranch]] || [];
}

function activeEntities(state, revisionId) {
  return state.entitiesByRevision[revisionId] || state.entitiesByRevision[state.document.branches[state.document.defaultBranch]] || [];
}

async function rowsFromSql(id, entity, includeArchived = false, limit = 5000) {
  const archived = includeArchived ? '' : ' AND archived=0';
  return (await sqliteQuery(`SELECT id,data_json,archived,version,created_at,updated_at FROM records WHERE applet_id=${sqlText(id)} AND entity=${sqlText(entity)}${archived} ORDER BY created_at DESC LIMIT ${limit};`)).map((row) => ({
    id: row.id, ...parseJson(row.data_json, {}), archived: !!Number(row.archived), version: Number(row.version) || 1, createdAt: row.created_at, updatedAt: row.updated_at
  }));
}

async function rowsFor(scope, entity, includeArchived = false) {
  if (scope.kind === 'applet') return rowsFromSql(scope.id, entity, includeArchived);
  return (scope.records.get(entity) || []).filter((record) => includeArchived || !record.archived).map((record) => structuredClone(record));
}

async function getViewModel(scope, revisionId) {
  const entities = activeEntities(scope.state, revisionId);
  const viewModel = {};
  for (const entity of entities) {
    const exposedFields = new Set([...entity.fields.map((field) => field.name), 'id', 'archived', 'version', 'createdAt', 'updatedAt']);
    const rows = (await rowsFor(scope, entity.name)).map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => exposedFields.has(key))));
    viewModel[entity.name] = rows;
  }
  return projectReports(viewModel, scope, revisionId);
}

function projectReports(viewModel, scope, revisionId) {
  viewModel.reports = {}; viewModel.reportInfo = {};
  for (const binding of activeBindings(scope.state, revisionId)) if (binding.query && !Object.hasOwn(viewModel.reports, binding.resultKey)) {
    const entity = activeEntities(scope.state, revisionId).find(entity => entity.name === binding.entity);
    const result = executeReportQuery(viewModel[binding.entity] || [], binding.query, entity);
    viewModel.reports[binding.resultKey] = result.rows;
    const { rows, ...metadata } = result; viewModel.reportInfo[binding.resultKey] = metadata;
  }
  return viewModel;
}

async function readViewModel(scope, revisionId) {
  const viewModel = await getViewModel(scope, revisionId);
  const bindings = activeBindings(scope.state, revisionId);
  const connector = currentGoogleConnector();
  const capabilities = connector.status().capabilities;
  for (const [operation, read] of [['google_calendar.list', () => connector.listCalendarEvents()], ['google_tasks.list', () => connector.listTasks()]]) {
    const binding = bindings.find(binding => binding.operation === operation);
    if (!binding) continue;
    if (!capabilities.includes(operation)) throw Object.assign(new Error('The connected resource is unavailable. Reconnect its provider.'), { status: 403 });
    viewModel[binding.entity] = await read();
  }
  return projectReports(viewModel, scope, revisionId);
}

async function listApplets() {
  return (await sqliteQuery('SELECT id,name,summary,updated_at,app_icon,document_json,themes_json FROM applets ORDER BY updated_at DESC;')).map((row) => {
    const document = parseJson(row.document_json, {});
    const revisionId = document.branches?.[document.defaultBranch];
    const themes = parseJson(row.themes_json, {});
    return {
      id: row.id, name: row.name, summary: row.summary, updatedAt: row.updated_at,
      appIcon: isAppIconId(row.app_icon) ? row.app_icon : 'dashboard',
      theme: isAppThemePreset(themes[revisionId]) ? themes[revisionId] : 'midnight',
    };
  });
}

async function deleteApplet(id, principal) {
  if (!await getApplet(id)) throw Object.assign(new Error('Saved applet was not found.'), { status: 404 });
  const timestamp = now();
  await sqliteWrite(`BEGIN IMMEDIATE;
UPDATE task_contexts SET goal=NULL,next_step=NULL,status='forgotten',version=version+1,updated_at=${sqlText(timestamp)} WHERE owner_kind='applet' AND owner_id=${sqlText(id)} AND status!='forgotten';
DELETE FROM applets WHERE id=${sqlText(id)};
COMMIT;`);
  await workspaceContext.getStore()?.collaborationStore?.deleteApp(id, principal);
  savedFlowSearchCache.clear();
  return { id, deleted: true };
}

const CATALOG_STOP_WORDS = new Set(['a', 'an', 'and', 'app', 'application', 'build', 'can', 'create', 'for', 'generate', 'help', 'i', 'interface', 'me', 'my', 'need', 'of', 'on', 'please', 'show', 'the', 'to', 'use', 'with', 'would']);

function catalogTerms(value) {
  const words = String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return [...new Set(words.map((word) => word.endsWith('ies') && word.length > 4 ? `${word.slice(0, -3)}y` : word.endsWith('s') && word.length > 3 && !word.endsWith('ss') ? word.slice(0, -1) : word).filter((word) => word.length > 1 && !CATALOG_STOP_WORDS.has(word)))];
}

class SavedAppletFlowCatalog {
  async loadEntries() {
    const rows = await sqliteQuery('SELECT * FROM applets ORDER BY updated_at DESC LIMIT 250;');
    const entries = [];
    for (const row of rows) {
      try {
        const state = stateResponse(appletFromRow(row));
        if (state.document.id !== row.id) continue;
        const revisionId = state.document.branches[state.document.defaultBranch];
        const revision = state.document.revisions.find((item) => item.id === revisionId);
        if (!revision) continue;
        const firstScreen = Object.values(revision.screens)[0];
        const entry = { flowId: state.document.id, revisionId, ...(firstScreen?.title ? { title: firstScreen.title } : {}), screenIds: Object.keys(revision.screens) };
        entries.push({ entry, state });
      } catch (error) { console.warn(`Skipping invalid saved flow '${row.id}' during catalog lookup:`, error); }
    }
    return entries;
  }

  async list() { return (await this.loadEntries()).map(({ entry }) => entry); }

  async load(flowId) {
    const row = (await sqliteQuery(`SELECT * FROM applets WHERE id=${sqlText(flowId)} LIMIT 1;`))[0];
    if (!row) return null;
    const state = stateResponse(appletFromRow(row));
    if (state.document.id !== flowId) return null;
    return state.document;
  }

  async loadState(flowId) {
    const row = (await sqliteQuery(`SELECT * FROM applets WHERE id=${sqlText(flowId)} LIMIT 1;`))[0];
    if (!row) return null;
    const state = stateResponse(appletFromRow(row));
    return state.document.id === flowId ? state : null;
  }
}

function missingProviderCapabilities(state, providerCapabilities = currentProviderCapabilities()) {
  const revisionId = state.document.branches[state.document.defaultBranch];
  const required = new Set((state.bindingsByRevision[revisionId] || []).map((binding) => binding.operation).filter((operation) => GOOGLE_OPERATIONS.has(operation) || CONNECTOR_OPERATIONS.has(operation)));
  return [...required].filter((operation) => !providerCapabilities.includes(operation));
}

function rankSavedFlow(state, queryTerms) {
  const revisionId = state.document.branches[state.document.defaultBranch];
  const revision = state.document.revisions.find((item) => item.id === revisionId);
  if (!revision) return null;
  const nameTerms = catalogTerms(state.name);
  const summaryTerms = catalogTerms(state.summary);
  const screenScores = Object.entries(revision.screens).map(([screenId, screen]) => {
    const terms = new Set(catalogTerms(`${screenId} ${screen.title || ''} ${screen.intent || ''}`));
    return { screenId, score: queryTerms.filter((term) => terms.has(term)).length };
  }).sort((left, right) => right.score - left.score);
  const highWeight = new Set([...nameTerms, ...summaryTerms]);
  const mediumWeight = new Set(catalogTerms(`${revision.summary || ''} ${Object.entries(revision.screens).map(([id, screen]) => `${id} ${screen.title || ''}`).join(' ')}`));
  const lowWeight = new Set(catalogTerms([
    ...(state.entitiesByRevision[revisionId] || []).flatMap((entity) => [entity.name, entity.label, ...entity.fields.flatMap((field) => [field.name, field.label])]),
    ...(state.bindingsByRevision[revisionId] || []).flatMap((binding) => [binding.event, binding.operation, binding.entity])
  ].join(' ')));
  const matchedTerms = queryTerms.filter((term) => highWeight.has(term) || mediumWeight.has(term) || lowWeight.has(term));
  const weightedScore = queryTerms.reduce((score, term) => score + (highWeight.has(term) ? 4 : mediumWeight.has(term) ? 3 : lowWeight.has(term) ? 1 : 0), 0);
  const score = queryTerms.length ? weightedScore / (4 * queryTerms.length) : 0;
  const compatible = missingProviderCapabilities(state).length === 0;
  const minimumMatches = queryTerms.length === 1 ? 1 : 2;
  const confident = compatible && score >= 0.5 && matchedTerms.length >= minimumMatches && matchedTerms.length / queryTerms.length >= 0.67;
  const screenId = screenScores[0]?.score > 0 ? screenScores[0].screenId : Object.keys(revision.screens)[0];
  return {
    flowId: state.document.id, revisionId, screenId,
    title: state.name, summary: state.summary, score: Math.round(score * 100) / 100,
    matchedTerms, screenIds: Object.keys(revision.screens), compatible,
    confident
  };
}

async function searchSavedFlows(query) {
  const queryTerms = catalogTerms(query);
  if (!queryTerms.length) return { candidates: [], recommended: null, cacheHit: false };
  const catalogVersion = (await sqliteQuery("SELECT COUNT(*) AS count,COALESCE(MAX(updated_at),'') AS latest FROM applets;"))[0] || {};
  const providerCapabilities = currentProviderCapabilities().slice().sort();
  const cacheKey = JSON.stringify([currentDatabasePath(), queryTerms, Number(catalogVersion.count) || 0, catalogVersion.latest, providerCapabilities]);
  const cached = savedFlowSearchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return { ...structuredClone(cached.value), cacheHit: true };
  if (cached) savedFlowSearchCache.delete(cacheKey);
  const catalog = new SavedAppletFlowCatalog();
  const entries = await catalog.loadEntries();
  const ranked = [];
  for (const { state } of entries) {
    const candidate = rankSavedFlow(state, queryTerms);
    if (candidate && candidate.score > 0) ranked.push(candidate);
  }
  ranked.sort((left, right) => right.score - left.score || left.title.localeCompare(right.title));
  const candidates = ranked.slice(0, 8);
  const best = ranked[0];
  const runnerUp = ranked[1];
  const unambiguous = best?.confident && (!runnerUp || best.score - runnerUp.score >= 0.2);
  const value = { candidates, recommended: unambiguous ? best : null };
  savedFlowSearchCache.set(cacheKey, { value, expiresAt: Date.now() + 30_000 });
  while (savedFlowSearchCache.size > 128) savedFlowSearchCache.delete(savedFlowSearchCache.keys().next().value);
  return { ...structuredClone(value), cacheHit: false };
}

function isLoopbackHostHeader(hostHeader) {
  return /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?$/i.test(String(hostHeader || '').trim());
}

function resolveTrustedAppOrigin(env = process.env) {
  const raw = String(env?.APP_URL || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.origin;
  } catch { /* ignore invalid APP_URL */ }
  return '';
}

export function assertOrigin(request, { publicOrigin = resolvePublicOrigin(process.env), production = isProductionRuntime(process.env), env = process.env } = {}) {
  const trustedAppOrigin = !publicOrigin && !production ? resolveTrustedAppOrigin(env) : '';
  const hostHeader = String(request.headers.host || '').trim();
  const forwardedHost = String(request.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const loopbackHost = isLoopbackHostHeader(hostHeader);

  const origin = request.headers.origin;
  let parsed = null;
  if (origin) {
    try { parsed = new URL(origin); }
    catch { throw Object.assign(new Error('This local workspace requires a valid same-origin request.'), { status: 403 }); }
  }

  const matchesTrustedAppOrigin = Boolean(parsed && trustedAppOrigin && parsed.origin === trustedAppOrigin);
  const matchesLoopbackProxyHost = Boolean(parsed && !publicOrigin && !production && loopbackHost && forwardedHost && parsed.host === forwardedHost);
  const sameHost = Boolean(parsed && (parsed.host === hostHeader || matchesTrustedAppOrigin || matchesLoopbackProxyHost));

  const fetchSite = request.headers['sec-fetch-site'];
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    const allowedEmbeddedPreview = !production && !publicOrigin && (matchesTrustedAppOrigin || matchesLoopbackProxyHost || (!origin && loopbackHost));
    if (!allowedEmbeddedPreview) {
      throw Object.assign(new Error('This local workspace rejects cross-site browser requests.'), { status: 403 });
    }
  }
  if (!origin) {
    if (production && !['GET', 'HEAD', 'OPTIONS'].includes(request.method)) throw Object.assign(new Error('A same-origin browser request is required.'), { status: 403 });
    return;
  }
  const forwardedProto = String(request.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const expectedProtocol = publicOrigin
    ? new URL(publicOrigin).protocol
    : (forwardedProto === 'https' || request.socket.encrypted) ? 'https:' : 'http:';
  if (parsed.protocol !== expectedProtocol && !(sameHost && !publicOrigin && (parsed.protocol === 'https:' || parsed.protocol === 'http:'))) {
    throw Object.assign(new Error('This local workspace rejects opaque or unsupported origins.'), { status: 403 });
  }
  if (publicOrigin ? (parsed.origin !== publicOrigin || hostHeader !== new URL(publicOrigin).host) : !sameHost) {
    throw Object.assign(new Error('This workspace only accepts same-origin requests.'), { status: 403 });
  }
}

export function resolvePublicOrigin(env = process.env) {
  return env.FLUID_PUBLIC_ORIGIN || '';
}

export function resolveWorkspaceDatabaseUrl(env = process.env) {
  return env.FLUID_WORKSPACE_DATABASE_URL || '';
}

export function resolveResourceDatabaseUrl(env = process.env) {
  return env.FLUID_RESOURCE_DATABASE_URL || '';
}

export function isProductionRuntime(env = process.env) {
  return env.NODE_ENV === 'production';
}

export function assertProductionHost(env = process.env) {
  if (isProductionRuntime(env) && !['0.0.0.0', '::'].includes(env.HOST || env.FLUID_HOST || '0.0.0.0')) {
    throw new Error('Production HOST must be 0.0.0.0 or :: for Cloud Run.');
  }
}

function enforceJsonComplexity(value, maxNodes) {
  const pending = [{ value, depth: 0 }];
  let nodes = 0;
  while (pending.length) {
    const current = pending.pop();
    if (++nodes > maxNodes) throw Object.assign(new Error('Request JSON contains too many values.'), { status: 413 });
    if (current.depth > MAX_REQUEST_JSON_DEPTH) throw Object.assign(new Error(`Request JSON nesting exceeds ${MAX_REQUEST_JSON_DEPTH} levels.`), { status: 413 });
    if (typeof current.value === 'number' && !Number.isFinite(current.value)) throw Object.assign(new Error('Request JSON contains a non-finite number.'), { status: 400 });
    if (Array.isArray(current.value)) {
      for (const child of current.value) pending.push({ value: child, depth: current.depth + 1 });
    } else if (current.value && typeof current.value === 'object') {
      for (const key of Object.keys(current.value)) pending.push({ value: current.value[key], depth: current.depth + 1 });
    }
  }
}

async function readJson(request, maxBytes = MAX_BODY_BYTES) {
  const chunks = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error('Request body is too large.'), { status: 413 });
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 }); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Object.assign(new Error('Request body must be a JSON object.'), { status: 400 });
  enforceJsonComplexity(value, maxBytes > MAX_BODY_BYTES ? MAX_GRAPH_JSON_NODES : MAX_REQUEST_JSON_NODES);
  return value;
}

function send(response, status, data, extraHeaders = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer', ...extraHeaders });
  response.end(JSON.stringify(data));
}

function stateResponse(state) {
  const checked = validateAppletState(state);
  if (!checked.valid) throw Object.assign(new Error(`Applet state rejected: ${checked.issues.join(' ')}`), { status: 400, issues: checked.issues });
  return checked.state;
}

function hasDestructiveSchemaChange(oldEntities, nextEntities) {
  const nextByName = new Map(nextEntities.map((entity) => [entity.name, entity]));
  for (const oldEntity of oldEntities) {
    const next = nextByName.get(oldEntity.name);
    if (!next) return true;
    const fields = new Map(next.fields.map((field) => [field.name, field]));
    for (const oldField of oldEntity.fields) {
      const updated = fields.get(oldField.name);
      if (!updated || updated.type !== oldField.type) return true;
    }
  }
  return false;
}

function activeSchema(state) { return activeEntities(state); }

function schemaHash(entities) {
  return createHash('sha256').update(JSON.stringify(entities.map((entity) => ({ name: entity.name, fields: entity.fields })))).digest('hex');
}

function snapshotRowCount(snapshot) { return snapshot.records.reduce((count, entity) => count + entity.rows.length, 0); }

function captureSessionDataSnapshot(old, sourceRevisionId, targetRevisionId, oldSchema, newSchema) {
  const recordCount = oldSchema.reduce((count, entity) => count + (old.records.get(entity.name)?.length || 0), 0);
  if (recordCount > MAX_DATA_MIGRATION_RECORDS) {
    throw Object.assign(new Error(`A reversible data snapshot exceeds the safe limit (${MAX_DATA_MIGRATION_RECORDS} records or ${MAX_DATA_MIGRATION_BYTES} bytes). No schema change was applied.`), { status: 413 });
  }
  let rowBytes = 0;
  const records = oldSchema.map((entity) => ({
    entity: entity.name,
    rows: (old.records.get(entity.name) || []).map((record) => {
      const row = {
        id: record.id,
        data: Object.fromEntries(Object.entries(record).filter(([key]) => !['id', 'archived', 'version', 'createdAt', 'updatedAt'].includes(key))),
        archived: !!record.archived, version: Number(record.version) || 1, createdAt: record.createdAt || now(), updatedAt: record.updatedAt || now()
      };
      rowBytes += Buffer.byteLength(JSON.stringify(row));
      if (rowBytes > MAX_DATA_MIGRATION_BYTES) throw Object.assign(new Error(`A reversible data snapshot exceeds the safe limit (${MAX_DATA_MIGRATION_RECORDS} records or ${MAX_DATA_MIGRATION_BYTES} bytes). No schema change was applied.`), { status: 413 });
      return row;
    })
  }));
  const snapshot = { entities: oldSchema.map((entity) => entity.name), records };
  const bytes = Buffer.byteLength(JSON.stringify(snapshot));
  if (bytes > MAX_DATA_MIGRATION_BYTES) {
    throw Object.assign(new Error(`A reversible data snapshot exceeds the safe limit (${MAX_DATA_MIGRATION_RECORDS} records or ${MAX_DATA_MIGRATION_BYTES} bytes). No schema change was applied.`), { status: 413 });
  }
  return {
    id: `data_${randomUUID().replaceAll('-', '').slice(0, 20)}`, sourceRevisionId, targetRevisionId,
    sourceSchemaHash: schemaHash(oldSchema), targetSchemaHash: schemaHash(newSchema), snapshot, recordCount, createdAt: now()
  };
}

function dataMigrationInsertSql(appletId, migration) {
  return `INSERT INTO record_data_migrations(id,applet_id,source_revision_id,target_revision_id,source_schema_hash,target_schema_hash,snapshot_json,record_count,created_at) VALUES(${sqlText(migration.id)},${sqlText(appletId)},${sqlText(migration.sourceRevisionId)},${sqlText(migration.targetRevisionId)},${sqlText(migration.sourceSchemaHash)},${sqlText(migration.targetSchemaHash)},${sqlText(JSON.stringify(migration.snapshot))},${migration.recordCount},${sqlText(migration.createdAt)});`;
}

async function persistApplet(id, state, { graphSnapshot, allowDestructive = false, pinSessionId = null, appendMessages, expectedBaseRevisionId } = {}) {
  const checked = stateResponse(state);
  const threadMessages = validateAppletMessages(appendMessages, { maxCount: pinSessionId ? MAX_APPLET_MESSAGES : 10 });
  let storedGraphSnapshot = graphSnapshot || null;
  if (graphSnapshot) {
    const validation = validateFlowGraphSnapshot(graphSnapshot);
    if (!validation.valid) throw Object.assign(new Error(`Flow graph is invalid: ${validation.issues.join(' ')}`), { status: 400 });
    if (!graphMatchesFlow(graphSnapshot, checked)) throw Object.assign(new Error('Flow graph does not belong to this flow revision, screen, or action contract.'), { status: 400 });
    storedGraphSnapshot = pruneExpiredGraphSnapshot(graphSnapshot).snapshot;
  }
  const storedGraphJson = storedGraphSnapshot ? serializeGraphSnapshot(storedGraphSnapshot) : null;
  const existing = await getApplet(id);
  const existingHead = existing?.document?.branches?.[existing.document.defaultBranch] || null;
  const isExactRetry = !!existing
    && existing.name === checked.name
    && existing.summary === checked.summary
    && JSON.stringify(existing.document) === JSON.stringify(checked.document)
    && JSON.stringify(existing.bindingsByRevision) === JSON.stringify(checked.bindingsByRevision)
    && JSON.stringify(existing.entitiesByRevision) === JSON.stringify(checked.entitiesByRevision)
    && JSON.stringify(existing.themesByRevision || {}) === JSON.stringify(checked.themesByRevision || {})
    && (existing.appIcon || 'dashboard') === (checked.appIcon || 'dashboard');
  if (expectedBaseRevisionId !== undefined && (!existingHead || existingHead !== expectedBaseRevisionId && !isExactRetry)) {
    throw Object.assign(new Error('This app changed while the update was being prepared. Reload the latest app before applying this change.'), {
      status: 409,
      code: 'APP_REVISION_CONFLICT',
      currentRevisionId: existingHead,
    });
  }
  const oldSchema = existing ? activeSchema(existing) : [];
  const newSchema = activeSchema(checked);
  const destructiveSchemaChange = !!existing && hasDestructiveSchemaChange(oldSchema, newSchema);
  if (destructiveSchemaChange && !allowDestructive) {
    throw Object.assign(new Error('This change removes or changes fields that may contain saved data; confirm it in the workspace before applying.'), { status: 409 });
  }
  const timestamp = now();
  let dataMigration = null;
  const sqlPruneRecords = [];
  if (destructiveSchemaChange && allowDestructive) {
    const sourceRevisionId = existing.document.branches[existing.document.defaultBranch];
    const targetRevisionId = checked.document.branches[checked.document.defaultBranch];
    const sourceMetrics = (await sqliteQuery(`SELECT COUNT(*) AS count, COALESCE(SUM(length(CAST(data_json AS BLOB))),0) AS bytes FROM records WHERE applet_id=${sqlText(id)} AND entity IN (${oldSchema.map((entity) => sqlText(entity.name)).join(',')});`))[0] || {};
    const count = Number(sourceMetrics.count) || 0;
    const byteEstimate = Number(sourceMetrics.bytes) || 0;
    if (count > MAX_DATA_MIGRATION_RECORDS || byteEstimate > MAX_DATA_MIGRATION_BYTES) throw Object.assign(new Error(`A reversible data snapshot exceeds the safe limit (${MAX_DATA_MIGRATION_RECORDS} records or ${MAX_DATA_MIGRATION_BYTES} bytes). No schema change was applied.`), { status: 413 });
    dataMigration = {
      id: `data_${randomUUID().replaceAll('-', '').slice(0, 20)}`, sourceRevisionId, targetRevisionId,
      sourceSchemaHash: schemaHash(oldSchema), targetSchemaHash: schemaHash(newSchema),
      recordCount: count, createdAt: timestamp
    };
    const records = await Promise.all(oldSchema.map(async (entity) => ({
      entity: entity.name,
      rows: (await rowsFromSql(id, entity.name, true, MAX_DATA_MIGRATION_RECORDS + 1)).map((row) => ({
        id: row.id,
        data: Object.fromEntries(Object.entries(row).filter(([key]) => !['id','archived','version','createdAt','updatedAt'].includes(key))),
        archived: !!row.archived,
        version: Number(row.version) || 1,
        createdAt: row.createdAt || timestamp,
        updatedAt: row.updatedAt || timestamp,
      })),
    })));
    const snapshot = { entities: oldSchema.map((entity) => entity.name), records };
    if (snapshotRowCount(snapshot) !== count || Buffer.byteLength(JSON.stringify(snapshot)) > MAX_DATA_MIGRATION_BYTES) {
      throw Object.assign(new Error(`A reversible data snapshot exceeds the safe limit (${MAX_DATA_MIGRATION_RECORDS} records or ${MAX_DATA_MIGRATION_BYTES} bytes). No schema change was applied.`), { status: 413 });
    }
    dataMigration.snapshot = snapshot;
    const newByName = new Map(newSchema.map((entity) => [entity.name, entity]));
    for (const oldEntity of oldSchema) {
      const target = newByName.get(oldEntity.name);
      if (!target) continue;
      const nextFields = new Map(target.fields.map((field) => [field.name, field]));
      const removedFields = oldEntity.fields.filter((field) => nextFields.get(field.name)?.type !== field.type).map((field) => field.name);
      if (removedFields.length) {
        sqlPruneRecords.push({ entity: oldEntity.name, fields: removedFields });
      }
    }
  }
  const sql = [];
  sql.push('BEGIN IMMEDIATE;');
  const expectedDocument = existing ? JSON.stringify(existing.document) : null;
  if (expectedBaseRevisionId !== undefined) {
    sql.push(`UPDATE applets SET name=${sqlText(checked.name)},summary=${sqlText(checked.summary)},document_json=${sqlText(JSON.stringify(checked.document))},bindings_json=${sqlText(JSON.stringify(checked.bindingsByRevision))},entities_json=${sqlText(JSON.stringify(checked.entitiesByRevision))},themes_json=${sqlText(JSON.stringify(checked.themesByRevision || {}))},app_icon=${sqlText(checked.appIcon || 'dashboard')},suggested_prompts_json=${sqlText(JSON.stringify(checked.suggestedPrompts || []))},updated_at=${sqlText(timestamp)}${storedGraphSnapshot ? `,graph_json=COALESCE(${storedGraphJson ? sqlText(storedGraphJson) : 'NULL'},graph_json)` : ''} WHERE id=${sqlText(id)} AND document_json=${sqlText(expectedDocument)};`);
    // Force the transaction to roll back before migrations/messages if compare-and-swap lost.
    sql.push('INSERT INTO applets(id) SELECT NULL WHERE changes()=0;');
  } else sql.push(`INSERT INTO applets(id,name,summary,document_json,bindings_json,entities_json,themes_json,graph_json,created_at,updated_at,app_icon,suggested_prompts_json)
    VALUES(${sqlText(id)},${sqlText(checked.name)},${sqlText(checked.summary)},${sqlText(JSON.stringify(checked.document))},${sqlText(JSON.stringify(checked.bindingsByRevision))},${sqlText(JSON.stringify(checked.entitiesByRevision))},${sqlText(JSON.stringify(checked.themesByRevision || {}))},${storedGraphJson ? sqlText(storedGraphJson) : 'NULL'},${sqlText(timestamp)},${sqlText(timestamp)},${sqlText(checked.appIcon || 'dashboard')},${sqlText(JSON.stringify(checked.suggestedPrompts || []))})
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, summary=excluded.summary, document_json=excluded.document_json, bindings_json=excluded.bindings_json, entities_json=excluded.entities_json, themes_json=excluded.themes_json, app_icon=excluded.app_icon, suggested_prompts_json=excluded.suggested_prompts_json, updated_at=excluded.updated_at${storedGraphSnapshot ? ', graph_json=COALESCE(excluded.graph_json,applets.graph_json)' : ''};`);
  if (dataMigration) sql.push(await dataMigrationInsertSql(id, dataMigration));
  if (dataMigration) {
    const newByName = new Map(newSchema.map((entity) => [entity.name, entity]));
    for (const oldEntity of oldSchema) if (!newByName.has(oldEntity.name)) {
      sql.push(`DELETE FROM records WHERE applet_id=${sqlText(id)} AND entity=${sqlText(oldEntity.name)};`);
    }
    for (const set of sqlPruneRecords) {
      const rows = await sqliteQuery(`SELECT id,data_json FROM records WHERE applet_id=${sqlText(id)} AND entity=${sqlText(set.entity)};`);
      for (const row of rows) {
        const data = parseJson(row.data_json, {});
        for (const field of set.fields) delete data[field];
        sql.push(`UPDATE records SET data_json=${sqlText(JSON.stringify(data))},version=version+1,updated_at=${sqlText(timestamp)} WHERE applet_id=${sqlText(id)} AND entity=${sqlText(set.entity)} AND id=${sqlText(row.id)};`);
      }
    }
  }
  if (pinSessionId) {
    const session = getSession(pinSessionId);
    if (!session) throw Object.assign(new Error('Temporary session expired before it could be pinned.'), { status: 404 });
    for (const [entity, records] of session.records) for (const record of records) {
      const data = Object.fromEntries(Object.entries(record).filter(([key]) => !['id','archived','version','createdAt','updatedAt'].includes(key)));
      sql.push(`INSERT OR REPLACE INTO records(applet_id,entity,id,data_json,archived,version,created_at,updated_at) VALUES(${sqlText(id)},${sqlText(entity)},${sqlText(record.id)},${sqlText(JSON.stringify(data))},${sqlInt(record.archived)},${Math.max(1, Number(record.version) || 1)},${sqlText(record.createdAt || timestamp)},${sqlText(record.updatedAt || timestamp)});`);
    }
    for (const receipt of session.receipts?.values?.() || []) {
      sql.push(`INSERT OR IGNORE INTO action_receipts(applet_id,invocation_id,revision_id,event,screen_id,component_id,contract_version,contract_hash,operation,status,error_status,resource_id,claim_token,created_at,updated_at) VALUES(${sqlText(id)},${sqlText(receipt.invocationId)},${sqlText(receipt.revisionId)},${sqlText(receipt.event)},${sqlText(receipt.screenId || '')},${sqlText(receipt.componentId || '')},${receipt.contractVersion},${sqlText(receipt.contractHash)},${sqlText(receipt.operation)},${sqlText(receipt.status)},${receipt.errorStatus ?? 'NULL'},${receipt.resourceId ? sqlText(receipt.resourceId) : 'NULL'},${receipt.claimToken ? sqlText(receipt.claimToken) : 'NULL'},${sqlText(receipt.createdAt)},${sqlText(receipt.updatedAt)});`);
    }
    for (const migration of session.dataMigrations || []) sql.push(dataMigrationInsertSql(id, migration));
    sql.push(`UPDATE task_contexts SET owner_kind='applet',version=version+1,updated_at=${sqlText(timestamp)} WHERE owner_kind='session' AND owner_id=${sqlText(pinSessionId)};`);
  }
  sql.push(...await appletMessageInsertSql(id, threadMessages));
  sql.push('COMMIT;');
  try {
    await sqliteQuery(sql.join('\n'));
  } catch (error) {
    if (expectedBaseRevisionId !== undefined && (error?.code === 'SQLITE_CONSTRAINT_NOTNULL' || error?.code === '23502')) {
      const latest = await getApplet(id);
      const latestDocument = latest ? JSON.stringify(latest.document) : null;
      if (latestDocument === expectedDocument) throw error;
      throw Object.assign(new Error('This app changed while the update was being saved. Reload the latest app before applying this change.'), {
        status: 409,
        code: 'APP_REVISION_CONFLICT',
        currentRevisionId: latest?.document?.branches?.[latest.document.defaultBranch] || null,
      });
    }
    throw error;
  }
  savedFlowSearchCache.clear();
  if (pinSessionId) ephemeralSessions().delete(pinSessionId);
  return getApplet(id);
}

function saveEphemeralSession(id, state, { create = false, allowDestructive = false, expectedBaseRevisionId } = {}) {
  const checked = stateResponse(state);
  const old = getSession(id);
  if (create && old) throw Object.assign(new Error('Session id already exists.'), { status: 409 });
  if (!create && !old) throw Object.assign(new Error('Temporary session was not found.'), { status: 404 });
  if (expectedBaseRevisionId !== undefined && old.state.document.branches[old.state.document.defaultBranch] !== expectedBaseRevisionId) {
    throw Object.assign(new Error('This app changed while the update was being prepared. Reload the latest app before applying this change.'), { status: 409, code: 'APP_REVISION_CONFLICT', currentRevisionId: old.state.document.branches[old.state.document.defaultBranch] });
  }
  const oldSchema = old ? activeSchema(old.state) : [];
  const newSchema = activeSchema(checked);
  const destructiveSchemaChange = !!old && hasDestructiveSchemaChange(oldSchema, newSchema);
  if (destructiveSchemaChange && !allowDestructive) throw Object.assign(new Error('This change removes or changes fields that may contain session data; confirm it in the workspace before applying.'), { status: 409 });
  const records = old ? structuredClone(old.records) : new Map(checked.entitiesByRevision[checked.document.branches[checked.document.defaultBranch]].map((entity) => [entity.name, []]));
  const dataMigrations = [...(old?.dataMigrations || [])];
  if (destructiveSchemaChange) dataMigrations.push(captureSessionDataSnapshot(
    old,
    old.state.document.branches[old.state.document.defaultBranch],
    checked.document.branches[checked.document.defaultBranch],
    oldSchema,
    newSchema
  ));
  for (const entity of newSchema) if (!records.has(entity.name)) records.set(entity.name, []);
  if (destructiveSchemaChange) {
    const nextByName = new Map(newSchema.map((entity) => [entity.name, entity]));
    for (const oldEntity of oldSchema) {
      const next = nextByName.get(oldEntity.name);
      if (!next) { records.delete(oldEntity.name); continue; }
      const keep = new Set(next.fields.map((field) => field.name));
      records.set(oldEntity.name, (records.get(oldEntity.name) || []).map((record) => ({
        ...Object.fromEntries(Object.entries(record).filter(([key]) => ['id', 'archived', 'version', 'createdAt', 'updatedAt'].includes(key) || keep.has(key)))
      })));
    }
  }
  ephemeralSessions().set(id, { state: checked, records, receipts: old?.receipts || new Map(), dataMigrations });
  return { state: checked, createdAt: old?.createdAt || now(), updatedAt: now() };
}

function migrationMetadata(migration, currentHash) {
  return {
    id: migration.id,
    sourceRevisionId: migration.sourceRevisionId,
    targetRevisionId: migration.targetRevisionId,
    sourceSchemaHash: migration.sourceSchemaHash,
    targetSchemaHash: migration.targetSchemaHash,
    recordCount: migration.recordCount,
    createdAt: migration.createdAt,
    compatible: migration.sourceSchemaHash === currentHash
  };
}

async function listDataMigrations(scope) {
  const currentHash = schemaHash(activeSchema(scope.state));
  if (scope.kind === 'session') return (scope.dataMigrations || []).slice().reverse().map((migration) => migrationMetadata(migration, currentHash));
  return (await sqliteQuery(`SELECT id,source_revision_id,target_revision_id,source_schema_hash,target_schema_hash,record_count,created_at FROM record_data_migrations WHERE applet_id=${sqlText(scope.id)} ORDER BY created_at DESC,id DESC;`)).map((row) => migrationMetadata({
    id: row.id, sourceRevisionId: row.source_revision_id, targetRevisionId: row.target_revision_id,
    sourceSchemaHash: row.source_schema_hash, targetSchemaHash: row.target_schema_hash,
    recordCount: Number(row.record_count) || 0, createdAt: row.created_at
  }, currentHash));
}

function checkedMigrationSnapshot(snapshot, migration, entities) {
  if (!snapshot || !Array.isArray(snapshot.entities) || !Array.isArray(snapshot.records) || !snapshot.entities.every((entity) => typeof entity === 'string')) {
    throw Object.assign(new Error('The saved data snapshot is malformed.'), { status: 500 });
  }
  const expectedEntities = entities.map((entity) => entity.name);
  if (JSON.stringify(snapshot.entities) !== JSON.stringify(expectedEntities) || snapshot.records.length !== expectedEntities.length || !snapshot.records.every((entry, index) => entry?.entity === expectedEntities[index] && Array.isArray(entry.rows))) {
    throw Object.assign(new Error('This data snapshot does not match the selected schema revision.'), { status: 409 });
  }
  const count = snapshotRowCount(snapshot);
  if (count !== migration.recordCount || count > MAX_DATA_MIGRATION_RECORDS || Buffer.byteLength(JSON.stringify(snapshot)) > MAX_DATA_MIGRATION_BYTES) {
    throw Object.assign(new Error('The saved data snapshot failed its integrity or size check.'), { status: 500 });
  }
  for (const entry of snapshot.records) {
    const seenIds = new Set();
    for (const row of entry.rows) {
      if (!row || typeof row.id !== 'string' || seenIds.has(row.id) || !row.data || typeof row.data !== 'object' || Array.isArray(row.data) || Object.keys(row.data).some((key) => ['id', 'archived', 'version', 'createdAt', 'updatedAt'].includes(key)) || !Number.isSafeInteger(row.version) || row.version < 1) {
        throw Object.assign(new Error('The saved data snapshot contains an invalid or duplicate record.'), { status: 500 });
      }
      seenIds.add(row.id);
    }
  }
  return snapshot;
}

function restoreSessionData(session, migrationId, body) {
  const migration = (session.dataMigrations || []).find((item) => item.id === migrationId);
  if (!migration) throw Object.assign(new Error('Data snapshot was not found.'), { status: 404 });
  const entities = activeSchema(session.state);
  const currentHash = schemaHash(entities);
  if (migration.sourceSchemaHash !== currentHash) throw Object.assign(new Error('Restore the compatible flow revision first. Data restoration never changes the UI or flow schema.'), { status: 409 });
  if (body?.confirm !== true || body.expectedSchemaHash !== currentHash) throw Object.assign(new Error('Explicit confirmation and the current schema hash are required.'), { status: 409 });
  const snapshot = checkedMigrationSnapshot(migration.snapshot, migration, entities);
  const currentVersions = new Map();
  for (const [entity, rows] of session.records) for (const row of rows) currentVersions.set(`${entity}\u0000${row.id}`, Number(row.version) || 0);
  const restored = new Map(snapshot.entities.map((entity) => [entity, []]));
  const timestamp = now();
  for (const group of snapshot.records) for (const row of group.rows) {
    const version = Math.max(row.version, currentVersions.get(`${group.entity}\u0000${row.id}`) || 0) + 1;
    restored.get(group.entity).push({ id: row.id, ...row.data, archived: !!row.archived, version, createdAt: row.createdAt, updatedAt: timestamp });
  }
  session.records = restored;
  return { restored: true, recordCount: snapshotRowCount(snapshot), updatedAt: timestamp };
}

async function restoreAppletData(scope, migrationId, body) {
  const migration = (await sqliteQuery(`SELECT id,source_revision_id,target_revision_id,source_schema_hash,target_schema_hash,snapshot_json,record_count,created_at FROM record_data_migrations WHERE id=${sqlText(migrationId)} AND applet_id=${sqlText(scope.id)} LIMIT 1;`))[0];
  if (!migration) throw Object.assign(new Error('Data snapshot was not found.'), { status: 404 });
  const entities = activeSchema(scope.state);
  const currentHash = schemaHash(entities);
  if (migration.source_schema_hash !== currentHash) throw Object.assign(new Error('Restore the compatible flow revision first. Data restoration never changes the UI or flow schema.'), { status: 409 });
  if (body?.confirm !== true || body.expectedSchemaHash !== currentHash) throw Object.assign(new Error('Explicit confirmation and the current schema hash are required.'), { status: 409 });
  const metadata = {
    id: migration.id, sourceRevisionId: migration.source_revision_id, targetRevisionId: migration.target_revision_id,
    sourceSchemaHash: migration.source_schema_hash, targetSchemaHash: migration.target_schema_hash,
    recordCount: Number(migration.record_count) || 0, createdAt: migration.created_at
  };
  const snapshot = checkedMigrationSnapshot(parseJson(migration.snapshot_json, null), metadata, entities);
  const timestamp = now();
  const sql = ['BEGIN IMMEDIATE;', `CREATE TEMP TABLE restore_record_versions AS SELECT entity,id,version FROM records WHERE applet_id=${sqlText(scope.id)};`, `DELETE FROM records WHERE applet_id=${sqlText(scope.id)};`];
  for (const group of snapshot.records) for (const row of group.rows) {
    const currentVersion = `(SELECT version FROM restore_record_versions WHERE entity=${sqlText(group.entity)} AND id=${sqlText(row.id)})`;
    const version = workspaceDatabasePool()
      ? `GREATEST(${row.version},COALESCE(${currentVersion},0))+1`
      : `MAX(${row.version},COALESCE(${currentVersion},0))+1`;
    sql.push(`INSERT INTO records(applet_id,entity,id,data_json,archived,version,created_at,updated_at) SELECT ${sqlText(scope.id)},${sqlText(group.entity)},${sqlText(row.id)},${sqlText(JSON.stringify(row.data))},${sqlInt(row.archived)},${version},${sqlText(row.createdAt || timestamp)},${sqlText(timestamp)};`);
  }
  sql.push('DROP TABLE restore_record_versions;');
  sql.push('COMMIT;');
  await sqliteWrite(sql.join('\n'));
  return { restored: true, recordCount: snapshotRowCount(snapshot), updatedAt: timestamp };
}

async function forgetDataMigration(scope, migrationId) {
  if (scope.kind === 'session') {
    const before = (scope.dataMigrations || []).length;
    scope.dataMigrations = (scope.dataMigrations || []).filter((item) => item.id !== migrationId);
    return scope.dataMigrations.length < before;
  }
  return Number((await sqliteQuery(`DELETE FROM record_data_migrations WHERE id=${sqlText(migrationId)} AND applet_id=${sqlText(scope.id)}; SELECT changes() AS changed;`))[0]?.changed) === 1;
}

function schemaFor(scope, revisionId, entityName) {
  const entity = activeEntities(scope.state, revisionId).find((candidate) => candidate.name === entityName);
  if (!entity) throw Object.assign(new Error(`Entity '${entityName}' is not available in this flow revision.`), { status: 400 });
  return entity;
}

function noteReceiptCompleted(scope, receipt, resourceId, timestamp = now()) {
  if (!receipt) return;
  Object.assign(receipt, { status: 'completed', resourceId, errorStatus: null, updatedAt: timestamp });
  if (scope.kind === 'session') scope.receipts.set(receipt.invocationId, receipt);
}

function receiptCompletionSql(scope, receipt, resourceId, timestamp) {
  if (!receipt || scope.kind !== 'applet') return '';
  return `UPDATE action_receipts SET status='completed',error_status=NULL,resource_id=${sqlText(resourceId)},updated_at=${sqlText(timestamp)} WHERE applet_id=${sqlText(scope.id)} AND invocation_id=${sqlText(receipt.invocationId)} AND changes()=1;`;
}

async function newRecord(scope, entity, input, receipt = null) {
  const checked = validateRecordInput(entity, input);
  if (!checked.valid) throw Object.assign(new Error(checked.issues.join(' ')), { status: 400 });
  const timestamp = now();
  const record = { id: `rec_${randomUUID().replaceAll('-', '').slice(0, 20)}`, ...checked.data, archived: false, version: 1, createdAt: timestamp, updatedAt: timestamp };
  if (scope.kind === 'session') scope.records.get(entity.name).push(record);
  else await sqliteWrite(`BEGIN IMMEDIATE; INSERT INTO records(applet_id,entity,id,data_json,archived,version,created_at,updated_at) VALUES(${sqlText(scope.id)},${sqlText(entity.name)},${sqlText(record.id)},${sqlText(JSON.stringify(checked.data))},0,1,${sqlText(timestamp)},${sqlText(timestamp)}); ${receiptCompletionSql(scope, receipt, record.id, timestamp)} COMMIT;`);
  noteReceiptCompleted(scope, receipt, record.id, timestamp);
  return record;
}

async function updateRecord(scope, entity, input, id, expectedVersion, receipt = null) {
  if (!id || typeof id !== 'string') throw Object.assign(new Error('An id is required to update this record.'), { status: 400 });
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw Object.assign(new Error('Reload this record before saving; its current resource version is required.'), { status: 428 });
  const partial = validateRecordInput(entity, input, { partial: true });
  if (!partial.valid) throw Object.assign(new Error(partial.issues.join(' ')), { status: 400 });
  const existing = (await rowsFor(scope, entity.name, true)).find((record) => record.id === id);
  if (!existing) throw Object.assign(new Error('Record was not found.'), { status: 404 });
  if (existing.version !== expectedVersion) throw Object.assign(new Error('This record changed since it was loaded. Reload it before saving.'), { status: 409, currentVersion: existing.version });
  const data = Object.fromEntries(Object.entries(existing).filter(([key]) => !['id','archived','version','createdAt','updatedAt'].includes(key)));
  Object.assign(data, partial.data);
  const full = validateRecordInput(entity, data);
  if (!full.valid) throw Object.assign(new Error(full.issues.join(' ')), { status: 400 });
  const timestamp = now();
  const record = { id, ...full.data, archived: existing.archived, version: existing.version + 1, createdAt: existing.createdAt, updatedAt: timestamp };
  if (scope.kind === 'session') {
    const rows = scope.records.get(entity.name);
    rows[rows.findIndex((row) => row.id === id)] = record;
    noteReceiptCompleted(scope, receipt, record.id, timestamp);
  } else {
    const changed = (await sqliteQuery(`BEGIN IMMEDIATE; UPDATE records SET data_json=${sqlText(JSON.stringify(full.data))},version=version+1,updated_at=${sqlText(timestamp)} WHERE applet_id=${sqlText(scope.id)} AND entity=${sqlText(entity.name)} AND id=${sqlText(id)} AND version=${expectedVersion}; ${receiptCompletionSql(scope, receipt, id, timestamp)} SELECT changes() AS changed; COMMIT;`))[0]?.changed;
    if (Number(changed) !== 1) throw Object.assign(new Error('This record changed while it was being saved. Reload it before saving.'), { status: 409 });
    noteReceiptCompleted(scope, receipt, record.id, timestamp);
  }
  return record;
}

async function archiveRecord(scope, entity, id, expectedVersion, receipt = null) {
  if (!id || typeof id !== 'string') throw Object.assign(new Error('An id is required to archive this record.'), { status: 400 });
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw Object.assign(new Error('Reload this record before archiving; its current resource version is required.'), { status: 428 });
  const record = (await rowsFor(scope, entity.name, true)).find((row) => row.id === id);
  if (!record) throw Object.assign(new Error('Record was not found.'), { status: 404 });
  if (record.version !== expectedVersion) throw Object.assign(new Error('This record changed since it was loaded. Reload it before archiving.'), { status: 409, currentVersion: record.version });
  const timestamp = now();
  if (scope.kind === 'session') {
    const rows = scope.records.get(entity.name); const index = rows.findIndex((row) => row.id === id);
    rows[index] = { ...record, archived: true, version: record.version + 1, updatedAt: timestamp };
    noteReceiptCompleted(scope, receipt, record.id, timestamp);
  } else {
    const changed = (await sqliteQuery(`BEGIN IMMEDIATE; UPDATE records SET archived=1,version=version+1,updated_at=${sqlText(timestamp)} WHERE applet_id=${sqlText(scope.id)} AND entity=${sqlText(entity.name)} AND id=${sqlText(id)} AND version=${expectedVersion}; ${receiptCompletionSql(scope, receipt, id, timestamp)} SELECT changes() AS changed; COMMIT;`))[0]?.changed;
    if (Number(changed) !== 1) throw Object.assign(new Error('This record changed while it was being archived. Reload it before trying again.'), { status: 409 });
    noteReceiptCompleted(scope, receipt, record.id, timestamp);
  }
  return { archived: true, id, version: record.version + 1 };
}

function filterRows(rows, binding, values, entity) {
  const query = typeof values._query === 'string' ? values._query.trim().toLocaleLowerCase() : '';
  const filterFields = binding.filterFields?.length ? binding.filterFields : (entity?.fields || []).map((field) => field.name);
  return rows.filter((row) => {
    if (query && !filterFields.some((field) => String(row[field] ?? '').toLocaleLowerCase().includes(query))) return false;
    for (const field of filterFields) {
      const requested = values[field];
      if (requested !== undefined && requested !== null && String(requested).trim() && !String(row[field] ?? '').toLocaleLowerCase().includes(String(requested).trim().toLocaleLowerCase())) return false;
    }
    return true;
  });
}

function csvEscape(value) { return `"${String(value ?? '').replaceAll('"', '""')}"`; }

function actionContract(binding, entity) {
  const fields = entity?.fields?.map(({ name, type, required }) => ({ name, type, required: !!required })) || [];
  const reportFilterFields = binding.filterFields?.length ? binding.filterFields : (entity?.fields || []).map((field) => field.name);
  const resourceIdField = binding.idField || 'id';
  const connectorInput = CONNECTOR_ACTION_INPUTS[binding.operation] || [];
  const input = CONNECTOR_OPERATIONS.has(binding.operation) ? { fields: connectorInput.map((name) => ({ name, type: ['limit', 'pageSize'].includes(name) ? 'integer' : 'string', required: false })) }
    : binding.operation === 'ai.run' ? { type: 'json-schema', schema: binding.aiTask?.inputSchema || {} }
    : binding.operation === 'create' || binding.operation === 'google_calendar.create' ? { fields }
    : binding.operation === 'update' ? { fields: [...fields.map((field) => ({ ...field, required: false })), { name: resourceIdField, type: 'string', required: true }, { name: 'expectedVersion', type: 'integer', required: true }] }
      : binding.operation === 'archive' ? { fields: [{ name: resourceIdField, type: 'string', required: true }, { name: 'expectedVersion', type: 'integer', required: true }] }
        : binding.operation === 'get' || binding.operation === 'google_tasks.get' || binding.operation === 'google_tasks.complete' ? { fields: [{ name: resourceIdField, type: 'string', required: true }] }
          : binding.operation === 'report' || binding.operation === 'export' ? { fields: [...new Set(reportFilterFields)].map((name) => ({ name, type: 'string', required: false })).concat({ name: '_query', type: 'string', required: false }, ...(binding.query ? [{ name: '_reportOffset', type: 'integer', required: false }] : [])) }
            : { fields: [] };
  const output = CONNECTOR_OPERATIONS.has(binding.operation) ? { type: 'array', items: 'record', entity: binding.entity, provider: PROVIDER_BY_OPERATION.get(binding.operation), operation: binding.operation }
    : binding.operation === 'ai.run' ? { type: 'json-schema', schema: binding.aiTask?.outputSchema || {} }
    : binding.query ? { type: binding.operation === 'export' ? 'csv-export' : 'array', fields: reportFields(binding.query, entity), sourceEntity: binding.entity } : binding.operation === 'list' || binding.operation === 'report' || binding.operation === 'google_calendar.list' || binding.operation === 'google_tasks.list' ? { type: 'array', items: 'record', entity: binding.entity }
    : binding.operation === 'get' || binding.operation === 'create' || binding.operation === 'update' || binding.operation === 'google_calendar.create' || binding.operation === 'google_tasks.get' || binding.operation === 'google_tasks.complete' ? { type: 'record', entity: binding.entity, ...(GOOGLE_OPERATIONS.has(binding.operation) ? {} : { resourceVersion: 'monotonic-integer' }) }
      : binding.operation === 'archive' ? { type: 'archive-receipt', resourceVersion: 'monotonic-integer' }
        : binding.operation === 'export' ? { type: 'csv-export' } : { type: 'accepted' };
  const google = GOOGLE_OPERATIONS.has(binding.operation);
  const connectedProvider = CONNECTOR_OPERATIONS.has(binding.operation);
  const providerScope = binding.operation.startsWith('google_calendar.') ? GOOGLE_CONNECTOR_SCOPES[0] : binding.operation.startsWith('google_tasks.') ? GOOGLE_CONNECTOR_SCOPES[1] : null;
  const contract = {
    version: ACTION_CONTRACT_VERSION,
    event: binding.event,
    operation: binding.operation,
    entity: binding.entity || null,
    effect: { kind: MUTATING_OPERATIONS.has(binding.operation) ? 'write' : binding.operation === 'none' ? 'none' : 'read', resource: google ? binding.operation.startsWith('google_calendar.') ? 'google.calendar.primary.events' : 'google.tasks.default' : connectedProvider ? `${PROVIDER_BY_OPERATION.get(binding.operation)}:${binding.operation}` : entity ? 'workspace.local-records' : binding.operation === 'ai.run' ? 'host-configured-llm' : null },
    input,
    output,
    ...(binding.query ? { query: binding.query, resultKey: binding.resultKey } : {}),
    filterFields: ['report', 'export'].includes(binding.operation) ? reportFilterFields : binding.filterFields || [],
    authorization: google
      ? { scope: providerScope, permission: binding.operation, connectedProviderAccess: true, requiresUserApprovalForWrites: GOOGLE_WRITE_OPERATIONS.has(binding.operation) }
      : connectedProvider
        ? { scope: 'verified-user-provider-consent', permission: binding.operation, provider: PROVIDER_BY_OPERATION.get(binding.operation), connectedProviderAccess: true, requiresUserApprovalForWrites: false }
      : { scope: 'loopback-user-local-workspace', permission: 'validated-host-binding', connectedProviderAccess: false }
  };
  return {
    contract,
    hash: createHash('sha256').update(JSON.stringify(contract)).digest('hex')
  };
}

function safeReceipt(receipt) {
  if (!receipt) return null;
  return {
    invocationId: receipt.invocationId,
    revisionId: receipt.revisionId,
    event: receipt.event,
    screenId: receipt.screenId || undefined,
    componentId: receipt.componentId || undefined,
    contractVersion: Number(receipt.contractVersion),
    contractHash: receipt.contractHash,
    operation: receipt.operation,
    status: ACTION_RECEIPT_STATES.has(receipt.status) ? receipt.status : 'unknown',
    errorStatus: receipt.errorStatus ? Number(receipt.errorStatus) : undefined,
    resourceId: receipt.resourceId || undefined,
    createdAt: receipt.createdAt,
    updatedAt: receipt.updatedAt
  };
}

async function readActionReceipt(scope, invocationId) {
  if (scope.kind === 'session') return scope.receipts.get(invocationId) || null;
  const row = (await sqliteQuery(`SELECT invocation_id,revision_id,event,screen_id,component_id,contract_version,contract_hash,operation,status,error_status,resource_id,claim_token,created_at,updated_at FROM action_receipts WHERE applet_id=${sqlText(scope.id)} AND invocation_id=${sqlText(invocationId)} LIMIT 1;`))[0];
  if (!row) return null;
  return {
    invocationId: row.invocation_id, revisionId: row.revision_id, event: row.event, screenId: row.screen_id, componentId: row.component_id,
    contractVersion: Number(row.contract_version), contractHash: row.contract_hash, operation: row.operation,
    status: row.status, errorStatus: row.error_status ? Number(row.error_status) : null, claimToken: row.claim_token,
    resourceId: row.resource_id, createdAt: row.created_at, updatedAt: row.updated_at
  };
}

async function listPendingActionReceipts(scope) {
  const receipts = scope.kind === 'session'
    ? [...scope.receipts.values()].filter((receipt) => ['started', 'unknown'].includes(receipt.status)).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)).slice(0, 50)
    : (await sqliteQuery(`SELECT invocation_id,revision_id,event,screen_id,component_id,contract_version,contract_hash,operation,status,error_status,resource_id,claim_token,created_at,updated_at FROM action_receipts WHERE applet_id=${sqlText(scope.id)} AND status IN ('started','unknown') ORDER BY updated_at DESC LIMIT 50;`)).map((row) => ({
      invocationId: row.invocation_id, revisionId: row.revision_id, event: row.event, screenId: row.screen_id, componentId: row.component_id,
      contractVersion: Number(row.contract_version), contractHash: row.contract_hash, operation: row.operation, status: row.status,
      errorStatus: row.error_status ? Number(row.error_status) : null, resourceId: row.resource_id, claimToken: row.claim_token,
      createdAt: row.created_at, updatedAt: row.updated_at
    }));
  return receipts.map(safeReceipt);
}

async function resolveActionReceipt(scope, invocationId, decision) {
  if (!['confirm-completed', 'confirm-not-applied', 'reconcile-google'].includes(decision)) throw Object.assign(new Error('Choose confirm-completed, confirm-not-applied, or reconcile-google.'), { status: 400 });
  const receipt = await readActionReceipt(scope, invocationId);
  if (!receipt) throw Object.assign(new Error('Action receipt was not found.'), { status: 404 });
  if (GOOGLE_WRITE_OPERATIONS.has(receipt.operation)) {
    if (decision !== 'reconcile-google') throw Object.assign(new Error('Google writes must be reconciled with the provider, not manually confirmed from local workspace data.'), { status: 403 });
    if (!['started', 'unknown'].includes(receipt.status)) throw Object.assign(new Error('Only started or unknown receipts can be reconciled.'), { status: 409 });
    if (activeProviderWrites.has(`${currentDatabasePath()}:${scope.kind}:${scope.id}:${invocationId}`)) throw Object.assign(new Error('The provider write is still running. Check this receipt again after the action request returns.'), { status: 409, outcomeUnknown: true, receipt: safeReceipt(receipt) });
    const result = await currentGoogleConnector().reconcileWrite(receipt.operation, receipt);
    if (result.status === 'unknown') throw Object.assign(new Error('Google could not verify whether this write completed. The action remains held; do not create a new request yet.'), { status: 409, outcomeUnknown: true, receipt: safeReceipt(receipt) });
    await updateActionReceipt(scope, receipt, { status: result.status === 'completed' ? 'completed' : 'failed', errorStatus: result.status === 'completed' ? null : 409, resourceId: result.result?.id || receipt.resourceId });
    return { receipt: safeReceipt(receipt), result: result.result || null };
  }
  if (!['confirm-completed', 'confirm-not-applied'].includes(decision)) throw Object.assign(new Error('Choose confirm-completed or confirm-not-applied.'), { status: 400 });
  if (!['started', 'unknown'].includes(receipt.status)) throw Object.assign(new Error('Only started or unknown receipts can be manually reconciled.'), { status: 409 });
  const completed = decision === 'confirm-completed';
  await updateActionReceipt(scope, receipt, { status: completed ? 'completed' : 'failed', errorStatus: completed ? null : 409 });
  return safeReceipt(receipt);
}

async function reserveActionReceipt(scope, body, binding, contractHash) {
  const invocationId = body.invocationId;
  if (typeof invocationId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(invocationId)) {
    throw Object.assign(new Error('A valid invocation ID is required for this write.'), { status: 400 });
  }
  const timestamp = now();
  const claimToken = randomUUID();
  const resourceId = binding.operation === 'google_calendar.create'
    ? googleCalendarEventId(invocationId)
    : binding.operation === 'google_tasks.complete' ? body.values?.[binding.idField || 'id'] : null;
  const proposed = {
    invocationId, revisionId: body.revisionId, event: body.event, screenId: typeof body.screenId === 'string' ? body.screenId : '', componentId: typeof body.componentId === 'string' ? body.componentId : '', contractVersion: ACTION_CONTRACT_VERSION,
    contractHash, operation: binding.operation, status: 'started', errorStatus: null, resourceId,
    claimToken, createdAt: timestamp, updatedAt: timestamp
  };
  if (scope.kind === 'session') {
    const previous = scope.receipts.get(invocationId);
    if (previous) return { owned: false, receipt: previous };
    scope.receipts.set(invocationId, proposed);
    return { owned: true, receipt: proposed };
  }
  await sqliteWrite(`INSERT OR IGNORE INTO action_receipts(applet_id,invocation_id,revision_id,event,screen_id,component_id,contract_version,contract_hash,operation,status,resource_id,claim_token,created_at,updated_at) VALUES(${sqlText(scope.id)},${sqlText(invocationId)},${sqlText(proposed.revisionId)},${sqlText(proposed.event)},${sqlText(proposed.screenId)},${sqlText(proposed.componentId)},${proposed.contractVersion},${sqlText(contractHash)},${sqlText(binding.operation)},'started',${resourceId ? sqlText(resourceId) : 'NULL'},${sqlText(claimToken)},${sqlText(timestamp)},${sqlText(timestamp)});`);
  const receipt = await readActionReceipt(scope, invocationId);
  if (!receipt) throw Object.assign(new Error('The write receipt reservation could not be confirmed.'), { status: 500, outcomeUnknown: true });
  return { owned: receipt?.claimToken === claimToken, receipt };
}

async function updateActionReceipt(scope, receipt, updates) {
  Object.assign(receipt, updates, { updatedAt: now() });
  if (scope.kind === 'session') {
    scope.receipts.set(receipt.invocationId, receipt);
    return;
  }
  await sqliteWrite(`UPDATE action_receipts SET status=${sqlText(receipt.status)},error_status=${receipt.errorStatus ?? 'NULL'},resource_id=${receipt.resourceId ? sqlText(receipt.resourceId) : 'NULL'},updated_at=${sqlText(receipt.updatedAt)} WHERE applet_id=${sqlText(scope.id)} AND invocation_id=${sqlText(receipt.invocationId)};`);
}

async function replayedActionResult(scope, entity, binding, receipt, revisionId) {
  let result = null;
  if (GOOGLE_OPERATIONS.has(binding.operation)) {
    if (binding.operation === 'google_calendar.create') result = await currentGoogleConnector().getCalendarEvent(receipt.resourceId);
    else if (binding.operation === 'google_tasks.get' || binding.operation === 'google_tasks.complete') result = await currentGoogleConnector().getTask(receipt.resourceId);
    else if (binding.operation === 'google_calendar.list') result = await currentGoogleConnector().listCalendarEvents();
    else if (binding.operation === 'google_tasks.list') result = await currentGoogleConnector().listTasks();
  } else if (receipt.resourceId && entity) result = (await rowsFor(scope, entity.name, true)).find((row) => row.id === receipt.resourceId) || null;
  if (binding.operation === 'archive') result = { archived: true, id: receipt.resourceId };
  return { result, viewModel: await getViewModel(scope, revisionId), contractVersion: ACTION_CONTRACT_VERSION, replayed: true, receipt: safeReceipt(receipt) };
}

function validateGoogleActionValues(binding, entity, values) {
  if (['google_calendar.list', 'google_tasks.list'].includes(binding.operation)) {
    if (Object.keys(values).length) throw Object.assign(new Error(`${binding.operation} does not accept action input fields.`), { status: 400 });
    return;
  }
  if (binding.operation === 'google_calendar.create') {
    const checked = validateRecordInput(entity, values);
    if (!checked.valid) throw Object.assign(new Error(`Google Calendar event input is invalid: ${checked.issues.join(' ')}`), { status: 400 });
    return;
  }
  if (['google_tasks.get', 'google_tasks.complete'].includes(binding.operation)) {
    const idField = binding.idField || 'id';
    if (Object.keys(values).some((key) => key !== idField) || typeof values[idField] !== 'string' || !values[idField].trim() || values[idField].length > 256) {
      throw Object.assign(new Error('Google Tasks action needs only a valid provider resource id.'), { status: 400 });
    }
  }
}

function validateConnectorActionValues(operation, values) {
  const allowed = CONNECTOR_ACTION_INPUTS[operation] || [];
  if (Object.keys(values).some((key) => !allowed.includes(key))) throw Object.assign(new Error(`${operation} received unsupported input fields.`), { status: 400, code: 'INVALID_ARGUMENT' });
  for (const key of Object.keys(values)) {
    const value = values[key];
    if (['limit', 'pageSize'].includes(key)) {
      if (!Number.isSafeInteger(value) || value < 1 || value > 100) throw Object.assign(new Error(`${key} must be an integer from 1 to 100.`), { status: 400, code: 'INVALID_ARGUMENT' });
    } else if (typeof value !== 'string' || value.length > (key === 'jql' || key === 'path' ? 4096 : 2048)) {
      throw Object.assign(new Error(`${key} must be bounded text.`), { status: 400, code: 'INVALID_ARGUMENT' });
    }
  }
}

async function executeAction(scope, body, providerOptions = {}) {
  if (!body || typeof body.event !== 'string' || !body.values || typeof body.values !== 'object' || Array.isArray(body.values)) throw Object.assign(new Error('Action event and value object are required.'), { status: 400 });
  const headRevisionId = scope.state.document.branches[scope.state.document.defaultBranch];
  if (body.revisionId !== headRevisionId) throw Object.assign(new Error('This action came from a stale flow revision. Refresh the current screen before submitting.'), { status: 409 });
  const revision = activeRevision(scope.state, body.revisionId);
  if (!revision) throw Object.assign(new Error('Flow revision was not found.'), { status: 400 });
  const binding = activeBindings(scope.state, revision.id).find((candidate) => candidate.event === body.event);
  if (!binding) throw Object.assign(new Error(`Action '${body.event}' is not registered in the active flow revision.`), { status: 403 });
  const values = body.values;
  const externalConnectorAction = CONNECTOR_OPERATIONS.has(binding.operation);
  const entity = ['none', 'ai.run'].includes(binding.operation) ? null : schemaFor(scope, revision.id, binding.entity);
  const { contract, hash: contractHash } = actionContract(binding, entity);
  if (binding.operation === 'none') return { result: { accepted: true }, viewModel: await getViewModel(scope, revision.id), contract, contractVersion: ACTION_CONTRACT_VERSION };
  if (externalConnectorAction) {
    validateConnectorActionValues(binding.operation, values);
    if (!currentProviderCapabilities().includes(binding.operation)) throw Object.assign(new Error(`Connect ${PROVIDER_BY_OPERATION.get(binding.operation)} with this account before using the action.`), { status: 403, code: 'CONNECTOR_NOT_CONNECTED' });
  } else if (GOOGLE_OPERATIONS.has(binding.operation)) validateGoogleActionValues(binding, entity, values);
  else if (binding.operation === 'ai.run') {
    if (!binding.aiTask || typeof binding.aiTask !== 'object') throw Object.assign(new Error('The AI task contract is unavailable.'), { status: 409 });
  }
  else validateGenericActionInput(binding, entity, values);
  if (GOOGLE_WRITE_OPERATIONS.has(binding.operation) && scope.kind !== 'applet') throw Object.assign(new Error('Pin this interface before sending a write to Google so its receipt can be reconciled after a restart.'), { status: 409 });

  let claim = null;
  if (MUTATING_OPERATIONS.has(binding.operation)) {
    claim = await reserveActionReceipt(scope, body, binding, contractHash);
    const receipt = claim.receipt;
    if (!claim.owned) {
      if (receipt.event !== body.event || receipt.revisionId !== revision.id || receipt.contractHash !== contractHash || receipt.contractVersion !== ACTION_CONTRACT_VERSION) {
        throw Object.assign(new Error('This invocation ID is already assigned to a different action contract.'), { status: 409 });
      }
      if (receipt.status === 'completed') return replayedActionResult(scope, entity, binding, receipt, revision.id);
      if (receipt.status === 'failed') throw Object.assign(new Error('This action invocation already failed. Submit a new action to retry it.'), { status: receipt.errorStatus || 409, receipt: safeReceipt(receipt) });
      throw Object.assign(new Error('This action is still running or its outcome needs reconciliation. Check its receipt before retrying.'), { status: 409, outcomeUnknown: true, receipt: safeReceipt(receipt) });
    }
  }
  const activeProviderWriteKey = claim?.owned && GOOGLE_WRITE_OPERATIONS.has(binding.operation)
    ? `${currentDatabasePath()}:${scope.kind}:${scope.id}:${body.invocationId}` : null;
  if (activeProviderWriteKey) activeProviderWrites.add(activeProviderWriteKey);
  let result;
  let rows = [];
  try {
  if (binding.operation === 'ai.run') result = await runAiTask(binding, values, providerOptions);
  else if (externalConnectorAction) {
    const providerResult = await currentConnector(PROVIDER_BY_OPERATION.get(binding.operation)).execute(binding.operation, values);
    const key = PROVIDER_RESULT_KEYS[binding.operation];
    result = key ? (Array.isArray(providerResult?.[key]) ? providerResult[key] : []) : (Array.isArray(providerResult) ? providerResult : []);
  }
  else {
  rows = await rowsFor(scope, entity.name);
  switch (binding.operation) {
    case 'list': result = rows; break;
    case 'get': {
      const id = values[binding.idField || 'id'];
      result = rows.find((row) => row.id === id) || null;
      if (!result) throw Object.assign(new Error('Record was not found.'), { status: 404 });
      break;
    }
    case 'create': result = await newRecord(scope, entity, coerceRecordInput(entity, values), claim?.receipt); break;
    case 'update': result = await updateRecord(scope, entity, coerceRecordInput(entity, values, true), values[binding.idField || 'id'], values.expectedVersion, claim?.receipt); break;
    case 'archive': result = await archiveRecord(scope, entity, values[binding.idField || 'id'], values.expectedVersion, claim?.receipt); break;
    case 'report': result = binding.query ? executeReportQuery(filterRows(rows, binding, values, entity), { ...binding.query, offset: values._reportOffset === undefined || values._reportOffset === '' ? binding.query.offset : Number(values._reportOffset) }, entity).rows : filterRows(rows, binding, values, entity); break;
    case 'google_calendar.list': result = await currentGoogleConnector().listCalendarEvents(); break;
    case 'google_calendar.create': result = await currentGoogleConnector().createCalendarEvent(values, body.invocationId); break;
    case 'google_tasks.list': result = await currentGoogleConnector().listTasks(); break;
    case 'google_tasks.get': result = await currentGoogleConnector().getTask(values[binding.idField || 'id']); break;
    case 'google_tasks.complete': result = await currentGoogleConnector().completeTask(values[binding.idField || 'id']); break;
    case 'export': {
      const filtered = binding.query ? executeReportQuery(filterRows(rows, binding, values, entity), { ...binding.query, offset: values._reportOffset === undefined || values._reportOffset === '' ? binding.query.offset : Number(values._reportOffset) }, entity).rows : filterRows(rows, binding, values, entity);
      const columns = (binding.query ? reportFields(binding.query, entity) : entity.fields).map((field) => field.name);
      result = { filename: `${entity.name}-report.csv`, csv: [columns.map(csvEscape).join(','), ...filtered.map((record) => columns.map((field) => csvEscape(record[field])).join(','))].join('\r\n') };
      break;
    }
    default: throw Object.assign(new Error('Operation is not available.'), { status: 403 });
  }
  }
  if (claim?.owned && GOOGLE_WRITE_OPERATIONS.has(binding.operation)) await updateActionReceipt(scope, claim.receipt, { status: 'completed', errorStatus: null, resourceId: result?.id || claim.receipt.resourceId });
  const viewModel = await getViewModel(scope, revision.id);
  if (externalConnectorAction) viewModel[binding.entity] = result;
  if (binding.query) {
    const report = executeReportQuery(filterRows(rows, binding, values, entity), { ...binding.query, offset: values._reportOffset === undefined || values._reportOffset === '' ? binding.query.offset : Number(values._reportOffset) }, entity);
    viewModel.reports[binding.resultKey] = report.rows;
    const { rows: reportRows, ...metadata } = report; viewModel.reportInfo[binding.resultKey] = metadata;
  }
  return { result, viewModel, contract, contractVersion: ACTION_CONTRACT_VERSION, replayed: false, receipt: claim ? safeReceipt(claim.receipt) : undefined };
  } catch (error) {
    if (claim?.owned && claim.receipt.status === 'completed') {
      error.actionCompleted = true;
      error.receipt = safeReceipt(claim.receipt);
      error.status ||= 500;
    } else if (claim?.owned) {
      const knownFailure = Number.isInteger(error?.status) && error.status >= 400 && error.status < 500;
      await updateActionReceipt(scope, claim.receipt, { status: knownFailure ? 'failed' : 'unknown', errorStatus: knownFailure ? error.status : null });
      if (!knownFailure) {
        error.outcomeUnknown = true;
        error.receipt = safeReceipt(claim.receipt);
      }
    }
    throw error;
  } finally {
    if (activeProviderWriteKey) activeProviderWrites.delete(activeProviderWriteKey);
  }
}

function actionContracts(scope, revisionId) {
  const revision = activeRevision(scope.state, revisionId);
  if (!revision) throw Object.assign(new Error('Flow revision was not found.'), { status: 400 });
  const contracts = activeBindings(scope.state, revision.id).map((binding) => {
    const entity = ['none', 'ai.run'].includes(binding.operation) ? null : schemaFor(scope, revision.id, binding.entity);
    const { contract, hash } = actionContract(binding, entity);
    return { ...contract, hash };
  });
  return { contractVersion: ACTION_CONTRACT_VERSION, revisionId: revision.id, contracts };
}

function currentStateFromProposal(proposal) { return proposalToState(proposal); }

function validateSuggestedPrompts(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 3) throw Object.assign(new Error('Suggested prompts must contain at most three items.'), { status: 400 });
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || Object.keys(item).some((key) => !['label', 'prompt', 'description'].includes(key))
      || typeof item.label !== 'string' || item.label.trim().length < 2 || item.label.trim().length > 48
      || typeof item.prompt !== 'string' || item.prompt.trim().length < 4 || item.prompt.trim().length > 240
      || typeof item.description !== 'string' || item.description.trim().length < 4 || item.description.trim().length > 120) {
      throw Object.assign(new Error('Each suggestion needs a label, prompt, and short description.'), { status: 400 });
    }
    return { label: item.label.trim(), prompt: item.prompt.trim(), description: item.description.trim() };
  });
}

function coerceRecordInput(entity, values, partial = false) {
  const input = {};
  for (const field of entity.fields) {
    if (!Object.hasOwn(values, field.name)) continue;
    const value = values[field.name];
    if (field.type === 'number' && typeof value === 'string' && value.trim()) input[field.name] = Number(value);
    else if (field.type === 'boolean' && typeof value === 'string' && value !== '') {
      if (value === 'true' || value === 'on') input[field.name] = true;
      else if (value === 'false' || value === 'off') input[field.name] = false;
      else input[field.name] = value;
    }
    else input[field.name] = value;
  }
  // Required-field checking is intentionally left to the complete/create validator.
  return input;
}

function validateGenericActionInput(binding, entity, values) {
  const fields = entity.fields.map((field) => field.name);
  const idField = binding.idField || 'id';
  let allowed;
  switch (binding.operation) {
    case 'list': allowed = new Set(); break;
    case 'get': allowed = new Set([idField]); break;
    case 'create': allowed = new Set(fields); break;
    case 'update': allowed = new Set([...fields, idField, 'expectedVersion']); break;
    case 'archive': allowed = new Set([idField, 'expectedVersion']); break;
    case 'report': case 'export': allowed = new Set([...(binding.filterFields?.length ? binding.filterFields : fields), '_query', ...(binding.query ? ['_reportOffset'] : [])]); break;
    default: throw Object.assign(new Error(`Operation '${binding.operation}' has no generic input contract.`), { status: 400 });
  }
  const unexpected = Object.keys(values).filter((key) => !allowed.has(key));
  if (unexpected.length) throw Object.assign(new Error(`Action input contains undeclared field${unexpected.length === 1 ? '' : 's'}: ${unexpected.join(', ')}.`), { status: 400 });
  if (binding.operation === 'get' && (typeof values[idField] !== 'string' || !values[idField].trim() || values[idField].length > 256)) {
    throw Object.assign(new Error('A valid record ID is required for this action.'), { status: 400 });
  }
  if (binding.query && values._reportOffset !== undefined && values._reportOffset !== '' && (!Number.isSafeInteger(Number(values._reportOffset)) || Number(values._reportOffset) < 0 || Number(values._reportOffset) > 25000)) throw Object.assign(new Error('Report offset must be an integer from 0 to 25000.'), { status: 400 });
  if (binding.operation === 'report' || binding.operation === 'export') {
    for (const [key, value] of Object.entries(values)) {
      if (key === '_reportOffset' && binding.query) continue;
      if (value !== null && (typeof value !== 'string' || value.length > 8192)) throw Object.assign(new Error(`Action filter '${key}' must be a string of at most 8192 characters.`), { status: 400 });
    }
  }
}

function writeBuildEvent(response, type, value) {
  if (response.destroyed || response.writableEnded) return false;
  response.write('event: ' + type + '\n');
  response.write('data: ' + JSON.stringify(value) + '\n\n');
  return true;
}

async function backgroundBuild({ buildId, prompt, principal, env, graphitiGateway, projectPrincipleCurator, fetchImpl, buildStore, activeAppBuilds }) {
  const store = buildStore;
  const buildScope = { ...contextScopeForPrincipal(principal), owner_id: workspaceOwnerId(principal) };
  const leaseOwner = randomUUID();
  const controller = new AbortController();
  activeAppBuilds.set(buildId, controller);
  appendBuildEvent(buildId, 'build', { buildId, message: 'Starting build process...' });
  try {
    if (typeof store.claim === 'function') await store.claim({ id: buildId, scope: buildScope, leaseOwner });
    const apiKey = env.FLUID_OPENROUTER_API_KEY;
    const model = env.FLUID_AGENT_MODEL;
    const context = await appBuildMemory({
      graphitiGateway,
      projectPrincipleCurator,
      principal,
      prompt,
      recentUserMessages: [],
      apiKey,
      model,
      signal: controller.signal,
      env,
      learn: true,
    });
    appendBuildEvent(buildId, 'stage', { stage: 'analyzing', message: 'Analyzing your app requirements...' });
    const builder = createAppBuilder({
      apiKey,
      model,
      providerCapabilities: currentProviderCapabilities(),
      fetchImpl,
      signal: controller.signal,
      onProgress: async (event) => {
        appendBuildEvent(buildId, 'progress', event);
      },
      onCheckpoint: async (state, status) => {
        appendBuildEvent(buildId, 'checkpoint', { status, ...(state.stage ? { stage: state.stage } : {}) });
        await store.checkpoint({
          id: buildId,
          scope: buildScope,
          state,
          status,
          leaseOwner,
        });
      },
    });
    const result = await builder.run({
      buildId,
      prompt,
      memoryContext: context.memoryContext,
      resumeState: null,
      flowId: 'flow_' + randomUUID().replaceAll('-', '').slice(0, 20),
    });
    appendBuildEvent(buildId, 'stage', { stage: 'finalizing', message: 'Finalizing your app...' });
    if (!result.valid || !result.proposal) {
      const issues = Array.isArray(result.issues) ? result.issues : ['The app could not be fully validated yet.'];
      await store.checkpoint({ id: buildId, scope: buildScope, state: result, status: 'paused', error: issues.join(' '), leaseOwner });
      appendBuildEvent(buildId, 'paused', { buildId, issues, proposal: result.proposal || null, recoverable: true });
    } else {
      const finalState = {
        ...result,
        memoryState: context.memoryState,
        learnedPrinciples: context.learnedPrinciples.map(({ statement }) => ({ statement })),
      };
      await store.checkpoint({ id: buildId, scope: buildScope, state: finalState, status: 'ready', leaseOwner });
      appendBuildEvent(buildId, 'ready', {
        buildId,
        proposal: finalState.proposal,
        memoryState: context.memoryState,
        learnedPrinciples: finalState.learnedPrinciples,
      });
    }
  } catch (error) {
    const scope = buildScope;
    try {
      await store.checkpoint({ id: buildId, scope, state: null, status: 'paused', error: error?.message || 'App build stopped.', leaseOwner });
    } catch {}
    appendBuildEvent(buildId, 'error', { buildId, error: error instanceof Error ? error.message : 'The app build stopped before it was ready.', recoverable: true });
  } finally {
    appendBuildEvent(buildId, 'done', { buildId });
    if (activeAppBuilds.get(buildId) === controller) activeAppBuilds.delete(buildId);
    if (typeof store.release === 'function') await store.release({ id: buildId, scope: buildScope, leaseOwner }).catch(() => {});
  }
}

function startBuildEventStream(response) {
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
}

async function appBuildMemory({ graphitiGateway, projectPrincipleCurator, principal, prompt, recentUserMessages, apiKey, model, signal, env, learn }) {
  const memoryScope = contextScopeForPrincipal(principal);
  const state = graphitiGateway?.status?.().configured ? 'unavailable' : 'disabled';
  let memoryState = state;
  const memoryContext = [];
  let learnedPrinciples = [];
  try {
    const health = graphitiGateway ? await graphitiGateway.health() : { ready: false };
    if (health.ready !== true) return { memoryContext, memoryState, learnedPrinciples, memoryScope };
    memoryState = 'ready';
    const sensitive = isSensitivePrincipleInput(prompt);
    const recalled = sensitive ? { results: [] } : await graphitiGateway.search(memoryScope, prompt, { limit: 4, signal });
    memoryContext.push(...recalled.results.map((item, index) => ({
      source: 'graphiti',
      kind: 'project_principle',
      label: 'Project principle ' + (index + 1),
      content: item.fact,
      observedAt: item.valid_at,
      expiresAt: item.invalid_at,
    })));
    if (learn && !sensitive && projectPrincipleCurator && apiKey && model) {
      try {
        const learning = await projectPrincipleCurator.learn({
          scope: memoryScope,
          prompt,
          recentPrompts: recentUserMessages || [],
          knownPrinciples: recalled.results.map((item) => item.fact),
          apiKey,
          model: env.FLUID_MEMORY_MODEL || model,
          signal,
        });
        learnedPrinciples = learning.learned || [];
        memoryContext.push(...learnedPrinciples.map((item, index) => ({
          source: 'graphiti',
          kind: 'project_principle',
          label: 'New project principle ' + (index + 1),
          content: item.statement,
        })));
      } catch {
        // Learning is optional; app creation remains independent.
      }
    }
  } catch {
    if (signal?.aborted) throw new Error('App build cancelled.');
    if (memoryState !== 'disabled') memoryState = 'unavailable';
  }
  return { memoryContext, memoryState, learnedPrinciples, memoryScope };
}

async function streamAppBuild({ response, request, buildId, buildStore, activeAppBuilds, initial, prompt, principal, env, graphitiGateway, projectPrincipleCurator, fetchImpl, resume = false }) {
  if (activeAppBuilds.has(buildId)) {
    return send(response, 409, { error: 'This app is still being built. Try again in a moment.', code: 'BUILD_ALREADY_RUNNING' });
  }
  const store = buildStore;
  const buildScope = { ...contextScopeForPrincipal(principal), owner_id: workspaceOwnerId(principal) };
  const leaseOwner = randomUUID();
  if (typeof store.claim === 'function') await store.claim({ id: buildId, scope: buildScope, leaseOwner });
  const controller = new AbortController();
  activeAppBuilds.set(buildId, controller);
  const onClose = () => {
    if (!response.writableEnded) controller.abort(new DOMException('Client disconnected.', 'AbortError'));
  };
  response.once('close', onClose);
  startBuildEventStream(response);
  writeBuildEvent(response, 'build', {
    buildId,
    resumed: resume,
    metrics: Array.isArray(initial?.metrics) ? initial.metrics : [],
    repairs: Number.isSafeInteger(initial?.repairRound) ? initial.repairRound : 0,
  });
  let lastState = initial;
  try {
    const apiKey = env.FLUID_OPENROUTER_API_KEY;
    const model = env.FLUID_AGENT_MODEL;
    const context = await appBuildMemory({
      graphitiGateway,
      projectPrincipleCurator,
      principal,
      prompt,
      recentUserMessages: [],
      apiKey,
      model,
      signal: controller.signal,
      env,
      learn: !resume,
    });
    const builder = createAppBuilder({
      apiKey,
      model,
      providerCapabilities: currentProviderCapabilities(),
      fetchImpl,
      signal: controller.signal,
      onProgress: async (event) => { writeBuildEvent(response, event.type, event); },
      onCheckpoint: async (state, status) => {
        lastState = state;
        await store.checkpoint({
          id: buildId,
          scope: buildScope,
          state,
          status,
          leaseOwner,
        });
      },
    });
    const result = await builder.run({
      buildId,
      prompt,
      memoryContext: context.memoryContext,
      resumeState: initial,
      flowId: initial.flowId,
    });
    if (!result.valid || !result.proposal) {
      const issues = Array.isArray(result.issues) ? result.issues : ['The app could not be fully validated yet.'];
      await store.checkpoint({ id: buildId, scope: buildScope, state: result, status: 'paused', error: issues.join(' '), leaseOwner });
      writeBuildEvent(response, 'build_paused', { buildId, issues, proposal: result.proposal || null, recoverable: true });
    } else {
      const finalState = {
        ...result,
        memoryState: context.memoryState,
        learnedPrinciples: context.learnedPrinciples.map(({ statement }) => ({ statement })),
      };
      await store.checkpoint({ id: buildId, scope: buildScope, state: finalState, status: 'ready', leaseOwner });
      writeBuildEvent(response, 'ready', {
        buildId,
        proposal: finalState.proposal,
        memoryState: context.memoryState,
        learnedPrinciples: finalState.learnedPrinciples,
      });
    }
  } catch (error) {
    const scope = buildScope;
    try {
      await store.checkpoint({ id: buildId, scope, state: lastState, status: 'paused', error: error?.message || 'App build stopped.', leaseOwner });
    } catch {}
    if (!controller.signal.aborted) writeBuildEvent(response, 'build_error', {
      buildId,
      error: error instanceof Error ? error.message : 'The app build stopped before it was ready.',
      recoverable: true,
    });
  } finally {
    response.off('close', onClose);
    if (activeAppBuilds.get(buildId) === controller) activeAppBuilds.delete(buildId);
    if (typeof store.release === 'function') await store.release({ id: buildId, scope: buildScope, leaseOwner }).catch(() => {});
    if (!response.writableEnded) response.end();
  }
}

async function runAppBuildInBackground(options) {
  const response = { writableEnded: false, write() { return false; }, end() { this.writableEnded = true; }, writeHead() {}, once() {}, off() {} };
  await streamAppBuild({ ...options, response, request: null });
}

async function scheduleBackgroundBuild(options) {
  const work = runAppBuildInBackground(options);
  void work.catch((error) => console.error('Background app build failed:', error));
}

async function handleApi(request, response, url, { agentFetchImpl = globalThis.fetch, graphitiGateway, projectPrincipleCurator, principal, connectorPrincipal = principal, env = process.env, activeAppBuilds, collaborationStore, appletOwnerDatabase, assistant, workspacePool, connectorPool, pendingGoogleAuthorizations, oauthStoreFor, nebulaHostFor, aiEphemeralStore = null } = {}) {
  assertOrigin(request, { publicOrigin: env.FLUID_PUBLIC_ORIGIN, production: isProductionRuntime(env) });
  const path = url.pathname;
  const legacyAiStore = aiEphemeralStore || resolveAiEphemeralStore({ pool: workspacePool, env });
  const gateLegacyAi = async (bucketKind = 'nebula') => {
    const actorId = principal
      ? workspaceOwnerId(principal)
      : (typeof request.headers['x-space-mango-actor'] === 'string' && request.headers['x-space-mango-actor'].trim()
        ? request.headers['x-space-mango-actor'].trim()
        : 'usr_local');
    const gate = await enforceAiEndpointGate({
      ephemeralStore: legacyAiStore,
      actorId,
      bucketKind,
      env,
    });
    if (!gate.allowed) {
      send(response, gate.status, gate.body, gate.headers);
      return false;
    }
    return true;
  };

  if (request.method === 'GET' && path === '/api/health') return send(response, 200, { ok: true, database: isCloudSqlConfigured(env) ? 'cloudsql' : (workspacePool ? 'postgres' : 'memory'), agent: 'host-mediated' });
  if (request.method === 'GET' && path === '/api/applets') return send(response, 200, { applets: await listApplets() });
  const inviteAcceptMatch = path.match(/^\/api\/collaboration\/invites\/([A-Za-z0-9_-]{32,64})\/accept$/);
  if (inviteAcceptMatch && request.method === 'POST') {
    const accepted = await collaborationStore.accept(inviteAcceptMatch[1], principal);
    return send(response, 200, { appletId: accepted.appletId, role: accepted.role });
  }
  const collaborationMatch = path.match(/^\/api\/applets\/([a-zA-Z0-9_.:-]+)\/(collaboration|invites(?:\/([A-Za-z0-9_-]{8,80}))?|members\/([a-f0-9]{64})|copy)$/);
  if (collaborationMatch) {
    const [, appletId, endpoint] = collaborationMatch;
    const localApplet = appletFromRow((await sqliteQuery(`SELECT * FROM applets WHERE id=${sqlText(appletId)} LIMIT 1;`))[0]);
    const shared = await collaborationStore.member(appletId, principal);
    if (!localApplet && !shared) return send(response, 404, { error: 'Saved app was not found.' });
    const ownerDatabase = localApplet ? currentDatabasePath() : shared.owner_database;
    if (endpoint === 'collaboration' && request.method === 'GET') {
      if (localApplet) await collaborationStore.ensureOwner(appletId, principal, ownerDatabase);
      const info = await collaborationStore.info(appletId, principal);
      return send(response, 200, info || { role: 'owner', members: [], invites: [] });
    }
    if (endpoint === 'invites' && request.method === 'POST') {
      if (!localApplet || !principal) return send(response, 403, { error: 'Only the signed-in app owner can invite people.' });
      const info = await collaborationStore.info(appletId, principal);
      if (info && info.role !== 'owner') return send(response, 403, { error: 'Only the app owner can invite people.' });
      await collaborationStore.ensureOwner(appletId, principal, ownerDatabase);
      const body = await readJson(request);
      const email = String(body.email || '').trim().toLowerCase();
      const role = body.role;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !['view', 'contribute'].includes(role)) return send(response, 400, { error: 'Enter a valid email and choose view or contribute access.' });
      if (email === String(principal.email || '').toLowerCase()) return send(response, 400, { error: 'You already own this app.' });
      const invited = await collaborationStore.invite(appletId, principal, email, role, ownerDatabase);
      return send(response, 201, { invite: { id: invited.inviteId, expiresAt: invited.expiresAt, inviteLink: `/?app=${encodeURIComponent(appletId)}&invite=${encodeURIComponent(invited.token)}` } });
    }
    if (endpoint.startsWith('invites/') && request.method === 'DELETE') {
      if (!localApplet || !await collaborationStore.revokeInvite(appletId, principal, collaborationMatch[3])) return send(response, 404, { error: 'Pending invitation was not found.' });
      return send(response, 200, { revoked: true });
    }
    if (endpoint.startsWith('members/') && request.method === 'DELETE') {
      if (!localApplet) return send(response, 404, { error: 'Shared member was not found.' });
      const memberIdentity = await collaborationStore.memberIdentity(appletId, principal, collaborationMatch[4]);
      if (!memberIdentity) return send(response, 404, { error: 'Shared member was not found.' });
      await assistant.revokeGeneratedAppMember(appletId, memberIdentity, principal);
      if (!await collaborationStore.removeMember(appletId, principal, collaborationMatch[4])) return send(response, 404, { error: 'Shared member was not found.' });
      return send(response, 200, { removed: true });
    }
    if (endpoint === 'copy' && request.method === 'POST') {
      if (!principal) return send(response, 401, { error: 'Sign in to copy an app.' });
      if (shared?.role === 'view') return send(response, 403, { error: 'Viewers cannot copy this app.' });
      const source = localApplet || await workspaceContext.run({ ...workspaceContext.getStore(), databasePath: ownerDatabase }, async () => appletFromRow((await sqliteQuery(`SELECT * FROM applets WHERE id=${sqlText(appletId)} LIMIT 1;`))[0]));
      if (!source) return send(response, 404, { error: 'Saved app was not found.' });
      const newId = `app_${randomUUID().replaceAll('-', '')}`;
      const callerDatabase = currentDatabasePath();
      const copy = structuredClone(source);
      copy.document = structuredClone(source.document);
      copy.document.id = newId;
      const copied = await workspaceContext.run({ ...workspaceContext.getStore(), databasePath: callerDatabase }, () => persistApplet(newId, copy));
      return send(response, 201, { appletId: newId, name: copied.name });
    }
    return send(response, 405, { error: 'Method not allowed.' });
  }
  if (request.method === 'GET' && path === '/api/catalog/search') {
    const query = String(url.searchParams.get('query') || '').trim();
    if (query.length > 4_000) return send(response, 413, { error: 'Catalog search is limited to 4,000 characters.' });
    return send(response, 200, await searchSavedFlows(query));
  }
  if (request.method === 'POST' && path === '/api/catalog/select') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => key !== 'decision') || body.decision?.kind !== 'select') {
      return send(response, 400, { error: 'Catalog activation requires one exact host-offered flow selection.' });
    }
    const catalog = new SavedAppletFlowCatalog();
    const validation = await validateAgentFlowDecision(body.decision, await catalog.list());
    if (!validation.valid) return send(response, 409, { error: 'The saved flow selection is no longer available.', issues: validation.issues });
    const { flowId, revisionId, screenId } = validation.decision;
    const state = await catalog.loadState(flowId);
    if (!state) return send(response, 404, { error: 'Saved flow was not found.' });
    const headRevisionId = state.document.branches[state.document.defaultBranch];
    const revision = state.document.revisions.find((item) => item.id === headRevisionId);
    if (revisionId !== headRevisionId || !revision?.screens[screenId]) return send(response, 409, { error: 'The saved flow revision or screen changed. Refresh the catalog before activating it.' });
    const unavailable = missingProviderCapabilities(state);
    if (unavailable.length) return send(response, 409, { error: 'This saved flow needs connected capabilities that are not currently available.', missingCapabilities: unavailable });
    return send(response, 200, { state, selection: validation.decision });
  }
  if (request.method === 'GET' && path === '/api/connectors') return send(response, 200, { connectors: connectorPool.list(connectorPrincipal) });
  if (path === '/api/nebula/apps' && request.method === 'GET') {
    if (!principal) return send(response, 401, { error: 'Sign in to use Nebula.', code: 'AUTH_REQUIRED' });
    const apps = await listNebulaAccessibleApps(principal);
    return send(response, 200, { apps: apps.map((app) => ({ id: app.id, name: app.name, summary: app.summary, updatedAt: app.updatedAt, role: app.collaborationRole, entities: app.entities, screenTitles: app.screenTitles })) });
  }
  if (path === '/api/nebula/consents' && request.method === 'GET') {
    if (!principal) return send(response, 401, { error: 'Sign in to manage data access.', code: 'AUTH_REQUIRED' });
    const actorId = nebulaActorKey(principal);
    const grants = await sqliteQuery(`SELECT id,applet_id,entity,expires_at FROM nebula_authorizations WHERE kind='read' AND actor_id=${sqlText(actorId)} AND status='active' AND expires_at>${sqlText(now())} ORDER BY created_at DESC LIMIT 100;`);
    return send(response, 200, { grants: grants.map((grant) => ({ id: grant.id, appId: grant.applet_id, entity: grant.entity, expiresAt: grant.expires_at })) });
  }
  if (path === '/api/nebula/consents' && request.method === 'POST') {
    if (!principal) return send(response, 401, { error: 'Sign in to authorize app data access.', code: 'AUTH_REQUIRED' });
    const body = await readJson(request);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !['appId','entity','allow'].includes(key)) || body.allow !== true || typeof body.appId !== 'string' || typeof body.entity !== 'string') return send(response, 400, { error: 'Explicitly allow one collection from an accessible app.' });
    const app = await withNebulaAccessibleApplet(body.appId, principal, (state) => state);
    const revisionId = app?.document?.branches?.[app.document.defaultBranch];
    if (!app || !activeEntities(app, revisionId).some((entity) => entity.name === body.entity)) return send(response, 404, { error: 'That app collection is not accessible.' });
    const actorId = nebulaActorKey(principal), id = nebulaAuthorizationId('ngr'), timestamp = now(), expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
    await sqliteWrite(`INSERT INTO nebula_authorizations(id,kind,actor_id,applet_id,entity,payload_json,status,expires_at,created_at) VALUES(${sqlText(id)},'read',${sqlText(actorId)},${sqlText(body.appId)},${sqlText(body.entity)},'{}','active',${sqlText(expiresAt)},${sqlText(timestamp)});`);
    return send(response, 201, { grant: { id, appId: body.appId, entity: body.entity, expiresAt } });
  }
  const nebulaConsentMatch = path.match(/^\/api\/nebula\/consents\/([A-Za-z0-9_-]{20,64})$/);
  if (nebulaConsentMatch && request.method === 'DELETE') {
    if (!principal) return send(response, 401, { error: 'Sign in to manage data access.', code: 'AUTH_REQUIRED' });
    const actorId = nebulaActorKey(principal);
    const changed = (await sqliteQuery(`UPDATE nebula_authorizations SET status='revoked' WHERE id=${sqlText(nebulaConsentMatch[1])} AND kind='read' AND actor_id=${sqlText(actorId)} AND status='active'; SELECT changes() AS changed;`))[0]?.changed;
    return Number(changed) === 1 ? send(response, 200, { revoked: true }) : send(response, 404, { error: 'Active data access grant was not found.' });
  }
  const nebulaBridgeConfirmMatch = path.match(/^\/api\/nebula\/bridges\/([A-Za-z0-9_-]{20,64})\/confirm$/);
  if (nebulaBridgeConfirmMatch && request.method === 'POST') {
    if (!principal) return send(response, 401, { error: 'Sign in to confirm an app transfer.', code: 'AUTH_REQUIRED' });
    const body = await readJson(request);
    if (!body || Object.keys(body).some((key) => key !== 'confirm') || body.confirm !== true) return send(response, 400, { error: 'Review and confirm this exact transfer.' });
    const actorId = nebulaActorKey(principal), id = nebulaBridgeConfirmMatch[1];
    const row = (await sqliteQuery(`SELECT payload_json,expires_at,status FROM nebula_authorizations WHERE id=${sqlText(id)} AND kind='bridge' AND actor_id=${sqlText(actorId)} LIMIT 1;`))[0];
    const proposal = parseJson(row?.payload_json, null);
    if (!row || row.status !== 'pending' || Date.parse(row.expires_at) <= Date.now() || !proposal) return send(response, 404, { error: 'This transfer proposal expired or is no longer available.' });
    const [source, target] = await Promise.all([withNebulaAccessibleApplet(proposal.sourceAppId, principal, (app) => app), withNebulaAccessibleApplet(proposal.targetAppId, principal, (app) => app)]);
    if (!source || !target || target.collaborationRole === 'view') return send(response, 403, { error: 'App access or target edit permission changed. Review the transfer again.' });
    const confirmationId = nebulaAuthorizationId('nbc');
    const confirmed = { ...proposal, confirmationId, status: 'confirmed' };
    const changed = (await sqliteQuery(`UPDATE nebula_authorizations SET payload_json=${sqlText(JSON.stringify(confirmed))},status='confirmed' WHERE id=${sqlText(id)} AND actor_id=${sqlText(actorId)} AND status='pending' AND expires_at>${sqlText(now())}; SELECT changes() AS changed;`))[0]?.changed;
    if (Number(changed) !== 1) return send(response, 409, { error: 'This transfer was confirmed or expired in another request.' });
    try {
      const nebula = await nebulaHostFor(principal);
      const transfer = await nebula.executeConfirmedBridge({ principal, confirmationId, requestId: randomUUID() });
      return send(response, 200, { completed: true, transfer });
    } catch (error) {
      await sqliteWrite(`UPDATE nebula_authorizations SET payload_json=${sqlText(JSON.stringify(proposal))},status='pending' WHERE id=${sqlText(id)} AND actor_id=${sqlText(actorId)} AND status='executing';`);
      throw error;
    }
  }
  if (path === '/api/nebula/chat' && request.method === 'POST') {
    if (!principal) return send(response, 401, { error: 'Sign in to use Nebula.', code: 'AUTH_REQUIRED' });
    if (!(await gateLegacyAi('nebula'))) return;
    const body = await readJson(request);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !['message','history','confirmedBridgeId','buildId'].includes(key)) || typeof body.message !== 'string' || !body.message.trim() || body.message.length > 4_000 || (body.history !== undefined && (!Array.isArray(body.history) || body.history.length > 10 || body.history.some((item) => !item || !['user','assistant'].includes(item.role) || typeof item.content !== 'string' || item.content.length > 4_000))) || (body.confirmedBridgeId !== undefined && (typeof body.confirmedBridgeId !== 'string' || body.confirmedBridgeId.length > 256)) || (body.buildId !== undefined && (typeof body.buildId !== 'string' || !/^build_[a-f0-9]{32}$/.test(body.buildId)))) return send(response, 400, { error: 'Send a message of at most 4,000 characters and up to 10 recent messages.' });
    const buildScope = { ...contextScopeForPrincipal(principal), owner_id: workspaceOwnerId(principal) };
    const buildStore = workspacePool ? createPostgresAppBuildStore(workspacePool) : legacySqliteRuntime().createAppBuildStore(currentDatabasePath());
    if (body.buildId) {
      const build = await buildStore.get(body.buildId, buildScope);
      if (!build) return send(response, 404, { error: 'This app draft is no longer available.', code: 'BUILD_NOT_FOUND' });
      if (typeof build.state.nebulaReply === 'string' && build.state.nebulaReply.trim()) return send(response, 200, { reply: build.state.nebulaReply, cached: true });
    }
    const actorId = nebulaActorKey(principal);
    const grants = await sqliteQuery(`SELECT id,applet_id,entity FROM nebula_authorizations WHERE kind='read' AND actor_id=${sqlText(actorId)} AND status='active' AND expires_at>${sqlText(now())} ORDER BY created_at DESC LIMIT 100;`);
    const dataReadConsentIds = Object.fromEntries(grants.map((grant) => [`${grant.applet_id}:${grant.entity}`, grant.id]));
    const nebula = await nebulaHostFor(principal);
    const result = await nebula.run({ principal, message: body.message, history: body.history || [], dataReadConsentIds, confirmedBridgeId: body.confirmedBridgeId, requestId: randomUUID() });
    if (body.buildId && typeof result.reply === 'string' && result.reply.trim()) {
      const stored = await buildStore.saveNebulaReply(body.buildId, buildScope, result.reply);
      if (stored?.reply) return send(response, 200, { ...result, reply: stored.reply });
    }
    return send(response, 200, result);
  }
  const connectorAction = path.match(/^\/api\/connectors\/([a-z0-9-]+)\/(connect|disconnect)$/);
  if (connectorAction && request.method === 'POST') {
    const [, connectorId, action] = connectorAction;
    const result = action === 'connect' ? await connectorPool.connect(connectorPrincipal, connectorId) : await connectorPool.disconnect(connectorPrincipal, connectorId);
    let authHeaders = {};
    if (action === 'connect' && typeof result?.url === 'string') {
      const state = new URL(result.url).searchParams.get('state');
      if (state) {
        const connector = connectorPool.adapter(connectorPrincipal, connectorId);
        const pending = connector.pendingAuthorization(state);
        if (!pending) throw Object.assign(new Error(`${connectorId} could not start a secure authorization session. Try again.`), { status: 500, code: 'OAUTH_STATE_NOT_CREATED' });
        const store = oauthStoreFor(connectorId, connector);
        if (store) await store.savePending({ state, actorId: connectorActorKey(connectorPrincipal), principal: connectorPrincipal, providerId: connectorId, ...pending });
        else pendingGoogleAuthorizations.set(state, { connector, connectorId, expiresAt: pending.expiresAt });
        authHeaders = { 'Set-Cookie': sessionCookie(oauthCookieName(connectorId), state, { secure: Boolean(env.FLUID_PUBLIC_ORIGIN) || env.NODE_ENV === 'production', maxAge: 600 }) };
      }
    }
    return send(response, 200, result, authHeaders);
  }
  const legacyConnectorRoute = path.match(/^\/api\/connectors\/([a-z0-9-]+)\/(status|authorize-url)$/);
  if (legacyConnectorRoute && request.method === 'GET') {
    const [, connectorId, action] = legacyConnectorRoute;
    if (action === 'status') return send(response, 200, connectorPool.status(connectorPrincipal, connectorId));
    const connector = connectorPool.adapter(connectorPrincipal, connectorId);
    const result = { url: connector.createAuthorizationUrl() };
    const state = new URL(result.url).searchParams.get('state');
    if (state) {
      const pending = connector.pendingAuthorization(state);
      if (!pending) throw Object.assign(new Error(`${connectorId} could not start a secure authorization session.`), { status: 500, code: 'OAUTH_STATE_NOT_CREATED' });
      const store = oauthStoreFor(connectorId, connector);
      if (store) await store.savePending({ state, actorId: connectorActorKey(connectorPrincipal), principal: connectorPrincipal, providerId: connectorId, ...pending });
      else pendingGoogleAuthorizations.set(state, { connector, connectorId, expiresAt: pending.expiresAt });
    }
    return send(response, 200, result, state ? { 'Set-Cookie': sessionCookie(oauthCookieName(connectorId), state, { secure: Boolean(env.FLUID_PUBLIC_ORIGIN) || env.NODE_ENV === 'production', maxAge: 600 }) } : {});
  }
  if (path === '/api/memory' && request.method === 'GET') return send(response, 200, { memories: await listUserMemories({ includeTombstones: url.searchParams.get('includeTombstones') === '1' }) });
  if (path === '/api/memory' && request.method === 'POST') return send(response, 201, { memory: await saveUserMemory(await readJson(request)) });
  if (path === '/api/memory/context' && request.method === 'POST') {
    const body = await readJson(request);
    return send(response, 200, { memories: await selectedMemoryContext(body.ids) });
  }
  const appBuildStore = workspacePool ? createPostgresAppBuildStore(workspacePool) : legacySqliteRuntime().createAppBuildStore(currentDatabasePath());
  const appBuildScope = { ...contextScopeForPrincipal(principal), owner_id: workspaceOwnerId(principal) };
  if (request.method === 'GET' && path === '/api/agent/builds') {
    return send(response, 200, await appBuildStore.list(appBuildScope, { limit: Number(url.searchParams.get('limit') || 50), offset: Number(url.searchParams.get('offset') || 0) }));
  }
  if (request.method === 'GET' && path === '/api/agent/builds/latest') {
    const draft = await appBuildStore.latest(appBuildScope);
    return send(response, 200, { buildId: draft?.id || null, status: draft?.status || null });
  }
  const appBuildMatch = path.match(/^\/api\/agent\/builds\/(build_[a-f0-9]{32})$/);
  if (appBuildMatch && request.method === 'GET') {
    const build = await appBuildStore.get(appBuildMatch[1], appBuildScope);
    if (!build) return send(response, 404, { error: 'This app draft is no longer available. Start a new app.' });
    return send(response, 200, {
      buildId: build.id,
      prompt: build.prompt,
      status: build.status,
      error: build.error,
      memoryState: build.state.memoryState || 'unknown',
      learnedPrinciples: build.state.learnedPrinciples || [],
      blueprint: build.state.blueprint || null,
      plan: build.state.plan || [],
      clarifyingQuestions: build.state.clarifyingQuestions || [],
      suggestedPrompts: build.state.suggestedPrompts || [],
      nebulaReply: typeof build.state.nebulaReply === 'string' ? build.state.nebulaReply : null,
      completedScreenIds: Object.keys(build.state.screens || {}),
      screenIndex: build.state.screenIndex || 0,
      proposal: build.state.proposal || null,
      issues: build.state.issues || [],
      metrics: build.state.metrics || [],
      screenSources: build.state.screenSources || {},
      expiresAt: build.expiresAt,
    });
  }
  if (request.method === 'POST' && path === '/api/agent/build') {
    if (!(await gateLegacyAi('builds'))) return;
    const body = await readJson(request);
    if (Object.hasOwn(body, 'apiKey') || Object.hasOwn(body, 'model') || Object.hasOwn(body, 'connector')) {
      return send(response, 400, { error: 'Model and provider settings are managed by the workspace.' });
    }
    if (typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > 4_000) {
      return send(response, 400, { error: 'Describe the app you need in 1 to 4,000 characters.' });
    }
    if (body.recentUserMessages !== undefined && (!Array.isArray(body.recentUserMessages) || body.recentUserMessages.length > 6 || body.recentUserMessages.some((message) => typeof message !== 'string' || message.length > 2_000))) {
      return send(response, 400, { error: 'Recent requests must contain at most six messages of at most 2,000 characters each.' });
    }
    const buildId = 'build_' + randomUUID().replaceAll('-', '');
    const initial = {
      buildId,
      input: { prompt: body.prompt.trim(), memoryContext: [], taskContext: null },
      flowId: 'flow_' + randomUUID().replaceAll('-', '').slice(0, 20),
      blueprint: null,
      plan: [],
      clarifyingQuestions: [],
      screens: {},
      screenIndex: 0,
      repairRound: 0,
      proposal: null,
      valid: false,
      status: 'building',
      issues: [],
    };
    await appBuildStore.create({ id: buildId, scope: appBuildScope, prompt: body.prompt.trim(), state: initial });
    const buildOptions = {
      buildId,
      buildStore: appBuildStore,
      activeAppBuilds,
      initial,
      prompt: body.prompt.trim(),
      principal,
      env,
      graphitiGateway,
      projectPrincipleCurator,
      fetchImpl: agentFetchImpl,
    };
    try {
      await scheduleBackgroundBuild(buildOptions);
    } catch (error) {
      return send(response, error.status || 503, { error: error.message || 'Background app generation is unavailable.' });
    }
    return send(response, 202, { buildId, status: 'building' });
  }
  const appBuildAnswerMatch = path.match(/^\/api\/agent\/builds\/(build_[a-f0-9]{32})\/answer$/);
  if (appBuildAnswerMatch && request.method === 'POST') {
    const body = await readJson(request);
    if (typeof body.answer !== 'string' || !body.answer.trim() || body.answer.length > 2_000) return send(response, 400, { error: 'Add an answer of at most 2,000 characters.' });
    const build = await appBuildStore.get(appBuildAnswerMatch[1], appBuildScope);
    if (!build) return send(response, 404, { error: 'This app draft is no longer available. Start a new app.' });
    if (build.status !== 'needs_input' || !build.state.clarifyingQuestions?.length) return send(response, 409, { error: 'This draft is not waiting for clarification.' });
    const clarification = `\n\nUser clarification: ${body.answer.trim()}`;
    const combinedPrompt = `${build.prompt.slice(0, Math.max(0, 4_000 - clarification.length))}${clarification}`;
    const state = { ...build.state, input: { ...build.state.input, prompt: combinedPrompt }, plan: [], clarifyingQuestions: [], status: 'building' };
    if (!await appBuildStore.updatePrompt(build.id, appBuildScope, combinedPrompt, state)) return send(response, 409, { error: 'This draft changed before the answer could be saved. Reload and try again.' });
    return send(response, 200, { buildId: build.id, prompt: combinedPrompt, status: 'building' });
  }
  if (request.method === 'POST' && path === '/api/agent/chat') {
    if (!(await gateLegacyAi('nebula'))) return;
    const body = await readJson(request);
    if (typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > 2_000
      || !Array.isArray(body.messages) || body.messages.length > 12
      || body.messages.some((message) => !message || !['user', 'assistant'].includes(message.role) || typeof message.content !== 'string' || message.content.length > 2_000)) {
      return send(response, 400, { error: 'Send a message of at most 2,000 characters with up to 12 recent messages.' });
    }
    const apiKey = env.FLUID_OPENROUTER_API_KEY;
    const model = env.FLUID_AGENT_MODEL;
    if (!apiKey || !model) return send(response, 503, { error: 'The workspace chat model is not configured.' });
    try {
      const result = await agentFetchImpl('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({
          model,
          temperature: 0.4,
          max_tokens: 500,
          messages: [
            { role: 'system', content: `You are the conversational assistant for an app being built. Respond briefly and naturally to the user's latest message. Discuss requirements and clarify intent; do not claim the app has changed. The app request is: ${String(body.appPrompt || '').slice(0, 4_000)}` },
            ...body.messages.slice(-10).map((message) => ({ role: message.role, content: message.content })),
            { role: 'user', content: body.prompt.trim() },
          ],
        }),
      });
      const payload = await result.json().catch(() => ({}));
      if (!result.ok) return send(response, 502, { error: typeof payload.error?.message === 'string' ? payload.error.message : 'The workspace chat could not respond.' });
      const content = payload.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) return send(response, 502, { error: 'The workspace chat returned an empty reply.' });
      return send(response, 200, { reply: content.trim() });
    } catch (error) {
      return send(response, 502, { error: error instanceof Error ? error.message : 'The workspace chat could not respond.' });
    }
  }
  const appBuildResumeMatch = path.match(/^\/api\/agent\/builds\/(build_[a-f0-9]{32})\/resume$/);
  if (appBuildResumeMatch && request.method === 'POST') {
    const build = await appBuildStore.get(appBuildResumeMatch[1], appBuildScope);
    if (!build) return send(response, 404, { error: 'This app draft is no longer available. Start a new app.' });
    if (build.status === 'ready' && build.state.proposal) {
      startBuildEventStream(response);
      writeBuildEvent(response, 'build', {
        buildId: build.id,
        resumed: true,
        metrics: Array.isArray(build.state.metrics) ? build.state.metrics : [],
        repairs: Number.isSafeInteger(build.state.repairRound) ? build.state.repairRound : 0,
      });
      writeBuildEvent(response, 'ready', {
        buildId: build.id,
        proposal: build.state.proposal,
        memoryState: build.state.memoryState || 'unknown',
        learnedPrinciples: build.state.learnedPrinciples || [],
        suggestedPrompts: build.state.suggestedPrompts || [],
      });
      response.end();
      return;
    }
    const initial = build.state;
    if (initial.repairRound >= APP_BUILD_MAX_REPAIR_ROUNDS && !initial.valid) initial.repairRound = 0;
    const buildOptions = {
      buildId: build.id,
      buildStore: appBuildStore,
      activeAppBuilds,
      initial,
      prompt: build.prompt,
      principal,
      env,
      graphitiGateway,
      projectPrincipleCurator,
      fetchImpl: agentFetchImpl,
      resume: true,
    };
    try {
      await scheduleBackgroundBuild(buildOptions);
    } catch (error) {
      return send(response, error.status || 503, { error: error.message || 'Background app generation is unavailable.' });
    }
    return send(response, 202, { buildId: build.id, status: 'building' });
  }
  const appBuildDeleteMatch = path.match(/^\/api\/agent\/builds\/(build_[a-f0-9]{32})$/);
  if (appBuildDeleteMatch && request.method === 'DELETE') {
    const id = appBuildDeleteMatch[1];
    const active = activeAppBuilds.get(id);
    if (active) active.abort(new DOMException('App draft discarded.', 'AbortError'));
    return send(response, 200, { deleted: await appBuildStore.delete(id, appBuildScope) });
  }
  if (request.method === 'GET' && path === '/api/agent/config') {
    return send(response, 200, {
      providerConfigured: Boolean(env.FLUID_OPENROUTER_API_KEY)
    });
  }
  const memoryMatch = path.match(/^\/api\/memory\/([a-zA-Z0-9_.:-]+)$/);
  if (memoryMatch && request.method === 'PUT') return send(response, 200, { memory: await saveUserMemory(await readJson(request), memoryMatch[1]) });
  if (memoryMatch && request.method === 'DELETE') return send(response, 200, await forgetUserMemory(memoryMatch[1]));
  if (path === '/api/tasks' && request.method === 'GET') return send(response, 200, { tasks: await listTaskContexts({ ownerKind: url.searchParams.get('ownerKind') || undefined, ownerId: url.searchParams.get('ownerId') || undefined }) });
  if (path === '/api/tasks/checkpoint' && request.method === 'POST') return send(response, 200, { task: await saveTaskCheckpoint(await readJson(request)) });
  const taskMatch = path.match(/^\/api\/tasks\/([a-zA-Z0-9_.:-]+)$/);
  if (taskMatch && request.method === 'PATCH') return send(response, 200, { task: await updateTaskContext(taskMatch[1], await readJson(request)) });
  if (taskMatch && request.method === 'DELETE') return send(response, 200, await forgetTaskContext(taskMatch[1]));
  if (request.method === 'POST' && path === '/api/agent/propose') {
    if (!(await gateLegacyAi('nebula'))) return;
    const body = await readJson(request);
    if (body.current?.ownerKind === 'applet' && typeof body.current.ownerId === 'string') {
      const localApplet = (await sqliteQuery(`SELECT 1 AS present FROM applets WHERE id=${sqlText(body.current.ownerId)} LIMIT 1;`))[0];
      const sharedApplet = await collaborationStore.member(body.current.ownerId, principal);
      if (!localApplet && !sharedApplet) return send(response, 404, { error: 'This app is not available to your account.' });
      if (sharedApplet?.role === 'view') return send(response, 403, { error: 'Viewers can read this app but cannot ask its agent to change it.' });
    }
    if (body.recentUserMessages !== undefined && (!Array.isArray(body.recentUserMessages) || body.recentUserMessages.length > 6 || body.recentUserMessages.some(message => typeof message !== 'string' || message.length > 2000))) {
      return send(response, 400, { error: 'recentUserMessages must contain at most six user messages of at most 2,000 characters each.' });
    }
    const memoryContext = await selectedMemoryContext(body.memoryIds === undefined ? [] : body.memoryIds);
    const taskContext = await taskContextForAgent(body.current);
    let current = null;
    let instructionHandoff = null;
    if (body.current != null) {
      const reference = body.current;
      const scope = typeof reference.ownerId === 'string' ? await getScope(reference.ownerId) : null;
      if (!scope || scope.kind !== reference.ownerKind || scope.state.document.id !== reference.flowId) return send(response, 409, { error: 'The refinement owner is unavailable. Reload the flow.' });
      const head = scope.state.document.branches[scope.state.document.defaultBranch];
      const revision = activeRevision(scope.state, head);
      if (head !== reference.baseRevisionId || !revision.screens[reference.activeScreenId]) return send(response, 409, { error: 'The refinement revision or screen is stale. Reload the flow.' });
      instructionHandoff = verifySecondaryInstruction({ prompt: body.prompt, currentName: scope.state.name, currentSummary: scope.state.summary });
      if (instructionHandoff.disposition !== 'update') {
        const handoffStatus = instructionHandoff.disposition === 'handoff' ? 'handoff' : 'halted';
        return send(response, 409, {
          error: instructionHandoff.reason,
          code: 'INSTRUCTION_HANDOFF',
          handoff: { status: handoffStatus, ...instructionHandoff },
        });
      }
      current = { theme: scope.state.themesByRevision?.[head] ?? 'midnight', flowId: reference.flowId, baseRevisionId: head, name: scope.state.name, summary: scope.state.summary, activeScreenId: reference.activeScreenId, screens: Object.values(revision.screens), routes: revision.routes, entities: activeEntities(scope.state, head), actionBindings: activeBindings(scope.state, head), instructionContext: instructionHandoff };
    }
    const providerCapabilities = currentProviderCapabilities();
    const cancellation = new AbortController();
    const cancel = () => { if (!response.writableEnded) cancellation.abort(); };
    response.once('close', cancel);
    let result;
    const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim()
      ? body.apiKey
      : env.FLUID_OPENROUTER_API_KEY;
    const model = typeof body.model === 'string' && body.model.trim()
      ? body.model
      : env.FLUID_AGENT_MODEL;
    let memoryState = graphitiGateway?.status?.().configured ? 'unavailable' : 'disabled';
    let learnedPrinciples = [];
    const memoryScope = contextScopeForPrincipal(principal);
    try {
      const health = graphitiGateway ? await graphitiGateway.health() : { ready: false };
      if (health.ready === true) {
        memoryState = 'ready';
        const sensitivePrompt = isSensitivePrincipleInput(body.prompt);
        const recalled = sensitivePrompt ? { results: [] } : await graphitiGateway.search(memoryScope, body.prompt, { limit: 4, signal: cancellation.signal });
        memoryContext.push(...recalled.results.map((item, index) => ({ source: 'graphiti', kind: 'project_principle', label: `Project principle ${index + 1}`, content: item.fact, observedAt: item.valid_at, expiresAt: item.invalid_at })));
        if (!sensitivePrompt && projectPrincipleCurator && apiKey && model) {
          try {
            const learning = await projectPrincipleCurator.learn({
              scope: memoryScope,
              prompt: body.prompt,
              recentPrompts: body.recentUserMessages || [],
              knownPrinciples: recalled.results.map(item => item.fact),
              apiKey,
              model: env.FLUID_MEMORY_MODEL || model,
              signal: cancellation.signal,
            });
            learnedPrinciples = learning.learned || [];
            memoryContext.push(...learnedPrinciples.map((item, index) => ({ source: 'graphiti', kind: 'project_principle', label: `New project principle ${index + 1}`, content: item.statement })));
          } catch {
            // A curation failure is isolated from the user's app-generation request.
          }
        }
      }
    } catch (error) {
      if (cancellation.signal.aborted) throw error;
      if (memoryState !== 'disabled') memoryState = 'unavailable';
    }
    try {
      result = await proposeFlow({ ...body, apiKey, model, current, memoryContext, taskContext, providerCapabilities, signal: cancellation.signal, fetchImpl: agentFetchImpl });
    } finally { response.off('close', cancel); }
    if (response.destroyed) return;
    const requestId = typeof body.requestId === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(body.requestId) ? body.requestId : undefined;
    if (!result.valid) {
      const status = result.failureKind === 'cancelled' ? 499 : result.failureKind === 'provider' ? 502 : result.failureKind === 'deadline' ? 504 : 422;
      const error = result.failureKind === 'provider' ? 'The agent provider request failed.' : result.failureKind === 'deadline' ? 'The agent request timed out.' : 'The agent proposal did not pass validation.';
      return send(response, status, { error, issues: result.issues, diagnosticCode: result.diagnosticCode, timings: result.timings, requestId });
    }
    const currentBindings = new Set((Array.isArray(current?.actionBindings) ? current.actionBindings : []).map((binding) => `${binding.event}:${binding.operation}`));
    const unauthorized = result.proposal.actionBindings.filter((binding) => (GOOGLE_OPERATIONS.has(binding.operation) || CONNECTOR_OPERATIONS.has(binding.operation)) && !providerCapabilities.includes(binding.operation) && !currentBindings.has(`${binding.event}:${binding.operation}`));
    if (unauthorized.length) return send(response, 403, { error: 'The proposal includes Google operations that are not currently authorized on this host.', issues: unauthorized.map((binding) => `${binding.operation} requires connecting Google and granting its bounded scope.`), requestId });
      return send(response, 200, { proposal: result.proposal, timings: result.timings, requestId, memoryState, learnedPrinciples: learnedPrinciples.map(({ statement }) => ({ statement })), ...(instructionHandoff ? { handoff: { status: 'accepted', ...instructionHandoff } } : {}) });
  }
  if (request.method === 'POST' && path === '/api/sessions') {
    const body = await readJson(request); const id = body.id;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(id)) return send(response, 400, { error: 'A valid session id is required.' });
    const state = currentStateFromProposal(body.proposal);
    state.suggestedPrompts = validateSuggestedPrompts(body.suggestedPrompts);
    const existing = getSession(id);
    if (existing) {
      if (JSON.stringify(existing.state) !== JSON.stringify(state)) return send(response, 409, { error: 'This session id already contains a different app.' });
      return send(response, 200, { id, state: existing.state, reused: true });
    }
    saveEphemeralSession(id, state, { create: true });
    return send(response, 201, { id, state });
  }
  if (request.method === 'POST' && path === '/api/apps') {
    const body = await readJson(request, MAX_GRAPH_REQUEST_BYTES);
    const id = body.id;
    if (typeof id !== 'string' || !/^(?:app|session)_[A-Za-z0-9_-]{8,64}$/.test(id)) return send(response, 400, { error: 'A valid durable app id is required.' });
    const existing = await getApplet(id);
    if (existing) return send(response, 200, { id, applet: existing, state: existing, reused: true });
    const state = currentStateFromProposal(body.proposal);
    state.suggestedPrompts = validateSuggestedPrompts(body.suggestedPrompts);
    const applet = await persistApplet(id, state, { appendMessages: body.messages, pinSessionId: getSession(id) ? id : null });
    return send(response, 201, { id, applet, state: applet });
  }

  const dataMigrationMatch = path.match(/^\/api\/(sessions|applets)\/([a-zA-Z0-9_.:-]+)\/data-migrations(?:\/([a-zA-Z0-9_.:-]+)\/(restore))?$/);
  if (dataMigrationMatch) {
    const [, ownerKind, id, migrationId, operation] = dataMigrationMatch;
    const scope = await getScope(id);
    if (!scope || scope.kind !== (ownerKind === 'sessions' ? 'session' : 'applet')) return send(response, 404, { error: 'Data migration owner was not found.' });
    if (!migrationId && request.method === 'GET') return send(response, 200, { migrations: await listDataMigrations(scope) });
    if (migrationId && operation === 'restore' && request.method === 'POST') {
      const body = await readJson(request);
      const result = ownerKind === 'sessions'
        ? restoreSessionData(getSession(id), migrationId, body)
        : await restoreAppletData(scope, migrationId, body);
      return send(response, 200, result);
    }
    if (migrationId && !operation && request.method === 'DELETE') {
      const forgotten = ownerKind === 'sessions'
        ? (() => { const session = getSession(id); const before = session.dataMigrations.length; session.dataMigrations = session.dataMigrations.filter((item) => item.id !== migrationId); return session.dataMigrations.length < before; })()
        : await forgetDataMigration(scope, migrationId);
      if (!forgotten) return send(response, 404, { error: 'Data snapshot was not found.' });
      return send(response, 200, { forgotten: true });
    }
    return send(response, 405, { error: 'Method not allowed.' });
  }

  const receiptMatch = path.match(/^\/api\/(sessions|applets)\/([a-zA-Z0-9_.:-]+)\/receipts(?:\/([a-zA-Z0-9_.:-]+))?$/);
  if (receiptMatch && ['GET', 'POST'].includes(request.method)) {
    const [, , id, invocationId] = receiptMatch;
    const scope = await getScope(id);
    if (!scope) return send(response, 404, { error: 'Action owner was not found.' });
    if (request.method === 'POST') {
      if (!invocationId) return send(response, 400, { error: 'An invocation ID is required for receipt reconciliation.' });
      const body = await readJson(request);
      const reconciliation = await resolveActionReceipt(scope, invocationId, body.decision);
      return send(response, 200, reconciliation?.receipt ? reconciliation : { receipt: reconciliation });
    }
    if (!invocationId) return send(response, 200, { receipts: await listPendingActionReceipts(scope) });
    const receipt = await readActionReceipt(scope, invocationId);
    if (!receipt) return send(response, 404, { error: 'Action receipt was not found.' });
    return send(response, 200, { receipt: safeReceipt(receipt) });
  }

  const sessionMatch = path.match(/^\/api\/sessions\/([a-zA-Z0-9_.:-]+)(?:\/(data|action|pin|contracts))?$/);
  const appletMatch = path.match(/^\/api\/applets\/([a-zA-Z0-9_.:-]+)(?:\/(data|action|graph|graph\/runtime|graph\/seed|graph\/commit|contracts|messages))?$/);
  if (sessionMatch) {
    const [, id, endpoint] = sessionMatch;
    if (!endpoint && request.method === 'DELETE') {
      if (!ephemeralSessions().has(id)) return send(response, 404, { error: 'Temporary session was not found.' });
      const timestamp = now();
      await sqliteWrite(`UPDATE task_contexts SET status='paused',version=version+1,updated_at=${sqlText(timestamp)} WHERE owner_kind='session' AND owner_id=${sqlText(id)} AND status='active';`);
      ephemeralSessions().delete(id);
      return send(response, 200, { deleted: true });
    }
    const scope = await getScope(id);
    if (endpoint === 'pin' && request.method === 'POST') {
      if (!scope || scope.kind !== 'session') return send(response, 404, { error: 'Temporary session was not found.' });
      const body = await readJson(request, MAX_GRAPH_REQUEST_BYTES);
      const graphSnapshot = body.graphSnapshot || null;
      const saved = await persistApplet(id, scope.state, { graphSnapshot, pinSessionId: id, appendMessages: body.messages });
      return send(response, 201, { applet: saved });
    }
    if (!scope || scope.kind !== 'session') return send(response, 404, { error: 'Temporary session was not found.' });
    if (!endpoint && request.method === 'PUT') {
      const body = await readJson(request);
      stateResponse(body.state);
      if (typeof body.expectedBaseRevisionId !== 'string' || !body.expectedBaseRevisionId) return send(response, 400, { error: 'An expectedBaseRevisionId is required to update an app.' });
      const saved = saveEphemeralSession(id, body.state, { expectedBaseRevisionId: body.expectedBaseRevisionId, allowDestructive: !!body.confirmDestructive });
      return send(response, 200, saved);
    }
    if (endpoint === 'data' && request.method === 'GET') return send(response, 200, { viewModel: await readViewModel(scope, url.searchParams.get('revisionId') || undefined) });
    if (endpoint === 'contracts' && request.method === 'GET') return send(response, 200, actionContracts(scope, url.searchParams.get('revisionId') || undefined));
    if (endpoint === 'action' && request.method === 'POST') return send(response, 200, await executeAction(scope, await readJson(request), { env, fetchImpl: agentFetchImpl }));
    return send(response, 405, { error: 'Method not allowed.' });
  }
  if (appletMatch) {
    const [, id, endpoint] = appletMatch;
    const applet = await getApplet(id);
    if (!applet) return send(response, 404, { error: 'Saved applet was not found.' });
    if (!endpoint && request.method === 'DELETE') {
      await assistant.deleteSharedGeneratedApp(id, principal);
      return send(response, 200, await deleteApplet(id, principal));
    }
    if (!endpoint && request.method === 'GET') return send(response, 200, { applet });
    if (endpoint === 'messages' && request.method === 'GET') return send(response, 200, { messages: await listAppletMessages(id, principal) });
    if (endpoint === 'messages' && request.method === 'POST') {
      const body = await readJson(request);
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['message_id','content'].includes(key)) || typeof body.message_id !== 'string' || !APPLET_MESSAGE_ID.test(body.message_id) || typeof body.content !== 'string' || !body.content.trim() || body.content.length > MAX_APPLET_MESSAGE_CHARS) return send(response, 400, { error: 'A message needs a valid ID and text up to 4,000 characters.' });
      const sharedMember = await collaborationStore?.member(id, principal);
      if (sharedMember) await collaborationStore.appendMessage(id, principal, { message_id: body.message_id, content: body.content.trim() });
      else await sqliteWrite(['BEGIN IMMEDIATE;', ...(await appletMessageInsertSql(id, [{ message_id: body.message_id, role: 'user', content: body.content.trim() }])), 'COMMIT;'].join('\n'));
      const message = (await listAppletMessages(id, principal)).find(item => item.message_id === body.message_id);
      return send(response, 201, { message });
    }
    if (!endpoint && request.method === 'PUT') {
      const body = await readJson(request);
      stateResponse(body.state);
      if (typeof body.expectedBaseRevisionId !== 'string' || !body.expectedBaseRevisionId) return send(response, 400, { error: 'An expectedBaseRevisionId is required to update an app.' });
      const saved = await persistApplet(id, body.state, { expectedBaseRevisionId: body.expectedBaseRevisionId, allowDestructive: !!body.confirmDestructive, appendMessages: body.messages });
      return send(response, 200, { applet: saved });
    }
    if (endpoint === 'data' && request.method === 'GET') return send(response, 200, { viewModel: await readViewModel({ kind: 'applet', state: applet, id }, url.searchParams.get('revisionId') || undefined) });
    if (endpoint === 'contracts' && request.method === 'GET') return send(response, 200, actionContracts({ kind: 'applet', state: applet, id }, url.searchParams.get('revisionId') || undefined));
    if (endpoint === 'action' && request.method === 'POST') return send(response, 200, await executeAction({ kind: 'applet', state: applet, id }, await readJson(request), { env, fetchImpl: agentFetchImpl }));
    if (endpoint === 'graph' && request.method === 'GET') {
      const snapshot = await purgeExpiredGraphOutputs(id);
      return send(response, 200, { snapshot: graphMetadataSnapshot(snapshot), includesOutputValues: false });
    }
    if (endpoint === 'graph/runtime' && request.method === 'GET') {
      return send(response, 200, { snapshot: await purgeExpiredGraphOutputs(id), includesOutputValues: true });
    }
    if (endpoint === 'graph/seed' && request.method === 'POST') {
      const body = await readJson(request, MAX_GRAPH_REQUEST_BYTES);
      if (applet.graphSnapshot) return send(response, 409, { error: 'Flow graph is already initialized.' });
      const snapshot = body.snapshot;
      const graphCheck = validateFlowGraphSnapshot(snapshot);
      if (!graphCheck.valid) return send(response, 400, { error: 'Flow graph is invalid.', issues: graphCheck.issues });
      if (!graphMatchesFlow(snapshot, applet)) return send(response, 400, { error: 'Flow graph does not belong to this flow revision, screen, or action contract.' });
      const storedSnapshot = pruneExpiredGraphSnapshot(snapshot).snapshot;
      const graphJson = serializeGraphSnapshot(storedSnapshot);
      await sqliteWrite(`UPDATE applets SET graph_json=${sqlText(graphJson)} WHERE id=${sqlText(id)} AND graph_json IS NULL;`);
      return send(response, 200, { snapshot: graphMetadataSnapshot(storedSnapshot), includesOutputValues: false });
    }
    if (endpoint === 'graph/commit' && request.method === 'POST') {
      const body = await readJson(request, MAX_GRAPH_REQUEST_BYTES);
      const current = await purgeExpiredGraphOutputs(id);
      const currentRevision = current?.revision ?? 0;
      if (currentRevision !== body.expectedRevision || !Number.isSafeInteger(body.next?.revision) || body.next.revision !== currentRevision + 1) return send(response, 409, { error: 'Flow graph changed; reload before retrying.' });
      const next = body.next;
      const graphCheck = validateFlowGraphSnapshot(next);
      if (!graphCheck.valid) return send(response, 400, { error: 'Flow graph is invalid.', issues: graphCheck.issues });
      if (!graphMatchesFlow(next, applet)) return send(response, 400, { error: 'Flow graph does not belong to this flow revision, screen, or action contract.' });
      if (next.outputs.some((output) => Date.parse(output.expiresAt) <= Date.now())) return send(response, 400, { error: 'Expired output values must be removed before a graph commit.' });
      const graphJson = serializeGraphSnapshot(next);
      await sqliteWrite(`BEGIN IMMEDIATE;
UPDATE applets SET graph_json=${sqlText(graphJson)} WHERE id=${sqlText(id)} AND COALESCE(CAST(json_extract(graph_json,'$.revision') AS INTEGER),0)=${currentRevision};
SELECT changes() AS changed;
COMMIT;`);
      const saved = await getRawGraphSnapshot(id);
      if (saved?.revision !== next.revision || JSON.stringify(saved) !== JSON.stringify(next)) return send(response, 409, { error: 'Flow graph commit lost a concurrent update.' });
      return send(response, 200, { snapshot: graphMetadataSnapshot(saved), includesOutputValues: false });
    }
    return send(response, 405, { error: 'Method not allowed.' });
  }
  return send(response, 404, { error: 'API route was not found.' });
}

function escapeHtmlMeta(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function serveFile(request, response, url, extraConnectOrigins = '', v3Store = null) {
  const embedMode = url.pathname === '/assistant' && url.searchParams.get('embed') === '1';
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch {
    response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); response.end('Invalid path'); return;
  }
  if (pathname.startsWith('/assets/app-icons/')) pathname = `/apps/fluid-workspace/public${pathname}`;
  const webRoot = resolve(projectRoot, 'apps/space-mango-web/dist');
  if (pathname === '/' && process.env.SPACE_MANGO_APP_ONLY === '1' && url.searchParams.get('marketing') !== '1' && !url.searchParams.has('view') && !url.searchParams.has('space')) {
    response.writeHead(302, { Location: '/?view=apps', 'Cache-Control': 'no-store' });
    response.end();
    return;
  }
  if (pathname === '/' || pathname === '/app' || /^\/s\/[^/]+\/?$/.test(pathname)) pathname = '/apps/space-mango-web/dist/index.html';
  else if (pathname === '/manifesto' || pathname === '/manifesto/') pathname = '/apps/space-mango-web/dist/manifesto/index.html';
  else if (pathname === '/assistant') pathname = '/apps/fluid-workspace/public/assistant.html';
  else if (pathname.startsWith('/apps/space-mango-web/')) pathname = `/apps/space-mango-web/dist/${pathname.slice('/apps/space-mango-web/'.length)}`;
  else if (!pathname.startsWith('/api/') && !pathname.startsWith('/auth/') && !pathname.startsWith('/oauth/') && !pathname.startsWith('/apps/fluid-workspace/') && !pathname.startsWith('/dist/') && !pathname.startsWith('/node_modules/')) {
    const candidate = resolve(webRoot, `.${pathname}`);
    if (candidate === webRoot || candidate.startsWith(webRoot + sep)) {
      try { await access(candidate); pathname = `/apps/space-mango-web/dist${pathname}`; }
      catch {
        // Serve React's entrypoint for client-side routes; unknown file-like paths stay 404.
        if (!extname(pathname) && request.headers.accept?.includes('text/html')) pathname = '/apps/space-mango-web/dist/index.html';
      }
    }
  }
  const allowed = pathname.startsWith('/apps/fluid-workspace/public/') || pathname.startsWith('/apps/space-mango-web/dist/') || ['/apps/fluid-workspace/domain.js', '/apps/fluid-workspace/report-query.js', '/apps/fluid-workspace/schema-check.js'].includes(pathname) || pathname.startsWith('/dist/') || pathname.startsWith('/node_modules/layout-sans/') || pathname.startsWith('/node_modules/@chenglou/pretext/');
  if (!allowed) {
    response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); response.end('Forbidden'); return;
  }
  const file = resolve(projectRoot, `.${pathname}`);
  if (!(file === projectRoot || file.startsWith(projectRoot + sep))) {
    response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); response.end('Forbidden'); return;
  }
  try {
    const nonce = randomBytes(18).toString('base64');
    let body = await readFile(file);
    if (pathname.startsWith('/dist/') && extname(file) === '.js') {
      body = Buffer.from(body.toString('utf8')
        .replaceAll("from 'layout-sans'", "from '/node_modules/layout-sans/dist/index.js'")
        .replaceAll('from "layout-sans"', 'from "/node_modules/layout-sans/dist/index.js"')
        .replaceAll("from '@chenglou/pretext'", "from '/node_modules/@chenglou/pretext/dist/layout.js'")
        .replaceAll('from "@chenglou/pretext"', 'from "/node_modules/@chenglou/pretext/dist/layout.js"'));
    }
    if (extname(file) === '.html') {
      let html = body
        .toString('utf8')
        .replaceAll('__CSP_NONCE__', nonce)
        .replace(/<script(?![^>]*\bnonce=)/gi, `<script nonce="${nonce}"`);
      const shareMatch = url.pathname.match(/^\/s\/([^/]+)\/?$/);
      if (shareMatch && v3Store && typeof v3Store.resolveShareToken === 'function') {
        try {
          const shareToken = decodeURIComponent(shareMatch[1]);
          const resolved = await Promise.resolve()
            .then(() => v3Store.resolveShareToken(shareToken))
            .catch(() => null);
          const resolvedName = resolved?.name || resolved?.space?.space?.name || resolved?.space?.name;
          if (resolvedName) {
            const safeSpaceName = escapeHtmlMeta(resolvedName);
            const cardCount = Array.isArray(resolved?.cards)
              ? resolved.cards.length
              : Array.isArray(resolved?.spec?.cards)
                ? resolved.spec.cards.length
                : 0;
            const ogTitle = `${safeSpaceName} — Shared on Space Mango`;
            const ogDesc = `${cardCount} interactive Cards · Open or make it yours`;
            html = html
              .replace(/<title>[^<]*<\/title>/i, `<title>${ogTitle}</title>`)
              .replace(/<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${ogTitle}" />`)
              .replace(/<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${ogDesc}" />`)
              .replace(/<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:title" content="${ogTitle}" />`)
              .replace(/<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:description" content="${ogDesc}" />`);
          }
        } catch {
          // Fall back to default Space Mango OpenGraph tags if token resolution fails.
        }
      }
      body = Buffer.from(html);
    }
    const firebaseConnect = 'https://*.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://apis.google.com';
    const hashedAsset = isImmutableViteAsset(url.pathname);
    const headers = {
      'Content-Type': MIME[extname(file)] || 'application/octet-stream',
      'Cache-Control': hashedAsset ? 'public, max-age=31536000, immutable' : 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': `default-src 'self'; script-src 'self' 'nonce-${nonce}' https://apis.google.com https://*.firebaseapp.com; worker-src 'self'; frame-src 'self' https://*.firebaseapp.com https://accounts.google.com; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self' ${firebaseConnect}${extraConnectOrigins ? ` ${extraConnectOrigins}` : ''}; img-src 'self' data: blob: https:; object-src 'none'; base-uri 'none'`,
    };
    if (pathname.endsWith('/sw.js')) headers['Service-Worker-Allowed'] = '/';
    if (embedMode) headers['X-Frame-Options'] = 'SAMEORIGIN';
    response.writeHead(200, headers);
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); response.end('Not found');
  }
}

export async function createWorkspaceServer(options = {}) {
  const dbPath = options.databasePath || databasePath;
  activeDatabasePath = dbPath;
  const runtimeId = randomUUID();
  const collaborationPath = options.collaborationDatabasePath || `${dbPath}.shared.sqlite`;
  const env = options.env || process.env;
  const workspaceDatabaseUrl = resolveWorkspaceDatabaseUrl(env);
  // Prefer explicitly configured database targets. Integration-provided
  // POSTGRES_URL is a fallback only when an explicit URL is absent.
  const resourceDatabaseUrl = resolveResourceDatabaseUrl(env);
  const production = isProductionRuntime(env);
  let publicOrigin = '';
  const configuredPublicOrigin = resolvePublicOrigin(env);
  if (configuredPublicOrigin) {
    let parsed;
    try { parsed = new URL(configuredPublicOrigin); } catch { throw new Error('The configured public origin must be an absolute HTTPS origin.'); }
    if (parsed.protocol !== 'https:' || parsed.origin !== configuredPublicOrigin || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) throw new Error('The configured public origin must be a bare HTTPS origin without credentials, path, query, or fragment.');
    publicOrigin = parsed.origin;
  }
  const cloudSqlConfigured = isCloudSqlConfigured(env);
  if (production && !publicOrigin && !cloudSqlConfigured) {
    throw new Error('Production startup requires FLUID_PUBLIC_ORIGIN to resolve the deployed HTTPS origin.');
  }
  assertProductionHost(env);
  if (production && !cloudSqlConfigured && !env.FLUID_WORKSPACE_DATABASE_URL && !options.workspacePool) {
    throw new Error('Production startup requires Cloud SQL (SQL_HOST, SQL_USER, SQL_DB_NAME) or FLUID_WORKSPACE_DATABASE_URL.');
  }
  const legacySqliteEnabled = !production && (env.FLUID_WORKSPACE_LEGACY_SQLITE ?? process.env.FLUID_WORKSPACE_LEGACY_SQLITE) === '1';
  const cloudSqlPool = cloudSqlConfigured ? getCloudSqlPool(env) : null;
  if (!cloudSqlPool && !options.workspacePool && !workspaceDatabaseUrl && !legacySqliteEnabled) {
    console.warn('[Space Mango] No Cloud SQL or PostgreSQL database configured — starting with in-memory store.');
  }
  const firebaseAuth = new FirebaseWorkspaceAuth({ env, verifyIdTokenImpl: options.verifyIdTokenImpl || null });
  const hasOidcAuth = ['FLUID_OIDC_ISSUER', 'FLUID_OIDC_CLIENT_ID', 'FLUID_OIDC_CLIENT_SECRET', 'FLUID_OIDC_REDIRECT_URI', 'FLUID_OIDC_ORG_CLAIM', 'FLUID_OIDC_ORG_VALUE'].every(key => Boolean(env[key]));
  if (production && !firebaseAuth.configured && !hasOidcAuth) {
    throw new Error('Production startup requires Firebase Authentication or organization OIDC; anonymous local-owner access is disabled.');
  }
  if (production) {
    try { await access(resolve(projectRoot, 'apps/space-mango-web/dist/index.html')); }
    catch { throw new Error('Production startup requires the React client build. Run npm run build.'); }
  }
  const ownsWorkspacePool = !options.workspacePool && Boolean(workspaceDatabaseUrl);
  const workspacePool = options.workspacePool || (ownsWorkspacePool
    ? new Pool({ ...postgresConnectionConfig(workspaceDatabaseUrl, env), max: Number(env.FLUID_DATABASE_POOL_MAX || 5), connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000, keepAlive: true })
    : null);
  if (workspacePool) {
    try { await verifyWorkspacePostgres(workspacePool); }
    catch (error) {
      if (ownsWorkspacePool) await workspacePool.end();
      throw error;
    }
  }
  let legacyRuntime = null;
  if (!workspacePool) {
    if (legacySqliteEnabled) {
      try {
        legacyRuntime = (await import('./archive/sqlite/runtime.js')).createLegacySqliteRuntime({
          splitSqlStatements, sqlText, now, MAX_DATA_MIGRATION_RECORDS, MAX_DATA_MIGRATION_BYTES, MAX_APPLET_MESSAGE_CHARS,
        });
      } catch {
        console.warn('[Space Mango] better-sqlite3 unavailable — falling back to in-memory runtime.');
        legacyRuntime = (await import('./archive/sqlite/memory-runtime.js')).createMemoryLegacyRuntime();
      }
    } else {
      legacyRuntime = (await import('./archive/sqlite/memory-runtime.js')).createMemoryLegacyRuntime();
    }
  }
  let collaborationStore;
  if (workspacePool) collaborationStore = createPostgresCollaborationStore(workspacePool);
  else {
    if (legacySqliteEnabled) await mkdir(resolve(collaborationPath, '..'), { recursive: true });
    collaborationStore = legacyRuntime.createCollaborationStore(collaborationPath);
    if (legacySqliteEnabled) await chmod(collaborationPath, 0o600).catch(() => {});
  }
  const runtimeEnv = publicOrigin ? { ...env, FLUID_PUBLIC_ORIGIN: publicOrigin } : env;
  const contextGateway = options.contextGateway || createContextGateway({ env: runtimeEnv, fetchImpl: options.contextFetchImpl || globalThis.fetch });
  const projectPrincipleCurator = options.projectPrincipleCurator || createProjectPrincipleCurator({ contextGateway, fetchImpl: options.agentFetchImpl || globalThis.fetch });
  const activeAppBuilds = new Map();
  const assistant = createAssistantService({ databasePath: dbPath, env: { ...runtimeEnv, FLUID_RESOURCE_DATABASE_URL: resourceDatabaseUrl }, connectionConfig: options.resourceConnectionConfig, agentFetchImpl: options.agentFetchImpl || globalThis.fetch, contextGateway, collaborationStore, calendarReadImpl: options.assistantCalendarReadImpl,
    legacyImport: async (body) => {
      const state = await getApplet(body.applet_id);
      if (!state) throw Object.assign(new Error('Legacy applet is unavailable.'), { status: 404, code: 'NOT_AVAILABLE' });
      const entity = activeEntities(state).find(item => item.name === body.entity);
      const titleField = entity?.fields.find(field => field.name === body.title_field && field.type === 'string');
      if (!titleField || body.due_field && !entity.fields.some(field => field.name === body.due_field && field.type === 'date') || body.notes_field && !entity.fields.some(field => field.name === body.notes_field && field.type === 'string')) throw Object.assign(new Error('Choose valid legacy field mappings.'), { status: 400, code: 'INVALID_ARGUMENT' });
      const count = (await sqliteQuery(`SELECT COUNT(*) AS count FROM records WHERE applet_id=${sqlText(body.applet_id)} AND entity=${sqlText(body.entity)} AND archived=0`))[0].count;
      if (count > 5000) throw Object.assign(new Error('Import supports at most 5000 active records per explicit batch.'), { status: 413, code: 'INVALID_ARGUMENT' });
      return (await rowsFromSql(body.applet_id, body.entity)).map(row => ({ id: row.id, state: { title: row[body.title_field], notes: body.notes_field ? row[body.notes_field] || '' : '', status: 'open', due: body.due_field && row[body.due_field] ? { date: row[body.due_field], time_zone: body.time_zone || 'UTC' } : null, completed_at: null } }));
    },
    generatedAppImport: async ({ app_id, entities }) => {
      const scope=await getScope(app_id);
      if(!scope)return {};
      const imported={};let total=0;
      for(const entity of entities){
        const rows=scope.kind==='applet'?await rowsFromSql(scope.id,entity.name,true,5001):(scope.records.get(entity.name)||[]).map(record=>structuredClone(record));
        if(rows.length>5000)throw Object.assign(new Error(`Legacy migration for '${entity.name}' is limited to 5,000 records.`),{status:413,code:'RESOURCE_LIMIT'});
        total+=rows.length;if(total>10_000)throw Object.assign(new Error('Legacy migration is limited to 10,000 records per app registration.'),{status:413,code:'RESOURCE_LIMIT'});
        imported[entity.name]=rows;
      }
      return imported;
    }
  });
  const oidc = new SingleOrganizationOidc({ env: runtimeEnv, fetchImpl: options.oidcFetchImpl || globalThis.fetch });
  if (oidc.configured && firebaseAuth.configured) throw new Error('Configure one workspace sign-in provider: Firebase or OIDC.');
  const authenticationRequired = oidc.configured || firebaseAuth.configured;
  const cookieSecure = Boolean(publicOrigin) || (oidc.configured && new URL(oidc.redirectUri).protocol === 'https:');
  const cookieName = cookieSecure ? '__Host-fluid_session' : 'fluid_session';
  const oidcStateCookieName = cookieSecure ? '__Host-fluid_oidc_state' : 'fluid_oidc_state';
  const sessionMaxAgeSeconds = 8 * 60 * 60;
  const authSessions = new Map();
  const googleConnectors = new Map();
  const connectorHydrations = new Map();
  const connectorOAuthStores = new Map();
  const pendingGoogleAuthorizations = new Map();
  const localGoogleConnector = new GoogleWorkspaceConnector({ env: runtimeEnv, fetchImpl: options.googleFetchImpl || globalThis.fetch });
  const oauthPool = cloudSqlPool || workspacePool;
  const aiEphemeralStore = resolveAiEphemeralStore({ pool: oauthPool, env: runtimeEnv });
  const connectorOAuthStore = (connectorId, connector) => {
    if (!oauthPool || !connector?.configured) return null;
    if (connectorOAuthStores.has(connectorId)) return connectorOAuthStores.get(connectorId);
    const prefix = connectorId === 'google' ? 'GOOGLE_OAUTH_' : `SPACE_MANGO_${connectorId.toUpperCase().replaceAll('-', '_')}_`;
    const clientSecret = runtimeEnv[`${prefix}CLIENT_SECRET`];
    if (!clientSecret) return null;
    const store = createGoogleOAuthStore(oauthPool, { clientSecret });
    connectorOAuthStores.set(connectorId, store);
    return store;
  };
  const userDatabaseInitializations = new Map();
  const userMaintenanceAt = new Map();
  let expiryTimer = null;
  const configuredRetention = options.graphHistoryRetentionDays ?? process.env.FLUID_GRAPH_HISTORY_DAYS ?? DEFAULT_GRAPH_HISTORY_RETENTION_DAYS;
  const parsedRetention = Number(configuredRetention);
  const graphHistoryRetentionDays = Number.isSafeInteger(parsedRetention) && parsedRetention >= 0 && parsedRetention <= 36_500
    ? parsedRetention
    : DEFAULT_GRAPH_HISTORY_RETENTION_DAYS;
  const localContext = { runtimeId, principal: null, databasePath: dbPath, googleConnector: localGoogleConnector, collaborationStore, workspacePool, legacySqliteRuntime: legacyRuntime };
  let nextGraphHistoryCompaction = 0;
  const maintain = () => workspaceContext.run(localContext, async () => {
    const shouldCompactGraphHistory = graphHistoryRetentionDays > 0 && Date.now() >= nextGraphHistoryCompaction;
    await runWorkspaceMaintenance({ compactHistory: shouldCompactGraphHistory, retentionDays: graphHistoryRetentionDays });
    if (shouldCompactGraphHistory) nextGraphHistoryCompaction = Date.now() + 86_400_000;
  });
  if (!authenticationRequired) {
    if (legacyRuntime) await mkdir(resolve(dbPath, '..'), { recursive: true });
    await workspaceContext.run(localContext, () => initializeDatabase(dbPath));
    await maintain();
    expiryTimer = setInterval(() => { void maintain().catch(error => console.warn('Workspace maintenance failed:', error)); }, 30_000);
    expiryTimer.unref();
  }
  const localConnectorPrincipal = { issuer: 'local://space-mango', subject: runtimeId };
  const localConnectorActorKey = createHash('sha256').update(`${localConnectorPrincipal.issuer}\u0000${localConnectorPrincipal.subject}`).digest('hex');
  const persistableConnector = (connector, actorId, connectorId) => {
    const store = connectorOAuthStore(connectorId, connector);
    return store ? new Proxy(connector, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      if (value.constructor?.name !== 'AsyncFunction') return value.bind(target);
      return async (...args) => {
        try { return await value.apply(target, args); }
        finally { await store.saveTokens(actorId, target.tokens, connectorId); }
      };
    }
  }) : connector;
  };
  const restoreStoredConnectorTokens = async (connector, actorId, connectorId) => {
    const store = connectorOAuthStore(connectorId, connector);
    if (!store) return;
    try { connector.restoreTokens(await store.getTokens(actorId, connectorId)); }
    catch (error) {
      if (error?.code !== 'OAUTH_STORAGE_KEY_INVALID') throw error;
      // A provider client secret rotation changes the derived storage key.
      // Drop only that provider credential so it can be reconnected.
      console.warn(`[connector:${connectorId}] Stored credentials need reconnection after an encryption-key change.`);
      await store.deleteTokens(actorId, connectorId);
      connector.restoreTokens(null);
    }
  };
  const connectorFactory = {
    google: () => new GoogleWorkspaceConnector({ env: runtimeEnv, fetchImpl: options.googleFetchImpl || globalThis.fetch }),
    'google-drive': () => new GoogleDriveConnector({ env: runtimeEnv, fetchImpl: options.googleFetchImpl || globalThis.fetch }),
    'microsoft-365': () => new Microsoft365Connector({ env: runtimeEnv, fetchImpl: options.googleFetchImpl || globalThis.fetch }),
    github: () => new DevelopmentProductivityConnector('github', { env: runtimeEnv, fetchImpl: options.googleFetchImpl || globalThis.fetch }),
    dropbox: () => new DevelopmentProductivityConnector('dropbox', { env: runtimeEnv, fetchImpl: options.googleFetchImpl || globalThis.fetch }),
    trello: () => new DevelopmentProductivityConnector('trello', { env: runtimeEnv, fetchImpl: options.googleFetchImpl || globalThis.fetch }),
    slack: () => new SlackConnector({ env: runtimeEnv, fetchImpl: options.googleFetchImpl || globalThis.fetch }),
    notion: () => new NotionConnector({ env: runtimeEnv, fetchImpl: options.googleFetchImpl || globalThis.fetch }),
    linear: () => new LinearConnector({ env: runtimeEnv, fetchImpl: options.googleFetchImpl || globalThis.fetch }),
    airtable: () => new AirtableConnector({ env: runtimeEnv, fetchImpl: options.googleFetchImpl || globalThis.fetch }),
    hubspot: () => new HubSpotConnector({ env: runtimeEnv, fetchImpl: options.googleFetchImpl || globalThis.fetch }),
    jira: () => new JiraConnector({ env: runtimeEnv, fetchImpl: options.googleFetchImpl || globalThis.fetch }),
    zoom: () => new ZoomConnector({ env: runtimeEnv, fetchImpl: options.googleFetchImpl || globalThis.fetch }),
  };
  const connectorPool = createActorScopedConnectorPool({ adapterIds: Object.keys(connectorFactory), adapterFactory: (connectorId, actorKey) => {
    if (actorKey === localConnectorActorKey && connectorId === 'google') return localGoogleConnector;
    const connector = persistableConnector(connectorFactory[connectorId](), actorKey, connectorId);
    boundedMapSet(googleConnectors, `${actorKey}:${connectorId}`, connector);
    return connector;
  } });
  const hydrateActorConnector = async (principal, connectorId) => {
    const connector = connectorPool.adapter(principal, connectorId);
    if (connector.tokens) return connector;
    const actorId = connectorActorKey(principal);
    const hydrationKey = `${actorId}:${connectorId}`;
    let pending = connectorHydrations.get(hydrationKey);
    if (!pending) {
      pending = restoreStoredConnectorTokens(connector, actorId, connectorId);
      connectorHydrations.set(hydrationKey, pending);
    }
    try { await pending; }
    finally { if (connectorHydrations.get(hydrationKey) === pending) connectorHydrations.delete(hydrationKey); }
    return connector;
  };
  const principalConnector = (principal) => {
    if (!principal) return localGoogleConnector;
    return connectorPool.adapter(principal, 'google');
  };
  const getAuthSession = (request) => {
    const id = parseCookies(request).get(cookieName);
    if (!id) return null;
    const session = authSessions.get(id);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) { authSessions.delete(id); return null; }
    return { id, session };
  };
  const initializePrincipalDatabase = async (path, context) => {
    let pending = userDatabaseInitializations.get(path);
    if (!pending) {
      pending = (async () => {
        if (!workspacePool && legacySqliteEnabled) {
          const ownerDirectory = resolve(path, '..');
          await mkdir(ownerDirectory, { recursive: true, mode: 0o700 });
          await chmod(ownerDirectory, 0o700);
        }
        await workspaceContext.run(context, () => initializeDatabase(path));
        if (!workspacePool && legacySqliteEnabled) await chmod(path, 0o600).catch(() => {});
        await workspaceContext.run(context, async () => runWorkspaceMaintenance({ compactHistory: true, retentionDays: graphHistoryRetentionDays }));
        boundedMapSet(userMaintenanceAt, path, Date.now() + 30_000);
      })();
      boundedMapSet(userDatabaseInitializations, path, pending);
      pending.catch(() => userDatabaseInitializations.delete(path));
    }
    await pending;
    const due = Date.now() >= (userMaintenanceAt.get(path) || 0);
    if (due) {
      await workspaceContext.run(context, async () => runWorkspaceMaintenance());
      boundedMapSet(userMaintenanceAt, path, Date.now() + 30_000);
    }
  };
  const v3Store = createV3PostgresStore({
    pool: cloudSqlPool || workspacePool,
    pg,
    env: runtimeEnv,
    seedSamples: process.env.SPACE_MANGO_V3_SEED_SAMPLES === '1',
  });
  const v3Router = createV3Router({
    store: v3Store,
    connectorPool,
    env: runtimeEnv,
    resolvePrincipal: () => workspaceContext.getStore()?.principal || localConnectorPrincipal,
    resolveActor: (req) => {
      const ctx = workspaceContext.getStore();
      if (ctx?.principal) {
        return {
          id: ctx.principal.subject || ctx.principal.email || 'usr_authenticated',
          name: ctx.principal.name || ctx.principal.email || 'Member',
          email: ctx.principal.email || ''
        };
      }
      const headerActor = req.headers['x-space-mango-actor'];
      if (typeof headerActor === 'string' && headerActor.trim()) {
        return { id: headerActor.trim(), name: headerActor.trim() };
      }
      return { id: 'usr_local', name: 'Workspace Owner' };
    }
  });
  const server = createServer(async (request, response) => {
    try {
      const requestUrl = new URL(request.url || '/', `http://${host}:${port}`);
      const url = oidc.configured && requestUrl.pathname === '/oauth/oidc/callback'
        ? new URL(`${requestUrl.pathname}${requestUrl.search}`, oidc.redirectUri)
        : requestUrl;
      const connectorOAuthCallback = url.pathname.match(/^\/oauth\/([a-z0-9-]+)\/callback$/);
      if (connectorOAuthCallback && request.method === 'GET') {
        const connectorId = connectorOAuthCallback[1];
        const state = url.searchParams.get('state') || '';
        const cookieName = oauthCookieName(connectorId);
        const browserState = parseCookies(request).get(cookieName) || '';
        const secure = Boolean(publicOrigin) || production;
        const clearStateCookie = sessionCookie(cookieName, '', { secure, maxAge: 0 });
        const finishGoogleCallback = (result, reason = '') => {
          const query = new URLSearchParams({ settings: '1', settingsReturn: 'home', connector: connectorId, oauth: result });
          if (reason) query.set('reason', reason);
          response.writeHead(303, { Location: `/?${query}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Set-Cookie': clearStateCookie });
          response.end();
        };
        if (!constantCookieEqual(state, browserState)) { finishGoogleCallback('error', 'state'); return; }
        let pending = null;
        try {
          const connector = connectorPool.adapter(localConnectorPrincipal, connectorId);
          const store = connectorOAuthStore(connectorId, connector);
          if (store) {
            const recovered = await store.consumePending(state, connectorId);
            if (recovered) {
              const recoveredActor = connectorActorKey(recovered.principal);
              if (recoveredActor === recovered.actorId) {
                const actorConnector = connectorPool.adapter(recovered.principal, connectorId);
                await hydrateActorConnector(recovered.principal, connectorId);
                actorConnector.restorePendingAuthorization(state, recovered.verifier, recovered.expiresAt);
                pending = { connector: actorConnector, connectorId, expiresAt: recovered.expiresAt };
              }
            }
          } else {
            pending = pendingGoogleAuthorizations.get(state) || null;
            pendingGoogleAuthorizations.delete(state);
            for (const [key, value] of pendingGoogleAuthorizations) if (value.expiresAt <= Date.now()) pendingGoogleAuthorizations.delete(key);
            if (pending?.connectorId !== connectorId) pending = null;
          }
        } catch (error) {
          console.warn(`[connector:${connectorId}] Could not restore pending authorization:`, { status: error?.status || 500, code: error?.code || 'OAUTH_STATE_RESTORE_FAILED' });
          finishGoogleCallback('error', 'storage'); return;
        }
        if (!pending || pending.expiresAt <= Date.now()) { finishGoogleCallback('error', 'state'); return; }
        try {
          await pending.connector.completeAuthorization(url);
          finishGoogleCallback('connected');
        } catch (error) {
          const reason = url.searchParams.has('error') ? (url.searchParams.get('error') === 'access_denied' ? 'denied' : 'provider')
            : error?.status === 400 ? 'state'
              : error?.status === 403 ? 'consent'
                : error?.status >= 500 ? 'provider' : 'token';
          console.warn(`[connector:${connectorId}] Authorization did not complete:`, { reason, status: error?.status || 500, code: error?.code || 'OAUTH_CALLBACK_FAILED' });
          finishGoogleCallback('error', reason);
        }
        return;
      }
      if (url.pathname === '/api/auth/config' && request.method === 'GET') {
        assertOrigin(request, { publicOrigin, production, env: runtimeEnv });
        return send(response, 200, oidc.configured ? { provider: 'oidc', loginUrl: '/auth/login' } : firebaseAuth.publicConfig());
      }
      if (authenticationRequired && ['GET', 'HEAD'].includes(request.method) && ['/assistant', '/apps/fluid-workspace/public/index.html', '/apps/fluid-workspace/public/assistant.html'].includes(url.pathname)) {
        response.writeHead(303, { Location: '/', 'Cache-Control': 'no-store' }); response.end(); return;
      }
      const firebasePrincipal = firebaseAuth.configured && url.pathname.startsWith('/api/') ? await firebaseAuth.principal(request) : null;
      if (url.pathname === '/__widget-sandbox' && (request.method === 'GET' || request.method === 'HEAD')) {
        const widgetSandboxHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style id="sm-veil-css">html, body { opacity: 0 !important; }</style>
<script>
(function () {
  var port = null;
  var retryTimer = null;
  var retryCount = 0;

  function sendReady() {
    if (port || !window.parent || window.parent === window) return;
    window.parent.postMessage({ type: 'sm-widget-ready', sandbox: true }, '*');
  }

  window.addEventListener('message', function (event) {
    var data = event && event.data;
    if (!data || data.type !== 'sm-widget-connect') return;
    if (!event.ports || !event.ports[0] || port) return;
    port = event.ports[0];
    if (retryTimer !== null) {
      window.clearInterval(retryTimer);
      retryTimer = null;
    }
    port.onmessage = function (msgEvent) {
      var msg = msgEvent && msgEvent.data;
      if (!msg || msg.kind !== 'init' || typeof msg.html !== 'string') return;
      port.onmessage = null;
      try { port.close(); } catch (_e) {}
      document.open();
      document.write(msg.html);
      document.close();
    };
    if (typeof port.start === 'function') port.start();
  });

  sendReady();
  retryTimer = window.setInterval(function () {
    retryCount += 1;
    if (port || retryCount > 40) {
      window.clearInterval(retryTimer);
      retryTimer = null;
      return;
    }
    sendReady();
  }, 50);
})();
</script>
</head>
<body></body>
</html>`;
        response.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; sandbox allow-scripts",
          'Cache-Control': 'public, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
        });
        response.end(request.method === 'HEAD' ? undefined : widgetSandboxHtml);
        return;
      }
      if (url.pathname === '/api/health' && request.method === 'GET') {
        return send(response, 200, {
          ok: true,
          database: cloudSqlPool ? 'cloudsql' : (workspacePool ? 'postgres' : 'memory'),
          auth: oidc.configured ? 'oidc' : (firebaseAuth.configured ? 'firebase' : 'local'),
          realtime: firebaseAuth.configured ? 'firestore' : 'none',
          agent: 'host-mediated',
          llm: {
            primary: resolvePrimaryLlmProvider(env),
            openrouterConfigured: Boolean(resolveOpenAiCompatKey(env)),
            geminiConfigured: Boolean(String(env.GEMINI_API_KEY || '').trim().length > 10),
          },
        });
      }
      if (url.pathname === '/api/auth/status' && request.method === 'GET') {
        assertOrigin(request, { publicOrigin, production, env: runtimeEnv });
        const authSession = getAuthSession(request);
        return send(response, 200, {
          required: authenticationRequired,
          authenticated: !authenticationRequired || !!authSession || !!firebasePrincipal,
          ...((authSession || firebasePrincipal) ? { identity: { email: (firebasePrincipal || authSession.session.principal).email, name: (firebasePrincipal || authSession.session.principal).name, organization: (firebasePrincipal || authSession.session.principal).organization } } : {})
        });
      }
      if (url.pathname === '/auth/login' && request.method === 'GET') {
        if (!oidc.configured) { response.writeHead(303, { Location: '/', 'Cache-Control': 'no-store' }); response.end(); return; }
        const authorization = await oidc.authorizationUrl();
        response.writeHead(303, { Location: authorization.url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Set-Cookie': sessionCookie(oidcStateCookieName, authorization.state, { secure: cookieSecure, maxAge: 600 }) }); response.end(); return;
      }
      if (url.pathname === '/auth/error' && request.method === 'GET') {
        const page = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign-in failed</title><main><h1>Organization sign-in failed</h1><p>Check the OIDC configuration and organization membership, then try again.</p><a href="/auth/login">Try sign-in again</a></main></html>';
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" }); response.end(page); return;
      }
      if (url.pathname === '/oauth/oidc/callback' && request.method === 'GET') {
        if (!oidc.configured) { response.writeHead(404); response.end(); return; }
        try {
          const callbackState = url.searchParams.get('state') || '';
          const browserState = parseCookies(request).get(oidcStateCookieName) || '';
          if (!constantCookieEqual(callbackState, browserState)) throw Object.assign(new Error('OIDC browser state is invalid.'), { status: 400 });
          const principal = await oidc.completeAuthorization(url);
          const id = randomBytes(32).toString('base64url');
          authSessions.set(id, { principal, createdAt: Date.now(), expiresAt: Date.now() + sessionMaxAgeSeconds * 1000 });
          for (const [sessionId, session] of authSessions) if (session.expiresAt <= Date.now()) authSessions.delete(sessionId);
          while (authSessions.size > 4096) authSessions.delete(authSessions.keys().next().value);
          response.writeHead(303, { Location: '/', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Set-Cookie': [sessionCookie(cookieName, id, { secure: cookieSecure, maxAge: sessionMaxAgeSeconds }), sessionCookie(oidcStateCookieName, '', { secure: cookieSecure, maxAge: 0 })] }); response.end();
        } catch {
          response.writeHead(303, { Location: '/auth/error', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Set-Cookie': sessionCookie(oidcStateCookieName, '', { secure: cookieSecure, maxAge: 0 }) }); response.end();
        }
        return;
      }
      const isPublicShareResolve =
        request.method === 'POST' && /^\/api\/v3\/share\/[^/]+\/resolve$/.test(url.pathname);
      if (isPublicShareResolve) {
        assertOrigin(request, { publicOrigin, production, env: runtimeEnv });
        const handled = await v3Router(request, response, url);
        if (handled) return;
      }
      const authSession = oidc.configured ? getAuthSession(request) : null;
      if (firebaseAuth.configured && !firebasePrincipal) {
        if (url.pathname.startsWith('/api/')) return send(response, 401, { error: 'Sign in to continue.', authRequired: true });
        if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405); response.end(); return; }
        await serveFile(request, response, url, '', v3Store);
        return;
      }
      if (oidc.configured && !authSession) {
        if (oidc.configured && url.pathname === '/auth/logout' && request.method === 'POST') {
          assertOrigin(request, { publicOrigin, production, env: runtimeEnv });
          response.writeHead(204, { 'Cache-Control': 'no-store', 'Set-Cookie': [sessionCookie(cookieName, '', { secure: cookieSecure, maxAge: 0 }), sessionCookie(oidcStateCookieName, '', { secure: cookieSecure, maxAge: 0 })] }); response.end(); return;
        }
        if (url.pathname.startsWith('/api/')) return send(response, 401, { error: 'Sign in with your organization account to continue.', authRequired: true });
        if (request.method === 'GET' || request.method === 'HEAD') { response.writeHead(303, { Location: '/auth/login', 'Cache-Control': 'no-store' }); response.end(); return; }
        response.writeHead(401, { 'Cache-Control': 'no-store' }); response.end(); return;
      }
      const principal = firebasePrincipal || authSession?.session.principal || null;
      if (principal && oauthPool) await Promise.all(Object.keys(connectorFactory).map((id) => hydrateActorConnector(principal, id)));
      const userDbPath = principalDatabasePath(dbPath, principal);
      const context = { runtimeId, principal, connectorPrincipal: principal || localConnectorPrincipal, connectorPool, databasePath: userDbPath, googleConnector: principalConnector(principal), collaborationStore, workspacePool, legacySqliteRuntime: legacyRuntime };
      await workspaceContext.run(context, async () => {
        if (principal) await initializePrincipalDatabase(userDbPath, context);
        if (oidc.configured && url.pathname === '/auth/logout' && request.method === 'POST') {
          assertOrigin(request, { publicOrigin, production, env: runtimeEnv });
          authSessions.delete(authSession.id);
          context.googleConnector.clearLocal();
          connectorPool.clear(principal);
          const actorKey = connectorActorKey(principal);
          for (const key of googleConnectors.keys()) if (key.startsWith(`${actorKey}:`)) googleConnectors.delete(key);
          response.writeHead(204, { 'Cache-Control': 'no-store', 'Set-Cookie': [sessionCookie(cookieName, '', { secure: cookieSecure, maxAge: 0 }), sessionCookie(oidcStateCookieName, '', { secure: cookieSecure, maxAge: 0 })] }); response.end(); return;
        }
        if (url.pathname.startsWith('/api/v3/')) {
          assertOrigin(request, { publicOrigin, production, env: runtimeEnv });
          if (
            runtimeEnv.ENABLE_PYTHON_SANDBOX !== '1' &&
            /^\/api\/v3\/spaces\/[^/]+\/runtime(\/|$)/.test(url.pathname)
          ) {
            return send(response, 503, {
              error: 'PYTHON_SANDBOX_DISABLED',
              message: 'Python runtime sandbox is currently disabled — your Cards, notes, and formulas work normally meanwhile.',
            });
          }
          const handled = await v3Router(request, response, url);
          if (handled) return;
        }
        if (url.pathname.startsWith('/api/assistant/')) {
          assertOrigin(request, { publicOrigin, production, env: runtimeEnv });
          await assistant.handle(request, response, url, { principal, googleConnector: context.googleConnector, send });
          return;
        }
        if (url.pathname.startsWith('/api/')) {
          const appletPath = url.pathname.match(/^\/api\/applets\/([a-zA-Z0-9_.:-]+)(?:\/(.*))?$/);
          let requestContext = context;
          if (appletPath && !['collaboration', 'invites', 'copy'].includes(appletPath[2] || '')) {
            const localExists = (await sqliteQuery(`SELECT 1 AS present FROM applets WHERE id=${sqlText(appletPath[1])} LIMIT 1;`, userDbPath))[0];
            const member = localExists ? null : await collaborationStore.member(appletPath[1], principal);
            if (member) {
              const isWrite = request.method !== 'GET' && request.method !== 'HEAD';
              const ownerOnly = request.method === 'DELETE' || appletPath[2] === 'delete';
              if (ownerOnly || (member.role === 'view' && isWrite)) return send(response, 403, { error: ownerOnly ? 'Only the app owner can delete a shared app.' : 'This app is view-only for your account.' });
              requestContext = { ...context, databasePath: member.owner_database, sharedRole: member.role, sharedOwner: member.owner_identity };
            }
          }
          await workspaceContext.run(requestContext, () => handleApi(request, response, url, { agentFetchImpl: options.agentFetchImpl || globalThis.fetch, graphitiGateway: contextGateway, projectPrincipleCurator, principal, connectorPrincipal: principal || localConnectorPrincipal, env: runtimeEnv, activeAppBuilds, collaborationStore, appletOwnerDatabase: userDbPath, assistant, workspacePool, connectorPool, pendingGoogleAuthorizations, oauthStoreFor: connectorOAuthStore, aiEphemeralStore, nebulaHostFor: async (actor) => createNebulaHostForWorkspace({ env: runtimeEnv, fetchImpl: options.agentFetchImpl || globalThis.fetch, connectorPool, principal: actor }) }));
          return;
        }
        if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405); response.end(); return; }
        await serveFile(request, response, url, '', v3Store);
      });
    } catch (error) {
      const status = error?.status || 500;
      if (status >= 500) {
        console.error(
          `[Space Mango] ${request.method} ${String(request.url || '').split('?')[0]} (${status} ${typeof error?.code === 'string' ? error.code : 'ERROR'}): ${error instanceof Error ? error.message : 'Workspace request failed.'}`,
        );
      }
      if (!response.headersSent) send(response, status, {
        error: error instanceof Error ? error.message : 'Workspace request failed.',
        ...(status === 401 && authenticationRequired ? { authRequired: true } : {}),
        ...(typeof error?.code === 'string' ? { code: error.code } : {}),
        ...(Array.isArray(error?.issues) ? { issues: error.issues } : {}),
        ...(error?.outcomeUnknown ? { outcomeUnknown: true } : {}),
        ...(error?.actionCompleted ? { actionCompleted: true } : {}),
        ...(error?.retryable ? { retryable: true } : {}),
        ...(error?.receipt ? { receipt: error.receipt } : {}),
        ...(Number.isSafeInteger(error?.currentVersion) ? { currentVersion: error.currentVersion } : {}),
        ...(typeof error?.currentRevisionId === 'string' ? { currentRevisionId: error.currentRevisionId } : {})
      });
      else if (!response.writableEnded) response.end();
    }
  });
  server.on('close', () => {
    void assistant.close().catch(() => {});
    if (expiryTimer) clearInterval(expiryTimer);
    localGoogleConnector.clearLocal();
    for (const connector of googleConnectors.values()) connector.clearLocal?.();
    pendingGoogleAuthorizations.clear();
    authSessions.clear();
    collaborationStore.close();
    legacyRuntime?.close();
    if (ownsWorkspacePool) void workspacePool.end().catch(() => {});
    void closeCloudSqlPool().catch(() => {});
    const prefix = `${runtimeId}\u0000`;
    for (const key of ephemeralByPrincipal.keys()) if (key.startsWith(prefix)) ephemeralByPrincipal.delete(key);
  });
  server.closeAssistant = () => assistant.close();
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = await createWorkspaceServer();
  server.listen(port, host, () => console.log(`Fluid Interface Workspace running at http://${host}:${port}/`));
  process.on('SIGINT', () => server.close(() => process.exit(0)));
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
}

