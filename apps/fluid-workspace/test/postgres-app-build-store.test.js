import test from 'node:test';
import assert from 'node:assert/strict';
import { createPostgresAppBuildStore } from '../resources/postgres-app-build-store.js';
import { workspaceOwnerId } from '../resources/workspace-owner.js';

const id = `build_${'a'.repeat(32)}`;
const principal = { issuer: 'https://tenant.supabase.co/auth/v1', subject: '00000000-0000-4000-8000-000000000001' };
const scope = { owner_id: workspaceOwnerId(principal), actor_id: 'usr_actor', tenant_id: 'ten_tenant' };

function fakePool(respond = () => ({ rows: [], rowCount: 1 })) {
  const calls = [];
  return { calls, async query(text, values) { calls.push({ text, values }); return respond(text, values); } };
}

test('Postgres build store scopes create, read, list, checkpoint and delete by verified owner and actor scope', async () => {
  const storedState = { input: { memoryContext: [], taskContext: null }, suggestedPrompts: [{ label: 'Review loans', prompt: 'Review current loans.', description: 'Check which items need attention.' }], blueprint: { name: 'Books', appIcon: 'reading', theme: 'linen' } };
  const pool = fakePool((text) => {
    if (text.startsWith('select id,prompt,state_json')) return { rows: [{ id, prompt: 'Books app', state_json: JSON.stringify(storedState), status: 'building', error_text: null, created_at: '10', updated_at: '20', expires_at: String(Date.now() + 1000) }], rowCount: 1 };
    if (text.startsWith('select id,status,updated_at,expires_at')) return { rows: [{ id, status: 'paused', updated_at: '20', expires_at: '30', name: 'Books', summary: 'Loan tracking', screen_count: 2, app_icon: 'reading', theme: 'linen' }], rowCount: 1 };
    if (text.startsWith('select id,status,updated_at')) return { rows: [{ id, status: 'building', updated_at: '20' }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  });
  const store = createPostgresAppBuildStore(pool);
  const state = { input: { prompt: 'Books app', memoryContext: ['private'], taskContext: { private: true } }, suggestedPrompts: [{ label: 'Review loans', prompt: 'Review current loans.', description: 'Check which items need attention.' }], blueprint: { name: 'Books', appIcon: 'reading', theme: 'linen' } };
  const leaseOwner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  assert.equal(await store.create({ id, scope, prompt: 'Books app', state }), id);
  await store.claim({ id, scope, leaseOwner });
  const draft = await store.get(id, scope);
  assert.equal(draft.state.input.prompt, 'Books app');
  assert.equal(draft.state.suggestedPrompts[0].label, 'Review loans');
  assert.deepEqual(draft.state.input.memoryContext, []);
  assert.equal(draft.state.input.taskContext, null);
  assert.deepEqual(await store.latest(scope), { id, status: 'building', updatedAt: new Date(20).toISOString() });
  assert.deepEqual(await store.list(scope), { drafts: [{ id, name: 'Books', summary: 'Loan tracking', status: 'paused', screenCount: 2, appIcon: 'reading', theme: 'linen', updatedAt: new Date(20).toISOString(), expiresAt: new Date(30).toISOString() }], hasMore: false, nextOffset: 1 });
  await store.checkpoint({ id, scope, state, status: 'needs_input', leaseOwner });
  assert.equal(await store.updatePrompt(id, scope, 'Clarified prompt', state), true);
  await store.checkpoint({ id, scope, state, status: 'ready', leaseOwner });
  assert.equal(await store.release({ id, scope, leaseOwner }), true);
  assert.equal(await store.delete(id, scope), true);

  const ownerScoped = pool.calls.filter(({ text }) => /workspace_app_build_runs/.test(text) && !text.includes('expires_at <=') && !text.includes('insert into'));
  assert.ok(ownerScoped.length >= 4);
  for (const { text, values } of pool.calls.filter(({ text }) => /workspace_app_build_runs/.test(text))) {
    assert.match(text, /owner_id/);
    if (!text.startsWith('delete from public.workspace_app_build_runs where owner_id=')) assert.ok(values.includes(scope.owner_id));
  }
  assert.equal(pool.calls.some(({ text }) => text.includes('Books app')), false, 'user data must be parameterized');
});

test('Postgres build store rejects missing or malformed owner scope before querying', async () => {
  const pool = fakePool();
  const store = createPostgresAppBuildStore(pool);
  await assert.rejects(store.latest({ ...scope, owner_id: 'not-a-hash' }), { code: 'BUILD_SCOPE_UNAVAILABLE' });
  assert.equal(pool.calls.length, 0);
});

test('Postgres Nebula replies are first-write-wins and checkpoint SQL preserves the reply', async () => {
  let reply = null;
  const pool = fakePool((text, values) => {
    if (text.startsWith('update public.workspace_app_build_runs set state_json=jsonb_set')) {
      const [, , , ownerId, buildId, actorId, tenantId] = values;
      if (ownerId !== scope.owner_id || buildId !== id || actorId !== scope.actor_id || tenantId !== scope.tenant_id || reply !== null) return { rows: [], rowCount: 0 };
      reply = values[0];
      return { rows: [], rowCount: 1 };
    }
    if (text.startsWith("select state_json::jsonb->>'nebulaReply'")) return { rows: reply ? [{ nebula_reply: reply }] : [], rowCount: reply ? 1 : 0 };
    return { rows: [], rowCount: 1 };
  });
  const store = createPostgresAppBuildStore(pool);
  assert.deepEqual(await store.saveNebulaReply(id, scope, 'I can help plan your trip.'), { saved: true, reply: 'I can help plan your trip.' });
  assert.deepEqual(await store.saveNebulaReply(id, scope, 'Duplicate.'), { saved: false, reply: 'I can help plan your trip.' });
  await store.checkpoint({ id, scope, state: { status: 'paused' }, leaseOwner: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
  const checkpoint = pool.calls.find(call => call.text.includes("state_json::jsonb ? 'nebulaReply'"));
  assert.ok(checkpoint, 'checkpoint updates preserve an existing Nebula reply');
  await assert.rejects(store.saveNebulaReply(id, scope, ''), { code: 'INVALID_NEBULA_REPLY' });
  for (const { text, values } of pool.calls) {
    if (!text.includes('workspace_app_build_runs')) continue;
    assert.ok(values.includes(scope.owner_id), 'reply persistence must include the verified workspace owner');
  }
});

test('Postgres build leases serialize instances, reclaim expiry, and fence checkpoints by lease owner', async () => {
  const leaseOwnerA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const leaseOwnerB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const row = { owner_id: scope.owner_id, id, actor_id: scope.actor_id, tenant_id: scope.tenant_id, status: 'paused', expires_at: Date.now() + 60_000, lease_owner: null, lease_expires_at: null, state_json: '{"source":"initial"}' };
  const pool = {
    async query(text, values = []) {
      if (text.startsWith('update public.workspace_app_build_runs set lease_owner=')) {
        const [nextOwner, nextExpiry, ownerId, buildId, actorId, tenantId, now] = values;
        const matches = row.owner_id === ownerId && row.id === buildId && row.actor_id === actorId && row.tenant_id === tenantId
          && row.expires_at > now && ['building', 'repairing', 'paused'].includes(row.status)
          && (row.lease_owner === nextOwner || row.lease_expires_at === null || row.lease_expires_at <= now);
        if (!matches) return { rows: [], rowCount: 0 };
        row.lease_owner = nextOwner;
        row.lease_expires_at = nextExpiry;
        return { rows: [{ lease_expires_at: String(nextExpiry) }], rowCount: 1 };
      }
      if (text.startsWith('update public.workspace_app_build_runs set state_json=')) {
        const [stateJson, status, _error, updatedAt, expiresAt, leaseExpiresAt, ownerId, buildId, actorId, tenantId, leaseOwner] = values;
        const matches = row.owner_id === ownerId && row.id === buildId && row.actor_id === actorId && row.tenant_id === tenantId
          && row.lease_owner === leaseOwner && row.lease_expires_at > updatedAt;
        if (!matches) return { rows: [], rowCount: 0 };
        row.state_json = stateJson;
        row.status = status;
        row.expires_at = expiresAt;
        row.lease_expires_at = leaseExpiresAt;
        return { rows: [], rowCount: 1 };
      }
      if (text.startsWith('update public.workspace_app_build_runs set lease_owner=null')) {
        const [ownerId, buildId, actorId, tenantId, leaseOwner] = values;
        if (row.owner_id !== ownerId || row.id !== buildId || row.actor_id !== actorId || row.tenant_id !== tenantId || row.lease_owner !== leaseOwner) return { rows: [], rowCount: 0 };
        row.lease_owner = null;
        row.lease_expires_at = null;
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
  };
  const store = createPostgresAppBuildStore(pool);

  await store.claim({ id, scope, leaseOwner: leaseOwnerA });
  await assert.rejects(store.claim({ id, scope, leaseOwner: leaseOwnerB }), { code: 'BUILD_ALREADY_RUNNING', status: 409 });
  await assert.rejects(store.checkpoint({ id, scope, state: { source: 'instance-b' }, leaseOwner: leaseOwnerB }), { code: 'BUILD_LEASE_LOST', status: 409 });
  assert.deepEqual(JSON.parse(row.state_json), { source: 'initial' }, 'a non-owner must not overwrite the checkpoint');

  await store.checkpoint({ id, scope, state: { source: 'instance-a' }, leaseOwner: leaseOwnerA });
  assert.deepEqual(JSON.parse(row.state_json), { source: 'instance-a' });
  assert.ok(row.lease_expires_at > Date.now(), 'a checkpoint renews the lease');

  row.lease_expires_at = Date.now() - 1;
  await store.claim({ id, scope, leaseOwner: leaseOwnerB });
  assert.equal(row.lease_owner, leaseOwnerB, 'another instance can reclaim an expired lease');
  await assert.rejects(store.checkpoint({ id, scope, state: { source: 'stale-instance-a' }, leaseOwner: leaseOwnerA }), { code: 'BUILD_LEASE_LOST', status: 409 });
  assert.deepEqual(JSON.parse(row.state_json), { source: 'instance-a' }, 'a reclaimed lease fences the stale instance');
});

test('workspace owner hashes match the Supabase importer issuer and subject mapping', () => {
  assert.equal(workspaceOwnerId(principal), 'ebfe2a6dc6c615a1eb3d4dbcd7151de39f3cc340d63e6d924fb72598088899db');
  assert.equal(workspaceOwnerId(null), workspaceOwnerId({ issuer: 'local', subject: 'loopback-development-user' }));
});
