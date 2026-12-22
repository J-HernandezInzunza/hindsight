// The hindsight page: project rail, split timeline, detail panel, zoom and compare.
// Reads only the data contract from the local server. Every piece of text from a transcript is
// escaped before it reaches the page.

import { families, stripFit, STRIP, fitColumns, COLUMNS, title, splitText, forksLaterFirst, continuationOf, startSession, chipRows, lineage, inLineage, railFilter, RAIL_FILTERS, rescale, dragPan, layout, MAP, minimap, turnScale, stripScale, STRIP_PAD, turnAtY, scrollForTurn, closingQuestion, isQuiet, hint, headerFacts, resumeCommand, eventAt, trail, isSelected, onPath, turnList, withForks, foldTurns, fileCounts, isOutside, foldMiddle, shownChange, splitInfo, story, roughPatches, toolRows, sinceSplit, contextAround, roughCounts, elapsed, nextTheme, readTheme, shortSpan, queryTerms, splitMatches, groupHits, sessionMatches, matchCount, callList, columnLayout, layerHeights, inContext, contextLayers, layerOf, kindLabel, glanceBars, fmtTokens, groupTotals, barWidth } from './model.js';

const POLL_MS = 30_000;

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = (id) => id.slice(0, 8);
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
// Who said it (D126): the one label wherever a prompt, a reply or a file is quoted, so they can't drift apart. kind:
// 'you', 'claude', 'asked' (Claude asked you something) or 'file'; more: text after the name (" · turn 40"). Styled
// once, as .who in components.css.
const SPEAKERS = { you: 'You', claude: 'Claude', asked: 'Claude asked', file: 'File' };
const speaker = (kind, more = '') => `<span class="who is-${kind}">${SPEAKERS[kind]}${more}</span>`; // is-: never another rule's class (.you is the prompt bubble)
// A message quoted in the panel (D127), the same bubble wherever the panel shows one, like the turn view's: who said
// it on top (a speaker()), then the text (html). lines: cut it at that many lines, the whole on hover (full), or with
// more, behind See more (settleExch); 0 shows it all. extra: html under the text. q: Claude asked you something.
// when, tip: a time on the label's right, and its tooltip.
const msgBubble = (who, html, { full = '', lines = 0, more = false, extra = '', q = false, when = '', tip = '', cls = '' } = {}) =>
  `<div class="sbub ${cls}${q ? ' q' : ''}${more ? ' xb' : ''}"><span class="w">${who}${when ? `<span class="lt" title="${esc(tip)}">${esc(when)}</span>` : ''}</span><span class="t${lines ? ' clamp' : ''}"${lines ? ` style="--lines:${lines}"${more ? '' : ` title="${esc(full)}"`}` : ''}>${html}</span>${extra}${more ? '<button class="more" data-xmore aria-expanded="false" hidden>See more ▾</button>' : ''}</div>`;
// A search place's speaker: where the words were (prompt, reply, file) as a speaker kind.
const placeSpeaker = (where) => speaker({ prompt: 'you', reply: 'claude', file: 'file' }[where]);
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
// A count as shown (3.9k, 12k): fmtTokens in model.js, on the rounding shownChange and the breakdown's totals use.
const kTokens = fmtTokens;
const nrm = (v) => (v ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// What a session is called, as text (D43): its name, the branch that names the work, else
// "Untitled · when it started".
const label = (s) => title(s).text ?? (s.start ? `Untitled · ${fmtT(s.start)}` : 'Untitled');
// The same, as HTML: a branch in mono so it reads as a branch, untitled muted. q: search text to mark.
function labelHtml(s, q = '') {
  const t = title(s);
  if (t.kind === 'untitled') return `<span class="untitled">${esc(label(s))}</span>`;
  return t.kind === 'branch' ? `<span class="mono">${markMatch(t.text, q)}</span>` : markMatch(t.text, q);
}
// A card's title on the map: a root column without a name has none (its first-prompt card is right
// above); every other column shows what the session is called.
function mapTitle(s) {
  return title(s).kind === 'name' || s.parent ? label(s) : null;
}

const state = {
  folded: new Set(['turns']), // panel sections folded (D62), as the user last left them; Turns starts folded (D102)
  index: null,
  fams: [],
  byId: new Map(),
  details: new Map(), // session id -> detail (or a pending promise)
  sel: null, // { id, at }: at a card's first turn, 'end' for its outcome card, 'whole' for the whole session
  zoom: null, // { id, cmp }
  turn: null, // { id, turn }: the turn picked in the turn view, whose panel shows (D94); turn 0 is Session start (D144)
  tab: 'overview', // the panel's tab, session's or turn's: 'overview' or 'breakdown' (D144)
  call: null, // the pick in the Context breakdown, an index into callList (0: Session start); null: the default
  tabFor: null, // the session the tab was chosen in: another session opens on its overview
  ctx: new Map(), // session id -> its context payload (D143), or the pending fetch
  cbOpen: new Set(), // the breakdown's parts whose items are open, by kind and label, kept as the pick moves
  ancOpen: false,
  openProjects: new Set(),
  q: '', // rail search
  found: null, // the last search's results ({ q, total, results }), D78
  results: false, // the results view is showing in the centre
  hit: -1, // the result previewed in the panel
  hl: null, // { id, turn, ts, rewound, terms }: the turn a result opened, marked in the turn list
  on: new Set(), // active rail filters
  showQuiet: false, // show single-turn sessions on their own (isQuiet), hidden by default
  scale: 1, // timeline Scale, 0.5 to 1.5
  turnsScroll: 0, // where the turn list was when Compare opened
  mapW: STRIP.base, // the minimap side strip's width as dragged; stripFit keeps the turn list its room (D149)
  mapHover: null, // { s, t }: the turn under the pointer in the turn list
  mapHelp: false, // the minimap's legend is open
  stopped: false,
};

// The header's height (plus the stopped banner when it shows) for the layout in styles/layout.css, which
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
    state.sel = { id: startSession(wanted && state.byId.has(wanted) ? state.fams : shown.length ? shown : state.fams, wanted), at: 'whole' };
  }
}

const famOf = (id) => state.fams.find((f) => f.members.some((s) => s.id === id)) ?? null;

// The session the page was opened on (from /hindsight:lookback), which is never hidden.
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
      state.ctx.delete(s.id);
    }
  }
}

// What each of a session's calls held (D143), fetched the first time a breakdown shows it; the panel renders again
// when it's in. null while it loads.
function ctxOf(id) {
  const c = state.ctx.get(id);
  if (c && !(c instanceof Promise)) return c;
  if (!c) {
    state.ctx.set(id, getJSON(`/api/context/${encodeURIComponent(id)}`).then((x) => {
      // The render replaces what had focus in the panel (the tab a way in landed on): it goes back to the selected tab.
      const inPanel = Boolean(document.activeElement?.closest?.('#detail'));
      state.ctx.set(id, x);
      renderDetail();
      if (inPanel) document.querySelector('#detail [role="tab"][aria-selected="true"]')?.focus();
    }, () => { state.ctx.delete(id); }));
  }
  return null;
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
    if (state.found) runSearch({ keepHit: true });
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
  // The config dir: cut at its start so its end stays readable; click to copy it (issue #14).
  $('configdir').firstElementChild.textContent = ix.configDir;
  $('configdir').title = `${ix.configDir} (click to copy)`;
  $('configdir').setAttribute('aria-label', `Config folder ${ix.configDir}. Copy`);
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

// Escapes text and marks the first case-insensitive match of q in it; with quotes, every term (D92).
function markMatch(text, q) {
  if (q.includes('"')) return marked(text, queryTerms(q));
  const i = q ? text.toLowerCase().indexOf(q) : -1;
  if (i < 0) return esc(text);
  return `${esc(text.slice(0, i))}<mark>${esc(text.slice(i, i + q.length))}</mark>${esc(text.slice(i + q.length))}`;
}

// The rail redraws under the pointer (a search cleared, the index refreshed with projects in a new
// order): the row the pointer is on, or else the selected row, or else the first row in view, stays at
// the same place on screen, so the next click lands where it was aimed (D91).
let railPointer = null; // the pointer's last position over the rail
$('rail').addEventListener('pointermove', (e) => { railPointer = [e.clientX, e.clientY]; });
$('rail').addEventListener('pointerleave', () => { railPointer = null; });
const railKey = (el) => (el.dataset.pick ? `[data-pick="${CSS.escape(el.dataset.pick)}"]` : `details[data-p="${CSS.escape(el.parentElement.dataset.p)}"] > summary`);
function railAnchor() {
  const rows = '#raillist [data-pick], #raillist summary';
  const under = railPointer && document.elementFromPoint(...railPointer)?.closest(rows);
  const below = $('rail').querySelector('.tools').getBoundingClientRect().bottom;
  const el = under ?? document.querySelector('#raillist .row.on') ?? [...document.querySelectorAll(rows)].find((r) => r.getBoundingClientRect().top >= below);
  return el ? { key: railKey(el), top: el.getBoundingClientRect().top } : null;
}
function keepRailAnchor(a) {
  const el = a && document.querySelector(`#raillist ${a.key}`);
  if (el) $('raillist').scrollTop += el.getBoundingClientRect().top - a.top;
}

function renderRail() {
  const anchor = railAnchor();
  const selFam = state.sel && famOf(state.sel.id);
  if (selFam) state.openProjects.add(selFam.projectKey);
  const q = state.q.trim().toLowerCase();
  const active = Boolean(q) || state.on.size > 0;
  const { hits, shown, fams } = railFilter(railFams(), projectName, state.q, state.on);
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
        const dim = active && !shown.has(s.id) ? 'dim' : '';
        rows.push(`<button class="row ${s.id === state.sel?.id ? 'on' : ''} ${depth ? '' : 'fr'} ${dim}" data-pick="${esc(s.id)}" title="${esc(label(s))}"><span class="glyph">${esc(g)}</span><span class="lbl">${labelHtml(s, q)}</span><span class="counts">${counts}</span></button>`);
        const kids = f.kids.get(s.id) ?? [];
        kids.forEach((c, i) => walk(c, depth ? pre + (last ? '   ' : '│  ') : '', i === kids.length - 1, depth + 1));
      };
      walk(f.root, '', true, 0);
    }
    const open = active || state.openProjects.has(key);
    html.push(`<details data-p="${esc(key)}" ${open ? 'open' : ''}><summary title="${esc(p?.cwd ?? key)}"><span class="lbl">${markMatch(projectName(key), q)}</span><span class="meta">${n}</span></summary>${rows.join('')}</details>`);
  }
  // Typed text also searches every turn: with no session in the list, say whether the turns had it, once the
  // search is back (nothing while it's on its way, rather than seem to say it found nothing).
  const empty = !q ? (!active ? 'No sessions.' : 'No sessions match.')
    : state.found?.q?.trim().toLowerCase() !== q ? '' // the search for this text isn't back yet
      : state.found.total ? `No session's title or first prompt has it. ${plural(state.found.total, 'turn')} ${state.found.total === 1 ? 'does' : 'do'}: see the results.`
        : 'Nothing matches: no title, prompt, reply or file has it.';
  $('raillist').innerHTML = html.join('') || (empty ? `<p class="meta" style="padding:12px">${empty}</p>` : '');
  renderFilters(active, hits.size);
  keepRailAnchor(anchor);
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
    ? `${pills ? `<div class="fpills">${pills}</div>` : ''}${countLines(nHits)}`
    : '';
}

// The turns a search found (with a way back to them), then how many sessions the list keeps (it filters by
// title or first prompt, and the filters), with Clear on the last line. "0 of N sessions" is left out: the
// list says it instead.
function countLines(nHits) {
  const clear = '<button class="link" data-fclear>Clear</button>';
  const text = state.q.trim();
  // The turns line stays while the results show (without its link), so the rail doesn't jump (D89).
  const found = state.found?.total ? `<span>${plural(state.found.total, 'turn')} match</span>` : '';
  const show = state.results ? '' : '<button class="link" data-rshow>Show results</button>';
  const names = nHits || !text ? `<span>${nHits} of ${plural(state.index.sessions.length, 'session')}${text ? ' by title or first prompt' : ''}</span>` : '';
  if (names) return `${found ? `<div class="fcount">${found}${show}</div>` : ''}<div class="fcount">${names}${clear}</div>`;
  return found ? `<div class="fcount">${found}<span>${show ? `${show} · ` : ''}${clear}</span></div>` : `<div class="fcount"><span></span>${clear}</div>`;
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

// What a card's chips say, and their classes; chips() renders them, headHeight() sizes for them.
function chipList(st) {
  const c = [];
  if (st.rewinds) c.push(['chip rwc', `↺ ${plural(st.rewinds, 'rewind')}`]);
  if (st.compactions) c.push(['chip cpc', `▤ compacted${st.compactions > 1 ? ` ×${st.compactions}` : ''}`]);
  // Rough patches (D94, D95): beside the rewind and compaction, in trouble's colour with a "!", so they
  // don't rest on colour alone (Q84).
  if (st.failed) c.push(['chip rp', `! ${plural(st.failed, 'failed call')}`]);
  if (st.declined) c.push(['chip rp', `! ${st.declined} declined`]);
  if (st.blocked) c.push(['chip rp', `! ${st.blocked} blocked`]);
  if (st.stopped) c.push(['chip rp', `! stopped ${st.stopped}×`]);
  if (st.commits) c.push(['chip c', plural(st.commits, 'commit')]);
  if (st.pushes) c.push(['chip c', plural(st.pushes, 'push', 'pushes')]);
  if (st.files) c.push(['chip', plural(st.files, 'file')]);
  return c;
}

function chips(st) {
  const c = chipList(st).map(([cls, text, tip]) => `<span class="${cls}"${tip ? ` title="${esc(tip)}"` : ''}>${esc(text)}</span>`);
  return c.length ? `<div class="chips">${c.join('')}</div>` : '';
}

// A card says where its session came from only for a continuation or a missing parent; a fork's pill
// says it instead (D39).
const fromLine = (s) => (s.parent && (s.parent.missing || s.parent.kind === 'continuation') ? splitText(s) : null);

// Absolute layout needs each card's header height up front: estimate it from what the header shows, in its
// box (8px margin, 2px border, 7px and 6px padding, 207px of text), on an even pixel (rule 26). The title's
// lines from its measured width: one when it fits the 207px (2px to spare for rounding), else the two it's
// clamped to.
const measure = document.createElement('canvas').getContext('2d');
function headHeight(s, g) {
  const name = mapTitle(s);
  measure.font = `bold 14px ${getComputedStyle(document.body).fontFamily}`;
  const titleLines = name ? Math.min(2, Math.ceil(measure.measureText(capped(name)).width / 205)) : 0;
  const rows = chipRows(chipList(g).map(([, text]) => text), 207);
  const h = 36 + titleLines * 19 + (fromLine(s) ? 20 : 0) + 18 + 17 + rows * 23;
  return h + (h % 2);
}

// What Claude said last, for an outcome card: the question's end when it left one, else the start of
// its final message.
const claudeLast = (s) => (s.last.endsOnQuestion && s.last.assistantTail ? `…${s.last.assistantTail.trimStart()}` : s.last.reply);

function timeline(fam) {
  const sel = state.sel;
  const line = sel ? trail(fam, sel) : new Map();
  // The pick is blue (on); what the trail runs through on the way to it is coral (path, D128).
  const whole = (id) => (sel?.at === 'whole' && sel.id === id ? 'on' : onPath(line, sel, id, 'whole') ? 'path' : '');
  const { W, H, items, links: paths, dots: splitDots, ticks } = layout(fam, (id) => state.details.get(id), headHeight);
  const pos = (it) => `left:${it.x}px;top:${it.y}px`;
  const cards = items.map((it) => {
    const s = it.s;
    // Session start, a continuation's pill and a fork's pill select that whole session (D39).
    if (it.type === 'start') return `<button class="startpill ${whole(s.id)}" data-whole="${esc(s.id)}" style="${pos(it)}" title="Click to select the whole session, double-click to zoom in" aria-label="Session start: select all of ${esc(label(s))}">Session start</button>`;
    if (it.type === 'cont') return `<button class="contpill ${whole(s.id)}" data-whole="${esc(s.id)}" style="${pos(it)}" title="Click to select the whole continued session, double-click to zoom in" aria-label="Continued in a new session: select all of ${esc(label(s))}">Continued in a new session</button>`;
    if (it.type === 'pill') {
      const redo = s.parent.redo;
      return `<button class="forkpill ${redo ? 'redo' : ''} ${whole(s.id)}" data-whole="${esc(s.id)}" style="${pos(it)}"
        aria-label="${redo ? 'Redo fork' : 'Fork'}: select all of ${esc(label(s))}" title="Click to select the whole fork, double-click to zoom in${redo ? ` (likely a redo: ${esc(splitText(s).slice(2))})` : ''}">${redo ? '↻ Redo fork' : 'Fork'}</button>`;
    }
    if (it.type === 'card') {
      // One card per session (D99): its header a box on the session's line, which runs on through the card.
      const g = it.g;
      const from = fromLine(s);
      const range = g.from === g.to ? `turn ${g.from}` : `${g.from}–${g.to}`;
      return `<div class="seg card ${it.compact ? 'compact' : ''} ${whole(s.id)}" data-sel="${esc(s.id)}" data-from="whole" role="button" tabindex="0"
        style="${pos(it)};width:${MAP.lane.width}px;height:${it.h}px" aria-label="${esc(label(s))}: ${plural(g.turns, 'turn')}, ${g.from === g.to ? `turn ${g.from}` : `turns ${g.from} to ${g.to}`}"
        title="${g.outputTokens ? `≈ ${kTokens(g.outputTokens)} output tokens · ` : ''}Click to read it, double-click to zoom in"><span class="sp" aria-hidden="true"></span>
        <div class="hd" style="height:${it.head - 16}px">${mapTitle(s) ? `<b>${esc(capped(mapTitle(s)))}</b>` : ''}${from ? `<div class="from">${esc(from)}</div>` : ''}
        <div class="k">${plural(g.turns, 'turn')} ${g.kind} <span class="sub">· ${range}</span></div><div class="when">${esc(span(g.start, g.end))}</div>${chips(g)}</div></div>`;
    }
    // The outcome card: the last exchange, both sides (D35). Last in its column, so it sizes to its content.
    const said = claudeLast(s);
    const ques = s.last.endsOnQuestion;
    return `<div class="seg end ${isSelected(sel, s.id, 'end') ? 'on' : ''}" data-sel="${esc(s.id)}" data-from="end" role="button" tabindex="0"
        aria-label="${esc(label(s))}: outcome" style="${pos(it)};width:${MAP.lane.width}px" title="Click to read it, double-click to zoom in">
        ${it.titled && mapTitle(s) ? `<b>${esc(capped(mapTitle(s)))}</b>` : ''}
        <div class="k">Last active ${esc(fmtT(s.end))}</div>
        ${s.last.prompt ? `<dl class="ex"><dt>${speaker('you')}</dt><dd>“${esc(clip(s.last.prompt, 160))}”</dd>${said ? `<dt>${speaker('claude')}</dt><dd class="cl ${ques ? 'qq' : ''}">${esc(clip(said, 200))}</dd>` : ''}</dl>`
          : `<div class="lastp">${s.parent ? 'No turns after forking' : 'No turns'}</div>`}
        <div class="when">${plural(s.turnCount, 'turn')} · ${plural(s.totals.commits, 'commit')} · ${plural(s.totals.files, 'file')}</div></div>`;
  });
  // A connector lights up on the trail of the selection (D40).
  const path = (l) => `<path d="${l.d}" class="ln ${inLineage(line, l.id, l.from) ? 'on' : ''}" data-s="${esc(l.id)}" data-from="${l.from}"/>`;
  const links = paths.filter((l) => !l.over).map(path);
  // Over the cards: each card's turn scale (a tick per turn, its number when there's room), the stubs from the
  // split dots out through the cards' edges, and the dots.
  const scale = ticks.map((t) => `<line class="tick" x1="${t.x - 5}" y1="${t.y}" x2="${t.x + 5}" y2="${t.y}"/>${t.num ? `<text class="tnum" x="${t.x - 11}" y="${t.y + 4}" text-anchor="end">${t.n}</text>` : ''}`);
  const stubs = paths.filter((l) => l.over).map(path);
  const dots = splitDots.map((d) => `<circle cx="${d.cx}" cy="${d.cy}" r="6" fill="var(--coral)" stroke="var(--node)" stroke-width="2"/>`);
  const sc = state.scale;
  // The sizer gives the scroll area the scaled size; the scaler scales; zin-wrap stays free for the
  // zoom-into-turns animation.
  return `<div class="stage"><div class="lin"><div class="sizer" data-w="${W}" data-h="${H}" style="width:${W * sc}px;height:${H * sc}px;--sc:${sc}">
    <div class="scaler" style="transform:scale(${sc})"><div class="zin-wrap" style="position:relative;width:${W}px;height:${H}px">
    <svg width="${W}" height="${H}" aria-hidden="true">${sortOn(links).join('')}</svg>${cards.join('')}
    <svg width="${W}" height="${H}" style="z-index:1" aria-hidden="true">${scale.join('')}<g>${sortOn(stubs).join('')}</g>${dots.join('')}</svg></div></div></div></div>
    <div class="scalebar" role="group" aria-label="Scale"><button class="btn" data-scale="-1" aria-label="Scale down">−</button><button class="btn" data-scale="0" aria-label="Reset the scale to 100%" title="Reset to 100%">${Math.round(sc * 100)}%</button><button class="btn" data-scale="1" aria-label="Scale up">+</button><button class="btn" data-linhelp aria-expanded="${Boolean(state.linHelp)}" aria-controls="linhelp" title="How to read the map">?</button></div>
    <div class="meta legend linhelp" id="linhelp" role="note"${state.linHelp ? '' : ' hidden'}><p>Read top to bottom. Each fork leaves its parent at the coral dot where it split.
    Drag to move around; Ctrl+scroll or pinch to scale.</p>
    <ul><li><b>↻ Redo fork</b>: likely, from matching prompts.</li>
    <li><b>↺ Rewind</b>: confirmed from the transcript.</li>
    <li><b>▤ Compacted</b>: confirmed from the transcript.</li></ul></div></div>`;
}

// The map's help sits behind "?" in the scale bar (D89), so the map's box runs the full height, like the
// results and the turn view.
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-linhelp]');
  if (!b) return;
  state.linHelp = !state.linHelp;
  b.setAttribute('aria-expanded', String(state.linHelp));
  $('linhelp').hidden = !state.linHelp;
});
// It's a popover: a click anywhere else (the scale bar aside), Esc, typing a search, or leaving the map
// closes it. Esc then does nothing else.
function closeLinHelp() {
  if (!state.linHelp) return;
  state.linHelp = false;
  if ($('linhelp')) $('linhelp').hidden = true;
  document.querySelector('[data-linhelp]')?.setAttribute('aria-expanded', 'false');
}
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#linhelp, .scalebar')) closeLinHelp(); }, true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.linHelp && $('linhelp') && !$('linhelp').hidden) { closeLinHelp(); e.stopImmediatePropagation(); }
}, true);
document.addEventListener('input', (e) => { if (e.target.id === 'q') closeLinHelp(); }, true);

// ---------- zoom ----------

// Your prompt and Claude's final reply in the turn, as bubbles cut at a few lines; settleBubbles shows a
// "See more" button on the ones that overflow. Text hindsight cut says so on its own line when open
// (D57). Inherited rows carry no reply field, so they show only the prompt.
// A cut bubble's last line offers the rest (D79): `cut` is the part, 'prompt' or 'reply'.
const cutLine = (part) => `<span class="cutline">Cut at 4,000 characters. <button class="link fullbtn" data-full="${part}">Show the full ${part === 'prompt' ? 'prompt' : 'reply'}</button></span>`;
const bubble = (cls, who, html, { cut = false, extra = '' } = {}) => `<div class="bubble ${cls}"><div class="bt">${speaker(who)}${html}</div>${cut ? cutLine(cut) : ''}${extra}<button class="more" data-more aria-expanded="false" hidden>See more ▾</button></div>`;
const promptBubble = (t) => bubble('you', 'you', esc(t.prompt), { cut: t.truncated && 'prompt' });
// ask: { tail } when the session was left on this turn's question (D57). The bubble then carries the
// whole message: its start, and the question in the ask colour (violet, Q84); cut, the question repeats under the start
// (.qend) so both show without expanding.
function replyBubble(t, ask) {
  if (t.reply === undefined) return '';
  if (t.reply === null) return '<div class="bubble reply none">No reply text</div>';
  const q = ask && closingQuestion(t.reply, t.replyTruncated, ask.tail);
  if (!q) return bubble(`reply${ask ? ' ask' : ''}`, ask ? 'asked' : 'claude', esc(t.reply), { cut: t.replyTruncated && 'reply' });
  const html = q.whole ? `${esc(q.body)}<span class="qq">${esc(q.question)}</span>` : esc(q.body);
  // A reply that is only the question has nothing to repeat it under.
  const extra = q.whole && !q.body.trim() ? '' : `<span class="qend${q.whole ? '' : ' keep'}">${esc(q.question)}</span>`;
  return bubble('reply ask', 'asked', html, { cut: t.replyTruncated && 'reply', extra });
}

// Claude's messages before its last in the turn (D85), folded under the prompt: small bubbles on a rail,
// two lines each with See more, the list scrolling past a set height. During a search the fold shows
// how many matches it holds, and opens when the strip goes to one.
function earlierFold(t) {
  const e = t.earlier ?? [];
  if (!e.length) return '';
  return `<button class="efold" data-efold aria-expanded="false"><span class="tw" aria-hidden="true">▸</span>${plural(e.length, 'earlier message')} from Claude<span class="ehits" hidden></span></button>
    <div class="elist" hidden>${e.map((x) => `<div class="bubble ebub"><div class="bt">${esc(x.text)}</div>${x.truncated ? '<span class="cutline">Cut at 4,000 characters.</span>' : ''}<button class="more" data-more aria-expanded="false" hidden>See more ▾</button></div>`).join('')}</div>`;
}

function openFold(btn, open = true) {
  btn.setAttribute('aria-expanded', String(open));
  btn.nextElementSibling.hidden = !open;
  if (open) settleBubbles();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-efold]');
  if (b) openFold(b, b.getAttribute('aria-expanded') !== 'true');
});

function turnRow(t, cls, maxTok, sid, ask = null) {
  const ch = [
    t.commits ? `<span class="chip c">${plural(t.commits, 'commit')}</span>` : '',
    t.pushes ? `<span class="chip c">${plural(t.pushes, 'push', 'pushes')}</span>` : '',
    t.branchChange ? `<span class="chip mono">→ ${esc(t.branchChange)}</span>` : '',
    ...(t.files ?? []).slice(0, 4).map((f) => `<span class="chip mono" title="${esc(f)}">${esc(f.split(/[\\/]/).pop())}</span>`),
    (t.files ?? []).length > 4 ? `<span class="chip">+${t.files.length - 4} files</span>` : '',
  ].join('');
  const tok = t.outputTokens ?? 0;
  // The picked turn keeps its ring through any re-render of the list (a resize across a breakpoint).
  const picked = state.turn?.id === sid && state.turn.turn === t.turn ? ' picked' : '';
  return `<div class="turn ${cls}${picked}" id="t-${t.turn}" data-turn="${t.turn}" data-s="${esc(sid)}"><button class="tn" data-pick-turn aria-label="Show turn ${t.turn} in the panel" title="Show turn ${t.turn} in the panel">${t.turn}</button><div class="tb">
    <div class="tt"><span>${esc(fmtT(t.ts))}</span>${tok ? `<span class="tokbar" style="--w:${(tok / maxTok).toFixed(2)}"></span><span title="Tokens Claude wrote in this turn">${kTokens(tok)} written</span>` : ''}${t.toolCalls ? `<span>${plural(t.toolCalls, 'tool call')}</span>` : ''}${t.context ? `<button class="tctx" data-tctx aria-label="What's in context at the end of turn ${t.turn}: ${kTokens(t.context)}" title="What's in context at the end of this turn: everything Claude read at its last call. Click for what's in it">${kTokens(t.context)} in context</button>` : ''}</div>
    ${promptBubble(t)}${earlierFold(t)}${replyBubble(t, ask)}${ch ? `<div class="chips">${ch}</div>` : ''}</div></div>`;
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

// The path to a session in the turn view's header (D110), root first: each ancestor a button that zooms to it. The
// parent always shows; past two, the ones between fold behind "…", which names them on hover and shows them on
// click. Each name gives way to the room on its own, the root's before the parent's.
function crumbs(chain) {
  if (!chain.length) return '<span class="cr">Root session</span>';
  const fold = chain.length > 2;
  const sep = '<span class="sep" aria-hidden="true">›</span>';
  const items = chain.map((c, i) => {
    const between = fold && i > 0 && i < chain.length - 1;
    return `<span class="cr${i === chain.length - 1 ? ' parent' : ''}"${between ? ' hidden' : ''}>${i ? sep : ''}<button class="link" data-zoom="${esc(c.id)}" title="${esc(label(c))}">${esc(label(c))}</button></span>`;
  });
  if (fold) {
    const hidden = chain.slice(1, -1).map((c) => label(c));
    items.splice(1, 0, `<span class="cr more">${sep}<button class="link" data-crumbs-more title="${esc(hidden.join(' › '))}" aria-label="Show ${plural(hidden.length, 'more session')}: ${esc(hidden.join(', '))}">…</button></span>`);
  }
  return items.join('');
}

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
  // Every row says where it is on the minimap (hovering it shows the spot there): data-s is whose line,
  // data-at the point on the turn axis (eventAt), data-edge a start or end pill.
  const at = (sid, u) => `data-s="${esc(sid)}" data-at="${u}"`;
  // The forks that left after one turn, in the map's grammar (D113): a coral dot on the line, the line running right,
  // and each fork turning down its own rounded corner into its pill and its card; the cards share the width evenly
  // and are one height. A card is the fork in brief, with no line through it (it would say the fork has forks):
  // its turns, range and dates on one line, what it tried (or its name) on one, its chips and Compare. Past
  // SPLIT_COLS forks, a row of pills instead, each opening its card under the row.
  const forkCard = (k, hidden = false) => {
    const kd = state.details.get(k.id);
    const ts = kd?.turns ?? [];
    const range = ts.length ? (ts.length === 1 ? `turn ${ts[0].turn}` : `${ts[0].turn}–${ts[ts.length - 1].turn}`) : 'no turns';
    const named = title(k).kind !== 'prompt';
    const chipsOf = [k.totals.commits && ['chip c', plural(k.totals.commits, 'commit')], k.totals.pushes && ['chip c', plural(k.totals.pushes, 'push', 'pushes')],
      k.totals.files && ['chip', plural(k.totals.files, 'file')], k.last.endsOnQuestion && ['chip q', '? Left on a question']].filter(Boolean);
    return `<div class="fcard"${hidden ? ' hidden' : ''} data-fcard="${esc(k.id)}"><button class="fopen" data-zoom="${esc(k.id)}" title="Open this fork's turns">
      ${named ? `<b class="t">${esc(mapTitle(k))}</b>` : ''}<span class="k">${plural(ts.length, 'turn')} on fork <span class="sub">· ${range}${k.start ? ` · ${esc(span(k.start, k.end))}` : ''}</span></span>
      ${!named && ts[0] ? `<span class="tried">Tried: <q>${esc(ts[0].prompt)}</q></span>` : ''}</button>
      ${chipsOf.length || k.parent.redo ? `<div class="chips">${chipsOf.map(([c, t]) => `<span class="${c}">${esc(t)}</span>`).join('')}${k.parent.redo ? cmpBtn(`data-cmpf="${esc(k.id)}"`) : ''}</div>` : ''}</div>`;
  };
  const pillOf = (k, attrs) => `<button class="forkpill ${k.parent.redo ? 'redo' : ''}" ${attrs} title="${esc(label(k))}">${k.parent.redo ? '↻ Redo fork' : 'Fork'}</button>`;
  const splitRow = (ks) => {
    const after = ks[0].parent.afterTurn;
    if (ks.length > SPLIT_COLS) {
      return `<div class="fsr many" ${at(s.id, eventAt.split(after))}><span class="dot"></span><div class="fsrpills"><span class="lead">${plural(ks.length, 'fork')} left ${after ? `after turn ${after}` : 'before turn 1'}</span>
        ${ks.map((k) => `<button class="forkpill ${k.parent.redo ? 'redo' : ''}" data-fpill="${esc(k.id)}" aria-expanded="false" title="${esc(label(k))}">${k.parent.redo ? '↻ ' : '⑂ '}${esc(clip(label(k), 40))}</button>`).join('')}</div>
        <div class="fone">${ks.map((k) => forkCard(k, true)).join('')}</div></div>`;
    }
    return `<div class="fsr" ${at(s.id, eventAt.split(after))} style="--n:${ks.length}"><span class="dot"></span><div class="fcols">
      ${ks.map((k) => `<div class="fc">${pillOf(k, `data-zoom="${esc(k.id)}"`)}<i class="drop" aria-hidden="true"></i>${forkCard(k)}</div>`).join('')}</div></div>`;
  };
  // The forks off this session, grouped by the turn they left after, in turn order.
  const splitsAt = (want) => {
    const ks = forks.filter((k) => want(k.parent.afterTurn));
    return [...new Set(ks.map((k) => k.parent.afterTurn))].map((a) => splitRow(ks.filter((k) => k.parent.afterTurn === a)));
  };
  const rwRow = (r, j) => `<div class="mark rw" id="rw-${j}" ${at(s.id, eventAt.rewind(r))}><span class="dot"></span><div class="frow"><div class="rwbox"><span><span class="k">↺ Rewound here</span>
    ${plural(r.discarded.length, 'turn')} discarded${r.commits ? ` · ${plural(r.commits, 'commit')}` : ''}${r.files ? ` · ${plural(r.files, 'file')}` : ''}
    ${r.discarded[0] ? `<span class="meta">· “${esc(r.discarded[0].prompt.slice(0, 60))}”</span>` : ''}</span>${r.discarded.length ? cmpBtn(`data-cmpr="${j}"`) : ''}</div></div></div>`;
  const cpRow = (c) => `<div class="mark cp" ${at(s.id, eventAt.compaction(c))}><span class="dot"></span><div class="frow"><div class="cpbox"><span class="k">▤ Compacted here</span>
    · ${esc(c.trigger ?? 'unknown')}${c.preTokens != null ? ` · ${kTokens(c.preTokens)} → ${kTokens(c.postTokens ?? 0)} tokens` : ''}</div></div></div>`;

  const rows = [];
  const inh = d.inherited;
  // ▶ where the conversation starts, like the ■ where it ends, and the minimap's pills.
  // Session start is its own pick (D144): the pill says what the first call loaded before your first prompt.
  const startRow = (ts) => {
    const id = (chain[0] ?? s).id, st = state.details.get(id)?.start;
    const pill = st ? `<button class="spill${state.turn?.turn === 0 && state.turn.id === id ? ' on' : ''}" data-cstart="${esc(id)}" title="What Claude loaded before your first prompt">Session start · <b>${kTokens(st.total)}</b> loaded</button>` : 'Session start';
    const tn = st ? `<button class="tn" data-cstart="${esc(id)}" aria-label="Show Session start in the panel" title="Show Session start in the panel">▶</button>` : '<span class="tn" aria-hidden="true">▶</span>';
    return `<div class="turn startrow" data-s="${esc(id)}" data-edge="start">${tn}<div class="tb"><div class="tt">${pill}${ts ? `<span>${esc(fmtT(ts))}</span>` : ''}</div></div></div>`;
  };
  if (!s.parent && !inh.length) rows.push(startRow(turns[0]?.ts));
  if (inh.length) {
    const src = state.byId.get(inh[inh.length - 1].sessionId);
    // ↑ fills in the turns above; ↓ folds them away again (D114).
    rows.push(`<div class="ancbar">${actionBtn({ label: `${state.ancOpen ? 'Hide' : 'Show'} ${plural(inh.length, 'earlier turn')} inherited from ${esc(src ? label(src).slice(0, 40) : 'its parent')}`, attrs: `data-anc aria-expanded="${state.ancOpen}"`, arrow: state.ancOpen ? 'down' : 'up' })}</div>`);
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
    rows.push(`<div class="mark here" data-s="${esc(s.id)}" data-edge="start"><span class="dot"></span><div class="meta">Forked from ${esc(short(s.parent.id))}, which is no longer on disk</div></div>`);
  } else if (s.parent?.kind === 'continuation') {
    rows.push(`<div class="mark here" ${at(s.id, eventAt.split(s.parent.afterTurn))}><span class="dot"></span><div class="meta">The conversation continued here from <button class="link" data-zoom="${esc(s.parent.id)}">${esc(label(state.byId.get(s.parent.id)).slice(0, 50))}</button>, after turn ${s.parent.afterTurn}</div></div>`);
  } else if (s.parent) {
    // Coral, like the fork's dot on the canvas, with Compare inside the marker it belongs to.
    rows.push(`<div class="mark" ${at(s.id, eventAt.split(s.parent.afterTurn))}><span class="dot"></span><div class="frow"><div class="fbox"><span><span class="k">${s.parent.redo ? '↻ Redo fork' : 'Forked here'}</span>
      This session split from <button class="link" data-zoom="${esc(s.parent.id)}">${esc(clip(label(state.byId.get(s.parent.id)), 50))}</button> after turn ${s.parent.afterTurn}${s.parent.redo ? `, and ${esc(splitText(s))}` : ''}</span>
      ${s.parent.redo ? cmpBtn(`data-cmpf="${esc(s.id)}"`) : ''}</div></div></div>`);
  }
  // Marks that come before any own turn.
  rows.push(...splitsAt((a) => a < first));
  d.rewinds.forEach((r, j) => { if (r.afterTurn + 1 < first) rows.push(rwRow(r, j)); });

  for (const t of turns) {
    d.rewinds.forEach((r, j) => { if (r.afterTurn + 1 === t.turn && t.turn >= first) rows.push(rwRow(r, j)); });
    if (t.turn > first) rows.push(...splitsAt((a) => a === t.turn - 1));
    rows.push(turnRow(t, '', maxTok, s.id, !cont && s.last.endsOnQuestion && t === turns[turns.length - 1] ? { tail: s.last.assistantTail } : null));
    d.compactions.filter((c) => c.afterTurn === t.turn).forEach((c) => rows.push(cpRow(c)));
  }
  const last = turns[turns.length - 1]?.turn ?? first - 1;
  d.rewinds.forEach((r, j) => { if (r.afterTurn + 1 > last && r.afterTurn + 1 >= first) rows.push(rwRow(r, j)); });
  rows.push(...splitsAt((a) => a >= last && a >= first));
  if (cont) {
    rows.push(`<div class="mark cont" ${at(cont.id, eventAt.split(cont.parent.afterTurn))}><span class="dot"></span><div class="frow"><button class="fbtn cont" data-zoom="${esc(cont.id)}"><span class="k">Continued in a new session</span> <b>${esc(label(cont).slice(0, 60))}</b> <span class="meta">${cont.turnCount ? plural(cont.turnCount, 'turn') : 'no turns of its own'}</span></button></div></div>`);
  } else {
    // A session that ended on Claude's question ends on a coral ? instead of ■ (D44); the question itself
    // is in the last reply bubble just above (D57).
    rows.push(s.last.endsOnQuestion
      ? `<div class="turn endrow ask" data-s="${esc(s.id)}" data-edge="end"><span class="tn" aria-label="Left on a question">?</span><div class="tb"><div class="tt">Left on a question · ${esc(fmtT(s.end))}</div></div></div>`
      : `<div class="turn endrow" data-s="${esc(s.id)}" data-edge="end"><span class="tn">■</span><div class="tb"><div class="tt">${s.end ? `Last active ${esc(fmtT(s.end))}` : 'No turns of its own'}</div></div></div>`);
  }
  // The minimap: a side strip when there's room for it, else a map in the header (drawMinimap).
  const fit = stripNow(), strip = fit.mode === 'strip';
  return `<div class="stage"><div class="zv split">
    <div class="zhead z2">${actionBtn({ label: 'Zoom out', kind: 'pri', attrs: 'data-zout', arrow: 'back', key: 'Esc', tip: 'Zoom out to the timeline' })}
    <nav class="zcrumbs" aria-label="Where this session came from">${crumbs(chain)}</nav><h3 class="ztitle" title="${esc(label(s))}">${labelHtml(s)}</h3>
    <div class="ztop"><button class="btn sm zcoll" data-collapse hidden>Collapse all</button></div>
    <div class="zline">${zfacts(s, d, fam) || '<span></span>'}${s.end ? `<span class="lastact">Last active ${esc(fmtT(s.end))}</span>` : ''}</div>
    ${strip ? '' : '<div class="mmap hmap" id="mmap" aria-label="Map of this family"></div>'}</div>
    ${searchStrip(s)}<div class="zbody"><div class="zlist"><div class="turns">${rows.join('')}</div></div>
    ${strip ? `<div class="mmap vmap" id="mmap" style="--bw:${fit.width}px" aria-label="Map of this family"><div class="grip" data-grip="strip" role="separator" aria-orientation="vertical" aria-label="Map width (arrow keys)" aria-valuemin="${STRIP.min}" aria-valuemax="${fit.max}" aria-valuenow="${fit.width}" tabindex="0" title="Drag to resize"></div><div class="mcap"></div><div class="mlegend-slot"></div><div class="mcv"></div></div>` : ''}</div></div></div>`;
}

// The turn view header (D47). Left, under the title: what kind of session, chips counting what
// happened in it (forks off it, rewinds, compactions; the map's chips, only when there are any), and its
// branch. Right: how it ended, its turns with their span, and when it was last active.
function zfacts(s, d, fam) {
  const f = headerFacts(s, d, fam);
  const k = f.kind;
  const kind = !k ? ''
    : k.what === 'missing' ? '<span class="qk">Forked from a session not on disk</span>'
      : k.what === 'redo' ? `<span class="qk redo">↻ Likely redo, after turn ${k.afterTurn}</span>`
        : `<span class="qk">${k.what === 'continuation' ? 'Continued' : 'Fork,'} after turn ${k.afterTurn}</span>`;
  const chips = [
    f.forks ? `<span class="chip">⑂ ${plural(f.forks, 'fork')}</span>` : '',
    f.rewinds ? `<span class="chip rwc">↺ ${plural(f.rewinds, 'rewind')}</span>` : '',
    f.compactions ? `<span class="chip cpc">▤ compacted${f.compactions > 1 ? ` ×${f.compactions}` : ''}</span>` : '',
  ].join('');
  // What matters most about it at a glance, together on the left: what it is and, when it ended on Claude's question,
  // that (D116); then what happened in it, and its branch.
  const asked = f.question ? '<span class="qk ask">? Left on a question</span>' : '';
  const parts = [kind, asked, chips && `<span class="zchips">${chips}</span>`, f.branch ? `<span class="mono">${esc(f.branch)}</span>` : ''].filter(Boolean);
  return parts.length ? `<div class="zfacts">${parts.join('<span class="sep" aria-hidden="true">·</span>')}</div>` : '';
}


// ---------- compare ----------

function compareView(s, fam) {
  const cm = state.zoom.cmp;
  let L;
  let R;
  let badge;
  let base;
  // A column's footer (D98): its turns and commits, its rough patches in trouble's colour, when it was last
  // active; under it, how that way ended, a question in violet.
  const foot = (rows, extra) => {
    const rc = roughCounts(rows);
    const rough = [rc.failed && plural(rc.failed, 'failed call'), rc.declined && `${rc.declined} declined`, rc.blocked && `${rc.blocked} blocked`, rc.stopped && `stopped ${rc.stopped}×`].filter(Boolean);
    return [plural(rows.length, 'turn'), plural(rows.reduce((m, r) => m + (r.commits ?? 0), 0), 'commit'), ...rough.map((x) => `<span class="x">${x}</span>`)].join(' · ') + esc(extra);
  };
  const ended = (x) => (x.last.endsOnQuestion ? '<div class="end q">Left on a question</div>' : x.last.reply ? `<div class="end">Ended: <q>${esc(clip(x.last.reply, 90))}</q></div>` : '');
  if (cm.kind === 'fork') {
    const c = state.byId.get(cm.id);
    const p = state.byId.get(c.parent.id);
    base = c.parent.afterTurn;
    const pRows = state.details.get(p.id).turns.filter((t) => t.turn > base);
    const cRows = state.details.get(c.id).turns;
    badge = `<span class="tag t-likely">↻ Likely redo</span><span class="meta">The fork's first prompt matches the parent's turn ${base + 1}.</span>`;
    L = { h: 'Original', sub: label(p), id: p.id, rows: pRows, foot: foot(pRows, ` · last active ${fmtT(p.end)}`) + ended(p) };
    R = { h: '↻ Redo fork', sub: label(c), id: c.id, rows: cRows, foot: foot(cRows, ` · last active ${fmtT(c.end)}`) + ended(c) };
  } else {
    const d = state.details.get(s.id);
    const r = d.rewinds[cm.i];
    base = r.afterTurn;
    const gone = r.discarded.map((t, k) => ({ turn: base + k + 1, ts: t.ts, prompt: t.prompt }));
    const kept = d.turns.filter((t) => t.turn > base);
    badge = `<span class="tag t-sure">↺ Confirmed rewind</span><span class="meta">The discarded turns are still in this session's transcript, off its active path.</span>`;
    L = { h: '↺ Rewound', sub: 'Discarded', rows: gone, foot: esc(`${plural(gone.length, 'turn')} · ${plural(r.commits, 'commit')} · ${plural(r.files, 'file')} · discarded`) };
    R = { h: 'Kept', sub: label(s), id: s.id, rows: kept, foot: foot(kept, ` · last active ${fmtT(s.end)}`) + ended(s) };
  }
  const bare = (w) => nrm(w).replace(/^[("'`]+|[)"'`.,;:!?]+$/g, '');
  const words = (v) => new Set(nrm(v).split(' ').map(bare));
  const Lw = words(L.rows[0]?.prompt);
  const Rw = words(R.rows[0]?.prompt);
  const diff = (t, other) => esc(t).split(/(\s+)/).map((w) => (w.trim() && !other.has(bare(w)) ? `<mark>${w}</mark>` : w)).join('');
  // A turn's number opens it in its own session's turn view (rule 33); a discarded turn has none to open. Its
  // chips are the map's: rough patches, commits, pushes, files (D98).
  const num = (r, k, id) => (id && r.turn !== undefined
    ? `<button class="tn2" data-cmp-open="${esc(id)}" data-turn="${r.turn}" title="Open turn ${r.turn} in its turn view" aria-label="Open turn ${r.turn} in its turn view">${r.turn}</button>`
    : `<span class="tn2">${base + k + 1}</span>`);
  const rowChips = (r) => (r.failed ? chipList({ rewinds: 0, compactions: 0, ...roughCounts([r]), commits: r.commits, pushes: r.pushes, files: r.files.length }) : [])
    .map(([cls, text]) => `<span class="${cls}">${esc(text)}</span>`).join('');
  const cell = (c, k, other) => {
    const r = c.rows[k];
    return r ? `<div class="cc"><div class="tt">${num(r, k, c.id)}${esc(fmtT(r.ts))}${rowChips(r)}</div><p>${k === 0 ? diff(r.prompt, other) : esc(r.prompt)}</p></div>` : '<div class="cc none"></div>';
  };
  const n = Math.max(L.rows.length, R.rows.length);
  const rows = Array.from({ length: n }, (_, k) => cell(L, k, Rw) + cell(R, k, Lw)).join('');
  const head = (c) => `<div class="ch">${c.id ? `<button class="link" data-zoom="${esc(c.id)}">${esc(c.h)}</button>` : esc(c.h)}<small title="${esc(c.sub)}">${esc(c.sub)}</small></div>`;
  return `<div class="stage"><div class="zv">
    <div class="zhead">${actionBtn({ label: 'Back to turns', kind: 'pri', attrs: 'data-cmpx', arrow: 'back', key: 'Esc', tip: 'Back to the turns' })}<div class="zt"><div class="crumbs">${[...chainOf(s), s].map((c) => esc(clip(label(c), 26))).join(' › ')}</div>
    <h3>Turn ${base + 1}, two ways</h3><div>${badge}</div></div></div>
    <div class="cmp">${head(L)}${head(R)}${rows}<div class="cf">${L.foot}</div><div class="cf">${R.foot}</div></div>
    <p class="meta" style="padding:0 16px 14px">Underlined words in the first row are the ones that differ between the two prompts.</p></div></div>`;
}

// ---------- detail panel ----------

// The panel follows the selection (D37): the whole session (its card, Session start, a fork's pill, a rail
// row, and always while zoomed: D41, D100), or its outcome card.
function renderDetail() {
  const s = state.sel && state.byId.get(state.sel.id);
  if (!s) { $('detail').innerHTML = '<p class="meta">Select a session.</p>'; return; }
  const d = state.details.get(s.id);
  if (!d) { $('detail').innerHTML = `<div class="kicker">${esc(label(s))}</div><p class="meta">Loading…</p>`; return; }
  const fam = famOf(s.id);
  const at = state.zoom ? 'whole' : state.sel.at;
  // Another session opens on its overview; within one, the tab stays as you left it, from turn to turn (D144).
  if (state.tabFor !== s.id) { state.tab = 'overview'; state.call = null; state.tabFor = s.id; }
  const startPick = state.zoom && state.turn?.turn === 0 && state.details.get(state.turn.id)?.start ? state.byId.get(state.turn.id) : null;
  const picked = state.zoom && state.turn && state.details.get(state.turn.id)?.turns?.find((t) => t.turn === state.turn.turn);
  let html;
  if (startPick) html = startPanel(startPick, state.details.get(startPick.id));
  else if (picked) html = turnPanel(state.byId.get(state.turn.id), state.details.get(state.turn.id), picked);
  else if (at === 'end') html = endPanel(s, d) + foot(s);
  else html = wholePanel(s, d, fam);
  $('detail').innerHTML = html;
  settleExch();
  ringPick();
}

// The turn view's ring follows the pick: a turn, or Session start's pill (D144).
function ringPick() {
  const t = state.zoom ? state.turn : null;
  for (const row of document.querySelectorAll('.zlist .turn[data-turn]')) {
    row.classList.toggle('picked', Boolean(t) && row.dataset.s === t.id && Number(row.dataset.turn) === t.turn);
  }
  for (const b of document.querySelectorAll('.zlist [data-cstart]')) {
    const on = t?.turn === 0 && b.dataset.cstart === t.id;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  }
}

// The panel's Zoom button, with the faster way under it (D46).
// How many forks at one split the turn view lays out side by side; past it, a row of pills (D113).
const SPLIT_COLS = 4;

// One button for an action, the same look and behaviour everywhere (D107, D108). Its arrow (back: ← before the
// label; forward: → after it; up or down: ↑ or ↓ before it, for showing or folding what's above, D114) and its key (a chip after the label, announced as aria-keyshortcuts) are icons on the
// label's centre line. The faster way is a quiet second line under it: what else does it ("or double-click it on
// the map"), or its key ("or press Esc", D118). kind: 'pri' (green) or '' (white); tip: the tooltip, which names the
// key too; wide: the panel's full-width row.
const KEYS = { Esc: 'Escape' };
function actionBtn({ label, attrs = '', kind = '', arrow = null, key = null, faster = null, tip = null, wide = false }) {
  const icon = (c) => `<span class="ic" aria-hidden="true">${c}</span>`;
  const before = { back: '←', up: '↑', down: '↓' }[arrow];
  const line = `${before ? icon(before) : ''}<span>${label}</span>${arrow === 'forward' ? icon('→') : ''}`;
  if (key) faster = `or press <kbd aria-hidden="true">${key}</kbd>`;
  const btn = `<button class="btn act ${kind}" ${attrs}${key ? ` aria-keyshortcuts="${KEYS[key]}"` : ''}${tip ? ` title="${esc(tip)}${key ? ` (${key})` : ''}"` : ''}><span class="lbl">${line}</span>${faster ? `<span class="sub">${faster}</span>` : ''}</button>`;
  return wide ? `<div class="zrow">${btn}</div>` : btn;
}
const zoomBtn = (text) => actionBtn({ label: text, kind: 'pri', attrs: 'data-zin', arrow: 'forward', faster: 'or double-click it on the map', wide: true });
const cwdOf = (s) => s.cwds[0] ?? projectOf(s.projectKey)?.cwd ?? s.projectKey;
const foot = (s) => `<div class="foot"><div><code>${esc(short(s.id))}</code> · ${esc(cwdOf(s))}${s.branches.length ? ` · <code>${esc(s.branches[s.branches.length - 1])}</code>` : ''}</div></div>`;
// Resume and Fork again (D48): the plain command first, which finds the session from any folder; under
// it, quieter, the same from where the session ended (its folder, or its worktree from the main
// checkout), which can fail if that folder is gone.
// A command in a box the width of the panel, with a clipboard in its top right that copies it (D73).
const CLIP = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="2" width="9" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3 5v7a2 2 0 0 0 2 2h6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
const TICK = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const cmdRow = (c, cls = '') => `<div class="cmd ${cls}"><code>${esc(c)}</code><button class="cpy" data-copy="${esc(c)}" aria-label="Copy the command" title="Copy">${CLIP}</button></div>`;
function cmds(s) {
  const cwd = s.cwds[s.cwds.length - 1] ?? projectOf(s.projectKey)?.cwd;
  return [['Resume', false], ['Fork again', true]].map(([name, fork]) => {
    const f = resumeCommand(cwd, s.id, fork);
    const note = f?.kind === 'worktree' ? 'Through its worktree, from the main checkout (if the worktree was kept)' : 'From its folder, if it still exists';
    return `<div class="kicker">${name}</div>${cmdRow(`claude --resume ${s.id}${fork ? ' --fork-session' : ''}`)}${f ? `<div class="kicker alt">${note}</div>${cmdRow(f.cmd, 'alt')}` : ''}`;
  }).join('');
}
const work = (commits, files) => [commits && plural(commits, 'commit'), files && plural(files, 'file edit')].filter(Boolean).join(', ');
// An anchor, not a button, so a long name wraps like the text around it.
const sessLink = (id, text) => (state.byId.has(id) ? `<a href="#" class="slink" data-pick="${esc(id)}">${esc(text ?? label(state.byId.get(id)))}</a>` : esc(short(id)));


// Files changed in some turns (D58, D59): the session's folder's files first, up to cap, the rest behind a
// "+N more" button; then the files outside the folder, always listed. "new" when one of the turns created
// the file, after its name, and ×N on every file (N of them changed it; 1 included), on the right. A long path is
// cut in the middle, so the file name stays whole; the full path is on hover.
function fileRows(turns, cap = Infinity) {
  const fl = fileCounts(turns);
  if (!fl.length) return '<div class="kicker">No files changed.</div>';
  const inside = fl.filter(([f]) => !isOutside(f));
  const outside = fl.filter(([f]) => isOutside(f));
  const hint = '×N: changed in N turns'; // "new" explains itself
  // Left: the path, then "new" right after the file name (the badge counts toward the room the path has);
  // right: the count.
  const row = ([f, n, made], i) => {
    const cut = Math.max(f.lastIndexOf('/'), f.lastIndexOf('\\')) + 1;
    return `<li${i >= cap ? ' hidden' : ''}><span class="p" title="${esc(f)}"><span class="dir">${esc(f.slice(0, cut))}</span><span class="tail"><span class="fn">${esc(f.slice(cut))}</span>${made ? '<span class="fnew">new</span>' : ''}</span></span><span class="n">×${n}</span></li>`;
  };
  const more = inside.length - cap;
  return `<div class="fhint">${hint}</div>${inside.length ? `<ul class="files">${inside.map(row).join('')}</ul>` : ''}
    ${more > 0 ? `<button class="link fmore" data-files-more>+${more} more</button>` : ''}
    ${outside.length ? `<div class="osub"><b>Outside this folder</b> ${outside.length}</div><ul class="files">${outside.map((r) => row(r, 0)).join('')}</ul>` : ''}`;
}


// A session's Turns (D93, D94, D100): each row a button that opens the turn, its prompt clamped to 2 lines and
// the start of Claude's reply under it; rewound prompts struck in the slot they held; compactions inline; a
// row where each fork left, its coral dot in the number column, that picks the fork.
function turnButtons(rows, shown = null) {
  if (!rows.length) return '<div class="kicker">No turns.</div>';
  const row = (r, attrs) => {
    if (r.kind === 'fork') {
      return `<li${attrs} class="fk"><span class="n"><i class="dot" aria-hidden="true"></i></span><span class="fb"><span class="k">${r.redo ? '↻ Redo fork' : '⑂ Forked here'}</span> ${sessLink(r.id)}</span></li>`;
    }
    if (r.kind === 'compaction') {
      const tok = r.preTokens != null ? `: context ${kTokens(r.preTokens)} → ${kTokens(r.postTokens ?? 0)} tokens` : '';
      return `<li${attrs} class="cp"><span class="n">▤</span><span class="p">Compacted (${esc(r.trigger ?? 'unknown')})${tok}</span></li>`;
    }
    if (r.kind === 'rewound') {
      const w = r.commits !== undefined ? work(r.commits, r.files) : '';
      return `<li${attrs} class="gone"><button class="trow" data-open-turn="${r.turn}" title="Rewound, sent ${esc(fmtT(r.ts))}"><span class="n">${r.turn}</span><span class="p">${esc(r.prompt)}</span><span class="m">rewound${w ? ` · ${esc(w)}` : ''}</span></button></li>`;
    }
    const ask = asks(r);
    const rough = [r.failed.filter((f) => f.why === 'error').length && plural(r.failed.filter((f) => f.why === 'error').length, 'failed call'),
      r.failed.filter((f) => f.why === 'declined').length && `${r.failed.filter((f) => f.why === 'declined').length} declined`,
      r.failed.filter((f) => f.why === 'blocked').length && `${r.failed.filter((f) => f.why === 'blocked').length} blocked`,
      r.stopped && `stopped ${r.stopped}×`].filter(Boolean).map((x) => `<span class="rp">${x}</span>`);
    const m = [r.kept && 'kept', r.commits && plural(r.commits, 'commit'), r.pushes && plural(r.pushes, 'push', 'pushes'), ...rough].filter(Boolean).join(' · ');
    const reply = r.reply ? `<span class="r${ask ? ' q' : ''}">${speaker(ask ? 'asked' : 'claude')}${esc(r.reply.replace(/\s+/g, ' '))}</span>` : '';
    return `<li${attrs}><button class="trow" data-open-turn="${r.turn}" title="${esc(fmtT(r.ts))}"><span class="n">${r.turn}</span><span class="p">${esc(r.prompt)}</span>${reply}<span class="m ${r.kept ? 'kept' : ''}">${m}</span></button></li>`;
  };
  // A long list folds its middle (foldTurns): each folded run waits behind "+N more" in its place.
  const out = [];
  let run = 0;
  rows.forEach((r, i) => {
    if (!shown || shown[i]) { out.push(row(r, '')); return; }
    if (shown[i - 1] !== false) {
      run++;
      const end = shown.indexOf(true, i);
      const n = rows.slice(i, end === -1 ? rows.length : end).filter((x) => x.kind === 'turn').length;
      out.push(`<li class="smore"><button class="link fmore" data-turns-more="${run}">+${n} more</button></li>`);
    }
    out.push(row(r, ` hidden data-run="${run}"`));
  });
  return `<ol class="tlist rows">${out.join('')}</ol>`;
}
// Whether a turn's final message ends on a question, as the session's end is judged (endsOnQuestion).
const asks = (t) => Boolean(t.reply) && !t.replyTruncated && t.reply.trimEnd().endsWith('?');

// Rough patches (D94): what went wrong in a range, each with its turn.
const WHY = { error: ['failed call', 'failed calls'], declined: ['declined by you', 'declined by you'], blocked: ['blocked', 'blocked'] };
function roughSection(rows) {
  const items = roughPatches(rows);
  if (!items.length) return emptyFold('rough', 'Rough patches', 'No failed, declined or blocked calls, rewinds or stops.');
  const code = (c) => (c.command ? `<code>${esc(c.command)}</code>` : `<code>${esc(c.tool)}</code>`);
  const li = (it) => {
    let body;
    if (it.kind === 'rewound') {
      const w = work(it.commits, it.files);
      body = `<s>${esc(clip(it.prompt, 80))}</s> was <span class="x">rewound</span>${w ? ` (${esc(w)})` : ''}${it.wentWith ? `; went with <q>${esc(clip(it.wentWith, 80))}</q>` : ''}`;
    } else if (it.kind === 'stopped') body = `You <span class="x">stopped Claude</span>${it.count > 1 ? ` ${it.count}×` : ''}`;
    else {
      const [one, many] = WHY[it.kind];
      const shown = it.calls.slice(0, 3).map(code).join(', ');
      body = `<span class="x">${it.calls.length} ${it.calls.length === 1 ? one : many}</span>: ${shown}${it.calls.length > 3 ? ` +${it.calls.length - 3} more` : ''}`;
    }
    return `<li><span class="n">Turn ${it.turn}</span><span>${body}</span></li>`;
  };
  const n = (k) => items.filter((x) => x.kind === k).reduce((t, x) => t + (x.calls?.length ?? x.count ?? 1), 0);
  const summary = [n('rewound') && plural(n('rewound'), 'rewind'), n('error') && plural(n('error'), 'failed call'), n('declined') && `${n('declined')} declined`,
    n('blocked') && `${n('blocked')} blocked`, n('stopped') && `stopped ${n('stopped')}×`].filter(Boolean).join(' · ');
  return fold('rough', `Rough patches (${items.length})`, summary, `<ol class="rplist">${items.map(li).join('')}</ol>`);
}

// How a fork split (D94, D104-D106), as a thread: what you and Claude said at the turn it split after, on the
// session's green line; the split's coral dot; then each way, side by side and of one height, led by what you sent
// next and how long after Claude's reply. The parent's line goes straight on into its green card; the fork leaves
// right, round a corner, into its coral one, as on the map. How each way ended is the cards' quiet footer. Other
// forks at the split get a line each.
function splitBlock(s, fam) {
  const parent = state.byId.get(s.parent.id);
  const pd = state.details.get(parent.id);
  if (!pd || pd instanceof Promise) return ''; // the parent is still loading; the panel renders again when it's in
  const info = splitInfo(fam, (id) => state.details.get(id), s);
  const x = sinceSplit(s, parent, pd);
  const later = (t) => (info.sharedAt && t ? `+${elapsed(info.sharedAt, t).replace('under a minute', '<1 min')}` : '');
  const bubble = (who, text, { q = false, when = '', cls = '' } = {}) =>
    msgBubble(who, esc(text), { full: text, lines: cls === 'cl' ? 2 : 3, q, when, tip: `After Claude’s reply at turn ${info.afterTurn}`, cls });
  const facts = (v) => [plural(v.turns, 'turn'), v.commits ? plural(v.commits, 'commit') : 'no commits', v.pushes && 'pushed', v.files && plural(v.files, 'file')].filter(Boolean).join(' · ');
  const end = (v) => (v.question ? '<span class="q">Left on a question</span>' : v.reply ? `<span>Ended: <q>${esc(clip(v.reply, 80))}</q></span>` : '');
  const out = (v) => `<div class="out"><span>${facts(v)}</span>${end(v)}</div>`;
  const r = info.sharedReply;
  const asked = r && !r.cut && r.text.trimEnd().endsWith('?');
  const thread = info.shared ? `<div class="thread">
      <div class="from">Shared with ${sessLink(parent.id)} up to turn ${info.afterTurn}</div>
      ${bubble(speaker('you', ` · turn ${info.afterTurn}`), info.shared)}
      ${r ? bubble(speaker(asked ? 'asked' : 'claude'), `${r.text}${r.cut ? '…' : ''}`, { q: asked, cls: 'cl' }) : ''}
      ${info.sharedAt ? `<div class="when">${esc(fmtT(info.sharedAt))}</div>` : ''}</div>`
    : `<div class="nothread">Forked from ${sessLink(parent.id)} before its first turn: nothing was shared.</div>`;
  // An unnamed fork is called by its first prompt (D43), which its bubble already shows: then it carries no name.
  const forkName = title(s).kind === 'prompt' ? '' : `<span class="name">${esc(label(s))}</span>`;
  const redo = info.redo ? `<span class="tag t-likely" title="${info.redo === 'same' ? 'The same prompt as the parent’s next' : 'It edits the parent’s next prompt'}">↻ likely redo</span>` : '';
  const parentWay = `<div class="way parent"><div class="hd"><span class="name">${sessLink(parent.id)}</span><span class="role"><span class="r">Parent</span></span></div>
    ${info.parentNext ? `${bubble(speaker('you'), info.parentNext, { when: later(info.parentNextAt) })}${out(x.parent)}` : '<div class="none">You didn’t go on after this; it ended here.</div>'}</div>`;
  const forkWay = `<div class="way fork"><div class="hd">${forkName}<span class="role"><span class="r">This fork</span>${redo}</span></div>
    ${info.tried ? bubble(speaker('you'), info.tried, { when: later(info.forkedAt) }) : '<div class="none">No turns after forking.</div>'}${out(x.fork)}</div>`;
  const also = info.siblings.map((c) => `<div><i></i><span>Also forked here${c.redo ? ' (↻ likely redo)' : ''}${later(c.at) ? `, ${esc(later(c.at))}` : ''}: ${sessLink(c.id)}</span></div>`).join('');
  return `<h3 class="splith">How it split${info.afterTurn ? ` <span>· after turn ${info.afterTurn}</span>` : ''}</h3><div class="fsplit">${thread}
    <div class="branch">${info.shared ? '<span class="dot"></span>' : ''}<span class="go"></span><span class="off"></span></div>
    <div class="ways">${parentWay}${forkWay}</div>${also ? `<div class="also">${also}</div>` : ''}</div>`;
}

// One turn (D94), picked in the turn view: what the list beside it can't show. Its numbers, rough
// patches, tool calls by tool, files edited and read, context per call; not the conversation again.
// Claude's reply to the turn, as the last exchange shows it (D140): left on a question at the session's end, the
// question in violet; cut at four lines. Words a search found are marked, as in the list beside it.
function turnReply(s, d, t, terms) {
  if (t.reply === undefined) return '';
  if (!t.reply) return '<div class="kicker">Claude wrote no reply text.</div>';
  if (t === d.turns[d.turns.length - 1] && s.last.endsOnQuestion && !terms.length) return lastReplyBubble(s, t.reply, true);
  return msgBubble(speaker('claude'), `${marked(t.reply, terms)}${t.replyTruncated ? '…' : ''}`, { lines: EXCH_LINES.claude, more: true });
}

// A turn panel's first line: the turn and the tokens written, its time in the chip.
function turnOpening(d, t) {
  const head = `Turn ${t.turn} of ${d.turns[d.turns.length - 1].turn}`, tokens = t.outputTokens && kTokens(t.outputTokens);
  return dhead(tokens ? `${head} · <b class="kb">${tokens}</b> tokens<span class="wr"> written</span>` : head, tokens ? `${head} · ${tokens} tokens written` : head, fmtT(t.ts));
}

function turnPanel(s, d, t) {
  const terms = state.hl?.id === s.id ? state.hl.terms : [];
  const top = `${turnOpening(d, t)}
    <h2 class="ptitle" title="${esc(label(s))}">${labelHtml(s)}</h2>
    ${actionBtn({ label: 'Session overview', attrs: 'data-turn-off', arrow: 'back', wide: true, faster: state.found ? 'and ends the search' : null })}${tabRow()}`;
  // The breakdown at the turn's last call, or the call picked in it (D144).
  if (state.tab === 'breakdown') {
    const end = callIndex(d, t.turn, t.contextByCall.length - 1);
    const ctx = ctxOf(s.id);
    const mine = ctx && Number.isInteger(state.call) && callList(ctx)[state.call]?.turn === t.turn;
    return `${top}${breakdown(s, mine ? state.call : end)}`;
  }
  // What the turn did that no section below shows (tool calls have their own heading, D140).
  const done = [t.commits && plural(t.commits, 'commit'), t.pushes && plural(t.pushes, 'push', 'pushes')].filter(Boolean).join(' · ');
  const rough = roughPatches(turnList(d, t.turn, t.turn)).filter((x) => x.kind !== 'rewound');
  const rp = rough.length ? fold('trough', 'Rough patches', [t.failed.length && plural(t.failed.length, 'call'), t.stopped && 'you stopped Claude'].filter(Boolean).join(' · '), `<ol class="rplist">${t.failed.map((f) => `<li><span class="n">Call ${f.at}</span><span><span class="x">${{ error: 'Failed', declined: 'You declined it', blocked: 'Blocked' }[f.why]}</span>: <code>${esc(f.command ?? f.tool)}</code></span></li>`).join('')}${t.stopped ? `<li class="whole">You <span class="x">stopped Claude</span> in this turn${t.stopped > 1 ? `, ${t.stopped}×` : ''}</li>` : ''}</ol>`) : emptyFold('trough', 'Rough patches', 'No failed, declined or blocked calls, and you didn\'t stop Claude.');
  const tr = toolRows(t);
  const tools = tr.length ? fold('ttools', `<span title="Each bar: that tool's share of the turn's ${plural(t.toolCalls, 'tool call')}; a full bar would be all of them. Red: calls that failed, were declined or were blocked">Tool calls (${t.toolCalls})</span>`, tr.map((r) => `${r.tool} ${r.n}`).join(' · '), `<ul class="tcalls">${tr.map((r) => {
    // The bar has the row to itself (user review): its length is the tool's share of the turn's calls, the
    // part that went wrong first; the numbers are in the tooltip, and read out.
    const bad = r.error + r.declined + r.blocked;
    const tip = [`${r.tool}: ${r.n} of ${plural(t.toolCalls, 'call')}`, r.error && `${r.error} failed`, r.declined && `${r.declined} declined`, r.blocked && `${r.blocked} blocked`].filter(Boolean).join(' · ');
    return `<li title="${esc(tip)}"><code>${esc(r.tool)}</code><span class="barw" role="img" aria-label="${esc(tip)}"><i class="f" style="width:${(100 * bad / t.toolCalls).toFixed(1)}%"></i><i style="width:${(100 * (r.n - bad) / t.toolCalls).toFixed(1)}%"></i></span></li>`;
  }).join('')}</ul>`) : emptyFold('ttools', 'Tool calls', 'Claude answered without calling a tool.');
  const fileRow = (f, what) => `<li><span class="p" title="${esc(f)}">${esc(f)}</span><span class="n">${what}</span></li>`;
  const files = t.files.length || t.read.length ? fold('tfiles', 'Files', [t.files.length && `${t.files.length} edited`, t.read.length && `${t.read.length} read`].filter(Boolean).join(' · '),
    `<ul class="files">${t.files.map((f) => fileRow(f, t.created.includes(f) ? 'new' : 'edited')).join('')}${t.read.map((f) => fileRow(f, 'read')).join('')}</ul>`) : emptyFold('tfiles', 'Files', 'No files edited or read in this turn.');
  // The same opening as every panel, and as the search result it may have come from (D130 to D133): the turn and
  // the tokens written, its time in the chip; the session's name; the way back to the session's panel where the others
  // have their button, saying under it when it also ends a search (D139). Turns are stepped in the list, or by the
  // search strip's ‹ › (which picks them, D135).
  return `${top}
    <h3>Prompt and reply</h3><div class="exch">${msgBubble(speaker('you'), `${marked(t.prompt, terms)}${t.truncated ? '…' : ''}`, { lines: EXCH_LINES.you, more: true })}
    ${turnReply(s, d, t, terms)}</div>${done ? `<div class="kicker">${done}</div>` : ''}
    ${rp}${tools}${files}${turnContext(d, t, Math.max(...d.turns.flatMap((x) => x.contextByCall)))}`;
}

// Context, per call, for one turn: a bar per call to Claude, its height how full the context was against
// the session's fullest call (top), so a turn's bars compare with the session's; the fullest is dark.
// The turn starts where the one before ended, or after a compaction between them (contextAround), which
// the section names; so does one inside the turn or right after it.
function turnContext(d, t, top) {
  const c = t.contextByCall;
  if (!c.length) return emptyFold('tctx', 'Context, per call', 'No calls to Claude recorded for this turn.');
  const W = 300, H = 34, w = W / c.length, gap = c.length > 20 ? 1 : 1.5;
  // Each call's column takes the pointer, whole height, and names the call and its size (user review: the
  // explaining goes in hovers, not under the heading).
  const bars = c.map((v, i) => `<g><title>Call ${i + 1} of ${c.length}: ${kTokens(v)} in context${v === top ? ', the session\'s fullest' : ''}. Click for what's in it</title><rect class="slice" data-tcall="${callIndex(d, t.turn, i)}" x="${(i * w).toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${H}"/><rect class="${v === top ? 'peak' : 'b'}" x="${(i * w + gap / 2).toFixed(2)}" y="${(H - (v / top) * H).toFixed(2)}" width="${Math.max(0.6, w - gap).toFixed(2)}" height="${((v / top) * H).toFixed(2)}" rx="1"/></g>`).join('');
  const at = contextAround(d, t);
  const start = at.start;
  const cp = (x, when) => `<div class="cpnote">▤ Compacted ${when} (${esc(x.trigger ?? 'unknown')})${x.preTokens != null ? `: ${kTokens(x.preTokens)} → ${kTokens(x.postTokens ?? 0)} tokens` : ''}</div>`;
  const from = at.from === 'compaction' ? ' after the compaction' : at.from === 'prev' ? ` (end of turn ${d.turns[d.turns.indexOf(t) - 1].turn})` : '';
  return fold('tctx', `<span title="A bar per call to Claude: how full the context was, against the session's fullest call (${kTokens(top)})">Context, per call</span>`, `${kTokens(start)} → ${kTokens(t.context ?? c[c.length - 1])}`, `${at.before ? cp(at.before, 'before this turn') : ''}<svg class="cstrip tcstrip" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Context per call: ${c.length} calls, ended at ${kTokens(c[c.length - 1])}, against the session's fullest, ${kTokens(top)}">${bars}</svg>
    <div class="clbl"><span>${plural(c.length, 'call')}</span><span>At the end <b>${kTokens(c[c.length - 1])}</b></span></div>
    <div class="cfrom">Started at <b>${kTokens(start)}</b>${from} → ended at <b>${kTokens(c[c.length - 1])}</b> · ${signed(shownChange(start, c[c.length - 1]))}</div>
    ${at.during ? cp(at.during, 'during this turn') : ''}${at.after ? cp(at.after, `after this turn, before turn ${t.turn + 1}`) : ''}`);
}

// ---------- what's in context (D143, D144) ----------

// A call's place in callList: 1 + the calls of the turns before, + c (from 0) in its own; c = -1 is the call before
// the turn (the end of the one before, or Session start).
function callIndex(d, turn, c) {
  let n = 1;
  for (const t of d.turns) {
    if (t.turn === turn) return n + c;
    n += t.contextByCall.length;
  }
  return n - 1;
}

const CB_ICONS = {
  calls: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14V9M5.5 14V6M9 14V8M12.5 14V3" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg>',
  time: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 14V10l4-2.5 3.5 1 5.5-5V14Z" fill="currentColor" opacity=".35"/><path d="M1.5 10l4-2.5 3.5 1 5.5-5" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" fill="none"/></svg>',
  info: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 7.2v4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="8" cy="4.9" r="1" fill="currentColor"/></svg>',
};

// The panel's tabs (D144), with the ⓘ for the dialog at the row's end. only: Session start, which is only a
// breakdown, gets the one tab.
const TABS = [['overview', 'Overview'], ['breakdown', 'Context breakdown']];
const tabRow = (only = false) => `<div class="ptabs"><span role="tablist" aria-label="What the panel shows">${(only ? TABS.slice(1) : TABS).map(([t, l]) => `<button role="tab" data-ptab="${t}" aria-selected="${only || state.tab === t}" tabindex="${only || state.tab === t ? 0 : -1}">${l}</button>`).join('')}</span><button class="ib info" data-cinfo aria-label="What the context breakdown shows" title="What the context breakdown shows">${CB_ICONS.info}</button></div>`;

// The breakdown's views (D144): one entry each, so a new view only adds an entry; each draws in the same slot. The
// choice is a preference, kept across sessions and reloads.
const CB_VIEWS = [['calls', 'Every call'], ['time', 'Over time']];
const PREFS = { view: 'hindsight.cbView', rail: 'hindsight.railW', panel: 'hindsight.panelW' };
const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem(PREFS[k]); if (v === null) localStorage.removeItem(PREFS[k]); else localStorage.setItem(PREFS[k], v); } catch { /* private mode */ } return null; };
const cbView = () => (CB_VIEWS.some(([v]) => v === pref('view')) ? pref('view') : CB_VIEWS[0][0]);

// Where a pick is, for the headline and the slider.
function cbWhere(list, i) {
  const c = list[i];
  if (c.start) return 'Before your first prompt'; // the panel's opening already says Session start; one line at 1280
  return `${c.call === c.of ? 'End of turn' : 'Turn'} ${c.turn} · call ${c.call} of ${c.of}`;
}
const cbTotal = (list, i) => `<b>${kTokens(list[i].total)}</b> <span>in context</span><div class="kicker">${esc(cbWhere(list, i))}</div>`;

// Colours shared by the views and the rows (D155, tokens.css): a colour per layer, the same in every session: setup, your
// prompts, Claude's text, tool results, what Claude Code added. A layer's rows are shades of its colour, the first (its
// largest) the layer's own, so a band and its biggest row match; blue stays the pick's.
const shade = (layer, i, n) => `color-mix(in srgb, var(--l-${layer}) ${Math.round(100 - (50 * i) / Math.max(1, n - 1))}%, transparent)`; // 100% to 50%
const layersOf = new WeakMap(); // ctx -> contextLayers, computed once per payload
const cbLayers = (ctx, list) => { if (!layersOf.has(ctx)) layersOf.set(ctx, contextLayers(ctx, list)); return layersOf.get(ctx); };
// Each layer's kinds in the session, largest first (at its largest), so a row's shade never changes with the pick.
const membersOf = new WeakMap(); // ctx -> Map(layer -> kinds)
function layerMembers(ctx, list) {
  if (membersOf.has(ctx)) return membersOf.get(ctx);
  const most = new Map();
  list.forEach((_, i) => { for (const r of inContext(ctx, list, i).conv.rows) most.set(r.kind, Math.max(most.get(r.kind) ?? 0, r.tokens)); });
  const m = new Map();
  for (const [k] of [...most].sort((a, b) => b[1] - a[1])) m.set(layerOf(k), [...(m.get(layerOf(k)) ?? []), k]);
  membersOf.set(ctx, m);
  return m;
}
const convColour = (ctx, list, kind) => { const l = layerOf(kind), ks = layerMembers(ctx, list).get(l) ?? [kind]; return shade(l, Math.max(0, ks.indexOf(kind)), ks.length); };

const VIZ_W = 300;
// A compaction's ink line in a chart (the glance strip, Every call), named on hover like the columns around it: the
// line takes the pointer, and the column after it says so in its own tooltip too.
const CP_TIP = 'Compacted before it: the conversation is counted again from here';
const cpLine = (x, h) => `<line class="cp" x1="${x.toFixed(2)}" x2="${x.toFixed(2)}" y1="0" y2="${h}"><title>${CP_TIP}</title></line>`;
const VIZ_H = 96; // the slot's height (D144), so switching views moves nothing; in panel.css too
// Every call: a bar per call, Session start a lighter first column, against the session's fullest; an ink line
// after a compaction. Past BREAKDOWN.columns picks, a column per turn (callColumns, columnLayout). The picked call's
// column is the hot one; a column of several calls is tinted instead, with a full-height line at the call's place in
// it, so you see where in the turn you are. Each column picks its call (a turn's column, the turn's end).
function cbCalls(list, i) {
  const peak = Math.max(...list.map((c) => c.total));
  const { byTurn, cols, place } = columnLayout(list, VIZ_W), { at } = place(VIEW_PLACE.calls);
  const picked = cols.find((c) => i >= c.from && i <= c.to);
  const gap = cols.length > 60 ? 0.5 : cols.length > 20 ? 1 : 1.5;
  const tip = (c) => (c.calls === 1 ? `${cbWhere(list, c.from)}: ${kTokens(list[c.from].total)} in context`
    : c.turns[0] === c.turns[1] ? `Turn ${c.turns[0]} · ${c.calls} calls: ${kTokens(c.value)} at its end`
      : `Turns ${c.turns[0]}–${c.turns[1]} · ${c.calls} calls: up to ${kTokens(c.value)}`) + (c.compaction ? `. ${CP_TIP}` : '');
  const y = (v) => VIZ_H - (v / peak) * VIZ_H;
  const bars = cols.map((c) => {
    const hot = c !== picked ? '' : c.calls > 1 ? ' hotturn' : ' hot';
    return `<g><title>${esc(tip(c))}</title><rect class="slice" data-cbcall="${c.to}" x="${c.x.toFixed(2)}" y="0" width="${c.w.toFixed(2)}" height="${VIZ_H}"/><rect class="${c.start ? 'st' : 'b'}${hot}" x="${(c.x + gap / 2).toFixed(2)}" y="${y(c.value).toFixed(2)}" width="${Math.max(0.6, c.w - gap).toFixed(2)}" height="${(VIZ_H - y(c.value)).toFixed(2)}" rx="1"/></g>`;
  }).join('');
  const needle = picked.calls > 1 ? `<line class="cbat" x1="${at(i).toFixed(2)}" x2="${at(i).toFixed(2)}" y1="0" y2="${VIZ_H}"/>` : '';
  // Calls flow on without a break between turns (user review, 2026-12-21); only a compaction draws its ink line.
  const seps = cols.map((c) => (c.compaction ? cpLine(c.x, VIZ_H) : '')).join('');
  return `<svg class="cstrip cbstrip" viewBox="0 0 ${VIZ_W} ${VIZ_H}" preserveAspectRatio="none" role="img" aria-label="${byTurn ? 'A column per turn' : 'A bar per call'}, against the session's fullest, ${kTokens(peak)}">${inView(bars + seps)}${needle}</svg>`;
}
// Over time: the session's context as layers (setup, then the conversation's fixed layers, D155), on the same layout
// as Every call (columnLayout), each pick at its slot's end (D170): Session start's layers held flat across its block,
// then each call, the last on the content's right edge, so the area is even in the card and ends at the last call.
// Picked, Session start's block is tinted like a picked turn; a call gets a solid blue line, the full height. Each pick
// owns its slot, for hover and click.
function cbTime(ctx, list, i) {
  const { layers, stacks } = cbLayers(ctx, list);
  const { cols, span, slot, place } = columnLayout(list, VIZ_W), { at } = place(VIEW_PLACE.time);
  const peak = Math.max(...list.map((c) => c.total));
  const pts = [[span[0], 0], ...list.map((_, j) => [at(j), j])]; // Session start (always first) from the content's start
  // Each pick's band tops, from layerHeights (D160): a layer above zero at least the floor; setup and what Claude Code
  // added (the session's start) never give way to it.
  const keep = [0, ...(layers.includes('added') ? [1 + layers.indexOf('added')] : [])];
  const tops = stacks.map((st) => { let top = VIZ_H; return layerHeights(st.map((v, k) => v - (k ? st[k - 1] : 0)), peak, VIZ_H, keep).map((h) => (top -= h)); });
  const band = (lo, hi, fill) => `<path d="M${pts.map(([px, j]) => `${px.toFixed(2)},${tops[j][hi].toFixed(2)}`).join('L')}L${[...pts].reverse().map(([px, j]) => `${px.toFixed(2)},${(lo < 0 ? VIZ_H : tops[j][lo]).toFixed(2)}`).join('L')}Z" fill="${fill}"/>`;
  const slices = list.map((c, j) => { const [x, w] = slot(j); return `<rect class="slice" data-cbcall="${j}" x="${x.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${VIZ_H}"><title>${esc(cbWhere(list, j))}: ${kTokens(c.total)} in context</title></rect>`; }).join('');
  const pick = list[i].start ? `<rect class="pkblock" x="${cols[0].x.toFixed(2)}" y="0" width="${cols[0].w.toFixed(2)}" height="${VIZ_H}"/>` : `<line class="pk" x1="${at(i).toFixed(2)}" x2="${at(i).toFixed(2)}" y1="0" y2="${VIZ_H}"/>`;
  return `<svg class="area" viewBox="0 0 ${VIZ_W} ${VIZ_H}" preserveAspectRatio="none" role="img" aria-label="Context over time, by part, against the session's fullest, ${kTokens(peak)}">${inView(band(-1, 0, 'var(--l-setup)') + layers.map((l, j) => band(j, j + 1, `var(--l-${l})`)).join(''))}${pick}${slices}</svg>`;
}
const cbDraw = (ctx, list, i) => (cbView() === 'time' ? cbTime(ctx, list, i) : cbCalls(list, i));
// Where each view puts a pick in its slot (columnLayout's place, D170): Every call at its bar's centre, Over time at the
// slot's end (an area's point has no width). The slider follows the view on screen.
const VIEW_PLACE = { calls: 'centre', time: 'end' };
// The charts' own shapes stay inside the view; the svg itself draws past it (panel.css), so a pick's line on the
// content's edge (Over time's last call) keeps its full width instead of half of it.
const inView = (shapes) => `<defs><clipPath id="cbclip"><rect width="${VIZ_W}" height="${VIZ_H}"/></clipPath></defs><g clip-path="url(#cbclip)">${shapes}</g>`;
const viewPlace = (list) => columnLayout(list, VIZ_W).place(VIEW_PLACE[cbView()]);
// The slider under the views (D159, D168, D170): our own, drawn in the views' coordinates (columnLayout), so it can't
// drift from them. Its track is the content's span; the thumb sits at the pick's place in the view on screen; the fill
// runs from the track's start to the thumb. Keys and pointer: below.
const scrubVars = (list, i) => {
  const { span } = columnLayout(list, VIZ_W), pct = (x) => `${((100 * x) / VIZ_W).toFixed(3)}%`;
  return `--a:${pct(span[0])};--b:${pct(span[1])};--p:${pct(viewPlace(list).at(i))}`;
};
const scrubHtml = (list, i) => `<div class="cbscrub" data-cbscrub role="slider" tabindex="0" aria-label="Pick Session start or a call" aria-valuemin="0" aria-valuemax="${list.length - 1}" aria-valuenow="${i}" aria-valuetext="${esc(cbWhere(list, i))}" style="${scrubVars(list, i)}"><span class="cbtrack"></span><span class="cbfill"></span><span class="cbthumb"></span></div>`;
function setScrub(r, list, i) {
  r.setAttribute('style', scrubVars(list, i));
  r.setAttribute('aria-valuenow', i);
  r.setAttribute('aria-valuetext', cbWhere(list, i));
}

// The rows under the views, the same in either (D144): setup (open at Session start; at every other pick one folded
// line, folded again whenever the pick moves, user review 2026-12-21), the conversation so far, and what's new since the call before (highlighted above too). Each row a
// swatch in its view colour, a bar against the largest row (no track: the window isn't known, D145), its share in the
// tooltip. The groups' totals add up to the headline as shown (rule 27).
// The breakdown's rows, one component wherever they show (rule 42): the breakdown's groups and the overview's Started
// with. Every row has one layout, so the swatches line up (rule 46). A part with items is itself the toggle (rule 49):
// a quiet count chip before its size; its items list under its bar, on its ground (rule 52), open as you left them.
// big: what a full bar is; total: what the share in a bar's tooltip is of; isNew: kinds to highlight.
function partRows(parts, colourOf, { big, total, isNew = new Set() }) {
  const bar = (n) => `<span class="barw" title="${Math.round((100 * n) / Math.max(1, total))}% of the ${kTokens(total)} in context here"><i style="width:${barWidth(n, big)}%"></i></span>`;
  const lbl = (text, colour) => `<span class="l">${colour ? `<i class="sw" style="background:${colour}" aria-hidden="true"></i>` : ''}<span title="${esc(text)}">${esc(text)}</span></span>`;
  const cells = (p, colour, chip = '') => `${lbl(p.label + (p.count ? ` (${p.count})` : ''), colour)}${chip}<span class="n">${p.shownAs ?? kTokens(p.tokens)}</span>${bar(p.tokens)}`;
  const row = (p, j) => {
    const colour = colourOf(p, j);
    const hl = isNew.has(p.kind) ? ' class="hl"' : '';
    if (!p.items?.length) return `<li${hl}>${cells(p, colour)}</li>`;
    const key = `${p.kind}\n${p.label}`, open = state.cbOpen.has(key), n = p.items.length;
    const noun = { tools: 'tool', instructions: 'file', hooks: 'hook' }[p.kind] ?? 'part';
    const chip = `<span class="cbcount" aria-hidden="true">${n}<i class="cbarrow"></i></span>`;
    return `<li class="cbpart${hl ? ' hl' : ''}" style="--part:${colour}"><button class="cbtog" data-cbitems="${esc(key)}" aria-expanded="${open}" aria-label="${esc(p.label)}, ${kTokens(p.tokens)}: ${open ? 'hide' : 'show'} its ${n} ${noun}${n === 1 ? '' : 's'}">${cells(p, colour, chip)}</button>
      <ul class="cbitemlist"${open ? '' : ' hidden'}>${p.items.map((it) => `<li>${lbl(it.label)}<span class="n">${kTokens(it.tokens)}</span>${bar(it.tokens)}</li>`).join('')}</ul></li>`;
  };
  return `<ul class="cbrows">${parts.map(row).join('')}</ul>`;
}

function cbRows(ctx, list, i) {
  const at = inContext(ctx, list, i), total = list[i].total, c = list[i];
  const shown = groupTotals(at.setup.total, at.conv.total, total);
  const isNew = new Set(c.after ? [] : at.added.map((r) => r.kind));
  const opts = { big: at.big, total, isNew };
  // A group of one row: the row is the group, so it reads the group's shown figure (never 1.8k under a 1.7k group).
  const one = (rows, shownText) => (rows.length === 1 ? [{ ...rows[0], shownAs: shownText }] : rows);
  const setupRows = partRows(one(at.setup.parts, shown.setup), (p, j) => shade('setup', j, at.setup.parts.length), opts);
  // Not itemised, setup is the first call less the estimated conversation; when a fork's or continuation's copied
  // conversation covers it all, setup reads 0, though it was sent: say where it went.
  const inCopied = !ctx.start.setup.total && ctx.start.copied > 0;
  const itemised = ctx.start.setup.itemised ? '' : `<div class="kicker">Not itemised: the session is from before Claude Code recorded what it sent${inCopied ? ', so its setup can\'t be told apart from the copied conversation, which counts it' : ''}.</div>`;
  const setupHead = `<span>Setup, sent with every call</span><span class="kicker">${shown.setup}</span>`;
  // Folded, the line still says when this call added to it (tools loaded), as the rows' highlight would.
  const grew = !c.after && c.added.setup ? `<span class="cbnew">+${kTokens(c.added.setup)} new</span>` : '';
  const setup = c.start ? `<div class="cbgrp">${setupHead}</div>${itemised}${setupRows}`
    : `<details class="cbsetup" data-cbsetup><summary${grew ? ' class="hl"' : ''}>${setupHead}${grew}</summary>${itemised}${setupRows}</details>`;
  const conv = at.conv.rows.length ? `<div class="cbgrp"><span>Conversation so far</span><span class="kicker">${shown.conv}</span></div>${partRows(one(at.conv.rows, shown.conv), (r) => convColour(ctx, list, r.kind), opts)}` : '';
  const restarted = c.after ? `<div class="kicker">${c.after === 'compaction' ? 'A compaction came before this call: the conversation is counted again from here.' : 'Claude Code cleared part of the conversation before this call: it is counted again from here.'}</div>` : '';
  const added = c.start ? '' : `<h3>New since the call before</h3>${restarted}${c.after ? '' : `<ul class="cbadded">${at.added.map((r) => `<li><span>${esc(r.label)}</span><span class="n">+${kTokens(r.tokens)}</span></li>`).join('') || '<li><span class="kicker">Nothing new</span></li>'}</ul>`}`;
  return `${setup}${conv}${added}`; // what the bars measure is in the ⓘ and each bar's tooltip (user review: no caption line)
}

// The Context breakdown (D144): one component, the total in context as its headline, the view icons, the slot, the
// slider (Session start to the last call); the rows under it.
function breakdown(s, i) {
  const ctx = ctxOf(s.id);
  if (!ctx) return '<p class="meta">Loading…</p>';
  const list = callList(ctx);
  if (!list.length) return '<p class="meta">No calls to Claude in this session.</p>';
  i = Math.max(0, Math.min(list.length - 1, i ?? list.length - 1));
  return `<div class="cbox" data-cb="${esc(s.id)}">
    <div class="cbtop"><div class="cbtot" id="cbtot">${cbTotal(list, i)}</div>
      <span class="cbicons" role="group" aria-label="How to show it">${CB_VIEWS.map(([v, l]) => `<button class="ib" data-cbview="${v}" aria-pressed="${cbView() === v}" aria-label="${l}" title="${l}">${CB_ICONS[v]}</button>`).join('')}</span></div>
    <div class="cbviz" id="cbviz">${cbDraw(ctx, list, i)}</div>
    ${scrubHtml(list, i)}
  </div><div class="cbrest" id="cbrest">${cbRows(ctx, list, i)}</div>`;
}

// Session start, its own pick (D144): what the first call held before your first prompt; only the breakdown.
function startPanel(s, d) {
  const k = kTokens(d.start.total);
  return `${dhead(`Session start · <b class="kb">${k}</b> loaded before your first prompt`, `Session start · ${k} loaded before your first prompt`, d.turns[0] ? fmtT(d.turns[0].ts) : '')}
    <h2 class="ptitle" title="${esc(label(s))}">${labelHtml(s)}</h2>
    ${actionBtn({ label: 'Session overview', attrs: 'data-turn-off', arrow: 'back', wide: true, faster: state.found ? 'and ends the search' : null })}${tabRow(true)}${breakdown(s, 0)}`;
}

// What the ⓘ explains (D144): what a call is, each section, the views, and how exact it is.
function explainContext() {
  const dlg = $('cinfo');
  dlg.innerHTML = `<button class="ib x" data-cinfox aria-label="Close" title="Close (Esc)">✕</button><h2 id="cinfoh">Reading the context breakdown</h2>
    <p>A turn is several requests to Claude, not one. Each time Claude uses a tool, Claude Code runs it and sends Claude <b>everything again</b>, with the tool's result added. Each of those sends is a <b>call</b>. The breakdown shows what one call sent.</p>
    <dl><dt>Setup, sent with every call</dt><dd>What Claude Code loads before your first prompt: the system prompt, tool definitions, CLAUDE.md files, skills, agents, MCP servers and hook output. Every call sends it; tools loaded later join it. This is where trimming plugins, skills or instructions helps.</dd>
    <dt>Conversation so far</dt><dd>Everything the session has added since: your prompts, Claude's replies and tool calls, every tool result, and the reminders Claude Code adds. It grows until a compaction summarises it, or Claude Code clears part of it.</dd>
    <dt>New since the call before</dt><dd>The part of this call the call before didn't have, usually Claude's last tool call and its result. It's highlighted in the rows above.</dd>
    <dt>The bars</dt><dd>Each row's bar is against the largest row, which is full; any part above zero shows at least a sliver. Hover a bar for its share of everything in context at that call. A part with a count chip opens to list what's in it.</dd>
    <dt><span class="ic">${CB_ICONS.calls}</span> Every call · <span class="ic">${CB_ICONS.time}</span> Over time</dt><dd>Two ways to pick a call: a bar per call, or the session's context as layers. Both top out at the session's fullest call; the slider moves through the calls.</dd>
    <dt>How exact is it?</dt><dd>The total at each call is exact (from the usage Claude Code records). The parts are estimated from the length of their text and scaled to add up to it. The context window's size isn't recorded, so nothing here is a share of it.</dd></dl>`;
  dlg.showModal();
}

// A panel's first line, the same on every panel (D130, D131): what it is (facts, html; text: the same as text, for
// its tooltip), and when, in a chip at the right end. One line always: the facts give way with an ellipsis.
const dhead = (facts, text, when, tip = when) => `<div class="dhead"><div class="kicker" title="${esc(text)}">${facts}</div>${when ? `<span class="dwhen" title="${esc(tip)}">${esc(when)}</span>` : ''}</div>`;

// The last exchange starts short, the reply a little longer than the prompt (D131); See more shows the rest.
const EXCH_LINES = { you: 2, claude: 4 };
// A search preview's bubbles: four lines at least, either side (D136).
const HIT_LINES = 4;
// Claude's last reply. Left on a question, the question is in the ask colour and, when the reply is cut, repeats
// under it (.qend), as in the turn view's replyBubble.
function lastReplyBubble(s, reply, asked) {
  const cut = reply.length >= 4000;
  const q = asked && closingQuestion(reply, cut, s.last.assistantTail);
  if (!q) return msgBubble(speaker(asked ? 'asked' : 'claude'), `${esc(reply)}${cut ? '…' : ''}`, { lines: EXCH_LINES.claude, more: true, q: asked });
  const html = q.whole ? `${esc(q.body)}<span class="qq">${esc(q.question)}</span>` : `${esc(q.body)}…`;
  const extra = q.whole && !q.body.trim() ? '' : `<span class="qend${q.whole ? '' : ' keep'}">${esc(q.question)}</span>`;
  return msgBubble(speaker('asked'), html, { lines: EXCH_LINES.claude, more: true, q: true, extra });
}

// Shows See more on the panel's bubbles that overflow their lines (saying so when it hides search matches), and a
// question's repeat only when the reply is cut.
function settleExch() {
  for (const b of document.querySelectorAll('#detail .sbub.xb:not(.open)')) {
    const t = b.querySelector('.t');
    const over = t.scrollHeight > t.clientHeight + 1;
    const more = b.querySelector('[data-xmore]');
    more.hidden = !over;
    // A search's words past the cut: the button says so, so a match is never hidden without a word (D134).
    const bottom = t.getBoundingClientRect().bottom - 2;
    // No count: marks are per word, so they wouldn't agree with the turn's match count above.
    const marks = [...t.querySelectorAll('mark')], past = (m) => m.getBoundingClientRect().top >= bottom;
    const hidden = over && marks.some(past);
    more.textContent = hidden ? 'See more · matches further in ▾' : 'See more ▾';
    // A search preview's bubble opens by itself when none of its matches shows above the cut, once (closing it keeps
    // it closed): as a window scrolled to the first match, so the panel's top stays where it is.
    if (hidden && marks.every(past) && b.classList.contains('hitopen')) {
      b.classList.remove('hitopen');
      b.classList.add('open', 'atmatch');
      more.textContent = 'See less ▴';
      more.setAttribute('aria-expanded', 'true');
      t.scrollTop += marks[0].getBoundingClientRect().top - t.getBoundingClientRect().top - t.clientHeight / 3;
    }
    b.classList.toggle('has-more', over);
    const qend = b.querySelector('.qend:not(.keep)');
    if (qend) qend.hidden = !over;
  }
}

function endPanel(s, d) {
  const last = d.turns[d.turns.length - 1];
  const q = s.last.endsOnQuestion;
  const reply = d.lastReply;
  if (!last) {
    return `${dhead('Where it stopped', 'Where it stopped')}<h2 class="ptitle" title="${esc(label(s))}">${labelHtml(s)}</h2>
      <h3>No turns yet</h3><p class="meta">${s.parent ? 'Nothing was sent after forking.' : 'This session has no prompts.'}</p><h3>Pick it up</h3>${cmds(s)}`;
  }
  return `${dhead('Where it stopped', 'Where it stopped', s.end && `Last active ${fmtT(s.end)}`)}<h2 class="ptitle" title="${esc(label(s))}">${labelHtml(s)}</h2>
    ${zoomBtn('Zoom into its turns')}
    <h3>${q ? 'Left on a question' : 'Last exchange'}</h3>
    <div class="exch">${msgBubble(speaker('you'), `${esc(last.prompt)}${last.truncated ? '…' : ''}`, { lines: EXCH_LINES.you, more: true })}
    ${reply ? lastReplyBubble(s, reply, q) : '<div class="kicker">Claude wrote no reply text.</div>'}</div>
    <h3>Pick it up</h3>${cmds(s)}
    <h3>Overall</h3><div class="kicker">${plural(s.turnCount, 'turn')} · ${plural(s.totals.commits, 'commit')} · ${plural(s.totals.pushes, 'push', 'pushes')} · ${plural(s.totals.files, 'file')}</div>`;
}

// One line of the whole-session story (story() in model.js).
function storyRow(e, s) {
  const q = (v, n) => `<q>${esc(clip(v, n))}</q>`;
  switch (e.kind) {
    case 'shared': return [`Turns 1–${e.afterTurn}`, e.parentId ? `${e.how === 'continuation' ? 'Continued from' : 'Shared with'} ${sessLink(e.parentId)}` : 'Copied from a session no longer on disk'];
    case 'start': return [`Turn ${e.turn}`, `${{ root: 'Started', fork: 'Forked and tried', redo: 'Forked, redoing the parent’s next prompt', continuation: 'Went on with' }[e.how]}: ${q(e.prompt, 90)}`];
    case 'rewind': {
      const w = work(e.commits, e.files);
      return [`Turn ${e.turn}`, `<s>${esc(clip(e.tried, 60))}</s>${e.more ? ` (+${e.more})` : ''}, rewound${w ? ` (${esc(w)})` : ''}; ${e.wentWith ? `went with ${q(e.wentWith, 60)}` : 'nothing kept after it'}`, 'rw'];
    }
    case 'compaction': return [`After ${e.afterTurn}`, `Compacted (${esc(e.trigger ?? 'unknown')})${e.preTokens != null ? `: context ${kTokens(e.preTokens)} → ${kTokens(e.postTokens ?? 0)} tokens` : ''}`];
    case 'forks': return [e.afterTurn ? `After ${e.afterTurn}` : 'Before 1', `${plural(e.ids.length, 'fork')} left here: ${e.ids.map((id) => sessLink(id)).join(', ')}`];
    case 'push': return [`Turn ${e.turn}`, `Pushed${e.commits ? ` (${plural(e.commits, 'commit')})` : ''}: ${q(e.prompt, 60)}`];
    case 'continued': return [`After ${e.afterTurn}`, `Continued in a new session: ${sessLink(e.id)}`];
    default: return ['Ended', !s.turnCount ? (s.parent ? 'No turns after forking' : 'No turns') : e.question && e.tail ? `<span class="qq">Left on a question: ${q(`…${e.tail.trimStart()}`, 120)}</span>` : e.reply ? `Claude: ${q(e.reply, 120)}` : 'No reply text'];
  }
}

// How long the panel's lists get before they fold: How it went (the first 5 lines and how it ended, D60) and
// Turns (the first 3 and the last, D101) fold their middle behind "+N more"; Files changed lists its first 5.
const CAPS = { story: 6, turns: 4, files: 5 };

// A panel section that folds (D62): open by default and kept as the user last left it; folded, its
// heading line keeps a short summary in view.
const fold = (key, title, summary, body) => `<details class="fold" data-fold="${key}"${state.folded.has(key) ? '' : ' open'}><summary><h3>${title}</h3>${summary ? `<span class="kicker">${summary}</span>` : ''}</summary>${body}</details>`;
// The same section with nothing in it (D151): every panel shows its sections, so they sit in one order everywhere;
// an empty one is folded, says None, and opens to a line saying what would be there. Its own key, so opening it
// never changes how the full section is kept.
const emptyFold = (key, title, what) => `<details class="fold" data-fold="${key}:none"><summary><h3>${title}</h3><span class="kicker">None</span></summary><div class="kicker">${what}</div></details>`;

// What the story holds, for its folded summary: forks, rewinds, compactions, commits and pushes, and
// how it ended (on a question, or continued in another session).
function storySummary(ev, s) {
  const n = (k) => ev.filter((e) => e.kind === k).length;
  const forks = ev.filter((e) => e.kind === 'forks').reduce((t, e) => t + e.ids.length, 0);
  const end = ev.at(-1);
  return [forks && plural(forks, 'fork'), n('rewind') && plural(n('rewind'), 'rewind'), n('compaction') && plural(n('compaction'), 'compaction'),
    s.totals.commits && plural(s.totals.commits, 'commit'), s.totals.pushes && plural(s.totals.pushes, 'push', 'pushes'),
    end?.kind === 'continued' ? 'continued in a new session' : end?.question ? 'ended on a question' : ''].filter(Boolean).join(' · ');
}

// Forks off a session, folding (D71): its heading counts them; folded, how many are likely redos and how
// many ended on Claude's question.
function forksSummary(forks) {
  const redo = forks.filter((c) => c.parent.redo).length;
  const asked = forks.filter((c) => c.last.endsOnQuestion).length;
  return [redo && plural(redo, 'likely redo'), asked && `${asked} left on a question`].filter(Boolean).join(' · ');
}

// Files changed, folding: its heading counts the files; folded, how many are new and how many edited, and
// how many of them are outside the folder.
function filesSection(turns, cap, count) {
  const fl = fileCounts(turns);
  if (!fl.length) return emptyFold('files', 'Files changed', 'Claude didn\'t change any files.');
  const made = fl.filter(([, , m]) => m).length;
  const out = fl.filter(([f]) => isOutside(f)).length;
  return fold('files', `Files changed${count != null ? ` (${count})` : ''}`, [made && `${made} new`, fl.length - made && `${fl.length - made} edited`, out && `${out} outside this folder`].filter(Boolean).join(' · '), fileRows(turns, cap));
}

// Context at a glance (D61, D64, D144): how full the context was, as a strip of bars from zero: Session start as a
// lighter first column, then each turn's end; the fullest darker, compactions as ink lines. Under it the fullest
// and the end, which hovering a bar swaps for that bar's size and its change; then what the session started with, a
// line with a way into the breakdown (startedWith). Open or folded, as last left.
const strips = new Map(); // session id -> its strip, for the hover readout
function contextSection(s, d) {
  const st = glanceBars(d);
  if (!st) return emptyFold('context', 'Context at a glance', 'No calls to Claude recorded for this session.');
  strips.set(d.id, st);
  const W = 300, H = 34, n = st.bars.length, w = W / n, gap = n > 60 ? 0.5 : n > 20 ? 1 : 1.5;
  const x = (i) => i * w;
  // Each bar sits centred in a full-height slice (its whole column, half the gap on each side) that takes
  // the pointer, so a short bar is as easy to hover and click as a tall one (D70); the bars don't.
  const slices = st.bars.map((b, i) => `<rect class="slice" data-i="${i}" data-t="${b.start ? 0 : b.turn}" tabindex="${i ? -1 : 0}" role="button" aria-label="${b.start ? 'Session start' : `End of turn ${b.turn}`}: ${kTokens(b.context)} in context. Open what's in it" x="${x(i).toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${H}"><title>${b.start ? 'Session start' : `End of turn ${b.turn}`}: ${kTokens(b.context)} in context. Click for what's in it</title></rect>`).join('');
  const bars = slices + st.bars.map((b, i) => `<rect class="${b.start ? 'st' : b.context === st.peak ? 'peak' : 'b'}" data-bar="${i}" x="${(x(i) + gap / 2).toFixed(2)}" y="${(H - (b.context / st.peak) * H).toFixed(2)}" width="${Math.max(0.6, w - gap).toFixed(2)}" height="${((b.context / st.peak) * H).toFixed(2)}" rx="1"/>`).join('');
  const lines = st.compactions.map((k) => cpLine(x(k), H)).join(''); // between column k - 1 and column k
  const cps = st.compactions.length ? ` · compacted ${st.compactions.length}×` : '';
  return fold('context', 'Context at a glance', `peak ${kTokens(st.peak)} · ends at ${kTokens(st.end)}${cps}`, `<svg class="cstrip" data-sid="${esc(d.id)}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Context at Session start, then at each turn's end: peaked at ${kTokens(st.peak)}, ended at ${kTokens(st.end)}${cps}">${bars}${lines}</svg>
    <div class="clbl">${stripSummary(st)}</div>${startedWith(s, d)}`);
}
// "Started with" (user review, 2026-12-21): one line, what the session's first call held before your first prompt, and a
// way to see what's in it: this panel's Context breakdown tab at the start, staying where you are (the detail lives in
// the breakdown, not twice).
function startedWith(s, d) {
  return `<div class="swith cbgrp"><span>Started with <b>${kTokens(d.start.total)}</b></span><button class="link go" data-cstart="${esc(s.id)}">See what's in it ›</button></div>`;
}
const stripSummary = (st) => `<span><i class="sw" aria-hidden="true"></i>Fullest <b>${kTokens(st.peak)}</b>${st.compactions.length ? ` · compacted ${st.compactions.length}×` : ''}</span><span>At the end <b>${kTokens(st.end)}</b></span>`;
const signed = (n) => (n === 0 ? '±0' : `<span class="${n > 0 ? 'up' : 'down'}">${n > 0 ? '+' : '−'}${kTokens(Math.abs(n))}</span>`);

// The readout: hovering a bar swaps the line under the strip for that bar's size and its change from the
// one before, and colours the bar; leaving the strip puts the summary back.
document.addEventListener('mouseover', (e) => {
  const svg = e.target.closest?.('.cstrip[data-sid]');
  if (!svg) return;
  const st = strips.get(svg.dataset.sid);
  const rect = e.target.closest('rect.slice');
  svg.querySelectorAll('rect.hov, rect.slice.on').forEach((r) => r.classList.remove('hov', 'on'));
  const lbl = svg.nextElementSibling;
  if (!st || !rect) { if (st) lbl.innerHTML = stripSummary(st); return; }
  const i = Number(rect.dataset.i);
  rect.classList.add('on');
  svg.querySelector(`[data-bar="${i}"]`)?.classList.add('hov'); // ink: hover is never the pick's blue
  const b = st.bars[i];
  const what = b.start ? 'Session start' : `End of turn ${b.turn}`;
  const change = b.start ? 'before your first prompt' : `${signed(shownChange(b.prev, b.context))} from ${i === 1 ? 'the start' : 'the turn before'}`;
  lbl.innerHTML = `<span><b>${what}</b> · ${kTokens(b.context)} in context · ${change}</span>`;
});
// Clicking a bar opens the Context breakdown at its turn's end, the first column at the start (D65, D144): in that
// session's turn view, the turn is picked and the list scrolls it near the top; on the map, the panel's breakdown tab
// moves there and the map stays (user review, 2026-12-21).
document.addEventListener('click', (e) => {
  const bar = e.target.closest?.('.cstrip[data-sid] rect[data-t]');
  if (!bar) return;
  const id = bar.closest('.cstrip').dataset.sid;
  const turn = Number(bar.dataset.t);
  openBreakdown(id, turn, null);
});

// Every way into the breakdown but the tab (D144): picks Session start (turn 0) or a turn, on its Context breakdown
// tab at call (an index into callList; null: the turn's end), zooming in first when the session isn't.
function openBreakdown(id, turn, call) {
  // Focus was on what was clicked, which the panel's render replaces: it goes to the panel's tab instead.
  const keep = Boolean(document.activeElement?.closest?.('#detail'));
  // Session start is a pick only where the turn view has its row (a root, D144); a fork's or continuation's start opens
  // its own panel's Context breakdown tab at the start, so its Overview tab stays (user review, 2026-12-21).
  if (turn === 0 && !hasStartRow(id)) {
    panelFade(() => { state.turn = null; state.tab = 'breakdown'; state.call = 0; state.tabFor = state.sel?.id ?? id; renderDetail(); });
    return;
  }
  const go = () => { state.tab = 'breakdown'; state.call = call; state.tabFor = state.sel?.id ?? id; };
  const land = () => { if (keep) document.querySelector('#detail [role="tab"][aria-selected="true"]')?.focus(); };
  if (state.zoom?.id !== id || state.zoom.cmp) {
    // On the map it stays on the map (user review, 2026-12-21): the panel's breakdown tab at that point, no pick; only
    // double-click and the zoom button zoom in.
    const d = state.details.get(id), t = d?.turns.find((x) => x.turn === turn);
    const at = turn === 0 ? 0 : call ?? (d && t ? callIndex(d, turn, t.contextByCall.length - 1) : null);
    panelFade(() => { state.tab = 'breakdown'; state.call = at; state.tabFor = state.sel?.id ?? id; renderDetail(); land(); });
    return;
  }
  panelFade(() => { state.turn = { id, turn }; go(); renderDetail(); land(); });
  const list = turnsEl();
  const row = turn && document.querySelector(`.zlist .turn[data-turn="${turn}"][data-s="${CSS.escape(id)}"]`);
  if (list && row) list.scrollTo({ top: Math.max(0, row.offsetTop - 60), behavior: reducedMotion() ? 'auto' : 'smooth' });
}
function flashTurn(turn) {
  const tb = document.querySelector(`#t-${turn} > .tb`);
  if (!tb) return;
  tb.classList.remove('flash');
  void tb.offsetWidth; // restart the animation when the same turn is clicked again
  tb.classList.add('flash');
  setTimeout(() => tb.classList.remove('flash'), 1400);
}

// One turn's panel (D94). A row in a range's Turns list opens the turn view at that turn and picks it; in the
// turn view, clicking a turn (not one of its buttons or links) picks it, and so do the search strip's ‹ › for the
// turn they land on; "Session overview" lets go.
// Opens a session's turn view at a turn and picks it; keyboard users land on the turn, not on the page.
function openTurn(id, turn) {
  zoomTo(id, turn, { pick: true }).then(() => {
    flashTurn(turn);
    const row = document.querySelector(`.zlist .turn[data-turn="${turn}"][data-s="${CSS.escape(id)}"]`);
    if (row) { row.tabIndex = -1; row.focus({ preventScroll: true }); }
  });
}
function pickTurn(id, turn, scroll = false) {
  state.turn = { id, turn };
  panelFade(renderDetail);
  if (!scroll) return;
  const list = turnsEl();
  const row = document.querySelector(`.zlist .turn[data-turn="${turn}"][data-s="${CSS.escape(id)}"]`);
  if (list && row) list.scrollTo({ top: Math.max(0, row.offsetTop - 60), behavior: reducedMotion() ? 'auto' : 'smooth' });
}
document.addEventListener('click', (e) => {
  const open = e.target.closest?.('#detail [data-open-turn]');
  if (open && state.sel) { openTurn(state.sel.id, Number(open.dataset.openTurn)); return; }
  const cmp = e.target.closest?.('[data-cmp-open]');
  if (cmp) { openTurn(cmp.dataset.cmpOpen, Number(cmp.dataset.turn)); return; }
  // Session overview lets go of the turn and, come from a search, ends it too, as the strip's Done does (D135); in a
  // crossfade, so the panel changes as smoothly as zooming (D137, D138).
  if (e.target.closest?.('#detail [data-turn-off]')) {
    panelFade(() => { state.turn = null; state.tab = 'overview'; state.call = null; return state.found ? endSearch() : renderDetail(); });
    return;
  }
  const row = e.target.closest?.('.zlist .turn[data-turn]');
  if (!row || !state.zoom) return;
  // The turn's number is a button for it (keyboard too); its other buttons and links do their own job.
  if (!e.target.closest('[data-pick-turn]') && e.target.closest('a, button, summary, input, [data-more]')) return;
  pickTurn(row.dataset.s, Number(row.dataset.turn));
});

document.addEventListener('mouseout', (e) => {
  const svg = e.target.closest?.('.cstrip[data-sid]');
  if (!svg || svg.contains(e.relatedTarget)) return;
  svg.querySelectorAll('rect.hov, rect.slice.on').forEach((r) => r.classList.remove('hov', 'on'));
  const st = strips.get(svg.dataset.sid);
  if (st) svg.nextElementSibling.innerHTML = stripSummary(st);
});
function storyList(ev, s) {
  const fold = foldMiddle(ev.length, CAPS.story);
  const li = (e, i) => {
    const [n, txt, c = ''] = storyRow(e, s);
    return `<li class="${c}"${fold && i >= fold.from && i < fold.to ? ' hidden' : ''}><span class="n">${n}</span><span class="p">${txt}</span></li>`;
  };
  const rows = ev.map(li);
  if (fold) rows.splice(fold.to, 0, `<li class="smore"><button class="link fmore" data-story-more>+${fold.to - fold.from} more</button></li>`);
  return `<ol class="story">${rows.join('')}</ol>`;
}

function wholePanel(s, d, fam) {
  const p = s.parent;
  const what = !p ? 'session' : p.kind === 'continuation' ? 'continuation' : 'fork';
  const forks = (fam.kids.get(s.id) ?? []).filter((c) => c.parent.kind !== 'continuation').sort((a, b) => (a.parent.afterTurn ?? 0) - (b.parent.afterTurn ?? 0));
  const ev = story(fam, (id) => state.details.get(id), s);
  const warns = state.index.warnings.filter((w) => w.sessionId === s.id);
  const proj = projectOf(s.projectKey);
  const dd = (l, v, cls = '') => `<dt>${l}</dt><dd class="${cls}" title="${esc(v)}">${esc(v)}</dd>`;
  const outcome = (c) => [plural(c.turnCount, 'turn'), plural(c.totals.commits, 'commit'), c.last.endsOnQuestion && 'left on a question'].filter(Boolean).join(', ');
  // The same opening on the map and zoomed in (D90, D109): what it is and the tokens Claude wrote, its span in a chip
  // on the same line (D130); its name. Its turns are on its card and in the turn view, not here (D131). Zooming changes only the button, so
  // nothing below shifts. When it was last active is on the map's outcome card and its panel, not here (D115).
  const zoomed = state.zoom?.id === s.id;
  const f = headerFacts(s, d, fam);
  // A fork's split and how both ways went since (D94); its rough patches, and its Turns (with where forks left),
  // which the card no longer splits into ranges for (D100). Turns comes late and folded (D102): How it went
  // already gives the lay of the land, so the full list is for looking something up. Zoomed in, the turn view
  // is the Turns.
  const split = p?.kind === 'fork' && !p.missing && state.byId.has(p.id) ? splitBlock(s, fam) : '';
  const rows = d.turns.length ? turnList(d, d.turns[0].turn, d.turns[d.turns.length - 1].turn) : [];
  const marks = [d.rewinds.length && plural(d.rewinds.length, 'rewind'), d.compactions.length && plural(d.compactions.length, 'compaction'), forks.length && plural(forks.length, 'fork')].filter(Boolean).join(' · ');
  const listed = withForks(rows, forks);
  const turns = zoomed ? '' : !d.turns.length ? emptyFold('turns', 'Turns', 'No turns of its own.') : fold('turns', `Turns (${d.turns.length})`, marks, `<div class="fhint">Click a turn to open it</div>${turnButtons(listed, foldTurns(listed, CAPS.turns))}`);
  const kind = `${what[0].toUpperCase()}${what.slice(1)}`, tokens = s.totals.outputTokens && kTokens(s.totals.outputTokens);
  const facts = tokens ? `${kind} · <b class="kb">${tokens}</b> tokens<span class="wr"> written</span>` : kind; // .wr: not on a narrow panel
  const top = `${dhead(facts, tokens ? `${kind} · ${tokens} tokens written` : kind, f.span && shortSpan(f.span[0], f.span[1]), f.span && span(f.span[0], f.span[1]))}
    <h2 class="ptitle" title="${esc(label(s))}">${labelHtml(s)}</h2>
    ${zoomed ? actionBtn({ label: 'Zoom out to the timeline', attrs: 'data-zout', arrow: 'back', key: 'Esc', wide: true }) : zoomBtn('Zoom into turns')}${d.start ? tabRow() : ''}`;
  // The breakdown at the session's last call, or the call picked in it (D144).
  if (state.tab === 'breakdown' && d.start) return `${top}${breakdown(s, state.call)}`;
  return `${top}
    ${split}${fold('story', 'How it went', storySummary(ev, s), storyList(ev, s))}${roughSection(rows)}${contextSection(s, d)}
    ${filesSection(d.turns, CAPS.files, s.totals.files)}
    ${forks.length ? fold('forks', `Forks off it (${forks.length})`, forksSummary(forks), `<ul class="flist">${forks.map((c) => `<li>${sessLink(c.id)}${c.parent.redo ? ' <span class="tag t-likely">↻ likely redo</span>' : ''} <span class="meta">${c.parent.afterTurn ? `after turn ${c.parent.afterTurn}` : 'before turn 1'} · ${esc(outcome(c))}</span></li>`).join('')}</ul>`) : emptyFold('forks', 'Forks off it', 'No session was forked from this one.')}
    ${turns}<h3>Pick it up</h3>${cmds(s)}
    <dl>${dd('Id', s.id, 'mono')}${dd('Project', proj?.cwd ?? s.projectKey)}${dd('Branch', s.branches.join(' → ') || '–', 'mono')}</dl>
    ${warns.length ? `<p class="dwarn">${plural(warns.length, 'format warning')} in this session: ${warns.map((w) => esc(`${w.code} (${w.detail})`)).join(', ')}</p>` : ''}`;
}

// ---------- render ----------

let unwatchResults = () => {}; // stops watching the last results list's edge fades (watchFades)
async function render() {
  if (state.results || state.zoom) state.linHelp = false; // the map's notes don't outlive the map
  renderHeader();
  renderRail();
  if (state.results && state.found) {
    $('view').innerHTML = resultsView();
    unwatchResults();
    unwatchResults = watchFades(document.querySelector('.rbody'));
    renderPreview();
    return;
  }
  if (state.hl && state.zoom?.id !== state.hl.id) state.hl = null;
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
  watchBubbles();
  drawMinimap();
  render.fam = fam.root.id;
  const lin2 = document.querySelector('.lin');
  if (lin2 && keep) [lin2.scrollTop, lin2.scrollLeft] = keep;
  reopenFull();
  markTarget();
  if ($('warnings').open) renderWarnings();
}

// A session picked from the rail or a link: the whole session (D41).
function pick(id) {
  if (!state.byId.has(id)) return;
  state.zoom = null;
  state.results = false;
  state.hl = null;
  state.sel = { id, at: 'whole' };
  return render().then(() => remember());
}

// Morphs between the map and a session's turns with the View Transitions API. What zooms is the whole
// session, not the card clicked: a frame around its column (sessionFrame) grows into the turn view,
// and the turn view shrinks back into that frame. dir 'in' or 'out' tells the CSS which picture is the
// frame (stretched) and which the turn view (pinned, unstretched). Without the API, or with reduced
// motion, the view just changes. update() returns the element to name afterwards.
async function morph(from, update, dir) {
  // Nothing on screen to zoom from (the search results, a session with no cards): the panel's crossfade (D138).
  if (!from) {
    await panelFade(async () => {
      const to = await update();
      if (to?.classList.contains('zframe')) to.remove();
    });
    return;
  }
  if (!document.startViewTransition || reducedMotion()) {
    if (from.classList.contains('zframe')) from.remove();
    const to = await update();
    if (to?.classList.contains('zframe')) to.remove();
    return;
  }
  const root = document.documentElement;
  root.dataset.zoom = dir;
  from.style.viewTransitionName = 'zoom';
  let to = null;
  const t = document.startViewTransition(async () => {
    from.style.viewTransitionName = '';
    to = await update();
    if (to) to.style.viewTransitionName = 'zoom';
  });
  // A transition skipped by the next one rejects these; the view still updates.
  t.ready.catch(() => {});
  t.finished.catch(() => {}).then(() => {
    if (to) to.style.viewTransitionName = '';
    if (root.dataset.zoom === dir) delete root.dataset.zoom;
    if (to?.classList.contains('zframe')) to.remove();
  });
  await t.updateCallbackDone;
}

// The panel's crossfade whenever what it shows changes without a zoom (D137, D138): a copy of the old panel over it
// fades out (.18s); the rest of the page changes at once. Not a view transition: those cover the whole page and take
// every click while they play, which broke double-click (select, then zoom or open). update may be async.
async function panelFade(update) {
  const el = $('detail');
  const r = el.getBoundingClientRect();
  if (reducedMotion() || !r.width) { await update(); return; }
  const ghost = el.cloneNode(true);
  ghost.removeAttribute('id');
  ghost.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
  ghost.inert = true;
  ghost.setAttribute('aria-hidden', 'true');
  Object.assign(ghost.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: '0', overflow: 'hidden', pointerEvents: 'none', zIndex: '5' });
  document.body.append(ghost);
  ghost.scrollTop = el.scrollTop;
  try { await update(); } finally {
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease-out' }).finished.finally(() => ghost.remove());
  }
}

// A frame around a session on the map (its pill, card and outcome card), for morph().
// null when the session has no cards on screen.
function sessionFrame(id) {
  const wrap = document.querySelector('.lin .zin-wrap');
  const els = wrap ? [...wrap.querySelectorAll(`.seg[data-sel="${CSS.escape(id)}"], [data-whole="${CSS.escape(id)}"]`)] : [];
  if (!els.length) return null;
  const f = framePieces(wrap, els, 8, 'zframe');
  wrap.append(f);
  return f;
}

// A frame around some of the map's elements (a div with class cls, not yet placed), in the map's own px. Measured as
// drawn on screen, so a pill centred by translate is boxed where it shows, then unscaled by the map's Scale.
function framePieces(wrap, els, pad, cls) {
  const w = wrap.getBoundingClientRect();
  const sc = state.scale;
  const box = els.reduce((b, e) => {
    const r = e.getBoundingClientRect();
    return { l: Math.min(b.l, r.left), t: Math.min(b.t, r.top), r: Math.max(b.r, r.right), b: Math.max(b.b, r.bottom) };
  }, { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity });
  const f = document.createElement('div');
  f.className = cls;
  Object.assign(f.style, { left: `${(box.l - w.left) / sc - pad}px`, top: `${(box.t - w.top) / sc - pad}px`, width: `${(box.r - box.l) / sc + pad * 2}px`, height: `${(box.b - box.t) / sc + pad * 2}px` });
  return f;
}

// Zooms run one at a time, in the order asked, so a quick in-out-in never drops a step.
let zoomQueue = Promise.resolve();
const queued = (fn) => (...args) => (zoomQueue = zoomQueue.then(() => fn(...args)).catch(() => {}));

// Zooms into a session's turns. at: where it was asked from ('end' for its outcome card, or a turn), so the list
// opens there (D29); otherwise at the top. pick: at is a turn to pick, picked in the same update, so the panel goes
// straight to it (D138).
const zoomTo = queued(async (id, at, { pick = false } = {}) => {
  const s = state.byId.get(id);
  if (!s) return;
  await loadDetails(famOf(id)); // before the transition, so it never waits on the network
  await morph(state.zoom ? null : sessionFrame(id), async () => {
    state.sel = { id, at: at ?? (state.sel?.id === id ? state.sel.at : 'whole') };
    state.zoom = { id, cmp: null };
    state.turn = pick ? { id, turn: at } : null;
    state.ancOpen = false;
    await render();
    const list = document.querySelector('.zlist');
    if (list && at === 'end') list.scrollTop = list.scrollHeight;
    else if (list && typeof at === 'number') {
      const row = document.getElementById(`t-${at}`);
      if (row) list.scrollTop = Math.max(0, row.offsetTop - 60);
    }
    return document.querySelector('.zv');
  }, 'in');
  remember();
});

// Back to the map, with the whole session selected: the turn view was all of it, not one card.
const zoomOut = queued(async () => {
  if (!state.zoom) return;
  const z = state.zoom;
  state.hl = null;
  await morph(document.querySelector('.zv'), async () => {
    state.zoom = null;
    state.turn = null;
    state.sel = { id: z.id, at: 'whole' };
    await render();
    const lin = document.querySelector('.lin');
    // Back on the session's card, where a keyboard user left; a session with no card, on its pill.
    const first = document.querySelector(`.lin .seg.card[data-sel="${CSS.escape(z.id)}"]`) ?? document.querySelector(`.lin [data-whole="${CSS.escape(z.id)}"]`) ?? document.querySelector(`.seg[data-sel="${CSS.escape(z.id)}"]`);
    if (first && lin) {
      lin.scrollTop = Math.max(0, first.offsetTop * state.scale - 120);
      lin.scrollLeft = Math.max(0, first.offsetLeft * state.scale - 60);
      first.focus({ preventScroll: true });
    }
    return sessionFrame(z.id);
  }, 'out');
  remember();
});

// What a card or connector stands for: its whole session (a session's card, D99), 'end' (an outcome card),
// or a turn (a connector into a session's start, 0).
const atOf = (el) => (el.dataset.from === 'end' || el.dataset.from === 'whole' ? el.dataset.from : Number(el.dataset.from));

// Selects a session (whole: its card or a pill) or its outcome card ('end'). A new session is a history step;
// the other of the same session updates the current step (D41).
function select(id, at) {
  const changed = state.sel?.id !== id;
  state.sel = { id, at };
  remember(!changed);
  panelFade(() => {
    renderHeader();
    renderRail();
    renderDetail();
    markSelection();
  });
}

// Outlines show the selection; connectors show its trail (D40). Lit connectors move to the end of
// their layer, so they draw over the others where lines meet.
function markSelection() {
  const sel = state.sel;
  const line = sel ? trail(famOf(sel.id), sel) : new Map();
  document.querySelectorAll('.lin .seg').forEach((n) => {
    n.classList.toggle('on', isSelected(sel, n.dataset.sel, n.dataset.from));
    n.classList.toggle('path', onPath(line, sel, n.dataset.sel, n.dataset.from));
  });
  document.querySelectorAll('.lin [data-whole]').forEach((n) => {
    n.classList.toggle('on', sel?.at === 'whole' && sel.id === n.dataset.whole);
    n.classList.toggle('path', onPath(line, sel, n.dataset.whole, 'whole'));
  });
  const lit = [];
  document.querySelectorAll('.lin .ln').forEach((n) => {
    const on = inLineage(line, n.dataset.s, atOf(n));
    n.classList.toggle('on', on);
    if (on) lit.push(n);
  });
  lit.forEach((n) => n.parentNode.append(n));
}

// A preview on hover or focus: the trail in the connectors and, for a whole session (a pill), its
// cards outlined (D40, D41). null clears it.
function preview(sel) {
  const fam = sel && famOf(sel.id);
  const line = fam ? trail(fam, sel) : new Map();
  document.querySelectorAll('.lin .ln').forEach((n) => n.classList.toggle('hl', inLineage(line, n.dataset.s, atOf(n))));
  // What a click would pick, framed as one (D129): a whole session's pill, card and outcome card together, or an
  // outcome card alone; in the pick's blue, dashed, behind them. Whatever is picked now, the frame says what changes.
  const wrap = document.querySelector('.lin .zin-wrap');
  wrap?.querySelector(':scope > .hframe')?.remove();
  if (!sel || !wrap) return;
  const q = CSS.escape(sel.id);
  const els = [...wrap.querySelectorAll(sel.at === 'whole' ? `.seg[data-sel="${q}"], [data-whole="${q}"]` : `.seg.end[data-sel="${q}"]`)];
  if (els.length) wrap.prepend(framePieces(wrap, els, 6, 'hframe'));
}

// ---------- events ----------

// A bubble whose text fits in its lines has nothing more to show, so it has no "See more". Re-checked
// when the list's width changes (window, map strip), since text that fits wide may not fit narrow.
const bubbleWatch = new ResizeObserver(() => settleBubbles());
// "Collapse all" in the header shows while anything in the list is open: a bubble, a full text, a fold
// of earlier messages. It folds them all back.
const openWatch = new MutationObserver(() => showCollapse());
function watchBubbles() {
  bubbleWatch.disconnect();
  openWatch.disconnect();
  const list = document.querySelector('.zlist');
  if (list) bubbleWatch.observe(list); // its first callback settles the new list
  if (list) openWatch.observe(list, { subtree: true, attributes: true, attributeFilter: ['class', 'aria-expanded'] });
  showCollapse();
}
const opened = () => document.querySelectorAll('.zlist .bubble.open, .zlist .efold[aria-expanded="true"]');
function showCollapse() {
  const b = document.querySelector('[data-collapse]');
  if (b) b.hidden = !opened().length;
}
function collapseAll() {
  for (const k of [...fullOpen.keys()]) {
    const [sid, turn, part] = k.split(':');
    const row = document.querySelector(`.zlist .turn[data-turn="${turn}"][data-s="${CSS.escape(sid)}"]`);
    if (row) hideFull(row, part); else fullOpen.delete(k);
  }
  for (const b of document.querySelectorAll('.zlist .bubble.open')) {
    b.classList.remove('open');
    const more = b.querySelector('[data-more]');
    if (more) { more.textContent = 'See more ▾'; more.setAttribute('aria-expanded', 'false'); }
  }
  for (const f of document.querySelectorAll('.zlist .efold[aria-expanded="true"]')) openFold(f, false);
  settleBubbles();
  // A match folded away is no longer the strip's: it counts them again, and › starts from the top.
  if (curMark) {
    const bt = curMark.closest('.bt');
    if (!curMark.isConnected || curMark.closest('.elist[hidden]') || !curMark.getClientRects().length || (bt && curMark.getBoundingClientRect().top >= bt.getBoundingClientRect().bottom)) {
      curMark.classList.remove('cur');
      curMark = null;
    }
  }
  updateStrip();
}
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-collapse]')) collapseAll();
});
function settleBubbles() {
  for (const b of document.querySelectorAll('.zlist .bubble:not(.open)')) {
    const bt = b.querySelector('.bt');
    const more = b.querySelector('[data-more]');
    if (!bt || !more) continue;
    more.hidden = bt.scrollHeight <= bt.clientHeight + 1;
    b.classList.toggle('has-more', !more.hidden);
    // A question already in view needs no repeat below (a cut reply's question always shows: it isn't in the text).
    const qend = b.querySelector('.qend:not(.keep)');
    if (qend) qend.hidden = more.hidden;
  }
}
// A fork's pill in a busy split (past SPLIT_COLS) opens its card under the row, and closes it again (D113).
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-fpill]');
  if (!b) return;
  const row = b.closest('.fsr');
  const open = b.getAttribute('aria-expanded') !== 'true';
  row.querySelectorAll('[data-fpill]').forEach((p) => p.setAttribute('aria-expanded', String(open && p === b)));
  row.querySelectorAll('.fcard').forEach((c) => { c.hidden = !(open && c.dataset.fcard === b.dataset.fpill); });
});
// "…" in the turn view's path shows the sessions folded behind it (D110).
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-crumbs-more]');
  if (!b) return;
  const nav = b.closest('.zcrumbs');
  nav.querySelectorAll('.cr[hidden]').forEach((c) => { c.hidden = false; });
  b.closest('.cr').remove();
  nav.querySelector('.cr:not(.parent) .link')?.focus();
});
// "+N more" in Turns shows that folded run in place.
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-turns-more]');
  if (!b) return;
  b.closest('ol').querySelectorAll(`li[data-run="${b.dataset.turnsMore}"]`).forEach((li) => { li.hidden = false; });
  b.closest('li').remove();
});
// "+N more" in the story shows the folded lines in place.
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-story-more]');
  if (!b) return;
  b.closest('ol').querySelectorAll('li[hidden]').forEach((li) => { li.hidden = false; });
  b.closest('li').remove();
});

// "+N more" under Files changed shows the rest of the folder's files.
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-files-more]');
  if (!b) return;
  b.previousElementSibling?.querySelectorAll('li[hidden]').forEach((li) => { li.hidden = false; });
  b.remove();
});

// The panel's bubbles too (D131).
document.addEventListener('click', (e) => {
  const b = e.target.closest('#detail .sbub.xb.has-more');
  if (!b || (!e.target.closest('[data-xmore]') && String(window.getSelection()))) return;
  const more = b.querySelector('[data-xmore]');
  const open = b.classList.toggle('open');
  b.classList.remove('atmatch'); // opened again by hand, it opens in full
  more.textContent = open ? 'See less ▴' : 'See more ▾';
  more.setAttribute('aria-expanded', String(open));
  if (!open) settleExch();
});
new ResizeObserver(() => settleExch()).observe($('detail'));

// The whole bubble toggles, or its button; selecting text in the bubble doesn't.
document.addEventListener('click', (e) => {
  const b = e.target.closest('.zlist .bubble.has-more');
  if (!b || e.target.closest('.ftext, .fcap, .fload, .ferr') || (!e.target.closest('[data-more]') && String(window.getSelection()))) return;
  const more = b.querySelector('[data-more]');
  const open = b.classList.toggle('open');
  more.textContent = open ? 'See less ▴' : 'See more ▾';
  more.setAttribute('aria-expanded', String(open));
  if (!open) settleBubbles(); // it may fit now, if the list widened while it was open
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.pop')) toggleMenu(false);
  if (state.mapHelp && !e.target.closest('.mlegend, [data-maphelp]')) { state.mapHelp = false; drawMinimap(); }
  const t = e.target.closest('[data-foff],[data-fclear],[data-scale],[data-maphelp],[data-quiet],#fbtn,[data-pick],[data-whole],[data-sel],[data-zoom],[data-zin],[data-zout],[data-anc],[data-cmpf],[data-cmpr],[data-cmpx],[data-copy],[data-wclose],#warnbtn');
  if (!t) return;
  if (t.tagName === 'A') e.preventDefault();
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
  if (ds.fclear !== undefined) { state.q = ''; $('q').value = ''; state.on.clear(); renderRail(); runSearch(); $('q').focus(); return; }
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
  if (ds.whole) { select(ds.whole, 'whole'); offerHint(); return; }
  if (ds.sel) { select(ds.sel, atOf(t)); offerHint(); return; }
  if (ds.zin !== undefined) {
    const { id, at } = state.sel;
    zoomTo(id, at === 'whole' ? undefined : at);
    return;
  }
  if (ds.zoom) { state.sel = { id: ds.zoom, at: 'whole' }; state.zoom = null; zoomTo(ds.zoom); return; }
  if (ds.zout !== undefined) { zoomOut(); return; }
  if (ds.anc !== undefined) {
    state.ancOpen = !state.ancOpen;
    const st = turnsEl()?.scrollTop ?? 0;
    render().then(() => { const v2 = turnsEl(); if (v2) v2.scrollTop = st; remember(true); });
    return;
  }
  if (ds.copy) {
    const c = ds.copy;
    const say = (label, icon, cls) => { t.title = label; t.setAttribute('aria-label', label); t.innerHTML = icon; t.classList.toggle('done', cls === 'done'); t.classList.toggle('fail', cls === 'fail'); };
    (navigator.clipboard ? navigator.clipboard.writeText(c) : Promise.reject()).then(
      () => say('Copied', TICK, 'done'),
      () => say('Couldn\'t copy: select the text instead', CLIP, 'fail'),
    );
    setTimeout(() => say('Copy', CLIP, ''), 1400);
    return;
  }
  if (ds.pick) pick(ds.pick);
});

document.addEventListener('toggle', (e) => {
  const d = e.target;
  if (d.matches?.('details[data-fold]')) { state.folded[d.open ? 'delete' : 'add'](d.dataset.fold); return; }
  // While filtering every project is open; that isn't the user opening them.
  if (d.dataset?.p === undefined || state.q.trim() || state.on.size) return;
  if (d.open) state.openProjects.add(d.dataset.p);
  else state.openProjects.delete(d.dataset.p);
}, true);

document.addEventListener('input', (e) => {
  if (e.target.id === 'q') { state.q = e.target.value; renderRail(); scheduleSearch(); }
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
  // Esc leaves the results and keeps the query, in the box too (a search box would clear itself).
  if (e.key === 'Escape' && state.results) { e.preventDefault(); hideResults(); return; }
  if (e.key === 'Escape' && e.target.id === 'q') { e.preventDefault(); clearTimeout(searchTimer); return; }
  if (e.key === 'Enter' && e.target.id === 'q') { clearTimeout(searchTimer); runSearch(); return; }
  // A resize grip (the list's, the panel's, the strip's): arrow keys move its edge.
  const grip = e.target.closest?.('[data-grip]');
  if (grip && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    const side = grip.dataset.grip, d = e.key === 'ArrowRight' ? 1 : -1;
    if (side === 'strip') sizeStrip(stripNow().width - d * STRIP.step);
    else { sizeColumn(side, colWidth(side) + (side === 'rail' ? d : -d) * COLUMNS.step); keepColumn(side); }
    return;
  }
  if (e.key === 'Escape' && state.zoom && !state.zoom.cmp && state.hl && state.found && !e.target.matches?.('input, textarea')) {
    history.back(); // the entry the result was opened from comes back as the results
    return;
  }
  if (e.key === 'Escape' && state.zoom && !e.target.matches?.('input, textarea')) {
    if (state.zoom.cmp) backToTurns(); else { learnHint(); zoomOut(); }
    return;
  }
  const activate = e.key === 'Enter' || e.key === ' ' || e.code === 'Space';
  const card = e.target.closest?.('[data-sel]');
  if (card && activate) { e.preventDefault(); select(card.dataset.sel, atOf(card)); }
  const lane = e.target.closest?.('.mhit[data-zoom]');
  if (lane && activate) { e.preventDefault(); zoomTo(lane.dataset.zoom); }
});

// Hovering or focusing a card or a pill previews its trail and outlines its session's cards; so does a link to a
// session in the panel, as if you pointed at that session on the map (D106). Leaving clears it.
for (const [type, on] of [['mouseover', true], ['focusin', true], ['mouseout', false], ['focusout', false]]) {
  document.addEventListener(type, (e) => {
    const el = e.target.closest?.('.lin .seg, .lin [data-whole], #detail [data-pick]');
    if (!el || (!on && el.contains(e.relatedTarget))) return;
    const id = el.dataset.whole ?? el.dataset.pick;
    preview(!on ? null : id ? { id, at: 'whole' } : { id: el.dataset.sel, at: atOf(el) });
  });
}

// ---------- search (D77, D78) ----------

// Typing filters the rail by name at once; after a pause the server searches every turn, and the
// results take the centre. A click previews a result in the panel; Open or a double-click zooms into it.
const SEARCH_WAIT = 250;
let searchTimer = null;
let searchSeq = 0;
const scheduleSearch = () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, SEARCH_WAIT); };

async function runSearch({ keepHit = false } = {}) {
  const q = state.q.trim();
  const seq = ++searchSeq;
  if (!queryTerms(q).length) {
    const showing = state.results;
    state.found = null;
    state.results = false;
    if (showing) render();
    return;
  }
  let found;
  try { found = await getJSON(`/api/search?q=${encodeURIComponent(q)}`); } catch { return; }
  if (seq !== searchSeq) return; // a newer query went out meanwhile
  // Otherwise the first result shown: the top of the first session's hits.
  const first = groupHits(found.results).find((g) => state.byId.has(g.sessionId))?.hits[0].i ?? -1;
  const hit = keepHit && state.hit < found.results.length ? state.hit : first;
  // A refresh (the index changed) updates the results only where they are showing.
  if (keepHit && !state.results) { state.found = found; state.hit = hit; return; }
  state.found = found;
  state.hit = hit;
  openCards.clear();
  shutGroups.clear();
  state.results = true;
  const top = keepHit ? document.querySelector('.rbody')?.scrollTop ?? 0 : 0;
  await render();
  const rv = document.querySelector('.rbody');
  if (rv) rv.scrollTop = top;
}

function hideResults() {
  clearTimeout(searchTimer); // a search still waiting, or on its way, mustn't bring them back
  searchSeq++;
  state.results = false;
  history.replaceState({ ...history.state, results: false }, '');
  render();
}

// The query as typed, in quotes unless it already has some ("a phrase" would read ""a phrase"").
const qHtml = (q) => (q.includes('"') ? `<b>${esc(q)}</b>` : `<q>${esc(q)}</q>`);
// Text with every term marked, escaped.
const marked = (text, terms) => splitMatches(text, terms).map(([p, m]) => (m ? `<mark>${esc(p)}</mark>` : esc(p))).join('');
const WHO = { prompt: 'You', reply: 'Claude', file: 'File' };

// A result's card (D84): up to CARD_PLACES of the turn's places, each with who said it, then "+N more
// places" to show the rest in the card. The toggle sits beside the card's button, not inside it.
const CARD_PLACES = 3;
const openCards = new Set(); // results whose card shows every place it has
const shutGroups = new Set(); // sessions whose results are folded under their header
// The matches after a result's last place (places stop at 10).
const pastPlaces = (r) => r.count - r.places.reduce((a, p) => a + p.matches, 0);

function hitRow(r, i, terms) {
  const s = state.byId.get(r.sessionId);
  const all = openCards.has(i);
  const shown = all ? r.places : r.places.slice(0, CARD_PLACES);
  const after = pastPlaces(r);
  const said = `Turn ${r.turn} of ${label(s)}${r.rewound ? ', rewound' : ''}, ${fmtT(r.ts)}, ${plural(r.count, 'match', 'matches')}: ${r.places.map((p) => `${WHO[p.where]}: ${p.snippet}`).join('; ')}`;
  const toggle = r.places.length > CARD_PLACES ? (all ? 'Show fewer' : `+${plural(r.places.length - CARD_PLACES, 'more place')} in this turn`) : '';
  return `<div class="hitw${i === state.hit ? ' on' : ''}"><button class="hit${r.rewound ? ' gone' : ''}" data-hit="${i}" aria-label="${esc(said)}" title="Click to read it in the panel; double-click, or Enter again, to open it in its session">
    <span class="tn">${r.turn}</span>
    <span class="top"><span class="tm">${esc(fmtT(r.ts))}</span>${r.rewound ? '<span class="rw">↺ rewound</span>' : ''}${r.count > 1 ? `<span>· ${matchCount(r)}</span>` : ''}</span>
    <span class="places">${shown.map((p) => `<span class="place">${placeSpeaker(p.where)}<span class="snip${p.where === 'file' ? ' mono' : ''}">${marked(p.snippet, terms)}</span></span>`).join('')}
    ${after > 0 && (all || r.places.length <= CARD_PLACES) ? `<span class="pmore">+${plural(after, 'more match', 'more matches')} further in the turn</span>` : ''}</span></button>
    ${toggle ? `<button class="link hmore" data-hmore="${i}" aria-expanded="${all}">${toggle}</button>` : ''}</div>`;
}

// A session's header folds its results; Collapse all (Expand all once every one is folded) does them all,
// in the same place as the turn view's Collapse all.
function shutGroup(g, shut) {
  const id = g.querySelector('[data-rgrp]').dataset.rgrp;
  if (shut) shutGroups.add(id); else shutGroups.delete(id);
  g.classList.toggle('shut', shut);
  g.querySelector('[data-rgrp]').setAttribute('aria-expanded', String(!shut));
}
function syncCollapse() {
  const b = document.querySelector('[data-rcoll]');
  if (b) b.textContent = [...document.querySelectorAll('.rv .rgrp')].every((g) => g.classList.contains('shut')) ? 'Expand all' : 'Collapse all';
}
document.addEventListener('click', (e) => {
  const h = e.target.closest('[data-rgrp]');
  if (h) { const g = h.closest('.rgrp'); shutGroup(g, !g.classList.contains('shut')); syncCollapse(); return; }
  if (!e.target.closest('[data-rcoll]')) return;
  const groups = [...document.querySelectorAll('.rv .rgrp')];
  const shut = groups.some((g) => !g.classList.contains('shut'));
  for (const g of groups) shutGroup(g, shut);
  syncCollapse();
});

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-hmore]');
  if (!t) return;
  const i = Number(t.dataset.hmore);
  if (openCards.has(i)) openCards.delete(i); else openCards.add(i);
  const w = t.closest('.hitw');
  w.outerHTML = hitRow(state.found.results[i], i, queryTerms(state.found.q));
  document.querySelector(`[data-hmore="${i}"]`)?.focus();
});

function resultsView() {
  const f = state.found;
  const terms = queryTerms(f.q);
  const groups = groupHits(f.results).filter((g) => state.byId.has(g.sessionId));
  const cut = f.total > f.results.length;
  const body = groups.map((g) => {
    const s = state.byId.get(g.sessionId);
    const shut = shutGroups.has(g.sessionId);
    return `<div class="rgrp${shut ? ' shut' : ''}"><button class="rgh" data-rgrp="${esc(g.sessionId)}" aria-expanded="${!shut}"><span class="tw" aria-hidden="true">▸</span><span class="lbl" title="${esc(label(s))}">${labelHtml(s)}</span><span class="meta">${esc(projectName(s.projectKey))} · ${plural(g.hits.length, 'turn')}</span></button>
      ${g.hits.map(({ r, i }) => hitRow(r, i, terms)).join('')}</div>`;
  }).join('');
  const allShut = groups.length && groups.every((g) => shutGroups.has(g.sessionId));
  // The turn view's header (D110, D112), so going between them nothing moves: the way back beside "Search" and the
  // query; top right, the counts and Collapse all, where the turn view has its Collapse all. Its facts row is empty,
  // and the back button fills the height beside it, as in the turn view (D117). Only the list under it scrolls, so a
  // scrollbar doesn't narrow it.
  const counts = !f.total ? 'No turns match' : `<b>${plural(f.total, 'turn')}</b> ${cut ? `· ${n(f.results.length)} shown` : `in ${plural(groups.length, 'session')}`}`;
  return `<div class="stage"><div class="rv"><div class="zhead z2 rhead">${actionBtn({ label: 'Back', kind: 'pri', attrs: `data-rback aria-label="Back to the ${state.zoom ? 'turns' : 'map'}"`, arrow: 'back', key: 'Esc', tip: `Back to the ${state.zoom ? 'turns' : 'map'}` })}
    <nav class="zcrumbs" aria-label="Where you are"><span class="cr">Search</span></nav><h3 class="ztitle">${qHtml(f.q)}</h3>
    <div class="ztop"><span class="rstat">${counts}</span><button class="btn sm zcoll" data-rcoll${groups.length > 1 ? '' : ' hidden'}>${allShut ? 'Expand all' : 'Collapse all'}</button></div><div class="zline"></div></div>
    <div class="rbody fades">${cut ? `<p class="rnote">Showing ${n(f.results.length)} of ${n(f.total)} turns. Add a word to narrow it.</p>` : ''}
    ${f.total ? '' : '<p class="rnote">Every word has to appear in the same turn; put a phrase in "quotes" to match it exactly.</p>'}
    ${body}</div></div></div>`;
}

// The rewind and the discarded prompt a rewound result points at.
function rewoundAt(d, r) {
  for (const [j, rw] of (d?.rewinds ?? []).entries()) {
    const k = rw.discarded.findIndex((x, n) => rw.afterTurn + 1 + n === r.turn && x.ts === r.ts);
    if (k >= 0) return { j, prompt: rw.discarded[k].prompt };
  }
  return null;
}

function renderPreview() {
  const r = state.found.results[state.hit];
  const s = r && state.byId.get(r.sessionId);
  if (!s) { $('detail').innerHTML = `<p class="meta">${state.found.total ? 'Click a result to read it here.' : 'Results show here when a turn matches.'}</p>`; return; }
  const terms = queryTerms(state.found.q);
  // The same opening as the turn panel the result opens into (D133), so opening it moves nothing above the button.
  const top = `${dhead(`Turn ${r.turn} · ${esc(projectName(s.projectKey))}`, `Turn ${r.turn} · ${projectName(s.projectKey)}`, fmtT(r.ts))}<h2 class="ptitle" title="${esc(label(s))}">${labelHtml(s)}</h2>
    ${actionBtn({ label: 'Open this turn', kind: 'pri', attrs: `data-open="${state.hit}"`, arrow: 'forward', faster: 'or double-click the result', wide: true })}${placeList(r, terms)}`;
  const d = state.details.get(s.id);
  if (!d) {
    $('detail').innerHTML = `${top}<p class="meta">Loading…</p>`;
    const want = state.hit;
    getJSON(`/api/session/${encodeURIComponent(s.id)}`).then((x) => {
      state.details.set(s.id, x);
      if (state.results && state.hit === want) renderPreview();
    }, () => {});
    return;
  }
  let body;
  if (r.rewound) {
    const g = rewoundAt(d, r);
    body = `<div class="kicker"><span class="tag t-sure">↺ Rewound</span>You went back and replaced this prompt.</div>
      ${g && g.prompt.length >= 4000 && !splitMatches(g.prompt, terms).some(([, m]) => m) ? pastCut(r, terms) : ''}
      ${g ? `<h3>Where it matched</h3>${msgBubble(speaker('you'), marked(g.prompt, terms), { lines: HIT_LINES, more: true, cls: 'trouble hitopen' })}` : ''}`;
  } else {
    const t = d.turns.find((x) => x.turn === r.turn);
    const has = (text) => splitMatches(text ?? '', terms).some(([, m]) => m);
    // Only the turn's last reply is in the detail, cut at 4,000; a match elsewhere shows as the snippet.
    const earlier = t && r.where.includes('reply') && !has(t.reply);
    const past = t && r.where[0] === 'prompt' && t.truncated && !has(t.prompt);
    // Only what holds the match (D136): the prompt, Claude's words further in, its last reply, the files; each bubble
    // at four lines, opened when the match is past them (settleExch).
    const hit = (who, text, cut) => msgBubble(who, `${marked(text, terms)}${cut ? '…' : ''}`, { lines: HIT_LINES, more: true, cls: 'hitopen' });
    const bubbles = !t ? [] : [
      has(t.prompt) && hit(speaker('you'), t.prompt, t.truncated),
      earlier && msgBubble(speaker('claude', ', further in the turn'), marked(r.snippet, terms)),
      has(t.reply) && hit(speaker('claude', earlier ? ', at the end' : ''), t.reply, t.replyTruncated),
    ].filter(Boolean);
    const files = t ? t.files.filter(has) : [];
    // A match the detail can't show in place (a file it doesn't list, say): the result's own snippet.
    if (t && !past && !bubbles.length && !files.length) bubbles.push(msgBubble(placeSpeaker(r.where[0]), marked(r.snippet, terms)));
    body = !t ? '<p class="meta">This turn is no longer in the session.</p>'
      : `${past ? pastCut(r, terms) : ''}${bubbles.length ? `<h3>Where it matched</h3><div class="exch">${bubbles.join('')}</div>` : ''}
        ${files.length ? `<h3>Files</h3><ul class="hfiles">${files.map((p) => `<li title="${esc(p)}">${marked(p, terms)}</li>`).join('')}</ul>` : ''}`;
  }
  $('detail').innerHTML = top + body;
  settleExch();
}

// The panel's list of every place in the turn (D84); clicking one opens the turn at it.
function placeList(r, terms) {
  if (r.count < 2) return '';
  const after = pastPlaces(r);
  const note = (p) => (p.where === 'file' ? '<span class="meta"> · an edited file</span>' : '');
  return `<h3>This turn: ${matchCount(r)}</h3><ol class="plist">${r.places.map((p, k) => `<li><button data-place="${k}" title="Open the turn here"><span class="n">${k + 1}</span>${placeSpeaker(p.where)}<span><span class="${p.where === 'file' ? 'mono' : ''}">${marked(p.snippet, terms)}</span>${note(p)}</span></button></li>`).join('')}</ol>
    ${after > 0 ? `<p class="kicker">${plural(after, 'more match', 'more matches')} further in. Open the turn and step through them with ‹ ›.</p>` : ''}`;
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('#detail [data-place]');
  if (t) openHit(state.hit, Number(t.dataset.place));
});

function openHit(i, place = 0) {
  const r = state.found?.results[i];
  if (!r || !state.byId.has(r.sessionId)) return;
  // Back from the turn returns to these results, where they were.
  history.replaceState({ ...history.state, results: true, hit: i, rscroll: document.querySelector('.rbody')?.scrollTop ?? 0 }, '');
  state.results = false;
  state.hit = i;
  state.hl = hlOf(r);
  // The panel stays on the turn the preview showed, in the same layout (D133); a rewound prompt isn't a turn to pick.
  zoomTo(r.sessionId, r.turn, { pick: !r.rewound }).then(() => markTarget(true, place));
}

// Marks the words in every turn of this session that matched, like the browser's find (D82), and
// rings the turn a result opened. scroll: go to that turn's first match (and load its full text when
// the match is past the cut).
let curMark = null; // the match the strip is on
function rowOf(r) {
  if (!r.rewound) return document.getElementById(`t-${r.turn}`);
  const g = rewoundAt(state.details.get(r.sessionId), r);
  return g && document.getElementById(`rw-${g.j}`);
}

function markTarget(scroll = false, place = 0) {
  const h = state.hl;
  if (!h || state.zoom?.id !== h.id || state.zoom.cmp || !state.found) return;
  for (const { r, i } of sessionMatches(state.found.results, h.id)) {
    const row = rowOf(r);
    if (!row || row.classList.contains('marked')) continue;
    row.classList.add('marked');
    row.dataset.hit = i;
    for (const el of row.querySelectorAll('.bt, .rwbox, .chip')) markIn(el, h.terms);
    for (const f of row.querySelectorAll('.efold')) {
      const k = f.nextElementSibling.querySelectorAll('mark').length;
      const tag = f.querySelector('.ehits');
      tag.hidden = !k;
      tag.textContent = plural(k, 'match', 'matches');
    }
  }
  const row = rowOf(h);
  if (!row) return;
  ringRow(row);
  if (!scroll) { curMark = null; updateStrip(); return; }
  requestAnimationFrame(() => {
    row.tabIndex = -1;
    row.focus({ preventScroll: true });
    goToPlace(row, state.found.results[state.hit], place);
    autoFull(h);
  });
}

// A matching turn whose prompt or reply is cut, with matches the page doesn't show yet (fewer marks than
// the result counted), loads its full text on its own, so the strip counts what the results counted
// (D87). At most KEEP_TEXTS turns, the one the result opened first; goToPlace has started its own load
// already when the place it went to is past the cut.
function autoFull(h) {
  const opened = rowOf(h);
  const rows = sessionMatches(state.found.results, h.id).filter(({ r }) => !r.rewound).map(({ r }) => ({ r, row: rowOf(r) })).filter((x) => x.row);
  rows.sort((a, b) => Number(b.row === opened) - Number(a.row === opened));
  let turns = 0;
  for (const { r, row } of rows) {
    if (turns >= KEEP_TEXTS) break;
    if (row.querySelectorAll('mark').length >= r.count) continue;
    const cut = ['prompt', 'reply'].filter((p) => bubbleOf(row, p)?.querySelector('[data-full]'));
    if (!cut.length) continue;
    turns++;
    for (const p of cut) showFull(row, p, h.terms);
  }
}

// Puts the strip on a result's place (D84): its first match is the nth in its bubble, counting the
// matches of the places before it in the same text. Past the 4,000-character cut, the full text loads
// first (D79). A file, which the turn shows only as a chip, goes to the turn.
function goToPlace(row, r, k) {
  const p = r?.places[k];
  if (!p?.shown) { goToMark(null, row); return; }
  let nth = r.places.slice(0, k).filter((x) => x.where === p.where && x.shown).reduce((a, x) => a + x.matches, 0);
  // Claude's matches run through its earlier messages first, then its last (D85).
  const early = p.where === 'reply' && !r.rewound ? [...row.querySelectorAll(':scope > .tb > .elist mark')] : [];
  if (nth < early.length) { goToMark(early[nth], row); return; }
  nth -= early.length;
  const box = r.rewound ? row.querySelector('.rwbox') : bubbleOf(row, p.where);
  if (!box) { goToMark(null, row); return; }
  const full = box.querySelectorAll('.fbody mark');
  if (full.length) { goToMark(full[nth] ?? full[0], row); return; }
  const cut = box.querySelectorAll(r.rewound ? 'mark' : '.bt mark');
  if (nth < cut.length) { goToMark(cut[nth], row); return; }
  goToMark(cut[0] ?? null, row);
  if (!r.rewound && row.querySelector(`[data-full="${p.where}"]`)) showFull(row, p.where, state.hl.terms, { go: nth });
}

const ringRow = (row) => {
  document.querySelectorAll('.zlist .found').forEach((x) => x.classList.remove('found'));
  (row.querySelector('.tb, .rwbox') ?? row).classList.add('found');
};
// The matches on the page, in reading order; a bubble showing its full text counts that, not its cut.
// Marks in a closed fold of earlier messages count too: the strip opens it to go to one (D85).
const marksOf = (root = document.querySelector('.zlist')) => (root ? [...root.querySelectorAll(root.classList?.contains('zlist') ? '.marked mark' : 'mark')].filter((m) => m.getClientRects().length || m.closest('.elist[hidden]')) : []);

// Puts the strip on a match: opens its bubble if the match is folded away, rings its turn, and scrolls it
// a third of the way down the list (in a full-text scroller, to its middle first). Centring the turn
// instead hid matches in turns taller than the list, under the strip (D81).
function goToMark(m, row = m?.closest('.marked')) {
  const list = document.querySelector('.zlist');
  if (!list) return;
  list.querySelectorAll('mark.cur').forEach((x) => x.classList.remove('cur'));
  curMark = m;
  if (row) {
    ringRow(row);
    const r = state.found?.results[Number(row.dataset.hit)];
    if (r) { state.hit = Number(row.dataset.hit); state.hl = hlOf(r); }
    // The panel follows the strip (D135): the match's turn, picked; a rewound prompt isn't a turn, so the session.
    const turn = row.matches('.turn[data-turn]') ? { id: row.dataset.s, turn: Number(row.dataset.turn) } : null;
    if (turn?.id !== state.turn?.id || turn?.turn !== state.turn?.turn) { state.turn = turn; panelFade(renderDetail); }
  }
  if (m) {
    m.classList.add('cur');
    const fold = m.closest('.elist');
    if (fold?.hidden) openFold(fold.previousElementSibling);
    const b = m.closest('.bubble');
    const bt = m.closest('.bt');
    if (b && bt && !b.classList.contains('open') && m.getBoundingClientRect().bottom > bt.getBoundingClientRect().bottom) {
      b.classList.add('open', 'has-more');
      const more = b.querySelector('[data-more]');
      if (more) { more.hidden = false; more.textContent = 'See less ▴'; more.setAttribute('aria-expanded', 'true'); }
    }
    const body = m.closest('.fbody, .elist');
    if (body) body.scrollTop += m.getBoundingClientRect().top - body.getBoundingClientRect().top - body.clientHeight / 2;
  }
  const target = m ?? row?.querySelector('.tb, .rwbox') ?? row;
  if (target) {
    const lr = list.getBoundingClientRect();
    list.scrollTo({ top: list.scrollTop + target.getBoundingClientRect().top - lr.top - lr.height / 3, behavior: reducedMotion() ? 'auto' : 'smooth' });
  }
  updateStrip();
}

// Wraps every term in el's text in <mark>, node by node (the text is already on the page, escaped).
function markIn(el, terms) {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walk.nextNode()) nodes.push(walk.currentNode);
  for (const n of nodes) {
    const parts = splitMatches(n.data, terms);
    if (!parts.some(([, m]) => m)) continue;
    const frag = document.createDocumentFragment();
    for (const [p, m] of parts) {
      if (!m) { frag.append(p); continue; }
      const mk = document.createElement('mark');
      mk.textContent = p;
      frag.append(mk);
    }
    n.replaceWith(frag);
  }
}

document.addEventListener('click', (e) => {
  // .rv: a turn in the turn view carries data-hit too (the result it matched), and picks itself (D138).
  const t = e.target.closest('.rv [data-hit],[data-open],[data-rback]');
  if (!t) return;
  if (t.dataset.rback !== undefined) { hideResults(); return; }
  if (t.dataset.open !== undefined) { openHit(Number(t.dataset.open)); return; }
  // Enter (or a second click) on the result already in the panel opens it.
  if (e.detail === 0 && Number(t.dataset.hit) === state.hit) { openHit(state.hit); return; }
  state.hit = Number(t.dataset.hit);
  panelFade(() => {
    document.querySelectorAll('.rv .hitw').forEach((w) => w.classList.toggle('on', w === t.closest('.hitw')));
    renderPreview();
  });
  // When the panel sits under the results (narrow windows), bring the preview into view.
  const panel = $('detail');
  if (panel.getBoundingClientRect().top >= innerHeight) panel.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
});

// The panel's note for a prompt match past the 4,000 characters it holds (D79): the match first, then
// how far in it is and how long the prompt is.
const n = (v) => v.toLocaleString('en-US');
function pastCut(r, terms) {
  const tooLong = r.length > TEXT_CAP;
  return `<h3>Further in your prompt</h3>${msgBubble(speaker('you'), marked(r.snippet, terms))}
    <p class="kicker">Found <b>${n(r.at)} characters</b> into your prompt, past the first 4,000 shown here. The prompt is ${n(r.length)} characters${tooLong ? ', too long to load here; it\'s in the transcript' : ''}.</p>`;
}

const hlOf = (r) => ({ id: r.sessionId, turn: r.turn, ts: r.ts, rewound: r.rewound, where: r.where, terms: queryTerms(state.found.q) });

// ---------- full text past the cut (D79) ----------

// Loaded on demand from /api/text, the last few kept. A bubble showing it scrolls inside (360px), so a
// long paste doesn't stretch the turn list; the loading line shows at least LOAD_FLOOR ms, so it never
// flashes.
const TEXT_CAP = 500_000;
const LOAD_FLOOR = 500;
const KEEP_TEXTS = 5;
const texts = new Map(); // `${sid}:${turn}` -> /api/text reply, most recent last
const fullOpen = new Map(); // `${sid}:${turn}:${part}` -> terms to mark, for bubbles showing their full text

async function fetchText(sid, turn) {
  const k = `${sid}:${turn}`;
  if (texts.has(k)) { const v = texts.get(k); texts.delete(k); texts.set(k, v); return v; }
  const v = await getJSON(`/api/text/${encodeURIComponent(sid)}/${turn}`);
  texts.set(k, v);
  while (texts.size > KEEP_TEXTS) texts.delete(texts.keys().next().value);
  return v;
}

const bubbleOf = (row, part) => row.querySelector(`:scope > .tb > .bubble.${part === 'prompt' ? 'you' : 'reply'}`);
const kChars = (len) => `${len >= 1000 ? `${Math.round(len / 1000)}k` : len} characters`;

async function showFull(row, part, terms = [], { go = false } = {}) {
  const b = bubbleOf(row, part);
  if (!b || b.querySelector('.ftext, .fload')) return;
  const sid = row.dataset.s;
  const turn = Number(row.dataset.turn);
  const name = part === 'prompt' ? 'prompt' : 'reply';
  b.classList.add('open');
  b.querySelector('.cutline')?.remove();
  const load = document.createElement('div');
  load.className = 'fload';
  load.setAttribute('role', 'status');
  load.innerHTML = `<span class="fbar" aria-hidden="true"></span>Loading the full ${name}${terms.length ? ` to show where “${esc(state.found?.q ?? '')}” is` : ''}…`;
  b.querySelector('.bt').after(load);
  updateStrip();
  const floor = new Promise((r) => setTimeout(r, LOAD_FLOOR));
  let v;
  try { [v] = await Promise.all([fetchText(sid, turn), floor]); } catch {
    await floor;
    load.className = 'ferr';
    load.innerHTML = `Couldn't load the full ${name}. <button class="btn sm" data-fretry="${part}">Try again</button>`;
    return;
  }
  load.remove();
  fullOpen.set(`${sid}:${turn}:${part}`, terms);
  // The strip's match may be in the cut text the full text replaces: keep it, on the same match there.
  const was = curMark && b.contains(curMark) ? [...b.querySelectorAll('.bt mark')].indexOf(curMark) : -1;
  fillFull(b, v, part, terms);
  // The full text has the match the result pointed past the cut at (go: its index): go there. Otherwise
  // the count grew.
  if (go !== false) { const ms = b.querySelectorAll('.fbody mark'); goToMark(ms[go] ?? ms[0] ?? curMark, row); }
  else if (was >= 0) goToMark(b.querySelectorAll('.fbody mark')[was] ?? null, row);
  else updateStrip();
}

// Puts the loaded text in the bubble: the whole of it in a scroller, scrolled to the first match; over
// the cap, where it is in the transcript instead.
function fillFull(b, v, part, terms) {
  const p = v[part];
  const name = part === 'prompt' ? 'prompt' : 'reply';
  b.classList.add('open');
  if (!p || p.text === null) {
    b.querySelector('.bt').insertAdjacentHTML('afterend', `<div class="fcap"><p>This ${name} is ${n(p?.length ?? 0)} characters, too long to show here. It's in the transcript, line ${n(p?.line ?? 0)}:</p>
      ${cmdRow(v.file)}<p class="meta">The transcript is raw JSON, one record per line.</p></div>`);
    return;
  }
  b.classList.add('full-open'); // the scroller replaces the cut text
  b.querySelector('.bt').insertAdjacentHTML('afterend', `<div class="ftext"><div class="fhead">${speaker(part === 'prompt' ? 'you' : 'claude')}<span>Full ${name} · ${kChars(p.length)}</span><button class="btn sm" data-fless="${part}">Show less</button></div>
    <div class="fbody" tabindex="0">${terms.length ? marked(p.text, terms) : esc(p.text)}</div></div>`);
}

function hideFull(row, part) {
  const b = bubbleOf(row, part);
  if (!b) return;
  fullOpen.delete(`${row.dataset.s}:${row.dataset.turn}:${part}`);
  b.querySelectorAll('.ftext, .fcap, .ferr').forEach((x) => x.remove());
  b.classList.remove('full-open');
  b.querySelector('.bt').insertAdjacentHTML('afterend', cutLine(part));
  if (curMark && !curMark.isConnected) curMark = null;
  updateStrip();
}

// A re-render rebuilds the turn list: bubbles that were showing their full text show it again (cached).
function reopenFull() {
  for (const [k, terms] of fullOpen) {
    const [sid, turn, part] = k.split(':');
    const row = document.querySelector(`.zlist .turn[data-turn="${turn}"][data-s="${CSS.escape(sid)}"]`);
    const v = texts.get(`${sid}:${turn}`);
    const b = row && bubbleOf(row, part);
    if (!b || !v) continue;
    b.querySelector('.cutline')?.remove();
    fillFull(b, v, part, terms);
  }
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-full],[data-fless],[data-fretry]');
  if (!t) return;
  e.stopPropagation(); // not a click on the bubble, which would fold it
  const row = t.closest('.turn');
  if (t.dataset.fless) { hideFull(row, t.dataset.fless); return; }
  if (t.dataset.fretry) { t.closest('.ferr').remove(); showFull(row, t.dataset.fretry); return; }
  // During a search, the turn it opened marks the words in the full text too.
  showFull(row, t.dataset.full, state.hl?.id === row.dataset.s ? state.hl.terms : []);
}, true);

// ---------- search mode (D80) ----------

// Over a turn a result opened: which of the matches on the page it's on, ‹ › to step them top to bottom
// across this session's turns (D82), back to the results, or Done to leave the search and stay here.
// The count fills in once the words are marked (updateStrip).
function searchStrip(s) {
  const h = state.hl;
  if (!h || h.id !== s.id || !state.found) return '';
  return `<div class="sstrip" role="group" aria-label="Search"><span><button class="link scount" data-reveal title="Scroll back to it">Matches</button> in this session for ${qHtml(state.found.q)}</span>
    <button class="btn sm" data-step="-1" aria-label="Previous match">‹</button><button class="btn sm" data-step="1" aria-label="Next match">›</button>
    <span class="grow"></span><button class="btn sm" data-rback2>Back to results</button><button class="btn sm" data-sdone>✕ Done</button></div>`;
}

function updateStrip() {
  const strip = document.querySelector('.sstrip');
  if (!strip) return;
  const all = marksOf();
  const k = curMark ? all.indexOf(curMark) : -1;
  const loading = document.querySelector('.zlist .marked .fload');
  strip.querySelector('.scount').textContent = !all.length ? (loading ? 'Loading the match…' : 'No matches shown') : k < 0 ? plural(all.length, 'match', 'matches') : `Match ${k + 1} of ${all.length}`;
  strip.querySelector('[data-step="-1"]').disabled = k <= 0;
  strip.querySelector('[data-step="1"]').disabled = !all.length || k === all.length - 1;
}

function stepMatch(dir) {
  const all = marksOf();
  const k = all.indexOf(curMark);
  const next = all[k < 0 ? (dir > 0 ? 0 : all.length - 1) : k + dir];
  if (next) goToMark(next);
}

function endSearch() {
  state.hl = null;
  state.found = null;
  state.results = false;
  state.q = '';
  $('q').value = '';
  return render();
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-step],[data-rback2],[data-sdone],[data-rshow],[data-reveal]');
  if (!t) return;
  if (t.dataset.reveal !== undefined) goToMark(curMark ?? marksOf()[0] ?? null);
  else if (t.dataset.step) stepMatch(Number(t.dataset.step));
  else if (t.dataset.rback2 !== undefined) history.back();
  else if (t.dataset.sdone !== undefined) endSearch();
  else { state.results = true; render(); }
});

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
  sizer.style.setProperty('--sc', r.scale);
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
// Past an edge the map gives way a little (dragPan, model.js), even when it fits the view, and eases
// back when let go: --ox and --oy on the sizer, which styles/map.css turns into a shift.
let pan = null;
let swallowClick = false;
const overpan = (sizer, x, y) => {
  sizer.style.setProperty('--ox', `${x}px`);
  sizer.style.setProperty('--oy', `${y}px`);
};
document.addEventListener('pointerdown', (e) => {
  const lin = e.pointerType === 'mouse' && e.button === 0 && e.target.closest?.('.lin');
  if (lin) {
    pan = { lin, sizer: lin.querySelector('.sizer'), id: e.pointerId, x: e.clientX, y: e.clientY, left: lin.scrollLeft, top: lin.scrollTop,
      maxX: lin.scrollWidth - lin.clientWidth, maxY: lin.scrollHeight - lin.clientHeight, moved: false };
  }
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
  const x = dragPan(pan.left, dx, pan.maxX);
  const y = dragPan(pan.top, dy, pan.maxY);
  pan.lin.scrollLeft = x.scroll;
  pan.lin.scrollTop = y.scroll;
  if (pan.sizer) overpan(pan.sizer, x.over, y.over);
});
for (const type of ['pointerup', 'pointercancel']) {
  document.addEventListener(type, () => {
    if (pan?.moved) {
      pan.lin.classList.remove('panning');
      if (pan.sizer) overpan(pan.sizer, 0, 0);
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

// Where the zoomed view's minimap goes: a side strip beside the turn list when the list keeps its room beside it
// (stripFit, D149), else a map in the header. Both draw minimap() (model.js), whose lanes are the
// canvas's columns, with the canvas's colours: green lines, the lineage in coral, coral split dots,
// ↺ rewinds as dashed rings and ▤ compactions as squares.
const stripNow = () => stripFit($('view').clientWidth, state.mapW);
const mapMode = () => stripNow().mode;
// Sets the strip to the width asked, as far as stripFit allows, and redraws it.
function sizeStrip(asked) {
  state.mapW = asked;
  const fit = stripNow(), box = $('mmap'), grip = box?.querySelector('.grip');
  if (!grip) return;
  box.style.setProperty('--bw', `${fit.width}px`);
  grip.setAttribute('aria-valuenow', fit.width);
  grip.setAttribute('aria-valuemax', fit.max);
  redrawMap();
}

// The turn rows in the list: the one in view (the first reaching past the top third) and the range
// on screen.
function turnsInView() {
  const list = document.querySelector('.zlist');
  if (!list) return null;
  const b = list.getBoundingClientRect();
  const rows = [...list.querySelectorAll('.turn[data-turn]')];
  if (!rows.length) return null;
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.bottom > b.top && r.top < b.bottom; };
  const on = rows.filter(vis);
  // The ▶ start and ■/? end rows aren't turns, but the band shows them when they're on screen.
  const start = [...list.querySelectorAll('.turn.startrow')].some(vis);
  const end = [...list.querySelectorAll('.turn.endrow')].some(vis);
  // Scrolled to the end, the last turn is the one in view; otherwise the first reaching past the top third.
  const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 2;
  const here = (atEnd && on.length ? on[on.length - 1] : null)
    ?? rows.find((el) => el.getBoundingClientRect().bottom > b.top + b.height / 3) ?? rows[rows.length - 1];
  const turn = (el) => Number(el.dataset.turn);
  // Only the end row on screen: the band sits on the last turn and reaches the end pill.
  const last = turn(rows[rows.length - 1]);
  return { here: { s: here.dataset.s, t: turn(here) }, from: on.length ? turn(on[0]) : end ? last : null, to: on.length ? turn(on[on.length - 1]) : end ? last : null, start, end };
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
    watchStrip(cv);
    W = cv.clientWidth;
    H = cv.clientHeight;
    const gap = n > 1 ? Math.min(40, (W - 32) / (n - 1)) : 0;
    const x0 = n > 1 ? 16 : W / 2;
    const at = stripScale(mm.keys, H);
    pt = (lane, u) => [x0 + lane * gap, STRIP_PAD + at(u)];
  } else {
    W = Math.max(240, box.clientWidth - 18);
    const row = Math.max(8, Math.min(14, 64 / n)); // compact in the header (D90)
    H = 20 + (n - 1) * row;
    // Fills the width: no per-turn cap across.
    const at = turnScale(mm.keys, W - PAD * 2, { perTurn: Infinity, minGap: 24 });
    pt = (lane, u) => [PAD + at(u), 10 + lane * row];
  }
  // A point moved d px along the turn axis.
  const along = ([x, y], d) => (vertical ? [x, y + d] : [x + d, y]);
  const seg = (a, b) => `M${a[0]} ${a[1]}L${b[0]} ${b[1]}`;
  // A fork's connector: across from the parent's line to the fork's, then turning down along the turn
  // axis through a MAP_R corner, like the canvas's (D66). The fork's own line starts past the corner.
  const MAP_R = 4;
  const elbow = (a, b) => {
    const dx = Math.sign(b[0] - a[0]), dy = Math.sign(b[1] - a[1]);
    const end = along(b, MAP_R);
    return `M${a[0]} ${a[1]}L${b[0] - dx * MAP_R} ${b[1] - dy * MAP_R}Q${b[0]} ${b[1]} ${end[0]} ${end[1]}`;
  };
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
    let [x0, y0] = pt(0, view.from - 0.5);
    let [x1, y1] = pt(0, view.to + 0.5);
    // Past the pills when the start or end row is on screen (pills sit PILL past a line's end, 5px half-height).
    const cur = byId.get(state.zoom.id);
    const root = mm.sessions.find((m) => !m.parentId);
    if (view.end && cur) { const [ex, ey] = along(pt(cur.lane, cur.to), PILL + 7); x1 = Math.max(x1, ex); y1 = Math.max(y1, ey); }
    if (view.start && root) { const [sx, sy] = along(pt(root.lane, root.from), -PILL - 7); x0 = Math.min(x0, sx); y0 = Math.min(y0, sy); }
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
      (onPath(m) ? coral : green).push(`<path class="mconn ${onPath(m) ? 'on' : ''}" d="${elbow(pt(p.lane, m.from), pt(m.lane, m.from))}"/>`);
      spot(p.lane, m.from, 'dot', name(m.id));
    }
    // The line, reaching to its pills: back to the start pill for the root, on to the end pill.
    const a = pt(m.lane, m.from);
    const b = pt(m.lane, m.to);
    const a2 = !m.parentId ? along(a, -PILL) : isFork ? along(a, MAP_R) : a;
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
      const ask = state.byId.get(m.id).last.endsOnQuestion;
      pill([x, y], `end ${isCur(m) ? 'cur' : ''} ${ask ? 'ask' : ''}`,
        ask ? `<text class="pq" x="${x}" y="${y}">?</text>` : `<rect class="pg" x="${x - 1.75}" y="${y - 1.75}" width="3.5" height="3.5"/>`,
        `End of ${name(m.id)}${ask ? ', left on a question' : noTurns(m) ? ' (no turns yet)' : ''}`);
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
    // A start or end row points at its pill, just past the line's end.
    const [x, y] = at.edge === 'start' ? along(pt(m.lane, m.from), -PILL) : at.edge === 'end' ? along(pt(m.lane, m.to), PILL) : pt(m.lane, at.t);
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
    [ico('<g class="mpill end ask"><rect class="pb" x="4" y="3" width="14" height="10" rx="4"/><text class="pq" x="11" y="8">?</text></g>'), 'Ended on Claude\'s question'],
    [ico('<rect class="mseam" x="5" y="5" width="12" height="6" rx="3"/>'), 'Continued in a new session'],
    [ico('<circle class="mrw" cx="11" cy="8" r="3.5"/>'), '↺ Rewound here'],
    [ico('<rect class="mcp" x="8" y="5" width="6" height="6" rx="1"/>'), '▤ Compacted here'],
  ];
  return `<div class="mlegend" role="note">${rows.map(([i, t]) => `<div>${i}<span>${t}</span></div>`).join('')}<p>Click a line to open that session. Click or drag anywhere else to move through the turns.</p></div>`;
}

let mapFrame = 0;
const redrawMap = () => { cancelAnimationFrame(mapFrame); mapFrame = requestAnimationFrame(drawMinimap); };

// The strip is drawn to its own height, which changes after a draw: its caption fills in (and can wrap),
// the legend opens or closes, the header above grows (a two-line title). Redraw on any change, so the
// map never runs past the strip's bottom.
const stripWatch = new ResizeObserver(() => redrawMap());
let watchedStrip = null;
function watchStrip(cv) {
  if (cv === watchedStrip) return;
  stripWatch.disconnect();
  stripWatch.observe(cv);
  watchedStrip = cv;
}
document.addEventListener('scroll', (e) => { if (e.target.matches?.('.zlist')) redrawMap(); }, true);

// Hovering a turn shows it on the map; leaving the list clears it.
document.addEventListener('mouseover', (e) => {
  if (!state.zoom) return;
  // Any timeline row: a turn, a fork, rewind, compaction or continuation marker, or the start or end.
  const row = e.target.closest?.('.zlist [data-turn], .zlist [data-at], .zlist [data-edge]');
  const bar = !row && e.target.closest?.('.cstrip[data-sid] rect[data-t]'); // the Context strip's bar: its turn
  const next = row ? { s: row.dataset.s, t: Number(row.dataset.at ?? row.dataset.turn ?? 0), edge: row.dataset.edge ?? null }
    : bar ? { s: bar.closest('.cstrip').dataset.sid, t: Number(bar.dataset.t), edge: null } : null;
  if (JSON.stringify(next) === JSON.stringify(state.mapHover)) return;
  state.mapHover = next;
  redrawMap();
});

// The pointer left the page (no element to go to): clear the hover marker.
document.addEventListener('mouseout', (e) => {
  if (!e.relatedTarget && state.mapHover) { state.mapHover = null; redrawMap(); }
});

// The strip moves the turn list: the point clicked, or dragged over, comes near the top of the list,
// smoothly between rows (scrollForTurn). A click on a lane opens that session instead. A drag (past 4px)
// can start anywhere, lanes included, and never counts as a click, so it doesn't open a session.
function scrubTo(cv, clientY) {
  const r = cv.getBoundingClientRect();
  const keys = JSON.parse(cv.dataset.keys);
  const list = turnsEl();
  const rows = new Map([...list.querySelectorAll('.turn[data-turn]')].map((row) => [Number(row.dataset.turn), row.offsetTop]));
  const top = scrollForTurn(rows, turnAtY(stripScale(keys, r.height), keys, clientY - r.top - STRIP_PAD));
  if (top !== null) list.scrollTop = Math.max(0, top - 60);
}
document.addEventListener('click', (e) => {
  const cv = e.target.closest?.('.vmap .mcv');
  if (cv && !e.target.closest('[data-zoom]')) scrubTo(cv, e.clientY);
});
let mapScrub = null;
document.addEventListener('pointerdown', (e) => {
  const cv = e.target.closest?.('.vmap .mcv');
  if (cv && e.button === 0) mapScrub = { cv, y: e.clientY, moved: false };
});
document.addEventListener('pointermove', (e) => {
  if (!mapScrub) return;
  if (!mapScrub.moved && Math.abs(e.clientY - mapScrub.y) < 4) return;
  if (!mapScrub.moved) {
    mapScrub.moved = true;
    mapScrub.cv.setPointerCapture?.(e.pointerId);
    mapScrub.cv.classList.add('scrubbing');
  }
  scrubTo(mapScrub.cv, e.clientY);
});
const endScrub = () => {
  if (!mapScrub) return;
  mapScrub.cv.classList.remove('scrubbing');
  if (mapScrub.moved) { swallowClick = true; setTimeout(() => { swallowClick = false; }, 0); }
  mapScrub = null;
};
document.addEventListener('pointerup', endScrub);
document.addEventListener('pointercancel', endScrub);

// Drag a grip to move its edge (D147, D149): the strip's and the panel's left edges, the session list's right edge.
let gripDrag = null;
document.addEventListener('pointerdown', (e) => {
  const grip = e.target.closest?.('[data-grip]');
  if (!grip) return;
  e.preventDefault();
  const side = grip.dataset.grip;
  gripDrag = { side, grip, x: e.clientX, w: side === 'strip' ? stripNow().width : colWidth(side) };
  grip.classList.add('resizing');
});
document.addEventListener('pointermove', (e) => {
  if (!gripDrag) return;
  const { side, x, w } = gripDrag, dx = e.clientX - x;
  if (side === 'strip') sizeStrip(w - dx);
  else sizeColumn(side, side === 'rail' ? w + dx : w - dx);
});
document.addEventListener('pointerup', () => {
  if (!gripDrag) return;
  gripDrag.grip.classList.remove('resizing');
  if (gripDrag.side !== 'strip') keepColumn(gripDrag.side);
  gripDrag = null;
});

// Across the breakpoint the map moves between header and strip; otherwise it just redraws. The move changes the
// list's height and width (its rows rewrap), so the list keeps the row at its top where it was, not its scrollTop.
new ResizeObserver(() => {
  if (!state.zoom || state.zoom.cmp) return;
  const box = $('mmap');
  if (box && box.classList.contains('vmap') !== (mapMode() === 'strip')) {
    const v = turnsEl(), top = v?.getBoundingClientRect().top ?? 0;
    const row = v && [...v.querySelectorAll('.turn[data-turn]')].find((el) => el.getBoundingClientRect().bottom > top);
    const at = row && { s: row.dataset.s, t: row.dataset.turn, off: row.getBoundingClientRect().top - top };
    const st = v?.scrollTop ?? 0;
    render().then(() => {
      const nv = turnsEl();
      if (!nv) return;
      const again = at && nv.querySelector(`.turn[data-s="${CSS.escape(at.s)}"][data-turn="${CSS.escape(at.t)}"]`);
      if (again) nv.scrollTop += again.getBoundingClientRect().top - nv.getBoundingClientRect().top - at.off;
      else nv.scrollTop = st;
    });
  } else if (box?.classList.contains('vmap')) sizeStrip(state.mapW);
  else redrawMap();
}).observe($('view'));

// ---------- zoom toast (D46) ----------

// After a single click on the map, a toast says what double-click does: at most once per page load and
// hint.MAX times in all, never once you've zoomed with double-click, Esc or Back/Forward. Its state is a
// per-browser convenience: if storage is unavailable, it simply shows once per load.
const HINT_KEY = 'hindsight.zoomHint';
const readHint = () => { try { return hint(localStorage.getItem(HINT_KEY)); } catch { return hint(null); } };
const saveHint = (st) => { try { localStorage.setItem(HINT_KEY, JSON.stringify(st)); } catch { /* not kept */ } };
let hintShown = false; // on this page load
let hintTimer = 0;

function learnHint() {
  clearTimeout(hintTimer);
  saveHint(hint.learn(readHint()));
  $('hint')?.remove();
}

// Waits past the double-click window, so a double-click never flashes the toast.
function offerHint() {
  if (state.zoom || !hint.due(readHint(), hintShown)) return;
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => {
    if (state.zoom || !hint.due(readHint(), hintShown)) return;
    hintShown = true;
    saveHint(hint.seen(readHint()));
    const v = (document.querySelector('.lin') ?? $('view')).getBoundingClientRect(); // over the map itself
    const el = document.createElement('div');
    el.id = 'hint';
    el.className = 'hint';
    el.setAttribute('role', 'status');
    el.innerHTML = '<span><b>Double-click</b> to open this session’s turns · <kbd>Esc</kbd> to come back</span><button class="link" data-hintok>Got it</button>';
    el.style.left = `${v.left + v.width / 2}px`;
    el.style.bottom = `${Math.max(16, innerHeight - v.bottom + 16)}px`;
    document.body.append(el);
    setTimeout(() => el.classList.add('out'), 7000);
    setTimeout(() => el.remove(), 7400);
  }, 450);
}

document.addEventListener('click', (e) => { if (e.target.closest?.('[data-hintok]')) learnHint(); });

// The header's config dir copies itself, with a brief confirmation beside it.
$('configdir').addEventListener('click', () => {
  const path = state.index?.configDir ?? '';
  const say = (text) => { $('copied').textContent = text; clearTimeout(say.t); say.t = setTimeout(() => { $('copied').textContent = ''; }, 1400); };
  (navigator.clipboard ? navigator.clipboard.writeText(path) : Promise.reject()).then(() => say('Copied'), () => say('Select it from the tooltip'));
});

// ---------- history ----------

// Each view step (the selected session, zoomed into its turns, a comparison) is a browser history
// entry, so Back and Forward (keys, mouse buttons) step through them. Each entry also keeps where its
// view was scrolled. Scale, pan and rail filters aren't steps.
const snapshot = () => ({ id: state.sel?.id ?? null, at: state.sel?.at ?? 'whole', zoom: state.zoom && { id: state.zoom.id, cmp: state.zoom.cmp }, anc: state.ancOpen });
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
  if (Boolean(snap.zoom) !== Boolean(state.zoom)) learnHint(); // Back/Forward between the map and the turns
  state.sel = { id: snap.id, at: snap.at ?? 'whole' };
  state.zoom = snap.zoom && state.byId.has(snap.zoom.id) ? { ...snap.zoom } : null;
  // The panel goes back with the view (user review, 2026-12-21): no pick, the Overview tab.
  state.turn = null;
  state.tab = 'overview';
  state.call = null;
  state.ancOpen = Boolean(snap.anc);
  // An entry a result was opened from comes back as the results (D78).
  state.results = Boolean(snap.results && state.found);
  if (state.results && Number.isInteger(snap.hit)) state.hit = snap.hit;
  // In the panel's crossfade (D138): back to the results from a turn a result opened, the panel goes back to its preview.
  await panelFade(async () => {
    await render();
    if (state.results) { const rv = document.querySelector('.rbody'); if (rv) rv.scrollTop = snap.rscroll ?? 0; return; }
    const v = viewEl();
    if (v && snap.scroll) { v.scrollTop = snap.scroll.top; v.scrollLeft = snap.scroll.left; }
  });
});

document.addEventListener('dblclick', (e) => {
  const grip = e.target.closest?.('[data-grip]');
  if (grip) { if (grip.dataset.grip === 'strip') sizeStrip(STRIP.base); else resetColumn(grip.dataset.grip); return; }
  const hit = e.target.closest?.('.rv [data-hit]');
  if (hit) { openHit(Number(hit.dataset.hit)); return; }
  // A session's card or pill (Session start, a fork's, a continuation's) opens its turns at the top; an
  // outcome card at the end.
  const card = e.target.closest?.('.lin .seg, .lin [data-whole]');
  if (card && !state.zoom) learnHint();
  if (card && !state.zoom) zoomTo(card.dataset.whole ?? card.dataset.sel, card.dataset.whole ? undefined : atOf(card));
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

// ---------- resizable columns (D147) ----------

// On the wide tier, the grips in the grid's gutters set the session list's and the panel's widths (--rail-w,
// --panel-w, read by layout.css). Only a side the user dragged gets a width; the other keeps layout.css's. Each width
// goes through fitColumns, so the limits hold and the view keeps its minimum as the window narrows. Kept per browser
// (pref); double-click a grip to go back to layout.css's width.
const WIDE = matchMedia('(min-width: 1100px)');
const COL_EL = { rail: () => document.querySelector('.rail'), panel: () => $('detail') };
const dragged = { rail: Number(pref('rail')) || null, panel: Number(pref('panel')) || null }; // px as the user left them; null: layout.css's
const colWidth = (side) => Math.round(COL_EL[side]().getBoundingClientRect().width);
// Fits the dragged widths to the grid; `moving` (a side being dragged) gives way first.
function fitCols(moving = null) {
  const grid = document.querySelector('.grid');
  for (const side of ['rail', 'panel']) {
    const grip = document.querySelector(`[data-grip="${side}"]`);
    if (!WIDE.matches || !dragged[side]) { grid.style.removeProperty(`--${side}-w`); grip.setAttribute('aria-valuenow', colWidth(side)); }
  }
  if (!WIDE.matches || (!dragged.rail && !dragged.panel)) return;
  const fit = fitColumns(grid.clientWidth, { rail: dragged.rail ?? colWidth('rail'), panel: dragged.panel ?? colWidth('panel') },
    moving ?? (dragged.rail && dragged.panel ? null : dragged.rail ? 'rail' : 'panel'));
  for (const side of ['rail', 'panel']) if (dragged[side]) {
    grid.style.setProperty(`--${side}-w`, `${fit[side]}px`);
    document.querySelector(`[data-grip="${side}"]`).setAttribute('aria-valuenow', fit[side]);
  }
}
const sizeColumn = (side, w) => { dragged[side] = w; fitCols(side); };
// At the end of a drag or a key press: keep the width it fitted to.
const keepColumn = (side) => { dragged[side] = colWidth(side); pref(side, dragged[side]); };
const resetColumn = (side) => { dragged[side] = null; pref(side, null); fitCols(); };
for (const side of ['rail', 'panel']) {
  const grip = document.querySelector(`[data-grip="${side}"]`);
  grip.setAttribute('aria-valuemin', COLUMNS[side].min);
  grip.setAttribute('aria-valuemax', COLUMNS[side].max);
}
fitCols();
addEventListener('resize', () => fitCols());

// ---------- theme (D123) ----------

// The header's theme button: its icon shows the theme in use; a click steps System → Light → Dark, kept in the
// browser (theme.js applies it before the first paint). Everything follows through light-dark(), the minimap too.
const THEME_KEY = 'hindsight.theme';
const THEME_ICONS = {
  system: '<rect x="2" y="3" width="12" height="8.5" rx="1.5"/><path d="M5.5 14h5M8 11.5V14"/>',
  light: '<circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1"/>',
  dark: '<path d="M13 9.6A5.5 5.5 0 0 1 6.4 3a5.5 5.5 0 1 0 6.6 6.6z"/>',
};
const THEME_NAMES = { system: 'System (follows your computer)', light: 'Light', dark: 'Dark' };
let theme = 'system';
try { theme = readTheme(localStorage.getItem(THEME_KEY)); } catch { /* storage blocked */ }
function renderTheme() {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  const next = nextTheme(theme);
  const b = $('themebtn');
  b.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${THEME_ICONS[theme]}</svg>`;
  b.title = `Theme: ${THEME_NAMES[theme]}. Click for ${THEME_NAMES[next].split(' (')[0]}.`;
  b.setAttribute('aria-label', b.title);
}
$('themebtn').addEventListener('click', () => {
  theme = nextTheme(theme);
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* not kept */ }
  renderTheme();
});
renderTheme();

// ---------- start ----------

// The page's frame and its loader show at once while the transcripts are read in the server's worker (D120). The
// loader is a frosted layer over the page; the first view renders under it. It stays at least MIN_LOADING_MS from
// the page's first paint, so a quick read doesn't flash it (keep its logo's loop, --lm-cycle in loading.css, drawn
// by then), and fades out over LOADER_OUT_MS (its transition in loading.css), leaving the page.
const MIN_LOADING_MS = 750;
const LOADER_OUT_MS = 200;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function arrive() {
  const loader = $('loading');
  if (!loader) return;
  if (reducedMotion()) { loader.remove(); return; }
  loader.classList.add('out');
  setTimeout(() => loader.remove(), LOADER_OUT_MS);
}
try {
  setIndex(await getJSON('/api/index'));
  // A reload (or a copied link) reopens the same view.
  if (state.sel && new URLSearchParams(location.search).get('view') === 'turns') state.zoom = { id: state.sel.id, cmp: null };
  await render();
  await sleep(MIN_LOADING_MS - performance.now());
  arrive();
  remember(true);
} catch (err) {
  $('view').innerHTML = `<div class="empty">Couldn't read your sessions: ${esc(err.message)}</div>`;
  arrive();
}
setInterval(poll, POLL_MS);

// ---------- the Context breakdown's controls (D144) ----------

// Whether the turn view has a Session start row for a session (a root), so Session start can be its own pick.
const hasStartRow = (id) => !state.byId.get(id)?.parent;

// Picks call i of session id's breakdown. Zoomed in, the pick follows (a call picks its turn; index 0 is Session
// start); on the map, only the breakdown moves. live (the slider): redrawn in place, never the slider itself, unless
// the panel's opening changes kind (session, turn, Session start).
function cbPick(id, i, live = false) {
  const ctx = ctxOf(id);
  const list = ctx ? callList(ctx) : [];
  const c = list[i];
  if (!c) return;
  state.tab = 'breakdown';
  state.call = i;
  const zoomed = Boolean(state.zoom && !state.zoom.cmp);
  const next = !zoomed ? state.turn : c.start && !hasStartRow(id) ? null : { id, turn: c.start ? 0 : c.turn };
  const flips = zoomed && (state.turn?.id !== next?.id || (state.turn?.turn === 0) !== (next?.turn === 0));
  state.turn = next;
  if (!live || flips) {
    const redraw = () => { renderDetail(); if (live) document.querySelector('#detail [data-cbscrub]')?.focus(); };
    if (live) redraw(); else panelFade(redraw);
    return;
  }
  $('cbtot').innerHTML = cbTotal(list, i);
  $('cbviz').innerHTML = cbDraw(ctx, list, i);
  const scrub = document.querySelector('#detail [data-cbscrub]');
  if (scrub) setScrub(scrub, list, i);
  $('cbrest').innerHTML = cbRows(ctx, list, i);
  if (zoomed && next && !c.start) {
    const d = state.details.get(id);
    const t = d?.turns.find((x) => x.turn === c.turn);
    const head = document.querySelector('#detail .dhead');
    if (t && head) head.outerHTML = turnOpening(d, t);
    const row = document.querySelector(`.zlist .turn[data-turn="${c.turn}"][data-s="${CSS.escape(id)}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }
  ringPick();
}

// The slider (D159): arrow keys step one pick, Home and End go to the first and last.
document.addEventListener('keydown', (e) => {
  const r = e.target.closest?.('#detail [data-cbscrub]');
  const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
  if (!r || (d == null && e.key !== 'Home' && e.key !== 'End')) return;
  e.preventDefault();
  const id = r.closest('#detail').querySelector('[data-cb]').dataset.cb, ctx = ctxOf(id);
  if (!ctx) return;
  const list = callList(ctx), i = Number(r.getAttribute('aria-valuenow'));
  cbPick(id, e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : Math.max(0, Math.min(list.length - 1, i + d)), true);
});

// Pressed or dragged: the pick whose place is nearest (D162). Grabbing the thumb keeps where on it you took hold, so a
// press never moves it; pressing the track goes to the pick nearest there. The drag is kept here, not on the element:
// a pick that changes the panel's opening draws the panel again, slider included, and the drag goes on over the new one.
let scrubDrag = null; // { id, grab: px from the thumb's centre to where it was taken, x: where pressed, moved } while held
function cbScrubTo(e) {
  const r = document.querySelector('#detail [data-cbscrub]'), ctx = scrubDrag && ctxOf(scrubDrag.id);
  if (!r || !ctx) return;
  const b = r.getBoundingClientRect(), list = callList(ctx);
  const i = viewPlace(list).nearest(((e.clientX - scrubDrag.grab - b.left) / b.width) * VIZ_W);
  if (i !== Number(r.getAttribute('aria-valuenow'))) cbPick(scrubDrag.id, i, true);
}
document.addEventListener('pointerdown', (e) => {
  const r = e.target.closest?.('#detail [data-cbscrub]');
  if (!r || e.button !== 0) return;
  e.preventDefault();
  r.focus();
  const thumb = r.querySelector('.cbthumb').getBoundingClientRect(), mid = (thumb.left + thumb.right) / 2;
  const onThumb = Math.abs(e.clientX - mid) <= thumb.width / 2;
  scrubDrag = { id: r.closest('[data-cb]').dataset.cb, grab: onThumb ? e.clientX - mid : 0, x: e.clientX, moved: false };
  if (!onThumb) cbScrubTo(e);
});
document.addEventListener('pointermove', (e) => {
  if (!scrubDrag) return;
  if (Math.abs(e.clientX - scrubDrag.x) > 2) scrubDrag.moved = true;
  cbScrubTo(e);
});
// A press on the thumb that never dragged is a click: it picks what's nearest where it landed (picks can sit closer
// together than the thumb is wide), as a press on the track does.
document.addEventListener('pointerup', (e) => {
  if (scrubDrag?.grab && !scrubDrag.moved) {
    scrubDrag.grab = 0;
    cbScrubTo(e);
  }
  scrubDrag = null;
});
document.addEventListener('pointercancel', () => { scrubDrag = null; });

document.addEventListener('click', (e) => {
  const el = (sel) => e.target.closest?.(sel);
  let m;
  if ((m = el('#detail [data-ptab]'))) {
    if (m.getAttribute('aria-selected') === 'true') return;
    panelFade(() => { state.tab = m.dataset.ptab; if (state.tab === 'overview') state.call = null; renderDetail(); });
    return;
  }
  if (el('[data-cinfo]')) { explainContext(); return; }
  if (el('#cinfo [data-cinfox]') || e.target === $('cinfo')) { $('cinfo').close(); return; }
  if ((m = el('#detail [data-cbview]'))) {
    // Only the slot changes (rule 44): the icons' state and the view; nothing else in the panel moves.
    pref('view', m.dataset.cbview);
    const box = m.closest('[data-cb]');
    for (const b of box.querySelectorAll('[data-cbview]')) b.setAttribute('aria-pressed', String(b === m));
    const ctx = ctxOf(box.dataset.cb);
    if (ctx) {
      const list = callList(ctx), r = box.querySelector('[data-cbscrub]'), i = Number(r.getAttribute('aria-valuenow'));
      $('cbviz').innerHTML = cbDraw(ctx, list, i);
      setScrub(r, list, i);
    }
    return;
  }
  if ((m = el('#detail [data-cbcall]'))) { cbPick(m.closest('[data-cb]').dataset.cb, Number(m.dataset.cbcall)); return; }
  if ((m = el('#detail [data-tcall]'))) { openBreakdown(state.turn.id, state.turn.turn, Number(m.dataset.tcall)); return; }
  if ((m = el('#detail [data-cbitems]'))) {
    // In place: the row's list shows or hides, nothing else is drawn again.
    const key = m.dataset.cbitems, open = !state.cbOpen.has(key);
    if (open) state.cbOpen.add(key); else state.cbOpen.delete(key);
    m.setAttribute('aria-expanded', String(open));
    m.setAttribute('aria-label', m.getAttribute('aria-label').replace(open ? ': show' : ': hide', open ? ': hide' : ': show'));
    m.nextElementSibling.hidden = !open;
    return;
  }
  if ((m = el('[data-cstart]'))) { openBreakdown(m.dataset.cstart, 0, 0); return; }
  if ((m = el('.zlist [data-tctx]'))) {
    const row = m.closest('.turn[data-turn]');
    openBreakdown(row.dataset.s, Number(row.dataset.turn), null);
  }
});
// The glance strip's columns act as buttons: Enter and Space open them too. Arrow keys move along
// the columns, and between the panel's tabs (one tab stop each, roving).
document.addEventListener('keydown', (e) => {
  const t = e.target;
  if ((e.key === 'Enter' || e.key === ' ') && t.matches?.('.cstrip[data-sid] rect.slice')) {
    e.preventDefault();
    t.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return;
  }
  const step = { ArrowLeft: -1, ArrowRight: 1, Home: 'first', End: 'last' }[e.key];
  if (!step || (typeof step === 'string' && !t.matches?.('.cstrip[data-sid] rect.slice'))) return;
  const group = t.matches?.('.cstrip[data-sid] rect.slice') ? [...t.closest('svg').querySelectorAll('rect.slice')]
    : t.matches?.('#detail [role="tab"]') ? [...t.closest('[role="tablist"]').querySelectorAll('[role="tab"]')] : null;
  if (!group) return;
  e.preventDefault();
  const next = step === 'first' ? group[0] : step === 'last' ? group.at(-1) : group[(group.indexOf(t) + step + group.length) % group.length];
  for (const g of group) g.tabIndex = g === next ? 0 : -1;
  if (next.matches('[role="tab"]')) { next.click(); requestAnimationFrame(() => document.querySelector(`#detail [data-ptab="${next.dataset.ptab}"]`)?.focus()); return; }
  next.focus();
  next.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); // the readout under the strip follows
});
// Esc with the dialog open only closes the dialog, never zooms out under it.
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('cinfo').open) e.stopImmediatePropagation(); }, true);

// Edge fades (D152, .fades in components.css): on at an edge while there's more past it, so a scroller reads as
// scrollable, and off at the end it's scrolled to. Checked on scroll, when the scroller or any part directly in it
// changes size (a bubble's See more, a chart redrawn: no DOM change says so), and when its content changes.
function fadeEdges(el) {
  const more = el.scrollHeight > el.clientHeight + 1;
  el.classList.toggle('fade-top', more && el.scrollTop > 1);
  el.classList.toggle('fade-bottom', more && el.scrollTop + el.clientHeight < el.scrollHeight - 1);
}
// Returns a function that stops watching (a search's results list is replaced on every render).
function watchFades(el) {
  if (!el) return () => {};
  const check = () => fadeEdges(el);
  const sizes = new ResizeObserver(check);
  const observeParts = () => { sizes.disconnect(); sizes.observe(el); for (const c of el.children) sizes.observe(c); };
  const changes = new MutationObserver(() => { observeParts(); check(); });
  el.addEventListener('scroll', check, { passive: true });
  changes.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'hidden'] });
  observeParts();
  check();
  return () => { sizes.disconnect(); changes.disconnect(); el.removeEventListener('scroll', check); };
}
watchFades($('detail'));
watchFades($('raillist'));
