// The view's model: families, lanes and segments, derived from the data contract. Pure functions
// (no DOM), fed with the extractor's real output for each fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createExtractor } from '../src/index.mjs';
import { families, lanes, segments, label, splitText, startSession, chipRows, lineage, inLineage, railFilter, RAIL_FILTERS, rescale, layout, EH, LW, GX, P, minimap, turnScale, isQuiet } from '../web/model.js';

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

test('lineage: a fork\'s full path is its own cards plus each ancestor\'s up to the split', () => {
  const { index } = load('fork-of-fork');
  const fam = families(index)[0];
  assert.deepEqual([...lineage(fam, 'ff-b')], [['ff-b', Infinity], ['ff-a', 3], ['ff-root', 2]]);
  assert.deepEqual([...lineage(fam, 'ff-root')], [['ff-root', Infinity]]);
});

test('lineage: an ancestor\'s cards count up to the split, never its outcome card', () => {
  const { index } = load('fork-of-fork');
  const line = lineage(families(index)[0], 'ff-a');
  assert.equal(inLineage(line, 'ff-root', 1), true); // segment starting at turn 1
  assert.equal(inLineage(line, 'ff-root', 3), false); // turn 3 is after the split
  assert.equal(inLineage(line, 'ff-root', 'end'), false);
  assert.equal(inLineage(line, 'ff-a', 3), true);
  assert.equal(inLineage(line, 'ff-a', 'end'), true);
  assert.equal(inLineage(line, 'ff-b', 1), false);
});

test('lineage: a continuation\'s path runs through its source', () => {
  const { index } = load('continuation');
  const fam = families(index).find((f) => f.root.id === 'ct-src');
  assert.deepEqual([...lineage(fam, 'ct-dst')], [['ct-dst', Infinity], ['ct-src', 2]]);
});

const railHits = (q, on) => {
  const { index } = load('demo-storefront');
  const name = (key) => index.projects.find((p) => p.key === key).cwd.split('/').pop();
  const r = railFilter(families(index), name, q, new Set(on));
  return { hits: [...r.hits].sort(), fams: r.fams.map((f) => f.root.id) };
};

test('rail filter: no search and no filters keeps every session', () => {
  assert.deepEqual(railHits('', []).hits, ['demo-checkout', 'demo-single-page', 'demo-stripe']);
});

test('rail filter: each filter reads its index field', () => {
  assert.deepEqual(RAIL_FILTERS.map((f) => f.key), ['fork', 'redo', 'rewind', 'compaction', 'question']);
  assert.deepEqual(railHits('', ['fork']).hits, ['demo-single-page', 'demo-stripe']);
  assert.deepEqual(railHits('', ['redo']).hits, ['demo-stripe']);
  assert.deepEqual(railHits('', ['rewind']).hits, ['demo-checkout']);
  assert.deepEqual(railHits('', ['compaction']).hits, ['demo-checkout']);
  assert.deepEqual(railHits('', ['question']).hits, ['demo-stripe']);
});

test('rail filter: filters narrow together; a family stays when any member matches', () => {
  assert.deepEqual(railHits('', ['fork', 'question']), { hits: ['demo-stripe'], fams: ['demo-checkout'] });
  assert.deepEqual(railHits('', ['fork', 'compaction']), { hits: [], fams: [] });
});

test('rail filter: search matches a session label or its project name, ignoring case', () => {
  assert.deepEqual(railHits('STRIPE', []).hits, ['demo-stripe']);
  assert.deepEqual(railHits('checkout', []).hits, ['demo-checkout', 'demo-single-page']);
  assert.deepEqual(railHits('storefront', []).hits, ['demo-checkout', 'demo-single-page', 'demo-stripe']);
  assert.deepEqual(railHits('  stripe ', ['redo']).hits, ['demo-stripe']);
});

test('rescale: the scale stays between 50% and 150%', () => {
  assert.equal(rescale(1, 3, { left: 0, top: 0 }, { x: 0, y: 0 }).scale, 1.5);
  assert.equal(rescale(1, 0.1, { left: 0, top: 0 }, { x: 0, y: 0 }).scale, 0.5);
});

test('rescale: the point under the pointer stays put', () => {
  // At 100%, scrolled to (200, 100), the pointer at (50, 40) in the viewport is content point (250, 140).
  const r = rescale(1, 1.5, { left: 200, top: 100 }, { x: 50, y: 40 });
  assert.deepEqual(r, { scale: 1.5, left: 250 * 1.5 - 50, top: 140 * 1.5 - 40 });
});

test('rescale: scroll never goes negative', () => {
  const r = rescale(1, 0.5, { left: 10, top: 0 }, { x: 300, y: 300 });
  assert.deepEqual([r.left, r.top], [0, 0]);
});

const laid = (name) => {
  const { index, details } = load(name);
  const fam = families(index)[0];
  // First cards carry the session's title, so they're taller: that lets a deep fork end lowest.
  return layout(fam, (id) => details[id], (s, g, first) => (first ? 100 : 60));
};
const bottom = (it) => it.y + (it.h ?? EH);

test('layout: the canvas is tall enough for every card, however deep the forks go', () => {
  // Regression: the height was read before a fork's own forks had raised it, clipping their lines.
  const L = laid('fork-of-fork');
  for (const it of L.items) assert.ok(L.H >= bottom(it), `${it.type} of ${it.s?.id} ends at ${bottom(it)}, canvas is ${L.H}`);
});

test('layout: a fork\'s first card is level with its parent\'s next card', () => {
  const L = laid('fork-of-fork');
  const firstOf = (id) => L.items.find((it) => it.type === 'seg' && it.s.id === id);
  const segsOf = (id) => L.items.filter((it) => it.type === 'seg' && it.s.id === id);
  assert.equal(firstOf('ff-a').y, segsOf('ff-root')[1].y);
  assert.equal(firstOf('ff-b').y, segsOf('ff-a')[1].y);
});

test('layout: connectors carry the card they lead into, for lineage highlighting', () => {
  const L = laid('fork-of-fork');
  assert.ok(L.links.some((l) => l.id === 'ff-b' && l.from === 0)); // the fork connector into ff-b
  assert.ok(L.links.some((l) => l.id === 'ff-root' && l.from === 'end')); // into the root's outcome
  assert.equal(L.dots.length, 2);
});

const mapOf = (name, root) => {
  const { index, details } = load(name);
  const fams = families(index);
  const fam = root ? fams.find((f) => f.root.id === root) : fams[0];
  return { fam, details, mm: minimap(fam, (id) => details[id]) };
};
const byIdIn = (mm) => Object.fromEntries(mm.sessions.map((s) => [s.id, s]));

test('minimap: each session sits in the same column as on the canvas', () => {
  const { fam, details, mm } = mapOf('fork-of-fork');
  const L = layout(fam, (id) => details[id], () => 60);
  for (const it of L.items.filter((i) => i.type === 'seg' || i.type === 'end')) {
    assert.equal(byIdIn(mm)[it.s.id].lane, (it.x - P) / (LW + GX), it.s.id);
  }
  assert.equal(mm.lanes, 3);
});

test('minimap: a session spans its own turns, and a fork starts where it split', () => {
  const s = byIdIn(mapOf('fork-of-fork').mm);
  assert.deepEqual([s['ff-root'].kind, s['ff-root'].split, s['ff-root'].start, s['ff-root'].end], ['root', null, 1, 3]);
  assert.deepEqual([s['ff-a'].kind, s['ff-a'].parentId, s['ff-a'].split, s['ff-a'].start, s['ff-a'].end], ['fork', 'ff-root', 2, 3, 4]);
  assert.deepEqual([s['ff-b'].split, s['ff-b'].start, s['ff-b'].end], [3, 4, 4]);
  assert.equal(mapOf('fork-of-fork').mm.maxTurn, 4);
});

test('minimap: rewinds and compactions sit at the same turns as on the canvas', () => {
  const { mm, details } = mapOf('demo-storefront');
  const root = byIdIn(mm)['demo-checkout'];
  assert.deepEqual(root.rewinds, details['demo-checkout'].rewinds.map((r) => r.afterTurn + 1));
  assert.deepEqual(root.compactions, details['demo-checkout'].compactions.map((c) => c.afterTurn));
  assert.ok(root.rewinds.length && root.compactions.length);
});

test('minimap: a continuation stays in its source\'s lane', () => {
  const s = byIdIn(mapOf('continuation', 'ct-src').mm);
  assert.equal(s['ct-dst'].kind, 'continuation');
  assert.equal(s['ct-dst'].lane, s['ct-src'].lane);
});

test('minimap: each session spans turn boundaries, from where it starts to past its last turn', () => {
  const { mm } = mapOf('fork-of-fork');
  const s = byIdIn(mm);
  // Turn t occupies t - 0.5 to t + 0.5; a split after turn k sits at k + 0.5.
  assert.deepEqual([s['ff-root'].from, s['ff-root'].to], [0.5, 3.5]);
  assert.deepEqual([s['ff-a'].from, s['ff-a'].to], [2.5, 4.5]);
  assert.deepEqual([s['ff-b'].from, s['ff-b'].to], [3.5, 4.5]);
  assert.deepEqual(mm.keys, [0.5, 2.5, 3.5, 4.5]);
});

test('minimap: a fork with no turns still spans half a turn, so it shows', () => {
  const { mm } = mapOf('fork-no-turns');
  const fork = mm.sessions.find((x) => x.kind === 'fork');
  assert.equal(fork.to - fork.from, 0.5);
});

test('turnScale: with room, turns are evenly spaced at the preferred size', () => {
  const at = turnScale([0.5, 2.5, 4.5], 1000, { perTurn: 28, minGap: 24 });
  assert.equal(at(0.5), 0);
  assert.equal(at(2.5), 56);
  assert.equal(at(4.5), 112);
  assert.equal(at(1.5), 28); // between keys, linear
});

test('turnScale: a short stretch between events keeps a minimum gap; long ones compress to fit', () => {
  // One turn before a fork, then 300 turns: the first gap must stay readable.
  const at = turnScale([0.5, 1.5, 301.5], 400, { perTurn: 28, minGap: 24 });
  assert.ok(at(1.5) - at(0.5) >= 24, `first gap ${at(1.5) - at(0.5)}`);
  assert.ok(Math.abs(at(301.5) - 400) < 0.5, `ends at ${at(301.5)}`);
});

test('turnScale: when even minimum gaps don\'t fit, gaps share the room', () => {
  const at = turnScale([0.5, 1.5, 2.5, 3.5], 30, { perTurn: 28, minGap: 24 });
  assert.ok(Math.abs(at(3.5) - 30) < 0.5);
  assert.ok(at(1.5) > 0 && at(2.5) > at(1.5));
});

test('turnScale: with no per-turn limit, turns spread to fill the room', () => {
  const at = turnScale([0.5, 1.5, 4.5], 300, { perTurn: Infinity, minGap: 24 });
  assert.ok(Math.abs(at(4.5) - 300) < 0.5, `ends at ${at(4.5)}`);
  assert.ok(Math.abs(at(1.5) - 75) < 0.5, `first key at ${at(1.5)}`); // 1 of 4 turns
});

test('isQuiet: a lone session with at most one turn is quiet; one in a family never is', () => {
  const lone = families(load('long-prompt').index)[0];
  assert.equal(lone.members.length, 1);
  assert.equal(lone.root.turnCount, 1);
  assert.equal(isQuiet(lone), true);
  // ff-b has one turn, but it's a fork in a family of three.
  assert.equal(isQuiet(families(load('fork-of-fork').index)[0]), false);
  // A lone session with more turns is not quiet.
  const comp = families(load('compaction').index)[0];
  assert.ok(comp.root.turnCount > 1);
  assert.equal(isQuiet(comp), false);
});
