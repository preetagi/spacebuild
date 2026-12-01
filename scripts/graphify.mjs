import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const python = join(root, '.graphify-venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const graph = join(root, 'graphify-out/graph.json');
const [command, ...args] = process.argv.slice(2);

function run(executable, argv) {
  const result = spawnSync(executable, argv, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, GRAPHIFY_QUERY_LOG_DISABLE: '1' },
  });
  if (result.error) console.error(result.error.message);
  process.exit(result.status ?? 1);
}

if (command === 'setup-codex') {
  // Absolute script path keeps the server attached to this repo in other chats.
  run('codex', ['mcp', 'add', 'graphify-flow', '--', process.execPath, fileURLToPath(import.meta.url), 'mcp']);
}

if (!existsSync(python)) {
  console.error('Graphify is not installed. See README.md: Graphify code navigation.');
  process.exit(1);
}

if (command === 'mcp') {
  if (!existsSync(graph)) {
    console.error('Graphify index is missing. Run npm run graphify:index first.');
    process.exit(1);
  }
  run(python, ['-m', 'graphify.serve', graph, ...args]);
}

if (command === 'index') {
  run(python, ['-m', 'graphify', 'extract', '.', '--code-only', ...args]);
}

run(python, ['-m', 'graphify', ...(command ? [command, ...args] : ['--help'])]);
