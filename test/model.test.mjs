// The view's model: families, lanes, cards and layout, derived from the data contract. Pure functions
// (no DOM), fed with the extractor's real output for each fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createExtractor } from '../src/index.mjs';
import { families, lanes, sessionCard, label, splitText, startSession, chipRows, lineage, inLineage, railFilter, RAIL_FILTERS, rescale, dragPan, OVERPAN, layout, MAP, forkDrop, familyStep, minimap, turnScale, stripScale, STRIP_PAD, turnAtY, scrollForTurn, closingQuestion, isQuiet, title, hint, headerFacts, resumeCommand, eventAt, trail, isSelected, turnList, fileCounts, isOutside, foldMiddle, contextStrip, shownChange, splitInfo, story, roughPatches, toolRows, sinceSplit, contextAround, roughCounts, withForks, foldTurns, elapsed, shortSpan, THEMES, nextTheme, readTheme, onPath, callList, inContext, contextLayers, kindLabel, glanceBars, fmtTokens, groupTotals, barWidth, LAYERS, layerOf, BREAKDOWN, callColumns, columnLayout, layerHeights, COLUMNS, fitColumns, STRIP, stripFit } from '../web/model.js';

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

test('one card per session: its own turns, whatever forks leave it, and the turn each fork left after', () => {
  const { details, byId, index } = load('simple-fork');
  const fam = families(index)[0];
  const root = sessionCard(byId['sf-root'], details['sf-root'], fam);
  assert.deepEqual(shape([root.card]), [[1, 3, '']]);
  assert.deepEqual(root.splits, [{ id: 'sf-fork', after: 2 }]);
  assert.deepEqual(shape([sessionCard(byId['sf-fork'], details['sf-fork'], fam).card]), [[3, 3, 'on fork']]);
});

test('several forks at one split leave after the same turn', () => {
  const { details, byId, index } = load('forks-at-one-split');
  const root = sessionCard(byId['ms-root'], details['ms-root'], families(index)[0]);
  assert.deepEqual(shape([root.card]), [[1, 2, '']]);
  assert.deepEqual(root.splits.map((x) => x.after), [1, 1, 1]);
});

test('a fork taken before the card\'s first turn leaves from the top of its turns', () => {
  const { details, byId, index } = load('fork-before-turn-1');
  const root = sessionCard(byId['fb-root'], details['fb-root'], families(index)[0]);
  assert.deepEqual(shape([root.card]), [[1, 2, '']]);
  assert.deepEqual(root.splits, [{ id: 'fb-a', after: 0 }]);
});

test('a fork of a fork leaves after the fork\'s own turn', () => {
  const { details, byId, index } = load('fork-of-fork');
  const a = sessionCard(byId['ff-a'], details['ff-a'], families(index)[0]);
  assert.deepEqual(shape([a.card]), [[3, 4, 'on fork']]);
  assert.deepEqual(a.splits, [{ id: 'ff-b', after: 3 }]);
});

test('a session with no turns of its own has no card', () => {
  const { details, byId, index } = load('continuation');
  const fam = families(index).find((f) => f.root.id === 'ct-src3');
  assert.equal(sessionCard(byId['ct-dst3'], details['ct-dst3'], fam).card, null);
});

test('card stats count every turn of the session, its rewinds and compactions', () => {
  const { details, byId, index } = load('compaction');
  const { card } = sessionCard(byId['cp-main'], details['cp-main'], families(index)[0]);
  assert.equal(card.turns, 4);
  assert.equal(card.compactions, 2);
  assert.equal(card.start, details['cp-main'].turns[0].ts);
  assert.equal(card.end, details['cp-main'].turns[3].ts);

  const rw = load('rewind');
  assert.equal(sessionCard(rw.byId['rw-main'], rw.details['rw-main'], families(rw.index)[0]).card.rewinds, 2);
});

test('card stats: commits, pushes and distinct files', () => {
  const { details, byId, index } = load('simple-fork');
  const d = details['sf-root'];
  const { card } = sessionCard(byId['sf-root'], d, families(index)[0]);
  assert.equal(card.commits, d.turns.reduce((n, t) => n + t.commits, 0));
  assert.equal(card.pushes, d.turns.reduce((n, t) => n + t.pushes, 0));
  assert.equal(card.files, new Set(d.turns.flatMap((t) => t.files)).size);
});

test('title: the custom name, else the AI title, else the branch that names the work, else untitled', () => {
  const s = (name, branches = []) => ({ id: 'abcdef1234', name, branches });
  assert.deepEqual(title(s({ custom: 'Mine', ai: 'AI', firstPrompt: 'p' }, ['fix/x'])), { kind: 'name', text: 'Mine' });
  assert.deepEqual(title(s({ custom: null, ai: 'AI', firstPrompt: 'p' }, ['fix/x'])), { kind: 'name', text: 'AI' });
  // The last branch that isn't a trunk: where the work went.
  assert.deepEqual(title(s({ custom: null, ai: null, firstPrompt: 'p' }, ['main', 'fix/a', 'PE-428_2', 'develop'])), { kind: 'branch', text: 'PE-428_2' });
  // The first prompt is never a title.
  assert.deepEqual(title(s({ custom: null, ai: null, firstPrompt: 'p' }, ['main', 'master', 'trunk', 'develop', 'dev'])), { kind: 'untitled', text: null });
  assert.deepEqual(title(s({ custom: null, ai: null, firstPrompt: null })), { kind: 'untitled', text: null });
});

test('title: an unnamed fork is called by its first prompt, before any branch', () => {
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

test('a card counts every rewind and compaction of its session, even one outside its turns', () => {
  const t = (turn) => ({ turn, ts: `t${turn}`, prompt: '', truncated: false, outputTokens: 0, commits: 0, pushes: 0, files: [], branchChange: null, reply: null, replyTruncated: false, context: null, contextByCall: [], toolCalls: 0, tools: {}, failed: [], stopped: 0, read: [] });
  const root = { id: 'r', start: '1', end: '9', parent: null, branches: [], name: {} };
  const fork = { id: 'f', start: '2', end: '3', parent: { id: 'r', kind: 'fork', missing: false, afterTurn: 2, redo: null }, name: {} };
  const fam = families({ sessions: [root, fork] })[0];
  const detail = {
    turns: [t(1), t(2), t(3), t(4)],
    rewinds: [{ afterTurn: 2, discarded: [], commits: 0, files: 0 }, { afterTurn: 0, discarded: [], commits: 0, files: 0 }],
    compactions: [{ afterTurn: 2 }, { afterTurn: 4 }],
  };
  const { card } = sessionCard(root, detail, fam);
  assert.deepEqual([card.rewinds, card.compactions], [2, 2]);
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
  // Three rows, where three-per-row guessed two and clipped the last.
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

const railHits = (q, on, fixture = 'demo-storefront') => {
  const { index } = load(fixture);
  const name = (key) => index.projects.find((p) => p.key === key).cwd.split('/').pop();
  const r = railFilter(families(index), name, q, new Set(on));
  return { hits: [...r.hits].sort(), fams: r.fams.map((f) => f.root.id) };
};

test('rail filter: no search and no filters keeps every session', () => {
  assert.deepEqual(railHits('', []).hits, ['demo-charge-lock', 'demo-double-charge', 'demo-idempotency']);
});

test('rail filter: a query with quotes matches names by the same terms as search', () => {
  assert.deepEqual(railHits('"payment"', []).hits, ['demo-double-charge']); // by its title
  assert.deepEqual(railHits('"charg"', []).hits, []); // whole words: not inside "charge"
  assert.deepEqual(railHits('"cart" lock', []).hits, ['demo-charge-lock']); // by its first prompt
  assert.deepEqual(railHits('"', []).hits, railHits('', []).hits, 'a lone quote filters nothing yet');
});

test('rail filter: each filter reads its index field', () => {
  assert.deepEqual(RAIL_FILTERS.map((f) => f.key), ['fork', 'redo', 'rewind', 'compaction', 'question']);
  assert.deepEqual(railHits('', ['fork']).hits, ['demo-charge-lock', 'demo-idempotency']);
  assert.deepEqual(railHits('', ['redo']).hits, []); // the demo's forks each try another way
  assert.deepEqual(railHits('', ['redo'], 'redo-edited').hits, ['re-a', 're-b']);
  assert.deepEqual(railHits('', ['rewind']).hits, ['demo-double-charge', 'demo-idempotency']);
  assert.deepEqual(railHits('', ['compaction']).hits, ['demo-double-charge']);
  assert.deepEqual(railHits('', ['question']).hits, ['demo-charge-lock']);
});

test('rail filter: filters narrow together; a family stays when any member matches', () => {
  assert.deepEqual(railHits('', ['fork', 'question']), { hits: ['demo-charge-lock'], fams: ['demo-double-charge'] });
  assert.deepEqual(railHits('', ['fork', 'compaction']), { hits: [], fams: [] });
});

test('rail filter: under a fork filter, a matching fork\'s parent is shown, not dimmed, but not counted', () => {
  const shownIn = (index, q, on) => [...railFilter(families(index), () => 'proj', q, new Set(on)).shown].sort();
  const shown = (q, on) => shownIn(load('demo-storefront').index, q, on);
  assert.deepEqual(shown('', ['fork']), ['demo-charge-lock', 'demo-double-charge', 'demo-idempotency']);
  assert.deepEqual(railHits('', ['fork']).hits, ['demo-charge-lock', 'demo-idempotency']);
  // Redo: the parent is shown; a sibling fork that isn't a redo stays dimmed (one of three forks marked a redo).
  const { index } = load('forks-at-one-split');
  index.sessions.find((x) => x.id === 'ms-a').parent.redo = 'edited';
  assert.deepEqual(shownIn(index, '', ['redo']), ['ms-a', 'ms-root']);
  // Other filters say which row matched, so nothing extra is shown.
  assert.deepEqual(shown('', ['rewind']), ['demo-double-charge', 'demo-idempotency']);
  assert.deepEqual(shown('', ['question']), ['demo-charge-lock']);
  assert.deepEqual(shown('lock', []), ['demo-charge-lock']);
});

test('rail filter: search matches a session label or its project name, ignoring case', () => {
  assert.deepEqual(railHits('LOCK', []).hits, ['demo-charge-lock']);
  assert.deepEqual(railHits('idempotency', []).hits, ['demo-idempotency']);
  assert.deepEqual(railHits('storefront', []).hits, ['demo-charge-lock', 'demo-double-charge', 'demo-idempotency']);
  assert.deepEqual(railHits('  lock ', ['question']).hits, ['demo-charge-lock']);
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
  // Headers of different heights (a fork's taller), so nothing lines up by accident.
  return layout(fam, (id) => details[id], (s) => (s.parent ? 100 : 60));
};
const bottom = (it) => it.y + (it.h ?? MAP.outcome);
const cardOf = (L, id) => L.items.find((it) => it.type === 'card' && it.s.id === id);

// A synthetic family: each spec { id, parent, after, turns } is a fork of its parent after turn `after` (a
// root starts at turn 1), with `turns` turns of its own.
const T = (turn) => ({ turn, ts: `t${String(turn).padStart(4, '0')}`, prompt: '', truncated: false, outputTokens: 0, commits: 0, pushes: 0, files: [], branchChange: null, reply: null, replyTruncated: false, context: null, contextByCall: [], toolCalls: 0, tools: {}, failed: [], stopped: 0, read: [], created: [] });
function synth(specs, head = () => 60, map = MAP) {
  const sessions = specs.map((x, i) => ({
    id: x.id, start: String(i).padStart(3, '0'), end: String(i).padStart(3, '0'), name: {}, branches: [],
    parent: x.parent ? { id: x.parent, kind: 'fork', missing: false, afterTurn: x.after, redo: null } : null,
  }));
  const details = Object.fromEntries(specs.map((x) => {
    const from = x.parent ? x.after + 1 : 1;
    return [x.id, { id: x.id, turns: Array.from({ length: x.turns }, (_, i) => T(from + i)), rewinds: [], compactions: [], inherited: [] }];
  }));
  const fam = families({ sessions })[0];
  return { fam, L: layout(fam, (id) => details[id], head, map) };
}

test('layout: the canvas is tall enough for every card, however deep the forks go', () => {
  // Regression: the height was read before a fork's own forks had raised it, clipping their lines.
  const L = laid('fork-of-fork');
  for (const it of L.items) assert.ok(L.H >= bottom(it), `${it.type} of ${it.s?.id} ends at ${bottom(it)}, canvas is ${L.H}`);
});

test('layout: a fork leaves its parent\'s card at the turn it split after, and starts below that with room for its pill', () => {
  const L = laid('fork-of-fork');
  for (const [parent, fork] of [['ff-root', 'ff-a'], ['ff-a', 'ff-b']]) {
    const p = cardOf(L, parent);
    const f = cardOf(L, fork);
    const dot = L.dots.find((d) => d.cx === p.x + MAP.lane.width / 2);
    assert.ok(dot.cy > p.y + p.head && dot.cy < p.y + p.h, `${fork}'s dot is on ${parent}'s turns`);
    assert.equal(f.y, dot.cy + forkDrop());
  }
});

test('layout: a later split sits lower on the card, and its fork takes the nearer column', () => {
  const { L } = synth([{ id: 'r', turns: 6 }, { id: 'early', parent: 'r', after: 2, turns: 2 }, { id: 'late', parent: 'r', after: 4, turns: 2 }]);
  const [early, late] = [cardOf(L, 'early'), cardOf(L, 'late')];
  assert.ok(late.x < early.x);
  assert.ok(late.y > early.y);
  const r = cardOf(L, 'r');
  const ticks = L.ticks.filter((t) => t.x === r.x + MAP.lane.width / 2);
  // The dot sits between the tick of the turn it left after and the next one.
  const tickAt = (n) => ticks.find((t) => t.n === n).y;
  for (const [f, after] of [[early, 2], [late, 4]]) {
    const dot = f.y - forkDrop();
    assert.ok(dot > tickAt(after) && dot < tickAt(after + 1), `split after ${after}`);
  }
});

test('layout: connectors carry the session they lead into, for lineage highlighting', () => {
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
  for (const it of L.items.filter((i) => i.type === 'card' || i.type === 'end')) {
    assert.equal(byIdIn(mm)[it.s.id].lane, (it.x - MAP.pad) / (MAP.lane.width + MAP.lane.gap), it.s.id);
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
  const root = byIdIn(mm)['demo-double-charge'];
  assert.deepEqual(root.rewinds, details['demo-double-charge'].rewinds.map((r) => r.afterTurn + 1));
  assert.deepEqual(root.compactions, details['demo-double-charge'].compactions.map((c) => c.afterTurn));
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

// ---------- map and panel ----------

test('sessionCard: a root\'s first turn has no card of its own; its card starts at turn 1', () => {
  const lp = load('long-prompt');
  assert.deepEqual(shape([sessionCard(lp.byId['lp-main'], lp.details['lp-main'], families(lp.index)[0]).card]), [[1, 1, '']]);
  const cp = load('compaction');
  assert.deepEqual(shape([sessionCard(cp.byId['cp-main'], cp.details['cp-main'], families(cp.index)[0]).card]), [[1, 4, '']]);
});

test('sessionCard: rough patches per card: failed calls by why, and stops', () => {
  const rp = load('rough-patches');
  const { card: g } = sessionCard(rp.byId['rp-main'], rp.details['rp-main'], families(rp.index).find((f) => f.root.id === 'rp-main'));
  assert.deepEqual([g.failed, g.declined, g.blocked, g.stopped], [2, 1, 2, 1]);
  const demo = load('demo-storefront');
  const fam = families(demo.index).find((f) => f.root.id === 'demo-double-charge');
  const { card: c } = sessionCard(demo.byId['demo-double-charge'], demo.details['demo-double-charge'], fam);
  assert.deepEqual([c.from, c.to, c.failed, c.declined, c.blocked, c.stopped], [1, 6, 4, 0, 0, 1]);
});

test('sessionCard: a fork whose parent is missing is still on a fork', () => {
  const mp = load('missing-parent');
  assert.deepEqual(shape([sessionCard(mp.byId['mp-a'], mp.details['mp-a'], families(mp.index)[0]).card]), [[3, 3, 'on fork']]);
});

test('layout: every session with turns has one card; the outcome card carries the title only when there is none', () => {
  const L = laid('simple-fork');
  assert.deepEqual(L.items.filter((it) => it.type === 'card').map((it) => it.s.id).sort(), ['sf-fork', 'sf-root']);
  assert.equal(L.items.find((it) => it.type === 'end' && it.s.id === 'sf-root').titled, false);
  const none = laid('fork-no-turns');
  const empty = none.items.find((it) => it.type === 'end' && !cardOf(none, it.s.id));
  assert.equal(empty?.titled, true);
});

// A fork's pill floats between the split and its card, like the start pill above the root: from a dot on
// the parent's line, out through the parent card's edge, across, down a rounded corner into the pill, and on
// out of it into the card.
const pillChecks = (L, p, card) => {
  const conn = L.links.filter((l) => l.id === p.s.id && l.from === 0);
  const tx = card.x + MAP.lane.width / 2;
  assert.equal(p.x, tx);
  assert.ok(conn.some((l) => l.d.includes(`Q${tx} `) && l.d.endsWith(`V${p.y}`)), `a rounded connector ends at the top of ${p.s.id}'s pill`);
  assert.ok(conn.some((l) => l.d === `M${tx} ${p.y + MAP.fork.pill}V${card.y}`), `a line runs from ${p.s.id}'s pill into its card`);
  const dot = L.dots.find((d) => conn.some((l) => l.d.startsWith(`M${d.cx} ${d.cy}H`)));
  assert.ok(dot, `${p.s.id}'s connector starts at a split dot`);
  assert.ok(p.y >= dot.cy + MAP.fork.corner + 2, 'room for the corner and a line into the pill');
  assert.ok(card.y >= p.y + MAP.fork.pill + 10, 'a visible line out of the pill');
};

test('layout: each fork\'s pill floats between its split and its card, in the crowded case too', () => {
  const L = laid('forks-at-one-split');
  const pills = L.items.filter((it) => it.type === 'pill');
  assert.deepEqual(pills.map((p) => p.s.id).sort(), ['ms-a', 'ms-b', 'ms-c']);
  for (const p of pills) pillChecks(L, p, cardOf(L, p.s.id));
  assert.equal(L.dots.length, 1, 'forks at one split leave from one dot');
  // A continuation keeps its own pill between the cards; a missing parent has nowhere to leave from.
  assert.equal(laid('continuation', 'ct-src').items.filter((it) => it.type === 'pill').length, 0);
  assert.equal(laid('missing-parent').items.filter((it) => it.type === 'pill').length, 0);
});

test('layout: a fork with no turns has its pill above its outcome card', () => {
  const L = laid('fork-no-turns');
  const pill = L.items.find((it) => it.type === 'pill');
  assert.equal(pill.s.id, 'fn-a');
  pillChecks(L, pill, L.items.find((it) => it.type === 'end' && it.s.id === 'fn-a'));
});

test('layout: the start pill and continuation pill name the session they select', () => {
  const L = laid('continuation', 'ct-src');
  assert.equal(L.items.find((it) => it.type === 'start').s.id, 'ct-src');
  assert.equal(L.items.find((it) => it.type === 'cont').s.id, 'ct-dst');
});

// Where a path runs level: [y, x1, x2] for each H command.
const levelRuns = (d) => {
  const out = [];
  let x = 0;
  let y = 0;
  for (const [, c, a] of d.matchAll(/([MHVQ])([^MHVQ]*)/g)) {
    const n = a.trim().split(/[ ,]+/).map(Number);
    if (c === 'M') [x, y] = n;
    else if (c === 'V') y = n[0];
    else if (c === 'Q') [x, y] = n.slice(2);
    else { out.push([y, Math.min(x, n[0]), Math.max(x, n[0])]); x = n[0]; }
  }
  return out;
};
const crossings = (L) => {
  const boxes = L.items.filter((it) => ['card', 'end', 'cont'].includes(it.type)).map((it) => ({
    it, l: it.x, r: it.x + (it.type === 'cont' ? 200 : MAP.lane.width), t: it.y, b: it.y + (it.type === 'cont' ? 26 : it.h ?? MAP.outcome),
  }));
  const out = [];
  for (const l of L.links) {
    for (const [y, x1, x2] of levelRuns(l.d)) {
      // The stub from the dot to the card's edge runs over the parent card itself, on purpose.
      for (const b of boxes) if (!l.over && y > b.t && y < b.b && x2 > b.l && x1 < b.r) out.push(`${l.id} crosses ${b.it.type} of ${b.it.s.id}`);
    }
  }
  return out;
};

test('layout: no connector crosses a card', () => {
  for (const [name, root] of [['demo-storefront'], ['demo-api-gateway'], ['demo-docs-site'], ['fork-of-fork'], ['forks-at-one-split'], ['fork-before-turn-1'], ['continuation', 'ct-src'], ['simple-fork'], ['long-session']]) {
    const { index, details } = load(name);
    for (const fam of families(index).filter((f) => !root || f.root.id === root)) {
      assert.deepEqual(crossings(layout(fam, (id) => details[id], () => 80)), [], `${name}: ${fam.root.id}`);
    }
  }
  // Forks at several splits, a fork of a fork, and two at one split.
  const { L } = synth([{ id: 'r', turns: 8 }, { id: 'a', parent: 'r', after: 2, turns: 4 }, { id: 'b', parent: 'r', after: 6, turns: 2 },
    { id: 'c', parent: 'r', after: 6, turns: 3 }, { id: 'a1', parent: 'a', after: 4, turns: 2 }]);
  assert.deepEqual(crossings(L), []);
});

test('layout: the in-card stub runs from the dot to the card\'s edge, and draws over the card', () => {
  const L = laid('simple-fork');
  const r = cardOf(L, 'sf-root');
  const dot = L.dots[0];
  assert.ok(L.links.some((l) => l.over && l.id === 'sf-fork' && l.d === `M${dot.cx} ${dot.cy}H${r.x + MAP.lane.width}`));
});

test('layout: a card no fork leaves is compact: its header and no turn scale', () => {
  const L = laid('simple-fork');
  const fork = cardOf(L, 'sf-fork');
  const root = cardOf(L, 'sf-root');
  assert.equal(fork.compact, true);
  assert.ok(fork.h - fork.head < 10);
  assert.equal(root.compact, false);
  assert.deepEqual(L.ticks.filter((t) => t.x === fork.x + MAP.lane.width / 2), []);
  // The root's scale: a tick per turn, in order, on its line and inside the card; a short card numbers every turn.
  const ticks = L.ticks.filter((t) => t.x === root.x + MAP.lane.width / 2);
  assert.deepEqual(ticks.map((t) => [t.n, t.num]), [[1, true], [2, true], [3, true]]);
  assert.ok(ticks.every((t, i) => t.y > root.y + root.head && t.y < root.y + root.h && (i === 0 || t.y > ticks[i - 1].y)));
});

// The px per turn of a card's scale, from its last two ticks' turns and positions.
const pxPerTurn = (L, id) => {
  const c = cardOf(L, id);
  const t = L.ticks.filter((x) => x.x === c.x + MAP.lane.width / 2);
  return (t.at(-1).y - t.at(-2).y) / (t.at(-1).n - t.at(-2).n);
};
const scaleHeight = (L, id) => { const c = cardOf(L, id); return c.h - c.head - MAP.scale.bottom; };

test('layout: one scale per family: the longest card with a scale picks the finest step that fits maxHeight, and every card uses it', () => {
  const L = laid('fork-chain');
  // fc-root 100 turns, fc-a 50, fc-b 30 at 4px a turn: 400, 200, 120px; fc-d (5 turns) has no scale.
  assert.deepEqual(['fc-root', 'fc-a', 'fc-b'].map((id) => pxPerTurn(L, id)), [4, 4, 4]);
  assert.deepEqual(['fc-root', 'fc-a', 'fc-b'].map((id) => scaleHeight(L, id)), [400, 200, 120]);
  assert.equal(cardOf(L, 'fc-d').compact, true);
});

test('layout: a card that would be shorter than minHeight at its family\'s step takes one step finer, twice the px a turn', () => {
  const L = laid('fork-chain');
  // fc-c, 10 turns: 40px at 4px a turn, so 8px: 80px.
  assert.equal(pxPerTurn(L, 'fc-c'), 8);
  assert.equal(scaleHeight(L, 'fc-c'), 80);
});

test('layout: the family\'s longest scale stays within maxHeight however long, and the step halves as turns double', () => {
  const longest = (n) => {
    const { L } = synth([{ id: 'r', turns: n }, { id: 'f', parent: 'r', after: 1, turns: 1 }]);
    return { h: scaleHeight(L, 'r'), nums: L.ticks.filter((t) => t.num).map((t) => t.n) };
  };
  for (const n of [5, 30, 100, 300, 1000]) assert.ok(longest(n).h <= MAP.scale.maxHeight + MAP.scale.dotGap, `${n} turns: ${longest(n).h}px`);
  assert.deepEqual([25, 50, 100, 200].map((n) => familyStep(n)), [0, 1, 2, 3]);
  assert.deepEqual([0, 1, 2, 3].map((i) => MAP.scale.steps[i].perTurn), [16, 8, 4, 2]);
  assert.deepEqual(longest(72).nums, [1, 10, 20, 30, 40, 50, 60, 70]);
  assert.deepEqual(longest(300).nums, [1, 50, 100, 150, 200, 250, 300]);
});

test('layout: the first turn is always numbered; a regular number closer than half a gap to it is skipped', () => {
  // fc-b runs 56-85 at 4px a turn, numbered every 10th: 60 would sit 16px under 56, so it's left out.
  const L = laid('fork-chain');
  const b = cardOf(L, 'fc-b');
  assert.deepEqual(L.ticks.filter((t) => t.x === b.x + MAP.lane.width / 2 && t.num).map((t) => t.n), [56, 70, 80]);
});

test('the map\'s geometry is one config: steps, heights, the fork drop, all readable from MAP and overridable', () => {
  assert.equal(forkDrop(), 60);
  // Every step's numbers sit 32 to 50px apart, but the finest, which numbers every turn.
  assert.equal(MAP.scale.steps[0].number, 1);
  for (const st of MAP.scale.steps.slice(1)) assert.ok(st.perTurn * st.number >= 32 && st.perTurn * st.number <= 50, JSON.stringify(st));
  // A config of its own, for a test or a tweak: a 200px cap puts 100 turns at 2px a turn.
  const scale = { ...MAP.scale, maxHeight: 200 };
  assert.equal(familyStep(100, scale), 3);
  const { L } = synth([{ id: 'r', turns: 100 }, { id: 'f', parent: 'r', after: 50, turns: 1 }], () => 60, { ...MAP, scale });
  assert.equal(scaleHeight(L, 'r'), 200);
});

test('layout: forks one turn apart on a packed card keep their dots apart', () => {
  const { L } = synth([{ id: 'r', turns: 40 }, { id: 'a', parent: 'r', after: 10, turns: 1 }, { id: 'b', parent: 'r', after: 11, turns: 1 }]);
  const [d1, d2] = L.dots.map((d) => d.cy).sort((x, y) => x - y);
  assert.ok(d2 - d1 >= 16, `${d2 - d1}px apart`);
});

test('layout: forks that leave at one split line up their outcome cards', () => {
  // Headers of different heights: the taller one's siblings stretch to it.
  const { index, details } = load('forks-at-one-split');
  const L = layout(families(index)[0], (id) => details[id], (s) => (s.id === 'ms-b' ? 120 : 60));
  const ends = L.items.filter((it) => it.type === 'end' && it.s.id !== 'ms-root').map((it) => it.y);
  assert.equal(new Set(ends).size, 1, `outcome cards at ${ends}`);
});

test('trail: a fork\'s trail runs through its ancestors up to each split', () => {
  const fam = families(load('fork-of-fork').index)[0];
  assert.deepEqual([...trail(fam, { id: 'ff-b', at: 'whole' })], [['ff-b', Infinity], ['ff-a', 3.5], ['ff-root', 2.5]]);
});

test('trail: an outcome card or a whole session lights the full column', () => {
  const fam = families(load('fork-of-fork').index)[0];
  assert.deepEqual([...trail(fam, { id: 'ff-a', at: 'end' })], [['ff-a', Infinity], ['ff-root', 2.5]]);
  assert.deepEqual([...trail(fam, { id: 'ff-a', at: 'whole' })], [['ff-a', Infinity], ['ff-root', 2.5]]);
});

test('layout: a fork\'s connector lights with the fork\'s trail, not with its parent\'s', () => {
  const { index, details } = load('fork-of-fork');
  const fam = families(index)[0];
  const L = layout(fam, (id) => details[id], () => 60);
  const lit = (sel) => L.links.filter((l) => inLineage(trail(fam, sel), l.id, l.from)).map((l) => l.id);
  assert.ok(lit({ id: 'ff-b', at: 'whole' }).includes('ff-b'));
  assert.ok(!lit({ id: 'ff-a', at: 'whole' }).includes('ff-b'));
  assert.ok(lit({ id: 'ff-b', at: 'whole' }).includes('ff-a'), 'its ancestors\' connectors light too');
});

test('selection: a session card is outlined when its session is selected whole, not for its outcome card', () => {
  assert.equal(isSelected({ id: 'a', at: 'whole' }, 'a', 'whole'), true);
  assert.equal(isSelected({ id: 'a', at: 'end' }, 'a', 'whole'), false);
  assert.equal(isSelected({ id: 'a', at: 'end' }, 'a', 'end'), true);
  assert.equal(isSelected({ id: 'a', at: 'whole' }, 'a', 'end'), true);
  assert.equal(isSelected({ id: 'a', at: 'whole' }, 'b', 'whole'), false);
  assert.equal(isSelected(null, 'a', 'whole'), false);
});

const rowShape = (rows) => rows.map((r) => (r.kind === 'compaction' ? ['compaction', r.afterTurn, r.preTokens, r.postTokens]
  : r.kind === 'rewound' ? ['rewound', r.turn, r.prompt, r.commits ?? null, r.files ?? null]
    : ['turn', r.turn, r.prompt, r.kept]));

test('turn list: rewound prompts take the slot they held, struck, then the kept turn with the same number', () => {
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

test('turn list: compactions sit after the turn they followed, with context tokens', () => {
  const { details } = load('compaction');
  assert.deepEqual(rowShape(turnList(details['cp-main'], 2, 4)), [
    ['turn', 2, 'Write the migration script', false],
    ['compaction', 2, 182000, 12400],
    ['turn', 3, 'Run it against staging', false],
    ['compaction', 3, 160000, 9000],
    ['turn', 4, 'Now production', false],
  ]);
});

test('withForks: a fork row after the turn each fork split after, before the next turn; one before turn 1 first', () => {
  const { index, details } = load('forks-at-one-split');
  const fam = families(index)[0];
  const forks = fam.members.filter((s) => s.parent);
  const rows = withForks(turnList(details['ms-root'], 1, 2), forks);
  assert.deepEqual(rows.map((r) => (r.kind === 'fork' ? ['fork', r.id, r.afterTurn] : [r.kind, r.turn])),
    [['turn', 1], ['fork', 'ms-a', 1], ['fork', 'ms-b', 1], ['fork', 'ms-c', 1], ['turn', 2]]);
  const fb = load('fork-before-turn-1');
  const ff = families(fb.index)[0];
  assert.deepEqual(withForks(turnList(fb.details['fb-root'], 1, 2), ff.members.filter((s) => s.parent)).map((r) => r.kind), ['fork', 'turn', 'turn']);
  // A fork after the last turn goes last.
  const sf = load('simple-fork');
  const late = { ...sf.byId['sf-fork'], parent: { ...sf.byId['sf-fork'].parent, afterTurn: 3 } };
  assert.deepEqual(withForks(turnList(sf.details['sf-root'], 1, 3), [late]).map((r) => r.kind), ['turn', 'turn', 'turn', 'fork']);
});

test('foldTurns: a long Turns list keeps its first cap - 1 turns and its last in view, every fork row and the turn it left after', () => {
  const turn = (n) => ({ kind: 'turn', turn: n });
  const rows = [turn(1), turn(2), { kind: 'rewound', turn: 3 }, turn(3), { kind: 'compaction', afterTurn: 3 }, turn(4),
    { kind: 'fork', id: 'f', afterTurn: 4 }, turn(5), turn(6), turn(7)];
  assert.equal(foldTurns(rows, 7), null, 'everything fits');
  // cap 3: turns 1, 2 and 7, plus turn 4 for the fork after it; turn 3's rewound prompt and compaction go with it.
  assert.deepEqual(foldTurns(rows, 3), [true, true, false, false, false, true, true, false, false, true]);
});

test('turn list: a session with no turns has an empty list', () => {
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
  assert.equal(shownChange(3870, 4445), 500); // under 10,000, tenths of a thousand: 3.9k + 0.5k = 4.4k
  assert.equal(shownChange(9960, 10600), 1000); // 9,960 shows as 10k (not 10.0k), then whole thousands: 11k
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

test('file counts: each file with the number of turns that changed it, most first, and whether one created it', () => {
  const turns = [{ files: ['a', 'b'], created: ['a'] }, { files: ['b'], created: [] }, { files: [] }, { files: ['c', 'b', 'a'], created: [] }];
  assert.deepEqual(fileCounts(turns), [['b', 3, false], ['a', 2, true], ['c', 1, false]]);
  assert.deepEqual(fileCounts([]), []);
});

test('split info: what was shared, what the parent did next, what the fork tried, other forks at that split', () => {
  const { index, details } = load('forks-at-one-split');
  const fam = families(index)[0];
  const info = splitInfo(fam, (id) => details[id], fam.members.find((s) => s.id === 'ms-b'));
  const root = details['ms-root'].turns;
  assert.deepEqual(info, {
    afterTurn: 1,
    shared: 'Draft the onboarding email',
    sharedReply: { text: 'Drafted.', cut: false },
    sharedAt: root[0].ts,
    forkedAt: details['ms-b'].turns[0].ts,
    parentNext: 'Make it shorter',
    parentNextAt: root[1].ts,
    tried: 'Translate it to Spanish',
    redo: null,
    // The other forks at this split, each with when its first turn was and its redo guess.
    siblings: [{ id: 'ms-a', at: details['ms-a'].turns[0].ts, redo: null }, { id: 'ms-c', at: details['ms-c'].turns[0].ts, redo: null }],
  });
});

test('splitInfo: a split at a turn the parent inherited reads Claude\'s reply from the session that holds it', () => {
  // fc-c forks fc-b after turn 65, one of fc-b's own; take a made-up fork of fc-b after turn 45, which fc-b inherited from fc-a.
  const { index, details, byId } = load('fork-chain');
  const fam = families(index)[0];
  const fork = { ...byId['fc-c'], id: 'x', parent: { ...byId['fc-c'].parent, afterTurn: 45 } };
  const detailOf = (id) => (id === 'x' ? details['fc-c'] : details[id]);
  const info = splitInfo(fam, detailOf, fork);
  assert.equal(info.sharedReply.text, details['fc-a'].turns.find((t) => t.turn === 45).reply);
  assert.equal(info.sharedAt, details['fc-a'].turns.find((t) => t.turn === 45).ts);
});

test('elapsed: the time between two moments, in the largest unit that reads naturally', () => {
  const at = (min) => new Date(Date.UTC(2026, 0, 5, 9, 0) + min * 60000).toISOString();
  assert.deepEqual([0.4, 2, 59, 61, 47 * 60, 49 * 60, 9 * 24 * 60].map((m) => elapsed(at(0), at(m))),
    ['under a minute', '2 min', '59 min', '1 h', '47 h', '2 days', '9 days']);
});

test('shortSpan: one day once with its times as a range; across days, the days as a range, then the times', () => {
  const at = (d, h, m) => new Date(2026, 11, d, h, m).toISOString(); // local time, as the panel shows it
  const plain = (v) => v.replace(/[\u2009\u202f]/g, ' ');
  assert.equal(plain(shortSpan(at(16, 15, 9), at(16, 17, 30), 'en-US')), 'Dec 16 · 3:09–5:30 PM');
  assert.equal(plain(shortSpan(at(16, 9, 5), at(16, 17, 30), 'en-US')), 'Dec 16 · 9:05 AM–5:30 PM');
  // Across days: the days as one range, then the times, so it's no longer than one day's (the full span on hover).
  assert.equal(plain(shortSpan(at(16, 15, 9), at(17, 1, 10), 'en-US')), 'Dec 16–17 · 3:09 PM–1:10 AM');
  assert.equal(plain(shortSpan(new Date(2026, 10, 30, 9, 0).toISOString(), at(2, 10, 0), 'en-US')), 'Nov 30–Dec 2 · 9:00 AM–10:00 AM');
  assert.equal(plain(shortSpan(at(16, 15, 9), at(16, 15, 9), 'en-US')), 'Dec 16 · 3:09 PM');
  assert.equal(shortSpan(null, null), '');
});

test('split info: a fork of a fork reads its parent\'s turns; a fork before turn 1 shares nothing', () => {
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

test('story: start, each rewind as tried then went with, and how it ended', () => {
  const { index, details } = load('rewind');
  const fam = families(index)[0];
  const ev = story(fam, (id) => details[id], fam.root);
  assert.deepEqual(storyShape(ev), [['start', 1], ['rewind', 2], ['rewind', 3], ['end', null]]);
  const [, r2] = ev;
  assert.deepEqual([r2.tried, r2.more, r2.wentWith, r2.commits, r2.files], ['Switch it to YAML', 1, 'Support JSON and env overrides', 1, 2]);
  assert.deepEqual([ev[3].question, ev[3].reply], [false, 'Validated.']);
});

test('story: compactions, forks left, pushes', () => {
  const cp = load('compaction');
  const cf = families(cp.index)[0];
  assert.deepEqual(storyShape(story(cf, (id) => cp.details[id], cf.root)), [['start', 1], ['compaction', 2], ['compaction', 3], ['end', null]]);
  const sf = load('simple-fork');
  const ff = families(sf.index)[0];
  const ev = story(ff, (id) => sf.details[id], ff.root);
  assert.deepEqual(storyShape(ev), [['start', 1], ['forks', 2], ['push', 3], ['end', null]]);
  assert.deepEqual(ev[1].ids, ['sf-fork']);
});

test('story: a fork starts with the turns it shares; a continued session ends where it moved on', () => {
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


test('hint: the zoom toast shows at most once per load and 3 times in all, never once learned', () => {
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

test('headerFacts: what kind, what happened in it, its turns and branch, and how it ended', () => {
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

test('resumeCommand: the folder form, cd into where the session ended, then resume or fork', () => {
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

// ---------- cards and panels give more ----------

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
  assert.deepEqual(roughPatches(turnList(demo.details['demo-double-charge'], 3, 6)), [
    { turn: 3, kind: 'error', calls: [{ tool: 'Bash', command: 'npm test -- charge.retry' }] },
    { turn: 4, kind: 'error', calls: [{ tool: 'Bash', command: 'npm test' }] },
    { turn: 5, kind: 'rewound', prompt: 'Skip those three for now', commits: 0, files: 1, wentWith: 'Fix the three tests that broke' },
    { turn: 5, kind: 'error', calls: [{ tool: 'Bash', command: 'npm test' }, { tool: 'Bash', command: 'npm test' }] },
    { turn: 6, kind: 'stopped', count: 1 },
  ]);
  assert.deepEqual(roughPatches(turnList(demo.details['demo-double-charge'], 1, 2)), []);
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
  const fork = demo.byId['demo-idempotency'];
  const parent = demo.byId['demo-double-charge'];
  const after = demo.details['demo-double-charge'].turns.filter((t) => t.turn > fork.parent.afterTurn);
  assert.deepEqual(sinceSplit(fork, parent, demo.details['demo-double-charge']), {
    parent: { turns: 4, commits: 0, pushes: 0, files: new Set(after.flatMap((t) => t.files)).size, question: false, reply: 'Rewriting the retry helper so it skips every POST request.' },
    fork: { turns: 4, commits: 2, pushes: 1, files: 3, question: false, reply: fork.last.reply },
  });
  const lock = demo.byId['demo-charge-lock'];
  assert.deepEqual(sinceSplit(lock, parent, demo.details['demo-double-charge']).fork, { turns: 2, commits: 0, pushes: 0, files: 2, question: true, reply: lock.last.reply });
});

test('contextAround: a compaction between two turns starts the next one at its after size, and follows the first', () => {
  const d = load('demo-storefront').details['demo-double-charge'];
  const [t5, t6] = [d.turns[4], d.turns[5]];
  const c = d.compactions[0];
  assert.deepEqual(contextAround(d, t6), { start: 23000, from: 'compaction', before: c, during: null, after: null });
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

test('roughCounts: failed calls by why, and stops, over some turns', () => {
  const rp = load('rough-patches').details['rp-main'];
  assert.deepEqual(roughCounts(rp.turns), { failed: 2, declined: 1, blocked: 2, stopped: 1 });
  assert.deepEqual(roughCounts(rp.turns.slice(3)), { failed: 0, declined: 0, blocked: 0, stopped: 0 });
});

test('theme: the header button cycles System, Light, Dark; a stored choice is read defensively', () => {
  assert.deepEqual(THEMES, ['system', 'light', 'dark']);
  assert.deepEqual(THEMES.map(nextTheme), ['light', 'dark', 'system']);
  assert.deepEqual(['light', 'dark', 'system', null, '', 'blue', undefined].map(readTheme), ['light', 'dark', 'system', 'system', 'system', 'system', 'system']);
});

test('onPath: a session card or pill the trail runs through, short of the pick itself, is on the path', () => {
  const fam = families(load('fork-of-fork').index)[0];
  // ff-b picked whole: the root and ff-a are on its path; ff-b is the pick, not the path; no outcome card is.
  const whole = { id: 'ff-b', at: 'whole' };
  const line = trail(fam, whole);
  assert.deepEqual(['ff-root', 'ff-a', 'ff-b'].map((id) => onPath(line, whole, id, 'whole')), [true, true, false]);
  assert.deepEqual(['ff-root', 'ff-a', 'ff-b'].map((id) => onPath(line, whole, id, 'end')), [false, false, false]);
  // ff-a's outcome card picked: ff-a's own card is on the path to it.
  const end = { id: 'ff-a', at: 'end' };
  assert.deepEqual(['ff-root', 'ff-a', 'ff-b'].map((id) => onPath(trail(fam, end), end, id, 'whole')), [true, true, false]);
  assert.equal(onPath(new Map(), null, 'ff-a', 'whole'), false);
});

// What's in context: the breakdown's rows at a pick, from the context payload.
function loadContext(id) {
  const x = createExtractor({ configDir: fileURLToPath(new URL('./fixtures/context', import.meta.url)) });
  return x.context(id);
}
const rows = (list) => list.map((r) => [r.kind, r.tokens]);

test('callList: Session start first, then every call with its place in its turn', () => {
  const list = callList(loadContext('cx-root'));
  assert.deepEqual(list.map((c) => [c.start, c.turn, c.call, c.of, c.total]), [
    [true, null, 0, 0, 3870],
    [false, 1, 1, 2, 3890], [false, 1, 2, 2, 4445],
    [false, 2, 1, 3, 4550], [false, 2, 2, 3, 4793], [false, 2, 3, 3, 4413],
    [false, 3, 1, 1, 4448], [false, 4, 1, 1, 4157], [false, 5, 1, 2, 4187], [false, 5, 2, 2, 4204],
  ]);
  assert.deepEqual(callList({ sessionId: 'x', start: null, calls: [] }), []);
});

test('inContext: setup and the conversation so far add up to the total at every pick; the count restarts', () => {
  const ctx = loadContext('cx-root');
  const list = callList(ctx);
  for (let i = 0; i < list.length; i++) {
    const at = inContext(ctx, list, i);
    assert.equal(at.setup.total + at.conv.total, list[i].total, `pick ${i}`);
    assert.equal(at.setup.parts.reduce((n, p) => n + p.tokens, 0), at.setup.total);
    assert.equal(at.conv.rows.reduce((n, p) => n + p.tokens, 0), at.conv.total);
  }
  const start = inContext(ctx, list, 0);
  assert.deepEqual(rows(start.setup.parts), ctx.start.setup.parts.map((p) => [p.kind, p.tokens]));
  assert.deepEqual([start.conv.rows, start.added], [[], []]);
  // A tool loaded mid-session is setup too, on its own row.
  const loaded = inContext(ctx, list, 4);
  assert.deepEqual(loaded.setup.parts.at(-1), { kind: 'setup', label: 'Loaded later', tokens: 210 });
  assert.deepEqual(rows(loaded.conv.rows), [['tool:Read', 500], ['text', 93], ['prompt', 50], ['reminder', 50], ['tool:ToolSearch', 20]]);
  assert.deepEqual(rows(loaded.added), [['setup', 210], ['tool:ToolSearch', 20], ['text', 13]]);
  // After a drop the count starts again from that call's whole conversation; after a compaction, too.
  assert.deepEqual(rows(inContext(ctx, list, 6).conv.rows), [['tool:Read', 200], ['text', 60], ['prompt', 40], ['tool:NotebookEdit', 40], ['reminder', 20], ['tool:ToolSearch', 8]]);
  assert.deepEqual(rows(inContext(ctx, list, 7).conv.rows), [['prompt', 40], ['summary', 37]]);
  assert.equal(inContext(ctx, list, 9).big, 1100); // the largest row of either group: the system prompt
});

test('inContext: a fork starts with its copied conversation as a row of its own', () => {
  const ctx = loadContext('cx-fork');
  const list = callList(ctx);
  assert.deepEqual(rows(inContext(ctx, list, 0).conv.rows), [['copied', 1782]]);
  assert.deepEqual(rows(inContext(ctx, list, 1).conv.rows), [['copied', 1782], ['prompt', 12]]);
  assert.equal(kindLabel('copied'), 'Copied conversation');
});

test('kindLabel names every kind, a tool\'s results by the tool, an unknown kind by its key', () => {
  assert.deepEqual(['prompt', 'text', 'reminder', 'summary', 'setup', 'other', 'tool:Read', 'something-new'].map(kindLabel),
    ['Your prompts', "Claude's text and tool calls", 'Reminders', 'Compaction summary', 'Loaded later', 'Other', 'Read results', 'something-new']);
});

test('fmtTokens: a count as shown, on the same rounding as shownTokens, so shown numbers reconcile', () => {
  assert.deepEqual([950, 3870, 4000, 4550, 9960, 12345, 1250000].map(fmtTokens), ['950', '3.9k', '4k', '4.6k', '10k', '12k', '1.3M']);
  for (const n of [1050, 4450, 4550, 9950, 14500, 1450000]) assert.equal(fmtTokens(n), fmtTokens(shownTokensOf(n)), `${n}`);
});
const shownTokensOf = (n) => (n >= 1e6 ? Math.round(n / 1e5) * 1e5 : n >= 1e4 ? Math.round(n / 1000) * 1000 : n >= 1000 ? Math.round(n / 100) * 100 : n);

test('groupTotals: Setup at its own rounding (the same rows, the same number), the conversation the shown difference', () => {
  const ctx = loadContext('cx-root');
  const list = callList(ctx);
  const at = (i) => { const a = inContext(ctx, list, i); return groupTotals(a.setup.total, a.conv.total, list[i].total); };
  assert.deepEqual([0, 1, 2, 3].map((i) => at(i).setup), ['3.9k', '3.9k', '3.9k', '3.9k']);
  assert.deepEqual(at(3), { setup: '3.9k', conv: '0.7k' }); // 4,550 shows as 4.6k: 3.9k + 0.7k
  assert.deepEqual(at(1), { setup: '3.9k', conv: '<0.1k' }); // 20 tokens: there, but under what the headline shows
  assert.deepEqual(groupTotals(33400, 38400, 71800), { setup: '33k', conv: '39k' }); // 33k + 39k = 72k
  assert.deepEqual(groupTotals(600, 290, 890), { setup: '600', conv: '290' });
});

test('layerOf: every conversation kind falls in one of four fixed layers, so a kind keeps its colour in every session', () => {
  assert.deepEqual(LAYERS, ['added', 'prompt', 'text', 'tools']); // what the session started with at the bottom
  assert.equal(layerOf('prompt'), 'prompt');
  assert.equal(layerOf('text'), 'text');
  assert.equal(layerOf('tool:Read'), 'tools');
  assert.equal(layerOf('tool:mcp__server__thing'), 'tools');
  for (const k of ['reminder', 'summary', 'setup', 'copied', 'other', 'attachment:new-kind']) assert.equal(layerOf(k), 'added', k);
});

test('contextLayers: per pick, setup at the bottom, then the fixed layers present, in LAYERS order', () => {
  const ctx = loadContext('cx-root');
  const list = callList(ctx);
  const { layers, stacks } = contextLayers(ctx, list);
  // Read, NotebookEdit, ToolSearch and Bash results are one layer; reminders and the summary another.
  assert.deepEqual(layers, ['added', 'prompt', 'text', 'tools']);
  assert.equal(stacks.length, list.length);
  stacks.forEach((st, i) => {
    assert.equal(st.length, layers.length + 1);
    assert.equal(st.at(-1), list[i].total, `the top of pick ${i} is its total`);
    for (let j = 1; j < st.length; j++) assert.ok(st[j] >= st[j - 1]);
  });
  assert.equal(stacks[0][0], 3870);
  assert.equal(stacks[4][0], 4080); // setup grew when NotebookEdit loaded
});

test('glanceBars: Session start, then each turn\'s end, against the fullest; compactions between columns', () => {
  const x = createExtractor({ configDir: fileURLToPath(new URL('./fixtures/context', import.meta.url)) });
  const g = glanceBars(x.session('cx-root'));
  assert.deepEqual(g.bars.map((b) => [b.start, b.turn, b.context, b.prev]), [
    [true, null, 3870, null], [false, 1, 4445, 3870], [false, 2, 4413, 4445], [false, 3, 4448, 4413], [false, 4, 4157, 4448], [false, 5, 4204, 4157],
  ]);
  assert.deepEqual([g.peak, g.end, g.compactions], [4448, 4204, [4]]); // the compaction after turn 3 sits before column 4
  assert.equal(glanceBars({ start: null, turns: [], compactions: [] }), null);
  // From before the records, Session start still has its column (one setup part).
  const old = glanceBars(x.session('cx-old'));
  assert.deepEqual(old.bars.map((b) => b.context), [4975, 5000]);
});

test('barWidth: a part above zero is never a blip (a 4% floor), the rest scales above it, the largest full', () => {
  assert.equal(barWidth(0, 12000), 0);
  assert.equal(barWidth(12000, 12000), 100);
  assert.equal(barWidth(122, 12000), 4.98); // Hook output against Built-in tools: 4% + 96% × 1%
  assert.equal(barWidth(6000, 12000), 52);
  assert.ok(barWidth(1, 12000) >= 4);
  assert.equal(barWidth(5, 0), 0);
});

test('fitColumns: the dragged list and panel stay in their limits and leave the view its minimum', () => {
  const room = 1240; // a 1280 window's grid
  assert.equal(COLUMNS.gaps, 24); // two 12px gutters
  // Within limits and room: as asked.
  assert.deepEqual(fitColumns(room, { rail: 280, panel: 480 }), { rail: 280, panel: 480 });
  // Each side's own limits.
  assert.deepEqual(fitColumns(room, { rail: 120, panel: 900 }, 'panel'), { rail: COLUMNS.rail.min, panel: room - COLUMNS.gaps - COLUMNS.view - COLUMNS.rail.min });
  assert.deepEqual(fitColumns(1600, { rail: 999, panel: 999 }), { rail: COLUMNS.rail.max, panel: COLUMNS.panel.max });
  // Too little room: the side being dragged gives way first, so dragging the list stops at the view's minimum.
  assert.deepEqual(fitColumns(room, { rail: 400, panel: 500 }, 'rail'), { rail: 296, panel: 500 });
  assert.deepEqual(fitColumns(room, { rail: 400, panel: 500 }, 'panel'), { rail: 400, panel: 396 });
  // A narrower window with nothing dragged: the panel gives way first, then the list.
  assert.deepEqual(fitColumns(1060, { rail: 400, panel: 640 }), { rail: 286, panel: COLUMNS.panel.min });
  // Never under the limits, even when the window is too narrow for all three.
  assert.deepEqual(fitColumns(900, { rail: 260, panel: 400 }), { rail: COLUMNS.rail.min, panel: COLUMNS.panel.min });
  // A test's own limits.
  assert.deepEqual(fitColumns(1000, { rail: 100, panel: 100 }, null, { ...COLUMNS, rail: { min: 150, max: 300 }, panel: { min: 200, max: 400 } }), { rail: 150, panel: 200 });
});

test('stripFit: the turn view\'s side strip when the list keeps its room beside it, never squeezing the list', () => {
  const { listMin, base, min } = STRIP;
  // A 1280 window's view (596): the list would get 416 beside the default strip, under 460: the header map.
  assert.deepEqual(stripFit(596, 180), { mode: 'header', width: 0, max: 0 });
  // From a view of listMin + base: the strip, at the width asked, up to what leaves the list its room.
  assert.deepEqual(stripFit(listMin + base, 180), { mode: 'strip', width: base, max: base });
  assert.deepEqual(stripFit(800, 180), { mode: 'strip', width: 180, max: 800 - listMin });
  assert.deepEqual(stripFit(800, 420), { mode: 'strip', width: 800 - listMin, max: 800 - listMin }); // a widened strip shrinks first
  assert.deepEqual(stripFit(1400, 420), { mode: 'strip', width: 420, max: STRIP.max });
  assert.deepEqual(stripFit(800, 60), { mode: 'strip', width: min, max: 800 - listMin });
});

// A pick list like callList's: Session start, then `perTurn[t]` calls for turn t + 1, totals rising by 10 a call.
function picks(perTurn) {
  const list = [{ start: true, turn: null, call: 0, of: 0, total: 100, after: null }];
  perTurn.forEach((n, t) => { for (let c = 1; c <= n; c++) list.push({ start: false, turn: t + 1, call: c, of: n, total: 100 + 10 * list.length, after: null }); });
  return list;
}
const covers = (cols, n) => { let next = 0; for (const c of cols) { assert.equal(c.from, next); assert.ok(c.to >= c.from); next = c.to + 1; } assert.equal(next, n); };

test('callColumns: a column per call up to BREAKDOWN.columns, past it a column per turn as wide as its calls', () => {
  assert.equal(BREAKDOWN.columns, 100);
  // Up to the cap: one column a call.
  const small = picks([3, 4]);
  const a = callColumns(small);
  assert.equal(a.length, small.length);
  assert.ok(a.every((c, j) => c.from === j && c.to === j && c.calls === 1 && c.value === small[j].total));
  // Past it: Session start alone, then each turn, its value the turn's end, its width its calls.
  const big = picks([40, 1, 60, 5]); // 106 calls + Session start
  const b = callColumns(big);
  covers(b, big.length);
  assert.deepEqual(b.map((c) => [c.start, c.turns, c.calls]), [[true, null, 1], [false, [1, 1], 40], [false, [2, 2], 1], [false, [3, 3], 60], [false, [4, 4], 5]]);
  assert.deepEqual(b.map((c) => c.value), [100, big[40].total, big[41].total, big[101].total, big[106].total]);
  // A compaction anywhere in a column marks it.
  big[50].after = 'compaction';
  assert.deepEqual(callColumns(big).map((c) => c.compaction), [false, false, false, true, false]);
  // A test's own cap.
  assert.equal(callColumns(small, 5).length, 3);
});

test('callColumns: past the cap in turns too, neighbouring turns share a column, valued at their highest end', () => {
  const list = picks(Array.from({ length: 250 }, (_, t) => (t === 10 ? 3 : 1)));
  const cols = callColumns(list, 100);
  covers(cols, list.length);
  assert.ok(cols.length <= 100);
  assert.deepEqual([cols[0].start, cols[0].calls], [true, 1]);
  for (const c of cols.slice(1)) assert.equal(c.value, Math.max(...list.slice(c.from, c.to + 1).filter((p, k, arr) => k === arr.length - 1 || arr[k + 1].turn !== p.turn).map((p) => p.total)));
  const third = cols[3];
  assert.equal(third.turns[1] - third.turns[0] + 1, 3); // 250 turns in 99 columns: three turns a column
});

test('columnLayout: by call, even slots; by turn, turns by calls within a min and max', () => {
  const W = 300, { start, min, max } = BREAKDOWN;
  assert.equal(start, 10);
  // By call: the calls' slots even, at most slotMax.
  const sixty = columnLayout(picks([30, 29]), W);
  assert.equal(sixty.byTurn, false);
  const w1 = sixty.slot(1)[1];
  assert.ok(sixty.cols.slice(1).every((c) => Math.abs(c.w - w1) < 1e-9));
  // By turn: one turn of 150 calls among short ones takes at most `max`; a 1-call turn at least `min`.
  const list = picks([150, 1, 80, 90, 70, 60, 85]);
  const { byTurn, cols } = columnLayout(list, W);
  assert.equal(byTurn, true);
  for (const c of cols.slice(1)) assert.ok(c.w >= min - 1e-6 && c.w <= max + 1e-6, `${c.w}`);
  assert.ok(Math.abs(cols[1].w - max) < 1e-6, 'the 150-call turn stops at max');
  assert.ok(Math.abs(cols[2].w - min) < 1e-6, 'the 1-call turn keeps min');
  // The slider snaps to the nearest pick's place: a hair either side of a place keeps that pick.
  const near = columnLayout(picks([3, 4]), W).place('centre');
  for (let i = 0; i < 8; i++) { assert.equal(near.nearest(near.at(i)), i); assert.equal(near.nearest(near.at(i) + 3), i); assert.equal(near.nearest(near.at(i) - 3), i); }
  assert.equal(near.nearest(-50), 0);
  assert.equal(near.nearest(W + 50), 7);
  const half = (near.at(2) + near.at(3)) / 2;
  assert.equal(near.nearest(half - 0.01), 2);
  assert.equal(near.nearest(half + 0.01), 3);
});

test('layerHeights: a layer above zero is never under the floor; the base never gives; the total stays true when it can', () => {
  const H = 96, floor = BREAKDOWN.layerFloor;
  assert.equal(floor, 2);
  const sum = (h) => Math.round(h.reduce((a, b) => a + b, 0) * 1e6) / 1e6;
  // No small layer: true heights.
  assert.deepEqual(layerHeights([48, 24, 24], 96, H, [0]), [48, 24, 24]);
  // Setup and copied (kept) and a big layer of Claude's text; prompts tiny: lifted to the floor, paid by the text.
  const h = layerHeights([40000, 20000, 200, 30000, 0], 96000, H, [0, 1]);
  assert.equal(h[0], 40);
  assert.equal(h[1], 20);
  assert.equal(h[2], floor);
  assert.equal(h[4], 0, 'zero stays zero');
  assert.equal(sum(h), 90.2, 'the total is the true total (40 + 20 + 0.2 + 30)');
  assert.ok(h[3] < 30);
  // Everything but the base tiny: the base keeps its size and the top rises by what the floor couldn't borrow.
  const early = layerHeights([48000, 300, 100, 0, 0], 96000, H, [0]);
  assert.deepEqual(early, [48, floor, floor, 0, 0]);
});

// The breakdown's geometry contract, for every session shape: what both views draw and the slider
// follows. Each view places its picks its own way: Every call at its bars' centres, Over time at its slots' ends.
test('columnLayout contract: content even, slots tile the span, each view\'s places in order and found again', () => {
  const W = 300, { start, slotMax } = BREAKDOWN;
  assert.equal(slotMax, 12);
  const shapes = { one: [1], two: [1, 1], seven: [1, 1, 1, 1, 1, 1, 1], uneven: [3, 4], twentyFour: Array.from({ length: 24 }, () => 1),
    twentyFive: Array.from({ length: 25 }, () => 1), sixty: [30, 29], ninetyNine: Array.from({ length: 98 }, () => 1),
    byTurn: [150, 1, 80, 90, 70, 60, 85], longLast: [40, 1, 9, 50], shortLast: [60, 39, 1], manyTurns: Array.from({ length: 250 }, (_, t) => (t === 10 ? 3 : 1)) };
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  for (const [name, per] of Object.entries(shapes)) {
    const list = picks(per), lay = columnLayout(list, W), n = list.length, [x0, x1] = lay.span;
    // The content is even in the view: flush, or a group centred in it.
    assert.ok(near(x0, W - x1) && x0 >= -1e-9, `${name}: content ${x0} | ${W - x1}`);
    // The slots tile the span; Session start a block of its set width; by call, a slot at most slotMax.
    let end = x0;
    for (let i = 0; i < n; i++) {
      const [x, w] = lay.slot(i);
      assert.ok(near(x, end) && w > 0, `${name}: slot ${i} follows`);
      if (!lay.byTurn && i) assert.ok(w <= slotMax + 1e-9, `${name}: slot ${i} at most slotMax`);
      end = x + w;
    }
    assert.ok(near(end, x1), `${name}: the slots end at the span's end`);
    assert.ok(near(lay.cols[0].w, start), `${name}: setup block ${lay.cols[0].w}`);
    // Every call: each pick at its bar's centre; the first and last under the thumb (within half the widest slot).
    const c = lay.place('centre');
    for (let i = 0; i < n; i++) {
      const [x, w] = lay.slot(i);
      assert.ok(near(c.at(i), x + w / 2), `${name}: centre ${i}`);
      assert.equal(c.nearest(c.at(i)), i, `${name}: centre finds ${i}`);
    }
    assert.ok(c.at(0) - x0 <= Math.max(start, slotMax) / 2 + 1e-9 && x1 - c.at(n - 1) <= Math.max(start, slotMax) / 2 + 1e-9, `${name}: centre ends under the thumb`);
    // Over time: each pick at its slot's end, so Session start's block is passed at Home and the last call is the
    // content's right edge at End.
    const e = lay.place('end');
    for (let i = 0; i < n; i++) {
      const [x, w] = lay.slot(i);
      assert.ok(near(e.at(i), x + w), `${name}: end ${i}`);
      assert.equal(e.nearest(e.at(i)), i, `${name}: end finds ${i}`);
    }
    assert.ok(near(e.at(0), x0 + start), `${name}: Session start's place is its block's end`);
    assert.ok(near(e.at(n - 1), x1), `${name}: the last call is the content's right edge`);
  }
  // Short sessions are a centred group; from 25 calls the content is flush.
  assert.ok(columnLayout(picks([1, 1]), W).span[0] > 100);
  assert.ok(columnLayout(picks(Array.from({ length: 24 }, () => 1)), W).span[0] > 0);
  assert.ok(near(columnLayout(picks(Array.from({ length: 25 }, () => 1)), W).span[0], 0));
});

