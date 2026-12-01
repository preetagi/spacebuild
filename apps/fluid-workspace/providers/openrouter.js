// Host-only provider adapter. Never imported by the rendering SDK.
const API = 'https://openrouter.ai/api/v1';
const caches = new WeakMap();
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
export class AgentProviderError extends Error {
  constructor(code, message, diagnostics = {}) { super(message); this.code = code; this.diagnostics = diagnostics; }
}
const fail = (code, message, diagnostics) => { throw new AgentProviderError(code, message, diagnostics); };
const safe = value => typeof value === 'string' ? value.replace(/sk-[\w-]+/g, '[redacted]').slice(0, 200) : undefined;
const timeoutSignal = (signal, ms) => signal ? AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.floor(ms)))]) : AbortSignal.timeout(Math.max(1, Math.floor(ms)));

export async function resolveProviderProfile({ model, mode = 'auto', fetchImpl = fetch, signal, timeoutMs = 4000 }) {
  if (!['auto', 'schema', 'tools', 'json'].includes(mode)) fail('capability', 'Output mode must be auto, schema, tools, or json.');
  let cache = caches.get(fetchImpl);
  if (!cache) { cache = new Map(); caches.set(fetchImpl, cache); }
  const key = `${model}:${mode}`;
  if (cache.get(key)?.expiresAt > Date.now()) return cache.get(key).profile;
  // Routers choose the actual endpoint at request time; enforce parameters there.
  if (['openrouter/free', 'openrouter/auto'].includes(model)) return { mode: mode === 'tools' ? 'tools' : mode === 'json' ? 'json' : 'schema', model, router: true, reasoning: false };
  const response = await fetchImpl(`${API}/models/${model.split('/').map(encodeURIComponent).join('/')}/endpoints`, { signal: timeoutSignal(signal, timeoutMs) });
  if (!response.ok) fail('capability', `Could not inspect model capabilities (HTTP ${response.status}). Choose an available model.`, { httpStatus: response.status });
  const body = await response.json();
  const endpoints = Array.isArray(body?.data?.endpoints) ? body.data.endpoints : [];
  const supports = kind => endpoints.some(endpoint => {
    const params = endpoint.supported_parameters || [];
    if (kind === 'schema') return params.includes('response_format') && params.includes('structured_outputs');
    if (kind === 'tools') return params.includes('tools') && params.includes('tool_choice') && endpoint.supports_tool_choice?.function !== false;
    return params.includes('response_format');
  });
  const selected = mode === 'auto' ? supports('schema') ? 'schema' : supports('tools') ? 'tools' : supports('json') ? 'json' : null : supports(mode) ? mode : null;
  if (!selected) fail('capability', `Model ${model} has no compatible ${mode === 'auto' ? 'structured-output, named-tool, or JSON-object' : mode} endpoint. Choose a compatible model or output mode.`);
  const profile = {
    model, mode: selected, router: false,
    reasoning: endpoints.some(endpoint => (endpoint.supported_parameters || []).includes('reasoning')),
    reasoningEffort: endpoints.some(endpoint => (endpoint.supported_parameters || []).includes('reasoning_effort')),
  };
  if (cache.size >= 100) cache.delete(cache.keys().next().value);
  cache.set(key, { profile, expiresAt: Date.now() + 60_000 });
  return profile;
}

export async function openRouterCall({ apiKey, model, messages, schema, schemaName, timeoutMs, signal, profile, sessionId, promptCacheKey, reasoningEffort, maxTokens, fetchImpl = fetch }) {
  const start = performance.now();
  const diagnostics = { requestedModel: model, outputMode: profile.mode, firstEventMs: null, firstTokenMs: null };
  let reader;
  let completed = false;
  try {
    const output = profile.mode === 'tools' ? {
      tools: [{ type: 'function', function: { name: schemaName, description: 'Submit a declarative interface proposal for validation. This does not execute business actions.', parameters: schema } }],
      tool_choice: { type: 'function', function: { name: schemaName } }
    } : profile.mode === 'json' ? { response_format: { type: 'json_object' } }
      : { response_format: { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } } };
    const response = await fetchImpl(`${API}/chat/completions`, {
      method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'X-Title': 'Fluid Interface Workspace' },
      body: JSON.stringify({ model, messages, ...output,
        ...(sessionId ? { session_id: sessionId } : {}),
        ...(promptCacheKey ? { prompt_cache_key: promptCacheKey } : {}),
        ...(profile.reasoning ? { reasoning: { exclude: true } } : {}),
        ...(reasoningEffort && profile.reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
        ...(Number.isSafeInteger(maxTokens) && maxTokens > 0 ? { max_tokens: maxTokens } : {}),
        provider: { require_parameters: true }, stream: true }),
      signal: timeoutSignal(signal, timeoutMs)
    });
    diagnostics.httpStatus = response.status;
    if (!response.ok) fail(response.status === 429 ? 'rate-limit' : response.status === 401 ? 'authentication' : 'provider', `OpenRouter returned HTTP ${response.status}.`, diagnostics);
    let content = '', refusal = false, reasoning = false, terminal = false, bytes = 0;
    const toolCalls = new Map();
    const consume = (payload, whole = false) => {
      diagnostics.firstEventMs ??= performance.now() - start;
      for (const [source, target] of [['id', 'generationId'], ['model', 'resolvedModel'], ['provider', 'provider']]) if (payload[source]) diagnostics[target] = safe(payload[source]);
      if (payload.usage) {
        const usage = {};
        for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens', 'cost']) if (Number.isFinite(payload.usage[key])) usage[key] = payload.usage[key];
        if (Number.isFinite(payload.usage.completion_tokens_details?.reasoning_tokens)) usage.reasoning_tokens = payload.usage.completion_tokens_details.reasoning_tokens;
        const promptDetails = payload.usage.prompt_tokens_details || {};
        const cacheReadTokens = promptDetails.cached_tokens ?? promptDetails.cache_read_tokens ?? payload.usage.cache_read_input_tokens;
        const cacheWriteTokens = promptDetails.cache_write_tokens ?? payload.usage.cache_write_tokens ?? payload.usage.cache_creation_input_tokens;
        if (Number.isFinite(cacheReadTokens)) usage.cached_prompt_tokens = cacheReadTokens;
        if (Number.isFinite(cacheWriteTokens)) usage.cache_write_prompt_tokens = cacheWriteTokens;
        if (Number.isFinite(payload.usage.cache_discount)) usage.cache_discount = payload.usage.cache_discount;
        diagnostics.usage = usage;
      }
      if (payload.error) fail('provider', 'OpenRouter reported a provider stream error.', diagnostics);
      const choice = payload.choices?.[0];
      if (choice?.finish_reason) { diagnostics.finishReason = safe(choice.finish_reason); diagnostics.nativeFinishReason = safe(choice.native_finish_reason); terminal = true; }
      const delta = whole ? choice?.message : choice?.delta;
      if (!delta) return;
      refusal ||= !!delta.refusal;
      reasoning ||= !!(delta.reasoning || delta.reasoning_details);
      const text = typeof delta.content === 'string' ? delta.content : Array.isArray(delta.content) ? delta.content.map(part => part?.text || '').join('') : '';
      if (text) { diagnostics.firstTokenMs ??= performance.now() - start; content += text; }
      for (const [position, part] of (delta.tool_calls || []).entries()) {
        const index = part.index ?? position;
        if (index !== 0) fail('tool-output', 'Expected exactly one proposal tool call.', diagnostics);
        const call = toolCalls.get(index) || { name: '', arguments: '' };
        if (part.function?.name) call.name += part.function.name;
        if (typeof part.function?.arguments === 'string') {
          diagnostics.firstTokenMs ??= performance.now() - start;
          call.arguments += part.function.arguments;
        }
        toolCalls.set(index, call);
      }
    };
    if (String(response.headers.get('content-type') || '').includes('text/event-stream')) {
      reader = response.body?.getReader();
      if (!reader) fail('interrupted', 'OpenRouter returned no response body.', diagnostics);
      const decoder = new TextDecoder();
      let buffer = '';
      const frame = value => {
        const data = value.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (!data) return;
        if (data === '[DONE]') { completed = true; return; }
        let payload;
        try { payload = JSON.parse(data); } catch { fail('stream-format', 'OpenRouter returned malformed SSE JSON.', diagnostics); }
        consume(payload);
      };
      while (!completed) {
        const item = await reader.read();
        if (item.done) break;
        bytes += item.value.byteLength;
        if (bytes > MAX_RESPONSE_BYTES) fail('response-limit', 'Provider response exceeded the 2 MiB transport limit.', diagnostics);
        buffer += decoder.decode(item.value, { stream: true });
        let match;
        while ((match = /\r?\n\r?\n/.exec(buffer))) {
          frame(buffer.slice(0, match.index));
          buffer = buffer.slice(match.index + match[0].length);
          if (completed) break;
        }
      }
      buffer += decoder.decode();
      if (!completed && buffer.trim()) frame(buffer);
      if (!completed && !terminal) fail('interrupted', 'Provider stream ended without a terminal event.', diagnostics);
    } else {
      const text = await response.text();
      if (Buffer.byteLength(text) > MAX_RESPONSE_BYTES) fail('response-limit', 'Provider response exceeded the 2 MiB limit.', diagnostics);
      let payload;
      try { payload = JSON.parse(text); } catch { fail('stream-format', 'Provider returned invalid response JSON.', diagnostics); }
      consume(payload, true);
    }
    diagnostics.reasoningObserved = reasoning;
    if (refusal || diagnostics.finishReason === 'content_filter') fail('refusal', 'The model declined this request.', diagnostics);
    if (diagnostics.finishReason === 'length') fail('output-limit', 'The model exhausted its output budget before confirming completion.', diagnostics);
    if (diagnostics.finishReason === 'error') fail('provider', 'The provider ended generation with an error.', diagnostics);
    if (profile.mode === 'tools') {
      const call = toolCalls.get(0);
      if (!call || call.name !== schemaName || !call.arguments) fail('tool-output', 'The model did not submit the requested proposal tool.', diagnostics);
      content = call.arguments;
    } else if (toolCalls.size) fail('tool-output', 'The model returned tools in schema-output mode.', diagnostics);
    if (!content.trim()) fail(reasoning ? 'reasoning-only' : 'empty', reasoning ? 'The model produced reasoning without a proposal.' : 'The model returned no proposal content.', diagnostics);
    return { content, ...diagnostics, diagnostics };
  } catch (error) {
    if (error instanceof AgentProviderError) throw error;
    const code = signal?.aborted ? 'cancelled' : error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'deadline' : 'transport';
    throw new AgentProviderError(code, code === 'cancelled' ? 'Generation cancelled.' : code === 'deadline' ? 'Provider request exceeded its deadline.' : 'Provider transport failed.', diagnostics);
  } finally {
    if (reader) { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  }
}
