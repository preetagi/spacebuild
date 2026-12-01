import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { createAppBuildStore } from '../archive/sqlite/app-build-store.js';

const owner = { actor_id: 'actor-a', tenant_id: 'tenant-a' };
const id = (n) => 'build_' + String(n).padStart(32, '0');
function fixture(t) {
  const database = new Database(':memory:');
  t.after(() => database.close());
  database.exec('CREATE TABLE app_build_runs(id TEXT PRIMARY KEY,actor_id TEXT,tenant_id TEXT,prompt TEXT,state_json TEXT,status TEXT,error_text TEXT,created_at INTEGER,updated_at INTEGER,expires_at INTEGER)');
  return { database, store: createAppBuildStore(database) };
}
test('host draft discovery is scoped to actor and tenant, and excludes ready/expired drafts', (t) => {
  const { store, database } = fixture(t);
  store.create({ id: id(1), scope: owner, prompt: 'A', state: {} });
  store.create({ id: id(2), scope: { ...owner, actor_id: 'other' }, prompt: 'Private', state: {} });
  store.create({ id: id(3), scope: { ...owner, tenant_id: 'other' }, prompt: 'Private', state: {} });
  assert.equal(store.latest(owner).id, id(1));
  assert.equal(store.get(id(2), owner), null);
  store.checkpoint({ id: id(1), scope: owner, state: {}, status: 'ready' });
  assert.equal(store.latest(owner), null);
  store.create({ id: id(4), scope: owner, prompt: 'Expired', state: {} });
  database.prepare('UPDATE app_build_runs SET expires_at=0 WHERE id=?').run(id(4));
  assert.equal(store.latest(owner), null);
});
test('checkpoints retain complete contracts while rehydrating prompts separately from snapshots', (t) => {
  const { store, database } = fixture(t);
  const state = { input: { prompt: 'User request', memoryContext: [{ content: 'Private context' }], taskContext: { goal: 'Private' } }, suggestedPrompts: [{ label: 'Review this plan', prompt: 'Review the app plan.', description: 'Check the next app steps.' }], blueprint: { entities: [{ name: 'items' }], actionBindings: [{ event: 'items.create' }] }, screens: { home: { intent: "heading-'Home';1" } } };
  store.create({ id: id(5), scope: owner, prompt: 'User request', state });
  store.checkpoint({ id: id(5), scope: owner, state, status: 'paused' });
  const raw = JSON.parse(database.prepare('SELECT state_json FROM app_build_runs WHERE id=?').get(id(5)).state_json);
  assert.equal(raw.input.prompt, undefined);
  assert.deepEqual(raw.input.memoryContext, []);
  assert.equal(raw.input.taskContext, null);
  assert.equal(store.get(id(5), owner).state.input.prompt, 'User request');
  assert.deepEqual(store.get(id(5), owner).state.blueprint, state.blueprint);
  assert.equal(store.get(id(5), owner).state.suggestedPrompts[0].label, 'Review this plan');
  assert.equal(store.latest(owner).id, id(5));
});

test('clarification drafts remain resumable and answers replace the saved prompt within owner scope', (t) => {
  const { store } = fixture(t);
  store.create({ id: id(8), scope: owner, prompt: 'Make a renovation tracker.', state: { plan: ['Track costs'], clarifyingQuestions: ['Currency?'] } });
  store.checkpoint({ id: id(8), scope: owner, status: 'needs_input', state: { plan: ['Track costs'], clarifyingQuestions: ['Currency?'] } });
  assert.equal(store.latest(owner).status, 'needs_input');
  assert.equal(store.updatePrompt(id(8), { ...owner, actor_id: 'other' }, 'forged', {}), false);
  assert.equal(store.updatePrompt(id(8), owner, 'Make a renovation tracker. Clarification: GBP', { plan: [], clarifyingQuestions: [] }), true);
  assert.equal(store.get(id(8), owner).prompt, 'Make a renovation tracker. Clarification: GBP');
  assert.equal(store.get(id(8), owner).status, 'building');
});

test('Nebula build replies persist once, remain owner scoped, and survive later checkpoints', (t) => {
  const { store } = fixture(t);
  store.create({ id: id(9), scope: owner, prompt: 'Holiday planner', state: {} });
  assert.deepEqual(store.saveNebulaReply(id(9), owner, 'I will set up your holiday planner.'), { saved: true, reply: 'I will set up your holiday planner.' });
  assert.deepEqual(store.saveNebulaReply(id(9), owner, 'A later duplicate reply.'), { saved: false, reply: 'I will set up your holiday planner.' });
  assert.equal(store.saveNebulaReply(id(9), { ...owner, actor_id: 'other' }, 'Private'), null);
  store.checkpoint({ id: id(9), scope: owner, state: { status: 'paused' }, status: 'paused' });
  assert.equal(store.get(id(9), owner).state.nebulaReply, 'I will set up your holiday planner.');
  assert.throws(() => store.saveNebulaReply(id(9), owner, ''), { code: 'INVALID_NEBULA_REPLY' });
});

test('gallery pages metadata for the owner without prompts or graph payloads', (t) => {
  const { store, database } = fixture(t);
  for (let n = 10; n < 13; n++) {
    store.create({ id: id(n), scope: owner, prompt: 'Private prompt', state: { blueprint: { name: 'App ' + n, summary: 'A summary', screens: [{ id: 'home' }], appIcon: 'notes', theme: 'linen' }, businessRecords: ['not metadata'] } });
    database.prepare('UPDATE app_build_runs SET updated_at=? WHERE id=?').run(n, id(n));
  }
  store.create({ id: id(20), scope: { ...owner, actor_id: 'another' }, prompt: 'Private', state: { blueprint: { name: 'Other user' } } });
  const first = store.list(owner, { limit: 2 });
  assert.deepEqual(first.drafts.map((app) => app.id), [id(12), id(11)]);
  assert.equal(first.hasMore, true);
  assert.equal(first.nextOffset, 2);
  assert.equal(first.drafts[0].screenCount, 1);
  assert.equal(first.drafts[0].appIcon, 'notes');
  assert.equal(first.drafts[0].theme, 'linen');
  assert.equal(JSON.stringify(first).includes('Private prompt'), false);
  assert.equal(JSON.stringify(first).includes('businessRecords'), false);
  const second = store.list(owner, { limit: 2, offset: 2 });
  assert.deepEqual(second.drafts.map((app) => app.id), [id(10)]);
  assert.equal(second.hasMore, false);
  assert.throws(() => store.list(owner, { limit: 1000 }), /Invalid app gallery page/);
});
