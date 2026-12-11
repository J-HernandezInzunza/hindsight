#!/usr/bin/env node
// hindsight serve [--no-open] [--session <id>] [--detach]: starts the local view and opens it in the
// browser, on the given session. --detach runs the server in its own process and returns once it's up.
// hindsight json [--session <id>]: prints the data contract.
// hindsight doctor: reports Node, the config dir, session count, read time and format warnings.
// All read the Claude config dir ($CLAUDE_CONFIG_DIR, else ~/.claude). Read-only.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nodeProblem } from './requirements.mjs';

// Before loading the rest, which may use anything Node 22 has.
const tooOld = nodeProblem();
if (tooOld) {
  process.stderr.write(`${tooOld}\n`);
  process.exit(1);
}
const { createExtractor } = await import('./index.mjs');
const { startServer, readReport } = await import('./server.mjs');
const { doctorReport } = await import('./doctor.mjs');

const USAGE = 'usage: hindsight serve [--no-open] [--session <id>] [--detach]\n       hindsight json [--session <id>]\n       hindsight doctor';
const WEB_DIR = fileURLToPath(new URL('../web/', import.meta.url));

function fail(message, code) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const [command, ...rest] = process.argv.slice(2);

if (command === 'json') json(rest);
else if (command === 'serve') await serve(rest);
else if (command === 'doctor' && !rest.length) doctor();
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

function doctor() {
  const extractor = createExtractor({ configDir });
  const t0 = performance.now();
  const index = extractor.index();
  const ms = performance.now() - t0;
  const exists = fs.existsSync(configDir);
  const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  process.stdout.write(`${doctorReport({ version, node: process.versions.node, configDir: index.configDir, exists, index, ms })}\n`);
}

async function serve(args) {
  let open = true;
  let detach = false;
  let sessionId = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--no-open') open = false;
    else if (args[i] === '--detach') detach = true;
    else if (args[i] === '--session' && args[i + 1] && !args[i + 1].startsWith('--')) sessionId = args[++i];
    else fail(USAGE, 2);
  }
  if (detach) return serveDetached(sessionId, open);

  const server = await startServer({ configDir, webDir: WEB_DIR });
  const u = new URL(server.url);
  if (sessionId !== null) u.searchParams.set('session', sessionId);
  const url = u.href;
  // Started by serveDetached: report over IPC, which the parent prints; nothing reads stdout.
  if (process.send) {
    process.send({ url });
    const { sessions, ms } = server.warm();
    process.send({ read: readReport(sessions, ms) });
    process.disconnect();
    return server.closed;
  }
  process.stdout.write(`hindsight is running at ${url}\nIt stops after 15 minutes with no page open, or press Ctrl+C.\n`);
  if (open) openBrowser(url);
  const { sessions, ms } = server.warm();
  process.stdout.write(`${readReport(sessions, ms)}\n`);
  process.on('SIGINT', () => process.exit(0));
  await server.closed;
}

// Runs the server in a detached process so it outlives this one (and the Claude Code task that ran
// it), prints what the server reports, and exits. The server's idle and lifetime limits end it.
async function serveDetached(sessionId, open) {
  const args = [fileURLToPath(import.meta.url), 'serve', ...(sessionId === null ? [] : ['--session', sessionId])];
  const child = spawn(process.execPath, args, { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
  child.on('exit', (code) => fail(`hindsight: the server stopped before it started (exit code ${code}).`, 1));
  child.on('message', (m) => {
    if (m.url) {
      process.stdout.write(`hindsight is running at ${m.url} (process ${child.pid}).\nIt stops after 15 minutes with no page open.\n`);
      if (open) openBrowser(m.url);
    }
    if (m.read) {
      process.stdout.write(`${m.read}\n`);
      child.removeAllListeners('exit');
      child.disconnect();
      child.unref();
    }
  });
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
