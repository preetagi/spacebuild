import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveProviderProfile, openRouterCall } from '../providers/openrouter.js';
const metadata = parameters => Response.json({ data: { endpoints: [{ supported_parameters: parameters }] } });
const stream = frames => new Response(frames.map(x => `data: ${typeof x === 'string' ? x : JSON.stringify(x)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
const args = { apiKey: 'synthetic-test-only', model: 'test/model', messages: [], schema: { type: 'object' }, schemaName: 'submit_proposal', timeoutMs: 1000 };
test('capability negotiation rejects unsupported schema and selects tools without a completion call', async () => {
  const fetchImpl = async url => { assert.match(url, /endpoints$/); return metadata(['tools', 'tool_choice']); };
  assert.equal((await resolveProviderProfile({ model: args.model, fetchImpl })).mode, 'tools');
  await assert.rejects(resolveProviderProfile({ model: args.model, mode: 'schema', fetchImpl }), error => error.code === 'capability');
  await assert.rejects(resolveProviderProfile({ model: 'test/unsupported', fetchImpl: async () => metadata([]) }), error => error.code === 'capability');
});

test('auto capability negotiation falls back to JSON-object mode when the endpoint has no schema or forced tools', async () => {
  const fetchImpl = async url => { assert.match(url, /endpoints$/); return metadata(['response_format', 'tools']); };
  assert.equal((await resolveProviderProfile({ model: 'test/json-only', fetchImpl })).mode, 'json');
  assert.equal((await resolveProviderProfile({ model: 'test/json-only-explicit', mode: 'json', fetchImpl })).mode, 'json');
  await assert.rejects(resolveProviderProfile({ model: 'test/json-only-schema', mode: 'schema', fetchImpl }), error => error.code === 'capability');
});

test('capability profile records whether reasoning can be excluded from provider responses', async () => {
  const fetchImpl = async () => metadata(['response_format', 'reasoning']);
  assert.equal((await resolveProviderProfile({ model: 'test/reasoning-json', fetchImpl })).reasoning, true);
  assert.equal((await resolveProviderProfile({ model: 'test/no-reasoning', fetchImpl: async () => metadata(['response_format']) })).reasoning, false);
});

test('capability profile only enables reasoning effort when advertised by a provider', async () => {
  assert.equal((await resolveProviderProfile({ model: 'test/reasoning-effort', fetchImpl: async () => metadata(['response_format','reasoning','reasoning_effort']) })).reasoningEffort, true);
  assert.equal((await resolveProviderProfile({ model: 'test/reasoning-no-effort', fetchImpl: async () => metadata(['response_format','reasoning']) })).reasoningEffort, false);
});
test('schema routing requires parameters and preserves resolved identity and usage', async () => {
  const result = await openRouterCall({ ...args, profile: { mode: 'schema' }, fetchImpl: async (_url, init) => {
    const request = JSON.parse(init.body);
    assert.equal(request.provider.require_parameters, true);
    assert.equal(request.response_format.json_schema.strict, true);
    assert.equal(request.max_tokens, undefined);
    return stream([{ id: 'gen-test', model: 'resolved/model', provider: 'test-provider', choices: [{ delta: { content: '{}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2 } }, '[DONE]']);
  } });
  assert.equal(result.content, '{}');
  assert.equal(result.diagnostics.resolvedModel, 'resolved/model');
  assert.equal(result.diagnostics.usage.completion_tokens, 2);
});

test('OpenRouter app-builder calls carry stable cache and per-build session keys and report cache usage', async () => {
  const result = await openRouterCall({ ...args, sessionId: 'build_trace_1', promptCacheKey: 'space-mango-app-builder-v1-prefix', profile: { mode: 'schema' }, fetchImpl: async (_url, init) => {
    const request = JSON.parse(init.body);
    assert.equal(request.session_id, 'build_trace_1');
    assert.equal(request.prompt_cache_key, 'space-mango-app-builder-v1-prefix');
    return stream([
      { model: 'test/model', provider: 'test-provider', choices: [{ delta: { content: '{}' } }] },
      { usage: { prompt_tokens: 100, completion_tokens: 2, total_tokens: 102, prompt_tokens_details: { cached_tokens: 64, cache_write_tokens: 0 }, cache_discount: 0.01 }, choices: [{ delta: {}, finish_reason: 'stop' }] },
      '[DONE]',
    ]);
  } });
  assert.equal(result.diagnostics.usage.cached_prompt_tokens, 64);
  assert.equal(result.diagnostics.usage.cache_write_prompt_tokens, 0);
  assert.equal(result.diagnostics.usage.cache_discount, 0.01);
});

test('JSON-object routing constrains the format and excludes reasoning when supported', async () => {
  const result = await openRouterCall({ ...args, profile: { mode: 'json', reasoning: true }, fetchImpl: async (_url, init) => {
    const request = JSON.parse(init.body);
    assert.deepEqual(request.response_format, { type: 'json_object' });
    assert.deepEqual(request.reasoning, { exclude: true });
    assert.equal(request.provider.require_parameters, true);
    assert.equal(request.tools, undefined);
    return stream([{ choices: [{ delta: { content: '{"ok":true}' }, finish_reason: 'stop' }] }, '[DONE]']);
  } });
  assert.equal(result.content, '{"ok":true}');
  assert.equal(result.outputMode, 'json');
});
test('named tool arguments assemble in chunks; unexpected or multiple tools are rejected', async () => {
  const invoke = frames => openRouterCall({ ...args, profile: { mode: 'tools' }, fetchImpl: async (_url, init) => {
    const request = JSON.parse(init.body);
    assert.equal(request.tool_choice.function.name, args.schemaName);
    assert.equal(request.response_format, undefined);
    return stream(frames);
  } });
  const result = await invoke([
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'submit_proposal', arguments: '{"ok"' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ':true}' } }] }, finish_reason: 'tool_calls' }] }, '[DONE]'
  ]);
  assert.deepEqual(JSON.parse(result.content), { ok: true });
  await assert.rejects(invoke([{ choices: [{ delta: { tool_calls: [{ index: 1, function: { name: 'other', arguments: '{}' } }] } }] }, '[DONE]']), e => e.code === 'tool-output');
});
test('terminal failures distinguish refusal, reasoning limit, interruption and HTTP errors', async () => {
  for (const [response, code] of [
    [stream([{ choices: [{ delta: { refusal: 'cannot' }, finish_reason: 'stop' }] }, '[DONE]']), 'refusal'],
    [stream([{ choices: [{ delta: { reasoning: 'not retained' }, finish_reason: 'length' }], usage: { completion_tokens_details: { reasoning_tokens: 100 } } }, '[DONE]']), 'output-limit'],
    [stream([{ choices: [{ delta: { content: '{' } }] }]), 'interrupted'],
    [new Response('', { status: 429 }), 'rate-limit'],
    [new Response('', { status: 502 }), 'provider']
  ]) await assert.rejects(openRouterCall({ ...args, profile: { mode: 'schema' }, fetchImpl: async () => response }), e => e.code === code && !JSON.stringify(e.diagnostics).includes('not retained'));
});
