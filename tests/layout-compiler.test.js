import test from 'node:test';
import assert from 'node:assert/strict';
import { LayoutParser } from '../dist/parser/parser.js';
import { VirtualLayoutCompiler } from '../dist/engine/layout-compiler.js';

test('VirtualLayoutCompiler compiles components into exact bounding arrays', () => {
  const parser = new LayoutParser();
  const compiler = new VirtualLayoutCompiler();

  const stream = "box-'Welcome to Virtual Layout' button-'Get Started';start_now";
  const ast = parser.parse(stream);
  const frame = compiler.compile(ast.nodes, { containerWidth: 400 });

  assert.equal(frame.records.length, 2);
  assert.equal(frame.containerWidth, 400);

  // Check bounds format: [x, y, width, height]
  const [b1X, b1Y, b1W, b1H] = frame.records[0].bounds;
  assert.equal(typeof b1X, 'number');
  assert.equal(typeof b1Y, 'number');
  assert.ok(b1W > 0, 'Width must be positive');
  assert.ok(b1H > 0, 'Height must be positive');

  const [b2X, b2Y, b2W, b2H] = frame.records[1].bounds;
  assert.ok(b2Y >= b1Y + b1H, 'Second element must flow vertically below first');
  assert.ok(frame.compileTimeMicros >= 0);
});
