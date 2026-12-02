/**
 * Space Mango FB-02 — 3-Zone Chat Build vs. Non-Build Intent Gate
 *
 * Zone 0 (non_build, <1ms, $0 tok): Questions, prose/content artifacts, single-record/memory/routine/share actions.
 * Reuse / Evolve checks: Structural modifications inside activeSpace -> explicit_evolve;
 *   high title/token overlap with existingSpaces -> reuse_existing.
 * Zone 1 (explicit_build, <1ms, $0 tok): Explicit creation verb + explicit app/workspace noun.
 * Zone 2 (grey_zone, <=250ms): Implicit multi-part life/work goals -> optional <=150-token Hydrogen router
 *   or deterministic heuristic returning 'offer_space_card'.
 */

import { ThinkingLevel } from '@google/genai';
import { callGeminiTextIfConfigured } from '../nebula-core/contracts.js';

const VALID_GREY_ZONE_INTENTS = new Set([
  'build_now',
  'offer_space_card',
  'evolve_current',
  'log_record',
  'chat_qa',
]);

const GREETING_OR_ACK_RE =
  /^(?:hi|hello|hey|yo|howdy|sup|good\s+(?:morning|afternoon|evening)|thanks|thank\s+you|thx|ok|okay|yes|yep|yeah|yup|sure|go\s+ahead|confirm|do\s+it|no|nope|nah|cancel|stop|never\s*mind)[.!?\s]*$/i;

const QUESTION_START_RE =
  /^(?:why|how|what|when|where|who|which|whom|whose|can\s+you\s+explain|could\s+you\s+explain|tell\s+me\s+(?:why|how)|explain\b|do\s+i\b|does\b|did\b|is\s+there\b|are\s+there\b|should\s+i\b|would\s+you\s+explain\b)/i;

const SPACE_DATA_TERM_RE =
  /\b(?:table|card|space|record|records|count|total|status|entries|data|field|column|view|budget|schedule|expiry|due|this)\b/i;

const PROSE_ARTIFACT_RE =
  /\b(?:draft|write|create|make|compose|generate|rewrite|give\s+me)\s+(?:an?\s+|the\s+|my\s+|some\s+)?(?:email|e-mail|message|reply|response|post|tweet|thread|poem|essay|article|blog|letter|memo|story|summary|recap|sql|query|regex|regular\s+expression|formula|script|code|snippet|caption|bio|pitch|cover\s+letter)\b/i;

const PROSE_WRITE_DIRECT_RE = /^(?:draft|write|compose|rewrite)\s+(?:to\s+|an?\s+|the\s+)/i;

const MEMORY_ACTION_RE =
  /^(?:please\s+)?(?:remember\s+that|keep\s+in\s+mind|forget\b|don'?t\s+forget)|\b(?:remember\s+that|forget\s+that|forget\s+my)\b/i;

const ROUTINE_ACTION_RE =
  /\b(?:every\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekday|weekend|day|week|month|morning|evening|night)|daily\s+at|weekly\s+on|schedule\s+a\s+routine)\b/i;

const SHARE_ACTION_RE =
  /\b(?:share\s+(?:this\s+|the\s+|my\s+)?(?:space|card|link)?\s*with|create\s+a?\s*share\s+link|make\s+a?\s*share\s+link|get\s+share\s+link|revoke\b|unshare\b)\b/i;

const SINGLE_RECORD_ACTION_RE =
  /\b(?:add|log|create|record|save|insert|make|delete|remove|update|complete|check\s+off)\s+(?:a|an|the|one|new|this)?\s*(?:task|row|item|expense|reminder|entry|record|todo|to-do)\b(?!\s+(?:tracker|planner|dashboard|hub|board|space|app|workspace|crm|ledger|studio|system)\b)/i;

const EXPLICIT_NEW_SPACE_RE = /\b(?:new|separate|another|brand[- ]new)\s+(?:space|workspace|app)\b/i;

const EVOLVE_STRUCTURAL_RE =
  /\b(?:add|insert|include|append|put|create|make|evolve|upgrade|update|reshape|move|remove)\b.*\b(?:view|tab|column|field|kanban|chart|calendar|timeline|gantt|gallery|filter|metric|kpi|widget|section|card|board)\b/i;

const EVOLVE_THIS_SPACE_RE =
  /\b(?:make|improve|upgrade|evolve|update|enhance)\s+(?:this|the|my|current)\s+(?:space|app|workspace)\b/i;

const EXPLICIT_BUILD_VERB_RE =
  /\b(?:build|building|create|creating|set\s+up|setting\s+up|spin\s+up|spinning\s+up|design|designing)\b/i;

const EXPLICIT_APP_NOUN_RE =
  /\b(?:space|app|tracker|planner|dashboard|hub|board|crm|workspace|ledger|studio)\b/i;

const IMPERATIVE_BUILD_ME_RE =
  /^(?:please\s+)?(?:build|make|create)\s+me\s+(?:a|an)?\s*[a-z0-9][a-z0-9\s'-]{2,}$/i;

const GREY_ZONE_PLAN_RE =
  /\b(?:make|build|create|put\s+together|help\s+me\s+(?:plan|organize|track|manage|sort)|plan|organize|moving\s+to|trip\s+to|preparing\s+for)\b.*\b(?:list|packing|itinerary|flights|visa|apartment|schedule|budget|checklist|wedding|move|renovation|meals|meal\s+plan|routine|tasks|goals|errands|groceries|expenses)\b/i;

const GENERIC_SPACE_STOPWORDS = new Set([
  'a', 'an', 'the', 'my', 'me', 'our', 'your', 'for', 'and', 'or', 'of', 'with', 'to', 'in', 'on', 'at', 'is', 'are',
  'build', 'create', 'make', 'set', 'up', 'spin', 'design', 'start', 'new', 'track', 'manage', 'organize', 'plan',
  'space', 'app', 'tracker', 'planner', 'dashboard', 'hub', 'board', 'crm', 'workspace', 'ledger', 'studio',
  'manager', 'system', 'ops', 'list', 'please', 'help', 'i', 'want', 'need',
]);

function tokenizeDomainWords(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !GENERIC_SPACE_STOPWORDS.has(w));
}

function findMatchingExistingSpace(prompt, existingSpaces = []) {
  if (!Array.isArray(existingSpaces) || existingSpaces.length === 0) return null;
  const promptTokens = new Set(tokenizeDomainWords(prompt));
  if (promptTokens.size === 0) return null;

  let best = null;
  let bestScore = 0;

  for (const sp of existingSpaces) {
    if (!sp || typeof sp !== 'object') continue;
    const spaceId = sp.id || sp.spaceId;
    const spaceName = String(sp.name || sp.title || '').trim();
    if (!spaceId || !spaceName) continue;

    const spaceTokens = new Set(tokenizeDomainWords(spaceName));
    if (spaceTokens.size === 0) continue;

    let overlap = 0;
    for (const t of promptTokens) {
      if (spaceTokens.has(t)) overlap += 1;
    }
    if (overlap === 0) continue;

    const coverage = overlap / Math.min(promptTokens.size, spaceTokens.size);
    const jaccard = overlap / (promptTokens.size + spaceTokens.size - overlap);
    const score = coverage * 0.7 + jaccard * 0.3;

    if (coverage >= 0.5 && score > bestScore) {
      bestScore = score;
      best = {
        matchedSpaceId: spaceId,
        matchedSpaceName: spaceName,
        score,
      };
    }
  }

  return best;
}

function isMultiPartLifeGoal(rawPrompt) {
  if (/^(?:hi|hello|hey|good\s+(?:morning|afternoon|evening))\b/i.test(rawPrompt) && !/[—:-].*,/.test(rawPrompt)) {
    return false;
  }
  const commaCount = (rawPrompt.match(/,/g) || []).length;
  if (commaCount >= 2) return true;
  if (/[—-].*,/.test(rawPrompt)) return true;
  if (GREY_ZONE_PLAN_RE.test(rawPrompt)) return true;
  return false;
}

async function runWithTimeout(promise, timeoutMs) {
  let timer = null;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('INTENT_GATE_TIMEOUT')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function classifyGreyZoneWithHydrogen({ prompt, activeSpace, existingSpaces, llmClassify, env, useLiveLlm }) {
  if (typeof llmClassify === 'function') {
    const raw = await runWithTimeout(
      Promise.resolve(
        llmClassify({
          prompt,
          activeSpace,
          existingSpaces,
          maxTokens: 150,
        })
      ),
      250
    );
    const candidate = typeof raw === 'string' ? raw.trim() : String(raw?.intent || '').trim();
    if (VALID_GREY_ZONE_INTENTS.has(candidate)) {
      return { intent: candidate, usedLlm: true };
    }
    return { intent: 'offer_space_card', usedLlm: false };
  }

  if (useLiveLlm && env?.GEMINI_API_KEY) {
    const sys = [
      'Classify the user message into ONE token from:',
      'build_now | offer_space_card | evolve_current | log_record | chat_qa',
      activeSpace ? `Active Space: "${activeSpace.name || activeSpace.id}"` : 'Active Space: none',
      'Reply with ONLY the single intent token.',
    ].join('\n');
    const res = await runWithTimeout(
      callGeminiTextIfConfigured({
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content: String(prompt).slice(0, 400) },
        ],
        maxTokens: 150,
        temperature: 0,
        thinkingLevel: ThinkingLevel.LOW,
        env,
      }),
      250
    );
    const token = String(res?.text || '').trim().toLowerCase().replace(/[^a-z_]/g, '');
    if (VALID_GREY_ZONE_INTENTS.has(token)) {
      return { intent: token, usedLlm: true };
    }
  }

  return { intent: 'offer_space_card', usedLlm: false };
}

/**
 * Classifies whether a Nebula chat turn should build a new Space, evolve an existing Space,
 * reuse an existing Space, offer a grey-zone Space suggestion card, or stay purely conversational.
 */
export async function classifyChatBuildIntent({
  prompt,
  activeSpace = null,
  existingSpaces = [],
  llmClassify = null,
  env = process.env,
  useLiveLlm = false,
} = {}) {
  const rawPrompt = String(prompt || '').trim();
  if (!rawPrompt || GREETING_OR_ACK_RE.test(rawPrompt)) {
    return {
      zone: 'non_build',
      intent: 'chat_qa',
      confidence: 1,
      reason: 'greeting_or_ack',
      usedLlm: false,
    };
  }

  // 1. Hard Disqualifiers (Zone 0: <1ms, $0 tok)
  if (rawPrompt.endsWith('?') || QUESTION_START_RE.test(rawPrompt)) {
    const isSpaceQuery = Boolean(activeSpace) && SPACE_DATA_TERM_RE.test(rawPrompt);
    return {
      zone: 'non_build',
      intent: isSpaceQuery ? 'space_query' : 'chat_qa',
      confidence: 0.99,
      reason: 'question',
      usedLlm: false,
    };
  }

  if (PROSE_ARTIFACT_RE.test(rawPrompt) || PROSE_WRITE_DIRECT_RE.test(rawPrompt)) {
    return {
      zone: 'non_build',
      intent: 'chat_qa',
      confidence: 0.99,
      reason: 'prose_artifact',
      usedLlm: false,
    };
  }

  if (MEMORY_ACTION_RE.test(rawPrompt)) {
    return {
      zone: 'non_build',
      intent: 'non_build',
      confidence: 0.98,
      reason: 'memory_action',
      usedLlm: false,
    };
  }

  if (ROUTINE_ACTION_RE.test(rawPrompt)) {
    return {
      zone: 'non_build',
      intent: 'non_build',
      confidence: 0.98,
      reason: 'routine_action',
      usedLlm: false,
    };
  }

  if (SHARE_ACTION_RE.test(rawPrompt)) {
    return {
      zone: 'non_build',
      intent: 'non_build',
      confidence: 0.98,
      reason: 'share_action',
      usedLlm: false,
    };
  }

  if (SINGLE_RECORD_ACTION_RE.test(rawPrompt)) {
    return {
      zone: 'non_build',
      intent: 'non_build',
      confidence: 0.97,
      reason: 'single_record_action',
      usedLlm: false,
    };
  }

  if (
    activeSpace &&
    /^(?:log|record|add)\s+(?:to\s+my\s+notes\b|(?!a\s+new\s+|an\s+|a\s+(?:kanban|view|tab|column|field|chart|calendar|timeline|gantt|gallery|filter|metric|kpi|widget|section|card|board)\b))/i.test(
      rawPrompt
    )
  ) {
    return {
      zone: 'non_build',
      intent: 'non_build',
      confidence: 0.95,
      reason: 'active_space_record_or_note',
      usedLlm: false,
    };
  }

  // 2. In-Space Structural Evolution Check
  const activeSpaceId = activeSpace?.id || activeSpace?.spaceId || null;
  if (activeSpaceId && !EXPLICIT_NEW_SPACE_RE.test(rawPrompt)) {
    const isStrongNewAppRequest =
      /^(?:please\s+)?(?:build|spin\s+up|design)\s+(?:me\s+)?(?:a|an|my)\s+.*(?:space|app|tracker|planner|dashboard|hub|crm|workspace|ledger|studio)\b/i.test(
        rawPrompt
      );
    if (!isStrongNewAppRequest && (EVOLVE_STRUCTURAL_RE.test(rawPrompt) || EVOLVE_THIS_SPACE_RE.test(rawPrompt))) {
      return {
        zone: 'explicit_evolve',
        intent: 'evolve_current',
        targetSpaceId: activeSpaceId,
        confidence: 0.95,
        reason: 'active_space_structural_edit',
        usedLlm: false,
      };
    }
  }

  // 3. Existing-Space Reuse Check (before creating duplicate Space)
  const hasBuildOrGoalSignal =
    (EXPLICIT_BUILD_VERB_RE.test(rawPrompt) && EXPLICIT_APP_NOUN_RE.test(rawPrompt)) ||
    /\b(?:track|manage|organize|monitor)\b/i.test(rawPrompt);

  if (hasBuildOrGoalSignal) {
    const matched = findMatchingExistingSpace(rawPrompt, existingSpaces);
    if (matched) {
      return {
        zone: 'reuse_existing',
        intent: 'offer_existing_space',
        matchedSpaceId: matched.matchedSpaceId,
        matchedSpaceName: matched.matchedSpaceName,
        confidence: 0.9,
        reason: 'existing_space_overlap',
        usedLlm: false,
      };
    }
  }

  // 4. Zone 1 — Explicit Build
  if (
    (EXPLICIT_BUILD_VERB_RE.test(rawPrompt) && EXPLICIT_APP_NOUN_RE.test(rawPrompt)) ||
    (IMPERATIVE_BUILD_ME_RE.test(rawPrompt) && !/\b(?:list|checklist|itinerary|schedule)\b/i.test(rawPrompt))
  ) {
    return {
      zone: 'explicit_build',
      intent: 'build_now',
      confidence: 0.95,
      reason: 'explicit_build_verb_and_noun',
      usedLlm: false,
    };
  }

  // 5. Zone 2 — Grey Zone (Implicit multi-part life/work goals)
  if (isMultiPartLifeGoal(rawPrompt)) {
    try {
      const grey = await classifyGreyZoneWithHydrogen({
        prompt: rawPrompt,
        activeSpace,
        existingSpaces,
        llmClassify,
        env,
        useLiveLlm,
      });
      return {
        zone: 'grey_zone',
        intent: grey.intent,
        confidence: 0.78,
        reason: 'implicit_multipart_goal',
        usedLlm: grey.usedLlm,
      };
    } catch {
      return {
        zone: 'grey_zone',
        intent: 'offer_space_card',
        confidence: 0.75,
        reason: 'implicit_multipart_goal',
        usedLlm: false,
      };
    }
  }

  return {
    zone: 'non_build',
    intent: 'chat_qa',
    confidence: 0.85,
    reason: 'conversational',
    usedLlm: false,
  };
}
