#!/usr/bin/env node
// npm run screenshots: retakes docs/images/<shot>-{light,dark}.png (SHOTS below) from the demo-* fixtures, so the
// README's images follow every UI change. Uses the installed Chrome (or CHROME_PATH); no dependencies. A shot with
// search runs it in the page first (over the DevTools protocol, with Node's own WebSocket): type it, pick a result.
// A compare shot clicks its Compare side by side button.
// `-- --scale 2 --out <dir>` takes the same shots at twice the pixel density into another directory (defaults: 1, docs/images).

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { demoFixtures, isReady, ROOT, until, withChrome, withDemoSessions } from './chrome.mjs';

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

fs.mkdirSync(OUT, { recursive: true });
await withDemoSessions(demoFixtures, async (address) => {
  for (const shot of SHOTS) for (const scheme of ['light', 'dark']) {
    const url = new URL(address);
    for (const [k, v] of Object.entries(shot.query)) url.searchParams.set(k, v);
    const file = path.join(OUT, `${shot.name}-${scheme}.png`);
    await shoot(url.href, shot, scheme, file);
    process.stdout.write(`${path.relative(ROOT, file)}\n`);
  }
});

// Opens the page in Chrome driven over the DevTools protocol, does what the shot needs, lets the page settle, and saves
// the window as it then stands. A search: types it, clicks its result (a real click, not Enter: Enter on the result
// already previewed opens it). A breakdown: opens the panel's Context breakdown tab, picks the view, and steps the
// slider to the named pick. Settling (fonts, two frames, a quiet moment) lets the panel's size observers set its edge
// fades before the capture, which a fixed time budget didn't: shots differed run to run.
async function shoot(href, shot, scheme, file) {
  const [width, height] = shot.size.split(',').map(Number);
  await withChrome({ args: ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--window-size=${shot.size}`] }, async ({ cdp, js }) => {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: SCALE, mobile: false });
    // Reduced motion turns the app's transitions off, so a shot never lands mid-fade.
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    await cdp('Page.navigate', { url: href });
    await until(() => isReady(js));
    if (shot.breakdown) await breakdown(js, shot.breakdown);
    if (shot.search) await search(js, shot.search);
    if (shot.compare) await compare(js, shot.compare);
    await js(`document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 500)))))`);
    const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
  });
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
