// Builds the data contract (index and session detail) from a config dir. Knows nothing of the
// transcript format: it links sessions using what parse.mjs returns, numbers turns across a
// conversation, and shapes the output. Read-only.

import fs from 'node:fs';
import path from 'node:path';
import { readTranscript, analyzeSession } from './parse.mjs';

export const VERSION = 1;
const INDEX_TEXT_CAP = 200;
const DETAIL_TEXT_CAP = 4000;
const TURN_REPLY_CAP = 4000; // per turn; covers ~94% of replies whole
const TAIL_CAP = 160;
const SEARCH_LIMIT = 200;
const SNIPPET = 160;
const PLACES = 10; // the most places a search result lists (D84)
const TEXT_CAP = 500_000; // the most /api/text sends of one prompt or reply (D79)

const oneLine = (s) => s.replace(/\s+/g, ' ').trim();
const REDO_MIN_PREFIX = 12;
const REDO_MIN_JACCARD = 0.6;
const indexText = (s) => (s == null ? null : oneLine(s).slice(0, INDEX_TEXT_CAP));

export function createExtractor({ configDir, now = () => new Date(), textCap = TEXT_CAP }) {
  configDir = path.resolve(configDir);
  const cache = new Map(); // file -> { mtimeMs, size, transcript }
  const stats = { reads: 0, models: 0 };
  let built = null; // the last model, reused while no file is read again, added or removed

  // Read every session file once, reusing the cached read when mtime and size are unchanged.
  // changed: a file was read again, added or removed since the last load.
  function load() {
    const readsBefore = stats.reads;
    let removed = false;
    const projectsDir = path.join(configDir, 'projects');
    const files = new Map(); // session id -> { id, projectKey, file, transcript }
    for (const dir of readdir(projectsDir).filter((d) => d.isDirectory())) {
      for (const f of readdir(path.join(projectsDir, dir.name))) {
        if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;
        const id = f.name.slice(0, -'.jsonl'.length);
        if (files.has(id)) continue;
        const file = path.join(projectsDir, dir.name, f.name);
        let transcript;
        try {
          transcript = read(file);
        } catch {
          continue; // deleted or unreadable since the listing: skip it, don't fail the request
        }
        files.set(id, { id, projectKey: dir.name, file, transcript });
      }
    }
    const seen = new Set([...files.values()].map((s) => s.file));
    for (const file of cache.keys()) {
      if (!seen.has(file)) { cache.delete(file); removed = true; }
    }
    return { files, changed: removed || stats.reads !== readsBefore };
  }

  function read(file) {
    const st = fs.statSync(file);
    const hit = cache.get(file);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.transcript;
    stats.reads++;
    const transcript = readTranscript(fs.readFileSync(file, 'utf8'));
    cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, transcript });
    return transcript;
  }

  function model() {
    const { files, changed } = load();
    if (built && !changed) return built;
    stats.models++;
    built = build(files);
    return built;
  }

  function build(files) {
    const memo = new Map();

    // Continuations: target id -> source id, when the target is on disk.
    const sourceOf = new Map();
    for (const s of files.values()) {
      const target = s.transcript.continuedIn;
      if (target && files.has(target) && !sourceOf.has(target)) sourceOf.set(target, s.id);
    }

    function info(id) {
      if (memo.has(id)) return memo.get(id);
      const s = files.get(id);
      const src = sourceOf.get(id);
      const continuedFrom = src ? { sessionId: src, uuids: files.get(src).transcript.uuids } : null;
      const a = analyzeSession(s.transcript, { continuedFrom });
      const me = { id, projectKey: s.projectKey, file: s.file, transcript: s.transcript, a, parent: null, shift: 0 };
      memo.set(id, me);

      if (a.lastCopied) {
        // Split after the parent's turn holding the last copied line (trap 1).
        const pid = a.lastCopied.sessionId;
        const p = files.has(pid) ? info(pid) : null;
        let afterTurn = null;
        if (p) {
          const local = p.a.turnAt(a.lastCopied.uuid);
          afterTurn = local === null ? a.inheritedCount : local + p.shift;
        }
        me.parent = { id: pid, kind: src === pid ? 'continuation' : 'fork', missing: !p, afterTurn, info: p };
      } else if (src) {
        // A continuation that copied nothing picks up where its source ends.
        const p = info(src);
        me.parent = { id: src, kind: 'continuation', missing: false, afterTurn: p.a.pathPrompts.length + p.shift, info: p };
      }
      // Copies can cover more turns than the parent kept (a fork of rewound turns) or fewer (a
      // continuation copied after a compaction). Own turns follow whichever is further along.
      if (me.parent) me.shift = Math.max(0, (me.parent.afterTurn ?? 0) - a.inheritedCount);
      return me;
    }

    // The session that first owned a copied line: follow copies back while the parent is on disk.
    function owner(from, seen = new Set()) {
      if (!files.has(from.sessionId) || seen.has(from.sessionId)) return from.sessionId;
      seen.add(from.sessionId);
      const next = info(from.sessionId).a.copiedFromOf(from.uuid);
      return next ? owner(next, seen) : from.sessionId;
    }

    const sessions = [...files.keys()].map(info);
    return { sessions, owner };
  }

  const promptOfTurn = (s, n) => s.a.pathPrompts[n - 1 - s.shift]?.text ?? null;

  function indexEntry(s) {
    const { a, transcript } = s;
    const first = a.turns[0];
    const last = a.turns.at(-1);
    const isFork = s.parent?.kind === 'fork';
    let custom = transcript.titles.custom;
    if (custom !== null && isFork && (/ \(fork\)$/.test(custom) || (first && oneLine(custom) === oneLine(first.text)))) custom = null;

    let parent = null;
    if (s.parent) {
      const p = s.parent.info;
      const { afterTurn } = s.parent;
      parent = {
        id: s.parent.id,
        kind: s.parent.kind,
        missing: s.parent.missing,
        afterTurn,
        promptAtSplit: p && afterTurn ? indexText(promptOfTurn(p, afterTurn)) : null,
        redo: s.parent.kind === 'fork' && p && afterTurn !== null && first
          ? redoKind(promptOfTurn(p, afterTurn + 1), first.text)
          : null,
      };
    }

    const sum = (k) => a.turns.reduce((n, t) => n + t[k], 0);
    const endsOnQuestion = last !== undefined && a.lastText !== null && a.lastText.endsWith('?');
    return {
      id: s.id,
      projectKey: s.projectKey,
      name: { custom, ai: transcript.titles.ai, firstPrompt: indexText(first?.text) },
      parent,
      start: a.start,
      end: a.end,
      turnCount: a.turns.length,
      branches: a.branches,
      cwds: a.cwds,
      totals: {
        commits: sum('commits'),
        pushes: sum('pushes'),
        files: new Set(a.turns.flatMap((t) => t.files)).size,
        outputTokens: sum('outputTokens'),
        rewinds: a.rewinds.length,
        compactions: a.compactions.length,
      },
      last: {
        prompt: indexText(last?.text),
        endsOnQuestion,
        assistantTail: endsOnQuestion ? a.lastText.slice(-TAIL_CAP) : null,
        reply: last !== undefined ? indexText(a.lastText) : null,
      },
    };
  }

  function index() {
    const sessions = [...model().sessions];
    sessions.sort((x, y) => cmpNullsLast(x.a.start, y.a.start) || cmp(x.id, y.id));
    const projects = new Map();
    for (const s of sessions) {
      const p = projects.get(s.projectKey) ?? { key: s.projectKey, cwd: null, lastActive: null };
      p.cwd ??= s.transcript.firstCwd;
      if (s.a.end && (p.lastActive === null || s.a.end > p.lastActive)) p.lastActive = s.a.end;
      projects.set(s.projectKey, p);
    }
    return {
      version: VERSION,
      generatedAt: now().toISOString(),
      configDir,
      warnings: sessions.flatMap((s) => s.transcript.warnings.map((w) => ({ sessionId: s.id, ...w }))),
      projects: [...projects.values()].sort((x, y) => cmpNullsLast(y.lastActive, x.lastActive) || cmp(x.key, y.key)),
      sessions: sessions.map(indexEntry),
    };
  }

  function session(id) {
    const { sessions, owner } = model();
    const s = sessions.find((x) => x.id === id);
    if (!s) return null;
    const detailText = (text) => ({ prompt: text.slice(0, DETAIL_TEXT_CAP), truncated: text.length > DETAIL_TEXT_CAP });
    return {
      id: s.id,
      inherited: s.a.pathPrompts.filter((p) => p.from !== null).map((p, i) => ({
        sessionId: owner(p.from),
        turn: i + 1 + s.shift,
        ts: p.ts,
        prompt: p.text.slice(0, DETAIL_TEXT_CAP),
      })),
      turns: s.a.turns.map((t) => ({
        turn: t.local + s.shift,
        ts: t.ts,
        ...detailText(t.text),
        outputTokens: t.outputTokens,
        commits: t.commits,
        pushes: t.pushes,
        files: t.files,
        created: t.created,
        branchChange: t.branchChange,
        reply: t.reply === null ? null : t.reply.slice(0, TURN_REPLY_CAP),
        replyTruncated: t.reply !== null && t.reply.length > TURN_REPLY_CAP,
        // What Claude wrote before its last message (D85): search finds it, so the view can show it.
        earlier: t.said.slice(0, -1).map((x) => ({ text: x.slice(0, TURN_REPLY_CAP), truncated: x.length > TURN_REPLY_CAP })),
        context: t.context,
        contextByCall: t.contextByCall,
        toolCalls: t.toolCalls,
        tools: t.tools,
        failed: t.failed,
        stopped: t.stopped,
        read: t.read,
      })),
      rewinds: s.a.rewinds.map((r) => ({
        afterTurn: r.local + s.shift,
        discarded: r.discarded.map((d) => ({ ts: d.ts, prompt: d.text.slice(0, DETAIL_TEXT_CAP) })),
        commits: r.commits,
        files: r.files,
      })),
      compactions: s.a.compactions.map((c) => ({
        afterTurn: c.local + s.shift,
        ts: c.ts,
        trigger: c.trigger,
        preTokens: c.preTokens,
        postTokens: c.postTokens,
      })),
      lastReply: s.a.turns.length && s.a.lastText !== null ? s.a.lastText.slice(0, DETAIL_TEXT_CAP) : null,
      start: contextOf(s).start,
    };
  }

  // What each of a session's own calls held (D143): exact totals, parts estimated from text length.
  function context(id) {
    const s = model().sessions.find((x) => x.id === id);
    return s ? { sessionId: s.id, ...contextOf(s) } : null;
  }

  // Full-text search (D77): every own turn's prompt, Claude's text and edited files, and every rewound
  // prompt, numbered by the slot it held (D39). A turn matches when every term is in it; newest first,
  // turns found only by a file after the rest.
  // The lowercased text of each session is kept beside the model and rebuilt with it.
  let docsFor = null;
  let docs = [];
  function searchDocs() {
    const m = model();
    if (docsFor === m) return docs;
    docs = [];
    for (const s of m.sessions) {
      for (const t of s.a.turns) {
        const fields = { prompt: t.text, reply: t.said.join('\n'), files: t.files };
        docs.push({ sessionId: s.id, turn: t.local + s.shift, ts: t.ts, rewound: false, fields, said: t.said, hay: hayOf(fields) });
      }
      for (const r of s.a.rewinds) {
        r.discarded.forEach((d, i) => {
          const fields = { prompt: d.text, reply: '', files: [] };
          docs.push({ sessionId: s.id, turn: r.local + s.shift + 1 + i, ts: d.ts, rewound: true, fields, said: [], hay: hayOf(fields) });
        });
      }
    }
    docsFor = m;
    return docs;
  }

  function search(q, limit = SEARCH_LIMIT) {
    const terms = searchTerms(q);
    if (!terms.length) return { q, total: 0, results: [] };
    const res = terms.map(termRegex);
    const has = (text) => res.some((re) => text.search(re) >= 0);
    // Turns found only by a file path come last (D78): a common word floods with folder names.
    const found = searchDocs().filter((d) => res.every((re) => d.hay.search(re) >= 0))
      .map((d) => ({ d, fileOnly: !has(d.fields.prompt) && !has(d.fields.reply) }));
    found.sort((x, y) => x.fileOnly - y.fileOnly || cmpNullsLast(y.d.ts, x.d.ts) || cmp(x.d.sessionId, y.d.sessionId) || x.d.turn - y.d.turn);
    return {
      q,
      total: found.length,
      results: found.slice(0, limit).map(({ d }) => {
        const file = d.fields.files.find(has) ?? null;
        const where = [has(d.fields.prompt) && 'prompt', has(d.fields.reply) && 'reply', file && 'file'].filter(Boolean);
        const text = where[0] === 'prompt' ? d.fields.prompt : where[0] === 'reply' ? d.fields.reply : file ?? d.fields.prompt;
        const at = Math.min(...res.map((re) => text.search(re)).filter((i) => i >= 0));
        return { sessionId: d.sessionId, turn: d.turn, ts: d.ts, rewound: d.rewound, where, snippet: snippet(text, res), file, at, length: text.length, ...placesOf(d, res) };
      }),
    };
  }

  // A turn's prompt and Claude's final message uncapped (D79), each with its length and its line in the
  // transcript; over textCap characters, no text. A rewound prompt is picked by its time. null: unknown.
  function text(id, turn, { rewound = null } = {}) {
    const s = model().sessions.find((x) => x.id === id);
    if (!s) return null;
    const part = (t, line) => ({ text: t.length > textCap ? null : t, length: t.length, line });
    const out = (prompt, reply) => ({ sessionId: s.id, turn, file: s.file, prompt, reply });
    if (rewound !== null) {
      for (const r of s.a.rewinds) {
        const i = r.discarded.findIndex((d, k) => d.ts === rewound && r.local + s.shift + 1 + k === turn);
        if (i >= 0) return out(part(r.discarded[i].text, r.discarded[i].line), null);
      }
      return null;
    }
    const t = s.a.turns.find((x) => x.local + s.shift === turn);
    return t ? out(part(t.text, t.line), t.reply === null ? null : part(t.reply, t.replyLine)) : null;
  }

  return { index, session, search, text, context, stats };
}

// Integers in proportion to the weights that add up to total exactly: each gets its share rounded down,
// and what's left goes one each to the largest remainders, the earlier first on a tie (rule 27).
export function apportion(weights, total) {
  const sum = weights.reduce((n, w) => n + w, 0);
  if (sum <= 0 || total <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (w * total) / sum);
  const out = raw.map(Math.floor);
  const order = raw.map((r, i) => [r - out[i], i]).sort((x, y) => y[0] - x[0] || x[1] - y[1]);
  for (let k = 0, left = total - out.reduce((n, v) => n + v, 0); left > 0; k++, left--) out[order[k][1]]++;
  return out;
}

// { kind: characters } to { kind: tokens } adding up to total; kinds that round to nothing are left out.
// Nothing measured but tokens to place: Other.
function scaleKinds(chars, total) {
  const keys = Object.keys(chars).filter((k) => chars[k] > 0);
  if (!keys.length) return total > 0 ? { other: total } : {};
  const tokens = apportion(keys.map((k) => chars[k]), total);
  return Object.fromEntries(keys.map((k, i) => [k, tokens[i]]).filter(([, n]) => n > 0));
}

const CHARS_PER_TOKEN = 4; // only when nothing exact is there to scale against (itemised: false)
const SETUP_PARTS = new Set(['instructions', 'skill_listing', 'agent_listing_delta', 'mcp_instructions_delta', 'hook_success']);
const byTokens = (x, y) => y.tokens - x.tokens;

// The setup parts of a session's first call, in characters (D143): system prompt, built-in tools, one part
// per MCP server (its tools, its instructions), instruction files, the skill and agent listings, hook
// output, an unknown attachment type as its own part, and Other.
function setupParts(raw, isCopied) {
  const parts = [];
  const part = (kind, label) => {
    let p = parts.find((x) => x.kind === kind && x.label === label);
    if (!p) parts.push(p = { kind, label, count: null, chars: 0, items: null });
    return p;
  };
  const item = (p, label, chars) => {
    p.items ??= [];
    const it = p.items.find((x) => x.label === label);
    if (it) it.chars += chars; else p.items.push({ label, chars });
    p.chars += chars;
  };
  part('system', 'System prompt').chars = raw.shape.system;
  const servers = new Map(); // server -> its tools' characters and count
  for (const t of raw.shape.tools) {
    const m = /^mcp__([^_]+(?:_[^_]+)*?)__/.exec(t.name);
    if (!m) { item(part('tools', 'Built-in tools'), t.name, t.chars); continue; }
    const sv = servers.get(m[1]) ?? { chars: 0, n: 0 };
    servers.set(m[1], { chars: sv.chars + t.chars, n: sv.n + 1 });
  }
  for (const [name, sv] of servers) item(part('mcp', name), `${sv.n} tool${sv.n === 1 ? '' : 's'}`, sv.chars);
  let loose = 0; // known types outside the parts: counted in Other when no blob says better
  for (const a of raw.attachments.filter((x) => !isCopied(x.uuid))) {
    if (a.type === 'instructions') for (const f of a.items) item(part('instructions', 'CLAUDE.md files'), f.label, f.chars);
    else if (a.type === 'mcp_instructions_delta') for (const b of a.items) item(part('mcp', b.label), 'Instructions', b.chars);
    else if (a.type === 'hook_success') item(part('hooks', 'Hook output'), a.label, a.chars);
    else if (a.type === 'skill_listing' || a.type === 'agent_listing_delta') {
      const p = a.type === 'skill_listing' ? part('skills', 'Skills listing') : part('agents', 'Agent types');
      p.chars += a.chars;
      if (a.count !== null) p.count = (p.count ?? 0) + a.count;
    } else if (!a.known) part(`attachment:${a.type}`, a.type).chars += a.chars;
    else if (!SETUP_PARTS.has(a.type)) loose += a.chars;
  }
  part('other', 'Other').chars = raw.other ?? loose;
  return parts.filter((p) => p.chars > 0).map((p) => ({ ...p, items: p.items && p.items.filter((i) => i.chars > 0) }));
}

// start and calls for one session (D143). The first call's exact total is split over the setup parts, the
// copied conversation and what the call added (your first prompt); every later call's growth over what
// came in since the call before. After a compaction or a drop the count starts again: the call's whole
// conversation, which is its total less the setup so far.
function contextOf(s) {
  const { calls: raw, copied } = s.a.context;
  if (!raw.length) return { start: null, calls: [] };
  const first = raw[0];
  const kinds = Object.keys(first.chars).filter((k) => first.chars[k] > 0);
  let setup;
  let copiedTokens;
  let firstAdded;
  if (s.transcript.start) {
    const parts = setupParts(s.transcript.start, s.a.isCopied);
    const leaves = parts.flatMap((p) => (p.items ? p.items : [p]));
    const tokens = apportion([...leaves.map((l) => l.chars), copied, ...kinds.map((k) => first.chars[k])], first.total);
    leaves.forEach((l, i) => { l.tokens = tokens[i]; });
    copiedTokens = tokens[leaves.length];
    firstAdded = Object.fromEntries(kinds.map((k, i) => [k, tokens[leaves.length + 1 + i]]).filter(([, n]) => n > 0));
    const shown = parts.map((p) => ({
      kind: p.kind,
      label: p.label,
      ...(p.count !== null ? { count: p.count } : {}),
      tokens: p.items ? p.items.reduce((n, i) => n + i.tokens, 0) : p.tokens,
      ...(p.items ? { items: p.items.map((i) => ({ label: i.label, tokens: i.tokens })).sort(byTokens) } : {}),
    })).sort(byTokens);
    setup = { total: shown.reduce((n, p) => n + p.tokens, 0), itemised: true, parts: shown };
  } else {
    const conversation = Math.min(first.total, Math.round((copied + kinds.reduce((n, k) => n + first.chars[k], 0)) / CHARS_PER_TOKEN));
    const tokens = apportion([copied, ...kinds.map((k) => first.chars[k])], conversation);
    copiedTokens = tokens[0];
    firstAdded = Object.fromEntries(kinds.map((k, i) => [k, tokens[1 + i]]).filter(([, n]) => n > 0));
    const total = first.total - conversation;
    setup = { total, itemised: false, parts: [{ kind: 'setup', label: 'Setup', tokens: total }] };
  }
  const start = { total: setup.total + copiedTokens, setup, copied: copiedTokens };

  let setupNow = setup.total;
  const perTurn = new Map();
  const calls = raw.map((c, i) => {
    const added = i === 0 ? firstAdded
      : c.after ? scaleKinds(c.conv, Math.max(0, c.total - setupNow))
        : scaleKinds(c.chars, c.total - raw[i - 1].total);
    setupNow += added.setup ?? 0;
    const turn = s.a.turns[c.turn].local + s.shift;
    perTurn.set(turn, (perTurn.get(turn) ?? 0) + 1);
    return { turn, call: perTurn.get(turn), total: c.total, ...(c.after ? { after: c.after } : {}), added };
  });
  return { start, calls };
}

// Is `redo` (a fork's first prompt) a retry of `original` (the parent's turn after the split)?
// Inferred, so the view labels it "likely" (D6). Rule: D18.
export function redoKind(original, redo) {
  if (original == null || redo == null) return null;
  const a = oneLine(original).toLowerCase();
  const b = oneLine(redo).toLowerCase();
  if (a === b) return 'same';
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (shorter.length >= REDO_MIN_PREFIX && longer.startsWith(`${shorter} `)) return 'edited';
  const wa = new Set(words(a));
  const wb = new Set(words(b));
  const shared = [...wa].filter((w) => wb.has(w)).length;
  const jaccard = shared / (wa.size + wb.size - shared);
  const paths = (ws) => [...ws].filter(isPath).sort().join('\n');
  return jaccard >= REDO_MIN_JACCARD && paths(wa) === paths(wb) ? 'edited' : null;
}

const hayOf = (f) => [f.prompt, f.reply, ...f.files].join('\n').toLowerCase();

// The query's terms, lowercased: "quoted phrases" whole and still in their quotes, other words one by
// one. Under 2 characters in all (quotes don't count), nothing.
export function searchTerms(q) {
  const terms = [];
  const rest = String(q ?? '').replace(/"([^"]*)"/g, (_, p) => { if (oneLine(p)) terms.push(`"${oneLine(p).toLowerCase()}"`); return ' '; });
  for (const w of rest.replace(/"/g, ' ').split(/\s+/)) if (w) terms.push(w.toLowerCase());
  return terms.join('').replace(/"/g, '').length < 2 ? [] : terms;
}

// A term as a pattern in any case (D92): a "quoted" term matches whole words, each of its spaces any run
// of whitespace; a bare word matches anywhere, inside longer words too. termRegex in web/model.js.
function termRegex(t) {
  const lit = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!t.startsWith('"')) return new RegExp(lit(t), 'giu');
  const p = t.slice(1, -1);
  const before = /^[\p{L}\p{N}_]/u.test(p) ? '(?<![\\p{L}\\p{N}_])' : '';
  const after = /[\p{L}\p{N}_]$/u.test(p) ? '(?![\\p{L}\\p{N}_])' : '';
  return new RegExp(`${before}${p.split(' ').map(lit).join('\\s+')}${after}`, 'giu');
}

// Every match in a turn (D84), counted as the view marks them: a run of characters any term covers.
// Places are the snippets that show them, in reading order (prompt, each of Claude's messages, files):
// a place starts up to 60 characters before its first match and takes every match that ends inside it,
// so the matches a place counts are exactly the ones its snippet shows.
// shown: the turn view draws that text (the prompt and every message of Claude's, D85; files only as
// chips, not a text to mark). At most PLACES; count still counts every match.
function placesOf(d, res) {
  const texts = [
    ['prompt', d.fields.prompt, true],
    ...d.said.map((x) => ['reply', x, true]),
    ...d.fields.files.map((f) => ['file', f, false]),
  ];
  let count = 0;
  const places = [];
  for (const [where, text, shown] of texts) {
    const spans = matchSpans(text, res);
    count += spans.length;
    let from = 0; // places don't overlap: each starts where the last one stopped
    for (let k = 0; k < spans.length && places.length < PLACES;) {
      const start = Math.max(from, spans[k][0] - 60);
      let end = Math.max(start + SNIPPET, spans[k][1]); // a match longer than a snippet stays whole
      let matches = 0;
      while (k < spans.length && spans[k][1] <= end) { k++; matches++; }
      if (k < spans.length && spans[k][0] < end) end = spans[k][0]; // never half a match
      from = end;
      const body = oneLine(text.slice(start, end));
      places.push({ where, snippet: `${start > 0 ? '…' : ''}${body}${end < text.length ? '…' : ''}`, matches, shown });
    }
  }
  return { count, places };
}

// [start, end) of each run of characters a term's pattern covers: splitMatches in web/model.js.
function matchSpans(text, res) {
  const hit = new Uint8Array(text.length);
  for (const re of res) {
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) { hit.fill(1, m.index, m.index + m[0].length); re.lastIndex = m.index + 1; }
  }
  const spans = [];
  for (let i = 0; i < text.length; i++) {
    if (!hit[i]) continue;
    const j = hit.indexOf(0, i);
    spans.push([i, j < 0 ? text.length : j]);
    i = j < 0 ? text.length : j;
  }
  return spans;
}

// About SNIPPET characters of `text` on one line, around the first term found, cut with … where cut.
function snippet(text, res) {
  const line = oneLine(text);
  if (line.length <= SNIPPET) return line;
  const at = Math.min(...res.map((re) => line.search(re)).filter((i) => i >= 0), line.length);
  const start = Math.max(0, Math.min(at - 60, line.length - SNIPPET));
  const end = Math.min(line.length, start + SNIPPET);
  return `${start > 0 ? '…' : ''}${line.slice(start, end).trim()}${end < line.length ? '…' : ''}`;
}

const words = (s) => s.split(' ').map((w) => w.replace(/^[("'`]+|[)"'`.,;:!?]+$/g, '')).filter(Boolean);
const isPath = (w) => w.includes('/') || w.includes('\\') || /\.[a-z0-9]{1,6}$/.test(w);

function readdir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
const cmpNullsLast = (x, y) => (x === y ? 0 : x === null ? 1 : y === null ? -1 : cmp(x, y));
