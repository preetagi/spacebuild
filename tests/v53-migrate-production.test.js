import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { runProductionMigrations } from '../scripts/migrate-production.mjs';

async function fixture(t, migrations) {
  const dir = await mkdtemp(join(os.tmpdir(), 'ops-01-migrations-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [filename, sql] of Object.entries(migrations)) await writeFile(join(dir, filename), sql);
  return dir;
}

function mockPool({ existing = true, rows = [], failSql = null } = {}) {
  const state = { existing, rows: new Map(rows.map((row) => [row.version, { ...row }])), calls: [], released: false, snapshot: null };
  const client = {
    async query(sql, params = []) {
      state.calls.push({ sql: String(sql), params });
      const normalized = String(sql).trim();
      if (normalized.startsWith('SELECT to_regclass')) return { rows: [{ table_name: state.existing ? 'schema_migrations' : null }] };
      if (normalized.startsWith('SELECT version, filename, sha256')) return { rows: [...state.rows.values()] };
      if (normalized === 'BEGIN') { state.snapshot = new Map(state.rows); return { rows: [] }; }
      if (normalized === 'COMMIT') { state.snapshot = null; return { rows: [] }; }
      if (normalized === 'ROLLBACK') { if (state.snapshot) state.rows = state.snapshot; state.snapshot = null; return { rows: [] }; }
      if (normalized.startsWith('CREATE TABLE')) { state.existing = true; return { rows: [] }; }
      if (normalized.startsWith('ALTER TABLE')) return { rows: [] };
      if (normalized.startsWith('INSERT INTO public.schema_migrations')) {
        const [version, filename, sha256] = params;
        state.rows.set(version, { version, filename, sha256 });
        return { rows: [] };
      }
      if (normalized === 'SELECT pg_advisory_lock($1)' || normalized === 'SELECT pg_advisory_unlock($1)') return { rows: [] };
      if (failSql && normalized.includes(failSql)) throw new Error('simulated migration SQL failure');
      return { rows: [] };
    },
    release() { state.released = true; },
  };
  return { state, pool: { async connect() { return client; } } };
}

test('acquires and releases the session advisory lock and applies migrations lexically', async (t) => {
  const dir = await fixture(t, { '20261202_b.sql': 'SELECT second_migration;', '20261201_a.sql': 'SELECT first_migration;' });
  const { pool, state } = mockPool();
  const result = await runProductionMigrations({ pool, migrationsDir: dir, logger: { info() {} } });
  assert.deepEqual(result.applied, ['20261201_a.sql', '20261202_b.sql']);
  const migrations = state.calls.filter(({ sql }) => sql.startsWith('SELECT first_') || sql.startsWith('SELECT second_')).map(({ sql }) => sql);
  assert.deepEqual(migrations, ['SELECT first_migration;', 'SELECT second_migration;']);
  assert.deepEqual(state.calls.filter(({ sql }) => sql.includes('pg_advisory_')).map(({ sql, params }) => [sql, params]), [
    ['SELECT pg_advisory_lock($1)', [84729104]], ['SELECT pg_advisory_unlock($1)', [84729104]],
  ]);
  assert.equal(state.released, true);
});

test('dry run reports unapplied files without schema or migration writes', async (t) => {
  const dir = await fixture(t, { '20261201_a.sql': 'SELECT first_migration;' });
  const { pool, state } = mockPool({ existing: false });
  const result = await runProductionMigrations({ pool, migrationsDir: dir, dryRun: true, logger: { info() {} } });
  assert.deepEqual(result.pending, ['20261201_a.sql']);
  assert.equal(state.existing, false);
  assert.equal(state.calls.some(({ sql }) => /^(CREATE TABLE|ALTER TABLE|INSERT INTO)/.test(sql.trim())), false);
  assert.equal(state.released, true);
});

test('creates the public ledger with row level security when absent', async (t) => {
  const dir = await fixture(t, { '20261201_a.sql': 'SELECT first_migration;' });
  const { pool, state } = mockPool({ existing: false });
  await runProductionMigrations({ pool, migrationsDir: dir, logger: { info() {} } });
  assert.equal(state.calls.some(({ sql }) => sql.includes('CREATE TABLE IF NOT EXISTS public.schema_migrations')),
    true);
  assert.equal(state.calls.some(({ sql }) => sql === 'ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY'), true);
});

test('skips already-applied migration with matching checksum', async (t) => {
  const sql = 'SELECT first_migration;';
  const dir = await fixture(t, { '20261201_a.sql': sql });
  const { createHash } = await import('node:crypto');
  const { pool, state } = mockPool({ rows: [{ version: '20261201', filename: '20261201_a.sql', sha256: createHash('sha256').update(sql).digest('hex') }] });
  const result = await runProductionMigrations({ pool, migrationsDir: dir, logger: { info() {} } });
  assert.deepEqual(result.applied, []);
  assert.equal(state.calls.some(({ sql: query }) => query === sql), false);
});

test('rejects changed applied migration checksums and still releases lock', async (t) => {
  const dir = await fixture(t, { '20261201_a.sql': 'SELECT changed_migration;' });
  const { pool, state } = mockPool({ rows: [{ version: '20261201', filename: '20261201_a.sql', sha256: 'old-checksum' }] });
  await assert.rejects(runProductionMigrations({ pool, migrationsDir: dir }), { code: 'MIGRATION_CHECKSUM_MISMATCH' });
  assert.equal(state.calls.some(({ sql }) => sql === 'SELECT pg_advisory_unlock($1)'), true);
  assert.equal(state.released, true);
});

test('rolls back a failed migration and releases lock', async (t) => {
  const dir = await fixture(t, { '20261201_a.sql': 'SELECT fail_migration;' });
  const { pool, state } = mockPool({ failSql: 'fail_migration' });
  await assert.rejects(runProductionMigrations({ pool, migrationsDir: dir }), /simulated migration SQL failure/);
  assert.equal(state.calls.some(({ sql }) => sql === 'ROLLBACK'), true);
  assert.equal(state.rows.size, 0);
  assert.equal(state.calls.some(({ sql }) => sql === 'SELECT pg_advisory_unlock($1)'), true);
});

test('deployment files keep the migration, image, worker and capacity contracts', async () => {
  const root = resolve(import.meta.dirname, '..');
  const [dockerfile, service, worker, workflow] = await Promise.all([
    readFile(join(root, 'Dockerfile'), 'utf8'), readFile(join(root, 'cloudrun-service.yaml'), 'utf8'),
    readFile(join(root, 'cloudrun-worker.yaml'), 'utf8'), readFile(join(root, '.github/workflows/deploy-production.yml'), 'utf8'),
  ]);
  assert.match(dockerfile, /COPY package\.json package-lock\.json tsconfig\.json firebase-applet-config\.json/);
  assert.match(dockerfile, /COPY packages\/ \.\/packages\//);
  assert.match(dockerfile, /COPY --from=builder --chown=node:node \/app\/packages \.\/packages/);
  assert.match(dockerfile, /USER node[\s\S]*EXPOSE 3000[\s\S]*CMD \["node", "apps\/fluid-workspace\/server\.js"\]/);
  assert.match(service, /containerConcurrency: 200/);
  assert.match(service, /maxScale: "50"/);
  assert.match(service, /memory: 2Gi/);
  assert.match(service, /cpu: "2"/);
  assert.match(worker, /name: space-mango-worker/);
  assert.match(worker, /command: \["node", "apps\/fluid-workspace\/worker\.js"\]/);
  assert.match(worker, /minScale: "1"[\s\S]*maxScale: "10"[\s\S]*cpu-throttling: "false"[\s\S]*containerConcurrency: 1/);
  assert.match(workflow, /google-github-actions\/auth@v2/);
  assert.match(workflow, /node scripts\/migrate-production\.mjs/);
  assert.match(workflow, /--no-traffic --tag/);
  assert.match(workflow, /services update-traffic space-mango[\s\S]*Canary health check failed/);
  assert.match(workflow, /seq 1 10[\s\S]*curl --fail/);
});
