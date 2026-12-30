// npm run record [-- <story> ...]: plays the showcase's stories in a Chrome without a window, and films each in light and
// dark into showcase/recorded/<story>/: a film and a cue sheet per theme, and a manifest of what was filmed and when.
// The captions and the pointer aren't in the film: the showcase site adds them.
//
// npm run record:preview [-- <story> ...]: plays them in a window instead, in light, and saves nothing.
//
// Both show made-up sessions only, never your own.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { demoFixtures, isReady, ROOT, until, withChrome, withDemoSessions } from '../scripts/chrome.mjs';
import { develop, filmSize, startFilming } from './film.mjs';
import { cueSheet, sessionListWidth, setStage, size } from './stage.mjs';
import { timing } from './timing.mjs';

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const config = readJson('showcase/showcase.json');
const { values: { preview }, positionals } = parseArgs({ options: { preview: { type: 'boolean' } }, allowPositionals: true });
const unknown = positionals.filter((id) => !fs.existsSync(path.join(ROOT, 'showcase/stories', id)));
if (unknown.length) fail(`No story named ${unknown.join(' or ')} in showcase/stories/.`);
const stories = positionals.length ? positionals : config.stories;

function fail(message) {
  console.error(message);
  process.exit(1);
}

const showcaseFixtures = fs.readdirSync(path.join(ROOT, 'test/fixtures')).filter((name) => name.startsWith('showcase-'));

const shared = ['--hide-scrollbars', '--no-default-browser-check'];
const titleBar = 28;
// Twice the pixels, as on a Retina screen.
const unseen = { args: [...shared, '--headless=new', '--force-device-scale-factor=2', `--window-size=${size.width},${size.height}`] };
// --app: a window with no tabs or address bar.
const seen = (address) => ({ args: [...shared, `--window-size=${size.width},${size.height + titleBar}`], address: `--app=${address}` });

/** Plays a story from start to end. With film, it's filmed; what comes back is the film and its cues. */
async function perform(id, address, { theme, film }) {
  const story = { id, ...readJson(`showcase/stories/${id}/story.json`) };
  const { session, remembered, setUp, play } = await import(`./stories/${id}/play.mjs`);
  return withChrome(film ? unseen : seen(address), async (tab) => {
    const { cdp, js } = tab;
    await cdp('Page.enable');
    await cdp('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 0, mobile: false });
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'no-preference' }] });
    // hindsight keeps these in the browser. As for someone who has dragged the session list narrower, and who knows the
    // double-click, so its hint doesn't come up over the map. A story can add its own.
    const kept = { railW: sessionListWidth, zoomHint: '{"learned":true}', ...remembered };
    const keep = Object.entries(kept).map(([key, value]) => `localStorage.setItem('hindsight.${key}', '${value}');`);
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: keep.join('\n') });
    await cdp('Page.navigate', { url: `${address}&session=${session}` });
    await until(() => isReady(js), 'hindsight to open');
    await js('document.fonts.ready.then(() => true)');
    await pause(1000); // the loading screen's fade
    const { actions, cues } = setStage(tab, story);
    await setUp?.(actions);

    const stop = film && await startFilming(tab);
    await pause(timing.lead);
    await play(actions);
    await pause(timing.tail);
    return film && { film: await stop(), cues };
  });
}

async function record(id, address) {
  const uncommitted = git('status', '--porcelain');
  if (uncommitted) console.log(`These aren't committed, so this recording can't go on the live site. It's fine for trying things out.\n${uncommitted}\n`);
  const finished = path.join(ROOT, 'showcase/recorded', id);
  // Filmed beside the last recording, which it replaces once all of it is there. One that stops partway replaces nothing.
  const folder = `${finished}.new`;
  const manifest = {
    contract: config.contract,
    version: readJson('package.json').version,
    commit: git('rev-parse', 'HEAD'),
    uncommitted: uncommitted !== '',
    recorded: new Date().toISOString(),
  };
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  for (const theme of config.themes) {
    console.log(`Filming ${id} in ${theme}`);
    const { film, cues } = await perform(id, address, { theme, film: true });
    const mp4 = path.join(folder, `${theme}.mp4`);
    await develop(film, mp4);
    writeJson(path.join(folder, `${theme}.cues.json`), cueSheet(cues, film, filmSize(mp4)));
  }
  writeJson(path.join(folder, 'manifest.json'), manifest);
  fs.rmSync(finished, { recursive: true, force: true });
  fs.renameSync(folder, finished);
}

if (!preview) {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  } catch {
    fail('Recording needs ffmpeg: brew install ffmpeg');
  }
}
try {
  await withDemoSessions([...showcaseFixtures, ...demoFixtures], async (address) => {
    for (const id of stories) {
      if (preview) {
        console.log(`Playing ${id}`);
        await perform(id, address, { theme: 'light', film: false });
      } else {
        await record(id, address);
      }
    }
  });
} catch (error) {
  fail(error.message);
}
if (!preview) console.log(`\nRecorded ${stories.join(', ')} to showcase/recorded/. Next, in tools-showcase: npm run showcase -- hindsight ${stories.join(' ')}`);
