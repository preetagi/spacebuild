import { createHash, randomBytes } from 'node:crypto';

const STATE_TTL = 10 * 60_000;
const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.metadata.readonly';
const GRAPH_SCOPES = ['User.Read', 'Calendars.Read'];

function failure(message, status, code) {
  return Object.assign(new Error(message), { status, code });
}

function safeScopes(value) {
  return Array.isArray(value) ? [...new Set(value.filter((scope) => typeof scope === 'string'))] : [];
}

/** Shared authorization-code + PKCE lifecycle for the Drive and Graph adapters. */
class OAuthApiConnector {
  constructor({ id, provider, env, fetchImpl, clock, wait, authorizationEndpoint, tokenEndpoint, scopes, supportsRefresh = true }) {
    this.id = id;
    this.provider = provider;
    this.env = env;
    this.clientId = env[`SPACE_MANGO_${id.toUpperCase().replaceAll('-', '_')}_CLIENT_ID`] || '';
    this.clientSecret = env[`SPACE_MANGO_${id.toUpperCase().replaceAll('-', '_')}_CLIENT_SECRET`] || '';
    this.redirectUri = env[`SPACE_MANGO_${id.toUpperCase().replaceAll('-', '_')}_REDIRECT_URI`] || '';
    this.authorizationEndpoint = authorizationEndpoint;
    this.tokenEndpoint = tokenEndpoint;
    this.scopes = scopes;
    this.supportsRefresh = supportsRefresh;
    this.fetch = fetchImpl;
    this.clock = clock;
    this.wait = wait;
    this.tokens = null;
    this.tokenGeneration = 0;
    this.pendingStates = new Map();
  }

  get configured() {
    if (!this.clientId || !this.clientSecret || !this.redirectUri) return false;
    try {
      const redirect = new URL(this.redirectUri);
      const productionOrigin = this.env.FLUID_PUBLIC_ORIGIN || '';
      return redirect.pathname === `/oauth/${this.id}/callback` && !redirect.search && !redirect.hash && !redirect.username && !redirect.password &&
        (this.env.NODE_ENV !== 'production' || redirect.protocol === 'https:' && productionOrigin && redirect.origin === productionOrigin);
    } catch { return false; }
  }

  status() {
    const connected = this.configured && Boolean(this.tokens?.accessToken && (this.tokens.expiresAt > this.clock() || this.tokens.refreshToken));
    const capabilities = connected ? this.scopes.filter((scope) => this.tokens.scopes.includes(scope)).flatMap((scope) => this.capabilitiesForScope(scope)) : [];
    return { provider: this.provider, configured: this.configured, connected: capabilities.length > 0, capabilities: [...new Set(capabilities)].sort() };
  }

  capabilitiesForScope() { return []; }

  createAuthorizationUrl() {
    if (!this.configured) throw failure(`${this.provider} OAuth is not configured for this workspace.`, 503, 'CONNECTOR_NOT_CONFIGURED');
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const expiresAt = this.clock() + STATE_TTL;
    this.pendingStates.set(state, { verifier, expiresAt });
    for (const [key, value] of this.pendingStates) if (value.expiresAt <= this.clock()) this.pendingStates.delete(key);
    while (this.pendingStates.size > 64) this.pendingStates.delete(this.pendingStates.keys().next().value);
    const url = new URL(this.authorizationEndpoint);
    url.search = new URLSearchParams({ client_id: this.clientId, redirect_uri: this.redirectUri, response_type: 'code', scope: this.scopes.join(' '), state, code_challenge: challenge, code_challenge_method: 'S256' }).toString();
    return url.toString();
  }

  pendingAuthorization(state) {
    const value = this.pendingStates.get(state);
    if (!value || value.expiresAt <= this.clock()) return null;
    return { verifier: value.verifier, expiresAt: value.expiresAt };
  }

  restorePendingAuthorization(state, verifier, expiresAt) {
    if (!state || !verifier || !Number.isFinite(expiresAt) || expiresAt <= this.clock()) throw failure(`${this.provider} authorization state is invalid or expired.`, 400, 'OAUTH_STATE_INVALID');
    this.pendingStates.set(state, { verifier, expiresAt });
  }

  restoreTokens(tokens) {
    if (!tokens) { this.tokens = null; this.tokenGeneration++; return; }
    if (typeof tokens.accessToken !== 'string' || !Number.isFinite(tokens.expiresAt) || !Array.isArray(tokens.scopes) || tokens.scopes.some((scope) => typeof scope !== 'string')) {
      throw failure(`Stored ${this.provider} credentials are invalid. Reconnect ${this.provider}.`, 500, 'OAUTH_TOKEN_INVALID');
    }
    this.tokens = { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken || null, expiresAt: tokens.expiresAt, scopes: [...tokens.scopes] };
    this.tokenGeneration++;
  }

  async completeAuthorization(url) {
    const state = url.searchParams.get('state') || '';
    const pending = this.pendingStates.get(state);
    this.pendingStates.delete(state);
    if (url.searchParams.has('error')) throw failure(`${this.provider} authorization was denied.`, 403, 'OAUTH_DENIED');
    if (!pending || pending.expiresAt <= this.clock()) throw failure(`${this.provider} authorization state is invalid or expired.`, 400, 'OAUTH_STATE_INVALID');
    const token = await this.tokenRequest({ grant_type: 'authorization_code', code: url.searchParams.get('code') || '', redirect_uri: this.redirectUri, code_verifier: pending.verifier });
    const grantedScopes = token.scope ? String(token.scope).split(/[ ,]+/).filter(Boolean) : [];
    if (!token.access_token || !grantedScopes.some((scope) => this.scopes.includes(scope))) throw failure(`${this.provider} did not grant a supported permission. Reconnect and approve access.`, 403, 'OAUTH_SCOPE_MISSING');
    const expiresSeconds = Number(token.expires_in);
    this.tokens = { accessToken: token.access_token, refreshToken: token.refresh_token || null, expiresAt: this.clock() + (Number.isFinite(expiresSeconds) ? expiresSeconds * 1000 : 3_600_000), scopes: grantedScopes };
    this.tokenGeneration++;
    return this.status();
  }

  async tokenRequest(values) {
    const body = new URLSearchParams({ client_id: this.clientId, client_secret: this.clientSecret, ...values });
    let response;
    try { response = await this.fetch(this.tokenEndpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(10_000) }); }
    catch { throw failure(`${this.provider} token service could not be reached.`, 502, 'OAUTH_TOKEN_NETWORK'); }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw failure(`${this.provider} authorization could not be completed.`, 502, 'OAUTH_TOKEN_REJECTED');
    return result;
  }

  async accessToken() {
    if (!this.tokens?.accessToken) throw failure(`Connect ${this.provider} before using its data.`, 401, 'CONNECTOR_NOT_CONNECTED');
    if (this.tokens.expiresAt > this.clock() + 60_000) return this.tokens.accessToken;
    if (!this.supportsRefresh || !this.tokens.refreshToken) throw failure(`Reconnect ${this.provider} to continue.`, 401, 'CONNECTOR_REAUTH_REQUIRED');
    const generation = this.tokenGeneration;
    const token = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: this.tokens.refreshToken });
    if (generation !== this.tokenGeneration) throw failure(`${this.provider} connection changed during refresh. Retry.`, 409, 'CONNECTOR_CHANGED');
    this.tokens = { ...this.tokens, accessToken: token.access_token, refreshToken: token.refresh_token || this.tokens.refreshToken, expiresAt: this.clock() + Math.max(0, Number(token.expires_in) || 0) * 1000 };
    return this.tokens.accessToken;
  }

  async request(url, init = {}) {
    const token = await this.accessToken();
    let response;
    try { response = await this.fetch(url, { ...init, headers: { accept: 'application/json', ...init.headers, authorization: `Bearer ${token}` }, signal: init.signal || AbortSignal.timeout(10_000) }); }
    catch { throw failure(`${this.provider} could not be reached.`, 502, 'CONNECTOR_NETWORK'); }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw failure(`${this.provider} request failed.`, response.status === 401 ? 401 : 502, response.status === 401 ? 'CONNECTOR_REAUTH_REQUIRED' : 'CONNECTOR_API_ERROR');
    return body;
  }

  async execute() { throw failure(`${this.provider} action is not supported.`, 501, 'CONNECTOR_ACTION_UNAVAILABLE'); }

  async disconnect() {
    const previous = this.tokens;
    this.tokens = null;
    this.tokenGeneration++;
    if (!previous?.accessToken) return { disconnected: true };
    return { disconnected: true };
  }
}

export class GoogleDriveConnector extends OAuthApiConnector {
  constructor(options = {}) {
    super({ id: 'google-drive', provider: 'Google Drive', env: options.env || process.env, fetchImpl: options.fetchImpl || globalThis.fetch, clock: options.clock || (() => Date.now()), wait: options.wait, authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth', tokenEndpoint: 'https://oauth2.googleapis.com/token', scopes: [GOOGLE_DRIVE_SCOPE] });
  }
  capabilitiesForScope(scope) { return scope === GOOGLE_DRIVE_SCOPE ? ['google_drive.files.list'] : []; }
  async execute(operation, input = {}) {
    if (operation !== 'google_drive.files.list') throw failure('Google Drive action is not supported.', 501, 'CONNECTOR_ACTION_UNAVAILABLE');
    if (!this.status().capabilities.includes(operation)) throw failure('Reconnect Google Drive and grant file metadata access.', 403, 'CONNECTOR_SCOPE_REQUIRED');
    const params = new URLSearchParams({ pageSize: String(Math.max(1, Math.min(100, Number(input.pageSize) || 50))), fields: 'nextPageToken,files(id,name,mimeType,modifiedTime,webViewLink)', orderBy: 'modifiedTime desc', q: 'trashed = false' });
    if (typeof input.pageToken === 'string' && input.pageToken.length <= 2048) params.set('pageToken', input.pageToken);
    const result = await this.request(`https://www.googleapis.com/drive/v3/files?${params}`);
    return { files: (Array.isArray(result.files) ? result.files : []).slice(0, 100).map(({ id, name, mimeType, modifiedTime, webViewLink }) => ({ id, name, mimeType, modifiedTime, webViewLink })), nextPageToken: result.nextPageToken || null };
  }
}

export class Microsoft365Connector extends OAuthApiConnector {
  constructor(options = {}) {
    const tenant = (options.env || process.env).SPACE_MANGO_MICROSOFT_365_TENANT_ID || 'common';
    super({ id: 'microsoft-365', provider: 'Microsoft 365', env: options.env || process.env, fetchImpl: options.fetchImpl || globalThis.fetch, clock: options.clock || (() => Date.now()), wait: options.wait, authorizationEndpoint: `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize`, tokenEndpoint: `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, scopes: GRAPH_SCOPES });
  }
  capabilitiesForScope(scope) { return scope === 'Calendars.Read' ? ['microsoft365.calendar.list'] : []; }
  async execute(operation, input = {}) {
    if (operation !== 'microsoft365.calendar.list') throw failure('Microsoft 365 action is not supported.', 501, 'CONNECTOR_ACTION_UNAVAILABLE');
    if (!this.status().capabilities.includes(operation)) throw failure('Reconnect Microsoft 365 and grant calendar read access.', 403, 'CONNECTOR_SCOPE_REQUIRED');
    const top = Math.max(1, Math.min(50, Number(input.pageSize) || 25));
    const params = new URLSearchParams({ '$top': String(top), '$select': 'id,subject,start,end,webLink', '$orderby': 'start/dateTime' });
    const result = await this.request(`https://graph.microsoft.com/v1.0/me/events?${params}`);
    return { events: (Array.isArray(result.value) ? result.value : []).slice(0, 50).map(({ id, subject, start, end, webLink }) => ({ id, subject: subject || '(Untitled event)', start: start?.dateTime || null, end: end?.dateTime || null, webLink: webLink || null })), nextPage: result['@odata.nextLink'] || null };
  }
}
