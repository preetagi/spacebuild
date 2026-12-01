import test from 'node:test';
import assert from 'node:assert/strict';
import { DevelopmentProductivityConnector } from '../connectors/dev-productivity-adapters.js';

const IDs = ['github', 'dropbox', 'trello'];
const envFor = (provider) => ({
  [`SPACE_MANGO_${provider.toUpperCase()}_CLIENT_ID`]: `${provider}-client-id`,
  [`SPACE_MANGO_${provider.toUpperCase()}_CLIENT_SECRET`]: `${provider}-client-secret`,
  [`SPACE_MANGO_${provider.toUpperCase()}_REDIRECT_URI`]: `https://mango.example/oauth/${provider}/callback`,
});
const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

test('GitHub, Dropbox, and Trello connectors report configuration without exposing credentials', () => {
  for (const provider of IDs) {
    const connector = new DevelopmentProductivityConnector(provider, { env: envFor(provider) });
    assert.equal(connector.status().provider, provider);
    assert.equal(connector.status().configured, true);
    assert.equal(connector.status().connected, false);
    assert.deepEqual(connector.status().capabilities, []);
    assert.equal(JSON.stringify(connector.status()).includes('client-secret'), false);
    assert.equal(new DevelopmentProductivityConnector(provider, { env: {} }).configured, false);
  }
});

test('provider authorization uses state, PKCE, and a per-provider callback', async () => {
  for (const provider of IDs) {
    let tokenRequest;
    const connector = new DevelopmentProductivityConnector(provider, {
      env: envFor(provider),
      fetchImpl: async (url, init) => {
        tokenRequest = { url, init };
        return jsonResponse({ access_token: `${provider}-access`, refresh_token: `${provider}-refresh`, expires_in: 3600, scope: provider === 'github' ? '' : undefined });
      },
    });
    const authorization = new URL(connector.createAuthorizationUrl());
    assert.equal(authorization.searchParams.get('redirect_uri'), `https://mango.example/oauth/${provider}/callback`);
    const state = authorization.searchParams.get('state');
    const pending = connector.pendingAuthorization(state);
    assert.ok(state && pending?.verifier);
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(authorization.searchParams.get('code_challenge'), (await import('node:crypto')).createHash('sha256').update(pending.verifier).digest('base64url'));
    if (provider === 'github') assert.equal(authorization.searchParams.has('scope'), false, 'public repository listing must not request GitHub write scopes');
    if (provider === 'dropbox') assert.deepEqual(authorization.searchParams.get('scope').split(' '), ['files.metadata.read']);
    if (provider === 'trello') assert.deepEqual(authorization.searchParams.get('scope').split(' '), ['read:member:trello', 'read:board:trello', 'offline_access']);

    const callback = new URL(`https://mango.example/oauth/${provider}/callback`);
    callback.searchParams.set('state', state);
    callback.searchParams.set('code', 'authorization-code');
    const connected = await connector.completeAuthorization(callback);
    assert.equal(connected.connected, true);
    assert.equal(tokenRequest.init.method, 'POST');
    assert.equal(JSON.stringify(connector.status()).includes(`${provider}-access`), false);
  }
});

test('state mismatch and missing credentials fail before exchanging authorization code', async () => {
  let requests = 0;
  const configured = new DevelopmentProductivityConnector('dropbox', { env: envFor('dropbox'), fetchImpl: async () => { requests++; return jsonResponse({}); } });
  const callback = new URL('https://mango.example/oauth/dropbox/callback?state=wrong&code=code');
  await assert.rejects(configured.completeAuthorization(callback), error => error.status === 400 && error.code === 'OAUTH_STATE_INVALID');
  const unconfigured = new DevelopmentProductivityConnector('github', { env: {} });
  assert.throws(() => unconfigured.createAuthorizationUrl(), error => error.status === 503 && error.code === 'CONNECTOR_NOT_CONFIGURED');
  assert.equal(requests, 0);
});

test('GitHub requires a connection and returns only public repository fields', async () => {
  const calls = [];
  const connector = new DevelopmentProductivityConnector('github', {
    env: envFor('github'),
    fetchImpl: async (url) => {
      calls.push(String(url));
      if (String(url).includes('login/oauth/access_token')) return jsonResponse({ access_token: 'github-access' });
      if (String(url).endsWith('/user')) return jsonResponse({ login: 'harpreet', email: 'private@example.test' });
      return jsonResponse([
        { id: 1, name: 'public-project', full_name: 'harpreet/public-project', private: false, html_url: 'https://github.com/harpreet/public-project', updated_at: '2026-01-01', secret_field: 'hidden' },
        { id: 2, name: 'private-project', private: true },
      ]);
    },
  });
  await assert.rejects(connector.execute('github.repositories.list'), error => error.status === 401);
  await authorize(connector, 'github');
  const result = await connector.execute('github.repositories.list');
  assert.equal(result.repositories.length, 1);
  assert.deepEqual(Object.keys(result.repositories[0]).sort(), ['description', 'fullName', 'id', 'name', 'private', 'updatedAt', 'url'].sort());
  assert.equal(JSON.stringify(result).includes('private@example.test'), false);
  assert.ok(calls.some(url => url.includes('/users/harpreet/repos?')));
});

test('Dropbox lists bounded metadata only and rejects unsupported operations', async () => {
  const calls = [];
  const connector = new DevelopmentProductivityConnector('dropbox', {
    env: envFor('dropbox'),
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      if (String(url).includes('/oauth2/token')) return jsonResponse({ access_token: 'dropbox-access', refresh_token: 'dropbox-refresh', expires_in: 3600, scope: 'files.metadata.read' });
      return jsonResponse({ entries: [{ '.tag': 'file', id: 'id:file', name: 'report.pdf', path_display: '/report.pdf', size: 321, server_modified: '2026-01-01T00:00:00Z', content_hash: 'must-not-escape' }], has_more: true });
    },
  });
  await authorize(connector, 'dropbox');
  const result = await connector.execute('dropbox.files.list', { path: '/reports' });
  assert.deepEqual(result.entries, [{ id: 'id:file', name: 'report.pdf', path: '/report.pdf', type: 'file', modifiedAt: '2026-01-01T00:00:00Z', size: 321 }]);
  assert.equal(result.hasMore, true);
  assert.equal(JSON.parse(calls[1].init.body).limit, 100);
  assert.equal(JSON.stringify(result).includes('must-not-escape'), false);
  await assert.rejects(connector.execute('dropbox.files.download'), error => error.status === 403);
  await assert.rejects(connector.execute('dropbox.files.list', { path: 'x'.repeat(4097) }), error => error.status === 400);
});

test('Trello returns a safe projection of open boards only', async () => {
  const calls = [];
  const connector = new DevelopmentProductivityConnector('trello', {
    env: envFor('trello'),
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      if (String(url).includes('/oauth/token')) return jsonResponse({ access_token: 'trello-access', refresh_token: 'trello-refresh', expires_in: 3600, scope: 'read:member:trello read:board:trello offline_access' });
      return jsonResponse([{ id: 'board-1', name: 'Roadmap', url: 'https://trello.com/b/board-1', closed: false, prefs: { secret: true } }]);
    },
  });
  await authorize(connector, 'trello');
  const result = await connector.execute('trello.boards.list');
  assert.deepEqual(result.boards, [{ id: 'board-1', name: 'Roadmap', url: 'https://trello.com/b/board-1', closed: false }]);
  assert.equal(new Headers(calls[1].init.headers).get('authorization'), 'Bearer trello-access');
  assert.equal(new URL(calls[1].url).searchParams.get('fields'), 'id,name,url,closed');
  assert.equal(JSON.stringify(result).includes('secret'), false);
});

test('expired credentials with refresh tokens refresh before the read action', async () => {
  let now = 10_000;
  const grants = [];
  const connector = new DevelopmentProductivityConnector('dropbox', {
    env: envFor('dropbox'), clock: () => now,
    fetchImpl: async (url, init) => {
      if (String(url).includes('/oauth2/token')) {
        const form = new URLSearchParams(init.body);
        grants.push(form.get('grant_type'));
        if (form.get('grant_type') === 'authorization_code') return jsonResponse({ access_token: 'old-access', refresh_token: 'old-refresh', expires_in: 0, scope: 'files.metadata.read' });
        return jsonResponse({ access_token: 'new-access', expires_in: 3600 });
      }
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer new-access');
      return jsonResponse({ entries: [], has_more: false });
    },
  });
  await authorize(connector, 'dropbox');
  now += 1;
  assert.equal(connector.status().connected, true, 'refresh-capable connection remains usable when its access token expires');
  assert.deepEqual(await connector.execute('dropbox.files.list'), { entries: [], hasMore: false });
  assert.deepEqual(grants, ['authorization_code', 'refresh_token']);
});

async function authorize(connector, provider) {
  const authorization = new URL(connector.createAuthorizationUrl());
  const callback = new URL(`https://mango.example/oauth/${provider}/callback`);
  callback.searchParams.set('state', authorization.searchParams.get('state'));
  callback.searchParams.set('code', 'authorization-code');
  return connector.completeAuthorization(callback);
}
