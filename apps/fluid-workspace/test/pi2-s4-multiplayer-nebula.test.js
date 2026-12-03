import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createV3SpaceStore, V3StoreError } from '../modules/v3/store.js';
import { createV3PostgresStore } from '../modules/v3/postgres-store.js';
import { actorToUuid, normalizeActor } from '../modules/v3/store/shared.js';
import { createPgNotifyFanout } from '../modules/petri-runtime/pg-fanout.js';
import { handlePetriRoutes } from '../modules/petri-runtime/router-petri.js';

function createMockPgPool() {
  const users = new Map();
  const spaces = new Map();
  const members = new Map();
  const threads = new Map();
  const messages = [];
  const memoryEpisodes = new Map();
  const contextGrants = new Map();
  const spaceEventLog = [];
  let seqCounter = 0;

  function registerUser(actor) {
    const norm = normalizeActor(actor);
    users.set(norm.uuid, {
      uid: norm.id,
      actor_uuid: norm.uuid,
      email: norm.email || `${norm.id}@example.com`,
      display_name: norm.name,
    });
    return norm;
  }

  const pool = {
    registerUser,
    spaceEventLog,
    contextGrants,
    async query(rawSql, params = []) {
      const sql = String(rawSql).replace(/\s+/g, ' ').trim();

      if (sql === 'SELECT 1 AS ok') return { rows: [{ ok: 1 }] };
      if (sql.startsWith('INSERT INTO public.tenants')) return { rows: [] };

      if (sql.startsWith('INSERT INTO public.spaces')) {
        const [id, tenantId, ownerUuid, name, slug] = params;
        spaces.set(id, { id, tenant_id: tenantId, owner_user_id: ownerUuid, name, slug, archived_at: null });
        return { rows: [] };
      }

      if (sql.startsWith('SELECT id FROM public.spaces WHERE id = $1 AND archived_at IS NULL')) {
        const s = spaces.get(params[0]);
        return { rows: s && !s.archived_at ? [{ id: s.id }] : [] };
      }
      if (sql.startsWith('SELECT id FROM public.spaces WHERE id = $1')) {
        const s = spaces.get(params[0]);
        return { rows: s ? [{ id: s.id }] : [] };
      }

      if (sql.startsWith('INSERT INTO public.space_members')) {
        const [spaceId, userUuid, role] = params;
        members.set(`${spaceId}:${String(userUuid).toLowerCase()}`, { space_id: spaceId, user_id: String(userUuid).toLowerCase(), role });
        return { rows: [] };
      }

      if (sql.startsWith('SELECT m.role, s.owner_user_id FROM public.space_members m JOIN public.spaces s ON s.id = m.space_id')) {
        const [spaceId, userUuid] = params;
        const s = spaces.get(spaceId);
        const m = members.get(`${spaceId}:${String(userUuid).toLowerCase()}`);
        if (!s || s.archived_at || !m) return { rows: [] };
        return { rows: [{ role: m.role, owner_user_id: s.owner_user_id }] };
      }

      if (sql.startsWith('SELECT id, owner_user_id, scope, space_id, title, updated_at FROM public.nebula_threads')) {
        const userUuid = String(params[0]).toLowerCase();
        const filterSpaceId = params[1] ?? null;
        const rows = [];
        for (const t of threads.values()) {
          if (filterSpaceId && t.space_id !== filterSpaceId) continue;
          if (t.scope === 'personal' && String(t.owner_user_id).toLowerCase() === userUuid) {
            rows.push(t);
          } else if (t.scope === 'space_session') {
            const s = spaces.get(t.space_id);
            const m = members.get(`${t.space_id}:${userUuid}`);
            if (s && !s.archived_at && m) rows.push(t);
          }
        }
        return { rows };
      }

      if (sql.startsWith('INSERT INTO public.nebula_threads')) {
        const [id, tenantId, ownerUuid, scope, spaceId, title] = params;
        const row = {
          id,
          tenant_id: tenantId,
          owner_user_id: String(ownerUuid).toLowerCase(),
          scope,
          space_id: spaceId,
          title,
          updated_at: new Date(),
        };
        threads.set(id, row);
        return { rows: [row] };
      }

      if (sql.startsWith('SELECT * FROM public.nebula_threads WHERE id = $1')) {
        const t = threads.get(params[0]);
        return { rows: t ? [t] : [] };
      }

      if (sql.startsWith('UPDATE public.nebula_threads SET updated_at = now()')) {
        const t = threads.get(params[0]);
        if (t) t.updated_at = new Date();
        return { rows: [] };
      }

      if (sql.includes('FROM public.nebula_messages WHERE thread_id = $1 AND client_id = $2')) {
        const [threadId, clientId] = params;
        const found = messages.find((m) => m.thread_id === threadId && m.client_id === clientId);
        return { rows: found ? [found] : [] };
      }

      if (sql.includes('FROM public.nebula_messages m LEFT JOIN public.users u')) {
        const [threadId] = params;
        const rows = messages
          .filter((m) => m.thread_id === threadId)
          .sort((a, b) => a.sequence - b.sequence)
          .map((m) => {
            const u = users.get(String(m.author_user_id).toLowerCase());
            return {
              ...m,
              author_name: u?.display_name || u?.email || String(m.author_user_id),
            };
          });
        return { rows };
      }

      if (sql.includes('FROM public.nebula_messages WHERE thread_id = $1 ORDER BY sequence ASC')) {
        const [threadId] = params;
        const rows = messages.filter((m) => m.thread_id === threadId).sort((a, b) => a.sequence - b.sequence);
        return { rows };
      }

      if (sql.startsWith('SELECT id FROM public.nebula_messages WHERE id = $1 AND thread_id = $2')) {
        const [id, threadId] = params;
        const found = messages.find((m) => m.id === id && m.thread_id === threadId);
        return { rows: found ? [{ id: found.id }] : [] };
      }

      if (sql.startsWith('SELECT * FROM public.nebula_messages WHERE id = $1 AND thread_id = $2')) {
        const [id, threadId] = params;
        const found = messages.find((m) => m.id === id && m.thread_id === threadId);
        return { rows: found ? [found] : [] };
      }

      if (sql.startsWith('INSERT INTO public.nebula_messages')) {
        const [
          id, threadId, role, authorUuid, activeSpaceId, openCardIds, content,
          blocksJsonStr, turnId, status, revision, clientId, parentMessageId,
        ] = params;
        const row = {
          id,
          thread_id: threadId,
          sequence: messages.filter((m) => m.thread_id === threadId).length + 1,
          role,
          author_user_id: String(authorUuid).toLowerCase(),
          active_space_id: activeSpaceId,
          open_card_ids: openCardIds,
          content,
          blocks_json: JSON.parse(blocksJsonStr),
          turn_id: turnId,
          status,
          revision,
          client_id: clientId,
          parent_message_id: parentMessageId,
          created_at: new Date(),
        };
        messages.push(row);
        return { rows: [row] };
      }

      if (sql.startsWith('UPDATE public.nebula_messages SET blocks_json')) {
        const [id, threadId, blocksJsonStr, content, status, turnId, revision] = params;
        const found = messages.find((m) => m.id === id && m.thread_id === threadId);
        if (!found) return { rows: [] };
        found.blocks_json = JSON.parse(blocksJsonStr);
        found.content = content;
        found.status = status;
        found.turn_id = turnId;
        found.revision = revision;
        return { rows: [found] };
      }

      if (sql.startsWith('INSERT INTO public.space_event_log')) {
        const [spaceId, tenantId, actorUuid, payloadJsonStr] = params;
        seqCounter += 1;
        const ev = {
          event_seq: seqCounter,
          space_id: spaceId,
          tenant_id: tenantId,
          actor_user_id: actorUuid,
          event_type: 'CHAT_TURN_UPDATED',
          payload_json: JSON.parse(payloadJsonStr),
          created_at: new Date(),
        };
        spaceEventLog.push(ev);
        return { rows: [{ event_seq: seqCounter }] };
      }

      if (sql.startsWith('INSERT INTO public.memory_episodes')) {
        const [id, _tenantId, spaceId, userUuid, kind, content] = params;
        const row = {
          id,
          user_id: String(userUuid).toLowerCase(),
          space_id: spaceId,
          kind,
          content,
          valid_from: new Date(),
          valid_to: null,
          superseded_by_id: null,
          created_at: new Date(),
        };
        memoryEpisodes.set(id, row);
        return { rows: [row] };
      }

      if (sql.includes('FROM public.nebula_context_grants')) {
        const [spaceId, recipientUuid] = params;
        const grant = contextGrants.get(`${spaceId}:${String(recipientUuid).toLowerCase()}`);
        if (!grant || grant.revoked_at) return { rows: [] };
        return { rows: [grant] };
      }

      if (sql.includes('FROM public.memory_episodes') && sql.includes("kind NOT IN ('preference', 'user_preference')")) {
        const [spaceId, q, limit] = params;
        const qLower = String(q || '').toLowerCase();
        const rows = [];
        for (const ep of memoryEpisodes.values()) {
          if (ep.space_id === spaceId && !ep.valid_to && ep.kind !== 'preference' && ep.kind !== 'user_preference') {
            if (!qLower || String(ep.content || '').toLowerCase().includes(qLower)) {
              rows.push(ep);
            }
          }
        }
        return { rows: rows.slice(0, Number(limit) || 10) };
      }

      if (sql.includes('FROM public.memory_episodes') && sql.includes("kind IN ('preference', 'user_preference')")) {
        const [ownerUuid, q, limit] = params;
        const qLower = String(q || '').toLowerCase();
        const rows = [];
        for (const ep of memoryEpisodes.values()) {
          if (
            ep.user_id === String(ownerUuid).toLowerCase() &&
            !ep.valid_to &&
            (ep.kind === 'preference' || ep.kind === 'user_preference')
          ) {
            if (!qLower || String(ep.content || '').toLowerCase().includes(qLower)) {
              rows.push(ep);
            }
          }
        }
        return { rows: rows.slice(0, Number(limit) || 10) };
      }

      throw new Error(`Unhandled mock-pg SQL in pi2-s4 test: ${sql}`);
    },
  };

  return pool;
}

function runMultiplayerSuite(label, createSetup) {
  test(`${label} — Positive & Negative Multiplayer Nebula Suite`, async () => {
    const setup = await createSetup();
    const { store, owner, member, outsider, viewer, spaceId, setOwnerShareGrant, getEmittedEvents } = setup;

    // 1. Positive: Owner (User A) creates a space_session thread & prompts Nebula
    const thread = await store.createThread(owner, {
      scope: 'space_session',
      spaceId,
      title: 'Sprint Planning Shared',
    });
    assert.equal(thread.scope, 'space_session');
    assert.equal(thread.spaceId, spaceId);

    // Member (User B) sees the shared thread in listThreads
    const memberThreads = await store.listThreads(member, { spaceId });
    assert.ok(memberThreads.some((t) => t.id === thread.id));

    // User A sends prompt + Nebula replies
    const turnA = await store.appendTurn(owner, thread.id, {
      content: 'Let us review the Q4 launch checklist.',
      activeSpaceId: spaceId,
      role: 'user',
      turnId: 'trn_a1',
    });
    assert.equal(turnA.message.authorName, 'Alice');

    const replyA = await store.appendTurn(owner, thread.id, {
      content: '',
      activeSpaceId: spaceId,
      role: 'assistant',
      turnId: 'trn_a1',
      status: 'in_progress',
      blocks: [],
    });
    await store.updateMessageBlocks(owner, thread.id, replyA.message.id, {
      content: 'Here is the Q4 launch checklist summary.',
      blocks: [{ id: 'blk_1', type: 'text', text: 'Here is the Q4 launch checklist summary.' }],
      status: 'completed',
    });

    // Verify CHAT_TURN_UPDATED events were emitted
    const eventsAfterA = getEmittedEvents();
    assert.ok(eventsAfterA.length >= 2, 'Expected CHAT_TURN_UPDATED events for created & finalized turns');
    assert.ok(eventsAfterA.every((e) => e.eventType === 'CHAT_TURN_UPDATED' && e.spaceId === spaceId));

    // User B reads the thread and sees User A's attributed prompt + Nebula's reply
    const viewByB = await store.getThreadMessages(member, thread.id);
    assert.equal(viewByB.messages.length, 2);
    assert.equal(viewByB.messages[0].authorName, 'Alice');
    assert.equal(viewByB.messages[0].content, 'Let us review the Q4 launch checklist.');
    assert.equal(viewByB.messages[1].content, 'Here is the Q4 launch checklist summary.');

    // User B follows up in the same thread
    const turnB = await store.appendTurn(member, thread.id, {
      content: 'Add a task for security sign-off.',
      activeSpaceId: spaceId,
      role: 'user',
      turnId: 'trn_b1',
    });
    assert.equal(turnB.message.authorName, 'Bob');
    await store.appendTurn(member, thread.id, {
      content: 'Added security sign-off to the Q4 launch checklist.',
      activeSpaceId: spaceId,
      role: 'assistant',
      turnId: 'trn_b1',
      status: 'completed',
    });

    const fullView = await store.getThreadMessages(owner, thread.id);
    assert.equal(fullView.messages.length, 4);
    assert.equal(fullView.messages[2].authorName, 'Bob');
    assert.equal(fullView.messages[3].content, 'Added security sign-off to the Q4 launch checklist.');

    // 2. Negative 1: Non-member User C gets 403 FORBIDDEN on getThreadMessages & appendTurn
    await assert.rejects(
      async () => store.getThreadMessages(outsider, thread.id),
      (err) => err instanceof V3StoreError && err.status === 403 && err.code === 'FORBIDDEN'
    );
    await assert.rejects(
      async () => store.appendTurn(outsider, thread.id, { content: 'Intruder prompt' }),
      (err) => err instanceof V3StoreError && err.status === 403 && err.code === 'FORBIDDEN'
    );

    // 3. Negative 2: Viewer User D can read space_session messages (200) but gets 403 FORBIDDEN on appendTurn
    const viewerThreads = await store.listThreads(viewer, { spaceId });
    assert.ok(viewerThreads.some((t) => t.id === thread.id));
    const viewerView = await store.getThreadMessages(viewer, thread.id);
    assert.equal(viewerView.messages.length, 4);

    await assert.rejects(
      async () => store.appendTurn(viewer, thread.id, { content: 'Viewer trying to prompt' }),
      (err) => err instanceof V3StoreError && err.status === 403 && err.code === 'FORBIDDEN'
    );
    await assert.rejects(
      async () => store.updateMessageBlocks(viewer, thread.id, replyA.message.id, { content: 'Tampered' }),
      (err) => err instanceof V3StoreError && err.status === 403 && err.code === 'FORBIDDEN'
    );

    // 4. Negative 3: User A's private "My salary is $180k" personal memory is NOT injected into space_session
    //    context when User B prompts Nebula (unless owner_share_enabled = true).
    await store.rememberEpisode(owner, {
      content: 'My salary is $180k',
      spaceId: null,
      kind: 'user_preference',
    });
    await store.rememberEpisode(owner, {
      content: 'Q4 launch target date is December 15',
      spaceId,
      kind: 'space_fact',
    });

    const ctxWithoutGrant = await store.buildSpaceSessionContext(member, { spaceId });
    assert.equal(ctxWithoutGrant.ownerShareEnabled, false);
    assert.ok(ctxWithoutGrant.spaceFacts.some((m) => m.content.includes('December 15')));
    assert.ok(!ctxWithoutGrant.systemPromptContext.includes('180k'));
    assert.ok(!ctxWithoutGrant.memories.some((m) => m.content.includes('180k')));

    const searchWithoutGrant = await store.searchMemory(member, 'salary', { spaceId, scope: 'space_session' });
    assert.equal(searchWithoutGrant.length, 0);

    // When owner_share_enabled = true in nebula_context_grants, owner preference becomes accessible
    await setOwnerShareGrant(true);
    const ctxWithGrant = await store.buildSpaceSessionContext(member, { spaceId });
    assert.equal(ctxWithGrant.ownerShareEnabled, true);
    assert.ok(ctxWithGrant.systemPromptContext.includes('180k'));
    assert.ok(ctxWithGrant.sharedOwnerPreferences.some((m) => m.content.includes('180k')));
  });
}

runMultiplayerSuite('In-Memory Store', async () => {
  const owner = { id: 'usr_alice', name: 'Alice' };
  const member = { id: 'usr_bob', name: 'Bob' };
  const outsider = { id: 'usr_charlie', name: 'Charlie' };
  const viewer = { id: 'usr_dana', name: 'Dana' };
  const spaceId = 'spc_mem_multi';

  // Wire event log + context grants onto internal store hooks if needed via a wrapper
  const emittedEvents = [];
  const contextGrants = new Map();
  // Create a memory nebula domain sharing the same underlying spaces/threads/episodes?
  // Note: createV3SpaceStore already creates the memory domain; let's test if store.buildSpaceSessionContext works directly
  // and test contextGrants via createMemoryNebulaDomain or ctx hooks.
  // Actually, let's check: createV3SpaceStore doesn't expose ctx.spaceEventLog, so let's also verify via a direct
  // store wrapper or by checking space_event_log on Postgres and fanout on Memory!
  const { createMemoryNebulaDomain } = await import('../modules/v3/store/nebula.js');
  const spacesMap = new Map();
  const threadsById = new Map();
  const memoryEpisodesById = new Map();
  const memoryEdgesById = new Map();
  const spaceObj = {
    id: spaceId,
    ownerUserId: owner.id,
    archivedAt: null,
    members: new Map([
      [owner.id, { userId: owner.id, name: owner.name, role: 'owner' }],
      [member.id, { userId: member.id, name: member.name, role: 'member' }],
      [viewer.id, { userId: viewer.id, name: viewer.name, role: 'viewer' }],
    ]),
  };
  spacesMap.set(spaceId, spaceObj);

  const memDomain = createMemoryNebulaDomain({
    spaces: spacesMap,
    threadsById,
    memoryEpisodesById,
    memoryEdgesById,
    contextGrants,
    spaceEventLog: emittedEvents,
    requireSpace: (sid) => {
      const s = spacesMap.get(sid);
      if (!s) throw new V3StoreError(404, 'SPACE_NOT_FOUND', 'Not found');
      return s;
    },
    requireMembership: (space, actor) => {
      const m = space.members.get(actor.id);
      if (!m) throw new V3StoreError(403, 'FORBIDDEN', 'Forbidden');
      return m;
    },
    getPublishedRevision: () => ({ document: { cards: [], entities: {} } }),
  });

  return {
    store: memDomain,
    owner,
    member,
    outsider,
    viewer,
    spaceId,
    setOwnerShareGrant: async (enabled) => {
      contextGrants.set(`${spaceId}:${member.id}`, {
        spaceId,
        recipientUserId: member.id,
        ownerUserId: owner.id,
        ownerShareEnabled: enabled,
        revokedAt: null,
      });
    },
    getEmittedEvents: () => emittedEvents,
  };
});

runMultiplayerSuite('Postgres Store (Mock-PG)', async () => {
  const pool = createMockPgPool();
  const owner = pool.registerUser({ id: 'usr_alice', name: 'Alice' });
  const member = pool.registerUser({ id: 'usr_bob', name: 'Bob' });
  const outsider = pool.registerUser({ id: 'usr_charlie', name: 'Charlie' });
  const viewer = pool.registerUser({ id: 'usr_dana', name: 'Dana' });

  const store = createV3PostgresStore({ pool });
  const spaceId = 'spc_pg_multi';
  await pool.query(
    `INSERT INTO public.spaces (id, tenant_id, owner_user_id, name, slug) VALUES ($1, $2, $3::uuid, $4, $5)`,
    [spaceId, 'ten_alice', owner.uuid, 'Launch HQ', 'launch-hq']
  );
  await pool.query(
    `INSERT INTO public.space_members (space_id, user_id, role) VALUES ($1, $2::uuid, $3)`,
    [spaceId, owner.uuid, 'owner']
  );
  await pool.query(
    `INSERT INTO public.space_members (space_id, user_id, role) VALUES ($1, $2::uuid, $3)`,
    [spaceId, member.uuid, 'member']
  );
  await pool.query(
    `INSERT INTO public.space_members (space_id, user_id, role) VALUES ($1, $2::uuid, $3)`,
    [spaceId, viewer.uuid, 'viewer']
  );

  return {
    store,
    owner,
    member,
    outsider,
    viewer,
    spaceId,
    setOwnerShareGrant: async (enabled) => {
      pool.contextGrants.set(`${spaceId}:${member.uuid}`, {
        space_id: spaceId,
        recipient_user_id: member.uuid,
        owner_user_id: owner.uuid,
        owner_share_enabled: enabled,
        revoked_at: null,
      });
    },
    getEmittedEvents: () =>
      pool.spaceEventLog.map((e) => ({
        eventSeq: e.event_seq,
        spaceId: e.space_id,
        eventType: e.event_type,
        payloadJson: e.payload_json,
      })),
  };
});

test('Live SSE /api/v3/spaces/:spaceId/stream delivers CHAT_TURN_UPDATED to connected Space member', async () => {
  const pool = createMockPgPool();
  const owner = pool.registerUser({ id: 'usr_alice', name: 'Alice' });
  const member = pool.registerUser({ id: 'usr_bob', name: 'Bob' });
  const store = createV3PostgresStore({ pool });
  const sseStore = createV3SpaceStore({ seedSamples: false });
  const createdSseSpace = await sseStore.createSpace(owner, { name: 'Live SSE Space' });
  const spaceId = createdSseSpace.spaceId;
  await sseStore.addMember(owner, spaceId, { userId: member.id, name: member.name, role: 'member' });

  await pool.query(
    `INSERT INTO public.spaces (id, tenant_id, owner_user_id, name, slug) VALUES ($1, $2, $3::uuid, $4, $5)`,
    [spaceId, 'ten_alice', owner.uuid, 'Live SSE Space', 'live-sse']
  );
  await pool.query(
    `INSERT INTO public.space_members (space_id, user_id, role) VALUES ($1, $2::uuid, $3)`,
    [spaceId, owner.uuid, 'owner']
  );
  await pool.query(
    `INSERT INTO public.space_members (space_id, user_id, role) VALUES ($1, $2::uuid, $3)`,
    [spaceId, member.uuid, 'member']
  );

  // Use getOrCreatePetriContext's fanout / petriStore by passing the shared sseStore
  const { getOrCreatePetriContext } = await import('../modules/petri-runtime/router-petri.js');
  const petriCtx = getOrCreatePetriContext({
    store: sseStore,
    pool: null,
  });

  // Bridge spaceEventLog + fanout into a PostgresNebulaDomain sharing petriCtx.fanout
  const { createPostgresNebulaDomain } = await import('../modules/v3/store/nebula.js');
  const pgNebula = createPostgresNebulaDomain({
    pool,
    ensureTenant: async (a) => `ten_${a.id}`,
    fanout: petriCtx.fanout,
  });

  // Override petriCtx.petriStore.listBlocks & listSpaceEventsAfter to read from pool.spaceEventLog
  petriCtx.petriStore.listBlocks = async () => [];
  petriCtx.petriStore.listSpaceEventsAfter = async (sid, afterSeq) =>
    pool.spaceEventLog
      .filter((e) => e.space_id === sid && e.event_seq > afterSeq)
      .map((e) => ({
        eventSeq: e.event_seq,
        spaceId: e.space_id,
        tenantId: e.tenant_id,
        actorUserId: e.actor_user_id,
        eventType: e.event_type,
        payloadJson: e.payload_json,
      }));

  const matchPath = (pathname, pattern) => {
    const pParts = pathname.split('/').filter(Boolean);
    const patParts = pattern.split('/').filter(Boolean);
    if (pParts.length !== patParts.length) return null;
    const out = {};
    for (let i = 0; i < patParts.length; i += 1) {
      if (patParts[i].startsWith(':')) out[patParts[i].slice(1)] = pParts[i];
      else if (patParts[i] !== pParts[i]) return null;
    }
    return out;
  };

  const req = new EventEmitter();
  req.headers = { 'x-space-mango-actor': member.id, accept: 'text/event-stream' };
  req.url = `/api/v3/spaces/${spaceId}/stream`;

  const res = new PassThrough();
  res.writeHead = () => res;
  res.flushHeaders = () => {};

  try {
    const thread = await pgNebula.createThread(owner, { scope: 'space_session', spaceId, title: 'Live SSE Chat' });

    const ssePromise = new Promise((resolve, reject) => {
      let buf = '';
      res.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        if (buf.includes('event: CHAT_TURN_UPDATED')) {
          req.emit('close');
          resolve(buf);
        }
      });
      setTimeout(() => reject(new Error(`Timed out waiting for CHAT_TURN_UPDATED SSE frame. Received:\n${buf}`)), 3000);
    });

    const url = new URL(`http://127.0.0.1/api/v3/spaces/${spaceId}/stream`);
    const handled = await handlePetriRoutes({
      req,
      res,
      method: 'GET',
      pathname: url.pathname,
      url,
      actor: member.id,
      store: sseStore,
      pool: null,
      matchPath,
      readJsonBody: async () => ({}),
      sendJson: (r, status, body) => {
        r.writeHead(status, { 'content-type': 'application/json' });
        r.end(JSON.stringify(body));
      },
    });
    assert.equal(handled, true);

    // Wait briefly for SSE snapshot before User A posts
    await new Promise((r) => setTimeout(r, 50));
    await pgNebula.appendTurn(owner, thread.id, {
      content: 'Hello Bob, live from Space session!',
      activeSpaceId: spaceId,
      role: 'user',
    });

    const sseOutput = await ssePromise;
    assert.ok(sseOutput.includes('event: CHAT_TURN_UPDATED'));
    assert.ok(sseOutput.includes('"authorName":"Alice"'));
    assert.ok(sseOutput.includes(`"threadId":"${thread.id}"`));
  } finally {
    req.emit('close');
    await petriCtx.fanout.close();
  }
});
