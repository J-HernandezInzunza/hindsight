// The only module that knows Claude Code's transcript format. The format is internal and
// undocumented; everything here was learned from real transcripts and may change.
//
// readTranscript(text) turns one session file into normalized lines.
// analyzeSession(transcript, { continuedFrom }) derives one session's structure from them: active
// path, turns, events, rewinds, compactions and the fork point. Turn numbers here are local: counted
// over the prompts in this file.
//
// Sizes for what's in context (D143) are text lengths in characters, by kind; index.mjs scales them to
// the exact token totals. Nothing here keeps the text itself.

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

// Every record type seen in real transcripts (2026-12). A type outside this list may mean the format
// changed, so it is reported as a warning. Only some are used; the rest are ignored on purpose.
const KNOWN_TYPES = new Set([
  'user', 'assistant', 'system', 'custom-title', 'ai-title',
  'attachment', 'api-request', 'api-request-blob', 'api-request-route', 'api-request-shape',
  'last-prompt', 'atis-latch', 'mode', 'session-owner', 'permission-mode', 'queue-operation',
  'agent-name', 'file-history-snapshot', 'file-history-delta', 'pr-link', 'tools-used', 'frame-link',
  'cost-state', 'artifact-autoreact-ledger', 'artifact-comment-monitor', 'isolation-latch',
  'relocated', 'worktree-state', 'continued-in', 'fork-context-ref', 'started', 'agent-setting',
  'launched',
]);

// Attachment types seen in real transcripts (2026-12). One outside this list is its own setup part,
// `attachment:<type>`, not a warning: new types appear often.
const KNOWN_ATTACHMENTS = new Set([
  'hook_success', 'hook_non_blocking_error', 'hook_additional_context', 'instructions', 'nested_memory',
  'skill_listing', 'skill_mention', 'invoked_skills', 'agent_listing_delta', 'mcp_instructions_delta',
  'deferred_tools_delta', 'deferred_tools_record', 'environment', 'model', 'session_context', 'date',
  'date_change', 'prompt_snapshot', 'credential_org', 'auto_mode', 'auto_mode_rules', 'auto_mode_exit',
  'plan_mode', 'plan_mode_exit', 'total_tokens_reminder', 'silent_turn_reminder', 'task_reminder',
  'critical_system_reminder', 'command_permissions', 'edited_text_file', 'file', 'directory',
  'already_read_file', 'read_truncation_notice', 'compact_file_reference', 'opened_file_in_ide',
  'at_mention_reference', 'diagnostics', 'queued_command', 'session_cron_carry', 'thinking_drop',
  'remote_session_change', 'output_style', 'output_style_instructions', 'fork_briefing',
  'unknown_command_fallback', 'todo',
]);
// Attachments that add setup when they arrive after the first call (D143's `setup` kind).
const LATE_SETUP = new Set(['instructions', 'nested_memory', 'skill_listing', 'agent_listing_delta', 'mcp_instructions_delta', 'deferred_tools_delta']);

const strs = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
// The text an attachment adds, in characters. Types that carry only flags add 0 here: their rendered text
// is only in the first call's blobs (D143's Other).
function attachmentChars(a) {
  if (a.type === 'instructions') return (Array.isArray(a.files) ? a.files : []).reduce((n, f) => n + (typeof f?.content === 'string' ? f.content.length : 0), 0);
  if (a.type === 'agent_listing_delta' || a.type === 'deferred_tools_delta') return strs(a.addedLines).join('\n').length;
  if (a.type === 'mcp_instructions_delta') return strs(a.addedBlocks).join('\n').length;
  if (typeof a.content === 'string') return a.content.length;
  if (typeof a.text === 'string') return a.text.length;
  return 0;
}

// A tool definition's size as sent: its name, description and input schema. One marked defer_loading
// isn't loaded into context until searched, so it isn't counted.
function shapeFacts(shape) {
  const system = (Array.isArray(shape?.system) ? shape.system : []).reduce((n, b) => n + (typeof b?.text === 'string' ? b.text.length : 0), 0);
  const tools = (Array.isArray(shape?.tools) ? shape.tools : [])
    .filter((t) => t && typeof t.name === 'string' && t.defer_loading !== true)
    .map((t) => ({ name: t.name, chars: JSON.stringify({ name: t.name, description: t.description, input_schema: t.input_schema }).length }));
  return { system, tools, chars: system + tools.reduce((n, t) => n + t.chars, 0) };
}

// What an attachment before the first call says about setup: its kind, size, and the names in it.
function startAttachment(a, uuid) {
  const chars = attachmentChars(a);
  const base = { uuid, type: a.type, chars, texts: [] };
  if (a.type === 'instructions') {
    const files = (Array.isArray(a.files) ? a.files : []).filter((f) => typeof f?.content === 'string');
    return { ...base, texts: files.map((f) => f.content), items: files.map((f) => ({ label: typeof f.path === 'string' ? f.path : '?', chars: f.content.length })) };
  }
  if (a.type === 'skill_listing') return { ...base, texts: [a.content], count: typeof a.skillCount === 'number' ? a.skillCount : null };
  if (a.type === 'agent_listing_delta') return { ...base, texts: [strs(a.addedLines).join('\n')], count: strs(a.addedTypes).length };
  if (a.type === 'mcp_instructions_delta') {
    const names = strs(a.addedNames);
    const blocks = strs(a.addedBlocks);
    return { ...base, texts: blocks, items: blocks.map((b, i) => ({ label: names[i] ?? '?', chars: b.length })) };
  }
  if (a.type === 'hook_success') {
    const event = typeof a.hookEvent === 'string' ? a.hookEvent : 'Hook';
    const name = typeof a.hookName === 'string' ? a.hookName.replace(new RegExp(`^${event}:`), '') : '?';
    return { ...base, texts: [a.content], label: `${event} · ${name}` };
  }
  return { ...base, texts: [typeof a.content === 'string' ? a.content : a.text] };
}

export function readTranscript(text) {
  const lines = [];
  const titles = { custom: null, ai: null };
  let firstCwd = null;
  let continuedIn = null;
  const malformed = [];
  const unknown = [];
  // What the first call held (D143): the request shapes, each call's request, the blobs, and every own
  // attachment and user line before the first own call whose request is in this file.
  const shapes = new Map(); // shapeHash -> shapeFacts
  const requests = new Map(); // request id -> { shapeHash, tail }
  const blobs = new Map(); // hash -> the message's texts (dropped after the read)
  const before = []; // own attachments and user lines before the first call, in order
  let firstRequest = null;

  text.split('\n').forEach((source, i) => {
    if (!source.trim()) return;
    let o;
    try { o = JSON.parse(source); } catch { o = null; }
    if (!o || typeof o !== 'object' || Array.isArray(o)) {
      malformed.push(i + 1);
      return;
    }
    if (!KNOWN_TYPES.has(o.type)) {
      const name = typeof o.type === 'string' ? o.type : '(none)';
      if (!unknown.includes(name)) unknown.push(name);
    }

    if (o.type === 'api-request-shape' && typeof o.shapeHash === 'string') shapes.set(o.shapeHash, shapeFacts(o.shape));
    if (o.type === 'api-request' && typeof o.id === 'string') requests.set(o.id, { shapeHash: o.shapeHash, tail: strs(o.tail) });
    if (o.type === 'api-request-blob' && typeof o.hash === 'string' && firstRequest === null) blobs.set(o.hash, messageTexts(o.message));
    const own = o.isSidechain !== true && !o.forkedFrom;
    if (firstRequest === null && own) {
      if (o.type === 'assistant' && requests.has(o.requestRef)) firstRequest = o.requestRef;
      else if (o.type === 'attachment' && o.attachment && typeof o.uuid === 'string') before.push(startAttachment(o.attachment, o.uuid));
      else if (o.type === 'user' && typeof o.uuid === 'string') before.push({ uuid: o.uuid, type: null, chars: 0, texts: messageTexts(o.message) });
    }

    if (typeof o.cwd === 'string' && firstCwd === null) firstCwd = o.cwd;
    if (o.type === 'custom-title' && typeof o.customTitle === 'string') titles.custom = o.customTitle;
    if (o.type === 'ai-title' && typeof o.aiTitle === 'string') titles.ai = o.aiTitle;
    // The conversation moved to another session file (a continuation).
    if (o.type === 'continued-in' && typeof o.continuedInSessionId === 'string') continuedIn = o.continuedInSessionId;
    if (typeof o.uuid !== 'string') return;

    lines.push({
      line: i + 1, // in the file, 1-based: where the full text is, for a view that can't show it all
      uuid: o.uuid,
      // A compaction boundary has parentUuid null; the chain continues through logicalParentUuid.
      parent: typeof o.parentUuid === 'string' ? o.parentUuid
        : typeof o.logicalParentUuid === 'string' ? o.logicalParentUuid : null,
      ts: typeof o.timestamp === 'string' ? o.timestamp : null,
      branch: typeof o.gitBranch === 'string' ? o.gitBranch : null,
      cwd: typeof o.cwd === 'string' ? o.cwd : null,
      sidechain: o.isSidechain === true, // subagent traffic: counts for session times only
      copiedFrom: o.forkedFrom && typeof o.forkedFrom.sessionId === 'string'
        ? { sessionId: o.forkedFrom.sessionId, uuid: o.forkedFrom.messageUuid }
        : null,
      isConversation: o.type === 'user' || o.type === 'assistant',
      prompt: promptText(o),
      assistant: o.type === 'assistant' ? assistantFacts(o) : null,
      // Write's result records whether it created the file or wrote over one (create / update).
      created: o.type === 'user' && o.toolUseResult?.type === 'create' && typeof o.toolUseResult.filePath === 'string' ? o.toolUseResult.filePath : null,
      compaction: o.type === 'system' && o.subtype === 'compact_boundary' ? compactionFacts(o) : null,
      errors: o.type === 'user' ? errorResults(o) : [],
      stops: o.type === 'user' ? interruptions(o) : 0,
      size: sizeOf(o), // characters this line adds to the conversation, by kind; tool results by call id
      isAttachment: o.type === 'attachment',
      // The setup this call sent (system prompt and tools), in characters, when its request is recorded.
      shapeChars: o.type === 'assistant' && requests.has(o.requestRef) ? shapes.get(requests.get(o.requestRef).shapeHash)?.chars ?? null : null,
    });
  });

  // The first call's setup, measured (D143). Its first message's blobs hold what Claude Code rendered from
  // the attachments; text no record accounts for is Other.
  let start = null;
  const req = firstRequest && requests.get(firstRequest);
  if (req && shapes.has(req.shapeHash)) {
    const sent = req.tail.filter((h) => blobs.has(h)).flatMap((h) => blobs.get(h));
    const joined = sent.join('\n');
    const found = (t) => typeof t === 'string' && t.length > 0 && joined.includes(t);
    const sentChars = sent.length ? sent.reduce((n, t) => n + t.length, 0) : null;
    const accounted = before.reduce((n, b) => n + b.texts.filter(found).reduce((m, t) => m + t.length, 0), 0);
    start = {
      shape: shapes.get(req.shapeHash),
      attachments: before.filter((b) => b.type !== null).map(({ texts, ...b }) => ({ ...b, known: KNOWN_ATTACHMENTS.has(b.type) })),
      other: sentChars === null ? null : Math.max(0, sentChars - accounted),
    };
  }

  const warnings = [];
  if (malformed.length) {
    const n = malformed.length;
    warnings.push({ code: 'malformed-line', detail: `${n} line${n === 1 ? '' : 's'}, first at line ${malformed[0]}` });
  }
  for (const name of unknown) warnings.push({ code: 'unknown-record', detail: name });
  const uuids = new Set(lines.map((l) => l.uuid));
  return { lines, uuids, titles, firstCwd, continuedIn, warnings, start };
}

// The text blocks of a message (a string, or text blocks), for matching against attachments.
function messageTexts(m) {
  const c = m?.content;
  if (typeof c === 'string') return [c];
  return Array.isArray(c) ? c.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text) : [];
}

// How much a line adds to what later calls hold, in characters by kind (D143): your prompts, Claude's text
// (thinking and tool calls too), what Claude Code adds (reminders; setup when it's a listing or
// instructions), a compaction's summary. Tool results are kept by call id, named once the call is known.
function sizeOf(o) {
  const size = {};
  const results = [];
  const add = (kind, n) => { if (n > 0) size[kind] = (size[kind] ?? 0) + n; };
  if (o.type === 'attachment' && o.attachment) {
    add(LATE_SETUP.has(o.attachment.type) ? 'setup' : 'reminder', attachmentChars(o.attachment));
  } else if (o.type === 'assistant') {
    for (const b of Array.isArray(o.message?.content) ? o.message.content : []) {
      if (b?.type === 'text' && typeof b.text === 'string') add('text', b.text.length);
      else if (b?.type === 'thinking' && typeof b.thinking === 'string') add('text', b.thinking.length);
      else if (b?.type === 'tool_use') add('text', JSON.stringify({ name: b.name, input: b.input }).length);
    }
  } else if (o.type === 'user') {
    const c = o.message?.content;
    const kindOf = (t) => (o.isCompactSummary ? 'summary' : o.isMeta || t.trimStart().startsWith('<') ? 'reminder' : t.trimStart().startsWith('[Request interrupted') ? 'other' : 'prompt');
    if (typeof c === 'string') add(kindOf(c), c.length);
    for (const b of Array.isArray(c) ? c : []) {
      if (b?.type === 'text' && typeof b.text === 'string') add(kindOf(b.text), b.text.length);
      if (b?.type !== 'tool_result') continue;
      const r = b.content;
      const n = typeof r === 'string' ? r.length : Array.isArray(r) ? r.reduce((m, x) => m + (typeof x?.text === 'string' ? x.text.length : 0), 0) : 0;
      results.push({ id: b.tool_use_id, chars: n });
    }
  }
  return { kinds: size, results };
}

function promptText(o) {
  if (o.type !== 'user' || o.isMeta || o.isCompactSummary) return null;
  const content = o.message && o.message.content;
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content) ? content.find((b) => b && b.type === 'text')?.text : null;
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith('<') || trimmed.startsWith('[Request interrupted')) return null;
  return trimmed;
}

function assistantFacts(o) {
  const m = o.message || {};
  const facts = {
    // One message can span several lines that share its id and repeat its usage.
    messageId: typeof m.id === 'string' ? m.id : null,
    tokens: m.usage?.output_tokens || 0,
    // How full the context was for this call: everything it read in.
    context: m.usage ? (m.usage.input_tokens || 0) + (m.usage.cache_read_input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0) : null,
    text: null, texts: [], edits: [], commits: 0, pushes: 0, toolCalls: 0, // text: the last block; texts: all, for search
    calls: [], reads: [], // calls: { id, name, command } in order, so a failed result can find its call
  };
  for (const b of Array.isArray(m.content) ? m.content : []) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) facts.texts.push(facts.text = b.text.trim());
    if (b.type !== 'tool_use') continue;
    facts.toolCalls++;
    const input = b.input || {};
    const name = typeof b.name === 'string' ? b.name : '?';
    facts.calls.push({ id: b.id, name, command: name === 'Bash' && typeof input.command === 'string' ? input.command : null });
    if (name === 'Read' && typeof input.file_path === 'string') facts.reads.push(input.file_path);
    if (EDIT_TOOLS.has(b.name) && typeof input.file_path === 'string') facts.edits.push(input.file_path);
    if (b.name === 'Bash' && typeof input.command === 'string') {
      if (/\bgit\s+commit\b/.test(input.command)) facts.commits++;
      if (/\bgit\s+push\b/.test(input.command)) facts.pushes++;
    }
  }
  return facts;
}

// Tool results that came back as errors, each with why: `is_error` covers Claude's own failures, calls you
// declined at the prompt, and calls a hook, auto mode or a permission rule blocked; fixed prefixes tell
// them apart (D95).
const DECLINED = ["The user doesn't want to proceed"];
const BLOCKED = ['PreToolUse', 'Permission for this action', 'Permission to use'];
function errorResults(o) {
  const content = o.message && o.message.content;
  if (!Array.isArray(content)) return [];
  const out = [];
  for (const b of content) {
    if (!b || b.type !== 'tool_result' || b.is_error !== true) continue;
    const c = b.content;
    const text = (typeof c === 'string' ? c : Array.isArray(c) ? c.find((x) => x && x.type === 'text')?.text ?? '' : '').trimStart();
    const why = DECLINED.some((p) => text.startsWith(p)) ? 'declined' : BLOCKED.some((p) => text.startsWith(p)) ? 'blocked' : 'error';
    out.push({ id: b.tool_use_id, why });
  }
  return out;
}

// "[Request interrupted by user]", or "…for tool use": you stopped Claude.
function interruptions(o) {
  const content = o.message && o.message.content;
  const texts = typeof content === 'string' ? [content] : Array.isArray(content) ? content.filter((b) => b && b.type === 'text').map((b) => b.text) : [];
  return texts.filter((t) => typeof t === 'string' && t.trimStart().startsWith('[Request interrupted')).length;
}

function compactionFacts(o) {
  const m = o.compactMetadata || {};
  const num = (v) => (typeof v === 'number' ? v : null);
  return { trigger: typeof m.trigger === 'string' ? m.trigger : null, preTokens: num(m.preTokens), postTokens: num(m.postTokens) };
}

// Compared with either separator, and a Windows drive letter in either case, so C:\app holds
// c:/app/x.js; the part kept is as reported.
function relativeTo(file, cwd) {
  if (!cwd) return file;
  const norm = (p) => p.replaceAll('\\', '/').replace(/^[a-z]:/, (d) => d.toUpperCase());
  const base = norm(cwd).replace(/\/?$/, '/');
  return norm(file).startsWith(base) ? file.slice(base.length) : file;
}

// continuedFrom: { sessionId, uuids } when this session continues another. A continuation copies the
// source's lines with the same uuids and no forkedFrom, so those lines are recognised by uuid.
export function analyzeSession(transcript, { continuedFrom = null } = {}) {
  const { lines } = transcript;
  const tree = lines.filter((l) => !l.sidechain);
  const byUuid = new Map(tree.map((l) => [l.uuid, l]));
  const copiedFrom = (l) => l.copiedFrom
    ?? (continuedFrom && continuedFrom.uuids.has(l.uuid) ? { sessionId: continuedFrom.sessionId, uuid: l.uuid } : null);
  const inherited = (l) => copiedFrom(l) !== null;

  // Active path: from the last conversation line back to the root.
  const tail = [...tree].reverse().find((l) => l.isConversation);
  const path = [];
  const onPath = new Set();
  for (let l = tail; l && !onPath.has(l.uuid); l = byUuid.get(l.parent)) {
    onPath.add(l.uuid);
    path.unshift(l);
  }

  // Prompts on the path, and the local turn count at each path line.
  const countAt = new Map();
  const pathPrompts = [];
  for (const l of path) {
    if (l.prompt !== null) pathPrompts.push({ uuid: l.uuid, ts: l.ts, text: l.prompt, from: copiedFrom(l) });
    countAt.set(l.uuid, pathPrompts.length);
  }
  const inheritedPrompts = pathPrompts.filter((p) => p.from !== null);

  // Own turns: own prompts on the path and the lines that follow each.
  const turns = [];
  const branches = [];
  const cwds = [];
  let branch = null;
  let lastText = null;
  const messages = new Map(); // message id -> { turn, tokens } counted so far
  // What each own call held (D143), in characters by kind: `buf` since the call before, `conv` the
  // conversation since the count last started (setup aside), `copied` the conversation a fork copied.
  const context = { copied: 0, calls: [] }; // calls: { turn (index), total, chars, after, conv }
  let buf = {};
  let conv = {};
  let compacted = false;
  let shapeNow = null;
  const toolNames = new Map(); // tool call id -> name, so a result is counted as tool:<name>
  const tally = (into, l, { copied = false } = {}) => {
    const add = (k, n) => { if (n > 0) into[k] = (into[k] ?? 0) + n; };
    for (const [k, n] of Object.entries(l.size.kinds)) add(copied && k === 'setup' ? 'reminder' : k, n);
    for (const r of l.size.results) add(`tool:${toolNames.get(r.id) ?? '?'}`, r.chars);
  };
  for (const l of path) {
    const own = !inherited(l);
    if (own && l.branch && !branches.includes(l.branch)) branches.push(l.branch);
    if (own && l.cwd && !cwds.includes(l.cwd)) cwds.push(l.cwd);
    const changed = branch !== null && l.branch && l.branch !== branch ? l.branch : null;
    if (l.branch) branch = l.branch;
    for (const c of l.assistant?.calls ?? []) toolNames.set(c.id, c.name);
    if (!own) {
      const copied = {};
      tally(copied, l, { copied: true });
      for (const [k, n] of Object.entries(copied)) { context.copied += n; conv[k] = (conv[k] ?? 0) + n; }
      continue;
    }
    if (l.prompt !== null) {
      turns.push({ local: countAt.get(l.uuid), ts: l.ts, text: l.prompt, line: l.line, replyLine: null, outputTokens: 0, commits: 0, pushes: 0, files: [], created: [], branchChange: null, reply: null, said: [], context: null, contextByCall: [], toolCalls: 0, tools: {}, calls: new Map(), failed: [], stopped: 0, read: [] });
    }
    const turn = turns.at(-1);
    if (!turn) continue;
    if (changed) turn.branchChange = changed;
    if (l.compaction) { buf = {}; conv = {}; compacted = true; }
    const call = l.assistant && l.assistant.context && !(l.assistant.messageId && messages.get(l.assistant.messageId));
    if (call) {
      if (l.shapeChars !== null) {
        if (shapeNow !== null && l.shapeChars > shapeNow) buf.setup = (buf.setup ?? 0) + l.shapeChars - shapeNow; // tools loaded
        shapeNow = l.shapeChars;
      }
      const last = context.calls.at(-1);
      const after = !last ? null : compacted ? 'compaction' : l.assistant.context < last.total ? 'cleared' : null;
      for (const [k, n] of Object.entries(buf)) if (k !== 'setup') conv[k] = (conv[k] ?? 0) + n;
      context.calls.push({ turn: turns.length - 1, total: l.assistant.context, chars: buf, after, conv: after ? { ...conv } : null });
      buf = {};
      compacted = false;
    }
    // Setup before the first call is the session's start (readTranscript), not the conversation.
    if (context.calls.length || !l.isAttachment) tally(buf, l);
    if (l.created) {
      const f = relativeTo(l.created, l.cwd);
      if (!turn.created.includes(f)) turn.created.push(f);
    }
    turn.stopped += l.stops;
    for (const e of l.errors) {
      const call = turn.calls.get(e.id);
      if (call) turn.failed.push({ at: call.at, tool: call.name, command: call.command === null ? null : call.command.split('\n')[0].slice(0, 200), why: e.why });
    }
    const a = l.assistant;
    if (!a) continue;
    const seen = a.messageId && messages.get(a.messageId);
    if (!seen) {
      if (a.context) turn.contextByCall.push(a.context); // once per call: a split message is one call
      turn.outputTokens += a.tokens;
      if (a.messageId) messages.set(a.messageId, { turn, tokens: a.tokens });
    } else if (a.tokens > seen.tokens) {
      seen.turn.outputTokens += a.tokens - seen.tokens;
      seen.tokens = a.tokens;
    }
    turn.commits += a.commits;
    turn.pushes += a.pushes;
    for (const c of a.calls) {
      turn.tools[c.name] = (turn.tools[c.name] ?? 0) + 1;
      turn.calls.set(c.id, { ...c, at: turn.calls.size + 1 });
    }
    for (const f of a.reads.map((f) => relativeTo(f, l.cwd))) if (!turn.read.includes(f)) turn.read.push(f);
    turn.toolCalls += a.toolCalls;
    if (a.context) turn.context = a.context; // the turn's last call
    for (const f of a.edits.map((f) => relativeTo(f, l.cwd))) if (!turn.files.includes(f)) turn.files.push(f);
    if (a.text) { lastText = turn.reply = a.text; turn.replyLine = l.line; }
    turn.said.push(...a.texts); // everything Claude wrote in the turn, for search
  }

  // Rewinds: own lines off the active path, grouped by their topmost off-path ancestor. The group
  // rejoins the path where the rewind happened. A group with no prompt is not a rewind.
  const groups = new Map(); // topmost off-path uuid -> { join, lines }
  const joinOf = new Map(); // off-path uuid -> the path line its group rejoins (or null)
  for (const l of tree) {
    if (onPath.has(l.uuid) || inherited(l)) continue;
    let top = l;
    const climbed = new Set([l.uuid]);
    for (let p = byUuid.get(top.parent); p && !onPath.has(p.uuid) && !climbed.has(p.uuid); p = byUuid.get(p.parent)) {
      climbed.add(p.uuid);
      top = p;
    }
    if (!groups.has(top.uuid)) groups.set(top.uuid, { join: onPath.has(top.parent) ? top.parent : null, lines: [] });
    groups.get(top.uuid).lines.push(l);
    joinOf.set(l.uuid, groups.get(top.uuid).join);
  }
  const rewinds = [...groups.values()]
    .filter((g) => g.lines.some((l) => l.prompt !== null))
    .map((g) => {
      const facts = g.lines.filter((l) => l.assistant);
      return {
        local: g.join ? countAt.get(g.join) : 0,
        discarded: g.lines.filter((l) => l.prompt !== null).map((l) => ({ ts: l.ts, text: l.prompt, line: l.line })),
        commits: facts.reduce((n, l) => n + l.assistant.commits, 0),
        files: new Set(facts.flatMap((l) => l.assistant.edits.map((f) => relativeTo(f, l.cwd)))).size,
      };
    })
    .sort((x, y) => x.local - y.local || ((x.discarded[0].ts ?? '') < (y.discarded[0].ts ?? '') ? -1 : 1));

  const compactions = path
    .filter((l) => l.compaction && !inherited(l))
    .map((l) => ({ local: countAt.get(l.uuid), ts: l.ts, ...l.compaction }));

  const ownTimes = lines.filter((l) => !inherited(l) && l.ts).map((l) => l.ts);
  const lastCopiedLine = tree.filter(inherited).at(-1);

  return {
    pathPrompts,
    inheritedCount: inheritedPrompts.length,
    turns,
    rewinds,
    compactions,
    branches,
    cwds,
    start: ownTimes[0] ?? null,
    end: ownTimes.at(-1) ?? null,
    lastText,
    lastCopied: lastCopiedLine ? copiedFrom(lastCopiedLine) : null,
    context,
    isCopied: (uuid) => byUuid.has(uuid) && inherited(byUuid.get(uuid)),
    copiedFromOf: (uuid) => (byUuid.has(uuid) ? copiedFrom(byUuid.get(uuid)) : null),
    // Local turn count at a line. A rewound line counts as the point its rewind went back to.
    turnAt: (uuid) => {
      if (countAt.has(uuid)) return countAt.get(uuid);
      if (!joinOf.has(uuid)) return null;
      const join = joinOf.get(uuid);
      return join === null ? 0 : countAt.get(join);
    },
  };
}
