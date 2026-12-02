#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOCK_ID = 84729104;

export async function runProductionMigrations({ pool, migrationsDir = resolve('supabase/migrations'), dryRun = false, logger = console }) {
  if (!pool?.connect) throw new TypeError('A pg.Pool-compatible pool is required.');
  const client = await pool.connect();
  let lockAcquired = false;
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    lockAcquired = true;

    const files = (await readdir(migrationsDir))
      .filter((filename) => filename.endsWith('.sql'))
      .sort();
    const migrations = await Promise.all(files.map(async (filename) => {
      const sql = await readFile(resolve(migrationsDir, filename), 'utf8');
      return { filename, version: filename.split('_')[0], sql, sha256: createHash('sha256').update(sql).digest('hex') };
    }));
    const seenVersions = new Set();
    for (const migration of migrations) {
      if (!migration.version || seenVersions.has(migration.version)) throw new Error(`Duplicate or empty migration version: ${migration.version}`);
      seenVersions.add(migration.version);
    }

    const tableResult = await client.query("SELECT to_regclass('public.schema_migrations') AS table_name");
    const tableExists = Boolean(tableResult.rows?.[0]?.table_name);
    if (!tableExists && !dryRun) {
      await client.query('BEGIN');
      try {
        await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
          version text PRIMARY KEY,
          filename text NOT NULL,
          sha256 text NOT NULL,
          applied_at timestamptz NOT NULL DEFAULT now()
        )`);
        await client.query('ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY');
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }

    const appliedResult = tableExists
      ? await client.query('SELECT version, filename, sha256 FROM public.schema_migrations')
      : { rows: [] };
    const applied = new Map((appliedResult.rows || []).map((row) => [row.version, row]));
    for (const migration of migrations) {
      const prior = applied.get(migration.version);
      if (prior && prior.sha256 !== migration.sha256) {
        const error = new Error(`Applied migration ${migration.filename} checksum differs from recorded ${prior.filename}.`);
        error.code = 'MIGRATION_CHECKSUM_MISMATCH';
        throw error;
      }
      if (prior) {
        logger.info?.(`[migrations] skipped ${migration.filename}`);
        continue;
      }
      if (dryRun) {
        logger.info?.(`[migrations] would apply ${migration.filename}`);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(migration.sql);
        await client.query(
          'INSERT INTO public.schema_migrations (version, filename, sha256) VALUES ($1, $2, $3)',
          [migration.version, migration.filename, migration.sha256],
        );
        await client.query('COMMIT');
        logger.info?.(`[migrations] applied ${migration.filename}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
    return { applied: migrations.filter((m) => !applied.has(m.version) && !dryRun).map((m) => m.filename), pending: migrations.filter((m) => !applied.has(m.version)).map((m) => m.filename), dryRun };
  } finally {
    try {
      if (lockAcquired) await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]);
    } finally {
      client.release();
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => !['--dry-run'].includes(arg))) throw new Error('Usage: node scripts/migrate-production.mjs [--dry-run]');
  const { Pool } = await import('pg');
  const env = process.env;
  const config = env.DATABASE_URL
    ? { connectionString: env.DATABASE_URL }
    : { host: env.SQL_HOST, user: env.SQL_USER, password: env.SQL_PASSWORD, database: env.SQL_DB_NAME };
  if (!config.connectionString && (!config.host || !config.user || !config.password || !config.database)) {
    throw new Error('Set DATABASE_URL or SQL_HOST, SQL_USER, SQL_PASSWORD, and SQL_DB_NAME.');
  }
  const pool = new Pool(config);
  try {
    await runProductionMigrations({ pool, dryRun: args.includes('--dry-run') });
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error('[migrations] failed:', error);
    process.exitCode = 1;
  });
}
