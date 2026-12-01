import test from 'node:test';
import assert from 'node:assert/strict';
import { LinearConnector, NotionConnector, SlackConnector } from '../connectors/productivity-adapters.js';

const definitions = [
  { id: 'slack', Class: SlackConnector, prefix: 'SPACE_MANGO_SLACK', clientId: 'slack-id', secret: 'slack-secret', redirect: 'http://localhost:8766/oauth/slack/callback', authorize: 'https://slack.com/oauth/v2/authorize', capability: 'slack.conversations.list', scopes: 'channels:read' },
  { id: 'notion', Class: NotionConnector, prefix: 'SPACE_MANGO_NOTION', clientId: 'notion-id', secret: 'notion-secret', redirect: 'http://localhost:8766/oauth/notion/callback', authorize: 'https://api.notion.com/v1/oauth/authorize', capability: 'notion.search', scopes: '', pkce: false },
  { id: 'linear', Class: LinearConnector, prefix: 'SPACE_MANGO_LINEAR', clientId: 'linear-id', secret: 'linear-secret', redirect: 'http://localhost:8766/oauth/linear/callback', authorize: 'https://linear.app/oauth/authorize', capability: 'linear.issues.list', scopes: 'read' },
];

function envFor(item) {
  return { [`${item.prefix}_CLIENT_ID`]: item.clientId, [`${item.prefix}_CLIENT_SECRET`]: item.secret, [`${item.prefix}_REDIRECT_URI`]: item.redirect };
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

function tokenFor(item, scope = item.scopes) {
  return { access_token: `${item.id}-access-secret`, ...(scope ? { scope } : {}), expires_in: 3600 };
}

for (const item of definitions) {
  test(`${item.id} connector reports setup status and constructs an exact PKCE authorization request`, () => {
    const { Class } = item;
    const unconfigured = new Class({ env: {} });
    assert.deepEqual(unconfigured.status(), { provider: item.id, configured: false, connected: false, capabilities: [] });
    assert.throws(() => unconfigured.createAuthorizationUrl(), (error) => error.status === 503);

    const connector = new Class({ env: envFor(item), clock: () => 1000 });
    assert.deepEqual(connector.status(), { provider: item.id, configured: true, connected: false, capabilities: [] });
    const authorization = new URL(connector.createAuthorizationUrl());
    assert.equal(authorization.origin + authorization.pathname, item.authorize);
    assert.equal(authorization.searchParams.get('client_id'), item.clientId);
    assert.equal(authorization.searchParams.get('redirect_uri'), item.redirect);
    assert.equal(authorization.searchParams.get('response_type'), 'code');
    assert.equal(authorization.searchParams.get('code_challenge_method'), item.pkce === false ? null : 'S256');
    if (item.pkce === false) assert.equal(authorization.searchParams.has('code_challenge'), false, 'Notion documents OAuth state but does not document PKCE');
    else assert.match(authorization.searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
    assert.ok(authorization.searchParams.get('state'));
    assert.equal(authorization.searchParams.has('code_verifier'), false);
    if (item.id === 'slack') {
      assert.equal(authorization.searchParams.get('user_scope'), 'channels:read');
      assert.equal(authorization.searchParams.has('scope'), false);
    }
    const pending = connector.pendingAuthorization(authorization.searchParams.get('state'));
    assert.match(pending.verifier, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(pending.expiresAt, 601_000);
  });
}

test('Slack, Notion, and Linear reject mismatched state before token exchange', async () => {
  for (const item of definitions) {
    let calls = 0;
    const connector = new item.Class({ env: envFor(item), fetchImpl: async () => { calls++; return jsonResponse(tokenFor(item)); } });
    const authorization = new URL(connector.createAuthorizationUrl());
    const callback = new URL(item.redirect);
    callback.searchParams.set('state', 'wrong-state');
    callback.searchParams.set('code', 'one-time-code');
    await assert.rejects(connector.completeAuthorization(callback), (error) => error.status === 400);
    assert.equal(calls, 0, `${item.id} must reject forged state before provider request`);
    assert.equal(authorization.searchParams.get('code_challenge_method'), item.pkce === false ? null : 'S256');
  }
});

test('Slack connector exchanges code with PKCE and returns only bounded conversation fields', async () => {
  const requests = [];
  const connector = new SlackConnector({ env: envFor(definitions[0]), fetchImpl: async (url, init) => {
    requests.push({ url, init });
    if (url === 'https://slack.com/api/oauth.v2.access') return jsonResponse({ ok: true, authed_user: { access_token: 'slack-secret-token', scope: 'channels:read', expires_in: 3600 } });
    return jsonResponse({ ok: true, channels: [{ id: 'C1', name: 'general', is_private: false, is_archived: false, num_members: 8, purpose: { value: 'private extra' }, token: 'leak' }] });
  } });
  const authUrl = new URL(connector.createAuthorizationUrl());
  const state = authUrl.searchParams.get('state');
  const verifier = connector.pendingAuthorization(state).verifier;
  const callback = new URL(definitions[0].redirect);
  callback.searchParams.set('state', state);
  callback.searchParams.set('code', 'temporary-code');
  assert.deepEqual(await connector.completeAuthorization(callback), { provider: 'slack', configured: true, connected: true, capabilities: ['slack.conversations.list'] });
  assert.equal(new URLSearchParams(requests[0].init.body).get('code_verifier'), verifier);
  assert.equal(new URLSearchParams(requests[0].init.body).has('client_secret'), false, 'Slack requires a PKCE public-client exchange');
  assert.deepEqual(await connector.execute('slack.conversations.list', { limit: 5 }), [{ id: 'C1', name: 'general', is_private: false, is_archived: false, num_members: 8 }]);
  assert.equal(new URL(requests[1].url).searchParams.get('limit'), '5');
  assert.equal(requests[1].init.headers.get('authorization'), 'Bearer slack-secret-token');
  await assert.rejects(connector.execute('slack.conversations.history'), (error) => error.status === 403);
});

test('Notion connector exchanges OAuth code, performs bounded page search, and projects safe fields', async () => {
  const requests = [];
  const connector = new NotionConnector({ env: envFor(definitions[1]), fetchImpl: async (url, init) => {
    requests.push({ url, init });
    if (url === 'https://api.notion.com/v1/oauth/token') return jsonResponse({ access_token: 'notion-secret-token', refresh_token: 'notion-refresh-token', expires_in: 3600, workspace_id: 'workspace-1' });
    return jsonResponse({ results: [{ id: 'page-1', url: 'https://notion.so/page-1', last_edited_time: '2026-01-01T00:00:00.000Z', properties: { Name: { type: 'title', title: [{ plain_text: 'Roadmap' }] } }, secret: 'must not leak' }] });
  } });
  const authUrl = new URL(connector.createAuthorizationUrl());
  const callback = new URL(definitions[1].redirect);
  callback.searchParams.set('state', authUrl.searchParams.get('state'));
  callback.searchParams.set('code', 'temporary-code');
  assert.deepEqual(await connector.completeAuthorization(callback), { provider: 'notion', configured: true, connected: true, capabilities: ['notion.search'] });
  assert.equal(requests[0].init.headers.authorization.startsWith('Basic '), true);
  assert.equal(Object.hasOwn(JSON.parse(requests[0].init.body), 'code_verifier'), false, 'Notion does not document PKCE on the token request');
  assert.deepEqual(await connector.execute('notion.search', { query: 'Roadmap'.repeat(100) }), [{ id: 'page-1', title: 'Roadmap', url: 'https://notion.so/page-1', last_edited_time: '2026-01-01T00:00:00.000Z' }]);
  const search = JSON.parse(requests[1].init.body);
  assert.equal(search.page_size, 50);
  assert.equal(search.query.length, 200);
  assert.deepEqual(search.filter, { property: 'object', value: 'page' });
  assert.equal(requests[1].init.headers.get('notion-version'), '2022-06-28');
});

test('Linear connector requires the actual read scope and returns only bounded issue data', async () => {
  let calls = 0;
  const connector = new LinearConnector({ env: envFor(definitions[2]), fetchImpl: async (url, init) => {
    calls++;
    if (url === 'https://api.linear.app/oauth/token') return jsonResponse({ ...tokenFor(definitions[2]), refresh_token: 'linear-refresh-token' });
    return jsonResponse({ data: { issues: { nodes: [{ id: 'issue-1', identifier: 'SM-1', title: 'Plan release', description: 'details', url: 'https://linear.app/issue/SM-1', updatedAt: '2026-01-01', state: { name: 'Todo' }, secret: 'hidden' }] } } });
  } });
  const authUrl = new URL(connector.createAuthorizationUrl());
  assert.equal(authUrl.searchParams.get('actor'), 'user');
  assert.equal(authUrl.searchParams.get('scope'), 'read');
  const callback = new URL(definitions[2].redirect);
  callback.searchParams.set('state', authUrl.searchParams.get('state'));
  callback.searchParams.set('code', 'temporary-code');
  assert.equal((await connector.completeAuthorization(callback)).connected, true);
  assert.deepEqual(await connector.execute('linear.issues.list', { limit: 1 }), [{ id: 'issue-1', identifier: 'SM-1', title: 'Plan release', description: 'details', url: 'https://linear.app/issue/SM-1', updated_at: '2026-01-01', state: 'Todo' }]);
  const denied = new LinearConnector({ env: envFor(definitions[2]), fetchImpl: async () => jsonResponse({ access_token: 'linear-no-read', refresh_token: 'linear-refresh', expires_in: 3600 }) });
  const deniedUrl = new URL(denied.createAuthorizationUrl());
  const deniedCallback = new URL(definitions[2].redirect);
  deniedCallback.searchParams.set('state', deniedUrl.searchParams.get('state'));
  deniedCallback.searchParams.set('code', 'temporary-code');
  await assert.rejects(denied.completeAuthorization(deniedCallback), (error) => error.status === 403);
  assert.equal(calls, 2);
});

test('connectors support cross-instance pending-state and token restoration, and disconnect clears access', async () => {
  for (const item of definitions) {
    let requested = 0;
    const fetchImpl = async () => { requested++; return jsonResponse({ ...tokenFor(item), ...(item.id === 'slack' ? { ok: true } : { refresh_token: `${item.id}-refresh` }) }); };
    const first = new item.Class({ env: envFor(item), fetchImpl, clock: () => 10_000 });
    const authUrl = new URL(first.createAuthorizationUrl());
    const state = authUrl.searchParams.get('state');
    const pending = first.pendingAuthorization(state);
    const second = new item.Class({ env: envFor(item), fetchImpl, clock: () => 10_000 });
    second.restorePendingAuthorization(state, pending.verifier, pending.expiresAt);
    const callback = new URL(item.redirect);
    callback.searchParams.set('state', state);
    callback.searchParams.set('code', 'one-time-code');
    await second.completeAuthorization(callback);
    const credentials = { accessToken: `${item.id}-persisted`, refreshToken: `${item.id}-refresh`, expiresAt: Number.MAX_SAFE_INTEGER, scopes: item.scopes.split(/[ ,]+/).filter(Boolean) };
    const third = new item.Class({ env: envFor(item), fetchImpl });
    third.restoreTokens(credentials);
    assert.equal(third.status().connected, true);
    assert.equal((await third.disconnect()).connected, false);
    assert.equal(requested, 1);
  }
});

test('Notion refreshes expiring OAuth credentials and persists the rotated token pair', async () => {
  let now = 10_000;
  const requests = [];
  const connector = new NotionConnector({ env: envFor(definitions[1]), clock: () => now, fetchImpl: async (url, init) => {
    requests.push({ url, init });
    if (url === 'https://api.notion.com/v1/oauth/token') {
      const body = JSON.parse(init.body);
      if (body.grant_type === 'refresh_token') return jsonResponse({ access_token: 'notion-refreshed-access', refresh_token: 'notion-refreshed-refresh', expires_in: 3600 });
      return jsonResponse({ access_token: 'notion-first-access', refresh_token: 'notion-first-refresh', expires_in: 1 });
    }
    return jsonResponse({ results: [] });
  } });
  const authUrl = new URL(connector.createAuthorizationUrl());
  const callback = new URL(definitions[1].redirect);
  callback.searchParams.set('state', authUrl.searchParams.get('state'));
  callback.searchParams.set('code', 'temporary-code');
  await connector.completeAuthorization(callback);
  now += 2_000;
  assert.deepEqual(await connector.execute('notion.search'), []);
  assert.deepEqual(JSON.parse(requests[1].init.body), { grant_type: 'refresh_token', refresh_token: 'notion-first-refresh' });
  assert.equal(connector.tokens.accessToken, 'notion-refreshed-access');
  assert.equal(connector.tokens.refreshToken, 'notion-refreshed-refresh');
});
