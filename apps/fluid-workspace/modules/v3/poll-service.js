import crypto from 'node:crypto';
import { V3StoreError } from './store.js';

const SHAPER_ROLES = new Set(['owner', 'editor']);
const CONTRIBUTOR_ROLES = new Set(['owner', 'editor', 'member']);
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 10;

// Per-store isolated fallback when operating against a V3 store without native poll methods
const fallbackPollsByStore = new WeakMap();

function shortId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function getFallbackSpacePolls(store, spaceId) {
  let bySpace = fallbackPollsByStore.get(store);
  if (!bySpace) {
    bySpace = new Map();
    fallbackPollsByStore.set(store, bySpace);
  }
  let spacePolls = bySpace.get(spaceId);
  if (!spacePolls) {
    spacePolls = new Map();
    bySpace.set(spaceId, spacePolls);
  }
  return spacePolls;
}

function assertStore(store) {
  if (!store || typeof store !== 'object') {
    throw new V3StoreError(500, 'INVALID_STORE', 'Store instance is required.');
  }
}

function extractActorId(actor) {
  if (!actor) {
    throw new V3StoreError(401, 'UNAUTHORIZED', 'Authentication is required.');
  }
  const id = typeof actor === 'string' ? actor.trim() : String(actor.id || actor.subject || '').trim();
  if (!id) {
    throw new V3StoreError(401, 'UNAUTHORIZED', 'Authentication is required.');
  }
  return id;
}

async function requireSpaceContext(store, actor, spaceId) {
  if (!spaceId || typeof spaceId !== 'string' || !spaceId.trim()) {
    throw new V3StoreError(400, 'INVALID_SPACE_ID', 'Space ID is required.');
  }
  const detail =
    typeof store.getSpaceDetail === 'function'
      ? await store.getSpaceDetail(actor, spaceId)
      : await store.getSpace(actor, spaceId);

  const role = detail?.space?.role || detail?.role || 'viewer';
  const cards = detail?.document?.cards || detail?.space?.cards || detail?.cards || [];
  return { detail, role, cards };
}

function extractRawOptions(rawPoll) {
  const source = rawPoll?.options ?? rawPoll?.optionsJson ?? rawPoll?.options_json ?? [];
  if (!Array.isArray(source)) return [];
  return source.map((opt, idx) => {
    if (typeof opt === 'string') {
      return { id: `opt_${idx + 1}`, label: opt };
    }
    return {
      id: String(opt?.id || `opt_${idx + 1}`),
      label: String(opt?.label ?? ''),
      voters: Array.isArray(opt?.voters) ? opt.voters : Array.isArray(opt?.voterIds) ? opt.voterIds : null,
      count: typeof opt?.count === 'number' ? opt.count : typeof opt?.votes === 'number' ? opt.votes : null,
    };
  });
}

function collectVoteStats(rawPoll, viewerId) {
  const rawOptions = extractRawOptions(rawPoll);
  const votersByOption = new Map();
  for (const opt of rawOptions) {
    votersByOption.set(opt.id, []);
  }

  const viewerVotedSet = new Set(
    Array.isArray(rawPoll?.viewerVotedOptionIds) ? rawPoll.viewerVotedOptionIds.map(String) : []
  );

  if (rawPoll?.votesByUser instanceof Map) {
    for (const [uid, optIds] of rawPoll.votesByUser.entries()) {
      for (const oid of optIds || []) {
        const list = votersByOption.get(oid);
        if (list) list.push(uid);
        if (uid === viewerId) viewerVotedSet.add(oid);
      }
    }
  } else if (rawPoll?.votesByUser && typeof rawPoll.votesByUser === 'object') {
    for (const [uid, optIds] of Object.entries(rawPoll.votesByUser)) {
      for (const oid of optIds || []) {
        const list = votersByOption.get(oid);
        if (list) list.push(uid);
        if (uid === viewerId) viewerVotedSet.add(oid);
      }
    }
  } else if (Array.isArray(rawPoll?.votes)) {
    for (const row of rawPoll.votes) {
      const uid = String(row?.userId || row?.user_id || '').trim();
      const oid = String(row?.optionId || row?.option_id || '').trim();
      if (!uid || !oid) continue;
      const list = votersByOption.get(oid);
      if (list) list.push(uid);
      if (uid === viewerId) viewerVotedSet.add(oid);
    }
  } else {
    for (const opt of rawOptions) {
      if (Array.isArray(opt.voters)) {
        const list = votersByOption.get(opt.id);
        for (const uid of opt.voters) {
          list.push(String(uid));
          if (String(uid) === viewerId) viewerVotedSet.add(opt.id);
        }
      }
    }
  }

  const optionCounts = rawOptions.map((opt) => {
    const voters = votersByOption.get(opt.id) || [];
    const count = opt.count !== null ? opt.count : voters.length;
    return {
      id: opt.id,
      label: opt.label,
      count,
      voters,
    };
  });

  const totalVotes = optionCounts.reduce((acc, opt) => acc + opt.count, 0);
  return { optionCounts, totalVotes, viewerVotedOptionIds: [...viewerVotedSet] };
}

/**
 * Projects a raw poll record into a public-safe response, strictly omitting
 * voter identities whenever `anonymous === true`.
 */
function sanitizePoll(rawPoll, viewerId) {
  const isAnonymous = Boolean(rawPoll?.anonymous);
  const { optionCounts, totalVotes, viewerVotedOptionIds } = collectVoteStats(rawPoll, viewerId);

  const options = optionCounts.map((opt) => {
    const percentage = totalVotes > 0 ? Math.round((opt.count / totalVotes) * 100) : 0;
    const projected = {
      id: opt.id,
      label: opt.label,
      count: opt.count,
      percentage,
    };
    if (!isAnonymous) {
      projected.voters = [...opt.voters];
    }
    return projected;
  });

  return {
    id: rawPoll.id,
    spaceId: rawPoll.spaceId || rawPoll.space_id,
    cardId: rawPoll.cardId ?? rawPoll.card_id ?? null,
    threadId: rawPoll.threadId ?? rawPoll.thread_id ?? null,
    question: rawPoll.question,
    options,
    allowMultiple: Boolean(rawPoll.allowMultiple ?? rawPoll.allow_multiple),
    anonymous: isAnonymous,
    status: rawPoll.status || 'open',
    createdBy: rawPoll.createdBy || rawPoll.created_by,
    createdAt: rawPoll.createdAt || rawPoll.created_at,
    closedAt: rawPoll.closedAt ?? rawPoll.closed_at ?? null,
    totalVotes,
    viewerVotedOptionIds,
  };
}

async function fetchRawPoll(store, actor, spaceId, pollId) {
  if (!pollId || typeof pollId !== 'string' || !pollId.trim()) {
    throw new V3StoreError(400, 'INVALID_POLL_ID', 'Poll ID is required.');
  }

  if (typeof store.getPoll === 'function') {
    const res = await store.getPoll(actor, spaceId, pollId);
    const unwrapped = res?.poll || res;
    if (!unwrapped) {
      throw new V3StoreError(404, 'POLL_NOT_FOUND', `Poll "${pollId}" not found.`);
    }
    return unwrapped;
  }

  if (typeof store.listPolls === 'function') {
    const res = await store.listPolls(actor, spaceId);
    const list = Array.isArray(res) ? res : res?.polls || [];
    const found = list.find((p) => p.id === pollId);
    if (!found) {
      throw new V3StoreError(404, 'POLL_NOT_FOUND', `Poll "${pollId}" not found.`);
    }
    return found;
  }

  const spacePolls = getFallbackSpacePolls(store, spaceId);
  const found = spacePolls.get(pollId);
  if (!found) {
    throw new V3StoreError(404, 'POLL_NOT_FOUND', `Poll "${pollId}" not found.`);
  }
  return found;
}

/**
 * Creates a Space poll with 2..10 bounded option labels, enforcing `use`/`shape` membership.
 */
export async function createPoll(
  store,
  actor,
  spaceId,
  { cardId = null, threadId = null, question, options, allowMultiple = false, anonymous = false } = {}
) {
  assertStore(store);
  const actorId = extractActorId(actor);
  const { role, cards } = await requireSpaceContext(store, actor, spaceId);

  if (!CONTRIBUTOR_ROLES.has(role)) {
    throw new V3StoreError(403, 'FORBIDDEN', 'Only members who can use or shape this Space can create polls.');
  }
  if (cardId) {
    const card = cards.find((c) => c.id === cardId);
    if (card && card.access && !['use', 'shape'].includes(card.access)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have permission to create a poll on this Card.');
    }
  }

  const cleanQuestion = String(question ?? '').trim();
  if (!cleanQuestion) {
    throw new V3StoreError(400, 'INVALID_POLL_QUESTION', 'A poll question is required.');
  }

  if (!Array.isArray(options) || options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) {
    throw new V3StoreError(
      400,
      'INVALID_POLL_OPTIONS',
      `Polls must have between ${MIN_OPTIONS} and ${MAX_OPTIONS} options.`
    );
  }

  const cleanLabels = options.map((opt) => {
    const label = typeof opt === 'string' ? opt.trim() : String(opt?.label ?? '').trim();
    if (!label) {
      throw new V3StoreError(400, 'INVALID_POLL_OPTIONS', 'All poll options must be non-empty.');
    }
    return label;
  });

  let rawPoll;
  if (typeof store.createPoll === 'function') {
    const res = await store.createPoll(actor, spaceId, {
      cardId: cardId || null,
      threadId: threadId || null,
      question: cleanQuestion,
      options: cleanLabels,
      allowMultiple: Boolean(allowMultiple),
      anonymous: Boolean(anonymous),
    });
    rawPoll = res?.poll || res;
  } else {
    const poll = {
      id: shortId('pol'),
      spaceId,
      cardId: cardId || null,
      threadId: threadId || null,
      question: cleanQuestion,
      options: cleanLabels.map((label, idx) => ({ id: `opt_${idx + 1}`, label })),
      allowMultiple: Boolean(allowMultiple),
      anonymous: Boolean(anonymous),
      status: 'open',
      createdBy: actorId,
      createdAt: new Date().toISOString(),
      closedAt: null,
      votesByUser: new Map(),
    };
    getFallbackSpacePolls(store, spaceId).set(poll.id, poll);
    rawPoll = poll;
  }

  return sanitizePoll(rawPoll, actorId);
}

/**
 * Lists sanitized polls in a Space (optionally filtered by `cardId`).
 */
export async function listPolls(store, actor, spaceId, { cardId = null } = {}) {
  assertStore(store);
  const actorId = extractActorId(actor);
  await requireSpaceContext(store, actor, spaceId);

  let rawList;
  if (typeof store.listPolls === 'function') {
    const res = await store.listPolls(actor, spaceId, { cardId });
    rawList = Array.isArray(res) ? res : res?.polls || [];
  } else {
    rawList = [...getFallbackSpacePolls(store, spaceId).values()];
  }

  const filtered = cardId
    ? rawList.filter((p) => (p.cardId ?? p.card_id ?? null) === cardId)
    : rawList;

  return filtered.map((poll) => sanitizePoll(poll, actorId));
}

/**
 * Retrieves a single sanitized poll projection by ID.
 */
export async function getPoll(store, actor, spaceId, pollId) {
  assertStore(store);
  const actorId = extractActorId(actor);
  await requireSpaceContext(store, actor, spaceId);
  const rawPoll = await fetchRawPoll(store, actor, spaceId, pollId);
  return sanitizePoll(rawPoll, actorId);
}

/**
 * Records, replaces, toggles, or retracts a member's vote on an open poll.
 */
export async function votePoll(store, actor, spaceId, pollId, { optionIds, optionId = null, toggle = false } = {}) {
  assertStore(store);
  const actorId = extractActorId(actor);
  const { role, cards } = await requireSpaceContext(store, actor, spaceId);

  if (!CONTRIBUTOR_ROLES.has(role)) {
    throw new V3StoreError(403, 'FORBIDDEN', 'Only members who can use or shape this Space can vote.');
  }

  const rawPoll = await fetchRawPoll(store, actor, spaceId, pollId);
  if (rawPoll.cardId) {
    const card = cards.find((c) => c.id === rawPoll.cardId);
    if (card && card.access && !['use', 'shape'].includes(card.access)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have permission to vote on this Card.');
    }
  }

  if (rawPoll.status === 'closed') {
    throw new V3StoreError(409, 'POLL_CLOSED', 'This poll is closed and no longer accepts votes.');
  }

  const requested =
    optionIds === undefined && typeof optionId === 'string'
      ? [optionId]
      : optionIds;

  if (!Array.isArray(requested)) {
    throw new V3StoreError(400, 'INVALID_POLL_VOTE', 'optionIds must be an array of option IDs.');
  }

  const validOptionIds = new Set(extractRawOptions(rawPoll).map((o) => o.id));
  const uniqueRequested = [];
  const seen = new Set();
  for (const rawId of requested) {
    if (typeof rawId !== 'string' || !rawId.trim()) {
      throw new V3StoreError(400, 'INVALID_POLL_OPTION', 'Each selected option ID must be a non-empty string.');
    }
    const cleanId = rawId.trim();
    if (!validOptionIds.has(cleanId)) {
      throw new V3StoreError(400, 'INVALID_POLL_OPTION', `Option "${cleanId}" is not valid for this poll.`);
    }
    if (!seen.has(cleanId)) {
      seen.add(cleanId);
      uniqueRequested.push(cleanId);
    }
  }

  const allowMultiple = Boolean(rawPoll.allowMultiple ?? rawPoll.allow_multiple);
  if (!allowMultiple && uniqueRequested.length > 1) {
    throw new V3StoreError(400, 'SINGLE_CHOICE_ONLY', 'This poll allows choosing only one option.');
  }

  let effectiveOptionIds = uniqueRequested;
  if (toggle && uniqueRequested.length > 0) {
    const current = new Set(collectVoteStats(rawPoll, actorId).viewerVotedOptionIds);
    if (!allowMultiple) {
      effectiveOptionIds = current.has(uniqueRequested[0]) ? [] : [uniqueRequested[0]];
    } else {
      for (const id of uniqueRequested) {
        if (current.has(id)) current.delete(id);
        else current.add(id);
      }
      effectiveOptionIds = [...current];
    }
  }

  let updated;
  if (typeof store.votePoll === 'function') {
    const res = await store.votePoll(actor, spaceId, pollId, { optionIds: effectiveOptionIds });
    updated = res?.poll || res;
  } else {
    rawPoll.votesByUser.set(actorId, [...effectiveOptionIds]);
    updated = rawPoll;
  }

  return sanitizePoll(updated, actorId);
}

/**
 * Closes a poll; permitted for the poll creator or Space `owner`/`editor` (`shape`).
 */
export async function closePoll(store, actor, spaceId, pollId) {
  assertStore(store);
  const actorId = extractActorId(actor);
  const { role } = await requireSpaceContext(store, actor, spaceId);
  const rawPoll = await fetchRawPoll(store, actor, spaceId, pollId);

  const creatorId = rawPoll.createdBy || rawPoll.created_by;
  if (creatorId !== actorId && !SHAPER_ROLES.has(role)) {
    throw new V3StoreError(
      403,
      'FORBIDDEN',
      'Only the poll creator, an editor, or the Space owner can close this poll.'
    );
  }

  let closed;
  if (typeof store.closePoll === 'function') {
    const res = await store.closePoll(actor, spaceId, pollId);
    closed = res?.poll || res;
  } else {
    if (rawPoll.status !== 'closed') {
      rawPoll.status = 'closed';
      rawPoll.closedAt = new Date().toISOString();
    }
    closed = rawPoll;
  }

  return sanitizePoll(closed, actorId);
}
