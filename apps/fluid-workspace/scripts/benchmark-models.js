import { performance } from 'node:perf_hooks';
import { proposeFlow } from '../agent.js';

import { TASK_EVALUATION_SUITE as SUITE, evaluateTaskContract } from './task-evaluation.js';

function percentile(values, fraction) {
  const sorted = values.filter(Number.isFinite).slice().sort((left, right) => left - right);
  if (!sorted.length) return null;
  return sorted[Math.ceil((sorted.length - 1) * fraction)];
}

function integerEnv(name, fallback, minimum, maximum) {
  const value = Number(process.env[name] || fallback);
  return Number.isInteger(value) && value >= minimum && value <= maximum ? value : fallback;
}

const apiKey = process.env.FLUID_OPENROUTER_API_KEY;
const models = [...new Set(String(process.env.FLUID_BENCH_MODELS || '').split(',').map((model) => model.trim()).filter(Boolean))];
const generationFormat = process.env.FLUID_BENCH_FORMAT || 'task';
if (!['task', 'surface'].includes(generationFormat)) throw new Error('FLUID_BENCH_FORMAT must be task or surface.');
const runs = integerEnv('FLUID_BENCH_RUNS', 1, 1, 20);
const targetMs = integerEnv('FLUID_BENCH_TARGET_MS', 10_000, 1_000, 180_000);

if (!apiKey || apiKey.length < 12) throw new Error('Set FLUID_OPENROUTER_API_KEY in the environment before running the live model benchmark.');
if (!models.length || models.some((model) => !/^[a-zA-Z0-9_.:/-]{1,200}$/.test(model))) {
  throw new Error('Set FLUID_BENCH_MODELS to a comma-separated list of valid OpenRouter model IDs.');
}

const samples = [];
for (let run = 0; run < runs; run++) {
  for (let taskIndex = 0; taskIndex < SUITE.length; taskIndex++) {
    const task = SUITE[taskIndex];
    // Rotate model order to reduce systematic advantage from provider warm-up or load changes.
    for (let offset = 0; offset < models.length; offset++) {
      const model = models[(offset + run + taskIndex) % models.length];
      const startedAt = performance.now();
      try {
        const result = await proposeFlow({ prompt: task.prompt, apiKey, model, generationFormat });
        const wallMs = performance.now() - startedAt;
        const attempts = result.timings?.attempts || [];
        const firstTokenMs = attempts.find((attempt) => Number.isFinite(attempt.firstTokenMs))?.firstTokenMs ?? null;
        const contract = result.valid ? evaluateTaskContract(result.proposal, task) : { passed: false, issues: [] };
        samples.push({
          contractPassed: contract.passed, contractIssues: contract.issues,
          firstPassContract: contract.passed && attempts[0]?.outcome === 'accepted',
          outputMode: result.timings?.outputMode, generationFormat,
          promptChars: result.timings?.promptChars, schemaChars: result.timings?.schemaChars,
          attempts: attempts.map(({ outcome, code, finishReason, resolvedModel, provider, usage, issues }) => ({ outcome, code, finishReason, resolvedModel, provider, usage, issues })),
          run: run + 1,
          task: task.id,
          model,
          valid: result.valid === true,
          failureKind: result.failureKind || null,
          providerMs: Number.isFinite(result.timings?.generationMs) ? result.timings.generationMs : null,
          validationMs: Number.isFinite(result.timings?.validationMs) ? result.timings.validationMs : null,
          firstTokenMs,
          wallMs: Math.round(wallMs),
          metTarget: contract.passed && wallMs <= targetMs
        });
      } catch {
        samples.push({ run: run + 1, task: task.id, model, valid: false, failureKind: 'client-error', providerMs: null, validationMs: null, firstTokenMs: null, wallMs: Math.round(performance.now() - startedAt), metTarget: false });
      }
    }
  }
}

const summary = models.map((model) => {
  const entries = samples.filter((sample) => sample.model === model);
  const valid = entries.filter((sample) => sample.valid);
  const wall = entries.map((sample) => sample.wallMs);
  const validWall = valid.map((sample) => sample.wallMs);
  const provider = entries.map((sample) => sample.providerMs);
  const firstToken = entries.map((sample) => sample.firstTokenMs);
  return {
    model,
    samples: entries.length,
    validResponses: valid.length,
    contractPassed: entries.filter(sample => sample.contractPassed).length,
    firstPassContract: entries.filter(sample => sample.firstPassContract).length,
    targetMet: entries.filter((sample) => sample.metTarget).length,
    wallMs: { p50: percentile(wall, 0.5), p95: percentile(wall, 0.95) },
    validWallMs: { p50: percentile(validWall, 0.5), p95: percentile(validWall, 0.95) },
    providerMs: { p50: percentile(provider, 0.5), p95: percentile(provider, 0.95) },
    firstTokenMs: { p50: percentile(firstToken, 0.5), p95: percentile(firstToken, 0.95) }
  };
});

console.log(JSON.stringify({
  measurement: 'provider + host compilation/contract checks; excludes browser rendering and user actions',
  generationFormat, targetMs,
  runsPerTask: runs,
  taskCount: SUITE.length,
  modelCount: models.length,
  sampleCount: samples.length,
  summary,
  samples
}, null, 2));

if (samples.some((sample) => !sample.valid || !sample.contractPassed)) process.exitCode = 1;
