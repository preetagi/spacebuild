#!/usr/bin/env node
// Harness authorization: this non-interactive codex exec run is explicitly user-approved.
import { spawn } from 'node:child_process';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_CODEX = '/Users/harpreetkohli/.local/bin/codex';
const MAX_DIFF_CHARS = 60000;
function parseArgs(argv) {
  const out = {};
  for (const arg of argv) {
    if (arg === '--dry-run') { out.dryRun = true; continue; }
    const match = arg.match(/^--([a-z-]+)=(.*)$/s);
    if (!match) throw new Error(`Invalid argument: ${arg}`);
    out[match[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = match[2];
  }
  return out;
}
function capture(args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }); let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', x => stdout += x); child.stderr.setEncoding('utf8').on('data', x => stderr += x);
    child.once('error', reject); child.once('close', code => code === 0 ? resolve(stdout) : reject(new Error(stderr || `git exited ${code}`)));
  });
}
function invoke(bin, args, prompt, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, stdio: ['pipe', 'inherit', 'inherit'] }); child.stdin.end(prompt);
    child.once('error', reject); child.once('close', code => resolve(code ?? 1));
  });
}
export async function runCodexBranchReview(options = {}) {
  const cwd = path.resolve(options.repoRoot ?? process.cwd());
  const base = options.base ?? 'main'; const branch = options.branch;
  if (!branch || !/^[a-zA-Z0-9._/-]+$/.test(branch) || branch.includes('..')) throw new Error(`Unsafe branch: ${branch}`);
  const stat = await capture(['diff', '--stat', `${base}..${branch}`], cwd);
  let diff = await capture(['diff', '--no-ext-diff', '--unified=3', `${base}..${branch}`], cwd);
  if (diff.length > MAX_DIFF_CHARS) diff = `${diff.slice(0, MAX_DIFF_CHARS)}\n[diff truncated at ${MAX_DIFF_CHARS} characters]`;
  let adr = options.adr ?? '(No ADR supplied)';
  if (options.adrFile) adr = await readFile(path.resolve(options.adrFile), 'utf8');
  else if (options.adr) { try { adr = await readFile(path.resolve(options.adr), 'utf8'); } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error; } }
  const prompt = `You are the read-only Principal Architect reviewer. Review this branch against its locked ADR. Return exactly one verdict token, APPROVED or CHANGES_REQUESTED, prominently, followed by findings. Check owned-file boundaries, concurrency, SQL, and security. Cite concrete changed files and lines.\n\nLOCKED ADR:\n${adr}\n\nDIFF STAT:\n${stat}\n\nDIFF:\n${diff}`;
  const reportFile = path.resolve(options.reportFile ?? path.join(os.tmpdir(), `codex-review-${Date.now()}.md`));
  const codexBin = options.codexBin ?? options.codexBinPath ?? process.env.CODEX_BIN ?? DEFAULT_CODEX;
  if (options.dryRun) return { verdict: 'DRY_RUN', exitCode: 0, reportText: '', reportFile, command: [codexBin, 'exec', '-s', 'read-only', '--ephemeral', '-o', reportFile, '-'], prompt };
  await mkdir(path.dirname(reportFile), { recursive: true });
  const exitCode = await invoke(codexBin, ['exec', '-s', 'read-only', '--ephemeral', '-o', reportFile, '-'], prompt, cwd);
  let reportText = '';
  try { reportText = await readFile(reportFile, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const verdictLine = reportText.split(/\r?\n/).find(line => /^\s*(?:VERDICT\s*:\s*)?(APPROVED|CHANGES_REQUESTED)\s*$/i.test(line));
  const verdict = verdictLine ? verdictLine.match(/APPROVED|CHANGES_REQUESTED/i)[0].toUpperCase() : 'CHANGES_REQUESTED';
  return { verdict, exitCode, reportText };
}
import os from 'node:os';
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = await runCodexBranchReview(args);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.exitCode !== 0 || result.verdict === 'CHANGES_REQUESTED') process.exitCode = result.exitCode || 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
