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

const oneLine = (s) => s.replace(/\s+/g, ' ').trim();
const REDO_MIN_PREFIX = 12;
const REDO_MIN_JACCARD = 0.6;
const indexText = (s) => (s == null ? null : oneLine(s).slice(0, INDEX_TEXT_CAP));

export function createExtractor({ configDir, now = () => new Date() }) {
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
      const me = { id, projectKey: s.projectKey, transcript: s.transcript, a, parent: null, shift: 0 };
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
        context: t.context,
        contextByCall: t.contextByCall,
        toolCalls: t.toolCalls,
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
    };
  }

  return { index, session, stats };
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
