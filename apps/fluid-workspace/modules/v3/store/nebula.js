import {
  VALID_TURN_STATUSES,
  V3StoreError,
  clone,
  formatMessageRow,
  getCardAccess,
  normalizeActor,
  nowIso,
  shortId,
} from './shared.js';
import { createMemoryEpisodesDomain, createPostgresEpisodesDomain } from './nebula-memory.js';

export { createMemoryEpisodesDomain, createPostgresEpisodesDomain };

function formatThreadMessage(msg) {
  const rawBlocks = Array.isArray(msg.blocks) ? msg.blocks : (Array.isArray(msg.blocksJson) ? msg.blocksJson : []);
  const blocks = clone(rawBlocks);
  return {
    ...clone(msg),
    blocks,
    blocksJson: clone(blocks),
    turnId: msg.turnId || null,
    status: msg.status || 'completed',
    revision: Number(msg.revision || 1),
    clientId: msg.clientId || null,
  };
}

export function createMemoryNebulaDomain(ctx) {
  const { spaces, threadsById, requireSpace, requireMembership, getPublishedRevision } = ctx;
  const episodes = createMemoryEpisodesDomain(ctx);

  function canAccessThread(thread, actor) {
    if (thread.scope === 'personal') return thread.ownerUserId === actor.id;
    if (thread.scope === 'space_session') {
      const space = spaces.get(thread.spaceId);
      return Boolean(space && !space.archivedAt && space.members.has(actor.id));
    }
    return false;
  }

  function listThreads(rawActor, { spaceId = null } = {}) {
    const actor = normalizeActor(rawActor);
    const result = [];
    for (const thread of threadsById.values()) {
      if (!canAccessThread(thread, actor)) continue;
      if (spaceId && thread.spaceId !== spaceId) continue;
      result.push({
        id: thread.id,
        ownerUserId: thread.ownerUserId,
        scope: thread.scope,
        spaceId: thread.spaceId,
        title: thread.title,
        messageCount: thread.messages.length,
        createdAt: thread.createdAt,
        updatedAt: thread.updatedAt,
      });
    }
    return result.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  function createThread(rawActor, { scope = 'personal', spaceId = null, title = 'New Chat' } = {}) {
    const actor = normalizeActor(rawActor);
    if (!['personal', 'space_session'].includes(scope)) {
      throw new V3StoreError(400, 'INVALID_THREAD_SCOPE', 'Thread scope must be "personal" or "space_session".');
    }
    if (scope === 'space_session') {
      if (!spaceId) throw new V3StoreError(400, 'SPACE_ID_REQUIRED', 'spaceId is required for a View together session thread.');
      requireMembership(requireSpace(spaceId), actor);
    } else if (spaceId) {
      requireMembership(requireSpace(spaceId), actor);
    }
    const now = nowIso();
    const thread = {
      id: shortId('thr'),
      ownerUserId: actor.id,
      scope,
      spaceId: spaceId || null,
      title: String(title || 'New Chat').trim(),
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
    threadsById.set(thread.id, thread);
    return {
      id: thread.id, ownerUserId: thread.ownerUserId, scope: thread.scope, spaceId: thread.spaceId,
      title: thread.title, messages: [], createdAt: thread.createdAt, updatedAt: thread.updatedAt,
    };
  }

  function getThreadMessages(rawActor, threadId) {
    const actor = normalizeActor(rawActor);
    const thread = threadsById.get(threadId);
    if (!thread) throw new V3StoreError(404, 'THREAD_NOT_FOUND', `Thread "${threadId}" not found.`);
    if (!canAccessThread(thread, actor)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this Nebula thread.');
    }
    return {
      thread: {
        id: thread.id, ownerUserId: thread.ownerUserId, scope: thread.scope, spaceId: thread.spaceId,
        title: thread.title, createdAt: thread.createdAt, updatedAt: thread.updatedAt,
      },
      messages: thread.messages.map(formatThreadMessage),
    };
  }

  function appendTurn(
    rawActor,
    threadId,
    {
      content, message, prompt, parentMessageId = null, activeSpaceId = null, openCardIds = [],
      role = 'user', blocks = undefined, blocksJson = undefined, turnId = null,
      status = 'completed', revision = 1, clientId = null,
    } = {}
  ) {
    const actor = normalizeActor(rawActor);
    const thread = threadsById.get(threadId);
    if (!thread) throw new V3StoreError(404, 'THREAD_NOT_FOUND', `Thread "${threadId}" not found.`);
    if (!canAccessThread(thread, actor)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this Nebula thread.');
    }

    const cleanClientId = typeof clientId === 'string' && clientId.trim() ? clientId.trim() : null;
    if (cleanClientId) {
      const existingMsg = thread.messages.find((m) => m.clientId === cleanClientId);
      if (existingMsg) {
        return {
          thread: {
            id: thread.id, ownerUserId: thread.ownerUserId, scope: thread.scope, spaceId: thread.spaceId,
            title: thread.title, messageCount: thread.messages.length, updatedAt: thread.updatedAt,
          },
          message: formatThreadMessage(existingMsg),
          deduplicated: true,
        };
      }
    }

    const rawBlocks = blocks !== undefined ? blocks : blocksJson;
    const normalizedBlocks = Array.isArray(rawBlocks) ? clone(rawBlocks) : [];
    const cleanStatus = VALID_TURN_STATUSES.has(status) ? status : 'completed';
    const cleanRevision = Number.isInteger(Number(revision)) && Number(revision) >= 1 ? Number(revision) : 1;
    const cleanRole = role === 'assistant' ? 'assistant' : role === 'system' ? 'system' : role === 'tool' ? 'tool' : 'user';
    const trimmedText = String(content ?? message ?? prompt ?? '').trim();
    const allowEmptyAssistant = cleanRole === 'assistant' && (cleanStatus === 'in_progress' || normalizedBlocks.length > 0);
    if (!trimmedText && !allowEmptyAssistant) {
      throw new V3StoreError(400, 'INVALID_MESSAGE_CONTENT', 'Turn content is required.');
    }

    let scopedOpenCards = Array.isArray(openCardIds) ? [...openCardIds] : [];
    if (activeSpaceId) {
      try {
        const space = requireSpace(activeSpaceId);
        const member = requireMembership(space, actor);
        const doc = getPublishedRevision(space).document;
        const visibleIds = new Set((doc.cards || []).filter((c) => getCardAccess(c, member.role) !== 'none').map((c) => c.id));
        scopedOpenCards = scopedOpenCards.filter((id) => visibleIds.has(id));
      } catch {
        scopedOpenCards = [];
      }
    }

    const now = nowIso();
    const messageRecord = {
      id: shortId('msg'),
      threadId: thread.id,
      sequence: thread.messages.length + 1,
      role: cleanRole,
      authorUserId: actor.id,
      authorName: actor.name,
      activeSpaceId: activeSpaceId || null,
      openCardIds: scopedOpenCards,
      parentMessageId: parentMessageId || null,
      content: trimmedText,
      blocks: normalizedBlocks,
      blocksJson: clone(normalizedBlocks),
      turnId: typeof turnId === 'string' && turnId.trim() ? turnId.trim() : null,
      status: cleanStatus,
      revision: cleanRevision,
      clientId: cleanClientId,
      createdAt: now,
    };
    thread.messages.push(messageRecord);
    thread.updatedAt = now;
    return {
      thread: {
        id: thread.id, ownerUserId: thread.ownerUserId, scope: thread.scope, spaceId: thread.spaceId,
        title: thread.title, messageCount: thread.messages.length, updatedAt: thread.updatedAt,
      },
      message: formatThreadMessage(messageRecord),
    };
  }

  async function updateMessageBlocks(rawActor, threadId, messageId, patchOrBlocks = {}) {
    const actor = normalizeActor(rawActor);
    const thread = threadsById.get(threadId);
    if (!thread) throw new V3StoreError(404, 'THREAD_NOT_FOUND', `Thread "${threadId}" not found.`);
    if (!canAccessThread(thread, actor)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this Nebula thread.');
    }
    const msg = thread.messages.find((m) => m.id === messageId);
    if (!msg) throw new V3StoreError(404, 'MESSAGE_NOT_FOUND', `Message "${messageId}" not found.`);

    const patch = Array.isArray(patchOrBlocks)
      ? { blocks: patchOrBlocks, incrementRevision: true }
      : (patchOrBlocks && typeof patchOrBlocks === 'object' ? patchOrBlocks : {});
    const incomingBlocks = patch.blocks !== undefined ? patch.blocks : patch.blocksJson;
    if (incomingBlocks !== undefined) {
      const nextBlocks = Array.isArray(incomingBlocks) ? clone(incomingBlocks) : [];
      msg.blocks = nextBlocks;
      msg.blocksJson = clone(nextBlocks);
    }
    if (typeof patch.content === 'string') msg.content = patch.content.trim();
    if (patch.status !== undefined) {
      if (!VALID_TURN_STATUSES.has(patch.status)) {
        throw new V3StoreError(400, 'INVALID_TURN_STATUS', `Invalid message status "${String(patch.status)}".`);
      }
      msg.status = patch.status;
    }
    if (patch.turnId !== undefined) msg.turnId = patch.turnId ? String(patch.turnId) : null;
    if (patch.incrementRevision !== false) msg.revision = Number(msg.revision || 1) + 1;
    thread.updatedAt = nowIso();
    return formatThreadMessage(msg);
  }

  return { listThreads, createThread, getThreadMessages, appendTurn, updateMessageBlocks, ...episodes };
}

export function createPostgresNebulaDomain(ctx) {
  const { pool, ensureTenant } = ctx;
  const episodes = createPostgresEpisodesDomain(ctx);

  async function listThreads(rawActor, { spaceId = null } = {}) {
    const actor = normalizeActor(rawActor);
    const { rows } = await pool.query(
      `SELECT id, owner_user_id, scope, space_id, title, updated_at FROM public.nebula_threads
       WHERE owner_user_id = $1::uuid AND ($2::text IS NULL OR space_id = $2) ORDER BY updated_at DESC LIMIT 40`,
      [actor.uuid, spaceId]
    );
    return rows.map((r) => ({
      id: r.id, ownerUserId: r.owner_user_id, scope: r.scope, spaceId: r.space_id, title: r.title,
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
    }));
  }

  async function createThread(rawActor, { scope = 'personal', spaceId = null, title = 'New Chat' } = {}) {
    const actor = normalizeActor(rawActor);
    const tenantId = await ensureTenant(actor);
    const id = shortId('thr');
    let validSpaceId = null;
    if (spaceId) {
      const spRes = await pool.query(`SELECT id FROM public.spaces WHERE id = $1`, [spaceId]);
      if (spRes.rows.length) validSpaceId = spaceId;
    }
    const cleanScope = scope === 'space_session' && validSpaceId ? 'space_session' : 'personal';
    const cleanTitle = String(title || 'New Chat').trim().slice(0, 80);
    await pool.query(
      `INSERT INTO public.nebula_threads (id, tenant_id, owner_user_id, scope, space_id, title, updated_at)
       VALUES ($1, $2, $3::uuid, $4, $5, $6, now())`,
      [id, tenantId, actor.uuid, cleanScope, validSpaceId, cleanTitle]
    );
    return { id, ownerUserId: actor.uuid, scope: cleanScope, spaceId: validSpaceId, title: cleanTitle, updatedAt: new Date().toISOString() };
  }

  async function getThreadMessages(rawActor, threadId) {
    const actor = normalizeActor(rawActor);
    const tRes = await pool.query(`SELECT * FROM public.nebula_threads WHERE id = $1`, [threadId]);
    if (!tRes.rows.length) throw new V3StoreError(404, 'THREAD_NOT_FOUND', `Thread "${threadId}" not found.`);
    const t = tRes.rows[0];
    if (String(t.owner_user_id).toLowerCase() !== actor.uuid) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this Chat thread.');
    }
    const { rows } = await pool.query(
      `SELECT id, thread_id, sequence, role, author_user_id, active_space_id, open_card_ids, content,
              blocks_json, turn_id, status, revision, client_id, parent_message_id, created_at
       FROM public.nebula_messages WHERE thread_id = $1 ORDER BY sequence ASC LIMIT 100`,
      [threadId]
    );
    return {
      thread: {
        id: t.id, ownerUserId: t.owner_user_id, scope: t.scope, spaceId: t.space_id, title: t.title,
        updatedAt: t.updated_at instanceof Date ? t.updated_at.toISOString() : String(t.updated_at),
      },
      messages: rows.map(formatMessageRow),
    };
  }

  async function appendTurn(
    rawActor,
    threadId,
    {
      content, message, prompt, activeSpaceId = null, openCardIds = [], role = 'user', parentMessageId = null,
      blocks = undefined, blocksJson = undefined, turnId = null, status = 'completed', revision = 1, clientId = null,
    } = {}
  ) {
    const actor = normalizeActor(rawActor);
    const tRes = await pool.query(`SELECT * FROM public.nebula_threads WHERE id = $1`, [threadId]);
    if (!tRes.rows.length) throw new V3StoreError(404, 'THREAD_NOT_FOUND', `Thread "${threadId}" not found.`);
    const t = tRes.rows[0];
    if (String(t.owner_user_id).toLowerCase() !== actor.uuid) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this Chat thread.');
    }
    const threadSummary = {
      id: t.id, ownerUserId: t.owner_user_id, scope: t.scope, spaceId: t.space_id, title: t.title,
      updatedAt: t.updated_at instanceof Date ? t.updated_at.toISOString() : String(t.updated_at),
    };
    const cleanClientId = typeof clientId === 'string' && clientId.trim() ? clientId.trim() : null;
    if (cleanClientId) {
      const existingRes = await pool.query(
        `SELECT * FROM public.nebula_messages WHERE thread_id = $1 AND client_id = $2 LIMIT 1`,
        [threadId, cleanClientId]
      );
      if (existingRes.rows.length > 0) {
        return { thread: threadSummary, message: formatMessageRow(existingRes.rows[0]), deduplicated: true };
      }
    }
    const rawBlocks = blocks !== undefined ? blocks : blocksJson;
    const normalizedBlocks = Array.isArray(rawBlocks) ? clone(rawBlocks) : [];
    const cleanStatus = VALID_TURN_STATUSES.has(status) ? status : 'completed';
    const cleanRevision = Number.isInteger(Number(revision)) && Number(revision) >= 1 ? Number(revision) : 1;
    const cleanRole = role === 'assistant' ? 'assistant' : role === 'system' ? 'system' : role === 'tool' ? 'tool' : 'user';
    const cleanTurnId = typeof turnId === 'string' && turnId.trim() ? turnId.trim() : null;
    const rawText = String(content ?? message ?? prompt ?? '').trim();
    const allowEmptyAssistant = cleanRole === 'assistant' && (cleanStatus === 'in_progress' || normalizedBlocks.length > 0);
    if (!rawText && !allowEmptyAssistant) throw new V3StoreError(400, 'INVALID_MESSAGE_CONTENT', 'Turn content is required.');

    const msgId = shortId('msg');
    const safeSpaceId = activeSpaceId ? (await pool.query(`SELECT id FROM public.spaces WHERE id = $1`, [activeSpaceId])).rows[0]?.id || null : null;
    const safeParentId = parentMessageId ? (await pool.query(`SELECT id FROM public.nebula_messages WHERE id = $1 AND thread_id = $2`, [parentMessageId, threadId])).rows[0]?.id || null : null;

    let insertedRow;
    try {
      const { rows } = await pool.query(
        `INSERT INTO public.nebula_messages (
           id, thread_id, role, author_user_id, active_space_id, open_card_ids, content,
           blocks_json, turn_id, status, revision, client_id, parent_message_id, created_at
         ) VALUES ($1, $2, $3, $4::uuid, $5, $6::text[], $7, $8::jsonb, $9, $10, $11, $12, $13, now()) RETURNING *`,
        [msgId, threadId, cleanRole, actor.uuid, safeSpaceId, Array.isArray(openCardIds) ? openCardIds : [], rawText, JSON.stringify(normalizedBlocks), cleanTurnId, cleanStatus, cleanRevision, cleanClientId, safeParentId]
      );
      insertedRow = rows[0];
    } catch (err) {
      if (cleanClientId && err?.code === '23505') {
        const raced = await pool.query(`SELECT * FROM public.nebula_messages WHERE thread_id = $1 AND client_id = $2 LIMIT 1`, [threadId, cleanClientId]);
        if (raced.rows.length > 0) return { thread: threadSummary, message: formatMessageRow(raced.rows[0]), deduplicated: true };
      }
      throw err;
    }
    await pool.query(`UPDATE public.nebula_threads SET updated_at = now() WHERE id = $1`, [threadId]);
    return { thread: { ...threadSummary, updatedAt: new Date().toISOString() }, message: formatMessageRow(insertedRow) };
  }

  async function updateMessageBlocks(rawActor, threadId, messageId, patchOrBlocks = {}) {
    const actor = normalizeActor(rawActor);
    const tRes = await pool.query(`SELECT * FROM public.nebula_threads WHERE id = $1`, [threadId]);
    if (!tRes.rows.length) throw new V3StoreError(404, 'THREAD_NOT_FOUND', `Thread "${threadId}" not found.`);
    if (String(tRes.rows[0].owner_user_id).toLowerCase() !== actor.uuid) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this Chat thread.');
    }
    const existingRes = await pool.query(`SELECT * FROM public.nebula_messages WHERE id = $1 AND thread_id = $2`, [messageId, threadId]);
    if (!existingRes.rows.length) throw new V3StoreError(404, 'MESSAGE_NOT_FOUND', `Message "${messageId}" not found.`);
    const cur = existingRes.rows[0];
    const patch = Array.isArray(patchOrBlocks)
      ? { blocks: patchOrBlocks, incrementRevision: true }
      : (patchOrBlocks && typeof patchOrBlocks === 'object' ? patchOrBlocks : {});
    const incomingBlocks = patch.blocks !== undefined ? patch.blocks : patch.blocksJson;
    const nextBlocks = incomingBlocks !== undefined ? (Array.isArray(incomingBlocks) ? clone(incomingBlocks) : []) : (Array.isArray(cur.blocks_json) ? cur.blocks_json : []);
    const nextContent = typeof patch.content === 'string' ? patch.content.trim() : (cur.content ?? '');
    let nextStatus = cur.status || 'completed';
    if (patch.status !== undefined) {
      if (!VALID_TURN_STATUSES.has(patch.status)) throw new V3StoreError(400, 'INVALID_TURN_STATUS', `Invalid message status "${String(patch.status)}".`);
      nextStatus = patch.status;
    }
    const nextTurnId = patch.turnId !== undefined ? (patch.turnId ? String(patch.turnId) : null) : cur.turn_id;
    const nextRevision = patch.incrementRevision !== false ? Number(cur.revision || 1) + 1 : Number(cur.revision || 1);
    const { rows } = await pool.query(
      `UPDATE public.nebula_messages SET blocks_json = $3::jsonb, content = $4, status = $5, turn_id = $6, revision = $7
       WHERE id = $1 AND thread_id = $2 RETURNING *`,
      [messageId, threadId, JSON.stringify(nextBlocks), nextContent, nextStatus, nextTurnId, nextRevision]
    );
    await pool.query(`UPDATE public.nebula_threads SET updated_at = now() WHERE id = $1`, [threadId]);
    return formatMessageRow(rows[0]);
  }

  return { listThreads, createThread, getThreadMessages, appendTurn, updateMessageBlocks, ...episodes };
}
