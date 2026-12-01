import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureGeneratedAppOwnerResourceScope } from '../resources/service.js';

test('generated app resource scope records its verified owner before attaching resource scope', async () => {
  const calls = [];
  const principal = { issuer: 'https://auth.example.test', subject: 'owner-subject' };
  const ctx = { actor_id: 'usr_owner', tenant_id: 'ten_owner', workspace_id: 'wsp_owner' };
  const store = {
    async ensureOwner(appId, currentPrincipal) {
      calls.push(['owner', appId, currentPrincipal]);
    },
    async setResourceScope(appId, currentPrincipal, currentScope) {
      calls.push(['scope', appId, currentPrincipal, currentScope]);
      return true;
    },
  };

  assert.equal(await ensureGeneratedAppOwnerResourceScope(store, 'app_generated_12345678', principal, ctx), true);
  assert.deepEqual(calls, [
    ['owner', 'app_generated_12345678', principal],
    ['scope', 'app_generated_12345678', principal, ctx],
  ]);
});

test('generated app resource scope stays disabled without a verified principal', async () => {
  let called = false;
  const store = {
    async ensureOwner() { called = true; },
    async setResourceScope() { called = true; },
  };

  assert.equal(await ensureGeneratedAppOwnerResourceScope(store, 'app_generated_12345678', null, {}), false);
  assert.equal(called, false);
});
