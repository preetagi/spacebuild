import { createHash, randomBytes } from 'node:crypto';

const STATE_TTL_MS = 10 * 60_000;
const MAX_PENDING_STATES = 64;
const PROVIDERS = Object.freeze({
  github: {
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    apiBase: 'https://api.github.com',
    callbackPath: '/oauth/github/callback',
    // No OAuth scope keeps this adapter to public repository metadata. GitHub's
    // classic `public_repo` scope also permits writes, so it is intentionally not requested.
    scopes: [],
    capability: 'github.repositories.list',
  },
  dropbox: {
    authorizeUrl: 'https://www.dropbox.com/oauth2/authorize',
    tokenUrl: 'https://api.dropboxapi.com/oauth2/token',
    apiBase: 'https://api.dropboxapi.com/2',
    callbackPath: '/oauth/dropbox/callback',
    // Metadata only; no file-content or write scopes.
    scopes: ['files.metadata.read'],
    capability: 'dropbox.files.list',
  },
  trello: {
    authorizeUrl: 'https://auth.atlassian.com/authorize',
    tokenUrl: 'https://auth.atlassian.com/oauth/token',
    apiBase: 'https://api.trello.com/1',
    callbackPath: '/oauth/trello/callback',
    // Confidential Trello OAuth 2.0 client: offline_access yields rotating refresh tokens.
    scopes: ['read:member:trello', 'read:board:trello', 'offline_access'],
    capability: 'trello.boards.list',
  },
});

function oauthError(message, status = 502, code = 'CONNECTOR_PROVIDER_ERROR') {
  return Object.assign(new Error(message), { status, code });
}

function parseJson(response) {
  return response.json().catch(() => ({}));
}

function publicRepository(value) {
  return {
    id: value.id,
    name: String(value.name || '').slice(0, 256),
    fullName: String(value.full_name || '').slice(0, 512),
    description: typeof value.description === 'string' ? value.description.slice(0, 1_000) : '',
    url: value.html_url,
    updatedAt: value.updated_at || null,
    private: false,
  };
}

function dropboxEntry(value) {
  return {
    id: String(value.id || '').slice(0, 512),
    name: String(value.name || '').slice(0, 256),
    path: String(value.path_display || value.path_lower || '').slice(0, 4096),
    type: value['.tag'] === 'folder' ? 'folder' : value['.tag'] === 'file' ? 'file' : 'other',
    modifiedAt: value.server_modified || null,
    size: Number.isSafeInteger(value.size) ? value.size : null,
  };
}

function trelloBoard(value) {
  return {
    id: String(value.id || '').slice(0, 128),
    name: String(value.name || '').slice(0, 256),
    url: value.url,
    closed: value.closed === true,
  };
}

/**
 * Per-user read-only GitHub, Dropbox and Trello adapters. The host must scope
 * each instance to its verified principal and persist tokens server-side.
 */
export class DevelopmentProductivityConnector {
  constructor(provider, { env = process.env, fetchImpl = globalThis.fetch, clock = () => Date.now(), wait = (ms) => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
    const spec = PROVIDERS[provider];
    if (!spec) throw new TypeError(`Unsupported development productivity provider: ${provider}`);
    this.provider = provider;
    this.spec = spec;
    this.env = env;
    const prefix = `SPACE_MANGO_${provider.toUpperCase()}_`;
    this.clientId = env[`${prefix}CLIENT_ID`] || '';
    this.clientSecret = env[`${prefix}CLIENT_SECRET`] || '';
    this.redirectUri = env[`${prefix}REDIRECT_URI`] || `http://localhost:${env.PORT || 8766}${spec.callbackPath}`;
    this.fetch = fetchImpl;
    this.clock = clock;
    this.wait = wait;
    this.pendingStates = new Map();
    this.tokens = null;
    this.tokenGeneration = 0;
  }

  get configured() {
    if (!this.clientId || !this.clientSecret) return false;
    try {
      const redirect = new URL(this.redirectUri);
      const productionOrigin = this.env.FLUID_PUBLIC_ORIGIN || '';
      return redirect.pathname === this.spec.callbackPath && !redirect.search && !redirect.hash && !redirect.username && !redirect.password &&
        (this.env.NODE_ENV !== 'production' || redirect.protocol === 'https:' && productionOrigin && redirect.origin === productionOrigin);
    } catch { return false; }
  }

  status() {
    const connected = Boolean(this.configured && this.tokens?.accessToken && (this.tokens.expiresAt > this.clock() || this.tokens.refreshToken));
    return { provider: this.provider, configured: this.configured, connected, capabilities: connected ? [this.spec.capability] : [] };
  }

  createAuthorizationUrl() {
    if (!this.configured) throw oauthError(`Set SPACE_MANGO_${this.provider.toUpperCase()}_CLIENT_ID and _CLIENT_SECRET before connecting ${this.provider}.`, 503, 'CONNECTOR_NOT_CONFIGURED');
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    this.pendingStates.set(state, { verifier, expiresAt: this.clock() + STATE_TTL_MS });
    for (const [key, pending] of this.pendingStates) if (pending.expiresAt <= this.clock()) this.pendingStates.delete(key);
    while (this.pendingStates.size > MAX_PENDING_STATES) this.pendingStates.delete(this.pendingStates.keys().next().value);

    const url = new URL(this.spec.authorizeUrl);
    url.search = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      ...(this.provider === 'dropbox' ? { token_access_type: 'offline', scope: this.spec.scopes.join(' ') } : {}),
      ...(this.provider === 'trello' ? { scope: this.spec.scopes.join(' '), prompt: 'consent', audience: 'api.atlassian.com' } : {}),
      ...(this.provider === 'github' && this.spec.scopes.length ? { scope: this.spec.scopes.join(' ') } : {}),
    }).toString();
    return url.toString();
  }

  pendingAuthorization(state) {
    const pending = this.pendingStates.get(state);
    return pending && pending.expiresAt > this.clock() ? { verifier: pending.verifier, expiresAt: pending.expiresAt } : null;
  }

  restorePendingAuthorization(state, verifier, expiresAt) {
    if (typeof state !== 'string' || state.length < 32 || typeof verifier !== 'string' || verifier.length < 32 || !Number.isFinite(expiresAt) || expiresAt <= this.clock()) {
      throw oauthError('Authorization state is invalid or expired.', 400, 'OAUTH_STATE_INVALID');
    }
    this.pendingStates.set(state, { verifier, expiresAt });
  }

  restoreTokens(tokens) {
    if (!tokens) { this.tokens = null; this.tokenGeneration++; return; }
    if (typeof tokens.accessToken !== 'string' || !tokens.accessToken || tokens.refreshToken !== null && typeof tokens.refreshToken !== 'string' || !Number.isFinite(tokens.expiresAt) || !Array.isArray(tokens.scopes) || tokens.scopes.some(scope => typeof scope !== 'string')) {
      throw oauthError('Stored connector credentials are invalid. Reconnect this service.', 500, 'CONNECTOR_CREDENTIALS_INVALID');
    }
    this.tokens = { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAt, scopes: [...tokens.scopes] };
    this.tokenGeneration++;
  }

  async completeAuthorization(url) {
    const state = url.searchParams.get('state') || '';
    const pending = this.pendingStates.get(state);
    this.pendingStates.delete(state);
    if (!pending || pending.expiresAt <= this.clock()) throw oauthError('Authorization state is invalid or expired.', 400, 'OAUTH_STATE_INVALID');
    if (url.searchParams.has('error')) throw oauthError('Authorization was denied.', 403, 'OAUTH_DENIED');
    const code = url.searchParams.get('code');
    if (!code || code.length > 4096) throw oauthError('Provider did not return an authorization code.', 400, 'OAUTH_CODE_MISSING');
    const generation = this.tokenGeneration;
    const tokens = await this.exchangeToken({ grant_type: 'authorization_code', code, redirect_uri: this.redirectUri, code_verifier: pending.verifier });
    if (generation !== this.tokenGeneration) throw oauthError('Connection changed while authorization was completing.', 409, 'CONNECTOR_CHANGED');
    const scopes = typeof tokens.scope === 'string' ? tokens.scope.split(/[ ,]+/).filter(Boolean) : [...this.spec.scopes];
    if (this.provider === 'github' && !scopes.length) scopes.push('public:repositories');
    if (this.provider === 'dropbox' && !scopes.includes('files.metadata.read')) throw oauthError('Dropbox did not grant file metadata read access.', 403, 'CONNECTOR_SCOPE_MISSING');
    if (this.provider === 'trello' && !scopes.includes('read:board:trello')) throw oauthError('Trello did not grant board read access.', 403, 'CONNECTOR_SCOPE_MISSING');
    if (!tokens.access_token) throw oauthError('Provider returned an invalid token response.');
    this.tokens = {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token || null,
      // GitHub classic OAuth tokens do not necessarily expire. Keep a finite
      // sentinel for the common host token store's validated numeric contract.
      expiresAt: Number.isFinite(Number(tokens.expires_in)) ? this.clock() + Number(tokens.expires_in) * 1000 : Number.MAX_SAFE_INTEGER,
      scopes,
    };
    this.tokenGeneration++;
    return this.status();
  }

  async exchangeToken(values) {
    let response;
    try {
      if (this.provider === 'github') {
        response = await this.fetch(this.spec.tokenUrl, {
          method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify({ client_id: this.clientId, client_secret: this.clientSecret, ...values }), signal: AbortSignal.timeout(10_000),
        });
      } else if (this.provider === 'dropbox') {
        response = await this.fetch(this.spec.tokenUrl, {
          method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ client_id: this.clientId, client_secret: this.clientSecret, ...values }), signal: AbortSignal.timeout(10_000),
        });
      } else {
        response = await this.fetch(this.spec.tokenUrl, {
          method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
          body: JSON.stringify({ client_id: this.clientId, client_secret: this.clientSecret, ...values }), signal: AbortSignal.timeout(10_000),
        });
      }
    } catch (cause) {
      if (cause?.name === 'TimeoutError') throw oauthError('Provider token service timed out.', 504, 'CONNECTOR_TIMEOUT');
      throw oauthError('Provider token service could not be reached.', 502, 'CONNECTOR_NETWORK_ERROR');
    }
    const payload = await parseJson(response);
    if (!response.ok) throw oauthError('Provider could not complete authorization or refresh credentials.', response.status >= 500 ? 502 : 401, 'CONNECTOR_TOKEN_REJECTED');
    return payload;
  }

  async accessToken() {
    if (!this.tokens?.accessToken) throw oauthError(`Connect ${this.provider} with your account before using this action.`, 401, 'CONNECTOR_NOT_CONNECTED');
    if (this.tokens.expiresAt > this.clock() + 60_000) return this.tokens.accessToken;
    if (!this.tokens.refreshToken) throw oauthError(`Your ${this.provider} authorization expired. Reconnect it.`, 401, 'CONNECTOR_TOKEN_EXPIRED');
    const generation = this.tokenGeneration;
    const refreshToken = this.tokens.refreshToken;
    const tokens = await this.exchangeToken({ grant_type: 'refresh_token', refresh_token: refreshToken });
    if (generation !== this.tokenGeneration || this.tokens?.refreshToken !== refreshToken) throw oauthError('Connection changed while credentials were refreshing.', 409, 'CONNECTOR_CHANGED');
    if (!tokens.access_token) throw oauthError('Provider returned an invalid refresh response. Reconnect.', 502, 'CONNECTOR_TOKEN_INVALID');
    this.tokens = {
      ...this.tokens,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token || refreshToken,
      expiresAt: this.clock() + Math.max(0, Number(tokens.expires_in) || 0) * 1000,
      scopes: typeof tokens.scope === 'string' ? tokens.scope.split(/[ ,]+/).filter(Boolean) : this.tokens.scopes,
    };
    return this.tokens.accessToken;
  }

  async requestJson(url, { method = 'GET', body } = {}) {
    const token = await this.accessToken();
    const headers = { authorization: `Bearer ${token}`, accept: 'application/json' };
    let requestUrl = url;
    let payload;
    if (this.provider === 'dropbox') {
      headers['content-type'] = 'application/json';
      payload = body ? JSON.stringify(body) : undefined;
    } else if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    let response;
    try { response = await this.fetch(requestUrl, { method, headers, body: payload, signal: AbortSignal.timeout(12_000) }); }
    catch (cause) {
      if (cause?.name === 'TimeoutError') throw oauthError('Provider API request timed out.', 504, 'CONNECTOR_TIMEOUT');
      throw oauthError('Provider API could not be reached.', 502, 'CONNECTOR_NETWORK_ERROR');
    }
    if (response.status === 401) {
      this.tokens = null;
      this.tokenGeneration++;
      throw oauthError(`The ${this.provider} connection expired or was revoked. Reconnect it.`, 401, 'CONNECTOR_REAUTH_REQUIRED');
    }
    const data = await parseJson(response);
    if (!response.ok) throw oauthError(`The ${this.provider} API request failed.`, response.status >= 500 ? 502 : response.status, 'CONNECTOR_API_ERROR');
    return data;
  }

  async execute(operation, input = {}) {
    if (!this.status().connected) throw oauthError(`Connect ${this.provider} with your account before using this action.`, 401, 'CONNECTOR_NOT_CONNECTED');
    if (operation !== this.spec.capability) throw oauthError(`Operation '${operation}' is not available for ${this.provider}.`, 403, 'CONNECTOR_OPERATION_UNAVAILABLE');
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw oauthError('Connector input must be an object.', 400, 'INVALID_ARGUMENT');
    if (this.provider === 'github') {
      // Without OAuth scopes, GitHub returns public information only. Resolve
      // the verified account login, then list public repositories for it.
      const me = await this.requestJson(`${this.spec.apiBase}/user`);
      if (typeof me.login !== 'string' || !/^[A-Za-z0-9-]{1,39}$/.test(me.login)) throw oauthError('GitHub returned an invalid account identity.');
      const repos = await this.requestJson(`${this.spec.apiBase}/users/${encodeURIComponent(me.login)}/repos?type=owner&sort=updated&per_page=100&page=1`);
      if (!Array.isArray(repos)) throw oauthError('GitHub returned an invalid repository list.');
      return { repositories: repos.filter(item => item && item.private !== true).map(publicRepository) };
    }
    if (this.provider === 'dropbox') {
      const path = typeof input.path === 'string' ? input.path : '';
      if (path.length > 4096) throw oauthError('Dropbox folder path is too long.', 400, 'INVALID_ARGUMENT');
      const result = await this.requestJson(`${this.spec.apiBase}/files/list_folder`, { method: 'POST', body: { path, recursive: false, include_deleted: false, limit: 100 } });
      if (!Array.isArray(result.entries)) throw oauthError('Dropbox returned an invalid file list.');
      return { entries: result.entries.map(dropboxEntry), hasMore: result.has_more === true };
    }
    const boards = await this.requestJson(`${this.spec.apiBase}/members/me/boards?filter=open&fields=id,name,url,closed&limit=100`);
    if (!Array.isArray(boards)) throw oauthError('Trello returned an invalid board list.');
    return { boards: boards.map(trelloBoard) };
  }

  async disconnect() {
    this.tokens = null;
    this.pendingStates.clear();
    this.tokenGeneration++;
    return this.status();
  }
}

export const DEVELOPMENT_PRODUCTIVITY_CONNECTORS = Object.freeze(['github', 'dropbox', 'trello']);
