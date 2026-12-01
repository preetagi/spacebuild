// Retired SQLite runtime. Loaded only by explicit nonproduction compatibility mode.
import Database from 'better-sqlite3';
import { createCollaborationStore } from './collaboration-store.js';
import { createAppBuildStore } from './app-build-store.js';

export function createLegacySqliteRuntime({ splitSqlStatements, sqlText, now, MAX_DATA_MIGRATION_RECORDS, MAX_DATA_MIGRATION_BYTES, MAX_APPLET_MESSAGE_CHARS }) {
  const connections = new Map();
  function database(dbPath) {
    if (connections.has(dbPath)) return connections.get(dbPath);
    const db = new Database(dbPath);
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    db.pragma('journal_mode = WAL');
    connections.set(dbPath, db);
    return db;
  }
  async function sqliteQuery(sql, dbPath) {
    const db = database(dbPath);
    let rows = [];
    try {
      for (const source of splitSqlStatements(sql)) {
        const statement = db.prepare(source);
        if (statement.reader) rows = statement.all();
        else statement.run();
      }
      return rows;
    } catch (error) {
      if (db.inTransaction) db.exec('ROLLBACK;');
      throw error;
    }
  }
  async function sqliteWrite(sql, dbPath) {
    const db = database(dbPath);
    try { db.exec(sql); }
    catch (error) {
      if (db.inTransaction) db.exec('ROLLBACK;');
      throw error;
    }
  }
  async function initialize(dbPath) {
  await sqliteWrite(`PRAGMA journal_mode=WAL;
BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS workspace_schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS applets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  summary TEXT NOT NULL,
  document_json TEXT NOT NULL,
  bindings_json TEXT NOT NULL,
  entities_json TEXT NOT NULL,
  graph_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  app_icon TEXT NOT NULL DEFAULT 'dashboard'
);
CREATE TABLE IF NOT EXISTS records (
  applet_id TEXT NOT NULL,
  entity TEXT NOT NULL,
  id TEXT NOT NULL,
  data_json TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (applet_id, entity, id),
  FOREIGN KEY (applet_id) REFERENCES applets(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS records_by_entity ON records(applet_id, entity, archived, created_at);
CREATE TABLE IF NOT EXISTS record_data_migrations (
  id TEXT PRIMARY KEY,
  applet_id TEXT NOT NULL,
  source_revision_id TEXT NOT NULL,
  target_revision_id TEXT NOT NULL,
  source_schema_hash TEXT NOT NULL,
  target_schema_hash TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  record_count INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (applet_id) REFERENCES applets(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS record_data_migrations_by_applet ON record_data_migrations(applet_id,created_at DESC);
CREATE TRIGGER IF NOT EXISTS record_data_migrations_guard
BEFORE INSERT ON record_data_migrations
WHEN NEW.record_count > ${MAX_DATA_MIGRATION_RECORDS} OR length(CAST(NEW.snapshot_json AS BLOB)) > ${MAX_DATA_MIGRATION_BYTES}
BEGIN SELECT RAISE(ABORT, 'Reversible data snapshot exceeds its configured size or record limit.'); END;
CREATE TABLE IF NOT EXISTS action_receipts (
  applet_id TEXT NOT NULL,
  invocation_id TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  event TEXT NOT NULL,
  screen_id TEXT NOT NULL DEFAULT '',
  component_id TEXT NOT NULL DEFAULT '',
  contract_version INTEGER NOT NULL,
  contract_hash TEXT NOT NULL,
  operation TEXT NOT NULL,
  status TEXT NOT NULL,
  error_status INTEGER,
  resource_id TEXT,
  claim_token TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (applet_id, invocation_id),
  FOREIGN KEY (applet_id) REFERENCES applets(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS action_receipts_by_status ON action_receipts(applet_id,status,updated_at DESC);
CREATE TABLE IF NOT EXISTS user_memories (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  content TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  provenance TEXT NOT NULL DEFAULT 'user',
  source_ref TEXT,
  observed_at TEXT NOT NULL,
  expires_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS user_memories_active ON user_memories(status,expires_at,updated_at DESC);
CREATE TABLE IF NOT EXISTS task_contexts (
  id TEXT PRIMARY KEY,
  owner_kind TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  flow_id TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  screen_id TEXT NOT NULL,
  goal TEXT,
  next_step TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  expires_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(owner_kind,owner_id)
);
CREATE INDEX IF NOT EXISTS task_contexts_by_status ON task_contexts(status,updated_at DESC);
CREATE TABLE IF NOT EXISTS nebula_authorizations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('read','bridge')),
  actor_id TEXT NOT NULL,
  applet_id TEXT,
  entity TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL CHECK(status IN ('active','pending','confirmed','executing','consumed','revoked')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS nebula_authorizations_actor_status ON nebula_authorizations(actor_id,kind,status,expires_at);
CREATE TABLE IF NOT EXISTS nebula_bridge_receipts (
  proposal_id TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  target_applet_id TEXT NOT NULL,
  target_record_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(proposal_id,source_record_id)
);
CREATE INDEX IF NOT EXISTS nebula_bridge_receipts_target ON nebula_bridge_receipts(target_applet_id,created_at DESC);
COMMIT;
`, dbPath);
  const migrations = new Set((await sqliteQuery('SELECT version FROM workspace_schema_migrations;', dbPath)).map((row) => Number(row.version)));
  if (!migrations.has(1)) {
    const recordColumns = await sqliteQuery('PRAGMA table_info(records);', dbPath);
    const receiptColumns = await sqliteQuery('PRAGMA table_info(action_receipts);', dbPath);
    const sql = ['BEGIN IMMEDIATE;'];
    if (!recordColumns.some((column) => column.name === 'version')) sql.push('ALTER TABLE records ADD COLUMN version INTEGER NOT NULL DEFAULT 1;');
    if (!receiptColumns.some((column) => column.name === 'screen_id')) sql.push("ALTER TABLE action_receipts ADD COLUMN screen_id TEXT NOT NULL DEFAULT ''; ");
    if (!receiptColumns.some((column) => column.name === 'component_id')) sql.push("ALTER TABLE action_receipts ADD COLUMN component_id TEXT NOT NULL DEFAULT ''; ");
    sql.push(`INSERT INTO workspace_schema_migrations(version,applied_at) VALUES(1,${sqlText(now())});`, 'COMMIT;');
    await sqliteWrite(sql.join('\n'), dbPath);
  }
  if (!migrations.has(2)) await sqliteWrite(`BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS applet_messages (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  applet_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('user','assistant')),
  content TEXT NOT NULL CHECK(length(content) <= ${MAX_APPLET_MESSAGE_CHARS}),
  created_at TEXT NOT NULL,
  UNIQUE(applet_id,message_id),
  FOREIGN KEY (applet_id) REFERENCES applets(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS applet_messages_by_thread ON applet_messages(applet_id,sequence);
INSERT INTO workspace_schema_migrations(version,applied_at) VALUES(2,${sqlText(now())});
COMMIT;`, dbPath);
  const messageColumns = await sqliteQuery('PRAGMA table_info(applet_messages);', dbPath);
  if (!messageColumns.some(column => column.name === 'author_id')) await sqliteWrite('ALTER TABLE applet_messages ADD COLUMN author_id TEXT;', dbPath);
  if (!messageColumns.some(column => column.name === 'author_name')) await sqliteWrite('ALTER TABLE applet_messages ADD COLUMN author_name TEXT;', dbPath);
  if (!migrations.has(3)) await sqliteWrite(
    "BEGIN IMMEDIATE;\n"
    + "CREATE TABLE IF NOT EXISTS app_build_runs (\n"
    + "  id TEXT PRIMARY KEY,\n"
    + "  actor_id TEXT NOT NULL,\n"
    + "  tenant_id TEXT NOT NULL,\n"
    + "  prompt TEXT NOT NULL,\n"
    + "  state_json TEXT NOT NULL,\n"
    + "  status TEXT NOT NULL,\n"
    + "  error_text TEXT,\n"
    + "  created_at INTEGER NOT NULL,\n"
    + "  updated_at INTEGER NOT NULL,\n"
    + "  expires_at INTEGER NOT NULL\n"
    + ");\n"
    + "CREATE INDEX IF NOT EXISTS app_build_runs_by_owner ON app_build_runs(actor_id,tenant_id,updated_at DESC);\n"
    + "CREATE INDEX IF NOT EXISTS app_build_runs_by_expiry ON app_build_runs(expires_at);\n"
    + "INSERT INTO workspace_schema_migrations(version,applied_at) VALUES(3," + sqlText(now()) + ");\n"
    + "COMMIT;",
    dbPath,
  );
  if (!migrations.has(4)) {
    const columns = await sqliteQuery('PRAGMA table_info(applets);', dbPath);
    const sql = ['BEGIN IMMEDIATE;'];
    if (!columns.some(column => column.name === 'themes_json')) sql.push("ALTER TABLE applets ADD COLUMN themes_json TEXT NOT NULL DEFAULT '{}';");
    sql.push(`INSERT INTO workspace_schema_migrations(version,applied_at) VALUES(4,${sqlText(now())});`, 'COMMIT;');
    await sqliteWrite(sql.join('\n'), dbPath);
  }
  const applied = new Set((await sqliteQuery('SELECT version FROM workspace_schema_migrations;', dbPath)).map(row => Number(row.version)));
  if (!applied.has(5)) {
    const columns = await sqliteQuery('PRAGMA table_info(applets);', dbPath);
    const sql = ['BEGIN IMMEDIATE;'];
    if (!columns.some(column => column.name === 'app_icon')) sql.push("ALTER TABLE applets ADD COLUMN app_icon TEXT NOT NULL DEFAULT 'dashboard';");
    sql.push(`INSERT INTO workspace_schema_migrations(version,applied_at) VALUES(5,${sqlText(now())});`, 'COMMIT;');
    await sqliteWrite(sql.join('\n'), dbPath);
  }
  const currentMigrations = new Set((await sqliteQuery('SELECT version FROM workspace_schema_migrations;', dbPath)).map(row => Number(row.version)));
  if (!currentMigrations.has(6)) {
    const columns = await sqliteQuery('PRAGMA table_info(applets);', dbPath);
    const sql = ['BEGIN IMMEDIATE;'];
    if (!columns.some(column => column.name === 'suggested_prompts_json')) sql.push("ALTER TABLE applets ADD COLUMN suggested_prompts_json TEXT NOT NULL DEFAULT '[]';");
    sql.push(`INSERT INTO workspace_schema_migrations(version,applied_at) VALUES(6,${sqlText(now())});`, 'COMMIT;');
    await sqliteWrite(sql.join('\n'), dbPath);
  }
  if (!currentMigrations.has(7)) await sqliteWrite(`BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS nebula_authorizations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('read','bridge')),
  actor_id TEXT NOT NULL,
  applet_id TEXT,
  entity TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL CHECK(status IN ('active','pending','confirmed','executing','consumed','revoked')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS nebula_authorizations_actor_status ON nebula_authorizations(actor_id,kind,status,expires_at);
CREATE TABLE IF NOT EXISTS nebula_bridge_receipts (
  proposal_id TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  target_applet_id TEXT NOT NULL,
  target_record_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(proposal_id,source_record_id)
);
CREATE INDEX IF NOT EXISTS nebula_bridge_receipts_target ON nebula_bridge_receipts(target_applet_id,created_at DESC);
INSERT INTO workspace_schema_migrations(version,applied_at) VALUES(7,${sqlText(now())});
COMMIT;`, dbPath);
  }
  return Object.freeze({
    query: sqliteQuery, write: sqliteWrite, initialize, createCollaborationStore,
    createAppBuildStore: dbPath => createAppBuildStore(database(dbPath)),
    close() { for (const db of connections.values()) db.close(); connections.clear(); },
  });
}
