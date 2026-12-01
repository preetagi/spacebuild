import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockProposal, proposeFlow } from '../agent.js';

test('proposal provider deadline defaults to three minutes and honors bounded configuration', async (t) => {
  const previous = process.env.FLUID_AGENT_DEADLINE_MS;
  let elapsed = 0;
  let timeouts = [];
  t.mock.method(performance, 'now', () => elapsed);
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    timeouts.push(ms);
    return new AbortController().signal;
  });
  try {
    for (const [configured, expected] of [[undefined, 180_000], ['', 180_000], ['invalid', 180_000], ['999', 180_000], ['Infinity', 180_000], ['45000', 45_000], ['1000', 1_000], ['300000', 180_000]]) {
      if (configured === undefined) delete process.env.FLUID_AGENT_DEADLINE_MS;
      else process.env.FLUID_AGENT_DEADLINE_MS = configured;
      elapsed = 0;
      timeouts = [];
      const preflightMs = expected === 1_000 ? 0 : 750;
      const result = await proposeFlow({
        generationFormat: 'surface', prompt: 'Test', apiKey: 'synthetic-test-only', model: 'test/deadline',
        fetchImpl: async (url) => {
          if (url.endsWith('/endpoints')) {
            elapsed += preflightMs;
            return Response.json({ data: { endpoints: [{ supported_parameters: ['response_format', 'structured_outputs'] }] } });
          }
          return new Response('', { status: 502 });
        }
      });
      assert.equal(result.failureKind, 'provider');
      assert.equal(result.timings.deadlineMs, expected, `configuration: ${configured}`);
      assert.deepEqual(timeouts, [Math.min(4000, expected), expected - preflightMs], `configuration: ${configured}`);
    }
  } finally {
    if (previous === undefined) delete process.env.FLUID_AGENT_DEADLINE_MS;
    else process.env.FLUID_AGENT_DEADLINE_MS = previous;
  }
});

test('OpenRouter SSE is assembled across chunk boundaries and reports first-token latency', async () => {
  const seed = createMockProposal('Build a task tracker');
  const revision = seed.document.revisions[0];
  const output = {
    name: seed.name,
    summary: seed.summary,
    screens: Object.values(revision.screens),
    routes: revision.routes,
    entities: seed.entities.map((entity) => ({
      ...entity,
      fields: entity.fields.map((field) => ({ ...field, required: !!field.required, options: field.options ?? null }))
    })),
    actionBindings: seed.actionBindings
  };
  const content = JSON.stringify(output);
  const frames = [
    `data: ${JSON.stringify({ choices: [{ delta: { role: 'assistant' } }] })}\r\n\r\n`,
    ...[content.slice(0, 37), content.slice(37, 211), content.slice(211)].map((part) => `data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\r\n\r\n`),
    'data: [DONE]\r\n\r\n'
  ].join('');
  const bytes = new TextEncoder().encode(frames);
  const stream = new ReadableStream({
    start(controller) {
      for (let index = 0; index < bytes.length; index += 19) controller.enqueue(bytes.slice(index, index + 19));
      controller.close();
    }
  });

  const result = await proposeFlow({
    generationFormat: 'surface', prompt: 'Build a task tracker',
    apiKey: 'sk-test-token-with-enough-length',
    model: 'test/stream-model',
    fetchImpl: async (_url, init) => {
      if (_url.endsWith('/endpoints')) return Response.json({ data: { endpoints: [{ supported_parameters: ['response_format', 'structured_outputs'] }] } });
      const request = JSON.parse(init.body);
      assert.equal(request.stream, true);
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    }
  });

  assert.equal(result.valid, true, result.issues?.join(' '));
  assert.equal(result.proposal.name, seed.name);
  assert.equal(result.timings.streaming, true);
  assert.equal(Number.isFinite(result.timings.attempts[0].firstTokenMs), true);
  assert.ok(result.timings.attempts[0].firstTokenMs >= 0);
});

test('invalid grammar retains a screen location when a corrective provider request fails', async () => {
  const seed = createMockProposal('Test');
  const invalid = { name: seed.name, summary: seed.summary, screens: [{ id: 'broken', title: 'Broken', intent: "card-[ heading-'Broken';1" }], routes: [], entities: [], actionBindings: [] };
  let attempts = 0;
  const result = await proposeFlow({ generationFormat: 'surface', prompt: 'Test', apiKey: 'synthetic-test-only', model: 'test/errors', fetchImpl: async (url, init) => {
    if (url.endsWith('/endpoints')) return Response.json({ data: { endpoints: [{ supported_parameters: ['response_format', 'structured_outputs'] }] } });
    if (++attempts === 1) return Response.json({ choices: [{ message: { content: JSON.stringify(invalid) }, finish_reason: 'stop' }] });
    assert.match(JSON.parse(init.body).messages.at(-1).content, /Unclosed container/);
    return new Response('', { status: 502 });
  } });
  assert.equal(result.valid, false);
  assert.match(result.issues.join(' '), /Unclosed container/);
  assert.equal(result.timings.attempts[0].issueDetails[0].path, '/screens/0/intent');
  assert.equal(result.timings.attempts[1].httpStatus, 502);
});

test('aborting generation propagates to provider fetch with a cancellation outcome', async () => {
  const controller = new AbortController();
  const promise = proposeFlow({ generationFormat: 'surface', prompt: 'Test', apiKey: 'synthetic-test-only', model: 'test/cancel', signal: controller.signal, fetchImpl: async (url, init) => {
    if (url.endsWith('/endpoints')) return Response.json({ data: { endpoints: [{ supported_parameters: ['response_format', 'structured_outputs'] }] } });
    controller.abort();
    init.signal.throwIfAborted();
  } });
  const result = await promise;
  assert.equal(result.failureKind, 'cancelled');
  assert.equal(result.timings.attempts[0].outcome, 'cancelled');
});
