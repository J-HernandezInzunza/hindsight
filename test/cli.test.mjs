import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/hindsight.mjs', import.meta.url));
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
  for (const args of [[], ['serve-me'], ['json', '--session'], ['json', '--bogus']]) {
    const r = run(...args);
    assert.equal(r.status, 2, `args: ${args.join(' ')}`);
    assert.match(r.stderr, /usage: hindsight json/);
  }
});
