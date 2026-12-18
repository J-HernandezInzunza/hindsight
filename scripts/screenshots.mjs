#!/usr/bin/env node
// npm run screenshots: retakes docs/images/{timeline,turns,fork}-{light,dark}.png from the demo-* fixtures, so the
// README's images follow every UI change. Uses the installed Chrome (or CHROME_PATH); no dependencies.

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
    // Async, not execFileSync: the server runs in this process and must keep answering.
    await run(chrome, [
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
    // A fixed timezone keeps the times on the cards the same on every machine.
    const p = spawn(cmd, args, { stdio: 'ignore', env: { ...process.env, TZ: 'America/New_York' } });
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Chrome exited with code ${code}`))));
  });
}
