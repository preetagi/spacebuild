import { readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VirtualLayoutCompiler } from '../dist/engine/layout-compiler.js';
import { LayoutParser } from '../dist/parser/parser.js';
import { VirtualCanvasDriver } from '../dist/renderer/canvas-driver.js';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const parser = new LayoutParser();
const compiler = new VirtualLayoutCompiler();
const source = "card-[ heading-'Revenue Overview';2 row-[ metric-'Monthly Recurring Revenue';'$42,500';+14.2% metric-'Active Accounts';1280;+8.1% ] progress-'Annual Target';85;100 table-'Recent Accounts';viewModel.accounts;'Name,Status' ]";
const ast = parser.parse(source).nodes;
const driver = new VirtualCanvasDriver();
const noOp = () => {};
const ctx = {
  fillRect: noOp, beginPath: noOp, roundRect: noOp, closePath: noOp, moveTo: noOp,
  lineTo: noOp, quadraticCurveTo: noOp, fill: noOp, stroke: noOp, save: noOp,
  restore: noOp, setTransform: noOp, fillText: noOp,
  measureText: (value) => ({ width: String(value).length * 7 })
};
const frame = compiler.compile(ast, { containerWidth: 400 });
driver.setFrame(frame);

function sample(name, operation, rounds = 100, batchSize = 100) {
  for (let i = 0; i < 300; i++) operation();
  const perOperationMicros = [];
  for (let round = 0; round < rounds; round++) {
    const start = performance.now();
    for (let i = 0; i < batchSize; i++) operation();
    perOperationMicros.push(((performance.now() - start) * 1000) / batchSize);
  }
  perOperationMicros.sort((a, b) => a - b);
  const percentile = (p) => perOperationMicros[Math.min(perOperationMicros.length - 1, Math.floor(perOperationMicros.length * p))];
  console.log(`${name.padEnd(18)} p50 ${percentile(0.50).toFixed(2)} µs  p95 ${percentile(0.95).toFixed(2)} µs`);
}

console.log('--- Runtime batch timings (Node; no browser/GPU or worker startup) ---');
sample('parse', () => parser.parse(source));
sample('layout compile', () => compiler.compile(ast, { containerWidth: 400 }));
sample('canvas render', () => driver.render(ctx, frame));

console.log('--- Emitted entry module sizes (not bundled dependency sizes) ---');
for (const entry of ['index.js', 'kits/general.js', 'kits/business.js']) {
  const path = resolve(root, 'dist', entry);
  const contents = readFileSync(path);
  console.log(`${entry.padEnd(22)} ${statSync(path).size.toLocaleString()} B raw  ${gzipSync(contents).byteLength.toLocaleString()} B gzip`);
}
