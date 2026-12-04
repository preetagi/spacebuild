import crypto from 'node:crypto';
import { tool } from 'ai';
import { z } from 'zod';
import { dispatchSubAgentJob, abortRunningJob } from './subagent-runtime.js';
import { V3StoreError } from './store.js';
import {
  createPersonalAssistantTools,
  execSearchMySpaces,
  execManageMemory,
  execQueryConnector,
} from './tools/index.js';

const SHAPER_ROLES = new Set(['owner', 'editor']);
const VALID_THEMES = ['cream', 'linen', 'studio', 'mono', 'mango', 'paper', 'forest', 'midnight'];

const inFlightDecisions = new Set();
const resolvedDecisionCache = new Map();

async function getOptionalModule(specifier) {
  try {
    return await import(specifier);
  } catch {
    return null;
  }
}

function makeId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

function ensureCollector(collector) {
  const target = collector && typeof collector === 'object' ? collector : {};
  if (!Array.isArray(target.emittedBlocks)) target.emittedBlocks = [];
  if (!Array.isArray(target.dispatchedJobs)) target.dispatchedJobs = [];
  if (!Array.isArray(target.canvasCommands)) target.canvasCommands = [];
  if (!Array.isArray(target.toolCalls)) target.toolCalls = [];
  if (target.updatedSpace === undefined) target.updatedSpace = null;
  if (target.createdSpace === undefined) target.createdSpace = null;
  if (target.poll === undefined) target.poll = null;
  if (target.openui === undefined) target.openui = null;
  if (target.docProposal === undefined) target.docProposal = null;
  return target;
}

async function invokeDispatchJob(dispatchJob, store, actor, jobOpts) {
  if (typeof dispatchJob === 'function') {
    if (dispatchJob === dispatchSubAgentJob || dispatchJob.length >= 2) {
      return await dispatchJob(store, actor, jobOpts);
    }
    return await dispatchJob(jobOpts);
  }
  return await dispatchSubAgentJob(store, actor, jobOpts);
}

function deriveDisplayTitle(goal) {
  const cleaned = String(goal || '')
    .replace(/^(please\s+)?(create|build|make|help me|start|set up|design)\s+(a|an|me|my|the)?\s*/i, '')
    .replace(/\b(space|app|all|tracker|system|hub|planner|board|checklist)\b\s*$/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();
  if (!cleaned) return 'New Space';
  const words = cleaned.split(/\s+/).slice(0, 4).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function extractMessageBlocks(msg) {
  if (!msg || typeof msg !== 'object') return [];
  const raw = msg.blocks ?? msg.blocksJson ?? msg.blocks_json;
  return Array.isArray(raw) ? structuredClone(raw) : [];
}

function findCardInSpace(detail, cardId) {
  const cards = detail?.document?.cards || detail?.space?.cards || [];
  return cards.find((c) => c.id === cardId) || null;
}

function hasShapePermission(detail, cardId = null) {
  const role = detail?.space?.role;
  if (!SHAPER_ROLES.has(role)) return false;
  if (cardId) {
    const card = findCardInSpace(detail, cardId);
    if (!card) return false;
    const cardAccess = card.access || card.permissions?.[role] || 'none';
    return cardAccess === 'shape';
  }
  return true;
}

function resolveEntityInDocument(doc, rawEntityId) {
  const entities = doc?.entities || {};
  if (entities[rawEntityId]) return rawEntityId;
  if (entities[`ent_${rawEntityId}`]) return `ent_${rawEntityId}`;
  const lower = String(rawEntityId || '').toLowerCase().trim();
  for (const [eid, ent] of Object.entries(entities)) {
    if (String(ent?.slug || '').toLowerCase() === lower || String(ent?.label || '').toLowerCase() === lower) {
      return eid;
    }
  }
  return null;
}

function decisionKey(threadId, messageId, toolUseId) {
  return `${threadId || 'no_thread'}:${messageId}:${toolUseId}`;
}

async function execCreateSpace({ store, actor, threadId, activeSpaceId, openCardIds, dispatchJob, collector, args }) {
  const state = ensureCollector(collector);
  const { goal, suggestedName, suggestedIcon, theme, starterNeeds } = args || {};
  const needs = Array.isArray(starterNeeds) ? starterNeeds.filter(Boolean) : [];
  const prompt = needs.length > 0 ? `${goal}. Include: ${needs.join(', ')}` : String(goal || '').trim();
  const title = suggestedName ? String(suggestedName).trim().slice(0, 64) : deriveDisplayTitle(goal);

  const job = await invokeDispatchJob(dispatchJob, store, actor, {
    spaceId: null,
    kind: 'builder_subagent',
    progressStage: 'planning',
    agentIcon: 'constellation',
    contextSnapshot: {
      threadId: threadId || null,
      originSpaceId: activeSpaceId || null,
      openCardIds: Array.isArray(openCardIds) ? [...openCardIds] : [],
      intent: 'create_space',
    },
    payload: {
      prompt,
      name: suggestedName || null,
      icon: suggestedIcon || null,
      theme: theme || null,
      starterNeeds: needs,
      threadId: threadId || null,
    },
  });

  state.dispatchedJobs.push(job);
  state.emittedBlocks.push({
    id: makeId('blk_build'),
    type: 'build_card',
    taskId: job.id,
    title,
    spaceId: null,
    cardId: null,
    status: 'building',
  });

  return {
    ok: true,
    taskId: job.id,
    status: 'building',
    title,
    message: `Shaping your ${title} Space now — you can keep chatting or switch Spaces anytime.`,
  };
}

async function execEvolveSpace({ store, actor, threadId, activeSpaceId, runningJobs, dispatchJob, collector, args }) {
  const state = ensureCollector(collector);
  const targetSpaceId = args?.spaceId || activeSpaceId;
  if (!targetSpaceId) {
    return { ok: false, error: 'SPACE_REQUIRED', message: 'Open a Space first or name the Space you want to update.' };
  }

  let detail;
  try {
    detail = await store.getSpaceDetail(actor, targetSpaceId);
  } catch (err) {
    return { ok: false, error: err?.code || 'FORBIDDEN', message: err?.message || 'Unable to access that Space.' };
  }

  if (!hasShapePermission(detail, args?.targetCardId || null)) {
    return {
      ok: false,
      error: 'FORBIDDEN',
      message: 'Only Space owners or co-editors can change Cards or layouts in this Space.',
    };
  }

  const runningBuilder = (runningJobs || []).find(
    (j) => (j.kind === 'builder_subagent' || j.kind === 'subagent_job') && (!j.spaceId || j.spaceId === targetSpaceId)
  );
  const dependsOnTaskId = args?.dependsOnTaskId || (runningBuilder ? runningBuilder.id : null);

  const job = await invokeDispatchJob(dispatchJob, store, actor, {
    spaceId: targetSpaceId,
    kind: 'builder_subagent',
    progressStage: 'planning',
    agentIcon: 'constellation',
    dependsOnTaskId,
    contextSnapshot: {
      threadId: threadId || null,
      originSpaceId: targetSpaceId,
      targetCardId: args?.targetCardId || null,
      intent: 'evolve_space',
    },
    payload: {
      action: 'diff',
      prompt: args?.changeRequest || '',
      targetCardId: args?.targetCardId || null,
      threadId: threadId || null,
    },
  });

  const buildTitle = `Updating ${detail.space?.name || 'Space'}`;
  state.dispatchedJobs.push(job);
  state.emittedBlocks.push({
    id: makeId('blk_build'),
    type: 'build_card',
    taskId: job.id,
    title: buildTitle,
    spaceId: targetSpaceId,
    cardId: args?.targetCardId || null,
    status: 'building',
  });

  return {
    ok: true,
    taskId: job.id,
    spaceId: targetSpaceId,
    status: 'building',
    message: dependsOnTaskId
      ? 'Queued your additions right behind the active build.'
      : `Updating ${detail.space?.name || 'your Space'} in the background.`,
  };
}

async function execCreateCustomWidget({ store, actor, threadId, activeSpaceId, dispatchJob, collector, args }) {
  const state = ensureCollector(collector);
  const targetSpaceId = args?.spaceId || activeSpaceId;
  if (!targetSpaceId) {
    return { ok: false, error: 'SPACE_REQUIRED', message: 'Open a Space first to add a custom interactive Card.' };
  }

  let detail;
  try {
    detail = await store.getSpaceDetail(actor, targetSpaceId);
  } catch (err) {
    return { ok: false, error: err?.code || 'FORBIDDEN', message: err?.message || 'Unable to access that Space.' };
  }

  if (!hasShapePermission(detail, args?.cardId || null)) {
    return {
      ok: false,
      error: 'FORBIDDEN',
      message: 'Only Space owners or co-editors can create custom interactive Cards.',
    };
  }

  const entities = detail.document?.entities || {};
  const requestedBound = Array.isArray(args?.boundEntityIds) ? args.boundEntityIds : [];
  const validEntityIds = requestedBound
    .map((eid) => resolveEntityInDocument(detail.document, eid))
    .filter(Boolean);
  if (validEntityIds.length === 0) {
    const firstEnt = Object.keys(entities)[0];
    if (firstEnt) validEntityIds.push(firstEnt);
  }

  const title = String(args?.title || 'Interactive Tool').trim().slice(0, 64);
  const capabilities = Array.isArray(args?.capabilities) && args.capabilities.length > 0
    ? args.capabilities
    : ['read', 'write'];

  const job = await invokeDispatchJob(dispatchJob, store, actor, {
    spaceId: targetSpaceId,
    kind: 'widget_subagent',
    progressStage: 'planning',
    agentIcon: 'constellation',
    contextSnapshot: {
      threadId: threadId || null,
      originSpaceId: targetSpaceId,
      cardId: args?.cardId || null,
      intent: 'create_custom_widget',
    },
    payload: {
      title,
      prompt: args?.widgetPrompt || title,
      widgetPrompt: args?.widgetPrompt || title,
      cardId: args?.cardId || null,
      boundEntityIds: [...new Set(validEntityIds)],
      capabilities,
      threadId: threadId || null,
    },
  });

  state.dispatchedJobs.push(job);
  state.emittedBlocks.push({
    id: makeId('blk_build'),
    type: 'build_card',
    taskId: job.id,
    title,
    spaceId: targetSpaceId,
    cardId: args?.cardId || null,
    status: 'building',
  });

  return {
    ok: true,
    taskId: job.id,
    spaceId: targetSpaceId,
    title,
    status: 'building',
    message: `Shaping "${title}" for your Space now.`,
  };
}

async function execUpsertRecords({ store, actor, activeSpaceId, collector, args, toolUseId = makeId('tu') }) {
  const state = ensureCollector(collector);
  const targetSpaceId = args?.spaceId || activeSpaceId;
  if (!targetSpaceId) {
    return { ok: false, error: 'SPACE_REQUIRED', message: 'Open a Space first to add or update items.' };
  }

  let detail;
  try {
    detail = await store.getSpaceDetail(actor, targetSpaceId);
  } catch (err) {
    return { ok: false, error: err?.code || 'FORBIDDEN', message: err?.message || 'Unable to access that Space.' };
  }

  const resolvedEntityId = resolveEntityInDocument(detail.document, args?.entityId);
  if (!resolvedEntityId) {
    return { ok: false, error: 'ENTITY_NOT_FOUND', message: 'Could not find that collection in the Space.' };
  }

  const op = args?.operation;
  let result;
  try {
    if (op === 'create') {
      result = await store.createRecord(actor, targetSpaceId, resolvedEntityId, args?.values || {});
    } else if (op === 'update') {
      if (!args?.recordId) {
        return { ok: false, error: 'RECORD_ID_REQUIRED', message: 'Which item should be updated?' };
      }
      result = await store.updateRecord(actor, targetSpaceId, resolvedEntityId, args.recordId, args?.values || {});
    } else if (op === 'delete') {
      if (!args?.recordId) {
        return { ok: false, error: 'RECORD_ID_REQUIRED', message: 'Which item should be removed?' };
      }
      result = await store.deleteRecord(actor, targetSpaceId, resolvedEntityId, args.recordId);
    } else {
      return { ok: false, error: 'INVALID_OPERATION', message: 'Unsupported item action.' };
    }
  } catch (err) {
    state.emittedBlocks.push({
      id: makeId('blk_res'),
      type: 'tool_result',
      toolUseId,
      phase: 'failed',
      summary: err?.message || 'Could not save that item.',
    });
    return { ok: false, error: err?.code || 'WRITE_FAILED', message: err?.message || 'Could not save that item.' };
  }

  state.updatedSpace = await store.getSpaceDetail(actor, targetSpaceId);

  if (result.status === 'awaiting_approval') {
    const summary = 'Needs your okay — prepared this change and paused for owner approval in the Inbox.';
    state.emittedBlocks.push({
      id: makeId('blk_res'),
      type: 'tool_result',
      toolUseId,
      phase: 'succeeded',
      summary,
    });
    return { ok: true, status: 'awaiting_approval', task: result.task, message: summary };
  }

  const entLabel = detail.document?.entities?.[resolvedEntityId]?.label || 'your Space';
  const summary = op === 'delete'
    ? `Removed item from ${entLabel}.`
    : op === 'update'
      ? `Updated item in ${entLabel}.`
      : `Saved to ${entLabel}.`;
  state.emittedBlocks.push({
    id: makeId('blk_res'),
    type: 'tool_result',
    toolUseId,
    phase: 'succeeded',
    summary,
  });

  return {
    ok: true,
    status: result.status,
    record: result.record || null,
    message: summary,
  };
}

async function execQueryRecords({ store, actor, threadId, activeSpaceId, dispatchJob, collector, args, toolUseId = makeId('tu') }) {
  const state = ensureCollector(collector);
  const targetSpaceId = args?.spaceId || activeSpaceId;
  if (!targetSpaceId) {
    return { ok: false, error: 'SPACE_REQUIRED', message: 'Open a Space first to look up its items.' };
  }

  let detail;
  try {
    // getSpaceDetail strictly strips unauthorized Cards, Entities, Queries, and Records server-side
    detail = await store.getSpaceDetail(actor, targetSpaceId);
  } catch (err) {
    return { ok: false, error: err?.code || 'FORBIDDEN', message: err?.message || 'Unable to access that Space.' };
  }

  const visibleEntities = detail.document?.entities || {};
  let scopedEntityIds = Object.keys(visibleEntities);
  if (args?.entityId) {
    const resolved = resolveEntityInDocument(detail.document, args.entityId);
    if (!resolved) {
      return {
        ok: false,
        error: 'FORBIDDEN',
        message: 'That Card is private or not available to your role.',
      };
    }
    scopedEntityIds = [resolved];
  }

  if (args?.mode === 'codemode_analysis') {
    const job = await invokeDispatchJob(dispatchJob, store, actor, {
      spaceId: targetSpaceId,
      kind: 'codemode_subagent',
      progressStage: 'planning',
      agentIcon: 'spiral-galaxy',
      contextSnapshot: {
        threadId: threadId || null,
        originSpaceId: targetSpaceId,
        allowedEntityIds: scopedEntityIds,
        intent: 'codemode_analysis',
      },
      payload: {
        prompt: args?.question || 'Summarize this Space',
        entityId: args?.entityId || null,
        threadId: threadId || null,
      },
    });

    state.dispatchedJobs.push(job);
    state.emittedBlocks.push({
      id: makeId('blk_build'),
      type: 'build_card',
      taskId: job.id,
      title: `Summary: ${String(args?.question || 'Space').slice(0, 36)}`,
      spaceId: targetSpaceId,
      cardId: null,
      status: 'building',
    });

    return {
      ok: true,
      mode: 'codemode_analysis',
      taskId: job.id,
      status: 'building',
      message: 'Checking across your Cards now. Keep chatting while it finishes.',
    };
  }

  // Deterministic quick_query strictly over caller-authorized entities & rows
  const summaries = [];
  const metricParts = [];
  for (const eid of scopedEntityIds) {
    const ent = visibleEntities[eid];
    const rows = detail.recordsByEntity?.[eid] || [];
    const numEntry = Object.entries(ent.fields || {}).find(([, f]) =>
      ['number', 'currency', 'rating', 'progress'].includes(f.type)
    );
    let numericSummary = null;
    if (numEntry && rows.length > 0) {
      const [nfid, nfield] = numEntry;
      const nums = rows.map((r) => Number(r.values?.[nfid])).filter((n) => Number.isFinite(n));
      if (nums.length > 0) {
        const sum = nums.reduce((a, b) => a + b, 0);
        numericSummary = { field: nfield.label, sum: Number(sum.toFixed(2)), avg: Number((sum / nums.length).toFixed(2)) };
      }
    }

    const optEntry = Object.entries(ent.fields || {}).find(([, f]) => Array.isArray(f.options) && f.options.length > 0);
    let breakdown = null;
    if (optEntry && rows.length > 0) {
      const [ofid, ofield] = optEntry;
      breakdown = {};
      for (const r of rows) {
        const val = String(r.values?.[ofid] || 'Other');
        breakdown[val] = (breakdown[val] || 0) + 1;
      }
      breakdown = { field: ofield.label, counts: breakdown };
    }

    const previewRows = rows.slice(0, 6).map((r) => {
      const labeled = {};
      for (const [fid, val] of Object.entries(r.values || {})) {
        const label = ent.fields?.[fid]?.label || fid;
        labeled[label] = val;
      }
      return { id: r.id, values: labeled };
    });

    summaries.push({
      entityId: eid,
      label: ent.label,
      count: rows.length,
      ...(numericSummary ? { numericSummary } : {}),
      ...(breakdown ? { breakdown } : {}),
      sampleRows: previewRows,
    });
    metricParts.push(`${ent.label}: ${rows.length} item${rows.length === 1 ? '' : 's'}`);
  }

  const textSummary = metricParts.length > 0
    ? `Checked across your Cards in ${detail.space.name} — ${metricParts.join(', ')}.`
    : `${detail.space.name} does not have any tracked items yet.`;

  state.openui = `Stack([SectionHero(title='${String(detail.space.name || 'Space').replace(/'/g, '')}', subtitle='${textSummary.replace(/'/g, '')}')])`;
  state.emittedBlocks.push({
    id: makeId('blk_res'),
    type: 'tool_result',
    toolUseId,
    phase: 'succeeded',
    summary: textSummary,
  });

  return {
    ok: true,
    mode: 'quick_query',
    spaceId: targetSpaceId,
    spaceName: detail.space.name,
    entities: summaries,
    message: textSummary,
  };
}

async function execEditLivingDoc({ store, actor, activeSpaceId, collector, args, toolUseId = makeId('tu') }) {
  const state = ensureCollector(collector);
  const targetSpaceId = args?.spaceId || activeSpaceId;
  if (!targetSpaceId) {
    return { ok: false, error: 'SPACE_REQUIRED', message: 'Open a Space first to read or update its notes.' };
  }

  let detail;
  try {
    detail = await store.getSpaceDetail(actor, targetSpaceId);
  } catch (err) {
    return { ok: false, error: err?.code || 'FORBIDDEN', message: err?.message || 'Unable to access that Space.' };
  }

  const docIds = [
    ...new Set([
      ...Object.keys(detail.docsById || {}),
      ...Object.keys(detail.document?.docs || {}),
    ]),
  ];
  const targetDocId = args?.docId && docIds.includes(args.docId) ? args.docId : docIds[0];
  if (!targetDocId) {
    return { ok: false, error: 'DOC_NOT_FOUND', message: 'There is no note Card in this Space yet.' };
  }

  const doc = await store.getDoc(actor, targetSpaceId, targetDocId);
  const currentMarkdown = String(doc.markdownCache ?? doc.markdown_cache ?? '');
  const expectedVersion = doc.recordVersion ?? doc.record_version ?? 1;

  if (args?.mode === 'summarize') {
    const preview = currentMarkdown.trim().slice(0, 320);
    state.emittedBlocks.push({
      id: makeId('blk_res'),
      type: 'tool_result',
      toolUseId,
      phase: 'succeeded',
      summary: `Read "${doc.title || 'Notes'}"`,
    });
    return {
      ok: true,
      mode: 'summarize',
      spaceId: targetSpaceId,
      docId: targetDocId,
      title: doc.title || 'Notes',
      recordVersion: expectedVersion,
      markdownCache: currentMarkdown,
      message: preview ? `${doc.title || 'Notes'}: ${preview}` : `"${doc.title || 'Notes'}" is currently blank.`,
    };
  }

  if (!SHAPER_ROLES.has(detail.space.role)) {
    return { ok: false, error: 'FORBIDDEN', message: 'Only Space owners or co-editors can update notes.' };
  }

  const incoming = String(args?.patchMarkdown || '').trim();
  if (!incoming) {
    return { ok: false, error: 'EMPTY_PATCH', message: 'Provide the note text to add or update.' };
  }

  const nextMarkdown = currentMarkdown && !incoming.includes(currentMarkdown.split('\n')[0])
    ? `${currentMarkdown.trim()}\n\n${incoming.startsWith('-') || incoming.startsWith('#') ? incoming : `- ${incoming}`}`
    : incoming;

  const confirmationToken = `tok_${crypto.randomBytes(16).toString('hex')}`;
  const proposal = {
    spaceId: targetSpaceId,
    docId: targetDocId,
    title: args?.title ? String(args.title).trim() : doc.title,
    expectedVersion,
    previousMarkdown: currentMarkdown,
    proposedMarkdown: nextMarkdown,
    patchSnippet: incoming,
  };
  state.docProposal = proposal;

  // Never silently overwrite space_docs — emit reviewable Apply | Undo banner/card
  state.emittedBlocks.push({
    id: makeId('blk_act'),
    type: 'action_card',
    toolUseId,
    confirmationToken,
    title: `Update "${doc.title || 'Notes'}"`,
    description: `Nebula suggested an update to your ${doc.title || 'Notes'} note: "${incoming.slice(0, 120)}". Nothing changes until you apply it.`,
    confirmLabel: 'Apply',
    cancelLabel: 'Undo',
    actionKind: 'apply_doc_patch',
    actionPayload: {
      spaceId: targetSpaceId,
      docId: targetDocId,
      title: proposal.title,
      markdownCache: nextMarkdown,
      expectedVersion,
    },
  });

  return {
    ok: true,
    mode: 'propose_patch',
    status: 'pending_review',
    toolUseId,
    confirmationToken,
    proposal,
    message: `Suggested an update to your ${doc.title || 'Notes'} doc. Click Apply to save it.`,
  };
}

async function execCreatePoll({ store, actor, threadId, activeSpaceId, collector, args, toolUseId = makeId('tu') }) {
  const state = ensureCollector(collector);
  const targetSpaceId = args?.spaceId || activeSpaceId;
  if (!targetSpaceId) {
    return { ok: false, error: 'SPACE_REQUIRED', message: 'Open a Space first to share a poll.' };
  }

  let detail;
  try {
    detail = await store.getSpaceDetail(actor, targetSpaceId);
  } catch (err) {
    return { ok: false, error: err?.code || 'FORBIDDEN', message: err?.message || 'Unable to access that Space.' };
  }

  const role = detail.space.role;
  if (role === 'viewer') {
    return { ok: false, error: 'FORBIDDEN', message: 'Viewers cannot create polls in this Space.' };
  }
  if (args?.cardId) {
    const card = findCardInSpace(detail, args.cardId);
    const access = card ? (card.access || card.permissions?.[role] || 'none') : 'none';
    if (!card || (access !== 'use' && access !== 'shape')) {
      return { ok: false, error: 'FORBIDDEN', message: 'You need edit or member access on that Card to add a poll.' };
    }
  }

  const cleanOptions = (Array.isArray(args?.options) ? args.options : [])
    .map((o) => String(o || '').trim())
    .filter(Boolean)
    .slice(0, 10);
  if (cleanOptions.length < 2) {
    return { ok: false, error: 'INVALID_POLL_OPTIONS', message: 'Please include at least 2 poll choices.' };
  }

  const pollService = await getOptionalModule('./poll-service.js');
  let poll;
  if (pollService && typeof pollService.createPoll === 'function') {
    poll = await pollService.createPoll(store, actor, targetSpaceId, {
      cardId: args?.cardId || null,
      threadId: threadId || null,
      question: String(args?.question || '').trim(),
      options: cleanOptions,
      allowMultiple: Boolean(args?.allowMultiple),
      anonymous: Boolean(args?.anonymous),
    });
  } else if (typeof store.createPoll === 'function') {
    poll = await store.createPoll(actor, targetSpaceId, {
      cardId: args?.cardId || null,
      threadId: threadId || null,
      question: String(args?.question || '').trim(),
      options: cleanOptions,
      allowMultiple: Boolean(args?.allowMultiple),
      anonymous: Boolean(args?.anonymous),
    });
  } else {
    poll = {
      id: makeId('pol'),
      spaceId: targetSpaceId,
      cardId: args?.cardId || null,
      threadId: threadId || null,
      question: String(args?.question || '').trim(),
      options: cleanOptions.map((label, idx) => ({ id: `opt_${idx + 1}`, label, votes: 0 })),
      allowMultiple: Boolean(args?.allowMultiple),
      anonymous: Boolean(args?.anonymous),
      status: 'open',
      createdBy: actor.id,
      createdAt: new Date().toISOString(),
    };
  }

  state.poll = poll;
  state.emittedBlocks.push({
    id: makeId('blk_poll'),
    type: 'poll_card',
    pollId: poll.id,
    spaceId: targetSpaceId,
  });

  return {
    ok: true,
    poll,
    toolUseId,
    message: `Created a poll: "${poll.question}"`,
  };
}

function execProposeAction({ collector, args, toolUseId = makeId('tu') }) {
  const state = ensureCollector(collector);
  const confirmationToken = `tok_${crypto.randomBytes(16).toString('hex')}`;
  const card = {
    id: makeId('blk_act'),
    type: 'action_card',
    toolUseId,
    confirmationToken,
    title: String(args?.title || 'Confirm action').trim(),
    description: String(args?.description || '').trim(),
    confirmLabel: String(args?.confirmLabel || 'Confirm').trim(),
    cancelLabel: args?.cancelLabel ? String(args.cancelLabel).trim() : 'Cancel',
    actionKind: args?.actionKind,
    actionPayload: args?.actionPayload && typeof args.actionPayload === 'object' ? args.actionPayload : {},
  };
  state.emittedBlocks.push(card);
  return {
    ok: true,
    status: 'pending',
    toolUseId,
    confirmationToken,
    title: card.title,
  };
}

function execAskClarification({ collector, args, toolUseId = makeId('tu') }) {
  const state = ensureCollector(collector);
  const choices = (Array.isArray(args?.choices) ? args.choices : []).slice(0, 4).map((c, idx) => ({
    id: String(c.id || `choice_${idx + 1}`),
    label: String(c.label || `Option ${idx + 1}`),
    ...(c.description ? { description: String(c.description) } : {}),
    ...(c.nextTool ? { nextTool: String(c.nextTool) } : {}),
    ...(c.actionKind ? { actionKind: String(c.actionKind) } : {}),
    ...(c.actionPayload && typeof c.actionPayload === 'object' ? { actionPayload: c.actionPayload } : {}),
  }));
  const card = {
    id: makeId('blk_q'),
    type: 'question_card',
    toolUseId,
    question: String(args?.question || 'How would you like to shape this?').trim(),
    choices,
    ...(args?.allowFreeText !== undefined ? { allowFreeText: Boolean(args.allowFreeText) } : {}),
  };
  state.emittedBlocks.push(card);
  return {
    ok: true,
    status: 'awaiting_choice',
    toolUseId,
    question: card.question,
    choices,
  };
}

function pushCanvasCommand(state, type, args = {}, overrides = {}) {
  const cmd = {
    type,
    spaceId: overrides.spaceId !== undefined ? overrides.spaceId : (args?.targetSpaceId || args?.spaceId || null),
    cardId: overrides.cardId !== undefined ? overrides.cardId : (args?.cardId ?? null),
    x: typeof args?.x === 'number' && Number.isFinite(args.x) ? args.x : null,
    y: typeof args?.y === 'number' && Number.isFinite(args.y) ? args.y : null,
    zoom: typeof args?.zoom === 'number' && Number.isFinite(args.zoom) ? args.zoom : null,
    preset: args?.viewportPreset ?? null,
    layoutMode: overrides.layoutMode !== undefined ? overrides.layoutMode : (args?.layoutMode ?? null),
    arrangement: overrides.arrangement !== undefined ? overrides.arrangement : (args?.arrangement ?? null),
  };
  state.canvasCommands.push(cmd);
  return cmd;
}

export async function execManageDesk({ store, actor, activeSpaceId, openCardIds, collector, args, toolUseId = makeId('tu') }) {
  const state = ensureCollector(collector);
  if (!state.toolCalls.some((tc) => (tc?.toolCallId && tc.toolCallId === toolUseId) || tc === 'manage_desk')) {
    state.toolCalls.push({ toolCallId: toolUseId, toolName: 'manage_desk' });
  }
  const action = args?.action;
  const sId = args?.spaceId || activeSpaceId;

  try {
    if (action === 'switch_space') {
      const targetId = args?.targetSpaceId || sId;
      if (!targetId) {
        return { ok: false, error: 'SPACE_REQUIRED', message: 'Which Space would you like to open?' };
      }
      const detail = await store.getSpaceDetail(actor, targetId);
      state.updatedSpace = detail;
      const summary = `Switched to "${detail.space.name}".`;
      state.emittedBlocks.push({ id: makeId('blk_res'), type: 'tool_result', toolUseId, phase: 'succeeded', summary });
      return { ok: true, action, spaceId: targetId, space: detail.space, message: summary };
    }

    if (action === 'focus_canvas_space' || action === 'add_space_to_canvas') {
      const targetId = args?.targetSpaceId || sId;
      if (!targetId) {
        return {
          ok: false,
          error: 'SPACE_REQUIRED',
          message: action === 'focus_canvas_space'
            ? 'Which Space would you like to focus on your canvas?'
            : 'Which Space would you like to add to your canvas?',
        };
      }
      const detail = await store.getSpaceDetail(actor, targetId);
      state.updatedSpace = detail;
      const cmd = pushCanvasCommand(state, action, args, { spaceId: targetId });
      const summary = action === 'focus_canvas_space'
        ? `Focused "${detail.space?.name || 'Space'}" on your canvas.`
        : `Added "${detail.space?.name || 'Space'}" to your canvas.`;
      state.emittedBlocks.push({ id: makeId('blk_res'), type: 'tool_result', toolUseId, phase: 'succeeded', summary });
      return { ok: true, action, spaceId: targetId, space: detail.space, canvasCommand: cmd, message: summary };
    }

    if (action === 'focus_canvas_card') {
      const targetId = args?.targetSpaceId || sId;
      if (!targetId) {
        return { ok: false, error: 'SPACE_REQUIRED', message: 'Which Space is that Card in?' };
      }
      if (!args?.cardId) {
        return { ok: false, error: 'CARD_REQUIRED', message: 'Which Card would you like to focus on?' };
      }
      const detail = await store.getSpaceDetail(actor, targetId);
      const card = findCardInSpace(detail, args.cardId);
      if (!card) {
        return { ok: false, error: 'FORBIDDEN', message: 'You do not have access to that Card.' };
      }
      state.updatedSpace = detail;
      const cmd = pushCanvasCommand(state, action, args, { spaceId: targetId, cardId: args.cardId });
      const summary = `Focused "${card.title || 'Card'}" on your canvas.`;
      state.emittedBlocks.push({ id: makeId('blk_res'), type: 'tool_result', toolUseId, phase: 'succeeded', summary });
      return { ok: true, action, spaceId: targetId, cardId: args.cardId, canvasCommand: cmd, message: summary };
    }

    if (action === 'set_canvas_viewport' || action === 'arrange_canvas' || action === 'set_layout_mode') {
      const explicitSpaceId = args?.targetSpaceId || args?.spaceId || null;
      if (explicitSpaceId) {
        const detail = await store.getSpaceDetail(actor, explicitSpaceId);
        state.updatedSpace = detail;
      }
      const resolvedSpaceId = explicitSpaceId || activeSpaceId || null;

      if (action === 'set_layout_mode') {
        const nextLayoutMode = args?.layoutMode === 'sidebar' ? 'sidebar' : 'canvas';
        const cmd = pushCanvasCommand(state, action, args, { spaceId: resolvedSpaceId, layoutMode: nextLayoutMode });
        const summary = nextLayoutMode === 'canvas' ? 'Switched to Canvas view.' : 'Switched to Sidebar view.';
        state.emittedBlocks.push({ id: makeId('blk_res'), type: 'tool_result', toolUseId, phase: 'succeeded', summary });
        return { ok: true, action, layoutMode: nextLayoutMode, spaceId: resolvedSpaceId, canvasCommand: cmd, message: summary };
      }

      if (action === 'arrange_canvas') {
        const arrangement = ['side_by_side', 'grid', 'reset_positions'].includes(args?.arrangement)
          ? args.arrangement
          : 'side_by_side';
        const cmd = pushCanvasCommand(state, action, args, { spaceId: resolvedSpaceId, arrangement });
        const summaryMap = {
          side_by_side: 'Arranged your Spaces side by side on the canvas.',
          grid: 'Arranged your Spaces in a grid on the canvas.',
          reset_positions: 'Reset your Space positions on the canvas.',
        };
        const summary = summaryMap[arrangement];
        state.emittedBlocks.push({ id: makeId('blk_res'), type: 'tool_result', toolUseId, phase: 'succeeded', summary });
        return { ok: true, action, arrangement, spaceId: resolvedSpaceId, canvasCommand: cmd, message: summary };
      }

      const cmd = pushCanvasCommand(state, action, args, { spaceId: resolvedSpaceId });
      const presetSummaryMap = {
        fit_all: 'Adjusted your canvas to show all Spaces.',
        zoom_in: 'Zoomed in on your canvas.',
        zoom_out: 'Zoomed out on your canvas.',
        reset: 'Reset your canvas view.',
      };
      const summary = (args?.viewportPreset && presetSummaryMap[args.viewportPreset]) || 'Updated your canvas view.';
      state.emittedBlocks.push({ id: makeId('blk_res'), type: 'tool_result', toolUseId, phase: 'succeeded', summary });
      return { ok: true, action, spaceId: resolvedSpaceId, canvasCommand: cmd, message: summary };
    }

    if (!sId) {
      return { ok: false, error: 'SPACE_REQUIRED', message: 'Open a Space first.' };
    }

    if (action === 'open_card' || action === 'minimize_card' || action === 'hide_card') {
      const detail = await store.getSpaceDetail(actor, sId);
      const visibleCards = detail.document?.cards || [];
      const visibleIds = new Set(visibleCards.map((c) => c.id));
      if (args?.cardId && !visibleIds.has(args.cardId)) {
        return { ok: false, error: 'FORBIDDEN', message: 'You do not have access to that Card.' };
      }
      const currentOpen = Array.isArray(detail.desk?.openCardIds) ? [...detail.desk.openCardIds] : [...(openCardIds || [])];
      const currentMin = Array.isArray(detail.desk?.minimizedCardIds) ? [...detail.desk.minimizedCardIds] : [];
      const nextViews = { ...(detail.desk?.activeViewMap || {}) };

      let nextOpen = currentOpen;
      let nextMin = currentMin;
      if (action === 'open_card') {
        if (!args?.cardId) return { ok: false, error: 'CARD_REQUIRED', message: 'Which Card should I open?' };
        nextOpen = [...new Set([...currentOpen, args.cardId])];
        nextMin = currentMin.filter((id) => id !== args.cardId);
        if (args.viewId) nextViews[args.cardId] = args.viewId;
      } else if (action === 'minimize_card') {
        if (args?.cardId) {
          nextOpen = currentOpen.filter((id) => id !== args.cardId);
          nextMin = [...new Set([...currentMin, args.cardId])];
        } else {
          nextMin = [...new Set([...currentMin, ...currentOpen])];
          nextOpen = [];
        }
      } else if (action === 'hide_card') {
        if (args?.cardId) {
          nextOpen = currentOpen.filter((id) => id !== args.cardId);
          nextMin = currentMin.filter((id) => id !== args.cardId);
        } else {
          nextMin = [...new Set([...currentMin, ...currentOpen])];
          nextOpen = [];
        }
      }

      await store.updateDeskState(actor, sId, { openCardIds: nextOpen, minimizedCardIds: nextMin, activeViewMap: nextViews });
      state.updatedSpace = await store.getSpaceDetail(actor, sId);
      const summary = action === 'open_card'
        ? 'Opened that Card on your desk.'
        : args?.cardId
          ? 'Minimized that Card to your desk.'
          : 'Minimized all open Cards to Living Tiles on your desk.';
      state.emittedBlocks.push({ id: makeId('blk_res'), type: 'tool_result', toolUseId, phase: 'succeeded', summary });
      return { ok: true, action, spaceId: sId, openCardIds: nextOpen, minimizedCardIds: nextMin, message: summary };
    }

    if (action === 'set_theme') {
      const detail = await store.getSpaceDetail(actor, sId);
      if (!SHAPER_ROLES.has(detail.space.role)) {
        return { ok: false, error: 'FORBIDDEN', message: 'Only Space owners or co-editors can change the Space theme.' };
      }
      const nextTheme = VALID_THEMES.includes(args?.theme) ? args.theme : 'cream';
      await store.saveDraft(actor, sId, { ...detail.document, theme: nextTheme });
      await store.publishDraft(actor, sId);
      state.updatedSpace = await store.getSpaceDetail(actor, sId);
      const summary = `Updated the Space theme to ${nextTheme}.`;
      state.emittedBlocks.push({ id: makeId('blk_res'), type: 'tool_result', toolUseId, phase: 'succeeded', summary });
      return { ok: true, action, spaceId: sId, theme: nextTheme, message: summary };
    }

    const portability = await getOptionalModule('./card-portability.js');

    if (action === 'move_card') {
      if (!args?.cardId || !args?.targetSpaceId) {
        return { ok: false, error: 'PARAMS_REQUIRED', message: 'Specify the Card and destination Space.' };
      }
      if (portability && typeof portability.moveCard === 'function') {
        const res = await portability.moveCard(store, actor, {
          sourceSpaceId: sId,
          cardId: args.cardId,
          targetSpaceId: args.targetSpaceId,
        });
        state.updatedSpace = res.targetSpace || await store.getSpaceDetail(actor, args.targetSpaceId);
        const summary = `Moved Card to ${state.updatedSpace?.space?.name || 'the destination Space'}.`;
        state.emittedBlocks.push({ id: makeId('blk_res'), type: 'tool_result', toolUseId, phase: 'succeeded', summary });
        return { ok: true, action, ...res, message: summary };
      }
      return { ok: false, error: 'NOT_AVAILABLE', message: 'Moving Cards between Spaces is unavailable right now.' };
    }

    if (action === 'copy_card') {
      if (!args?.cardId || !args?.targetSpaceId) {
        return { ok: false, error: 'PARAMS_REQUIRED', message: 'Specify the Card and destination Space.' };
      }
      if (portability && typeof portability.copyCard === 'function') {
        const res = await portability.copyCard(store, actor, {
          sourceSpaceId: sId,
          cardId: args.cardId,
          targetSpaceId: args.targetSpaceId,
          includeData: Boolean(args.includeData),
        });
        state.updatedSpace = res.targetSpace || await store.getSpaceDetail(actor, args.targetSpaceId);
        const summary = `Copied Card to ${state.updatedSpace?.space?.name || 'the destination Space'}.`;
        state.emittedBlocks.push({ id: makeId('blk_res'), type: 'tool_result', toolUseId, phase: 'succeeded', summary });
        return { ok: true, action, ...res, message: summary };
      }
      return { ok: false, error: 'NOT_AVAILABLE', message: 'Copying Cards between Spaces is unavailable right now.' };
    }

    if (action === 'pin_home') {
      if (!args?.cardId) {
        return { ok: false, error: 'CARD_REQUIRED', message: 'Specify which Card to pin to your home desk.' };
      }
      const detail = await store.getSpaceDetail(actor, sId);
      if (!findCardInSpace(detail, args.cardId)) {
        return { ok: false, error: 'FORBIDDEN', message: 'You do not have access to that Card.' };
      }
      let res;
      if (portability && typeof portability.pinCardToHome === 'function') {
        res = await portability.pinCardToHome(store, actor, { spaceId: sId, cardId: args.cardId });
      } else if (typeof store.pinHomeCard === 'function') {
        res = await store.pinHomeCard(actor, { spaceId: sId, cardId: args.cardId });
      } else {
        res = { pin: { spaceId: sId, cardId: args.cardId } };
      }
      const summary = 'Pinned that Card to your home desk.';
      state.emittedBlocks.push({ id: makeId('blk_res'), type: 'tool_result', toolUseId, phase: 'succeeded', summary });
      return { ok: true, action, ...res, message: summary };
    }

    return { ok: false, error: 'INVALID_DESK_ACTION', message: 'Unsupported desk action.' };
  } catch (err) {
    return { ok: false, error: err?.code || 'DESK_ERROR', message: err?.message || 'Unable to update your desk.' };
  }
}

async function execManageJobs({ store, actor, threadId, dispatchJob, collector, args, toolUseId = makeId('tu') }) {
  const state = ensureCollector(collector);
  const action = args?.action || 'list';
  const activeJobs = (await store.listActiveJobs(actor, {})) || [];

  if (action === 'list') {
    const running = activeJobs.filter((j) => j.status === 'running' || j.status === 'pending');
    const summary = running.length === 0
      ? 'All background work is complete! Your Spaces and Cards are ready on your desk.'
      : `Here is what's currently building:\n${running.map((j) => `• ${j.payload?.prompt || j.title || j.kind} (${j.progressStage || j.status})`).join('\n')}`;
    state.emittedBlocks.push({ id: makeId('blk_res'), type: 'tool_result', toolUseId, phase: 'succeeded', summary });
    return { ok: true, action: 'list', jobs: running, allRecentJobs: activeJobs, message: summary };
  }

  if (action === 'cancel') {
    const target = args?.taskId
      ? activeJobs.find((j) => j.id === args.taskId)
      : activeJobs.find((j) => j.status === 'running' || j.status === 'pending');
    if (!target) {
      return { ok: false, error: 'TASK_NOT_FOUND', message: 'There is nothing building in the background right now.' };
    }
    if (target.requestedBy && target.requestedBy !== actor.id) {
      return { ok: false, error: 'FORBIDDEN', message: 'You can only cancel builds you started.' };
    }
    abortRunningJob(target.id);
    await store.cancelTask(actor, target.id, { note: 'Cancelled by user via Chat' });
    const summary = `Cancelled "${target.payload?.prompt || target.title || target.id}".`;
    state.emittedBlocks.push({
      id: makeId('blk_build'),
      type: 'build_card',
      taskId: target.id,
      title: target.title || target.payload?.prompt || 'Cancelled build',
      spaceId: target.spaceId || null,
      status: 'cancelled',
    });
    return { ok: true, action: 'cancel', taskId: target.id, status: 'cancelled', message: summary };
  }

  if (action === 'retry') {
    const target = args?.taskId
      ? activeJobs.find((j) => j.id === args.taskId)
      : activeJobs.find((j) => j.status === 'failed' || j.status === 'cancelled');
    if (!target) {
      return { ok: false, error: 'TASK_NOT_FOUND', message: 'Could not find a build to retry.' };
    }
    if (target.requestedBy && target.requestedBy !== actor.id) {
      return { ok: false, error: 'FORBIDDEN', message: 'You can only retry builds you started.' };
    }
    const job = await invokeDispatchJob(dispatchJob, store, actor, {
      spaceId: target.spaceId || null,
      kind: target.kind || 'builder_subagent',
      progressStage: 'planning',
      agentIcon: target.agentIcon || 'constellation',
      contextSnapshot: { threadId: threadId || null, retriedFromTaskId: target.id },
      payload: target.payload || {},
    });
    state.dispatchedJobs.push(job);
    state.emittedBlocks.push({
      id: makeId('blk_build'),
      type: 'build_card',
      taskId: job.id,
      title: job.title || target.title || 'Retrying build',
      spaceId: job.spaceId || null,
      status: 'building',
    });
    return { ok: true, action: 'retry', taskId: job.id, status: 'building', message: 'Restarted that build in the background.' };
  }

  return { ok: false, error: 'INVALID_JOB_ACTION', message: 'Unsupported build action.' };
}

/**
 * Builds all 14 Zod-validated AI SDK v7 tools for Nebula multi-turn tool calling.
 */
export function createNebulaToolset({
  store,
  actor,
  threadId = null,
  activeSpaceId = null,
  openCardIds = [],
  activeCardId = null,
  activeViewId = null,
  runningJobs = [],
  dispatchJob = null,
  collector = null,
  connectorPool = null,
  connectors = [],
  principal = null,
}) {
  const state = ensureCollector(collector);
  const ctx = {
    store,
    actor,
    threadId,
    activeSpaceId,
    openCardIds,
    activeCardId,
    activeViewId,
    runningJobs,
    dispatchJob,
    collector: state,
    connectorPool,
    connectors,
    principal,
  };

  return {
    create_space: tool({
      description:
        'Create a brand-new Space for any user goal (even if another Space is currently open). Dispatches async Space synthesis without blocking Chat.',
      inputSchema: z.object({
        goal: z.string().min(1).describe('User goal for the brand-new Space.'),
        suggestedName: z.string().optional().describe('Short 2-5 word title for the new Space.'),
        suggestedIcon: z.string().optional().describe('Optional app icon id.'),
        theme: z.enum(VALID_THEMES).optional().describe('Optional color theme.'),
        starterNeeds: z.array(z.string()).optional().describe('Starter Cards or lists to include.'),
      }),
      execute: async (args) => execCreateSpace({ ...ctx, args }),
    }),

    evolve_space: tool({
      description:
        'Add new Cards, tabs/views, fields, checklists, or Living Docs to an existing Space without losing existing data.',
      inputSchema: z.object({
        spaceId: z.string().optional().describe('Space ID to update. Defaults to the currently open Space.'),
        changeRequest: z.string().min(1).describe('Requested addition or layout change.'),
        targetCardId: z.string().optional().describe('Optional Card ID to update.'),
        dependsOnTaskId: z.string().optional().describe('Optional running build ID to chain behind.'),
      }),
      execute: async (args) => execEvolveSpace({ ...ctx, args }),
    }),

    create_custom_widget: tool({
      description:
        'Create a bespoke interactive tool, calculator, or custom visualizer Card bound to Space data collections.',
      inputSchema: z.object({
        spaceId: z.string().optional().describe('Space ID to add the custom Card to. Defaults to active Space.'),
        cardId: z.string().optional().describe('Optional Card ID to place the custom tool inside.'),
        title: z.string().min(1).describe('Plain-English title for the interactive tool.'),
        widgetPrompt: z.string().min(1).describe('Detailed description of the interactive layout and behavior.'),
        boundEntityIds: z.array(z.string()).optional().describe('Collection IDs the custom tool may read or update.'),
        capabilities: z.array(z.enum(['read', 'write', 'request_action'])).optional().describe('Permitted data capabilities.'),
      }),
      execute: async (args) => execCreateCustomWidget({ ...ctx, args }),
    }),

    upsert_records: tool({
      description:
        'Create, update, or delete an item inside a Space collection immediately, honoring Space permissions and owner approval rules.',
      inputSchema: z.object({
        spaceId: z.string().optional().describe('Target Space ID. Defaults to active Space.'),
        entityId: z.string().min(1).describe('Target collection ID inside the Space.'),
        operation: z.enum(['create', 'update', 'delete']).describe('Write operation to perform.'),
        recordId: z.string().optional().describe('Existing item ID for update or delete.'),
        values: z.record(z.string(), z.unknown()).optional().describe('Field values to save.'),
      }),
      execute: async (args, opts) => execUpsertRecords({ ...ctx, args, toolUseId: opts?.toolCallId || makeId('tu') }),
    }),

    query_records: tool({
      description:
        'Answer questions, count items, or run deeper cross-Card summaries and calculations over authorized Space items.',
      inputSchema: z.object({
        spaceId: z.string().optional().describe('Target Space ID. Defaults to active Space.'),
        entityId: z.string().optional().describe('Optional collection ID to scope the query to.'),
        question: z.string().min(1).describe('What the user wants to summarize or look up.'),
        mode: z.enum(['quick_query', 'codemode_analysis']).describe('Use quick_query for fast lookups, or codemode_analysis for multi-Card analysis.'),
      }),
      execute: async (args, opts) => execQueryRecords({ ...ctx, args, toolUseId: opts?.toolCallId || makeId('tu') }),
    }),

    edit_living_doc: tool({
      description:
        'Read/summarize a Living Doc note Card or propose a reviewable Apply/Undo update without silently overwriting existing text.',
      inputSchema: z.object({
        spaceId: z.string().optional().describe('Target Space ID. Defaults to active Space.'),
        docId: z.string().optional().describe('Doc ID. Defaults to the Space primary doc.'),
        mode: z.enum(['summarize', 'propose_patch']).describe('Read/summarize or propose a reviewable patch.'),
        patchMarkdown: z.string().optional().describe('Markdown text to append or update when mode is propose_patch.'),
        title: z.string().optional().describe('Optional updated title.'),
      }),
      execute: async (args, opts) => execEditLivingDoc({ ...ctx, args, toolUseId: opts?.toolCallId || makeId('tu') }),
    }),

    create_poll: tool({
      description:
        'Create a shared Space poll with 2 to 10 options for collaborators to vote on in Chat or a Card.',
      inputSchema: z.object({
        spaceId: z.string().optional().describe('Target Space ID. Defaults to active Space.'),
        cardId: z.string().optional().describe('Optional Card ID to attach the poll to.'),
        question: z.string().min(1).describe('Poll question.'),
        options: z.array(z.string().min(1)).min(2).max(10).describe('2 to 10 poll options.'),
        allowMultiple: z.boolean().optional().describe('Allow selecting multiple choices.'),
        anonymous: z.boolean().optional().describe('Hide voter names from results.'),
      }),
      execute: async (args, opts) => execCreatePoll({ ...ctx, args, toolUseId: opts?.toolCallId || makeId('tu') }),
    }),

    propose_action: tool({
      description:
        'Emit a clickable confirmation card in Chat before running a meaningful Space creation, update, or write action.',
      inputSchema: z.object({
        title: z.string().min(1).describe('Short card title.'),
        description: z.string().min(1).describe('Plain-English explanation of what confirming will do.'),
        confirmLabel: z.string().min(1).describe('Confirm button label, e.g. "Create Space".'),
        cancelLabel: z.string().optional().describe('Cancel button label.'),
        actionKind: z.enum([
          'create_space',
          'evolve_space',
          'create_custom_widget',
          'create_poll',
          'upsert_records',
          'manage_desk',
          'apply_doc_patch',
        ]).describe('Action to execute if confirmed.'),
        actionPayload: z.record(z.string(), z.unknown()).describe('Arguments bound to the action.'),
      }),
      execute: async (args, opts) => execProposeAction({ collector: state, args, toolUseId: opts?.toolCallId || makeId('tu') }),
    }),

    ask_clarification: tool({
      description:
        'Ask a brief clarifying question with 2 to 4 clickable choice chips when the user goal has meaningful options.',
      inputSchema: z.object({
        question: z.string().min(1).describe('Short plain-English question.'),
        choices: z.array(
          z.object({
            id: z.string().min(1),
            label: z.string().min(1),
            description: z.string().optional(),
            nextTool: z.string().optional(),
          })
        ).min(2).max(4).describe('2 to 4 clickable options.'),
        allowFreeText: z.boolean().optional().describe('Whether free-text replies are also welcome.'),
      }),
      execute: async (args, opts) => execAskClarification({ collector: state, args, toolUseId: opts?.toolCallId || makeId('tu') }),
    }),

    manage_desk: tool({
      description:
        'Invoke this tool directly to switch Spaces, open/minimize/hide Cards, change Space themes, move/copy Cards across Spaces, pin a Card to Home, or pan, zoom, focus, arrange Spaces/Cards on the Infinite Canvas and toggle Sidebar vs Canvas layout. Never output raw JSON actions in prose.',
      inputSchema: z.object({
        action: z.enum([
          'switch_space',
          'open_card',
          'minimize_card',
          'hide_card',
          'set_theme',
          'move_card',
          'copy_card',
          'pin_home',
          'focus_canvas_space',
          'focus_canvas_card',
          'add_space_to_canvas',
          'set_canvas_viewport',
          'arrange_canvas',
          'set_layout_mode',
        ]).describe('Desk or Infinite Canvas action to run.'),
        spaceId: z.string().optional().describe('Current/source Space ID. Defaults to active Space.'),
        targetSpaceId: z.string().optional().describe('Destination Space ID.'),
        cardId: z.string().optional().describe('Target Card ID.'),
        viewId: z.string().optional().describe('Target view/tab ID when opening a Card.'),
        theme: z.enum(VALID_THEMES).optional().describe('Theme preset for set_theme.'),
        includeData: z.boolean().optional().describe('Whether copy_card should also copy existing items.'),
        x: z.number().optional().describe('Optional canvas X coordinate.'),
        y: z.number().optional().describe('Optional canvas Y coordinate.'),
        zoom: z.number().optional().describe('Optional canvas zoom level.'),
        viewportPreset: z.enum(['fit_all', 'reset', 'zoom_in', 'zoom_out']).optional().describe('Canvas viewport preset.'),
        layoutMode: z.enum(['sidebar', 'canvas']).optional().describe('Workspace layout mode.'),
        arrangement: z.enum(['side_by_side', 'grid', 'reset_positions']).optional().describe('Canvas arrangement preset.'),
      }),
      execute: async (args, opts) => execManageDesk({ ...ctx, args, toolUseId: opts?.toolCallId || makeId('tu') }),
    }),

    manage_jobs: tool({
      description:
        'Check status of active Space/Card builds, cancel a running build, or retry a cancelled/failed build.',
      inputSchema: z.object({
        action: z.enum(['list', 'cancel', 'retry']).describe('Job action.'),
        taskId: z.string().optional().describe('Specific job/task ID to cancel or retry.'),
      }),
      execute: async (args, opts) => execManageJobs({ ...ctx, args, toolUseId: opts?.toolCallId || makeId('tu') }),
    }),

    ...createPersonalAssistantTools(ctx),
  };
}

const EXECUTABLE_DECISION_ACTIONS = new Set([
  'create_space',
  'evolve_space',
  'create_custom_widget',
  'create_poll',
  'upsert_records',
  'manage_desk',
  'apply_doc_patch',
]);

async function executeDecisionAction({
  store,
  actor,
  threadId,
  activeSpaceId,
  openCardIds,
  dispatchJob,
  collector,
  actionKind,
  payload,
  fallbackTitle,
  toolUseId,
}) {
  switch (actionKind) {
    case 'create_space':
      return await execCreateSpace({
        store,
        actor,
        threadId,
        activeSpaceId,
        openCardIds,
        dispatchJob,
        collector,
        args: { goal: payload.goal || payload.prompt || fallbackTitle, ...payload },
      });
    case 'evolve_space':
      return await execEvolveSpace({
        store,
        actor,
        threadId,
        activeSpaceId,
        runningJobs: [],
        dispatchJob,
        collector,
        args: payload,
      });
    case 'create_custom_widget':
      return await execCreateCustomWidget({
        store,
        actor,
        threadId,
        activeSpaceId,
        dispatchJob,
        collector,
        args: payload,
      });
    case 'create_poll':
      return await execCreatePoll({
        store,
        actor,
        threadId,
        activeSpaceId,
        collector,
        args: payload,
      });
    case 'upsert_records':
      return await execUpsertRecords({
        store,
        actor,
        activeSpaceId,
        collector,
        args: payload,
        toolUseId,
      });
    case 'manage_desk':
      return await execManageDesk({
        store,
        actor,
        activeSpaceId,
        openCardIds,
        collector,
        args: payload,
        toolUseId,
      });
    case 'apply_doc_patch': {
      const saved = await store.saveDoc(actor, payload.spaceId || activeSpaceId, payload.docId, {
        markdownCache: payload.markdownCache,
        title: payload.title,
        expectedVersion: payload.expectedVersion,
      });
      collector.updatedSpace = await store.getSpaceDetail(actor, payload.spaceId || activeSpaceId);
      return {
        ok: true,
        doc: saved?.doc || saved,
        message: `Updated "${payload.title || 'Notes'}".`,
      };
    }
    default:
      throw new V3StoreError(400, 'UNSUPPORTED_ACTION_KIND', `Unsupported actionKind "${String(actionKind)}".`);
  }
}

/**
 * Atomically executes or cancels a pending `action_card` or `question_card` decision (1-time idempotent).
 */
export async function executePendingDecision({
  store,
  actor,
  threadId,
  messageId,
  toolUseId,
  confirmationToken = null,
  outcome = 'confirmed',
  choiceId = null,
  dispatchJob = null,
}) {
  if (!threadId || !messageId || !toolUseId) {
    throw new V3StoreError(400, 'INVALID_DECISION_REQUEST', 'threadId, messageId, and toolUseId are required.');
  }
  if (!['confirmed', 'cancelled'].includes(outcome)) {
    throw new V3StoreError(400, 'INVALID_DECISION_OUTCOME', 'Outcome must be "confirmed" or "cancelled".');
  }

  const key = decisionKey(threadId, messageId, toolUseId);
  if (inFlightDecisions.has(key)) {
    throw new V3StoreError(409, 'DECISION_IN_PROGRESS', 'This confirmation is already being processed.');
  }

  inFlightDecisions.add(key);
  try {
    const threadRes = await store.getThreadMessages(actor, threadId);
    const messages = threadRes?.messages || [];
    const msg = messages.find((m) => m.id === messageId);
    if (!msg) {
      throw new V3StoreError(404, 'MESSAGE_NOT_FOUND', `Message "${messageId}" not found.`);
    }

    const blocks = extractMessageBlocks(msg);
    const blockIdx = blocks.findIndex(
      (b) => b?.toolUseId === toolUseId && (b.type === 'action_card' || b.type === 'question_card')
    );
    if (blockIdx === -1) {
      throw new V3StoreError(404, 'DECISION_NOT_FOUND', 'Pending confirmation or choice was not found on this message.');
    }

    const block = blocks[blockIdx];
    if (block.type === 'action_card' && block.confirmationToken) {
      if (!confirmationToken || confirmationToken !== block.confirmationToken) {
        throw new V3StoreError(403, 'INVALID_CONFIRMATION_TOKEN', 'Confirmation token is invalid or missing.');
      }
    }

    // 1-time atomic idempotency check (both persisted blocks and local fallback cache)
    const cached = resolvedDecisionCache.get(key);
    if (block.decision || (block.type === 'question_card' && block.selectedChoiceId) || cached) {
      return {
        ok: true,
        idempotent: true,
        message: msg,
        executedResult: cached?.executedResult || null,
        dispatchedJobs: [],
        emittedBlocks: [],
        updatedSpace: null,
        createdSpace: null,
        canvasCommands: [],
      };
    }

    const decidedAt = new Date().toISOString();
    const actorId = typeof actor === 'string' ? actor : actor?.id;
    let resolvedChoice = null;

    if (block.type === 'question_card') {
      const choices = Array.isArray(block.choices) ? block.choices : [];
      resolvedChoice = choiceId
        ? choices.find((c) => c.id === choiceId) || { id: choiceId, label: choiceId }
        : (outcome === 'confirmed' ? choices[0] || null : null);
      if (resolvedChoice) {
        block.selectedChoiceId = resolvedChoice.id;
      }
      block.decision = {
        outcome,
        userId: actorId,
        at: decidedAt,
      };
    } else {
      block.decision = {
        outcome,
        userId: actorId,
        at: decidedAt,
      };
    }

    blocks[blockIdx] = block;

    // Persist decision BEFORE side effect to prevent duplicate execution under concurrent requests
    let updatedMessage = { ...msg, blocks, blocksJson: blocks };
    if (typeof store.updateMessageBlocks === 'function') {
      const persisted = await store.updateMessageBlocks(actor, threadId, messageId, blocks);
      updatedMessage = persisted?.message || persisted || updatedMessage;
    }

    const collector = ensureCollector(null);
    let executedResult = null;

    if (outcome === 'confirmed' && block.type === 'action_card') {
      const payload = block.actionPayload && typeof block.actionPayload === 'object' ? block.actionPayload : {};
      const activeSpaceId = msg.activeSpaceId || payload.spaceId || null;
      const openCardIds = msg.openCardIds || [];

      executedResult = await executeDecisionAction({
        store,
        actor,
        threadId,
        activeSpaceId,
        openCardIds,
        dispatchJob,
        collector,
        actionKind: block.actionKind,
        payload,
        fallbackTitle: block.title,
        toolUseId,
      });
    } else if (outcome === 'confirmed' && block.type === 'question_card' && resolvedChoice) {
      const choiceActionKind = resolvedChoice.actionKind || resolvedChoice.nextTool || null;
      if (choiceActionKind && EXECUTABLE_DECISION_ACTIONS.has(choiceActionKind)) {
        const payload =
          resolvedChoice.actionPayload && typeof resolvedChoice.actionPayload === 'object'
            ? resolvedChoice.actionPayload
            : {};
        const activeSpaceId = msg.activeSpaceId || payload.spaceId || null;
        const openCardIds = msg.openCardIds || [];

        executedResult = await executeDecisionAction({
          store,
          actor,
          threadId,
          activeSpaceId,
          openCardIds,
          dispatchJob,
          collector,
          actionKind: choiceActionKind,
          payload,
          fallbackTitle: resolvedChoice.label || block.question,
          toolUseId,
        });
      } else {
        executedResult = {
          ok: true,
          choice: resolvedChoice,
          message: `Got it — going with "${resolvedChoice.label}".`,
        };
      }
    } else {
      executedResult = { ok: true, cancelled: true, message: 'No problem — skipped that.' };
    }

    resolvedDecisionCache.set(key, { executedResult });

    return {
      ok: true,
      message: updatedMessage,
      executedResult,
      dispatchedJobs: collector.dispatchedJobs,
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: collector.updatedSpace,
      createdSpace: collector.createdSpace,
      canvasCommands: collector.canvasCommands,
      poll: collector.poll,
    };
  } finally {
    inFlightDecisions.delete(key);
  }
}

function findMostRecentPendingDecision(historyMessages, threadId) {
  const list = Array.isArray(historyMessages) ? historyMessages : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const msg = list[i];
    if (!msg || msg.role !== 'assistant') continue;
    const blocks = extractMessageBlocks(msg);
    for (let j = blocks.length - 1; j >= 0; j--) {
      const blk = blocks[j];
      if (!blk) continue;
      const cacheHit = resolvedDecisionCache.has(decisionKey(threadId, msg.id, blk.toolUseId));
      if (blk.type === 'action_card' && !blk.decision && !cacheHit) {
        return { msg, block: blk };
      }
      if (blk.type === 'question_card' && !blk.selectedChoiceId && !blk.decision && !cacheHit) {
        return { msg, block: blk };
      }
    }
  }
  return null;
}

function matchChoiceFromReply(userText, choices = []) {
  const clean = String(userText || '').trim().toLowerCase();
  if (!clean || !choices.length) return null;

  const ordinalMap = [
    { re: /\b(1|first|one)\b/, idx: 0 },
    { re: /\b(2|second|two)\b/, idx: 1 },
    { re: /\b(3|third|three)\b/, idx: 2 },
    { re: /\b(4|fourth|four)\b/, idx: 3 },
  ];
  for (const { re, idx } of ordinalMap) {
    if (re.test(clean) && choices[idx]) return choices[idx];
  }

  for (const ch of choices) {
    if (ch.id.toLowerCase() === clean || ch.label.toLowerCase() === clean) return ch;
  }
  const stripped = clean.replace(/\b(it|please|that|this|the|a|an|my)\b/g, ' ').replace(/\s+/g, ' ').trim();
  for (const ch of choices) {
    const labelLower = ch.label.toLowerCase();
    if (clean.includes(labelLower) || labelLower.includes(clean)) return ch;
    if (stripped && stripped.length >= 3 && labelLower.includes(stripped)) return ch;
  }
  return null;
}

export async function tryOfflineCanvasCommand({
  store,
  actor,
  activeSpaceId,
  openCardIds,
  activeCardId,
  collector,
  text,
}) {
  const runDesk = async (args) => {
    const res = await execManageDesk({ store, actor, activeSpaceId, openCardIds, collector, args });
    return {
      reply: res.message,
      dispatchedJobs: [],
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: collector.updatedSpace,
      canvasCommands: collector.canvasCommands,
      poll: null,
      openui: null,
      usedLlm: false,
    };
  };

  if (/\b(?:switch|change|go|open|use|show)\b.*\b(?:infinite\s+canvas|canvas\s+(?:mode|view|layout))\b/i.test(text)) {
    return await runDesk({ action: 'set_layout_mode', layoutMode: 'canvas' });
  }
  if (/\b(?:switch|change|go|back|use|show)\b.*\b(?:sidebar\s+(?:mode|view|layout)|back\s+to\s+sidebar)\b/i.test(text)) {
    return await runDesk({ action: 'set_layout_mode', layoutMode: 'sidebar' });
  }
  if (/\b(?:arrange|place|put|tile|line\s+up)\b.*\bside[\s-]by[\s-]side\b/i.test(text)) {
    return await runDesk({ action: 'arrange_canvas', arrangement: 'side_by_side' });
  }
  if (/\b(?:arrange|organize|tile|layout)\b.*\bgrid\b/i.test(text) && /\b(?:canvas|spaces?|cards?)\b/i.test(text)) {
    return await runDesk({ action: 'arrange_canvas', arrangement: 'grid' });
  }
  if (/\breset\b.*\b(?:canvas\s+positions|space\s+positions)\b/i.test(text)) {
    return await runDesk({ action: 'arrange_canvas', arrangement: 'reset_positions' });
  }
  if (/\bfit\s+all\b/i.test(text)) {
    return await runDesk({ action: 'set_canvas_viewport', viewportPreset: 'fit_all' });
  }
  if (/\breset\b.*\b(?:canvas\s+(?:view|zoom)|viewport)\b/i.test(text)) {
    return await runDesk({ action: 'set_canvas_viewport', viewportPreset: 'reset' });
  }
  if (/\bzoom\s+in\b.*\bcanvas\b|\bcanvas\b.*\bzoom\s+in\b|^zoom\s+in[.!\s]*$/i.test(text)) {
    return await runDesk({ action: 'set_canvas_viewport', viewportPreset: 'zoom_in' });
  }
  if (/\bzoom\s+out\b.*\bcanvas\b|\bcanvas\b.*\bzoom\s+out\b|^zoom\s+out[.!\s]*$/i.test(text)) {
    return await runDesk({ action: 'set_canvas_viewport', viewportPreset: 'zoom_out' });
  }

  const wantsAddToCanvas = /\b(?:add|put|place|show)\b.+\b(?:to|on)\s+(?:the\s+)?canvas\b/i.test(text);
  const wantsPanTo = /\bpan(?:\s+over|\s+the\s+canvas|\s+canvas)?\s+to\b/i.test(text);
  const wantsFocusCanvas =
    wantsPanTo || /\b(?:focus|pan\s+to|center|zoom\s+to)\b.+\b(?:on\s+(?:the\s+)?canvas|space|card)\b/i.test(text);
  if (wantsAddToCanvas || wantsFocusCanvas) {
    const lower = text.toLowerCase();
    if (wantsFocusCanvas && activeSpaceId && /\bcard\b/i.test(text)) {
      try {
        const detail = await store.getSpaceDetail(actor, activeSpaceId);
        const cards = detail?.document?.cards || [];
        const matchedCard =
          cards.find((c) => c?.title && lower.includes(String(c.title).toLowerCase())) ||
          cards.find((c) => c?.id === activeCardId) ||
          cards[0];
        if (matchedCard?.id) {
          return await runDesk({ action: 'focus_canvas_card', spaceId: activeSpaceId, cardId: matchedCard.id });
        }
      } catch {
        // Fall through cleanly
      }
    }
    const spaces =
      typeof store?.listSpaces === 'function'
        ? await Promise.resolve().then(() => store.listSpaces(actor)).catch(() => [])
        : [];
    const matchedSpace = (Array.isArray(spaces) ? spaces : [])
      .filter((sp) => {
        const spId = sp?.id || sp?.spaceId;
        const spName = sp?.name ? String(sp.name).toLowerCase() : '';
        return (spName && lower.includes(spName)) || (spId && lower.includes(String(spId).toLowerCase()));
      })
      .sort((a, b) => String(b?.name || '').length - String(a?.name || '').length)[0] || null;
    const targetSpaceId = matchedSpace?.id || matchedSpace?.spaceId || activeSpaceId;
    if (targetSpaceId) {
      return await runDesk({
        action: wantsAddToCanvas ? 'add_space_to_canvas' : 'focus_canvas_space',
        targetSpaceId,
      });
    }
  }

  return null;
}

/**
 * Deterministic multi-turn fallback when no OpenRouter API key is configured (or on provider failure).
 * Supports pending confirmation/question resolution, typo-tolerant Space creation regardless of open Space,
 * and backward-compatible V3 desk, doc, record, share, memory, and job intents.
 */
export async function runOfflineMultiTurnFallback({
  store,
  actor,
  threadId = null,
  userText = '',
  historyMessages = [],
  activeSpaceId = null,
  openCardIds = [],
  activeCardId = null,
  dispatchJob = null,
  connectors = [],
}) {
  const text = String(userText || '').trim();
  const collector = ensureCollector(null);

  let history = Array.isArray(historyMessages) ? historyMessages : [];
  if (history.length === 0 && threadId && typeof store?.getThreadMessages === 'function') {
    try {
      const loaded = await store.getThreadMessages(actor, threadId);
      history = loaded?.messages || [];
    } catch {
      history = [];
    }
  }

  // 1. Resolve pending action_card / question_card in conversation history
  const pending = findMostRecentPendingDecision(history, threadId);
  const isConfirm = /^(yes|yep|yeah|yup|sure|ok|okay|go ahead|confirm|do it|do that|sounds good|apply|please do|let'?s do it)[.!?\s]*$/i.test(text);
  const isCancel = /^(no|nope|nah|cancel|skip|never ?mind|don'?t|stop)[.!?\s]*$/i.test(text);

  if (pending && pending.block.type === 'action_card') {
    if (isConfirm) {
      const decisionRes = await executePendingDecision({
        store,
        actor,
        threadId,
        messageId: pending.msg.id,
        toolUseId: pending.block.toolUseId,
        confirmationToken: pending.block.confirmationToken || null,
        outcome: 'confirmed',
        dispatchJob,
      });
      return {
        reply: decisionRes.executedResult?.message || 'Done — started that for you.',
        dispatchedJobs: decisionRes.dispatchedJobs || [],
        emittedBlocks: decisionRes.emittedBlocks || [],
        updatedSpace: decisionRes.updatedSpace || null,
        poll: decisionRes.poll || null,
        openui: null,
        usedLlm: false,
      };
    }
    if (isCancel) {
      await executePendingDecision({
        store,
        actor,
        threadId,
        messageId: pending.msg.id,
        toolUseId: pending.block.toolUseId,
        confirmationToken: pending.block.confirmationToken || null,
        outcome: 'cancelled',
        dispatchJob,
      });
      return {
        reply: 'No problem — left everything as it is.',
        dispatchedJobs: [],
        emittedBlocks: [],
        updatedSpace: null,
        poll: null,
        openui: null,
        usedLlm: false,
      };
    }
  }

  if (pending && pending.block.type === 'question_card') {
    const matched = matchChoiceFromReply(text, pending.block.choices);
    if (matched) {
      const decisionRes = await executePendingDecision({
        store,
        actor,
        threadId,
        messageId: pending.msg.id,
        toolUseId: pending.block.toolUseId,
        outcome: 'confirmed',
        choiceId: matched.id,
        dispatchJob,
      });
      return {
        reply: decisionRes.executedResult?.message || `Got it — ${matched.label}.`,
        dispatchedJobs: decisionRes.dispatchedJobs || [],
        emittedBlocks: decisionRes.emittedBlocks || [],
        updatedSpace: decisionRes.updatedSpace || null,
        createdSpace: decisionRes.createdSpace || null,
        canvasCommands: decisionRes.canvasCommands || [],
        poll: decisionRes.poll || null,
        openui: null,
        usedLlm: false,
      };
    }
    if (isCancel) {
      await executePendingDecision({
        store,
        actor,
        threadId,
        messageId: pending.msg.id,
        toolUseId: pending.block.toolUseId,
        outcome: 'cancelled',
        dispatchJob,
      });
      return {
        reply: 'No problem — tell me anytime if you want to try something else.',
        dispatchedJobs: [],
        emittedBlocks: [],
        updatedSpace: null,
        canvasCommands: [],
        poll: null,
        openui: null,
        usedLlm: false,
      };
    }
  }

  // 2. Build / Job status, cancel, retry
  if (/\b(how('s| is)|status of|check)\b.*\b(build|job|report|running)\b/i.test(text)) {
    const res = await execManageJobs({ store, actor, threadId, dispatchJob, collector, args: { action: 'list' } });
    return {
      reply: res.message,
      dispatchedJobs: res.jobs || [],
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: null,
      poll: null,
      openui: null,
      usedLlm: false,
    };
  }

  if (/\b(cancel|stop|abort)\b.*\b(build|job|report|task)\b/i.test(text)) {
    const res = await execManageJobs({ store, actor, threadId, dispatchJob, collector, args: { action: 'cancel' } });
    return {
      reply: res.message,
      dispatchedJobs: [],
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: null,
      poll: null,
      openui: null,
      usedLlm: false,
    };
  }

  if (/\b(retry|restart|run again)\b.*\b(build|job|report|task)\b/i.test(text)) {
    const res = await execManageJobs({ store, actor, threadId, dispatchJob, collector, args: { action: 'retry' } });
    return {
      reply: res.message,
      dispatchedJobs: collector.dispatchedJobs,
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: null,
      poll: null,
      openui: null,
      usedLlm: false,
    };
  }

  // 3. Desk & Infinite Canvas controls ($0-LLM)
  const canvasResult = await tryOfflineCanvasCommand({
    store,
    actor,
    activeSpaceId,
    openCardIds,
    activeCardId,
    collector,
    text,
  });
  if (canvasResult) return canvasResult;

  if (activeSpaceId && /\b(minimize|tuck away|hide)\b/i.test(text)) {
    const res = await execManageDesk({ store, actor, activeSpaceId, openCardIds, collector, args: { action: 'minimize_card', spaceId: activeSpaceId } });
    return {
      reply: res.message,
      dispatchedJobs: [],
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: collector.updatedSpace,
      poll: null,
      openui: null,
      usedLlm: false,
    };
  }

  const themeMatch = activeSpaceId && text.match(/\b(?:change|switch|set)\b.*\btheme\b.*\b(cream|linen|studio|mono|mango|paper|forest|midnight)\b/i);
  if (themeMatch) {
    const res = await execManageDesk({
      store,
      actor,
      activeSpaceId,
      openCardIds,
      collector,
      args: { action: 'set_theme', spaceId: activeSpaceId, theme: themeMatch[1].toLowerCase() },
    });
    return {
      reply: res.message,
      dispatchedJobs: [],
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: collector.updatedSpace,
      poll: null,
      openui: null,
      usedLlm: false,
    };
  }

  // 4. Connected tools inquiry
  if (/\b(connectors?|integrations?|connected tools?|google calendar|slack|notion|github)\b/i.test(text)) {
    const connected = (connectors || []).filter((c) => c.connected);
    const readyCount = (connectors || []).length;
    const summary = connected.length > 0
      ? `Connected tools: ${connected.map((c) => c.name).join(', ')}. (${readyCount} total tools supported in Settings.)`
      : `${readyCount} tools are available (Google Workspace, Slack, Notion, GitHub, Jira, HubSpot, and more), none connected for your account yet. Connect any tool in Space ▾ → Connected Tools.`;
    return { reply: summary, dispatchedJobs: [], emittedBlocks: [], updatedSpace: null, poll: null, openui: null, usedLlm: false };
  }

  // 5. Inline Share link creation ($0-LLM)
  if (activeSpaceId && /\b(share this space|create a? share link|make a? share link|get share link)\b/i.test(text)) {
    try {
      const shareRes = await store.createShareLink(actor, activeSpaceId, {
        access: /\bview only\b/i.test(text) ? 'view' : 'use',
        remixable: true,
      });
      const updatedSpace = await store.getSpaceDetail(actor, activeSpaceId);
      return {
        reply: `Created a Share link for this Space: ${shareRes.sharePath} (remix enabled, private cards stay hidden).`,
        dispatchedJobs: [],
        emittedBlocks: [],
        updatedSpace,
        poll: null,
        openui: null,
        usedLlm: false,
      };
    } catch (err) {
      return {
        reply: err?.message || 'Only Space owners or co-editors can create Share links.',
        dispatchedJobs: [],
        emittedBlocks: [],
        updatedSpace: null,
        poll: null,
        openui: null,
        usedLlm: false,
      };
    }
  }

  // 6. Memory remember / forget / recall
  if (/\b(remember that|prefer|note that|i like|i always|my preference)\b/i.test(text)) {
    const res = await execManageMemory({
      store,
      actor,
      activeSpaceId,
      collector,
      args: { action: 'remember', fact: text, spaceId: activeSpaceId },
    });
    return {
      reply: res.message,
      dispatchedJobs: [],
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: null,
      poll: null,
      openui: null,
      usedLlm: false,
    };
  }

  if (/\b(forget|delete my memory|remove my preference)\b/i.test(text)) {
    const cleanedQuery = text.replace(/^(please\s+)?(forget|delete|remove)\s+(my\s+)?/i, '').trim();
    const res = await execManageMemory({
      store,
      actor,
      activeSpaceId,
      collector,
      args: { action: 'forget', query: cleanedQuery || text },
    });
    if (res.ok) {
      return {
        reply: 'Removed that preference from your memory.',
        dispatchedJobs: [],
        emittedBlocks: collector.emittedBlocks,
        updatedSpace: null,
        poll: null,
        openui: null,
        usedLlm: false,
      };
    }
  }

  // 7. Create Poll inside active Space
  if (activeSpaceId && /\b(create|start|make|run)\b.*\bpoll\b/i.test(text)) {
    const afterColon = text.split(':').slice(1).join(':').trim();
    const parts = afterColon ? afterColon.split(/\?|;/).map((s) => s.trim()).filter(Boolean) : [];
    const question = parts[0] || text.replace(/^.*?\bpoll\b\s*(about|for|on|:)?\s*/i, '').trim() || 'What should we pick?';
    const rawOpts = parts[1] ? parts[1].split(/,|\bor\b/i).map((s) => s.trim()).filter(Boolean) : ['Yes', 'No', 'Maybe'];
    const options = rawOpts.length >= 2 ? rawOpts : ['Option A', 'Option B'];
    const res = await execCreatePoll({
      store,
      actor,
      threadId,
      activeSpaceId,
      collector,
      args: { spaceId: activeSpaceId, question, options },
    });
    return {
      reply: res.message,
      dispatchedJobs: [],
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: null,
      poll: collector.poll,
      openui: null,
      usedLlm: false,
    };
  }

  // 8. Living Doc co-edit / summarize inside active Space
  if (activeSpaceId && /\b(add to|append to|write in|update)\b.*\b(note|notes|doc|guide)\b/i.test(text)) {
    const noteText = text
      .replace(/^(please\s+)?(add to|append to|write in|update)\s+(my\s+|the\s+)?(note|notes|doc|guide)\s*(with|:|that)?\s*/i, '')
      .trim() || text;
    const res = await execEditLivingDoc({
      store,
      actor,
      activeSpaceId,
      collector,
      args: { spaceId: activeSpaceId, mode: 'propose_patch', patchMarkdown: noteText },
    });
    if (res.ok) {
      return {
        reply: res.message,
        dispatchedJobs: [],
        emittedBlocks: collector.emittedBlocks,
        updatedSpace: null,
        poll: null,
        openui: null,
        usedLlm: false,
      };
    }
  }

  if (activeSpaceId && /\b(summarize|read|what('s| is) in)\b.*\b(note|notes|doc|guide)\b/i.test(text)) {
    const res = await execEditLivingDoc({
      store,
      actor,
      activeSpaceId,
      collector,
      args: { spaceId: activeSpaceId, mode: 'summarize' },
    });
    if (res.ok) {
      return {
        reply: res.message,
        dispatchedJobs: [],
        emittedBlocks: collector.emittedBlocks,
        updatedSpace: null,
        poll: null,
        openui: null,
        usedLlm: false,
      };
    }
  }

  // 9. Multi-entity analytics report
  if (activeSpaceId && /\b(analyze|chart|report|breakdown|analytics|summary of records)\b/i.test(text)) {
    const res = await execQueryRecords({
      store,
      actor,
      threadId,
      activeSpaceId,
      dispatchJob,
      collector,
      args: { spaceId: activeSpaceId, question: text, mode: 'codemode_analysis' },
    });
    return {
      reply: res.message,
      dispatchedJobs: collector.dispatchedJobs,
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: null,
      poll: null,
      openui: null,
      usedLlm: false,
    };
  }

  // 10. Custom interactive widget inside active Space
  if (activeSpaceId && /\b(build|create|make|add)\b.*\b(calculator|timer|estimator|interactive tool|custom tool)\b/i.test(text)) {
    const res = await execCreateCustomWidget({
      store,
      actor,
      threadId,
      activeSpaceId,
      dispatchJob,
      collector,
      args: {
        spaceId: activeSpaceId,
        title: deriveDisplayTitle(text),
        widgetPrompt: text,
      },
    });
    return {
      reply: res.message,
      dispatchedJobs: collector.dispatchedJobs,
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: null,
      poll: null,
      openui: null,
      usedLlm: false,
    };
  }

  // 11. Evolve existing Space (add card/tab/view/column/doc to open Space)
  if (activeSpaceId && /\b(add a |add new |create a new (card|tab|view|column|doc)|also add)\b/i.test(text)) {
    const res = await execEvolveSpace({
      store,
      actor,
      threadId,
      activeSpaceId,
      runningJobs: [],
      dispatchJob,
      collector,
      args: { spaceId: activeSpaceId, changeRequest: text },
    });
    return {
      reply: res.message,
      dispatchedJobs: collector.dispatchedJobs,
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: null,
      poll: null,
      openui: null,
      usedLlm: false,
    };
  }

  // 12. Direct $0-LLM Record Logging inside active Space
  if (activeSpaceId && /^(log|record|add)\b\s+(?!a new )/i.test(text)) {
    try {
      const detail = await store.getSpaceDetail(actor, activeSpaceId);
      const entities = detail?.document?.entities || {};
      const activeCard = (detail?.document?.cards || []).find((c) => c.id === activeCardId) || detail?.document?.cards?.[0];
      const entityId = activeCard?.entityId || activeCard?.views?.[0]?.entityId || Object.keys(entities)[0];
      const ent = entityId ? entities[entityId] : null;
      if (ent && ent.fields) {
        const cleaned = text.replace(/^(log|record|add)\s+(that\s+|a\s+|an\s+|entry\s*:?\s*)?/i, '').trim();
        const values = {};
        const fields = Object.entries(ent.fields);
        const firstText = fields.find(([, f]) => f.type === 'string' || f.type === 'textarea');
        const firstNum = fields.find(([, f]) => ['number', 'currency', 'rating', 'progress'].includes(f.type));
        const extractedNum = cleaned.match(/(\d+(?:\.\d+)?)/);
        if (firstText) values[firstText[0]] = cleaned;
        if (firstNum && extractedNum) values[firstNum[0]] = Number(extractedNum[1]);
        if (Object.keys(values).length > 0) {
          const mut = await execUpsertRecords({
            store,
            actor,
            activeSpaceId,
            collector,
            args: { spaceId: activeSpaceId, entityId, operation: 'create', values },
          });
          if (mut.ok) {
            const reply = mut.status === 'awaiting_approval'
              ? `Staged "${cleaned}" for Space owner approval in the Inbox.`
              : `Saved "${cleaned}" to ${ent.label || 'your Space'}.`;
            return {
              reply,
              dispatchedJobs: [],
              emittedBlocks: collector.emittedBlocks,
              updatedSpace: collector.updatedSpace,
              poll: null,
              openui: null,
              usedLlm: false,
            };
          }
        }
      }
    } catch {
      // Fall through cleanly
    }
  }

  // 13. Cross-Space Briefing / Answer-First Personal Assistant Guard (0 spurious create_space on pure questions)
  const isCrossSpaceBriefing =
    /\b(on my plate|across (all )?(my )?spaces|what('s| is) due|this week|upcoming|my spaces|briefing)\b/i.test(text);
  const isMemoryRecallQuestion =
    /\b(where did i save|what('s| is) my|do i prefer|remember|what did i say|what is the .* number)\b/i.test(text) &&
    !/\b(create|build|make)\b/i.test(text);
  const isPureQuestion =
    (/^(what|how|why|when|where|who|which|is|are|can|could|should|do|does|did|will|would)\b/i.test(text) ||
      text.endsWith('?')) &&
    !/\b(create|build|make|spin up|set up)\s+(a|an|me|my)\s+(new\s+)?(space|app|tracker|planner|system|board|checklist)\b/i.test(text);

  if (isCrossSpaceBriefing) {
    const searchRes = await execSearchMySpaces({
      store,
      actor,
      collector,
      args: { mode: 'briefing', horizonDays: 7, query: '' },
    });
    return {
      reply: searchRes.message,
      dispatchedJobs: [],
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: null,
      poll: null,
      openui: null,
      usedLlm: false,
    };
  }

  if (isMemoryRecallQuestion) {
    const memRes = await execManageMemory({
      store,
      actor,
      collector,
      args: { action: 'recall', query: text },
    });
    if (memRes.memories?.length > 0) {
      return {
        reply: `From your memory: ${memRes.memories[0].content}`,
        dispatchedJobs: [],
        emittedBlocks: collector.emittedBlocks,
        updatedSpace: null,
        poll: null,
        openui: null,
        usedLlm: false,
      };
    }
    const searchRes = await execSearchMySpaces({
      store,
      actor,
      collector,
      args: { mode: 'search', query: text },
    });
    return {
      reply: searchRes.message,
      dispatchedJobs: [],
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: null,
      poll: null,
      openui: null,
      usedLlm: false,
    };
  }

  // 14. Brand-New Space Intent (strictly separated from activeSpaceId; handles typos like "make me home renovation all")
  const isGreeting = /^(hi|hello|hey|good morning|good evening|thanks|thank you|ok|okay)\b/i.test(text) && !/\b(build|create|make)\b/i.test(text);
  const newSpacePattern =
    /\b(create|build|building|make|making|set up|setting up|start|design|generate|spin up)\b\s+(?:a|an|me|my|the)?\s*(?:new\s+)?(?!a?\s*share\s*link\b|a?\s*poll\b|a?\s*(card|tab|view|column|doc)\b).*\b(space|app|all|ap|base|tracker|traker|system|hub|schedule|schdule|planner|log|board|checklist|manager|organizer|journal|dashboard)\b/i;
  const typoBuildMePattern =
    /^(?:please\s+)?(?:build|make|create)\s+me\s+(?:a|an)?\s*[a-z0-9][a-z0-9\s'-]{2,}$/i;
  const day0BuildVerb =
    !activeSpaceId && !isGreeting && !isPureQuestion && /\b(create|build|building|make|track|plan|manage|organize|log)\b/i.test(text) && text.split(/\s+/).length >= 2;
  const day0SpaceNoun =
    !activeSpaceId && !isGreeting && !isPureQuestion && /\b(space|tracker|traker|schedule|schdule|planner|checklist|app|all)\b/i.test(text) && text.split(/\s+/).length >= 2;

  if (!isGreeting && !isPureQuestion && (newSpacePattern.test(text) || typoBuildMePattern.test(text) || day0BuildVerb || day0SpaceNoun)) {
    const res = await execCreateSpace({
      store,
      actor,
      threadId,
      activeSpaceId,
      openCardIds,
      dispatchJob,
      collector,
      args: { goal: text },
    });
    return {
      reply: res.message,
      dispatchedJobs: collector.dispatchedJobs,
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: null,
      poll: null,
      openui: null,
      usedLlm: false,
    };
  }

  // 15. Broad / Ambiguous Goal on Day-0 -> emit clickable action_card or question_card (skip pure questions!)
  if (!activeSpaceId && !isGreeting && !isPureQuestion && text.split(/\s+/).length <= 4) {
    if (/^(help|start|organize|plan|track)$/i.test(text)) {
      const qRes = execAskClarification({
        collector,
        args: {
          question: 'What kind of Space would you like to shape first?',
          choices: [
            { id: 'ch_tracker', label: 'Track items or habits', nextTool: 'create_space' },
            { id: 'ch_planner', label: 'Plan a project or trip', nextTool: 'create_space' },
            { id: 'ch_notes', label: 'Keep shared notes & checklists', nextTool: 'create_space' },
          ],
          allowFreeText: true,
        },
      });
      return {
        reply: qRes.question,
        dispatchedJobs: [],
        emittedBlocks: collector.emittedBlocks,
        updatedSpace: null,
        poll: null,
        openui: null,
        usedLlm: false,
      };
    }

    const title = deriveDisplayTitle(text);
    execProposeAction({
      collector,
      args: {
        title: `Create "${title}" Space?`,
        description: `Would you like me to shape a new "${title}" Space with ready-to-use Cards and notes?`,
        confirmLabel: 'Create Space',
        cancelLabel: 'Tell me more',
        actionKind: 'create_space',
        actionPayload: { goal: text, suggestedName: title },
      },
    });
    return {
      reply: `Would you like me to create a new "${title}" Space for that? Confirm below or tell me more details.`,
      dispatchedJobs: [],
      emittedBlocks: collector.emittedBlocks,
      updatedSpace: null,
      poll: null,
      openui: null,
      usedLlm: false,
    };
  }

  // 15. Active Space quick lookup / conversational reply
  if (activeSpaceId && !isGreeting && /\b(what|how many|list|show|summarize|status|expir|count)\b/i.test(text)) {
    const qRes = await execQueryRecords({
      store,
      actor,
      threadId,
      activeSpaceId,
      dispatchJob,
      collector,
      args: { spaceId: activeSpaceId, question: text, mode: 'quick_query' },
    });
    if (qRes.ok) {
      return {
        reply: qRes.message,
        dispatchedJobs: [],
        emittedBlocks: collector.emittedBlocks,
        updatedSpace: null,
        poll: null,
        openui: collector.openui,
        usedLlm: false,
      };
    }
  }

  return {
    reply: text
      ? `I'm here to help with "${text.slice(0, 100)}". Share a bit more detail (like dates, budget, or preferences) so I can give you concrete options and next steps.`
      : "I'm here to help you think through plans, answer questions, and organize what matters. What are you working on right now?",
    dispatchedJobs: [],
    emittedBlocks: [],
    updatedSpace: null,
    poll: null,
    openui: null,
    usedLlm: false,
  };
}
