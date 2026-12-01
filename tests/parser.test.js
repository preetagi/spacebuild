import test from 'node:test';
import assert from 'node:assert/strict';
import { LayoutParser } from '../dist/parser/parser.js';
import { StreamLexer } from '../dist/parser/stream-lexer.js';

test('LayoutParser parses standard components', () => {
  const parser = new LayoutParser();
  const input = "box-'Hello world' button-'Click Me';do_something resource-'avatar';'Jane Doe';usr_123";
  const ast = parser.parse(input);

  assert.equal(ast.nodes.length, 3);
  assert.equal(ast.nodes[0].type, 'box');
  assert.equal(ast.nodes[0].content, 'Hello world');

  assert.equal(ast.nodes[1].type, 'button');
  assert.equal(ast.nodes[1].label, 'Click Me');
  assert.equal(ast.nodes[1].actionCallback, 'do_something');

  assert.equal(ast.nodes[2].type, 'resource');
  assert.equal(ast.nodes[2].resourceType, 'avatar');
  assert.equal(ast.nodes[2].label, 'Jane Doe');
  assert.equal(ast.nodes[2].sourceUrlOrId, 'usr_123');
});

test('semantic sections retain their roles and remain stacked in source order', () => {
  const ast = new LayoutParser().parse("primary-[ heading-'Create';1 input-'Name';name;text ] supporting-[ heading-'Context';2 box-'Helpful detail' ] secondary-[ button-'History';history;secondary ]");
  assert.deepEqual(ast.nodes.map(node => [node.type, node.semanticRole]), [['card', 'primary'], ['card', 'supporting'], ['card', 'secondary']]);
});

test('LayoutParser parses Prompt Example 1: Bank transfer confirmation', () => {
  const parser = new LayoutParser();
  const input = "box-'Confirm Transfer' resource-'avatar';'Alex Vance';usr_9821 box-'Are you sure you want to send $400.00?' button-'Approve Transfer';confirm_tx button-'Cancel';abort_tx";
  const ast = parser.parse(input);

  assert.equal(ast.nodes.length, 5);
  assert.equal(ast.nodes[0].type, 'box');
  assert.equal(ast.nodes[0].content, 'Confirm Transfer');

  assert.equal(ast.nodes[1].type, 'resource');
  assert.equal(ast.nodes[1].resourceType, 'avatar');
  assert.equal(ast.nodes[1].label, 'Alex Vance');
  assert.equal(ast.nodes[1].sourceUrlOrId, 'usr_9821');

  assert.equal(ast.nodes[2].type, 'box');
  assert.equal(ast.nodes[2].content, 'Are you sure you want to send $400.00?');

  assert.equal(ast.nodes[3].type, 'button');
  assert.equal(ast.nodes[3].label, 'Approve Transfer');
  assert.equal(ast.nodes[3].actionCallback, 'confirm_tx');

  assert.equal(ast.nodes[4].type, 'button');
  assert.equal(ast.nodes[4].label, 'Cancel');
  assert.equal(ast.nodes[4].actionCallback, 'abort_tx');
});

test('LayoutParser parses Prompt Example 2: Food delivery receipt', () => {
  const parser = new LayoutParser();
  const input = "box-'Order Delivered' resource-'icon';'Success Checkmark';icon_check box-'Total: $24.50 from Pizza Hut' resource-'receipt_pdf';'Download Invoice';file_0821 button-'Contact Support';open_chat";
  const ast = parser.parse(input);

  assert.equal(ast.nodes.length, 5);
  assert.equal(ast.nodes[0].type, 'box');
  assert.equal(ast.nodes[0].content, 'Order Delivered');

  assert.equal(ast.nodes[1].type, 'resource');
  assert.equal(ast.nodes[1].resourceType, 'icon');
  assert.equal(ast.nodes[1].label, 'Success Checkmark');
  assert.equal(ast.nodes[1].sourceUrlOrId, 'icon_check');

  assert.equal(ast.nodes[2].type, 'box');
  assert.equal(ast.nodes[2].content, 'Total: $24.50 from Pizza Hut');

  assert.equal(ast.nodes[3].type, 'resource');
  assert.equal(ast.nodes[3].resourceType, 'receipt_pdf');
  assert.equal(ast.nodes[3].label, 'Download Invoice');
  assert.equal(ast.nodes[3].sourceUrlOrId, 'file_0821');

  assert.equal(ast.nodes[4].type, 'button');
  assert.equal(ast.nodes[4].label, 'Contact Support');
  assert.equal(ast.nodes[4].actionCallback, 'open_chat');
});

test('Streaming Lexer handles progressive chunk feeds', () => {
  const lexer = new StreamLexer();
  const chunk1 = "box-'First";
  const chunk2 = " item' but";
  const chunk3 = "ton-'Submit';send_form";

  const t1 = lexer.push(chunk1);
  assert.equal(t1.length, 0); // incomplete

  const t2 = lexer.push(chunk2);
  assert.equal(t2.length, 1);
  assert.equal(t2[0].parts[0], 'First item');

  const t3 = lexer.push(chunk3);
  const tFinal = lexer.flush();
  const remaining = [...t3, ...tFinal];
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].parts[0], 'Submit');
  assert.equal(remaining[0].parts[1], 'send_form');
});
