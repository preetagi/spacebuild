import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CODEMODE_EXECUTION_POLICY,
  CODEMODE_MAX_MEMORY_BYTES,
  CODEMODE_MAX_OUTPUT_BYTES,
  CODEMODE_MAX_SCANNED_ROWS,
  CODEMODE_MAX_TIMEOUT_MS,
  CODEMODE_MAX_TOOL_CALLS,
  SANDBOX_UNAVAILABLE_MESSAGE,
  executeCodeModeScript,
  runCodeModeReport,
} from '../modules/v3/codemode.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODEMODE_PATH = path.resolve(__dirname, '../modules/v3/codemode.js');

describe('V41-13 — Code Mode Sandbox Fail-Closed & Escape Hardening', () => {
  it('contains zero references to node:vm in codemode.js and enforces hard policy ceilings', () => {
    const source = fs.readFileSync(CODEMODE_PATH, 'utf8');
    assert.equal(/\bnode:vm\b/.test(source), false, 'codemode.js must have zero references to node:vm');
    assert.equal(/\brunInNodeVmFallback\b/.test(source), false, 'node:vm fallback must be permanently removed');

    assert.ok(CODEMODE_EXECUTION_POLICY.timeoutMs <= 2000, 'timeoutMs must be <= 2000ms');
    assert.ok(CODEMODE_EXECUTION_POLICY.cpuTimeoutMs <= 2000, 'cpuTimeoutMs must be <= 2000ms');
    assert.ok(CODEMODE_EXECUTION_POLICY.memoryLimitBytes <= 64 * 1024 * 1024, 'memoryLimitBytes must be <= 64 MiB');
    assert.equal(CODEMODE_MAX_TIMEOUT_MS, 2000);
    assert.equal(CODEMODE_MAX_MEMORY_BYTES, 64 * 1024 * 1024);
    assert.equal(CODEMODE_MAX_TOOL_CALLS, 50);
    assert.equal(CODEMODE_MAX_SCANNED_ROWS, 5000);
    assert.equal(CODEMODE_MAX_OUTPUT_BYTES, 4096);
  });

  it('fails closed with SANDBOX_UNAVAILABLE and calm user copy when QuickJS WASM is unavailable', async () => {
    const scriptRes = await executeCodeModeScript({
      js: 'return { ok: true };',
      runCodeModeImpl: null,
    });
    assert.equal(scriptRes.ok, false);
    assert.equal(scriptRes.code, 'SANDBOX_UNAVAILABLE');
    assert.equal(scriptRes.message, SANDBOX_UNAVAILABLE_MESSAGE);

    const report = await runCodeModeReport({
      prompt: 'Summarize my items',
      spaceId: 'spc_test',
      document: { entities: {} },
      recordsByEntity: {},
      runCodeModeImpl: null,
    });
    assert.equal(report.ok, false);
    assert.equal(report.code, 'SANDBOX_UNAVAILABLE');
    assert.equal(report.summary, SANDBOX_UNAVAILABLE_MESSAGE);
  });

  it('blocks all escape vectors (constructor.constructor, process.env, require, import, globalThis, prototype pollution)', async () => {
    // 1. this.constructor.constructor('return process')()
    const ctorResult = await executeCodeModeScript({
      js: `
        try {
          const p = this.constructor.constructor('return typeof process === "undefined" ? null : process')();
          return { leaked: p !== null };
        } catch (e) {
          return { leaked: false, err: String(e) };
        }
      `,
    });
    assert.equal(ctorResult.ok, true);
    assert.equal(ctorResult.output.leaked, false);

    // 2. process.env
    const processRes = await executeCodeModeScript({
      js: `
        try {
          return { env: process.env };
        } catch (e) {
          return { blocked: true, name: e && e.name };
        }
      `,
    });
    assert.equal(processRes.ok, true);
    assert.equal(processRes.output.blocked, true);

    // 3. require('fs')
    const requireRes = await executeCodeModeScript({
      js: `
        try {
          return { fs: typeof require('fs') };
        } catch (e) {
          return { blocked: true };
        }
      `,
    });
    assert.equal(requireRes.ok, true);
    assert.equal(requireRes.output.blocked, true);

    // 4. dynamic import('fs')
    await assert.rejects(
      () =>
        executeCodeModeScript({
          js: `const m = await import('fs'); return { keys: Object.keys(m) };`,
        }),
      /import|module|not supported|blocked|Error/i,
    );

    // 5. globalThis has no Node globals
    const globalRes = await executeCodeModeScript({
      js: `
        return {
          hasProcess: 'process' in globalThis,
          hasRequire: 'require' in globalThis,
          hasBuffer: 'Buffer' in globalThis,
        };
      `,
    });
    assert.equal(globalRes.ok, true);
    assert.deepEqual(globalRes.output, {
      hasProcess: false,
      hasRequire: false,
      hasBuffer: false,
    });

    // 6. Prototype pollution inside QuickJS does not affect host Object.prototype
    const protoRes = await executeCodeModeScript({
      js: `
        Object.prototype.__v41Polluted = 'yes';
        return { inside: ({}).__v41Polluted };
      `,
    });
    assert.equal(protoRes.ok, true);
    assert.equal(({}).__v41Polluted, undefined, 'Host Object.prototype must remain unpolluted');
  });

  it('terminates infinite loops deterministically within <= 2000ms timeout', async () => {
    const start = Date.now();
    await assert.rejects(
      () => executeCodeModeScript({ js: 'while (true) {}' }),
      /timeout|timed out|cpu|interrupt/i,
    );
    const elapsed = Date.now() - start;
    assert.ok(elapsed < 3500, `Expected infinite loop to terminate near 2000ms, took ${elapsed}ms`);
  });

  it('enforces <= 4 KiB serialized output payload, <= 64 MiB memory, <= 50 tool calls, and <= 5000 scanned rows', async () => {
    // > 4 KiB output rejected
    await assert.rejects(
      () =>
        executeCodeModeScript({
          js: `return { big: 'x'.repeat(5000) };`,
        }),
      /4096|maxResultBytes|result|bytes|exceed/i,
    );

    // > 64 MiB memory allocation rejected by QuickJS memoryLimitBytes
    await assert.rejects(
      () =>
        executeCodeModeScript({
          js: `const buf = new Uint8Array(70 * 1024 * 1024); return { len: buf.length };`,
        }),
      /memory|out of memory|alloc|RangeError|InternalError|Error/i,
    );

    // > 50 tool calls rejected
    const tooManyCallsReport = await runCodeModeReport({
      prompt: 'Too many tool calls',
      document: { entities: { ent_a: { label: 'A', fields: {} } } },
      recordsByEntity: { ent_a: [] },
      js: `
        for (let i = 0; i < 55; i++) {
          await tools.listEntities({});
        }
        return { totalRecords: 0, entityCount: 1, metrics: [] };
      `,
    });
    assert.equal(tooManyCallsReport.ok, false);
    assert.equal(tooManyCallsReport.code, 'SANDBOX_EXECUTION_FAILED');

    // > 5000 scanned rows capped at 5000, and summary has no internal runtime jargon
    const manyRows = Array.from({ length: 6000 }, (_, idx) => ({
      id: `rec_${idx}`,
      values: { fld_n: 1 },
    }));
    const cappedReport = await runCodeModeReport({
      prompt: 'Count rows',
      document: {
        entities: {
          ent_many: { label: 'Many', fields: { fld_n: { slug: 'n', label: 'N', type: 'number' } } },
        },
      },
      recordsByEntity: { ent_many: manyRows },
    });
    assert.equal(cappedReport.ok, true);
    assert.equal(cappedReport.status, 'completed');
    assert.equal(cappedReport.scannedRows, 5000);
    assert.equal(cappedReport.rowsCapped, true);
    assert.equal(cappedReport.metrics[0].value, 5000);
    assert.equal(cappedReport.summary.includes('quickjs-codemode'), false);
    assert.equal(cappedReport.summary.includes('vm-fallback'), false);
  });
});
