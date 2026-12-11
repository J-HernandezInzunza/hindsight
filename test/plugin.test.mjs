// The plugin's commands: /hindsight:lookback opens the view, /hindsight:doctor reports. A plugin skill's
// command is /<plugin>:<skill directory>, so the directories are the command names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const skill = (name) => fileURLToPath(new URL(`../skills/${name}/SKILL.md`, import.meta.url));

test('/hindsight:lookback starts the server on the current session and says it opens the browser', () => {
  const text = fs.readFileSync(skill('lookback'), 'utf8');
  assert.match(text, /^description: .*browser/m);
  assert.match(text, /src\/cli\.mjs" serve --detach --session "\$\{CLAUDE_SESSION_ID\}"/);
  assert.match(text, /^disable-model-invocation: true$/m);
});

test('the old /hindsight:hindsight command is gone, and doctor stays', () => {
  assert.equal(fs.existsSync(skill('hindsight')), false);
  assert.equal(fs.existsSync(skill('doctor')), true);
});
