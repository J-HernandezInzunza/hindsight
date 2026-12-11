// The hindsight page: project rail, split timeline, detail panel, zoom and compare.
// Reads only the data contract from the local server. Every piece of text from a transcript is
// escaped before it reaches the page.

import { families, lanes, segments, label, splitText, forksLaterFirst, continuationOf, startSession, chipRows } from './model.js';

const POLL_MS = 30_000;
const LW = 250; // lane width
const GX = 56; // gap between lanes
const P = 20; // padding
const G = 34; // gap between cards in a column
const EH = 112; // outcome card height

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = (id) => id.slice(0, 8);
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const fmtD = (ts) => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const fmtTm = (ts) => new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const fmtT = (ts) => (ts ? `${fmtD(ts)} ${fmtTm(ts)}` : '–');
const span = (t0, t1) => {
  if (!t0) return '';
  const days = Math.round((new Date(t1) - new Date(t0)) / 864e5);
  return `${fmtD(t0)} ${fmtTm(t0)} → ${days ? `${fmtD(t1)} ` : ''}${fmtTm(t1)}`;
};
// Cut text for display, with an ellipsis when something was cut. Index text is already capped at
// INDEX_CAP by the contract, so text that long was cut too.
const INDEX_CAP = 200;
const clip = (v, n) => (v.length > n ? `${v.slice(0, n - 1).trimEnd()}…` : v);
const capped = (v) => (v && v.length >= INDEX_CAP ? `${v}…` : v);
const kTokens = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const nrm = (v) => (v ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const state = {
  index: null,
  fams: [],
  byId: new Map(),
  details: new Map(), // session id -> detail (or a pending promise)
  sel: null, // { id, from }
  zoom: null, // { id, from, to, cmp }
  ancOpen: false,
  openProjects: new Set(),
  stopped: false,
};

// The server's token, from the URL it opened the page with (see server.mjs).
const TOKEN = new URLSearchParams(location.search).get('t') ?? '';

async function getJSON(url) {
  const r = await fetch(url, { cache: 'no-store', headers: { 'X-Hindsight-Token': TOKEN } });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

// ---------- data ----------

function setIndex(index) {
  state.index = index;
  state.fams = families(index);
  state.byId = new Map(index.sessions.map((s) => [s.id, s]));
  if (state.sel && !state.byId.has(state.sel.id)) state.sel = null;
  if (state.zoom && !state.byId.has(state.zoom.id)) state.zoom = null;
  if (!state.sel && state.fams.length) {
    state.sel = { id: startSession(state.fams, new URLSearchParams(location.search).get('session')), from: null };
  }
}

const famOf = (id) => state.fams.find((f) => f.members.some((s) => s.id === id)) ?? null;
const projectOf = (key) => state.index.projects.find((p) => p.key === key);

// Detail for every session in a family: the column layout needs each session's turns.
async function loadDetails(fam) {
  await Promise.all(fam.members.map(async (s) => {
    if (state.details.has(s.id)) return;
    const d = await getJSON(`/api/session/${encodeURIComponent(s.id)}`);
    state.details.set(s.id, d);
  }));
}

// A session whose end or turn count changed has a stale detail.
function invalidate(prev, next) {
  const old = new Map(prev.sessions.map((s) => [s.id, s]));
  for (const s of next.sessions) {
    const o = old.get(s.id);
    if (!o || o.end !== s.end || o.turnCount !== s.turnCount || JSON.stringify(o.totals) !== JSON.stringify(s.totals)) {
      state.details.delete(s.id);
    }
  }
}

const signature = (index) => JSON.stringify(index.sessions.map((s) => [s.id, s.end, s.turnCount, s.totals, s.name, s.parent]));

async function poll() {
  try {
    const next = await getJSON('/api/index');
    if (state.stopped) { state.stopped = false; $('banner').hidden = true; }
    if (signature(next) === signature(state.index)) return;
    invalidate(state.index, next);
    setIndex(next);
    await render();
  } catch {
    state.stopped = true;
    const b = $('banner');
    b.textContent = 'hindsight has stopped, so this page no longer updates. Run it again to reconnect.';
    b.hidden = false;
  }
}

// ---------- header and warnings ----------

function renderHeader() {
  const ix = state.index;
  const forks = ix.sessions.filter((s) => s.parent?.kind === 'fork').length;
  const multi = state.fams.filter((f) => f.members.length > 1).length;
  $('summary').textContent = `${plural(ix.sessions.length, 'session')} in ${plural(ix.projects.length, 'project')} · ${plural(forks, 'fork')} · ${plural(multi, 'family', 'families')} with forks or continuations`;
  $('configdir').textContent = ix.configDir;
  $('configdir').title = ix.configDir;
  const w = $('warnbtn');
  w.hidden = !ix.warnings.length;
  w.textContent = `${plural(ix.warnings.length, 'format warning')}`;
}

function renderWarnings() {
  const ws = state.index.warnings;
  $('warnings').innerHTML = `<h2>Format warnings</h2>
    <p class="meta">Claude Code's transcript format is internal and changes between releases. These lines weren't understood; everything else still shows.</p>
    <table><thead><tr><th>Session</th><th>Code</th><th>Detail</th></tr></thead><tbody>${ws.map((w) => `<tr><td><button class="link mono" data-pick="${esc(w.sessionId)}">${esc(short(w.sessionId))}</button></td><td class="mono">${esc(w.code)}</td><td>${esc(w.detail)}</td></tr>`).join('')}</tbody></table>`;
}

// ---------- rail ----------

function renderRail() {
  const selFam = state.sel && famOf(state.sel.id);
  if (selFam) state.openProjects.add(selFam.projectKey);
  const groups = new Map(state.index.projects.map((p) => [p.key, []]));
  for (const f of state.fams) {
    if (!groups.has(f.projectKey)) groups.set(f.projectKey, []);
    groups.get(f.projectKey).push(f);
  }
  const html = [];
  for (const [key, fams] of groups) {
    if (!fams.length) continue;
    const p = projectOf(key);
    const name = p?.cwd ? p.cwd.split(/[\\/]/).filter(Boolean).pop() : key;
    const n = fams.reduce((m, f) => m + f.members.length, 0);
    const rows = [];
    for (const f of fams) {
      const walk = (s, pre, last, depth) => {
        const g = depth ? `${pre}${last ? '└─ ' : '├─ '}` : '● ';
        const counts = depth ? '' : familyCounts(f);
        rows.push(`<button class="row ${s.id === state.sel?.id ? 'on' : ''} ${depth ? '' : 'fr'}" data-pick="${esc(s.id)}" title="${esc(label(s))}"><span class="glyph">${esc(g)}</span><span class="lbl">${esc(label(s))}</span><span class="counts">${counts}</span></button>`);
        const kids = f.kids.get(s.id) ?? [];
        kids.forEach((c, i) => walk(c, depth ? pre + (last ? '   ' : '│  ') : '', i === kids.length - 1, depth + 1));
      };
      walk(f.root, '', true, 0);
    }
    html.push(`<details data-p="${esc(key)}" ${state.openProjects.has(key) ? 'open' : ''}><summary title="${esc(p?.cwd ?? key)}"><span class="lbl">${esc(name)}</span><span class="meta">${n}</span></summary>${rows.join('')}</details>`);
  }
  $('rail').innerHTML = html.join('') || '<p class="meta" style="padding:12px">No sessions.</p>';
}

function familyCounts(f) {
  const forks = f.members.filter((s) => s.parent?.kind === 'fork' && s !== f.root).length;
  const rewinds = f.members.reduce((m, s) => m + s.totals.rewinds, 0);
  return [forks ? `${forks} ⑂` : '', rewinds ? `${rewinds} ↺` : ''].filter(Boolean).join(' · ');
}

// ---------- timeline ----------

// What a card's chips say, and their classes; chips() renders them, cardHeight() sizes for them.
function chipList(st) {
  const c = [];
  if (st.rewinds) c.push(['chip rwc', `↺ ${plural(st.rewinds, 'rewind')}`]);
  if (st.compactions) c.push(['chip cpc', `▤ compacted${st.compactions > 1 ? ` ×${st.compactions}` : ''}`]);
  if (st.commits) c.push(['chip c', plural(st.commits, 'commit')]);
  if (st.pushes) c.push(['chip c', plural(st.pushes, 'push', 'pushes')]);
  if (st.files) c.push(['chip', plural(st.files, 'file')]);
  if (st.branches.length) c.push(['chip mono', st.branches.join(' → ').slice(0, 44)]);
  return c;
}

function chips(st) {
  const c = chipList(st).map(([cls, text]) => `<span class="${cls}">${esc(text)}</span>`);
  return c.length ? `<div class="chips">${c.join('')}</div>` : '';
}

// Absolute layout needs each card's height up front: estimate it from what the card shows.
function cardHeight(title, from, g) {
  const titleLines = title ? Math.min(2, Math.ceil(title.length / 28)) : 0;
  const rows = chipRows(chipList(g).map(([, text]) => text));
  return 22 + titleLines * 19 + (from ? 20 : 0) + 18 + 17 + rows * 23;
}

function timeline(fam) {
  const lane = lanes(fam);
  const nLanes = Math.max(...lane.values()) + 1;
  const lx = (s) => P + lane.get(s.id) * (LW + GX);
  const latest = fam.members.reduce((m, s) => ((s.end ?? '') > (m.end ?? '') ? s : m));
  const cards = [];
  const links = [];
  const dots = [];
  let maxY = 0;

  // Draws a session's column from y0 down; returns nothing. Forks recurse into their own lanes.
  const place = (s, y0) => {
    const d = state.details.get(s.id);
    const { segments: segs, splits } = segments(s, d, fam);
    const x = lx(s);
    const cx = x + LW / 2;
    const placed = [];
    let y = y0;
    const from = splitText(s);
    segs.forEach((g, i) => {
      const first = i === 0;
      const h = Math.max(cardHeight(first ? label(s) : null, first && from, g), 34 + Math.min(g.turns, 40) * 7);
      const on = state.sel?.id === s.id && (state.sel.from === null || state.sel.from === g.from);
      cards.push(`<div class="seg ${on ? 'on' : ''}" data-sel="${esc(s.id)}" data-from="${g.from}" role="button" tabindex="0"
        aria-label="${esc(label(s))}: turns ${g.from} to ${g.to}" style="left:${x}px;top:${y}px;width:${LW}px;height:${h}px"
        title="${g.outputTokens ? `≈ ${kTokens(g.outputTokens)} output tokens · ` : ''}Click to select">
        ${first ? `<b>${esc(capped(label(s)))}</b>` : ''}${first && from ? `<div class="from">${esc(from)}</div>` : ''}
        <div class="k">${plural(g.turns, 'turn')} ${g.kind}</div><div class="when">${esc(span(g.start, g.end))}</div>${chips(g)}</div>`);
      placed.push({ y, h });
      y += h + G;
    });

    const cont = continuationOf(fam, s.id);
    let endY = y;
    if (cont) {
      // Not a branch: the conversation goes on in a new file, in the same column.
      const py = y;
      cards.push(`<div class="contpill" style="left:${cx - 100}px;top:${py}px">Continued in a new session</div>`);
      if (placed.length) {
        const lastCard = placed[placed.length - 1];
        links.push(`<path d="M${cx} ${lastCard.y + lastCard.h}V${py}" class="ln"/>`);
      }
      links.push(`<path d="M${cx} ${py + 26}V${py + 26 + G}" class="ln"/>`);
      endY = place(cont, py + 26 + G);
    } else {
      const on = state.sel?.id === s.id && state.sel.from === 'end';
      const ques = s.last.endsOnQuestion && s.last.assistantTail;
      cards.push(`<div class="seg end ${on ? 'on' : ''}" data-sel="${esc(s.id)}" data-from="end" role="button" tabindex="0"
        aria-label="${esc(label(s))}: outcome" style="left:${x}px;top:${y}px;width:${LW}px;height:${EH}px">
        ${!segs.length ? `<b>${esc(label(s))}</b>` : ''}
        <div class="k">${s.id === latest.id ? '<span class="tag t-root">latest</span>' : ''}Last active ${esc(fmtT(s.end))}</div>
        ${ques ? `<div class="q">Left on a question: “…${esc(s.last.assistantTail.slice(-110).trimStart())}”</div>`
          : s.last.prompt ? `<div class="lastp">Last prompt: “${esc(clip(s.last.prompt, 90))}”</div>`
            : `<div class="lastp">${s.parent ? 'No turns after forking' : 'No turns'}</div>`}
        <div class="when">${plural(s.turnCount, 'turn')} · ${plural(s.totals.commits, 'commit')} · ${plural(s.totals.files, 'file')}</div></div>`);
      if (placed.length) {
        const lastCard = placed[placed.length - 1];
        links.push(`<path d="M${cx} ${lastCard.y + lastCard.h}V${y}" class="ln"/>`);
      }
      endY = y + EH;
    }
    for (let i = 0; i < placed.length - 1; i++) {
      links.push(`<path d="M${cx} ${placed[i].y + placed[i].h}V${placed[i + 1].y}" class="ln"/>`);
    }
    maxY = Math.max(maxY, endY);

    // Forks leave from a coral dot in the gap after the card where they split.
    const splitY = (after) => (after < 0 || !placed.length ? y0 - G / 2 : placed[after].y + placed[after].h + G / 2);
    for (const sp of splits) {
      const c = state.byId.get(sp.id);
      const sy = splitY(sp.after);
      const tx = lx(c) + LW / 2;
      const top = sy + 26;
      links.push(`<path d="M${cx} ${sy}H${tx - 12}Q${tx} ${sy} ${tx} ${sy + 12}V${top}" class="ln"/>`);
      dots.push(`<circle cx="${cx}" cy="${sy}" r="6" fill="var(--coral)" stroke="var(--bg)" stroke-width="2"/>`);
      maxY = Math.max(maxY, place(c, top));
    }
    return endY;
  };

  const rx = lx(fam.root) + LW / 2;
  const r0 = P + 26 + G;
  links.push(`<path d="M${rx} ${P + 26}V${r0}" class="ln"/>`);
  cards.push(`<div class="startpill" style="left:${rx - 60}px;top:${P}px">Session start</div>`);
  place(fam.root, r0);
  const W = P * 2 + nLanes * (LW + GX) - GX;
  const H = maxY + P;
  return `<div class="stage"><div class="lin"><div class="zin-wrap" style="position:relative;width:${W}px;height:${H}px">
    <svg width="${W}" height="${H}" aria-hidden="true">${links.join('')}</svg>${cards.join('')}
    <svg width="${W}" height="${H}" style="z-index:1" aria-hidden="true">${dots.join('')}</svg></div></div></div>
    <p class="meta legend">Read top to bottom. Each fork leaves its parent at the coral dot where it split.
    <b>↻ Redo fork</b>: likely, from matching prompts. <b>↺ Rewind</b> and <b>▤ compacted</b>: confirmed from the transcript.
    Click a card to show it in the panel, then zoom in from there.</p>`;
}

// ---------- zoom ----------

function turnRow(t, cls, maxTok) {
  const ch = [
    t.commits ? `<span class="chip c">${plural(t.commits, 'commit')}</span>` : '',
    t.pushes ? `<span class="chip c">${plural(t.pushes, 'push', 'pushes')}</span>` : '',
    t.branchChange ? `<span class="chip mono">→ ${esc(t.branchChange)}</span>` : '',
    ...(t.files ?? []).slice(0, 4).map((f) => `<span class="chip mono" title="${esc(f)}">${esc(f.split(/[\\/]/).pop())}</span>`),
    (t.files ?? []).length > 4 ? `<span class="chip">+${t.files.length - 4} files</span>` : '',
  ].join('');
  const tok = t.outputTokens ?? 0;
  return `<div class="turn ${cls}" id="t-${t.turn}"><span class="tn">${t.turn}</span><div class="tb">
    <div class="tt"><span>${esc(fmtT(t.ts))}</span>${tok ? `<span class="tokbar" style="--w:${(tok / maxTok).toFixed(2)}"></span><span>${kTokens(tok)} tokens</span>` : ''}</div>
    <p>${esc(t.prompt)}${t.truncated ? '…' : ''}</p>${ch ? `<div class="chips">${ch}</div>` : ''}</div></div>`;
}

function chainOf(s) {
  const chain = [];
  let c = s.parent && !s.parent.missing ? state.byId.get(s.parent.id) : null;
  while (c) {
    chain.unshift(c);
    c = c.parent && !c.parent.missing ? state.byId.get(c.parent.id) : null;
  }
  return chain;
}

const crumbs = (chain, attr) => chain.map((c) => `<button class="link" ${attr}="${esc(c.id)}" title="${esc(label(c))}">${esc(clip(label(c), 26))}</button> ›`).join(' ') || 'Root session';

function zoomView(fam) {
  const s = state.byId.get(state.zoom.id);
  const d = state.details.get(s.id);
  if (state.zoom.cmp) return compareView(s, fam);
  const chain = chainOf(s);
  const turns = d.turns;
  const first = turns[0]?.turn ?? (s.parent?.afterTurn ?? 0) + 1;
  const forks = forksLaterFirst(fam, s.id).sort((a, b) => a.parent.afterTurn - b.parent.afterTurn);
  const cont = continuationOf(fam, s.id);
  const maxTok = Math.max(1, ...turns.map((t) => t.outputTokens));
  const cmpBtn = (attr) => `<button class="btn" ${attr}>Compare side by side</button>`;
  const forkRow = (k) => `<div class="mark"><span class="dot"></span><div class="frow"><button class="fbtn" data-zoom="${esc(k.id)}">
    <span class="k">${k.parent.redo ? '↻ Redo fork' : 'Forked here'}</span> <b>${esc(label(k).slice(0, 60))}</b>
    <span class="meta">${k.parent.redo ? `${esc(splitText(k))} · ` : ''}${plural(k.turnCount, 'turn')} · ${esc(k.start ? fmtD(k.start) : '')}</span></button>
    ${k.parent.redo ? cmpBtn(`data-cmpf="${esc(k.id)}"`) : ''}</div></div>`;
  const rwRow = (r, j) => `<div class="mark rw"><span class="dot"></span><div class="frow"><div class="rwbox"><span class="k">↺ Rewound here</span>
    ${plural(r.discarded.length, 'turn')} discarded${r.commits ? ` · ${plural(r.commits, 'commit')}` : ''}${r.files ? ` · ${plural(r.files, 'file')}` : ''}
    ${r.discarded[0] ? `<span class="meta">· “${esc(r.discarded[0].prompt.slice(0, 60))}”</span>` : ''}</div>${r.discarded.length ? cmpBtn(`data-cmpr="${j}"`) : ''}</div></div>`;
  const cpRow = (c) => `<div class="mark cp"><span class="dot"></span><div class="frow"><div class="cpbox"><span class="k">▤ Compacted here</span>
    · ${esc(c.trigger ?? 'unknown')}${c.preTokens != null ? ` · ${kTokens(c.preTokens)} → ${kTokens(c.postTokens ?? 0)} tokens` : ''}</div></div></div>`;

  const rows = [];
  const inh = d.inherited;
  if (inh.length) {
    const src = state.byId.get(inh[inh.length - 1].sessionId);
    rows.push(`<div class="ancbar"><button class="btn" data-anc>${state.ancOpen ? 'Hide' : 'Show'} ${plural(inh.length, 'earlier turn')} inherited from ${esc(src ? label(src).slice(0, 40) : 'its parent')}</button></div>`);
    if (state.ancOpen) {
      let prev = null;
      for (const t of inh) {
        if (t.sessionId !== prev) {
          const from = state.byId.get(t.sessionId);
          rows.push(`<div class="from-s">From ${from ? `<button class="link" data-zoom="${esc(from.id)}">${esc(label(from).slice(0, 50))}</button>` : 'a session not on disk'} <span class="mono">${esc(short(t.sessionId))}</span></div>`);
          prev = t.sessionId;
        }
        rows.push(turnRow({ ...t, files: [], commits: 0, pushes: 0, outputTokens: 0 }, 'anc', 1));
      }
    }
  }
  if (s.parent?.missing) {
    rows.push(`<div class="mark here"><span class="dot"></span><div class="meta">Forked from ${esc(short(s.parent.id))}, which is no longer on disk</div></div>`);
  } else if (s.parent?.kind === 'continuation') {
    rows.push(`<div class="mark here"><span class="dot"></span><div class="meta">The conversation continued here from <button class="link" data-zoom="${esc(s.parent.id)}">${esc(label(state.byId.get(s.parent.id)).slice(0, 50))}</button>, after turn ${s.parent.afterTurn}</div></div>`);
  } else if (s.parent) {
    rows.push(`<div class="mark here"><span class="dot"></span><div class="frow"><span class="meta">This session forked here, after turn ${s.parent.afterTurn} of the conversation${s.parent.redo ? `, and ${esc(splitText(s))}` : ''}</span>
      ${s.parent.redo ? cmpBtn(`data-cmpf="${esc(s.id)}"`) : ''}</div></div>`);
  }
  // Marks that come before any own turn.
  forks.filter((k) => k.parent.afterTurn < first).forEach((k) => rows.push(forkRow(k)));
  d.rewinds.forEach((r, j) => { if (r.afterTurn + 1 < first) rows.push(rwRow(r, j)); });

  const inZoom = (t) => t.turn >= state.zoom.from && t.turn <= state.zoom.to;
  for (const t of turns) {
    d.rewinds.forEach((r, j) => { if (r.afterTurn + 1 === t.turn && t.turn >= first) rows.push(rwRow(r, j)); });
    if (t.turn > first) forks.filter((k) => k.parent.afterTurn === t.turn - 1).forEach((k) => rows.push(forkRow(k)));
    rows.push(turnRow(t, inZoom(t) ? 'hit' : '', maxTok));
    d.compactions.filter((c) => c.afterTurn === t.turn).forEach((c) => rows.push(cpRow(c)));
  }
  const last = turns[turns.length - 1]?.turn ?? first - 1;
  d.rewinds.forEach((r, j) => { if (r.afterTurn + 1 > last && r.afterTurn + 1 >= first) rows.push(rwRow(r, j)); });
  forks.filter((k) => k.parent.afterTurn >= last && k.parent.afterTurn >= first).forEach((k) => rows.push(forkRow(k)));
  if (cont) {
    rows.push(`<div class="mark cont"><span class="dot"></span><div class="frow"><button class="fbtn cont" data-zoom="${esc(cont.id)}"><span class="k">Continued in a new session</span> <b>${esc(label(cont).slice(0, 60))}</b> <span class="meta">${plural(cont.turnCount, 'turn')}</span></button></div></div>`);
  } else {
    const ques = s.last.endsOnQuestion && s.last.assistantTail;
    rows.push(`<div class="turn endrow"><span class="tn">■</span><div class="tb"><div class="tt">Last active ${esc(fmtT(s.end))}</div>${ques ? `<p class="q">Left on a question: “…${esc(s.last.assistantTail.trimStart())}”</p>` : ''}</div></div>`);
  }
  const t = s.totals;
  return `<div class="stage"><div class="zv">
    <div class="zhead"><button class="btn pri" data-zout>← Zoom out</button><div class="zt"><div class="crumbs">${crumbs(chain, 'data-zoom')}</div>
    <h3>${esc(s.name.custom ?? s.name.ai ?? turns[0]?.prompt ?? label(s))}</h3><div class="meta">${plural(s.turnCount, 'turn')} · ${plural(t.commits, 'commit')} · ${plural(t.pushes, 'push', 'pushes')} · ${plural(t.files, 'file')} · ${esc(span(turns[0]?.ts, turns[turns.length - 1]?.ts))}</div></div></div>
    <div class="turns">${rows.join('')}</div></div></div>`;
}

// ---------- compare ----------

function compareView(s, fam) {
  const cm = state.zoom.cmp;
  let L;
  let R;
  let badge;
  let base;
  const foot = (rows, extra) => `${plural(rows.length, 'turn')} · ${plural(rows.reduce((m, r) => m + (r.commits ?? 0), 0), 'commit')}${extra}`;
  if (cm.kind === 'fork') {
    const c = state.byId.get(cm.id);
    const p = state.byId.get(c.parent.id);
    base = c.parent.afterTurn;
    const pRows = state.details.get(p.id).turns.filter((t) => t.turn > base);
    const cRows = state.details.get(c.id).turns;
    badge = `<span class="tag t-likely">↻ Likely redo</span><span class="meta">The fork's first prompt matches the parent's turn ${base + 1}.</span>`;
    L = { h: 'Original', sub: label(p), id: p.id, rows: pRows, foot: foot(pRows, ` · last active ${fmtT(p.end)}`) };
    R = { h: '↻ Redo fork', sub: label(c), id: c.id, rows: cRows, foot: foot(cRows, ` · last active ${fmtT(c.end)}`) };
  } else {
    const d = state.details.get(s.id);
    const r = d.rewinds[cm.i];
    base = r.afterTurn;
    const gone = r.discarded.map((t, k) => ({ turn: base + k + 1, ts: t.ts, prompt: t.prompt }));
    const kept = d.turns.filter((t) => t.turn > base);
    badge = `<span class="tag t-sure">↺ Confirmed rewind</span><span class="meta">The discarded turns are still in this session's transcript, off its active path.</span>`;
    L = { h: '↺ Rewound', sub: 'Discarded', rows: gone, foot: `${plural(gone.length, 'turn')} · ${plural(r.commits, 'commit')} · ${plural(r.files, 'file')} · discarded` };
    R = { h: 'Kept', sub: label(s), id: s.id, rows: kept, foot: foot(kept, ` · last active ${fmtT(s.end)}`) };
  }
  const bare = (w) => nrm(w).replace(/^[("'`]+|[)"'`.,;:!?]+$/g, '');
  const words = (v) => new Set(nrm(v).split(' ').map(bare));
  const Lw = words(L.rows[0]?.prompt);
  const Rw = words(R.rows[0]?.prompt);
  const diff = (t, other) => esc(t).split(/(\s+)/).map((w) => (w.trim() && !other.has(bare(w)) ? `<mark>${w}</mark>` : w)).join('');
  const cell = (r, k, other) => (r ? `<div class="cc"><div class="tt"><span class="tn2">${base + k + 1}</span>${esc(fmtT(r.ts))}${r.commits ? `<span class="chip c">${plural(r.commits, 'commit')}</span>` : ''}${r.files?.length ? `<span class="chip">${plural(r.files.length, 'file')}</span>` : ''}</div><p>${k === 0 ? diff(r.prompt, other) : esc(r.prompt)}</p></div>` : '<div class="cc none"></div>');
  const n = Math.max(L.rows.length, R.rows.length);
  const rows = Array.from({ length: n }, (_, k) => cell(L.rows[k], k, Rw) + cell(R.rows[k], k, Lw)).join('');
  const head = (c) => `<div class="ch">${c.id ? `<button class="link" data-zoom="${esc(c.id)}">${esc(c.h)}</button>` : esc(c.h)}<small>${esc(c.sub.slice(0, 60))}</small></div>`;
  return `<div class="stage"><div class="zv">
    <div class="zhead"><button class="btn pri" data-cmpx>← Back to turns</button><div class="zt"><div class="crumbs">${[...chainOf(s), s].map((c) => esc(clip(label(c), 26))).join(' › ')}</div>
    <h3>Turn ${base + 1}, two ways</h3><div>${badge}</div></div></div>
    <div class="cmp">${head(L)}${head(R)}${rows}<div class="cf">${esc(L.foot)}</div><div class="cf">${esc(R.foot)}</div></div>
    <p class="meta" style="padding:0 16px 14px">Highlighted words in the first row are the ones that differ between the two prompts.</p></div></div>`;
}

// ---------- detail panel ----------

function renderDetail() {
  const s = state.sel && state.byId.get(state.sel.id);
  if (!s) { $('detail').innerHTML = '<p class="meta">Select a session.</p>'; return; }
  const chain = chainOf(s);
  const fam = famOf(s.id);
  const kids = fam.kids.get(s.id) ?? [];
  const p = s.parent;
  const tags = [
    !p ? '<span class="tag t-root">root</span>' : '',
    p?.kind === 'fork' && p.redo ? '<span class="tag t-likely">↻ likely redo</span>' : '',
    p?.kind === 'fork' && !p.redo ? '<span class="tag t-plain">fork</span>' : '',
    p?.kind === 'continuation' ? '<span class="tag t-plain">continuation</span>' : '',
    p?.missing ? '<span class="tag t-plain">parent not on disk</span>' : '',
    s.totals.rewinds ? `<span class="tag t-sure">↺ ${plural(s.totals.rewinds, 'rewind')}</span>` : '',
    s.last.endsOnQuestion ? '<span class="tag t-q">left on a question</span>' : '',
  ].join('');
  const parent = p && !p.missing ? state.byId.get(p.id) : null;
  const fromTxt = !p ? '–' : p.missing ? `${short(p.id)} (not on disk)` : `${label(parent)} · after turn ${p.afterTurn}`;
  const proj = projectOf(s.projectKey);
  const dd = (l, v, cls = '') => `<dt>${l}</dt><dd class="${cls}" title="${esc(v)}">${esc(v)}</dd>`;
  const cmds = [['Resume', `claude --resume ${s.id}`], ['Fork again', `claude --resume ${s.id} --fork-session`]];
  const zoomed = state.zoom?.id === s.id;
  const warns = state.index.warnings.filter((w) => w.sessionId === s.id);
  // The index caps prompts at 200 characters; the detail, once loaded, has them in full.
  const d = state.details.get(s.id);
  const firstPrompt = d?.turns[0]?.prompt ?? capped(s.name.firstPrompt);
  const lastPrompt = d?.turns[d.turns.length - 1]?.prompt ?? capped(s.last.prompt);
  const title = s.name.custom ?? s.name.ai ?? firstPrompt ?? label(s);
  $('detail').innerHTML = `<div class="crumbs one">${crumbs(chain, 'data-pick')}</div>
    <h2 title="${esc(title)}">${esc(title)}</h2>
    <div class="tagrow">${tags || '<span class="meta">No flags</span>'}</div>
    <div class="zrow">${zoomed ? '<button class="btn" data-zout>← Zoom out to the timeline</button>' : '<button class="btn pri" data-zin>Zoom into turns →</button>'}</div>
    <div class="pl">${p ? 'First prompt after the fork' : 'First prompt'}</div><p class="pbox">${esc(firstPrompt ?? 'No prompts yet')}</p>
    <div class="pl">Last prompt</div><p class="pbox">${esc(lastPrompt ?? 'No prompts yet')}</p>
    <dl>${dd('Id', s.id, 'mono')}${dd('Project', proj?.cwd ?? s.projectKey)}${dd('Branch', s.branches.join(' → ') || '–', 'mono')}
    ${dd('Started', fmtT(s.start))}${dd('Last active', fmtT(s.end))}${dd('Turns', `${s.turnCount}${p ? ' after the split' : ''}`)}
    ${dd('Forked from', fromTxt)}${dd('Forks off it', kids.length ? kids.map((c) => short(c.id)).join(', ') : 'none')}</dl>
    <div class="meta">Run in ${esc(s.cwds[0] ?? proj?.cwd ?? 'the project folder')}:</div>
    ${cmds.map(([l, c]) => `<div class="meta cmdl">${l}</div><div class="cmd"><code>${esc(c)}</code><button class="btn" data-copy="${esc(c)}">Copy</button></div>`).join('')}
    ${warns.length ? `<p class="dwarn">${plural(warns.length, 'format warning')} in this session: ${warns.map((w) => esc(`${w.code} (${w.detail})`)).join(', ')}</p>` : ''}`;
}

// ---------- render ----------

async function render() {
  renderHeader();
  renderRail();
  const s = state.sel && state.byId.get(state.sel.id);
  if (!s) {
    $('view').innerHTML = `<div class="empty">No Claude Code sessions in ${esc(state.index.configDir)}.</div>`;
    renderDetail();
    return;
  }
  const fam = famOf(s.id);
  renderDetail();
  if (fam.members.some((m) => !state.details.has(m.id))) {
    $('view').innerHTML = '<div class="empty">Loading…</div>';
    await loadDetails(fam);
    renderDetail();
  }
  const lin = document.querySelector('.lin');
  const keep = lin && render.fam === fam.root.id ? [lin.scrollTop, lin.scrollLeft] : null;
  $('view').innerHTML = state.zoom ? zoomView(fam) : timeline(fam);
  render.fam = fam.root.id;
  const lin2 = document.querySelector('.lin');
  if (lin2 && keep) [lin2.scrollTop, lin2.scrollLeft] = keep;
  if (!$('warnings').hidden) renderWarnings();
}

function pick(id) {
  if (!state.byId.has(id)) return;
  state.zoom = null;
  state.sel = { id, from: null };
  return render();
}

async function zoomTo(id, from, el) {
  const s = state.byId.get(id);
  if (!s) return;
  const go = async () => {
    state.sel = { id, from: state.sel?.id === id ? state.sel.from : null };
    const fam = famOf(id);
    await loadDetails(fam);
    const { segments: segs } = segments(s, state.details.get(id), fam);
    const seg = segs.find((g) => g.from === from) ?? (from === 'end' ? segs[segs.length - 1] : null);
    state.zoom = { id, from: seg?.from ?? -1, to: seg?.to ?? -1, cmp: null };
    state.ancOpen = false;
    await render();
    const v = document.querySelector('.zv');
    const t = seg && document.getElementById(`t-${seg.from}`);
    if (v && t) v.scrollTop = Math.max(0, t.offsetTop - 90);
    if (v && !reducedMotion()) v.classList.add('zin');
  };
  const box = document.querySelector('.lin .zin-wrap');
  if (el && box && !reducedMotion() && !state.zoom) {
    const r = el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    box.style.transformOrigin = `${r.left - b.left + r.width / 2}px ${r.top - b.top + r.height / 2}px`;
    box.classList.add('zooming');
    setTimeout(go, 260);
  } else {
    await go();
  }
}

function zoomOut() {
  if (!state.zoom) return;
  const z = state.zoom;
  const v = document.querySelector('.zv');
  const go = async () => {
    state.zoom = null;
    await render();
    const card = document.querySelector(`.seg[data-sel="${CSS.escape(z.id)}"][data-from="${z.from}"]`) ?? document.querySelector(`.seg[data-sel="${CSS.escape(z.id)}"]`);
    const lin = document.querySelector('.lin');
    const w = document.querySelector('.lin .zin-wrap');
    if (card && lin) {
      lin.scrollTop = Math.max(0, card.offsetTop - 120);
      lin.scrollLeft = Math.max(0, card.offsetLeft - 60);
      card.focus({ preventScroll: true });
    }
    if (card && w && !reducedMotion()) {
      w.style.transformOrigin = `${card.offsetLeft + card.offsetWidth / 2}px ${card.offsetTop + card.offsetHeight / 2}px`;
      w.classList.add('zback');
    }
  };
  if (v && !reducedMotion()) { v.classList.remove('zin'); v.classList.add('zaway'); setTimeout(go, 200); } else go();
}

function selectCard(el) {
  const from = el.dataset.from === 'end' ? 'end' : Number(el.dataset.from);
  state.sel = { id: el.dataset.sel, from };
  renderRail();
  renderDetail();
  document.querySelectorAll('.seg.on').forEach((n) => n.classList.remove('on'));
  el.classList.add('on');
}

// ---------- events ----------

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-pick],[data-sel],[data-zoom],[data-zin],[data-zout],[data-anc],[data-cmpf],[data-cmpr],[data-cmpx],[data-copy],#warnbtn');
  if (!t) return;
  const ds = t.dataset;
  if (t.id === 'warnbtn') {
    const w = $('warnings');
    w.hidden = !w.hidden;
    if (!w.hidden) { renderWarnings(); w.scrollIntoView({ behavior: 'smooth' }); }
    return;
  }
  if (ds.cmpf !== undefined || ds.cmpr !== undefined || ds.cmpx !== undefined) {
    state.zoom.cmp = ds.cmpf ? { kind: 'fork', id: ds.cmpf } : ds.cmpr !== undefined ? { kind: 'rewind', i: Number(ds.cmpr) } : null;
    render().then(() => { const v = document.querySelector('.zv'); if (v) v.scrollTop = 0; });
    return;
  }
  if (ds.sel) { selectCard(t); return; }
  if (ds.zin !== undefined) {
    const { id, from } = state.sel;
    const el = document.querySelector(`.seg[data-sel="${CSS.escape(id)}"][data-from="${from}"]`) ?? document.querySelector(`.seg[data-sel="${CSS.escape(id)}"]`);
    zoomTo(id, from ?? null, el);
    return;
  }
  if (ds.zoom) { state.sel = { id: ds.zoom, from: null }; state.zoom = null; zoomTo(ds.zoom, null); return; }
  if (ds.zout !== undefined) { zoomOut(); return; }
  if (ds.anc !== undefined) {
    state.ancOpen = !state.ancOpen;
    const v = document.querySelector('.zv');
    const st = v ? v.scrollTop : 0;
    render().then(() => { const v2 = document.querySelector('.zv'); if (v2) v2.scrollTop = st; });
    return;
  }
  if (ds.copy) {
    const c = ds.copy;
    (navigator.clipboard ? navigator.clipboard.writeText(c) : Promise.reject()).then(
      () => { t.textContent = 'Copied'; },
      () => { t.textContent = 'Select it'; },
    );
    setTimeout(() => { t.textContent = 'Copy'; }, 1400);
    return;
  }
  if (ds.pick) pick(ds.pick);
});

document.addEventListener('toggle', (e) => {
  const d = e.target;
  if (d.dataset?.p === undefined) return;
  if (d.open) state.openProjects.add(d.dataset.p);
  else state.openProjects.delete(d.dataset.p);
}, true);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.zoom) {
    if (state.zoom.cmp) { state.zoom.cmp = null; render(); } else zoomOut();
    return;
  }
  const card = e.target.closest?.('[data-sel]');
  if (card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); selectCard(card); }
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

// ---------- start ----------

try {
  setIndex(await getJSON('/api/index'));
  await render();
} catch (err) {
  $('view').innerHTML = `<div class="empty">Couldn't read your sessions: ${esc(err.message)}</div>`;
}
setInterval(poll, POLL_MS);
