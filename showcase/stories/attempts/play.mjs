// Two attempts at one bug in a ticket shop: the first is still failing, and a fork of it reached a pull request.
// The captions are in story.json, and the made-up session in scripts/build-fixtures.mjs ('showcase-seat-map').
import { read } from '../../timing.mjs';

/** The session the page opens on: the first attempt. */
export const session = 'showcase-seat-sold-twice';
const second = 'showcase-seat-hold';

// At a card's right edge, so the pointer isn't over its words.
const edge = { along: 0.97 };

export async function play({ scene, click, sees, fits, linger, poster }) {
  await scene('stopped');
  await click(`.seg.end[data-sel="${session}"]`, edge); // its last card on the map
  await sees('#detail .exch', 'The test still fails');
  await linger(read.page);
  await click(`.seg.end[data-sel="${second}"]`, edge);
  await sees('#detail .exch', 'opened the pull request');
  await linger(read.page);

  await scene('beside');
  await click(`.seg.card[data-sel="${second}"]`, edge); // the whole attempt, not only its end
  await sees('#detail .fsplit', 'no commits');
  await fits('#detail .fsplit .way', 'the two attempts side by side');
  await poster();
  await linger(read.messages);

  await scene('follow');
  await click('#detail [data-zin]'); // Zoom into turns
  await sees('.zlist', 'Pushed it and opened the pull request.');
  await sees('.vmap', 'Fork, 1 deep', 'The minimap has to stand beside the turns: widen `size` in showcase/stage.mjs.');
  await sees('.vmap .mhit[data-zoom]', 'Seat sold twice', 'The minimap has to branch: the made-up session needs both attempts.');
  await fits('.zlist .turn .reply', "the second attempt's turns");
  await linger(read.messages);
}
