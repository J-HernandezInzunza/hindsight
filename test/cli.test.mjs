import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/simple-fork', import.meta.url));

const run = (...args) => spawnSync(process.execPath, [BIN, ...args], {
  encoding: 'utf8',
  env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURE },
});

test('json prints the index for $CLAUDE_CONFIG_DIR', () => {
  const r = run('json');
  assert.equal(r.status, 0, r.stderr);
  const index = JSON.parse(r.stdout);
  assert.equal(index.version, 1);
  assert.equal(index.configDir, FIXTURE);
  assert.deepEqual(index.sessions.map((s) => s.id), ['sf-root', 'sf-fork']);
});

test('json --session prints one session', () => {
  const r = run('json', '--session', 'sf-fork');
  assert.equal(r.status, 0, r.stderr);
  const detail = JSON.parse(r.stdout);
  assert.equal(detail.id, 'sf-fork');
  assert.deepEqual(detail.turns.map((t) => t.turn), [3]);
});

test('an unknown session exits 1 with a message', () => {
  const r = run('json', '--session', 'nope');
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /no session nope/);
});

test('bad usage exits 2 and prints usage', () => {
  for (const args of [[], ['serve-me'], ['json', '--session'], ['json', '--bogus'], ['serve', '--bogus'], ['serve', '--session']]) {
    const r = run(...args);
    assert.equal(r.status, 2, `args: ${args.join(' ')}`);
    assert.match(r.stderr, /usage: hindsight serve/);
  }
});

test('serve --no-open prints the URL and serves the page and the API', { timeout: 10_000 }, async (t) => {
  const child = spawn(process.execPath, [BIN, 'serve', '--no-open'], {
    env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURE },
  });
  t.after(() => child.kill());
  let out = '';
  child.stdout.setEncoding('utf8');
  while (!/http:\/\/127\.0\.0\.1:\d+\//.test(out)) out += (await once(child.stdout, 'data'))[0];
  const url = out.match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
  while (!/Read \d+ sessions? in [\d.]+ s\./.test(out)) out += (await once(child.stdout, 'data'))[0];

  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>hindsight<\/title>/);
  const index = await (await fetch(`${url}api/index`)).json();
  assert.equal(index.configDir, FIXTURE);
});

const URL_RE = /http:\/\/127\.0\.0\.1:\d+\/\S*/;

test('serve --session puts the session in the URL it prints', { timeout: 10_000 }, async (t) => {
  const child = spawn(process.execPath, [BIN, 'serve', '--no-open', '--session', 'sf-fork'], {
    env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURE },
  });
  t.after(() => child.kill());
  let out = '';
  child.stdout.setEncoding('utf8');
  while (!URL_RE.test(out)) out += (await once(child.stdout, 'data'))[0];
  assert.match(out.match(URL_RE)[0], /\/\?session=sf-fork$/);
});

test('serve --detach prints the URL, the read time and the pid, then exits; the server keeps running', { timeout: 15_000 }, async (t) => {
  const r = spawnSync(process.execPath, [BIN, 'serve', '--detach', '--no-open', '--session', 'sf-fork'], {
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURE },
    timeout: 10_000,
  });
  const pid = Number(r.stdout.match(/process (\d+)/)?.[1]);
  if (pid) t.after(() => { try { process.kill(pid); } catch {} });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(pid, r.stdout);
  assert.match(r.stdout, /Read 2 sessions in [\d.]+ s\./);
  const url = r.stdout.match(URL_RE)[0];
  assert.match(url, /\?session=sf-fork$/);
  const index = await (await fetch(new URL('/api/index', url))).json();
  assert.equal(index.configDir, FIXTURE);
});
