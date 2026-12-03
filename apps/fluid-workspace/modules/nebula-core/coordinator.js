import { synthesizeSpaceDocument } from '../v3/builder.js';
import { getOrCreateAutoOntology } from '../ontology-runtime/auto-ontology.js';
import { V3StoreError, normalizeActor, shortId } from '../v3/store/shared.js';
import {
  CONNECTOR_CONTRACT_V1,
  callNebulaModelWithBackup,
  computePermissionSnapshotHash,
} from './contracts.js';
import {
  extractMemoryCandidatesFromText,
  forgetUnifiedMemory,
  recallUnifiedContext,
  rememberUnifiedFact,
  revokeSpaceMemoryAcrossStores,
} from './contextual-memory.js';

function normalizeText(raw) {
  return String(raw || '').trim();
}

function tokenize(text) {
  return normalizeText(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !['the', 'and', 'for', 'with', 'from', 'that', 'this', 'make', 'create', 'build', 'space', 'tracker', 'app'].includes(w));
}

function findMatchingSpace(promptText, spaces = []) {
  const promptTokens = new Set(tokenize(promptText));
  if (promptTokens.size === 0) return null;
  let best = null;
  let bestScore = 0;
  for (const sp of spaces) {
    if (sp.status === 'closed' || sp.archived || sp.archivedAt) continue;
    const titleTokens = tokenize(`${sp.name || sp.title || ''} ${sp.description || ''}`);
    let hits = 0;
    for (const t of titleTokens) {
      if (promptTokens.has(t)) hits += 1;
    }
    if (hits >= 1 && hits > bestScore) {
      bestScore = hits;
      best = sp;
    }
  }
  return bestScore >= 1 ? best : null;
}

/**
 * T6 — Deterministic-first Intent Classifier (zero unnecessary LLM calls for clear intents).
 */
export function classifyUserIntent({ promptText, spaceId = null, existingSpaces = [], explicitAction = null }) {
  if (explicitAction && typeof explicitAction === 'object' && explicitAction.kind) {
    return {
      intent: explicitAction.intent || 'operate',
      subAction: explicitAction.kind,
      confidence: 1.0,
      matchedSpace: existingSpaces.find((s) => s.spaceId === spaceId) || null,
    };
  }

  const lower = normalizeText(promptText).toLowerCase();
  if (!lower || lower.length < 3) {
    return { intent: 'clarify', subAction: 'need_goal', confidence: 0.9, matchedSpace: null };
  }

  // Unsupported capabilities (explicitly refuse rather than hallucinating)
  if (/\b(wire transfer|bank account|transfer money|send money|delete all users|ssh into|root password)\b/.test(lower)) {
    return { intent: 'unsupported', subAction: 'unavailable_capability', confidence: 0.98, matchedSpace: null };
  }

  // Consequential external actions (T10 host confirmation required)
  if (/\b(send (an? )?email|email (to )?|text message|sms|notify everyone|share (this )?space with)\b/.test(lower)) {
    return {
      intent: 'operate',
      subAction: lower.includes('share') ? 'share_space' : 'external_send_message',
      consequential: true,
      confidence: 0.95,
      matchedSpace: existingSpaces.find((s) => s.spaceId === spaceId) || null,
    };
  }

  // Space close / reopen (T4)
  if (spaceId && /\b(close (this |my )?space|archive (this |my )?space)\b/.test(lower)) {
    return { intent: 'operate', subAction: 'close_space', confidence: 0.96, matchedSpace: existingSpaces.find((s) => s.spaceId === spaceId) || null };
  }
  if (spaceId && /\b(reopen (this |my )?space|restore (this |my )?space)\b/.test(lower)) {
    return { intent: 'operate', subAction: 'reopen_space', confidence: 0.96, matchedSpace: existingSpaces.find((s) => s.spaceId === spaceId) || null };
  }

  // Agent-managed Contextual Memory (remember / forget / recall)
  if (/^(?:please\s+)?(?:remember|keep in mind|note|save in memory)(?:\s+that)?\s+/i.test(lower)) {
    return { intent: 'operate', subAction: 'remember_fact', confidence: 0.96, matchedSpace: existingSpaces.find((s) => s.spaceId === spaceId) || null };
  }
  if (/^(?:please\s+)?(?:forget|stop remembering|delete from memory|remove from memory)\b/i.test(lower)) {
    return { intent: 'operate', subAction: 'forget_memory', confidence: 0.96, matchedSpace: null };
  }
  if (/\b(what do you remember|what do you know about me|show (?:my )?memor(?:y|ies)|list (?:my )?memor(?:y|ies)|my preferences)\b/.test(lower)) {
    return { intent: 'answer', subAction: 'recall_memories', confidence: 0.96, matchedSpace: null };
  }

  // Agent-managed Routines (propose / pause / enable / run / list)
  if (/\b(pause|stop|disable)\s+(?:my\s+|the\s+)?(?:[\w\s]{0,30}\s+)?(routine|briefing|summary|check)\b/.test(lower)) {
    return { intent: 'operate', subAction: 'pause_routine', confidence: 0.95, matchedSpace: existingSpaces.find((s) => s.spaceId === spaceId) || null };
  }
  if (/\b(resume|enable|turn on|activate)\s+(?:my\s+|the\s+)?(?:[\w\s]{0,30}\s+)?(routine|briefing|summary|check)\b/.test(lower)) {
    return { intent: 'operate', subAction: 'enable_routine', confidence: 0.95, matchedSpace: existingSpaces.find((s) => s.spaceId === spaceId) || null };
  }
  if (/\b(run|trigger)\s+(?:my\s+|the\s+)?(?:[\w\s]{0,30}\s+)?(routine|briefing|summary|check)\b/.test(lower)) {
    return { intent: 'operate', subAction: 'run_routine', confidence: 0.95, matchedSpace: existingSpaces.find((s) => s.spaceId === spaceId) || null };
  }
  if (/\b(list|show|what are)\s+(?:my\s+)?routines\b/.test(lower)) {
    return { intent: 'answer', subAction: 'list_routines', confidence: 0.95, matchedSpace: null };
  }
  if (
    /\b(set up|schedule|create|start)\s+(?:a\s+|an\s+|my\s+)?(?:daily|weekly|morning|weekday|recurring|automated)?\s*(?:routine|briefing|summary|check)\b/.test(lower) ||
    /\b(every\s+(?:morning|day|weekday|week|evening|monday|sunday))\b/.test(lower)
  ) {
    return { intent: 'operate', subAction: 'propose_routine', confidence: 0.94, matchedSpace: existingSpaces.find((s) => s.spaceId === spaceId) || null };
  }

  // Agent-managed Shared-Space Access Grants & Revocation
  if (/\b(revoke|exclude|stop using|don't use|do not use)\b/.test(lower) && /\b(access|space|briefing|nebula|assistant)\b/.test(lower)) {
    const target = findMatchingSpace(promptText, existingSpaces) || existingSpaces.find((s) => s.spaceId === spaceId) || null;
    return { intent: 'operate', subAction: 'revoke_space_access', confidence: 0.94, matchedSpace: target };
  }
  if (/\b(allow nebula|include|grant assistant access)\b/.test(lower) && /\b(space|briefing|use)\b/.test(lower)) {
    const target = findMatchingSpace(promptText, existingSpaces) || existingSpaces.find((s) => s.spaceId === spaceId) || null;
    return { intent: 'operate', subAction: 'allow_space_access', confidence: 0.93, matchedSpace: target };
  }

  // Agent-managed Connector Boundary & Calendar Inspection
  if (/\b(google calendar|connect (?:my )?calendar|connectors?|connected tools?)\b/.test(lower)) {
    return { intent: 'answer', subAction: 'inspect_connectors', confidence: 0.95, matchedSpace: null };
  }

  // Attention briefing / cross-Space read (T11)
  if (/\b(what needs(?: my| our)? attention|anything (?:urgent|due|pending)|what is due|what's due|daily briefing|morning summary|upcoming|summarize my spaces|catch me up)\b/.test(lower)) {
    return { intent: 'answer', subAction: 'daily_attention_briefing', confidence: 0.97, matchedSpace: null };
  }

  // Upgrade / structural edit to an existing Space (T15-T17)
  const isSpaceImprovementRequest =
    /\b(make (?:this|the|my)?\s*(?:app|space|workspace|cards?|it)\s+(?:better|richer|smarter|more useful|nicer|cleaner)|improve (?:this|the|my)?\s*(?:app|space|workspace|cards?|it)|enhance (?:this|the|my)?\s*(?:app|space|workspace|it)|upgrade (?:this|the|my)?\s*(?:app|space|workspace|it)|redesign (?:this|the|my)?\s*(?:app|space|workspace|it)|polish (?:this|the|my)?\s*(?:app|space|workspace)|expand (?:this|the|my)?\s*(?:app|space|workspace)|add (?:more|better|new) (?:cards?|views?|charts?|sections?|features?))\b/.test(
      lower,
    );
  const isStructuralAddition =
    /\badd\s+(?:a\s+|an\s+|the\s+)?(?:new\s+)?(?:[a-z0-9_-]+\s+){0,4}(?:column|field|view|chart|card|tab|section|timer|map|calendar|gantt|kanban|board|gallery|timeline|checklist|tracker|form|table|playbook|dashboard|widget)\b/.test(
      lower,
    ) ||
    /\b(upgrade (?:this |my )?(?:space|app)|change (?:its |the )?structure|rename (?:this )?(?:space|app))\b/.test(
      lower,
    );
  if (spaceId && (isSpaceImprovementRequest || isStructuralAddition)) {
    return {
      intent: 'edit',
      subAction: 'upgrade_space_structure',
      confidence: 0.94,
      matchedSpace: existingSpaces.find((s) => s.spaceId === spaceId) || null,
    };
  }

  // Direct record operation (T9)
  if (/\b(add |log |record |mark |complete |create a task|new item|remind me)\b/.test(lower)) {
    const target = existingSpaces.find((s) => s.spaceId === spaceId) || findMatchingSpace(promptText, existingSpaces);
    if (!target && /^(add|log|update|mark|complete)\s+(it|that|this)$/i.test(lower)) {
      return { intent: 'clarify', subAction: 'missing_target_and_item', confidence: 0.92, matchedSpace: null };
    }
    if (target) {
      return { intent: 'operate', subAction: 'add_record', confidence: 0.91, matchedSpace: target };
    }
  }

  // Build a new Space / tracker (T12-T14) — reuse matching Space first!
  const refersToCurrentSpace = Boolean(
    spaceId && /\b(this|current)\s+(app|space|workspace)\b/.test(lower) && !/\b(another|new separate|brand new|copy of)\b/.test(lower),
  );
  if (
    !refersToCurrentSpace &&
    /\b(build|create|make|new)\b/.test(lower) &&
    /\b(space|tracker|planner|log|deck|schedule|inventory|journal|board|checklist|app)\b/.test(lower)
  ) {
    const existingMatch = findMatchingSpace(promptText, existingSpaces);
    const forceNew = /\b(new separate|another|brand new|force new)\b/.test(lower);
    if (existingMatch && !forceNew) {
      return {
        intent: 'answer',
        subAction: 'reuse_existing_space',
        confidence: 0.9,
        matchedSpace: existingMatch,
      };
    }
    return { intent: 'build', subAction: 'build_new_space', confidence: 0.93, matchedSpace: null };
  }

  // Ambiguous short prompt
  if (lower.split(/\s+/).length <= 2 && !/\b(hi|hello|hey|help|status)\b/.test(lower)) {
    return { intent: 'clarify', subAction: 'underspecified_request', confidence: 0.85, matchedSpace: null };
  }

  return { intent: 'answer', subAction: 'general_answer', confidence: 0.82, matchedSpace: existingSpaces.find((s) => s.spaceId === spaceId) || null };
}

/**
 * Computes the list of Spaces accessible to `actor` under T4/T11 dual-grant rules:
 * - Owned Spaces (active, non-closed) are always accessible to the owner.
 * - Shared Spaces are ONLY accessible when BOTH `owner_share_enabled` AND `recipient_assistant_enabled` hold.
 */
export async function listAssistantAccessibleSpaces({ actor, spaceStore, nebulaStore }) {
  const all = await spaceStore.listSpaces(actor);
  const rawSpaces = Array.isArray(all?.spaces) ? all.spaces : Array.isArray(all) ? all : [];
  const accessible = [];
  const excluded = [];

  for (const sp of rawSpaces) {
    const spTitle = sp.name || sp.title || 'Untitled Space';
    if (sp.status === 'closed' || sp.archived || sp.archivedAt) {
      excluded.push({ spaceId: sp.spaceId, title: spTitle, name: spTitle, reason: 'space_closed' });
      continue;
    }
    const isOwner = sp.role === 'owner';
    const grant = await nebulaStore.evaluateDualGrant({ spaceId: sp.spaceId, actor, isOwner });
    if (grant.allowed) {
      accessible.push({ ...sp, title: spTitle, name: spTitle, grantReason: grant.reason });
    } else {
      excluded.push({ spaceId: sp.spaceId, title: spTitle, name: spTitle, reason: grant.reason });
    }
  }
  return { accessible, excluded };
}

/**
 * Builds a scoped structural upgrade proposal for an existing Space (T15-T17),
 * preserving all existing entities, cards, and records while adding requested fields or views.
 */
export function buildScopedUpgradeDocument({ document, promptText }) {
  const nextDoc = structuredClone(document);
  const lower = normalizeText(promptText).toLowerCase();
  const entities = nextDoc.entities || {};
  const primaryEntityId = Object.keys(entities)[0];
  const changes = [];

  if (primaryEntityId) {
    const entity = entities[primaryEntityId];
    entity.fields = entity.fields || {};

    // Extract requested new column/field name or add a sensible typed field
    const colMatch = /(?:add(?:ing)? (?:a )?(?:new )?(?:column|field)(?: called| named)?\s+["']?([a-zA-Z0-9 _-]{2,32})["']?)/i.exec(promptText);
    if (colMatch) {
      const label = colMatch[1].trim();
      const fid = `fld_${label.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24)}`;
      if (!entity.fields[fid]) {
        const isNumber = /\b(cost|price|budget|amount|hours|score|rating|count)\b/i.test(label);
        const isDate = /\b(date|due|deadline|start|end)\b/i.test(label);
        entity.fields[fid] = {
          label,
          type: isNumber ? 'number' : isDate ? 'date' : 'text',
        };
        changes.push(`Added field "${label}" (${entity.fields[fid].type}) to ${entity.label || primaryEntityId}`);
      }
    }

    // Add requested view/block without removing existing blocks
    const firstCard = nextDoc.cards?.[0];
    const firstView = firstCard?.views?.[0];
    if (firstView) {
      firstView.blocks = Array.isArray(firstView.blocks) ? firstView.blocks : [];
      if (/\b(timer|time tracker|stopwatch)\b/.test(lower) && !firstView.blocks.some((b) => b.type === 'time-tracker')) {
        firstView.blocks.push({
          id: shortId('blk'),
          schemaVersion: 1,
          type: 'time-tracker',
          props: { title: 'Work Timer', entityId: primaryEntityId },
        });
        changes.push('Added Time Tracker block');
      } else if (/\b(calendar|agenda)\b/.test(lower) && !firstView.blocks.some((b) => b.type === 'calendar')) {
        const dateFieldId = Object.keys(entity.fields).find((fid) => entity.fields[fid]?.type === 'date');
        if (!dateFieldId) {
          entity.fields.fld_due_date = { label: 'Due Date', type: 'date' };
          changes.push('Added Due Date field');
        }
        firstView.blocks.push({
          id: shortId('blk'),
          schemaVersion: 1,
          type: 'calendar',
          props: {
            title: 'Schedule',
            entityId: primaryEntityId,
            dateFieldId: dateFieldId || 'fld_due_date',
            mode: 'agenda',
          },
        });
        changes.push('Added Agenda Calendar block');
      } else if (changes.length === 0) {
        const spaceLabel = nextDoc.name || 'Workspace';
        nextDoc.cards = Array.isArray(nextDoc.cards) ? nextDoc.cards : [];
        nextDoc.docs = nextDoc.docs && typeof nextDoc.docs === 'object' ? nextDoc.docs : {};
        const hasDocCard = nextDoc.cards.some((c) => c.kind === 'doc');
        const hasStatusField = Object.keys(entity.fields).find((fid) => Array.isArray(entity.fields[fid]?.options) && entity.fields[fid].options.length > 0);
        if (!hasDocCard) {
          const existingDocId = Object.keys(nextDoc.docs)[0];
          const docId = existingDocId || shortId('doc');
          if (!nextDoc.docs[docId]) {
            nextDoc.docs[docId] = {
              title: `${spaceLabel} Guide`,
              initialMarkdown: `## ${spaceLabel} Checklist\n- [ ] Capture key items and priorities\n- [ ] Review progress each week`,
            };
          }
          nextDoc.cards.push({
            id: shortId('crd'),
            kind: 'doc',
            docId,
            title: 'Guide & Checklist',
            subtitle: 'Notes, playbooks & checklists',
            schemaVersion: 1,
            permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
            social: { reactionsEnabled: true, celebrateMilestones: false },
            defaultViewId: 'vw_doc',
            views: [{ id: 'vw_doc', label: 'Guide', kind: 'doc', docId, blocks: [] }],
          });
          changes.push('Added Guide & Checklist Living Doc card');
        }
        if (hasStatusField && !firstCard.views.some((v) => (v.blocks || []).some((b) => b.type === 'kanban'))) {
          firstCard.views.push({
            id: shortId('vw'),
            label: 'Board',
            kind: 'board',
            entityId: primaryEntityId,
            blocks: [
              {
                id: shortId('blk'),
                schemaVersion: 1,
                type: 'kanban',
                props: {
                  title: `${entity.label || spaceLabel} Board`,
                  entityId: primaryEntityId,
                  groupByFieldId: hasStatusField,
                  titleFieldId: Object.keys(entity.fields)[0],
                },
              },
            ],
          });
          changes.push('Added interactive Kanban Board view');
        }
        if (changes.length === 0 && !entity.fields.fld_notes) {
          entity.fields.fld_notes = { label: 'Notes', type: 'text' };
          changes.push('Added Notes field to keep extra context');
        }
        if (changes.length === 0) {
          firstView.blocks.push({
            id: shortId('blk'),
            schemaVersion: 1,
            type: 'callout',
            props: {
              title: 'Upgraded Workspace',
              body: `Updated based on request: ${promptText.slice(0, 140)}`,
              variant: 'info',
            },
          });
          changes.push('Added summary callout block');
        }
      }
    }
  }

  return { nextDoc, changes };
}

/**
 * Single User-Facing Personal Nebula Coordinator (T6, T7, T9, T10, T11, T12, T15).
 */
export function createPersonalNebulaCoordinator({
  spaceStore,
  nebulaStore,
  env = process.env,
  geminiClientImpl = null,
  fetchImpl = globalThis.fetch,
}) {
  async function handleUserRequest(
    actor,
    {
      clientRequestKey,
      promptText,
      spaceId = null,
      expectedBaseRevisionId = null,
      explicitAction = null,
      executeInlineIfFast = true,
    },
  ) {
    const started = performance.now();
    const { accessible, excluded } = await listAssistantAccessibleSpaces({ actor, spaceStore, nebulaStore });
    const classification = classifyUserIntent({
      promptText,
      spaceId,
      existingSpaces: accessible,
      explicitAction,
    });

    const targetSpaceId = spaceId || classification.matchedSpace?.spaceId || null;
    const isLongWork = classification.intent === 'build' || classification.intent === 'edit';

    // Determine initial job payload for long work (persisted atomically with request!)
    const jobSpec = isLongWork
      ? {
          queueLane: 'build',
          kind: classification.intent === 'build' ? 'build_space' : 'upgrade_space',
          payload: {
            promptText,
            spaceId: targetSpaceId,
            expectedBaseRevisionId,
            actorId: actor.id,
            actorName: actor.name || 'User',
          },
          maxAttempts: 3,
        }
      : null;

    // Persist request (+ optional job) atomically BEFORE doing work
    const created = await nebulaStore.createRequest(actor, {
      clientRequestKey,
      promptText,
      spaceId: targetSpaceId,
      baseRevisionId: expectedBaseRevisionId,
      intent: classification.intent,
      initialStatus: isLongWork ? 'queued' : 'running',
      job: jobSpec,
    });

    if (created.deduplicated) {
      return {
        deduplicated: true,
        request: created.request,
        job: created.job,
        events: created.events,
      };
    }

    const reqId = created.request.id;

    // 1. Long-running build/upgrade work -> return prompt acknowledgement + durable job immediately!
    if (isLongWork) {
      await nebulaStore.recordUsage({
        requestId: reqId,
        jobId: created.job?.id || null,
        actor,
        spaceId: targetSpaceId,
        intent: classification.intent,
        provider: 'deterministic',
        modelId: 'deterministic/host',
        latencyMs: performance.now() - started,
        outcome: 'succeeded',
      });
      return {
        deduplicated: false,
        acknowledged: true,
        request: created.request,
        job: created.job,
        events: created.events,
        message:
          classification.intent === 'build'
            ? 'Got it — I started building your new Space in the background. You can keep chatting or refresh anytime.'
            : 'Got it — I queued a safe structural upgrade against your current Space revision. Your existing records stay safe.',
      };
    }

    // 2. Unsupported capability -> explain cleanly
    if (classification.intent === 'unsupported') {
      const result = {
        reply:
          'I cannot perform banking transfers or privileged system commands. I can help you track bills, budgets, tasks, and reminders inside your Spaces instead.',
        supported: false,
      };
      const { request } = await nebulaStore.updateRequestState(reqId, {
        status: 'completed',
        intent: 'unsupported',
        result,
        eventType: 'request.completed',
        stage: 'completed',
        eventPayload: { supported: false },
      });
      await nebulaStore.recordUsage({
        requestId: reqId,
        actor,
        intent: 'unsupported',
        latencyMs: performance.now() - started,
        outcome: 'succeeded',
      });
      return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
    }

    // 3. Clarification needed -> pause in clarifying state with a single focused question
    if (classification.intent === 'clarify') {
      const result = {
        reply: 'Which Space should I update, and what item or detail would you like me to add?',
        clarifyingQuestion: 'Pick a Space or tell me the item you want to track.',
      };
      const { request } = await nebulaStore.updateRequestState(reqId, {
        status: 'clarifying',
        intent: 'clarify',
        result,
        eventType: 'request.clarifying',
        stage: 'clarifying',
        eventPayload: result,
      });
      await nebulaStore.recordUsage({
        requestId: reqId,
        actor,
        intent: 'clarify',
        latencyMs: performance.now() - started,
        outcome: 'succeeded',
      });
      return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
    }

    // 4. Consequential action -> require T10 host confirmation bound to actor, target, payload, permission snapshot & expiry
    if (classification.consequential) {
      const targetSp = accessible.find((s) => s.spaceId === targetSpaceId) || null;
      const grant = targetSpaceId
        ? await nebulaStore.evaluateDualGrant({ spaceId: targetSpaceId, actor, isOwner: targetSp?.role === 'owner' })
        : { ownerShareEnabled: false, recipientAssistantEnabled: false };
      const permHash = computePermissionSnapshotHash({
        actorId: actor.id,
        spaceId: targetSpaceId,
        role: targetSp?.role || 'none',
        ownerShareEnabled: grant.ownerShareEnabled,
        recipientAssistantEnabled: grant.recipientAssistantEnabled,
      });
      const actionPayload = {
        promptText,
        spaceId: targetSpaceId,
        actionKind: classification.subAction,
      };
      const confirmation = await nebulaStore.createConfirmation(actor, {
        requestId: reqId,
        spaceId: targetSpaceId,
        actionKind: classification.subAction,
        targetRef: targetSpaceId || 'external_recipient',
        payload: actionPayload,
        permissionSnapshotHash: permHash,
        ttlSeconds: 600,
      });
      const result = {
        reply: `Please confirm before I execute "${classification.subAction.replace(/_/g, ' ')}". Nothing external has been sent or shared yet.`,
        confirmationId: confirmation.id,
        actionKind: confirmation.actionKind,
        expiresAt: confirmation.expiresAt,
      };
      const { request } = await nebulaStore.updateRequestState(reqId, {
        status: 'awaiting_confirmation',
        intent: 'operate',
        result,
        eventType: 'confirmation.required',
        stage: 'awaiting_confirmation',
        eventPayload: { confirmationId: confirmation.id, actionKind: confirmation.actionKind },
      });
      await nebulaStore.recordUsage({
        requestId: reqId,
        actor,
        spaceId: targetSpaceId,
        intent: 'operate',
        latencyMs: performance.now() - started,
        outcome: 'succeeded',
      });
      return { deduplicated: false, request, confirmation, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
    }

    // 5. Direct safe Space & Agent-Managed Operations (Memory, Routines, Access, Space Lifecycle, Records)
    if (classification.intent === 'operate' && executeInlineIfFast) {
      // 5a. Agent-managed Memory: Remember / Update with Bi-Temporal Supersession
      if (classification.subAction === 'remember_fact') {
        const candidates = extractMemoryCandidatesFromText(promptText);
        const factText =
          candidates[0]?.content ||
          promptText.replace(/^(?:please\s+)?(?:remember|keep in mind|note|save in memory)(?:\s+that)?\s+/i, '').trim();
        const saved = await rememberUnifiedFact({
          spaceStore,
          nebulaStore,
          actor,
          content: factText,
          sourceSpaceId: null,
          ownershipKind: 'user_preference',
          subject: candidates[0]?.triple?.subject || null,
          relation: candidates[0]?.triple?.relation || null,
          object: candidates[0]?.triple?.object || null,
        });
        const mode = saved.supersededEpisodeId || saved.supersededContextId ? 'superseded' : 'saved';
        const result = {
          reply:
            saved.ok
              ? mode === 'superseded'
                ? `Updated what I remember: "${saved.summaryText}". Your earlier conflicting preference was superseded.`
                : `Got it — I'll remember: "${saved.summaryText}".`
              : 'I skipped saving that because it looked empty or contained sensitive credentials.',
          memory: saved.ok ? saved : null,
          agentCard: saved.ok
            ? {
                kind: 'memory',
                mode,
                items: [
                  {
                    id: saved.id,
                    summaryText: saved.summaryText,
                    ownershipKind: saved.ownershipKind,
                    sourceSpaceId: saved.sourceSpaceId,
                  },
                ],
              }
            : null,
        };
        const { request } = await nebulaStore.updateRequestState(reqId, {
          status: 'completed',
          result,
          eventType: 'request.completed',
          stage: 'completed',
          eventPayload: { action: 'remember_fact', mode, memoryId: saved.id || null },
        });
        await nebulaStore.recordUsage({
          requestId: reqId,
          actor,
          intent: 'operate',
          latencyMs: performance.now() - started,
          outcome: 'succeeded',
        });
        return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
      }

      // 5b. Agent-managed Memory: Hard-Forget
      if (classification.subAction === 'forget_memory') {
        const query = promptText
          .replace(/^(?:please\s+)?(?:forget|stop remembering|delete from memory|remove from memory)(?:\s+that|\s+about|\s+my)?\s*/i, '')
          .trim();
        const forgotten = await forgetUnifiedMemory({ spaceStore, nebulaStore, actor, query });
        const result = {
          reply:
            forgotten.forgottenCount > 0
              ? `Done — I forgot ${forgotten.forgottenCount} matching memory item(s) and won't use them again.`
              : `I didn't find any saved memory matching "${query || 'that'}".`,
          forgottenCount: forgotten.forgottenCount,
          agentCard: {
            kind: 'memory',
            mode: 'forgotten',
            items: forgotten.forgottenItems,
          },
        };
        const { request } = await nebulaStore.updateRequestState(reqId, {
          status: 'completed',
          result,
          eventType: 'request.completed',
          stage: 'completed',
          eventPayload: { action: 'forget_memory', forgottenCount: forgotten.forgottenCount },
        });
        await nebulaStore.recordUsage({
          requestId: reqId,
          actor,
          intent: 'operate',
          latencyMs: performance.now() - started,
          outcome: 'succeeded',
        });
        return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
      }

      // 5c. Agent-managed Routines: Propose (disabled until user clicks Enable per T18)
      if (classification.subAction === 'propose_routine') {
        const lowerPrompt = promptText.toLowerCase();
        let scheduleExpr = 'FREQ=DAILY;BYHOUR=8';
        let cadenceLabel = 'every morning at 8:00';
        if (/\bweekday/.test(lowerPrompt)) {
          scheduleExpr = 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=8;BYMINUTE=30';
          cadenceLabel = 'every weekday at 8:30';
        } else if (/\bweekly|every week|sunday|monday/.test(lowerPrompt)) {
          scheduleExpr = 'FREQ=WEEKLY;BYDAY=SU;BYHOUR=19';
          cadenceLabel = 'every week on Sunday at 19:00';
        } else if (/\bevening|night/.test(lowerPrompt)) {
          scheduleExpr = 'FREQ=DAILY;BYHOUR=19';
          cadenceLabel = 'every evening at 19:00';
        }
        const routineName = /\bweekday/.test(lowerPrompt)
          ? 'Weekday Morning Check'
          : /\bweekly|sunday|monday/.test(lowerPrompt)
            ? 'Weekly Review Summary'
            : /\bevening|night/.test(lowerPrompt)
              ? 'Evening Wrap-Up'
              : 'Morning Attention Check';
        const routine = await nebulaStore.createRoutine(actor, {
          spaceId: /\bthis space\b/i.test(promptText) ? targetSpaceId : null,
          name: routineName,
          purpose: promptText.slice(0, 240),
          scheduleExpr,
          notificationChannel: 'in_app',
        });
        const result = {
          reply: `I set up "${routine.name}" (${cadenceLabel}). It stays paused until you enable it below.`,
          routine,
          agentCard: {
            kind: 'routine',
            actionNeeded: 'enable',
            cadenceLabel,
            routine,
          },
        };
        const { request } = await nebulaStore.updateRequestState(reqId, {
          status: 'completed',
          spaceId: routine.spaceId,
          result,
          eventType: 'request.completed',
          stage: 'completed',
          eventPayload: { action: 'propose_routine', routineId: routine.id },
        });
        await nebulaStore.recordUsage({
          requestId: reqId,
          actor,
          spaceId: routine.spaceId,
          intent: 'operate',
          latencyMs: performance.now() - started,
          outcome: 'succeeded',
        });
        return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
      }

      // 5d. Agent-managed Routines: Pause / Enable / Run Now
      if (
        classification.subAction === 'pause_routine' ||
        classification.subAction === 'enable_routine' ||
        classification.subAction === 'run_routine'
      ) {
        const routines = await nebulaStore.listRoutines(actor);
        const promptTokens = tokenize(promptText);
        const matched =
          routines.find((r) => promptTokens.some((t) => `${r.name} ${r.purpose}`.toLowerCase().includes(t))) ||
          routines[0] ||
          null;
        if (!matched) {
          const result = {
            reply: 'You do not have any routines set up yet. Tell me something like "Check what needs my attention every morning" and I will set one up for you.',
          };
          const { request } = await nebulaStore.updateRequestState(reqId, {
            status: 'completed',
            result,
            eventType: 'request.completed',
            stage: 'completed',
          });
          return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
        }

        if (classification.subAction === 'run_routine') {
          let activeRt = matched;
          if (!activeRt.enabled) {
            const result = {
              reply: `"${activeRt.name}" is currently paused. Enable it below first if you'd like me to run it.`,
              routine: activeRt,
              agentCard: { kind: 'routine', actionNeeded: 'enable', routine: activeRt },
            };
            const { request } = await nebulaStore.updateRequestState(reqId, {
              status: 'completed',
              result,
              eventType: 'request.completed',
              stage: 'completed',
            });
            return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
          }
          if (activeRt.spaceId) {
            const spMeta = accessible.find((s) => s.spaceId === activeRt.spaceId);
            const grant = await nebulaStore.evaluateDualGrant({
              spaceId: activeRt.spaceId,
              actor,
              isOwner: spMeta?.role === 'owner',
            });
            if (!grant.allowed) {
              throw new V3StoreError(403, 'ROUTINE_ACCESS_REVOKED', 'Access to this Space was revoked; routine run blocked.');
            }
          }
          const runOut = await nebulaStore.recordRoutineOccurrenceRun(actor, activeRt.id, {
            scheduledForUtc: new Date().toISOString(),
            status: 'completed',
            outcome: { summary: `Routine "${activeRt.name}" ran cleanly across your permitted Spaces.` },
          });
          const result = {
            reply: runOut.deduplicated
              ? `"${activeRt.name}" already ran for this slot.`
              : `Ran "${activeRt.name}" — your latest summary is ready.`,
            routine: activeRt,
            run: runOut.run,
            agentCard: { kind: 'routine', actionNeeded: null, routine: activeRt, lastRunSummary: runOut.run?.outcome?.summary || null },
          };
          const { request } = await nebulaStore.updateRequestState(reqId, {
            status: 'completed',
            result,
            eventType: 'request.completed',
            stage: 'completed',
          });
          await nebulaStore.recordUsage({ requestId: reqId, actor, intent: 'operate', latencyMs: performance.now() - started, outcome: 'succeeded' });
          return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
        }

        const nextEnabled = classification.subAction === 'enable_routine';
        const updated = await nebulaStore.setRoutineEnabled(actor, matched.id, { enabled: nextEnabled });
        const result = {
          reply: nextEnabled
            ? `Enabled "${updated.name}". I will run it on schedule (${updated.scheduleExpr}).`
            : `Paused "${updated.name}". It will not run until you ask me to resume it.`,
          routine: updated,
          agentCard: { kind: 'routine', actionNeeded: null, routine: updated },
        };
        const { request } = await nebulaStore.updateRequestState(reqId, {
          status: 'completed',
          result,
          eventType: 'request.completed',
          stage: 'completed',
          eventPayload: { action: classification.subAction, routineId: updated.id, enabled: nextEnabled },
        });
        await nebulaStore.recordUsage({ requestId: reqId, actor, intent: 'operate', latencyMs: performance.now() - started, outcome: 'succeeded' });
        return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
      }

      // 5e. Agent-managed Shared-Space Access Revocation & Opt-In
      if (classification.subAction === 'revoke_space_access' || classification.subAction === 'allow_space_access') {
        const allRaw = await spaceStore.listSpaces(actor);
        const allSpaces = Array.isArray(allRaw?.spaces) ? allRaw.spaces : Array.isArray(allRaw) ? allRaw : [];
        const matched =
          classification.matchedSpace ||
          findMatchingSpace(promptText, allSpaces) ||
          allSpaces.find((s) => s.spaceId === targetSpaceId) ||
          null;
        if (!matched) {
          const result = {
            reply: 'Which shared Space should I update Nebula access for? Name the Space and I will handle it.',
          };
          const { request } = await nebulaStore.updateRequestState(reqId, {
            status: 'clarifying',
            result,
            eventType: 'request.clarifying',
            stage: 'clarifying',
          });
          return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
        }

        const spTitle = matched.name || matched.title || 'this Space';
        const isOwner = matched.role === 'owner';
        // Resolve collaborator target if owner mentions a member name/id, otherwise self-recipient opt-out/opt-in
        let recipientId = actor.id;
        if (isOwner) {
          const detail = await Promise.resolve().then(() => spaceStore.getSpaceDetail(actor, matched.spaceId)).catch(() => null);
          const members = Array.isArray(detail?.members) ? detail.members.filter((m) => m.role !== 'owner') : [];
          const lowerP = promptText.toLowerCase();
          const mentioned = members.find((m) =>
            [m.name, m.email, m.userId].some((val) => val && lowerP.includes(String(val).toLowerCase())),
          );
          if (mentioned) recipientId = mentioned.userId;
          else if (members.length === 1) recipientId = members[0].userId;
        }

        if (classification.subAction === 'revoke_space_access') {
          const revokeRes = await revokeSpaceMemoryAcrossStores({
            spaceStore,
            nebulaStore,
            spaceId: matched.spaceId,
            recipientUserId: recipientId,
            revokedBy: isOwner && recipientId !== actor.id ? 'owner' : 'recipient',
          });
          const cleanedTotal = (revokeRes.invalidatedContextCount || 0) + (revokeRes.purgedEpisodesCount || 0);
          const result = {
            reply: `Revoked Nebula access for "${spTitle}". Blocked future reads, cleaned ${cleanedTotal} derived memory item(s), paused ${revokeRes.pausedRoutinesCount || 0} linked routine(s), and kept personal preferences intact.`,
            access: revokeRes,
            agentCard: {
              kind: 'access',
              mode: 'revoked',
              spaceId: matched.spaceId,
              spaceTitle: spTitle,
              invalidatedContextCount: cleanedTotal,
              pausedRoutinesCount: revokeRes.pausedRoutinesCount || 0,
            },
          };
          const { request } = await nebulaStore.updateRequestState(reqId, {
            status: 'completed',
            spaceId: matched.spaceId,
            result,
            eventType: 'request.completed',
            stage: 'completed',
            eventPayload: { action: 'revoke_space_access', spaceId: matched.spaceId },
          });
          await nebulaStore.recordUsage({ requestId: reqId, actor, spaceId: matched.spaceId, intent: 'operate', latencyMs: performance.now() - started, outcome: 'succeeded' });
          return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
        }

        const grant = await nebulaStore.upsertContextGrant({
          spaceId: matched.spaceId,
          ownerUserId: isOwner ? actor : matched.ownerUserId || actor,
          recipientUserId: recipientId,
          ownerShareEnabled: true,
          recipientAssistantEnabled: recipientId === actor.id ? true : undefined,
        });
        const result = {
          reply: `Updated Nebula access for "${spTitle}". Shared Spaces are read only when both owner sharing and recipient assistant permission are active.`,
          grant,
          agentCard: {
            kind: 'access',
            mode: 'allowed',
            spaceId: matched.spaceId,
            spaceTitle: spTitle,
            ownerShareEnabled: grant.ownerShareEnabled,
            recipientAssistantEnabled: grant.recipientAssistantEnabled,
          },
        };
        const { request } = await nebulaStore.updateRequestState(reqId, {
          status: 'completed',
          spaceId: matched.spaceId,
          result,
          eventType: 'request.completed',
          stage: 'completed',
        });
        await nebulaStore.recordUsage({ requestId: reqId, actor, spaceId: matched.spaceId, intent: 'operate', latencyMs: performance.now() - started, outcome: 'succeeded' });
        return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
      }

      if (classification.subAction === 'close_space' || classification.subAction === 'reopen_space') {
        const nextStatus = classification.subAction === 'close_space' ? 'closed' : 'active';
        const updated = await setSpaceClosedState({ actor, spaceId: targetSpaceId, closed: nextStatus === 'closed', spaceStore });
        const result = {
          reply:
            nextStatus === 'closed'
              ? `Closed "${updated.title}". All of your saved records and personal memories are safely preserved — you can reopen it anytime.`
              : `Reopened "${updated.title}". Your saved records and views are ready.`,
          space: updated,
        };
        const { request } = await nebulaStore.updateRequestState(reqId, {
          status: 'completed',
          spaceId: targetSpaceId,
          result,
          eventType: 'request.completed',
          stage: 'completed',
          eventPayload: { action: classification.subAction, spaceId: targetSpaceId },
        });
        await nebulaStore.recordUsage({
          requestId: reqId,
          actor,
          spaceId: targetSpaceId,
          intent: 'operate',
          latencyMs: performance.now() - started,
          outcome: 'succeeded',
        });
        return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
      }

      if (classification.subAction === 'add_record' && targetSpaceId) {
        const spMeta = accessible.find((s) => s.spaceId === targetSpaceId);
        // Re-check dual grant right before effect (T4/T11)!
        const grant = await nebulaStore.evaluateDualGrant({
          spaceId: targetSpaceId,
          actor,
          isOwner: spMeta?.role === 'owner',
        });
        if (!grant.allowed) {
          throw new V3StoreError(403, 'ASSISTANT_ACCESS_DENIED', 'Assistant access to this Space is not authorized.');
        }

        const detail = await spaceStore.getSpaceDetail(actor, targetSpaceId);
        const entities = detail.document?.entities || {};
        const entityId = explicitAction?.entityId || Object.keys(entities)[0];
        const fields = entities[entityId]?.fields || {};
        const labelFieldId =
          explicitAction?.fieldId ||
          Object.keys(fields).find((fid) => fields[fid]?.type === 'text' || fields[fid]?.type === 'string') ||
          Object.keys(fields)[0];
        const cleanedValue =
          explicitAction?.value ||
          promptText
            .replace(/^(please\s+)?(add|log|record|create a task|remind me to)\s+/i, '')
            .replace(/\s+(to|in)\s+.*$/i, '')
            .trim() ||
          promptText;

        const baseValues = explicitAction?.values ? { ...explicitAction.values } : { [labelFieldId]: cleanedValue };
        for (const [fid, fdef] of Object.entries(fields)) {
          if (!fdef?.required || baseValues[fid] !== undefined) continue;
          if (Array.isArray(fdef.options) && fdef.options.length > 0) baseValues[fid] = fdef.options[0];
          else if (fdef.type === 'number' || fdef.type === 'currency' || fdef.type === 'rating') baseValues[fid] = 1;
          else if (fdef.type === 'date') baseValues[fid] = new Date().toISOString().slice(0, 10);
          else if (fdef.type === 'boolean') baseValues[fid] = false;
          else baseValues[fid] = cleanedValue;
        }

        const createdRec = await spaceStore.createRecord(
          actor,
          targetSpaceId,
          entityId,
          baseValues,
          { idempotencyKey: reqId },
        );
        const spaceLabel = detail.space?.name || detail.space?.title || 'your Space';
        const result = {
          reply: `Added "${cleanedValue}" to ${spaceLabel}.`,
          spaceId: targetSpaceId,
          entityId,
          record: createdRec.record || createdRec,
        };
        const { request } = await nebulaStore.updateRequestState(reqId, {
          status: 'completed',
          spaceId: targetSpaceId,
          result,
          eventType: 'request.completed',
          stage: 'completed',
          eventPayload: { recordId: createdRec.record?.id, spaceId: targetSpaceId },
        });
        await nebulaStore.recordUsage({
          requestId: reqId,
          actor,
          spaceId: targetSpaceId,
          intent: 'operate',
          latencyMs: performance.now() - started,
          outcome: 'succeeded',
        });
        return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
      }
    }

    // 6. Agent-Managed Answer Views (Recall Memories, List Routines, Inspect Connectors, Reuse Space, Daily Attention Briefing)
    const accessibleSpaceIds = accessible.map((s) => s.spaceId);

    if (classification.subAction === 'recall_memories') {
      const items = await recallUnifiedContext({ spaceStore, nebulaStore, actor, query: '', accessibleSpaceIds, limit: 10 });
      const result = {
        reply:
          items.length > 0
            ? `Here is what I currently remember (${items.length} active item${items.length === 1 ? '' : 's'}). You can ask me to update or forget any of them.`
            : 'I have not saved any personal preferences yet. Just mention your preferences in chat and I will remember them automatically.',
        memories: items,
        agentCard: {
          kind: 'memory',
          mode: 'recalled',
          items,
        },
      };
      const { request } = await nebulaStore.updateRequestState(reqId, {
        status: 'completed',
        result,
        eventType: 'request.completed',
        stage: 'completed',
      });
      await nebulaStore.recordUsage({ requestId: reqId, actor, intent: 'answer', latencyMs: performance.now() - started, outcome: 'succeeded' });
      return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
    }

    if (classification.subAction === 'list_routines') {
      const routines = await nebulaStore.listRoutines(actor);
      const result = {
        reply:
          routines.length > 0
            ? `You have ${routines.length} routine(s) configured. You can enable, pause, or run any of them right here.`
            : 'No routines are set up yet. Tell me when you want a recurring briefing (for example, "Summarize what needs attention every morning") and I will set it up.',
        routines,
        agentCard: {
          kind: 'routine_list',
          routines,
        },
      };
      const { request } = await nebulaStore.updateRequestState(reqId, {
        status: 'completed',
        result,
        eventType: 'request.completed',
        stage: 'completed',
      });
      await nebulaStore.recordUsage({ requestId: reqId, actor, intent: 'answer', latencyMs: performance.now() - started, outcome: 'succeeded' });
      return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
    }

    if (classification.subAction === 'inspect_connectors') {
      const ext = CONNECTOR_CONTRACT_V1.firstExternalExtension;
      const result = {
        reply: `${ext.name} is configured under a read-first boundary (${ext.capabilities.map((c) => c.replace(/_/g, ' ')).join(', ')}). External credentials stay strictly on the server and never enter model prompts, and any external write always requires your explicit confirmation.`,
        connectorContract: CONNECTOR_CONTRACT_V1,
        agentCard: {
          kind: 'connector',
          contract: CONNECTOR_CONTRACT_V1,
        },
      };
      const { request } = await nebulaStore.updateRequestState(reqId, {
        status: 'completed',
        result,
        eventType: 'request.completed',
        stage: 'completed',
      });
      await nebulaStore.recordUsage({ requestId: reqId, actor, intent: 'answer', latencyMs: performance.now() - started, outcome: 'succeeded' });
      return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
    }

    if (classification.subAction === 'reuse_existing_space' && classification.matchedSpace) {
      const m = classification.matchedSpace;
      const result = {
        reply: `You already have "${m.title}" ready to use. Would you like to add to it, upgrade its structure, or create a brand new separate Space?`,
        reusedSpaceId: m.spaceId,
        reusedSpaceTitle: m.title,
      };
      const { request } = await nebulaStore.updateRequestState(reqId, {
        status: 'completed',
        spaceId: m.spaceId,
        result,
        eventType: 'request.completed',
        stage: 'completed',
        eventPayload: { reusedSpaceId: m.spaceId },
      });
      await nebulaStore.recordUsage({
        requestId: reqId,
        actor,
        spaceId: m.spaceId,
        intent: 'answer',
        latencyMs: performance.now() - started,
        outcome: 'succeeded',
      });
      return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
    }

    if (classification.subAction === 'daily_attention_briefing') {
      const citations = [];
      const attentionItems = [];
      for (const sp of accessible.slice(0, 10)) {
        try {
          const detail = await spaceStore.getSpaceDetail(actor, sp.spaceId);
          const recordsByEntity = detail.recordsByEntity || {};
          let activeCount = 0;
          for (const [eid, rows] of Object.entries(recordsByEntity)) {
            const active = (rows || []).filter((r) => !r.archived);
            activeCount += active.length;
            for (const row of active.slice(0, 3)) {
              const firstText = Object.values(row.values || {}).find((v) => typeof v === 'string' && v.trim());
              if (firstText) {
                attentionItems.push({
                  spaceId: sp.spaceId,
                  spaceTitle: sp.title,
                  entityId: eid,
                  recordId: row.id,
                  summary: String(firstText).slice(0, 100),
                });
              }
            }
          }
          citations.push({ spaceId: sp.spaceId, title: sp.title, role: sp.role, activeRecords: activeCount });
        } catch {
          // Skip inaccessible Space gracefully
        }
      }

      // Unified contextual memory recall (active, non-superseded, permission-filtered)
      const memories = await recallUnifiedContext({ spaceStore, nebulaStore, actor, query: promptText, accessibleSpaceIds, limit: 5 });
      const reply =
        attentionItems.length > 0
          ? `Here is what needs attention across ${citations.length} permitted Space(s): ${attentionItems
              .slice(0, 5)
              .map((it) => `[${it.spaceTitle}] ${it.summary}`)
              .join(' • ')}`
          : `You are all caught up across ${citations.length} Space(s). Tell me anything you want to track or build next.`;

      const result = {
        reply,
        citations,
        attentionItems: attentionItems.slice(0, 10),
        excludedSpacesCount: excluded.length,
        activeMemoryCount: memories.length,
        recalledMemories: memories,
      };
      const { request } = await nebulaStore.updateRequestState(reqId, {
        status: 'completed',
        result,
        eventType: 'request.completed',
        stage: 'completed',
        eventPayload: { citationCount: citations.length, itemCount: attentionItems.length },
      });
      await nebulaStore.recordUsage({
        requestId: reqId,
        actor,
        intent: 'answer',
        latencyMs: performance.now() - started,
        outcome: 'succeeded',
      });
      return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
    }

    // 7. General answer — Passive memory auto-extraction + contextual recall + Dual-provider LLM (OpenRouter Nemotron primary in dev / Gemini backup)
    let autoSavedMemory = null;
    const passiveCandidates = extractMemoryCandidatesFromText(promptText);
    if (passiveCandidates.length > 0) {
      const c = passiveCandidates[0];
      const saved = await rememberUnifiedFact({
        spaceStore,
        nebulaStore,
        actor,
        content: c.content,
        ownershipKind: 'user_preference',
        subject: c.triple?.subject || null,
        relation: c.triple?.relation || null,
        object: c.triple?.object || null,
      });
      if (saved.ok) autoSavedMemory = saved;
    }

    const recalledMemories = await recallUnifiedContext({
      spaceStore,
      nebulaStore,
      actor,
      query: promptText,
      accessibleSpaceIds,
      limit: 4,
    });
    const memoryContextLine =
      recalledMemories.length > 0
        ? ` Remembered user context: ${recalledMemories.map((m) => m.summaryText).join('; ')}.`
        : '';

    const permittedSet = new Set(accessibleSpaceIds);
    const ontologyCtx = await getOrCreateAutoOntology({ store: spaceStore, pool: spaceStore.pool || null, env })
      .discoverTurnContext({ tenantId: actor.tenantId || 'default', actorId: actor.id, question: promptText })
      .catch(() => null);
    const ontologyAuthorized =
      ontologyCtx?.answerability?.verdict === 'answerable' &&
      (ontologyCtx.answerability.matchedConcepts || []).every((c) =>
        (c.bindings || []).some((b) => permittedSet.has(b.spaceId))
      );
    const ontologyLine =
      ontologyAuthorized && ontologyCtx?.compactSubgraphPrompt
        ? ` Auto-Ontology semantic graph: ${String(ontologyCtx.compactSubgraphPrompt).replace(/\s+/g, ' ').slice(0, 600)}.`
        : '';

    let reply = autoSavedMemory
      ? `Got it — I noted that "${autoSavedMemory.summaryText}"${autoSavedMemory.supersededEpisodeId || autoSavedMemory.supersededContextId ? ' (replacing your earlier preference)' : ''}. I also have your ${accessible.length} active Space(s) ready whenever you want to act on them.`
      : recalledMemories.length > 0
        ? `Keeping your context in mind (${recalledMemories[0].summaryText}), I checked your ${accessible.length} active Space(s). Tell me what you'd like to track, schedule, or build next.`
        : `I checked your ${accessible.length} active Space(s). Ask me what needs attention, tell me a preference to remember, or describe a new Space or routine you want me to handle.`;

    let usageMeta = {
      provider: 'deterministic',
      modelId: 'deterministic/host',
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: performance.now() - started,
      usedBackup: false,
    };

    const modelOutcome = await callNebulaModelWithBackup({
      prompt: promptText,
      systemInstruction: `You are Nebula, a calm personal assistant in Space Mango. Available Spaces: ${accessible.map((s) => s.title).join(', ') || 'none yet'}.${memoryContextLine}${ontologyLine} Respond clearly in 2-3 sentences.`,
      env,
      geminiClientImpl,
      fetchImpl,
    });

    // T3/T21: Record failed primary attempts in the cost numerator before recording the final outcome
    for (const failedAttempt of modelOutcome.attempts || []) {
      await nebulaStore.recordUsage({
        requestId: reqId,
        actor,
        spaceId: targetSpaceId,
        intent: 'answer',
        provider: failedAttempt.provider,
        modelId: failedAttempt.modelId,
        inputTokens: failedAttempt.inputTokens || 0,
        outputTokens: failedAttempt.outputTokens || 0,
        latencyMs: failedAttempt.latencyMs || 0,
        outcome: 'failed',
      });
    }

    if (modelOutcome?.ok && modelOutcome.text) {
      reply = modelOutcome.text;
      usageMeta = modelOutcome;
    }

    const agentCard = autoSavedMemory
      ? {
          kind: 'memory',
          mode: autoSavedMemory.supersededEpisodeId || autoSavedMemory.supersededContextId ? 'superseded' : 'saved',
          items: [
            {
              id: autoSavedMemory.id,
              summaryText: autoSavedMemory.summaryText,
              ownershipKind: autoSavedMemory.ownershipKind,
              sourceSpaceId: autoSavedMemory.sourceSpaceId,
            },
          ],
        }
      : null;

    const { request } = await nebulaStore.updateRequestState(reqId, {
      status: 'completed',
      result: {
        reply,
        accessibleSpacesCount: accessible.length,
        provider: usageMeta.provider,
        modelId: usageMeta.modelId,
        usedBackup: Boolean(usageMeta.usedBackup),
        recalledMemories,
        ...(autoSavedMemory ? { memory: autoSavedMemory } : {}),
        ...(agentCard ? { agentCard } : {}),
      },
      eventType: 'request.completed',
      stage: 'completed',
      eventPayload: {
        provider: usageMeta.provider,
        modelId: usageMeta.modelId,
        usedBackup: Boolean(usageMeta.usedBackup),
      },
    });
    await nebulaStore.recordUsage({
      requestId: reqId,
      actor,
      spaceId: targetSpaceId,
      intent: 'answer',
      provider: usageMeta.provider,
      modelId: usageMeta.modelId,
      inputTokens: usageMeta.inputTokens,
      outputTokens: usageMeta.outputTokens,
      latencyMs: usageMeta.latencyMs,
      outcome: 'succeeded',
    });
    return { deduplicated: false, request, job: null, events: (await nebulaStore.getRequestSnapshot(actor, reqId)).events };
  }

  return {
    handleUserRequest,
  };
}

/**
 * T4: Close or reopen an owned Space while retaining ALL records, revisions, and user context.
 * Uses `archived_at` in Cloud SQL (`spaces` table) and `archivedAt` in the in-memory store.
 */
export async function setSpaceClosedState({ actor, spaceId, closed, spaceStore }) {
  const norm = normalizeActor(actor);
  const nextStatus = closed ? 'closed' : 'active';

  if (spaceStore.pool && typeof spaceStore.pool.query === 'function') {
    const res = await spaceStore.pool.query(
      `SELECT s.id, s.name, s.archived_at, m.role
       FROM public.spaces s
       LEFT JOIN public.space_members m ON m.space_id = s.id AND m.user_id = $2::uuid
       WHERE s.id = $1`,
      [spaceId, norm.uuid],
    );
    const row = res.rows[0];
    if (!row) {
      throw new V3StoreError(404, 'SPACE_NOT_FOUND', `Space "${spaceId}" not found.`);
    }
    if (row.role !== 'owner') {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only the Space owner may close or reopen this Space.');
    }
    const archivedAt = closed ? new Date().toISOString() : null;
    await spaceStore.pool.query(
      `UPDATE public.spaces SET archived_at = $2, updated_at = NOW() WHERE id = $1`,
      [spaceId, archivedAt],
    );
    return {
      spaceId,
      title: row.name,
      name: row.name,
      status: nextStatus,
      archivedAt,
      dataRetained: true,
    };
  }

  if (typeof spaceStore._setSpaceArchivedMem === 'function') {
    return spaceStore._setSpaceArchivedMem(actor, spaceId, closed);
  }

  throw new V3StoreError(501, 'SPACE_CLOSE_UNSUPPORTED', 'Current store does not support closing or reopening Spaces.');
}
