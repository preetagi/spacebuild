import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { createAppBuilder } from '../resources/app-builder.js';

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_DIR = resolve(APP_ROOT, '../../output');
const PROMPTS = [
  ['book_lending', 'Build a book lending tracker for a small neighborhood library. Track title, author, borrower, checkout date, due date, and return status. Include an overdue view and monthly lending summary.'],
  ['garden_log', 'Build a garden log for a community plot. Track plant, bed, sowing date, watering notes, and harvest quantity. Include a planting calendar and harvest totals by month.'],
  ['bike_maintenance', 'Build a bicycle maintenance tracker. Record bicycle, service date, work performed, parts cost, and next service due. Show upcoming maintenance and spending by bicycle.'],
  ['pantry_inventory', 'Build a pantry inventory app for a shared kitchen. Track item, quantity, unit, expiry date, and storage shelf. Show items nearing expiry and a low-stock list.'],
  ['volunteer_shifts', 'Build a volunteer shift planner for a weekend food bank. Track volunteer, role, shift date, start time, and attendance status. Show upcoming shifts and hours by volunteer.'],
  ['pet_medication', 'Build a pet medication log for a household. Track pet, medication, dose, administration date, and notes. Show the latest entries and a weekly administration history.'],
  ['class_reading', 'Build a classroom reading log. Track student, book title, author, start date, finish date, and pages read. Show active books and reading totals by student.'],
  ['freelance_invoices', 'Build a freelance invoice tracker. Track client, invoice number, issue date, due date, amount, and payment status. Show overdue invoices and monthly revenue totals.'],
  ['hiking_trips', 'Build a hiking trip journal. Track trail, region, trip date, distance, elevation gain, difficulty, and notes. Show recent trips and distance totals by month.'],
  ['makerspace_tools', 'Build a makerspace tool checkout register. Track tool, borrower, checkout time, expected return, and condition. Show currently borrowed tools and late returns.'],
  ['meal_rotation', 'Build a household meal rotation planner. Track meal name, cuisine, planned date, prep time, and rating. Show this week’s meals and most-cooked favorites.'],
  ['home_energy', 'Build a home energy reading log. Track meter type, reading date, usage amount, and unit cost. Show monthly usage and estimated cost trends.'],
  ['art_exhibits', 'Build a small gallery exhibit planner. Track artwork, artist, room, installation date, removal date, and loan status. Show current exhibits and upcoming removals.'],
  ['conference_contacts', 'Build a conference contact follow-up list. Track contact name, organization, meeting date, topic, follow-up date, and status. Show follow-ups due this week and completed contacts.'],
  ['classroom_supplies', 'Build a classroom supply request tracker. Track item, requested by, quantity, request date, priority, and fulfillment status. Show open requests and fulfilled counts by month.'],
  ['film_watchlist', 'Build a family film watchlist. Track title, genre, release year, added date, watched date, and rating. Show unwatched films and ratings by genre.'],
  ['farm_stand_sales', 'Build a farm stand sales log. Track product, sale date, quantity, unit price, and payment type. Show daily totals and best-selling products.'],
  ['language_practice', 'Build a language practice journal. Track language, skill practiced, practice date, minutes, and confidence rating. Show weekly practice time by language.'],
  ['apartment_repairs', 'Build an apartment repair tracker. Track room, issue, reported date, priority, assigned person, and completion status. Show unresolved urgent repairs and average completion time.'],
  ['wedding_tasks', 'Build a wedding planning task list. Track task, owner, due date, budget estimate, vendor, and completion status. Show overdue tasks and budget totals by category.'],
];

function percentile(values, fraction) {
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return Math.round(sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower));
}

function intervalUnionMs(stages) {
  const spans = stages.filter((stage) => Number.isFinite(stage.requestStartedAtMs) && Number.isFinite(stage.requestFinishedAtMs))
    .map((stage) => [stage.requestStartedAtMs, stage.requestFinishedAtMs]).sort((a, b) => a[0] - b[0]);
  let total = 0;
  let current = null;
  for (const span of spans) {
    if (!current || span[0] > current[1]) {
      if (current) total += current[1] - current[0];
      current = span.slice();
    } else current[1] = Math.max(current[1], span[1]);
  }
  if (current) total += current[1] - current[0];
  return Math.round(total);
}

function summarize(runs) {
  const ready = runs.filter((run) => run.valid);
  const values = (items, selector) => items.map(selector).filter(Number.isFinite);
  const stageNames = [...new Set(runs.flatMap((run) => run.stages.map((stage) => stage.stage)))];
  return {
    total: runs.length,
    ready: ready.length,
    failed: runs.length - ready.length,
    wallMs: { p50: percentile(values(runs, (run) => run.wallMs), 0.5), p90: percentile(values(runs, (run) => run.wallMs), 0.9) },
    providerMs: { p50: percentile(values(runs, (run) => run.providerMs), 0.5), p90: percentile(values(runs, (run) => run.providerMs), 0.9) },
    providerCalls: runs.reduce((sum, run) => sum + run.stages.length, 0),
    meanProviderCriticalPathMs: runs.length ? Math.round(runs.reduce((sum, run) => sum + run.providerCriticalPathMs, 0) / runs.length) : 0,
    meanNonProviderResidualMs: runs.length ? Math.round(runs.reduce((sum, run) => sum + run.nonProviderResidualMs, 0) / runs.length) : 0,
    repairs: runs.reduce((sum, run) => sum + run.repairs, 0),
    tokens: {
      prompt: runs.reduce((sum, run) => sum + run.tokens.prompt, 0),
      completion: runs.reduce((sum, run) => sum + run.tokens.completion, 0),
      reasoning: runs.reduce((sum, run) => sum + run.tokens.reasoning, 0),
      cachedPrompt: runs.reduce((sum, run) => sum + run.tokens.cachedPrompt, 0),
      cacheWritePrompt: runs.reduce((sum, run) => sum + run.tokens.cacheWritePrompt, 0),
    },
    stages: Object.fromEntries(stageNames.map((name) => {
      const stages = runs.flatMap((run) => run.stages).filter((stage) => stage.stage === name);
      return [name, {
        calls: stages.length,
        durationMs: { p50: percentile(values(stages, (stage) => stage.durationMs), 0.5), p90: percentile(values(stages, (stage) => stage.durationMs), 0.9) },
        firstTokenMs: { p50: percentile(values(stages, (stage) => stage.firstTokenMs), 0.5), p90: percentile(values(stages, (stage) => stage.firstTokenMs), 0.9) },
        meanPromptChars: stages.length ? Math.round(stages.reduce((sum, stage) => sum + stage.promptChars, 0) / stages.length) : 0,
        meanSchemaChars: stages.length ? Math.round(stages.reduce((sum, stage) => sum + stage.schemaChars, 0) / stages.length) : 0,
      }];
    })),
  };
}

async function writeReport(path, report) {
  const temporary = path + '.tmp';
  await writeFile(temporary, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  await rename(temporary, path);
}

if (!process.argv.includes('--live')) {
  throw new Error('This runner makes live model calls. Re-run with --live to authorize the 20 sequential builds.');
}
const apiKey = process.env.FLUID_OPENROUTER_API_KEY;
const model = process.env.FLUID_AGENT_MODEL;
if (!apiKey || apiKey.length < 12 || !model) throw new Error('Set FLUID_OPENROUTER_API_KEY and FLUID_AGENT_MODEL in the environment.');
const countArgument = process.argv.find((argument) => argument.startsWith('--count='));
const runCount = countArgument ? Number(countArgument.slice('--count='.length)) : PROMPTS.length;
if (!Number.isInteger(runCount) || runCount < 1 || runCount > PROMPTS.length) throw new Error(`--count must be an integer from 1 to ${PROMPTS.length}.`);

const reportPath = resolve(OUTPUT_DIR, `space-mango-20-builds-${new Date().toISOString().replaceAll(':', '-')}.json`);
await mkdir(OUTPUT_DIR, { recursive: true });
const report = {
  schemaVersion: 1,
  benchmark: 'space-mango-react-app-builder',
  startedAt: new Date().toISOString(),
  model,
  plannedCount: runCount,
  runMode: 'sequential-live-provider-calls; isolated app-builder; no user data',
  scopeLimits: [
    'Runs the React app-builder graph with real provider calls, validation and compilation.',
    'Does not run Graphiti principle curation, authenticated host persistence, browser streaming, client save or Canvas rendering.',
    'Wabi observations are recorded separately and require manual timings; this runner does not submit to Wabi.',
  ],
  wabi: { status: 'not-run', reason: 'Wabi UI has no readable composer controls in the current native accessibility surface.' },
  expectedWabiComparison: PROMPTS.map(([id, prompt]) => ({ id, prompt, status: 'not-run' })),
  runs: [],
};
await writeReport(reportPath, report);
console.log(`Trace report: ${reportPath}`);

for (const [index, [id, prompt]] of PROMPTS.slice(0, runCount).entries()) {
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const trace = {
    index: index + 1,
    id,
    promptSha256: createHash('sha256').update(prompt).digest('hex'),
    promptChars: prompt.length,
    buildId: `bench_${randomUUID()}`,
    startedAt,
    stages: [],
    progress: [],
    checkpointCallbacks: { count: 0, callbackOverheadMs: 0, statuses: {} },
    valid: false,
    repairs: 0,
    screenCount: 0,
    screenSources: {},
    tokens: { prompt: 0, completion: 0, reasoning: 0, cachedPrompt: 0, cacheWritePrompt: 0 },
    providerMs: 0,
  };
  const builder = createAppBuilder({
    apiKey,
    model,
    onProgress: async (event) => {
      if (event.type === 'stage_metrics') {
        const stage = {
          stage: event.stage,
          durationMs: event.durationMs,
          profileSpan: event.profileSpan,
          profileWaitMs: event.profileWaitMs,
          requestStartedAtMs: event.requestStartedAtMs,
          requestFinishedAtMs: event.requestFinishedAtMs,
          promptChars: event.promptChars,
          schemaChars: event.schemaChars,
          requestedModel: event.requestedModel,
          resolvedModel: event.resolvedModel,
          provider: event.provider,
          firstEventMs: event.firstEventMs,
          firstTokenMs: event.firstTokenMs,
          finishReason: event.finishReason,
          attempt: event.attempt,
          failureCode: event.failureCode,
          retrying: event.retrying,
          usage: event.usage,
          failed: event.failed,
        };
        trace.stages.push(stage);
        trace.providerMs += Number(event.durationMs) || 0;
        trace.tokens.prompt += Number(event.usage?.prompt_tokens) || 0;
        trace.tokens.completion += Number(event.usage?.completion_tokens) || 0;
        trace.tokens.reasoning += Number(event.usage?.reasoning_tokens) || 0;
        trace.tokens.cachedPrompt += Number(event.usage?.cached_prompt_tokens) || 0;
        trace.tokens.cacheWritePrompt += Number(event.usage?.cache_write_prompt_tokens) || 0;
      } else {
        trace.progress.push({ type: event.type, atMs: Math.round(performance.now() - started) });
        if (event.type === 'repair_started') trace.repairs += 1;
      }
    },
    onCheckpoint: async (_state, status) => {
      const checkpointStart = performance.now();
      trace.checkpointCallbacks.count += 1;
      trace.checkpointCallbacks.statuses[status] = (trace.checkpointCallbacks.statuses[status] || 0) + 1;
      trace.checkpointCallbacks.callbackOverheadMs += performance.now() - checkpointStart;
    },
  });

  try {
    const result = await builder.run({ buildId: trace.buildId, prompt });
    trace.valid = result.valid === true && !!result.proposal;
    trace.failureKind = result.failureKind || null;
    trace.issues = Array.isArray(result.issues) ? result.issues.slice(0, 12) : [];
    trace.repairs = Math.max(trace.repairs, Number(result.repairRound) || 0);
    trace.screenCount = Array.isArray(result.blueprint?.screens) ? result.blueprint.screens.length : 0;
    trace.screenSources = result.screenSources || {};
    trace.completedScreens = Object.keys(result.screens || {}).length;
  } catch (error) {
    trace.failureKind = error?.code || error?.name || 'error';
    trace.issues = [String(error?.message || 'Build failed').slice(0, 500)];
  }

  trace.wallMs = Math.round(performance.now() - started);
  trace.providerCriticalPathMs = intervalUnionMs(trace.stages);
  trace.profileResolutionMs = trace.stages.find((stage) => stage.profileSpan)?.profileSpan?.durationMs || 0;
  trace.nonProviderResidualMs = Math.max(0, trace.wallMs - trace.providerCriticalPathMs - trace.profileResolutionMs);
  trace.finishedAt = new Date().toISOString();
  report.runs.push(trace);
  report.summary = summarize(report.runs);
  report.updatedAt = new Date().toISOString();
  await writeReport(reportPath, report);
  console.log(`${String(index + 1).padStart(2, '0')}/20 ${id}: ${trace.valid ? 'ready' : 'failed'}; ${trace.wallMs}ms wall, ${trace.providerMs}ms provider, ${trace.stages.length} calls, ${trace.repairs} repairs`);
}

report.finishedAt = new Date().toISOString();
report.summary = summarize(report.runs);
await writeReport(reportPath, report);
console.log(JSON.stringify(report.summary, null, 2));
if (report.runs.some((run) => !run.valid)) process.exitCode = 1;
