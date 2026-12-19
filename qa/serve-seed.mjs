#!/usr/bin/env node
// Tiny static server for the AuditDeck QA seeded site. No dependencies.
// Usage:  node qa/serve-seed.mjs            (default http://localhost:4180)
//         SEED_PORT=4180 node qa/serve-seed.mjs
//         node qa/serve-seed.mjs 4180
// Behaviour QA relies on:
//   - Unknown paths return a REAL HTTP 404 (with 404.html as the body).
//   - /slow.js and /slow.svg are delayed ~1500ms (seeded slow resource).
//   - Path traversal outside seed-site/ is refused.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('./seed-site/', import.meta.url));
const PORT = Number(process.env.SEED_PORT || process.argv[2] || 4180);
const HOST = process.env.SEED_HOST || '127.0.0.1';
const SLOW_MS = Number(process.env.SEED_SLOW_MS || 1500);
const SLOW_PATHS = new Set(['/slow.js', '/slow.svg']);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sendFile(res, filePath, status = 200) {
  const body = await readFile(filePath);
  res.writeHead(status, {
    'content-type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream',
    'content-length': body.length,
    'cache-control': 'no-store',
  });
  res.end(body);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/') pathname = '/index.html';

    if (SLOW_PATHS.has(pathname)) await sleep(SLOW_MS);

    // Resolve inside ROOT only; refuse anything that escapes it.
    const filePath = normalize(join(ROOT, pathname));
    if (!filePath.startsWith(normalize(ROOT))) {
      res.writeHead(403, { 'content-type': 'text/plain' });
      res.end('403 Forbidden');
      return;
    }

    try {
      await sendFile(res, filePath, 200);
    } catch {
      // Real 404 status (the seeded broken link depends on this).
      try {
        await sendFile(res, join(ROOT, '404.html'), 404);
      } catch {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('404 Not Found');
      }
    }
  } catch (err) {
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end(`500 ${err && err.message ? err.message : 'error'}`);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Seeded QA site: http://localhost:${PORT}/  (faulty home)`);
  console.log(`Good page:      http://localhost:${PORT}/good.html`);
  console.log(`Pricing:        http://localhost:${PORT}/pricing.html`);
});
