// The hindsight page: project rail, split timeline, detail panel, zoom and compare.
// Reads only the data contract from the local server. Every piece of text from a transcript is
// escaped before it reaches the page.

import { families, label, splitText, forksLaterFirst, continuationOf, startSession, chipRows, lineage, inLineage, railFilter, RAIL_FILTERS, rescale, layout, LW, minimap, turnScale, isQuiet } from './model.js';

const POLL_MS = 30_000;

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
  sel: null, // { id }
  zoom: null, // { id, cmp }
  ancOpen: false,
  openProjects: new Set(),
  q: '', // rail search
  on: new Set(), // active rail filters
  showQuiet: false, // show single-turn sessions on their own (isQuiet), hidden by default
  scale: 1, // timeline Scale, 0.5 to 1.5
  turnsScroll: 0, // where the turn list was when Compare opened
  mapW: 180, // the minimap side strip's width, set by dragging its edge
  mapHover: null, // { s, t }: the turn under the pointer in the turn list
  mapHelp: false, // the minimap's legend is open
  stopped: false,
};

// The header's height (plus the stopped banner when it shows) for the layout in style.css, which
// fills the window below it. Measured because the header wraps on narrow windows.
const measureHead = () => document.documentElement.style.setProperty('--head-h',
  `${document.querySelector('header').getBoundingClientRect().height + $('banner').getBoundingClientRect().height}px`);
const headObserver = new ResizeObserver(measureHead);
headObserver.observe(document.querySelector('header'));
headObserver.observe($('banner'));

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
    // The session in the URL, else the newest that isn't hidden as single-turn.
    const wanted = new URLSearchParams(location.search).get('session');
    const shown = state.fams.filter((f) => !isQuiet(f));
    state.sel = { id: startSession(wanted && state.byId.has(wanted) ? state.fams : shown.length ? shown : state.fams, wanted) };
  }
}

const famOf = (id) => state.fams.find((f) => f.members.some((s) => s.id === id)) ?? null;

// The session the page was opened on (from /hindsight:hindsight), which is never hidden.
const OPENED_ON = new URLSearchParams(location.search).get('session');
// Families hidden from the rail: single-turn sessions on their own, unless shown, selected, or the
// one the page opened on.
const hiddenQuiet = () => (state.showQuiet ? [] : state.fams.filter((f) => isQuiet(f) && f.root.id !== state.sel?.id && f.root.id !== OPENED_ON));
const railFams = () => { const hide = new Set(hiddenQuiet()); return state.fams.filter((f) => !hide.has(f)); };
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
  const quiet = state.fams.filter(isQuiet).length;
  const hidden = hiddenQuiet().length;
  const toggle = !quiet ? ''
    : hidden ? ` · <button class="link" data-quiet title="Sessions on their own with one turn or none">${plural(hidden, 'single-turn session')} hidden · Show</button>`
      : ` · <button class="link" data-quiet>Hide ${plural(quiet, 'single-turn session')}</button>`;
  $('summary').innerHTML = `${plural(ix.sessions.length, 'session')} in ${plural(ix.projects.length, 'project')} · ${plural(forks, 'fork')} · ${plural(multi, 'family', 'families')} with forks or continuations${toggle}`;
  $('configdir').textContent = ix.configDir;
  $('configdir').title = ix.configDir;
  const w = $('warnbtn');
  w.hidden = !ix.warnings.length;
  w.textContent = `${plural(ix.warnings.length, 'format warning')}`;
}

function renderWarnings() {
  const ws = state.index.warnings;
  $('warnings').innerHTML = `<div class="whead"><h2>Format warnings</h2><button class="btn" data-wclose>Close</button></div>
    <p class="meta">Claude Code's transcript format is internal and changes between releases. These lines weren't understood; everything else still shows.</p>
    <table><thead><tr><th>Session</th><th>Code</th><th>Detail</th></tr></thead><tbody>${ws.map((w) => `<tr><td><button class="link mono" data-pick="${esc(w.sessionId)}">${esc(short(w.sessionId))}</button></td><td class="mono">${esc(w.code)}</td><td>${esc(w.detail)}</td></tr>`).join('')}</tbody></table>`;
}

// ---------- rail ----------

const projectName = (key) => {
  const p = projectOf(key);
  return p?.cwd ? p.cwd.split(/[\\/]/).filter(Boolean).pop() : key;
};

// Escapes text and marks the first case-insensitive match of q in it.
function markMatch(text, q) {
  const i = q ? text.toLowerCase().indexOf(q) : -1;
  if (i < 0) return esc(text);
  return `${esc(text.slice(0, i))}<mark>${esc(text.slice(i, i + q.length))}</mark>${esc(text.slice(i + q.length))}`;
}

function renderRail() {
  const selFam = state.sel && famOf(state.sel.id);
  if (selFam) state.openProjects.add(selFam.projectKey);
  const q = state.q.trim().toLowerCase();
  const active = Boolean(q) || state.on.size > 0;
  const { hits, fams } = railFilter(railFams(), projectName, state.q, state.on);
  const groups = new Map(state.index.projects.map((p) => [p.key, []]));
  for (const f of active ? fams : railFams()) {
    if (!groups.has(f.projectKey)) groups.set(f.projectKey, []);
    groups.get(f.projectKey).push(f);
  }
  const html = [];
  for (const [key, fams] of groups) {
    if (!fams.length) continue;
    const p = projectOf(key);
    const n = fams.reduce((m, f) => m + f.members.filter((s) => !active || hits.has(s.id)).length, 0);
    const rows = [];
    for (const f of fams) {
      const walk = (s, pre, last, depth) => {
        const g = depth ? `${pre}${last ? '└─ ' : '├─ '}` : '● ';
        const counts = depth ? '' : familyCounts(f);
        // While filtering, sessions that don't match stay as dimmed context so the tree still reads.
        const dim = active && !hits.has(s.id) ? 'dim' : '';
        rows.push(`<button class="row ${s.id === state.sel?.id ? 'on' : ''} ${depth ? '' : 'fr'} ${dim}" data-pick="${esc(s.id)}" title="${esc(label(s))}"><span class="glyph">${esc(g)}</span><span class="lbl">${markMatch(label(s), q)}</span><span class="counts">${counts}</span></button>`);
        const kids = f.kids.get(s.id) ?? [];
        kids.forEach((c, i) => walk(c, depth ? pre + (last ? '   ' : '│  ') : '', i === kids.length - 1, depth + 1));
      };
      walk(f.root, '', true, 0);
    }
    const open = active || state.openProjects.has(key);
    html.push(`<details data-p="${esc(key)}" ${open ? 'open' : ''}><summary title="${esc(p?.cwd ?? key)}"><span class="lbl">${markMatch(projectName(key), q)}</span><span class="meta">${n}</span></summary>${rows.join('')}</details>`);
  }
  $('raillist').innerHTML = html.join('') || `<p class="meta" style="padding:12px">${active ? 'No sessions match.' : 'No sessions.'}</p>`;
  renderFilters(active, hits.size);
}

// The Filter menu (with how many sessions each filter would leave), the active filters as removable
// pills, and the match count.
function renderFilters(active, nHits) {
  const count = (key) => railFilter(railFams(), projectName, state.q, new Set([...state.on, key])).hits.size;
  $('fmenu').innerHTML = RAIL_FILTERS.map((f) => `<label><input type="checkbox" data-f="${f.key}" ${state.on.has(f.key) ? 'checked' : ''}>${esc(f.label)}<span class="n">${count(f.key)}</span></label>`).join('');
  $('fbtn').innerHTML = `Filter${state.on.size ? `<span class="badge">${state.on.size}</span>` : ''} ▾`;
  const pills = RAIL_FILTERS.filter((f) => state.on.has(f.key))
    .map((f) => `<button class="fpill" data-foff="${f.key}" aria-label="Remove filter ${esc(f.label)}">${esc(f.label)} ✕</button>`).join('');
  $('fstate').innerHTML = active
    ? `${pills ? `<div class="fpills">${pills}</div>` : ''}<div class="fcount"><span>${nHits} of ${plural(state.index.sessions.length, 'session')}</span><button class="link" data-fclear>Clear</button></div>`
    : '';
}

function toggleMenu(open) {
  $('fmenu').hidden = !open;
  $('fbtn').setAttribute('aria-expanded', String(open));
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
  const latest = fam.members.reduce((m, s) => ((s.end ?? '') > (m.end ?? '') ? s : m));
  const line = state.sel ? lineage(fam, state.sel.id) : new Map();
  const { W, H, items, links: paths, dots: splitDots } = layout(fam, (id) => state.details.get(id),
    (s, g, first) => cardHeight(first ? label(s) : null, first && splitText(s), g));
  const cards = items.map((it) => {
    const s = it.s;
    if (it.type === 'start') return `<div class="startpill" style="left:${it.x}px;top:${it.y}px">Session start</div>`;
    if (it.type === 'cont') return `<div class="contpill" style="left:${it.x}px;top:${it.y}px">Continued in a new session</div>`;
    if (it.type === 'seg') {
      const g = it.g;
      const from = it.first && splitText(s);
      return `<div class="seg ${inLineage(line, s.id, g.from) ? 'on' : ''}" data-sel="${esc(s.id)}" data-from="${g.from}" role="button" tabindex="0"
        aria-label="${esc(label(s))}: turns ${g.from} to ${g.to}" style="left:${it.x}px;top:${it.y}px;width:${LW}px;height:${it.h}px"
        title="${g.outputTokens ? `≈ ${kTokens(g.outputTokens)} output tokens · ` : ''}Click to select, double-click to zoom in">
        ${it.first ? `<b>${esc(capped(label(s)))}</b>` : ''}${from ? `<div class="from">${esc(from)}</div>` : ''}
        <div class="k">${plural(g.turns, 'turn')} ${g.kind}</div><div class="when">${esc(span(g.start, g.end))}</div>${chips(g)}</div>`;
    }
    // The outcome card: last in its column, so it sizes to its content.
    const ques = s.last.endsOnQuestion && s.last.assistantTail;
    return `<div class="seg end ${inLineage(line, s.id, 'end') ? 'on' : ''}" data-sel="${esc(s.id)}" data-from="end" role="button" tabindex="0"
        aria-label="${esc(label(s))}: outcome" style="left:${it.x}px;top:${it.y}px;width:${LW}px">
        ${it.empty ? `<b>${esc(label(s))}</b>` : ''}
        <div class="k">${s.id === latest.id ? '<span class="tag t-root">latest</span>' : ''}Last active ${esc(fmtT(s.end))}</div>
        ${ques ? `<div class="q">Left on a question: “…${esc(s.last.assistantTail.slice(-110).trimStart())}”</div>`
          : s.last.prompt ? `<div class="lastp">Last prompt: “${esc(clip(s.last.prompt, 90))}”</div>`
            : `<div class="lastp">${s.parent ? 'No turns after forking' : 'No turns'}</div>`}
        <div class="when">${plural(s.turnCount, 'turn')} · ${plural(s.totals.commits, 'commit')} · ${plural(s.totals.files, 'file')}</div></div>`;
  });
  // A connector lights up with the lineage of the card it leads into.
  const links = paths.map((l) => `<path d="${l.d}" class="ln ${inLineage(line, l.id, l.from) ? 'on' : ''}" data-s="${esc(l.id)}" data-from="${l.from}"/>`);
  const dots = splitDots.map((d) => `<circle cx="${d.cx}" cy="${d.cy}" r="6" fill="var(--coral)" stroke="var(--bg)" stroke-width="2"/>`);
  const sc = state.scale;
  // The sizer gives the scroll area the scaled size; the scaler scales; zin-wrap stays free for the
  // zoom-into-turns animation.
  return `<div class="stage"><div class="lin"><div class="sizer" data-w="${W}" data-h="${H}" style="width:${W * sc}px;height:${H * sc}px">
    <div class="scaler" style="transform:scale(${sc})"><div class="zin-wrap" style="position:relative;width:${W}px;height:${H}px">
    <svg width="${W}" height="${H}" aria-hidden="true">${sortOn(links).join('')}</svg>${cards.join('')}
    <svg width="${W}" height="${H}" style="z-index:1" aria-hidden="true">${dots.join('')}</svg></div></div></div></div>
    <div class="scalebar" role="group" aria-label="Scale"><button class="btn" data-scale="-1" aria-label="Scale down">−</button><button class="btn" data-scale="0" aria-label="Reset the scale to 100%" title="Reset to 100%">${Math.round(sc * 100)}%</button><button class="btn" data-scale="1" aria-label="Scale up">+</button></div></div>
    <div class="meta legend"><p>Read top to bottom. Each fork leaves its parent at the coral dot where it split.
    Hover a card to see its path back to the start; click to select it, then zoom in from the panel.
    Double-click a card to zoom into its turns. Drag to move around; Ctrl+scroll or pinch to scale.</p>
    <ul><li><b>↻ Redo fork</b>: likely, from matching prompts.</li>
    <li><b>↺ Rewind</b>: confirmed from the transcript.</li>
    <li><b>▤ Compacted</b>: confirmed from the transcript.</li></ul></div>`;
}

// ---------- zoom ----------

function turnRow(t, cls, maxTok, sid) {
  const ch = [
    t.commits ? `<span class="chip c">${plural(t.commits, 'commit')}</span>` : '',
    t.pushes ? `<span class="chip c">${plural(t.pushes, 'push', 'pushes')}</span>` : '',
    t.branchChange ? `<span class="chip mono">→ ${esc(t.branchChange)}</span>` : '',
    ...(t.files ?? []).slice(0, 4).map((f) => `<span class="chip mono" title="${esc(f)}">${esc(f.split(/[\\/]/).pop())}</span>`),
    (t.files ?? []).length > 4 ? `<span class="chip">+${t.files.length - 4} files</span>` : '',
  ].join('');
  const tok = t.outputTokens ?? 0;
  return `<div class="turn ${cls}" id="t-${t.turn}" data-turn="${t.turn}" data-s="${esc(sid)}"><span class="tn">${t.turn}</span><div class="tb">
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

// Selected connectors last, so they draw over the others where lines meet.
const sortOn = (paths) => [...paths.filter((p) => !p.includes('ln on')), ...paths.filter((p) => p.includes('ln on'))];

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
  // One box per fork, Compare inside it, so a long name wraps inside the box instead of pushing the
  // row (and its dot) out of line.
  const forkRow = (k) => `<div class="mark"><span class="dot"></span><div class="frow"><div class="fbox"><button class="fjump" data-zoom="${esc(k.id)}">
    <span class="k">${k.parent.redo ? '↻ Redo fork' : 'Forked here'}</span> <b>${esc(label(k).slice(0, 60))}</b>
    <span class="meta">${k.parent.redo ? `${esc(splitText(k))} · ` : ''}${plural(k.turnCount, 'turn')} · ${esc(k.start ? fmtD(k.start) : '')}</span></button>
    ${k.parent.redo ? cmpBtn(`data-cmpf="${esc(k.id)}"`) : ''}</div></div></div>`;
  const rwRow = (r, j) => `<div class="mark rw"><span class="dot"></span><div class="frow"><div class="rwbox"><span><span class="k">↺ Rewound here</span>
    ${plural(r.discarded.length, 'turn')} discarded${r.commits ? ` · ${plural(r.commits, 'commit')}` : ''}${r.files ? ` · ${plural(r.files, 'file')}` : ''}
    ${r.discarded[0] ? `<span class="meta">· “${esc(r.discarded[0].prompt.slice(0, 60))}”</span>` : ''}</span>${r.discarded.length ? cmpBtn(`data-cmpr="${j}"`) : ''}</div></div></div>`;
  const cpRow = (c) => `<div class="mark cp"><span class="dot"></span><div class="frow"><div class="cpbox"><span class="k">▤ Compacted here</span>
    · ${esc(c.trigger ?? 'unknown')}${c.preTokens != null ? ` · ${kTokens(c.preTokens)} → ${kTokens(c.postTokens ?? 0)} tokens` : ''}</div></div></div>`;

  const rows = [];
  const inh = d.inherited;
  // ▶ where the conversation starts, like the ■ where it ends, and the minimap's pills.
  const startRow = (ts) => `<div class="turn startrow"><span class="tn" aria-hidden="true">▶</span><div class="tb"><div class="tt">Session start${ts ? ` · ${esc(fmtT(ts))}` : ''}</div></div></div>`;
  if (!s.parent && !inh.length) rows.push(startRow(turns[0]?.ts));
  if (inh.length) {
    const src = state.byId.get(inh[inh.length - 1].sessionId);
    rows.push(`<div class="ancbar"><button class="btn" data-anc>${state.ancOpen ? 'Hide' : 'Show'} ${plural(inh.length, 'earlier turn')} inherited from ${esc(src ? label(src).slice(0, 40) : 'its parent')}</button></div>`);
    if (state.ancOpen) {
      rows.push(startRow(inh[0]?.ts));
      let prev = null;
      for (const t of inh) {
        if (t.sessionId !== prev) {
          const from = state.byId.get(t.sessionId);
          rows.push(`<div class="from-s">From ${from ? `<button class="link" data-zoom="${esc(from.id)}">${esc(label(from).slice(0, 50))}</button>` : 'a session not on disk'} <span class="mono">${esc(short(t.sessionId))}</span></div>`);
          prev = t.sessionId;
        }
        rows.push(turnRow({ ...t, files: [], commits: 0, pushes: 0, outputTokens: 0 }, 'anc', 1, t.sessionId));
      }
    }
  }
  if (s.parent?.missing) {
    rows.push(`<div class="mark here"><span class="dot"></span><div class="meta">Forked from ${esc(short(s.parent.id))}, which is no longer on disk</div></div>`);
  } else if (s.parent?.kind === 'continuation') {
    rows.push(`<div class="mark here"><span class="dot"></span><div class="meta">The conversation continued here from <button class="link" data-zoom="${esc(s.parent.id)}">${esc(label(state.byId.get(s.parent.id)).slice(0, 50))}</button>, after turn ${s.parent.afterTurn}</div></div>`);
  } else if (s.parent) {
    // Coral, like the fork's dot on the canvas, with Compare inside the marker it belongs to.
    rows.push(`<div class="mark"><span class="dot"></span><div class="frow"><div class="fbox"><span><span class="k">${s.parent.redo ? '↻ Redo fork' : 'Forked here'}</span>
      This session split from <button class="link" data-zoom="${esc(s.parent.id)}">${esc(clip(label(state.byId.get(s.parent.id)), 50))}</button> after turn ${s.parent.afterTurn}${s.parent.redo ? `, and ${esc(splitText(s))}` : ''}</span>
      ${s.parent.redo ? cmpBtn(`data-cmpf="${esc(s.id)}"`) : ''}</div></div></div>`);
  }
  // Marks that come before any own turn.
  forks.filter((k) => k.parent.afterTurn < first).forEach((k) => rows.push(forkRow(k)));
  d.rewinds.forEach((r, j) => { if (r.afterTurn + 1 < first) rows.push(rwRow(r, j)); });

  for (const t of turns) {
    d.rewinds.forEach((r, j) => { if (r.afterTurn + 1 === t.turn && t.turn >= first) rows.push(rwRow(r, j)); });
    if (t.turn > first) forks.filter((k) => k.parent.afterTurn === t.turn - 1).forEach((k) => rows.push(forkRow(k)));
    rows.push(turnRow(t, '', maxTok, s.id));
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
  // The minimap: a side strip when there's room for it, else a map in the header (drawMinimap).
  const strip = mapMode() === 'strip';
  return `<div class="stage"><div class="zv split">
    <div class="zhead"><button class="btn pri" data-zout>← Zoom out</button><div class="zt"><div class="crumbs">${crumbs(chain, 'data-zoom')}</div>
    <h3>${esc(s.name.custom ?? s.name.ai ?? turns[0]?.prompt ?? label(s))}</h3><div class="meta">${plural(s.turnCount, 'turn')} · ${plural(t.commits, 'commit')} · ${plural(t.pushes, 'push', 'pushes')} · ${plural(t.files, 'file')} · ${esc(span(turns[0]?.ts, turns[turns.length - 1]?.ts))}</div></div>
    ${strip ? '' : '<div class="mmap hmap" id="mmap" aria-label="Map of this family"></div>'}</div>
    <div class="zbody"><div class="zlist"><div class="turns">${rows.join('')}</div></div>
    ${strip ? `<div class="mmap vmap" id="mmap" style="--bw:${state.mapW}px" aria-label="Map of this family"><div class="grip" role="separator" aria-orientation="vertical" aria-label="Map width (arrow keys)" aria-valuemin="100" aria-valuemax="420" aria-valuenow="${state.mapW}" tabindex="0" title="Drag to resize"></div><div class="mcap"></div><div class="mlegend-slot"></div><div class="mcv"></div></div>` : ''}</div></div></div>`;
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
  drawMinimap();
  render.fam = fam.root.id;
  const lin2 = document.querySelector('.lin');
  if (lin2 && keep) [lin2.scrollTop, lin2.scrollLeft] = keep;
  if ($('warnings').open) renderWarnings();
}

function pick(id) {
  if (!state.byId.has(id)) return;
  state.zoom = null;
  state.sel = { id };
  return render().then(() => remember());
}

async function zoomTo(id, el) {
  const s = state.byId.get(id);
  if (!s) return;
  const go = async () => {
    state.sel = { id };
    await loadDetails(famOf(id));
    state.zoom = { id, cmp: null };
    state.ancOpen = false;
    await render();
    remember();
    const v = document.querySelector('.zv');
    if (v && !reducedMotion()) v.classList.add('zin');
  };
  const box = document.querySelector('.lin .zin-wrap');
  if (el && box && !reducedMotion() && !state.zoom) {
    const r = el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    box.style.transformOrigin = `${(r.left - b.left + r.width / 2) / state.scale}px ${(r.top - b.top + r.height / 2) / state.scale}px`;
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
    const card = document.querySelector(`.seg[data-sel="${CSS.escape(z.id)}"]`);
    const lin = document.querySelector('.lin');
    const w = document.querySelector('.lin .zin-wrap');
    if (card && lin) {
      lin.scrollTop = Math.max(0, card.offsetTop * state.scale - 120);
      lin.scrollLeft = Math.max(0, card.offsetLeft * state.scale - 60);
      card.focus({ preventScroll: true });
    }
    if (card && w && !reducedMotion()) {
      w.style.transformOrigin = `${card.offsetLeft + card.offsetWidth / 2}px ${card.offsetTop + card.offsetHeight / 2}px`;
      w.classList.add('zback');
    }
    remember();
  };
  if (v && !reducedMotion()) { v.classList.remove('zin'); v.classList.add('zaway'); setTimeout(go, 200); } else go();
}

function selectCard(el) {
  const changed = state.sel?.id !== el.dataset.sel;
  state.sel = { id: el.dataset.sel };
  if (changed) remember();
  renderHeader();
  renderRail();
  renderDetail();
  markLineage('on', state.sel.id);
}

// Marks every card and connector on a session's path with cls, and only those; null clears it.
function markLineage(cls, id) {
  const line = id ? lineage(famOf(id), id) : new Map();
  document.querySelectorAll('.lin .seg, .lin .ln').forEach((n) => {
    n.classList.toggle(cls, inLineage(line, n.dataset.sel ?? n.dataset.s, n.dataset.from === 'end' ? 'end' : Number(n.dataset.from)));
  });
}

// ---------- events ----------

document.addEventListener('click', (e) => {
  if (!e.target.closest('.pop')) toggleMenu(false);
  if (state.mapHelp && !e.target.closest('.mlegend, [data-maphelp]')) { state.mapHelp = false; drawMinimap(); }
  const t = e.target.closest('[data-foff],[data-fclear],[data-scale],[data-maphelp],[data-quiet],#fbtn,[data-pick],[data-sel],[data-zoom],[data-zin],[data-zout],[data-anc],[data-cmpf],[data-cmpr],[data-cmpx],[data-copy],[data-wclose],#warnbtn');
  if (!t) return;
  const ds = t.dataset;
  if (ds.scale !== undefined) {
    const step = Number(ds.scale);
    setScale(step ? Math.round((state.scale + step * 0.25) * 4) / 4 : 1);
    return;
  }
  if (ds.maphelp !== undefined) { state.mapHelp = !state.mapHelp; drawMinimap(); return; }
  if (ds.quiet !== undefined) { state.showQuiet = !state.showQuiet; renderHeader(); renderRail(); return; }
  if (t.id === 'fbtn') { toggleMenu($('fmenu').hidden); return; }
  if (ds.foff) { state.on.delete(ds.foff); renderRail(); $('fbtn').focus(); return; }
  if (ds.fclear !== undefined) { state.q = ''; $('q').value = ''; state.on.clear(); renderRail(); $('q').focus(); return; }
  if (t.id === 'warnbtn') { renderWarnings(); $('warnings').showModal(); return; }
  if (ds.wclose !== undefined) { $('warnings').close(); return; }
  if (ds.pick && $('warnings').open) $('warnings').close();
  if (ds.cmpf !== undefined || ds.cmpr !== undefined) {
    state.turnsScroll = turnsEl()?.scrollTop ?? 0;
    state.zoom.cmp = ds.cmpf ? { kind: 'fork', id: ds.cmpf } : { kind: 'rewind', i: Number(ds.cmpr) };
    render().then(() => { const v = turnsEl(); if (v) v.scrollTop = 0; remember(); });
    return;
  }
  if (ds.cmpx !== undefined) { backToTurns(); return; }
  if (ds.sel) { selectCard(t); return; }
  if (ds.zin !== undefined) {
    const { id } = state.sel;
    zoomTo(id, document.querySelector(`.seg[data-sel="${CSS.escape(id)}"]`));
    return;
  }
  if (ds.zoom) { state.sel = { id: ds.zoom }; state.zoom = null; zoomTo(ds.zoom, null); return; }
  if (ds.zout !== undefined) { zoomOut(); return; }
  if (ds.anc !== undefined) {
    state.ancOpen = !state.ancOpen;
    const st = turnsEl()?.scrollTop ?? 0;
    render().then(() => { const v2 = turnsEl(); if (v2) v2.scrollTop = st; remember(true); });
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
  // While filtering every project is open; that isn't the user opening them.
  if (d.dataset?.p === undefined || state.q.trim() || state.on.size) return;
  if (d.open) state.openProjects.add(d.dataset.p);
  else state.openProjects.delete(d.dataset.p);
}, true);

document.addEventListener('input', (e) => {
  if (e.target.id === 'q') { state.q = e.target.value; renderRail(); }
});

document.addEventListener('change', (e) => {
  const f = e.target.dataset?.f;
  if (!f) return;
  if (e.target.checked) state.on.add(f); else state.on.delete(f);
  renderRail();
  // The menu was rebuilt: put focus back on the same checkbox, so several can be ticked in a row.
  $('fmenu').querySelector(`[data-f="${f}"]`)?.focus();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('fmenu').hidden) { toggleMenu(false); $('fbtn').focus(); return; }
  if (e.key === 'Escape' && state.mapHelp) { state.mapHelp = false; drawMinimap(); return; }
  // The map's resize handle: arrow keys widen or narrow the strip.
  if (e.target.closest?.('.vmap .grip') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    state.mapW = Math.min(420, Math.max(100, state.mapW + (e.key === 'ArrowLeft' ? 20 : -20)));
    $('mmap').style.setProperty('--bw', `${state.mapW}px`);
    e.target.setAttribute('aria-valuenow', state.mapW);
    redrawMap();
    return;
  }
  if (e.key === 'Escape' && state.zoom) {
    if (state.zoom.cmp) backToTurns(); else zoomOut();
    return;
  }
  const card = e.target.closest?.('[data-sel]');
  if (card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); selectCard(card); }
  const lane = e.target.closest?.('.mhit[data-zoom]');
  if (lane && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); zoomTo(lane.dataset.zoom, null); }
});

// Hovering or focusing a card previews its path; leaving clears it.
for (const [type, on] of [['mouseover', true], ['focusin', true], ['mouseout', false], ['focusout', false]]) {
  document.addEventListener(type, (e) => {
    const card = e.target.closest?.('.lin .seg');
    if (!card || (!on && card.contains(e.relatedTarget))) return;
    markLineage('hl', on ? card.dataset.sel : null);
  });
}

// ---------- canvas: pan and Scale ----------

// Rescales the timeline in place, keeping the content under `at` (a point in .lin; default its centre)
// where it is.
function setScale(next, at) {
  const lin = document.querySelector('.lin');
  const sizer = lin?.querySelector('.sizer');
  if (!sizer) return;
  const r = rescale(state.scale, next, { left: lin.scrollLeft, top: lin.scrollTop }, at ?? { x: lin.clientWidth / 2, y: lin.clientHeight / 2 });
  state.scale = r.scale;
  sizer.style.width = `${sizer.dataset.w * r.scale}px`;
  sizer.style.height = `${sizer.dataset.h * r.scale}px`;
  sizer.firstElementChild.style.transform = `scale(${r.scale})`;
  lin.scrollLeft = r.left;
  lin.scrollTop = r.top;
  const pct = document.querySelector('[data-scale="0"]');
  if (pct) pct.textContent = `${Math.round(r.scale * 100)}%`;
}

// Ctrl+wheel, which is also what a trackpad pinch sends.
document.addEventListener('wheel', (e) => {
  const lin = e.ctrlKey && e.target.closest?.('.lin');
  if (!lin) return;
  e.preventDefault();
  const b = lin.getBoundingClientRect();
  setScale(state.scale * Math.exp(-e.deltaY * 0.01), { x: e.clientX - b.left, y: e.clientY - b.top });
}, { passive: false });

// Drag with the mouse to pan (touch and trackpads scroll natively). A drag moves the scroll position,
// so scrollbars and keys keep working; once it has moved, the click it ends with doesn't select.
let pan = null;
let swallowClick = false;
document.addEventListener('pointerdown', (e) => {
  const lin = e.pointerType === 'mouse' && e.button === 0 && e.target.closest?.('.lin');
  if (lin) pan = { lin, id: e.pointerId, x: e.clientX, y: e.clientY, left: lin.scrollLeft, top: lin.scrollTop, moved: false };
});
document.addEventListener('pointermove', (e) => {
  if (!pan || e.pointerId !== pan.id) return;
  const dx = e.clientX - pan.x;
  const dy = e.clientY - pan.y;
  if (!pan.moved) {
    if (Math.hypot(dx, dy) < 5) return;
    pan.moved = true;
    pan.lin.classList.add('panning');
    pan.lin.setPointerCapture(pan.id);
  }
  pan.lin.scrollLeft = pan.left - dx;
  pan.lin.scrollTop = pan.top - dy;
});
for (const type of ['pointerup', 'pointercancel']) {
  document.addEventListener(type, () => {
    if (pan?.moved) {
      pan.lin.classList.remove('panning');
      swallowClick = true;
      setTimeout(() => { swallowClick = false; }, 0);
    }
    pan = null;
  });
}
document.addEventListener('click', (e) => {
  if (swallowClick) { swallowClick = false; e.stopPropagation(); e.preventDefault(); }
}, true);

// ---------- minimap ----------

// Where the zoomed view's minimap goes: a side strip beside the turn list when the view is at least
// MAP_WIDE px wide, else a map in the header. Both draw minimap() (model.js), whose lanes are the
// canvas's columns, with the canvas's colours: green lines, the lineage in coral, coral split dots,
// ↺ rewinds as dashed rings and ▤ compactions as squares.
const MAP_WIDE = 900;
const mapMode = () => ($('view').clientWidth >= MAP_WIDE ? 'strip' : 'header');

// The turn rows in the list: the one in view (the first reaching past the top third) and the range
// on screen.
function turnsInView() {
  const list = document.querySelector('.zlist');
  if (!list) return null;
  const b = list.getBoundingClientRect();
  const rows = [...list.querySelectorAll('.turn[data-turn]')];
  if (!rows.length) return null;
  const on = rows.filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > b.top && r.top < b.bottom; });
  // Scrolled to the end, the last turn is the one in view; otherwise the first reaching past the top third.
  const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 2;
  const here = (atEnd && on.length ? on[on.length - 1] : null)
    ?? rows.find((el) => el.getBoundingClientRect().bottom > b.top + b.height / 3) ?? rows[rows.length - 1];
  const turn = (el) => Number(el.dataset.turn);
  return { here: { s: here.dataset.s, t: turn(here) }, from: on.length ? turn(on[0]) : null, to: on.length ? turn(on[on.length - 1]) : null };
}

function drawMinimap() {
  const box = $('mmap');
  if (!box || !state.zoom || state.zoom.cmp) return;
  const fam = famOf(state.zoom.id);
  if (fam.members.some((m) => !state.details.has(m.id))) return;
  const mm = minimap(fam, (id) => state.details.get(id));
  const byId = new Map(mm.sessions.map((m) => [m.id, m]));
  const line = lineage(fam, state.zoom.id);
  const view = turnsInView();
  const vertical = box.classList.contains('vmap');
  const n = mm.lanes;
  const legend = box.querySelector('.mlegend-slot');
  if (legend) legend.innerHTML = state.mapHelp ? mapLegend() : '';

  // pt(lane, u) -> [x, y], u on the turn axis (turn t at t, a split after turn k at k + 0.5).
  // turnScale keeps every start, end and split at least 24px from the next.
  let W, H, pt;
  const PAD = 22; // room for the start and end pills, which sit just past the line ends
  if (vertical) {
    const cv = box.querySelector('.mcv');
    W = cv.clientWidth;
    H = cv.clientHeight;
    const gap = n > 1 ? Math.min(40, (W - 32) / (n - 1)) : 0;
    const x0 = n > 1 ? 16 : W / 2;
    const at = turnScale(mm.keys, H - PAD * 2, { perTurn: 44, minGap: 24 });
    pt = (lane, u) => [x0 + lane * gap, PAD + at(u)];
  } else {
    W = Math.max(240, box.clientWidth - 18);
    const row = Math.max(12, Math.min(24, 110 / n));
    H = 20 + (n - 1) * row;
    // Fills the width: no per-turn cap across.
    const at = turnScale(mm.keys, W - PAD * 2, { perTurn: Infinity, minGap: 24 });
    pt = (lane, u) => [PAD + at(u), 10 + lane * row];
  }
  // A point moved d px along the turn axis.
  const along = ([x, y], d) => (vertical ? [x, y + d] : [x + d, y]);
  const seg = (a, b) => `M${a[0]} ${a[1]}L${b[0]} ${b[1]}`;
  const isCur = (m) => m.id === state.zoom.id;
  const onPath = (m) => line.has(m.id);
  const name = (id) => label(state.byId.get(id));
  const carriesOn = (m) => mm.sessions.some((c) => c.parentId === m.id && c.kind === 'continuation');
  const noTurns = (m) => m.split != null && m.end === m.split;
  const PILL = 11; // how far a pill sits past its line's end
  // Layers, drawn in order: the current path is never under a green line, markers sit above lines, and
  // split dots above everything else that marks a point.
  const band = [], green = [], coral = [], pills = [], marks = [], dots = [], top = [];

  // The turns on screen, as a band across every lane: rows of the strip, columns of the header map.
  if (view?.from != null) {
    const [x0, y0] = pt(0, view.from - 0.5);
    const [x1, y1] = pt(0, view.to + 0.5);
    band.push(vertical
      ? `<rect class="mband" x="3" y="${y0}" width="${W - 6}" height="${Math.max(4, y1 - y0)}" rx="4"><title>The turns on screen</title></rect>`
      : `<rect class="mband" x="${x0}" y="2" width="${Math.max(4, x1 - x0)}" height="${H - 4}" rx="4"><title>The turns on screen</title></rect>`);
  }

  // Point markers, by spot: a split dot stays on its line, anything else on the same spot moves aside.
  const spots = new Map();
  const spot = (lane, u, kind, tip) => {
    const key = `${lane}:${u}`;
    if (!spots.has(key)) spots.set(key, []);
    spots.get(key).push({ lane, u, kind, tip });
  };
  for (const m of mm.sessions) {
    const isFork = m.parentId && m.kind !== 'continuation';
    if (isFork) {
      const p = byId.get(m.parentId);
      (onPath(m) ? coral : green).push(`<path class="mconn ${onPath(m) ? 'on' : ''}" d="${seg(pt(p.lane, m.from), pt(m.lane, m.from))}"/>`);
      spot(p.lane, m.from, 'dot', name(m.id));
    }
    // The line, reaching to its pills: back to the start pill for the root, on to the end pill.
    const a = pt(m.lane, m.from);
    const b = pt(m.lane, m.to);
    const a2 = m.parentId ? a : along(a, -PILL);
    const b2 = carriesOn(m) ? b : along(b, PILL);
    const upTo = line.get(m.id);
    const cls = `mlane ${isCur(m) ? 'cur' : ''} ${noTurns(m) ? 'empty' : ''}`;
    (isCur(m) ? coral : green).push(`<path class="${cls}" d="${seg(a2, b2)}"/>`);
    if (upTo !== undefined && !isCur(m)) coral.push(`<path class="mlane on" d="${seg(a2, pt(m.lane, Math.min(m.to, upTo + 0.5)))}"/>`);
    const what = noTurns(m) ? 'no turns yet' : `turns ${m.start}–${m.end}`;
    top.push(`<path class="mhit" ${isCur(m) ? '' : `data-zoom="${esc(m.id)}" tabindex="0" role="link" aria-label="Open ${esc(name(m.id))}"`} d="${seg(a2, b2)}"><title>${esc(name(m.id))} · ${what}${isCur(m) ? ' (you are here)' : ' · click to open'}</title></path>`);
    // Rewinds sit before the turn they resume at, compactions after the turn they followed.
    m.rewinds.forEach((t) => spot(m.lane, t - 0.5, 'rw', '↺ Rewound here'));
    m.compactions.forEach((t) => spot(m.lane, t + 0.5, 'cp', '▤ Compacted here'));
    if (m.kind === 'continuation') spot(m.lane, m.from, 'seam', 'Continued in a new session');

    // Pills, like the turn list's: ▶ where the conversation starts, ■ where a session ends.
    const pill = ([x, y], kind, glyph, tip) => {
      const [w, h] = vertical ? [14, 10] : [10, 14];
      pills.push(`<g class="mpill ${kind}"><title>${esc(tip)}</title><rect class="pb" x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="4"/>${glyph}</g>`);
    };
    if (!m.parentId) {
      const [x, y] = along(a, -PILL);
      const tri = vertical ? `M${x - 2.5} ${y - 1.5}L${x + 2.5} ${y - 1.5}L${x} ${y + 2}Z` : `M${x - 1.5} ${y - 2.5}L${x - 1.5} ${y + 2.5}L${x + 2} ${y}Z`;
      const missing = state.byId.get(m.id).parent?.missing;
      pill([x, y], missing ? 'start missing' : 'start', `<path class="pg" d="${tri}"/>`, missing ? 'Start of what\'s on disk (forked from a session that isn\'t)' : 'Session start');
    }
    if (!carriesOn(m)) {
      const [x, y] = along(b, PILL);
      pill([x, y], isCur(m) ? 'end cur' : 'end', `<rect class="pg" x="${x - 1.75}" y="${y - 1.75}" width="3.5" height="3.5"/>`, `End of ${name(m.id)}${noTurns(m) ? ' (no turns yet)' : ''}`);
    }
  }
  for (const list of spots.values()) {
    const forks = list.filter((s) => s.kind === 'dot');
    const others = list.filter((s) => s.kind !== 'dot');
    if (forks.length) {
      const [x, y] = pt(forks[0].lane, forks[0].u);
      dots.push(`<circle class="mdot" cx="${x}" cy="${y}" r="3.5"><title>Forked here: ${esc(forks.map((f) => f.tip).join(', '))}</title></circle>`);
    }
    others.forEach((s, i) => {
      // On the line when alone; otherwise beside it, alternating sides.
      const off = forks.length || others.length > 1 ? (i % 2 ? 1 : -1) * 9 * (Math.floor(i / 2) + 1) : 0;
      let [x, y] = pt(s.lane, s.u);
      if (vertical) x += off; else y += off;
      if (s.kind === 'rw') marks.push(`<circle class="mrw" cx="${x}" cy="${y}" r="3.5"><title>${s.tip}</title></circle>`);
      if (s.kind === 'cp') marks.push(`<rect class="mcp" x="${x - 3}" y="${y - 3}" width="6" height="6" rx="1"><title>${s.tip}</title></rect>`);
      if (s.kind === 'seam') marks.push(`<rect class="mseam" x="${x - (vertical ? 6 : 3)}" y="${y - (vertical ? 3 : 6)}" width="${vertical ? 12 : 6}" height="${vertical ? 6 : 12}" rx="3"><title>${s.tip}</title></rect>`);
    });
  }

  // The turn under the pointer: a green dashed line all the way across the map, and a ring on its line.
  // (The band already shows the turns on screen, so the turn in view gets no marker of its own.)
  const across = (at, cls, ring) => {
    const m = byId.get(at.s);
    if (!m) return;
    const [x, y] = pt(m.lane, at.t);
    const d = vertical ? `M0 ${y}H${W}` : `M${x} 0V${H}`;
    top.push(`<g class="${cls}" pointer-events="none"><path d="${d}"/>${ring ? `<circle cx="${x}" cy="${y}" r="5"/>` : ''}</g>`);
  };
  if (state.mapHover) across(state.mapHover, 'mhov', true);

  const cur = state.byId.get(state.zoom.id);
  const depth = chainOf(cur).length;
  const where = cur.parent?.kind === 'continuation' ? 'Continuation'
    : depth ? `Fork, ${depth} deep` : cur.parent?.missing ? 'Fork, parent not on disk' : 'Root session';
  const pos = noTurns(byId.get(cur.id)) ? 'no turns yet' : view ? `turn ${view.here.t} of ${byId.get(cur.id).end}` : '';
  const cap = `<div class="mtext"><span>${where} · ${plural(fam.members.length, 'session')}</span><span>${pos}</span></div>
    <button class="mhelp" data-maphelp aria-expanded="${state.mapHelp}" title="What the symbols mean">?</button>`;
  const svg = `<svg class="mapsvg" width="${W}" height="${H}" role="group" aria-label="Sessions in this family">${[...band, ...green, ...coral, ...marks, ...pills, ...dots, ...top].join('')}</svg>`;
  if (vertical) {
    box.querySelector('.mcv').innerHTML = svg;
    box.querySelector('.mcap').innerHTML = cap;
    box.querySelector('.mcv').dataset.keys = JSON.stringify(mm.keys);
  } else {
    box.innerHTML = `<div class="mcap">${cap}</div><div class="mlegend-slot">${state.mapHelp ? mapLegend() : ''}</div>${svg}`;
  }
}

// The minimap's symbols, drawn with the map's own classes so the legend can't drift from the map.
function mapLegend() {
  const ico = (inner) => `<svg width="22" height="16" aria-hidden="true">${inner}</svg>`;
  const rows = [
    [ico('<g class="mpill start"><rect class="pb" x="4" y="3" width="14" height="10" rx="4"/><path class="pg" d="M8.5 6.5L13.5 6.5L11 10Z"/></g>'), 'Session start'],
    [ico('<g class="mpill end"><rect class="pb" x="4" y="3" width="14" height="10" rx="4"/><rect class="pg" x="9.25" y="6.25" width="3.5" height="3.5"/></g>'), 'End of a session'],
    [ico('<path class="mconn" d="M3 8H19"/><circle class="mdot" cx="3" cy="8" r="3.5"/>'), 'A fork splits off'],
    [ico('<rect class="mseam" x="5" y="5" width="12" height="6" rx="3"/>'), 'Continued in a new session'],
    [ico('<circle class="mrw" cx="11" cy="8" r="3.5"/>'), '↺ Rewound here'],
    [ico('<rect class="mcp" x="8" y="5" width="6" height="6" rx="1"/>'), '▤ Compacted here'],
  ];
  return `<div class="mlegend" role="note">${rows.map(([i, t]) => `<div>${i}<span>${t}</span></div>`).join('')}<p>Click a line to open that session.</p></div>`;
}

let mapFrame = 0;
const redrawMap = () => { cancelAnimationFrame(mapFrame); mapFrame = requestAnimationFrame(drawMinimap); };
document.addEventListener('scroll', (e) => { if (e.target.matches?.('.zlist')) redrawMap(); }, true);

// Hovering a turn shows it on the map; leaving the list clears it.
document.addEventListener('mouseover', (e) => {
  if (!state.zoom) return;
  const row = e.target.closest?.('.zlist .turn[data-turn]');
  const next = row ? { s: row.dataset.s, t: Number(row.dataset.turn) } : null;
  if (JSON.stringify(next) === JSON.stringify(state.mapHover)) return;
  state.mapHover = next;
  redrawMap();
});

// The pointer left the page (no element to go to): clear the hover marker.
document.addEventListener('mouseout', (e) => {
  if (!e.relatedTarget && state.mapHover) { state.mapHover = null; redrawMap(); }
});

// A click on the strip off any lane scrolls the list to that turn, when the list shows it.
document.addEventListener('click', (e) => {
  const cv = e.target.closest?.('.vmap .mcv');
  if (!cv || e.target.closest('[data-zoom]')) return;
  // Invert the map's scale: the turn whose centre is nearest the click.
  const r = cv.getBoundingClientRect();
  const keys = JSON.parse(cv.dataset.keys);
  const at = turnScale(keys, r.height - 36, { perTurn: 44, minGap: 24 });
  const y = e.clientY - r.top - 18;
  let t = 1;
  for (let i = 1; i <= Math.ceil(keys[keys.length - 1]); i++) if (Math.abs(at(i) - y) < Math.abs(at(t) - y)) t = i;
  const row = document.getElementById(`t-${t}`);
  if (row) turnsEl().scrollTop = Math.max(0, row.offsetTop - 60);
});

// Drag the strip's left edge to resize it.
let mapDrag = null;
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest?.('.vmap .grip')) return;
  e.preventDefault();
  mapDrag = { x: e.clientX, w: state.mapW };
  $('mmap').classList.add('resizing');
});
document.addEventListener('pointermove', (e) => {
  if (!mapDrag) return;
  state.mapW = Math.min(420, Math.max(100, mapDrag.w + (mapDrag.x - e.clientX)));
  $('mmap').style.setProperty('--bw', `${state.mapW}px`);
  $('mmap').querySelector('.grip').setAttribute('aria-valuenow', state.mapW);
  redrawMap();
});
document.addEventListener('pointerup', () => { if (mapDrag) { mapDrag = null; $('mmap')?.classList.remove('resizing'); } });

// Across the breakpoint the map moves between header and strip; otherwise it just redraws.
new ResizeObserver(() => {
  if (!state.zoom || state.zoom.cmp) return;
  const box = $('mmap');
  if (box && box.classList.contains('vmap') !== (mapMode() === 'strip')) {
    const st = turnsEl()?.scrollTop ?? 0;
    render().then(() => { const v = turnsEl(); if (v) v.scrollTop = st; });
  } else redrawMap();
}).observe($('view'));

// ---------- history ----------

// Each view step (the selected session, zoomed into its turns, a comparison) is a browser history
// entry, so Back and Forward (keys, mouse buttons) step through them. Each entry also keeps where its
// view was scrolled. Scale, pan and rail filters aren't steps.
const snapshot = () => ({ id: state.sel?.id ?? null, zoom: state.zoom && { id: state.zoom.id, cmp: state.zoom.cmp }, anc: state.ancOpen });
// The scrolling element of the current view: the turn list, a comparison, or the canvas.
const turnsEl = () => document.querySelector('.zlist') ?? document.querySelector('.zv');
const viewEl = () => turnsEl() ?? document.querySelector('.lin');

function scrollOf() {
  const v = viewEl();
  return v ? { top: v.scrollTop, left: v.scrollLeft } : null;
}

// Records the current view: a new entry, or (replace) an update of the current one. Same view, no entry.
function remember(replace = false) {
  const snap = snapshot();
  const url = new URL(location.href);
  if (snap.id) url.searchParams.set('session', snap.id);
  if (snap.zoom) url.searchParams.set('view', 'turns'); else url.searchParams.delete('view');
  const same = JSON.stringify([history.state?.id, history.state?.zoom]) === JSON.stringify([snap.id, snap.zoom]);
  if (replace || same) history.replaceState({ ...snap, scroll: scrollOf() }, '', url);
  else history.pushState({ ...snap, scroll: null }, '', url);
}

function backToTurns() {
  state.zoom.cmp = null;
  render().then(() => {
    const v = turnsEl();
    if (v) v.scrollTop = state.turnsScroll;
    remember();
  });
}

// Keeps the current entry's scroll position up to date, so Back returns to the same place.
let scrollSave;
document.addEventListener('scroll', (e) => {
  if (!e.target.matches?.('.zlist, .zv, .lin')) return;
  clearTimeout(scrollSave);
  scrollSave = setTimeout(() => history.replaceState({ ...history.state, scroll: scrollOf() }, ''), 120);
}, true);

window.addEventListener('popstate', async (e) => {
  const snap = e.state;
  if (!snap?.id || !state.byId.has(snap.id)) return;
  clearTimeout(scrollSave);
  state.sel = { id: snap.id };
  state.zoom = snap.zoom && state.byId.has(snap.zoom.id) ? { ...snap.zoom } : null;
  state.ancOpen = Boolean(snap.anc);
  await render();
  const v = viewEl();
  if (v && snap.scroll) { v.scrollTop = snap.scroll.top; v.scrollLeft = snap.scroll.left; }
});

document.addEventListener('dblclick', (e) => {
  const card = e.target.closest?.('.lin .seg');
  if (card && !state.zoom) zoomTo(card.dataset.sel, card);
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

// ---------- start ----------

try {
  setIndex(await getJSON('/api/index'));
  // A reload (or a copied link) reopens the same view.
  if (state.sel && new URLSearchParams(location.search).get('view') === 'turns') state.zoom = { id: state.sel.id, cmp: null };
  await render();
  remember(true);
} catch (err) {
  $('view').innerHTML = `<div class="empty">Couldn't read your sessions: ${esc(err.message)}</div>`;
}
setInterval(poll, POLL_MS);
