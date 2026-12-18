// The view's model, derived from the data contract (docs/data-contract.md): families, lanes and the
// segments a column splits into. No DOM here, so it runs under node --test as well as in the page.

const byStart = (a, b) => (a.start ?? '').localeCompare(b.start ?? '') || a.id.localeCompare(b.id);

// Children of each session on disk, from parent.id. A missing parent has no entry.
function childrenOf(sessions) {
  const ids = new Set(sessions.map((s) => s.id));
  const kids = new Map();
  for (const s of sessions) {
    if (!s.parent || s.parent.missing || !ids.has(s.parent.id)) continue;
    if (!kids.has(s.parent.id)) kids.set(s.parent.id, []);
    kids.get(s.parent.id).push(s);
  }
  for (const list of kids.values()) list.sort(byStart);
  return kids;
}

const isRoot = (s, ids) => !s.parent || s.parent.missing || !ids.has(s.parent.id);

// A family: a root and every session descended from it, forks and continuations alike.
export function families(index) {
  const ids = new Set(index.sessions.map((s) => s.id));
  const kids = childrenOf(index.sessions);
  const out = [];
  for (const root of index.sessions.filter((s) => isRoot(s, ids))) {
    const members = [];
    const walk = (s) => { members.push(s); (kids.get(s.id) ?? []).forEach(walk); };
    walk(root);
    const lastActive = members.reduce((m, s) => (s.end && (!m || s.end > m) ? s.end : m), null);
    out.push({ root, members, kids, lastActive, projectKey: root.projectKey });
  }
  return out.sort((a, b) => (b.lastActive ?? '').localeCompare(a.lastActive ?? '') || a.root.id.localeCompare(b.root.id));
}

const forksOf = (family, id) => (family.kids.get(id) ?? []).filter((c) => c.parent.kind !== 'continuation');
const continuationOf = (family, id) => (family.kids.get(id) ?? []).find((c) => c.parent.kind === 'continuation') ?? null;

// Forks of a session, later splits first, so they take the nearer lanes.
export function forksLaterFirst(family, id) {
  return forksOf(family, id).sort((a, b) => (b.parent.afterTurn ?? 0) - (a.parent.afterTurn ?? 0) || byStart(a, b));
}

export { continuationOf };

// Session id -> lane (column index). A continuation stays in its source's lane.
export function lanes(family) {
  const out = new Map();
  let next = 0;
  const visit = (s, lane) => {
    out.set(s.id, lane);
    const cont = continuationOf(family, s.id);
    if (cont) visit(cont, lane); // its forks split further down, so they get the nearer lanes
    for (const c of forksLaterFirst(family, s.id)) visit(c, next++);
  };
  visit(family.root, next++);
  return out;
}

// A session's own turns, split into segments at its forks' split points, with stats per segment.
// A root's first turn has no card of its own (D94): its first segment starts at turn 1.
// splits: for each fork, the index of the segment it leaves after (-1: from the top of the column).
export function segments(session, detail, family) {
  const turns = detail.turns;
  const forks = forksLaterFirst(family, session.id);
  if (!turns.length) return { segments: [], splits: forks.map((c) => ({ id: c.id, after: -1 })) };

  const first = turns[0].turn;
  const last = turns[turns.length - 1].turn;
  const cuts = [...new Set(forks.map((c) => c.parent.afterTurn))].filter((t) => t >= first && t < last).sort((a, b) => a - b);
  const bounds = [first - 1, ...cuts, last];
  // By where the segment sits among the forks' cuts.
  const kind = (from, to) => {
    const before = cuts.some((c) => c < from);
    const after = cuts.some((c) => c >= to);
    if (!before && !after) return session.parent?.kind === 'fork' ? 'on fork' : '';
    return before && after ? 'between forks' : before ? 'after fork' : 'before fork';
  };

  const segs = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const from = bounds[i] + 1;
    const to = bounds[i + 1];
    const own = turns.filter((t) => t.turn >= from && t.turn <= to);
    // A rewind sits where the kept turns resume (afterTurn + 1); a compaction at the turn it followed.
    const at = (t) => Math.min(Math.max(t, first), last);
    const inSeg = (t) => at(t) >= from && at(t) <= to;
    segs.push({
      from, to, kind: kind(from, to),
      turns: own.length,
      commits: own.reduce((n, t) => n + t.commits, 0),
      pushes: own.reduce((n, t) => n + t.pushes, 0),
      files: new Set(own.flatMap((t) => t.files)).size,
      outputTokens: own.reduce((n, t) => n + t.outputTokens, 0),
      ...roughCounts(own), // rough patches (D94, D95)
      rewinds: detail.rewinds.filter((r) => inSeg(r.afterTurn + 1)).length,
      compactions: detail.compactions.filter((c) => inSeg(c.afterTurn)).length,
      start: own[0]?.ts ?? null,
      end: own[own.length - 1]?.ts ?? null,
    });
  }

  const splits = forks.map((c) => {
    const at = c.parent.afterTurn;
    if (at === null || at < first) return { id: c.id, after: -1 };
    const i = segs.findIndex((g) => at >= g.from && at <= g.to);
    return { id: c.id, after: i === -1 ? segs.length - 1 : i };
  });
  return { segments: segs, splits };
}

// A session's full path, the conversation its zoom shows: session id -> the last turn of that
// session on the path. The session itself counts in full (Infinity); each ancestor up to the turn its
// child split after. Selected first, root last.
export function lineage(family, id) {
  const byId = new Map(family.members.map((s) => [s.id, s]));
  const out = new Map([[id, Infinity]]);
  for (let s = byId.get(id); s?.parent && !s.parent.missing && byId.has(s.parent.id); s = byId.get(s.parent.id)) {
    out.set(s.parent.id, s.parent.afterTurn ?? 0);
  }
  return out;
}

// Whether a card is on a lineage: a segment card by the turn it starts at, an outcome card ('end')
// only for the session the lineage belongs to.
export function inLineage(line, id, from) {
  const upTo = line.get(id);
  if (upTo === undefined) return false;
  return from === 'end' ? upTo === Infinity : from <= upTo;
}

// The trail of a selection (D40): the connectors that light up. sel: { id, at }, at a card's first
// turn, 'end' for its outcome card, or 'whole' for the whole session. Like lineage(), except a card
// lights its own column only up to itself, and an ancestor's reaches half a turn past the split, to its
// split dot (layout() carries that stretch as the last turn + 0.5). Read it with inLineage().
export function trail(family, sel) {
  const line = new Map([...lineage(family, sel.id)].map(([id, upTo]) => [id, id === sel.id ? upTo : upTo + 0.5]));
  if (sel.at !== 'end' && sel.at !== 'whole') line.set(sel.id, sel.at);
  return line;
}

// Whether a card is outlined: the selected card itself, or every card of a whole-session selection.
export function isSelected(sel, id, from) {
  if (!sel || sel.id !== id) return false;
  return sel.at === 'whole' || String(sel.at) === String(from);
}

// A card's turn list for the panel (D37, D39): its turns in order. Each rewind's discarded prompts come
// first, struck, numbered by the slot each held (afterTurn + 1 + i); the last carries the discarded
// turns' commits and file edits; then the kept turn with the same number (kept: true). Compactions sit
// after the turn they followed. A rewind or compaction outside the session's turns goes to its nearest
// end, as on the canvas. Rows: { kind: 'turn' | 'rewound' | 'compaction', ... }.
export function turnList(detail, from, to) {
  const { turns, rewinds, compactions } = detail;
  if (!turns.length) return [];
  const first = turns[0].turn;
  const last = turns[turns.length - 1].turn;
  const clamp = (t) => Math.min(Math.max(t, first), last);
  const inRange = (t) => clamp(t) >= from && clamp(t) <= to;
  const gone = (r) => r.discarded.map((d, j) => ({
    kind: 'rewound', turn: r.afterTurn + 1 + j, ts: d.ts, prompt: d.prompt,
    ...(j === r.discarded.length - 1 ? { commits: r.commits, files: r.files } : {}),
  }));
  const cps = (where) => compactions.filter((c) => inRange(c.afterTurn) && where(c.afterTurn)).map((c) => ({ kind: 'compaction', ...c }));
  const rows = [...cps((t) => t < first)];
  rewinds.filter((r) => r.afterTurn + 1 < first && inRange(r.afterTurn + 1)).forEach((r) => rows.push(...gone(r)));
  for (const t of turns.filter((x) => x.turn >= from && x.turn <= to)) {
    const redone = rewinds.filter((r) => r.afterTurn + 1 === t.turn);
    redone.forEach((r) => rows.push(...gone(r)));
    rows.push({ kind: 'turn', ...t, kept: redone.length > 0 });
    rows.push(...cps((a) => a === t.turn));
  }
  rewinds.filter((r) => r.afterTurn + 1 > last && inRange(r.afterTurn + 1)).forEach((r) => rows.push(...gone(r)));
  rows.push(...cps((t) => t > last));
  return rows;
}

// Rough patches counted over some turns (D94, D95): failed calls by why (failed: errors only), and stops.
export function roughCounts(turns) {
  const why = (w) => turns.reduce((n, t) => n + t.failed.filter((f) => f.why === w).length, 0);
  return { failed: why('error'), declined: why('declined'), blocked: why('blocked'), stopped: turns.reduce((n, t) => n + t.stopped, 0) };
}

// A range's rough patches (D94), in turn order: each rewind (with the prompt that replaced it), then the
// turn's failed calls grouped by why (error, declined, blocked), then the times you stopped Claude.
// rows: turnList's.
export function roughPatches(rows) {
  const out = [];
  rows.forEach((r, i) => {
    if (r.kind === 'rewound') {
      if (r.commits === undefined) return; // one entry per rewind: its last discarded prompt carries the counts
      const kept = rows.slice(i + 1).find((x) => x.kind === 'turn');
      out.push({ turn: r.turn, kind: 'rewound', prompt: r.prompt, commits: r.commits, files: r.files, wentWith: kept?.prompt ?? null });
    }
    if (r.kind !== 'turn') return;
    for (const why of ['declined', 'blocked', 'error']) {
      const calls = r.failed.filter((f) => f.why === why).map((f) => ({ tool: f.tool, command: f.command }));
      if (calls.length) out.push({ turn: r.turn, kind: why, calls });
    }
    if (r.stopped) out.push({ turn: r.turn, kind: 'stopped', count: r.stopped });
  });
  return out;
}

// A turn's tool calls by tool, most used first (then by name), with how many came back failed, declined
// or blocked (D95).
export function toolRows(turn) {
  const count = (tool, why) => turn.failed.filter((f) => f.tool === tool && f.why === why).length;
  return Object.entries(turn.tools)
    .map(([tool, n]) => ({ tool, n, error: count(tool, 'error'), declined: count(tool, 'declined'), blocked: count(tool, 'blocked') }))
    .sort((a, b) => b.n - a.n || (a.tool < b.tool ? -1 : 1));
}

// Since the split (D94): the parent's own turns after the fork left it, and the fork's, with how each ended.
export function sinceSplit(fork, parent, parentDetail) {
  const after = parentDetail.turns.filter((t) => t.turn > fork.parent.afterTurn);
  return {
    parent: {
      turns: after.length,
      commits: after.reduce((n, t) => n + t.commits, 0),
      pushes: after.reduce((n, t) => n + t.pushes, 0),
      question: parent.last.endsOnQuestion,
      reply: parent.last.reply,
    },
    fork: {
      turns: fork.turnCount,
      commits: fork.totals.commits,
      pushes: fork.totals.pushes,
      files: fork.totals.files,
      question: fork.last.endsOnQuestion,
      reply: fork.last.reply,
    },
  };
}

// Where one turn's context starts, and the compactions around it. A compaction "follows" a turn (afterTurn)
// in the transcript; it came after the turn's last call when that call was at least its before size, else
// it cut into the turn (an automatic one, mid-turn). One after the turn before starts this turn at its
// after size. from: 'compaction', 'prev' (where the turn before ended), or 'first' (this turn's first call).
export function contextAround(detail, t) {
  const i = detail.turns.indexOf(t);
  const prev = detail.turns[i - 1];
  const following = (turn) => (turn ? detail.compactions.filter((c) => c.afterTurn === turn.turn).at(-1) ?? null : null);
  const inside = (turn, c) => c !== null && turn.context != null && c.preTokens != null && turn.context < c.preTokens;
  const p = following(prev);
  const before = p && !inside(prev, p) ? p : null;
  const own = following(t);
  return {
    start: before ? before.postTokens ?? t.contextByCall[0] : prev ? prev.context ?? t.contextByCall[0] : t.contextByCall[0],
    from: before ? 'compaction' : prev ? 'prev' : 'first',
    before,
    during: own && inside(t, own) ? own : null,
    after: own && !inside(t, own) ? own : null,
  };
}

// The Context section's strip (D61, D64). A long session gets a bar per turn (how full the context was at
// its last call); a short one (SHORT_SESSION turns or fewer) a bar per call, one sequence (the hover readout
// names each bar's turn). Each bar carries the size before it (prev: the last known), for the readout. The fullest is marked; compactions are positions between bars (after the n-th); start
// and end are the first and last known sizes. null when no turn recorded any.
export const SHORT_SESSION = 5;
export function contextStrip(turns, compactions) {
  if (!turns.some((t) => t.context)) return null;
  const perCall = turns.length <= SHORT_SESSION && turns.some((t) => t.contextByCall?.length);
  const bars = [];
  for (const t of turns) {
    if (!perCall) { bars.push({ turn: t.turn, call: null, calls: null, context: t.context, prev: null, peak: false }); continue; }
    const cs = t.contextByCall ?? [];
    cs.forEach((c, i) => bars.push({ turn: t.turn, call: i + 1, calls: cs.length, context: c, prev: null, peak: false }));
  }
  // Per turn, the session starts at its first call (the system prompt, tools, CLAUDE.md files and the first
  // prompt), and turn 1's bar grows from there; per call, the first bar is that call.
  const first = turns.find((t) => t.contextByCall?.length)?.contextByCall[0] ?? null;
  let last = perCall ? null : first;
  for (const b of bars) { b.prev = last; if (b.context) last = b.context; }
  const known = bars.filter((b) => b.context);
  const peak = Math.max(...known.map((b) => b.context));
  known.find((b) => b.context === peak).peak = true;
  const at = compactions.map((c) => bars.filter((b) => b.turn <= c.afterTurn).length).filter((n) => n > 0 && n < bars.length);
  return { perCall, bars, compactions: at, peak, start: perCall ? known[0].context : first ?? known[0].context, end: known.at(-1).context };
}

// A token count as the view shows it: tenths of a million from 1M, whole thousands from 1,000, else as is
// (kTokens in app.js formats these). shownChange is the change between two counts as shown, so the shown
// before plus the change is always the shown after (D72); rounding the raw difference could be off by one.
export const shownTokens = (n) => (n >= 1e6 ? Math.round(n / 1e5) * 1e5 : n >= 1000 ? Math.round(n / 1000) * 1000 : n);
export const shownChange = (before, after) => shownTokens(after) - shownTokens(before);

// A list longer than cap keeps its first cap - 1 entries and its last (how it ended), and folds the ones
// between: { from, to } of the folded indices (to excluded), or null when it fits.
export const foldMiddle = (count, cap) => (count > cap ? { from: cap - 1, to: count - 1 } : null);

// A changed file outside the session's folder: the contract gives those as absolute paths (POSIX, a
// Windows drive or UNC), and files inside as relative ones.
export const isOutside = (f) => /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(f);

// Files changed in some turns, each with how many of those turns changed it and whether one of them
// created it; most first, then in the order they first appear.
export function fileCounts(turns) {
  const n = new Map();
  const made = new Set(turns.flatMap((t) => t.created ?? []));
  for (const t of turns) for (const f of t.files) n.set(f, (n.get(f) ?? 0) + 1);
  return [...n].map(([f, c]) => [f, c, made.has(f)]).sort((a, b) => b[1] - a[1]);
}

// A turn's prompt in a session's detail, its own turns or the ones it inherited; null if it has none.
const promptAt = (d, turn) => [...d.inherited, ...d.turns].find((t) => t.turn === turn)?.prompt ?? null;

// How a fork split from its parent, for its first card's panel: the last shared turn's prompt, the
// parent's next prompt, the fork's first, the redo guess, and the other forks at the same split.
export function splitInfo(family, detailOf, fork) {
  const at = fork.parent.afterTurn;
  const pd = detailOf(fork.parent.id);
  return {
    afterTurn: at,
    shared: at ? promptAt(pd, at) : null,
    parentNext: promptAt(pd, at + 1),
    tried: detailOf(fork.id).turns[0]?.prompt ?? null,
    redo: fork.parent.redo,
    siblings: forksOf(family, fork.parent.id).filter((c) => c.id !== fork.id && c.parent.afterTurn === at).map((c) => c.id),
  };
}

// The whole session as a story (D39), in order: the turns it shares with its parent, how it started,
// each rewind (tried, then went with), compactions, forks left, pushes, and how it ended (or where it
// continued). Events: { kind, ... }; turn or afterTurn place each one.
export function story(family, detailOf, s) {
  const d = detailOf(s.id);
  const ev = [];
  const add = (key, e) => ev.push([key, e]);
  const p = s.parent;
  const linked = p && !p.missing && family.members.some((m) => m.id === p.id);
  const how = !p ? 'root' : p.kind === 'continuation' ? 'continuation' : p.redo ? 'redo' : 'fork';
  if (linked && p.afterTurn > 0) add(-1, { kind: 'shared', afterTurn: p.afterTurn, parentId: p.id, how });
  else if (p?.missing && d.inherited.length) add(-1, { kind: 'shared', afterTurn: d.inherited.length, parentId: null, how });
  const first = d.turns[0];
  if (first) add(first.turn - 0.5, { kind: 'start', turn: first.turn, prompt: first.prompt, how });
  for (const r of d.rewinds) {
    add(r.afterTurn + 0.6, {
      kind: 'rewind', turn: r.afterTurn + 1, tried: r.discarded[0]?.prompt ?? '', more: Math.max(0, r.discarded.length - 1),
      wentWith: d.turns.find((t) => t.turn === r.afterTurn + 1)?.prompt ?? null, commits: r.commits, files: r.files,
    });
  }
  for (const c of d.compactions) add(c.afterTurn + 0.4, { kind: 'compaction', ...c });
  const byTurn = new Map();
  for (const c of forksOf(family, s.id)) {
    const k = c.parent.afterTurn ?? 0;
    if (!byTurn.has(k)) byTurn.set(k, []);
    byTurn.get(k).push(c.id);
  }
  for (const [k, ids] of byTurn) add(k + 0.7, { kind: 'forks', afterTurn: k, ids });
  for (const t of d.turns) if (t.pushes) add(t.turn + 0.1, { kind: 'push', turn: t.turn, prompt: t.prompt, commits: t.commits, pushes: t.pushes });
  const cont = continuationOf(family, s.id);
  if (cont) add(1e9, { kind: 'continued', afterTurn: cont.parent.afterTurn, id: cont.id });
  else add(1e9, { kind: 'end', question: s.last.endsOnQuestion, reply: d.lastReply ?? s.last.reply ?? null, tail: s.last.assistantTail });
  return ev.sort((a, b) => a[0] - b[0]).map(([, e]) => e);
}

// Timeline geometry, in px.
export const LW = 250; // lane width
export const GX = 56; // gap between lanes
export const P = 20; // padding
export const G = 34; // gap between cards in a column
export const EH = 160; // room reserved for an outcome card, which sizes to its content
// A fork's connector turns down through a FORK_R corner into its pill (PILL_H tall), which floats between
// the split and the fork's first card with a short line into it and out of it (D66). A row where a fork
// starts leaves FORK_GAP above it for that: the split, the corner, a line, the pill, a line. Even numbers
// throughout, so nothing lands on a half pixel (user).
export const SPLIT_AT = 16; // how far below the card above it a split sits
export const FORK_R = 24;
export const PILL_H = 22;
const PILL_IN = 2; // the line into a fork's pill, below its corner
const PILL_OUT = 12; // the line out of a fork's pill, into its first card
export const FORK_GAP = SPLIT_AT + FORK_R + PILL_IN + PILL_H + PILL_OUT;

// Where everything on a family's timeline goes. detailOf: session id -> its detail. cardHeight(s, g,
// titled): the estimated height of a segment card, from what it shows (titled: it carries the
// session's title). Returns the canvas size W x H, items (type 'seg' with its segment g, 'end' for an
// outcome card, 'cont' for a continuation pill, 'start' for the start pill, 'pill' for a fork's pill
// above its first card; each names the session it selects), connectors as SVG paths that carry
// the card they lead into (id, from: first turn, or 'end'), and the coral split dots. The title goes
// on a session's first turns card, or on its outcome card when it has none.
export function layout(family, detailOf, cardHeight) {
  const lane = lanes(family);
  const nLanes = Math.max(...lane.values()) + 1;
  const lx = (s) => P + lane.get(s.id) * (LW + GX);
  const byId = new Map(family.members.map((s) => [s.id, s]));
  const items = [];
  const links = [];
  const dots = [];
  const ln = (d, id, from) => links.push({ d, id, from });

  // Pass 1, rows: each column is a run of items on consecutive rows. A fork starts on the row after
  // the card it split below (the same row as the parent's next item), so a row holds the items at the
  // same depth across columns. A row is as tall as its tallest item.
  const cols = []; // { s, x, cx, items: [{ item, row }], splits, segs, cont }
  const rowH = []; // each row's height, for spacing
  const segH = []; // the tallest turns card in each row, which every turns card in it stretches to
  const need = (row, h, seg = false) => {
    rowH[row] = Math.max(rowH[row] ?? 0, h);
    if (seg) segH[row] = Math.max(segH[row] ?? 0, h);
  };
  const forkRows = new Set(); // rows where a fork starts: they leave FORK_GAP above them for its pill
  const assign = (s, row0, pilled) => {
    const { segments: segs, splits } = segments(s, detailOf(s.id), family);
    const x = lx(s);
    const col = { s, x, cx: x + LW / 2, row0, cells: [], splits, segs, cont: continuationOf(family, s.id) };
    cols.push(col);
    if (pilled) { items.push(col.pill = { type: 'pill', s, x: col.cx }); forkRows.add(row0); }
    let row = row0;
    segs.forEach((g, i) => {
      // The title goes on the first card, or on the outcome card when there is none.
      const h = Math.max(cardHeight(s, g, i === 0), 34 + Math.min(g.turns, 40) * 7);
      const it = { type: 'seg', s, g, first: i === 0, titled: i === 0, x, row };
      items.push(it);
      col.cells.push(it);
      need(row++, h, true);
    });
    if (col.cont) {
      // Not a branch: the conversation goes on in a new file, in the same column.
      const it = { type: 'cont', s: col.cont, x: col.cx - 100, h: 26, row };
      items.push(it);
      col.cells.push(it);
      need(row++, 26);
      assign(col.cont, row, false);
    } else {
      const it = { type: 'end', s, empty: !segs.length, titled: !segs.length, x, row };
      items.push(it);
      col.cells.push(it);
      need(row, EH);
    }
    for (const sp of splits) {
      const c = byId.get(sp.id);
      assign(c, sp.after < 0 || !segs.length ? row0 : row0 + sp.after + 1, c.parent.kind === 'fork');
    }
  };
  assign(family.root, 0, false);

  // Pass 2, place: rows stack from below the start pill, G apart, or FORK_GAP above a row where a fork
  // starts. Every item in a row shares its top; turns cards stretch to the tallest turns card in the row,
  // so the connectors below them start level too. A split sits SPLIT_AT into the gap above its fork's row.
  const gapAbove = (r) => (forkRows.has(r) ? FORK_GAP : G);
  const rowY = [];
  let yy = P + 26;
  for (let r = 0; r < rowH.length; r++) { yy += gapAbove(r); rowY[r] = yy; yy += rowH[r] ?? 0; }
  const splitY = (r) => rowY[r] - gapAbove(r) + SPLIT_AT;
  for (const it of items) {
    if (it.type === 'pill' || it.type === 'start') continue;
    it.y = rowY[it.row];
    if (it.type === 'seg') it.h = segH[it.row];
  }
  const bottomOf = (it) => it.y + (it.type === 'seg' ? it.h : it.type === 'cont' ? 26 : EH);

  // Fork pills first: a parent's connectors end at its forks' pills, whichever column comes first.
  for (const col of cols) if (col.pill) col.pill.y = splitY(col.row0) + FORK_R + PILL_IN;
  for (const col of cols) {
    const { s, cx, cells, splits, segs, cont } = col;
    // The connector below each item, into the next. Where a fork splits off below a card, the stretch
    // down to its dot belongs to the trail through that split (half a turn past the card's last turn),
    // so it lights with the fork's trail but not when the card above is selected.
    const splitAfter = new Set(splits.map((sp) => sp.after));
    for (let i = 0; i < cells.length - 1; i++) {
      const a = cells[i];
      const b = cells[i + 1];
      const [id, from] = b.type === 'seg' ? [s.id, b.g.from] : b.type === 'cont' ? [cont.id, 0] : [s.id, 'end'];
      if (a.type !== 'seg' || !splitAfter.has(i)) { ln(`M${cx} ${bottomOf(a)}V${b.y}`, id, from); continue; }
      const sy = splitY(b.row);
      ln(`M${cx} ${bottomOf(a)}V${sy}`, s.id, segs[i].to + 0.5);
      ln(`M${cx} ${sy}V${b.y}`, id, from);
    }
    // A continuation's first card hangs from its pill.
    if (cont) {
      const pill = cells[cells.length - 1];
      const next = cols.find((c) => c.s.id === cont.id).cells[0];
      if (next) ln(`M${cx} ${pill.y + 26}V${next.y}`, cont.id, 0);
    }
    // Forks leave from a coral dot in the gap after the card where they split: across, down through a
    // rounded corner into the fork's pill, and on out of it into the fork's first card on the next row.
    for (const sp of splits) {
      const c = byId.get(sp.id);
      const fc = cols.find((k) => k.s.id === c.id);
      const top = rowY[fc.row0];
      const sy = splitY(fc.row0);
      const tx = lx(c) + LW / 2;
      if (fc.pill) {
        ln(`M${cx} ${sy}H${tx - FORK_R}Q${tx} ${sy} ${tx} ${sy + FORK_R}V${fc.pill.y}`, c.id, 0);
        ln(`M${tx} ${fc.pill.y + PILL_H}V${top}`, c.id, 0);
      } else ln(`M${cx} ${sy}H${tx - FORK_R}Q${tx} ${sy} ${tx} ${sy + FORK_R}V${top}`, c.id, 0);
      dots.push({ cx, cy: sy });
    }
  }

  const rx = lx(family.root) + LW / 2;
  items.push({ type: 'start', s: family.root, x: rx - 60, y: P, h: 26 });
  ln(`M${rx} ${P + 26}V${rowY[0]}`, family.root.id, 0);
  const maxY = Math.max(...items.filter((it) => it.y !== undefined && it.type !== 'pill').map(bottomOf));
  return { W: P * 2 + nLanes * (LW + GX) - GX, H: maxY + P, items, links, dots };
}

// The zoomed view's minimap: the family on a lane-by-turn grid. Lanes come from lanes(), the same
// columns as the canvas, so the two always agree. Each session has its own turns (start to end,
// conversation turn numbers) and, for a fork or continuation, the turn it split after. On the map's
// axis turn t occupies t - 0.5 to t + 0.5, so a split after turn k sits at k + 0.5: a session is
// drawn from `from` (its split, or the top of its first turn) to `to` (past its last turn), at least
// half a turn long. `keys` are every from and to, the points turnScale() keeps apart. Rewinds and
// compactions sit where the canvas puts them: the turn the kept turns resume at, and the turn a
// compaction followed.
export function minimap(family, detailOf) {
  const lane = lanes(family);
  const inFamily = new Set(family.members.map((s) => s.id));
  let maxTurn = 1;
  const sessions = family.members.map((s) => {
    const d = detailOf(s.id);
    const linked = s.parent && !s.parent.missing && inFamily.has(s.parent.id);
    const split = linked ? s.parent.afterTurn ?? 0 : null;
    const start = d.turns[0]?.turn ?? (split ?? 0) + 1;
    const end = d.turns[d.turns.length - 1]?.turn ?? split ?? start;
    maxTurn = Math.max(maxTurn, end);
    const from = split != null ? split + 0.5 : start - 0.5;
    return {
      id: s.id,
      lane: lane.get(s.id),
      kind: linked ? s.parent.kind : 'root',
      parentId: linked ? s.parent.id : null,
      split, start, end, from, to: Math.max(end + 0.5, from + 0.5),
      rewinds: d.rewinds.map((r) => r.afterTurn + 1),
      compactions: d.compactions.map((c) => c.afterTurn),
    };
  });
  const keys = [...new Set(sessions.flatMap((m) => [m.from, m.to]))].sort((a, b) => a - b);
  return { lanes: Math.max(...lane.values()) + 1, maxTurn, sessions, keys };
}

// Maps the minimap's turn axis to px within `room`. Turns get `perTurn` px each when that fits, but
// consecutive keys (where sessions start and end) stay at least `minGap` apart, so one turn before a
// fork is still readable in a family of hundreds; long stretches compress to make room. When even the
// minimum gaps don't fit, the gaps share the room evenly. Returns t -> px, linear between keys.
export function turnScale(keys, room, { perTurn = 28, minGap = 24 } = {}) {
  const k = [...new Set(keys)].sort((a, b) => a - b);
  const d = k.slice(1).map((v, i) => v - k[i]);
  const total = (u, m) => d.reduce((sum, x) => sum + Math.max(m, x * u), 0);
  let u = perTurn;
  let m = minGap;
  if (d.length * m >= room) {
    m = room / Math.max(1, d.length);
    u = 0;
  } else if (total(u, m) > room) {
    // The largest px-per-turn that fits, by bisection: total() grows with u, and never fits past
    // room / (all the turns), which also bounds an unlimited perTurn.
    let lo = 0;
    let hi = Math.min(u, room / d.reduce((a, b) => a + b, 0));
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (total(mid, m) > room) hi = mid; else lo = mid; }
    u = lo;
  }
  const pos = [0];
  d.forEach((x, i) => pos.push(pos[i] + Math.max(m, x * u)));
  return (t) => {
    if (k.length < 2) return 0;
    let i = k.findIndex((v) => v >= t);
    if (i === -1) return pos[pos.length - 1] + (t - k[k.length - 1]) * u;
    if (i === 0) return pos[0] - (k[0] - t) * u;
    return pos[i - 1] + ((t - k[i - 1]) / (k[i] - k[i - 1])) * (pos[i] - pos[i - 1]);
  };
}

// The side minimap's scale, shared by its drawing and its click and drag: it fills the strip's height,
// leaving STRIP_PAD at each end for the start and end pills. y on the strip = STRIP_PAD + at(u).
export const STRIP_PAD = 22;
export const stripScale = (keys, height) => turnScale(keys, height - STRIP_PAD * 2, { perTurn: Infinity, minGap: 24 });

// The inverse of a turnScale: the turn (fractional) drawn at y, clamped to the first and last key. at()
// never decreases, so bisection finds it.
export function turnAtY(at, keys, y) {
  let lo = Math.min(...keys);
  let hi = Math.max(...keys);
  if (y <= at(lo)) return lo;
  if (y >= at(hi)) return hi;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (at(mid) < y) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

// Where to scroll the turn list for a fractional turn u: between the tops of the rows around it, so a
// drag on the minimap scrolls smoothly instead of row by row. rows: turn -> row top. Turns with no row
// (folded or another session's) take the nearest listed ones. null when there are no rows.
export function scrollForTurn(rows, u) {
  const ts = [...rows.keys()].sort((a, b) => a - b);
  if (!ts.length) return null;
  if (u <= ts[0]) return rows.get(ts[0]);
  const i = ts.findIndex((t) => t > u);
  if (i === -1) return rows.get(ts[ts.length - 1]);
  const [a, b] = [ts[i - 1], ts[i]];
  return rows.get(a) + ((u - a) / (b - a)) * (rows.get(b) - rows.get(a));
}

// The question a reply ends on, split from the rest so the turn view can show both its start and the
// question (D57): the final paragraph, or the last sentence when there's no paragraph break or the
// paragraph is long. A whole reply: body + question is the reply. A reply hindsight cut: the same taken
// from the stored tail (the message's last characters); with no boundary in it, from its first whole word.
// null when there is nothing to show.
const LONG_PARAGRAPH = 400;
function lastPart(text) {
  const cut = text.lastIndexOf('\n\n');
  let part = cut === -1 ? text : text.slice(cut + 2);
  let bounded = cut !== -1;
  if (cut === -1 || part.length > LONG_PARAGRAPH) {
    const ends = [...part.slice(0, -1).matchAll(/[.!?]\s+/g)];
    if (ends.length) { part = part.slice(ends.at(-1).index + ends.at(-1)[0].length); bounded = true; }
  }
  return { part, bounded };
}
export function closingQuestion(reply, truncated, tail) {
  if (truncated) {
    if (!tail) return null;
    const { part, bounded } = lastPart(tail);
    return { body: reply, question: bounded ? part : `…${part.replace(/^\S*\s+/, '')}`, whole: false };
  }
  if (!reply) return null;
  const { part } = lastPart(reply);
  return { body: reply.slice(0, reply.length - part.length), question: part, whole: true };
}

// A quiet family: one session on its own with at most one turn. Hidden by default, since the view's
// value is in forks, rewinds and longer sessions; a one-turn fork stays, as part of its family.
export const isQuiet = (family) => family.members.length === 1 && family.root.turnCount <= 1;

// The rail's filters, each read from one index field. Active filters narrow together.
export const RAIL_FILTERS = [
  { key: 'fork', label: '⑂ Forks', test: (s) => s.parent?.kind === 'fork' },
  { key: 'redo', label: '↻ Redo forks', test: (s) => Boolean(s.parent?.redo) },
  { key: 'rewind', label: '↺ Rewinds', test: (s) => s.totals.rewinds > 0 },
  { key: 'compaction', label: '▤ Compacted', test: (s) => s.totals.compactions > 0 },
  { key: 'question', label: 'Left on a question', test: (s) => s.last.endsOnQuestion },
];

// Sessions that match the search (in their label, first prompt or project name, any case) and every active filter,
// and the families that hold at least one. projectName: project key -> the name the rail shows.
// shown: the rows drawn undimmed. Under a fork filter a root can never match, so a matching fork's parent
// is shown too, as part of the fork; hits (and the counts) stay the matches alone.
export function railFilter(fams, projectName, q, on) {
  const text = q.trim().toLowerCase();
  // With quotes, search's terms, each in the name or the project (D92); without, the text as typed.
  const res = text.includes('"') ? queryTerms(text).map(termRegex) : null;
  const has = res ? (s) => res.every((re) => s.search(re) >= 0) : (s) => s.includes(text);
  const tests = RAIL_FILTERS.filter((f) => on.has(f.key)).map((f) => f.test);
  const hits = new Set();
  for (const f of fams) {
    const project = projectName(f.projectKey).toLowerCase();
    const inProject = Boolean(text) && has(project);
    for (const s of f.members) {
      const said = `${label(s)}\n${s.name.firstPrompt ?? ''}`.toLowerCase();
      if (text && !inProject && !has(res ? `${project}\n${said}` : said)) continue;
      if (tests.every((t) => t(s))) hits.add(s.id);
    }
  }
  const shown = new Set(hits);
  if (on.has('fork') || on.has('redo')) {
    for (const f of fams) for (const s of f.members) if (hits.has(s.id) && s.parent) shown.add(s.parent.id);
  }
  return { hits, shown, fams: fams.filter((f) => f.members.some((s) => hits.has(s.id))) };
}

// The timeline's Scale: 50% to 150%. Rescaling keeps the content point under `at` (a point in the
// viewport) in place, by returning the scroll position that puts it back there.
export const SCALE_MIN = 0.5;
export const SCALE_MAX = 1.5;

export function rescale(scale, next, scroll, at) {
  const s = Math.min(SCALE_MAX, Math.max(SCALE_MIN, next));
  const x = (scroll.left + at.x) / scale;
  const y = (scroll.top + at.y) / scale;
  return { scale: s, left: Math.max(0, x * s - at.x), top: Math.max(0, y * s - at.y) };
}

// A mouse drag on the timeline, along one axis: the scroll position it asks for, kept inside 0..max,
// and how far past an edge the content gives way (positive moves it right or down). The give starts at
// half the pointer's speed and never reaches OVERPAN px, so even a family that fits the view moves a
// little under the pointer, then settles back when let go.
export const OVERPAN = 64;

export function dragPan(start, delta, max) {
  const want = start - delta;
  const scroll = Math.min(max, Math.max(0, want));
  const past = scroll - want;
  return { scroll, over: Math.sign(past) * OVERPAN * Math.abs(past) / (Math.abs(past) + 2 * OVERPAN) };
}

// Branches that don't name a piece of work.
const TRUNKS = new Set(['main', 'master', 'trunk', 'develop', 'dev']);

// What a session is called (D43): the name you gave it or Claude's title; for a fork, its first prompt
// (what it tried); else the last branch it worked on that names the work; else nothing. A root's first
// prompt is never its title: its first-prompt card already shows it.
export function title(s) {
  const n = s.name.custom ?? s.name.ai;
  if (n) return { kind: 'name', text: n };
  if (s.parent?.kind === 'fork' && s.name.firstPrompt) return { kind: 'prompt', text: s.name.firstPrompt };
  const b = [...(s.branches ?? [])].reverse().find((x) => !TRUNKS.has(x));
  return b ? { kind: 'branch', text: b } : { kind: 'untitled', text: null };
}

// The title as plain text. The page adds when an untitled session started.
export function label(s) {
  return title(s).text ?? 'Untitled';
}

// Where a session came from, for its first card and the detail panel. null for a root.
export function splitText(s) {
  const p = s.parent;
  if (!p) return null;
  if (p.missing) return `forked from ${p.id.slice(0, 8)}, not on disk`;
  if (p.kind === 'continuation') return `continued after turn ${p.afterTurn} in a new session`;
  if (p.redo) return `↻ redid turn ${p.afterTurn + 1} with ${p.redo === 'same' ? 'the same' : 'an edited'} prompt`;
  if (p.afterTurn === 0) return 'forked before turn 1';
  return `forked after turn ${p.afterTurn}${p.promptAtSplit ? `: “${p.promptAtSplit}”` : ''}`;
}

// The session the page opens on: the one named in its URL (?session=, from /hindsight:lookback),
// else the newest session of the newest family. null when there are no sessions.
export function startSession(fams, wanted) {
  if (wanted && fams.some((f) => f.members.some((s) => s.id === wanted))) return wanted;
  if (!fams.length) return null;
  return fams[0].members.reduce((m, s) => ((s.end ?? '') > (m.end ?? '') ? s : m)).id;
}

// How many rows a card's chips wrap onto, by estimated width (12px text at up to 7px a character,
// 17px of padding and border, 4px gaps) inside a card's 225px of content. Overestimating only makes
// a card a little taller; underestimating clips its last row.
export function chipRows(labels, width = 225) {
  let rows = 0;
  let used = width;
  for (const text of labels) {
    const w = Math.min(width, text.length * 7 + 17); // a chip wider than the row is cut to fit (D74)
    if (used + 4 + w > width) { rows++; used = w; } else used += 4 + w;
  }
  return rows;
}


// The zoom toast's state (D46), kept in the browser: how many times it has shown, and whether you've
// learned double-click (or Esc, or Back/Forward). hint(stored) reads a stored string defensively.
export function hint(stored) {
  try {
    const v = JSON.parse(stored);
    return { shown: Number.isInteger(v?.shown) ? v.shown : 0, learned: v?.learned === true };
  } catch {
    return { shown: 0, learned: false };
  }
}
hint.MAX = 3;
// Due: not learned, under the cap, and not shown yet on this page load.
hint.due = (st, shownThisLoad) => !st.learned && st.shown < hint.MAX && !shownThisLoad;
hint.seen = (st) => ({ ...st, shown: st.shown + 1 });
hint.learn = (st) => ({ ...st, learned: true });

// The turn view header's facts (D47). kind: what the session is relative to its parent (null for a
// root); forks taken off it, rewinds and compactions in it; turns: its own, with their range (null when
// none); branch: the last one; question: it ended on Claude's question; lastActive; span: its first and
// last turn's times.
export function headerFacts(s, d, family) {
  const p = s.parent;
  const kind = !p ? null
    : p.missing ? { what: 'missing', afterTurn: null }
      : { what: p.kind === 'continuation' ? 'continuation' : p.redo ? 'redo' : 'fork', afterTurn: p.afterTurn };
  const t = d.turns;
  return {
    kind,
    forks: forksOf(family, s.id).length,
    rewinds: d.rewinds.length,
    compactions: d.compactions.length,
    turns: t.length ? { n: t.length, from: t[0].turn, to: t[t.length - 1].turn } : null,
    branch: s.branches[s.branches.length - 1] ?? null,
    question: s.last.endsOnQuestion,
    lastActive: s.end,
    span: t.length ? [t[0].ts, t[t.length - 1].ts] : null,
  };
}

// Resuming from where a session ended (D48). claude --resume <id> finds a session from any folder, but
// Claude works in the folder it starts in, so the panel also offers this folder form: cd into the
// session's last folder, then resume (with --fork-session to fork it again). A session that ended in a
// Claude worktree (.claude/worktrees/<name>) goes back through it from the main checkout with
// claude --worktree <name> --resume <id>; the name is the folder's, with / in place of any +.
// POSIX single quotes; a Windows path gets the PowerShell form. null when the folder isn't known.
export function resumeCommand(cwd, id, fork = false) {
  if (!cwd) return null;
  const windows = /^[A-Za-z]:[\\/]|\\/.test(cwd);
  const q = (v) => (windows ? `'${v.replace(/'/g, "''")}'` : `'${v.replace(/'/g, "'\\''")}'`);
  const then = windows ? '; ' : ' && ';
  const tail = ` --resume ${id}${fork ? ' --fork-session' : ''}`;
  const wt = cwd.match(/^(.*?)[\\/]\.claude[\\/]worktrees[\\/]([^\\/]+)/);
  if (wt) return { kind: 'worktree', cmd: `cd ${q(wt[1])}${then}claude --worktree ${q(wt[2].replace(/\+/g, '/'))}${tail}` };
  return { kind: 'folder', cmd: `cd ${q(cwd)}${then}claude${tail}` };
}

// Where a timeline event sits on the minimap's turn axis (turn t spans t - 0.5 to t + 0.5), so the
// turn list can point at it: a rewind before the turn it resumes at, a compaction after the turn it
// followed, a fork or continuation at its split, where its line starts. minimap() draws them there.
export const eventAt = {
  rewind: (r) => r.afterTurn + 0.5,
  compaction: (c) => c.afterTurn + 0.5,
  split: (afterTurn) => (afterTurn ?? 0) + 0.5,
};

// ---------- search (D77, D78) ----------

// A query's terms, lowercased: "quoted phrases" whole and still in their quotes, other words one by one;
// under 2 characters in all (quotes don't count), none. The same rule as the server's searchTerms
// (src/index.mjs), which a test holds them to.
export function queryTerms(q) {
  const one = (s) => s.replace(/\s+/g, ' ').trim();
  const terms = [];
  const rest = String(q ?? '').replace(/"([^"]*)"/g, (_, p) => { if (one(p)) terms.push(`"${one(p).toLowerCase()}"`); return ' '; });
  for (const w of rest.replace(/"/g, ' ').split(/\s+/)) if (w) terms.push(w.toLowerCase());
  return terms.join('').replace(/"/g, '').length < 2 ? [] : terms;
}

// A term as a pattern in any case (D92): a "quoted" term matches whole words, each of its spaces any run
// of whitespace; a bare word matches anywhere, inside longer words too. The server's termRegex.
function termRegex(t) {
  const lit = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!t.startsWith('"')) return new RegExp(lit(t), 'giu');
  const p = t.slice(1, -1);
  const before = /^[\p{L}\p{N}_]/u.test(p) ? '(?<![\\p{L}\\p{N}_])' : '';
  const after = /[\p{L}\p{N}_]$/u.test(p) ? '(?![\\p{L}\\p{N}_])' : '';
  return new RegExp(`${before}${p.split(' ').map(lit).join('\\s+')}${after}`, 'giu');
}

// `text` cut into [piece, isMatch] runs: every place a term matches; overlapping or touching matches
// join into one run.
export function splitMatches(text, terms) {
  const hit = new Uint8Array(text.length);
  for (const w of terms) {
    if (!w) continue;
    const re = termRegex(w);
    for (let m = re.exec(text); m; m = re.exec(text)) { hit.fill(1, m.index, m.index + m[0].length); re.lastIndex = m.index + 1; }
  }
  const out = [];
  for (let i = 0; i < text.length;) {
    let j = i;
    while (j < text.length && hit[j] === hit[i]) j++;
    out.push([text.slice(i, j), hit[i] === 1]);
    i = j;
  }
  return out;
}

// Reading order, top to bottom: by turn, and a rewound prompt (which comes first in the turn list) before
// the turn that replaced it.
const byReading = (x, y) => x.r.turn - y.r.turn || Number(Boolean(y.r.rewound)) - Number(Boolean(x.r.rewound)) || (x.r.ts < y.r.ts ? -1 : 1);

// Search results grouped by session, in the order each session first appears, each session's hits in
// reading order; each hit keeps its index in the results.
export function groupHits(results) {
  const groups = new Map();
  results.forEach((r, i) => {
    if (!groups.has(r.sessionId)) groups.set(r.sessionId, { sessionId: r.sessionId, hits: [] });
    groups.get(r.sessionId).hits.push({ r, i });
  });
  for (const g of groups.values()) g.hits.sort(byReading);
  return [...groups.values()];
}

// One session's search results in reading order. Each keeps its index in the results.
export function sessionMatches(results, sessionId) {
  return results.map((r, i) => ({ r, i })).filter((x) => x.r.sessionId === sessionId).sort(byReading);
}

// A search result's match count for its card and the panel (D84): with the places named when some hold
// more than one match, so "5 matches" over 4 rows doesn't read as a miscount. When the places stop
// short of the count (at 10), how many places there are isn't known: only the matches.
export function matchCount(r) {
  const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  const inPlaces = r.places.reduce((a, p) => a + p.matches, 0);
  const label = n(r.count, 'match', 'matches');
  return inPlaces < r.count || r.places.length === r.count ? label : `${label} in ${n(r.places.length, 'place', 'places')}`;
}
