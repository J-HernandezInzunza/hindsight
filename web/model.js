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
