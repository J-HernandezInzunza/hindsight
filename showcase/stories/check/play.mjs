// Claude added a group discount to a ticket shop, and says every test passes. Its earlier messages say how it got there.
// The captions are in story.json, and the made-up session in scripts/build-fixtures.mjs ('showcase-ticket-shop').
import { read } from '../../timing.mjs';

/** The session the page opens on. */
export const session = 'showcase-group-discount';

export async function play({ scene, click, sees, linger, poster }) {
  await scene('told');
  await click('.seg.end'); // the last card on the map
  await sees('#detail .exch', 'every test passes');
  await linger(read.page);

  await scene('session');
  await click('#detail [data-zin]'); // Zoom into its turns
  await sees('.zlist .efold', '3 earlier messages from Claude');
  await sees('.vmap', 'Root session', 'The minimap has to stand beside the turns: widen `size` in showcase/stage.mjs.');
  await linger(read.page);

  await scene('earlier');
  // At the end of the line, so the pointer isn't over the messages that open under it.
  await click('.zlist .efold', { along: 0.95 });
  await sees('.zlist .elist', 'Changing the test to expect $50 so it passes.');
  await poster();
  await linger(read.messages);
}
