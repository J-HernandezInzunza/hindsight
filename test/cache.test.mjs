import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createExtractor } from '../src/index.mjs';

const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

function copyFixture(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hindsight-cache-'));
  fs.cpSync(fixture(name), dir, { recursive: true });
  return dir;
}

function snapshot(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return snapshot(p, base);
    const st = fs.statSync(p);
    return [[path.relative(base, p), st.mtimeMs, st.size, fs.readFileSync(p, 'utf8')]];
  });
}

test('unchanged files are read once; a changed file is read again', (t) => {
  const dir = copyFixture('simple-fork');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const x = createExtractor({ configDir: dir });

  x.index();
  assert.equal(x.stats.reads, 2);
  x.index();
  x.session('sf-fork');
  assert.equal(x.stats.reads, 2, 'unchanged files come from the cache');

  const file = path.join(dir, 'projects', '-fx-simple-fork', 'sf-fork.jsonl');
  const line = JSON.stringify({
    parentUuid: 'sf-fork:3', isSidechain: false, cwd: '/fx/simple-fork', sessionId: 'sf-fork', gitBranch: 'main',
    type: 'user', message: { role: 'user', content: 'One more thing' }, uuid: 'sf-fork:4', timestamp: '2026-01-05T09:30:00.000Z',
  });
  fs.appendFileSync(file, `${line}\n`);
  const fork = x.index().sessions.find((s) => s.id === 'sf-fork');
  assert.equal(x.stats.reads, 3, 'only the changed file is read again');
  assert.equal(fork.turnCount, 2);
  assert.equal(fork.last.prompt, 'One more thing');
});

test('the model is built once and reused until a file changes', (t) => {
  const dir = copyFixture('fork-of-fork');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const x = createExtractor({ configDir: dir });

  const first = x.index();
  for (const s of first.sessions) x.session(s.id);
  x.index();
  assert.equal(x.stats.models, 1, 'no file changed, so the model is reused');

  const file = path.join(dir, 'projects', '-fx-fork-of-fork', 'ff-b.jsonl');
  const line = JSON.stringify({
    parentUuid: null, isSidechain: false, cwd: '/fx/fork-of-fork', sessionId: 'ff-b', gitBranch: 'main',
    type: 'user', message: { role: 'user', content: 'And a completion script' }, uuid: 'ff-b:new', timestamp: '2026-01-05T09:40:00.000Z',
  });
  fs.appendFileSync(file, `${line}\n`);
  x.session('ff-a');
  assert.equal(x.stats.models, 2, 'a changed file rebuilds the model');

  fs.rmSync(file);
  assert.equal(x.index().sessions.some((s) => s.id === 'ff-b'), false);
  assert.equal(x.stats.models, 3, 'a deleted file rebuilds the model');
});

test('a reused model gives the same output as a fresh one', () => {
  const dir = fixture('fork-of-fork');
  const reused = createExtractor({ configDir: dir, now: () => new Date(0) });
  reused.index();
  const fresh = createExtractor({ configDir: dir, now: () => new Date(0) });
  assert.deepEqual(reused.index(), fresh.index());
  for (const s of fresh.index().sessions) assert.deepEqual(reused.session(s.id), fresh.session(s.id));
});

test('a deleted file drops out of the index', (t) => {
  const dir = copyFixture('simple-fork');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const x = createExtractor({ configDir: dir });
  x.index();
  fs.rmSync(path.join(dir, 'projects', '-fx-simple-fork', 'sf-root.jsonl'));
  const fork = x.index().sessions.find((s) => s.id === 'sf-fork');
  assert.equal(fork.parent.missing, true);
});

test('nothing is written to the config dir', () => {
  const dir = fixture('continuation');
  const before = snapshot(dir);
  const x = createExtractor({ configDir: dir });
  for (const s of x.index().sessions) x.session(s.id);
  assert.deepEqual(snapshot(dir), before);
});

test('a missing config dir gives an empty index, not a crash', () => {
  const x = createExtractor({ configDir: path.join(os.tmpdir(), 'hindsight-does-not-exist') });
  const index = x.index();
  assert.deepEqual([index.projects, index.sessions, index.warnings], [[], [], []]);
});
