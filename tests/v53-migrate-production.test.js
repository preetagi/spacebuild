import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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

function assertProdDeploymentContracts({ serviceYaml, workerYaml, workflowYaml }) {
  for (const [label, content] of [
    ['cloudrun-service.yaml', serviceYaml],
    ['cloudrun-worker.yaml', workerYaml],
    ['deploy-production.yml', workflowYaml],
  ]) {
    if (content.includes(':free')) {
      throw new Error(`${label} must not reference :free model endpoints in production`);
    }
  }

  assert.match(serviceYaml, /asia-southeast1-docker\.pkg\.dev\/project-a0b33490-bcce-4ead-9ac\/space-mango\/app:latest/);
  assert.doesNotMatch(serviceYaml, /gcr\.io\//);
  assert.match(serviceYaml, /name: SQL_POOL_MAX\s+value: "5"/);
  assert.match(serviceYaml, /name: DAILY_AI_BUDGET_MICROCENTS\s+value: "500000"/);
  assert.match(serviceYaml, /name: ENABLE_NEBULA_ROUTINES\s+value: "0"/);
  assert.match(serviceYaml, /name: ENABLE_PYTHON_SANDBOX\s+value: "0"/);
  assert.match(serviceYaml, /name: NEBULA_MODEL_CHAIN\s+value: "deepseek\/deepseek-chat-v3-0324,qwen\/qwen-2\.5-72b-instruct"/);
  assert.match(serviceYaml, /name: BUILDER_MODEL_CHAIN\s+value: "deepseek\/deepseek-chat-v3-0324,qwen\/qwen-2\.5-72b-instruct"/);

  assert.match(workerYaml, /run\.googleapis\.com\/ingress: internal/);
  assert.doesNotMatch(workerYaml, /run\.googleapis\.com\/ingress: all/);
  assert.match(workerYaml, /name: SQL_POOL_MAX\s+value: "3"/);
  assert.match(workerYaml, /name: DAILY_AI_BUDGET_MICROCENTS\s+value: "500000"/);
  assert.match(workerYaml, /name: NEBULA_MODEL_CHAIN\s+value: "deepseek\/deepseek-chat-v3-0324,qwen\/qwen-2\.5-72b-instruct"/);
  assert.match(workerYaml, /name: BUILDER_MODEL_CHAIN\s+value: "deepseek\/deepseek-chat-v3-0324,qwen\/qwen-2\.5-72b-instruct"/);
  assert.match(workerYaml, /path: \/healthz/);

  assert.match(workflowYaml, /^name:\s+Deploy production/m);
  assert.match(workflowYaml, /^on:/m);
  assert.match(workflowYaml, /^jobs:/m);
  assert.match(workflowYaml, /tests\/v53-\*\.test\.js/);
  assert.match(workflowYaml, /apps\/fluid-workspace\/test\/v53-\*\.test\.js/);
  assert.match(workflowYaml, /gcloud run deploy space-mango-worker[\s\S]*--ingress internal --no-allow-unauthenticated/);
  assert.match(workflowYaml, /gcloud run deploy space-mango-worker[\s\S]*SQL_POOL_MAX=3/);
  assert.match(workflowYaml, /gcloud run deploy space-mango-worker[\s\S]*DAILY_AI_BUDGET_MICROCENTS=500000/);
  assert.match(workflowYaml, /gcloud run deploy space-mango --image[\s\S]*SQL_POOL_MAX=5/);
  assert.match(workflowYaml, /gcloud run deploy space-mango --image[\s\S]*DAILY_AI_BUDGET_MICROCENTS=500000/);
  assert.match(workflowYaml, /gcloud run deploy space-mango --image[\s\S]*ENABLE_NEBULA_ROUTINES=0/);
  assert.match(workflowYaml, /gcloud run deploy space-mango --image[\s\S]*ENABLE_PYTHON_SANDBOX=0/);
}

async function loadWorkerHealthServerHelper(root) {
  const workerPath = join(root, 'apps/fluid-workspace/worker.js');
  try {
    const mod = await import(workerPath);
    return { startWorkerHealthServer: mod.startWorkerHealthServer, source: await readFile(workerPath, 'utf8') };
  } catch (err) {
    if (err?.code !== 'ERR_MODULE_NOT_FOUND') throw err;
    const source = await readFile(workerPath, 'utf8');
    const lanesMatch = source.match(/export const PETRI_WORKER_LANES = (\[[^\]]+\]);/);
    const fnMatch = source.match(/export function startWorkerHealthServer[\s\S]*?\n  return server;\n\}/);
    assert.ok(lanesMatch && fnMatch, 'worker.js must export PETRI_WORKER_LANES and startWorkerHealthServer');
    const moduleCode = `import { createServer } from 'node:http';\n${lanesMatch[0]}\n${fnMatch[0]}\n`;
    const mod = await import(`data:text/javascript;base64,${Buffer.from(moduleCode).toString('base64')}`);
    return { startWorkerHealthServer: mod.startWorkerHealthServer, source, moduleCode };
  }
}

test('worker HTTP health server responds 200 JSON on /healthz and /api/health and shuts down cleanly on SIGTERM', async (t) => {
  const root = resolve(import.meta.dirname, '..');
  const { startWorkerHealthServer, source, moduleCode } = await loadWorkerHealthServerHelper(root);

  assert.match(source, /Number\(process\.env\.PORT \|\| 8080\)/);
  assert.match(source, /healthServer\.close/);

  const server = startWorkerHealthServer({
    port: 0,
    host: '127.0.0.1',
    workerId: 'test-worker-1',
    petriLanes: ['interactive', 'build'],
  });
  t.after(() => new Promise((done) => server.close(() => done())));
  await once(server, 'listening');
  const { port } = server.address();

  const healthzRes = await fetch(`http://127.0.0.1:${port}/healthz`);
  assert.equal(healthzRes.status, 200);
  assert.deepEqual(await healthzRes.json(), {
    ok: true,
    workerId: 'test-worker-1',
    petriLanes: ['interactive', 'build'],
  });

  const apiHealthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
  assert.equal(apiHealthRes.status, 200);
  assert.deepEqual(await apiHealthRes.json(), {
    ok: true,
    workerId: 'test-worker-1',
    petriLanes: ['interactive', 'build'],
  });

  const notFoundRes = await fetch(`http://127.0.0.1:${port}/missing`);
  assert.equal(notFoundRes.status, 404);

  const importTarget = moduleCode
    ? `data:text/javascript;base64,${Buffer.from(moduleCode).toString('base64')}`
    : join(root, 'apps/fluid-workspace/worker.js');
  const script = `
    import { once } from 'node:events';
    import { startWorkerHealthServer } from ${JSON.stringify(importTarget)};
    const srv = startWorkerHealthServer({ port: 0, host: '127.0.0.1', workerId: 'sigterm-worker', petriLanes: ['interactive'] });
    await once(srv, 'listening');
    process.on('SIGTERM', () => {
      srv.close(() => process.exit(0));
      srv.closeIdleConnections?.();
    });
    process.stdout.write(JSON.stringify({ port: srv.address().port }) + '\\n');
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
  const [line] = await once(child.stdout, 'data');
  const { port: childPort } = JSON.parse(String(line).trim());
  const childHealth = await fetch(`http://127.0.0.1:${childPort}/healthz`);
  assert.equal(childHealth.status, 200);
  child.kill('SIGTERM');
  const [code, signal] = await once(child, 'exit');
  assert.equal(code, 0);
  assert.equal(signal, null);
});

test('PI2-S1-01 production deployment contracts pass positive checks and fail regression checks for :free or ingress: all', async () => {
  const root = resolve(import.meta.dirname, '..');
  const [serviceYaml, workerYaml, workflowYaml] = await Promise.all([
    readFile(join(root, 'cloudrun-service.yaml'), 'utf8'),
    readFile(join(root, 'cloudrun-worker.yaml'), 'utf8'),
    readFile(join(root, '.github/workflows/deploy-production.yml'), 'utf8'),
  ]);

  assertProdDeploymentContracts({ serviceYaml, workerYaml, workflowYaml });

  assert.throws(
    () =>
      assertProdDeploymentContracts({
        serviceYaml: serviceYaml.replace('deepseek/deepseek-chat-v3-0324', 'deepseek/deepseek-chat:free'),
        workerYaml,
        workflowYaml,
      }),
    /must not reference :free/,
  );

  assert.throws(
    () =>
      assertProdDeploymentContracts({
        serviceYaml,
        workerYaml: workerYaml.replace('deepseek/deepseek-chat-v3-0324', 'qwen/qwen-2.5-72b-instruct:free'),
        workflowYaml,
      }),
    /must not reference :free/,
  );

  assert.throws(
    () =>
      assertProdDeploymentContracts({
        serviceYaml,
        workerYaml,
        workflowYaml: workflowYaml.replace('deepseek/deepseek-chat-v3-0324', 'meta-llama/llama-3.3-70b-instruct:free'),
      }),
    /must not reference :free/,
  );

  assert.throws(
    () =>
      assertProdDeploymentContracts({
        serviceYaml,
        workerYaml: workerYaml.replace('run.googleapis.com/ingress: internal', 'run.googleapis.com/ingress: all'),
        workflowYaml,
      }),
    /ingress: internal/,
  );
});

test('202612040001_pi2_cloudsql_compat_and_invites.sql passes migration checksum and Cloud SQL compat + invites DDL', async () => {
  const root = resolve(import.meta.dirname, '..');
  const filename = '202612040001_pi2_cloudsql_compat_and_invites.sql';
  const sql = await readFile(join(root, 'supabase/migrations', filename), 'utf8');
  const expectedSha = createHash('sha256').update(sql).digest('hex');

  assert.match(sql, /DO \$\$[\s\S]*'anon', 'authenticated', 'service_role'[\s\S]*pg_roles/);
  assert.match(sql, /DO \$\$[\s\S]*pg_proc[\s\S]*auth\.uid\(\)/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.space_pending_invites\s*\(/);
  assert.match(sql, /id text PRIMARY KEY/);
  assert.match(sql, /tenant_id text/);
  assert.match(sql, /space_id text NOT NULL REFERENCES public\.spaces\(id\) ON DELETE CASCADE/);
  assert.match(sql, /email_lower text NOT NULL/);
  assert.match(sql, /role text NOT NULL/);
  assert.match(sql, /invited_by uuid NOT NULL/);
  assert.match(sql, /token_hash text/);
  assert.match(sql, /created_at timestamptz NOT NULL DEFAULT now\(\)/);
  assert.match(sql, /claimed_at timestamptz/);
  assert.match(sql, /UNIQUE \(space_id, email_lower\)/);

  const { pool, state } = mockPool({ existing: true });
  const result = await runProductionMigrations({
    pool,
    migrationsDir: join(root, 'supabase/migrations'),
    logger: { info() {} },
  });
  assert.equal(result.applied.includes(filename), true);
  assert.equal(state.rows.get('202612040001')?.sha256, expectedSha);
});
