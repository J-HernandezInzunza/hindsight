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
// splits: for each fork, the index of the segment it leaves after (-1: from the top of the column).
export function segments(session, detail, family) {
  const turns = detail.turns;
  const forks = forksLaterFirst(family, session.id);
  if (!turns.length) return { segments: [], splits: forks.map((c) => ({ id: c.id, after: -1 })) };

  const first = turns[0].turn;
  const last = turns[turns.length - 1].turn;
  const cuts = [...new Set(forks.map((c) => c.parent.afterTurn))].filter((t) => t >= first && t < last).sort((a, b) => a - b);
  const bounds = [first - 1, ...cuts, last];
  const kind = (i, n) => {
    if (!cuts.length) return session.parent?.kind === 'fork' ? 'on fork' : '';
    return i === 0 ? 'before fork' : i === n - 1 ? 'after fork' : 'between forks';
  };

  let branch = session.branches[0] ?? null;
  const segs = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const from = bounds[i] + 1;
    const to = bounds[i + 1];
    const own = turns.filter((t) => t.turn >= from && t.turn <= to);
    const branches = branch ? [branch] : [];
    for (const t of own) {
      if (t.branchChange && t.branchChange !== branches[branches.length - 1]) branches.push(t.branchChange);
    }
    branch = branches[branches.length - 1] ?? branch;
    // A rewind sits where the kept turns resume (afterTurn + 1); a compaction at the turn it followed.
    const at = (t) => Math.min(Math.max(t, first), last);
    const inSeg = (t) => at(t) >= from && at(t) <= to;
    segs.push({
      from, to, kind: kind(i, bounds.length - 1),
      turns: own.length,
      commits: own.reduce((n, t) => n + t.commits, 0),
      pushes: own.reduce((n, t) => n + t.pushes, 0),
      files: new Set(own.flatMap((t) => t.files)).size,
      outputTokens: own.reduce((n, t) => n + t.outputTokens, 0),
      branches,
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

// Timeline geometry, in px.
export const LW = 250; // lane width
export const GX = 56; // gap between lanes
export const P = 20; // padding
export const G = 34; // gap between cards in a column
export const EH = 112; // room reserved for an outcome card, which sizes to its content

// Where everything on a family's timeline goes. detailOf: session id -> its detail. cardHeight(s, g,
// first): the estimated height of a segment card, from what it shows. Returns the canvas size W x H,
// items (type 'seg' with its segment g, 'end' for an outcome card, 'cont' for a continuation pill,
// 'start' for the start pill), connectors as SVG paths that carry the card they lead into (id, from:
// first turn, or 'end'), and the coral split dots.
export function layout(family, detailOf, cardHeight) {
  const lane = lanes(family);
  const nLanes = Math.max(...lane.values()) + 1;
  const lx = (s) => P + lane.get(s.id) * (LW + GX);
  const byId = new Map(family.members.map((s) => [s.id, s]));
  const items = [];
  const links = [];
  const dots = [];
  const ln = (d, id, from) => links.push({ d, id, from });
  let maxY = 0;

  // Lays out a session's column from y0 down, and its forks in their own lanes; returns where the
  // column ends.
  const place = (s, y0) => {
    const { segments: segs, splits } = segments(s, detailOf(s.id), family);
    const x = lx(s);
    const cx = x + LW / 2;
    const placed = [];
    let y = y0;
    segs.forEach((g, i) => {
      const h = Math.max(cardHeight(s, g, i === 0), 34 + Math.min(g.turns, 40) * 7);
      items.push({ type: 'seg', s, g, first: i === 0, x, y, h });
      placed.push({ y, h });
      y += h + G;
    });

    const cont = continuationOf(family, s.id);
    let endY;
    if (cont) {
      // Not a branch: the conversation goes on in a new file, in the same column.
      items.push({ type: 'cont', s, x: cx - 100, y, h: 26 });
      if (placed.length) ln(`M${cx} ${placed[placed.length - 1].y + placed[placed.length - 1].h}V${y}`, cont.id, 0);
      ln(`M${cx} ${y + 26}V${y + 26 + G}`, cont.id, 0);
      endY = place(cont, y + 26 + G);
    } else {
      items.push({ type: 'end', s, empty: !segs.length, x, y });
      if (placed.length) ln(`M${cx} ${placed[placed.length - 1].y + placed[placed.length - 1].h}V${y}`, s.id, 'end');
      endY = y + EH;
    }
    for (let i = 0; i < placed.length - 1; i++) {
      ln(`M${cx} ${placed[i].y + placed[i].h}V${placed[i + 1].y}`, s.id, segs[i + 1].from);
    }
    maxY = Math.max(maxY, endY);

    // Forks leave from a coral dot in the gap after the card where they split. The fork's first card
    // starts level with the parent's next card, so rows line up across columns.
    const splitY = (after) => (after < 0 || !placed.length ? y0 - G / 2 : placed[after].y + placed[after].h + G / 2);
    for (const sp of splits) {
      const c = byId.get(sp.id);
      const sy = splitY(sp.after);
      const tx = lx(c) + LW / 2;
      const top = sy + G / 2;
      ln(`M${cx} ${sy}H${tx - 12}Q${tx} ${sy} ${tx} ${sy + 12}V${top}`, c.id, 0);
      dots.push({ cx, cy: sy });
      // place() raises maxY itself for the fork's own forks: read maxY only after it returns.
      const forkEnd = place(c, top);
      maxY = Math.max(maxY, forkEnd);
    }
    return endY;
  };

  const rx = lx(family.root) + LW / 2;
  const r0 = P + 26 + G;
  items.push({ type: 'start', x: rx - 60, y: P, h: 26 });
  ln(`M${rx} ${P + 26}V${r0}`, family.root.id, 0);
  place(family.root, r0);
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

// Sessions that match the search (in their label or project name, any case) and every active filter,
// and the families that hold at least one. projectName: project key -> the name the rail shows.
export function railFilter(fams, projectName, q, on) {
  const text = q.trim().toLowerCase();
  const tests = RAIL_FILTERS.filter((f) => on.has(f.key)).map((f) => f.test);
  const hits = new Set();
  for (const f of fams) {
    const inProject = Boolean(text) && projectName(f.projectKey).toLowerCase().includes(text);
    for (const s of f.members) {
      if (text && !inProject && !label(s).toLowerCase().includes(text)) continue;
      if (tests.every((t) => t(s))) hits.add(s.id);
    }
  }
  return { hits, fams: fams.filter((f) => f.members.some((s) => hits.has(s.id))) };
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

export function label(s) {
  return s.name.custom ?? s.name.ai ?? s.name.firstPrompt ?? `Session ${s.id.slice(0, 8)}`;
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

// The session the page opens on: the one named in its URL (?session=, from /hindsight:hindsight),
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
    const w = text.length * 7 + 17;
    if (used + 4 + w > width) { rows++; used = w; } else used += 4 + w;
  }
  return rows;
}
