import crypto from 'node:crypto';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export const NEBULA_PRICING_VERSION = 'v1-2026-11';

/**
 * Versioned per-1M-token pricing in USD cents (1 cent = 10,000 microcents).
 * Any model missing from this map is explicitly marked pricingStatus: 'unknown'
 * so cost reports never fabricate or silently zero out unknown provider spend.
 */
export const MODEL_PRICING_TABLE = Object.freeze({
  'deterministic/host': { inputPer1M: 0, outputPer1M: 0, status: 'known' },
  'gemini-4-hydrogen': { inputPer1M: 10, outputPer1M: 40, status: 'known' },
  'gemini-3.1-flash-lite': { inputPer1M: 7.5, outputPer1M: 30, status: 'known' },
  'gemini-4-neon': { inputPer1M: 125, outputPer1M: 500, status: 'known' },
  'baidu/ernie-5.5-flash-preview:free': { inputPer1M: 0, outputPer1M: 0, status: 'known' },
  'nvidia/nemotron-3.5-super-vl:free': { inputPer1M: 0, outputPer1M: 0, status: 'known' },
  'deepseek/deepseek-chat-v3-0324': { inputPer1M: 27, outputPer1M: 110, status: 'estimated' },
  'qwen/qwen-2.5-72b-instruct': { inputPer1M: 35, outputPer1M: 40, status: 'estimated' },
});

export const REQUEST_STATES = Object.freeze([
  'queued',
  'clarifying',
  'running',
  'awaiting_confirmation',
  'committing',
  'completed',
  'failed',
  'conflict',
  'cancelled',
]);

export const TERMINAL_REQUEST_STATES = new Set(['completed', 'failed', 'conflict', 'cancelled']);

export const REQUEST_INTENTS = Object.freeze([
  'answer',
  'clarify',
  'operate',
  'build',
  'edit',
  'unsupported',
]);

export const QUEUE_LANES = Object.freeze(['interactive', 'build', 'routine']);

export const CONSEQUENTIAL_ACTIONS = new Set([
  'external_send_message',
  'external_send_email',
  'share_space',
  'connector_write',
  'delete_space_permanently',
]);

/**
 * T20 — Shared Connector Contract V1 (Google Calendar read-first).
 * Credentials live exclusively on the host/OAuth boundary and NEVER enter model context.
 */
export const CONNECTOR_CONTRACT_V1 = Object.freeze({
  contractVersion: '1.0',
  credentialsInModelContext: false,
  writeApprovalPolicy: 'host_t10_confirmation_required',
  firstExternalExtension: {
    id: 'google-calendar',
    name: 'Google Calendar',
    phase: 'post_32_read_first',
    modes: ['read'],
    futureApprovedWriteScopes: ['calendar.events'],
    scopes: ['https://www.googleapis.com/auth/calendar.readonly'],
    capabilities: ['list_upcoming_events', 'free_busy_summary'],
    supportsRevocation: true,
    supportsReconnect: true,
  },
  supportedActions: ['inspect_grant', 'read_scoped', 'propose_write_with_t10', 'reconnect', 'revoke'],
});

export function canonicalJson(value) {
  if (value === null || value === undefined || typeof value !== 'object') {
    return JSON.stringify(value ?? null);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export function hashCanonicalPayload(payload) {
  return crypto.createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

export function computePermissionSnapshotHash({ actorId, spaceId = null, role = 'none', ownerShareEnabled = false, recipientAssistantEnabled = false }) {
  return hashCanonicalPayload({
    actorId: String(actorId || ''),
    spaceId: spaceId || null,
    role: String(role || 'none'),
    ownerShareEnabled: Boolean(ownerShareEnabled),
    recipientAssistantEnabled: Boolean(recipientAssistantEnabled),
  });
}

export function computeUsageCost({ modelId, inputTokens = 0, outputTokens = 0 }) {
  const entry = MODEL_PRICING_TABLE[modelId];
  const inTok = Math.max(0, Number(inputTokens) || 0);
  const outTok = Math.max(0, Number(outputTokens) || 0);
  if (!entry) {
    return {
      pricingVersion: NEBULA_PRICING_VERSION,
      pricingStatus: 'unknown',
      costMicrocents: 0,
    };
  }
  // entry.inputPer1M is in USD cents per 1,000,000 tokens.
  // 1 cent = 10,000 microcents -> (tokens / 1,000,000) * centsPer1M * 10,000 = tokens * centsPer1M / 100.
  const costMicrocents = Math.round((inTok * entry.inputPer1M + outTok * entry.outputPer1M) / 100);
  return {
    pricingVersion: NEBULA_PRICING_VERSION,
    pricingStatus: entry.status,
    costMicrocents,
  };
}

/**
 * Sizing formula from T2/T17/T19 spec:
 * occupied_slots = peakJobsPerSec * meanJobDurationSec + burstHeadroom,
 * capped against DB pool connections, provider concurrency, and token budget.
 */
export function estimateWorkerCapacity({
  peakJobsPerSec = 1,
  meanJobDurationSec = 2,
  burstHeadroom = 2,
  dbMaxConnections = 10,
  providerMaxConcurrency = 6,
  interactiveReservedSlots = 2,
} = {}) {
  const rawDemand = Math.ceil(peakJobsPerSec * meanJobDurationSec + burstHeadroom);
  const safeDbCap = Math.max(1, Math.floor(dbMaxConnections * 0.6));
  const totalSlots = Math.max(interactiveReservedSlots + 1, Math.min(rawDemand, safeDbCap, providerMaxConcurrency));
  const backgroundSlots = Math.max(1, totalSlots - interactiveReservedSlots);
  return {
    rawDemand,
    totalSlots,
    interactiveReservedSlots: Math.min(interactiveReservedSlots, totalSlots),
    backgroundSlots,
    cappedBy:
      totalSlots === safeDbCap
        ? 'cloudsql_pool'
        : totalSlots === providerMaxConcurrency
          ? 'provider_concurrency'
          : 'demand',
  };
}

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_NEMOTRON_BACKUP_MODEL = 'baidu/ernie-5.5-flash-preview:free';
export const DEFAULT_OPENAI_COMPAT_URL = 'https://openrouter.ai/api/v1/chat/completions';

export function resolveOpenAiCompatUrl(env = process.env) {
  const customBase = String(env.OPENAI_BASE_URL || env.OPENROUTER_API_URL || '').trim();
  if (!customBase) return DEFAULT_OPENAI_COMPAT_URL;
  const trimmed = customBase.replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  return `${trimmed}/chat/completions`;
}

export function resolveOpenAiCompatKey(env = process.env) {
  const key = String(env.OPENROUTER_API_KEY || env.FLUID_OPENROUTER_API_KEY || env.OPENAI_API_KEY || '').trim();
  if (!key || key === '[SENSITIVE]' || key.length < 12) return '';
  return key;
}

export function resolveNemotronBackupModel(env = process.env, overrideModel = null) {
  const raw = String(
    overrideModel ||
      env.NEMOTRON_BACKUP_MODEL ||
      env.V3_NEBULA_MODEL ||
      env.FLUID_AGENT_MODEL ||
      DEFAULT_NEMOTRON_BACKUP_MODEL,
  ).trim();
  return raw || DEFAULT_NEMOTRON_BACKUP_MODEL;
}

function isGemini4SeriesModel(modelId) {
  return /^gemini-4-(hydrogen|neon|argon|carbon)\b/i.test(String(modelId || '').trim());
}

/**
 * Server-side Google Gemini helper using @google/genai (default: gemini-4-hydrogen).
 * Never exposes API keys to the client; returns null cleanly when GEMINI_API_KEY is unset
 * so backup or deterministic flows remain zero-error.
 */
export async function callGeminiTextIfConfigured({
  prompt,
  systemInstruction = '',
  messages = null,
  model = null,
  maxTokens = null,
  temperature = null,
  responseMimeType = null,
  thinkingLevel = null,
  env = process.env,
  geminiClientImpl = null,
} = {}) {
  if (String(env.NEBULA_DISABLE_GEMINI || '').trim() === '1') {
    return null;
  }
  const apiKey = String(env.GEMINI_API_KEY || '').trim();
  if (!geminiClientImpl && (!apiKey || apiKey === '[SENSITIVE]' || apiKey.length < 12)) {
    return null;
  }
  const resolvedModel = String(model || env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  const started = performance.now();
  const ai =
    geminiClientImpl ||
    new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

  let contents = prompt;
  let effectiveSystemInstruction = systemInstruction;
  if (Array.isArray(messages) && messages.length > 0) {
    const sysParts = [];
    const turns = [];
    for (const m of messages) {
      if (!m) continue;
      if (m.role === 'system') {
        if (m.content) sysParts.push(String(m.content));
      } else {
        turns.push(`${m.role === 'assistant' ? 'Assistant' : 'User'}: ${String(m.content || '')}`);
      }
    }
    if (!effectiveSystemInstruction && sysParts.length > 0) {
      effectiveSystemInstruction = sysParts.join('\n\n');
    }
    contents = turns.join('\n\n') || String(prompt || '');
  }

  const config = {};
  if (effectiveSystemInstruction) config.systemInstruction = effectiveSystemInstruction;
  if (responseMimeType) config.responseMimeType = String(responseMimeType);

  if (isGemini4SeriesModel(resolvedModel)) {
    // Gemini 4 series rejects deprecated sampling params (temperature/topP/topK) and shares
    // maxOutputTokens with thinking tokens. Use thinkingLevel: LOW for low-latency synthesis/chat.
    config.thinkingConfig = {
      thinkingLevel: thinkingLevel || ThinkingLevel.LOW,
    };
  } else {
    if (Number.isFinite(Number(maxTokens)) && Number(maxTokens) > 0) {
      config.maxOutputTokens = Number(maxTokens);
    }
    if (Number.isFinite(Number(temperature))) {
      config.temperature = Number(temperature);
    }
  }

  const response = await ai.models.generateContent({
    model: resolvedModel,
    contents,
    config: Object.keys(config).length > 0 ? config : undefined,
  });
  const latencyMs = Math.round(performance.now() - started);
  const usage = response?.usageMetadata || {};
  const inputTokens = Number(usage.promptTokenCount || 0);
  const outputTokens = Number(usage.candidatesTokenCount || 0);
  const pricing = computeUsageCost({ modelId: resolvedModel, inputTokens, outputTokens });
  return {
    provider: 'google-gemini',
    modelId: resolvedModel,
    text: String(response?.text || '').trim(),
    inputTokens,
    outputTokens,
    latencyMs,
    ...pricing,
  };
}

/**
 * Old OpenAI-compatible Chat Completions API backup using NVIDIA Nemotron
 * (`nvidia/nemotron-3.5-super-vl:free` by default, configurable via `NEMOTRON_BACKUP_MODEL`).
 * Supports `OPENAI_BASE_URL` / `OPENROUTER_API_URL` and `OPENAI_API_KEY` / `OPENROUTER_API_KEY`.
 */
export async function callOpenAiNemotronBackup({
  prompt = '',
  systemInstruction = '',
  messages = null,
  model = null,
  maxTokens = 700,
  temperature = 0.4,
  timeoutMs = 30_000,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const apiKey = resolveOpenAiCompatKey(env);
  if (!apiKey) {
    return null;
  }
  const url = resolveOpenAiCompatUrl(env);
  const resolvedModel = resolveNemotronBackupModel(env, model);
  const chatMessages =
    Array.isArray(messages) && messages.length > 0
      ? messages
      : [
          ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
          { role: 'user', content: String(prompt || '') },
        ];

  const isOpenRouter = url.includes('openrouter.ai');
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  if (isOpenRouter) {
    headers['HTTP-Referer'] = 'https://spacemango.ai';
    headers['X-Title'] = 'Space Mango';
  }

  const candidateModels =
    isOpenRouter && resolvedModel.endsWith(':free') && resolvedModel !== 'nvidia/nemotron-3.5-super-vl:free'
      ? [resolvedModel, 'nvidia/nemotron-3.5-super-vl:free']
      : [resolvedModel];

  let lastErr = null;
  for (let i = 0; i < candidateModels.length; i++) {
    const targetModel = candidateModels[i];
    const disableFreeReasoning = isOpenRouter && targetModel.endsWith(':free');
    const started = performance.now();
    const send = (withReasoningControl) =>
      fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: targetModel,
          messages: chatMessages,
          max_tokens: maxTokens,
          temperature,
          ...(withReasoningControl ? { reasoning: { enabled: false } } : {}),
        }),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined,
      });

    let response = await send(disableFreeReasoning);
    if (!response.ok && response.status === 400 && disableFreeReasoning) {
      response = await send(false);
    }
    const latencyMs = Math.round(performance.now() - started);
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const errMsg = payload?.error?.message || `OpenAI-compatible HTTP ${response.status}`;
      const err = new Error(String(errMsg));
      err.status = response.status;
      lastErr = err;
      const retryable = [408, 429, 500, 502, 503, 504].includes(response.status);
      if (retryable && i < candidateModels.length - 1) {
        continue;
      }
      throw err;
    }
    const text = String(payload?.choices?.[0]?.message?.content || '').trim();
    if (!text && i < candidateModels.length - 1) {
      lastErr = new Error('OpenRouter returned empty message content');
      continue;
    }
    const actualModel = String(payload?.model || targetModel);
    const inputTokens = Number(payload?.usage?.prompt_tokens || 0);
    const outputTokens = Number(payload?.usage?.completion_tokens || 0);
    const pricing = computeUsageCost({ modelId: actualModel, inputTokens, outputTokens });
    return {
      provider: 'openai-compat-nemotron',
      modelId: actualModel,
      configuredModel: targetModel,
      text,
      inputTokens,
      outputTokens,
      latencyMs,
      ...pricing,
    };
  }
  if (lastErr) throw lastErr;
  return null;
}

export function resolvePrimaryLlmProvider(env = process.env) {
  const explicit = String(env.NEBULA_PRIMARY_PROVIDER || '').trim().toLowerCase();
  if (explicit === 'openrouter' || explicit === 'openai' || explicit === 'nemotron') {
    return 'openrouter';
  }
  if (explicit === 'gemini' || explicit === 'google-gemini' || explicit === 'google') {
    return 'gemini';
  }
  return String(env.NODE_ENV || '').trim().toLowerCase() === 'production' ? 'gemini' : 'openrouter';
}

/**
 * Unified Personal Nebula LLM entrypoint:
 *   - Dev default (`NODE_ENV !== 'production'` or `NEBULA_PRIMARY_PROVIDER=openrouter`):
 *       1. Primary: OpenRouter (OpenAI-compatible API, default `nvidia/nemotron-3.5-super-vl:free`)
 *       2. Backup: Google Gemini (`@google/genai`, default `gemini-4-hydrogen`)
 *   - Production default (`NODE_ENV === 'production'` or `NEBULA_PRIMARY_PROVIDER=gemini`):
 *       1. Primary: Google Gemini (`@google/genai`, default `gemini-4-hydrogen`)
 *       2. Backup: OpenRouter (OpenAI-compatible API, default `nvidia/nemotron-3.5-super-vl:free`)
 * Returns failed primary attempt records in `attempts` so T3/T21 cost accounting logs them.
 */
export async function callNebulaModelWithBackup({
  prompt = '',
  systemInstruction = '',
  messages = null,
  model = null,
  backupModel = null,
  maxTokens = 700,
  temperature = 0.4,
  timeoutMs = 30_000,
  env = process.env,
  geminiClientImpl = null,
  fetchImpl = globalThis.fetch,
} = {}) {
  const attempts = [];
  const primaryProvider = resolvePrimaryLlmProvider(env);
  const geminiModel = String(model || env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  const openRouterModel = resolveNemotronBackupModel(env, backupModel);

  const runGemini = async () => {
    const started = performance.now();
    try {
      const gemini = await callGeminiTextIfConfigured({
        prompt,
        systemInstruction,
        messages,
        model: geminiModel,
        maxTokens,
        temperature,
        env,
        geminiClientImpl,
      });
      if (gemini && gemini.text) return gemini;
      if (gemini && !gemini.text) {
        attempts.push({
          provider: 'google-gemini',
          modelId: gemini.modelId,
          inputTokens: gemini.inputTokens,
          outputTokens: gemini.outputTokens,
          latencyMs: gemini.latencyMs,
          outcome: 'failed',
          error: 'Gemini returned empty text',
        });
      }
    } catch (err) {
      attempts.push({
        provider: 'google-gemini',
        modelId: geminiModel,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: Math.round(performance.now() - started),
        outcome: 'failed',
        error: String(err?.message || err || 'Gemini request failed').slice(0, 200),
      });
    }
    return null;
  };

  const runOpenRouter = async () => {
    const started = performance.now();
    try {
      const openRouter = await callOpenAiNemotronBackup({
        prompt,
        systemInstruction,
        messages,
        model: openRouterModel,
        maxTokens,
        temperature,
        timeoutMs,
        env,
        fetchImpl,
      });
      if (openRouter && openRouter.text) return openRouter;
      if (openRouter && !openRouter.text) {
        attempts.push({
          provider: 'openai-compat-nemotron',
          modelId: openRouter.modelId,
          inputTokens: openRouter.inputTokens,
          outputTokens: openRouter.outputTokens,
          latencyMs: openRouter.latencyMs,
          outcome: 'failed',
          error: 'OpenRouter Nemotron returned empty text',
        });
      }
    } catch (err) {
      attempts.push({
        provider: 'openai-compat-nemotron',
        modelId: openRouterModel,
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: Math.round(performance.now() - started),
        outcome: 'failed',
        error: String(err?.message || err || 'OpenRouter Nemotron request failed').slice(0, 200),
      });
    }
    return null;
  };

  const order = primaryProvider === 'openrouter' ? [runOpenRouter, runGemini] : [runGemini, runOpenRouter];

  const primaryRes = await order[0]();
  if (primaryRes) {
    return {
      ...primaryRes,
      ok: true,
      usedBackup: false,
      attempts,
    };
  }

  const backupRes = await order[1]();
  if (backupRes) {
    return {
      ...backupRes,
      ok: true,
      usedBackup: true,
      primaryError: attempts[0]?.error || null,
      attempts,
    };
  }

  return {
    ok: false,
    provider: null,
    modelId: null,
    text: '',
    inputTokens: 0,
    outputTokens: 0,
    latencyMs: 0,
    usedBackup: false,
    attempts,
  };
}
