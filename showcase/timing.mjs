// The pace of every demo, in ms: change it here, then preview or record again. The waits around a caption, and how the
// pointer moves, are the site's own (showcase/film/timing.ts in tools-showcase).

export const timing = {
  /** the page held still before the first caption */
  lead: 400,
  /** a caption's time to be read before anything moves */
  scene: 1200,
  /** the pointer's way to what it clicks: the site's pointer needs 750 */
  glide: 750,
  /** after a click, for the page to change */
  settle: 300,
  /** the last view held before the film stops */
  tail: 1500,
};

/** How the map zooms and moves, in a demo that asks for it. */
export const map = {
  /** its scale up close: 1 is hindsight's own 100%, and much more than this cuts off what's around a card */
  near: 1.1,
  /** how long a move takes, in ms */
  move: 900,
};

/** How long a page stays to be read, for `linger`. */
export const read = {
  /** one line */
  line: 1200,
  /** a few lines */
  page: 1800,
  /** several messages */
  messages: 3500,
};
