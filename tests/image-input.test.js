import test from 'node:test';
import assert from 'node:assert/strict';
import { LayoutParser } from '../dist/parser/parser.js';
import { AgentOutputValidator } from '../dist/agent/validator.js';
import { grammarPrompt, grammarJsonSchema } from '../dist/agent/schema.js';
import { imageFileToDataUrl, isValidImageDataUrl, MAX_IMAGE_INPUT_BYTES } from '../dist/interface/dom-bridge.js';

test('image input is available through the canonical grammar and stays an ordinary input node', () => {
  const intent = "input-'Choose food photo';food_photo;image";
  const result = AgentOutputValidator.validate(intent);
  assert.equal(result.valid, true, result.errors.join('; '));
  assert.deepEqual(new LayoutParser().parse(intent).nodes[0], {
    id: 'node_1', type: 'input', placeholder: 'Choose food photo', fieldKey: 'food_photo', inputType: 'image'
  });
  assert.match(grammarPrompt(), /type\?=text\|number\|email\|password\|date\|image/);
  assert.deepEqual(grammarJsonSchema()['x-component-grammar'].find((item) => item.name === 'input').argumentEnums[2], ['text', 'number', 'email', 'password', 'date', 'image']);
  assert.equal(AgentOutputValidator.validate("input-'Choose photo';photo;svg").valid, false);
});

test('image input converts supported small raster files to bounded data URLs', async () => {
  const file = new File([Uint8Array.of(1, 2, 3, 4)], 'meal.png', { type: 'image/png' });
  const dataUrl = await imageFileToDataUrl(file);
  assert.equal(dataUrl, 'data:image/png;base64,AQIDBA==');
  assert.equal(isValidImageDataUrl(dataUrl), true);
  assert.equal(isValidImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isValidImageDataUrl('data:image/jpeg;base64,AA=A'), false);
  assert.equal(isValidImageDataUrl('data:image/webp;base64,'), false);
  await assert.rejects(imageFileToDataUrl(new File(['<svg/>'], 'meal.svg', { type: 'image/svg+xml' })), /JPEG, PNG, or WebP/);
  await assert.rejects(imageFileToDataUrl({ type: 'image/jpeg', size: MAX_IMAGE_INPUT_BYTES + 1, arrayBuffer: async () => new ArrayBuffer(0) }), /3 MiB/);
});
