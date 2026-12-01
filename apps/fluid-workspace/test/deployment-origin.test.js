import test from 'node:test';
import assert from 'node:assert/strict';
import { assertOrigin, assertProductionHost, createWorkspaceServer, isProductionRuntime, resolvePublicOrigin } from '../server.js';
import { SingleOrganizationOidc } from '../oidc.js';
import { GoogleWorkspaceConnector } from '../google.js';

const publicOrigin = 'https://space-mango.onrender.com';
const request = (origin, method = 'POST', fetchSite = 'same-origin') => ({
  method,
  headers: { ...(origin === undefined ? {} : { origin }), ...(fetchSite ? { 'sec-fetch-site': fetchSite } : {}), host: 'space-mango.onrender.com' },
  socket: { encrypted: false },
});

test('production origin checks trust configured HTTPS origin behind Render TLS proxy', () => {
  assert.doesNotThrow(() => assertOrigin(request(publicOrigin), { publicOrigin, production: true }));
  assert.throws(() => assertOrigin(request('http://space-mango.onrender.com'), { publicOrigin, production: true }), { status: 403 });
  assert.throws(() => assertOrigin(request('https://attacker.example'), { publicOrigin, production: true }), { status: 403 });
  assert.throws(() => assertOrigin(request(undefined), { publicOrigin, production: true }), { status: 403 });
  assert.throws(() => assertOrigin(request(publicOrigin, 'POST', 'cross-site'), { publicOrigin, production: true }), { status: 403 });
  assert.doesNotThrow(() => assertOrigin(request(undefined, 'GET'), { publicOrigin, production: true }));
});

test('Vercel preview and production origins resolve without trusting forwarded host headers', () => {
  assert.equal(resolvePublicOrigin({ VERCEL_ENV: 'preview', VERCEL_URL: 'space-mango-git-feature.vercel.app', VERCEL_PROJECT_PRODUCTION_URL: 'space-mango.vercel.app' }), 'https://space-mango-git-feature.vercel.app');
  assert.equal(resolvePublicOrigin({ VERCEL_ENV: 'production', VERCEL_URL: 'space-mango-random.vercel.app', VERCEL_PROJECT_PRODUCTION_URL: 'space-mango.vercel.app' }), 'https://space-mango.vercel.app');
  assert.equal(resolvePublicOrigin({ VERCEL_URL: 'space-mango-random.vercel.app', FLUID_PUBLIC_ORIGIN: 'https://space-mango.example.com' }), 'https://space-mango.example.com');
  assert.equal(resolvePublicOrigin({ VERCEL_ENV: 'development', VERCEL_URL: 'localhost:3000' }), '');
  assert.doesNotThrow(() => assertProductionHost({ NODE_ENV: 'production', VERCEL_URL: 'space-mango.vercel.app', HOST: '127.0.0.1' }));
  assert.throws(() => assertProductionHost({ NODE_ENV: 'production', HOST: '127.0.0.1' }), /HOST must be 0.0.0.0/);
  const vercelOrigin = 'https://space-mango-git-feature.vercel.app';
  const vercelRequest = { method: 'POST', headers: { origin: vercelOrigin, host: 'space-mango-git-feature.vercel.app', 'x-forwarded-host': 'attacker.example' }, socket: { encrypted: false } };
  assert.doesNotThrow(() => assertOrigin(vercelRequest, { publicOrigin: resolvePublicOrigin({ VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_URL: 'space-mango-git-feature.vercel.app' }), production: true }));
  assert.throws(() => assertOrigin({ ...vercelRequest, headers: { ...vercelRequest.headers, host: 'attacker.example' } }, { publicOrigin: vercelOrigin, production: true }), { status: 403 });
});

test('Vercel previews enforce production persistence and origin requirements', async () => {
  const preview = { VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_URL: 'space-mango-pr-42.vercel.app', NODE_ENV: 'development' };
  assert.equal(isProductionRuntime(preview), true);
  assert.equal(isProductionRuntime({ ...preview, VERCEL_ENV: 'development' }), false);
  await assert.rejects(createWorkspaceServer({ env: preview }), /requires FLUID_WORKSPACE_DATABASE_URL/);
});

test('local origin policy remains loopback and request-host scoped', () => {
  const local = { method: 'POST', headers: { origin: 'http://127.0.0.1:8766', host: '127.0.0.1:8766' }, socket: { encrypted: false } };
  assert.doesNotThrow(() => assertOrigin(local, { publicOrigin: '', production: false }));
  assert.throws(() => assertOrigin({ ...local, headers: { ...local.headers, origin: 'http://evil.example' } }, { publicOrigin: '', production: false }), { status: 403 });
});

test('hosted OAuth callbacks are HTTPS and pinned to the configured origin', () => {
  const oidcEnv = {
    NODE_ENV: 'production', FLUID_PUBLIC_ORIGIN: publicOrigin,
    FLUID_OIDC_ISSUER: 'https://identity.example/tenant', FLUID_OIDC_CLIENT_ID: 'client',
    FLUID_OIDC_CLIENT_SECRET: 'secret', FLUID_OIDC_REDIRECT_URI: `${publicOrigin}/oauth/oidc/callback`,
    FLUID_OIDC_ORG_CLAIM: 'org', FLUID_OIDC_ORG_VALUE: 'tenant-1',
  };
  assert.equal(new SingleOrganizationOidc({ env: oidcEnv }).configured, true);
  assert.throws(() => new SingleOrganizationOidc({ env: { ...oidcEnv, FLUID_OIDC_REDIRECT_URI: 'http://localhost:8766/oauth/oidc/callback' } }), /match FLUID_PUBLIC_ORIGIN/);
  assert.throws(() => new GoogleWorkspaceConnector({ env: {
    NODE_ENV: 'production', FLUID_PUBLIC_ORIGIN: publicOrigin, GOOGLE_OAUTH_CLIENT_ID: 'client',
    GOOGLE_OAUTH_CLIENT_SECRET: 'secret', GOOGLE_OAUTH_REDIRECT_URI: `http://space-mango.onrender.com/oauth/google/callback`,
  } }), /match FLUID_PUBLIC_ORIGIN/);
});
