// The installed Chrome, driven over the DevTools protocol with Node's own WebSocket, on hindsight serving made-up
// sessions. What `npm run screenshots` and the showcase's demos (showcase/) share; no dependencies.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/server.mjs';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

const CHROMES = {
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
  win32: [
    path.join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ],
};

function findChrome() {
  const chrome = process.env.CHROME_PATH || (CHROMES[process.platform] ?? []).find((p) => fs.existsSync(p));
  if (chrome) return chrome;
  process.stderr.write('No Chrome found. Set CHROME_PATH to a Chrome or Chromium binary.\n');
  process.exit(1);
}

// Runs use(url) with hindsight serving these fixtures and nothing else, so no real session can show. They're served
// from a neutral path, so no username shows in the header's config dir.
export async function withDemoSessions(fixtures, use) {
  const base = process.platform === 'win32' ? path.join(os.tmpdir(), 'hindsight-demo') : '/tmp/hindsight-demo';
  const configDir = path.join(base, '.claude');
  fs.rmSync(base, { recursive: true, force: true });
  for (const name of fixtures) {
    fs.cpSync(path.join(ROOT, 'test', 'fixtures', name, 'projects'), path.join(configDir, 'projects'), { recursive: true });
  }
  const server = await startServer({ configDir, webDir: path.join(ROOT, 'web') });
  try {
    return await use(server.url);
  } finally {
    await server.close();
    fs.rmSync(base, { recursive: true, force: true });
  }
}

export const demoFixtures = fs.readdirSync(path.join(ROOT, 'test', 'fixtures')).filter((d) => d.startsWith('demo-'));

// Runs use(tab) in a Chrome of its own, with a new profile, and closes it after. args: more of Chrome's own switches;
// address: what it starts on. The tab has:
//   cdp(method, params)   sends a DevTools command and resolves with its result
//   on(event, fn)         calls fn with the params of each such event
//   js(expression)        resolves with the expression's value in the page
export async function withChrome({ args = [], address = 'about:blank' }, use) {
  const chrome = findChrome();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hindsight-chrome-'));
  // A fixed timezone keeps the times on the cards the same on every machine.
  const env = { ...process.env, TZ: 'America/New_York' };
  const p = spawn(chrome, ['--no-first-run', `--user-data-dir=${profile}`, '--remote-debugging-port=0', ...args, address], { stdio: 'ignore', env });
  try {
    // Port 0: Chrome picks a free one and writes it to DevToolsActivePort in the profile.
    const portFile = path.join(profile, 'DevToolsActivePort');
    const port = await until(() => fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const page = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'));
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const waiting = new Map();
    const listeners = new Map();
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.method) { listeners.get(d.method)?.(d.params); return; }
      const { resolve, reject, method } = waiting.get(d.id);
      waiting.delete(d.id);
      if (d.error) reject(new Error(`Chrome refused ${method}: ${d.error.message}`));
      else resolve(d.result);
    };
    ws.onclose = () => { for (const { reject } of waiting.values()) reject(new Error('Chrome was closed')); };
    const cdp = (method, params = {}) => new Promise((resolve, reject) => {
      if (ws.readyState !== WebSocket.OPEN) { reject(new Error('Chrome was closed')); return; }
      waiting.set(++id, { resolve, reject, method });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const on = (event, fn) => listeners.set(event, fn);
    const js = async (expression) => (await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;
    const result = await use({ cdp, on, js });
    ws.close();
    return result;
  } finally {
    // Gone before its profile is removed, which it writes to until it exits.
    if (p.exitCode === null && p.signalCode === null) {
      const exited = new Promise((resolve) => p.once('exit', resolve));
      p.kill();
      await exited;
    }
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

// Whether the page has read the sessions and drawn its first view.
export const isReady = (js) => js(`Boolean(document.getElementById('q')) && !document.getElementById('loading')`);

// Resolves with fn's first truthy value, trying every 100ms for up to 10s.
export async function until(fn, what = 'Chrome') {
  for (let i = 0; i < 100; i++) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${what}`);
}
