import { createHash, randomBytes } from 'node:crypto';

const STATE_TTL_MS = 10 * 60_000;
const MAX_PENDING_STATES = 64;
const OAUTH = Object.freeze({
  slack: {
    id: 'slack', prefix: 'SPACE_MANGO_SLACK', capability: 'slack.conversations.list', scopes: ['channels:read'],
    authorizeUrl: 'https://slack.com/oauth/v2/authorize', tokenUrl: 'https://slack.com/api/oauth.v2.access',
    apiUrl: 'https://slack.com/api/conversations.list', redirectPath: '/oauth/slack/callback', pkce: true,
  },
  notion: {
    id: 'notion', prefix: 'SPACE_MANGO_NOTION', capability: 'notion.search', scopes: [],
    authorizeUrl: 'https://api.notion.com/v1/oauth/authorize', tokenUrl: 'https://api.notion.com/v1/oauth/token', pkce: false,
    apiUrl: 'https://api.notion.com/v1/search', redirectPath: '/oauth/notion/callback',
  },
  linear: {
    id: 'linear', prefix: 'SPACE_MANGO_LINEAR', capability: 'linear.issues.list', scopes: ['read'],
    authorizeUrl: 'https://linear.app/oauth/authorize', tokenUrl: 'https://api.linear.app/oauth/token',
    apiUrl: 'https://api.linear.app/graphql', redirectPath: '/oauth/linear/callback', pkce: true,
  },
});

function fail(message, status, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}

function responseError(provider, status) {
  return fail(`${provider} returned an unsuccessful response.`, status);
}

function parseScopes(value) {
  if (Array.isArray(value)) return value.filter((scope) => typeof scope === 'string');
  return typeof value === 'string' ? value.split(/[ ,]+/).filter(Boolean) : [];
}

function safeText(value, max = 500) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function titleForNotion(page) {
  const properties = page?.properties || {};
  for (const property of Object.values(properties)) {
    if (property?.type === 'title' && Array.isArray(property.title)) {
      return property.title.map((part) => part.plain_text || '').join('').slice(0, 500);
    }
  }
  return Array.isArray(page?.title) ? page.title.map((part) => part.plain_text || '').join('').slice(0, 500) : '';
}

class ReadOnlyOAuthConnector {
  constructor(provider, { env = process.env, fetchImpl = globalThis.fetch, clock = () => Date.now() } = {}) {
    this.spec = OAUTH[provider];
    if (!this.spec) throw new TypeError(`Unknown provider: ${provider}`);
    this.provider = provider;
    this.env = env;
    this.clientId = env[`${this.spec.prefix}_CLIENT_ID`] || '';
    this.clientSecret = env[`${this.spec.prefix}_CLIENT_SECRET`] || '';
    const defaultRedirect = `http://localhost:${env.PORT || 8766}${this.spec.redirectPath}`;
    this.redirectUri = env[`${this.spec.prefix}_REDIRECT_URI`] || defaultRedirect;
    this.fetch = fetchImpl;
    this.clock = clock;
    this.pendingStates = new Map();
    this.tokens = null;
    this.generation = 0;
    this.refreshPromise = null;
    this.productionOrigin = env.FLUID_PUBLIC_ORIGIN || '';
  }

  get configured() {
    if (!this.clientId || !this.clientSecret) return false;
    try {
      const redirect = new URL(this.redirectUri);
      return redirect.pathname === this.spec.redirectPath && !redirect.search && !redirect.hash && !redirect.username && !redirect.password &&
        (this.env.NODE_ENV !== 'production' || redirect.protocol === 'https:' && this.productionOrigin && redirect.origin === this.productionOrigin);
    } catch { return false; }
  }

  status() {
    const caps = this.availableCapabilities();
    return { provider: this.provider, configured: this.configured, connected: caps.length > 0, capabilities: caps };
  }

  availableCapabilities() {
    if (!this.configured || !this.tokens?.accessToken || this.tokens.expiresAt <= this.clock() && !this.tokens.refreshToken) return [];
    const scopes = new Set(this.tokens.scopes || []);
    if (this.provider === 'notion') return [this.spec.capability];
    return this.spec.scopes.every((scope) => scopes.has(scope)) ? [this.spec.capability] : [];
  }

  createAuthorizationUrl() {
    if (!this.configured) throw fail(`Configure ${this.spec.prefix}_CLIENT_ID and ${this.spec.prefix}_CLIENT_SECRET on the host first.`, 503);
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = this.spec.pkce ? createHash('sha256').update(verifier).digest('base64url') : null;
    this.pendingStates.set(state, { verifier, expiresAt: this.clock() + STATE_TTL_MS });
    for (const [key, pending] of this.pendingStates) if (pending.expiresAt <= this.clock()) this.pendingStates.delete(key);
    while (this.pendingStates.size > MAX_PENDING_STATES) this.pendingStates.delete(this.pendingStates.keys().next().value);
    const url = new URL(this.spec.authorizeUrl);
    url.searchParams.set('client_id', this.clientId);
    url.searchParams.set('redirect_uri', this.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('state', state);
    if (this.spec.pkce) {
      url.searchParams.set('code_challenge', challenge);
      url.searchParams.set('code_challenge_method', 'S256');
    }
    if (this.provider === 'slack') {
      // A user token keeps each collaborator's Slack access tied to the person
      // who authorized it. Slack disallows bot scopes on a localhost redirect
      // when PKCE is enabled, so request this minimal scope as a user scope.
      url.searchParams.set('user_scope', this.spec.scopes.join(','));
    } else if (this.provider === 'linear') {
      url.searchParams.set('scope', this.spec.scopes.join(','));
      url.searchParams.set('actor', 'user');
    } else {
      // Notion exposes content access as integration capabilities configured in
      // the Notion developer console rather than a standard OAuth scope string.
      url.searchParams.set('owner', 'user');
    }
    return url.toString();
  }

  pendingAuthorization(state) {
    const pending = this.pendingStates.get(state);
    if (!pending || pending.expiresAt <= this.clock()) return null;
    return { verifier: pending.verifier, expiresAt: pending.expiresAt };
  }

  restorePendingAuthorization(state, verifier, expiresAt) {
    if (typeof state !== 'string' || !state || typeof verifier !== 'string' || !verifier || !Number.isFinite(expiresAt) || expiresAt <= this.clock()) {
      throw fail(`${this.provider} authorization state is invalid or expired.`, 400);
    }
    this.pendingStates.set(state, { verifier, expiresAt });
  }

  restoreTokens(tokens) {
    if (!tokens) { this.tokens = null; this.generation++; return; }
    if (typeof tokens.accessToken !== 'string' || !(tokens.refreshToken === null || typeof tokens.refreshToken === 'string') || !Number.isFinite(tokens.expiresAt) || !Array.isArray(tokens.scopes) || tokens.scopes.some((scope) => typeof scope !== 'string')) {
      throw fail(`Stored ${this.provider} credentials are invalid. Reconnect ${this.provider}.`, 500);
    }
    this.tokens = { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAt, scopes: [...tokens.scopes] };
    this.generation++;
  }

  async completeAuthorization(callbackUrl) {
    const state = callbackUrl.searchParams.get('state') || '';
    const pending = this.pendingStates.get(state);
    this.pendingStates.delete(state);
    if (!pending || pending.expiresAt <= this.clock()) throw fail(`${this.provider} authorization state is invalid or expired.`, 400);
    if (callbackUrl.searchParams.has('error')) throw fail(`${this.provider} authorization was denied.`, 403);
    const code = callbackUrl.searchParams.get('code');
    if (!code || code.length > 4096) throw fail(`${this.provider} did not return an authorization code.`, 400);
    const generation = this.generation;
    const tokens = await this.exchangeCode(code, pending.verifier);
    if (generation !== this.generation) throw fail(`${this.provider} connection changed during authorization. Retry connecting.`, 409);
    const accessToken = this.provider === 'slack' ? tokens.authed_user?.access_token || tokens.access_token : tokens.access_token;
    if (typeof accessToken !== 'string' || !accessToken) throw fail(`${this.provider} returned an invalid access token.`, 502);
    const scopes = this.actualScopes(tokens);
    const expiresIn = this.provider === 'slack' ? tokens.authed_user?.expires_in ?? tokens.expires_in : tokens.expires_in;
    const expiry = Math.max(0, Number(expiresIn) || 0);
    this.tokens = {
      accessToken,
      refreshToken: typeof (this.provider === 'slack' ? tokens.authed_user?.refresh_token || tokens.refresh_token : tokens.refresh_token) === 'string'
        ? (this.provider === 'slack' ? tokens.authed_user?.refresh_token || tokens.refresh_token : tokens.refresh_token) : null,
      expiresAt: expiry ? this.clock() + expiry * 1000 : Number.MAX_SAFE_INTEGER,
      scopes,
    };
    if (this.provider !== 'slack' && !this.tokens.refreshToken) {
      this.tokens = null;
      this.generation++;
      throw fail(`${this.provider} did not return a refresh token. Reconnect and approve the requested access.`, 403);
    }
    this.generation++;
    if (!this.status().connected) {
      this.tokens = null;
      this.generation++;
      throw fail(`${this.provider} did not grant the permissions required for its read action. Check the integration's configured capabilities and reconnect.`, 403);
    }
    return this.status();
  }

  actualScopes(tokens) {
    if (this.provider === 'notion') return this.spec.scopes;
    const scopes = parseScopes(this.provider === 'slack' ? tokens.authed_user?.scope || tokens.scope : tokens.scope);
    if (this.provider === 'slack' && !scopes.length) return [];
    return scopes;
  }

  async exchangeCode(code, verifier) {
    let response;
    try {
      if (this.provider === 'notion') {
        response = await this.fetch(this.spec.tokenUrl, {
          method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64')}`, 'content-type': 'application/json' },
          // Notion's documented OAuth flow has state but no PKCE parameters.
          body: JSON.stringify({ grant_type: 'authorization_code', code, redirect_uri: this.redirectUri }),
          signal: AbortSignal.timeout(10_000),
        });
      } else {
        const body = new URLSearchParams({ code, client_id: this.clientId, redirect_uri: this.redirectUri, grant_type: 'authorization_code', code_verifier: verifier });
        // Both Slack PKCE and Linear PKCE use the verifier at the token exchange.
        // Slack specifically requires PKCE exchanges to omit the client secret.
        if (this.provider === 'linear') body.set('client_secret', this.clientSecret);
        response = await this.fetch(this.spec.tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(10_000) });
      }
    } catch (cause) {
      if (cause?.name === 'TimeoutError') throw fail(`${this.provider} token service timed out.`, 502, { retryable: true });
      if (cause?.status) throw cause;
      throw fail(`${this.provider} token service could not be reached.`, 502, { retryable: true });
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw responseError(this.provider, response.status);
    if (this.provider === 'slack' && data.ok !== true) throw fail(`${this.provider} rejected the authorization.`, 502);
    return data;
  }

  async disconnect() {
    this.tokens = null;
    this.pendingStates.clear();
    this.generation++;
    return this.status();
  }

  async execute(operation, input = {}) {
    if (operation !== this.spec.capability) throw fail(`Operation ${operation} is not available from ${this.provider}.`, 403);
    if (!this.status().capabilities.includes(operation)) throw fail(`Connect ${this.provider} and grant its read permission first.`, 403);
    const query = typeof input.query === 'string' ? input.query.trim().slice(0, 200) : '';
    await this.getAccessToken();
    const generation = this.generation;
    const result = this.provider === 'slack' ? await this.listSlackConversations(input)
      : this.provider === 'notion' ? await this.searchNotion(query)
        : await this.listLinearIssues(input);
    if (generation !== this.generation) throw fail(`${this.provider} connection changed during the read. Retry the action.`, 409);
    return result;
  }

  async apiRequest(url, init = {}) {
    const accessToken = await this.getAccessToken();
    const headers = new Headers(init.headers || {});
    headers.set('authorization', `Bearer ${accessToken}`);
    let response;
    try { response = await this.fetch(url, { ...init, headers, signal: AbortSignal.timeout(10_000) }); }
    catch { throw fail(`${this.provider} API could not be reached.`, 502, { retryable: true }); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw responseError(this.provider, response.status);
    if (this.provider === 'slack' && data.ok !== true) throw fail(`${this.provider} API rejected the read.`, 502);
    if (this.provider === 'linear' && Array.isArray(data.errors) && data.errors.length) throw fail(`${this.provider} API rejected the read.`, 502);
    return data;
  }

  async getAccessToken() {
    if (!this.tokens?.accessToken) throw fail(`Reconnect ${this.provider} to continue.`, 401);
    if (this.tokens.expiresAt <= this.clock() && !this.tokens.refreshToken) throw fail(`Reconnect ${this.provider}; its access token has expired.`, 401);
    if (this.tokens.expiresAt > this.clock() + 60_000) return this.tokens.accessToken;
    if (!this.tokens.refreshToken) throw fail(`Reconnect ${this.provider}; its access token has expired.`, 401);
    if (!this.refreshPromise) this.refreshPromise = this.refreshAccessToken();
    try { return await this.refreshPromise; }
    finally { this.refreshPromise = null; }
  }

  async refreshAccessToken() {
    const before = this.tokens;
    const generation = this.generation;
    let response;
    const common = { grant_type: 'refresh_token', refresh_token: before.refreshToken };
    try {
      if (this.provider === 'notion') {
        response = await this.fetch(this.spec.tokenUrl, {
          method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64')}`, 'content-type': 'application/json' },
          body: JSON.stringify(common), signal: AbortSignal.timeout(10_000),
        });
      } else {
        const body = new URLSearchParams({ ...common, client_id: this.clientId });
        if (this.provider === 'linear') body.set('client_secret', this.clientSecret);
        response = await this.fetch(this.spec.tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(10_000) });
      }
    } catch { throw fail(`${this.provider} token refresh could not be reached.`, 502, { retryable: true }); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok || this.provider === 'slack' && data.ok !== true) throw responseError(this.provider, response.status || 502);
    if (generation !== this.generation || this.tokens?.refreshToken !== before.refreshToken) throw fail(`${this.provider} connection changed during token refresh. Retry the action.`, 409);
    if (typeof data.access_token !== 'string' || !data.access_token) throw fail(`${this.provider} returned an invalid refreshed token.`, 502);
    const refreshedAccessToken = this.provider === 'slack' ? data.authed_user?.access_token || data.access_token : data.access_token;
    if (typeof refreshedAccessToken !== 'string' || !refreshedAccessToken) throw fail(`${this.provider} returned an invalid refreshed token.`, 502);
    const refreshToken = typeof data.refresh_token === 'string' && data.refresh_token ? data.refresh_token : before.refreshToken;
    this.tokens = {
      ...before,
      accessToken: refreshedAccessToken,
      refreshToken,
      expiresAt: this.clock() + Math.max(1, Number(data.expires_in) || 3600) * 1000,
      scopes: parseScopes(data.scope).length ? parseScopes(data.scope) : before.scopes,
    };
    this.generation++;
    return this.tokens.accessToken;
  }

  async listSlackConversations(input) {
    const limit = Math.min(100, Math.max(1, Number.isInteger(input.limit) ? input.limit : 100));
    const url = new URL(this.spec.apiUrl);
    url.searchParams.set('limit', String(limit));
    url.searchParams.set('exclude_archived', 'true');
    const data = await this.apiRequest(url);
    return (Array.isArray(data.channels) ? data.channels : []).slice(0, limit).map((channel) => ({
      id: safeText(channel.id, 128), name: safeText(channel.name, 200), is_private: channel.is_private === true,
      is_archived: channel.is_archived === true, num_members: Number.isFinite(channel.num_members) ? channel.num_members : null,
    }));
  }

  async searchNotion(query) {
    const data = await this.apiRequest(this.spec.apiUrl, {
      method: 'POST', headers: { 'content-type': 'application/json', 'notion-version': '2022-06-28' },
      body: JSON.stringify({ page_size: 50, ...(query ? { query } : {}), filter: { property: 'object', value: 'page' } }),
    });
    return (Array.isArray(data.results) ? data.results : []).slice(0, 50).map((page) => ({
      id: safeText(page.id, 128), title: titleForNotion(page), url: safeText(page.url, 2_000),
      last_edited_time: safeText(page.last_edited_time, 64),
    }));
  }

  async listLinearIssues(input) {
    const limit = Math.min(100, Math.max(1, Number.isInteger(input.limit) ? input.limit : 50));
    const data = await this.apiRequest(this.spec.apiUrl, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'query SpaceMangoIssues($first: Int!) { issues(first: $first, orderBy: updatedAt) { nodes { id identifier title description url updatedAt state { name } } } }', variables: { first: limit } }),
    });
    const nodes = Array.isArray(data.data?.issues?.nodes) ? data.data.issues.nodes : [];
    return nodes.slice(0, limit).map((issue) => ({
      id: safeText(issue.id, 128), identifier: safeText(issue.identifier, 64), title: safeText(issue.title, 500),
      description: safeText(issue.description, 2_000), url: safeText(issue.url, 2_000), updated_at: safeText(issue.updatedAt, 64), state: safeText(issue.state?.name, 100),
    }));
  }
}

export class SlackConnector extends ReadOnlyOAuthConnector {
  constructor(options) { super('slack', options); }
}

export class NotionConnector extends ReadOnlyOAuthConnector {
  constructor(options) { super('notion', options); }
}

export class LinearConnector extends ReadOnlyOAuthConnector {
  constructor(options) { super('linear', options); }
}
