import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, mkdir, chmod, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
const exec = promisify(execFile);
const starts = new Map();
async function exists(path) { try { await access(path, constants.F_OK); return true; } catch { return false; } }

export function postgresConnectionConfig(connectionString, env = process.env) {
  if (!connectionString) throw new TypeError('A PostgreSQL connection string is required.');
  const ca = env.FLUID_DATABASE_SSL_CA?.trim();
  if (!ca) return { connectionString };
  if (!ca.includes('-----BEGIN CERTIFICATE-----') || !ca.includes('-----END CERTIFICATE-----')) {
    throw new Error('FLUID_DATABASE_SSL_CA must contain the Supabase root CA PEM certificate.');
  }
  const url = new URL(connectionString);
  for (const key of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'sslpassword', 'uselibpqcompat']) url.searchParams.delete(key);
  return { connectionString: url.toString(), ssl: { ca, rejectUnauthorized: true } };
}

/** Local development only. Shared deployments supply an externally managed PostgreSQL URL. */
export async function resourceConnection({ databasePath, env = process.env } = {}) {
  if (env.FLUID_RESOURCE_DATABASE_URL) return { connectionConfig: postgresConnectionConfig(env.FLUID_RESOURCE_DATABASE_URL, env), managed: false };
  const dataDirectory = resolve(`${databasePath}.resources-pg`);
  if (starts.has(dataDirectory)) return starts.get(dataDirectory);
  const pending = startLocal(dataDirectory, env).catch(error => { starts.delete(dataDirectory); throw error; });
  starts.set(dataDirectory, pending);
  return pending;
}
async function startLocal(dataDirectory, env) {
  const candidates = [env.FLUID_PG_BIN, '/opt/homebrew/opt/postgresql@18/bin', '/opt/homebrew/opt/postgresql@17/bin', '/opt/homebrew/opt/postgresql@16/bin', '/opt/homebrew/opt/postgresql@15/bin', '/opt/homebrew/opt/postgresql@14/bin', '/usr/lib/postgresql/18/bin', '/usr/lib/postgresql/17/bin', '/usr/lib/postgresql/16/bin', '/usr/lib/postgresql/15/bin', '/usr/lib/postgresql/14/bin'].filter(Boolean);
  let bin;
  for (const candidate of candidates) if (await exists(join(candidate, 'pg_ctl')) && await exists(join(candidate, 'initdb'))) { bin = candidate; break; }
  if (!bin) throw Object.assign(new Error('Personal assistant storage needs PostgreSQL. Set FLUID_RESOURCE_DATABASE_URL or FLUID_PG_BIN to installed PostgreSQL binaries.'), { status: 503, code: 'STORAGE_UNAVAILABLE' });
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  await chmod(dataDirectory, 0o700);
  const fingerprint = createHash('sha256').update(dataDirectory).digest('hex').slice(0, 16);
  const socketDirectory = join('/tmp', `flowpg-${fingerprint}`);
  await mkdir(socketDirectory, { recursive: true, mode: 0o700 });
  await chmod(socketDirectory, 0o700);
  if (!(await exists(join(dataDirectory, 'PG_VERSION')))) await exec(join(bin, 'initdb'), ['-D', dataDirectory, '--auth=trust', '--encoding=UTF8', '--no-locale', '--username=flow_local'], { timeout: 30000, maxBuffer: 128 * 1024 });
  const config = { host: socketDirectory, port: 55432, database: 'postgres', user: 'flow_local', max: 5 };
  try { await exec(join(bin, 'pg_ctl'), ['-D', dataDirectory, 'status'], { timeout: 5000 }); }
  catch {
    try {
      await exec(join(bin, 'pg_ctl'), ['-D', dataDirectory, '-l', join(dataDirectory, 'server.log'), '-o', `-h '' -k '${socketDirectory}' -p 55432 -c fsync=on -c synchronous_commit=on`, '-w', 'start'], { timeout: 30000, maxBuffer: 128 * 1024 });
    } catch {
      // A concurrent host may have completed startup; never delete a lock or existing data.
      try { await exec(join(bin, 'pg_ctl'), ['-D', dataDirectory, 'status'], { timeout: 5000 }); }
      catch { throw Object.assign(new Error('Local PostgreSQL could not start. Inspect its private server.log or configure FLUID_RESOURCE_DATABASE_URL.'), { status: 503, code: 'STORAGE_UNAVAILABLE' }); }
    }
  }
  const version = (await readFile(join(dataDirectory, 'PG_VERSION'), 'utf8')).trim();
  return { connectionConfig: config, managed: true, dataDirectory, version, socketDirectory };
}

export async function stopLocalResourceDatabase(databasePath, env = process.env) {
  if (env.FLUID_RESOURCE_DATABASE_URL) return;
  const dataDirectory = resolve(`${databasePath}.resources-pg`);
  const running = starts.get(dataDirectory);
  if (!running && !(await exists(join(dataDirectory, 'PG_VERSION')))) return;
  const info = running ? await running : { version: (await readFile(join(dataDirectory, 'PG_VERSION'), 'utf8')).trim() };
  const candidates = [env.FLUID_PG_BIN, `/opt/homebrew/opt/postgresql@${info.version}/bin`, `/usr/lib/postgresql/${info.version}/bin`].filter(Boolean);
  for (const bin of candidates) if (await exists(join(bin, 'pg_ctl'))) {
    try { await exec(join(bin, 'pg_ctl'), ['-D', dataDirectory, 'status'], { timeout: 5000 }); } catch { return; }
    await exec(join(bin, 'pg_ctl'), ['-D', dataDirectory, '-m', 'fast', '-w', 'stop'], { timeout: 30000 });
    starts.delete(dataDirectory); return;
  }
}
