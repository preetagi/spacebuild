/**
 * Space Mango V4.1 — Centralized OpenRouter LLM Runtime, Multi-Model Fallback Chain,
 * Per-Attempt Timeouts, DeepSeek Residency Pinning, & Prompt Prefix Stability.
 *
 * Agentic OS principle: ZERO hardcoded app categories or domain templates.
 * All model chains, timeouts, provider routing, and fallback retries live here.
 */

import { ThinkingLevel } from '@google/genai';
import {
  callGeminiTextIfConfigured,
  DEFAULT_GEMINI_MODEL,
  resolveOpenAiCompatKey,
  resolveOpenAiCompatUrl,
  resolvePrimaryLlmProvider,
} from '../nebula-core/contracts.js';

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
export const DEFAULT_V3_MODEL = 'baidu/ernie-5.5-flash-preview:free';

export const DEFAULT_NEBULA_MODEL_CHAIN = Object.freeze([
  DEFAULT_V3_MODEL,
  'nvidia/nemotron-3.5-super-vl:free',
  'deepseek/deepseek-chat-v3-0324',
  'qwen/qwen-2.5-72b-instruct',
]);

export const DEFAULT_BUILDER_MODEL_CHAIN = Object.freeze([
  DEFAULT_V3_MODEL,
  'nvidia/nemotron-3.5-super-vl:free',
  'deepseek/deepseek-chat-v3-0324',
  'qwen/qwen-2.5-coder-32b-instruct',
]);

export const DEFAULT_NEBULA_TIMEOUT_MS = 30_000;
export const DEFAULT_BUILDER_TIMEOUT_MS = 60_000;
export const RETRYABLE_HTTP_STATUSES = new Set([402, 404, 408, 429, 500, 502, 503, 504]);

export const CALM_ALL_MODELS_FAILED_MESSAGE =
  'Nebula is taking a short breather right now — your Spaces and Cards work normally meanwhile. Please try again in a moment.';

/**
 * Dual-mode Nebula voice contract (PI2-S3-03):
 * - jolly: warm, upbeat, lightly witty human companion energy (1-3 sentences) on wins/completions/check-ins.
 * - calm: crisp, direct, reassuring, zero forced cheerfulness or jokes on errors/approvals/urgent fixes.
 */
export const NEBULA_VOICE_POLICY = Object.freeze({
  version: '1.0.0',
  modes: Object.freeze({
    jolly: Object.freeze({
      id: 'jolly',
      label: 'Jolly & Celebratory',
      when: Object.freeze(['wins', 'completions', 'check-ins', 'milestones', 'space-created']),
      tone: 'warm, upbeat, lightly witty human companion energy',
      minSentences: 1,
      maxSentences: 3,
      allowLightWit: true,
      allowCelebrationEmoji: true,
      forbidJokesAndSlang: false,
    }),
    calm: Object.freeze({
      id: 'calm',
      label: 'Crisp & Calm',
      when: Object.freeze(['errors', 'approvals', 'urgent-fixes', '403', '409', '429', 'destructive-prompts']),
      tone: 'direct, reassuring, zero forced cheerfulness',
      minSentences: 1,
      maxSentences: 2,
      allowLightWit: false,
      allowCelebrationEmoji: false,
      forbidJokesAndSlang: true,
    }),
  }),
  guardrails: Object.freeze({
    zeroDeveloperJargon: true,
    noJokesOrEmojisOnErrorsOrApprovals: true,
    protectedStatuses: Object.freeze([403, 409, 429]),
  }),
  userVocabulary: Object.freeze([
    'Space',
    'Card',
    'Nebula',
    'Chat',
    'Open/Hide',
    'Share',
    'View together',
  ]),
  bannedJargon: Object.freeze([
    'schema',
    'JSON',
    'entity',
    'entities',
    'CRUD',
    'Postgres',
    'PostgreSQL',
    'RLS',
    'ontology',
    'SQL',
    'AppSpec',
    'OpenUI',
    'Code Mode',
    'Sub-Agent',
    'Tiptap',
    'Smart Stage',
    'Holo-Table',
    'Gear 1',
    'Gear 2',
    'Whisper',
    'Production Node',
    'AI Action Node',
    'Operator View',
    '$0 AI cost',
    'Python Notebook',
    'Graphiti',
    'J.A.R.V.I.S',
    'Copilot',
    'Orchestrator',
  ]),
});

const CALM_VOICE_TRIGGERS = new Set([
  'error',
  'errors',
  'approval',
  'approvals',
  'destructive',
  'destructive-prompt',
  'urgent',
  'urgent-fix',
  'permission-denied',
  'rate-limit',
  'conflict',
]);

/**
 * Resolves the active Nebula voice mode ('jolly' vs 'calm') for a given turn context.
 * Defaults to 'calm' whenever an error, status code (403/409/429), approval, or urgent fix is present.
 */
export function resolveNebulaVoiceMode({ kind = '', statusCode = null, isError = false, isApproval = false, isDestructive = false } = {}) {
  const normalizedKind = String(kind || '').trim().toLowerCase();
  if (
    isError ||
    isApproval ||
    isDestructive ||
    NEBULA_VOICE_POLICY.guardrails.protectedStatuses.includes(Number(statusCode)) ||
    CALM_VOICE_TRIGGERS.has(normalizedKind)
  ) {
    return NEBULA_VOICE_POLICY.modes.calm;
  }
  return NEBULA_VOICE_POLICY.modes.jolly;
}

/**
 * Parses a comma-separated string or array of model IDs, deduplicating while
 * preserving the exact configured priority order (so free-tier models like
 * NVIDIA Nemotron can be pinned at #1 during pre-production development, and
 * paid models can be promoted to #1 for production via env vars).
 */
export function parseModelChain(rawChain, fallbackChain = [DEFAULT_V3_MODEL]) {
  const items = Array.isArray(rawChain)
    ? rawChain
    : typeof rawChain === 'string'
      ? rawChain.split(',')
      : [];

  const seen = new Set();
  const ordered = [];

  for (const item of items) {
    const modelId = String(item || '').trim();
    if (!modelId || seen.has(modelId)) continue;
    seen.add(modelId);
    ordered.push(modelId);
  }

  if (ordered.length > 0) return ordered;
  return [...fallbackChain];
}

export function resolveModelChain(kind = 'nebula', env = process.env) {
  const isBuilder = kind === 'builder' || kind === 'widget' || kind === 'analyst';
  const rawChain = isBuilder ? env.BUILDER_MODEL_CHAIN : env.NEBULA_MODEL_CHAIN;
  if (typeof rawChain === 'string' && rawChain.trim()) {
    return parseModelChain(rawChain, isBuilder ? DEFAULT_BUILDER_MODEL_CHAIN : DEFAULT_NEBULA_MODEL_CHAIN);
  }
  if (Array.isArray(rawChain) && rawChain.length > 0) {
    return parseModelChain(rawChain, isBuilder ? DEFAULT_BUILDER_MODEL_CHAIN : DEFAULT_NEBULA_MODEL_CHAIN);
  }

  const legacySingle = (env.V3_NEBULA_MODEL || env.FLUID_AGENT_MODEL || '').trim();
  if (legacySingle) {
    return parseModelChain([legacySingle, DEFAULT_V3_MODEL]);
  }

  return isBuilder ? [...DEFAULT_BUILDER_MODEL_CHAIN] : [...DEFAULT_NEBULA_MODEL_CHAIN];
}

export const DEFAULT_OPENROUTER_IGNORE_PROVIDERS = Object.freeze(['DeepSeek']);

export function resolveOpenRouterProviderPreferences(env = process.env) {
  const rawIgnore = env?.OPENROUTER_IGNORE_PROVIDERS;
  let ignore;
  if (rawIgnore === undefined) {
    ignore = [...DEFAULT_OPENROUTER_IGNORE_PROVIDERS];
  } else {
    const trimmed = String(rawIgnore).trim();
    if (!trimmed || trimmed.toLowerCase() === 'none') {
      ignore = [];
    } else {
      ignore = trimmed
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }

  return {
    data_collection: 'deny',
    ...(ignore.length > 0 ? { ignore } : {}),
  };
}

export function resolveV3LlmConfig(env = process.env) {
  const apiKey = resolveOpenAiCompatKey(env);
  const hasOpenAiCompatKey = Boolean(apiKey);
  const geminiKey = String(env.GEMINI_API_KEY || '').trim();
  const hasGeminiKey = Boolean(
    String(env.NEBULA_DISABLE_GEMINI || '').trim() !== '1' &&
      geminiKey &&
      geminiKey !== '[SENSITIVE]' &&
      geminiKey.length >= 12,
  );
  const nebulaChain = resolveModelChain('nebula', env);
  const builderChain = resolveModelChain('builder', env);
  const backupModel = String(env.NEMOTRON_BACKUP_MODEL || '').trim() || nebulaChain[0] || DEFAULT_V3_MODEL;
  const geminiModel = String(env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  const openAiCompatUrl = resolveOpenAiCompatUrl(env);
  const preferredPrimary = resolvePrimaryLlmProvider(env);
  const useGeminiPrimary = preferredPrimary === 'gemini' ? hasGeminiKey : !hasOpenAiCompatKey && hasGeminiKey;
  return {
    configured: hasGeminiKey || hasOpenAiCompatKey,
    geminiConfigured: hasGeminiKey,
    openAiBackupConfigured: hasOpenAiCompatKey,
    preferredPrimary,
    provider: useGeminiPrimary ? 'google-gemini' : 'openrouter',
    backupProvider: useGeminiPrimary
      ? (hasOpenAiCompatKey ? 'openrouter' : null)
      : (hasGeminiKey ? 'google-gemini' : null),
    model: useGeminiPrimary ? geminiModel : backupModel,
    geminiModel,
    backupModel,
    openAiCompatUrl,
    nebulaChain: env.NEMOTRON_BACKUP_MODEL ? parseModelChain([env.NEMOTRON_BACKUP_MODEL, ...nebulaChain]) : nebulaChain,
    builderChain: env.NEMOTRON_BACKUP_MODEL ? parseModelChain([env.NEMOTRON_BACKUP_MODEL, ...builderChain]) : builderChain,
    providerRouting: resolveOpenRouterProviderPreferences(env),
    timeouts: {
      nebulaMs: DEFAULT_NEBULA_TIMEOUT_MS,
      builderMs: DEFAULT_BUILDER_TIMEOUT_MS,
    },
    apiKey: hasOpenAiCompatKey ? apiKey : '',
  };
}

export function isRetryableLlmError(err, statusCode = null) {
  const status = Number(
    statusCode ?? err?.status ?? err?.statusCode ?? err?.response?.status ?? 0
  );
  if (RETRYABLE_HTTP_STATUSES.has(status)) return true;
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return true;
  const msg = String(err?.message || '');
  if (/\b(404|408|429|500|502|503|504)\b/.test(msg)) return true;
  if (/\b(timeout|timed out|rate limit|too many requests|service unavailable|bad gateway|gateway timeout|no endpoints found|data policy)\b/i.test(msg)) {
    return true;
  }
  return false;
}

function sanitizeAttemptReason(err, statusCode = null) {
  if (statusCode && RETRYABLE_HTTP_STATUSES.has(Number(statusCode))) {
    return `HTTP ${statusCode}`;
  }
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
    return 'Request timed out';
  }
  const raw = String(err?.message || 'Provider unavailable').split('\n')[0].trim();
  return raw.slice(0, 120) || 'Provider unavailable';
}

export function buildCalmLlmError({ attempts = [], latencyMs = 0, code = 'LLM_ALL_MODELS_FAILED' } = {}) {
  return {
    ok: false,
    usedLlm: false,
    code,
    error: CALM_ALL_MODELS_FAILED_MESSAGE,
    modelUsed: null,
    fallbackCount: Math.max(0, attempts.length - 1),
    latencyMs,
    attempts,
  };
}

/**
 * Executes an LLM operation across an ordered model fallback chain with per-attempt
 * AbortSignal.timeout() and automatic retry on 429, 502, 503, 504, or timeout.
 */
export async function executeWithModelFallback({
  chain = null,
  kind = 'nebula',
  timeoutMs = null,
  abortSignal = null,
  env = process.env,
  attemptFn,
}) {
  const startedAt = Date.now();
  const models = Array.isArray(chain) && chain.length > 0 ? chain : resolveModelChain(kind, env);
  const isBuilder = kind === 'builder' || kind === 'widget' || kind === 'analyst';
  const effectiveTimeoutMs =
    typeof timeoutMs === 'number' && timeoutMs > 0
      ? timeoutMs
      : isBuilder
        ? DEFAULT_BUILDER_TIMEOUT_MS
        : DEFAULT_NEBULA_TIMEOUT_MS;
  const baseProviderPreferences = resolveOpenRouterProviderPreferences(env);
  const attempts = [];

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const isFreeModel = String(model).endsWith(':free');
    const providerPreferences = isFreeModel
      ? (baseProviderPreferences.ignore?.length ? { ignore: baseProviderPreferences.ignore } : undefined)
      : baseProviderPreferences;
    if (abortSignal?.aborted) {
      const cancelErr = new Error('Turn cancelled by caller');
      cancelErr.name = 'AbortError';
      throw cancelErr;
    }

    const timeoutSignal = AbortSignal.timeout(effectiveTimeoutMs);
    const attemptSignal = abortSignal ? AbortSignal.any([abortSignal, timeoutSignal]) : timeoutSignal;

    try {
      const outcome = await attemptFn({
        model,
        index: i,
        signal: attemptSignal,
        timeoutSignal,
        timeoutMs: effectiveTimeoutMs,
        providerPreferences,
      });

      if (outcome && outcome.retryable) {
        const status = outcome.status ?? null;
        attempts.push({ model, status, reason: outcome.reason || sanitizeAttemptReason(null, status) });
        if (i < models.length - 1 && (timeoutSignal.aborted || isRetryableLlmError(null, status))) {
          continue;
        }
        break;
      }

      return {
        ok: true,
        result: outcome,
        modelUsed: model,
        fallbackCount: i,
        latencyMs: Date.now() - startedAt,
        attempts,
      };
    } catch (err) {
      if (abortSignal?.aborted && !timeoutSignal.aborted) {
        throw err;
      }
      const status = Number(err?.status ?? err?.statusCode ?? err?.response?.status ?? 0) || null;
      attempts.push({ model, status, reason: sanitizeAttemptReason(err, status) });
      if (err?._hasSideEffects) {
        break;
      }
      if (i < models.length - 1 && (timeoutSignal.aborted || isRetryableLlmError(err, status))) {
        continue;
      }
      break;
    }
  }

  return buildCalmLlmError({
    attempts,
    latencyMs: Date.now() - startedAt,
  });
}

/**
 * Calls OpenRouter Chat Completions across the configured fallback chain with
 * provider residency pinning, per-attempt AbortSignal.timeout(), and calm error handling.
 */
export async function callOpenRouterWithFallback({
  messages,
  kind = 'nebula',
  chain = null,
  maxTokens = 900,
  temperature = 0.3,
  responseFormat = null,
  timeoutMs = null,
  abortSignal = null,
  titleHeader = 'Space Mango',
  env = process.env,
  fetchImpl = globalThis.fetch,
  geminiClientImpl = null,
}) {
  const cfg = resolveV3LlmConfig(env);
  if (!cfg.configured && !geminiClientImpl) {
    return {
      ok: false,
      usedLlm: false,
      code: 'LLM_NOT_CONFIGURED',
      error: CALM_ALL_MODELS_FAILED_MESSAGE,
      modelUsed: null,
      fallbackCount: 0,
      latencyMs: 0,
      attempts: [],
    };
  }

  const primaryAttempts = [];
  const canTryGemini = Boolean(cfg.geminiConfigured || geminiClientImpl);
  const tryGeminiFirst = cfg.preferredPrimary === 'gemini' || !cfg.openAiBackupConfigured;

  const attemptGemini = async (usedBackup) => {
    const started = Date.now();
    try {
      const gemini = await callGeminiTextIfConfigured({
        messages,
        model: cfg.geminiModel,
        maxTokens,
        temperature,
        responseMimeType: responseFormat?.type === 'json_object' ? 'application/json' : null,
        thinkingLevel: ThinkingLevel.LOW,
        env,
        geminiClientImpl,
      });
      if (gemini && gemini.text) {
        return {
          ok: true,
          usedLlm: true,
          provider: 'google-gemini',
          usedBackup,
          modelUsed: gemini.modelId,
          configuredModel: gemini.modelId,
          fallbackCount: primaryAttempts.length,
          latencyMs: gemini.latencyMs + primaryAttempts.reduce((acc, a) => acc + (a.latencyMs || 0), 0),
          content: gemini.text,
          payload: null,
          usage: {
            promptTokens: gemini.inputTokens,
            completionTokens: gemini.outputTokens,
            totalTokens: gemini.inputTokens + gemini.outputTokens,
          },
        };
      }
      primaryAttempts.push({
        model: cfg.geminiModel,
        provider: 'google-gemini',
        reason: 'Gemini returned empty text',
        latencyMs: Date.now() - started,
      });
    } catch (err) {
      primaryAttempts.push({
        model: cfg.geminiModel,
        provider: 'google-gemini',
        reason: String(err?.message || err || 'Gemini failed').slice(0, 160),
        latencyMs: Date.now() - started,
      });
    }
    return null;
  };

  if (tryGeminiFirst && canTryGemini) {
    const geminiResult = await attemptGemini(false);
    if (geminiResult) return geminiResult;
    if (!cfg.openAiBackupConfigured) {
      return buildCalmLlmError({
        attempts: primaryAttempts,
        latencyMs: primaryAttempts.reduce((acc, a) => acc + (a.latencyMs || 0), 0),
      });
    }
  }

  const targetUrl = cfg.openAiCompatUrl || OPENROUTER_API_URL;
  const isOpenRouterUrl = targetUrl.includes('openrouter.ai');

  const outcome = await executeWithModelFallback({
    chain: chain || (kind === 'builder' || kind === 'widget' || kind === 'analyst' ? cfg.builderChain : cfg.nebulaChain),
    kind,
    timeoutMs,
    abortSignal,
    env,
    attemptFn: async ({ model, signal, providerPreferences }) => {
      const disableFreeReasoning = isOpenRouterUrl && String(model).endsWith(':free');
      const sendRequest = async (includeResponseFormat, includeReasoningControl) => {
        const bodyPayload = {
          model,
          messages,
          max_tokens: maxTokens,
          temperature,
          ...(isOpenRouterUrl && providerPreferences ? { provider: providerPreferences } : {}),
          ...(includeReasoningControl ? { reasoning: { enabled: false } } : {}),
        };
        if (includeResponseFormat && responseFormat) {
          bodyPayload.response_format = responseFormat;
        }
        const headers = {
          Authorization: `Bearer ${cfg.apiKey}`,
          'Content-Type': 'application/json',
        };
        if (isOpenRouterUrl) {
          headers['HTTP-Referer'] = 'https://spacemango.ai';
          headers['X-Title'] = titleHeader;
        }
        return fetchImpl(targetUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(bodyPayload),
          signal,
        });
      };

      let response = await sendRequest(Boolean(responseFormat), disableFreeReasoning);
      if (!response.ok && response.status === 400 && (responseFormat || disableFreeReasoning)) {
        response = await sendRequest(false, false);
      }

      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const reason = payload?.error?.message || `OpenRouter HTTP ${response.status}`;
        return {
          retryable: true,
          status: response.status,
          reason: String(reason).split('\n')[0].slice(0, 120),
        };
      }

      const rawContent = payload?.choices?.[0]?.message?.content;
      if (typeof rawContent !== 'string' || !rawContent.trim()) {
        return {
          retryable: true,
          status: 502,
          reason: 'Provider returned empty message content',
        };
      }

      if (responseFormat?.type === 'json_object' && payload?.choices?.[0]?.finish_reason === 'length') {
        try {
          JSON.parse(rawContent.trim());
        } catch {
          return {
            retryable: true,
            status: 502,
            reason: 'Provider truncated JSON output at token limit',
          };
        }
      }

      return { payload };
    },
  });

  if (!outcome.ok) {
    if (!tryGeminiFirst && canTryGemini) {
      const geminiBackup = await attemptGemini(true);
      if (geminiBackup) {
        const openRouterAttempts = outcome.attempts || [];
        if (env?.NODE_ENV !== 'test') {
          console.info(
            `[nebula-llm] OpenRouter ${kind} fallback -> ${geminiBackup.modelUsed} (${geminiBackup.latencyMs}ms)`,
            JSON.stringify(openRouterAttempts),
          );
        }
        return {
          ...geminiBackup,
          fallbackCount: openRouterAttempts.length,
        };
      }
    }
    const allAttempts = [...(outcome.attempts || []), ...primaryAttempts];
    if (env?.NODE_ENV !== 'test') {
      console.warn(`[nebula-llm] All ${kind} models failed:`, JSON.stringify(allAttempts));
    }
    return {
      ...outcome,
      attempts: allAttempts,
      fallbackCount: Math.max(0, allAttempts.length - 1),
    };
  }

  const payload = outcome.result?.payload;
  const content = payload?.choices?.[0]?.message?.content ?? '';
  return {
    ok: true,
    usedLlm: true,
    provider: 'openai-compat-nemotron',
    usedBackup: tryGeminiFirst && primaryAttempts.length > 0,
    modelUsed: payload?.model || outcome.modelUsed,
    configuredModel: outcome.modelUsed,
    fallbackCount: outcome.fallbackCount + primaryAttempts.length,
    latencyMs: outcome.latencyMs + primaryAttempts.reduce((acc, a) => acc + (a.latencyMs || 0), 0),
    content,
    payload,
    usage: payload?.usage
      ? {
          promptTokens: Number(payload.usage.prompt_tokens || 0),
          completionTokens: Number(payload.usage.completion_tokens || 0),
          totalTokens: Number(payload.usage.total_tokens || 0),
        }
      : null,
  };
}

export const STATIC_CHAT_SYSTEM_PREFIX = [
  'You are Nebula, the central AI assistant inside Space Mango — a personal, social, and team agentic workspace OS.',
  'Brand voice (dual-mode):',
  '- On wins, completions, and check-ins: warm, upbeat, lightly witty human companion energy (1-3 crisp sentences).',
  '- On errors, approvals, and urgent fixes: crisp, calm, direct, and reassuring — zero jokes, emojis, or forced cheerfulness.',
  'Never use developer jargon (no schema, JSON, entity, CRUD, Postgres, RLS, ontology, SQL, Python, Notebook, Code Mode, Smart Stage, Holo-Table, Gear 1/2, Operator, or third-party trademarks like J.A.R.V.I.S. or Copilot).',
  'User vocabulary: Space, Card, Nebula, Chat, Open/Hide, Share, View together.',
].join('\n');

export function buildChatSystemPrompt({ spaceName, cardTitles = [], runningJobs = [], recalledMemory = [], timestamp = null } = {}) {
  const tailLines = [];
  tailLines.push(
    spaceName
      ? `Viewing: "${spaceName}" | Open Cards: ${cardTitles.length ? cardTitles.join(', ') : 'none'}.`
      : 'Viewing: Home desk (empty Space Mango desk ready to shape a first Space).'
  );
  if (Array.isArray(runningJobs) && runningJobs.length > 0) {
    tailLines.push(`Running Jobs: ${runningJobs.map((j) => `${j.id || j.title}:${j.status || 'running'}`).join(', ')}`);
  }
  if (Array.isArray(recalledMemory) && recalledMemory.length > 0) {
    tailLines.push(`Recalled Memory: ${recalledMemory.map((m) => String(m?.content || m)).join(' | ')}`);
  }
  if (timestamp) {
    tailLines.push(`Timestamp: ${timestamp}`);
  }
  return `${STATIC_CHAT_SYSTEM_PREFIX}\n\n${tailLines.join('\n')}`;
}

function buildSpaceSynthesisSystemPrompt() {
  return [
    'You are Nebula, the Space architect for Space Mango V3.1.',
    'Given a user request for ANY domain or workflow, output ONLY a valid JSON object matching the SpaceDocumentV3 schema. No markdown fences, no prose outside the JSON.',
    'Design bespoke entities, fields, queries, and 2 navigable multi-view Cards tailored specifically to the user request.',
    'Allowed field types: "string", "number", "boolean", "date", "image".',
    'Allowed query aggregates: "count", "sum", "avg", "min", "max".',
    'Allowed block types: "metric-row", "table", "form", "chart", "rich-text", "checklist", "reaction-bar", "card-link", "callout".',
    'Schema shape:',
    '{',
    '  "format": "space-mango-document",',
    '  "version": "3.1",',
    '  "name": "Short descriptive Space name",',
    '  "icon": "orbit",',
    '  "theme": "cream",',
    '  "remixable": true,',
    '  "entities": {',
    '    "ent_<slug>": {',
    '      "slug": "<slug>",',
    '      "label": "<Human Label>",',
    '      "fields": {',
    '        "fld_<slug>": { "slug": "<slug>", "type": "string|number|boolean|date", "label": "<Label>", "required": true }',
    '      }',
    '    }',
    '  },',
    '  "queries": {',
    '    "qry_<slug>": { "entityId": "ent_<slug>", "aggregate": "count|sum|avg", "fieldId": "fld_<optional>" }',
    '  },',
    '  "approvalRules": [],',
    '  "aiTasks": {},',
    '  "cards": [',
    '    {',
    '      "id": "crd_<slug>",',
    '      "title": "<Card Title>",',
    '      "subtitle": "<Short subtitle>",',
    '      "schemaVersion": 1,',
    '      "permissions": { "owner": "shape", "editor": "shape", "member": "use", "viewer": "view" },',
    '      "social": { "reactionsEnabled": true, "celebrateMilestones": true },',
    '      "defaultViewId": "view_overview",',
    '      "views": [',
    '        { "id": "view_overview", "label": "Overview", "kind": "overview", "entityId": "ent_<slug>", "blocks": [...] },',
    '        { "id": "view_add", "label": "Add Entry", "kind": "log", "entityId": "ent_<slug>", "blocks": [{ "id": "blk_form", "schemaVersion": 1, "type": "form", "props": { "title": "Add Entry", "mode": "create", "entityId": "ent_<slug>", "fieldIds": [...], "submitLabel": "Save" } }] }',
    '      ]',
    '    }',
    '  ]',
    '}',
    'Use plain English labels only. Every table/form entityId and fieldId MUST exist in entities. Every metric-row queryId MUST exist in queries. Include a reaction-bar block so collaborators can celebrate progress.',
  ].join('\n');
}

function deriveSpaceTitle(prompt, explicitName) {
  if (explicitName && String(explicitName).trim()) {
    return String(explicitName).trim().slice(0, 64);
  }
  const cleaned = String(prompt || '')
    .replace(/^(please\s+)?(create|build|make|help me|start|set up|design)\s+(a|an|me|my|the)?\s*/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();
  if (!cleaned) return 'Untitled Space';
  const words = cleaned.split(/\s+/).slice(0, 6).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Minimal generic blank-slate SpaceDocumentV3 used ONLY when offline / no LLM key is configured.
 * Contains zero hardcoded app categories.
 */
export function buildBlankSpaceDocument({ prompt = '', name = '', icon = 'orbit', theme = 'cream' } = {}) {
  const title = deriveSpaceTitle(prompt, name);
  return {
    format: 'space-mango-document',
    version: '3.1',
    name: title,
    icon: icon || 'orbit',
    theme: ['cream', 'mango', 'navy'].includes(theme) ? theme : 'cream',
    remixable: true,
    entities: {
      ent_entries: {
        slug: 'entries',
        label: 'Entries',
        fields: {
          fld_name: { slug: 'name', type: 'string', label: 'Name', required: true, placeholder: 'Add an entry…' },
          fld_notes: { slug: 'notes', type: 'string', label: 'Notes', placeholder: 'Optional details…' },
          fld_date: { slug: 'date', type: 'date', label: 'Date' },
        },
      },
    },
    queries: {
      qry_count: { entityId: 'ent_entries', aggregate: 'count' },
    },
    approvalRules: [],
    aiTasks: {},
    cards: [
      {
        id: 'crd_main',
        title,
        subtitle: prompt ? String(prompt).slice(0, 96) : 'Ready to shape with Nebula',
        schemaVersion: 1,
        permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        social: { reactionsEnabled: true, celebrateMilestones: true },
        defaultViewId: 'view_overview',
        views: [
          {
            id: 'view_overview',
            label: 'Overview',
            kind: 'overview',
            entityId: 'ent_entries',
            blocks: [
              {
                id: 'blk_metrics',
                schemaVersion: 1,
                type: 'metric-row',
                props: { items: [{ label: 'Entries', queryId: 'qry_count', variant: 'default' }] },
              },
              {
                id: 'blk_table',
                schemaVersion: 1,
                type: 'table',
                props: {
                  title: 'Entries',
                  entityId: 'ent_entries',
                  fieldIds: ['fld_name', 'fld_notes', 'fld_date'],
                  rowActions: ['edit', 'delete'],
                  showAttribution: true,
                  searchable: true,
                },
              },
              {
                id: 'blk_reactions',
                schemaVersion: 1,
                type: 'reaction-bar',
                props: { title: 'Reactions', emojis: ['🥭', '🎉', '🔥', '👏'] },
              },
            ],
          },
          {
            id: 'view_add',
            label: 'Add Entry',
            kind: 'log',
            entityId: 'ent_entries',
            blocks: [
              {
                id: 'blk_form',
                schemaVersion: 1,
                type: 'form',
                props: {
                  title: 'Add Entry',
                  mode: 'create',
                  entityId: 'ent_entries',
                  fieldIds: ['fld_name', 'fld_notes', 'fld_date'],
                  submitLabel: 'Save',
                },
              },
            ],
          },
        ],
      },
    ],
  };
}

function extractJsonObject(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

function normalizeSynthesizedDocument(raw, { prompt, name, icon, theme }) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.cards) || raw.cards.length === 0) {
    return null;
  }
  const entities = raw.entities && typeof raw.entities === 'object' ? raw.entities : {};
  if (Object.keys(entities).length === 0) return null;

  const cards = raw.cards
    .filter((c) => c && typeof c === 'object' && Array.isArray(c.views) && c.views.length > 0)
    .map((c, idx) => ({
      id: typeof c.id === 'string' && c.id.trim() ? c.id.trim() : `crd_${idx + 1}`,
      title: typeof c.title === 'string' && c.title.trim() ? c.title.trim() : `Card ${idx + 1}`,
      subtitle: typeof c.subtitle === 'string' ? c.subtitle : undefined,
      schemaVersion: 1,
      permissions: {
        owner: 'shape',
        editor: c.permissions?.editor || 'shape',
        member: c.permissions?.member || 'use',
        viewer: c.permissions?.viewer || 'view',
      },
      social: { reactionsEnabled: true, celebrateMilestones: true, ...(c.social || {}) },
      defaultViewId:
        typeof c.defaultViewId === 'string' && c.views.some((v) => v.id === c.defaultViewId)
          ? c.defaultViewId
          : c.views[0].id || 'view_overview',
      views: c.views.map((v, vIdx) => ({
        id: typeof v.id === 'string' && v.id.trim() ? v.id.trim() : `view_${vIdx + 1}`,
        label: typeof v.label === 'string' && v.label.trim() ? v.label.trim() : 'Overview',
        kind: v.kind || 'overview',
        ...(v.entityId && entities[v.entityId] ? { entityId: v.entityId } : {}),
        blocks: Array.isArray(v.blocks)
          ? v.blocks
              .filter((b) => b && typeof b === 'object' && typeof b.type === 'string' && b.props)
              .map((b, bIdx) => ({
                id: typeof b.id === 'string' && b.id.trim() ? b.id.trim() : `blk_${idx}_${vIdx}_${bIdx}`,
                schemaVersion: 1,
                type: b.type,
                props: b.props,
              }))
          : [],
      })),
    }));

  if (cards.length === 0) return null;

  return {
    format: 'space-mango-document',
    version: '3.1',
    name: deriveSpaceTitle(prompt, name || raw.name),
    icon: icon || raw.icon || 'orbit',
    theme: ['cream', 'mango', 'navy'].includes(theme || raw.theme) ? (theme || raw.theme) : 'cream',
    remixable: raw.remixable !== false,
    entities,
    queries: raw.queries && typeof raw.queries === 'object' ? raw.queries : {},
    approvalRules: Array.isArray(raw.approvalRules) ? raw.approvalRules : [],
    aiTasks: raw.aiTasks && typeof raw.aiTasks === 'object' ? raw.aiTasks : {},
    cards,
  };
}

/**
 * Agentic Space Synthesis: asks the configured OpenRouter LLM to design a bespoke SpaceDocumentV3
 * for any user prompt. Falls back to a single neutral blank canvas only if offline/unavailable.
 */
export async function generateSpaceDocumentWithLlm({
  prompt = '',
  name = '',
  icon = 'orbit',
  theme = 'cream',
  env = process.env,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_BUILDER_TIMEOUT_MS,
} = {}) {
  const cfg = resolveV3LlmConfig(env);
  if (!cfg.configured) {
    return {
      usedLlm: false,
      model: cfg.builderChain[0] || cfg.model,
      modelUsed: null,
      fallbackCount: 0,
      latencyMs: 0,
      document: buildBlankSpaceDocument({ prompt, name, icon, theme }),
    };
  }

  const res = await callOpenRouterWithFallback({
    kind: 'builder',
    messages: [
      { role: 'system', content: buildSpaceSynthesisSystemPrompt() },
      {
        role: 'user',
        content: `Create a SpaceDocumentV3 for: ${String(prompt || name || 'a personal workspace').slice(0, 1500)}`,
      },
    ],
    maxTokens: 1800,
    temperature: 0.3,
    timeoutMs,
    titleHeader: 'Space Mango V3',
    env,
    fetchImpl,
  });

  if (!res.ok) {
    return {
      usedLlm: false,
      model: null,
      modelUsed: null,
      fallbackCount: res.fallbackCount,
      latencyMs: res.latencyMs,
      error: res.error,
      fallbackReason: res.error,
      document: buildBlankSpaceDocument({ prompt, name, icon, theme }),
    };
  }

  const parsed = extractJsonObject(res.content);
  const normalized = normalizeSynthesizedDocument(parsed, { prompt, name, icon, theme });
  if (normalized) {
    return {
      usedLlm: true,
      model: res.modelUsed,
      modelUsed: res.modelUsed,
      fallbackCount: res.fallbackCount,
      latencyMs: res.latencyMs,
      document: normalized,
    };
  }
  return {
    usedLlm: false,
    model: res.modelUsed,
    modelUsed: res.modelUsed,
    fallbackCount: res.fallbackCount,
    latencyMs: res.latencyMs,
    fallbackReason: 'Invalid JSON from model',
    document: buildBlankSpaceDocument({ prompt, name, icon, theme }),
  };
}

export function shouldCreateSpaceFromPrompt(prompt, hasActiveSpace) {
  const text = String(prompt || '').trim().toLowerCase();
  if (!text) return false;
  if (!hasActiveSpace) {
    const isJustGreeting = /^(hi|hello|hey|yo|sup|howdy|good morning|good evening|thanks|thank you|test)[!.\s]*$/i.test(text);
    return !isJustGreeting;
  }
  return /\b(create|build|make|start|new)\s+(a\s+|an\s+|my\s+)?(new\s+)?(space|workspace)\b/i.test(text);
}

export async function runNebulaLlmTurn({
  prompt,
  history = [],
  activeSpace = null,
  openCardTitles = [],
  runningJobs = [],
  recalledMemory = [],
  timestamp = null,
  env = process.env,
  fetchImpl = globalThis.fetch,
  geminiClientImpl = null,
  timeoutMs = DEFAULT_NEBULA_TIMEOUT_MS,
}) {
  const cfg = resolveV3LlmConfig(env);
  if (!cfg.configured && !geminiClientImpl) {
    return {
      usedLlm: false,
      provider: null,
      usedBackup: false,
      model: cfg.model,
      modelUsed: null,
      fallbackCount: 0,
      latencyMs: 0,
      reply: activeSpace
        ? `I'm here in "${activeSpace.name}". Tell me what you'd like to shape, add, or share.`
        : `I'm Nebula, ready to help shape your first Space. Describe what you want to organize and I'll build it right on your desk.`,
      usage: null,
    };
  }

  const recentHistory = Array.isArray(history)
    ? history.slice(-12).map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: String(m.content || '').slice(0, 2000),
      }))
    : [];

  const messages = [
    {
      role: 'system',
      content: buildChatSystemPrompt({
        spaceName: activeSpace?.name || null,
        cardTitles: openCardTitles,
        runningJobs,
        recalledMemory,
        timestamp,
      }),
    },
    ...recentHistory,
    { role: 'user', content: String(prompt || '').slice(0, 4000) },
  ];

  const res = await callOpenRouterWithFallback({
    kind: 'nebula',
    messages,
    maxTokens: 700,
    temperature: 0.4,
    timeoutMs,
    titleHeader: 'Space Mango V3',
    env,
    fetchImpl,
    geminiClientImpl,
  });

  if (!res.ok) {
    return {
      ok: false,
      usedLlm: false,
      provider: null,
      usedBackup: false,
      code: res.code,
      error: res.error,
      model: null,
      modelUsed: null,
      fallbackCount: res.fallbackCount,
      latencyMs: res.latencyMs,
      fallbackReason: res.error,
      reply: res.error,
      usage: null,
    };
  }

  const replyText =
    typeof res.content === 'string' && res.content.trim()
      ? res.content.trim()
      : 'All set — I processed your request.';

  return {
    ok: true,
    usedLlm: true,
    provider: res.provider || null,
    usedBackup: Boolean(res.usedBackup),
    model: res.modelUsed,
    modelUsed: res.modelUsed,
    fallbackCount: res.fallbackCount,
    latencyMs: res.latencyMs,
    reply: replyText,
    usage: res.usage,
  };
}
