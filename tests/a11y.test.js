import test from 'node:test';
import assert from 'node:assert/strict';
import { LayoutParser } from '../dist/parser/parser.js';
import { VirtualLayoutCompiler } from '../dist/engine/layout-compiler.js';
import { AccessibilityMirror } from '../dist/a11y/semantic-tree.js';
import { ComponentKitRegistry } from '../dist/kits/registry.js';
import { GENERAL_APP_KIT } from '../dist/kits/general.js';

test('AccessibilityMirror creates semantic tree with roles', () => {
  const parser = new LayoutParser();
  const kits = new ComponentKitRegistry([GENERAL_APP_KIT]);
  const compiler = new VirtualLayoutCompiler(undefined, undefined, kits);
  const mirror = new AccessibilityMirror(undefined, kits);

  const stream = "box-'Important notification' resource-'avatar';'Sarah Connor';usr_505 button-'Dismiss';dismiss_alert";
  const ast = parser.parse(stream);
  const frame = compiler.compile(ast.nodes, { containerWidth: 420 });
  const tree = mirror.buildTree(frame);

  assert.equal(tree.nodeCount, 4); // root + 3 children
  assert.equal(tree.root.role, 'region');
  assert.equal(tree.root.children?.length, 3);

  const [c1, c2, c3] = tree.root.children;
  assert.equal(c1.role, 'text');
  assert.equal(c1.label, 'Important notification');

  assert.equal(c2.role, 'image');
  assert.ok(c2.label.includes('Sarah Connor'));

  assert.equal(c3.role, 'button');
  assert.equal(c3.label, 'Dismiss');
  assert.equal(c3.action, 'dismiss_alert');

  // Serialization for screen reader
  const srText = mirror.serializeForScreenReader(tree);
  assert.ok(srText.includes('[Text: Important notification]'));
  assert.ok(srText.includes('[Button: Dismiss, Action: dismiss_alert]'));
});
