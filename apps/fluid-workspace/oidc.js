import * as oidcClient from 'openid-client';

const MAX_PENDING_STATES = 64;
const STATE_TTL_MS = 10 * 60_000;

function authError(message, status = 401) {
  return Object.assign(new Error(message), { status });
}

function claimAtPath(claims, path) {
  return path.split('.').reduce((value, key) => value && typeof value === 'object' ? value[key] : undefined, claims);
}

export class SingleOrganizationOidc {
  constructor({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
    this.issuer = env.FLUID_OIDC_ISSUER || '';
    this.clientId = env.FLUID_OIDC_CLIENT_ID || '';
    this.clientSecret = env.FLUID_OIDC_CLIENT_SECRET || '';
    this.redirectUri = env.FLUID_OIDC_REDIRECT_URI || '';
    this.organizationClaim = env.FLUID_OIDC_ORG_CLAIM || '';
    this.allowedOrganization = env.FLUID_OIDC_ORG_VALUE || '';
    this.fetch = fetchImpl;
    this.pending = new Map();
    this.configuration = null;
    this.configurationPromise = null;
    this.configured = [this.issuer, this.clientId, this.clientSecret, this.redirectUri, this.organizationClaim, this.allowedOrganization].every(Boolean);
    const values = [this.issuer, this.clientId, this.clientSecret, this.redirectUri, this.organizationClaim, this.allowedOrganization];
    if (values.some(Boolean) && !this.configured) throw new Error('OIDC requires FLUID_OIDC_ISSUER, FLUID_OIDC_CLIENT_ID, FLUID_OIDC_CLIENT_SECRET, FLUID_OIDC_REDIRECT_URI, FLUID_OIDC_ORG_CLAIM, and FLUID_OIDC_ORG_VALUE.');
    if (!this.configured) return;
    let issuerUrl;
    let redirectUrl;
    try { issuerUrl = new URL(this.issuer); redirectUrl = new URL(this.redirectUri); }
    catch { throw new Error('OIDC issuer and redirect URI must be absolute URLs.'); }
    const localIssuer = ['localhost', '127.0.0.1'].includes(issuerUrl.hostname);
    const localRedirect = ['localhost', '127.0.0.1'].includes(redirectUrl.hostname);
    const expectedPort = Number(env.PORT || 8766);
    if (issuerUrl.protocol !== 'https:' && !(localIssuer && issuerUrl.protocol === 'http:')) throw new Error('OIDC issuer must use HTTPS, except for localhost development.');
    if (issuerUrl.username || issuerUrl.password || issuerUrl.hash || issuerUrl.search) throw new Error('OIDC issuer URL is invalid.');
    const publicOrigin = env.FLUID_PUBLIC_ORIGIN || '';
    if (publicOrigin) {
      if (redirectUrl.protocol !== 'https:' || redirectUrl.origin !== publicOrigin || redirectUrl.pathname !== '/oauth/oidc/callback' || redirectUrl.search || redirectUrl.hash || redirectUrl.username || redirectUrl.password) {
        throw new Error('Hosted OIDC requires FLUID_OIDC_REDIRECT_URI to match FLUID_PUBLIC_ORIGIN/oauth/oidc/callback exactly.');
      }
    } else if (redirectUrl.protocol !== 'http:' || !localRedirect || redirectUrl.pathname !== '/oauth/oidc/callback' || redirectUrl.search || redirectUrl.hash || redirectUrl.username || redirectUrl.password || Number(redirectUrl.port || 80) !== expectedPort) {
      throw new Error('The local host requires FLUID_OIDC_REDIRECT_URI to use http://localhost:<PORT>/oauth/oidc/callback.');
    }
  }

  async client() {
    if (!this.configured) throw authError('OIDC authentication is not configured.', 503);
    if (this.configuration) return this.configuration;
    if (!this.configurationPromise) {
      const issuerUrl = new URL(this.issuer);
      const localIssuer = ['localhost', '127.0.0.1'].includes(issuerUrl.hostname);
      const discoveryOptions = {
        ...(localIssuer && issuerUrl.protocol === 'http:' ? { execute: [oidcClient.allowInsecureRequests] } : {}),
        ...(this.fetch === globalThis.fetch ? {} : { [oidcClient.customFetch]: this.fetch })
      };
      this.configurationPromise = oidcClient.discovery(
        issuerUrl,
        this.clientId,
        { client_secret: this.clientSecret, id_token_signed_response_alg: 'RS256' },
        oidcClient.ClientSecretBasic(this.clientSecret),
        discoveryOptions
      ).then((configuration) => {
        this.configuration = configuration;
        return configuration;
      }).catch((error) => {
        this.configurationPromise = null;
        throw error;
      });
    }
    return this.configurationPromise;
  }

  async authorizationUrl() {
    const configuration = await this.client();
    const state = oidcClient.randomState();
    const nonce = oidcClient.randomNonce();
    const verifier = oidcClient.randomPKCECodeVerifier();
    const challenge = await oidcClient.calculatePKCECodeChallenge(verifier);
    const createdAt = Date.now();
    this.pending.set(state, { nonce, verifier, createdAt });
    for (const [key, pending] of this.pending) if (pending.createdAt + STATE_TTL_MS <= Date.now()) this.pending.delete(key);
    while (this.pending.size > MAX_PENDING_STATES) this.pending.delete(this.pending.keys().next().value);
    const url = oidcClient.buildAuthorizationUrl(configuration, {
      redirect_uri: this.redirectUri,
      response_type: 'code',
      response_mode: 'query',
      scope: 'openid profile email',
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256'
    });
    return { url: url.toString(), state };
  }

  async completeAuthorization(url) {
    const state = url.searchParams.get('state') || '';
    const pending = this.pending.get(state);
    this.pending.delete(state);
    if (!pending || pending.createdAt + STATE_TTL_MS <= Date.now()) throw authError('OIDC authorization state is invalid or expired.', 400);
    const configuration = await this.client();
    const tokens = await oidcClient.authorizationCodeGrant(configuration, url, {
      expectedState: state,
      expectedNonce: pending.nonce,
      pkceCodeVerifier: pending.verifier
    });
    const claims = tokens.claims();
    if (!claims || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 512) throw authError('The identity provider returned an invalid user identifier.', 401);
    const organization = claimAtPath(claims, this.organizationClaim);
    if (typeof organization !== 'string' || organization !== this.allowedOrganization) throw authError('Your account is not part of the configured organization.', 403);
    return {
      subject: claims.sub,
      organization,
      email: typeof claims.email === 'string' ? claims.email.slice(0, 320) : null,
      email_verified: claims.email_verified === true,
      name: typeof claims.name === 'string' ? claims.name.slice(0, 160) : null,
      issuer: this.issuer
    };
  }
}
