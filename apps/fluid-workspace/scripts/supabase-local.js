import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile, chmod } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);
const root = fileURLToPath(new URL('../../../', import.meta.url));
const cli = fileURLToPath(new URL('../node_modules/.bin/supabase', import.meta.url));
const envFile = fileURLToPath(new URL('../.env.supabase.local', import.meta.url));
const command = process.argv[2] || 'status';
const network = 'space-mango-local';
const run = (program, args) => execute(program, args, { cwd: root, maxBuffer: 16 * 1024 * 1024 });
if (!['start', 'stop', 'status', 'env'].includes(command)) throw new Error('Use start, stop, status or env.');
try {
  if (command === 'start') {
    try { await run('docker', ['network', 'inspect', network]); }
    catch { await run('docker', ['network', 'create', '-o', 'com.docker.network.bridge.host_binding_ipv4=127.0.0.1', network]); }
    console.log('Starting local Supabase. Initial image downloads may take several minutes…');
    await run(cli, ['start', '--network-id', network]);
  }
  if (command === 'stop') {
    await run(cli, ['stop']);
    console.log('Stopped local Supabase; development data is retained.');
  } else {
    const { stdout } = await run(cli, ['status', '--output', 'json']);
    const status = JSON.parse(stdout);
    const url = status.API_URL;
    const key = status.PUBLISHABLE_KEY || status.ANON_KEY;
    if (!url || !key || new URL(url).hostname !== '127.0.0.1') throw new Error('Local Supabase did not report a loopback URL/public key.');
    if (command === 'env' || command === 'start') {
      if (!status.DB_URL || !['127.0.0.1', 'localhost'].includes(new URL(status.DB_URL).hostname)) throw new Error('Local Supabase did not report a loopback PostgreSQL connection.');
      await writeFile(envFile, `# Generated local-only configuration; hosted .env.local is preserved.\nFLUID_SUPABASE_URL=${url}\nFLUID_SUPABASE_PUBLISHABLE_KEY=${key}\nFLUID_RESOURCE_DATABASE_URL=${status.DB_URL}\nFLUID_WORKSPACE_DATABASE_URL=${status.DB_URL}\n`, { mode: 0o600 });
      await chmod(envFile, 0o600);
      console.log('Wrote private local configuration. Run npm run start:local to use it.');
    }
    console.log(`Local API: ${url}; Studio: http://127.0.0.1:54323; Mail: http://127.0.0.1:54324`);
  }
} catch {
  // CLI output can contain private keys; never relay it to a shared console.
  console.error('Local Supabase could not complete the command. Check Docker is running and ports 54320–54324 are available. Use the Supabase CLI locally for detailed diagnostics; its status output includes private keys.');
  process.exitCode = 1;
}
