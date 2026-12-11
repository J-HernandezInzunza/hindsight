// The view's model: families, lanes and segments, derived from the data contract. Pure functions
// (no DOM), fed with the extractor's real output for each fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createExtractor } from '../src/index.mjs';
import { families, lanes, segments, label, splitText, startSession, chipRows } from '../web/model.js';

function load(name) {
  const x = createExtractor({ configDir: fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)) });
  const index = x.index();
  const details = Object.fromEntries(index.sessions.map((s) => [s.id, x.session(s.id)]));
  return { index, details, byId: Object.fromEntries(index.sessions.map((s) => [s.id, s])) };
}

const ids = (list) => list.map((s) => s.id);
const shape = (segs) => segs.map((g) => [g.from, g.to, g.kind]);

test('a family is a root and every session descended from it, newest family first', () => {
  const { index } = load('fork-of-fork');
  const fams = families(index);
  assert.equal(fams.length, 1);
  assert.equal(fams[0].root.id, 'ff-root');
  assert.deepEqual(ids(fams[0].members), ['ff-root', 'ff-a', 'ff-b']);
  assert.equal(fams[0].lastActive, index.sessions.find((s) => s.id === 'ff-b').end);
});

test('a session alone is a family of one; families sort by last activity, newest first', () => {
  const { index } = load('continuation');
  const fams = families(index);
  assert.deepEqual(fams.map((f) => f.root.id).sort(), ['ct-src', 'ct-src2', 'ct-src3', 'ct-src4']);
  for (let i = 1; i < fams.length; i++) assert.ok(fams[i - 1].lastActive >= fams[i].lastActive);
  assert.deepEqual(ids(fams.find((f) => f.root.id === 'ct-src').members), ['ct-src', 'ct-dst']);
});

test('a fork whose parent is missing roots its own family', () => {
  const { index } = load('missing-parent');
  for (const f of families(index)) {
    if (f.root.parent) assert.equal(f.root.parent.missing, true);
  }
  assert.ok(families(index).some((f) => f.root.parent?.missing));
});

test('each fork takes its own lane; a continuation stays in its source lane', () => {
  assert.deepEqual(lanes(families(load('fork-of-fork').index)[0]), new Map([['ff-root', 0], ['ff-a', 1], ['ff-b', 2]]));
  const ct = families(load('continuation').index).find((f) => f.root.id === 'ct-src');
  assert.deepEqual(lanes(ct), new Map([['ct-src', 0], ['ct-dst', 0]]));
});

test('later splits take nearer lanes, so connectors never cross a card', () => {
  const s = (id, parent, afterTurn, start) => ({
    id, start, end: start, parent: parent && { id: parent, kind: 'fork', missing: false, afterTurn, redo: null },
  });
  const index = { sessions: [s('r', null, null, '1'), s('early', 'r', 1, '2'), s('late', 'r', 3, '3'), s('late2', 'r', 3, '4')] };
  assert.deepEqual(lanes(families(index)[0]), new Map([['r', 0], ['late', 1], ['late2', 2], ['early', 3]]));
});

test('a column splits into segments at its forks\' split points', () => {
  const { details, byId, index } = load('simple-fork');
  const fam = families(index)[0];
  const root = segments(byId['sf-root'], details['sf-root'], fam);
  assert.deepEqual(shape(root.segments), [[1, 2, 'before fork'], [3, 3, 'after fork']]);
  assert.deepEqual(root.splits, [{ id: 'sf-fork', after: 0 }]);
  assert.deepEqual(shape(segments(byId['sf-fork'], details['sf-fork'], fam).segments), [[3, 3, 'on fork']]);
});

test('several forks at one split share one cut', () => {
  const { details, byId, index } = load('forks-at-one-split');
  const root = segments(byId['ms-root'], details['ms-root'], families(index)[0]);
  assert.deepEqual(shape(root.segments), [[1, 1, 'before fork'], [2, 2, 'after fork']]);
  assert.deepEqual(root.splits.map((x) => x.after), [0, 0, 0]);
});

test('a fork taken before turn 1 leaves from the top of the column', () => {
  const { details, byId, index } = load('fork-before-turn-1');
  const root = segments(byId['fb-root'], details['fb-root'], families(index)[0]);
  assert.deepEqual(shape(root.segments), [[1, 2, '']]);
  assert.deepEqual(root.splits, [{ id: 'fb-a', after: -1 }]);
});

test('a fork taken after the last turn leaves after the last segment', () => {
  const { details, byId, index } = load('fork-of-fork');
  const a = segments(byId['ff-a'], details['ff-a'], families(index)[0]);
  assert.deepEqual(shape(a.segments), [[3, 3, 'before fork'], [4, 4, 'after fork']]);
  assert.deepEqual(a.splits, [{ id: 'ff-b', after: 0 }]);
});

test('a session with no turns of its own has no segments', () => {
  const { details, byId, index } = load('continuation');
  const fam = families(index).find((f) => f.root.id === 'ct-src3');
  assert.deepEqual(segments(byId['ct-dst3'], details['ct-dst3'], fam).segments, []);
});

test('segment stats count only the turns in the segment', () => {
  const { details, byId, index } = load('compaction');
  const [seg] = segments(byId['cp-main'], details['cp-main'], families(index)[0]).segments;
  assert.equal(seg.turns, 4);
  assert.equal(seg.compactions, 2);
  assert.equal(seg.start, details['cp-main'].turns[0].ts);
  assert.equal(seg.end, details['cp-main'].turns[3].ts);

  const rw = load('rewind');
  const [rseg] = segments(rw.byId['rw-main'], rw.details['rw-main'], families(rw.index)[0]).segments;
  assert.equal(rseg.rewinds, 2);
});

test('segment stats: commits, pushes, distinct files and the branches moved through', () => {
  const { details, byId, index } = load('simple-fork');
  const fam = families(index)[0];
  const d = details['sf-root'];
  const [before, after] = segments(byId['sf-root'], d, fam).segments;
  const inRange = (g) => d.turns.filter((t) => t.turn >= g.from && t.turn <= g.to);
  for (const g of [before, after]) {
    const ts = inRange(g);
    assert.equal(g.commits, ts.reduce((n, t) => n + t.commits, 0));
    assert.equal(g.pushes, ts.reduce((n, t) => n + t.pushes, 0));
    assert.equal(g.files, new Set(ts.flatMap((t) => t.files)).size);
  }
  assert.equal(before.branches[0], byId['sf-root'].branches[0]);
});

test('label: the custom name, else the AI title, else the first prompt', () => {
  const s = (name) => ({ id: 'abcdef1234', name });
  assert.equal(label(s({ custom: 'Mine', ai: 'AI', firstPrompt: 'p' })), 'Mine');
  assert.equal(label(s({ custom: null, ai: 'AI', firstPrompt: 'p' })), 'AI');
  assert.equal(label(s({ custom: null, ai: null, firstPrompt: 'p' })), 'p');
  assert.equal(label(s({ custom: null, ai: null, firstPrompt: null })), 'Session abcdef12');
});

test('splitText says where a session came from', () => {
  const p = (parent) => ({ id: 'x', parent });
  assert.equal(splitText(p(null)), null);
  assert.equal(splitText(p({ id: 'abcdef1234', kind: 'fork', missing: true, afterTurn: null, redo: null })),
    'forked from abcdef12, not on disk');
  assert.equal(splitText(p({ id: 'a', kind: 'fork', missing: false, afterTurn: 7, redo: null, promptAtSplit: 'fix it' })),
    'forked after turn 7: “fix it”');
  assert.equal(splitText(p({ id: 'a', kind: 'fork', missing: false, afterTurn: 0, redo: null, promptAtSplit: null })),
    'forked before turn 1');
  assert.equal(splitText(p({ id: 'a', kind: 'fork', missing: false, afterTurn: 4, redo: 'same' })),
    '↻ redid turn 5 with the same prompt');
  assert.equal(splitText(p({ id: 'a', kind: 'fork', missing: false, afterTurn: 4, redo: 'edited' })),
    '↻ redid turn 5 with an edited prompt');
  assert.equal(splitText(p({ id: 'a', kind: 'continuation', missing: false, afterTurn: 4, redo: null })),
    'continued after turn 4 in a new session');
});

test('a rewind belongs to the segment where the kept turns resume; a compaction to the turn it followed', () => {
  const t = (turn) => ({ turn, ts: `t${turn}`, prompt: '', truncated: false, outputTokens: 0, commits: 0, pushes: 0, files: [], branchChange: null });
  const root = { id: 'r', start: '1', end: '9', parent: null, branches: [], name: {} };
  const fork = { id: 'f', start: '2', end: '3', parent: { id: 'r', kind: 'fork', missing: false, afterTurn: 2, redo: null }, name: {} };
  const fam = families({ sessions: [root, fork] })[0];
  const detail = {
    turns: [t(1), t(2), t(3), t(4)],
    rewinds: [{ afterTurn: 2, discarded: [], commits: 0, files: 0 }, { afterTurn: 0, discarded: [], commits: 0, files: 0 }],
    compactions: [{ afterTurn: 2 }, { afterTurn: 4 }],
  };
  const [before, after] = segments(root, detail, fam).segments;
  assert.deepEqual([before.rewinds, after.rewinds], [1, 1]);
  assert.deepEqual([before.compactions, after.compactions], [1, 1]);
});

test('the page starts on the session named in its URL', () => {
  const { index } = load('fork-of-fork');
  assert.equal(startSession(families(index), 'ff-a'), 'ff-a');
});

test('without a known session in the URL, it starts on the newest session of the newest family', () => {
  const { index } = load('fork-of-fork');
  const fams = families(index);
  assert.equal(startSession(fams, null), 'ff-b');
  assert.equal(startSession(fams, 'not-a-session'), 'ff-b');
  assert.equal(startSession([], 'ff-a'), null);
});

test('chip rows wrap by estimated width, not by count', () => {
  assert.equal(chipRows([]), 0);
  assert.equal(chipRows(['2 commits', '4 files', 'main']), 1);
  // The demo's root card: three rows, where three-per-row guessed two and clipped the last.
  assert.equal(chipRows(['↺ 1 rewind', '▤ compacted', '2 commits', '1 push', '4 files', 'main']), 3);
  assert.equal(chipRows(['main → feature/a-very-long-branch-name-here']), 1);
});
