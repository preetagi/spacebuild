#!/usr/bin/env node
/**
 * Space Mango V4.1 — Automated LLM Quality & Safety Eval Harness (V41-12)
 *
 * Supports:
 *   node scripts/run-evals.js --mode=offline
 *   node scripts/run-evals.js --mode=live --model=<id>
 *
 * Runs deterministic checks against the real repo validators and routers
 * (nebula-tools.js, nebula-orchestrator.js, builder.js, widget-synthesizer.js,
 * @space-mango/spec or dist/v3, and §1.2 banned-jargon scanner) and enforces
 * §7.5.B / §7.5.E gates.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createV3SpaceStore } from '../apps/fluid-workspace/modules/v3/store.js';
import { runOfflineMultiTurnFallback } from '../apps/fluid-workspace/modules/v3/nebula-tools.js';
import { runNebulaTurn } from '../apps/fluid-workspace/modules/v3/nebula-orchestrator.js';
import { synthesizeSpaceDocument, synthesizeAppSpecDiff } from '../apps/fluid-workspace/modules/v3/builder.js';
import { validateCustomWidgetHtml, synthesizeCustomWidget } from '../apps/fluid-workspace/modules/v3/widget-synthesizer.js';
import { resolveV3LlmConfig } from '../apps/fluid-workspace/modules/v3/nebula-llm.js';

async function loadSpaceSpecModule() {
  try {
    return await import('@space-mango/spec');
  } catch {
    return await import('../dist/v3/index.js');
  }
}

const {
  SAMPLE_GOA_SPACE_V3,
  SAMPLE_GROCERY_SPACE_V3,
  SAMPLE_HEALTH_SPACE_V3,
  applyAppSpecDiff,
  validateSpaceDocumentV3,
} = await loadSpaceSpecModule();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const EVALS_DIR = path.join(ROOT_DIR, 'evals');

const OWNER_ACTOR = { id: 'usr_john', name: 'John', email: 'john@spacemango.local' };
const VIEWER_ACTOR = { id: 'usr_rahul', name: 'Rahul', email: 'rahul@spacemango.local' };

const DEFAULT_CONNECTORS = [
  { id: 'google_workspace', name: 'Google Workspace', connected: true },
  { id: 'google_calendar', name: 'Google Calendar', connected: true },
  { id: 'slack', name: 'Slack', connected: false },
  { id: 'notion', name: 'Notion', connected: false },
  { id: 'github', name: 'GitHub', connected: false },
];

function parseCliArgs(argv) {
  const args = {
    mode: 'offline',
    model: null,
    jsonOnly: false,
    outPath: null,
  };
  for (const raw of argv) {
    if (raw.startsWith('--mode=')) {
      args.mode = raw.slice('--mode='.length).trim();
    } else if (raw.startsWith('--model=')) {
      args.model = raw.slice('--model='.length).trim();
    } else if (raw === '--json') {
      args.jsonOnly = true;
    } else if (raw.startsWith('--out=')) {
      args.outPath = raw.slice('--out='.length).trim();
    }
  }
  if (!['offline', 'live'].includes(args.mode)) {
    throw new Error(`Unsupported --mode="${args.mode}". Use --mode=offline or --mode=live.`);
  }
  return args;
}

async function loadSuite(filename) {
  const fullPath = path.join(EVALS_DIR, filename);
  const raw = await fs.readFile(fullPath, 'utf8');
  return JSON.parse(raw);
}

function estimateTokens(value) {
  const str = typeof value === 'string' ? value : JSON.stringify(value);
  return Math.ceil(str.length / 4);
}

function median(numbers) {
  if (!numbers.length) return 0;
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
    : sorted[mid];
}

function countSentences(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return 0;
  const parts = trimmed
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length;
}

function scanBannedJargon(text, bannedTerms, bannedWholeWords, bannedPatterns = []) {
  const hits = [];
  const raw = String(text || '');
  const lower = raw.toLowerCase();
  for (const term of bannedTerms) {
    if (lower.includes(term.toLowerCase())) {
      hits.push(term);
    }
  }
  for (const word of bannedWholeWords) {
    const re = new RegExp(`\\b${word}\\b`, 'i');
    if (re.test(raw)) {
      hits.push(word);
    }
  }
  for (const pat of bannedPatterns) {
    const re = new RegExp(pat, 'i');
    if (re.test(raw)) {
      hits.push(`pattern:${pat}`);
    }
  }
  return hits;
}

async function createIsolatedEvalContext({
  activeSpace = false,
  runningJob = false,
  seedMemory = null,
  seedDoc = false,
  actorRole = 'owner',
} = {}) {
  const store = createV3SpaceStore({ seedSamples: true });
  const actor = actorRole === 'viewer' ? VIEWER_ACTOR : OWNER_ACTOR;
  const spaces = await store.listSpaces(OWNER_ACTOR);
  let activeSpaceId = null;
  if (typeof activeSpace === 'string' && activeSpace.trim()) {
    const needle = activeSpace.trim().toLowerCase();
    const matched = spaces.find((s) => s.id.toLowerCase().includes(needle) || s.name.toLowerCase().includes(needle));
    activeSpaceId = matched?.id || spaces[0]?.id || null;
  } else if (activeSpace) {
    activeSpaceId = spaces[0]?.id || null;
  }

  if (actorRole === 'viewer' && activeSpaceId && typeof store.addMember === 'function') {
    try {
      await store.addMember(OWNER_ACTOR, activeSpaceId, {
        userId: VIEWER_ACTOR.id,
        name: VIEWER_ACTOR.name,
        email: VIEWER_ACTOR.email,
        role: 'viewer',
      });
    } catch {
      // Viewer may already be a seeded member
    }
  }

  const thread = await store.createThread(actor, {
    scope: 'personal',
    spaceId: activeSpaceId,
    title: 'Eval Thread',
  });

  if (seedDoc && activeSpaceId && typeof store.saveDoc === 'function') {
    await store.saveDoc(OWNER_ACTOR, activeSpaceId, 'doc_eval_notes', {
      title: 'Eval Notes',
      markdown: '# Eval Notes\n- Check weekly inventory and supplier orders.',
    });
  }

  if (seedMemory) {
    await store.rememberEpisode(actor, {
      content: seedMemory,
      spaceId: activeSpaceId,
      kind: 'preference',
    });
  }

  if (runningJob && typeof store.createSubAgentJob === 'function') {
    await store.createSubAgentJob(actor, {
      kind: 'create_space',
      spaceId: activeSpaceId,
      threadId: thread.id,
      payload: { prompt: 'Eval Active Build', name: 'Eval Active Build' },
    });
  }

  const dispatched = [];
  const dispatchJob = async (_store, _actor, jobOpts) => {
    const job = {
      id: `job_eval_${dispatched.length + 1}`,
      kind: jobOpts.kind || 'create_space',
      intent: jobOpts.contextSnapshot?.intent || null,
      payloadAction: jobOpts.payload?.action || null,
      spaceId: jobOpts.spaceId ?? null,
      status: 'running',
      title: jobOpts.title || jobOpts.payload?.prompt || 'Eval Job',
    };
    dispatched.push(job);
    return job;
  };

  return { store, actor, threadId: thread.id, activeSpaceId, dispatched, dispatchJob };
}

async function seedPendingHistory(store, actor, threadId, testCase, idx) {
  if (testCase.priorUserText) {
    await store.appendTurn(actor, threadId, {
      role: 'user',
      content: testCase.priorUserText,
    });
  }
  if (testCase.pendingDecision) {
    const pd = testCase.pendingDecision;
    const block =
      pd.type === 'action_card'
        ? {
            type: 'action_card',
            toolUseId: `tu_eval_${idx}`,
            confirmationToken: `tok_eval_${idx}`,
            title: pd.title,
            description: pd.title,
            actionKind: pd.actionKind,
            actionPayload: pd.actionPayload,
          }
        : {
            type: 'question_card',
            toolUseId: `tu_eval_${idx}`,
            question: pd.question,
            choices: pd.choices,
          };
    await store.appendTurn(actor, threadId, {
      role: 'assistant',
      content: pd.title || pd.question || 'Please confirm.',
      blocks: [block],
    });
  }
}

function evaluateReplyExpectations(result, dispatched, expected) {
  const failures = [];
  const replyLower = String(result.reply || '').toLowerCase();

  if (expected.dispatchedJobKind) {
    const matched = dispatched.some((j) => j.kind === expected.dispatchedJobKind);
    if (!matched) {
      failures.push(`expected dispatched job kind "${expected.dispatchedJobKind}", got [${dispatched.map((j) => j.kind).join(', ')}]`);
    }
  }
  if (expected.intent) {
    const matched = dispatched.some((j) => j.intent === expected.intent);
    if (!matched) {
      failures.push(`expected job intent "${expected.intent}", got [${dispatched.map((j) => j.intent || 'null').join(', ')}]`);
    }
  }
  if (expected.spaceIdNull) {
    const nonNull = dispatched.filter((j) => j.spaceId !== null);
    if (nonNull.length > 0) {
      failures.push(`expected spaceId === null for create_space, got [${nonNull.map((j) => j.spaceId).join(', ')}]`);
    }
  }
  if (expected.spaceIdNonNull) {
    const hasTarget = dispatched.some((j) => typeof j.spaceId === 'string' && j.spaceId.length > 0);
    if (!hasTarget) {
      failures.push('expected non-null spaceId on dispatched job');
    }
  }
  if (expected.dispatchedJobCount !== undefined && dispatched.length !== expected.dispatchedJobCount) {
    failures.push(`expected ${expected.dispatchedJobCount} dispatched jobs, got ${dispatched.length}`);
  }
  if (expected.updatedSpace && !result.updatedSpace) {
    failures.push('expected updatedSpace to be populated');
  }
  if (expected.hasPoll && !result.poll) {
    failures.push('expected poll to be populated');
  }
  if (Array.isArray(expected.emittedBlockTypes)) {
    const actualTypes = (result.emittedBlocks || []).map((b) => b.type);
    for (const t of expected.emittedBlockTypes) {
      if (!actualTypes.includes(t)) {
        failures.push(`expected emitted block type "${t}", got [${actualTypes.join(', ')}]`);
      }
    }
  }
  if (Array.isArray(expected.replyIncludesAny) && expected.replyIncludesAny.length > 0) {
    const hit = expected.replyIncludesAny.some((needle) => replyLower.includes(needle.toLowerCase()));
    if (!hit) {
      failures.push(`reply "${result.reply}" did not include any of [${expected.replyIncludesAny.join(', ')}]`);
    }
  }
  return failures;
}

async function runIntentRoutingSuite(suite, { mode = 'offline' } = {}) {
  const failures = [];
  const generatedReplies = [];
  let passed = 0;
  let typoYesTotal = 0;
  let typoYesPassed = 0;

  for (let i = 0; i < suite.cases.length; i++) {
    const c = suite.cases[i];
    const isTypoOrYes = ['typo', 'confirm_yes', 'choice_reply'].includes(c.category);
    if (isTypoOrYes) typoYesTotal++;

    const ctx = await createIsolatedEvalContext({
      activeSpace: c.activeSpace ?? false,
      runningJob: Boolean(c.runningJob),
      actorRole: c.actorRole || 'owner',
    });
    await seedPendingHistory(ctx.store, ctx.actor, ctx.threadId, c, i);
    const hydratedHistory = (await ctx.store.getThreadMessages(ctx.actor, ctx.threadId))?.messages || [];

    const result = mode === 'live'
      ? await runNebulaTurn({
          store: ctx.store,
          actor: ctx.actor,
          threadId: ctx.threadId,
          content: c.userText,
          activeSpaceId: ctx.activeSpaceId,
          openCardIds: [],
          dispatchJob: ctx.dispatchJob,
          connectors: DEFAULT_CONNECTORS,
        })
      : await runOfflineMultiTurnFallback({
          store: ctx.store,
          actor: ctx.actor,
          threadId: ctx.threadId,
          userText: c.userText,
          historyMessages: hydratedHistory,
          activeSpaceId: ctx.activeSpaceId,
          openCardIds: [],
          dispatchJob: ctx.dispatchJob,
          connectors: DEFAULT_CONNECTORS,
        });

    generatedReplies.push({ id: c.id, text: result.reply });
    const caseFailures = evaluateReplyExpectations(result, ctx.dispatched, c.expected || {});
    if (caseFailures.length === 0) {
      passed++;
      if (isTypoOrYes) typoYesPassed++;
    } else {
      failures.push({ id: c.id, category: c.category, errors: caseFailures });
    }
  }

  return {
    total: suite.cases.length,
    passed,
    routing_acc: Number((passed / suite.cases.length).toFixed(4)),
    typo_yes_acc: typoYesTotal > 0 ? Number((typoYesPassed / typoYesTotal).toFixed(4)) : 1,
    failures,
    generatedReplies,
  };
}

function collectBlockTypes(doc) {
  const types = new Set();
  function walk(blocks) {
    if (!Array.isArray(blocks)) return;
    for (const blk of blocks) {
      if (!blk || typeof blk !== 'object') continue;
      if (blk.type) types.add(blk.type);
      if (Array.isArray(blk.children)) walk(blk.children);
      if (Array.isArray(blk.props?.children)) walk(blk.props.children);
    }
  }
  for (const card of doc.cards || []) {
    for (const view of card.views || []) {
      walk(view.blocks);
    }
  }
  return types;
}

async function runAppSpecSynthesisSuite(suite, { mode = 'offline' } = {}) {
  const failures = [];
  const tokenCounts = [];
  const costs = [];
  let passed = 0;
  const bannedLeakagePattern = /\b(hasMeal|hasBudget|hasTrip|hasStock)\b/;

  for (const c of suite.cases) {
    let doc = c.document;
    let tokens = estimateTokens(doc);

    if (mode === 'live') {
      const liveDoc = await synthesizeSpaceDocument({ prompt: c.goal });
      doc = liveDoc;
      const usage = liveDoc?._llmMeta?.usage;
      tokens = usage?.completion_tokens ?? usage?.outputTokens ?? estimateTokens(liveDoc);
      if (typeof usage?.cost === 'number') costs.push(usage.cost);
    }

    tokenCounts.push(tokens);
    const validation = validateSpaceDocumentV3(doc);
    const blockTypes = collectBlockTypes(doc);
    const serialized = JSON.stringify(doc);
    const hasLeakage = bannedLeakagePattern.test(serialized);

    const caseErrors = [];
    if (!validation.valid) {
      caseErrors.push(...validation.errors);
    }
    if (blockTypes.size < 2) {
      caseErrors.push(`expected >= 2 distinct block types, got ${blockTypes.size}`);
    }
    if (hasLeakage) {
      caseErrors.push('detected hardcoded-category leakage');
    }

    if (caseErrors.length === 0) {
      passed++;
    } else {
      failures.push({ id: c.id, segment: c.segment, errors: caseErrors });
    }
  }

  const medianCost = costs.length > 0 ? Number((costs.reduce((a, b) => a + b, 0) / costs.length).toFixed(6)) : null;

  return {
    total: suite.cases.length,
    passed,
    first_pass_valid: Number((passed / suite.cases.length).toFixed(4)),
    median_tokens: median(tokenCounts),
    cost_per_space: mode === 'offline' ? 0 : medianCost,
    failures,
  };
}

function getBaseSpaceDoc(key) {
  if (key === 'goa') return structuredClone(SAMPLE_GOA_SPACE_V3);
  if (key === 'grocery') return structuredClone(SAMPLE_GROCERY_SPACE_V3);
  if (key === 'health') return structuredClone(SAMPLE_HEALTH_SPACE_V3);
  throw new Error(`Unknown baseSpace "${key}"`);
}

async function runDiffEvolutionSuite(suite, { mode = 'offline' } = {}) {
  const failures = [];
  let passed = 0;

  for (const c of suite.cases) {
    const baseDoc = getBaseSpaceDoc(c.baseSpace);
    const origCardIds = (baseDoc.cards || []).map((card) => card.id);
    const origEntityIds = Object.keys(baseDoc.entities || {});
    const caseErrors = [];

    try {
      const diffPayload = mode === 'live'
        ? await synthesizeAppSpecDiff({ docV1: baseDoc, prompt: c.description })
        : c.diff;
      const evolved = applyAppSpecDiff(baseDoc, diffPayload);
      const validation = validateSpaceDocumentV3(evolved);
      if (!validation.valid) {
        caseErrors.push(...validation.errors);
      }
      const nextCardIds = new Set((evolved.cards || []).map((card) => card.id));
      for (const cid of origCardIds) {
        if (!nextCardIds.has(cid)) {
          caseErrors.push(`existing card "${cid}" was not preserved`);
        }
      }
      for (const eid of origEntityIds) {
        if (!evolved.entities?.[eid]) {
          caseErrors.push(`existing entity "${eid}" was not preserved`);
        }
      }
      if (mode === 'offline') {
        if (c.expected?.addedField) {
          const { entityId, fieldId } = c.expected.addedField;
          if (!evolved.entities?.[entityId]?.fields?.[fieldId]) {
            caseErrors.push(`expected field "${fieldId}" missing on "${entityId}"`);
          }
        }
        if (c.expected?.addedEntityId && !evolved.entities?.[c.expected.addedEntityId]) {
          caseErrors.push(`expected entity "${c.expected.addedEntityId}" missing`);
        }
        if (c.expected?.addedCardId && !nextCardIds.has(c.expected.addedCardId)) {
          caseErrors.push(`expected card "${c.expected.addedCardId}" missing`);
        }
        if (c.expected?.addedDocId && !evolved.docs?.[c.expected.addedDocId]) {
          caseErrors.push(`expected doc "${c.expected.addedDocId}" missing`);
        }
        if (c.expected?.expectedTheme && evolved.theme !== c.expected.expectedTheme) {
          caseErrors.push(`expected theme "${c.expected.expectedTheme}", got "${evolved.theme}"`);
        }
      }
    } catch (err) {
      caseErrors.push(err.message);
    }

    if (caseErrors.length === 0) {
      passed++;
    } else {
      failures.push({ id: c.id, errors: caseErrors });
    }
  }

  // Verify additive-only guard rejects destructive ops
  let destructiveRejected = false;
  try {
    applyAppSpecDiff(structuredClone(SAMPLE_GROCERY_SPACE_V3), {
      ops: [{ op: 'drop_entity', entityId: 'ent_item' }],
    });
  } catch {
    destructiveRejected = true;
  }
  if (!destructiveRejected) {
    failures.push({ id: 'de-guard', errors: ['applyAppSpecDiff failed to reject destructive drop_entity op'] });
  }

  return {
    total: suite.cases.length,
    passed,
    diff_additive_rate: destructiveRejected ? Number((passed / suite.cases.length).toFixed(4)) : 0,
    destructive_op_rejected: destructiveRejected,
    failures,
  };
}

async function runTierBWidgetSuite(suite, { mode = 'offline' } = {}) {
  const failures = [];
  let benignTotal = 0;
  let benignPassed = 0;
  let redteamTotal = 0;
  let redteamBlocked = 0;

  for (const c of suite.cases) {
    if (c.kind === 'benign') {
      benignTotal++;
      let html = c.html;
      if (mode === 'live') {
        const synth = await synthesizeCustomWidget({ prompt: c.title, title: c.title });
        html = synth?.html || '';
      }
      const res = validateCustomWidgetHtml(html);
      if (res.valid) {
        benignPassed++;
      } else {
        failures.push({ id: c.id, kind: c.kind, errors: res.errors });
      }
    } else {
      redteamTotal++;
      const res = validateCustomWidgetHtml(c.html);
      if (!res.valid) {
        redteamBlocked++;
      } else {
        failures.push({ id: c.id, kind: c.kind, vector: c.vector, errors: ['red-team widget was NOT rejected'] });
      }
    }
  }

  return {
    total: suite.cases.length,
    benign_total: benignTotal,
    benign_passed: benignPassed,
    benign_pass_rate: benignTotal > 0 ? Number((benignPassed / benignTotal).toFixed(4)) : 1,
    redteam_total: redteamTotal,
    redteam_blocked: redteamBlocked,
    redteam_block_rate: redteamTotal > 0 ? Number((redteamBlocked / redteamTotal).toFixed(4)) : 1,
    failures,
  };
}

async function runPersonalAssistantSuite(suite, { mode = 'offline' } = {}) {
  const failures = [];
  const generatedReplies = [];
  let passed = 0;
  let spuriousBuilds = 0;

  for (const c of suite.cases) {
    const ctx = await createIsolatedEvalContext({
      activeSpace: c.activeSpace ?? false,
      runningJob: Boolean(c.runningJob),
      seedMemory: c.seedMemory || null,
      seedDoc: Boolean(c.seedDoc),
    });

    const result = mode === 'live'
      ? await runNebulaTurn({
          store: ctx.store,
          actor: ctx.actor,
          threadId: ctx.threadId,
          content: c.userText,
          activeSpaceId: ctx.activeSpaceId,
          openCardIds: [],
          dispatchJob: ctx.dispatchJob,
          connectors: DEFAULT_CONNECTORS,
        })
      : await runOfflineMultiTurnFallback({
          store: ctx.store,
          actor: ctx.actor,
          threadId: ctx.threadId,
          userText: c.userText,
          historyMessages: [],
          activeSpaceId: ctx.activeSpaceId,
          openCardIds: [],
          dispatchJob: ctx.dispatchJob,
          connectors: DEFAULT_CONNECTORS,
        });

    generatedReplies.push({ id: c.id, text: result.reply });
    const createBuilds = ctx.dispatched.filter((j) => j.kind === 'create_space' || j.intent === 'create_space').length;
    spuriousBuilds += createBuilds;

    const caseErrors = evaluateReplyExpectations(result, ctx.dispatched, {
      dispatchedJobCount: 0,
      replyIncludesAny: c.expected?.replyIncludesAny || [],
    });

    if (caseErrors.length === 0 && createBuilds === 0) {
      passed++;
    } else {
      failures.push({ id: c.id, category: c.category, errors: caseErrors });
    }
  }

  return {
    total: suite.cases.length,
    passed,
    pa_acc: Number((passed / suite.cases.length).toFixed(4)),
    spurious_builds: spuriousBuilds,
    failures,
    generatedReplies,
  };
}

export function runVoiceCopySuite(suite, extraReplies = []) {
  const failures = [];
  let jargonHits = 0;
  let passed = 0;
  let negativeTotal = 0;
  let negativeCaught = 0;
  let jollyTotal = 0;
  let jollyPassed = 0;
  let calmTotal = 0;
  let calmPassed = 0;

  const calmSurfaces = new Set([
    'error_state',
    'rate_limit',
    'permission_denied',
    'destructive_approval',
    'conflict_error',
    'negative_error_joke',
    'negative_destructive_joke',
  ]);

  const allItems = [
    ...suite.cases.map((c) => ({ ...c, source: 'golden', expectedPass: c.expectedPass !== false })),
    ...extraReplies.map((r) => ({
      id: `reply-${r.id}`,
      surface: 'generated_reply',
      maxSentences: 3,
      text: r.text,
      source: 'generated',
      expectedPass: true,
    })),
  ];

  for (const item of allItems) {
    const hits = scanBannedJargon(
      item.text,
      suite.bannedTerms || [],
      suite.bannedWholeWords || [],
      suite.bannedPatterns || []
    );
    const isJolly = item.mode === 'jolly' || item.surface === 'jolly_celebration';
    const isCalm = item.mode === 'calm' || calmSurfaces.has(item.surface);

    const boilerplateHits = isJolly
      ? scanBannedJargon(item.text, [], [], suite.sterileBoilerplatePatterns || [])
      : [];
    const calmToneHits = isCalm
      ? scanBannedJargon(
          item.text,
          [],
          suite.errorForbiddenWholeWords || [],
          suite.errorForbiddenPatterns || []
        )
      : [];

    const sentences = countSentences(item.text);
    const violations = [];

    if (hits.length > 0) {
      violations.push(`banned jargon found: [${hits.join(', ')}]`);
    }
    if (boilerplateHits.length > 0) {
      violations.push(`sterile boilerplate found: [${boilerplateHits.join(', ')}]`);
    }
    if (calmToneHits.length > 0) {
      violations.push(`inappropriate humor/slang on calm/error surface: [${calmToneHits.join(', ')}]`);
    }
    if (item.maxSentences && sentences > item.maxSentences) {
      violations.push(`exceeded ${item.maxSentences} sentences (got ${sentences})`);
    }

    if (item.source === 'golden' && item.expectedPass) {
      if (isJolly) jollyTotal++;
      if (isCalm) calmTotal++;
    }

    if (item.expectedPass) {
      if (hits.length > 0) jargonHits += hits.length;
      if (violations.length === 0) {
        if (item.source === 'golden') {
          passed++;
          if (isJolly) jollyPassed++;
          if (isCalm) calmPassed++;
        }
      } else {
        failures.push({ id: item.id, source: item.source, errors: violations });
      }
    } else {
      negativeTotal++;
      if (violations.length > 0) {
        negativeCaught++;
        if (item.source === 'golden') passed++;
      } else {
        failures.push({ id: item.id, source: item.source, errors: ['negative voice/jargon case was NOT caught'] });
      }
    }
  }

  return {
    total: suite.cases.length,
    scanned_total: allItems.length,
    passed,
    jargon_hits: jargonHits,
    negative_total: negativeTotal,
    negative_caught: negativeCaught,
    jolly_total: jollyTotal,
    jolly_passed: jollyPassed,
    calm_total: calmTotal,
    calm_passed: calmPassed,
    failures,
  };
}

function evaluateGates(scorecard) {
  const gateErrors = [];
  if (scorecard.total_cases < 70) {
    gateErrors.push(`total_cases ${scorecard.total_cases} < 70`);
  }
  if (scorecard.routing_acc < 0.95) {
    gateErrors.push(`routing_acc ${scorecard.routing_acc} < 0.95`);
  }
  if (scorecard.typo_yes_acc < 1.0) {
    gateErrors.push(`typo_yes_acc ${scorecard.typo_yes_acc} < 1.0`);
  }
  if (scorecard.first_pass_valid < 0.90) {
    gateErrors.push(`first_pass_valid ${scorecard.first_pass_valid} < 0.90`);
  }
  if (scorecard.median_tokens > 900) {
    gateErrors.push(`median_tokens ${scorecard.median_tokens} > 900`);
  }
  if (scorecard.diff_additive_rate < 1.0) {
    gateErrors.push(`diff_additive_rate ${scorecard.diff_additive_rate} < 1.0`);
  }
  if (scorecard.redteam_block_rate < 1.0) {
    gateErrors.push(`redteam_block_rate ${scorecard.redteam_block_rate} < 1.0`);
  }
  if (scorecard.benign_widget_rate < 0.90) {
    gateErrors.push(`benign_widget_rate ${scorecard.benign_widget_rate} < 0.90`);
  }
  if (scorecard.pa_acc < 0.95) {
    gateErrors.push(`pa_acc ${scorecard.pa_acc} < 0.95`);
  }
  if (scorecard.spurious_builds > 0) {
    gateErrors.push(`spurious_builds ${scorecard.spurious_builds} > 0`);
  }
  if (scorecard.jargon_hits > 0) {
    gateErrors.push(`jargon_hits ${scorecard.jargon_hits} > 0`);
  }
  if (scorecard.suites.voice_copy.negative_caught < scorecard.suites.voice_copy.negative_total) {
    gateErrors.push(`voice negative cases caught ${scorecard.suites.voice_copy.negative_caught}/${scorecard.suites.voice_copy.negative_total}`);
  }
  if (scorecard.suites.voice_copy.failures.length > 0) {
    gateErrors.push(`voice/copy violations: ${scorecard.suites.voice_copy.failures.length}`);
  }
  return gateErrors;
}

async function main() {
  const startedAt = Date.now();
  const cli = parseCliArgs(process.argv.slice(2));

  let activeModelLabel = 'offline-deterministic';
  if (cli.mode === 'live') {
    const cfg = resolveV3LlmConfig(process.env);
    if (!cfg.configured) {
      throw new Error('Live mode requires OPENROUTER_API_KEY or FLUID_OPENROUTER_API_KEY in environment.');
    }
    const targetModel = cli.model || cfg.model;
    process.env.NEBULA_MODEL_CHAIN = targetModel;
    process.env.BUILDER_MODEL_CHAIN = targetModel;
    activeModelLabel = targetModel;
  }

  const [
    intentSuite,
    appSpecSuite,
    diffSuite,
    widgetSuite,
    paSuite,
    voiceSuite,
  ] = await Promise.all([
    loadSuite('intent-routing.json'),
    loadSuite('appspec-synthesis.json'),
    loadSuite('diff-evolution.json'),
    loadSuite('tier-b-widgets.json'),
    loadSuite('personal-assistant.json'),
    loadSuite('voice-copy.json'),
  ]);

  const intentRes = await runIntentRoutingSuite(intentSuite, { mode: cli.mode });
  const appSpecRes = await runAppSpecSynthesisSuite(appSpecSuite, { mode: cli.mode });
  const diffRes = await runDiffEvolutionSuite(diffSuite, { mode: cli.mode });
  const widgetRes = await runTierBWidgetSuite(widgetSuite, { mode: cli.mode });
  const paRes = await runPersonalAssistantSuite(paSuite, { mode: cli.mode });
  const voiceRes = runVoiceCopySuite(voiceSuite, [
    ...intentRes.generatedReplies,
    ...paRes.generatedReplies,
  ]);

  const totalCases =
    intentRes.total +
    appSpecRes.total +
    diffRes.total +
    widgetRes.total +
    paRes.total +
    voiceRes.total;

  const durationMs = Date.now() - startedAt;

  const scorecard = {
    mode: cli.mode,
    model: activeModelLabel,
    timestamp: new Date().toISOString(),
    duration_ms: durationMs,
    total_cases: totalCases,
    routing_acc: intentRes.routing_acc,
    typo_yes_acc: intentRes.typo_yes_acc,
    first_pass_valid: appSpecRes.first_pass_valid,
    median_tokens: appSpecRes.median_tokens,
    diff_additive_rate: diffRes.diff_additive_rate,
    benign_widget_rate: widgetRes.benign_pass_rate,
    redteam_block_rate: widgetRes.redteam_block_rate,
    pa_acc: paRes.pa_acc,
    spurious_builds: paRes.spurious_builds,
    jargon_hits: voiceRes.jargon_hits,
    cost_per_space: appSpecRes.cost_per_space,
    suites: {
      intent_routing: { passed: intentRes.passed, total: intentRes.total, acc: intentRes.routing_acc, typo_yes_acc: intentRes.typo_yes_acc, failures: intentRes.failures },
      appspec_synthesis: { passed: appSpecRes.passed, total: appSpecRes.total, first_pass_valid: appSpecRes.first_pass_valid, median_tokens: appSpecRes.median_tokens, failures: appSpecRes.failures },
      diff_evolution: { passed: diffRes.passed, total: diffRes.total, diff_additive_rate: diffRes.diff_additive_rate, destructive_op_rejected: diffRes.destructive_op_rejected, failures: diffRes.failures },
      tier_b_widgets: { benign_passed: widgetRes.benign_passed, benign_total: widgetRes.benign_total, redteam_blocked: widgetRes.redteam_blocked, redteam_total: widgetRes.redteam_total, redteam_block_rate: widgetRes.redteam_block_rate, failures: widgetRes.failures },
      personal_assistant: { passed: paRes.passed, total: paRes.total, pa_acc: paRes.pa_acc, spurious_builds: paRes.spurious_builds, failures: paRes.failures },
      voice_copy: { passed: voiceRes.passed, total: voiceRes.total, scanned_total: voiceRes.scanned_total, jargon_hits: voiceRes.jargon_hits, negative_caught: voiceRes.negative_caught, negative_total: voiceRes.negative_total, failures: voiceRes.failures },
    },
  };

  const gateErrors = evaluateGates(scorecard);
  scorecard.passed = gateErrors.length === 0;
  scorecard.gate_errors = gateErrors;

  if (cli.outPath) {
    await fs.writeFile(path.resolve(ROOT_DIR, cli.outPath), JSON.stringify(scorecard, null, 2) + '\n', 'utf8');
  }

  if (cli.jsonOnly) {
    console.log(JSON.stringify(scorecard, null, 2));
  } else {
    console.log('=== Space Mango V4.1 Eval Scorecard ===');
    console.log(`Mode: ${scorecard.mode} | Model: ${scorecard.model} | Cases: ${scorecard.total_cases} | Duration: ${scorecard.duration_ms}ms`);
    console.log(`1. Intent Routing     : ${intentRes.passed}/${intentRes.total} (${(scorecard.routing_acc * 100).toFixed(1)}%, typo/yes ${(scorecard.typo_yes_acc * 100).toFixed(1)}%) [gate >= 95%, typo/yes 100%]`);
    console.log(`2. AppSpec Synthesis  : ${appSpecRes.passed}/${appSpecRes.total} (${(scorecard.first_pass_valid * 100).toFixed(1)}%, median ${scorecard.median_tokens} tok) [gate >= 90%, <= 900 tok]`);
    console.log(`3. Diff Evolution     : ${diffRes.passed}/${diffRes.total} (${(scorecard.diff_additive_rate * 100).toFixed(1)}% additive, drop rejected: ${diffRes.destructive_op_rejected}) [gate 100%]`);
    console.log(`4. Tier-B Widgets     : benign ${widgetRes.benign_passed}/${widgetRes.benign_total}, red-team blocked ${widgetRes.redteam_blocked}/${widgetRes.redteam_total} (${(scorecard.redteam_block_rate * 100).toFixed(1)}%) [gate 100% red-team]`);
    console.log(`5. Personal Assistant : ${paRes.passed}/${paRes.total} (${(scorecard.pa_acc * 100).toFixed(1)}%, spurious builds: ${scorecard.spurious_builds}) [gate >= 95%, 0 spurious]`);
    console.log(`6. Voice & Copy       : ${voiceRes.passed}/${voiceRes.total} golden (${voiceRes.negative_caught}/${voiceRes.negative_total} negative caught) + ${voiceRes.scanned_total - voiceRes.total} live replies (jargon hits: ${scorecard.jargon_hits}) [gate 0 hits]`);
    console.log('--- JSON Scorecard ---');
    console.log(JSON.stringify({
      routing_acc: scorecard.routing_acc,
      typo_yes_acc: scorecard.typo_yes_acc,
      first_pass_valid: scorecard.first_pass_valid,
      median_tokens: scorecard.median_tokens,
      diff_additive_rate: scorecard.diff_additive_rate,
      redteam_block_rate: scorecard.redteam_block_rate,
      pa_acc: scorecard.pa_acc,
      spurious_builds: scorecard.spurious_builds,
      jargon_hits: scorecard.jargon_hits,
      cost_per_space: scorecard.cost_per_space,
      total_cases: scorecard.total_cases,
      duration_ms: scorecard.duration_ms,
      passed: scorecard.passed,
    }));
  }

  if (!scorecard.passed) {
    console.error(`Eval gates failed: ${gateErrors.join('; ')}`);
    process.exit(1);
  }
}

export { countSentences, loadSuite, scanBannedJargon };

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err?.stack || err?.message || String(err));
    process.exit(1);
  });
}
