import { createHash, randomBytes } from 'node:crypto';

const TTL = 10 * 60_000;
const DEFINITIONS = Object.freeze({
  airtable: {
    provider: 'airtable', env: 'AIRTABLE', redirectPath: '/oauth/airtable/callback',
    authorizeUrl: 'https://airtable.com/oauth2/v1/authorize', tokenUrl: 'https://airtable.com/oauth2/v1/token',
    scopes: ['schema.bases:read'], capability: 'airtable.bases.list',
    tokenAuth: 'basic', tokenFormat: 'form',
  },
  hubspot: {
    provider: 'hubspot', env: 'HUBSPOT', redirectPath: '/oauth/hubspot/callback',
    authorizeUrl: 'https://app.hubspot.com/oauth/authorize', tokenUrl: 'https://api.hubspot.com/oauth/2026-03/token',
    scopes: ['crm.objects.contacts.read'], capability: 'hubspot.contacts.list',
    tokenAuth: 'body', tokenFormat: 'form',
  },
  zoom: {
    provider: 'zoom', env: 'ZOOM', redirectPath: '/oauth/zoom/callback',
    authorizeUrl: 'https://zoom.us/oauth/authorize', tokenUrl: 'https://zoom.us/oauth/token',
    scopes: ['meeting:read'], capability: 'zoom.meetings.list',
    tokenAuth: 'basic', tokenFormat: 'form',
  },
  jira: {
    provider: 'jira', env: 'JIRA', redirectPath: '/oauth/jira/callback',
    authorizeUrl: 'https://auth.atlassian.com/authorize', tokenUrl: 'https://auth.atlassian.com/oauth/token',
    scopes: ['read:jira-work', 'offline_access'], capability: 'jira.issues.search',
    tokenAuth: 'body', tokenFormat: 'json', pkce: false,
  },
});

function failure(message, status = 502, code) {
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}

function parseScopes(value) {
  if (Array.isArray(value)) return value.filter((scope) => typeof scope === 'string');
  return typeof value === 'string' ? value.split(/[ ,]+/).filter(Boolean) : [];
}

function asString(value, max = 500) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function project(provider, value) {
  if (provider === 'airtable') {
    return { bases: (Array.isArray(value.bases) ? value.bases : []).slice(0, 100).map((base) => ({ id: asString(base.id, 128), name: asString(base.name, 256), permissionLevel: asString(base.permissionLevel, 64) })) };
  }
  if (provider === 'hubspot') {
    return {
      contacts: (Array.isArray(value.results) ? value.results : []).slice(0, 100).map((contact) => ({
        id: asString(contact.id, 128),
        email: asString(contact.properties?.email, 320),
        firstName: asString(contact.properties?.firstname, 200),
        lastName: asString(contact.properties?.lastname, 200),
        createdAt: asString(contact.createdAt, 64),
      })),
      ...(typeof value.paging?.next?.after === 'string' ? { next: value.paging.next.after.slice(0, 256) } : {}),
    };
  }
  if (provider === 'zoom') {
    return { meetings: (Array.isArray(value.meetings) ? value.meetings : []).slice(0, 100).map((meeting) => ({
      id: asString(String(meeting.id ?? ''), 64), topic: asString(meeting.topic, 300), startTime: asString(meeting.start_time, 64),
      duration: Number.isFinite(meeting.duration) ? meeting.duration : null, status: asString(meeting.status, 64),
    })) };
  }
  return {
    issues: (Array.isArray(value.issues) ? value.issues : []).slice(0, 100).map((issue) => ({
      id: asString(issue.id, 128), key: asString(issue.key, 128), summary: asString(issue.fields?.summary, 1000),
      status: asString(issue.fields?.status?.name, 128), issueType: asString(issue.fields?.issuetype?.name, 128),
      assignee: asString(issue.fields?.assignee?.displayName, 200), updated: asString(issue.fields?.updated, 64),
    })),
    total: Number.isFinite(value.total) ? Math.max(0, value.total) : 0,
  };
}

export class BusinessOAuthConnector {
  constructor(provider, { env = process.env, fetchImpl = globalThis.fetch, clock = () => Date.now(), wait: _wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
    const definition = DEFINITIONS[provider];
    if (!definition) throw new TypeError(`Unsupported business connector: ${provider}`);
    this.definition = definition;
    this.provider = provider;
    this.env = env;
    this.clientId = env[`SPACE_MANGO_${definition.env}_CLIENT_ID`] || '';
    this.clientSecret = env[`SPACE_MANGO_${definition.env}_CLIENT_SECRET`] || '';
    this.redirectUri = env[`SPACE_MANGO_${definition.env}_REDIRECT_URI`] || `http://localhost:${env.PORT || 8766}${definition.redirectPath}`;
    this.fetch = fetchImpl;
    this.clock = clock;
    this.pendingStates = new Map();
    this.tokens = null;
    this.generation = 0;
    this.refreshTask = null;
  }

  get configured() {
    if (!this.clientId || !this.clientSecret) return false;
    try {
      const redirect = new URL(this.redirectUri);
      return redirect.pathname === this.definition.redirectPath && !redirect.search && !redirect.hash && !redirect.username && !redirect.password &&
        (this.env.NODE_ENV !== 'production' || redirect.protocol === 'https:' && this.env.FLUID_PUBLIC_ORIGIN && redirect.origin === this.env.FLUID_PUBLIC_ORIGIN);
    } catch { return false; }
  }

  status() {
    const granted = new Set(this.tokens?.scopes || []);
    const scopesPresent = this.definition.scopes.every((scope) => granted.has(scope));
    const needsCloud = this.provider !== 'jira' || (this.tokens?.resources?.length || 0) > 0;
    const connected = this.configured && Boolean(this.tokens?.accessToken || this.tokens?.refreshToken) && scopesPresent && needsCloud;
    return { provider: this.provider, configured: this.configured, connected, capabilities: connected ? [this.definition.capability] : [] };
  }

  createAuthorizationUrl() {
    if (!this.configured) throw failure(`Configure SPACE_MANGO_${this.definition.env}_CLIENT_ID and SPACE_MANGO_${this.definition.env}_CLIENT_SECRET on the host.`, 503, 'CONNECTOR_NOT_CONFIGURED');
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const expiresAt = this.clock() + TTL;
    this.pendingStates.set(state, { verifier, expiresAt });
    for (const [key, pending] of this.pendingStates) if (pending.expiresAt <= this.clock()) this.pendingStates.delete(key);
    while (this.pendingStates.size > 64) this.pendingStates.delete(this.pendingStates.keys().next().value);
    const query = new URLSearchParams({ client_id: this.clientId, redirect_uri: this.redirectUri, response_type: 'code', scope: this.definition.scopes.join(' '), state });
    if (this.definition.pkce !== false) { query.set('code_challenge', challenge); query.set('code_challenge_method', 'S256'); }
    if (this.provider === 'jira') { query.set('audience', 'api.atlassian.com'); query.set('prompt', 'consent'); }
    return `${this.definition.authorizeUrl}?${query}`;
  }

  pendingAuthorization(state) {
    const pending = this.pendingStates.get(state);
    if (!pending || pending.expiresAt <= this.clock()) return null;
    return { verifier: pending.verifier, expiresAt: pending.expiresAt };
  }

  restorePendingAuthorization(state, verifier, expiresAt) {
    if (typeof state !== 'string' || state.length < 32 || typeof verifier !== 'string' || verifier.length < 32 || !Number.isFinite(expiresAt) || expiresAt <= this.clock()) throw failure('Authorization state is invalid or expired.', 400, 'OAUTH_STATE_INVALID');
    this.pendingStates.set(state, { verifier, expiresAt });
  }

  restoreTokens(tokens) {
    if (!tokens) { this.tokens = null; this.generation++; return; }
    if (typeof tokens.accessToken !== 'string' && tokens.accessToken !== null || typeof tokens.refreshToken !== 'string' && tokens.refreshToken !== null || !Number.isFinite(tokens.expiresAt) || !Array.isArray(tokens.scopes) || tokens.scopes.some((scope) => typeof scope !== 'string')) throw failure('Stored connector credentials are invalid. Reconnect the service.', 500, 'CONNECTOR_TOKENS_INVALID');
    this.tokens = { ...tokens, scopes: [...tokens.scopes], ...(Array.isArray(tokens.resources) ? { resources: tokens.resources.map((resource) => ({ id: asString(resource.id, 256), name: asString(resource.name, 256), scopes: parseScopes(resource.scopes) })) } : {}) };
    this.generation++;
  }

  async completeAuthorization(url) {
    const state = url.searchParams.get('state') || '';
    const pending = this.pendingStates.get(state);
    this.pendingStates.delete(state);
    if (!pending || pending.expiresAt <= this.clock()) throw failure('Authorization state is invalid or expired. Start again.', 400, 'OAUTH_STATE_INVALID');
    if (url.searchParams.has('error')) throw failure('Authorization was denied by the provider.', 403, 'OAUTH_DENIED');
    const code = url.searchParams.get('code');
    if (!code || code.length > 4096) throw failure('The provider did not return an authorization code.', 400, 'OAUTH_CODE_MISSING');
    const generation = this.generation;
    const tokens = await this.tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: this.redirectUri, ...(this.definition.pkce === false ? {} : { code_verifier: pending.verifier }) });
    if (generation !== this.generation) throw failure('The connection changed during authorization. Start again.', 409, 'OAUTH_GENERATION_CHANGED');
    const scopes = parseScopes(tokens.scope || tokens.scopes);
    const next = { accessToken: tokens.access_token, refreshToken: tokens.refresh_token || null, expiresAt: this.clock() + Math.max(0, Number(tokens.expires_in) || 0) * 1000, scopes };
    if (typeof next.accessToken !== 'string') throw failure('The provider returned an invalid token response.', 502, 'OAUTH_TOKEN_INVALID');
    if (this.provider === 'jira') {
      next.resources = await this.withAccessToken(next.accessToken, async (accessToken) => {
        const response = await this.fetch('https://api.atlassian.com/oauth/token/accessible-resources', { headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
        if (!response.ok) throw failure('Could not list the Jira sites available to this account.', 502, 'JIRA_RESOURCES_FAILED');
        const resources = await response.json();
        return (Array.isArray(resources) ? resources : []).filter((resource) => typeof resource.id === 'string' && resource.scopes?.includes('read:jira-work')).slice(0, 50).map((resource) => ({ id: resource.id, name: asString(resource.name, 256), scopes: parseScopes(resource.scopes) }));
      });
    }
    this.tokens = next;
    this.generation++;
    if (!this.status().connected) {
      this.tokens = null;
      this.generation++;
      throw failure('The provider did not grant the required read access. Reconnect and approve the requested permission.', 403, 'OAUTH_SCOPE_MISSING');
    }
    return this.status();
  }

  async disconnect() {
    this.tokens = null;
    this.pendingStates.clear();
    this.generation++;
    return this.status();
  }

  async execute(operation, input = {}) {
    const { capability } = this.definition;
    if (!this.status().connected) throw failure(`Connect ${this.provider} and grant its read permission before using this action.`, 403, 'CONNECTOR_NOT_CONNECTED');
    if (operation !== capability) throw failure(`Unsupported ${this.provider} operation.`, 400, 'CONNECTOR_OPERATION_UNSUPPORTED');
    const query = new URLSearchParams();
    let endpoint;
    if (this.provider === 'airtable') {
      endpoint = 'https://api.airtable.com/v0/meta/bases?pageSize=100';
    } else if (this.provider === 'hubspot') {
      const limit = Math.max(1, Math.min(100, Number(input.limit) || 50));
      endpoint = `https://api.hubapi.com/crm/2026-03/objects/contacts?${new URLSearchParams({ limit: String(limit), properties: 'email,firstname,lastname,createdate', archived: 'false', ...(typeof input.after === 'string' && input.after.length <= 256 ? { after: input.after } : {}) })}`;
    } else if (this.provider === 'zoom') {
      endpoint = 'https://api.zoom.us/v2/users/me/meetings?page_size=100&type=upcoming';
    } else {
      const resources = this.tokens.resources || [];
      const siteId = input.siteId || (resources.length === 1 ? resources[0].id : '');
      if (!siteId || !resources.some((resource) => resource.id === siteId)) throw failure('Choose one of the Jira sites authorized for your account.', 400, 'JIRA_SITE_REQUIRED');
      const jql = typeof input.jql === 'string' && input.jql.trim() ? input.jql.trim().slice(0, 1000) : 'ORDER BY updated DESC';
      query.set('jql', jql); query.set('maxResults', String(Math.max(1, Math.min(100, Number(input.limit) || 50))));
      query.set('fields', 'summary,status,issuetype,assignee,updated');
      endpoint = `https://api.atlassian.com/ex/jira/${encodeURIComponent(siteId)}/rest/api/3/search/jql?${query}`;
    }
    const payload = await this.apiRequest(endpoint);
    return project(this.provider, payload);
  }

  async apiRequest(url) {
    let refreshed = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      const accessToken = await this.accessToken();
      const response = await this.fetch(url, { headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
      if (response.status === 401 && !refreshed && this.tokens?.refreshToken) { refreshed = true; this.tokens.expiresAt = 0; continue; }
      if (!response.ok) throw failure(`The ${this.provider} API request failed (${response.status}).`, response.status >= 500 ? 502 : response.status, `${this.provider.toUpperCase()}_API_FAILED`);
      return response.json();
    }
    throw failure(`The ${this.provider} API rejected refreshed credentials. Reconnect the service.`, 401, 'CONNECTOR_TOKEN_REJECTED');
  }

  async accessToken() {
    if (!this.tokens) throw failure('The connector is not connected.', 401, 'CONNECTOR_NOT_CONNECTED');
    if (this.tokens.accessToken && this.tokens.expiresAt > this.clock() + 60_000) return this.tokens.accessToken;
    if (!this.tokens.refreshToken) throw failure('The connector access token expired. Reconnect the service.', 401, 'CONNECTOR_REAUTH_REQUIRED');
    if (!this.refreshTask) {
      const oldRefreshToken = this.tokens.refreshToken;
      const generation = this.generation;
      this.refreshTask = (async () => {
        const refreshed = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: oldRefreshToken });
        if (generation !== this.generation || this.tokens?.refreshToken !== oldRefreshToken) throw failure('The connector changed during token refresh. Retry the action.', 409, 'CONNECTOR_GENERATION_CHANGED');
        this.tokens = { ...this.tokens, accessToken: refreshed.access_token, refreshToken: refreshed.refresh_token || oldRefreshToken, expiresAt: this.clock() + Math.max(0, Number(refreshed.expires_in) || 0) * 1000, scopes: parseScopes(refreshed.scope || refreshed.scopes).length ? parseScopes(refreshed.scope || refreshed.scopes) : this.tokens.scopes };
        return this.tokens.accessToken;
      })();
    }
    try { return await this.refreshTask; }
    finally { this.refreshTask = null; }
  }

  async withAccessToken(token, callback) { return callback(token); }

  async tokenRequest(parameters) {
    const body = new URLSearchParams({ ...parameters, client_id: this.clientId });
    if (this.provider === 'airtable' || this.provider === 'zoom') {
      // Zoom confidential OAuth and Airtable OAuth use HTTP Basic; Jira/HubSpot use body credentials.
      if (this.provider === 'zoom' && !this.clientSecret) body.set('client_id', this.clientId);
    } else {
      body.set('client_secret', this.clientSecret);
    }
    const headers = { accept: 'application/json' };
    if ((this.provider === 'airtable' || this.provider === 'zoom') && this.clientSecret) headers.authorization = `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64')}`;
    if (this.provider === 'jira') headers['content-type'] = 'application/json';
    else headers['content-type'] = 'application/x-www-form-urlencoded';
    const response = await this.fetch(this.definition.tokenUrl, { method: 'POST', headers, body: this.provider === 'jira' ? JSON.stringify({ ...parameters, client_id: this.clientId, client_secret: this.clientSecret }) : body, signal: AbortSignal.timeout(10_000) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw failure(`The ${this.provider} authorization exchange failed (${response.status}).`, 502, `${this.provider.toUpperCase()}_TOKEN_FAILED`);
    return payload;
  }
}

export class AirtableConnector extends BusinessOAuthConnector { constructor(options) { super('airtable', options); } }
export class HubSpotConnector extends BusinessOAuthConnector { constructor(options) { super('hubspot', options); } }
export class ZoomConnector extends BusinessOAuthConnector { constructor(options) { super('zoom', options); } }
export class JiraConnector extends BusinessOAuthConnector { constructor(options) { super('jira', options); } }

export const BUSINESS_CONNECTOR_PROVIDERS = Object.freeze(Object.keys(DEFINITIONS));
