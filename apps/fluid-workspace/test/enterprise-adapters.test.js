import test from 'node:test';
import assert from 'node:assert/strict';
import { GoogleDriveConnector, Microsoft365Connector } from '../connectors/enterprise-adapters.js';

const common = { SPACE_MANGO_GOOGLE_DRIVE_CLIENT_ID: 'drive-client', SPACE_MANGO_GOOGLE_DRIVE_CLIENT_SECRET: 'drive-secret', SPACE_MANGO_GOOGLE_DRIVE_REDIRECT_URI: 'http://localhost:8766/oauth/google-drive/callback', SPACE_MANGO_MICROSOFT_365_CLIENT_ID: 'graph-client', SPACE_MANGO_MICROSOFT_365_CLIENT_SECRET: 'graph-secret', SPACE_MANGO_MICROSOFT_365_REDIRECT_URI: 'http://localhost:8766/oauth/microsoft-365/callback', NODE_ENV: 'test' };

function response(body, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }); }

test('Google Drive and Microsoft 365 OAuth use PKCE and reject mismatched state', async () => {
  for (const [Ctor, scope] of [[GoogleDriveConnector, 'https://www.googleapis.com/auth/drive.metadata.readonly'], [Microsoft365Connector, 'Calendars.Read']]) {
    const calls = [];
    const connector = new Ctor({ env: common, fetchImpl: async (url, init) => { calls.push({ url: String(url), init }); return response({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600, scope }); } });
    const auth = new URL(connector.createAuthorizationUrl());
    assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(auth.searchParams.get('code_challenge'));
    assert.equal(auth.searchParams.has('code_verifier'), false);
    const bad = new URL(connector.redirectUri); bad.searchParams.set('state', 'wrong'); bad.searchParams.set('code', 'test');
    await assert.rejects(connector.completeAuthorization(bad), (error) => error.code === 'OAUTH_STATE_INVALID');
    const callback = new URL(connector.redirectUri); callback.searchParams.set('state', auth.searchParams.get('state')); callback.searchParams.set('code', 'test');
    await connector.completeAuthorization(callback);
    assert.ok(new URLSearchParams(calls[0].init.body).get('code_verifier'));
    assert.ok(connector.status().connected);
  }
});

test('Google Drive and Microsoft 365 expose bounded read operations only after the relevant scope is granted', async () => {
  const seen = [];
  const connector = new GoogleDriveConnector({ env: common, fetchImpl: async (url, init) => {
    if (String(url).includes('/token')) return response({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.metadata.readonly' });
    seen.push({ url: String(url), auth: new Headers(init.headers).get('authorization') });
    return response({ files: [{ id: 'f1', name: 'Plan', mimeType: 'text/plain', extra: 'omit' }] });
  } });
  await connector.execute('google_drive.files.list').catch((error) => assert.equal(error.code, 'CONNECTOR_SCOPE_REQUIRED'));
  const auth = new URL(connector.createAuthorizationUrl());
  const callback = new URL(connector.redirectUri); callback.searchParams.set('state', auth.searchParams.get('state')); callback.searchParams.set('code', 'test');
  await connector.completeAuthorization(callback);
  assert.deepEqual(await connector.execute('google_drive.files.list'), { files: [{ id: 'f1', name: 'Plan', mimeType: 'text/plain', modifiedTime: undefined, webViewLink: undefined }], nextPageToken: null });
  assert.match(seen[0].url, /pageSize=50/);
  assert.equal(seen[0].auth, 'Bearer access');
  await assert.rejects(connector.execute('google_drive.files.delete'), (error) => error.code === 'CONNECTOR_ACTION_UNAVAILABLE');

  const graph = new Microsoft365Connector({ env: common, fetchImpl: async (url, init) => {
    if (String(url).includes('/token')) return response({ access_token: 'graph-access', refresh_token: 'graph-refresh', expires_in: 3600, scope: 'Calendars.Read' });
    return response({ value: [{ id: 'e1', subject: 'Planning', start: { dateTime: '2026-11-20T10:00:00Z' }, end: { dateTime: '2026-11-20T11:00:00Z' }, webLink: 'https://example.test/event', privateNotes: 'omit' }] });
  } });
  const graphAuth = new URL(graph.createAuthorizationUrl());
  const graphCallback = new URL(graph.redirectUri); graphCallback.searchParams.set('state', graphAuth.searchParams.get('state')); graphCallback.searchParams.set('code', 'test');
  await graph.completeAuthorization(graphCallback);
  assert.deepEqual(await graph.execute('microsoft365.calendar.list'), { events: [{ id: 'e1', subject: 'Planning', start: '2026-11-20T10:00:00Z', end: '2026-11-20T11:00:00Z', webLink: 'https://example.test/event' }], nextPage: null });
});
