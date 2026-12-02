import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, lstat, rm, chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { dispatchCodexWorktreeTask } from '../scripts/codex-dispatch.mjs';
import { runCodexBranchReview } from '../scripts/codex-review.mjs';

const git = (cwd, ...args) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
};
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ops02-repo-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, 'init', '-b', 'main'); git(root, 'config', 'user.email', 'ops02@example.test'); git(root, 'config', 'user.name', 'OPS02 Test');
  await writeFile(path.join(root, 'README.md'), 'base\n'); git(root, 'add', '.'); git(root, 'commit', '-m', 'base');
  const mock = path.join(root, 'mock-codex');
  await writeFile(mock, `#!/bin/sh\nargs="$*"\n[ -n "$MOCK_ARGS" ] && printf '%s' "$args" > "$MOCK_ARGS"\ninput=$(cat)\n[ -n "$MOCK_INPUT" ] && printf '%s' "$input" > "$MOCK_INPUT"\nreport=''\nprev=''\nfor arg in "$@"; do if [ "$prev" = '-o' ]; then report="$arg"; fi; prev="$arg"; done\n[ -n "$report" ] && printf '%s\\n' "$MOCK_REPORT" > "$report"\nexit "${'${MOCK_EXIT:-0}'}"\n`);
  await chmod(mock, 0o755);
  return { root, mock };
}

test('dispatcher dry-run returns the exact non-interactive command', async t => {
  const { root } = await fixture(t);
  const result = await dispatchCodexWorktreeTask({ ticket: 'OPS-02', branch: 'feat/ops-02', prompt: 'work', repoRoot: root, worktreesRoot: path.join(root, 'trees'), dryRun: true });
  assert.equal(result.ok, true);
  assert.deepEqual(result.command.slice(1, 3), ['exec', '--trust']);
  assert.ok(result.command.includes('--approve-for-me'));
  assert.ok(result.command.includes('-'));
});

test('dispatcher rejects traversal in ticket and branch', async () => {
  await assert.rejects(dispatchCodexWorktreeTask({ ticket: '../evil', branch: 'feat/safe', prompt: 'x', dryRun: true }), /Unsafe ticket/);
  await assert.rejects(dispatchCodexWorktreeTask({ ticket: 'OPS-02', branch: '../evil', prompt: 'x', dryRun: true }), /Unsafe branch/);
});

test('dispatcher creates an isolated worktree, passes stdin and report path, and removes module link after failure', async t => {
  const { root, mock } = await fixture(t);
  const trees = path.join(root, 'trees'); const report = path.join(root, 'report.md');
  const inputFile = path.join(root, 'stdin.txt'); const argsFile = path.join(root, 'args.txt');
  await mkdir(path.join(root, 'node_modules'));
  const oldEnv = { ...process.env };
  process.env.MOCK_INPUT = inputFile; process.env.MOCK_ARGS = argsFile; process.env.MOCK_REPORT = 'CHANGES_REQUESTED'; process.env.MOCK_EXIT = '7';
  t.after(() => { for (const key of ['MOCK_INPUT', 'MOCK_ARGS', 'MOCK_REPORT', 'MOCK_EXIT']) { if (oldEnv[key] === undefined) delete process.env[key]; else process.env[key] = oldEnv[key]; } });
  const result = await dispatchCodexWorktreeTask({ ticket: 'OPS-02', branch: 'feat/worker', prompt: 'bounded prompt', repoRoot: root, worktreesRoot: trees, reportFile: report, codexBin: mock });
  assert.equal(result.ok, false); assert.equal(result.exitCode, 7);
  assert.equal(await readFile(inputFile, 'utf8'), 'bounded prompt');
  assert.match(await readFile(argsFile, 'utf8'), /-o .*report\.md -$/);
  assert.equal(result.reportText.trim(), 'CHANGES_REQUESTED');
  await assert.rejects(lstat(path.join(result.worktreeDir, 'node_modules')), { code: 'ENOENT' });
  assert.match(git(root, 'worktree', 'list', '--porcelain'), /worktree .*trees\/OPS-02/);
});

test('review dry-run bounds the diff and uses read-only mode', async t => {
  const { root } = await fixture(t);
  git(root, 'checkout', '-b', 'feat/review'); await writeFile(path.join(root, 'README.md'), 'changed\n'); git(root, 'commit', '-am', 'change');
  const result = await runCodexBranchReview({ repoRoot: root, base: 'main', branch: 'feat/review', adr: 'Keep safe', dryRun: true });
  assert.equal(result.verdict, 'DRY_RUN'); assert.ok(result.command.includes('-s')); assert.ok(result.command.includes('read-only'));
  assert.match(result.prompt, /Keep safe/); assert.match(result.prompt, /changed/);
});

test('review parses APPROVED and CHANGES_REQUESTED from captured reports', async t => {
  const { root, mock } = await fixture(t);
  git(root, 'checkout', '-b', 'feat/review'); await writeFile(path.join(root, 'README.md'), 'changed\n'); git(root, 'commit', '-am', 'change');
  const report = path.join(root, 'review.md');
  for (const verdict of ['APPROVED', 'CHANGES_REQUESTED']) {
    process.env.MOCK_REPORT = verdict;
    const result = await runCodexBranchReview({ repoRoot: root, base: 'main', branch: 'feat/review', adr: 'ADR', codexBin: mock, reportFile: report });
    assert.equal(result.verdict, verdict); assert.equal(result.exitCode, 0); assert.match(result.reportText, new RegExp(verdict));
  }
});
