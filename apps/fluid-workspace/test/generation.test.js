import test from 'node:test';
import assert from 'node:assert/strict';
import { GenerationOperation } from '../public/generation.js';
test('cancelled generation cannot activate and activation cannot be partially cancelled', () => {
  const cancelled = new GenerationOperation('request-a', 'revision-a');
  assert.equal(cancelled.advance('generating'), true);
  assert.equal(cancelled.cancel(), true);
  assert.equal(cancelled.signal.aborted, true);
  assert.equal(cancelled.advance('validating'), false);
  assert.equal(cancelled.advance('activating'), false);
  const committed = new GenerationOperation('request-b', 'revision-b');
  for (const phase of ['generating', 'validating', 'activating']) assert.equal(committed.advance(phase), true);
  assert.equal(committed.cancel(), false);
  assert.equal(committed.signal.aborted, false);
  assert.equal(committed.advance('ready'), true);
  assert.equal(committed.advance('generating'), false);
});
