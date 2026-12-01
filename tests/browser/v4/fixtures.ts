import {
  test as base,
  expect,
  type BrowserContext,
  type Page,
  type Route,
} from '../../../apps/fluid-workspace/node_modules/playwright/test.mjs';

export { expect };

export interface PageGuardOptions {
  allowConsoleErrors?: RegExp[];
  allowHttpErrorUrls?: RegExp[];
}

export interface PageGuardReport {
  consoleErrors: string[];
  pageErrors: string[];
  httpErrors: Array<{ url: string; status: number }>;
  assertClean: () => void;
}

/**
 * Attaches strict console.error, pageerror, and HTTP >= 400 response guards to a Page.
 * Any unexpected error fails the test immediately on assertClean() / teardown.
 */
export function attachStrictPageGuards(
  page: Page,
  options: PageGuardOptions = {},
): PageGuardReport {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const httpErrors: Array<{ url: string; status: number }> = [];

  const allowConsole = options.allowConsoleErrors ?? [];
  const allowHttp = options.allowHttpErrorUrls ?? [];

  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (allowConsole.some((re) => re.test(text))) return;
    consoleErrors.push(text);
  });

  page.on('pageerror', (err) => {
    const msg = err.message || String(err);
    if (/\/api\/v3\/jobs\/active due to access control checks/i.test(msg)) return;
    pageErrors.push(msg);
  });

  page.on('response', (res) => {
    const status = res.status();
    if (status >= 400) {
      const url = res.url();
      if (allowHttp.some((re) => re.test(url))) return;
      httpErrors.push({ url, status });
    }
  });

  return {
    consoleErrors,
    pageErrors,
    httpErrors,
    assertClean() {
      expect(pageErrors, `Uncaught pageerror(s): ${pageErrors.join(' | ')}`).toEqual([]);
      expect(consoleErrors, `Console error(s): ${consoleErrors.join(' | ')}`).toEqual([]);
      expect(
        httpErrors,
        `Unexpected HTTP >= 400 response(s): ${JSON.stringify(httpErrors)}`,
      ).toEqual([]);
    },
  };
}

export type MockSpaceRecord = {
  id: string;
  entityId: string;
  values: Record<string, unknown>;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type MockSpaceState = {
  space: {
    id: string;
    name: string;
    icon: string;
    themeKey: string;
    role: 'owner' | 'editor' | 'viewer';
    createdAt: string;
    updatedAt: string;
  };
  document: Record<string, unknown>;
  desk: {
    openCardIds: string[];
    minimizedCardIds: string[];
    focusedCardId: string | null;
    activeViewMap: Record<string, string>;
  };
  recordsByEntity: Record<string, MockSpaceRecord[]>;
  docsById: Record<string, { id: string; spaceId?: string; title: string; docJson: Record<string, unknown>; markdownCache?: string; recordVersion: number; updatedAt?: string }>;
  polls: Array<Record<string, unknown>>;
  members: Array<{
    userId: string;
    name: string;
    email: string;
    avatarInitials: string;
    role: 'owner' | 'editor' | 'viewer';
  }>;
  shareLinks: Array<{
    id: string;
    token: string;
    access: 'view' | 'edit';
    remixable: boolean;
    createdAt: string;
  }>;
  cardPermissions: Record<string, 'inherit' | 'edit' | 'view' | 'hidden'>;
};

export type MockTurnHandlerResult = {
  frames: Array<Record<string, unknown>>;
  assistantMessage?: {
    id: string;
    text: string;
    blocks: Array<Record<string, unknown>>;
    status: string;
  };
  delayMs?: number;
};

export type MockBackendOptions = {
  authProvider?: 'local' | 'supabase';
  supabaseUrl?: string;
  supabaseKey?: string;
  spaces?: MockSpaceState[];
  homePins?: Array<{
    id: string;
    spaceId: string;
    cardId: string;
    cardTitle?: string;
    spaceName?: string;
    sortOrder: number;
  }>;
  onTurn?: (input: {
    threadId: string;
    prompt: string;
    spaceId?: string;
    clientId?: string;
    backend: MockBackend;
  }) => Promise<MockTurnHandlerResult> | MockTurnHandlerResult;
  onDecide?: (input: {
    threadId: string;
    toolUseId: string;
    outcome: 'confirmed' | 'cancelled';
    choiceId?: string;
    backend: MockBackend;
  }) => Promise<Record<string, unknown>> | Record<string, unknown>;
  onWidgetAction?: (input: {
    spaceId: string;
    cardId: string;
    body: Record<string, unknown>;
  }) => Record<string, unknown>;
};

export type MockBackend = {
  spaces: Map<string, MockSpaceState>;
  jobs: Array<{
    id: string;
    spaceId: string | null;
    spaceName: string;
    status: 'running' | 'completed' | 'failed' | 'cancelled';
    label: string;
    pollCount?: number;
    onComplete?: () => void;
  }>;
  homePins: Array<{
    id: string;
    spaceId: string;
    cardId: string;
    cardTitle?: string;
    spaceName?: string;
    sortOrder: number;
  }>;
  threads: Array<{ id: string; title: string; spaceId?: string; createdAt: string; updatedAt: string }>;
  messagesByThread: Map<string, Array<Record<string, unknown>>>;
  turnRequests: Array<{ threadId: string; prompt: string; clientId?: string }>;
  stopRequests: Array<{ threadId: string }>;
  widgetActions: Array<{ spaceId: string; cardId: string; body: Record<string, unknown> }>;
  addSpace: (space: MockSpaceState) => void;
  buildSpaceDetailResponse: (s: MockSpaceState) => Record<string, unknown>;
  buildSpaceSummary: (s: MockSpaceState) => Record<string, unknown>;
};

function encodeSseFrames(frames: Array<Record<string, unknown>>): string {
  return frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('');
}

export function buildNebulaTurnFrames(opts: {
  threadId: string;
  turnId: string;
  messageId: string;
  blocks: Array<Record<string, unknown>>;
  reply?: string;
  dispatchedJobs?: Array<Record<string, unknown>>;
  status?: 'completed' | 'cancelled' | 'failed';
}): Array<Record<string, unknown>> {
  const { threadId, turnId, messageId, blocks, reply = '', dispatchedJobs = [], status = 'completed' } = opts;
  let seq = 1;
  const frames: Array<Record<string, unknown>> = [
    {
      type: 'turn_state',
      turnId,
      threadId,
      status: 'in_progress',
      streamGeneration: 1,
      seq: seq++,
    },
    {
      type: 'message_started',
      messageId,
      turnId,
      seq: seq++,
    },
  ];
  for (const block of blocks) {
    frames.push({
      type: 'message_block',
      messageId,
      block,
      seq: seq++,
    });
  }
  frames.push({
    type: 'message_finished',
    messageId,
    status,
    blocks,
    seq: seq++,
  });
  frames.push({
    type: 'turn_state',
    turnId,
    threadId,
    status,
    streamGeneration: 1,
    seq: seq++,
  });
  frames.push({
    type: 'done',
    result: {
      threadId,
      turnId,
      messageId,
      status,
      reply,
      blocks,
      dispatchedJobs,
    },
  });
  return frames;
}

export async function installMockBackend(
  context: BrowserContext,
  options: MockBackendOptions = {},
): Promise<MockBackend> {
  const spacesMap = new Map<string, MockSpaceState>();
  for (const s of options.spaces ?? []) {
    spacesMap.set(s.space.id, s);
  }

  let seq = 1;
  const nextId = (prefix: string) => `${prefix}_${seq++}`;
  const defaultThreadId = 'thread_v4_1';

  const backend: MockBackend = {
    spaces: spacesMap,
    jobs: [],
    homePins: [...(options.homePins ?? [])],
    threads: [
      {
        id: defaultThreadId,
        title: 'Nebula',
        createdAt: '2026-11-27T00:00:00.000Z',
        updatedAt: '2026-11-27T00:00:00.000Z',
      },
    ],
    messagesByThread: new Map([[defaultThreadId, []]]),
    turnRequests: [],
    stopRequests: [],
    widgetActions: [],
    addSpace(space: MockSpaceState) {
      spacesMap.set(space.space.id, space);
    },
    buildSpaceSummary(s: MockSpaceState) {
      return {
        id: s.space.id,
        name: s.space.name,
        icon: s.space.icon,
        themeKey: s.space.themeKey,
        role: s.space.role,
        cardCount: Array.isArray((s.document as { cards?: unknown[] }).cards)
          ? ((s.document as { cards: unknown[] }).cards.length)
          : 0,
        createdAt: s.space.createdAt,
        updatedAt: s.space.updatedAt,
      };
    },
    buildSpaceDetailResponse(s: MockSpaceState) {
      return {
        space: s.space,
        document: s.document,
        desk: s.desk,
        recordsByEntity: s.recordsByEntity,
        docsById: s.docsById,
        queries: {},
        reactionsByCard: {},
        revisions: [],
        tasks: [],
        members: s.members,
        shareLinks: s.shareLinks,
        cardPermissions: s.cardPermissions,
        hasDraft: false,
        role: s.space.role,
      };
    },
  };

  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });

  await context.route('**/assets/app-icons/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"></svg>',
    }),
  );

  await context.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method().toUpperCase();

    const readJson = (): Record<string, unknown> => {
      try {
        return JSON.parse(req.postData() || '{}') as Record<string, unknown>;
      } catch {
        return {};
      }
    };

    // Auth & Agent config
    if (path === '/api/auth/config') {
      if (options.authProvider === 'supabase') {
        return json(route, {
          provider: 'supabase',
          url: options.supabaseUrl || 'https://mock.supabase.local',
          publishableKey: options.supabaseKey || 'mock-anon-key',
        });
      }
      return json(route, { provider: 'local' });
    }
    if (path === '/api/agent/config') {
      return json(route, { providerConfigured: true });
    }
    if (path === '/api/v3/telemetry/events') {
      return json(route, { ok: true });
    }
    if (path === '/api/v3/connectors') {
      return json(route, { connectors: [] });
    }
    if (path === '/api/v3/memory/principles') {
      return json(route, { principles: [], edges: [] });
    }
    if (path === '/api/v3/inbox/notifications') {
      return json(route, { notifications: [], pendingTasks: [] });
    }

    // Active jobs polling
    if (path === '/api/v3/jobs/active' && method === 'GET') {
      for (const job of backend.jobs) {
        if (job.status === 'running') {
          job.pollCount = (job.pollCount ?? 0) + 1;
          if (job.pollCount >= 1) {
            job.status = 'completed';
            job.onComplete?.();
          }
        }
      }
      return json(route, {
        jobs: backend.jobs.map((j) => ({
          id: j.id,
          spaceId: j.spaceId,
          spaceName: j.spaceName,
          status: j.status,
          label: j.label,
        })),
      });
    }

    // Home Pins
    if (path === '/api/v3/home/pins' && method === 'GET') {
      return json(route, { pins: backend.homePins });
    }
    if (path === '/api/v3/home/pins' && method === 'POST') {
      const body = readJson();
      const spaceId = String(body.spaceId || '');
      const cardId = String(body.cardId || '');
      const sp = backend.spaces.get(spaceId);
      const cards = ((sp?.document as { cards?: Array<{ id: string; title: string }> })?.cards) || [];
      const card = cards.find((c) => c.id === cardId);
      const existing = backend.homePins.find((p) => p.spaceId === spaceId && p.cardId === cardId);
      const pin = existing ?? {
        id: nextId('pin'),
        spaceId,
        cardId,
        cardTitle: card?.title || cardId,
        spaceName: sp?.space.name || spaceId,
        sortOrder: backend.homePins.length,
      };
      if (!existing) backend.homePins.push(pin);
      return json(route, { pin, pins: backend.homePins });
    }
    if (path === '/api/v3/home/pins/order' && method === 'PATCH') {
      const body = readJson();
      const ordered = Array.isArray(body.orderedPinIds) ? (body.orderedPinIds as string[]) : [];
      const byId = new Map(backend.homePins.map((p) => [p.id, p]));
      const next: typeof backend.homePins = [];
      ordered.forEach((id, idx) => {
        const p = byId.get(id);
        if (p) next.push({ ...p, sortOrder: idx });
      });
      for (const p of backend.homePins) {
        if (!ordered.includes(p.id)) next.push({ ...p, sortOrder: next.length });
      }
      backend.homePins = next;
      return json(route, { pins: backend.homePins });
    }
    const deletePinMatch = /^\/api\/v3\/home\/pins\/([^/]+)$/.exec(path);
    if (deletePinMatch && method === 'DELETE') {
      const pinId = decodeURIComponent(deletePinMatch[1]);
      backend.homePins = backend.homePins.filter((p) => p.id !== pinId);
      return json(route, { deletedId: pinId, pins: backend.homePins });
    }

    // Spaces list & create
    if (path === '/api/v3/spaces' && method === 'GET') {
      const spaces = Array.from(backend.spaces.values()).map((s) => backend.buildSpaceSummary(s));
      return json(route, { spaces });
    }
    if (path === '/api/v3/spaces' && method === 'POST') {
      const body = readJson();
      const prompt = String(body.prompt || 'New Space');
      const spaceId = nextId('space');
      const cardId = 'card_items';
      const entityId = 'items';
      const created: MockSpaceState = {
        space: {
          id: spaceId,
          name: prompt.slice(0, 48),
          icon: 'mango',
          themeKey: 'warm-mango',
          role: 'owner',
          createdAt: '2026-11-27T00:00:00.000Z',
          updatedAt: '2026-11-27T00:00:00.000Z',
        },
        document: {
          version: 3,
          id: spaceId,
          name: prompt.slice(0, 48),
          entities: {
            [entityId]: {
              id: entityId,
              label: 'Items',
              singularLabel: 'Item',
              fields: {
                title: { id: 'title', label: 'Title', type: 'text', required: true },
                status: { id: 'status', label: 'Status', type: 'select', options: ['Planned', 'Done'] },
              },
            },
          },
          cards: [
            {
              id: cardId,
              title: 'Tracker',
              subtitle: 'Organize and add items',
              icon: 'check-square',
              openByDefault: true,
              permissions: { owner: 'shape', editor: 'shape', member: 'use', guest: 'view' },
              views: [
                {
                  id: 'view_main',
                  title: 'Main',
                  kind: 'blocks',
                  blocks: [
                    {
                      id: 'blk_table_1',
                      type: 'table',
                      props: { entityId, title: 'Items', fieldIds: ['title', 'status'] },
                    },
                  ],
                },
              ],
            },
          ],
          docs: {},
          queries: {},
          aiTasks: {},
        },
        desk: {
          openCardIds: [cardId],
          minimizedCardIds: [],
          focusedCardId: cardId,
          activeViewMap: {},
        },
        recordsByEntity: { [entityId]: [] },
        docsById: {},
        polls: [],
        members: [
          {
            userId: 'user_owner',
            name: 'Owner',
            email: 'owner@spacemango.local',
            avatarInitials: 'OW',
            role: 'owner',
          },
        ],
        shareLinks: [],
        cardPermissions: {},
      };
      backend.addSpace(created);
      return json(route, backend.buildSpaceDetailResponse(created));
    }

    // Space detail & mutations
    const spaceMatch = /^\/api\/v3\/spaces\/([^/]+)$/.exec(path);
    if (spaceMatch && method === 'GET') {
      const spaceId = decodeURIComponent(spaceMatch[1]);
      const sp = backend.spaces.get(spaceId);
      if (!sp) return json(route, { error: 'NOT_FOUND' }, 404);
      return json(route, backend.buildSpaceDetailResponse(sp));
    }

    const deskMatch = /^\/api\/v3\/spaces\/([^/]+)\/desk$/.exec(path);
    if (deskMatch && method === 'PATCH') {
      const spaceId = decodeURIComponent(deskMatch[1]);
      const sp = backend.spaces.get(spaceId);
      if (!sp) return json(route, { error: 'NOT_FOUND' }, 404);
      const body = readJson();
      sp.desk = { ...sp.desk, ...body } as MockSpaceState['desk'];
      return json(route, { desk: sp.desk });
    }

    // Records CRUD
    const recordsCreateMatch = /^\/api\/v3\/spaces\/([^/]+)\/entities\/([^/]+)\/records$/.exec(path);
    if (recordsCreateMatch && method === 'POST') {
      const spaceId = decodeURIComponent(recordsCreateMatch[1]);
      const entityId = decodeURIComponent(recordsCreateMatch[2]);
      const sp = backend.spaces.get(spaceId);
      if (!sp) return json(route, { error: 'NOT_FOUND' }, 404);
      const body = readJson();
      const values = (body.values as Record<string, unknown>) || {};
      const record: MockSpaceRecord = {
        id: nextId('rec'),
        entityId,
        values,
        version: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      sp.recordsByEntity[entityId] = [...(sp.recordsByEntity[entityId] || []), record];
      return json(route, { status: 'saved', record });
    }

    const recordUpdateMatch =
      /^\/api\/v3\/spaces\/([^/]+)(?:\/entities\/([^/]+))?\/records\/([^/]+)$/.exec(path);
    if (recordUpdateMatch && (method === 'PATCH' || method === 'PUT')) {
      const spaceId = decodeURIComponent(recordUpdateMatch[1]);
      const entityHint = recordUpdateMatch[2] ? decodeURIComponent(recordUpdateMatch[2]) : null;
      const recordId = decodeURIComponent(recordUpdateMatch[3]);
      const sp = backend.spaces.get(spaceId);
      if (!sp) return json(route, { error: 'NOT_FOUND' }, 404);
      const body = readJson();
      const values = (body.values as Record<string, unknown>) || {};
      const entries = entityHint
        ? ([[entityHint, sp.recordsByEntity[entityHint] ?? []]] as const)
        : Object.entries(sp.recordsByEntity);
      for (const [eid, list] of entries) {
        const idx = list.findIndex((r) => r.id === recordId);
        if (idx >= 0) {
          const updated: MockSpaceRecord = {
            ...list[idx],
            values: { ...list[idx].values, ...values },
            version: list[idx].version + 1,
            updatedAt: new Date().toISOString(),
          };
          sp.recordsByEntity[eid][idx] = updated;
          return json(route, { status: 'saved', record: updated });
        }
      }
      return json(route, { error: 'RECORD_NOT_FOUND' }, 404);
    }

    if (recordUpdateMatch && method === 'DELETE') {
      const spaceId = decodeURIComponent(recordUpdateMatch[1]);
      const entityHint = recordUpdateMatch[2] ? decodeURIComponent(recordUpdateMatch[2]) : null;
      const recordId = decodeURIComponent(recordUpdateMatch[3]);
      const sp = backend.spaces.get(spaceId);
      if (!sp) return json(route, { error: 'NOT_FOUND' }, 404);
      const eids = entityHint ? [entityHint] : Object.keys(sp.recordsByEntity);
      for (const eid of eids) {
        if (sp.recordsByEntity[eid]) {
          sp.recordsByEntity[eid] = sp.recordsByEntity[eid].filter((r) => r.id !== recordId);
        }
      }
      return json(route, { deletedId: recordId });
    }

    // Living Docs
    const docMatch = /^\/api\/v3\/spaces\/([^/]+)\/docs\/([^/]+)$/.exec(path);
    if (docMatch && method === 'GET') {
      const spaceId = decodeURIComponent(docMatch[1]);
      const docId = decodeURIComponent(docMatch[2]);
      const sp = backend.spaces.get(spaceId);
      if (!sp) return json(route, { error: 'NOT_FOUND' }, 404);
      const existing = sp.docsById[docId] ?? {
        id: docId,
        spaceId,
        title: 'Notes',
        docJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Initial note' }] }] },
        markdownCache: 'Initial note',
        recordVersion: 1,
        updatedAt: '2026-11-27T00:00:00.000Z',
      };
      sp.docsById[docId] = existing;
      return json(route, { doc: existing });
    }
    if (docMatch && (method === 'PUT' || method === 'PATCH')) {
      const spaceId = decodeURIComponent(docMatch[1]);
      const docId = decodeURIComponent(docMatch[2]);
      const sp = backend.spaces.get(spaceId);
      if (!sp) return json(route, { error: 'NOT_FOUND' }, 404);
      const body = readJson();
      const prev = sp.docsById[docId];
      const saved = {
        id: docId,
        spaceId,
        title: String(body.title ?? prev?.title ?? 'Notes'),
        docJson: (body.docJson as Record<string, unknown>) ?? prev?.docJson ?? { type: 'doc', content: [] },
        markdownCache: String(body.markdownCache ?? prev?.markdownCache ?? ''),
        recordVersion: (prev?.recordVersion ?? 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      sp.docsById[docId] = saved;
      return json(route, { doc: saved });
    }

    // Polls
    const pollsMatch = /^\/api\/v3\/spaces\/([^/]+)\/polls$/.exec(path);
    if (pollsMatch && method === 'GET') {
      const sp = backend.spaces.get(decodeURIComponent(pollsMatch[1]));
      return json(route, { polls: sp?.polls ?? [] });
    }
    if (pollsMatch && method === 'POST') {
      const sp = backend.spaces.get(decodeURIComponent(pollsMatch[1]));
      if (!sp) return json(route, { error: 'NOT_FOUND' }, 404);
      const body = readJson();
      const opts = Array.isArray(body.options) ? (body.options as string[]) : ['Yes', 'No'];
      const poll = {
        id: nextId('poll'),
        spaceId: sp.space.id,
        cardId: body.cardId ?? null,
        question: String(body.question || 'Quick poll'),
        options: opts.map((label, i) => ({ id: `opt_${i + 1}`, label, count: 0 })),
        status: 'open',
        totalVotes: 0,
        viewerVotedOptionIds: [],
        canClose: true,
      };
      sp.polls.push(poll);
      return json(route, { poll });
    }
    const pollVoteMatch = /^\/api\/v3\/spaces\/([^/]+)\/polls\/([^/]+)\/vote$/.exec(path);
    if (pollVoteMatch && method === 'POST') {
      const sp = backend.spaces.get(decodeURIComponent(pollVoteMatch[1]));
      const pollId = decodeURIComponent(pollVoteMatch[2]);
      const poll = sp?.polls.find((p) => p.id === pollId) as
        | { options: Array<{ id: string; label: string; count: number }>; totalVotes: number; viewerVotedOptionIds: string[] }
        | undefined;
      if (!poll) return json(route, { error: 'NOT_FOUND' }, 404);
      const body = readJson();
      const optionIds = Array.isArray(body.optionIds) ? (body.optionIds as string[]) : [];
      for (const opt of poll.options) {
        if (optionIds.includes(opt.id)) opt.count += 1;
      }
      poll.totalVotes += optionIds.length;
      poll.viewerVotedOptionIds = optionIds;
      return json(route, { poll });
    }

    // Tier-B Widget Action
    const widgetActionMatch = /^\/api\/v3\/spaces\/([^/]+)\/cards\/([^/]+)\/widget-action$/.exec(path);
    if (widgetActionMatch && method === 'POST') {
      const spaceId = decodeURIComponent(widgetActionMatch[1]);
      const cardId = decodeURIComponent(widgetActionMatch[2]);
      const body = readJson();
      backend.widgetActions.push({ spaceId, cardId, body });
      if (options.onWidgetAction) {
        return json(route, options.onWidgetAction({ spaceId, cardId, body }));
      }
      return json(route, { status: 'executed', result: { ok: true } });
    }

    // Move / Copy Card
    const cardMoveMatch = /^\/api\/v3\/spaces\/([^/]+)\/cards\/([^/]+)\/(move|copy)$/.exec(path);
    if (cardMoveMatch && method === 'POST') {
      const sourceSpaceId = decodeURIComponent(cardMoveMatch[1]);
      const cardId = decodeURIComponent(cardMoveMatch[2]);
      const op = cardMoveMatch[3];
      const body = readJson();
      const targetSpaceId = String(body.targetSpaceId || '');
      const src = backend.spaces.get(sourceSpaceId);
      const dst = backend.spaces.get(targetSpaceId);
      if (!src || !dst) return json(route, { error: 'NOT_FOUND' }, 404);
      const srcDoc = src.document as { cards: Array<Record<string, unknown>> };
      const dstDoc = dst.document as { cards: Array<Record<string, unknown>> };
      const card = srcDoc.cards.find((c) => c.id === cardId);
      if (!card) return json(route, { error: 'CARD_NOT_FOUND' }, 404);
      const clonedCard = structuredClone(card);
      if (op === 'copy') {
        clonedCard.id = nextId('card');
      } else {
        srcDoc.cards = srcDoc.cards.filter((c) => c.id !== cardId);
        src.desk.openCardIds = src.desk.openCardIds.filter((id) => id !== cardId);
      }
      dstDoc.cards = [...dstDoc.cards, clonedCard];
      dst.desk.openCardIds = [...dst.desk.openCardIds, String(clonedCard.id)];
      return json(route, {
        sourceSpace: backend.buildSpaceDetailResponse(src),
        targetSpace: backend.buildSpaceDetailResponse(dst),
        movedCardId: clonedCard.id,
      });
    }

    // Share Links & Public Share & Remix
    const shareCreateMatch = /^\/api\/v3\/spaces\/([^/]+)\/(?:share|share-links)$/.exec(path);
    if (shareCreateMatch && method === 'POST') {
      const sp = backend.spaces.get(decodeURIComponent(shareCreateMatch[1]));
      if (!sp) return json(route, { error: 'NOT_FOUND' }, 404);
      const body = readJson();
      const link = {
        id: nextId('share'),
        token: nextId('tok'),
        access: (body.access === 'edit' ? 'edit' : 'view') as 'view' | 'edit',
        remixable: Boolean(body.remixable ?? true),
        createdAt: new Date().toISOString(),
      };
      sp.shareLinks.push(link);
      return json(route, { shareLink: link });
    }
    const shareResolveMatch = /^\/api\/v3\/share\/([^/]+)\/resolve$/.exec(path);
    if (shareResolveMatch && (method === 'POST' || method === 'GET')) {
      const token = decodeURIComponent(shareResolveMatch[1]);
      for (const sp of backend.spaces.values()) {
        const link = sp.shareLinks.find((l) => l.token === token);
        if (link) {
          return json(route, {
            space: backend.buildSpaceDetailResponse(sp),
            shareLink: link,
          });
        }
      }
      return json(route, { error: 'SHARE_NOT_FOUND' }, 404);
    }
    const shareRemixMatch = /^\/api\/v3\/share\/([^/]+)\/remix$/.exec(path);
    if (shareRemixMatch && method === 'POST') {
      const token = decodeURIComponent(shareRemixMatch[1]);
      for (const sp of backend.spaces.values()) {
        const link = sp.shareLinks.find((l) => l.token === token);
        if (link) {
          const remixedId = nextId('space_remix');
          const remixed: MockSpaceState = {
            ...structuredClone(sp),
            space: {
              ...sp.space,
              id: remixedId,
              name: `${sp.space.name} (Remix)`,
              role: 'owner',
            },
            shareLinks: [],
          };
          backend.addSpace(remixed);
          return json(route, backend.buildSpaceDetailResponse(remixed));
        }
      }
      return json(route, { error: 'SHARE_NOT_FOUND' }, 404);
    }

    // Nebula Threads & Streaming Turns
    if (path === '/api/v3/nebula/threads' && method === 'GET') {
      return json(route, { threads: backend.threads });
    }
    if (path === '/api/v3/nebula/threads' && method === 'POST') {
      const body = readJson();
      const thread = {
        id: nextId('thread'),
        title: String(body.title || 'Nebula'),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      backend.threads.push(thread);
      backend.messagesByThread.set(thread.id, []);
      return json(route, { thread });
    }
    const threadMsgsMatch = /^\/api\/v3\/nebula\/threads\/([^/]+)\/messages$/.exec(path);
    if (threadMsgsMatch && method === 'GET') {
      const threadId = decodeURIComponent(threadMsgsMatch[1]);
      return json(route, { messages: backend.messagesByThread.get(threadId) ?? [] });
    }
    const threadStopMatch = /^\/api\/v3\/nebula\/turns\/([^/]+)\/stop$/.exec(path);
    if (threadStopMatch && method === 'POST') {
      const turnId = decodeURIComponent(threadStopMatch[1]);
      const body = readJson();
      const threadId = String(body.threadId || defaultThreadId);
      backend.stopRequests.push({ threadId });
      return json(route, { turnId, threadId, status: 'cancelled' });
    }
    if (path === '/api/v3/nebula/decisions' && method === 'POST') {
      const body = readJson();
      const threadId = String(body.threadId || defaultThreadId);
      const outcome = (body.outcome === 'cancelled' ? 'cancelled' : 'confirmed') as
        | 'confirmed'
        | 'cancelled';
      const toolUseId = String(body.toolUseId || '');
      const choiceId = typeof body.choiceId === 'string' ? body.choiceId : undefined;
      if (options.onDecide) {
        const res = await options.onDecide({ threadId, toolUseId, outcome, choiceId, backend });
        return json(route, res);
      }
      return json(route, {
        ok: true,
        outcome,
        message: {
          id: nextId('msg_dec'),
          threadId,
          role: 'assistant',
          text: outcome === 'confirmed' ? 'Confirmed.' : 'Cancelled.',
          blocks: [],
          status: 'complete',
        },
      });
    }
    if (path === '/api/v3/nebula/turn' && method === 'POST') {
      const body = readJson();
      const threadId = String(body.threadId || defaultThreadId);
      const prompt = String(body.message ?? body.prompt ?? '');
      const clientId = typeof body.clientId === 'string' ? body.clientId : undefined;
      const spaceId = typeof body.activeSpaceId === 'string' ? body.activeSpaceId : undefined;
      backend.turnRequests.push({ threadId, prompt, clientId });

      const userMsg = {
        id: nextId('msg_u'),
        threadId,
        role: 'user',
        text: prompt,
        blocks: [{ id: nextId('blk'), type: 'text', text: prompt }],
        status: 'complete',
        createdAt: new Date().toISOString(),
      };
      const existingMsgs = backend.messagesByThread.get(threadId) ?? [];
      if (!clientId || !existingMsgs.some((m) => m.clientId === clientId)) {
        existingMsgs.push({ ...userMsg, ...(clientId ? { clientId } : {}) });
      }

      const defaultMsgId = nextId('msg_a');
      const defaultBlocks = [{ id: nextId('blk'), type: 'text', text: `Handled: ${prompt}` }];
      const result: MockTurnHandlerResult = options.onTurn
        ? await options.onTurn({ threadId, prompt, spaceId, clientId, backend })
        : {
            frames: buildNebulaTurnFrames({
              threadId,
              turnId: nextId('turn'),
              messageId: defaultMsgId,
              blocks: defaultBlocks,
            }),
            assistantMessage: {
              id: defaultMsgId,
              text: `Handled: ${prompt}`,
              blocks: defaultBlocks,
              status: 'complete',
            },
          };

      if (result.delayMs && result.delayMs > 0) {
        await new Promise((r) => setTimeout(r, result.delayMs));
      }

      if (result.assistantMessage) {
        existingMsgs.push({
          ...result.assistantMessage,
          threadId,
          role: 'assistant',
          createdAt: new Date().toISOString(),
        });
      }
      backend.messagesByThread.set(threadId, existingMsgs);

      return route.fulfill({
        status: 200,
        headers: {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
        },
        body: encodeSseFrames(result.frames),
      });
    }

    // Fallback 200 for any unhandled /api/v3/ GET/POST so nothing surprises tests
    return json(route, { ok: true });
  });

  return backend;
}

export const test = base.extend<{
  v4Guard: PageGuardReport;
}>({
  v4Guard: async ({ page }, use) => {
    const report = attachStrictPageGuards(page);
    await use(report);
    report.assertClean();
  },
});
