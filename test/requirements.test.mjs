import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nodeProblem } from '../src/requirements.mjs';

test('Node 22 and later are fine', () => {
  for (const v of ['22.0.0', '22.11.1', '24.3.0', '30.0.0']) assert.equal(nodeProblem(v), null, v);
});

test('older Node gets a message naming both versions', () => {
  assert.equal(nodeProblem('20.18.0'), 'hindsight needs Node 22 or later; this is Node 20.18.0. Install a newer Node from https://nodejs.org.');
  assert.match(nodeProblem('18.0.0'), /Node 18\.0\.0/);
});
