import test from 'node:test';
import assert from 'node:assert/strict';
import { verifySecondaryInstruction } from '../resources/instruction-handover.js';

test('verified follow-up stays on the current app and carries its goal forward', () => {
  const result = verifySecondaryInstruction({ prompt: 'Add an invite people button and task chat', currentName: 'Trip Planner', currentSummary: 'Plan a Kyoto weekend.' });
  assert.equal(result.disposition, 'update');
  assert.match(result.acknowledgment, /updating Trip Planner/);
  assert.equal(result.preservedGoal, 'Trip Planner: Plan a Kyoto weekend.');
  assert.match(result.policy, /Preserve the current app goal/);
  assert.equal(result.instruction, 'Add an invite people button and task chat');
});

test('separate-app requests hand off without changing the active app', () => {
  const result = verifySecondaryInstruction({ prompt: 'Try a different app: make a meal planner', currentName: 'Trip Planner' });
  assert.equal(result.disposition, 'handoff');
  assert.match(result.reason, /separate app or task/);
  assert.match(result.acknowledgment, /keep this app as-is/);
});

test('vague or invalid follow-ups halt with an actionable clarification', () => {
  const vague = verifySecondaryInstruction({ prompt: 'make it better', currentName: 'Trip Planner' });
  assert.equal(vague.disposition, 'halt');
  assert.match(vague.reason, /name the screen, field, behavior, or style/);
  assert.equal(verifySecondaryInstruction({ prompt: '  ' }).disposition, 'halt');
  assert.equal(verifySecondaryInstruction({ prompt: 'x'.repeat(4001) }).disposition, 'halt');
});
