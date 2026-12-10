import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generate, CASE_NAMES } from '../scripts/build-fixtures.mjs';

const committed = fileURLToPath(new URL('./fixtures/', import.meta.url));

function listFiles(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)))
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
