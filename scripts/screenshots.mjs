#!/usr/bin/env node
// npm run screenshots: retakes docs/images/{timeline,turns,fork}-{light,dark}.png from the demo-* fixtures, so the
// README's images follow every UI change. Uses the installed Chrome (or CHROME_PATH); no dependencies. A shot with
// search runs it in the page first (over the DevTools protocol, with Node's own WebSocket): type it, pick a result.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIXTURES = path.join(ROOT, 'test', 'fixtures');
const OUT = path.join(ROOT, 'docs', 'images');
// Each shot: its file name, the window size, and the page's query. All at 1800 wide: the map then fits the
// demo family's three columns with nothing cut at the edge, and the turn view's minimap shows as the side strip.
const SHOTS = [
  { name: 'timeline', size: '1800,900', query: { session: 'demo-checkout' } },
  { name: 'turns', size: '1800,900', query: { session: 'demo-checkout', view: 'turns' } },
  { name: 'fork', size: '1800,900', query: { session: 'demo-stripe', view: 'turns' } },
  // Result 1 in the list: Checkout redesign's turn 3, matched in its prompt, its reply and two files, above a rewound one.
  { name: 'search', size: '1800,900', query: { session: 'demo-checkout' }, search: { q: 'payment', hit: 1 } },
];

const CHROMES = {
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
  win32: [
    path.join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ],
};

const chrome = process.env.CHROME_PATH || (CHROMES[process.platform] ?? []).find((p) => fs.existsSync(p));
if (!chrome) {
  process.stderr.write('No Chrome found. Set CHROME_PATH to a Chrome or Chromium binary.\n');
  process.exit(1);
}

// A fixed timezone keeps the times on the cards the same on every machine.
const CHROME_ENV = { ...process.env, TZ: 'America/New_York' };

// A neutral path, so no username shows in the header's config dir.
const base = process.platform === 'win32' ? path.join(os.tmpdir(), 'hindsight-demo') : '/tmp/hindsight-demo';
const configDir = path.join(base, '.claude');
fs.rmSync(base, { recursive: true, force: true });
for (const dir of fs.readdirSync(FIXTURES).filter((d) => d.startsWith('demo-'))) {
  fs.cpSync(path.join(FIXTURES, dir, 'projects'), path.join(configDir, 'projects'), { recursive: true });
}

const server = await startServer({ configDir, webDir: path.join(ROOT, 'web') });
try {
  fs.mkdirSync(OUT, { recursive: true });
  for (const shot of SHOTS) for (const scheme of ['light', 'dark']) {
    const url = new URL(server.url);
    for (const [k, v] of Object.entries(shot.query)) url.searchParams.set(k, v);
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hindsight-chrome-'));
    const file = path.join(OUT, `${shot.name}-${scheme}.png`);
    if (shot.search) await searchShot(url.href, shot, scheme, profile, file);
    // Async, not execFileSync: the server runs in this process and must keep answering.
    else await run(chrome, [
      '--headless', '--disable-gpu', '--hide-scrollbars', '--no-first-run', `--user-data-dir=${profile}`,
      `--window-size=${shot.size}`, `--blink-settings=preferredColorScheme=${scheme === 'dark' ? 0 : 1}`,
      '--virtual-time-budget=5000', `--screenshot=${file}`, url.href,
    ]);
    fs.rmSync(profile, { recursive: true, force: true });
    process.stdout.write(`${path.relative(ROOT, file)}\n`);
  }
} finally {
  await server.close();
  fs.rmSync(base, { recursive: true, force: true });
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: 'ignore', env: CHROME_ENV });
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Chrome exited with code ${code}`))));
  });
}

// Opens the page in Chrome driven over the DevTools protocol, types the shot's search, clicks its result (a real
// click, not Enter: Enter on the result already previewed opens it), and saves the window as it then stands.
async function searchShot(href, shot, scheme, profile, file) {
  const [width, height] = shot.size.split(',').map(Number);
  const p = spawn(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', `--user-data-dir=${profile}`,
    `--window-size=${shot.size}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore', env: CHROME_ENV });
  try {
    // Port 0: Chrome picks a free one and writes it to DevToolsActivePort in the profile.
    const portFile = path.join(profile, 'DevToolsActivePort');
    const port = await until(() => fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').split('\n')[0]);
    const page = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'));
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const waiting = new Map();
    ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); waiting.delete(d.id); };
    const cdp = (method, params = {}) => new Promise((resolve) => { waiting.set(++id, resolve); ws.send(JSON.stringify({ id, method, params })); });
    const js = async (expr) => (await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.result?.value;
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await cdp('Page.navigate', { url: href });
    await until(() => js(`Boolean(document.getElementById('q')) && !document.getElementById('loading')`));
    await js(`(() => { const q = document.getElementById('q'); q.value = ${JSON.stringify(shot.search.q)}; q.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await until(() => js(`document.querySelectorAll('.rv [data-hit]').length > ${shot.search.hit}`));
    await js(`document.querySelectorAll('.rv [data-hit]')[${shot.search.hit}].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))`);
    await until(() => js(`Boolean(document.querySelector('#detail [data-open]')) && !document.querySelector('body > .detail')`)); // previewed, its crossfade over
    const shotData = await cdp('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(shotData.result.data, 'base64'));
    ws.close();
  } finally {
    // Gone before its profile is removed, which it writes to until it exits.
    const exited = new Promise((resolve) => p.once('exit', resolve));
    p.kill();
    await exited;
  }
}

// Resolves with fn's first truthy value, trying every 100ms for up to 10s.
async function until(fn) {
  for (let i = 0; i < 100; i++) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Timed out waiting for Chrome');
}
