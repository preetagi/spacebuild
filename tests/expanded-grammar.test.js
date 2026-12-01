import test from 'node:test';
import assert from 'node:assert/strict';
import { LayoutParser } from '../dist/parser/parser.js';
import { VirtualLayoutCompiler } from '../dist/engine/layout-compiler.js';
import { AgentOutputValidator } from '../dist/agent/validator.js';
import { ComponentKitRegistry } from '../dist/kits/registry.js';
import { BUSINESS_APP_KIT } from '../dist/kits/business.js';

test('Parser & Compiler handle nested cards and rows', () => {
  const parser = new LayoutParser();
  const compiler = new VirtualLayoutCompiler(undefined, undefined, new ComponentKitRegistry([BUSINESS_APP_KIT]));

  const stream = "card-[ heading-'Billing Settings';1 row-[ input-'Enter email';user_email;email toggle-'Auto renew';auto_renew;true ] row-[ button-'Save Changes';save_settings;primary button-'Cancel';cancel_settings;secondary ] ]";

  const validation = AgentOutputValidator.validate(stream);
  assert.equal(validation.valid, true);

  const ast = parser.parse(stream);
  assert.equal(ast.nodes.length, 1);
  assert.equal(ast.nodes[0].type, 'card');

  const card = ast.nodes[0];
  assert.equal(card.children.length, 3); // heading, row 1, row 2

  const frame = compiler.compile(ast.nodes, { containerWidth: 500 });
  assert.equal(frame.records.length, 1);
  assert.equal(frame.records[0].type, 'card');
  assert.equal(frame.records[0].children?.length, 3);

  // Row 1 should have 2 children laid out side-by-side
  const row1 = frame.records[0].children[1];
  assert.equal(row1.type, 'row');
  assert.equal(row1.children?.length, 2);
  const [inp, tog] = row1.children;
  assert.ok(tog.bounds[0] > inp.bounds[0], 'Toggle must be horizontally positioned after input in a row');
});

test('Parser & Compiler handle metrics, progress bars, and badges', () => {
  const parser = new LayoutParser();
  const compiler = new VirtualLayoutCompiler(undefined, undefined, new ComponentKitRegistry([BUSINESS_APP_KIT]));

  const stream = "card-[ heading-'Quarterly KPI';2 badge-'Active Q4';success metric-'Total ARR';'$1,250,000';+24% progress-'Goal Attainment';82;100 divider button-'View Full Report';open_report;ghost ]";

  const validation = AgentOutputValidator.validate(stream);
  assert.equal(validation.valid, true);

  const ast = parser.parse(stream);
  const frame = compiler.compile(ast.nodes, { containerWidth: 460 });

  assert.equal(frame.records[0].type, 'card');
  assert.equal(frame.records[0].children?.length, 6);

  const metricRec = frame.records[0].children[2];
  assert.equal(metricRec.type, 'metric');
  assert.equal(metricRec.meta?.delta, '+24%');

  const progRec = frame.records[0].children[3];
  assert.equal(progRec.type, 'progress');
  assert.equal(progRec.meta?.current, 82);
});
