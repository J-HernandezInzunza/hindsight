// Three attempts at one bug in a ticket shop: the first is still failing, one fork of it ended on a question, and the other
// went on to a pull request. The captions are in story.json, and the made-up session in scripts/build-fixtures.mjs
// ('showcase-seat-map').
import { read } from '../../timing.mjs';

/** The session the page opens on: the first attempt. */
export const session = 'showcase-seat-sold-twice';
const queue = 'showcase-seat-queue';
const hold = 'showcase-seat-hold'; // the one that worked

const whole = (id) => `.seg.card[data-sel="${id}"]`;
const end = (id) => `.seg.end[data-sel="${id}"]`; // its last card on the map
// At a card's right edge, so the pointer isn't over its words.
const edge = 0.97;

/** The film opens on all three attempts, which only fit zoomed out. */
export const setUp = ({ showWholeMap }) => showWholeMap();

export async function play({ scene, click, sees, fits, linger, poster }) {
  await scene('three', { highlight: '.lin' }); // the map

  await scene('first');
  await click(end(session), { along: edge, zoom: 'near' });
  await sees('#detail .exch', 'The test still fails');
  await fits(end(session), 'where the first attempt stopped');
  await linger(read.line);

  await scene('question');
  await click(end(queue), { along: edge, zoom: 'near' });
  await sees('#detail .exch', 'Is that OK?');
  await fits(end(queue), 'where the first fork stopped');
  await linger(read.line);

  await scene('worked');
  await click(end(hold), { along: edge, zoom: 'near' });
  await sees('#detail .exch', 'opened the pull request');
  await fits(end(hold), 'where the second fork stopped');
  await linger(read.line);

  await scene('winner');
  await click(whole(hold), { along: edge, zoom: 'out' });
  await sees('#detail .fsplit', 'no commits');
  await fits('#detail .fsplit .way', 'the first attempt and the winner side by side');
  await poster();
  await linger(read.messages);

  await scene('turns');
  await click('#detail [data-zin]'); // Zoom into turns
  await sees('.zlist', 'Pushed it and opened the pull request.');
  await sees('.vmap', 'Fork, 1 deep', 'The minimap has to stand beside the turns: widen `size` in showcase/stage.mjs.');
  await sees('.vmap .mhit[data-zoom]', 'Seat sold twice', 'The minimap has to branch: the made-up session needs all its attempts.');
  await fits('.zlist .turn .reply', "the winner's turns");
  await linger(read.messages);
}
