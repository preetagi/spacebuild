import {
  CONTRIBUTOR_ROLES,
  SHAPER_ROLES,
  V3StoreError,
  getCardAccess,
  normalizeActor,
  nowIso,
  shortId,
} from './shared.js';

function validatePollCreateInput({ question, options }) {
  const cleanQuestion = String(question ?? '').trim();
  if (!cleanQuestion) {
    throw new V3StoreError(400, 'INVALID_POLL_QUESTION', 'A poll question is required.');
  }
  if (!Array.isArray(options) || options.length < 2 || options.length > 10) {
    throw new V3StoreError(400, 'INVALID_POLL_OPTIONS', 'Polls must have between 2 and 10 options.');
  }
  const normalizedOptions = options.map((opt, idx) => {
    const label = typeof opt === 'string' ? opt.trim() : String(opt?.label ?? '').trim();
    if (!label) {
      throw new V3StoreError(400, 'INVALID_POLL_OPTIONS', 'All poll options must be non-empty.');
    }
    const id = typeof opt === 'object' && opt?.id ? String(opt.id).trim() : `opt_${idx + 1}`;
    return { id, label };
  });
  return { cleanQuestion, normalizedOptions };
}

function parseVoteSelection(rawOptions, allowMultiple, { optionIds, optionId = null }) {
  const requested = optionIds === undefined && typeof optionId === 'string' ? [optionId] : optionIds;
  if (!Array.isArray(requested)) {
    throw new V3StoreError(400, 'INVALID_POLL_VOTE', 'optionIds must be an array of option IDs.');
  }
  const validIds = new Set(rawOptions.map((o) => o.id));
  const uniqueRequested = [];
  const seen = new Set();
  for (const rawId of requested) {
    if (typeof rawId !== 'string' || !rawId.trim()) {
      throw new V3StoreError(400, 'INVALID_POLL_OPTION', 'Each selected option ID must be a non-empty string.');
    }
    const cleanId = rawId.trim();
    if (!validIds.has(cleanId)) {
      throw new V3StoreError(400, 'INVALID_POLL_OPTION', `Option "${cleanId}" is not valid for this poll.`);
    }
    if (!seen.has(cleanId)) {
      seen.add(cleanId);
      uniqueRequested.push(cleanId);
    }
  }
  if (!allowMultiple && uniqueRequested.length > 1) {
    throw new V3StoreError(400, 'SINGLE_CHOICE_ONLY', 'This poll allows choosing only one option.');
  }
  return uniqueRequested;
}

function applyToggleVotes(currentOptionIds, uniqueRequested, allowMultiple) {
  const current = new Set(currentOptionIds);
  if (!allowMultiple) {
    return current.has(uniqueRequested[0]) ? [] : [uniqueRequested[0]];
  }
  for (const id of uniqueRequested) {
    if (current.has(id)) current.delete(id);
    else current.add(id);
  }
  return [...current];
}

function buildPollResponse(meta, rawOptions, votersByOption, viewerVotedOptionIds) {
  const counts = rawOptions.map((opt) => (votersByOption.get(opt.id) || []).length);
  const totalVotes = counts.reduce((a, b) => a + b, 0);
  const options = rawOptions.map((opt, idx) => {
    const count = counts[idx];
    const percentage = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
    const projected = { id: opt.id, label: opt.label, count, percentage };
    if (!meta.anonymous) {
      projected.voters = [...(votersByOption.get(opt.id) || [])];
    }
    return projected;
  });
  return { ...meta, options, totalVotes, viewerVotedOptionIds };
}

export function createMemoryPollsDomain(ctx) {
  const { pollsBySpace, requireSpace, requireMembership, getPublishedRevision, writeAudit } = ctx;

  function formatPollForViewer(poll, viewerId) {
    const votersByOption = new Map(poll.options.map((opt) => [opt.id, []]));
    const viewerVotedOptionIds = [];
    for (const [uid, optIds] of poll.votesByUser.entries()) {
      for (const oid of optIds || []) {
        const list = votersByOption.get(oid);
        if (list) list.push(uid);
        if (uid === viewerId && !viewerVotedOptionIds.includes(oid)) viewerVotedOptionIds.push(oid);
      }
    }
    return buildPollResponse(
      {
        id: poll.id,
        spaceId: poll.spaceId,
        cardId: poll.cardId,
        threadId: poll.threadId,
        question: poll.question,
        allowMultiple: poll.allowMultiple,
        anonymous: poll.anonymous,
        status: poll.status,
        createdBy: poll.createdBy,
        createdAt: poll.createdAt,
        closedAt: poll.closedAt,
      },
      poll.options,
      votersByOption,
      viewerVotedOptionIds
    );
  }

  async function createPoll(rawActor, spaceId, { cardId = null, threadId = null, question, options, allowMultiple = false, anonymous = false } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!CONTRIBUTOR_ROLES.has(member.role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only members who can use or shape this Space can create polls.');
    }
    if (cardId) {
      const doc = getPublishedRevision(space).document;
      const card = (doc.cards || []).find((c) => c.id === cardId);
      if (card && !['use', 'shape'].includes(getCardAccess(card, member.role))) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have permission to create a poll on this Card.');
      }
    }
    const { cleanQuestion, normalizedOptions } = validatePollCreateInput({ question, options });
    const poll = {
      id: shortId('pol'),
      spaceId: space.id,
      cardId: cardId || null,
      threadId: threadId || null,
      question: cleanQuestion,
      options: normalizedOptions,
      allowMultiple: Boolean(allowMultiple),
      anonymous: Boolean(anonymous),
      status: 'open',
      createdBy: actor.id,
      createdAt: nowIso(),
      closedAt: null,
      votesByUser: new Map(),
    };
    let spacePolls = pollsBySpace.get(space.id);
    if (!spacePolls) {
      spacePolls = new Map();
      pollsBySpace.set(space.id, spacePolls);
    }
    spacePolls.set(poll.id, poll);
    writeAudit(space.id, actor.id, 'poll.created', 'poll', poll.id, { cardId: poll.cardId });
    return formatPollForViewer(poll, actor.id);
  }

  async function listPolls(rawActor, spaceId, filter = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    requireMembership(space, actor);
    const spacePolls = pollsBySpace.get(space.id);
    if (!spacePolls) return [];
    const cardId = filter?.cardId || null;
    const threadId = filter?.threadId || null;
    return [...spacePolls.values()]
      .filter((p) => (!cardId || p.cardId === cardId) && (!threadId || p.threadId === threadId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => formatPollForViewer(p, actor.id));
  }

  async function getPoll(rawActor, spaceId, pollId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    requireMembership(space, actor);
    const poll = pollsBySpace.get(space.id)?.get(pollId);
    if (!poll) throw new V3StoreError(404, 'POLL_NOT_FOUND', `Poll "${pollId}" not found.`);
    return formatPollForViewer(poll, actor.id);
  }

  async function votePoll(rawActor, spaceId, pollId, { optionIds, optionId = null, toggle = false } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!CONTRIBUTOR_ROLES.has(member.role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only members who can use or shape this Space can vote.');
    }
    const poll = pollsBySpace.get(space.id)?.get(pollId);
    if (!poll) throw new V3StoreError(404, 'POLL_NOT_FOUND', `Poll "${pollId}" not found.`);
    if (poll.cardId) {
      const doc = getPublishedRevision(space).document;
      const card = (doc.cards || []).find((c) => c.id === poll.cardId);
      if (card && !['use', 'shape'].includes(getCardAccess(card, member.role))) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have permission to vote on this Card.');
      }
    }
    if (poll.status === 'closed') {
      throw new V3StoreError(409, 'POLL_CLOSED', 'This poll is closed and no longer accepts votes.');
    }
    const uniqueRequested = parseVoteSelection(poll.options, poll.allowMultiple, { optionIds, optionId });
    const effectiveOptionIds = toggle && uniqueRequested.length > 0
      ? applyToggleVotes(poll.votesByUser.get(actor.id) || [], uniqueRequested, poll.allowMultiple)
      : uniqueRequested;
    poll.votesByUser.set(actor.id, [...effectiveOptionIds]);
    return formatPollForViewer(poll, actor.id);
  }

  async function closePoll(rawActor, spaceId, pollId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const poll = pollsBySpace.get(space.id)?.get(pollId);
    if (!poll) throw new V3StoreError(404, 'POLL_NOT_FOUND', `Poll "${pollId}" not found.`);
    if (poll.createdBy !== actor.id && !SHAPER_ROLES.has(member.role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only the poll creator, an editor, or the Space owner can close this poll.');
    }
    if (poll.status !== 'closed') {
      poll.status = 'closed';
      poll.closedAt = nowIso();
      writeAudit(space.id, actor.id, 'poll.closed', 'poll', poll.id);
    }
    return formatPollForViewer(poll, actor.id);
  }

  return { createPoll, listPolls, getPoll, votePoll, closePoll };
}

export function createPostgresPollsDomain(ctx) {
  const { pool, loadSpaceWithRole, loadRevisionDoc } = ctx;

  function formatDbPollForViewer(pollRow, voteRows, actor) {
    const rawOptions = Array.isArray(pollRow.options_json) ? pollRow.options_json : [];
    const votersByOption = new Map(rawOptions.map((o) => [o.id, []]));
    const viewerVotedOptionIds = [];
    for (const v of voteRows || []) {
      const voterUuid = String(v.user_id || '').toLowerCase();
      const voterDisplay = voterUuid === actor.uuid ? actor.id : v.user_id;
      const list = votersByOption.get(v.option_id);
      if (list) list.push(voterDisplay);
      if (voterUuid === actor.uuid && !viewerVotedOptionIds.includes(v.option_id)) viewerVotedOptionIds.push(v.option_id);
    }
    const createdBy = String(pollRow.created_by || '').toLowerCase() === actor.uuid ? actor.id : pollRow.created_by;
    return buildPollResponse(
      {
        id: pollRow.id,
        spaceId: pollRow.space_id,
        cardId: pollRow.card_id || null,
        threadId: pollRow.thread_id || null,
        question: pollRow.question,
        allowMultiple: Boolean(pollRow.allow_multiple),
        anonymous: Boolean(pollRow.anonymous),
        status: pollRow.status || 'open',
        createdBy,
        createdAt: pollRow.created_at instanceof Date ? pollRow.created_at.toISOString() : String(pollRow.created_at),
        closedAt: pollRow.closed_at ? (pollRow.closed_at instanceof Date ? pollRow.closed_at.toISOString() : String(pollRow.closed_at)) : null,
      },
      rawOptions,
      votersByOption,
      viewerVotedOptionIds
    );
  }

  async function createPoll(rawActor, spaceId, { cardId = null, threadId = null, question, options, allowMultiple = false, anonymous = false } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!CONTRIBUTOR_ROLES.has(spaceRow.member_role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only members who can use or shape this Space can create polls.');
    }
    if (cardId) {
      const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
      const card = (pubRev?.document_json?.cards || []).find((c) => c.id === cardId);
      if (card && !['use', 'shape'].includes(getCardAccess(card, spaceRow.member_role))) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have permission to create a poll on this Card.');
      }
    }
    const { cleanQuestion, normalizedOptions } = validatePollCreateInput({ question, options });
    const safeThreadId = threadId
      ? (await pool.query(`SELECT id FROM public.nebula_threads WHERE id = $1`, [threadId])).rows[0]?.id || null
      : null;

    const pollId = shortId('pol');
    const { rows } = await pool.query(
      `INSERT INTO public.space_polls (
         id, tenant_id, space_id, card_id, thread_id, question, options_json, allow_multiple, anonymous, status, created_by, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, 'open', $10::uuid, now()) RETURNING *`,
      [pollId, spaceRow.tenant_id, spaceId, cardId || null, safeThreadId, cleanQuestion, JSON.stringify(normalizedOptions), Boolean(allowMultiple), Boolean(anonymous), actor.uuid]
    );
    await pool.query(
      `INSERT INTO public.audit_logs (id, tenant_id, space_id, actor_user_id, action, target_type, target_id, metadata_json)
       VALUES ($1, $2, $3, $4::uuid, 'poll.created', 'poll', $5, $6::jsonb)`,
      [shortId('aud'), spaceRow.tenant_id, spaceId, actor.uuid, pollId, JSON.stringify({ cardId: cardId || null })]
    );
    return formatDbPollForViewer(rows[0], [], actor);
  }

  async function listPolls(rawActor, spaceId, filter = {}) {
    const actor = normalizeActor(rawActor);
    await loadSpaceWithRole(actor, spaceId);
    const cardId = filter?.cardId || null;
    const threadId = filter?.threadId || null;
    const { rows } = await pool.query(
      `SELECT * FROM public.space_polls
       WHERE space_id = $1 AND ($2::text IS NULL OR card_id = $2) AND ($3::text IS NULL OR thread_id = $3)
       ORDER BY created_at DESC`,
      [spaceId, cardId, threadId]
    );
    if (!rows.length) return [];
    const { rows: voteRows } = await pool.query(
      `SELECT poll_id, user_id, option_id FROM public.space_poll_votes WHERE poll_id = ANY($1::text[])`,
      [rows.map((r) => r.id)]
    );
    const votesByPoll = new Map();
    for (const v of voteRows) {
      let arr = votesByPoll.get(v.poll_id);
      if (!arr) { arr = []; votesByPoll.set(v.poll_id, arr); }
      arr.push(v);
    }
    return rows.map((row) => formatDbPollForViewer(row, votesByPoll.get(row.id) || [], actor));
  }

  async function getPoll(rawActor, spaceId, pollId) {
    const actor = normalizeActor(rawActor);
    await loadSpaceWithRole(actor, spaceId);
    const { rows } = await pool.query(
      `SELECT * FROM public.space_polls WHERE id = $1 AND space_id = $2 LIMIT 1`,
      [pollId, spaceId]
    );
    if (!rows.length) throw new V3StoreError(404, 'POLL_NOT_FOUND', `Poll "${pollId}" not found.`);
    const { rows: voteRows } = await pool.query(
      `SELECT poll_id, user_id, option_id FROM public.space_poll_votes WHERE poll_id = $1`,
      [pollId]
    );
    return formatDbPollForViewer(rows[0], voteRows, actor);
  }

  async function votePoll(rawActor, spaceId, pollId, { optionIds, optionId = null, toggle = false } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!CONTRIBUTOR_ROLES.has(spaceRow.member_role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only members who can use or shape this Space can vote.');
    }
    const pollRes = await pool.query(
      `SELECT * FROM public.space_polls WHERE id = $1 AND space_id = $2 LIMIT 1`,
      [pollId, spaceId]
    );
    if (!pollRes.rows.length) throw new V3StoreError(404, 'POLL_NOT_FOUND', `Poll "${pollId}" not found.`);
    const pollRow = pollRes.rows[0];
    if (pollRow.card_id) {
      const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
      const card = (pubRev?.document_json?.cards || []).find((c) => c.id === pollRow.card_id);
      if (card && !['use', 'shape'].includes(getCardAccess(card, spaceRow.member_role))) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have permission to vote on this Card.');
      }
    }
    if (pollRow.status === 'closed') {
      throw new V3StoreError(409, 'POLL_CLOSED', 'This poll is closed and no longer accepts votes.');
    }
    const rawOptions = Array.isArray(pollRow.options_json) ? pollRow.options_json : [];
    const uniqueRequested = parseVoteSelection(rawOptions, pollRow.allow_multiple, { optionIds, optionId });
    let effectiveOptionIds = uniqueRequested;
    if (toggle && uniqueRequested.length > 0) {
      const curVotesRes = await pool.query(
        `SELECT option_id FROM public.space_poll_votes WHERE poll_id = $1 AND user_id = $2::uuid`,
        [pollId, actor.uuid]
      );
      effectiveOptionIds = applyToggleVotes(curVotesRes.rows.map((r) => r.option_id), uniqueRequested, pollRow.allow_multiple);
    }
    await pool.query(`DELETE FROM public.space_poll_votes WHERE poll_id = $1 AND user_id = $2::uuid`, [pollId, actor.uuid]);
    for (const oid of effectiveOptionIds) {
      await pool.query(
        `INSERT INTO public.space_poll_votes (poll_id, user_id, option_id, created_at)
         VALUES ($1, $2::uuid, $3, now()) ON CONFLICT (poll_id, user_id, option_id) DO NOTHING`,
        [pollId, actor.uuid, oid]
      );
    }
    return getPoll(actor, spaceId, pollId);
  }

  async function closePoll(rawActor, spaceId, pollId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    const pollRes = await pool.query(
      `SELECT * FROM public.space_polls WHERE id = $1 AND space_id = $2 LIMIT 1`,
      [pollId, spaceId]
    );
    if (!pollRes.rows.length) throw new V3StoreError(404, 'POLL_NOT_FOUND', `Poll "${pollId}" not found.`);
    const pollRow = pollRes.rows[0];
    const isCreator = String(pollRow.created_by || '').toLowerCase() === actor.uuid;
    if (!isCreator && !SHAPER_ROLES.has(spaceRow.member_role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Only the poll creator, an editor, or the Space owner can close this poll.');
    }
    if (pollRow.status !== 'closed') {
      await pool.query(`UPDATE public.space_polls SET status = 'closed', closed_at = now() WHERE id = $1`, [pollId]);
      await pool.query(
        `INSERT INTO public.audit_logs (id, tenant_id, space_id, actor_user_id, action, target_type, target_id, metadata_json)
         VALUES ($1, $2, $3, $4::uuid, 'poll.closed', 'poll', $5, '{}'::jsonb)`,
        [shortId('aud'), spaceRow.tenant_id, spaceId, actor.uuid, pollId]
      );
    }
    return getPoll(actor, spaceId, pollId);
  }

  return { createPoll, listPolls, getPoll, votePoll, closePoll };
}
