import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nodeProblem } from '../src/requirements.mjs';

test('Node 24 and later are fine', () => {
  for (const v of ['24.0.0', '24.24.0', '26.15.0', '30.0.0']) assert.equal(nodeProblem(v), null, v);
});

test('older Node gets a message naming both versions', () => {
  assert.equal(nodeProblem('22.24.0'), 'hindsight needs Node 24 or later; this is Node 22.24.0. Install a newer Node from https://nodejs.org.');
  assert.match(nodeProblem('20.18.0'), /Node 20\.18\.0/);
});
