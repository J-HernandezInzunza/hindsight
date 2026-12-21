import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/simple-fork', import.meta.url));

const tokenOf = (url) => ({ 'x-hindsight-token': new URL(url).searchParams.get('t') });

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

test('json --context prints what each of a session\'s calls held', () => {
  const r = run('json', '--context', 'sf-fork');
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.sessionId, 'sf-fork');
  assert.deepEqual(out.calls.map((c) => [c.turn, c.call]), [[3, 1]]);
  const missing = run('json', '--context', 'nope');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no session nope/);
});

test('json --search prints the matching turns', () => {
  const r = run('json', '--search', 'health check');
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.q, 'health check');
  assert.deepEqual(out.results.map((x) => [x.sessionId, x.turn]), [['sf-root', 1]]);
});

test('an unknown session exits 1 with a message', () => {
  const r = run('json', '--session', 'nope');
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /no session nope/);
});

test('bad usage exits 2 and prints usage', () => {
  for (const args of [[], ['serve-me'], ['json', '--session'], ['json', '--search'], ['json', '--session', 'sf-fork', '--search', 'x'], ['json', '--context'], ['json', '--context', 'sf-fork', '--session', 'sf-root'], ['json', '--bogus'], ['serve', '--bogus'], ['serve', '--session'], ['doctor', '--bogus']]) {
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
  while (!URL_RE.test(out)) out += (await once(child.stdout, 'data'))[0];
  const url = out.match(URL_RE)[0];
  while (!/Read \d+ sessions? in [\d.]+ s\./.test(out)) out += (await once(child.stdout, 'data'))[0];

  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>hindsight<\/title>/);
  const index = await (await fetch(new URL('/api/index', url), { headers: tokenOf(url) })).json();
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
  assert.match(out.match(URL_RE)[0], /\/\?t=[0-9a-f]{32}&session=sf-fork$/);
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
  assert.match(url, /\?t=[0-9a-f]{32}&session=sf-fork$/);
  const index = await (await fetch(new URL('/api/index', url), { headers: tokenOf(url) })).json();
  assert.equal(index.configDir, FIXTURE);
});

// A detached server for a fresh copy of the fixture, so no other test's server is reused.
function detachIn(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hindsight-reuse-'));
  fs.cpSync(FIXTURE, dir, { recursive: true });
  const pids = new Set();
  t.after(() => {
    for (const pid of pids) try { process.kill(pid); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return (...args) => {
    const r = spawnSync(process.execPath, [BIN, 'serve', '--detach', '--no-open', ...args], {
      encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: dir }, timeout: 10_000,
    });
    assert.equal(r.status, 0, r.stderr);
    const pid = Number(r.stdout.match(/process (\d+)/)?.[1]);
    assert.ok(pid, r.stdout);
    pids.add(pid);
    return { pid, url: r.stdout.match(URL_RE)[0], out: r.stdout };
  };
}

const gone = async (pid) => {
  for (;;) {
    try { process.kill(pid, 0); } catch { return; }
    await new Promise((r) => setTimeout(r, 50));
  }
};

test('serve --detach reuses the server already running for the config dir, at the requested session (#13)', { timeout: 20_000 }, async (t) => {
  const detach = detachIn(t);
  const first = detach('--session', 'sf-root');
  const second = detach('--session', 'sf-fork');
  assert.equal(second.pid, first.pid);
  assert.match(second.out, /^hindsight is already running at /);
  assert.equal(new URL(second.url).port, new URL(first.url).port);
  assert.equal(new URL(second.url).searchParams.get('t'), new URL(first.url).searchParams.get('t'));
  assert.equal(new URL(second.url).searchParams.get('session'), 'sf-fork');
  const index = await fetch(new URL('/api/index', second.url), { headers: tokenOf(second.url) });
  assert.equal(index.status, 200);
});

test('serve --detach starts a new server when the recorded one is gone', { timeout: 20_000 }, async (t) => {
  const detach = detachIn(t);
  const first = detach();
  process.kill(first.pid, 'SIGKILL'); // no cleanup: its record is left behind
  await gone(first.pid);
  const second = detach();
  assert.notEqual(second.pid, first.pid);
  assert.match(second.out, /^hindsight is running at /);
  assert.equal((await fetch(new URL('/api/index', second.url), { headers: tokenOf(second.url) })).status, 200);
});

// Which config dir is read: $CLAUDE_CONFIG_DIR, else ~/.claude. A temp home holds a copy of a fixture.
function configDirOf(env, cwd) {
  const { CLAUDE_CONFIG_DIR, ...rest } = process.env;
  const r = spawnSync(process.execPath, [BIN, 'json'], { encoding: 'utf8', cwd, env: { ...rest, ...env } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('the config dir: $CLAUDE_CONFIG_DIR when set, resolved from the working directory; else ~/.claude', (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hindsight-home-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const claude = path.join(home, '.claude');
  fs.cpSync(FIXTURE, claude, { recursive: true });
  const homeEnv = { HOME: home, USERPROFILE: home };

  for (const env of [homeEnv, { ...homeEnv, CLAUDE_CONFIG_DIR: '' }]) {
    const index = configDirOf(env);
    assert.equal(index.configDir, claude);
    assert.equal(index.sessions.length, 2);
  }
  assert.equal(configDirOf({ CLAUDE_CONFIG_DIR: '.claude' }, home).configDir, claude);
  assert.equal(configDirOf({ CLAUDE_CONFIG_DIR: FIXTURE }).configDir, FIXTURE);
});

test('a config dir that does not exist reads as no sessions, not an error', (t) => {
  const missing = path.join(os.tmpdir(), 'hindsight-missing-config-dir');
  const index = configDirOf({ CLAUDE_CONFIG_DIR: missing });
  assert.deepEqual([index.projects, index.sessions, index.warnings], [[], [], []]);
});

test('doctor reports on the config dir', () => {
  const r = run('doctor');
  assert.equal(r.status, 0, r.stderr);
  const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.match(r.stdout, new RegExp(`^hindsight: ${version.replaceAll('.', '\\.')}$`, 'm'));
  assert.match(r.stdout, /^Node: \d+\.\d+\.\d+$/m);
  assert.match(r.stdout, new RegExp(`^Config dir: ${FIXTURE.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}$`, 'm'));
  assert.match(r.stdout, /^Sessions: 2 in 1 project$/m);
  assert.match(r.stdout, /^Read 2 sessions in [\d.]+ s\.$/m);
});
