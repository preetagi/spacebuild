import test from 'node:test';
import assert from 'node:assert/strict';
import { createGoogleOAuthStore } from '../connectors/google-oauth-store.js';

function fakePool() {
  const states = new Map();
  const tokens = new Map();
  return {
    async query(sql, args = []) {
      if (sql.includes('INSERT INTO workspace_private.connector_oauth_states')) {
        states.set(args[1], { actor_id: args[2], provider_id: args[0], payload_enc: args[3], expires_at: args[4] });
        return { rows: [] };
      }
      if (sql.includes('DELETE FROM workspace_private.connector_oauth_states\n')) {
        const row = states.get(args[0]);
        if (!row || row.provider_id !== args[1] || row.expires_at <= args[2]) return { rows: [] };
        states.delete(args[0]);
        return { rows: [row] };
      }
      if (sql.includes('DELETE FROM workspace_private.connector_tokens')) {
        tokens.delete(`${args[1]}:${args[0]}`);
        return { rows: [] };
      }
      if (sql.includes('SELECT payload_enc FROM workspace_private.connector_tokens')) {
        const row = tokens.get(`${args[1]}:${args[0]}`);
        return { rows: row ? [row] : [] };
      }
      if (sql.includes('INSERT INTO workspace_private.connector_tokens')) {
        tokens.set(`${args[0]}:${args[1]}`, { payload_enc: args[2] });
        return { rows: [] };
      }
      if (sql.includes('DELETE FROM workspace_private.connector_oauth_states WHERE expires_at')) {
        for (const [key, row] of states) if (row.expires_at <= args[0]) states.delete(key);
        return { rows: [] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    }
  };
}

const actorId = 'a'.repeat(64);
const principal = { issuer: 'https://issuer.example', subject: 'user-1' };
const secret = 'test-google-client-secret-long-enough';

test('Google OAuth store shares encrypted, single-use PKCE state across instances', async () => {
  let now = 1_000;
  const pool = fakePool();
  const instanceA = createGoogleOAuthStore(pool, { clientSecret: secret, clock: () => now });
  const instanceB = createGoogleOAuthStore(pool, { clientSecret: secret, clock: () => now });
  await instanceA.savePending({ state: 's'.repeat(40), actorId, principal, verifier: 'pkce-verifier', expiresAt: now + 60_000 });
  const recovered = await instanceB.consumePending('s'.repeat(40));
  assert.deepEqual(recovered, { actorId, providerId: 'google', principal, verifier: 'pkce-verifier', expiresAt: now + 60_000 });
  assert.equal(await instanceA.consumePending('s'.repeat(40)), null, 'OAuth state is single-use');

  await instanceA.savePending({ state: 'x'.repeat(40), actorId, principal, verifier: 'pkce-verifier', expiresAt: now + 60_000 });
  now += 60_001;
  assert.equal(await instanceB.consumePending('x'.repeat(40)), null, 'expired state cannot be claimed');
});

test('Google OAuth store encrypts caller-scoped tokens and rejects another key', async () => {
  const pool = fakePool();
  const store = createGoogleOAuthStore(pool, { clientSecret: secret });
  const credentials = { accessToken: 'access', refreshToken: 'refresh', expiresAt: Date.now() + 60_000, scopes: ['calendar.readonly'] };
  await store.saveTokens(actorId, credentials);
  assert.deepEqual(await store.getTokens(actorId), credentials);
  const otherActor = 'b'.repeat(64);
  assert.equal(await store.getTokens(otherActor), null);
  await store.deleteTokens(actorId);
  assert.equal(await store.getTokens(actorId), null);
});

test('Google OAuth store identifies credentials encrypted with a previous client secret', async () => {
  const pool = fakePool();
  const beforeRotation = createGoogleOAuthStore(pool, { clientSecret: secret });
  await beforeRotation.saveTokens(actorId, { accessToken: 'access', refreshToken: 'refresh', expiresAt: Date.now() + 60_000, scopes: [] });
  const afterRotation = createGoogleOAuthStore(pool, { clientSecret: `${secret}-rotated` });
  await assert.rejects(afterRotation.getTokens(actorId), (error) => error.code === 'OAUTH_STORAGE_KEY_INVALID');
});
