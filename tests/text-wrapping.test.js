import test from 'node:test';
import assert from 'node:assert/strict';
import { LayoutParser } from '../dist/parser/parser.js';
import { VirtualLayoutCompiler } from '../dist/engine/layout-compiler.js';
import { ComponentKitRegistry } from '../dist/kits/registry.js';
import { GENERAL_APP_KIT } from '../dist/kits/general.js';

test('Compiler correctly wraps long unbroken strings without spaces', () => {
  const parser = new LayoutParser();
  const compiler = new VirtualLayoutCompiler();

  // Long unbroken string with no spaces
  const stream = "heading-'Confirm Bank Tra. vegvegveuivieunviunvienrfvinveuevneiu';1";
  const ast = parser.parse(stream);
  const frame = compiler.compile(ast.nodes, { containerWidth: 320 });

  assert.equal(frame.records.length, 1);
  const heading = frame.records[0];
  assert.equal(heading.type, 'heading');

  // Must have broken into multiple lines
  const lines = heading.meta?.lines;
  assert.ok(Array.isArray(lines));
  assert.ok(lines.length >= 2, `Expected at least 2 lines, got ${lines.length}`);

  // Heading height must expand dynamically
  assert.ok(heading.bounds[3] >= 50, `Expected height >= 50px, got ${heading.bounds[3]}px`);
  assert.ok(frame.totalHeight >= 50);
});

test('Card dynamically expands height when children wrap into multiple lines', () => {
  const parser = new LayoutParser();
  const compiler = new VirtualLayoutCompiler();

  const shortStream = "card-[ heading-'Title';1 box-'Short text' ]";
  const shortFrame = compiler.compile(parser.parse(shortStream).nodes, { containerWidth: 400 });

  const longStream = "card-[ heading-'Confirm Bank Transfer with a very long title that wraps multiple lines';1 box-'Send $400.00 to Alex Vance at Chase Bank with extra details that also wrap' ]";
  const longFrame = compiler.compile(parser.parse(longStream).nodes, { containerWidth: 400 });

  // Long card must be taller than short card
  assert.ok(
    longFrame.totalHeight > shortFrame.totalHeight,
    `Long card (${longFrame.totalHeight}px) should be taller than short card (${shortFrame.totalHeight}px)`
  );
});

test('Row distributes width intelligently between fixed and flexible elements', () => {
  const parser = new LayoutParser();
  const compiler = new VirtualLayoutCompiler(undefined, undefined, new ComponentKitRegistry([GENERAL_APP_KIT]));

  const stream = "row-[ resource-'avatar';'Alex Vance';usr_9821 box-'Send $400.00 to Alex Vance' ]";
  const frame = compiler.compile(parser.parse(stream).nodes, { containerWidth: 480 });

  assert.equal(frame.records[0].type, 'row');
  const [avatar, box] = frame.records[0].children;

  // Avatar should take its intrinsic width (~130px), leaving remaining ~330px to box
  assert.ok(avatar.bounds[2] <= 150, `Avatar should be compact (<= 150px), got ${avatar.bounds[2]}px`);
  assert.ok(box.bounds[2] >= 280, `Box should take remaining flex width (>= 280px), got ${box.bounds[2]}px`);
});
