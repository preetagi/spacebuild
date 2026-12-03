import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createV3SpaceStore } from '../apps/fluid-workspace/modules/v3/store.js';
import { createV3Router } from '../apps/fluid-workspace/modules/v3/router.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(__dirname, '..');
const WEB_DIR = resolve(ROOT, 'apps/space-mango-web');
const PUBLIC_DIR = resolve(WEB_DIR, 'public');

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function parsePngDimensions(buf) {
  assert.ok(buf.length >= 24, 'PNG buffer too short');
  assert.ok(buf.subarray(0, 8).equals(PNG_SIG), 'Invalid PNG signature');
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR', 'First chunk must be IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildShareOgMeta(resolved) {
  const DEFAULT_TITLE = 'Space Mango — Your life doesn’t fit in a chat.';
  const DEFAULT_DESC = 'Your own AI space for everything you want to do. Start with a goal and make it yours.';
  const spaceName = resolved?.space?.space?.name || resolved?.name;
  const cards = resolved?.cards || resolved?.space?.document?.cards;
  if (!spaceName || !Array.isArray(cards)) {
    return {
      ogTitle: escapeHtml(DEFAULT_TITLE),
      ogDescription: escapeHtml(DEFAULT_DESC),
      cardCount: 0,
    };
  }
  const cardCount = cards.length;
  return {
    ogTitle: escapeHtml(`${spaceName} — Shared on Space Mango`),
    ogDescription: escapeHtml(`${cardCount} interactive Cards · Open or make it yours`),
    cardCount,
  };
}

async function requestJson(baseUrl, method, path, { actor = 'usr_john', body = null, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (actor !== null) reqHeaders['x-space-mango-actor'] = actor;
  let payload;
  if (body !== null) {
    reqHeaders['content-type'] = 'application/json';
    payload = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, { method, headers: reqHeaders, body: payload });
  const text = await res.text();
  let json = null;
  if (text && (res.headers.get('content-type') || '').includes('application/json')) {
    json = JSON.parse(text);
  }
  return { status: res.status, headers: res.headers, text, json };
}

describe('PI2-S5-01: Share OpenGraph, PWA Assets & Live Public Share Sync', () => {
  let store;
  let server;
  let baseUrl;

  beforeEach(async () => {
    store = createV3SpaceStore({ seedSamples: true });
    const handleV3 = createV3Router({ store });
    const MIME = {
      '.png': 'image/png',
      '.webmanifest': 'application/manifest+json',
      '.html': 'text/html; charset=utf-8',
    };
    server = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname.startsWith('/api/v3/')) {
        const handled = await handleV3(req, res, url);
        if (handled) return;
      }
      if (['/pwa-192x192.png', '/apple-touch-icon.png', '/manifest.webmanifest'].includes(url.pathname)) {
        const filePath = resolve(PUBLIC_DIR, `.${url.pathname}`);
        const content = await readFile(filePath);
        res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' });
        res.end(content);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'NOT_FOUND' }));
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    await new Promise((r) => server.close(r));
  });

  it('PWA icons and manifest.webmanifest exist, parse, and return 200 with valid MIME & PNG dimensions', async () => {
    const pwaRes = await fetch(`${baseUrl}/pwa-192x192.png`);
    assert.equal(pwaRes.status, 200);
    assert.equal(pwaRes.headers.get('content-type'), 'image/png');
    const pwaBuf = Buffer.from(await pwaRes.arrayBuffer());
    assert.deepEqual(parsePngDimensions(pwaBuf), { width: 192, height: 192 });

    const appleRes = await fetch(`${baseUrl}/apple-touch-icon.png`);
    assert.equal(appleRes.status, 200);
    assert.equal(appleRes.headers.get('content-type'), 'image/png');
    const appleBuf = Buffer.from(await appleRes.arrayBuffer());
    assert.deepEqual(parsePngDimensions(appleBuf), { width: 180, height: 180 });

    const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    assert.equal(manifestRes.headers.get('content-type'), 'application/manifest+json');
    const manifest = await manifestRes.json();
    assert.equal(manifest.name, 'Space Mango');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
    assert.ok(manifest.icons.some((i) => i.src === '/pwa-192x192.png' && i.sizes === '192x192' && i.type === 'image/png'));
    assert.ok(manifest.icons.some((i) => i.src === '/apple-touch-icon.png' && i.sizes === '180x180' && i.type === 'image/png'));
  });

  it('index.html links manifest, og:image, color-scheme light dark, and default OG placeholders', async () => {
    const html = await readFile(resolve(WEB_DIR, 'index.html'), 'utf8');
    assert.match(html, /<meta\s+name="color-scheme"\s+content="light dark"\s*\/>/);
    assert.match(html, /<link\s+rel="manifest"\s+href="\/manifest\.webmanifest"\s*\/>/);
    assert.match(html, /<meta\s+property="og:image"\s+content="\/pwa-192x192\.png"\s*\/>/);
    assert.match(html, /<meta\s+property="og:title"\s+content="[^"]+"/);
    assert.match(html, /<meta\s+property="og:description"\s+content="[^"]+"/);
  });

  it('Positive: valid share token resolves sanitized Space title & card count for OG tags', async () => {
    const linkRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/share-links', {
      actor: 'usr_john',
      body: { access: 'use' },
    });
    assert.equal(linkRes.status, 201);
    const resolveRes = await requestJson(baseUrl, 'POST', `/api/v3/share/${linkRes.json.token}/resolve`, {
      actor: null,
      body: {},
    });
    assert.equal(resolveRes.status, 200);
    const og = buildShareOgMeta(resolveRes.json);
    assert.ok(og.ogTitle.includes('Shared on Space Mango'));
    assert.ok(og.cardCount >= 1);
    assert.ok(og.ogDescription.includes(`${og.cardCount} interactive Cards`));
  });

  it('Negative 1: Space title with XSS payload is 100% HTML-entity escaped in og:title', async () => {
    const xssTitle = 'Trip "><script>alert(1)</script>';
    const createRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces', {
      actor: 'usr_john',
      body: {
        name: xssTitle,
        goal: 'Test XSS escaping',
        document: {
          version: '3.0',
          entities: {},
          queries: {},
          actions: {},
          cards: [{ id: 'crd_public', title: 'Public Card', blocks: [{ type: 'markdown', content: 'Hi' }] }],
        },
      },
    });
    assert.equal(createRes.status, 201);
    const spaceId = createRes.json.space.id;

    const linkRes = await requestJson(baseUrl, 'POST', `/api/v3/spaces/${spaceId}/share-links`, {
      actor: 'usr_john',
      body: { access: 'view' },
    });
    assert.equal(linkRes.status, 201);

    const resolveRes = await requestJson(baseUrl, 'POST', `/api/v3/share/${linkRes.json.token}/resolve`, {
      actor: null,
      body: {},
    });
    assert.equal(resolveRes.status, 200);

    const og = buildShareOgMeta(resolveRes.json);
    assert.ok(!og.ogTitle.includes('<script>'), 'raw <script> must never appear in og:title');
    assert.ok(!og.ogTitle.includes('">'), 'raw attribute breakout must never appear in og:title');
    assert.ok(og.ogTitle.includes('&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;'));
  });

  it('Negative 2: revoked share token never leaks Space name in API error or fallback OG tags', async () => {
    const secretName = 'TopSecretMergerPlan2026';
    const createRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces', {
      actor: 'usr_john',
      body: {
        name: secretName,
        goal: 'Secret space',
        document: {
          version: '3.0',
          entities: {},
          queries: {},
          actions: {},
          cards: [{ id: 'crd_1', title: 'Overview', blocks: [{ type: 'markdown', content: 'Secret' }] }],
        },
      },
    });
    assert.equal(createRes.status, 201);
    const spaceId = createRes.json.space.id;

    const linkRes = await requestJson(baseUrl, 'POST', `/api/v3/spaces/${spaceId}/share-links`, {
      actor: 'usr_john',
      body: { access: 'view' },
    });
    assert.equal(linkRes.status, 201);

    const revokeRes = await requestJson(
      baseUrl,
      'DELETE',
      `/api/v3/spaces/${spaceId}/share-links/${linkRes.json.shareLink.id}`,
      { actor: 'usr_john' },
    );
    assert.equal(revokeRes.status, 200);

    const resolveRes = await requestJson(baseUrl, 'POST', `/api/v3/share/${linkRes.json.token}/resolve`, {
      actor: null,
      body: {},
    });
    assert.ok(resolveRes.status >= 400);
    assert.ok(!resolveRes.text.includes(secretName), 'Revoked resolve response must not leak Space name');

    const fallbackOg = buildShareOgMeta(null);
    assert.ok(!fallbackOg.ogTitle.includes(secretName));
    assert.ok(fallbackOg.ogTitle.includes('Space Mango'));
  });

  it('Negative 3: owner-only private Cards are excluded from resolved OpenGraph card count', async () => {
    // spc_grocery_01 has 2 cards for owner (crd_stock + owner-only crd_profit "Owner Profit & Margin")
    const ownerRes = await requestJson(baseUrl, 'GET', '/api/v3/spaces/spc_grocery_01', {
      actor: 'usr_john',
    });
    assert.equal(ownerRes.status, 200);
    assert.equal(ownerRes.json.document.cards.length, 2);

    const linkRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/share-links', {
      actor: 'usr_john',
      body: { access: 'view' },
    });
    assert.equal(linkRes.status, 201);

    const resolveRes = await requestJson(baseUrl, 'POST', `/api/v3/share/${linkRes.json.token}/resolve`, {
      actor: null,
      body: {},
    });
    assert.equal(resolveRes.status, 200);
    assert.ok(!resolveRes.text.includes('Owner Profit & Margin'), 'Private card title must not leak');

    const og = buildShareOgMeta(resolveRes.json);
    assert.equal(og.cardCount, 1);
    assert.ok(og.ogDescription.includes('1 interactive Cards'));
  });

  it('useDeskRealtimeBridge.ts implements visibility-aware 12s poll on public /s/:token views', async () => {
    const bridgeSrc = await readFile(
      resolve(WEB_DIR, 'src/features/v3-desk/desk/useDeskRealtimeBridge.ts'),
      'utf8',
    );
    assert.match(bridgeSrc, /resolveShareLink/);
    assert.match(bridgeSrc, /12_000/);
    assert.match(bridgeSrc, /visibilityState\s*(!==|===)\s*["']visible["']/);
    assert.match(bridgeSrc, /visibilitychange/);
  });
});
