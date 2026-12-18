// The view's model: families, lanes and segments, derived from the data contract. Pure functions
// (no DOM), fed with the extractor's real output for each fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createExtractor } from '../src/index.mjs';
import { families, lanes, segments, label, splitText, startSession, chipRows, lineage, inLineage, railFilter, RAIL_FILTERS, rescale, dragPan, OVERPAN, layout, EH, LW, GX, P, FORK_R, PILL_H, minimap, turnScale, stripScale, STRIP_PAD, turnAtY, scrollForTurn, closingQuestion, isQuiet, title, hint, headerFacts, resumeCommand, eventAt, trail, isSelected, turnList, fileCounts, isOutside, foldMiddle, contextStrip, shownChange, splitInfo, story, roughPatches, toolRows, sinceSplit, contextAround, roughCounts } from '../web/model.js';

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
  // The split is after turn 1, so it leaves from below the card holding turn 1.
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

test('segment stats: commits, pushes and distinct files', () => {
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
});

test('title: the custom name, else the AI title, else the branch that names the work, else untitled (D43)', () => {
  const s = (name, branches = []) => ({ id: 'abcdef1234', name, branches });
  assert.deepEqual(title(s({ custom: 'Mine', ai: 'AI', firstPrompt: 'p' }, ['fix/x'])), { kind: 'name', text: 'Mine' });
  assert.deepEqual(title(s({ custom: null, ai: 'AI', firstPrompt: 'p' }, ['fix/x'])), { kind: 'name', text: 'AI' });
  // The last branch that isn't a trunk: where the work went.
  assert.deepEqual(title(s({ custom: null, ai: null, firstPrompt: 'p' }, ['main', 'fix/a', 'PE-428_2', 'develop'])), { kind: 'branch', text: 'PE-428_2' });
  // The first prompt is never a title.
  assert.deepEqual(title(s({ custom: null, ai: null, firstPrompt: 'p' }, ['main', 'master', 'trunk', 'develop', 'dev'])), { kind: 'untitled', text: null });
  assert.deepEqual(title(s({ custom: null, ai: null, firstPrompt: null })), { kind: 'untitled', text: null });
});

test('title: an unnamed fork is called by its first prompt, before any branch (D43, amended)', () => {
  const fork = (firstPrompt, branches, kind = 'fork') => ({ id: 'f', branches, name: { custom: null, ai: null, firstPrompt }, parent: { id: 'r', kind, missing: false, afterTurn: 2 } });
  assert.deepEqual(title(fork('Try a single-page checkout', ['fix/x'])), { kind: 'prompt', text: 'Try a single-page checkout' });
  // A fork with no turns of its own has no prompt: the root rule applies.
  assert.deepEqual(title(fork(null, ['fix/x'])), { kind: 'branch', text: 'fix/x' });
  // A continuation is the same conversation, not something tried: the root rule applies.
  assert.deepEqual(title(fork('Go on', ['main'], 'continuation')), { kind: 'untitled', text: null });
  const named = { ...fork('p', []), name: { custom: null, ai: 'AI', firstPrompt: 'p' } };
  assert.deepEqual(title(named), { kind: 'name', text: 'AI' });
});

test('label: the title as plain text; "Untitled" when there is none', () => {
  const s = (name, branches = []) => ({ id: 'abcdef1234', name, branches });
  assert.equal(label(s({ custom: null, ai: 'AI', firstPrompt: 'p' })), 'AI');
  assert.equal(label(s({ custom: null, ai: null, firstPrompt: 'p' }, ['feature/x'])), 'feature/x');
  assert.equal(label(s({ custom: null, ai: null, firstPrompt: 'p' }, ['main'])), 'Untitled');
});

test('rail filter: search still matches an untitled session by its first prompt', () => {
  const sess = (id, firstPrompt, branches) => ({ id, projectKey: 'k', start: id, end: id, parent: null, branches, name: { custom: null, ai: null, firstPrompt }, totals: {}, last: {} });
  const fams = families({ sessions: [sess('a', 'Why is the build slow?', ['main']), sess('b', 'Add a cache', ['fix/cache'])] });
  assert.deepEqual([...railFilter(fams, () => 'proj', 'build slow', new Set()).hits], ['a']);
  assert.deepEqual([...railFilter(fams, () => 'proj', 'fix/cache', new Set()).hits], ['b']);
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
  const t = (turn) => ({ turn, ts: `t${turn}`, prompt: '', truncated: false, outputTokens: 0, commits: 0, pushes: 0, files: [], branchChange: null, reply: null, replyTruncated: false, context: null, contextByCall: [], toolCalls: 0, tools: {}, failed: [], stopped: 0, read: [] });
  const root = { id: 'r', start: '1', end: '9', parent: null, branches: [], name: {} };
  const fork = { id: 'f', start: '2', end: '3', parent: { id: 'r', kind: 'fork', missing: false, afterTurn: 2, redo: null }, name: {} };
  const fam = families({ sessions: [root, fork] })[0];
  const detail = {
    turns: [t(1), t(2), t(3), t(4)],
    rewinds: [{ afterTurn: 2, discarded: [], commits: 0, files: 0 }, { afterTurn: 0, discarded: [], commits: 0, files: 0 }],
    compactions: [{ afterTurn: 2 }, { afterTurn: 4 }],
  };
  // The rewind back to turn 0 resumes at turn 1, so it's in the first card.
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

test('rail filter: a query with quotes matches names by the same terms as search (D92)', () => {
  assert.deepEqual(railHits('"payment"', []).hits, ['demo-checkout', 'demo-stripe']); // one by its first prompt
  assert.deepEqual(railHits('"pay"', []).hits, []);
  assert.deepEqual(railHits('"steps" checkout', []).hits, ['demo-single-page']);
  assert.deepEqual(railHits('"', []).hits, railHits('', []).hits, 'a lone quote filters nothing yet');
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

test('rail filter: under a fork filter, a matching fork\'s parent is shown, not dimmed, but not counted', () => {
  const shown = (q, on) => {
    const { index } = load('demo-storefront');
    return [...railFilter(families(index), () => 'proj', q, new Set(on)).shown].sort();
  };
  assert.deepEqual(shown('', ['fork']), ['demo-checkout', 'demo-single-page', 'demo-stripe']);
  assert.deepEqual(railHits('', ['fork']).hits, ['demo-single-page', 'demo-stripe']);
  // Redo: the parent is shown; a sibling fork that isn't a redo stays dimmed.
  assert.deepEqual(shown('', ['redo']), ['demo-checkout', 'demo-stripe']);
  // Other filters say which row matched, so nothing extra is shown.
  assert.deepEqual(shown('', ['rewind']), ['demo-checkout']);
  assert.deepEqual(shown('', ['question']), ['demo-stripe']);
  assert.deepEqual(shown('stripe', []), ['demo-stripe']);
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

test('dragPan: inside the scroll range, the drag moves the scroll one for one', () => {
  assert.deepEqual(dragPan(100, 30, 500), { scroll: 70, over: 0 });
});

test('dragPan: past an edge, the scroll stops and the overshoot gives way, slower than the pointer', () => {
  const r = dragPan(0, 40, 500); // dragging right at the left edge
  assert.equal(r.scroll, 0);
  assert.ok(r.over > 0 && r.over < 40);
  const l = dragPan(500, -40, 500); // dragging left at the right edge
  assert.equal(l.scroll, 500);
  assert.equal(l.over, -r.over);
});

test('dragPan: the overshoot never passes OVERPAN, however far the drag', () => {
  assert.ok(dragPan(0, 100000, 0).over < OVERPAN);
  assert.ok(dragPan(0, 100000, 0).over > OVERPAN * 0.99);
});

test('dragPan: content that fits (no scroll range) still gives a little either way', () => {
  assert.equal(dragPan(0, -20, 0).scroll, 0);
  assert.ok(dragPan(0, -20, 0).over < 0);
});

const laid = (name, root) => {
  const { index, details } = load(name);
  const fams = families(index);
  const fam = root ? fams.find((f) => f.root.id === root) : fams[0];
  // Titled cards are taller: that lets a deep fork end lowest.
  return layout(fam, (id) => details[id], (s, g, titled) => (titled ? 100 : 60));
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
  // ff-root: turns 1–2, then turn 3 after ff-a's split.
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

test('stripScale: the side minimap fills its height, start at the top pad, end at the bottom pad', () => {
  const keys = [0.5, 2.5, 11.5]; // a few turns: no longer capped at 44px a turn
  const at = stripScale(keys, 700);
  assert.equal(STRIP_PAD + at(0.5), STRIP_PAD);
  assert.ok(Math.abs(STRIP_PAD + at(11.5) - (700 - STRIP_PAD)) < 0.5, `ends at ${STRIP_PAD + at(11.5)}`);
});

test('closingQuestion: the final paragraph of a whole reply, split off its body', () => {
  const reply = 'Done. The queue keeps per-merchant ordering.\n\n- queue.ts: one FIFO each\n\nShould the cap stay at 30 s, or go exponential?';
  assert.deepEqual(closingQuestion(reply, false, null), {
    body: 'Done. The queue keeps per-merchant ordering.\n\n- queue.ts: one FIFO each\n\n',
    question: 'Should the cap stay at 30 s, or go exponential?',
    whole: true,
  });
});

test('closingQuestion: a very long final paragraph gives its last sentence; a one-paragraph reply has no body', () => {
  const long = `${'The backoff is fine for most merchants. '.repeat(15)}Should I raise it?`;
  const q = closingQuestion(long, false, null);
  assert.equal(q.question, 'Should I raise it?');
  assert.equal(q.body + q.question, long);
  assert.deepEqual(closingQuestion('Should I open a ticket?', false, null), { body: '', question: 'Should I open a ticket?', whole: true });
  // One paragraph: its last sentence, so the start and the question are two different things.
  assert.deepEqual(closingQuestion('Done. Should readiness include the database?', false, null), { body: 'Done. ', question: 'Should readiness include the database?', whole: true });
});

test('closingQuestion: a reply hindsight cut uses the stored tail, starting on a word', () => {
  // The tail is the message's last 160 characters, cut mid-word at its start.
  // A sentence or paragraph boundary in the tail starts the question there; with none, the first whole word.
  const tail = 'ckoff up to 10 minutes. Should the cap stay at 30 s?';
  assert.deepEqual(closingQuestion('Done. '.repeat(700), true, tail), { body: 'Done. '.repeat(700), question: 'Should the cap stay at 30 s?', whole: false });
  assert.equal(closingQuestion('x', true, 'ordering.\n\nShould the retry cap stay at 30 s?').question, 'Should the retry cap stay at 30 s?');
  assert.equal(closingQuestion('x', true, 'ckoff up to 10 minutes and should the cap stay?').question, '…up to 10 minutes and should the cap stay?');
  assert.equal(closingQuestion('Done.', true, null), null);
});

test('turnAtY: the turn (fractional) at a y on the minimap, the inverse of turnScale, clamped to the keys', () => {
  const keys = [0.5, 1.5, 301.5];
  const at = turnScale(keys, 400, { perTurn: 28, minGap: 24 });
  for (const u of [0.5, 1, 1.5, 2.25, 150, 301.5]) {
    assert.ok(Math.abs(turnAtY(at, keys, at(u)) - u) < 0.01, `u ${u} -> ${turnAtY(at, keys, at(u))}`);
  }
  assert.equal(turnAtY(at, keys, -50), 0.5);
  assert.equal(turnAtY(at, keys, 10_000), 301.5);
});

test('scrollForTurn: a fractional turn scrolls between its row and the next; missing rows use the nearest', () => {
  const rows = new Map([[1, 0], [2, 100], [3, 400], [6, 700]]); // turn -> row top in the list
  assert.equal(scrollForTurn(rows, 1), 0);
  assert.equal(scrollForTurn(rows, 2.5), 250); // half way from row 2 to row 3
  assert.equal(scrollForTurn(rows, 3.5), 400 + 0.5 * 300 / 3); // rows 4 and 5 aren't listed: 3 to 6 shares the gap
  assert.equal(scrollForTurn(rows, 0.5), 0); // before the first row
  assert.equal(scrollForTurn(rows, 9), 700); // past the last
  assert.equal(scrollForTurn(new Map(), 3), null);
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

// ---------- M6: map and panel ----------

test('segments: a root\'s first turn has no card of its own; its first card starts at turn 1 (D94)', () => {
  const lp = load('long-prompt');
  assert.deepEqual(shape(segments(lp.byId['lp-main'], lp.details['lp-main'], families(lp.index)[0]).segments), [[1, 1, '']]);
  const cp = load('compaction');
  assert.deepEqual(shape(segments(cp.byId['cp-main'], cp.details['cp-main'], families(cp.index)[0]).segments), [[1, 4, '']]);
});

test('segments: rough patches per card: failed calls by why, and stops (D94, D95)', () => {
  const rp = load('rough-patches');
  const [g] = segments(rp.byId['rp-main'], rp.details['rp-main'], families(rp.index).find((f) => f.root.id === 'rp-main')).segments;
  assert.deepEqual([g.failed, g.declined, g.blocked, g.stopped], [2, 1, 2, 1]);
  const demo = load('demo-storefront');
  const fam = families(demo.index).find((f) => f.root.id === 'demo-checkout');
  const segs = segments(demo.byId['demo-checkout'], demo.details['demo-checkout'], fam).segments;
  assert.deepEqual(segs.map((x) => [x.from, x.to, x.failed, x.declined, x.blocked, x.stopped]), [[1, 2, 0, 0, 0, 0], [3, 6, 1, 0, 0, 0]]);
});

test('M6 segments: forks and a root whose parent is missing get no first-prompt card', () => {
  const sf = load('simple-fork');
  assert.deepEqual(shape(segments(sf.byId['sf-fork'], sf.details['sf-fork'], families(sf.index)[0]).segments), [[3, 3, 'on fork']]);
  const mp = load('missing-parent');
  assert.deepEqual(shape(segments(mp.byId['mp-a'], mp.details['mp-a'], families(mp.index)[0]).segments), [[3, 3, 'on fork']]);
});

test('M6 layout: the title goes on the first turns card, or on the outcome card when there is none', () => {
  const L = laid('simple-fork');
  const segs = L.items.filter((it) => it.type === 'seg' && it.s.id === 'sf-root');
  assert.deepEqual(segs.map((it) => [it.g.kind, it.titled]), [['before fork', true], ['after fork', false]]);
  assert.equal(L.items.find((it) => it.type === 'end' && it.s.id === 'sf-root').titled, false);
  const none = laid('fork-no-turns');
  const empty = none.items.find((it) => it.type === 'end' && !none.items.some((x) => x.type === 'seg' && x.s.id === it.s.id));
  assert.equal(empty?.titled, true);
});

// A fork's pill floats between the split and its first card, like the start pill above the root (D66): a
// line comes into it from the split's rounded corner and goes on out of it into the card.
const pillChecks = (L, p, card) => {
  const conn = L.links.filter((l) => l.id === p.s.id && l.from === 0);
  const tx = card.x + LW / 2;
  assert.equal(p.x, tx);
  assert.ok(conn.some((l) => l.d.includes(`Q${tx} `) && l.d.endsWith(`V${p.y}`)), `a rounded connector ends at the top of ${p.s.id}'s pill`);
  assert.ok(conn.some((l) => l.d === `M${tx} ${p.y + PILL_H}V${card.y}`), `a line runs from ${p.s.id}'s pill into its card`);
  const dot = L.dots.find((d) => conn.some((l) => l.d.startsWith(`M${d.cx} ${d.cy}H`)));
  assert.ok(dot, `${p.s.id}'s connector starts at a split dot`);
  assert.ok(p.y >= dot.cy + FORK_R + 2, 'room for the corner and a line into the pill');
  assert.ok(card.y >= p.y + PILL_H + 10, 'a visible line out of the pill');
  assert.ok(!card.pilled, 'the card carries no pill on its edge');
};

test('D66 layout: each fork\'s pill floats between its split and its first card, in the crowded case too', () => {
  const L = laid('forks-at-one-split');
  const pills = L.items.filter((it) => it.type === 'pill');
  assert.deepEqual(pills.map((p) => p.s.id).sort(), ['ms-a', 'ms-b', 'ms-c']);
  for (const p of pills) pillChecks(L, p, L.items.find((it) => it.type === 'seg' && it.s.id === p.s.id));
  // A continuation keeps its own pill between the cards; a missing parent has nowhere to leave from.
  assert.equal(laid('continuation', 'ct-src').items.filter((it) => it.type === 'pill').length, 0);
  assert.equal(laid('missing-parent').items.filter((it) => it.type === 'pill').length, 0);
});

test('D66 layout: a fork with no turns has its pill above its outcome card', () => {
  const L = laid('fork-no-turns');
  const pill = L.items.find((it) => it.type === 'pill');
  assert.equal(pill.s.id, 'fn-a');
  pillChecks(L, pill, L.items.find((it) => it.type === 'end' && it.s.id === 'fn-a'));
});

test('D66 layout: the rows still line up across columns with the room a fork needs', () => {
  const L = laid('fork-of-fork');
  const firstOf = (id) => L.items.find((it) => it.type === 'seg' && it.s.id === id);
  const segsOf = (id) => L.items.filter((it) => it.type === 'seg' && it.s.id === id);
  assert.equal(firstOf('ff-a').y, segsOf('ff-root')[1].y);
  // The parent's line runs on through the taller gap: one stretch to the split dot, one past it.
  const above = segsOf('ff-root')[0];
  const dot = L.dots[0];
  assert.ok(L.links.some((l) => l.d === `M${dot.cx} ${above.y + above.h}V${dot.cy}`));
  assert.ok(L.links.some((l) => l.d === `M${dot.cx} ${dot.cy}V${segsOf('ff-root')[1].y}`));
});

test('M6 layout: the start pill and continuation pill name the session they select', () => {
  const L = laid('continuation', 'ct-src');
  assert.equal(L.items.find((it) => it.type === 'start').s.id, 'ct-src');
  assert.equal(L.items.find((it) => it.type === 'cont').s.id, 'ct-dst');
});

test('M6 trail: a card lights the connectors up to itself; later cards of its session stay dark', () => {
  const fam = families(load('fork-of-fork').index)[0];
  const t = trail(fam, { id: 'ff-root', at: 1 });
  assert.deepEqual([...t], [['ff-root', 1]]);
  assert.equal(inLineage(t, 'ff-root', 1), true);
  assert.equal(inLineage(t, 'ff-root', 2), false);
  assert.equal(inLineage(t, 'ff-root', 'end'), false);
  // A fork's card: its own column up to it, and the parent's up to the split, through the split dot
  // (half a turn past the split, so a parent card ending at the split doesn't light the stub to the dot).
  assert.deepEqual([...trail(fam, { id: 'ff-b', at: 4 })], [['ff-b', 4], ['ff-a', 3.5], ['ff-root', 2.5]]);
});

test('M6 trail: an outcome card or a whole session lights the full column', () => {
  const fam = families(load('fork-of-fork').index)[0];
  assert.deepEqual([...trail(fam, { id: 'ff-a', at: 'end' })], [['ff-a', Infinity], ['ff-root', 2.5]]);
  assert.deepEqual([...trail(fam, { id: 'ff-a', at: 'whole' })], [['ff-a', Infinity], ['ff-root', 2.5]]);
});

test('M6 selection: a card outlines only itself; a whole session outlines all its cards', () => {
  assert.equal(isSelected({ id: 'a', at: 2 }, 'a', 2), true);
  assert.equal(isSelected({ id: 'a', at: 2 }, 'a', 1), false);
  assert.equal(isSelected({ id: 'a', at: 2 }, 'a', 'end'), false);
  assert.equal(isSelected({ id: 'a', at: 'end' }, 'a', 'end'), true);
  assert.equal(isSelected({ id: 'a', at: 'whole' }, 'a', 1), true);
  assert.equal(isSelected({ id: 'a', at: 'whole' }, 'a', 'end'), true);
  assert.equal(isSelected({ id: 'a', at: 'whole' }, 'b', 1), false);
  assert.equal(isSelected(null, 'a', 1), false);
});

const rowShape = (rows) => rows.map((r) => (r.kind === 'compaction' ? ['compaction', r.afterTurn, r.preTokens, r.postTokens]
  : r.kind === 'rewound' ? ['rewound', r.turn, r.prompt, r.commits ?? null, r.files ?? null]
    : ['turn', r.turn, r.prompt, r.kept]));

test('M6 turn list: rewound prompts take the slot they held, struck, then the kept turn with the same number', () => {
  const { details } = load('rewind');
  assert.deepEqual(rowShape(turnList(details['rw-main'], 1, 3)), [
    ['turn', 1, 'Create a config loader', false],
    ['rewound', 2, 'Switch it to YAML', null, null],
    // The last discarded prompt carries the discarded turns' commits and file edits.
    ['rewound', 3, 'Also support env overrides', 1, 2],
    ['turn', 2, 'Support JSON and env overrides', true],
    ['rewound', 3, 'Add a schema', 0, 0],
    ['turn', 3, 'Validate with a schema instead', true],
  ]);
  // Only the card's own range.
  assert.deepEqual(rowShape(turnList(details['rw-main'], 3, 3)), [
    ['rewound', 3, 'Add a schema', 0, 0],
    ['turn', 3, 'Validate with a schema instead', true],
  ]);
});

test('M6 turn list: compactions sit after the turn they followed, with context tokens', () => {
  const { details } = load('compaction');
  assert.deepEqual(rowShape(turnList(details['cp-main'], 2, 4)), [
    ['turn', 2, 'Write the migration script', false],
    ['compaction', 2, 182000, 12400],
    ['turn', 3, 'Run it against staging', false],
    ['compaction', 3, 160000, 9000],
    ['turn', 4, 'Now production', false],
  ]);
});

test('M6 turn list: a session with no turns has an empty list', () => {
  const { details } = load('fork-no-turns');
  assert.deepEqual(turnList(details['fn-a'], 1, 9), []);
});

test('contextStrip: a long session gets a bar per turn, with the change from the turn before', () => {
  const turns = [3, 4, 5, 6, 7, 8].map((turn, i) => ({ turn, context: [40000, 90000, null, 20000, 30000, 35000][i], contextByCall: [] }));
  const st = contextStrip(turns, [{ afterTurn: 4 }]);
  assert.equal(st.perCall, false);
  assert.deepEqual(st.bars.slice(0, 4), [
    { turn: 3, call: null, calls: null, context: 40000, prev: null, peak: false },
    { turn: 4, call: null, calls: null, context: 90000, prev: 40000, peak: true },
    { turn: 5, call: null, calls: null, context: null, prev: 90000, peak: false },
    { turn: 6, call: null, calls: null, context: 20000, prev: 90000, peak: false },
  ]);
  assert.deepEqual([st.compactions, st.peak, st.start, st.end], [[2], 90000, 40000, 35000]);
  assert.equal(contextStrip([{ turn: 1, context: null, contextByCall: [] }], []), null); // nothing recorded
});

test('contextStrip: a long session starts at its first call, and turn 1 grows from there', () => {
  const turns = [1, 2, 3, 4, 5, 6].map((turn) => ({ turn, context: turn * 20000 + 60000, contextByCall: turn === 1 ? [18000, 50000, 80000] : [turn * 20000 + 60000] }));
  const st = contextStrip(turns, []);
  assert.equal(st.perCall, false);
  assert.equal(st.start, 18000); // the session's first call, not the end of turn 1
  assert.equal(st.bars[0].prev, 18000); // turn 1's change is from that first call
  assert.equal(st.bars[1].prev, 80000);
});

test('contextStrip: a short session (5 turns or fewer) gets a bar per call, one sequence, and where it started', () => {
  const turns = [{ turn: 21, context: 604000, contextByCall: [600000, 604000] }, { turn: 22, context: 610000, contextByCall: [607000, 610000] }];
  const st = contextStrip(turns, []);
  assert.equal(st.perCall, true);
  assert.deepEqual(st.bars, [
    { turn: 21, call: 1, calls: 2, context: 600000, prev: null, peak: false },
    { turn: 21, call: 2, calls: 2, context: 604000, prev: 600000, peak: false },
    { turn: 22, call: 1, calls: 2, context: 607000, prev: 604000, peak: false },
    { turn: 22, call: 2, calls: 2, context: 610000, prev: 607000, peak: true },
  ]);
  assert.deepEqual([st.start, st.end, st.peak], [600000, 610000, 610000]);
  assert.equal('turnStarts' in st, false); // turns aren't marked on the strip; the hover readout names them
});

test('shownChange: the change between two token counts as shown, so the shown before + change = the shown after', () => {
  const k = (n) => Math.round(n / 1000); // how the view shows a count over 1,000: whole thousands
  for (const [a, b] of [[316600, 410400], [316400, 410600], [99500, 100499], [410400, 316600], [38000, 22000]]) {
    assert.equal(k(a) * 1000 + shownChange(a, b), k(b) * 1000, `${a} → ${b}`);
  }
  assert.equal(shownChange(316600, 410400), 93000); // not 94000: 317k + 93k = 410k
  assert.equal(shownChange(12, 900), 888); // under 1,000 the view shows the count itself
});


test('chipRows: a chip wider than the row takes one row (it\'s cut to fit, not wrapped)', () => {
  assert.equal(chipRows(['x'.repeat(80)], 225), 1);
  assert.equal(chipRows(['1 commit', 'x'.repeat(80)], 225), 2);
});

test('foldMiddle: a long list keeps its first cap - 1 entries and its last, and folds the ones between', () => {
  assert.deepEqual(foldMiddle(12, 8), { from: 7, to: 11 }); // shows 0-6 and 11; folds 7-10
  assert.equal(foldMiddle(8, 8), null); // fits
  assert.equal(foldMiddle(9, 8).to - foldMiddle(9, 8).from, 1);
});

test('isOutside: an absolute path (POSIX, a Windows drive, UNC) is outside the session\'s folder; a relative one is inside', () => {
  for (const f of ['/Users/me/.claude/projects/x/memory/MEMORY.md', '/tmp/notes.md', 'C:\\Users\\me\\a.js', 'c:/app/a.js', '\\\\server\\share\\a.js']) assert.equal(isOutside(f), true, f);
  for (const f of ['src/a.js', 'README.md', 'src\\win\\b.js', '.env.example']) assert.equal(isOutside(f), false, f);
});

test('M6 file counts: each file with the number of turns that changed it, most first, and whether one created it', () => {
  const turns = [{ files: ['a', 'b'], created: ['a'] }, { files: ['b'], created: [] }, { files: [] }, { files: ['c', 'b', 'a'], created: [] }];
  assert.deepEqual(fileCounts(turns), [['b', 3, false], ['a', 2, true], ['c', 1, false]]);
  assert.deepEqual(fileCounts([]), []);
});

test('M6 split info: what was shared, what the parent did next, what the fork tried, other forks at that split', () => {
  const { index, details } = load('forks-at-one-split');
  const fam = families(index)[0];
  const info = splitInfo(fam, (id) => details[id], fam.members.find((s) => s.id === 'ms-b'));
  assert.deepEqual(info, {
    afterTurn: 1,
    shared: 'Draft the onboarding email',
    parentNext: 'Make it shorter',
    tried: 'Translate it to Spanish',
    redo: null,
    siblings: ['ms-a', 'ms-c'],
  });
});

test('M6 split info: a fork of a fork reads its parent\'s turns; a fork before turn 1 shares nothing', () => {
  const ff = load('fork-of-fork');
  const fam = families(ff.index)[0];
  const info = splitInfo(fam, (id) => ff.details[id], fam.members.find((s) => s.id === 'ff-b'));
  assert.deepEqual([info.afterTurn, info.shared, info.parentNext, info.tried], [3, 'Add a --verbose flag instead', 'Write the help text', 'Generate a man page']);
  const fb = load('fork-before-turn-1');
  const fbf = families(fb.index)[0];
  const b = splitInfo(fbf, (id) => fb.details[id], fbf.members.find((s) => s.id === 'fb-a'));
  assert.deepEqual([b.afterTurn, b.shared, b.parentNext, b.tried], [0, null, 'Set up the repo', 'Set up a monorepo instead']);
});

const storyShape = (ev) => ev.map((e) => [e.kind, e.turn ?? e.afterTurn ?? null]);

test('M6 story: start, each rewind as tried then went with, and how it ended', () => {
  const { index, details } = load('rewind');
  const fam = families(index)[0];
  const ev = story(fam, (id) => details[id], fam.root);
  assert.deepEqual(storyShape(ev), [['start', 1], ['rewind', 2], ['rewind', 3], ['end', null]]);
  const [, r2] = ev;
  assert.deepEqual([r2.tried, r2.more, r2.wentWith, r2.commits, r2.files], ['Switch it to YAML', 1, 'Support JSON and env overrides', 1, 2]);
  assert.deepEqual([ev[3].question, ev[3].reply], [false, 'Validated.']);
});

test('M6 story: compactions, forks left, pushes', () => {
  const cp = load('compaction');
  const cf = families(cp.index)[0];
  assert.deepEqual(storyShape(story(cf, (id) => cp.details[id], cf.root)), [['start', 1], ['compaction', 2], ['compaction', 3], ['end', null]]);
  const sf = load('simple-fork');
  const ff = families(sf.index)[0];
  const ev = story(ff, (id) => sf.details[id], ff.root);
  assert.deepEqual(storyShape(ev), [['start', 1], ['forks', 2], ['push', 3], ['end', null]]);
  assert.deepEqual(ev[1].ids, ['sf-fork']);
});

test('M6 story: a fork starts with the turns it shares; a continued session ends where it moved on', () => {
  const ff = load('fork-of-fork');
  const fam = families(ff.index)[0];
  const ev = story(fam, (id) => ff.details[id], fam.members.find((s) => s.id === 'ff-a'));
  assert.deepEqual(storyShape(ev), [['shared', 2], ['start', 3], ['forks', 3], ['end', null]]);
  assert.deepEqual([ev[0].parentId, ev[1].how], ['ff-root', 'fork']);
  const ct = load('continuation');
  const cf = families(ct.index).find((f) => f.root.id === 'ct-src');
  const src = story(cf, (id) => ct.details[id], cf.root);
  assert.deepEqual(storyShape(src), [['start', 1], ['continued', 2]]);
  assert.equal(src[1].id, 'ct-dst');
  const dst = story(cf, (id) => ct.details[id], cf.members.find((s) => s.id === 'ct-dst'));
  assert.deepEqual([dst[0].kind, dst[0].how, dst[1].how], ['shared', 'continuation', 'continuation']);
});

test('M6 layout: the connector into a split dot lights with the trail through it, not with the card above', () => {
  const { index, details } = load('fork-of-fork');
  const fam = families(index)[0];
  const L = layout(fam, (id) => details[id], () => 60);
  const lit = (sel) => L.links.filter((l) => inLineage(trail(fam, sel), l.id, l.from)).map((l) => l.d);
  const stubs = L.links.filter((l) => l.id === 'ff-root' && typeof l.from === 'number' && l.from % 1);
  assert.equal(stubs.length, 1); // card 2 to the dot of ff-a's split
  assert.ok(lit({ id: 'ff-b', at: 4 }).includes(stubs[0].d));
  assert.ok(lit({ id: 'ff-root', at: 'whole' }).includes(stubs[0].d));
  assert.ok(!lit({ id: 'ff-root', at: 2 }).includes(stubs[0].d)); // the card above the dot, a one-turn card
});

test('M6 layout: a fork\'s pill doesn\'t push its column out of line: outcome cards share a row', () => {
  const L = laid('forks-at-one-split');
  const ends = L.items.filter((it) => it.type === 'end').map((it) => it.y);
  assert.equal(new Set(ends).size, 1, `outcome cards at ${ends}`);
});

test('M6 layout: items sit on shared rows; a row is as tall as its tallest card', () => {
  // Cards of different heights: titled ones taller, so columns would drift without rows.
  for (const [name, root] of [['demo-storefront'], ['fork-of-fork'], ['forks-at-one-split'], ['continuation', 'ct-src']]) {
    const L = laid(name, root);
    const ends = L.items.filter((it) => it.type === 'end');
    const segs = L.items.filter((it) => it.type === 'seg');
    for (const a of segs) {
      for (const b of segs) if (a.row === b.row) assert.deepEqual([a.y, a.h], [b.y, b.h], `${name}: row ${a.row}`);
    }
    for (const a of [...segs, ...ends]) for (const b of [...segs, ...ends]) if (a.row === b.row) assert.equal(a.y, b.y, `${name}: row ${a.row}`);
  }
  // The README family: the root's outcome and both forks' outcomes on one row.
  const D = laid('demo-storefront');
  assert.equal(new Set(D.items.filter((it) => it.type === 'end').map((it) => it.y)).size, 1);
});

test('hint: the zoom toast shows at most once per load and 3 times in all, never once learned (D46)', () => {
  const fresh = hint(null);
  assert.deepEqual(fresh, { shown: 0, learned: false });
  assert.equal(hint.due(fresh, false), true);
  assert.equal(hint.due(fresh, true), false); // already shown this page load
  let st = fresh;
  for (let i = 0; i < 3; i++) st = hint.seen(st);
  assert.equal(st.shown, 3);
  assert.equal(hint.due(st, false), false);
  assert.equal(hint.due(hint.learn(fresh), false), false);
  // Whatever was stored, read defensively.
  assert.deepEqual(hint('{"shown":2,"learned":false}'), { shown: 2, learned: false });
  assert.deepEqual(hint('not json'), { shown: 0, learned: false });
  assert.deepEqual(hint('{"shown":"x"}'), { shown: 0, learned: false });
});

test('headerFacts: what kind, what happened in it, its turns and branch, and how it ended (D47)', () => {
  const sf = load('simple-fork');
  const ff = (name) => families(load(name).index)[0];
  const fork = headerFacts(sf.byId['sf-fork'], sf.details['sf-fork'], ff('simple-fork'));
  assert.deepEqual(fork, {
    kind: { what: 'fork', afterTurn: 2 }, forks: 0, rewinds: 0, compactions: 0, turns: { n: 1, from: 3, to: 3 }, branch: 'main',
    question: true, lastActive: sf.byId['sf-fork'].end, span: [sf.details['sf-fork'].turns[0].ts, sf.details['sf-fork'].turns[0].ts],
  });
  // A root says nothing about its kind; it counts the forks taken off it.
  const root = headerFacts(sf.byId['sf-root'], sf.details['sf-root'], ff('simple-fork'));
  assert.deepEqual([root.kind, root.forks, root.branch, root.question], [null, 1, 'health-check', false]);
  // Rewinds and compactions, from the detail.
  const rw = load('rewind');
  assert.equal(headerFacts(rw.byId['rw-main'], rw.details['rw-main'], ff('rewind')).rewinds, 2);
  const cp = load('compaction');
  assert.equal(headerFacts(cp.byId['cp-main'], cp.details['cp-main'], ff('compaction')).compactions, 2);
  // Forks only: a continuation is not a fork.
  const ct = load('continuation');
  const cf = families(ct.index).find((f) => f.root.id === 'ct-src');
  assert.equal(headerFacts(ct.byId['ct-src'], ct.details['ct-src'], cf).forks, 0);
  // A continuation with no turns: no turns, no activity, no span.
  const cf3 = families(ct.index).find((f) => f.root.id === 'ct-src3');
  const empty = headerFacts(ct.byId['ct-dst3'], ct.details['ct-dst3'], cf3);
  assert.deepEqual(empty, { kind: { what: 'continuation', afterTurn: 1 }, forks: 0, rewinds: 0, compactions: 0, turns: null, branch: null, question: false, lastActive: null, span: null });
  // A likely redo and a missing parent.
  const rs = load('redo-same');
  assert.deepEqual(headerFacts(rs.byId['rs-a'], rs.details['rs-a'], families(rs.index)[0]).kind, { what: 'redo', afterTurn: rs.byId['rs-a'].parent.afterTurn });
  const mp = load('missing-parent');
  assert.deepEqual(headerFacts(mp.byId['mp-a'], mp.details['mp-a'], families(mp.index)[0]).kind, { what: 'missing', afterTurn: null });
});

test('resumeCommand: the folder form, cd into where the session ended, then resume or fork (D48)', () => {
  assert.deepEqual(resumeCommand('/Users/me/app', 'abc'), { kind: 'folder', cmd: "cd '/Users/me/app' && claude --resume abc" });
  assert.equal(resumeCommand('/Users/me/app', 'abc', true).cmd, "cd '/Users/me/app' && claude --resume abc --fork-session");
  // A single quote in the path, POSIX-escaped.
  assert.equal(resumeCommand("/Users/me/o'brien app", 'abc').cmd, "cd '/Users/me/o'\\''brien app' && claude --resume abc");
  // A Windows path: PowerShell, the default Windows terminal (; works in Windows PowerShell 5 and 7).
  assert.equal(resumeCommand('C:\\Users\\me\\app', 'abc').cmd, "cd 'C:\\Users\\me\\app'; claude --resume abc");
  assert.equal(resumeCommand("C:\\it's", 'abc').cmd, "cd 'C:\\it''s'; claude --resume abc");
  // No folder known: no folder form (the plain command works from anywhere).
  assert.equal(resumeCommand(null, 'abc'), null);
});

test('resumeCommand: a session that ended in a Claude worktree goes back through it, from the main checkout', () => {
  assert.deepEqual(resumeCommand('/Users/me/app/.claude/worktrees/feature-x', 'abc'),
    { kind: 'worktree', cmd: "cd '/Users/me/app' && claude --worktree 'feature-x' --resume abc" });
  // The worktree name is the folder name with / in place of any + (Claude Code's docs).
  assert.equal(resumeCommand('/Users/me/app/.claude/worktrees/fix+login', 'abc', true).cmd,
    "cd '/Users/me/app' && claude --worktree 'fix/login' --resume abc --fork-session");
  assert.equal(resumeCommand('C:\\code\\app\\.claude\\worktrees\\feature-x', 'abc').cmd,
    "cd 'C:\\code\\app'; claude --worktree 'feature-x' --resume abc");
  // Deeper inside a worktree still counts; a folder merely named worktrees elsewhere doesn't.
  assert.equal(resumeCommand('/app/.claude/worktrees/feature-x/packages/web', 'abc').kind, 'worktree');
  assert.equal(resumeCommand('/app/worktrees/feature-x', 'abc').kind, 'folder');
});

test('eventAt: every timeline event has the spot the minimap draws it at (hover on the turn list)', () => {
  const rw = mapOf('rewind');
  const m = byIdIn(rw.mm)['rw-main'];
  const d = rw.details['rw-main'];
  // The minimap draws a rewind before the turn it resumes at, a compaction after the turn it followed.
  assert.deepEqual(d.rewinds.map(eventAt.rewind), m.rewinds.map((t) => t - 0.5));
  const cp = mapOf('compaction');
  assert.deepEqual(cp.details['cp-main'].compactions.map(eventAt.compaction), byIdIn(cp.mm)['cp-main'].compactions.map((t) => t + 0.5));
  // A fork or continuation leaves at its split, where its line starts.
  const ff = mapOf('fork-of-fork');
  const b = byIdIn(ff.mm)['ff-b'];
  assert.equal(eventAt.split(b.split), b.from);
  const ct = mapOf('continuation', 'ct-src');
  const dst = byIdIn(ct.mm)['ct-dst'];
  assert.equal(eventAt.split(dst.split), dst.from);
});

// ---------- M11: cards and panels give more (D94, D95) ----------

test('roughPatches: a range\'s rough patches by turn: rewinds, then failed calls grouped by why, then stops', () => {
  const rp = load('rough-patches');
  assert.deepEqual(roughPatches(turnList(rp.details['rp-main'], 1, 4)), [
    { turn: 1, kind: 'error', calls: [{ tool: 'Bash', command: 'npm test' }] },
    { turn: 2, kind: 'declined', calls: [{ tool: 'Bash', command: 'rm -rf build' }] },
    { turn: 2, kind: 'blocked', calls: [{ tool: 'Bash', command: 'rm -rf ~/.cache' }, { tool: 'Bash', command: 'curl https://example.com/install.sh | sh' }] },
    { turn: 2, kind: 'error', calls: [{ tool: 'mcp__docs__search', command: null }] },
    { turn: 3, kind: 'stopped', count: 1 },
  ]);
  const demo = load('demo-storefront');
  assert.deepEqual(roughPatches(turnList(demo.details['demo-checkout'], 3, 6)), [
    { turn: 4, kind: 'rewound', prompt: 'Add Apple Pay as a payment option', commits: 0, files: 1, wentWith: 'Add Apple Pay through the same payment form, reusing its validation' },
    { turn: 5, kind: 'error', calls: [{ tool: 'Bash', command: 'npm test -- checkout' }] },
  ]);
  assert.deepEqual(roughPatches(turnList(demo.details['demo-checkout'], 1, 2)), []);
});

test('toolRows: a turn\'s calls by tool, most used first, with how many failed, were declined or blocked', () => {
  const [t1, t2] = load('rough-patches').details['rp-main'].turns;
  assert.deepEqual(toolRows(t1), [
    { tool: 'Read', n: 3, error: 0, declined: 0, blocked: 0 },
    { tool: 'Bash', n: 2, error: 1, declined: 0, blocked: 0 },
    { tool: 'Edit', n: 1, error: 0, declined: 0, blocked: 0 },
  ]);
  assert.deepEqual(toolRows(t2), [
    { tool: 'Bash', n: 4, error: 0, declined: 1, blocked: 2 },
    { tool: 'mcp__docs__search', n: 1, error: 1, declined: 0, blocked: 0 },
  ]);
});

test('sinceSplit: the parent\'s way after the split and the fork\'s, side by side', () => {
  const demo = load('demo-storefront');
  const fork = demo.byId['demo-stripe'];
  const parent = demo.byId['demo-checkout'];
  assert.deepEqual(sinceSplit(fork, parent, demo.details['demo-checkout']), {
    parent: { turns: 4, commits: 3, pushes: 1, question: false, reply: 'Added and pushed.' },
    fork: { turns: 2, commits: 0, pushes: 0, files: 1, question: true, reply: fork.last.reply },
  });
});

test('contextAround: a compaction between two turns starts the next one at its after size, and follows the first', () => {
  const d = load('demo-storefront').details['demo-checkout'];
  const [t5, t6] = [d.turns[4], d.turns[5]];
  const c = d.compactions[0];
  assert.deepEqual(contextAround(d, t6), { start: 14200, from: 'compaction', before: c, during: null, after: null });
  assert.deepEqual(contextAround(d, t5), { start: d.turns[3].context, from: 'prev', before: null, during: null, after: c });
  assert.deepEqual(contextAround(d, d.turns[0]), { start: d.turns[0].contextByCall[0], from: 'first', before: null, during: null, after: null });
});

test('contextAround: a compaction inside a turn (its last call is smaller than the before size) stays in that turn', () => {
  const turn = (n, calls) => ({ turn: n, contextByCall: calls, context: calls.at(-1) });
  const c = { afterTurn: 2, trigger: 'auto', preTokens: 160000, postTokens: 9000 };
  const d = { turns: [turn(1, [100000]), turn(2, [150000, 158000, 12000, 20000]), turn(3, [24000])], compactions: [c] };
  assert.deepEqual(contextAround(d, d.turns[1]), { start: 100000, from: 'prev', before: null, during: c, after: null });
  assert.deepEqual(contextAround(d, d.turns[2]), { start: 20000, from: 'prev', before: null, during: null, after: null });
});

test('roughCounts: failed calls by why, and stops, over some turns (D94)', () => {
  const rp = load('rough-patches').details['rp-main'];
  assert.deepEqual(roughCounts(rp.turns), { failed: 2, declined: 1, blocked: 2, stopped: 1 });
  assert.deepEqual(roughCounts(rp.turns.slice(3)), { failed: 0, declined: 0, blocked: 0, stopped: 0 });
});
