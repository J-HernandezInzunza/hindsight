import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, readReport, SLOW_INDEX_MS } from '../src/server.mjs';

const FIXTURE = fileURLToPath(new URL('./fixtures/simple-fork', import.meta.url));

// web/ inside a temp dir that also holds secret.js, so a path that escapes web/ has something to find.
function tempWeb() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hindsight-web-'));
  fs.writeFileSync(path.join(root, 'secret.js'), 'secret');
  const dir = path.join(root, 'web');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>hindsight</title>');
  fs.writeFileSync(path.join(dir, 'app.js'), 'export {};');
  fs.writeFileSync(path.join(dir, 'style.css'), 'body{}');
  return dir;
}

async function start(t, opts = {}) {
  const webDir = tempWeb();
  const s = await startServer({ configDir: FIXTURE, webDir, ...opts });
  t.after(async () => {
    await s.close();
    fs.rmSync(path.dirname(webDir), { recursive: true, force: true });
  });
  return s;
}

// Raw request, so tests control the Host header and the path exactly (fetch normalizes both).
// Sends the token from the URL, as the page does, unless `token` says otherwise (null: none).
function get(url, { path: p, method = 'GET', host, token } = {}) {
  const u = new URL(url);
  const t = token === undefined ? u.searchParams.get('t') : token;
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: u.hostname, port: u.port, path: p ?? u.pathname, method,
      headers: { host: host ?? u.host, ...(t === null ? {} : { 'x-hindsight-token': t }) },
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('listens on 127.0.0.1 on a free port and reports the URL', async (t) => {
  const s = await start(t);
  const { address, port } = s.server.address();
  assert.equal(address, '127.0.0.1');
  assert.ok(port > 0);
  assert.match(s.url, new RegExp(`^http://127\\.0\\.0\\.1:${port}/\\?t=[0-9a-f]{32}$`));
});

test('/api/index returns the index for the config dir', async (t) => {
  const s = await start(t);
  const r = await get(s.url, { path: '/api/index' });
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /^application\/json/);
  const index = JSON.parse(r.body);
  assert.equal(index.version, 1);
  assert.deepEqual(index.sessions.map((x) => x.id), ['sf-root', 'sf-fork']);
});

test('/api/session/:id returns one session; an unknown id is a 404', async (t) => {
  const s = await start(t);
  const r = await get(s.url, { path: '/api/session/sf-fork' });
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(r.body).id, 'sf-fork');

  const missing = await get(s.url, { path: '/api/session/nope' });
  assert.equal(missing.status, 404);
  assert.deepEqual(JSON.parse(missing.body), { error: 'no session nope' });
});

test("/api/context/:id returns a session's calls; unknown is a 404; it needs the token", async (t) => {
  const s = await start(t);
  const r = await get(s.url, { path: '/api/context/sf-fork' });
  assert.equal(r.status, 200);
  const body = JSON.parse(r.body);
  assert.equal(body.sessionId, 'sf-fork');
  assert.deepEqual(body.calls.map((c) => [c.turn, c.call, c.total]), [[3, 1, 12]]);
  const missing = await get(s.url, { path: '/api/context/nope' });
  assert.equal(missing.status, 404);
  assert.deepEqual(JSON.parse(missing.body), { error: 'no session nope' });
  assert.equal((await get(s.url, { path: '/api/context/sf-fork', token: null })).status, 403);
});

test('/api/search?q= returns the matching turns; no q finds nothing', async (t) => {
  const s = await start(t);
  const r = await get(s.url, { path: `/api/search?q=${encodeURIComponent('"health check"')}` });
  assert.equal(r.status, 200);
  const body = JSON.parse(r.body);
  assert.equal(body.q, '"health check"');
  assert.deepEqual(body.results.map((x) => [x.sessionId, x.turn]), [['sf-root', 1]]);
  assert.deepEqual(JSON.parse((await get(s.url, { path: '/api/search' })).body), { q: '', total: 0, results: [] });
  assert.equal((await get(s.url, { path: '/api/search?q=health', token: null })).status, 403);
});

test("/api/text/:id/:turn returns a turn's full text; unknown is a 404", async (t) => {
  const s = await start(t);
  const r = await get(s.url, { path: '/api/text/sf-root/1' });
  assert.equal(r.status, 200);
  const body = JSON.parse(r.body);
  assert.deepEqual([body.sessionId, body.turn, body.prompt.text], ['sf-root', 1, 'Add a health check endpoint to the API']);
  assert.equal((await get(s.url, { path: '/api/text/sf-root/9' })).status, 404);
  assert.equal((await get(s.url, { path: '/api/text/nope/1' })).status, 404);
  assert.equal((await get(s.url, { path: '/api/text/sf-root/x' })).status, 404);
});

test('API responses are not cached by the browser', async (t) => {
  const s = await start(t);
  const r = await get(s.url, { path: '/api/index' });
  assert.equal(r.headers['cache-control'], 'no-store');
});

test('serves the page and its files from the web dir', async (t) => {
  const s = await start(t);
  const page = await get(s.url, { path: '/' });
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'], /^text\/html/);
  assert.match(page.body, /<title>hindsight<\/title>/);
  assert.match((await get(s.url, { path: '/app.js' })).headers['content-type'], /^text\/javascript/);
  assert.match((await get(s.url, { path: '/style.css' })).headers['content-type'], /^text\/css/);
  assert.equal((await get(s.url, { path: '/nope.js' })).status, 404);
});

test('the page gets a content security policy that allows only its own origin', async (t) => {
  const s = await start(t);
  const page = await get(s.url, { path: '/' });
  const csp = page.headers['content-security-policy'];
  assert.match(csp, /default-src 'self'/);
  // The timeline positions cards with inline style attributes; scripts stay same-origin only.
  assert.match(csp, /style-src 'self' 'unsafe-inline'/);
  assert.doesNotMatch(csp, /script-src/);
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
});

test('paths outside the web dir are refused', async (t) => {
  const s = await start(t);
  for (const p of ['/../secret.js', '/%2e%2e/secret.js', '/..%2fsecret.js', '/..%5csecret.js', '/%2e%2e%5csecret.js']) {
    const r = await get(s.url, { path: p });
    assert.equal(r.status, 404, p);
  }
});

test('a request with a foreign Host header is refused (DNS rebinding)', async (t) => {
  const s = await start(t);
  const { port } = s.server.address();
  assert.equal((await get(s.url, { path: '/api/index', host: `evil.example:${port}` })).status, 403);
  assert.equal((await get(s.url, { path: '/api/index', host: `localhost:${port}` })).status, 200);
});

test('the API needs the token from the URL; the page and its files do not', async (t) => {
  const s = await start(t);
  assert.equal((await get(s.url, { path: '/api/index' })).status, 200);
  assert.equal((await get(s.url, { path: '/api/index', token: null })).status, 403);
  assert.equal((await get(s.url, { path: '/api/session/sf-fork', token: '0'.repeat(32) })).status, 403);
  assert.equal((await get(s.url, { path: '/api/index', token: 'short' })).status, 403);
  assert.equal((await get(s.url, { path: '/', token: null })).status, 200);
  assert.equal((await get(s.url, { path: '/app.js', token: null })).status, 200);
});

test('each start gets its own token', async (t) => {
  const [a, b] = [await start(t), await start(t)];
  assert.notEqual(new URL(a.url).searchParams.get('t'), new URL(b.url).searchParams.get('t'));
});

test('requests without the token do not reset the idle timer', async (t) => {
  const s = await start(t, { idleMs: 300 });
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => setTimeout(r, 100));
    await get(s.url, { path: '/api/index', token: null }).catch(() => {});
  }
  assert.equal(s.server.listening, false);
});

test('only GET and HEAD are allowed', async (t) => {
  const s = await start(t);
  assert.equal((await get(s.url, { path: '/api/index', method: 'POST' })).status, 405);
  assert.equal((await get(s.url, { path: '/api/index', method: 'HEAD' })).status, 200);
});

test('shuts down after a period with no requests', async (t) => {
  const s = await start(t, { idleMs: 150 });
  await get(s.url, { path: '/api/index' });
  await s.closed;
  assert.equal(s.server.listening, false);
});

test('each request resets the idle timer', async (t) => {
  const s = await start(t, { idleMs: 300 });
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => setTimeout(r, 150));
    assert.equal((await get(s.url, { path: '/api/index' })).status, 200);
  }
  assert.equal(s.server.listening, true);
});

test('refused requests do not reset the idle timer', async (t) => {
  const s = await start(t, { idleMs: 300 });
  const { port } = s.server.address();
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => setTimeout(r, 100));
    await get(s.url, { path: '/api/index', host: `evil.example:${port}` }).catch(() => {});
  }
  // 400 ms in: past the 300 ms idle limit unless the refused requests reset it.
  assert.equal(s.server.listening, false);
});

test('stops at its maximum lifetime even while requests keep coming', async (t) => {
  const s = await start(t, { idleMs: 10_000, maxLifeMs: 400 });
  const t0 = Date.now();
  while (s.server.listening && Date.now() - t0 < 2_000) {
    await get(s.url, { path: '/api/index' }).catch(() => {});
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(s.server.listening, false);
});

test('nothing in the config dir is written', async (t) => {
  const before = fs.readdirSync(FIXTURE, { recursive: true }).sort();
  const s = await start(t);
  await get(s.url, { path: '/api/index' });
  await get(s.url, { path: '/api/session/sf-root' });
  assert.deepEqual(fs.readdirSync(FIXTURE, { recursive: true }).sort(), before);
});

test('warm() builds the index up front, off the main thread, and reports how many sessions and how long', async (t) => {
  const s = await start(t);
  const w = s.warm();
  assert.ok(w instanceof Promise);
  const r = await w;
  assert.equal(r.sessions, 2);
  assert.ok(r.ms >= 0);
});

// A config dir big enough that reading it takes a while: one long fixture session linked under many names. Copied
// instead where the temp dir is on another drive than the repo (Windows CI: D: and C:), which hard links can't cross.
function bigConfig() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hindsight-big-'));
  const pd = path.join(root, 'projects', '-big');
  fs.mkdirSync(pd, { recursive: true });
  const src = fileURLToPath(new URL('./fixtures/long-session/projects/-fx-long-session/ls-main.jsonl', import.meta.url));
  let copy = false;
  for (let i = 0; i < 1500; i++) {
    const dest = path.join(pd, `big-${i}.jsonl`);
    if (!copy) {
      try { fs.linkSync(src, dest); continue; } catch (e) { if (e.code !== 'EXDEV') throw e; copy = true; }
    }
    fs.copyFileSync(src, dest);
  }
  return root;
}

test('the page is served while the sessions are still being read (the read runs in a worker)', async (t) => {
  const configDir = bigConfig();
  t.after(() => fs.rmSync(configDir, { recursive: true, force: true }));
  const s = await start(t, { configDir });
  let read = false;
  const warming = s.warm().then((r) => { read = true; return r; });
  const page = await get(s.url, { path: '/' });
  assert.equal(page.status, 200);
  assert.equal(read, false, 'the page came back only after the read finished');
  // And the API waits for the read, then answers from it.
  const index = await get(s.url, { path: '/api/index' });
  assert.equal(JSON.parse(index.body).sessions.length, 1500);
  assert.equal((await warming).sessions, 1500);
});

test('readReport says how long reading took, and notes when it was slow', () => {
  assert.equal(SLOW_INDEX_MS, 4000);
  assert.equal(readReport(699, 3400), 'Read 699 sessions in 3.4 s.');
  assert.equal(readReport(806, 4000), 'Read 806 sessions in 4.0 s.');
  assert.equal(readReport(1, 120), 'Read 1 session in 0.1 s.');
  assert.match(readReport(900, 4300), /^Read 900 sessions in 4\.3 s\.\nThat's slower than hindsight aims for \(<4\.0 s\)\. Please report it/);
});
