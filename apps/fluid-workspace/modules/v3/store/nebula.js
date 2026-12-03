import {
  CONTRIBUTOR_ROLES,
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
    authorName: msg.authorName || null,
    blocks,
    blocksJson: clone(blocks),
    turnId: msg.turnId || null,
    status: msg.status || 'completed',
    revision: Number(msg.revision || 1),
    clientId: msg.clientId || null,
  };
}

function formatPgThreadMessage(row, fallbackAuthorName = null) {
  const base = formatMessageRow(row);
  return {
    ...base,
    authorName: row.author_name || fallbackAuthorName || null,
  };
}

function buildSpaceOutlineText(doc, role) {
  if (!doc || typeof doc !== 'object') return '';
  const parts = [];
  const cards = (Array.isArray(doc.cards) ? doc.cards : [])
    .filter((c) => getCardAccess(c, role) !== 'none')
    .slice(0, 10);
  if (cards.length > 0) {
    parts.push(`Cards(${cards.length}): ${cards.map((c) => `${c.id}:"${String(c.title || 'Card').slice(0, 28)}"`).join(', ')}`);
  }
  const entities = Object.entries(doc.entities || {}).slice(0, 8);
  if (entities.length > 0) {
    parts.push(
      `Entities(${entities.length}): ${entities
        .map(([eid, ent]) => `${eid}("${String(ent.label || eid).slice(0, 22)}")`)
        .join('; ')}`
    );
  }
  return parts.join('\n');
}

export function createMemoryNebulaDomain(ctx) {
  const { spaces, threadsById, requireSpace, requireMembership, getPublishedRevision, memoryEpisodesById } = ctx;
  const episodes = createMemoryEpisodesDomain(ctx);

  function canAccessThread(thread, actor) {
    if (thread.scope === 'personal') return thread.ownerUserId === actor.id;
    if (thread.scope === 'space_session') {
      const space = spaces.get(thread.spaceId);
      return Boolean(space && !space.archivedAt && space.members.has(actor.id));
    }
    return false;
  }

  function canWriteThread(thread, actor) {
    if (thread.scope === 'personal') return thread.ownerUserId === actor.id;
    if (thread.scope === 'space_session') {
      const space = spaces.get(thread.spaceId);
      const member = space && !space.archivedAt ? space.members.get(actor.id) : null;
      return Boolean(member && CONTRIBUTOR_ROLES.has(member.role));
    }
    return false;
  }

  function emitMemoryChatTurnUpdated(thread, actor, message, action) {
    if (thread.scope !== 'space_session' || !thread.spaceId) return;
    const eventSeq = Array.isArray(ctx.spaceEventLog) ? ctx.spaceEventLog.length + 1 : Date.now();
    const ev = {
      eventSeq,
      spaceId: thread.spaceId,
      eventType: 'CHAT_TURN_UPDATED',
      actorUserId: actor.id,
      payloadJson: {
        kind: 'chat_turn_updated',
        threadId: thread.id,
        spaceId: thread.spaceId,
        messageId: message.id,
        turnId: message.turnId || null,
        role: message.role,
        status: message.status,
        revision: message.revision,
        authorUserId: actor.id,
        authorName: actor.name,
        action,
      },
    };
    if (Array.isArray(ctx.spaceEventLog)) {
      ctx.spaceEventLog.push(ev);
    }
    if (typeof ctx.onSpaceEvent === 'function') {
      ctx.onSpaceEvent(ev);
    }
    if (typeof ctx.fanout?.publishLocal === 'function') {
      ctx.fanout.publishLocal({ spaceId: thread.spaceId, eventSeq: ev.eventSeq });
    }
  }

  function isMemoryOwnerShareGranted(spaceId, actor) {
    const grants = ctx.contextGrants || ctx.nebulaContextGrantsByKey;
    if (!grants) return false;
    const checkEntry = (g) => {
      if (!g || g.revokedAt || g.revoked_at) return false;
      const gSpaceId = g.spaceId || g.space_id;
      const gRecipient = g.recipientUserId || g.recipient_user_id;
      const enabled = g.ownerShareEnabled === true || g.owner_share_enabled === true;
      return gSpaceId === spaceId && (gRecipient === actor.id || gRecipient === actor.uuid) && enabled;
    };
    if (grants instanceof Map) {
      const direct = grants.get(`${spaceId}:${actor.id}`) || grants.get(`${spaceId}:${actor.uuid}`);
      if (direct && checkEntry(direct)) return true;
      for (const g of grants.values()) {
        if (checkEntry(g)) return true;
      }
      return false;
    }
    if (Array.isArray(grants)) {
      return grants.some(checkEntry);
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
      const member = requireMembership(requireSpace(spaceId), actor);
      if (!CONTRIBUTOR_ROLES.has(member.role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot create shared Space Nebula threads.');
      }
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
    if (!canWriteThread(thread, actor)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have permission to post to this Nebula thread.');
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
    const formatted = formatThreadMessage(messageRecord);
    emitMemoryChatTurnUpdated(thread, actor, formatted, 'created');
    return {
      thread: {
        id: thread.id, ownerUserId: thread.ownerUserId, scope: thread.scope, spaceId: thread.spaceId,
        title: thread.title, messageCount: thread.messages.length, updatedAt: thread.updatedAt,
      },
      message: formatted,
    };
  }

  async function updateMessageBlocks(rawActor, threadId, messageId, patchOrBlocks = {}) {
    const actor = normalizeActor(rawActor);
    const thread = threadsById.get(threadId);
    if (!thread) throw new V3StoreError(404, 'THREAD_NOT_FOUND', `Thread "${threadId}" not found.`);
    if (!canWriteThread(thread, actor)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have permission to post to this Nebula thread.');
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
    const formatted = formatThreadMessage(msg);
    emitMemoryChatTurnUpdated(thread, actor, formatted, formatted.status === 'in_progress' ? 'updated' : 'finalized');
    return formatted;
  }

  function buildSpaceSessionContext(rawActor, { spaceId, query = '', limit = 10, ownerShareEnabled = null } = {}) {
    const actor = normalizeActor(rawActor);
    if (!spaceId) {
      throw new V3StoreError(400, 'SPACE_ID_REQUIRED', 'spaceId is required for space_session context recall.');
    }
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const grantEnabled = typeof ownerShareEnabled === 'boolean' ? ownerShareEnabled : isMemoryOwnerShareGranted(spaceId, actor);
    const q = String(query || '').trim().toLowerCase();
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 10));

    const spaceFacts = [];
    const sharedOwnerPreferences = [];
    for (const ep of memoryEpisodesById.values()) {
      if (ep.validTo) continue;
      const isPref = ep.kind === 'preference' || ep.kind === 'user_preference';
      if (ep.spaceId === spaceId && !isPref) {
        if (!q || String(ep.content || '').toLowerCase().includes(q)) {
          spaceFacts.push(clone(ep));
        }
      } else if (grantEnabled && isPref && ep.userId === space.ownerUserId) {
        if (!q || String(ep.content || '').toLowerCase().includes(q)) {
          sharedOwnerPreferences.push(clone(ep));
        }
      }
    }

    const sortNewest = (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    spaceFacts.sort(sortNewest);
    sharedOwnerPreferences.sort(sortNewest);

    const doc = getPublishedRevision(space)?.document || {};
    const outline = buildSpaceOutlineText(doc, member.role);
    const memories = [...spaceFacts, ...sharedOwnerPreferences].slice(0, safeLimit);
    const contextLines = [];
    if (outline) contextLines.push(outline);
    for (const m of memories) {
      if (m.content) contextLines.push(`- ${m.content}`);
    }

    return {
      spaceId,
      scope: 'space_session',
      role: member.role,
      ownerShareEnabled: grantEnabled,
      spaceFacts: spaceFacts.slice(0, safeLimit),
      sharedOwnerPreferences: sharedOwnerPreferences.slice(0, safeLimit),
      memories,
      outline,
      systemPromptContext: contextLines.join('\n'),
    };
  }

  function searchMemory(rawActor, queryText, opts = {}) {
    if (opts?.scope === 'space_session' || opts?.spaceSessionOnly) {
      if (!opts.spaceId) return [];
      return buildSpaceSessionContext(rawActor, {
        spaceId: opts.spaceId,
        query: queryText,
        limit: opts.limit,
        ownerShareEnabled: opts.ownerShareEnabled,
      }).memories;
    }
    return episodes.searchMemory(rawActor, queryText, opts);
  }

  function listMemoryPrinciples(rawActor, opts = {}) {
    if (opts?.scope === 'space_session' || opts?.spaceSessionOnly) {
      if (!opts.spaceId) return { principles: [], edges: [] };
      const ctxRes = buildSpaceSessionContext(rawActor, {
        spaceId: opts.spaceId,
        limit: opts.limit,
        ownerShareEnabled: opts.ownerShareEnabled,
      });
      return { principles: ctxRes.memories, edges: [] };
    }
    return episodes.listMemoryPrinciples(rawActor, opts);
  }

  return {
    listThreads,
    createThread,
    getThreadMessages,
    appendTurn,
    updateMessageBlocks,
    buildSpaceSessionContext,
    ...episodes,
    searchMemory,
    listMemoryPrinciples,
  };
}

export function createPostgresNebulaDomain(ctx) {
  const { pool, ensureTenant } = ctx;
  const episodes = createPostgresEpisodesDomain(ctx);

  async function authorizePostgresSpaceMember(actor, spaceId, { write = false } = {}) {
    if (!spaceId) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this Chat thread.');
    }
    const { rows } = await pool.query(
      `SELECT m.role, s.owner_user_id
       FROM public.space_members m
       JOIN public.spaces s ON s.id = m.space_id
       WHERE m.space_id = $1 AND m.user_id = $2::uuid AND s.archived_at IS NULL
       LIMIT 1`,
      [spaceId, actor.uuid]
    );
    if (!rows.length) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this Chat thread.');
    }
    const role = rows[0].role;
    if (write && !CONTRIBUTOR_ROLES.has(role)) {
      throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot post in shared Space Nebula threads.');
    }
    return { role, ownerUserId: rows[0].owner_user_id };
  }

  async function authorizePostgresThread(actor, thread, { write = false } = {}) {
    if (thread.scope === 'space_session') {
      return authorizePostgresSpaceMember(actor, thread.space_id, { write });
    }
    if (String(thread.owner_user_id).toLowerCase() !== actor.uuid) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this Chat thread.');
    }
    return { role: 'owner', ownerUserId: thread.owner_user_id };
  }

  async function emitPgChatTurnUpdated(thread, actor, message, action = 'created') {
    if (thread.scope !== 'space_session' || !thread.space_id) return;
    try {
      const tenantId = thread.tenant_id || (await ensureTenant(actor));
      const payload = {
        kind: 'chat_turn_updated',
        threadId: thread.id,
        spaceId: thread.space_id,
        messageId: message.id,
        turnId: message.turnId || null,
        role: message.role,
        status: message.status,
        revision: message.revision,
        authorUserId: actor.id,
        authorName: actor.name,
        action,
      };
      const { rows } = await pool.query(
        `INSERT INTO public.space_event_log (
           space_id, tenant_id, actor_user_id, event_type, payload_json
         ) VALUES ($1, $2, $3::uuid, 'CHAT_TURN_UPDATED', $4::jsonb)
         RETURNING event_seq`,
        [thread.space_id, tenantId, actor.uuid, JSON.stringify(payload)]
      );
      const eventSeq = rows?.[0]?.event_seq !== undefined ? Number(rows[0].event_seq) : undefined;
      if (typeof ctx.fanout?.publishLocal === 'function') {
        ctx.fanout.publishLocal({ spaceId: thread.space_id, ...(Number.isFinite(eventSeq) ? { eventSeq } : {}) });
      }
      if (typeof ctx.onSpaceEvent === 'function') {
        ctx.onSpaceEvent({
          eventSeq: Number.isFinite(eventSeq) ? eventSeq : null,
          spaceId: thread.space_id,
          eventType: 'CHAT_TURN_UPDATED',
          actorUserId: actor.id,
          payloadJson: payload,
        });
      }
    } catch {
      // Non-fatal if space_event_log is unavailable in isolated unit tests
    }
  }

  async function listThreads(rawActor, { spaceId = null } = {}) {
    const actor = normalizeActor(rawActor);
    const { rows } = await pool.query(
      `SELECT id, owner_user_id, scope, space_id, title, updated_at FROM public.nebula_threads
       WHERE (
         (scope = 'personal' AND owner_user_id = $1::uuid)
         OR (
           scope = 'space_session'
           AND EXISTS (
             SELECT 1
             FROM public.space_members m
             JOIN public.spaces s ON s.id = m.space_id
             WHERE m.space_id = nebula_threads.space_id AND m.user_id = $1::uuid AND s.archived_at IS NULL
           )
         )
       )
       AND ($2::text IS NULL OR space_id = $2)
       ORDER BY updated_at DESC LIMIT 40`,
      [actor.uuid, spaceId]
    );
    return rows.map((r) => ({
      id: r.id, ownerUserId: r.owner_user_id, scope: r.scope, spaceId: r.space_id, title: r.title,
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
    }));
  }

  async function createThread(rawActor, { scope = 'personal', spaceId = null, title = 'New Chat' } = {}) {
    const actor = normalizeActor(rawActor);
    if (!['personal', 'space_session'].includes(scope)) {
      throw new V3StoreError(400, 'INVALID_THREAD_SCOPE', 'Thread scope must be "personal" or "space_session".');
    }
    const tenantId = await ensureTenant(actor);
    const id = shortId('thr');
    let validSpaceId = null;
    if (scope === 'space_session') {
      if (!spaceId) {
        throw new V3StoreError(400, 'SPACE_ID_REQUIRED', 'spaceId is required for a View together session thread.');
      }
      const spRes = await pool.query(`SELECT id FROM public.spaces WHERE id = $1 AND archived_at IS NULL`, [spaceId]);
      if (!spRes.rows.length) {
        throw new V3StoreError(404, 'SPACE_NOT_FOUND', `Space "${spaceId}" not found.`);
      }
      await authorizePostgresSpaceMember(actor, spaceId, { write: true });
      validSpaceId = spaceId;
    } else if (spaceId) {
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
    await authorizePostgresThread(actor, t, { write: false });
    const sql = t.scope === 'space_session'
      ? `SELECT m.id, m.thread_id, m.sequence, m.role, m.author_user_id,
                COALESCE(NULLIF(u.display_name, ''), NULLIF(u.email, ''), m.author_user_id::text) AS author_name,
                m.active_space_id, m.open_card_ids, m.content,
                m.blocks_json, m.turn_id, m.status, m.revision, m.client_id, m.parent_message_id, m.created_at
         FROM public.nebula_messages m
         LEFT JOIN public.users u ON u.actor_uuid = m.author_user_id
         WHERE m.thread_id = $1 ORDER BY m.sequence ASC LIMIT 100`
      : `SELECT id, thread_id, sequence, role, author_user_id, active_space_id, open_card_ids, content,
                blocks_json, turn_id, status, revision, client_id, parent_message_id, created_at
         FROM public.nebula_messages WHERE thread_id = $1 ORDER BY sequence ASC LIMIT 100`;
    const { rows } = await pool.query(sql, [threadId]);
    return {
      thread: {
        id: t.id, ownerUserId: t.owner_user_id, scope: t.scope, spaceId: t.space_id, title: t.title,
        updatedAt: t.updated_at instanceof Date ? t.updated_at.toISOString() : String(t.updated_at),
      },
      messages: rows.map((r) => formatPgThreadMessage(r, t.scope === 'personal' ? actor.name : null)),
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
    await authorizePostgresThread(actor, t, { write: true });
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
        return { thread: threadSummary, message: formatPgThreadMessage(existingRes.rows[0], actor.name), deduplicated: true };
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
        if (raced.rows.length > 0) return { thread: threadSummary, message: formatPgThreadMessage(raced.rows[0], actor.name), deduplicated: true };
      }
      throw err;
    }
    await pool.query(`UPDATE public.nebula_threads SET updated_at = now() WHERE id = $1`, [threadId]);
    const formatted = formatPgThreadMessage(insertedRow, actor.name);
    await emitPgChatTurnUpdated(t, actor, formatted, 'created');
    return { thread: { ...threadSummary, updatedAt: new Date().toISOString() }, message: formatted };
  }

  async function updateMessageBlocks(rawActor, threadId, messageId, patchOrBlocks = {}) {
    const actor = normalizeActor(rawActor);
    const tRes = await pool.query(`SELECT * FROM public.nebula_threads WHERE id = $1`, [threadId]);
    if (!tRes.rows.length) throw new V3StoreError(404, 'THREAD_NOT_FOUND', `Thread "${threadId}" not found.`);
    const t = tRes.rows[0];
    await authorizePostgresThread(actor, t, { write: true });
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
    const formatted = formatPgThreadMessage(rows[0], actor.name);
    await emitPgChatTurnUpdated(t, actor, formatted, nextStatus === 'in_progress' ? 'updated' : 'finalized');
    return formatted;
  }

  async function buildSpaceSessionContext(rawActor, { spaceId, query = '', limit = 10, ownerShareEnabled = null } = {}) {
    const actor = normalizeActor(rawActor);
    if (!spaceId) {
      throw new V3StoreError(400, 'SPACE_ID_REQUIRED', 'spaceId is required for space_session context recall.');
    }
    const { role, ownerUserId } = await authorizePostgresSpaceMember(actor, spaceId, { write: false });

    let grantEnabled = false;
    let grantOwnerUuid = ownerUserId;
    if (typeof ownerShareEnabled === 'boolean') {
      grantEnabled = ownerShareEnabled;
    } else {
      try {
        const grantRes = await pool.query(
          `SELECT owner_user_id, owner_share_enabled
           FROM public.nebula_context_grants
           WHERE space_id = $1 AND recipient_user_id = $2::uuid AND revoked_at IS NULL
           LIMIT 1`,
          [spaceId, actor.uuid]
        );
        if (grantRes.rows.length > 0) {
          grantEnabled = grantRes.rows[0].owner_share_enabled === true;
          if (grantRes.rows[0].owner_user_id) grantOwnerUuid = grantRes.rows[0].owner_user_id;
        }
      } catch {
        grantEnabled = false;
      }
    }

    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 10));
    const q = String(query || '').trim();

    const factRes = await pool.query(
      `SELECT id, user_id, space_id, kind, content, valid_from, valid_to, superseded_by_id, created_at
       FROM public.memory_episodes
       WHERE space_id = $1
         AND valid_to IS NULL
         AND kind NOT IN ('preference', 'user_preference')
         AND ($2 = '' OR content ILIKE '%' || $2 || '%')
       ORDER BY created_at DESC
       LIMIT $3`,
      [spaceId, q, safeLimit]
    );
    const spaceFacts = factRes.rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      spaceId: r.space_id,
      kind: r.kind,
      content: r.content,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    }));

    let sharedOwnerPreferences = [];
    if (grantEnabled && grantOwnerUuid) {
      const prefRes = await pool.query(
        `SELECT id, user_id, space_id, kind, content, valid_from, valid_to, superseded_by_id, created_at
         FROM public.memory_episodes
         WHERE user_id = $1::uuid
           AND valid_to IS NULL
           AND kind IN ('preference', 'user_preference')
           AND ($2 = '' OR content ILIKE '%' || $2 || '%')
         ORDER BY created_at DESC
         LIMIT $3`,
        [grantOwnerUuid, q, safeLimit]
      );
      sharedOwnerPreferences = prefRes.rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        spaceId: r.space_id,
        kind: r.kind,
        content: r.content,
        createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      }));
    }

    let outline = '';
    if (typeof ctx.getSpaceDetail === 'function') {
      try {
        const detail = await ctx.getSpaceDetail(actor, spaceId);
        outline = buildSpaceOutlineText(detail?.document, role);
      } catch {
        outline = '';
      }
    }

    const memories = [...spaceFacts, ...sharedOwnerPreferences].slice(0, safeLimit);
    const contextLines = [];
    if (outline) contextLines.push(outline);
    for (const m of memories) {
      if (m.content) contextLines.push(`- ${m.content}`);
    }

    return {
      spaceId,
      scope: 'space_session',
      role,
      ownerShareEnabled: grantEnabled,
      spaceFacts,
      sharedOwnerPreferences,
      memories,
      outline,
      systemPromptContext: contextLines.join('\n'),
    };
  }

  async function searchMemory(rawActor, queryText, opts = {}) {
    if (opts?.scope === 'space_session' || opts?.spaceSessionOnly) {
      if (!opts.spaceId) return [];
      const res = await buildSpaceSessionContext(rawActor, {
        spaceId: opts.spaceId,
        query: queryText,
        limit: opts.limit,
        ownerShareEnabled: opts.ownerShareEnabled,
      });
      return res.memories;
    }
    return episodes.searchMemory(rawActor, queryText, opts);
  }

  async function listMemoryPrinciples(rawActor, opts = {}) {
    if (opts?.scope === 'space_session' || opts?.spaceSessionOnly) {
      if (!opts.spaceId) return { principles: [], edges: [] };
      const res = await buildSpaceSessionContext(rawActor, {
        spaceId: opts.spaceId,
        limit: opts.limit,
        ownerShareEnabled: opts.ownerShareEnabled,
      });
      return { principles: res.memories, edges: [] };
    }
    return episodes.listMemoryPrinciples(rawActor, opts);
  }

  return {
    listThreads,
    createThread,
    getThreadMessages,
    appendTurn,
    updateMessageBlocks,
    buildSpaceSessionContext,
    ...episodes,
    searchMemory,
    listMemoryPrinciples,
  };
}
