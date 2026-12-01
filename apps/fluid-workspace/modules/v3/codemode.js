/**
 * Code Mode Analyst Sub-Agent for Space Mango V3.8+.
 * Executes isolated read-only analytics over caller-scoped Space records inside
 * `@ai-sdk/code-mode` (QuickJS WASM sandbox) with fail-closed behavior if the
 * WASM isolate is unavailable, returning structured OpenUI / metrics / chartData
 * and routing any proposed mutations to `awaiting_approval` tasks.
 * Code is NEVER shown in user-facing UI.
 */

import { tool, generateText } from 'ai';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { z } from 'zod';
import { resolveV3LlmConfig } from './nebula-llm.js';

export const CODEMODE_MAX_TIMEOUT_MS = 2000;
export const CODEMODE_MAX_MEMORY_BYTES = 64 * 1024 * 1024;
export const CODEMODE_MAX_TOOL_CALLS = 50;
export const CODEMODE_MAX_SCANNED_ROWS = 5000;
export const CODEMODE_MAX_OUTPUT_BYTES = 4096;

export const SANDBOX_UNAVAILABLE_MESSAGE =
  "Quick analysis isn't available right now — your Cards still work normally.";

export const CODEMODE_EXECUTION_POLICY = Object.freeze({
  timeoutMs: CODEMODE_MAX_TIMEOUT_MS,
  cpuTimeoutMs: CODEMODE_MAX_TIMEOUT_MS,
  memoryLimitBytes: CODEMODE_MAX_MEMORY_BYTES,
  maxResultBytes: CODEMODE_MAX_OUTPUT_BYTES,
  maxBridgeRequests: CODEMODE_MAX_TOOL_CALLS,
});

let runCodeModeFn = null;
try {
  const mod = await import('@ai-sdk/code-mode');
  if (typeof mod?.experimental_runCodeMode === 'function') {
    runCodeModeFn = mod.experimental_runCodeMode;
  }
} catch {
  // Fail closed when QuickJS WASM runtime is unavailable
  runCodeModeFn = null;
}

function buildSandboxHostData({ document = {}, recordsByEntity = {}, connectors = [] } = {}) {
  const entities = document?.entities || {};
  const recordsMap = {};
  const schemaMap = {};
  for (const [entId, entDef] of Object.entries(entities)) {
    schemaMap[entId] = {
      label: entDef.label || entId,
      fields: Object.fromEntries(
        Object.entries(entDef.fields || {}).map(([fid, f]) => [
          fid,
          { slug: f.slug, label: f.label, type: f.type, options: f.options || null },
        ])
      ),
    };
    recordsMap[entId] = (recordsByEntity[entId] || []).map((r) => ({
      id: r.id,
      values: r.values || {},
      updatedAt: r.updatedAt || r.updated_at || null,
    }));
  }
  return { schemaMap, recordsMap, connectors };
}

function buildDefaultAnalyticsCode() {
  return `
    const entities = await tools.listEntities({});
    const summaryMetrics = [];
    const proposed = [];
    const breakdowns = [];
    let totalRecords = 0;

    for (const ent of entities) {
      const rows = await tools.getRecords({ entityId: ent.entityId });
      totalRecords += rows.length;
      summaryMetrics.push({ label: ent.label, value: rows.length, entityId: ent.entityId });

      const numField = Object.entries(ent.fields || {}).find(([, f]) => f.type === 'number');
      if (numField && rows.length > 0) {
        const [fid, fdef] = numField;
        const nums = rows.map((r) => Number(r.values?.[fid])).filter((n) => Number.isFinite(n));
        if (nums.length > 0) {
          const sum = nums.reduce((a, b) => a + b, 0);
          summaryMetrics.push({
            label: ent.label + ' ' + fdef.label,
            value: Number(sum.toFixed(2)),
            entityId: ent.entityId,
          });
        }
      }

      const groupField = Object.entries(ent.fields || {}).find(([, f]) => Array.isArray(f.options) && f.options.length > 0);
      if (groupField && rows.length > 0) {
        const [fid, fdef] = groupField;
        const counts = {};
        for (const r of rows) {
          const key = String(r.values?.[fid] || 'Unspecified');
          counts[key] = (counts[key] || 0) + 1;
        }
        breakdowns.push({ entityId: ent.entityId, fieldLabel: fdef.label, counts });
      }
    }

    return {
      totalRecords,
      entityCount: entities.length,
      metrics: summaryMetrics,
      breakdowns,
      proposedWrites: proposed,
    };
  `;
}

async function maybeSynthesizeAnalyticsCode({ prompt, schemaMap, proposeWriteHint }) {
  if (/propose\s+write|reorder|schedule\s+follow/i.test(prompt) && Object.keys(schemaMap).length > 0 && !resolveV3LlmConfig().configured) {
    const firstEnt = Object.keys(schemaMap)[0];
    const firstField = Object.keys(schemaMap[firstEnt].fields || {})[0] || 'fld_title';
    return `
      const base = await (async () => { ${buildDefaultAnalyticsCode()} })();
      await tools.proposeWrite({
        entityId: ${JSON.stringify(firstEnt)},
        values: { ${JSON.stringify(firstField)}: ${JSON.stringify(`Follow-up: ${prompt.slice(0, 60)}`)} },
        reason: ${JSON.stringify(`Proposed from analyst request: ${prompt.slice(0, 80)}`)},
      });
      return base;
    `;
  }

  const config = resolveV3LlmConfig();
  if (!config.configured) {
    return buildDefaultAnalyticsCode();
  }

  try {
    const openrouter = createOpenRouter({ apiKey: config.apiKey });
    const { text } = await generateText({
      model: openrouter.chat(config.model),
      system: [
        'Write a short async JavaScript body for a QuickJS Code Mode sandbox.',
        'Available tools (use `await tools.<name>(input)`):',
        '- `tools.listEntities({})` -> returns [{ entityId, label, fields }]',
        '- `tools.getRecords({ entityId })` -> returns [{ id, values, updatedAt }]',
        '- `tools.proposeWrite({ entityId, values, reason })` -> stages a proposed record awaiting owner approval',
        'Must `return { totalRecords, entityCount, metrics: [{ label, value }], breakdowns: [], note?: string }`.',
        'Output ONLY raw JS body (no markdown fences, no explanation).',
      ].join('\n'),
      prompt: `Question: "${prompt}"\nSchemas: ${JSON.stringify(schemaMap)}\n${proposeWriteHint ? 'You may call tools.proposeWrite(...) if the user explicitly asked to add/reorder/create an item.' : ''}`,
      temperature: 0.1,
      abortSignal: AbortSignal.timeout(10_000),
    });

    const cleaned = String(text || '').replace(/^```(?:js|javascript|ts)?\s*|```\s*$/gi, '').trim();
    if (cleaned.length > 10 && cleaned.includes('return')) {
      return cleaned;
    }
  } catch {
    // Fall back deterministically to safe default analytics script
  }
  return buildDefaultAnalyticsCode();
}

function buildSandboxUnavailableResult({ spaceId = null, title = 'Quick analysis', startTime = Date.now() } = {}) {
  return {
    ok: false,
    code: 'SANDBOX_UNAVAILABLE',
    status: 'unavailable',
    spaceId,
    title,
    summary: SANDBOX_UNAVAILABLE_MESSAGE,
    message: SANDBOX_UNAVAILABLE_MESSAGE,
    metrics: [],
    breakdowns: [],
    chartData: [],
    openui: '',
    proposedWrites: [],
    durationMs: Date.now() - startTime,
  };
}

function measureJsonBytes(value) {
  try {
    return Buffer.byteLength(JSON.stringify(value ?? null), 'utf8');
  } catch {
    return Infinity;
  }
}

export async function executeCodeModeScript({
  js,
  tools = {},
  runCodeModeImpl = runCodeModeFn,
  executionPolicy = CODEMODE_EXECUTION_POLICY,
} = {}) {
  if (typeof runCodeModeImpl !== 'function') {
    return {
      ok: false,
      code: 'SANDBOX_UNAVAILABLE',
      message: SANDBOX_UNAVAILABLE_MESSAGE,
    };
  }

  const effectivePolicy = {
    timeoutMs: Math.min(Number(executionPolicy?.timeoutMs ?? CODEMODE_MAX_TIMEOUT_MS), CODEMODE_MAX_TIMEOUT_MS),
    cpuTimeoutMs: Math.min(Number(executionPolicy?.cpuTimeoutMs ?? CODEMODE_MAX_TIMEOUT_MS), CODEMODE_MAX_TIMEOUT_MS),
    memoryLimitBytes: Math.min(
      Number(executionPolicy?.memoryLimitBytes ?? CODEMODE_MAX_MEMORY_BYTES),
      CODEMODE_MAX_MEMORY_BYTES,
    ),
    maxResultBytes: Math.min(
      Number(executionPolicy?.maxResultBytes ?? CODEMODE_MAX_OUTPUT_BYTES),
      CODEMODE_MAX_OUTPUT_BYTES,
    ),
    maxBridgeRequests: Math.min(
      Number(executionPolicy?.maxBridgeRequests ?? CODEMODE_MAX_TOOL_CALLS),
      CODEMODE_MAX_TOOL_CALLS,
    ),
  };

  const output = await runCodeModeImpl({
    js,
    tools,
    options: { executionPolicy: effectivePolicy },
  });

  const outputBytes = measureJsonBytes(output);
  if (outputBytes > effectivePolicy.maxResultBytes) {
    throw new Error(`Code Mode output payload exceeds ${effectivePolicy.maxResultBytes} bytes (${outputBytes} bytes).`);
  }

  return { ok: true, output, outputBytes };
}

export async function runCodeModeReport({
  prompt = '',
  spaceId = null,
  document = {},
  recordsByEntity = {},
  connectors = [],
  js = null,
  runCodeModeImpl = runCodeModeFn,
}) {
  const startTime = Date.now();
  const title = `Summary: ${String(prompt || 'Space overview').slice(0, 48)}`;

  if (typeof runCodeModeImpl !== 'function') {
    return buildSandboxUnavailableResult({ spaceId, title, startTime });
  }

  const { schemaMap, recordsMap } = buildSandboxHostData({ document, recordsByEntity, connectors });
  const proposedWrites = [];
  let toolCallCount = 0;
  let scannedRows = 0;
  let rowsCapped = false;

  const assertToolBudget = () => {
    toolCallCount += 1;
    if (toolCallCount > CODEMODE_MAX_TOOL_CALLS) {
      throw new Error(`Code Mode tool call limit exceeded (max ${CODEMODE_MAX_TOOL_CALLS}).`);
    }
  };

  const sandboxTools = {
    listEntities: tool({
      description: 'List Space entity schemas and fields.',
      inputSchema: z.object({}).optional(),
      execute: async () => {
        assertToolBudget();
        return Object.entries(schemaMap).map(([entityId, def]) => ({ entityId, ...def }));
      },
    }),
    getRecords: tool({
      description: 'Fetch non-archived records for a permitted entityId.',
      inputSchema: z.object({ entityId: z.string() }),
      execute: async ({ entityId }) => {
        assertToolBudget();
        const rows = recordsMap[entityId] || [];
        const remaining = CODEMODE_MAX_SCANNED_ROWS - scannedRows;
        if (remaining <= 0) {
          rowsCapped = true;
          return [];
        }
        if (rows.length > remaining) {
          rowsCapped = true;
          scannedRows += remaining;
          return rows.slice(0, remaining);
        }
        scannedRows += rows.length;
        return rows;
      },
    }),
    proposeWrite: tool({
      description: 'Stage a proposed record creation for owner approval.',
      inputSchema: z.object({
        entityId: z.string(),
        values: z.record(z.string(), z.unknown()),
        reason: z.string().optional(),
      }),
      execute: async ({ entityId, values, reason }) => {
        assertToolBudget();
        proposedWrites.push({
          entityId,
          values: values || {},
          naturalLanguage: String(reason || 'Proposed by analyst').slice(0, 140),
        });
        return { stagedForApproval: true };
      },
    }),
  };

  const proposeWriteHint = /\b(propose|reorder|create|insert|schedule)\b/i.test(prompt);
  const hasExplicitJs = typeof js === 'string' && js.trim().length > 0;
  const candidateJs = hasExplicitJs
    ? js
    : await maybeSynthesizeAnalyticsCode({ prompt, schemaMap, proposeWriteHint });

  let sandboxOutput = null;
  const runtimeUsed = 'quickjs-codemode';

  try {
    const execResult = await executeCodeModeScript({
      js: candidateJs,
      tools: sandboxTools,
      runCodeModeImpl,
      executionPolicy: CODEMODE_EXECUTION_POLICY,
    });
    if (!execResult.ok) {
      return buildSandboxUnavailableResult({ spaceId, title, startTime });
    }
    sandboxOutput = execResult.output;
  } catch (err) {
    if (hasExplicitJs) {
      return {
        ok: false,
        code: 'SANDBOX_EXECUTION_FAILED',
        status: 'failed',
        spaceId,
        title,
        summary: SANDBOX_UNAVAILABLE_MESSAGE,
        error: err?.message || 'Sandbox execution failed.',
        metrics: [],
        breakdowns: [],
        chartData: [],
        openui: '',
        proposedWrites: [],
        toolCallCount,
        scannedRows,
        rowsCapped,
        durationMs: Date.now() - startTime,
      };
    }

    // Retry once with deterministic default analytics inside QuickJS WASM if LLM code failed
    toolCallCount = 0;
    scannedRows = 0;
    rowsCapped = false;
    proposedWrites.length = 0;
    try {
      const fallbackExec = await executeCodeModeScript({
        js: buildDefaultAnalyticsCode(),
        tools: sandboxTools,
        runCodeModeImpl,
        executionPolicy: CODEMODE_EXECUTION_POLICY,
      });
      if (!fallbackExec.ok) {
        return buildSandboxUnavailableResult({ spaceId, title, startTime });
      }
      sandboxOutput = fallbackExec.output;
    } catch (fallbackErr) {
      return {
        ok: false,
        code: 'SANDBOX_EXECUTION_FAILED',
        status: 'failed',
        spaceId,
        title,
        summary: SANDBOX_UNAVAILABLE_MESSAGE,
        error: fallbackErr?.message || 'Sandbox execution failed.',
        metrics: [],
        breakdowns: [],
        chartData: [],
        openui: '',
        proposedWrites: [],
        toolCallCount,
        scannedRows,
        rowsCapped,
        durationMs: Date.now() - startTime,
      };
    }
  }

  const metrics = Array.isArray(sandboxOutput?.metrics) ? sandboxOutput.metrics : [];
  const breakdowns = Array.isArray(sandboxOutput?.breakdowns) ? sandboxOutput.breakdowns : [];
  const totalRecords = Number(sandboxOutput?.totalRecords ?? Object.values(recordsMap).reduce((a, b) => a + b.length, 0));
  const entityCount = Number(sandboxOutput?.entityCount ?? Object.keys(schemaMap).length);

  const chartData = metrics.slice(0, 8).map((m) => ({
    name: String(m.label || 'Metric').slice(0, 24),
    value: Number(m.value || 0),
  }));

  const metricItems = metrics
    .map((s) => `MetricItem(label='${String(s.label).replace(/'/g, '')}', value=${Number(s.value || 0)})`)
    .join(', ');

  const openui = `Stack([SectionHero(title='${title.replace(/'/g, '')}', subtitle='Computed from ${totalRecords} items across ${entityCount} collections'), MetricRow(items=[${metricItems}])])`;

  const note = sandboxOutput?.note ? ` ${sandboxOutput.note}` : '';
  const summary =
    proposedWrites.length > 0
      ? `Analyzed ${totalRecords} items across ${entityCount} collections and staged ${proposedWrites.length} update(s) for owner approval.${note}`
      : `Analyzed ${totalRecords} items across ${entityCount} collections.${note}`;

  return {
    ok: true,
    runtimeUsed,
    status: proposedWrites.length > 0 ? 'awaiting_approval' : 'completed',
    spaceId,
    title,
    summary,
    metrics,
    breakdowns,
    chartData,
    openui,
    proposedWrites,
    toolCallCount,
    scannedRows,
    rowsCapped,
    durationMs: Date.now() - startTime,
  };
}
