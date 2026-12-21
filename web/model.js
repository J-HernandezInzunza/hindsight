// The view's model, derived from the data contract (docs/data-contract.md): families, lanes, each
// session's card and the map's layout. No DOM here, so it runs under node --test as well as in the page.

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

// A session's card (D99): all its own turns, with stats over them, or null when it has none; and the turn each
// fork leaves after, later splits first, kept within the card's turns (one taken before its first turn leaves
// from the top of them, first - 1). A root's first turn has no card of its own (D94): its card starts at turn 1.
export function sessionCard(session, detail, family) {
  const turns = detail.turns;
  const forks = forksLaterFirst(family, session.id);
  if (!turns.length) return { card: null, splits: forks.map((c) => ({ id: c.id, after: null })) };
  const first = turns[0].turn;
  const last = turns[turns.length - 1].turn;
  const card = {
    from: first, to: last, kind: session.parent?.kind === 'fork' ? 'on fork' : '',
    turns: turns.length,
    commits: turns.reduce((n, t) => n + t.commits, 0),
    pushes: turns.reduce((n, t) => n + t.pushes, 0),
    files: new Set(turns.flatMap((t) => t.files)).size,
    outputTokens: turns.reduce((n, t) => n + t.outputTokens, 0),
    ...roughCounts(turns), // rough patches (D94, D95)
    rewinds: detail.rewinds.length,
    compactions: detail.compactions.length,
    start: turns[0].ts,
    end: turns[turns.length - 1].ts,
  };
  const splits = forks.map((c) => ({ id: c.id, after: Math.min(Math.max(c.parent.afterTurn ?? 0, first - 1), last) }));
  return { card, splits };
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

// Whether a connector is on a lineage: one into a session (from 0) when the lineage reaches that session, one
// into an outcome card ('end') only for the session the lineage belongs to.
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

// Whether a session's card or pill (from 'whole') or its outcome card ('end') is on the path to the pick (D128): the
// trail runs through it and it isn't the pick itself. The path is coral; the pick, blue. An outcome card is never on a
// path (the path ends at it only when it's picked). line: trail()'s.
export function onPath(line, sel, id, from) {
  if (!sel || from === 'end') return false;
  return line.has(id) && !isSelected(sel, id, from);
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

// A session's turn list with a row where each fork left it (D100): { kind: 'fork', id, afterTurn, redo }, after
// the turn it split after (and that turn's compactions), before the next turn's rows; in split order.
export function withForks(rows, forks) {
  const out = [...rows];
  for (const c of [...forks].sort((a, b) => (a.parent.afterTurn ?? 0) - (b.parent.afterTurn ?? 0) || byStart(a, b))) {
    const k = c.parent.afterTurn ?? 0;
    const i = out.findIndex((r) => (r.kind === 'turn' || r.kind === 'rewound') && r.turn > k);
    out.splice(i === -1 ? out.length : i, 0, { kind: 'fork', id: c.id, afterTurn: k, redo: c.parent.redo });
  }
  return out;
}

// Which rows of a long Turns list stay in view (D100), like How it went: the first cap - 1 turns and the last,
// and every fork row with the turn it left after. A turn's struck rewound prompts (before it) and its compactions
// (after it) go with it. A boolean per row; null when every turn fits.
export function foldTurns(rows, cap) {
  const turns = rows.filter((r) => r.kind === 'turn').map((r) => r.turn);
  if (turns.length <= cap) return null;
  const keep = new Set([...turns.slice(0, cap - 1), turns.at(-1), ...rows.filter((r) => r.kind === 'fork').map((r) => r.afterTurn)]);
  const turnOf = (r) => Math.min(Math.max(r.kind === 'compaction' ? r.afterTurn : r.turn, turns[0]), turns.at(-1));
  return rows.map((r) => r.kind === 'fork' || keep.has(turnOf(r)));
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
      files: new Set(after.flatMap((t) => t.files)).size,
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

// A token count as the view shows it: tenths of a million from 1M, whole thousands from 10,000, tenths of a thousand
// from 1,000 (3.9k), else as is
// (kTokens in app.js formats these). shownChange is the change between two counts as shown, so the shown
// before plus the change is always the shown after (D72); rounding the raw difference could be off by one.
export const shownTokens = (n) => (n >= 1e6 ? Math.round(n / 1e5) * 1e5 : n >= 1e4 ? Math.round(n / 1000) * 1000 : n >= 1000 ? Math.round(n / 100) * 100 : n);
export const shownChange = (before, after) => shownTokens(after) - shownTokens(before);

// ---------- what's in context (D143, D144) ----------

// Context at a glance (D144): Session start as the first column, then each turn's end (a turn with no call has none),
// each with the column before it for the readout; the fullest, the end, and where compactions fall (before column k).
export function glanceBars(d) {
  if (!d.start) return null;
  const bars = [{ start: true, turn: null, context: d.start.total, prev: null }];
  for (const t of d.turns) if (t.context) bars.push({ start: false, turn: t.turn, context: t.context, prev: bars.at(-1).context });
  const peak = Math.max(...bars.map((b) => b.context));
  const compactions = d.compactions.map((c) => bars.findIndex((b) => !b.start && b.turn > c.afterTurn)).filter((k) => k > 0);
  return { bars, peak, end: bars.at(-1).context, compactions };
}

// What each kind of the context payload is called in the breakdown's rows; a tool's results by the tool, a kind
// the view doesn't know by its key (the contract allows new ones).
const KIND_LABELS = { copied: 'Copied conversation', prompt: 'Your prompts', text: "Claude's text and tool calls", reminder: 'Reminders', summary: 'Compaction summary', setup: 'Loaded later', other: 'Other' };
export const kindLabel = (k) => KIND_LABELS[k] ?? (k.startsWith('tool:') ? `${k.slice(5)} results` : k);

// Every pick the breakdown has, in order: Session start (what the first call held before your first prompt),
// then each call, with where it sits in its turn (call of of). Empty when the session made no call.
export function callList(ctx) {
  if (!ctx?.start) return [];
  const per = new Map();
  for (const c of ctx.calls) per.set(c.turn, (per.get(c.turn) ?? 0) + 1);
  return [
    { start: true, turn: null, call: 0, of: 0, total: ctx.start.total, after: null, added: {} },
    ...ctx.calls.map((c) => ({ start: false, turn: c.turn, call: c.call, of: per.get(c.turn), total: c.total, after: c.after ?? null, added: c.added })),
  ];
}

const tokenRows = (m) => [...m].map(([kind, tokens]) => ({ kind, label: kindLabel(kind), tokens })).filter((r) => r.tokens > 0).sort((x, y) => y.tokens - x.tokens);

// What's in context at pick i: setup (the start's parts, plus what loaded later), the conversation so far by kind
// (a fork's copied conversation first, until a compaction or a drop starts the count again from that call's whole
// conversation), what the call added, and the largest row of either group (the rows' bars measure against it).
// Setup and the conversation add up to the pick's exact total (D143's rules).
export function inContext(ctx, list, i) {
  let late = 0;
  let conv = new Map(ctx.start.copied ? [['copied', ctx.start.copied]] : []);
  for (const c of list.slice(1, i + 1)) {
    if (c.after) conv = new Map();
    for (const [k, n] of Object.entries(c.added)) {
      if (k === 'setup') late += n;
      else conv.set(k, (conv.get(k) ?? 0) + n);
    }
  }
  const parts = [...ctx.start.setup.parts, ...(late ? [{ kind: 'setup', label: kindLabel('setup'), tokens: late }] : [])];
  const rows = tokenRows(conv);
  const sum = (xs) => xs.reduce((n, x) => n + x.tokens, 0);
  return {
    setup: { total: sum(parts), parts },
    conv: { total: sum(rows), rows },
    added: tokenRows(Object.entries(list[i].added)),
    big: Math.max(0, ...parts.map((p) => p.tokens), ...rows.map((r) => r.tokens)),
  };
}

// The context breakdown's charts (D156 to D168): the tunable sizes. Widths are in the view's 300 units (~1px each on
// the panel), heights in its 96 (1px each).
export const BREAKDOWN = {
  columns: 100,  // past this many picks, a column per turn (12% of sessions pass it: scan, 2026-12-21)
  start: 10,     // Session start's block, in both views and both modes, so setup is always a visible block
  min: 4,        // by turn, a turn's least width, so a one-call turn isn't a line
  max: 60,       // by turn, a turn's most (a fifth of the view), so a turn of many calls doesn't squeeze the rest
  slotMax: 12,   // a call's slot at most (about the slider thumb's width), so the first and last sit under the thumb
  layerFloor: 2, // Over time: a layer above zero is never thinner than this
};

// Over time's band heights at one pick (D160), in the view's units: each layer's tokens against the session's peak,
// but a layer above zero is never under BREAKDOWN.layerFloor (rule 47's floor, for the chart). A lifted layer's extra
// comes from the layers that aren't `keep` (setup and what the session started with stay flat, never dipping),
// shared by how far each is above the floor; when they can't give it all (early calls, all tiny), the top rises by
// what's left rather than the base dipping.
export function layerHeights(values, peak, H, keep, floor = BREAKDOWN.layerFloor) {
  const h = values.map((v) => (peak > 0 ? (v / peak) * H : 0));
  const low = h.map((x, k) => values[k] > 0 && x < floor);
  const extra = h.reduce((a, x, k) => a + (low[k] ? floor - x : 0), 0);
  const out = h.map((x, k) => (low[k] ? floor : x));
  const give = out.map((_, k) => k).filter((k) => !keep.includes(k) && !low[k] && out[k] > floor);
  const room = give.reduce((a, k) => a + out[k] - floor, 0);
  const take = Math.min(extra, room);
  if (take > 0) for (const k of give) out[k] -= (take * (out[k] - floor)) / room;
  return out;
}

// Where the breakdown's picks go (D168), in the view's W units: the one geometry both views draw and the slider
// follows. Session start is a block of BREAKDOWN.start. By call, the calls' slots are even; by turn, each column is as
// wide as its calls at one scale, held within min and max (the scale found by halving; min and max give way when the
// columns can't keep them). Either way a call's slot is at most slotMax. The content is even in the view: flush to
// both edges when it fills it, else a group centred in it. Returns span ([x0, x1], the content: the slider's track),
// slot(i) ([x, w]), and place(kind): where each view puts a pick in its slot (D170), as { at(i), nearest(x) }:
// - 'centre', Every call: at its bar's centre, the first and last within half a slot of the span's ends;
// - 'end', Over time: at its slot's end, so Session start's block is passed at Home and the last call is the content's
//   right edge at End (an area's point has no width, so a centred last point would leave half a slot after it).
export function columnLayout(list, W, cfg = BREAKDOWN) {
  const cols = callColumns(list, cfg.columns);
  const byTurn = cols.length < list.length;
  const first = cols[0].start ? cfg.start : 0, rest = cols.filter((c) => !c.start), room = W - first;
  let ws;
  if (!byTurn) ws = rest.map(() => Math.min(cfg.slotMax, room / rest.length));
  else {
    const mn = Math.min(cfg.min, room / rest.length), mx = Math.max(cfg.max, room / rest.length);
    // A call never gets more than slotMax, by turn too: a column is at most its calls' worth (a one-call last turn
    // stays under the thumb); when the columns can't fill the room so, they're a centred group, as by call.
    const width = (c, s) => Math.min(mx, c.calls * cfg.slotMax, Math.max(mn, c.calls * s));
    let lo = 0, hi = room;
    for (let k = 0; k < 50; k++) { const s = (lo + hi) / 2; if (rest.reduce((a, c) => a + width(c, s), 0) < room) lo = s; else hi = s; }
    const sum = rest.reduce((a, c) => a + width(c, hi), 0); // halving can overshoot by a hair: never past `room`
    ws = rest.map((c) => width(c, hi) * (sum > room ? room / sum : 1));
  }
  const content = first + ws.reduce((a, w) => a + w, 0), x0 = (W - content) / 2; // centred; 0 when it fills the view
  let x = x0, j = 0;
  for (const c of cols) { c.w = c.start ? first : ws[j++]; c.x = x; x += c.w; }
  const span = [x0, x0 + content];
  const colOf = (i) => cols.find((c) => i >= c.from && i <= c.to);
  const slot = (i) => { const c = colOf(i); return [c.x + ((i - c.from) * c.w) / c.calls, c.w / c.calls]; };
  const place = (kind) => {
    const at = (i) => { const [x, w] = slot(i); return kind === 'end' ? x + w : x + w / 2; };
    const nearest = (x) => {
      let lo = 0, hi = list.length - 1; // the first place at or past x, by halving (places only grow)
      while (lo < hi) { const m = (lo + hi) >> 1; if (at(m) < x) lo = m + 1; else hi = m; }
      return lo > 0 && x - at(lo - 1) <= at(lo) - x ? lo - 1 : lo;
    };
    return { at, nearest };
  };
  return { byTurn, cols, span, slot, place };
}
// The breakdown's columns (D156). Up to `cap` picks, a column a call. Past it, Session start, then a column per turn,
// valued at the turn's end; and past the cap in turns too, neighbouring turns share a column, valued at their highest
// end. Every pick is in exactly one column: { from, to } (indices in the list), calls, turns ([first, last] or null),
// start, value, compaction (a call in it came after one). columnLayout gives them their places.
export function callColumns(list, cap = BREAKDOWN.columns) {
  const col = (from, to, value) => ({ from, to, calls: to - from + 1, start: Boolean(list[from].start), turns: list[from].start ? null : [list[from].turn, list[to].turn],
    value, compaction: list.slice(from, to + 1).some((p) => p.after === 'compaction') });
  if (list.length <= cap) return list.map((p, j) => col(j, j, p.total));
  const turns = []; // [from, to] of each turn's calls
  list.forEach((p, j) => { if (p.start) return; if (turns.length && list[turns.at(-1)[0]].turn === p.turn) turns.at(-1)[1] = j; else turns.push([j, j]); });
  const per = Math.ceil(turns.length / Math.max(1, cap - (list[0].start ? 1 : 0)));
  const cols = list[0].start ? [col(0, 0, list[0].total)] : [];
  for (let k = 0; k < turns.length; k += per) {
    const group = turns.slice(k, k + per);
    cols.push(col(group[0][0], group.at(-1)[1], Math.max(...group.map(([, to]) => list[to].total))));
  }
  return cols;
}

// The conversation's layers (D155, D159), in stacking order: what Claude Code added first (a fork's or continuation's
// copied conversation, reminders, a compaction's summary, setup loaded later, anything else), so what the session
// started with sits at the bottom with setup and what it grew lies on top; then your prompts, Claude's text and tool
// calls, tool results (every tool's). Fixed, so a kind has the same colour in every session; each tool keeps its row.
export const LAYERS = ['added', 'prompt', 'text', 'tools'];
export const layerOf = (kind) => (kind === 'prompt' || kind === 'text' ? kind : kind.startsWith('tool:') ? 'tools' : 'added');

// The Over time view's layers: at every pick, setup at the bottom, then a band per layer the session has, in LAYERS
// order, each value the top of its band; the last is the pick's total.
export function contextLayers(ctx, list) {
  const at = list.map((_, i) => inContext(ctx, list, i));
  const layers = LAYERS.filter((l) => at.some((a) => a.conv.rows.some((r) => layerOf(r.kind) === l && r.tokens > 0)));
  const stacks = at.map((a) => {
    const by = new Map();
    for (const r of a.conv.rows) by.set(layerOf(r.kind), (by.get(layerOf(r.kind)) ?? 0) + r.tokens);
    let top = a.setup.total;
    return [top, ...layers.map((l) => (top += by.get(l) ?? 0))];
  });
  return { layers, stacks };
}

// A breakdown row's bar width in percent (user review, 2026-12-21): any part above zero gets a floor (BAR_MIN), so a
// small one (hook output beside the tools) still reads as a bar, and the rest scales above it; the largest is full.
const BAR_MIN = 4;
export const barWidth = (n, big) => (n > 0 && big > 0 ? Math.round((BAR_MIN + ((100 - BAR_MIN) * n) / big) * 100) / 100 : 0);

// A token count as text, on shownTokens' rounding so what's shown always reconciles (3.9k, 4.6k, 12k, 1.3M);
// kTokens in app.js. Formatting the raw count instead rounds halves its own way (4,550 read "4.5k" against 4,600).
export function fmtTokens(n) {
  const v = shownTokens(n);
  if (v >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  return v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : String(v);
}

// The breakdown's two group totals (D144): Setup at its own rounding, so the same rows always read the same, and the
// conversation as the shown total less shown Setup, so the two add up to the headline as shown (rule 27, as
// shownChange, D72). A conversation that's there but under what the headline shows reads "<0.1k" ("<1k" from 10k).
export function groupTotals(setup, conv, total) {
  const s = shownTokens(setup);
  const c = shownTokens(total) - s;
  if (c <= 0 && conv > 0) return { setup: fmtTokens(s), conv: total >= 1e4 ? '<1k' : '<0.1k' };
  const k = total < 1000 ? String(c) : c >= 1e6 ? `${+(c / 1e6).toFixed(1)}M` : `${+(c / 1000).toFixed(1)}k`;
  return { setup: fmtTokens(s), conv: k };
}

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

// The time between two moments, in the largest unit that reads naturally: under a minute, minutes, hours (under
// two days), or days.
export function elapsed(t0, t1) {
  const min = Math.round((Date.parse(t1) - Date.parse(t0)) / 60000);
  if (min < 1) return 'under a minute';
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} days`;
}

// A session's span, short enough for the panel's first line: the day, or the days as a range, then the times as a
// range, tight ("Dec 16 · 3:09–5:30 PM", "Dec 16–17 · 3:09 PM–1:10 AM"). Locale: the user's, by default.
export function shortSpan(t0, t1, locale) {
  if (!t0) return '';
  const a = new Date(t0), b = new Date(t1);
  const tight = (v) => v.replace(/\s+–\s+/, '–');
  const day = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
  const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' });
  if (a.toDateString() === b.toDateString()) return `${day.format(a)} · ${tight(time.formatRange(a, b))}`;
  return `${tight(day.formatRange(a, b))} · ${time.format(a)}–${time.format(b)}`;
}

// A turn's prompt in a session's detail, its own turns or the ones it inherited; null if it has none.
const promptAt = (d, turn) => [...d.inherited, ...d.turns].find((t) => t.turn === turn)?.prompt ?? null;

// A turn of a session's conversation: its own, or for one it inherited, the same turn in the session that holds it
// (inherited turns carry only their prompt and time). null if neither has it.
function turnOf(detailOf, d, turn) {
  const own = d.turns.find((t) => t.turn === turn);
  if (own) return own;
  const inh = d.inherited.find((t) => t.turn === turn);
  return (inh && detailOf(inh.sessionId)?.turns?.find((t) => t.turn === turn)) ?? inh ?? null;
}

// How a fork split from its parent, for its panel (D94, D105, D106): the last shared turn's prompt, Claude's reply
// to it and when it was sent; the parent's next prompt and when; the fork's first and when; the redo guess; and
// the other forks at the same split, each with when its first turn was.
export function splitInfo(family, detailOf, fork) {
  const at = fork.parent.afterTurn;
  const pd = detailOf(fork.parent.id);
  const shared = at ? turnOf(detailOf, pd, at) : null;
  const firstAt = (c) => detailOf(c.id)?.turns?.[0]?.ts ?? c.start ?? null;
  return {
    afterTurn: at,
    shared: at ? promptAt(pd, at) : null,
    sharedReply: shared?.reply ? { text: shared.reply, cut: Boolean(shared.replyTruncated) } : null,
    sharedAt: shared?.ts ?? null,
    forkedAt: firstAt(fork),
    parentNext: promptAt(pd, at + 1),
    parentNextAt: turnOf(detailOf, pd, at + 1)?.ts ?? null,
    tried: detailOf(fork.id).turns[0]?.prompt ?? null,
    redo: fork.parent.redo,
    siblings: forksOf(family, fork.parent.id).filter((c) => c.id !== fork.id && c.parent.afterTurn === at).map((c) => ({ id: c.id, at: firstAt(c), redo: c.parent.redo })),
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

// ---------- the map's geometry (D99) ----------

// Every size on the map, in px, in one place to read and tune. Even numbers throughout, so nothing lands on a
// half pixel (rule 26). Plain data: layout() takes it as its last argument, so a test can pass its own.
export const MAP = {
  pad: 20, // around the whole map
  lane: { width: 250, gap: 56 }, // a column, and the gap between columns
  gap: 34, // between a card and what follows it in its column
  outcome: 160, // room kept for an outcome card, which sizes to its content
  startPill: { width: 120, height: 26 },
  contPill: { width: 200, height: 26 },
  // A fork leaves its parent's card from a coral dot on the parent's line, at the turn it split after: out
  // through the card's edge, across, down a rounded corner, a short line into its pill, the pill, and a short
  // line out of it into the fork's card.
  fork: { corner: 24, lineIn: 2, pill: 22, lineOut: 12 },
  // A card that forks leave has a turn scale under its header, so you can read where each fork left (D103). One
  // scale per family: the same turns are the same length on every card.
  scale: {
    // The steps, finest first. Each halves the px a turn of the one before; numbers (the first turn, then every
    // number-th) stay 32 to 50px apart, except on the finest, where every turn is numbered; a tick on every
    // tick-th turn.
    steps: [
      { perTurn: 16, number: 1, tick: 1 },
      { perTurn: 8, number: 5, tick: 1 },
      { perTurn: 4, number: 10, tick: 5 },
      { perTurn: 2, number: 20, tick: 5 },
      { perTurn: 1, number: 50, tick: 10 },
      { perTurn: 0.5, number: 100, tick: 20 },
      { perTurn: 0.25, number: 200, tick: 100 },
    ],
    maxHeight: 400, // the family's step: the finest at which its longest card with a scale fits this
    minHeight: 96, // a card shorter than this at the family's step takes the next finer one (2x), once
    dotGap: 16, // forks a turn apart keep their dots this far apart (rule 34)
    bottom: 12, // under the last turn
  },
};

// How far below its split dot a fork's card starts.
export const forkDrop = (fork = MAP.fork) => fork.corner + fork.lineIn + fork.pill + fork.lineOut;

// The family's step (an index into MAP.scale.steps): the finest at which its longest card with a scale, `longest`
// turns, fits maxHeight; the coarsest if none does.
export function familyStep(longest, scale = MAP.scale) {
  const i = scale.steps.findIndex((st) => longest * st.perTurn <= scale.maxHeight);
  return i === -1 ? scale.steps.length - 1 : i;
}

// A card's own step: its family's, or one finer when it would be shorter than minHeight at the family's.
const cardStep = (turns, family, scale) => (family > 0 && turns * scale.steps[family].perTurn < scale.minHeight ? family - 1 : family);

// A card's turn scale at a step. at(t): px below the scale's top for a point on the turn axis (turn n is centred on
// n; a split after turn k sits at k + 0.5), on whole pixels. Also its height, and its ticks ({ y, n, num:
// numbered }): the first turn is always numbered, and a regular number closer to it than half a gap is left out.
// afters: the turns forks leave after, kept dotGap apart.
export function cardScale(card, afters, step, scale = MAP.scale) {
  const { perTurn, number, tick } = scale.steps[step];
  const axis = turnScale([card.from - 0.5, card.to + 0.5, ...afters.map((k) => k + 0.5)], Infinity, { perTurn, minGap: scale.dotGap });
  const at = (t) => Math.round(axis(t) - axis(card.from - 0.5));
  const ticks = [];
  for (let n = card.from; n <= card.to; n++) {
    const num = n === card.from || (n % number === 0 && (n - card.from) * perTurn >= (number * perTurn) / 2);
    if (num || n % tick === 0) ticks.push({ y: at(n), n, num });
  }
  return { at, height: at(card.to + 0.5), ticks };
}

// Each session's card (sessionCard), sized: head is its header (headHeight(s, card)), then its turn scale if forks
// leave it, at the family's step (D103), else it's compact. Forks that leave at one split stretch to the tallest
// of them, so they start and end level (rule 17). Session id -> { card, splits, head, compact, scale, h }.
function sizeCards(family, detailOf, headHeight, map) {
  const cards = new Map(family.members.map((s) => [s.id, sessionCard(s, detailOf(s.id), family)]));
  const scaled = [...cards.values()].filter((c) => c.card && c.splits.length);
  const step = familyStep(Math.max(0, ...scaled.map((c) => c.card.turns)), map.scale);
  for (const s of family.members) {
    const c = cards.get(s.id);
    if (!c.card) continue;
    c.head = headHeight(s, c.card);
    c.compact = !c.splits.length;
    c.scale = c.compact ? null : cardScale(c.card, c.splits.map((sp) => sp.after), cardStep(c.card.turns, step, map.scale), map.scale);
    c.h = c.head + (c.compact ? 0 : c.scale.height + map.scale.bottom);
  }
  for (const { splits } of cards.values()) {
    const bySplit = new Map();
    for (const sp of splits) if (cards.get(sp.id).card) bySplit.set(sp.after, [...(bySplit.get(sp.after) ?? []), cards.get(sp.id)]);
    for (const level of bySplit.values()) { const h = Math.max(...level.map((c) => c.h)); for (const c of level) c.h = h; }
  }
  return cards;
}

// A fork's connector from its split dot (x, y): the stub to its parent card's right edge (edge; null when the
// parent has no card), across to the fork's column (tx), down the corner into its pill, and out of the pill.
// Returns the paths and the pill's top.
function forkPaths(x, y, edge, tx, fork) {
  const pill = y + fork.corner + fork.lineIn;
  return {
    pill,
    stub: edge === null ? null : `M${x} ${y}H${edge}`,
    across: `M${edge ?? x} ${y}H${tx - fork.corner}Q${tx} ${y} ${tx} ${y + fork.corner}V${pill}`,
    out: `M${tx} ${pill + fork.pill}V${y + forkDrop(fork)}`,
  };
}

// Where everything on a family's map goes (D99): one card per session with turns, its outcome card (or its
// continuation's pill) below it, and each fork's column starting forkDrop() below the dot it leaves from.
// detailOf: session id -> its detail. headHeight(s, card): the estimated height of a card's header box.
// Returns the canvas size W x H, and:
// - items: type 'card' (its stats g, header height, compact), 'end' (an outcome card, titled when the session has
//   no card), 'cont' (a continuation's pill), 'start' (the start pill), 'pill' (a fork's pill); each names the
//   session it selects;
// - links: connectors as SVG paths, each carrying the session it leads into (id; from: 0 into its start, 'end'
//   into its outcome card); over: the stub from a dot to its card's edge, drawn over the card;
// - dots: the coral split dots; ticks: the cards' turn scales ({ x, y, n, num }).
export function layout(family, detailOf, headHeight, map = MAP) {
  const { pad, lane, gap } = map;
  const column = lanes(family);
  const left = (s) => pad + column.get(s.id) * (lane.width + lane.gap);
  const mid = (s) => left(s) + lane.width / 2;
  const byId = new Map(family.members.map((s) => [s.id, s]));
  const cards = sizeCards(family, detailOf, headHeight, map);
  const items = [];
  const links = [];
  const dots = [];
  const ticks = [];
  const link = (d, id, from, over = false) => links.push(over ? { d, id, from, over } : { d, id, from });

  // A session's column from y0 down: its card, the line on into its outcome card or continuation, and each fork
  // off it, which places its own column further right.
  const place = (s, y0) => {
    const x = left(s);
    const cx = mid(s);
    const c = cards.get(s.id);
    let y = y0;
    if (c.card) {
      items.push({ type: 'card', s, g: c.card, x, y, h: c.h, head: c.head, compact: c.compact });
      for (const t of c.scale?.ticks ?? []) ticks.push({ x: cx, y: y0 + c.head + t.y, n: t.n, num: t.num });
      y += c.h;
    }

    // Below the card (or, with no card, the dot its forks leave from) the line runs on into what follows.
    const cont = continuationOf(family, s.id);
    const next = c.card || c.splits.length ? y + gap : y;
    if (next > y) link(`M${cx} ${y}V${next}`, cont ? cont.id : s.id, cont ? 0 : 'end');
    if (cont) {
      // Not a branch: the conversation goes on in a new file, in the same column.
      const { width, height } = map.contPill;
      items.push({ type: 'cont', s: cont, x: cx - width / 2, y: next, h: height });
      link(`M${cx} ${next + height}V${next + height + gap}`, cont.id, 0);
      place(cont, next + height + gap);
    } else items.push({ type: 'end', s, empty: !c.card, titled: !c.card, x, y: next });

    for (const sp of c.splits) {
      const f = byId.get(sp.id);
      const dy = c.card ? y0 + c.head + c.scale.at(sp.after + 0.5) : y0;
      const p = forkPaths(cx, dy, c.card ? x + lane.width : null, mid(f), map.fork);
      if (p.stub) link(p.stub, f.id, 0, true);
      link(p.across, f.id, 0);
      link(p.out, f.id, 0);
      if (!dots.some((d) => d.cx === cx && d.cy === dy)) dots.push({ cx, cy: dy });
      items.push({ type: 'pill', s: f, x: mid(f), y: p.pill });
      place(f, dy + forkDrop(map.fork));
    }
  };

  const { width, height } = map.startPill;
  const root = family.root;
  const top = pad + height + gap;
  items.push({ type: 'start', s: root, x: mid(root) - width / 2, y: pad, h: height });
  link(`M${mid(root)} ${pad + height}V${top}`, root.id, 0);
  place(root, top);

  const bottomOf = (it) => it.y + (it.h ?? (it.type === 'pill' ? map.fork.pill : map.outcome));
  const lanesWide = Math.max(...column.values()) + 1;
  return { W: pad * 2 + lanesWide * (lane.width + lane.gap) - lane.gap, H: Math.max(...items.map(bottomOf)) + pad, items, links, dots, ticks };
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

// Where the turn view's minimap goes (D149): a side strip when the turn list keeps STRIP.listMin beside it at the
// strip's default width, else the map in the header. The strip is as wide as asked (dragged), within its limits and
// never past what leaves the list its room: a narrower view shrinks a widened strip before it moves to the header.
export const STRIP = {
  listMin: 460, // the turn list's least room beside the strip
  base: 180,    // the strip's width until dragged; the flip to the header is decided at this width
  min: 100,     // the narrowest a drag makes it
  max: 420,     // the widest
  step: 20,     // one arrow-key press
};
export function stripFit(viewW, asked, s = STRIP) {
  if (viewW - s.base < s.listMin) return { mode: 'header', width: 0, max: 0 };
  const max = Math.min(s.max, viewW - s.listMin);
  return { mode: 'strip', width: Math.min(max, Math.max(s.min, asked)), max };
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

// ---------- resizable columns (D147) ----------

// The wide tier's session list and panel, as the user dragged them: each within its limits, and together leaving the
// view (map or turn view) its minimum. When they don't fit, `moving` (the side being dragged) gives way first, so a
// drag stops where the view's minimum starts; with nothing dragged (the window narrowed) the panel gives way, then
// the list. Never under either's minimum, even on a window too narrow for all three.
export const COLUMNS = {
  rail: { min: 200, max: 400 },  // the session list; 260 until dragged (layout.css)
  panel: { min: 330, max: 640 }, // until dragged it follows layout.css's clamp(330px, 26vw, 460px)
  view: 420,                     // the map or turn view's least width
  gaps: 24,                      // the grid's two 12px gutters, where the grips sit (D153)
  step: 20,                      // one arrow-key press
};
export function fitColumns(room, want, moving = null, cols = COLUMNS) {
  const w = { rail: Math.min(cols.rail.max, Math.max(cols.rail.min, want.rail)), panel: Math.min(cols.panel.max, Math.max(cols.panel.min, want.panel)) };
  let over = w.rail + w.panel + cols.gaps + cols.view - room;
  for (const k of moving === 'rail' ? ['rail', 'panel'] : ['panel', 'rail']) {
    const cut = Math.max(0, Math.min(over, w[k] - cols[k].min));
    w[k] -= cut;
    over -= cut;
  }
  return w;
}

// ---------- theme (D123) ----------

// The page's theme: follow the system, or always light, or always dark. The header's button steps through them in
// this order; the choice is kept in the browser.
export const THEMES = ['system', 'light', 'dark'];
export const nextTheme = (t) => THEMES[(THEMES.indexOf(t) + 1) % THEMES.length];
// A stored choice, read defensively: anything else follows the system.
export const readTheme = (stored) => (THEMES.includes(stored) ? stored : 'system');
