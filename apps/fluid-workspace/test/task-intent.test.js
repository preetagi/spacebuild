import test from 'node:test';
import assert from 'node:assert/strict';
import { isTaskAppRequest, taskAppFailureMessage } from '../public/task-intent.js';

test('routes app-building and repeat-tracking language to the V2 surface generator', () => {
  for (const prompt of [
    'I have knee pain need app to monitor it.',
    'I have knee pain. I need an app to monitor it.',
    'I have knee pain, need an app to monitor it. Make sure it is done.',
    'I have knee pain and want to monitor it over time.',
    'Help me keep track of how my knee pain changes week to week.',
    'Track my daily blood pressure.',
    'Create a simple app to track workshop inventory.',
    'Make a dashboard to review orders.',
    'Create a booking system for my studio.',
    'Build a calculator for team budgets.',
    'Design a customer portal.',
    'I need a way to organize volunteer shifts.',
    'Create something to plan a trip.'
  ]) assert.equal(isTaskAppRequest(prompt), true, prompt);
});

test('keeps ordinary commitments and one-off calendar requests on the commitments path', () => {
  for (const prompt of [
    'Make sure the appointment is done by Friday.',
    'Remind me to call the clinic tomorrow.',
    'Monitor the calendar for changes and tell me what changed.',
    'Please monitor my calendar and tell me about changes.',
    'Help me track my open tasks for the day.',
    'What should I do about knee pain?'
  ]) assert.equal(isTaskAppRequest(prompt), false, prompt);
});

test('turns unsupported, clarification, and generic build failures into useful status copy', () => {
  assert.equal(taskAppFailureMessage({ failureKind: 'needs-input', issues: ['Which account should I use?'] }), 'I need one more detail before I can build this: Which account should I use?');
  assert.equal(taskAppFailureMessage({ failureKind: 'unsupported', issues: ['Connect a supported data source first.'] }), 'I can’t build that app with the current tools: Connect a supported data source first.');
  assert.match(taskAppFailureMessage({ failureKind: 'validation', issues: ['Invalid schema at /resources/0'] }), /Try describing the outcome, information, and actions/);
});
