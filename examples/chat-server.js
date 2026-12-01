import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const host = '127.0.0.1';
const port = Number(process.env.PORT || 8765);
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.map': 'application/json; charset=utf-8' };

async function readJson(request, maxBytes = 1_000_000) {
  const chunks = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('Request is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', `http://${host}:${port}`);
  if (request.method === 'POST' && url.pathname === '/api/chat') {
    const origin = request.headers.origin;
    if (origin && ![`http://${host}:${port}`, `http://localhost:${port}`].includes(origin)) {
      response.writeHead(403, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ error: 'This local proxy only accepts requests from its own page.' })); return;
    }
    try {
      const body = await readJson(request);
      if (typeof body.apiKey !== 'string' || !body.apiKey.trim() || typeof body.model !== 'string' || !Array.isArray(body.messages)) {
        response.writeHead(400, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ error: 'API key, model, and messages are required.' })); return;
      }
      const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${body.apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': `http://localhost:${port}`,
          'X-Title': 'Agent Interface V2 Lab'
        },
        body: JSON.stringify({
          model: body.model,
          messages: body.messages,
          stream: true,
          stream_options: { include_usage: true },
          temperature: 0.2,
          max_tokens: 3500
        }),
        signal: AbortSignal.timeout(180_000)
      });
      if (!upstream.ok) {
        const error = await upstream.text();
        response.writeHead(upstream.status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ error: `OpenRouter returned ${upstream.status}.`, details: error.slice(0, 1600) })); return;
      }
      response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      const reader = upstream.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!response.write(Buffer.from(value))) await new Promise((resolveDrain) => response.once('drain', resolveDrain));
        }
      } finally { reader.releaseLock(); response.end(); }
    } catch (error) {
      if (!response.headersSent) response.writeHead(502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      if (!response.writableEnded) response.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Local proxy request failed.' }));
    }
    return;
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405); response.end(); return; }
  const relative = decodeURIComponent(url.pathname === '/' ? '/examples/chat-lab.html' : url.pathname);
  if (!['/examples/', '/dist/', '/node_modules/'].some((prefix) => relative.startsWith(prefix))) { response.writeHead(403); response.end('Forbidden'); return; }
  const file = resolve(projectRoot, `.${relative}`);
  if (file !== projectRoot && !file.startsWith(projectRoot + sep)) { response.writeHead(403); response.end('Forbidden'); return; }
  try {
    const content = await readFile(file);
    response.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(request.method === 'HEAD' ? undefined : content);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); response.end('Not found');
  }
});

server.listen(port, host, () => console.log(`Agent Interface Lab running at http://${host}:${port}/`));
process.on('SIGINT', () => server.close(() => process.exit(0)));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
