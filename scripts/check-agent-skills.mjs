// Development specification validation only; never executes result-supplied commands.
import assert from 'node:assert/strict';
import { readFile, readdir, realpath, stat, lstat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const requireHost = createRequire(new URL('../apps/fluid-workspace/package.json', import.meta.url));
let Ajv;
try { Ajv = requireHost('ajv/dist/2020.js').default; }
catch { throw new Error('Install existing host dependencies first: npm --prefix apps/fluid-workspace ci'); }
const ajv = new Ajv({ allErrors: true, strict: false, ownProperties: true });
const names = ['flow-ux-engine', 'flow-task-orchestrator', 'flow-context-memory', 'flow-operation-gateway', 'flow-verification'];
const headings = ['1. Role & Core Purpose', '2. Core Directives & Operating Rules', '3. Input & Context Dependencies', '4. Output Contracts & Hand-Off Rules'];
const contracts = new Map();
let inputBaseline, resultBaseline;
for (const name of names) {
  const markdown = await readFile(resolve(root, 'skills', name, 'SKILL.md'), 'utf8');
  assert(markdown.startsWith(`---\nname: ${name}\n`), `${name}: missing discovery metadata`);
  assert.deepEqual([...markdown.matchAll(/^## (.+)$/gm)].map(m => m[1]), headings, `${name}: section contract`);
  const schemas = [...markdown.matchAll(/```json\n([\s\S]*?)\n```/g)].map(m => JSON.parse(m[1]));
  assert.equal(schemas.length, 2, `${name}: expected standalone input/result schemas`);
  const [input, result] = schemas;
  assert.equal(input.title, 'DevelopmentTask');
  assert.equal(result.title, 'DevelopmentResult');
  assert.equal(result.properties.agent.const, name);
  if (inputBaseline) assert.deepEqual(input, inputBaseline, `${name}: input envelope drift`);
  inputBaseline = input;
  const normalized = structuredClone(result);
  normalized.properties.agent.const = 'ROLE';
  if (resultBaseline) assert.deepEqual(normalized, resultBaseline, `${name}: result envelope drift`);
  resultBaseline = normalized;
  contracts.set(name, { input: ajv.compile(input), result: ajv.compile(result) });
}

function validatePair(name, task, result) {
  const contract = contracts.get(name);
  assert(contract, 'Unknown skill');
  assert(contract.input(task), JSON.stringify(contract.input.errors));
  assert(contract.result(result), JSON.stringify(contract.result.errors));
  assert.equal(result.task_id, task.task_id, 'Task identity mismatch');
  assert.equal(result.baseline, task.baseline, 'Baseline mismatch');
  const ids = new Set(task.acceptance.map(c => c.id));
  assert.equal(ids.size, task.acceptance.length, 'Duplicate acceptance IDs');
  for (const check of result.checks) assert(ids.has(check.criterion), 'Unknown acceptance ID');
  if (result.status === 'ready') {
    for (const id of ids) assert(result.checks.some(c => c.criterion === id && c.result === 'passed'), `Missing evidence: ${id}`);
    assert(task.dependencies.every(d => d.available), 'An unavailable dependency cannot yield ready');
  }
  for (const change of result.changes) {
    if (change.kind !== 'proposal') assert(task.owned_paths.includes(change.path), `Unowned write: ${change.path}`);
  }
}

async function validateFiles(task, result) {
  assert.equal(await realpath(task.repo_root), await realpath(root), 'Task points outside this repository');
  for (const path of [...task.owned_paths, ...task.context.map(c => c.path), ...result.changes.map(c => c.path)]) {
    assert.equal(relative(root, resolve(root, path)), path, `Non-canonical path: ${path}`);
  }
  for (const change of result.changes.filter(c => c.kind !== 'proposal')) {
    if (change.kind === 'deleted') {
      await assert.rejects(() => lstat(resolve(root, change.path)), { code: 'ENOENT' }, 'Deleted file must be absent');
      // Missing parent directories are valid after deleting a directory's last file.
      // Existing ancestors must not redirect the declared path outside this checkout.
      let ancestor = root;
      for (const part of change.path.split('/').slice(0, -1)) {
        ancestor = resolve(ancestor, part);
        try { await lstat(ancestor); }
        catch (error) { if (error.code === 'ENOENT') break; throw error; }
        const local = relative(await realpath(root), await realpath(ancestor));
        assert(!isAbsolute(local) && local !== '..' && !local.startsWith(`..${sep}`), 'Deleted path escapes repository');
      }
      continue;
    }
    const absolute = await realpath(resolve(root, change.path));
    const local = relative(await realpath(root), absolute);
    assert(local && !isAbsolute(local) && local !== '..' && !local.startsWith(`..${sep}`), 'Artifact escapes repository');
    assert((await stat(absolute)).isFile(), 'Artifact must be an existing file');
  }
}

const args = process.argv.slice(2);
if (args.length) {
  assert.equal(args.length, 3, 'Usage: node scripts/check-agent-skills.mjs <skill-name> <task.json> <result.json>');
  const [name, taskPath, resultPath] = args;
  const task = JSON.parse(await readFile(taskPath, 'utf8'));
  const result = JSON.parse(await readFile(resultPath, 'utf8'));
  validatePair(name, task, result);
  await validateFiles(task, result);
  console.log('Handoff shape, correlation, declared ownership and artifact paths passed. Evidence truth, actual diff and current baseline still require review.');
} else {
  let cases = 0;
  for (const name of names) {
    const task = { schema_version: 1, task_id: 'fixture-01', objective: 'Review the assigned boundary', repo_root: root, baseline: 'fixture-baseline', owned_paths: ['scripts/check-agent-skills.mjs'], acceptance: [{ id: 'A1', description: 'Correct bounded outcome', check: 'fixture review' }], context: [], constraints: [], dependencies: [], budget: { input_tokens: 8000, attempts: 2, context_refreshes: 1 } };
    const result = { schema_version: 1, task_id: task.task_id, baseline: task.baseline, agent: name, status: 'ready', summary: 'Synthetic successful handoff', changes: [], contract_changes: [], checks: [{ criterion: 'A1', command: 'fixture review', result: 'passed', evidence: 'Synthetic fixture only', scope: 'static' }], risks: [], requests: [] };
    validatePair(name, task, result); cases++;
    for (const mutate of [
      r => { r.unknown = true; },
      r => { r.agent = 'unknown-agent'; },
      r => { r.task_id = 'another-task'; },
      r => { r.baseline = 'stale-baseline'; },
      r => { r.checks = []; },
      r => { r.checks[0].result = 'failed'; },
      r => { r.checks[0].result = 'not_run'; },
      r => { r.checks[0].evidence = null; },
      r => { r.checks[0].criterion = 'unknown-criterion'; },
      r => { r.changes = [{ path: '../outside', kind: 'applied', summary: 'escape' }]; },
      r => { r.changes = [{ path: '/tmp/outside', kind: 'applied', summary: 'absolute' }]; },
      r => { r.changes = [{ path: 'README.md', kind: 'applied', summary: 'unowned' }]; },
      r => { r.status = 'blocked'; },
      r => { r.requests = [{ to: 'coordinator', need: 'Missing input', blocking: true }]; }
    ]) {
      const changed = structuredClone(result); mutate(changed);
      assert.throws(() => validatePair(name, task, changed), `${name}: invalid result accepted`); cases++;
    }
    for (const status of ['needs_context', 'blocked', 'out_of_scope']) {
      const changed = { ...result, status, checks: [], requests: [{ to: 'coordinator', need: 'Supply the missing prerequisite', blocking: true }] };
      validatePair(name, task, changed); cases++;
    }
    const unavailable = structuredClone(task);
    unavailable.dependencies = [{ owner: 'coordinator', artifact: 'Required fixture', available: false }];
    assert.throws(() => validatePair(name, unavailable, result)); cases++;
    const incomplete = structuredClone(task);
    incomplete.acceptance.push({ id: 'A2', description: 'Second outcome', check: 'second fixture' });
    assert.throws(() => validatePair(name, incomplete, result)); cases++;
    const duplicate = structuredClone(task);
    duplicate.acceptance.push({ ...duplicate.acceptance[0] });
    assert.throws(() => validatePair(name, duplicate, result)); cases++;
    const artifact = structuredClone(result);
    artifact.changes = [{ path: 'scripts/check-agent-skills.mjs', kind: 'evidence', summary: 'Existing validation script' }];
    validatePair(name, task, artifact);
    await validateFiles(task, artifact); cases++;
    const missing = structuredClone(artifact);
    missing.changes[0].path = 'missing-agent-evidence.json';
    await assert.rejects(() => validateFiles(task, missing)); cases++;
    const deletion = structuredClone(result);
    const deletionPath = '__deleted-agent-skill-fixture__/removed.js';
    deletion.changes = [{ path: deletionPath, kind: 'deleted', summary: 'Authorized synthetic deletion' }];
    const deletionTask = { ...task, owned_paths: [deletionPath] };
    validatePair(name, deletionTask, deletion);
    await validateFiles(deletionTask, deletion); cases++;
    assert.throws(() => validatePair(name, task, deletion), 'Unowned deletion accepted'); cases++;
    const existingDeletion = structuredClone(deletion);
    existingDeletion.changes[0].path = 'scripts/check-agent-skills.mjs';
    await assert.rejects(() => validateFiles(task, existingDeletion), /Deleted file must be absent/); cases++;
  }
  // Inventory is checked without installing or activating any skill.
  const folders = await readdir(resolve(root, 'skills'));
  assert(names.every(name => folders.includes(name)));
  console.log(`${names.length} standalone skills; ${cases} contract/correlation/path cases passed. No application, live-model or browser behavior was tested.`);
}
