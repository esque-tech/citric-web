// Local dev server with no dependencies: serves the static site the way Vercel does and routes
// /api/explain to the same handler Vercel runs.
//
//   MOCK_NEBIUS=1 node dev-server.mjs          canned replies, no key needed
//   node --env-file=.env dev-server.mjs        real calls, with NEBIUS_API_KEY and NEBIUS_MODEL_ID in .env
//
// PORT (default 3000) and HOST (default 127.0.0.1) can be set in the environment.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import handler from './api/explain.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function notFound(res) {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found\n');
}

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    return res.end();
  }
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return notFound(res);
  }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.join(ROOT, rel);
  const parts = path.relative(ROOT, file).split(path.sep);
  // Never serve dotfiles (.env, .git), anything outside the folder, or the function sources.
  if (parts.some((p) => p.startsWith('.')) || ['api', 'node_modules'].includes(parts[0])) return notFound(res);
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!type) return notFound(res);
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    notFound(res);
  }
}

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const started = Date.now();
  res.on('finish', () => console.log(`${req.method} ${pathname} ${res.statusCode} ${Date.now() - started} ms`));
  const work = pathname === '/api/explain' ? handler(req, res) : serveStatic(req, res, pathname);
  Promise.resolve(work).catch((error) => {
    console.error(error);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Server error\n');
  });
});

server.listen(PORT, HOST, () => {
  const mode = process.env.NEBIUS_API_KEY
    ? `Nebius Token Factory, model ${process.env.NEBIUS_MODEL_ID || '(NEBIUS_MODEL_ID unset)'}`
    : process.env.MOCK_NEBIUS === '1'
      ? 'mock replies (MOCK_NEBIUS=1)'
      : 'off: set NEBIUS_API_KEY and NEBIUS_MODEL_ID, or MOCK_NEBIUS=1';
  console.log(`Citric demo on http://${HOST}:${PORT}  |  Ask why: ${mode}`);
});
