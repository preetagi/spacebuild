import test from 'node:test';
import assert from 'node:assert/strict';
import { AirtableConnector, HubSpotConnector, JiraConnector, ZoomConnector } from '../connectors/business-adapters.js';

const commonScopes = {
  airtable: ['schema.bases:read'],
  hubspot: ['crm.objects.contacts.read'],
  zoom: ['meeting:read'],
  jira: ['read:jira-work', 'offline_access'],
};
const classes = { airtable: AirtableConnector, hubspot: HubSpotConnector, zoom: ZoomConnector, jira: JiraConnector };
const endpoints = {
  airtable: 'https://airtable.com/oauth2/v1/token',
  hubspot: 'https://api.hubspot.com/oauth/2026-03/token',
  zoom: 'https://zoom.us/oauth/token',
  jira: 'https://auth.atlassian.com/oauth/token',
};

function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

function environment(provider) {
  const key = provider.toUpperCase();
  return {
    [`SPACE_MANGO_${key}_CLIENT_ID`]: `${provider}-client-id`,
    [`SPACE_MANGO_${key}_CLIENT_SECRET`]: `${provider}-client-secret-long`,
    [`SPACE_MANGO_${key}_REDIRECT_URI`]: `https://space.example/oauth/${provider}/callback`,
  };
}

function fixture(provider, responseValues = {}) {
  const calls = [];
  const connector = new classes[provider]({
    env: environment(provider), clock: () => 1_000,
    fetchImpl: async (url, init = {}) => {
      calls.push({ url: String(url), init });
      if (url === endpoints[provider]) return json({ access_token: `${provider}-access`, refresh_token: `${provider}-refresh`, expires_in: 3600, scope: commonScopes[provider].join(' '), ...responseValues });
      if (url === 'https://api.atlassian.com/oauth/token/accessible-resources') return json([{ id: 'cloud-1', name: 'Example Jira', scopes: ['read:jira-work'] }]);
      if (provider === 'airtable') return json({ bases: [{ id: 'base-1', name: 'Projects', permissionLevel: 'create' }], internal: 'must not escape' });
      if (provider === 'hubspot') return json({ results: [{ id: 'contact-1', properties: { email: 'person@example.test', firstname: 'Ari', lastname: 'Kim' }, internal: 'must not escape' }], paging: { next: { after: 'page-2' } } });
      if (provider === 'zoom') return json({ meetings: [{ id: 123, topic: 'Planning', start_time: '2026-11-20T10:00:00Z', duration: 25, status: 'waiting', join_url: 'secret-link' }] });
      return json({ issues: [{ id: '11', key: 'OPS-11', fields: { summary: 'Review launch', status: { name: 'Open' }, issuetype: { name: 'Task' }, assignee: { displayName: 'Ari' }, updated: '2026-11-18T10:00:00Z' }, internal: 'must not escape' }], total: 1 });
    },
  });
  return { connector, calls };
}

for (const provider of Object.keys(classes)) {
  test(`${provider} OAuth requires setup and exposes no private fields`, async () => {
    const NotConfigured = new classes[provider]({ env: {} });
    assert.deepEqual(NotConfigured.status(), { provider, configured: false, connected: false, capabilities: [] });
    assert.throws(() => NotConfigured.createAuthorizationUrl(), (error) => error.status === 503);

    const { connector } = fixture(provider);
    assert.deepEqual(Object.keys(connector.status()).sort(), ['capabilities', 'configured', 'connected', 'provider'].sort());
    assert.equal(connector.status().configured, true);
    assert.equal(connector.status().connected, false);
  });

  test(`${provider} OAuth uses state and provider-supported PKCE and rejects a mismatched state`, async () => {
    const { connector, calls } = fixture(provider);
    const authorization = new URL(connector.createAuthorizationUrl());
    assert.equal(authorization.searchParams.get('client_id'), `${provider}-client-id`);
    assert.equal(authorization.searchParams.get('redirect_uri'), `https://space.example/oauth/${provider}/callback`);
    if (provider === 'jira') {
      assert.equal(authorization.searchParams.has('code_challenge'), false, 'Atlassian Jira 3LO does not document/support PKCE');
    } else {
      assert.ok(authorization.searchParams.get('code_challenge'));
      assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
    }
    assert.equal(authorization.searchParams.has('code_verifier'), false);
    await assert.rejects(connector.completeAuthorization(new URL(`https://space.example/oauth/${provider}/callback?state=wrong&code=abc`)), (error) => error.status === 400);
    assert.equal(calls.length, 0);
  });

  test(`${provider} read action is gated until consent and returns a safe projection`, async () => {
    const { connector, calls } = fixture(provider);
    const operation = connector.status().capabilities[0] || ({ airtable: 'airtable.bases.list', hubspot: 'hubspot.contacts.list', zoom: 'zoom.meetings.list', jira: 'jira.issues.search' })[provider];
    await assert.rejects(connector.execute(operation), (error) => error.status === 403);

    const authorization = new URL(connector.createAuthorizationUrl());
    const callback = new URL(`https://space.example/oauth/${provider}/callback`);
    callback.searchParams.set('state', authorization.searchParams.get('state'));
    callback.searchParams.set('code', 'one-time-code');
    await connector.completeAuthorization(callback);
    assert.deepEqual(connector.status().capabilities, [operation]);
    const result = await connector.execute(operation, provider === 'jira' ? { jql: 'project = OPS' } : {});
    assert.ok(result[Object.keys(result)[0]].length > 0);
    assert.equal(JSON.stringify(result).includes('must not escape'), false);
    assert.equal(JSON.stringify(result).includes('secret-link'), false);
    const tokenRequest = calls.find((call) => call.url === endpoints[provider]);
    assert.ok(tokenRequest, 'authorization code exchanged with provider token endpoint');
    assert.equal(tokenRequest.init.body.toString().includes('code_verifier'), provider !== 'jira');
  });
}

test('Jira search requires a site ID from the caller authorized resource set', async () => {
  const { connector } = fixture('jira');
  const authorization = new URL(connector.createAuthorizationUrl());
  const callback = new URL('https://space.example/oauth/jira/callback');
  callback.searchParams.set('state', authorization.searchParams.get('state'));
  callback.searchParams.set('code', 'one-time-code');
  await connector.completeAuthorization(callback);
  await assert.rejects(connector.execute('jira.issues.search', { siteId: 'foreign-cloud' }), (error) => error.code === 'JIRA_SITE_REQUIRED');
});
