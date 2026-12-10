#!/usr/bin/env node
// hindsight json [--session <id>]
// Prints the data contract for the Claude config dir ($CLAUDE_CONFIG_DIR, else ~/.claude). Read-only.

import os from 'node:os';
import path from 'node:path';
import { createExtractor } from '../src/index.mjs';

const USAGE = 'usage: hindsight json [--session <id>]';

function fail(message, code) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

const [command, ...rest] = process.argv.slice(2);
if (command !== 'json') fail(USAGE, 2);

let sessionId = null;
for (let i = 0; i < rest.length; i++) {
  if (rest[i] === '--session' && rest[i + 1] && !rest[i + 1].startsWith('--')) sessionId = rest[++i];
  else fail(USAGE, 2);
}

const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const extractor = createExtractor({ configDir });
const out = sessionId === null ? extractor.index() : extractor.session(sessionId);
if (out === null) fail(`hindsight: no session ${sessionId} in ${path.resolve(configDir)}`, 1);
process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
