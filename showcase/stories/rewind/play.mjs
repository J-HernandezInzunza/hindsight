// A prompt that went wrong, rewound and asked again with a few more words. The captions are in story.json, and the made-up
// session in scripts/build-fixtures.mjs ('showcase-cart-emails').
import { read } from '../../timing.mjs';

/** The session the page opens on. */
export const session = 'showcase-cart-emails';

export async function play({ scene, click, sees, fits, linger, poster }) {
  await scene('back');
  await click('#detail [data-zin]'); // Zoom into turns
  await sees('.zlist .rwbox', '2 turns discarded');
  await sees('.vmap', 'Root session', 'The minimap has to stand beside the turns: widen `size` in showcase/stage.mjs.');
  await linger(read.page);

  await scene('changed');
  // At the button's left end, so the pointer rests between the two columns that open, and not over their words.
  await click('.zlist [data-cmpr]', { along: 0.05 }); // Compare side by side
  await sees('.cmp', 'but not if they paid'); // hindsight underlines the words that changed
  await fits('.cmp .cc p', 'the prompts side by side');
  await poster();
  await linger(read.messages);

  await scene('kept');
  await click('.cmp [data-cmp-open][data-turn="3"]'); // the kept try's last turn: it opens among the others
  await sees('#detail .exch', 'opened the pull request');
  await fits('.zlist .turn[data-turn="3"] .reply', "Claude's last reply");
  await linger(read.page);
}
