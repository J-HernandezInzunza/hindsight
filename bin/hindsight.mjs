#!/usr/bin/env node
// hindsight serve [--no-open]: starts the local view and opens it in the browser.
// hindsight json [--session <id>]: prints the data contract.
// Both read the Claude config dir ($CLAUDE_CONFIG_DIR, else ~/.claude). Read-only.

import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createExtractor } from '../src/index.mjs';
import { startServer, readReport } from '../src/server.mjs';

const USAGE = 'usage: hindsight serve [--no-open]\n       hindsight json [--session <id>]';
const WEB_DIR = fileURLToPath(new URL('../web/', import.meta.url));

function fail(message, code) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const [command, ...rest] = process.argv.slice(2);

if (command === 'json') json(rest);
else if (command === 'serve') await serve(rest);
else fail(USAGE, 2);

function json(args) {
  let sessionId = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--session' && args[i + 1] && !args[i + 1].startsWith('--')) sessionId = args[++i];
    else fail(USAGE, 2);
  }
  const extractor = createExtractor({ configDir });
  const out = sessionId === null ? extractor.index() : extractor.session(sessionId);
  if (out === null) fail(`hindsight: no session ${sessionId} in ${path.resolve(configDir)}`, 1);
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
}

async function serve(args) {
  let open = true;
  for (const a of args) {
    if (a === '--no-open') open = false;
    else fail(USAGE, 2);
  }
  const { url, closed, warm } = await startServer({ configDir, webDir: WEB_DIR });
  process.stdout.write(`hindsight is running at ${url}\nIt stops after 15 minutes with no page open, or press Ctrl+C.\n`);
  if (open) openBrowser(url);
  const { sessions, ms } = warm();
  process.stdout.write(`${readReport(sessions, ms)}\n`);
  process.on('SIGINT', () => process.exit(0));
  await closed;
}

// Best effort: if no browser opens, the URL is already printed.
function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
      : ['xdg-open', [url]];
  // windowsVerbatimArguments keeps start's empty title "" from being escaped into a literal title.
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: true });
  child.on('error', () => process.stderr.write(`Couldn't open a browser. Open ${url} yourself.\n`));
  child.unref();
}
