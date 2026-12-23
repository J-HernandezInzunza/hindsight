#!/usr/bin/env node
// npm run screenshots: retakes docs/images/<shot>-{light,dark}.png (SHOTS below) from the demo-* fixtures, so the
// README's images follow every UI change. Uses the installed Chrome (or CHROME_PATH); no dependencies. A shot with
// search runs it in the page first (over the DevTools protocol, with Node's own WebSocket): type it, pick a result.
// A compare shot clicks its Compare side by side button.
// `-- --scale 2 --out <dir>` takes the same shots at twice the pixel density into another directory (defaults: 1, docs/images).

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { startServer } from '../src/server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FIXTURES = path.join(ROOT, 'test', 'fixtures');
const { values: opts } = parseArgs({ options: { scale: { type: 'string', default: '1' }, out: { type: 'string' } } });
const SCALE = Number(opts.scale);
const OUT = opts.out ? path.resolve(opts.out) : path.join(ROOT, 'docs', 'images');
// Each shot: its file name, the window size, and the page's query. All at 1800 wide: the map then fits the
// demo family's three columns with nothing cut at the edge, and the turn view's minimap shows as the side strip.
const SHOTS = [
  // The three attempts from the reproduced bug; the panel holds the original's rough patches.
  { name: 'timeline', size: '1800,900', query: { session: 'demo-double-charge' } },
  // The same map with the fork that got there picked: the panel's How it split sets its ending beside the original's.
  // For the website only, which crops the two forks and their endings. Taller than the rest so the zoom control sits
  // further below the forks, and the crop needs less empty map above them; the map lays out the same.
  { name: 'attempts', size: '1800,1100', query: { session: 'demo-idempotency' } },
  { name: 'turns', size: '1800,900', query: { session: 'demo-double-charge', view: 'turns' } },
  { name: 'fork', size: '1800,900', query: { session: 'demo-idempotency', view: 'turns' } },
  // The winning fork's rewind side by side: the key on the cart id, discarded, and the turns that replaced it, on to
  // the pull request.
  { name: 'rewind', size: '1800,900', query: { session: 'demo-idempotency', view: 'turns' }, compare: '[data-cmpr]' },
  // Result 3 in the list, in another project two days earlier: the same idea, found from the storefront's fork.
  { name: 'search', size: '1800,900', query: { session: 'demo-double-charge' }, search: { q: 'idempotency', hit: 2 } },
  // The context breakdown, Over time, at the original's fullest call (171k, the end of turn 5): the test output that
  // filled it, the automatic compaction's drop after it; the rows under it make up that call's context.
  { name: 'context', size: '1800,900', query: { session: 'demo-double-charge' }, breakdown: { view: 'time', pick: 'End of turn 5' } },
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

// A fixed timezone keeps the times on the cards the same on every machine. Reduced motion (both paths below) turns the
// app's transitions off, so a shot never lands mid-fade (the panel's edge fades made shots differ run to run).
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
    await shoot(url.href, shot, scheme, profile, file);
    fs.rmSync(profile, { recursive: true, force: true });
    process.stdout.write(`${path.relative(ROOT, file)}\n`);
  }
} finally {
  await server.close();
  fs.rmSync(base, { recursive: true, force: true });
}

// Opens the page in Chrome driven over the DevTools protocol, does what the shot needs, lets the page settle, and saves
// the window as it then stands. A search: types it, clicks its result (a real click, not Enter: Enter on the result
// already previewed opens it). A breakdown: opens the panel's Context breakdown tab, picks the view, and steps the
// slider to the named pick. Settling (fonts, two frames, a quiet moment) lets the panel's size observers set its edge
// fades before the capture, which a fixed time budget didn't: shots differed run to run.
async function shoot(href, shot, scheme, profile, file) {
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
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: SCALE, mobile: false });
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    await cdp('Page.navigate', { url: href });
    await until(() => js(`Boolean(document.getElementById('q')) && !document.getElementById('loading')`));
    if (shot.breakdown) await breakdown(js, shot.breakdown);
    if (shot.search) await search(js, shot.search);
    if (shot.compare) await compare(js, shot.compare);
    await js(`document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 500)))))`);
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

async function search(js, { q, hit }) {
  await js(`(() => { const box = document.getElementById('q'); box.value = ${JSON.stringify(q)}; box.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await until(() => js(`document.querySelectorAll('.rv [data-hit]').length > ${hit}`));
  await js(`document.querySelectorAll('.rv [data-hit]')[${hit}].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))`);
  await until(() => js(`Boolean(document.querySelector('#detail [data-open]')) && !document.querySelector('body > .detail')`)); // previewed, its crossfade over
}

// Clicks the Compare side by side button the selector names, in the turn view, and waits for the comparison.
async function compare(js, selector) {
  await until(() => js(`Boolean(document.querySelector(${JSON.stringify(selector)}))`));
  await js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  await until(() => js(`Boolean(document.querySelector('.cmp'))`));
}

// The panel's Context breakdown, in `view`, at the pick whose name starts with `pick` (the slider's aria-valuetext), or
// at the last call for 'last'.
async function breakdown(js, { view, pick }) {
  await until(() => js(`Boolean(document.querySelector('#detail [data-ptab=breakdown]'))`));
  await js(`document.querySelector('#detail [data-ptab=breakdown]').click()`);
  await until(() => js(`Boolean(document.querySelector('#detail [data-cbscrub]')) && !document.querySelector('body > .detail')`));
  await js(`document.querySelector('#detail [data-cbview=${view}]').click()`);
  const found = await js(`(() => {
    const step = (k) => document.querySelector('#detail [data-cbscrub]').dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    if (${JSON.stringify(pick)} === 'last') { step('End'); return true; }
    step('Home');
    for (let i = 0; i < 1000; i++) {
      const s = document.querySelector('#detail [data-cbscrub]');
      if (s.getAttribute('aria-valuetext').startsWith(${JSON.stringify(pick)})) return true;
      if (s.getAttribute('aria-valuenow') === s.getAttribute('aria-valuemax')) return false;
      step('ArrowRight');
    }
    return false;
  })()`);
  if (!found) throw new Error(`No pick named "${pick}" in the breakdown`);
  await new Promise((r) => setTimeout(r, 400)); // the rows settle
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
