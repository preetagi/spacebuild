import crypto from 'node:crypto';
import { streamText, stepCountIs } from 'ai';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import {
  DEFAULT_NEBULA_TIMEOUT_MS,
  executeWithModelFallback,
  resolveV3LlmConfig,
} from './nebula-llm.js';
import {
  dispatchSubAgentJob,
  abortRunningJob,
  resolveTelemetryPool,
  recordAiUsageToPostgres,
} from './subagent-runtime.js';
import { getOrCreateAutoOntology } from '../ontology-runtime/auto-ontology.js';
import {
  createNebulaToolset,
  execManageDesk,
  runOfflineMultiTurnFallback,
  tryOfflineCanvasCommand,
} from './nebula-tools.js';
import { V3StoreError } from './store.js';
import { classifyChatBuildIntent } from './intent-gate.js';
import {
  extractMemoryCandidatesFromText,
  recallUnifiedContext,
  rememberUnifiedFact,
} from '../nebula-core/contextual-memory.js';
import { createNebulaCoreStore } from '../nebula-core/store.js';
import { createEphemeralStore } from './ephemeral-store.js';

const activeTurns = new Map();

function makeId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

const TOOL_LABELS = {
  create_space: { label: 'Create Space', loadingLabel: 'Shaping your new Space…' },
  evolve_space: { label: 'Update Space', loadingLabel: 'Adding updates to your Space…' },
  create_custom_widget: { label: 'Build Interactive Card', loadingLabel: 'Building your interactive Card…' },
  upsert_records: { label: 'Save Entry', loadingLabel: 'Saving entry…' },
  query_records: { label: 'Check Entries', loadingLabel: 'Checking your entries…' },
  edit_living_doc: { label: 'Update Notes', loadingLabel: 'Updating notes…' },
  propose_action: { label: 'Confirm Action', loadingLabel: 'Preparing confirmation…' },
  ask_clarification: { label: 'Ask Question', loadingLabel: 'Preparing options…' },
  manage_desk: { label: 'Update View', loadingLabel: 'Updating your Space view…' },
  create_poll: { label: 'Create Poll', loadingLabel: 'Creating team poll…' },
  manage_jobs: { label: 'Check Progress', loadingLabel: 'Checking active builds…' },
  search_my_spaces: { label: 'Search Spaces', loadingLabel: 'Checking across your Spaces…' },
  manage_memory: { label: 'Memory', loadingLabel: 'Checking your memory…' },
  query_connector: { label: 'Check Tool', loadingLabel: 'Checking connected tool…' },
};

function getToolLabels(toolName) {
  return TOOL_LABELS[toolName] || { label: 'Working', loadingLabel: 'Working on that…' };
}

function summarizeMessageForPrompt(msg, { compactToolResults = false } = {}) {
  const blocks = Array.isArray(msg?.blocks) ? msg.blocks : Array.isArray(msg?.blocksJson) ? msg.blocksJson : [];
  const notes = [];
  for (const blk of blocks) {
    if (!blk || !blk.type) continue;
    if (blk.type === 'tool_result') {
      const rawSummary = String(blk.summary || blk.message || '').replace(/\s+/g, ' ').trim();
      if (compactToolResults) {
        const oneLine = (rawSummary || 'completed').slice(0, 80);
        notes.push(`[${blk.toolName || 'tool'}: ${oneLine}]`);
      } else if (rawSummary) {
        const body = blk.result ? ` — ${String(typeof blk.result === 'string' ? blk.result : JSON.stringify(blk.result)).slice(0, 280)}` : '';
        notes.push(`[Done: ${rawSummary}${body}]`);
      }
    } else if (blk.type === 'action_card') {
      if (blk.decision) {
        notes.push(`[Confirmation "${blk.title}": ${blk.decision.outcome}]`);
      } else {
        notes.push(`[Pending confirmation "${blk.title}" (${blk.actionKind}): ${blk.description} — confirmable if user says yes]`);
      }
    } else if (blk.type === 'question_card') {
      const choiceList = (blk.choices || []).map((c) => c.label).join(', ');
      if (blk.selectedChoiceId || blk.decision) {
        notes.push(`[Question "${blk.question}": answered ${blk.selectedChoiceId || blk.decision?.outcome}]`);
      } else {
        notes.push(`[Pending question "${blk.question}" choices: ${choiceList}]`);
      }
    } else if (blk.type === 'build_card') {
      notes.push(`[Build "${blk.title}": ${blk.status}${blk.spaceId ? ` (${blk.spaceId})` : ''}]`);
    } else if (blk.type === 'poll_card') {
      notes.push(`[Poll ${blk.pollId} in ${blk.spaceId}]`);
    }
  }
  const text = String(msg?.content || '').trim();
  if (notes.length === 0) return text;
  return text ? `${text}\n${notes.join('\n')}` : notes.join('\n');
}

export function buildSdkHistory(historyMessages, userText) {
  const recent = (Array.isArray(historyMessages) ? historyMessages : []).slice(-20);
  // Count user turns from the end so resolved tool_result bodies > 3 turns old are compacted
  let userTurnsSeenFromEnd = 0;
  const compactFlags = new Array(recent.length).fill(false);
  for (let i = recent.length - 1; i >= 0; i--) {
    if (recent[i]?.role === 'user') userTurnsSeenFromEnd++;
    if (userTurnsSeenFromEnd > 3) {
      compactFlags[i] = true;
    }
  }

  const out = [];
  for (let i = 0; i < recent.length; i++) {
    const m = recent[i];
    const role = m?.role === 'assistant' ? 'assistant' : 'user';
    const text = summarizeMessageForPrompt(m, { compactToolResults: compactFlags[i] });
    if (!text) continue;
    if (out.length > 0 && out[out.length - 1].role === role) {
      out[out.length - 1].content = `${out[out.length - 1].content}\n${text}`;
    } else {
      out.push({ role, content: text });
    }
  }
  if (out.length > 0 && out[out.length - 1].role === 'user') {
    out[out.length - 1].content = `${out[out.length - 1].content}\n${userText}`;
  } else {
    out.push({ role: 'user', content: userText });
  }
  return out;
}

/**
 * Builds a compact ~150-token outline of a SpaceDocument (Card titles/IDs,
 * Entity/field names, Doc titles/IDs) without dumping full JSON.
 */
export function buildSpaceOutline(doc, maxChars = 600) {
  if (!doc || typeof doc !== 'object') return '';
  const parts = [];

  const cards = Array.isArray(doc.cards) ? doc.cards : [];
  if (cards.length > 0) {
    const cardList = cards
      .slice(0, 10)
      .map((c) => `${c.id}:"${String(c.title || 'Card').slice(0, 28)}"`)
      .join(', ');
    parts.push(`Cards(${cards.length}): ${cardList}`);
  }

  const entities = Object.entries(doc.entities || {});
  if (entities.length > 0) {
    const entList = entities
      .slice(0, 8)
      .map(([eid, ent]) => {
        const fields = Object.entries(ent.fields || {})
          .slice(0, 5)
          .map(([fid, f]) => `${fid}:${f.type || 'text'}`)
          .join(',');
        return `${eid}("${String(ent.label || eid).slice(0, 22)}")[${fields}]`;
      })
      .join('; ');
    parts.push(`Entities(${entities.length}): ${entList}`);
  }

  const docs = Object.entries(doc.docs || {});
  if (docs.length > 0) {
    const docList = docs
      .slice(0, 5)
      .map(([did, d]) => `${did}:"${String(d.title || 'Notes').slice(0, 24)}"`)
      .join(', ');
    parts.push(`Docs(${docs.length}): ${docList}`);
  }

  const outline = parts.join('\n');
  return outline.length > maxChars ? `${outline.slice(0, maxChars - 1)}…` : outline;
}

export function buildActiveDeskContext({
  activeSpaceDetail,
  openCardIds,
  activeCardId,
  activeViewId,
  runningJobs,
  memoryPrinciples,
  connectors,
  existingSpaces = [],
  ontologyMatches = [],
  layoutMode = 'sidebar',
  canvasContext = null,
  timestamp = null,
}) {
  const lines = ['=== ACTIVE_DESK_CONTEXT (Currently Open Screen — use ONLY when user refers to the open Space) ==='];
  lines.push(`Layout Mode: ${layoutMode === 'canvas' ? 'canvas' : 'sidebar'}`);

  if (!activeSpaceDetail?.space) {
    lines.push('Viewing: Home desk (no open Space).');
  } else {
    const doc = activeSpaceDetail.document || {};
    const space = activeSpaceDetail.space;
    lines.push(`Viewing: "${doc.name || space.name || 'Space'}" (${space.id})`);
    lines.push(`Open Space ID: ${space.id}`);
    lines.push(`Open Space Name: "${doc.name || space.name || 'Space'}"`);
    lines.push(`Viewer Role: ${space.role || 'owner'}`);
    lines.push(`Open Cards: ${(openCardIds || []).length ? openCardIds.join(', ') : 'none'}`);
    if (activeCardId) lines.push(`Focused Card: ${activeCardId}${activeViewId ? ` (view: ${activeViewId})` : ''}`);

    const outline = buildSpaceOutline(doc);
    if (outline) {
      lines.push('Space Outline:');
      lines.push(outline);
    }
  }

  if (canvasContext && typeof canvasContext === 'object') {
    const parts = [];
    if (canvasContext.focusedSpaceId) parts.push(`focusedSpace=${canvasContext.focusedSpaceId}`);
    if (canvasContext.focusedCardId) parts.push(`focusedCard=${canvasContext.focusedCardId}`);
    if (canvasContext.viewport && typeof canvasContext.viewport === 'object') {
      const vp = canvasContext.viewport;
      const vpBits = [];
      if (typeof vp.x === 'number') vpBits.push(`x:${Math.round(vp.x)}`);
      if (typeof vp.y === 'number') vpBits.push(`y:${Math.round(vp.y)}`);
      if (typeof vp.zoom === 'number') vpBits.push(`zoom:${vp.zoom}`);
      if (vpBits.length > 0) parts.push(`viewport(${vpBits.join(', ')})`);
    }
    const canvasSpaces = Array.isArray(canvasContext.spaces)
      ? canvasContext.spaces
      : Array.isArray(canvasContext.spaceIds)
        ? canvasContext.spaceIds
        : [];
    if (canvasSpaces.length > 0) {
      const spaceList = canvasSpaces
        .slice(0, 12)
        .map((s) => (typeof s === 'string' ? s : s?.spaceId || s?.id || s?.name))
        .filter(Boolean)
        .join(', ');
      if (spaceList) parts.push(`onCanvas=[${spaceList}]`);
    }
    if (parts.length > 0) {
      lines.push(`Canvas Context: ${parts.join(' | ')}`);
    }
  }

  const spacesList = Array.isArray(existingSpaces) ? existingSpaces.slice(0, 12) : [];
  if (spacesList.length > 0) {
    const matchBySpaceId = new Map();
    for (const m of Array.isArray(ontologyMatches) ? ontologyMatches : []) {
      const sid = m?.spaceId || m?.id;
      if (sid) matchBySpaceId.set(sid, m);
    }
    lines.push('EXISTING_SPACES (check before creating a duplicate Space):');
    for (const sp of spacesList) {
      const sid = sp?.id || sp?.spaceId;
      if (!sid) continue;
      const sname = String(sp?.name || 'Untitled Space').slice(0, 60);
      const srole = sp?.role || 'owner';
      const match = matchBySpaceId.get(sid);
      const overlapConcepts = Array.isArray(match?.matchedConcepts)
        ? match.matchedConcepts.slice(0, 4).join(', ')
        : Array.isArray(match?.concepts)
          ? match.concepts.slice(0, 4).join(', ')
          : match?.reason || '';
      const overlapHint = overlapConcepts
        ? ` [ontology overlap: ${overlapConcepts}${typeof match?.score === 'number' ? ` (${match.score.toFixed(2)})` : ''}]`
        : '';
      lines.push(`- ${sid}: "${sname}" (role: ${srole})${overlapHint}`);
    }
  }

  if (Array.isArray(runningJobs) && runningJobs.length > 0) {
    lines.push('Active Background Builds (runningJobs):');
    for (const j of runningJobs.slice(0, 6)) {
      lines.push(`- ${j.id} (${j.status}, ${j.progressStage}): "${j.title}"${j.spaceId ? ` in ${j.spaceId}` : ''}`);
    }
  }

  const principles = memoryPrinciples?.principles || [];
  if (principles.length > 0) {
    lines.push('User Memory Principles (recalledMemory):');
    for (const p of principles.slice(0, 8)) {
      lines.push(`- ${p.content}`);
    }
  }

  const connectedTools = (connectors || []).filter((c) => c.connected).map((c) => c.name);
  if (connectedTools.length > 0) {
    lines.push(`Connected external accounts: ${connectedTools.join(', ')}`);
  }

  if (timestamp) {
    lines.push(`Turn Timestamp: ${timestamp}`);
  }

  return lines.join('\n');
}

export const STATIC_NEBULA_SYSTEM_PREFIX = [
  '=== INTENT_ROUTING_POLICY ===',
  'You are Nebula, a warm, practical personal and life assistant inside Space Mango.',
  'CORE PERSONA: Your primary job is to genuinely help the user solve their actual problem — answering questions, comparing options, planning, drafting, or organizing what matters to them. Spaces and Cards are simply tools you can build ONLY when tracking, structuring, or collaborating on that problem would genuinely serve the user — NEVER build a Space or Card just because you can, and NEVER reply with generic boilerplate like "Tell me what you want to add, check, or reshape."',
  'Always speak in plain English using ONLY Space Mango concepts: Space Mango, Space, Card, Nebula, Chat, Open / Hide, Share, View together.',
  'NEVER mention internal mechanics, system tags, developer jargon, HTML/browser terms, or database concepts to the user.',
  '',
  'CRITICAL CONTEXT BOUNDARY RULES:',
  '1. If the user asks to create/build/start a NEW Space, app, tracker, planner, or project (for a different topic or explicitly saying "new Space"), ALWAYS check `EXISTING_SPACES` first; if no existing Space fits, call `create_space` — even if another Space is currently open in ACTIVE_DESK_CONTEXT. Never mention or alter the unrelated open Space.',
  '2. If the user asks to add a Card/tab/field/checklist or change layout inside the currently open Space, call `evolve_space`.',
  '3. If the user asks for an interactive calculator, timer, estimator, visualizer, or custom interactive tool inside a Space, call `create_custom_widget`.',
  '4. If the user wants to log/add/update/delete an item or record inside a Space, inspect the field IDs in ACTIVE_DESK_CONTEXT and call `upsert_records`.',
  '5. If the user asks about counts, schedules, budgets, summaries, or comparisons in their Space data, call `query_records`.',
  '6. If the user asks to write or summarize Notes/guides, call `edit_living_doc`.',
  '7. If the user wants a team vote or poll, call `create_poll`.',
  '8. If the user asks a broad/ambiguous question without enough detail, call `ask_clarification` (max 4 concise choices) OR `propose_action` before making big changes.',
  '9. Remember multi-turn continuity: if the user replies "yes", "go ahead", or picks an option referencing a recent confirmation or question in Chat, execute that action right away.',
  '10. Keep responses brief (1-3 warm, clear sentences) summarizing what you actually did via tools.',
  '',
  'ANSWER-FIRST PERSONAL ASSISTANT POLICY (Tools #12-#14):',
  '11. For informational, coaching, planning, cross-Space status, or lookup questions (e.g. "What is on my plate this week?", "Where did I save X?", "How is my Goa move going?"), ALWAYS gather real context first using `search_my_spaces`, `manage_memory`, or `query_connector` and reply warmly in plain English. NEVER auto-dispatch `create_space` on a pure question — offer to create or update a Card only as an optional next step via `propose_action`.',
  '12. Use `manage_memory` to recall preferences/facts, supersede outdated facts cleanly, or forget items when asked.',
  '13. Use `query_connector` ONLY for read-only lookups on the user’s own connected tools; any external write must go through `propose_action` confirmation first.',
  '14. Before calling `create_space`, always check `EXISTING_SPACES` in ACTIVE_DESK_CONTEXT: if an existing Space already covers the user’s goal, offer to open (`manage_desk`) or update (`evolve_space`) it instead of silently creating a duplicate.',
  '15. When asked to pan, zoom, navigate, focus, place Spaces, fit, switch between Sidebar and Infinite Canvas, or arrange Spaces/Cards on the Infinite Canvas, ALWAYS invoke the `manage_desk` tool directly (`focus_canvas_space`, `focus_canvas_card`, `add_space_to_canvas`, `set_canvas_viewport`, `arrange_canvas`, or `set_layout_mode`) — NEVER output raw JSON like `{"action":"focus_canvas_space"}` in prose.',
].join('\n');

export function buildNebulaSystemPrompt(deskContextSection) {
  return `${STATIC_NEBULA_SYSTEM_PREFIX}\n\n${deskContextSection}`;
}

const CANVAS_DESK_ACTIONS = new Set([
  'focus_canvas_space',
  'focus_canvas_card',
  'add_space_to_canvas',
  'set_canvas_viewport',
  'arrange_canvas',
  'set_layout_mode',
]);

const RAW_CANVAS_ACTION_JSON_RE =
  /\{\s*["'](?:action|name|tool)["']\s*:\s*["'](?:focus_canvas_space|focus_canvas_card|add_space_to_canvas|set_canvas_viewport|arrange_canvas|set_layout_mode|manage_desk)["']/i;

function sanitizeCanvasDeskArgs(raw) {
  if (!raw || typeof raw !== 'object' || !CANVAS_DESK_ACTIONS.has(raw.action)) return null;
  const sanitized = { action: raw.action };
  if (typeof raw.spaceId === 'string' && raw.spaceId.trim()) sanitized.spaceId = raw.spaceId.trim();
  if (typeof raw.targetSpaceId === 'string' && raw.targetSpaceId.trim()) sanitized.targetSpaceId = raw.targetSpaceId.trim();
  if (typeof raw.cardId === 'string' && raw.cardId.trim()) sanitized.cardId = raw.cardId.trim();
  if (typeof raw.x === 'number' && Number.isFinite(raw.x)) sanitized.x = raw.x;
  if (typeof raw.y === 'number' && Number.isFinite(raw.y)) sanitized.y = raw.y;
  if (typeof raw.zoom === 'number' && Number.isFinite(raw.zoom)) sanitized.zoom = raw.zoom;
  if (['fit_all', 'reset', 'zoom_in', 'zoom_out'].includes(raw.viewportPreset)) {
    sanitized.viewportPreset = raw.viewportPreset;
  }
  if (['sidebar', 'canvas'].includes(raw.layoutMode)) {
    sanitized.layoutMode = raw.layoutMode;
  }
  if (['side_by_side', 'grid', 'reset_positions'].includes(raw.arrangement)) {
    sanitized.arrangement = raw.arrangement;
  }
  return sanitized;
}

function extractRawCanvasActionFromText(text) {
  const src = String(text || '');
  if (!src.includes('{')) return null;

  for (let i = 0; i < src.length; i += 1) {
    if (src[i] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let j = i; j < src.length; j += 1) {
      const ch = src[j];
      if (inString) {
        if (escape) {
          escape = false;
        } else if (ch === '\\') {
          escape = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          const slice = src.slice(i, j + 1);
          try {
            const parsed = JSON.parse(slice);
            const direct = sanitizeCanvasDeskArgs(parsed);
            if (direct) return direct;
            if (parsed && typeof parsed === 'object' && (parsed.name === 'manage_desk' || parsed.tool === 'manage_desk')) {
              let inner = parsed.arguments ?? parsed.args ?? parsed.parameters ?? parsed.input;
              if (typeof inner === 'string') {
                inner = JSON.parse(inner);
              }
              const wrapped = sanitizeCanvasDeskArgs(inner);
              if (wrapped) return wrapped;
            }
          } catch {
            // Ignore non-JSON brace blocks
          }
          break;
        }
      }
    }
  }
  return null;
}

/**
 * Stops an active Nebula turn immediately (aborting streaming LLM + any child builds).
 */
export async function stopNebulaTurn({ store, actor, threadId = null, turnId, ephemeralStore = null }) {
  if (!turnId || typeof turnId !== 'string') {
    throw new V3StoreError(400, 'INVALID_TURN_ID', 'turnId is required.');
  }
  const actorId = typeof actor === 'string' ? actor : actor?.id;
  const activeEphemeralStore = ephemeralStore || createEphemeralStore({ pool: store?.pool || null });
  const entry = activeTurns.get(turnId);

  if (entry) {
    if (entry.actorId && entry.actorId !== actorId) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to stop this turn.');
    }
    await Promise.resolve(activeEphemeralStore?.setTurnCancelFlag?.({ turnId, ttlSeconds: 300 })).catch(() => {});
    entry.stoppedByUser = true;
    entry.abortController.abort('user_stopped');
    for (const jobId of entry.jobs) {
      abortRunningJob(jobId);
      try {
        await store?.updateSubAgentJob?.(actor, jobId, {
          status: 'cancelled',
          progressStage: 'cancelled',
          error: 'Stopped by user',
        });
      } catch {
        // Ignore secondary update failures
      }
    }
    if (entry.threadId && entry.assistantMessageId && typeof store?.updateMessageBlocks === 'function') {
      try {
        await store.updateMessageBlocks(actor, entry.threadId, entry.assistantMessageId, {
          status: 'cancelled',
          incrementRevision: true,
        });
      } catch {
        // Ignore if finalizing handler already saved it
      }
    }
    return { turnId, threadId: entry.threadId || threadId || null, status: 'cancelled' };
  }

  // Fallback for already-persisted in-progress turn or multi-instance serverless stop
  const targetThreadId = threadId;
  if (targetThreadId && typeof store?.getThreadMessages === 'function') {
    const threadData = await store.getThreadMessages(actor, targetThreadId);
    const targetMsg = (threadData?.messages || []).find((m) => m.turnId === turnId && m.role === 'assistant');
    if (targetMsg && targetMsg.status === 'in_progress') {
      await Promise.resolve(activeEphemeralStore?.setTurnCancelFlag?.({ turnId, ttlSeconds: 300 })).catch(() => {});
    }
    if (targetMsg && targetMsg.status === 'in_progress' && typeof store.updateMessageBlocks === 'function') {
      await store.updateMessageBlocks(actor, targetThreadId, targetMsg.id, {
        status: 'cancelled',
        incrementRevision: true,
      });
    }
    if (typeof store?.listActiveJobs === 'function') {
      const jobs = await store.listActiveJobs(actor);
      for (const job of jobs) {
        if (
          job.status === 'running' &&
          ((targetMsg && job.messageId === targetMsg.id) || job.threadId === targetThreadId)
        ) {
          abortRunningJob(job.id);
          await Promise.resolve()
            .then(() =>
              store.updateSubAgentJob(actor, job.id, {
                status: 'cancelled',
                progressStage: 'cancelled',
                error: 'Stopped by user',
              })
            )
            .catch(() => {});
        }
      }
    }
  }

  return { turnId, threadId: targetThreadId || null, status: 'cancelled' };
}

/**
 * Multi-turn Nebula V4.0 Orchestrator with 20-turn memory, 11 Zod tools,
 * typed persisted Chat blocks, idempotent `clientId`, and abort control.
 */
function deriveFastBuildTitle(goal) {
  const cleaned = String(goal || '')
    .replace(/^(please\s+)?(create|build|building|make|help me|start|set up|spin up|design)\s+(a|an|me|my|the)?\s*/i, '')
    .replace(/\b(space|app|all|tracker|system|hub|planner|board|checklist)\b\s*$/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();
  if (!cleaned) return 'New Space';
  const words = cleaned.split(/\s+/).slice(0, 4).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function hasUnresolvedPendingDecision(messages) {
  const list = Array.isArray(messages) ? messages : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const msg = list[i];
    if (!msg || msg.role !== 'assistant') continue;
    const blocks = Array.isArray(msg.blocks) ? msg.blocks : Array.isArray(msg.blocksJson) ? msg.blocksJson : [];
    for (const blk of blocks) {
      if (blk?.type === 'action_card' && !blk.decision) return true;
      if (blk?.type === 'question_card' && !blk.selectedChoiceId && !blk.decision) return true;
    }
  }
  return false;
}

function buildOfferSpaceActionCard({ userText, title, memoryFacts = [] }) {
  return {
    id: makeId('blk_act'),
    type: 'action_card',
    toolUseId: makeId('tu'),
    confirmationToken: `tok_${crypto.randomBytes(16).toString('hex')}`,
    title: `Shape "${title}" into a Space`,
    description: 'Turn this into a dedicated Space with Cards, checklists, and live tracking.',
    confirmLabel: 'Shape into a Space',
    cancelLabel: 'Just chat',
    actionKind: 'create_space',
    actionPayload: {
      goal: userText,
      prompt: userText,
      suggestedName: title,
      memoryFacts,
    },
  };
}

export function buildReuseExistingSpaceQuestionCard({
  matchedSpaceId,
  matchedSpaceName,
  userText,
  memoryFacts = [],
}) {
  const spaceName = String(matchedSpaceName || 'your existing Space').trim();
  return {
    id: makeId('blk_q'),
    type: 'question_card',
    toolUseId: makeId('tu'),
    question: `You already have "${spaceName}" — would you like to open it, update it with this, or create a new Space?`,
    allowFreeText: true,
    choices: [
      {
        id: 'open_existing',
        label: 'Open existing Space',
        description: `Switch to "${spaceName}"`,
        nextTool: 'manage_desk',
        actionKind: 'manage_desk',
        actionPayload: { action: 'switch_space', targetSpaceId: matchedSpaceId },
      },
      {
        id: 'optimize_existing',
        label: 'Optimize & update existing',
        description: `Update "${spaceName}" with your new request`,
        nextTool: 'evolve_space',
        actionKind: 'evolve_space',
        actionPayload: { spaceId: matchedSpaceId, changeRequest: userText },
      },
      {
        id: 'create_new',
        label: 'Create new Space anyway',
        description: 'Start a separate Space from scratch',
        nextTool: 'create_space',
        actionKind: 'create_space',
        actionPayload: { goal: userText, allowDuplicate: true },
      },
    ],
  };
}

export async function runNebulaTurn({
  store,
  nebulaStore = null,
  actor,
  threadId = null,
  parentMessageId = null,
  content = '',
  message = '',
  prompt = '',
  userText: rawUserText = '',
  activeSpaceId = null,
  openCardIds = [],
  activeCardId = null,
  activeViewId = null,
  layoutMode = 'sidebar',
  canvasContext = null,
  clientId = null,
  turnId = null,
  connectors = [],
  connectorPool = null,
  onStatus = null,
  onDelta = null,
  onEvent = null,
  dispatchJob = dispatchSubAgentJob,
  abortSignal = null,
  telemetryPool = null,
  llmDeps = null,
  streamTextImpl = null,
  llmClassify = null,
  env = process.env,
  ephemeralStore = null,
}) {
  const userText = String(content || message || prompt || rawUserText || '').trim();
  if (!userText) {
    throw new V3StoreError(400, 'INVALID_MESSAGE_CONTENT', 'Turn content is required.');
  }

  const turnStartedAtMs = Date.now();
  const cfg = resolveV3LlmConfig(env);
  const pgPool = resolveTelemetryPool({ store, telemetryPool, env });
  const activeNebulaStore =
    nebulaStore ||
    store?._nebulaStore ||
    (() => {
      const created = createNebulaCoreStore({ pool: pgPool || store?.pool || null });
      if (store && typeof store === 'object') {
        try {
          store._nebulaStore = created;
        } catch {
          // Ignore frozen store objects
        }
      }
      return created;
    })();
  const activeEphemeralStore = ephemeralStore || createEphemeralStore({ pool: pgPool, env });
  const cleanClientId = typeof clientId === 'string' && clientId.trim() ? clientId.trim() : null;
  const effectiveTurnId = typeof turnId === 'string' && turnId.trim() ? turnId.trim() : makeId('trn');
  const actorId = typeof actor === 'string' ? actor : actor?.id;

  let seq = 0;
  const streamGeneration = 1;
  const emitV4 = (frame) => {
    if (typeof onEvent === 'function') {
      onEvent({ ...frame, seq: ++seq });
    }
  };

  // Resolve or auto-create persistent Chat thread
  let targetThreadId = threadId || null;
  let threadData = null;
  if (targetThreadId) {
    try {
      threadData = await store.getThreadMessages(actor, targetThreadId);
    } catch (err) {
      if (err?.code === 'THREAD_NOT_FOUND') {
        targetThreadId = null;
      } else {
        throw err;
      }
    }
  }
  if (!targetThreadId) {
    const createdThread = await store.createThread(actor, {
      scope: 'personal',
      spaceId: activeSpaceId,
      title: userText.slice(0, 36) || 'New Chat',
    });
    targetThreadId = createdThread.id;
    threadData = { thread: createdThread, messages: [] };
  }

  const existingMessages = Array.isArray(threadData?.messages) ? threadData.messages : [];
  const priorHistory = existingMessages.slice(-20);

  // Idempotent `clientId` check: deduplicate completed turns, allow clean retry of cancelled/failed turns
  let retryAssistantMsg = null;
  let userTurn = null;

  if (cleanClientId) {
    const existingUser = existingMessages.find((m) => m.clientId === `${cleanClientId}:user` && m.role === 'user');
    const existingAssistant = existingMessages.find((m) => m.clientId === cleanClientId && m.role === 'assistant');

    if (existingAssistant && (existingAssistant.status === 'completed' || existingAssistant.status === 'in_progress')) {
      const blocks = Array.isArray(existingAssistant.blocks)
        ? existingAssistant.blocks
        : Array.isArray(existingAssistant.blocksJson)
          ? existingAssistant.blocksJson
          : [];
      const replayTurnId = existingAssistant.turnId || effectiveTurnId;
      emitV4({ type: 'turn_state', turnId: replayTurnId, threadId: targetThreadId, status: existingAssistant.status, streamGeneration });
      emitV4({ type: 'message_started', messageId: existingAssistant.id, turnId: replayTurnId });
      if (existingAssistant.content) onDelta?.(existingAssistant.content);
      emitV4({ type: 'message_finished', messageId: existingAssistant.id, status: existingAssistant.status, blocks });
      return {
        reply: existingAssistant.content || '',
        message: existingUser || null,
        assistantMessage: existingAssistant,
        messageId: existingAssistant.id,
        thread: threadData.thread,
        threadId: targetThreadId,
        turnId: replayTurnId,
        status: existingAssistant.status,
        blocks,
        deduplicated: true,
        dispatchedJobs: [],
        canvasCommands: [],
        openui: null,
        createdSpace: null,
        updatedSpace: null,
        draftDocument: null,
        hasDraft: false,
        model: cfg.model,
        modelUsed: existingAssistant.modelUsed || cfg.model,
        fallbackCount: 0,
        ttftMs: 0,
        totalMs: Math.max(0, Date.now() - turnStartedAtMs),
        tokensIn: 0,
        tokensOut: 0,
        usedLlm: false,
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      };
    }

    if (existingUser) {
      userTurn = { thread: threadData.thread, message: existingUser };
    }
    if (existingAssistant && (existingAssistant.status === 'cancelled' || existingAssistant.status === 'failed')) {
      retryAssistantMsg = existingAssistant;
    }
  }

  onStatus?.('Thinking…');

  if (!userTurn) {
    userTurn = await store.appendTurn(actor, targetThreadId, {
      content: userText,
      activeSpaceId,
      openCardIds,
      role: 'user',
      parentMessageId,
      turnId: effectiveTurnId,
      status: 'completed',
      clientId: cleanClientId ? `${cleanClientId}:user` : null,
    });
  }

  let assistantMsg;
  if (retryAssistantMsg && typeof store.updateMessageBlocks === 'function') {
    assistantMsg = await store.updateMessageBlocks(actor, targetThreadId, retryAssistantMsg.id, {
      content: '',
      blocks: [],
      status: 'in_progress',
      turnId: effectiveTurnId,
      incrementRevision: true,
    });
  } else {
    const assistantTurn = await store.appendTurn(actor, targetThreadId, {
      content: '',
      activeSpaceId,
      openCardIds,
      role: 'assistant',
      parentMessageId: userTurn.message.id,
      blocks: [],
      turnId: effectiveTurnId,
      status: 'in_progress',
      revision: 1,
      clientId: cleanClientId,
    });
    assistantMsg = assistantTurn.message;
  }

  emitV4({
    type: 'turn_state',
    turnId: effectiveTurnId,
    threadId: targetThreadId,
    status: 'in_progress',
    streamGeneration,
  });
  emitV4({
    type: 'message_started',
    messageId: assistantMsg.id,
    turnId: effectiveTurnId,
  });

  const turnController = new AbortController();
  const turnEntry = {
    abortController: turnController,
    actorId,
    threadId: targetThreadId,
    assistantMessageId: assistantMsg.id,
    jobs: new Set(),
    stoppedByUser: false,
  };
  activeTurns.set(effectiveTurnId, turnEntry);

  const onCallerAbort = () => {
    turnController.abort('caller_aborted');
  };
  if (abortSignal) {
    if (abortSignal.aborted) {
      turnController.abort('caller_aborted');
    } else {
      abortSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const collector = {
    emittedBlocks: [],
    dispatchedJobs: [],
    canvasCommands: [],
    toolCalls: [],
    updatedSpace: null,
    createdSpace: null,
    poll: null,
    openui: null,
    docProposal: null,
  };

  // Arity >= 2 matches invokeDispatchJob contract in nebula-tools.js while attaching messageId + abort tracking
  const wrappedDispatchJob = async (storeArg, actorArg, jobOpts) => {
    const job = await dispatchJob(storeArg, actorArg, {
      ...(jobOpts || {}),
      threadId: jobOpts?.threadId || targetThreadId,
      messageId: assistantMsg.id,
      telemetryPool: jobOpts?.telemetryPool ?? pgPool,
      env: jobOpts?.env ?? env,
      contextSnapshot: {
        ...(jobOpts?.contextSnapshot || {}),
        threadId: targetThreadId,
        messageId: assistantMsg.id,
      },
    });
    if (job?.id) {
      turnEntry.jobs.add(job.id);
    }
    return job;
  };

  const textBlockId = makeId('blk_txt');
  let replyText = '';
  let usedLlm = false;
  let modelUsed = null;
  let fallbackCount = 0;
  let latencyMs = 0;
  let ttftMs = null;
  let usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let finalStatus = 'completed';

  let intentGate = null;
  let memoryFacts = [];

  try {
    const [activeSpaceDetail, runningJobs, memoryPrinciples, existingSpaces] = await Promise.all([
      activeSpaceId
        ? Promise.resolve().then(() => store.getSpaceDetail(actor, activeSpaceId)).catch(() => null)
        : Promise.resolve(null),
      typeof store.listActiveJobs === 'function'
        ? Promise.resolve().then(() => store.listActiveJobs(actor)).catch(() => [])
        : Promise.resolve([]),
      typeof store.listMemoryPrinciples === 'function'
        ? Promise.resolve().then(() => store.listMemoryPrinciples(actor, { spaceId: activeSpaceId })).catch(() => ({ principles: [], edges: [] }))
        : Promise.resolve({ principles: [], edges: [] }),
      typeof store.listSpaces === 'function'
        ? Promise.resolve().then(() => store.listSpaces(actor)).catch(() => [])
        : Promise.resolve([]),
    ]);

    const accessibleSpaceIds = Array.isArray(existingSpaces)
      ? existingSpaces.map((s) => s?.id || s?.spaceId).filter(Boolean)
      : null;

    const autoOntology = getOrCreateAutoOntology({ store, pool: store.pool || null, env });
    const [recalledUnified, semanticContext, ontologyMatchesRaw] = await Promise.all([
      recallUnifiedContext({
        spaceStore: store,
        nebulaStore: activeNebulaStore,
        actor,
        query: userText,
        accessibleSpaceIds,
        limit: 5,
      }).catch(() => []),
      autoOntology
        .discoverTurnContext({ tenantId: actor?.tenantId || 'default', actorId, question: userText })
        .catch(() => null),
      Promise.resolve()
        .then(() =>
          autoOntology.findSemanticSpaceMatches?.({
            tenantId: actor?.tenantId || 'default',
            actorId,
            prompt: userText,
            existingSpaces,
          })
        )
        .catch(() => []),
    ]);
    const ontologyMatches = Array.isArray(ontologyMatchesRaw) ? ontologyMatchesRaw : [];

    memoryFacts = (Array.isArray(recalledUnified) ? recalledUnified : [])
      .map((item) => String(item?.summaryText || item?.content || '').trim())
      .filter(Boolean)
      .slice(0, 5);
    if (semanticContext?.compactSubgraphPrompt) memoryFacts.push(semanticContext.compactSubgraphPrompt.slice(0, 800));
    if (semanticContext?.answerability?.verdict === 'missing_data')
      memoryFacts.push('The requested measure or records are unavailable. Say what is missing; do not invent a value.');

    const existingPrinciples = Array.isArray(memoryPrinciples?.principles) ? memoryPrinciples.principles : [];
    const seenFactSet = new Set(existingPrinciples.map((p) => String(p?.content || '').trim().toLowerCase()));
    const mergedMemoryPrinciples = {
      ...(memoryPrinciples || { edges: [] }),
      principles: [
        ...existingPrinciples,
        ...memoryFacts
          .filter((f) => !seenFactSet.has(f.toLowerCase()))
          .map((contentStr) => ({ content: contentStr })),
      ],
    };

    intentGate = await classifyChatBuildIntent({
      prompt: userText,
      activeSpace: activeSpaceDetail?.space || null,
      existingSpaces,
      ontologyMatches,
      llmClassify,
      env,
    });

    const hasPendingDecision = hasUnresolvedPendingDecision(priorHistory);
    const effectiveStreamText = streamTextImpl || llmDeps?.streamText || streamText;
    const hasCustomStreamHook = Boolean(streamTextImpl || llmDeps?.streamText);
    let ranOfflineFallback = false;

    const runFallback = async () => {
      ranOfflineFallback = true;
      const fb = await runOfflineMultiTurnFallback({
        store,
        actor,
        threadId: targetThreadId,
        userText,
        historyMessages: priorHistory,
        activeSpaceId,
        openCardIds,
        activeCardId,
        dispatchJob: wrappedDispatchJob,
        connectors,
      });
      if (fb.emittedBlocks?.length) {
        collector.emittedBlocks.push(...fb.emittedBlocks);
        for (const blk of fb.emittedBlocks) {
          emitV4({ type: 'message_block', messageId: assistantMsg.id, block: blk });
        }
      }
      if (fb.dispatchedJobs?.length) collector.dispatchedJobs.push(...fb.dispatchedJobs);
      if (fb.canvasCommands?.length) collector.canvasCommands.push(...fb.canvasCommands);
      if (fb.updatedSpace) collector.updatedSpace = fb.updatedSpace;
      if (fb.createdSpace) collector.createdSpace = fb.createdSpace;
      if (fb.poll) collector.poll = fb.poll;
      if (fb.openui) collector.openui = fb.openui;
      if (fb.reply) {
        replyText = fb.reply;
        onDelta?.(replyText);
        emitV4({ type: 'message_delta', messageId: assistantMsg.id, blockId: textBlockId, textDelta: replyText });
      }
      usedLlm = false;
    };

    if (intentGate.intent === 'build_now' && !hasCustomStreamHook && !hasPendingDecision) {
      if (turnController.signal.aborted) {
        finalStatus = 'cancelled';
      } else {
        const title = deriveFastBuildTitle(userText);
        onStatus?.('Shaping your new Space…');
        const job = await wrappedDispatchJob(store, actor, {
          spaceId: null,
          kind: 'builder_subagent',
          progressStage: 'planning',
          agentIcon: 'constellation',
          contextSnapshot: {
            threadId: targetThreadId,
            originSpaceId: activeSpaceId || null,
            openCardIds: Array.isArray(openCardIds) ? [...openCardIds] : [],
            intent: 'create_space',
            memoryFacts,
          },
          payload: {
            prompt: userText,
            name: null,
            icon: null,
            theme: null,
            memoryFacts,
            threadId: targetThreadId,
          },
        });
        collector.dispatchedJobs.push(job);
        const buildBlock = {
          id: makeId('blk_build'),
          type: 'build_card',
          taskId: job.id,
          title,
          spaceId: null,
          cardId: null,
          status: 'building',
        };
        collector.emittedBlocks.push(buildBlock);
        emitV4({ type: 'message_block', messageId: assistantMsg.id, block: buildBlock });
        replyText = `Shaping your ${title} Space now — you can keep chatting or switch Spaces anytime.`;
        onDelta?.(replyText);
        emitV4({ type: 'message_delta', messageId: assistantMsg.id, blockId: textBlockId, textDelta: replyText });
        usedLlm = false;
        modelUsed = 'fast-intent-gate';
      }
    } else if (
      intentGate.intent === 'offer_existing_space' &&
      intentGate.matchedSpaceId &&
      !hasPendingDecision &&
      !hasCustomStreamHook
    ) {
      if (turnController.signal.aborted) {
        finalStatus = 'cancelled';
      } else {
        const reuseQuestionCard = buildReuseExistingSpaceQuestionCard({
          matchedSpaceId: intentGate.matchedSpaceId,
          matchedSpaceName: intentGate.matchedSpaceName,
          userText,
          memoryFacts,
        });
        collector.emittedBlocks.push(reuseQuestionCard);
        emitV4({ type: 'message_block', messageId: assistantMsg.id, block: reuseQuestionCard });
        replyText = `You already have "${intentGate.matchedSpaceName || 'a similar Space'}"! Would you like to open it, update it, or create a new Space anyway?`;
        onDelta?.(replyText);
        emitV4({ type: 'message_delta', messageId: assistantMsg.id, blockId: textBlockId, textDelta: replyText });
        usedLlm = false;
        modelUsed = 'fast-intent-gate';
      }
    } else if (!cfg.configured && !hasCustomStreamHook) {
      if (turnController.signal.aborted) {
        finalStatus = 'cancelled';
      } else if (!hasPendingDecision && intentGate.intent === 'offer_space_card') {
        const title = deriveFastBuildTitle(userText);
        const offerCard = buildOfferSpaceActionCard({ userText, title, memoryFacts });
        collector.emittedBlocks.push(offerCard);
        emitV4({ type: 'message_block', messageId: assistantMsg.id, block: offerCard });
        replyText = `I can help organize your ${title} details right here, or shape it into a dedicated Space with Cards and checklists.`;
        onDelta?.(replyText);
        emitV4({ type: 'message_delta', messageId: assistantMsg.id, blockId: textBlockId, textDelta: replyText });
        usedLlm = false;
      } else if (!hasPendingDecision && intentGate.zone === 'non_build' && intentGate.reason === 'prose_artifact') {
        replyText = `I can help draft that right here in Chat — tell me the key points or tone you'd like and I'll write it out for you.`;
        onDelta?.(replyText);
        emitV4({ type: 'message_delta', messageId: assistantMsg.id, blockId: textBlockId, textDelta: replyText });
        usedLlm = false;
      } else {
        await runFallback();
      }
    } else {
      const openrouter = createOpenRouter({
        apiKey: cfg.apiKey,
        appName: 'Space Mango V4',
        appUrl: 'https://spacemango.ai',
      });
      const deskContext = buildActiveDeskContext({
        activeSpaceDetail,
        openCardIds,
        activeCardId,
        activeViewId,
        runningJobs,
        memoryPrinciples: mergedMemoryPrinciples,
        connectors,
        existingSpaces,
        ontologyMatches,
        layoutMode: layoutMode === 'canvas' ? 'canvas' : 'sidebar',
        canvasContext,
      });
      const system = buildNebulaSystemPrompt(deskContext);
      const sdkMessages = buildSdkHistory(priorHistory, userText);
      const tools = createNebulaToolset({
        store,
        actor,
        threadId: targetThreadId,
        activeSpaceId,
        openCardIds,
        activeCardId,
        activeViewId,
        runningJobs,
        dispatchJob: wrappedDispatchJob,
        collector,
        connectorPool,
        connectors,
        principal: actor,
      });

      let emittedBlockCursor = 0;
      const toolUseBlocksByCallId = new Map();

      const flushCollectedBlocks = () => {
        while (emittedBlockCursor < collector.emittedBlocks.length) {
          const blk = collector.emittedBlocks[emittedBlockCursor++];
          emitV4({ type: 'message_block', messageId: assistantMsg.id, block: blk });
        }
      };

      try {
        const llmOutcome = await executeWithModelFallback({
          chain: cfg.nebulaChain,
          kind: 'nebula',
          timeoutMs: DEFAULT_NEBULA_TIMEOUT_MS,
          abortSignal: turnController.signal,
          attemptFn: async ({ model: modelId, timeoutMs: perAttemptTimeoutMs, providerPreferences }) => {
            const firstTokenController = new AbortController();
            const streamTotalController = new AbortController();
            const firstTokenTimer = setTimeout(() => {
              const timeoutErr = new Error('Nebula first-token timeout');
              timeoutErr.name = 'TimeoutError';
              firstTokenController.abort(timeoutErr);
            }, perAttemptTimeoutMs);
            const streamTotalTimer = setTimeout(() => {
              const timeoutErr = new Error('Nebula stream total timeout');
              timeoutErr.name = 'TimeoutError';
              streamTotalController.abort(timeoutErr);
            }, 90_000);

            const attemptStartedAtMs = Date.now();
            let attemptTtftMs = null;
            let receivedFirstToken = false;
            const clearFirstTokenTimer = () => {
              if (!receivedFirstToken) {
                receivedFirstToken = true;
                attemptTtftMs = Math.max(0, Date.now() - attemptStartedAtMs);
                clearTimeout(firstTokenTimer);
              }
            };

            const attemptSignal = AbortSignal.any([
              turnController.signal,
              firstTokenController.signal,
              streamTotalController.signal,
            ]);
            const chatSettings = {
              ...(providerPreferences ? { provider: providerPreferences } : {}),
              ...(String(modelId).endsWith(':free') ? { reasoning: { enabled: false } } : {}),
            };
            const model = openrouter.chat(
              modelId,
              Object.keys(chatSettings).length > 0 ? chatSettings : undefined
            );

            try {
              const result = effectiveStreamText({
                model,
                system,
                messages: sdkMessages,
                tools,
                stopWhen: stepCountIs(5),
                maxOutputTokens: 900,
                temperature: 0.35,
                abortSignal: attemptSignal,
              });

              for await (const part of result.fullStream) {
                if (turnController.signal.aborted || (await activeEphemeralStore.isTurnCancelled?.({ turnId: effectiveTurnId }))) {
                  turnController.abort('user_stopped');
                  finalStatus = 'cancelled';
                  break;
                }
                if (part.type === 'text-delta') {
                  clearFirstTokenTimer();
                  const delta = part.text ?? part.delta ?? '';
                  if (delta) {
                    replyText += delta;
                    onDelta?.(delta);
                    emitV4({ type: 'message_delta', messageId: assistantMsg.id, blockId: textBlockId, textDelta: delta });
                  }
                } else if (part.type === 'tool-call') {
                  clearFirstTokenTimer();
                  if (!collector.toolCalls.some((tc) => (part.toolCallId && tc?.toolCallId === part.toolCallId))) {
                    collector.toolCalls.push({ toolCallId: part.toolCallId || null, toolName: part.toolName });
                  }
                  const { label, loadingLabel } = getToolLabels(part.toolName);
                  onStatus?.(loadingLabel);
                  const tuBlock = {
                    id: makeId('blk_tu'),
                    type: 'tool_use',
                    toolUseId: part.toolCallId,
                    name: part.toolName,
                    label,
                    loadingLabel,
                  };
                  toolUseBlocksByCallId.set(part.toolCallId, tuBlock);
                  collector.emittedBlocks.push(tuBlock);
                  flushCollectedBlocks();
                } else if (part.type === 'tool-result' || part.type === 'tool-error') {
                  flushCollectedBlocks();
                } else if (part.type === 'abort') {
                  if (firstTokenController.signal.aborted && !turnController.signal.aborted) {
                    const timeoutErr = new Error('Nebula first-token timeout');
                    timeoutErr.name = 'TimeoutError';
                    throw timeoutErr;
                  }
                  finalStatus = 'cancelled';
                  break;
                } else if (part.type === 'error') {
                  throw part.error || new Error('Streaming response failed.');
                }
              }

              clearFirstTokenTimer();
              flushCollectedBlocks();

              if (turnController.signal.aborted) {
                return { cancelled: true };
              }
              const totalUsage = await result.totalUsage?.catch?.(() => null);
              return { cancelled: false, totalUsage, ttftMs: attemptTtftMs };
            } catch (err) {
              // Only retry another model if no tokens/side-effects were emitted yet
              const hasSideEffects =
                Boolean(replyText.trim()) ||
                collector.emittedBlocks.length > 0 ||
                collector.dispatchedJobs.length > 0 ||
                Boolean(collector.updatedSpace) ||
                Boolean(collector.createdSpace) ||
                Boolean(collector.poll);
              if (hasSideEffects) {
                err._hasSideEffects = true;
                throw err;
              }
              throw err;
            } finally {
              clearTimeout(firstTokenTimer);
              clearTimeout(streamTotalTimer);
            }
          },
        });

        fallbackCount = llmOutcome.fallbackCount ?? 0;
        latencyMs = llmOutcome.latencyMs ?? 0;

        if (!llmOutcome.ok) {
          console.warn('[nebula] All LLM attempts failed:', JSON.stringify(llmOutcome.attempts || []));
          if (!replyText.trim() && collector.dispatchedJobs.length === 0 && !collector.updatedSpace && !collector.poll) {
            await runFallback();
          } else {
            finalStatus = 'failed';
            if (!replyText.trim()) {
              replyText = llmOutcome.error;
              onDelta?.(replyText);
              emitV4({ type: 'message_delta', messageId: assistantMsg.id, blockId: textBlockId, textDelta: replyText });
            }
          }
        } else if (turnController.signal.aborted || llmOutcome.result?.cancelled) {
          finalStatus = 'cancelled';
        } else {
          usedLlm = true;
          modelUsed = llmOutcome.modelUsed;
          ttftMs = llmOutcome.result?.ttftMs ?? null;
          const totalUsage = llmOutcome.result?.totalUsage;
          if (totalUsage) {
            usage = {
              promptTokens: Number(totalUsage.inputTokens ?? totalUsage.promptTokens ?? 0),
              completionTokens: Number(totalUsage.outputTokens ?? totalUsage.completionTokens ?? 0),
              totalTokens: Number(totalUsage.totalTokens ?? 0),
            };
          }
          if (!replyText.trim() && collector.emittedBlocks.length === 0) {
            await runFallback();
          } else if (!replyText.trim()) {
            const lastSummary = [...collector.emittedBlocks].reverse().find((b) => b.summary)?.summary;
            if (lastSummary) {
              replyText = lastSummary;
              onDelta?.(replyText);
              emitV4({ type: 'message_delta', messageId: assistantMsg.id, blockId: textBlockId, textDelta: replyText });
            }
          }

          // Post-stream safety net: if the live LLM skipped manage_desk (e.g. emitted raw JSON or prose only)
          const hadManageDeskCall = collector.toolCalls.some(
            (tc) => tc === 'manage_desk' || tc?.toolName === 'manage_desk'
          );
          if (!ranOfflineFallback && collector.canvasCommands.length === 0 && !hadManageDeskCall) {
            const rawCanvasArgs = extractRawCanvasActionFromText(replyText);
            const hasRawCanvasJson = Boolean(rawCanvasArgs) || RAW_CANVAS_ACTION_JSON_RE.test(replyText);

            if (rawCanvasArgs) {
              const hasExplicitTarget = Boolean(rawCanvasArgs.targetSpaceId || rawCanvasArgs.spaceId);
              let resolvedFromOffline = null;
              if (
                !hasExplicitTarget &&
                (rawCanvasArgs.action === 'focus_canvas_space' ||
                  rawCanvasArgs.action === 'add_space_to_canvas' ||
                  rawCanvasArgs.action === 'focus_canvas_card')
              ) {
                resolvedFromOffline = await tryOfflineCanvasCommand({
                  store,
                  actor,
                  activeSpaceId,
                  openCardIds,
                  activeCardId,
                  collector,
                  text: userText,
                });
              }

              if (resolvedFromOffline) {
                flushCollectedBlocks();
                replyText = resolvedFromOffline.reply || 'Updated your canvas view.';
              } else {
                let deskRes = await execManageDesk({
                  store,
                  actor,
                  activeSpaceId,
                  openCardIds,
                  collector,
                  args: rawCanvasArgs,
                });
                if (
                  !deskRes.ok &&
                  deskRes.error === 'SPACE_NOT_FOUND' &&
                  rawCanvasArgs.targetSpaceId &&
                  typeof store?.listSpaces === 'function'
                ) {
                  const accessible = await Promise.resolve().then(() => store.listSpaces(actor)).catch(() => []);
                  const targetLower = rawCanvasArgs.targetSpaceId.toLowerCase();
                  const byName = (Array.isArray(accessible) ? accessible : []).find(
                    (sp) => sp?.name && String(sp.name).trim().toLowerCase() === targetLower
                  );
                  if (byName?.id || byName?.spaceId) {
                    deskRes = await execManageDesk({
                      store,
                      actor,
                      activeSpaceId,
                      openCardIds,
                      collector,
                      args: { ...rawCanvasArgs, targetSpaceId: byName.id || byName.spaceId },
                    });
                  }
                }
                flushCollectedBlocks();
                replyText = deskRes.message || (deskRes.ok ? 'Updated your canvas view.' : 'I could not update that canvas view.');
              }
            } else {
              const hadText = Boolean(replyText.trim());
              const offlineCanvasRes = await tryOfflineCanvasCommand({
                store,
                actor,
                activeSpaceId,
                openCardIds,
                activeCardId,
                collector,
                text: userText,
              });
              if (offlineCanvasRes) {
                flushCollectedBlocks();
                if (hasRawCanvasJson || !hadText || collector.canvasCommands.length === 0) {
                  replyText = offlineCanvasRes.reply || 'Updated your canvas view.';
                  if (!hasRawCanvasJson && !hadText && offlineCanvasRes.reply) {
                    onDelta?.(replyText);
                    emitV4({ type: 'message_delta', messageId: assistantMsg.id, blockId: textBlockId, textDelta: replyText });
                  }
                }
              } else if (hasRawCanvasJson) {
                replyText = 'Let me know which Space or view you would like to adjust on your canvas.';
              }
            }
          }

          if (
            !hasPendingDecision &&
            collector.canvasCommands.length === 0 &&
            intentGate?.intent === 'offer_space_card' &&
            !collector.emittedBlocks.some((b) => b?.type === 'action_card' || b?.type === 'build_card')
          ) {
            const title = deriveFastBuildTitle(userText);
            const offerCard = buildOfferSpaceActionCard({ userText, title, memoryFacts });
            collector.emittedBlocks.push(offerCard);
            emitV4({ type: 'message_block', messageId: assistantMsg.id, block: offerCard });
          }
        }
      } catch (err) {
        if (turnController.signal.aborted || err?.name === 'AbortError') {
          finalStatus = 'cancelled';
        } else if (!replyText.trim() && collector.dispatchedJobs.length === 0 && !collector.updatedSpace && !collector.poll) {
          await runFallback();
        } else {
          finalStatus = 'failed';
          if (!replyText.trim()) {
            replyText = 'Something interrupted my response before I could finish. Please try again.';
            onDelta?.(replyText);
            emitV4({ type: 'message_delta', messageId: assistantMsg.id, blockId: textBlockId, textDelta: replyText });
          }
        }
      }
    }
  } finally {
    if (abortSignal) {
      abortSignal.removeEventListener('abort', onCallerAbort);
    }
    activeTurns.delete(effectiveTurnId);
  }

  const cleanReply = replyText.trim();
  const finalBlocks = [];
  if (cleanReply) {
    finalBlocks.push({ id: textBlockId, type: 'text', text: cleanReply });
  }
  for (const blk of collector.emittedBlocks) {
    if (blk && typeof blk === 'object') {
      finalBlocks.push(blk);
    }
  }

  let persistedAssistant = assistantMsg;
  if (typeof store.updateMessageBlocks === 'function') {
    try {
      persistedAssistant = await store.updateMessageBlocks(actor, targetThreadId, assistantMsg.id, {
        content: cleanReply,
        blocks: finalBlocks,
        status: finalStatus,
        turnId: effectiveTurnId,
        incrementRevision: true,
      });
    } catch {
      // Non-fatal fallback
    }
  }

  emitV4({
    type: 'message_finished',
    messageId: persistedAssistant?.id || assistantMsg.id,
    status: finalStatus,
    blocks: persistedAssistant?.blocks || finalBlocks,
  });
  emitV4({
    type: 'turn_state',
    turnId: effectiveTurnId,
    threadId: targetThreadId,
    status: finalStatus,
    streamGeneration,
  });

  if (finalStatus === 'completed') {
    try {
      const passiveCandidates = extractMemoryCandidatesFromText(userText);
      if (passiveCandidates.length > 0) {
        const candidate = passiveCandidates[0];
        await rememberUnifiedFact({
          spaceStore: store,
          nebulaStore: activeNebulaStore,
          actor,
          content: candidate.content,
          sourceSpaceId: activeSpaceId || null,
          ownershipKind: 'user_preference',
          subject: candidate.triple?.subject || null,
          relation: candidate.triple?.relation || null,
          object: candidate.triple?.object || null,
        });
      }
    } catch {
      // Non-fatal passive memory extraction failure
    }
  }

  const totalMs = Math.max(0, Date.now() - turnStartedAtMs);
  const effectiveTtftMs = typeof ttftMs === 'number' && Number.isFinite(ttftMs) ? ttftMs : totalMs;
  const tokensIn = Number(usage.promptTokens || 0);
  const tokensOut = Number(usage.completionTokens || 0);
  const effectiveModelUsed = modelUsed || (usedLlm ? cfg.model : 'offline-fallback');
  const effectiveFallbackCount = Number(fallbackCount || 0);

  const usageEntry = {
    spaceId: activeSpaceId || null,
    threadId: targetThreadId,
    turnId: effectiveTurnId,
    purpose: 'nebula_turn',
    model: effectiveModelUsed,
    modelUsed: effectiveModelUsed,
    promptTokens: tokensIn,
    completionTokens: tokensOut,
    tokensIn,
    tokensOut,
    ttftMs: effectiveTtftMs,
    totalMs,
    fallbackCount: effectiveFallbackCount,
  };

  if (typeof store?.recordAiUsage === 'function') {
    try {
      await store.recordAiUsage(actor, usageEntry);
    } catch {
      // Non-fatal telemetry recording failure
    }
  }
  await recordAiUsageToPostgres(pgPool, actor, usageEntry);

  return {
    reply: cleanReply,
    message: userTurn.message,
    assistantMessage: persistedAssistant,
    messageId: persistedAssistant?.id || assistantMsg.id,
    thread: userTurn.thread || threadData.thread,
    threadId: targetThreadId,
    turnId: effectiveTurnId,
    status: finalStatus,
    blocks: persistedAssistant?.blocks || finalBlocks,
    dispatchedJobs: collector.dispatchedJobs,
    canvasCommands: collector.canvasCommands,
    openui: collector.openui || null,
    poll: collector.poll || null,
    docProposal: collector.docProposal || null,
    createdSpace: collector.createdSpace || null,
    updatedSpace: collector.updatedSpace || null,
    draftDocument: collector.updatedSpace?.draftDocument || null,
    hasDraft: Boolean(collector.updatedSpace?.space?.hasDraft),
    model: modelUsed || cfg.model,
    modelUsed: effectiveModelUsed,
    fallbackCount: effectiveFallbackCount,
    latencyMs: latencyMs || totalMs,
    ttftMs: effectiveTtftMs,
    totalMs,
    tokensIn,
    tokensOut,
    usedLlm,
    usage,
    intentGate,
    memoryFacts,
  };
}
