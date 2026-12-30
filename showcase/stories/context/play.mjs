// A session that started with a lot loaded, read one long log and ran out of room. Compacting it cleared the conversation, and
// left what it started with. The captions are in story.json, and the made-up session in scripts/build-fixtures.mjs
// ('showcase-failed-payments').
import { read } from '../../timing.mjs';

/** The session the page opens on. */
export const session = 'showcase-failed-payments';

/** The breakdown's chart over time, in a side panel dragged wider so the chart has room. */
export const remembered = { cbView: 'time', panelW: 480 };

/** The film opens on the session's turns, with their context beside them. */
export async function setUp({ open, sees }) {
  await open('#detail [data-zin]'); // Zoom into turns
  await sees('.zlist .cpbox', 'Compacted here');
  await open('#detail [data-ptab="breakdown"]'); // Context breakdown
  await sees('#cbtot', 'in context');
}

// A place on the chart: 0 is what loaded before the first prompt, and each call to Claude after it is one more.
const onChart = (call) => `#cbviz [data-cbcall="${call}"]`;

export async function play({ scene, click, sees, fits, linger, poster }) {
  await scene('setup');
  await click(onChart(0));
  await sees('#cbrest', 'CLAUDE.md files');
  await linger(read.messages);

  await scene('log');
  await click(onChart(7)); // the call right after Claude read the log
  await sees('#cbrest', '+78k');
  await linger(read.page);

  await scene('compacted');
  await click(onChart(18)); // the first call after it
  await sees('#cbrest', 'A compaction came before this call');
  await linger(read.page);

  await scene('still');
  await click('#detail [data-cbsetup] > summary'); // Setup, sent with every call
  await sees('#detail [data-cbsetup][open]', 'CLAUDE.md files');
  await fits('#detail [data-cbsetup] .cbrows > li', 'what the session started with');
  await poster();
  await linger(read.messages);
}
