import { createHash, randomBytes } from 'node:crypto';

const GOOGLE_SCOPES = Object.freeze([
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/tasks'
]);
// Calendar metadata establishes verified primary-account identity as well as event coverage.
const GOOGLE_CALENDAR_READ_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
const GOOGLE_TASKS_API = 'https://tasks.googleapis.com/tasks/v1';
const MAX_PENDING_OAUTH_STATES = 64;

function providerError(message, status, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}

function parseDate(value, name) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return { date: text };
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(text) || !Number.isFinite(Date.parse(text))) {
    throw providerError(`${name} must be a date or an ISO date-time with a time zone.`, 400);
  }
  return { dateTime: new Date(text).toISOString() };
}

function calendarEventId(invocationId) {
  return createHash('sha256').update(invocationId).digest('hex').slice(0, 32);
}

function safeCalendarEvent(event) {
  return {
    id: event.id,
    summary: String(event.summary || '(Untitled event)').slice(0, 512),
    start: event.start?.dateTime || event.start?.date || null,
    end: event.end?.dateTime || event.end?.date || null,
    location: String(event.location || '').slice(0, 500),
    description: String(event.description || '').slice(0, 2_000),
    status: event.status || 'confirmed',
    htmlLink: event.htmlLink || null
  };
}

function safeGoogleTask(task) {
  return {
    id: task.id,
    title: String(task.title || '(Untitled task)').slice(0, 512),
    notes: String(task.notes || '').slice(0, 2_000),
    due: task.due || null,
    status: task.status || 'needsAction',
    updated: task.updated || null
  };
}

export class GoogleWorkspaceConnector {
  constructor({ env = process.env, fetchImpl = globalThis.fetch, clock = () => Date.now(), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
    this.clientId = env.GOOGLE_OAUTH_CLIENT_ID || '';
    this.clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET || '';
    this.redirectUri = env.GOOGLE_OAUTH_REDIRECT_URI || `http://localhost:${env.PORT || 8766}/oauth/google/callback`;
    if (env.NODE_ENV === 'production' && (this.clientId || this.clientSecret)) {
      let redirect;
      try { redirect = new URL(this.redirectUri); } catch { throw new Error('Production Google OAuth requires an absolute HTTPS GOOGLE_OAUTH_REDIRECT_URI.'); }
      if (!this.clientId || !this.clientSecret || !env.FLUID_PUBLIC_ORIGIN || redirect.protocol !== 'https:' || redirect.origin !== env.FLUID_PUBLIC_ORIGIN || redirect.pathname !== '/oauth/google/callback' || redirect.search || redirect.hash || redirect.username || redirect.password) {
        throw new Error('Production Google OAuth requires both credentials and GOOGLE_OAUTH_REDIRECT_URI to match FLUID_PUBLIC_ORIGIN/oauth/google/callback exactly.');
      }
    }
    this.fetch = fetchImpl;
    this.clock = clock;
    this.wait = wait;
    this.pendingStates = new Map();
    this.tokens = null;
    this.tokenGeneration = 0;
  }

  get configured() { return !!(this.clientId && this.clientSecret); }

  status() {
    const granted = new Set(this.tokens?.scopes || []);
    const capabilities = [];
    if (this.tokens?.refreshToken || (this.tokens?.accessToken && this.tokens.expiresAt > this.clock())) {
      if (granted.has(GOOGLE_SCOPES[0]) || granted.has(GOOGLE_CALENDAR_READ_SCOPE)) capabilities.push('google_calendar.list');
      if (granted.has(GOOGLE_SCOPES[0])) capabilities.push('google_calendar.create');
      if (granted.has(GOOGLE_SCOPES[1])) capabilities.push('google_tasks.list', 'google_tasks.get', 'google_tasks.complete');
    }
    return {
      provider: 'google',
      configured: this.configured,
      connected: capabilities.length > 0,
      capabilities,
      scopes: [...GOOGLE_SCOPES, GOOGLE_CALENDAR_READ_SCOPE].filter((scope) => granted.has(scope)),
      tokenExpiresAt: this.tokens?.expiresAt ? new Date(this.tokens.expiresAt).toISOString() : null,
      credentialsStored: false
    };
  }

  createAuthorizationUrl({ readOnly = false } = {}) {
    if (!this.configured) throw providerError('Set GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET before connecting Google.', 503);
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    this.pendingStates.set(state, { verifier, expiresAt: this.clock() + 10 * 60_000 });
    for (const [key, value] of this.pendingStates) if (value.expiresAt <= this.clock()) this.pendingStates.delete(key);
    while (this.pendingStates.size > MAX_PENDING_OAUTH_STATES) {
      this.pendingStates.delete(this.pendingStates.keys().next().value);
    }
    const url = new URL(GOOGLE_AUTH_URL);
    url.search = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: readOnly ? GOOGLE_CALENDAR_READ_SCOPE : GOOGLE_SCOPES.join(' '),
      state,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'false',
      code_challenge: challenge,
      code_challenge_method: 'S256'
    }).toString();
    return url.toString();
  }

  pendingAuthorization(state) {
    const pending = this.pendingStates.get(state);
    if (!pending || pending.expiresAt <= this.clock()) return null;
    return { verifier: pending.verifier, expiresAt: pending.expiresAt };
  }

  restorePendingAuthorization(state, verifier, expiresAt) {
    if (typeof state !== 'string' || !state || typeof verifier !== 'string' || !verifier || !Number.isFinite(expiresAt) || expiresAt <= this.clock()) {
      throw providerError('Google authorization state is invalid or expired.', 400);
    }
    this.pendingStates.set(state, { verifier, expiresAt });
  }

  restoreTokens(tokens) {
    if (!tokens) { this.tokens = null; this.tokenGeneration++; return; }
    if (tokens.accessToken !== null && typeof tokens.accessToken !== 'string' || typeof tokens.refreshToken !== 'string' || !Number.isFinite(tokens.expiresAt) || !Array.isArray(tokens.scopes) || tokens.scopes.some(scope => typeof scope !== 'string')) {
      throw providerError('Stored Google connector credentials are invalid. Reconnect Google.', 500);
    }
    this.tokens = { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAt, scopes: [...tokens.scopes] };
    this.tokenGeneration++;
  }

  async completeAuthorization(url) {
    const state = url.searchParams.get('state') || '';
    const pending = this.pendingStates.get(state);
    this.pendingStates.delete(state);
    if (!pending || pending.expiresAt <= this.clock()) throw providerError('Google authorization state is invalid or expired.', 400);
    if (url.searchParams.has('error')) throw providerError('Google authorization was denied.', 403);
    const code = url.searchParams.get('code');
    if (!code || code.length > 4096) throw providerError('Google did not return an authorization code.', 400);
    const generation = this.tokenGeneration;
    const tokens = await this.tokenRequest({
      code,
      client_id: this.clientId,
      client_secret: this.clientSecret,
      redirect_uri: this.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: pending.verifier
    });
    if (generation !== this.tokenGeneration) throw providerError('Google connection changed while authorization was completing. Please reconnect if needed.', 409);
    // Google returns the scopes actually granted. Never infer them from what we
    // requested: granular consent can produce a partial grant.
    const scopes = typeof tokens.scope === 'string' ? tokens.scope.split(/\s+/).filter(Boolean) : [];
    const granted = new Set(scopes);
    if (!scopes.length) {
      throw providerError('Google did not report which scopes were granted. Reconnect and approve the requested access.', 502);
    }
    const authorizedTokens = {
      accessToken: tokens.access_token,
      // A refresh token belongs to the account that issued it. Do not combine a
      // new access token with a cached token from a previous authorization.
      refreshToken: tokens.refresh_token || null,
      expiresAt: this.clock() + Math.max(0, Number(tokens.expires_in) || 0) * 1000,
      scopes
    };
    if (!authorizedTokens.refreshToken) {
      throw providerError('Google did not provide an offline refresh token. Reconnect and approve offline access.', 403);
    }
    this.tokens = authorizedTokens;
    this.tokenGeneration++;
    if (!GOOGLE_SCOPES.every((scope) => granted.has(scope))) {
      const status = this.status();
      if (!status.connected) {
        this.tokens = null;
        this.tokenGeneration++;
      }
      return status;
    }
    return this.status();
  }

  clearLocal() {
    this.tokens = null;
    this.pendingStates.clear();
    this.tokenGeneration++;
    return this.status();
  }

  async disconnect() {
    const refreshToken = this.tokens?.refreshToken;
    this.clearLocal();
    if (refreshToken) {
      try {
        const response = await this.fetch('https://oauth2.googleapis.com/revoke', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: refreshToken }),
          signal: AbortSignal.timeout(8_000)
        });
        if (!response.ok && response.status !== 400) throw new Error();
      } catch {
        throw providerError('Google tokens were cleared from this host, but remote revocation could not be confirmed. Remove the app grant in your Google Account security settings.', 502, { localCredentialsCleared: true });
      }
    }
    return this.status();
  }

  async listCalendarEvents() {
    this.requireCalendarRead();
    const start = new Date(this.clock()).toISOString();
    const end = new Date(this.clock() + 30 * 86_400_000).toISOString();
    const params = new URLSearchParams({ timeMin: start, timeMax: end, maxResults: '100', singleEvents: 'true', orderBy: 'startTime', fields: 'items(id,summary,start,end,location,description,status,htmlLink),nextPageToken' });
    const payload = await this.apiRequest(`${GOOGLE_CALENDAR_API}/calendars/primary/events?${params}`);
    return (Array.isArray(payload.items) ? payload.items : []).map(safeCalendarEvent);
  }

  requireCalendarRead() {
    if (!this.tokens?.scopes?.some(scope => scope === GOOGLE_SCOPES[0] || scope === GOOGLE_CALENDAR_READ_SCOPE)) throw providerError('Calendar read access is not authorized.', 403);
  }

  async readCalendarWindow({ start_at, end_at, maxPages = 5 }) {
    this.requireCalendarRead();
    const start = Date.parse(start_at), end = Date.parse(end_at);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 32 * 86400000) throw providerError('Calendar window must be valid and at most 32 days.', 400);
    const generation = this.tokenGeneration;
    // The actual provider calendar ID scopes identity across reconnects/accounts.
    const calendar = await this.apiRequest(`${GOOGLE_CALENDAR_API}/calendars/primary?fields=id,timeZone`);
    if (!calendar.id) throw providerError('Google did not identify the authorized calendar.', 502);
    const events = []; let pageToken = null;
    for (let page = 0; page < Math.max(1, Math.min(5, maxPages)); page++) {
      const params = new URLSearchParams({ timeMin: new Date(start).toISOString(), timeMax: new Date(end).toISOString(), maxResults: '100', singleEvents: 'true', orderBy: 'startTime', fields: 'items(id,summary,start,end,status,etag,recurringEventId,originalStartTime),nextPageToken' });
      if (pageToken) params.set('pageToken', pageToken);
      const payload = await this.apiRequest(`${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendar.id)}/events?${params}`);
      if (!Array.isArray(payload.items)) throw providerError('Google returned an incomplete calendar response.', 502);
      events.push(...payload.items); pageToken = payload.nextPageToken || null;
      if (!pageToken) break;
    }
    if (generation !== this.tokenGeneration) throw providerError('Calendar authorization changed during the read.', 409);
    return { events, account_id: calendar.id, container_id: calendar.id, time_zone: calendar.timeZone || 'UTC', completeness: pageToken ? 'partial' : 'complete', observed_at: new Date(this.clock()).toISOString() };
  }

  async getCalendarEvent(id) {
    this.requireCalendarRead();
    const params = new URLSearchParams({ fields: 'id,summary,start,end,location,description,status,htmlLink' });
    const payload = await this.apiRequest(`${GOOGLE_CALENDAR_API}/calendars/primary/events/${encodeURIComponent(id)}?${params}`);
    return safeCalendarEvent(payload);
  }

  async createCalendarEvent(values, invocationId) {
    this.requireScope(GOOGLE_SCOPES[0]);
    if (typeof values.summary !== 'string' || !values.summary.trim() || values.summary.length > 200) throw providerError('Calendar event summary is required and must be at most 200 characters.', 400);
    const start = parseDate(values.start, 'Event start');
    const end = parseDate(values.end, 'Event end');
    const startMs = Date.parse(start.dateTime || `${start.date}T00:00:00Z`);
    const endMs = Date.parse(end.dateTime || `${end.date}T00:00:00Z`);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) throw providerError('Event end must be later than its start.', 400);
    const id = calendarEventId(invocationId);
    const event = {
      id,
      summary: values.summary.trim(),
      start,
      end,
      ...(typeof values.location === 'string' && values.location.trim() ? { location: values.location.trim().slice(0, 500) } : {}),
      ...(typeof values.description === 'string' && values.description.trim() ? { description: values.description.trim().slice(0, 2_000) } : {})
    };
    try {
      const fields = new URLSearchParams({ fields: 'id,summary,start,end,location,description,status,htmlLink' });
      return safeCalendarEvent(await this.apiRequest(`${GOOGLE_CALENDAR_API}/calendars/primary/events?${fields}`, { method: 'POST', body: event }));
    } catch (error) {
      if (error.status === 409) return this.getCalendarEvent(id);
      throw error;
    }
  }

  async listTasks() {
    this.requireScope(GOOGLE_SCOPES[1]);
    const params = new URLSearchParams({ maxResults: '100', showCompleted: 'false', showHidden: 'false', fields: 'items(id,title,notes,due,status,updated),nextPageToken' });
    const payload = await this.apiRequest(`${GOOGLE_TASKS_API}/lists/@default/tasks?${params}`);
    return (Array.isArray(payload.items) ? payload.items : []).map(safeGoogleTask);
  }

  async getTask(id) {
    this.requireScope(GOOGLE_SCOPES[1]);
    const params = new URLSearchParams({ fields: 'id,title,notes,due,status,updated' });
    const payload = await this.apiRequest(`${GOOGLE_TASKS_API}/lists/@default/tasks/${encodeURIComponent(id)}?${params}`);
    return safeGoogleTask(payload);
  }

  async completeTask(id) {
    this.requireScope(GOOGLE_SCOPES[1]);
    if (typeof id !== 'string' || !id || id.length > 256) throw providerError('A Google Tasks resource ID is required.', 400);
    const params = new URLSearchParams({ fields: 'id,title,notes,due,status,updated' });
    const payload = await this.apiRequest(`${GOOGLE_TASKS_API}/lists/@default/tasks/${encodeURIComponent(id)}?${params}`, { method: 'PATCH', body: { status: 'completed' } });
    return safeGoogleTask(payload);
  }

  async reconcileWrite(operation, receipt) {
    try {
      if (operation === 'google_calendar.create') {
        return { status: 'completed', result: await this.getCalendarEvent(receipt.resourceId) };
      }
      if (operation === 'google_tasks.complete' && receipt.resourceId) {
        const result = await this.getTask(receipt.resourceId);
        return result.status === 'completed' ? { status: 'completed', result } : { status: 'not-applied', result };
      }
      return { status: 'unknown' };
    } catch (error) {
      if (operation === 'google_calendar.create' && error.status === 404) return { status: 'not-applied' };
      if (error.status === 404) return { status: 'unknown' };
      throw error;
    }
  }

  requireScope(scope) {
    if (!this.configured) throw providerError('Google is not configured on this host.', 503);
    const status = this.status();
    if (!status.scopes.includes(scope) || !status.connected) throw providerError('Connect Google and grant the required connector scope before using this action.', 403);
  }

  async getAccessToken() {
    if (!this.tokens?.refreshToken) throw providerError('Google is not connected. Connect Google before using this action.', 401);
    if (this.tokens.accessToken && this.tokens.expiresAt > this.clock() + 60_000) return this.tokens.accessToken;
    const generation = this.tokenGeneration;
    const refreshToken = this.tokens.refreshToken;
    let tokens;
    try {
      tokens = await this.tokenRequest({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token'
      });
    } catch (error) {
      if (generation !== this.tokenGeneration || this.tokens?.refreshToken !== refreshToken) {
        throw providerError('Google connection changed while refreshing credentials. Retry the action.', 409);
      }
      if (error.invalidGrant) {
        this.tokens = null;
        this.tokenGeneration++;
      }
      throw error;
    }
    if (generation !== this.tokenGeneration || this.tokens?.refreshToken !== refreshToken) {
      throw providerError('Google connection changed while refreshing credentials. Retry the action.', 409);
    }
    this.tokens = {
      ...this.tokens,
      accessToken: tokens.access_token,
      expiresAt: this.clock() + Math.max(0, Number(tokens.expires_in) || 0) * 1000,
      scopes: tokens.scope ? String(tokens.scope).split(/\s+/).filter(Boolean) : this.tokens.scopes
    };
    return this.tokens.accessToken;
  }

  async tokenRequest(values) {
    let response;
    try {
      response = await this.fetch(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(values),
        signal: AbortSignal.timeout(10_000)
      });
    } catch {
      throw providerError('Google token service could not be reached.', 502, { retryable: true });
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const invalidGrant = payload.error === 'invalid_grant';
      throw providerError(invalidGrant ? 'Google authorization expired or was revoked. Reconnect Google.' : 'Google authorization could not be completed.', invalidGrant ? 401 : 502, { invalidGrant });
    }
    if (typeof payload.access_token !== 'string') throw providerError('Google returned an invalid token response.', 502);
    return payload;
  }

  async apiRequest(url, { method = 'GET', body } = {}) {
    let refreshed = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const generation = this.tokenGeneration;
      const accessToken = await this.getAccessToken();
      if (generation !== this.tokenGeneration || !this.tokens || this.tokens.accessToken !== accessToken) {
        throw providerError('Google connection changed before the request could start. Retry the action.', 409);
      }
      let response;
      try {
        response = await this.fetch(url, {
          method,
          headers: { authorization: `Bearer ${accessToken}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(10_000)
        });
      } catch {
        throw providerError('Google request timed out or the provider could not be reached.', 502, { retryable: true });
      }
      const payload = await response.json().catch(() => ({}));
      if (generation !== this.tokenGeneration || !this.tokens) {
        throw providerError('Google connection changed while the request was running.', 409);
      }
      if (response.status === 401 && !refreshed) {
        this.tokens.accessToken = null;
        refreshed = true;
        continue;
      }
      if (response.status === 429 && attempt < 2) {
        const retryHeader = Number(response.headers.get('retry-after'));
        const delay = Number.isFinite(retryHeader) && retryHeader > 0 ? Math.min(1_500, retryHeader * 1000) : 250 * (attempt + 1);
        await this.wait(delay);
        continue;
      }
      if (!response.ok) {
        const message = String(payload?.error?.message || payload?.error_description || '').slice(0, 300);
        throw providerError(message ? `Google API returned ${response.status}: ${message}` : `Google API returned ${response.status}.`, response.status, { retryable: response.status === 429 });
      }
      return payload;
    }
    throw providerError('Google authorization could not be refreshed.', 401);
  }
}

export const GOOGLE_CONNECTOR_SCOPES = GOOGLE_SCOPES;
export const googleCalendarEventId = calendarEventId;
