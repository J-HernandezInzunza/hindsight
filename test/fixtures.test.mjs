import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generate, CASE_NAMES } from '../scripts/build-fixtures.mjs';

const committed = fileURLToPath(new URL('./fixtures/', import.meta.url));

// Manual walk: readdirSync's `recursive` option needs Node 18.17+.
function listFiles(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? listFiles(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name))]))
    .sort();
}

test('the generator reproduces the committed fixtures byte for byte', () => {
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'hindsight-fixtures-'));
  try {
    generate(fresh);
    const files = listFiles(fresh);
    assert.deepEqual(listFiles(committed), files, 'fixture file list differs; run npm run fixtures');
    for (const f of files) {
      assert.ok(
        fs.readFileSync(path.join(fresh, f)).equals(fs.readFileSync(path.join(committed, f))),
        `${f} differs; run npm run fixtures`,
      );
    }
  } finally {
    fs.rmSync(fresh, { recursive: true, force: true });
  }
});

test('there is a fixture for every case', () => {
  assert.deepEqual(fs.readdirSync(committed).sort(), [...CASE_NAMES].sort());
});
