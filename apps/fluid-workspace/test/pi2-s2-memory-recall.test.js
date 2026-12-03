import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createMemoryEpisodesDomain,
  createPostgresEpisodesDomain,
} from '../modules/v3/store/nebula-memory.js';
import { recallMemories, rememberFact } from '../modules/v3/memory.js';
import { revokeSpaceMemoryAcrossStores } from '../modules/nebula-core/contextual-memory.js';

const USER_A = { id: 'usr_alpha', name: 'Alice' };
const USER_B = { id: 'usr_beta', name: 'Bob' };

/**
 * Lightweight mock of pg Pool for `createPostgresEpisodesDomain` that enforces
 * user_id isolation, valid_to IS NULL filtering, LIMIT clauses (including 50-row cap
 * on listMemoryPrinciples), websearch_to_tsquery / ILIKE token fallback, memory_edges
 * matching, space_id boost, and DELETE by space_id.
 */
function createMockPgCtx() {
  const episodes = [];
  const edges = [];
  let seq = 0;

  const pool = {
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (normalized.startsWith('UPDATE public.memory_episodes SET valid_to = now(), superseded_by_id = $2')) {
        const [targetId, newId, userId] = params;
        const now = new Date(++seq * 1000 + Date.now()).toISOString();
        let rowCount = 0;
        for (const ep of episodes) {
          if (ep.id === targetId && ep.user_id === userId && ep.valid_to === null) {
            ep.valid_to = now;
            ep.superseded_by_id = newId;
            rowCount += 1;
          }
        }
        return { rows: [], rowCount };
      }

      if (normalized.startsWith('INSERT INTO public.memory_episodes')) {
        const [id, tenantId, spaceId, userId, kind, content] = params;
        const ts = new Date(Date.now() + ++seq * 1000).toISOString();
        episodes.push({
          id,
          tenant_id: tenantId,
          space_id: spaceId,
          user_id: userId,
          kind,
          content,
          valid_from: ts,
          valid_to: null,
          superseded_by_id: null,
          created_at: ts,
        });
        return { rows: [], rowCount: 1 };
      }

      if (normalized.startsWith('INSERT INTO public.memory_edges')) {
        const [id, tenantId, userId, subject, relation, object, episodeId] = params;
        const ts = new Date(Date.now() + ++seq * 1000).toISOString();
        edges.push({
          id,
          tenant_id: tenantId,
          user_id: userId,
          subject,
          relation,
          object,
          episode_id: episodeId,
          valid_from: ts,
          valid_to: null,
          created_at: ts,
        });
        return { rows: [], rowCount: 1 };
      }

      if (normalized.includes('FROM public.memory_episodes e') && normalized.includes('websearch_to_tsquery')) {
        const [userId, q, includeSuperseded, spaceId, limit, boostSpaceId, likePatterns] = params;
        const qLower = String(q || '').toLowerCase();
        const tokens = (Array.isArray(likePatterns) ? likePatterns : [])
          .map((p) => String(p).replace(/^%|%$/g, '').toLowerCase())
          .filter(Boolean);

        const matched = [];
        for (const e of episodes) {
          if (e.user_id !== userId) continue;
          if (!includeSuperseded && e.valid_to !== null) continue;
          if (spaceId !== null && e.space_id !== spaceId) continue;

          const contentLower = e.content.toLowerCase();
          let rank = 0;

          if (qLower !== '') {
            // Simulate search_tsv @@ websearch_to_tsquery (all non-stop tokens present)
            const qWords = qLower.split(/\s+/).filter(Boolean);
            const tsvMatch = qWords.length > 0 && qWords.every((w) => contentLower.includes(w));
            if (tsvMatch) rank += 0.5;
            if (contentLower.includes(qLower)) rank += 1.5;
            if (tokens.some((t) => contentLower.includes(t))) rank += 0.5;

            const edgeHit = edges.some((me) => {
              if (me.episode_id !== e.id || me.user_id !== userId) return false;
              if (!includeSuperseded && me.valid_to !== null) return false;
              const edgeStr = `${me.subject} ${me.relation} ${me.object}`.toLowerCase();
              return edgeStr.includes(qLower) || tokens.some((t) => edgeStr.includes(t));
            });
            if (edgeHit) rank += 0.75;

            if (rank <= 0) continue;
          }

          if (boostSpaceId && e.space_id === boostSpaceId) {
            rank += 0.25;
          }

          matched.push({ ...e, rank });
        }

        matched.sort((a, b) => {
          if (b.rank !== a.rank) return b.rank - a.rank;
          return b.created_at.localeCompare(a.created_at);
        });

        return { rows: matched.slice(0, limit) };
      }

      if (normalized.startsWith('SELECT id, space_id, kind, content, valid_from, created_at FROM public.memory_episodes')) {
        const [userId, spaceId, limit] = params;
        const rows = episodes
          .filter((e) => e.user_id === userId && e.valid_to === null && (spaceId === null || e.space_id === spaceId))
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, limit);
        return { rows };
      }

      if (normalized.includes('FROM public.memory_edges me')) {
        const [userId, spaceId, limit] = params;
        const epById = new Map(episodes.map((e) => [e.id, e]));
        const rows = edges
          .filter((me) => {
            if (me.user_id !== userId || me.valid_to !== null) return false;
            if (spaceId !== null) {
              const ep = epById.get(me.episode_id);
              return ep && ep.space_id === spaceId;
            }
            return true;
          })
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, limit);
        return { rows };
      }

      if (normalized.startsWith('DELETE FROM public.memory_edges WHERE user_id = $1::uuid AND episode_id IN')) {
        const [userId, spaceId] = params;
        const epIds = new Set(episodes.filter((e) => e.user_id === userId && e.space_id === spaceId).map((e) => e.id));
        let rowCount = 0;
        for (let i = edges.length - 1; i >= 0; i -= 1) {
          if (edges[i].user_id === userId && epIds.has(edges[i].episode_id)) {
            edges.splice(i, 1);
            rowCount += 1;
          }
        }
        return { rows: [], rowCount };
      }

      if (normalized.startsWith('DELETE FROM public.memory_episodes WHERE user_id = $1::uuid AND space_id = $2')) {
        const [userId, spaceId] = params;
        let rowCount = 0;
        for (let i = episodes.length - 1; i >= 0; i -= 1) {
          if (episodes[i].user_id === userId && episodes[i].space_id === spaceId) {
            episodes.splice(i, 1);
            rowCount += 1;
          }
        }
        return { rows: [], rowCount };
      }

      throw new Error(`Unhandled mock SQL: ${normalized}`);
    },
  };

  return {
    pool,
    ensureTenant: async () => 'tnt_test',
    episodes,
    edges,
  };
}

function createMockNebulaStore() {
  return {
    async revokeSpaceAccessAndCleanDerivatives({ spaceId, recipientUserId, revokedBy }) {
      return { revoked: true, spaceId, recipientUserId, revokedBy, invalidatedContextCount: 0, pausedRoutinesCount: 0 };
    },
  };
}

describe('PI2-S2-02: Scalable Bi-Temporal & Canonical Memory Recall', () => {
  for (const [label, createStore] of [
    ['Postgres episodes domain (mock pg pool)', () => createPostgresEpisodesDomain(createMockPgCtx())],
    ['In-memory episodes domain', () => createMemoryEpisodesDomain({ memoryEpisodesById: new Map(), memoryEdgesById: new Map() })],
  ]) {
    it(`Positive [${label}]: recalls oldest active fact #1 in top-3 after 119 newer unrelated facts`, async () => {
      const store = createStore();

      // Seed fact #1 (oldest active fact)
      await rememberFact(store, USER_A, { content: 'I am allergic to peanuts' });

      // Seed 119 newer unrelated facts
      for (let i = 2; i <= 120; i += 1) {
        await rememberFact(store, USER_A, {
          content: `Sprint milestone item ${i}: review architecture diagram ${i}`,
        });
      }

      const top3 = await recallMemories(store, USER_A, { query: 'peanuts', limit: 3 });
      assert.ok(top3.length >= 1 && top3.length <= 3);
      assert.ok(
        top3.some((ep) => ep.content.includes('allergic to peanuts')),
        `Expected fact #1 ("I am allergic to peanuts") in top-3, got: ${JSON.stringify(top3.map((m) => m.content))}`
      );

      // Multi-word token fallback query
      const tokenTop3 = await recallMemories(store, USER_A, { query: 'peanut allergy', limit: 3 });
      assert.ok(
        tokenTop3.some((ep) => ep.content.includes('allergic to peanuts')),
        'Expected ILIKE token fallback to recall peanut allergy fact'
      );
    });

    it(`Positive [${label}]: superseding Bangalore with Tokyo marks Bangalore valid_to and recalls only Tokyo`, async () => {
      const store = createStore();

      const bangalore = await rememberFact(store, USER_A, { content: 'I moved to Bangalore' });
      assert.equal(bangalore.ok, true);

      // Seed 60 unrelated facts in between to ensure supersession works past 50 rows
      for (let i = 0; i < 60; i += 1) {
        await rememberFact(store, USER_A, { content: `Daily standup note ${i}: backend latency looks nominal` });
      }

      const tokyo = await rememberFact(store, USER_A, { content: 'Actually I moved to Tokyo' });
      assert.equal(tokyo.ok, true);
      assert.equal(tokyo.supersededId, bangalore.episode.id);

      const recalled = await recallMemories(store, USER_A, { query: 'moved to', limit: 5 });
      const contents = recalled.map((m) => m.content);
      assert.ok(contents.some((c) => c.includes('Tokyo')), 'Expected Tokyo to be recalled');
      assert.equal(contents.some((c) => c.includes('Bangalore')), false, 'Superseded Bangalore must NOT be recalled');

      const activeBangalore = await store.searchMemory(USER_A, 'Bangalore', { includeSuperseded: false });
      assert.equal(activeBangalore.length, 0, 'valid_to IS NOT NULL must be excluded by default');

      const historicalBangalore = await store.searchMemory(USER_A, 'Bangalore', { includeSuperseded: true });
      assert.equal(historicalBangalore.length, 1);
      assert.ok(historicalBangalore[0].validTo || historicalBangalore[0].valid_to, 'Bangalore must have valid_to set');
    });

    it(`Negative 1 [${label}]: User B querying "peanuts" receives 0 episodes from User A`, async () => {
      const store = createStore();
      await rememberFact(store, USER_A, { content: 'I am allergic to peanuts' });

      const userBRecall = await recallMemories(store, USER_B, { query: 'peanuts', limit: 5 });
      assert.equal(userBRecall.length, 0);

      const userBSearch = await store.searchMemory(USER_B, 'peanuts', { includeSuperseded: true });
      assert.equal(userBSearch.length, 0);
    });

    it(`Negative 2 [${label}]: revoking Space spc_1 purges 100% of spc_1 space_fact rows (>50) while keeping global user_preference intact`, async () => {
      const store = createStore();
      const nebulaStore = createMockNebulaStore();

      // Global user_preference facts (spaceId: null)
      await rememberFact(store, USER_A, { content: 'I prefer dark mode', kind: 'preference', spaceId: null });
      await rememberFact(store, USER_A, { content: 'I am allergic to peanuts', kind: 'preference', spaceId: null });

      // 75 space_fact rows in spc_1 (past the old 50-row slice!)
      for (let i = 1; i <= 75; i += 1) {
        await store.rememberEpisode(USER_A, {
          content: `Space spc_1 secret fact #${i}: Q4 budget item ${i}`,
          spaceId: 'spc_1',
          kind: 'space_fact',
        });
      }

      // 3 space_fact rows in spc_2
      for (let i = 1; i <= 3; i += 1) {
        await store.rememberEpisode(USER_A, {
          content: `Space spc_2 fact #${i}: roadmap item ${i}`,
          spaceId: 'spc_2',
          kind: 'space_fact',
        });
      }

      const revokeRes = await revokeSpaceMemoryAcrossStores({
        spaceStore: store,
        nebulaStore,
        spaceId: 'spc_1',
        recipientUserId: USER_A,
        revokedBy: 'owner',
      });

      assert.equal(revokeRes.revoked, true);
      assert.equal(revokeRes.purgedEpisodesCount, 75);

      const remainingSpc1 = await store.searchMemory(USER_A, '', {
        spaceId: 'spc_1',
        limit: 200,
        includeSuperseded: true,
      });
      assert.equal(remainingSpc1.length, 0, '100% of spc_1 rows must be purged');

      const globalRecall = await recallMemories(store, USER_A, { query: 'peanuts', limit: 3 });
      assert.equal(globalRecall.length, 1);
      assert.ok(globalRecall[0].content.includes('peanuts'));

      const spc2Rows = await store.searchMemory(USER_A, '', { spaceId: 'spc_2', limit: 20 });
      assert.equal(spc2Rows.length, 3, 'Other spaces must remain intact');
    });
  }
});
