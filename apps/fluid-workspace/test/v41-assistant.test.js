import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createV3SpaceStore } from '../modules/v3/store.js';
import { createNebulaToolset, runOfflineMultiTurnFallback } from '../modules/v3/nebula-tools.js';
import {
  buildSpaceOutline,
  buildSdkHistory,
  buildNebulaSystemPrompt,
  STATIC_NEBULA_SYSTEM_PREFIX,
} from '../modules/v3/nebula-orchestrator.js';
import { searchMySpaces } from '../modules/v3/search-service.js';
import { rememberFact, recallMemories, forgetMemory, sanitizeMemoryContent } from '../modules/v3/memory.js';
import { createActorScopedConnectorPool, connectorActorKey } from '../connectors/registry.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');

const OWNER = { id: 'usr_owner', name: 'Owner', issuer: 'https://auth.test', subject: 'sub_owner' };
const STAFF = { id: 'usr_staff', name: 'Staff', issuer: 'https://auth.test', subject: 'sub_staff' };

test('V41-18: createNebulaToolset registers all 14 tools backward-compatibly', () => {
  const store = createV3SpaceStore({ seedSamples: false });
  const tools = createNebulaToolset({ store, actor: OWNER });
  const names = Object.keys(tools);
  assert.equal(names.length, 14);
  assert.ok(names.includes('search_my_spaces'));
  assert.ok(names.includes('manage_memory'));
  assert.ok(names.includes('query_connector'));
  assert.ok(names.includes('create_space'));
  assert.ok(names.includes('propose_action'));
});

test('V41-18: search_my_spaces executes cross-Space briefing <150ms and strips unauthorized Cards/Entities', async () => {
  const store = createV3SpaceStore({ seedSamples: false });
  const dueSoon = new Date(Date.now() + 2 * 86_400_000).toISOString();

  // Space 1: Goa Move (owner + staff) with a public tasks entity and a private owner-only budget entity
  const sp1Created = store.createSpace(OWNER, {
    name: 'Goa Move',
    cards: [
      { id: 'crd_tasks', title: 'Move Tasks', entityId: 'ent_tasks', permissions: { owner: 'shape', editor: 'use', member: 'view' }, views: [{ id: 'v1', label: 'List', type: 'table', entityId: 'ent_tasks' }] },
      { id: 'crd_secret', title: 'Private Cash', entityId: 'ent_secret', permissions: { owner: 'shape', editor: 'none', member: 'none' }, views: [{ id: 'v2', label: 'List', type: 'table', entityId: 'ent_secret' }] },
    ],
    entities: {
      ent_tasks: { label: 'Tasks', fields: { title: { type: 'string' }, due_at: { type: 'date' } } },
      ent_secret: { label: 'Private Cash', permissions: { owner: 'shape', editor: 'none', member: 'none' }, fields: { amount: { type: 'number' }, secretNote: { type: 'string' }, due_at: { type: 'date' } } },
    },
    docs: {
      doc_goa: { title: 'Goa Notes', initialMarkdown: 'Call movers before Friday.' },
    },
  });
  const sp1Id = sp1Created.spaceId || sp1Created.id;
  store.addMember(OWNER, sp1Id, { userId: STAFF.id, name: STAFF.name, role: 'editor' });
  store.createRecord(OWNER, sp1Id, 'ent_tasks', { title: 'Book Goa movers', due_at: dueSoon });
  store.createRecord(OWNER, sp1Id, 'ent_secret', { amount: 500000, secretNote: 'OWNER_ONLY_SECRET_VAULT', due_at: dueSoon });

  // Space 2: Home Renovation (staff also member)
  const sp2Created = store.createSpace(OWNER, {
    name: 'Home Renovation',
    cards: [{ id: 'crd_reno', title: 'Reno', entityId: 'ent_reno', permissions: { owner: 'shape', editor: 'use', member: 'view' }, views: [{ id: 'v1', label: 'List', type: 'table', entityId: 'ent_reno' }] }],
    entities: {
      ent_reno: { label: 'Reno Items', fields: { item: { type: 'string' }, dueDate: { type: 'date' } } },
    },
  });
  const sp2Id = sp2Created.spaceId || sp2Created.id;
  store.addMember(OWNER, sp2Id, { userId: STAFF.id, name: STAFF.name, role: 'editor' });
  store.createRecord(OWNER, sp2Id, 'ent_reno', { item: 'Pick bathroom tiles', dueDate: dueSoon });

  // Staff briefing: sees Goa Move + Home Renovation, NEVER sees OWNER_ONLY_SECRET_VAULT
  const staffBriefing = await searchMySpaces(store, STAFF, { mode: 'briefing', horizonDays: 7 });
  assert.equal(staffBriefing.ok, true);
  assert.equal(staffBriefing.queryCount, 1);
  assert.ok(staffBriefing.elapsedMs < 150, `Expected <150ms, got ${staffBriefing.elapsedMs}ms`);
  assert.ok(staffBriefing.spacesSearched >= 2);
  assert.ok(staffBriefing.dueItems.some((i) => i.values.title === 'Book Goa movers'));
  assert.ok(staffBriefing.dueItems.some((i) => i.values.item === 'Pick bathroom tiles'));
  assert.equal(JSON.stringify(staffBriefing).includes('OWNER_ONLY_SECRET_VAULT'), false);

  // Owner briefing: sees everything including own private entity
  const ownerBriefing = await searchMySpaces(store, OWNER, { mode: 'briefing', horizonDays: 7 });
  assert.ok(ownerBriefing.dueItems.some((i) => i.values.secretNote === 'OWNER_ONLY_SECRET_VAULT'));
});

test('V41-18: search_my_spaces executes 1 bounded SQL query (LIMIT 50) on Postgres pool and strips ACLs', async () => {
  const queries = [];
  const fakePool = {
    async query(sql, params) {
      queries.push({ sql, params });
      return {
        rows: [
          {
            row_kind: 'record',
            row_id: 'rec_1',
            space_id: 'spc_1',
            entity_id: 'ent_pub',
            values_json: { title: 'Public Task' },
            due_at: new Date(Date.now() + 86_400_000).toISOString(),
            updated_at: new Date().toISOString(),
            space_name: 'Work',
            viewer_role: 'editor',
            document_json: {
              cards: [
                { id: 'c1', entityId: 'ent_pub' },
                { id: 'c2', entityId: 'ent_priv', permissions: { read: ['owner'] } },
              ],
              entities: {
                ent_pub: { label: 'Public' },
                ent_priv: { label: 'Private', permissions: { read: ['owner'] } },
              },
            },
          },
          {
            row_kind: 'record',
            row_id: 'rec_2',
            space_id: 'spc_1',
            entity_id: 'ent_priv',
            values_json: { title: 'Top Secret Salary' },
            due_at: new Date(Date.now() + 86_400_000).toISOString(),
            updated_at: new Date().toISOString(),
            space_name: 'Work',
            viewer_role: 'editor',
            document_json: {
              cards: [{ id: 'c2', entityId: 'ent_priv', permissions: { read: ['owner'] } }],
              entities: { ent_priv: { label: 'Private', permissions: { read: ['owner'] } } },
            },
          },
        ],
      };
    },
  };

  const res = await searchMySpaces({ pool: fakePool }, { id: 'usr_staff', uuid: '00000000-0000-4000-8000-000000000002' }, { mode: 'briefing' });
  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /LIMIT \$6/i);
  assert.equal(queries[0].params[5], 50);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].recordId, 'rec_1');
  assert.equal(JSON.stringify(res).includes('Top Secret Salary'), false);
});

test('V41-09 & V41-18: manage_memory passes 20-pair recall & supersession benchmark (>=80% top-3, 0 stale, hard forget, PII strip)', async () => {
  const raw = await fs.readFile(path.join(REPO_ROOT, 'evals/memory-recall.json'), 'utf8');
  const benchmark = JSON.parse(raw);
  assert.equal(benchmark.pairs.length, 20);

  let passed = 0;
  let staleHits = 0;

  for (const pair of benchmark.pairs) {
    const store = createV3SpaceStore({ seedSamples: false });
    for (const fact of pair.facts) {
      await rememberFact(store, OWNER, { content: fact });
    }
    if (pair.forgetQuery) {
      await forgetMemory(store, OWNER, { query: pair.forgetQuery });
    }
    const top3 = await recallMemories(store, OWNER, { query: pair.query, limit: 3 });
    const combined = top3.map((m) => m.content).join('\n').toLowerCase();

    for (const forbidden of pair.forbiddenIncludes || []) {
      if (combined.includes(forbidden.toLowerCase())) {
        staleHits++;
      }
    }

    if ((pair.expectedIncludes || []).length === 0) {
      if (top3.length === 0 || !pair.forbiddenIncludes.some((f) => combined.includes(f.toLowerCase()))) {
        passed++;
      }
    } else if (pair.expectedIncludes.every((inc) => combined.includes(inc.toLowerCase()))) {
      passed++;
    }
  }

  const rate = passed / benchmark.pairs.length;
  assert.ok(rate >= 0.8, `Expected >=80% top-3 recall, got ${(rate * 100).toFixed(1)}% (${passed}/20)`);
  assert.equal(staleHits, 0, `Expected 0 stale/forgotten facts, got ${staleHits}`);

  // PII / secret stripping check
  const sanitized = sanitizeMemoryContent('My key is sk-or-v1-abcdefghijklmnopqrstuvwxyz123456 and SSN 123-45-6789 but call Ramesh 98765-43210');
  assert.equal(sanitized.includes('sk-or-v1-'), false);
  assert.equal(sanitized.includes('123-45-6789'), false);
  assert.ok(sanitized.includes('[REDACTED]'));
  assert.ok(sanitized.includes('98765-43210'));
});

test('V41-18: query_connector enforces caller-only credentials, <= 4 KiB output cap, and refuses direct writes', async () => {
  const ownerKey = connectorActorKey(OWNER);
  const pool = createActorScopedConnectorPool({
    adapterIds: ['google'],
    adapterFactory: (_id, actorKey) => ({
      status() {
        return {
          configured: true,
          connected: actorKey === ownerKey,
          capabilities: ['calendar.read'],
        };
      },
      async read() {
        return Array.from({ length: 40 }, (_, i) => ({
          id: `evt_${i}`,
          title: `Meeting ${i} ${'x'.repeat(220)}`,
        }));
      },
    }),
  });

  const store = createV3SpaceStore({ seedSamples: false });
  const ownerTools = createNebulaToolset({ store, actor: OWNER, principal: OWNER, connectorPool: pool });
  const staffTools = createNebulaToolset({ store, actor: STAFF, principal: STAFF, connectorPool: pool });

  // Owner read: capped <= 4096 bytes
  const ownerRes = await ownerTools.query_connector.execute({ connectorId: 'google', operation: 'read', query: 'meetings' }, {});
  assert.equal(ownerRes.ok, true);
  assert.equal(ownerRes.connected, true);
  assert.ok(Buffer.byteLength(JSON.stringify(ownerRes), 'utf8') <= 4096);

  // Staff cannot borrow Owner's connected Google credentials
  const staffRes = await staffTools.query_connector.execute({ connectorId: 'google', operation: 'read', query: 'meetings' }, {});
  assert.equal(staffRes.connected, false);
  assert.equal(staffRes.items.length, 0);

  // Direct write refused without propose_action
  const writeRes = await ownerTools.query_connector.execute({ connectorId: 'google', operation: 'read', writeIntent: true }, {});
  assert.equal(writeRes.ok, false);
  assert.equal(writeRes.requiresConfirmation, true);
  assert.equal(writeRes.error, 'WRITE_REQUIRES_PROPOSE_ACTION');
});

test('V41-18: buildSpaceOutline stays ~150 tokens, >3-turn tool_result compaction works, and KV-cache prefix stays static', () => {
  const bigDoc = {
    cards: Array.from({ length: 15 }, (_, i) => ({ id: `crd_${i}`, title: `Card Number ${i} With Extra Details` })),
    entities: Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [
        `ent_${i}`,
        { label: `Entity ${i}`, fields: { f1: { type: 'string' }, f2: { type: 'number' }, f3: { type: 'date' } } },
      ])
    ),
    docs: { doc_1: { title: 'Main Notes', initialMarkdown: 'A'.repeat(5000) } },
  };
  const outline = buildSpaceOutline(bigDoc);
  assert.ok(outline.length > 20 && outline.length <= 600);

  const history = [
    { role: 'user', content: 'Turn 1' },
    { role: 'assistant', content: 'A1', blocks: [{ type: 'tool_result', toolName: 'search_my_spaces', summary: 'Found 5 items', result: 'VERY_LONG_VERBOSE_PAYLOAD_'.repeat(20) }] },
    { role: 'user', content: 'Turn 2' },
    { role: 'assistant', content: 'A2' },
    { role: 'user', content: 'Turn 3' },
    { role: 'assistant', content: 'A3' },
    { role: 'user', content: 'Turn 4' },
    { role: 'assistant', content: 'A4' },
    { role: 'user', content: 'Turn 5' },
    { role: 'assistant', content: 'A5', blocks: [{ type: 'tool_result', toolName: 'query_records', summary: 'Recent 2 items', result: 'RECENT_RESULT_BODY' }] },
  ];
  const sdkMsgs = buildSdkHistory(history, 'Turn 6');
  const joined = sdkMsgs.map((m) => m.content).join('\n');
  assert.equal(joined.includes('VERY_LONG_VERBOSE_PAYLOAD_'), false);
  assert.ok(joined.includes('[search_my_spaces: Found 5 items]'));
  assert.ok(joined.includes('RECENT_RESULT_BODY'));

  const p1 = buildNebulaSystemPrompt('CTX_A');
  const p2 = buildNebulaSystemPrompt('CTX_B');
  assert.ok(p1.startsWith(STATIC_NEBULA_SYSTEM_PREFIX));
  assert.ok(p2.startsWith(STATIC_NEBULA_SYSTEM_PREFIX));
});

test('V41-18: Answer-First policy produces 0 spurious create_space dispatches on pure questions', async () => {
  const store = createV3SpaceStore({ seedSamples: false });
  let dispatches = 0;
  const dispatchJob = async () => {
    dispatches++;
    return { id: 'job_spurious' };
  };

  const questions = [
    "What's on my plate this week across all my Spaces?",
    'How should I organize my Goa move?',
    "Where did I save the plumber's number?",
    'Can I track my daily water intake?',
  ];

  for (const q of questions) {
    const res = await runOfflineMultiTurnFallback({
      store,
      actor: OWNER,
      userText: q,
      dispatchJob,
    });
    assert.equal(res.dispatchedJobs.length, 0, `Unexpected dispatch for question: ${q}`);
  }
  assert.equal(dispatches, 0);
});

test('V41-18: Postgres 1-query path works with raw { id } (no .uuid), returns items + docExcerpts, and strips nested block ACLs', async () => {
  const queries = [];
  const fakePool = {
    async query(sql, params) {
      queries.push({ sql, params });
      return {
        rows: [
          {
            row_kind: 'record',
            row_id: 'rec_pub',
            space_id: 'spc_1',
            entity_id: 'ent_pub',
            card_id: null,
            values_json: { title: 'Public Task' },
            doc_title: null,
            markdown_cache: null,
            due_at: new Date(Date.now() + 86_400_000).toISOString(),
            updated_at: new Date().toISOString(),
            space_name: 'Work',
            viewer_role: 'editor',
            document_json: {
              cards: [
                { id: 'c1', permissions: { owner: 'shape', editor: 'use' }, views: [{ id: 'v1', blocks: [{ type: 'columns', children: [{ type: 'table', props: { entityId: 'ent_pub' } }] }] }] },
                { id: 'c2', permissions: { owner: 'shape' }, views: [{ id: 'v2', blocks: [{ type: 'columns', children: [{ type: 'table', props: { entityId: 'ent_secret' } }, { type: 'living-doc', props: { docId: 'doc_secret' } }] }] }] },
              ],
              entities: {
                ent_pub: { label: 'Public' },
                ent_secret: { label: 'Secret' },
              },
            },
          },
          {
            row_kind: 'record',
            row_id: 'rec_secret',
            space_id: 'spc_1',
            entity_id: 'ent_secret',
            card_id: null,
            values_json: { title: 'SECRET_NESTED_RECORD' },
            doc_title: null,
            markdown_cache: null,
            due_at: new Date(Date.now() + 86_400_000).toISOString(),
            updated_at: new Date().toISOString(),
            space_name: 'Work',
            viewer_role: 'editor',
            document_json: {
              cards: [
                { id: 'c2', permissions: { owner: 'shape' }, views: [{ id: 'v2', blocks: [{ type: 'columns', children: [{ type: 'table', props: { entityId: 'ent_secret' } }] }] }] },
              ],
              entities: { ent_secret: { label: 'Secret' } },
            },
          },
          {
            row_kind: 'doc',
            row_id: 'doc_pub',
            space_id: 'spc_1',
            entity_id: null,
            card_id: 'c1',
            values_json: null,
            doc_title: 'Team Notes',
            markdown_cache: 'Goa checklist ready',
            due_at: null,
            updated_at: new Date().toISOString(),
            space_name: 'Work',
            viewer_role: 'editor',
            document_json: {
              cards: [{ id: 'c1', permissions: { owner: 'shape', editor: 'use' }, views: [] }],
              docs: { doc_pub: { title: 'Team Notes' } },
            },
          },
          {
            row_kind: 'doc',
            row_id: 'doc_secret',
            space_id: 'spc_1',
            entity_id: null,
            card_id: 'c2',
            values_json: null,
            doc_title: 'Owner Vault',
            markdown_cache: 'SECRET_NESTED_DOC',
            due_at: null,
            updated_at: new Date().toISOString(),
            space_name: 'Work',
            viewer_role: 'editor',
            document_json: {
              cards: [{ id: 'c2', permissions: { owner: 'shape' }, views: [{ id: 'v2', blocks: [{ type: 'columns', children: [{ type: 'living-doc', props: { docId: 'doc_secret' } }] }] }] }],
              docs: { doc_secret: { title: 'Owner Vault' } },
            },
          },
        ],
      };
    },
  };

  const res = await searchMySpaces({ pool: fakePool }, { id: 'usr_staff' }, { mode: 'search', query: 'checklist' });
  assert.equal(queries.length, 1);
  assert.match(queries[0].params[0], /^[0-9a-f-]{36}$/);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].recordId, 'rec_pub');
  assert.equal(res.docExcerpts.length, 1);
  assert.equal(res.docExcerpts[0].docId, 'doc_pub');
  assert.equal(JSON.stringify(res).includes('SECRET_NESTED_RECORD'), false);
  assert.equal(JSON.stringify(res).includes('SECRET_NESTED_DOC'), false);
});

test('V41-09 & V41-18: forgetMemory hard-forgets linked memory_edges and migration recomputes due_at on UPDATE', async () => {
  const store = createV3SpaceStore({ seedSamples: false });
  const saved = await rememberFact(store, OWNER, {
    content: 'Temporary contractor Ravi phone is 99887-76655',
    subject: 'Ravi',
    relation: 'phone_is',
    object: '99887-76655',
  });
  assert.equal(saved.ok, true);
  assert.equal(store.listMemoryPrinciples(OWNER).edges.length, 1);

  const forgotten = await forgetMemory(store, OWNER, { memoryId: saved.episode.id });
  assert.equal(forgotten.ok, true);
  assert.equal(store.listMemoryPrinciples(OWNER).edges.length, 0);
  const after = await recallMemories(store, OWNER, { query: 'Ravi', limit: 3 });
  assert.equal(after.length, 0);

  const sql = await fs.readFile(path.join(REPO_ROOT, 'supabase/migrations/202612010004_v41_due_at_index.sql'), 'utf8');
  assert.match(sql, /TG_OP\s*=\s*'UPDATE'/);
  assert.match(sql, /NEW\.values_json\s+IS\s+DISTINCT\s+FROM\s+OLD\.values_json/);
  assert.match(sql, /space_records_space_due_at_idx/);
});
