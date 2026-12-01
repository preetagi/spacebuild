import test from 'node:test';
import assert from 'node:assert/strict';
import { GOOGLE_CONNECTOR_SCOPES, GoogleWorkspaceConnector, googleCalendarEventId } from '../google.js';

const CLIENT_ENV = {
  GOOGLE_OAUTH_CLIENT_ID: 'test-client-id',
  GOOGLE_OAUTH_CLIENT_SECRET: 'test-client-secret',
  GOOGLE_OAUTH_REDIRECT_URI: 'http://localhost:8766/oauth/google/callback'
};

function jsonResponse(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });
}

async function authorize(connector, code = 'test-auth-code') {
  const authorization = new URL(connector.createAuthorizationUrl());
  const callback = new URL(connector.redirectUri);
  callback.searchParams.set('state', authorization.searchParams.get('state'));
  callback.searchParams.set('code', code);
  return connector.completeAuthorization(callback);
}

test('Google OAuth uses state and PKCE and enables only the scopes actually granted', async () => {
  let tokenRequests = 0;
  let apiRequests = 0;
  const connector = new GoogleWorkspaceConnector({
    env: CLIENT_ENV,
    fetchImpl: async (url, init) => {
      if (url.startsWith('https://oauth2.googleapis.com/token')) {
        tokenRequests++;
        const body = new URLSearchParams(init.body);
        assert.equal(body.get('grant_type'), 'authorization_code');
        assert.ok(body.get('code_verifier'), 'PKCE verifier is sent only to the token endpoint');
        return jsonResponse({
          access_token: 'calendar-access', refresh_token: 'calendar-refresh', expires_in: 3600,
          scope: GOOGLE_CONNECTOR_SCOPES[0]
        });
      }
      apiRequests++;
      return jsonResponse({ items: [] });
    }
  });
  const authorizationUrl = new URL(connector.createAuthorizationUrl());
  assert.equal(authorizationUrl.origin + authorizationUrl.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(authorizationUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(authorizationUrl.searchParams.get('code_challenge'));
  assert.equal(authorizationUrl.searchParams.has('code_verifier'), false);
  assert.equal(authorizationUrl.searchParams.get('redirect_uri'), CLIENT_ENV.GOOGLE_OAUTH_REDIRECT_URI);

  const callback = new URL(connector.redirectUri);
  callback.searchParams.set('state', 'not-the-issued-state');
  callback.searchParams.set('code', 'test-auth-code');
  await assert.rejects(connector.completeAuthorization(callback), (error) => error.status === 400);
  assert.equal(tokenRequests, 0, 'invalid OAuth state must be rejected before exchanging the code');

  const granted = await authorize(connector);
  assert.deepEqual(granted.scopes, [GOOGLE_CONNECTOR_SCOPES[0]]);
  assert.deepEqual(granted.capabilities, ['google_calendar.list', 'google_calendar.create']);
  await assert.rejects(connector.listTasks(), (error) => error.status === 403);
  assert.equal(apiRequests, 0, 'an ungranted Tasks scope must not issue an API call');
});

test('Google API refreshes once after 401 and limits calendar reads and returned fields', async () => {
  const apiCalls = [];
  let tokenCalls = 0;
  const connector = new GoogleWorkspaceConnector({
    env: CLIENT_ENV,
    fetchImpl: async (url, init) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        tokenCalls++;
        const body = new URLSearchParams(init.body);
        if (body.get('grant_type') === 'authorization_code') return jsonResponse({
          access_token: 'access-before-refresh', refresh_token: 'refresh-token', expires_in: 3600,
          scope: GOOGLE_CONNECTOR_SCOPES.join(' ')
        });
        assert.equal(body.get('grant_type'), 'refresh_token');
        assert.equal(body.get('refresh_token'), 'refresh-token');
        return jsonResponse({ access_token: 'access-after-refresh', expires_in: 3600 });
      }
      apiCalls.push({ url: new URL(url), authorization: new Headers(init.headers).get('authorization') });
      if (apiCalls.length === 1) return jsonResponse({ error: { message: 'Expired access token' } }, 401);
      return jsonResponse({ items: [{ id: 'event-1', summary: 'Planning', start: { dateTime: '2026-11-01T09:00:00Z' }, end: { dateTime: '2026-11-01T10:00:00Z' }, secretInternalField: 'must not escape' }] });
    }
  });
  await authorize(connector);
  const events = await connector.listCalendarEvents();
  assert.equal(tokenCalls, 2);
  assert.equal(apiCalls.length, 2);
  assert.equal(apiCalls[0].authorization, 'Bearer access-before-refresh');
  assert.equal(apiCalls[1].authorization, 'Bearer access-after-refresh');
  assert.equal(apiCalls[0].url.pathname, '/calendar/v3/calendars/primary/events');
  assert.equal(apiCalls[0].url.searchParams.get('maxResults'), '100');
  assert.equal(apiCalls[0].url.searchParams.get('singleEvents'), 'true');
  assert.deepEqual(events, [{
    id: 'event-1', summary: 'Planning', start: '2026-11-01T09:00:00Z', end: '2026-11-01T10:00:00Z',
    location: '', description: '', status: 'confirmed', htmlLink: null
  }]);
});

test('Google API retries 429 responses at a bounded delay and stops after three attempts', async () => {
  const waits = [];
  let apiCalls = 0;
  const connector = new GoogleWorkspaceConnector({
    env: CLIENT_ENV,
    wait: async (ms) => waits.push(ms),
    fetchImpl: async (url) => {
      if (url === 'https://oauth2.googleapis.com/token') return jsonResponse({
        access_token: 'access-token', refresh_token: 'refresh-token', expires_in: 3600,
        scope: GOOGLE_CONNECTOR_SCOPES.join(' ')
      });
      apiCalls++;
      if (apiCalls < 3) return jsonResponse({ error: { message: 'Slow down' } }, 429, { 'retry-after': '30' });
      return jsonResponse({ items: [] });
    }
  });
  await authorize(connector);
  assert.deepEqual(await connector.listCalendarEvents(), []);
  assert.equal(apiCalls, 3);
  assert.deepEqual(waits, [1500, 1500], 'Retry-After is capped at 1.5 seconds per attempt');

  apiCalls = 0;
  connector.fetch = async (url) => {
    if (url === 'https://oauth2.googleapis.com/token') return jsonResponse({ access_token: 'access-token', expires_in: 3600 });
    apiCalls++;
    return jsonResponse({ error: { message: 'Still limited' } }, 429, { 'retry-after': '0' });
  };
  await assert.rejects(connector.listCalendarEvents(), (error) => error.status === 429 && error.retryable === true);
  assert.equal(apiCalls, 3, 'the connector must stop after the configured retry budget');
});

test('Google writes are bounded, use stable event IDs, and recover duplicate calendar creation by read-back', async () => {
  const requests = [];
  const connector = new GoogleWorkspaceConnector({
    env: CLIENT_ENV,
    fetchImpl: async (url, init) => {
      if (url === 'https://oauth2.googleapis.com/token') return jsonResponse({
        access_token: 'access-token', refresh_token: 'refresh-token', expires_in: 3600,
        scope: GOOGLE_CONNECTOR_SCOPES.join(' ')
      });
      requests.push({ url: new URL(url), method: init.method, body: init.body ? JSON.parse(init.body) : null });
      if (init.method === 'POST') return jsonResponse({ error: { message: 'Already exists' } }, 409);
      if (init.method === 'GET' && requests.length === 2) return jsonResponse({
        id: requests[0].body.id, summary: requests[0].body.summary, start: requests[0].body.start,
        end: requests[0].body.end, status: 'confirmed'
      });
      return jsonResponse({ id: 'task-1', title: 'Review', status: 'completed' });
    }
  });
  await authorize(connector);
  const event = await connector.createCalendarEvent({
    summary: '  Planning session  ', start: '2026-11-01T09:00:00-08:00', end: '2026-11-01T10:00:00-08:00',
    location: 'Office', description: 'Review milestones', unsupported: 'discarded'
  }, 'calendar-invocation-1');
  const eventId = googleCalendarEventId('calendar-invocation-1');
  assert.equal(event.id, eventId);
  assert.equal(event.summary, 'Planning session');
  assert.equal(requests.length, 2, 'a conflict triggers a resource read-back');
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].body.id, eventId);
  assert.equal(requests[0].body.start.dateTime, '2026-11-01T17:00:00.000Z');
  assert.equal(Object.hasOwn(requests[0].body, 'unsupported'), false);
  assert.equal(requests[1].method, 'GET');

  const completed = await connector.completeTask('task-1');
  assert.equal(completed.status, 'completed');
  assert.equal(requests[2].method, 'PATCH');
  assert.equal(requests[2].url.pathname, '/tasks/v1/lists/@default/tasks/task-1');
  assert.deepEqual(requests[2].body, { status: 'completed' });
  await assert.rejects(connector.createCalendarEvent({ summary: 'Bad date', start: 'tomorrow', end: 'next week' }, 'bad-date'), (error) => error.status === 400);
  assert.equal(requests.length, 3, 'invalid event data must be rejected before the provider request');
});

test('Google disconnect invalidates a pending authorization and clears local tokens before remote revocation', async () => {
  let releaseTokenRequest;
  let notifyTokenRequest;
  const tokenRequestStarted = new Promise((resolve) => { notifyTokenRequest = resolve; });
  const connector = new GoogleWorkspaceConnector({
    env: CLIENT_ENV,
    fetchImpl: async (url) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        notifyTokenRequest();
        return new Promise((resolve) => { releaseTokenRequest = resolve; });
      }
      if (url === 'https://oauth2.googleapis.com/revoke') return jsonResponse({});
      return jsonResponse({ items: [] });
    }
  });
  const authorizationUrl = new URL(connector.createAuthorizationUrl());
  const callback = new URL(connector.redirectUri);
  callback.searchParams.set('state', authorizationUrl.searchParams.get('state'));
  callback.searchParams.set('code', 'pending-code');
  const pendingAuthorization = connector.completeAuthorization(callback);
  await tokenRequestStarted;
  await connector.disconnect();
  releaseTokenRequest(jsonResponse({ access_token: 'stale-access', refresh_token: 'stale-refresh', expires_in: 3600, scope: GOOGLE_CONNECTOR_SCOPES.join(' ') }));
  await assert.rejects(pendingAuthorization, (error) => error.status === 409);
  assert.equal(connector.status().connected, false);
  assert.equal(connector.tokens, null);
});

test('assistant calendar connection requests read-only access and preserves account identity and pagination coverage', async () => {
  let pageCount=0;
  const readonly='https://www.googleapis.com/auth/calendar.readonly';
  const connector=new GoogleWorkspaceConnector({env:CLIENT_ENV,fetchImpl:async url=>{
    const address=new URL(url);
    if(address.pathname.endsWith('/calendars/primary'))return jsonResponse({id:'account-a@example.test',timeZone:'UTC'});
    assert.match(address.pathname,/calendars\/account-a%40example.test\/events/);
    pageCount++;
    return jsonResponse(pageCount===1?{items:[{id:'event1',summary:'Meeting',start:{dateTime:'2026-11-01T09:00:00Z'},end:{dateTime:'2026-11-01T10:00:00Z'}}],nextPageToken:'page2'}:{items:[]});
  }});
  const url=new URL(connector.createAuthorizationUrl({readOnly:true}));
  assert.equal(url.searchParams.get('scope'),readonly);
  connector.tokens={accessToken:'synthetic-access',refreshToken:'synthetic-refresh',expiresAt:Date.now()+3600000,scopes:[readonly]};
  assert.deepEqual(connector.status().capabilities,['google_calendar.list']);
  const result=await connector.readCalendarWindow({start_at:'2026-11-01T00:00:00Z',end_at:'2026-11-02T00:00:00Z'});
  assert.equal(pageCount,2);assert.equal(result.completeness,'complete');assert.equal(result.account_id,'account-a@example.test');assert.equal(result.container_id,'account-a@example.test');assert.equal(result.events.length,1);
  await assert.rejects(connector.createCalendarEvent({summary:'Must not write'},'request_readonly'),/scope|authoriz|permission/i);
});

test('bounded calendar paging reports partial rather than a complete empty result', async () => {
  const connector=new GoogleWorkspaceConnector({env:CLIENT_ENV,fetchImpl:async url=>{
    if(new URL(url).pathname.endsWith('/calendars/primary'))return jsonResponse({id:'account-b@example.test'});
    return jsonResponse({items:[],nextPageToken:'another-page'});
  }});
  connector.tokens={accessToken:'synthetic-access',refreshToken:'synthetic-refresh',expiresAt:Date.now()+3600000,scopes:['https://www.googleapis.com/auth/calendar.readonly']};
  const result=await connector.readCalendarWindow({start_at:'2026-11-01T00:00:00Z',end_at:'2026-11-02T00:00:00Z',maxPages:1});
  assert.equal(result.completeness,'partial');
});
