import test from 'node:test';
import assert from 'node:assert/strict';
import { createVercelRequestHandler, dispatchOriginalUrl } from '../vercel-handler.js';

test('Vercel auth and OAuth rewrites restore the original route and query string', () => {
  assert.equal(dispatchOriginalUrl('/api/index?__vercel_path=%2Fauth%2Flogin&next=%2Ftasks'), '/auth/login?next=%2Ftasks');
  assert.equal(dispatchOriginalUrl('/api/index?__vercel_path=%2Foauth%2Foidc%2Fcallback&code=abc&state=def'), '/oauth/oidc/callback?code=abc&state=def');
  assert.equal(dispatchOriginalUrl('/api/index?__vercel_path=%2Fapi%2Fapplets&limit=10'), '/api/applets?limit=10');
});

test('Vercel rewrite captures do not leak into strict generated-app queries', () => {
  const path = '/api/assistant/generated-apps/session_12345678/data';
  const rewritten = '/api/index?revision_id=rev_1&__vercel_path=' + encodeURIComponent(path)
    + '&__vercel_route=assistant%2Fgenerated-apps%2Fsession_12345678%2Fdata';
  assert.equal(dispatchOriginalUrl(rewritten), path + '?revision_id=rev_1');
  // Caller fields and duplicate public arguments must still reach validation.
  assert.equal(dispatchOriginalUrl(rewritten + '&path=unexpected&revision_id=rev_2'),
    path + '?revision_id=rev_1&path=unexpected&revision_id=rev_2');
});

test('Vercel transport fields are stripped only for a valid routed request', () => {
  const direct = '/api/assistant/bootstrap?__vercel_route=unexpected';
  assert.equal(dispatchOriginalUrl(direct), direct);
  const invalid = '/api/index?__vercel_path=%2Fother&__vercel_route=unexpected';
  assert.equal(dispatchOriginalUrl(invalid), invalid);
});

test('Vercel adapter awaits one lazily created HTTP listener and restores request URL', async () => {
  let factories = 0;
  const calls = [];
  const listener = async (request, response) => {
    calls.push(request.url);
    response.end('ok');
  };
  const handler = createVercelRequestHandler(async () => {
    factories += 1;
    return { listeners: name => name === 'request' ? [listener] : [] };
  });
  const makeResponse = () => ({
    headersSent: false,
    writableEnded: false,
    end(body) { this.body = body; this.writableEnded = true; },
    setHeader() {},
  });
  for (const url of ['/api/index?__vercel_path=%2Fauth%2Flogin&next=%2Ftasks', '/api/index?__vercel_path=%2Fapi%2Fhealth']) {
    const request = { url };
    const response = makeResponse();
    await handler(request, response);
    assert.equal(response.body, 'ok');
    assert.equal(request.url, url);
  }
  assert.equal(factories, 1);
  assert.deepEqual(calls, ['/auth/login?next=%2Ftasks', '/api/health']);
});

test('Vercel adapter returns a sanitized 500 when initialization fails', async () => {
  const handler = createVercelRequestHandler(async () => { throw new Error('private database URL'); });
  const response = {
    headersSent: false,
    writableEnded: false,
    setHeader(name, value) { this.headers = { ...this.headers, [name]: value }; },
    end(body) { this.body = body; this.writableEnded = true; },
  };
  await handler({ url: '/api/health' }, response);
  assert.equal(response.statusCode, 500);
  assert.deepEqual(JSON.parse(response.body), { error: 'Workspace request failed.' });
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8');
});
