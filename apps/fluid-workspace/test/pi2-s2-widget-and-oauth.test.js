import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorkspaceServer } from '../server.js';
import { workspaceSchemaName } from '../resources/workspace-owner.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(__dirname, '../../..');

function createSharedMockPostgresPool() {
  const oauthStates = new Map();
  const oauthTokens = new Map();
  const rateBuckets = new Map();
  const dailySpend = new Map();

  return {
    async query(sql, args = []) {
      const text = String(sql || '');
      if (text.trim() === 'SELECT 1') {
        return { rows: [{ '?column?': 1 }] };
      }
      if (text.includes('workspace_initialize_owner')) {
        return { rows: [{ schema_name: workspaceSchemaName(args[0]) }] };
      }
      if (
        text.includes('CREATE SCHEMA') ||
        text.includes('CREATE TABLE') ||
        text.includes('CREATE INDEX') ||
        text.includes('ALTER TABLE')
      ) {
        return { rows: [] };
      }
      if (text.includes('INSERT INTO workspace_private.connector_oauth_states')) {
        oauthStates.set(args[1], {
          provider_id: args[0],
          actor_id: args[2],
          payload_enc: args[3],
          expires_at: args[4],
        });
        return { rows: [] };
      }
      if (text.includes('DELETE FROM workspace_private.connector_oauth_states\n')) {
        const row = oauthStates.get(args[0]);
        if (!row || row.provider_id !== args[1] || row.expires_at <= args[2]) {
          return { rows: [] };
        }
        oauthStates.delete(args[0]);
        return { rows: [row] };
      }
      if (text.includes('DELETE FROM workspace_private.connector_oauth_states WHERE expires_at')) {
        for (const [key, row] of oauthStates) {
          if (row.expires_at <= args[0]) oauthStates.delete(key);
        }
        return { rows: [] };
      }
      if (text.includes('SELECT payload_enc FROM workspace_private.connector_tokens')) {
        const row = oauthTokens.get(`${args[1]}:${args[0]}`);
        return { rows: row ? [row] : [] };
      }
      if (text.includes('INSERT INTO workspace_private.connector_tokens')) {
        oauthTokens.set(`${args[0]}:${args[1]}`, { payload_enc: args[2] });
        return { rows: [] };
      }
      if (text.includes('DELETE FROM workspace_private.connector_tokens')) {
        oauthTokens.delete(`${args[1]}:${args[0]}`);
        return { rows: [] };
      }
      if (text.includes('ai_rate_buckets') && text.includes('SELECT')) {
        const row = rateBuckets.get(args[0]);
        return { rows: row ? [row] : [] };
      }
      if (text.includes('ai_rate_buckets')) {
        rateBuckets.set(args[0], { tokens: args[1], updated_at: args[2] });
        return { rows: [] };
      }
      if (text.includes('ai_daily_spend') && text.includes('SELECT')) {
        const row = dailySpend.get(`${args[0]}:${args[1]}`);
        return { rows: row ? [row] : [] };
      }
      if (text.includes('ai_daily_spend')) {
        dailySpend.set(`${args[0]}:${args[1]}`, { microcents: args[2] });
        return { rows: [] };
      }
      return { rows: [] };
    },
    async connect() {
      const self = this;
      return {
        async query(sql, args = []) {
          return self.query(sql, args);
        },
        release() {},
      };
    },
    async end() {},
  };
}

async function loadSafeAuthUrl() {
  const settingsPath = resolve(
    repoRoot,
    'apps/space-mango-web/src/features/settings/SettingsPage.tsx',
  );
  const source = await readFile(settingsPath, 'utf8');
  const match = source.match(
    /const ALLOWED_OAUTH_HOSTS = new Set\(\[[\s\S]*?\]\)\s*export function safeAuthUrl\(value: string\) \{[\s\S]*?\n\}/,
  );
  assert.ok(match, 'Expected ALLOWED_OAUTH_HOSTS and safeAuthUrl in SettingsPage.tsx');
  const jsBody = match[0]
    .replace('export function safeAuthUrl(value: string)', 'function safeAuthUrl(value)')
    .concat('\nreturn safeAuthUrl;');
  return new Function(jsBody)();
}

function parseCspDirectives(cspHeader) {
  const directives = new Map();
  for (const part of String(cspHeader || '').split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [name, ...values] = trimmed.split(/\s+/);
    directives.set(name.toLowerCase(), values);
  }
  return directives;
}

test('GET /__widget-sandbox serves strict isolated CSP headers without parent nonce inheritance', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pi2-s2-widget-'));
  const server = await createWorkspaceServer({
    env: { FLUID_WORKSPACE_LEGACY_SQLITE: '1' },
    databasePath: join(dir, 'workspace.sqlite'),
    graphHistoryRetentionDays: 0,
  });

  try {
    await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/__widget-sandbox`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /^text\/html/);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=3600');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');

    const csp = res.headers.get('content-security-policy') || '';
    assert.ok(!csp.includes('nonce-'), 'Sandbox CSP must not require or inherit parent nonce');
    assert.ok(!csp.includes('allow-same-origin'), 'Sandbox CSP must never grant allow-same-origin');

    const directives = parseCspDirectives(csp);
    assert.deepEqual(directives.get('default-src'), ["'none'"]);
    assert.deepEqual(directives.get('script-src'), ["'unsafe-inline'"]);
    assert.deepEqual(directives.get('style-src'), ["'unsafe-inline'"]);
    assert.deepEqual(directives.get('img-src'), ['data:', 'blob:']);
    assert.deepEqual(directives.get('font-src'), ['data:']);
    assert.deepEqual(directives.get('connect-src'), ["'none'"]);
    assert.deepEqual(directives.get('form-action'), ["'none'"]);
    assert.deepEqual(directives.get('base-uri'), ["'none'"]);
    assert.deepEqual(directives.get('sandbox'), ['allow-scripts']);

    const html = await res.text();
    assert.match(html, /sm-widget-ready/);
    assert.match(html, /sm-widget-connect/);
    assert.match(html, /document\.write/);
  } finally {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('Negative: /__widget-sandbox CSP blocks fetch(), XMLHttpRequest, external https:// img, and document.cookie', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pi2-s2-widget-neg-'));
  const server = await createWorkspaceServer({
    env: { FLUID_WORKSPACE_LEGACY_SQLITE: '1' },
    databasePath: join(dir, 'workspace.sqlite'),
    graphHistoryRetentionDays: 0,
  });

  try {
    await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/__widget-sandbox`);
    const directives = parseCspDirectives(res.headers.get('content-security-policy'));

    // fetch() and XMLHttpRequest are governed by connect-src
    assert.deepEqual(
      directives.get('connect-src'),
      ["'none'"],
      'connect-src must be none to block fetch() and XMLHttpRequest',
    );
    // External <img src="https://..."> is governed by img-src
    const imgSrc = directives.get('img-src') || [];
    assert.ok(
      !imgSrc.includes('https:') && !imgSrc.includes('*') && !imgSrc.includes("'self'"),
      'img-src must only allow data: and blob: and block external https:// images',
    );
    // document.cookie requires same-origin; sandbox without allow-same-origin forces opaque null origin
    const sandboxTokens = directives.get('sandbox') || [];
    assert.ok(sandboxTokens.includes('allow-scripts'));
    assert.ok(
      !sandboxTokens.includes('allow-same-origin'),
      'sandbox must omit allow-same-origin so document.cookie is blocked',
    );
  } finally {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('OAuth PKCE state written on instance A resolves on instance B via shared Postgres pool', async () => {
  const dirA = await mkdtemp(join(tmpdir(), 'pi2-s2-oauth-a-'));
  const dirB = await mkdtemp(join(tmpdir(), 'pi2-s2-oauth-b-'));
  const sharedPool = createSharedMockPostgresPool();

  const sharedEnv = {
    FLUID_WORKSPACE_LEGACY_SQLITE: '1',
    SPACE_MANGO_SLACK_CLIENT_ID: 'slack-client-id',
    SPACE_MANGO_SLACK_CLIENT_SECRET: 'slack-client-secret-for-test-encryption',
    SPACE_MANGO_SLACK_REDIRECT_URI: 'http://127.0.0.1/oauth/slack/callback',
  };

  const slackTokenFetch = async (url) => {
    const href = String(url);
    if (href.includes('slack.com/api/oauth.v2.access')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            ok: true,
            access_token: 'xoxb-instance-b-token',
            token_type: 'bot',
            scope: 'channels:read',
            team: { id: 'T123', name: 'Mango Team' },
            authed_user: { id: 'U123', access_token: 'xoxp-user-token' },
          };
        },
        async text() {
          return JSON.stringify({ ok: true, access_token: 'xoxb-instance-b-token' });
        },
      };
    }
    throw new Error(`Unexpected fetch in mock Slack OAuth test: ${href}`);
  };

  const verifyIdTokenImpl = async () => ({
    uid: 'usr_oauth_test',
    email: 'oauth@spacemango.local',
    name: 'OAuth Tester',
  });

  const instanceA = await createWorkspaceServer({
    env: sharedEnv,
    databasePath: join(dirA, 'workspace.sqlite'),
    workspacePool: sharedPool,
    graphHistoryRetentionDays: 0,
    googleFetchImpl: slackTokenFetch,
    verifyIdTokenImpl,
  });

  const instanceB = await createWorkspaceServer({
    env: sharedEnv,
    databasePath: join(dirB, 'workspace.sqlite'),
    workspacePool: sharedPool,
    graphHistoryRetentionDays: 0,
    googleFetchImpl: slackTokenFetch,
    verifyIdTokenImpl,
  });

  try {
    await new Promise((resolveListen) => instanceA.listen(0, '127.0.0.1', resolveListen));
    await new Promise((resolveListen) => instanceB.listen(0, '127.0.0.1', resolveListen));
    const portA = instanceA.address().port;
    const portB = instanceB.address().port;
    const connectRes = await fetch(`http://127.0.0.1:${portA}/api/connectors/slack/connect`, {
      method: 'POST',
      headers: { Authorization: 'Bearer test.jwt.token' },
    });
    assert.equal(connectRes.status, 200);
    const connectBody = await connectRes.json();
    assert.ok(connectBody.url, 'Expected OAuth authorization URL from instance A');

    const authUrl = new URL(connectBody.url);
    const state = authUrl.searchParams.get('state');
    assert.ok(state, 'Expected PKCE/CSRF state parameter in authorization URL');

    const setCookieHeader = connectRes.headers.get('set-cookie') || '';
    const cookiePair = setCookieHeader.split(';')[0];
    assert.ok(cookiePair.includes(state), 'Expected OAuth state cookie from instance A');

    const callbackRes = await fetch(
      `http://127.0.0.1:${portB}/oauth/slack/callback?state=${encodeURIComponent(state)}&code=test-auth-code`,
      {
        headers: { Cookie: cookiePair },
        redirect: 'manual',
      },
    );
    assert.equal(callbackRes.status, 303);
    const location = callbackRes.headers.get('location') || '';
    assert.match(location, /connector=slack/);
    assert.match(location, /oauth=connected/);
  } finally {
    await instanceA.close();
    await instanceB.close();
    await rm(dirA, { recursive: true, force: true });
    await rm(dirB, { recursive: true, force: true });
  }
});

test('safeAuthUrl allows all 13 registered provider HTTPS OAuth hosts and rejects unsafe URLs', async () => {
  const safeAuthUrl = await loadSafeAuthUrl();

  const validUrls = [
    'https://accounts.google.com/o/oauth2/v2/auth?client_id=1',
    'https://slack.com/oauth/v2/authorize?client_id=1',
    'https://api.notion.com/v1/oauth/authorize?client_id=1',
    'https://github.com/login/oauth/authorize?client_id=1',
    'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=1',
    'https://www.dropbox.com/oauth2/authorize?client_id=1',
    'https://linear.app/oauth/authorize?client_id=1',
    'https://trello.com/1/OAuthAuthorizeToken?oauth_token=1',
    'https://auth.atlassian.com/authorize?client_id=1',
    'https://airtable.com/oauth2/v1/authorize?client_id=1',
    'https://app.hubspot.com/oauth/authorize?client_id=1',
    'https://zoom.us/oauth/authorize?client_id=1',
  ];

  for (const url of validUrls) {
    assert.equal(safeAuthUrl(url), url, `Expected ${url} to pass safeAuthUrl`);
  }

  const invalidUrls = [
    'javascript:alert(1)',
    'http://slack.com/oauth/v2/authorize',
    'http://accounts.google.com/o/oauth2/v2/auth',
    'https://evil.example.com/oauth/authorize',
    'data:text/html,<script>alert(1)</script>',
  ];

  for (const badUrl of invalidUrls) {
    assert.throws(
      () => safeAuthUrl(badUrl),
      /invalid sign-in address/i,
      `Expected ${badUrl} to be rejected by safeAuthUrl`,
    );
  }
});

test('Legacy V2 /api/agent/* is gated by enforceAiEndpointGate and Python sandbox routes return 503 when disabled', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pi2-s2-gates-'));
  const server = await createWorkspaceServer({
    env: {
      FLUID_WORKSPACE_LEGACY_SQLITE: '1',
      FLUID_DISABLE_FIREBASE_AUTH: '1',
      RATE_LIMIT_NEBULA_PER_MIN: '1',
      RATE_LIMIT_BUILDS_PER_HOUR: '1',
    },
    databasePath: join(dir, 'workspace.sqlite'),
    graphHistoryRetentionDays: 0,
  });

  try {
    await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    const { port } = server.address();
    // 1. Python sandbox routes disabled cleanly (503) when ENABLE_PYTHON_SANDBOX !== '1'
    const pyRes = await fetch(`http://127.0.0.1:${port}/api/v3/spaces/spc_demo/runtime/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceCode: 'print(1)' }),
    });
    assert.equal(pyRes.status, 503);
    const pyBody = await pyRes.json();
    assert.equal(pyBody.error, 'PYTHON_SANDBOX_DISABLED');

    // 2. Legacy /api/agent/chat gated by enforceAiEndpointGate (1st allowed -> 503 no key; 2nd -> 429 RATE_LIMITED)
    const firstChat = await fetch(`http://127.0.0.1:${port}/api/agent/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Hello', messages: [] }),
    });
    assert.equal(firstChat.status, 503, `Expected 503, got ${firstChat.status}: ${await firstChat.clone().text()}`);

    const secondChat = await fetch(`http://127.0.0.1:${port}/api/agent/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Hello again', messages: [] }),
    });
    assert.equal(secondChat.status, 429);
    const rateBody = await secondChat.json();
    assert.equal(rateBody.error, 'RATE_LIMITED');
    assert.ok(Number(secondChat.headers.get('retry-after')) >= 1);
  } finally {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
});
