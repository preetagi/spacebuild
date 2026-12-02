#!/usr/bin/env node
// Harness authorization: this non-interactive codex exec run is explicitly user-approved.
import { spawn } from 'node:child_process';
import { readFile, mkdir, symlink, lstat, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const DEFAULT_CODEX = '/Users/harpreetkohli/.local/bin/codex';
const SAFE_SLUG = /^[a-zA-Z0-9._/-]+$/;

function parseArgs(argv) {
  const out = {};
  for (const arg of argv) {
    if (arg === '--dry-run') { out.dryRun = true; continue; }
    const match = arg.match(/^--([a-z-]+)=(.*)$/s);
    if (!match) throw new Error(`Invalid argument: ${arg}`);
    const key = match[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    out[key] = match[2];
  }
  return out;
}
function assertSlug(value, label) {
  if (typeof value !== 'string' || !SAFE_SLUG.test(value) || value.includes('..') || value.startsWith('/') || value.endsWith('/') || value.split('/').some(p => !p || p === '.' || p === '..')) {
    throw new Error(`Unsafe ${label}: ${value}`);
  }
}
function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: options.input === undefined ? 'inherit' : ['pipe', 'inherit', 'inherit'] });
    if (options.input !== undefined) { child.stdin.end(options.input); }
    child.once('error', reject);
    child.once('close', code => resolve(code ?? 1));
  });
}
function gitCapture(cwd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', x => stdout += x);
    child.stderr.setEncoding('utf8').on('data', x => stderr += x);
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve(stdout.trim()) : reject(new Error(stderr || `git exited ${code}`)));
  });
}
async function resolveRepoRoot(cwd = process.cwd()) { return gitCapture(cwd, ['rev-parse', '--show-toplevel']); }

export async function dispatchCodexWorktreeTask(options = {}) {
  const ticket = options.ticket;
  const branch = options.branch;
  assertSlug(ticket, 'ticket');
  assertSlug(branch, 'branch');
  if ((options.prompt === undefined) === (options.promptFile === undefined)) throw new Error('Provide exactly one of prompt or promptFile');
  const repoRoot = path.resolve(options.repoRoot ?? await resolveRepoRoot());
  const worktreesRoot = path.resolve(options.worktreesRoot ?? '/tmp/sm-worktrees');
  const worktreeDir = path.join(worktreesRoot, ticket);
  const reportFile = path.resolve(options.reportFile ?? path.join(worktreeDir, 'codex-report.md'));
  const codexBin = options.codexBin ?? process.env.CODEX_BIN ?? DEFAULT_CODEX;
  const prompt = options.promptFile === undefined ? String(options.prompt) : await readFile(path.resolve(options.promptFile), 'utf8');
  const started = Date.now();
  if (options.dryRun) return { ok: true, exitCode: 0, ticket, branch, worktreeDir, reportFile, reportText: '', durationMs: Date.now() - started, command: [codexBin, 'exec', '--trust', '-C', worktreeDir, '--approve-for-me', '--add-dir', path.join(repoRoot, '.git'), '--ephemeral', '-o', reportFile, '-'] };

  await mkdir(worktreesRoot, { recursive: true });
  const addCode = await run('git', ['worktree', 'add', worktreeDir, '-b', branch], { cwd: repoRoot });
  if (addCode !== 0) throw new Error(`git worktree add failed with exit code ${addCode}`);
  const worktreeModules = path.join(worktreeDir, 'node_modules');
  let linked = false;
  let exitCode = 1;
  try {
    const repoModules = path.join(repoRoot, 'node_modules');
    try { await lstat(repoModules); await symlink(repoModules, worktreeModules, 'dir'); linked = true; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    await mkdir(path.dirname(reportFile), { recursive: true });
    exitCode = await run(codexBin, ['exec', '--trust', '-C', worktreeDir, '--approve-for-me', '--add-dir', path.join(repoRoot, '.git'), '--ephemeral', '-o', reportFile, '-'], { cwd: repoRoot, input: prompt });
  } finally {
    if (linked) await rm(worktreeModules, { force: true });
  }
  let reportText = '';
  try { reportText = await readFile(reportFile, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  return { ok: exitCode === 0, exitCode, ticket, branch, worktreeDir, reportFile, reportText, durationMs: Date.now() - started };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = await dispatchCodexWorktreeTask(args);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (!result.ok) process.exitCode = result.exitCode || 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
