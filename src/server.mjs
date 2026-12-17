// The local server behind the view: the data contract at /api/index, /api/session/:id, /api/search and
// /api/text/:id/:turn, and the
// page from web/. Binds to 127.0.0.1 only, accepts only loopback Host headers (so a web page can't
// reach it through DNS rebinding), answers the API only with the token from its URL, and shuts down
// after a period with no requests. Read-only.

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createExtractor } from './index.mjs';

export const DEFAULT_IDLE_MS = 15 * 60_000;
// A forgotten open tab polls forever; this bounds how long a detached server can live.
export const DEFAULT_MAX_LIFE_MS = 12 * 60 * 60_000;

// Cold reads slower than this are reported; past it, parsing in worker threads would be worth it.
export const SLOW_INDEX_MS = 3500;

export function readReport(sessions, ms) {
  const line = `Read ${sessions} session${sessions === 1 ? '' : 's'} in ${(ms / 1000).toFixed(1)} s.`;
  if (ms <= SLOW_INDEX_MS) return line;
  return `${line}\nThat's slower than hindsight aims for (${(SLOW_INDEX_MS / 1000).toFixed(1)} s). Please report it, with your session count: https://github.com/J-HernandezInzunza/hindsight/issues`;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);

export function startServer({ configDir, webDir, idleMs = DEFAULT_IDLE_MS, maxLifeMs = DEFAULT_MAX_LIFE_MS }) {
  const extractor = createExtractor({ configDir });
  webDir = path.resolve(webDir);

  // In the URL the page is opened with; the page sends it back on every API call. Keeps other local
  // users and processes, which can reach 127.0.0.1 too, from reading the API.
  const token = crypto.randomBytes(16).toString('hex');
  const hasToken = (req) => {
    const sent = Buffer.from(String(req.headers['x-hindsight-token'] ?? ''));
    return sent.length === token.length && crypto.timingSafeEqual(sent, Buffer.from(token));
  };

  let idle;
  let life;
  const resetIdle = () => {
    clearTimeout(idle);
    idle = setTimeout(() => close(), idleMs);
  };
  const server = http.createServer(handle);

  let resolveClosed;
  const closed = new Promise((r) => { resolveClosed = r; });
  server.on('close', () => resolveClosed());

  // Builds the index now, so the page's first request is served from the cache.
  function warm() {
    const t0 = performance.now();
    const { sessions } = extractor.index();
    return { sessions: sessions.length, ms: performance.now() - t0 };
  }

  function close() {
    clearTimeout(idle);
    clearTimeout(life);
    if (server.listening) server.close();
    server.closeAllConnections();
    return closed;
  }

  function handle(req, res) {
    const { port } = server.address();
    const host = req.headers.host ?? '';
    const [name, hostPort] = host.split(':');
    if (!LOOPBACK_HOSTS.has(name) || Number(hostPort) !== port) return send(res, 403, 'text/plain', 'forbidden');
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain', 'method not allowed');
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/') && !hasToken(req)) return send(res, 403, 'text/plain', 'forbidden');
    resetIdle();

    if (url.pathname === '/api/index') return json(res, 200, extractor.index());
    if (url.pathname === '/api/search') return json(res, 200, extractor.search(url.searchParams.get('q') ?? ''));
    const tm = url.pathname.match(/^\/api\/text\/([^/]+)\/(\d+)$/);
    if (tm) {
      const id = decodeURIComponent(tm[1]);
      const out = extractor.text(id, Number(tm[2]), { rewound: url.searchParams.get('rewound') });
      return out === null ? json(res, 404, { error: `no turn ${tm[2]} in ${id}` }) : json(res, 200, out);
    }
    if (url.pathname.startsWith('/api/session/')) {
      const id = decodeURIComponent(url.pathname.slice('/api/session/'.length));
      const detail = extractor.session(id);
      return detail === null ? json(res, 404, { error: `no session ${id}` }) : json(res, 200, detail);
    }
    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'not found' });
    return file(res, url.pathname);
  }

  function file(res, pathname) {
    let rel;
    try {
      rel = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
    } catch {
      return send(res, 404, 'text/plain', 'not found');
    }
    const full = path.resolve(webDir, `.${rel.replaceAll('\\', '/')}`);
    const type = TYPES[path.extname(full)];
    if (!full.startsWith(webDir + path.sep) || !type) return send(res, 404, 'text/plain', 'not found');
    let body;
    try {
      body = fs.readFileSync(full);
    } catch {
      return send(res, 404, 'text/plain', 'not found');
    }
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'");
    return send(res, 200, type, body);
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resetIdle();
      life = setTimeout(() => close(), maxLifeMs);
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/?t=${token}`, close, closed, warm });
    });
  });
}

function json(res, status, value) {
  res.setHeader('Cache-Control', 'no-store');
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(value));
}

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' });
  res.end(res.req.method === 'HEAD' ? undefined : body);
}
