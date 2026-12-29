// What a story can do on the page. Each step happens at timing.mjs's pace and is noted in a cue sheet, which tells the
// showcase site where the captions, the pointer and its clicks go. Nothing is drawn on the page itself.
import { timing } from './timing.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (n, places) => Number(n.toFixed(places));

/**
 * The page's size. The site shows it 1148 wide, so a wider one has smaller text there. This is about the narrowest that
 * stands the minimap upright beside the turns, with the session list at its narrowest too. The height keeps the shape of
 * the site's frame.
 */
export const size = { width: 1260, height: 870 };
export const sessionListWidth = 200;

// Runs in the page: where `along` an element to click, if it's in view with nothing over it.
function placeOf(selector, along) {
  const el = document.querySelector(selector);
  if (!el) return null;
  const box = el.getBoundingClientRect();
  const at = { x: box.left + box.width * along, y: box.top + box.height / 2 };
  return el.contains(document.elementFromPoint(at.x, at.y)) ? at : null;
}

// Runs in the page too.
function isShowing(selector, text) {
  const el = document.querySelector(selector);
  return Boolean(el?.checkVisibility() && el.textContent.includes(text));
}

// Runs in the page too: whether each of these elements shows from its first line to its last.
function areInView(selector) {
  const els = [...document.querySelectorAll(selector)];
  return els.length > 0 && els.every((el) => {
    const { left, top, bottom } = el.getBoundingClientRect();
    return [top + 6, bottom - 6].every((y) => el.contains(document.elementFromPoint(left + 12, y)));
  });
}

/** The actions a story plays with, and the cues they note. */
export function setStage({ cdp, js }, story, { pause = wait, say = console.log } = {}) {
  const cues = [];
  const cue = (kind) => cues.push({ at: Date.now(), ...kind });
  const inPage = (fn, ...args) => js(`(${fn})(...${JSON.stringify(args)})`);

  /** Resolves with what `find` finds, once it finds something. */
  async function once(find, missing) {
    for (const start = Date.now(); Date.now() - start < 10_000; await wait(50)) {
      const found = await find();
      if (found) return found;
    }
    throw new Error(`${story.id}: ${missing}`);
  }

  const actions = {
    /** Lights up a caption. It goes before the step it's about, so a viewer reads what's coming and then sees it. */
    async scene(id) {
      const i = story.scenes.findIndex((scene) => scene.id === id);
      if (i < 0) throw new Error(`${story.id}/story.json has no scene "${id}"`);
      say(`  ${i + 1}. ${story.scenes[i].caption}`);
      cue({ scene: id });
      await pause(timing.scene);
    },

    /** Leaves the pointer the time to get there, then clicks. `along` is how far across the element: 0.5 is its middle. */
    async click(selector, { along = 0.5 } = {}) {
      const at = await once(() => inPage(placeOf, selector, along), `${selector} isn't in view to be clicked`);
      await pause(timing.glide);
      cue({ click: { x: round(at.x / size.width, 4), y: round(at.y / size.height, 4) } });
      const mouse = { ...at, button: 'left', clickCount: 1 };
      await cdp('Input.dispatchMouseEvent', { ...mouse, type: 'mouseMoved', button: 'none' });
      await cdp('Input.dispatchMouseEvent', { ...mouse, type: 'mousePressed' });
      await cdp('Input.dispatchMouseEvent', { ...mouse, type: 'mouseReleased' });
      await pause(timing.settle);
    },

    /**
     * Waits until an element shows this text, so the demo stops with an error when the page no longer does. `why` is what
     * to say then, if there's something to do about it.
     */
    async sees(selector, text, why = '') {
      await once(() => inPage(isShowing, selector, text), `${selector} never showed "${text}". ${why}`.trim());
    },

    /** Says so when something is cut off. The demo goes on, since you can judge how it looks. */
    async fits(selector, name) {
      if (await inPage(areInView, selector)) return;
      say(`     Cut off: ${name}. Shorten the made-up session, or make \`size\` in showcase/stage.mjs taller.`);
    },

    /** Holds the page to be read, for one of timing.mjs's `read` times. */
    async linger(ms) {
      cue({ hold: ms / 1000 });
      await pause(ms);
    },

    /** Marks the moment the site uses as the demo's still picture. */
    async poster() {
      cue({ shot: story.id });
    },
  };
  return { actions, cues };
}

/** The cues as the site reads them: in seconds from the film's first frame. */
export const cueSheet = (cues, { start, end }, film) => ({
  size: film,
  duration: round((end - start) / 1000, 3),
  cues: cues.map(({ at, ...cue }) => ({ t: round((at - start) / 1000, 3), ...cue })),
});
