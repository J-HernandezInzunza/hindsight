# Data contract

The JSON the extractor produces. Every view reads this and nothing else, so a new view (a terminal
command, an editor panel) can be built without touching the parser.

It is versioned. Additive changes keep the version; anything else bumps it.

There are two payloads, so the first load stays fast: a light **index** of every session, and the
**session detail** fetched when you zoom into one. A third, **search**, finds turns by their text.
`hindsight json` prints the index; `hindsight json --session <id>` prints one session's detail;
`hindsight json --search <query>` prints search results. A fourth, **full text**, has no CLI form. A fifth,
**context**, says what each of a session's calls to Claude held; `hindsight json --context <id>` prints it.

## Index

```jsonc
{
  "version": 1,
  "generatedAt": "2026-12-10T18:00:00.000Z",
  "configDir": "/Users/me/.claude",
  "warnings": [{ "sessionId": "…", "code": "unknown-record", "detail": "…" }],
  "projects": [
    { "key": "-Users-me-Projects-app", "cwd": "/Users/me/Projects/app", "lastActive": "…" }
  ],
  "sessions": [
    {
      "id": "2f11c024-…",
      "projectKey": "-Users-me-Projects-app",
      "name": { "custom": "…|null", "ai": "…|null", "firstPrompt": "…|null" },
      "parent": {                       // null for a root
        "id": "55b64c09-…",
        "kind": "fork|continuation",
        "missing": false,               // parent file not on disk
        "afterTurn": 25,                // conversation turn number of the split; null when missing
        "promptAtSplit": "…|null",      // parent's prompt at turn afterTurn (the last shared turn)
        "redo": "same|edited|null"      // inferred; always null for a continuation
      },
      "start": "…|null", "end": "…|null",  // null: no lines of its own
      "turnCount": 2,                   // own turns on the active path
      "branches": ["feature-x"],        // in order of first appearance
      "cwds": ["/Users/me/Projects/app"],  // in order of first appearance; more than one: it moved
      "totals": { "commits": 0, "pushes": 0, "files": 0, "outputTokens": 0, "rewinds": 0, "compactions": 0 },
      "last": { "prompt": "…|null", "endsOnQuestion": false, "assistantTail": "…|null", "reply": "…|null" }
    }
  ]
}
```

## Session detail

```jsonc
{
  "id": "…",
  "inherited": [                        // turns before this session's own, oldest first
    { "sessionId": "…", "turn": 1, "ts": "…", "prompt": "…" }
  ],
  "turns": [
    {
      "turn": 26,                       // conversation turn number
      "ts": "…",
      "prompt": "…",
      "truncated": false,
      "outputTokens": 18500,
      "commits": 1, "pushes": 1,
      "files": ["src/server.js"],
      "created": ["src/server.js"],     // the files this turn created (a subset of files)
      "branchChange": "feature-x|null",
      "reply": "…|null",                // Claude's final text message in this turn
      "replyTruncated": false,
      "earlier": [{ "text": "…", "truncated": false }],  // Claude's messages before the final one
      "context": 168000,                // how full the context was at the turn's last call; null if none
      "contextByCall": [151000, 168000], // the same at each of the turn's calls, in order
      "toolCalls": 7,
      "tools": { "Bash": 4, "Edit": 2, "Read": 1 },  // the same calls, by tool name
      "failed": [{ "at": 3, "tool": "Bash", "command": "npm test", "why": "error" }],
      "stopped": 0,                     // times you interrupted Claude in this turn
      "read": ["src/api/payments.ts"]   // files Claude read
    }
  ],
  "rewinds": [
    {
      "afterTurn": 3,                   // conversation turn number of the rewind point
      "discarded": [{ "ts": "…", "prompt": "…" }],
      "commits": 0, "files": 2
    }
  ],
  "compactions": [                      // this session's own, oldest first
    {
      "afterTurn": 12,                  // conversation turn number the compaction followed
      "ts": "…",
      "trigger": "manual|auto|…",       // as recorded; unknown values pass through
      "preTokens": 182000, "postTokens": 12400
    }
  ],
  "lastReply": "…|null",                // Claude's final text message on the active path
  "start": {                            // null when the session made no call of its own
    "total": 33400,                     // what the first own call held before your first prompt
    "setup": {
      "total": 33400,                   // the part of it that is setup
      "itemised": true,                 // false: the transcript lacks the records that itemise it
      "parts": [                        // largest first
        { "kind": "tools", "label": "Built-in tools", "tokens": 9800,
          "items": [{ "label": "Bash", "tokens": 2600 }] },   // items: optional, largest first
        { "kind": "instructions", "label": "CLAUDE.md files", "tokens": 6300,
          "items": [{ "label": "/Users/me/app/CLAUDE.md", "tokens": 3100 }] },
        { "kind": "skills", "label": "Skills listing", "count": 34, "tokens": 5200 },
        { "kind": "mcp", "label": "browser", "tokens": 4400,
          "items": [{ "label": "12 tools", "tokens": 3600 }, { "label": "Instructions", "tokens": 800 }] },
        { "kind": "system", "label": "System prompt", "tokens": 3100 },
        { "kind": "agents", "label": "Agent types", "count": 7, "tokens": 2400 },
        { "kind": "hooks", "label": "Hook output", "tokens": 1100,
          "items": [{ "label": "SessionStart · standup", "tokens": 700 }] },
        { "kind": "other", "label": "Other", "tokens": 500 }
      ]
    },
    "copied": 0                         // a fork's or continuation's copied conversation; 0 for a root
  }
}
```

## Search

`/api/search?q=<query>` (or `hindsight json --search <query>`).

```jsonc
{
  "q": "webhook retry",                 // the query as given
  "total": 12,                          // every turn that matched; results stop at 200
  "results": [                          // newest first; turns found only by a file last
    {
      "sessionId": "…",
      "turn": 7,                        // conversation turn number; for a rewound prompt, the slot it held
      "ts": "…|null",
      "rewound": false,                 // a prompt discarded by a rewind
      "where": ["prompt", "reply", "file"],  // the parts a query word was found in, in this order
      "snippet": "…",                   // one line, about 160 characters around the first match, … where cut
      "file": "src/webhooks.ts|null",   // the first edited file a word was found in
      "at": 12054,                      // where the first match is in the text the snippet came from
      "length": 152943,                 // that text's full length (the detail cuts prompts at 4,000)
      "count": 7,                       // every match in the turn: prompt, all of Claude's text, files
      "places": [                       // the snippets that show them, in reading order; at most 10
        {
          "where": "prompt",            // prompt, reply or file
          "snippet": "…",               // one line, up to about 160 characters, … where cut
          "matches": 3,                 // the matches in this snippet
          "shown": true                 // the turn's text in the session shows it (see below)
        }
      ]
    }
  ]
}
```

## Full text

`/api/text/<sessionId>/<turn>` gives a turn's prompt and Claude's final message without the 4,000-character
cut, for a view that needs what the detail left out. `?rewound=<ts>` picks a rewound prompt instead, by
its time (its turn number is the slot it held, which a kept turn shares). An unknown session, turn or time
is a 404.

```jsonc
{
  "sessionId": "…",
  "turn": 7,
  "file": "/Users/me/.claude/projects/-Users-me-Projects-app/2f11c024-….jsonl",  // the transcript
  "prompt": { "text": "…|null", "length": 152943, "line": 1284 },  // line: the record's line in file, 1-based
  "reply": { "text": "…|null", "length": 2210, "line": 1302 }      // null: no text from Claude, or rewound
}
```

## Context

`/api/context/<sessionId>` (or `hindsight json --context <id>`): what each of the session's own calls held.
An unknown session is a 404.

```jsonc
{
  "sessionId": "…",
  "start": { … },                       // the same as session detail's
  "calls": [                            // every call of the session's own turns, in order
    { "turn": 1, "call": 1, "total": 33600, "added": { "prompt": 200 } },
    { "turn": 1, "call": 2, "total": 36500, "added": { "text": 300, "tool:Read": 2600 } },
    { "turn": 8, "call": 1, "total": 14000, "after": "compaction",
      "added": { "summary": 9000, "prompt": 40 } }   // after: this call starts the count again
  ]
}
```

## Terms

- **Turn:** a prompt you typed, plus everything Claude did until your next prompt. Only prompts on the
  session's active path count; rewound ones don't.
- **Fork:** a session that copied another's conversation up to some point and went on from there.
- **Continuation:** the same conversation moved to a new session file (a harness handing a session
  between its chat and the CLI, for example). It isn't a branch: the old session stops where the new one
  starts.
- **Rewind:** inside one session, you went back to an earlier turn and continued. The discarded turns stay
  in the transcript. Confirmed from the transcript's structure.
- **Redo:** a fork whose first prompt repeats or edits the prompt the parent sent right after the split.
  Inferred, so views label it *likely*.
- **Compaction:** Claude summarised the conversation to free context. The turns before it still count.
- **Call:** one request Claude Code sent Claude. A turn makes one call, plus one after each tool result.
- **Setup:** what Claude Code loads before your first prompt and sends with every call: the system prompt, tool
  definitions, instruction files, skill and agent listings, MCP servers' tools and instructions, hook output.
- **Conversation:** everything else in a call: prompts, Claude's text and tool calls, tool results, reminders.

## Rules

**Numbers and times**
- All times are ISO 8601 UTC, as recorded. Views format them in local time.
- Turn numbers are **conversation** numbers (inherited turns included), everywhere.
- A session's own turns continue from the larger of: its `afterTurn`, or the number of turns it holds
  copies of. A fork of turns the parent later rewound holds more copies than the parent kept; a
  continuation copied after a compaction holds fewer. `inherited` lists the copied turns the file holds,
  numbered so the last one comes just before the session's first own turn.
- A continuation that copied nothing has its source's last turn as `afterTurn`, and no `inherited` turns.
- If the parent is on disk but the split point isn't found in it, `afterTurn` is the number of copied
  turns.

**What belongs to a session**
- `start`, `end`, `branches`, `cwds` and `totals` come from the session's own lines, never inherited
  ones. `start` and `end` include subagent activity.
- Lines before a session's first own prompt belong to no turn.
- `commits` and `pushes` count matching tool calls, not turns that contain one.
- A turn's `context` is how full the context was for its last call to Claude: the call's input, cache
  read and cache creation tokens added up. `null` when the turn made no call (interrupted before any).
  `contextByCall` lists the same for each of the turn's calls, in order (one entry per call, even when
  its message spans several lines); `context` is its last entry.
- A turn's `created` lists the files it created (Write reported it as new). Writing over a file or
  editing it doesn't count as creating it.
- A turn's `toolCalls` counts the tool calls Claude made in it. A subagent's own calls don't count, so
  delegating to a subagent counts once.
- A turn's `tools` counts the same calls by tool name; its counts add up to `toolCalls`.
- A turn's `failed` lists its tool calls whose result came back as an error, in order. `at` is the call's
  number among the turn's tool calls, from 1. `command` is a Bash call's first line, capped at 200
  characters, else `null`. `why` is `declined` when you turned the call down at the permission prompt,
  `blocked` when a hook, auto mode or a permission rule stopped it, else `error`.
- A turn's `stopped` counts the times you interrupted Claude in it: an interruption belongs to the turn it
  cut short.
- A turn's `read` lists the files Claude read with the Read tool, each once, in order, with the same path
  rules as `files`.
- File paths are relative to the working directory of the edit when inside it, else absolute. An edit
  made after moving into a worktree reads the same as one made before. `totals.files` counts distinct
  paths as reported.
- "Inside" ignores the separator and the case of a Windows drive letter: `c:/app/src/a.js` is inside
  `C:\app` and reads `src/a.js`. The relative part keeps its separators as reported.

**Names and text**
- `name.custom` is a title the user set. On a fork, a title ending in ` (fork)` or equal to the fork's
  first prompt was generated by forking, and is reported as `null`.
- Prompt text in the index (`name.firstPrompt`, `promptAtSplit`, `last.prompt`) is collapsed to one
  line and capped at 200 characters. In session detail, prompts are capped at 4,000 characters; turns
  carry `truncated`.
- `last.reply` is the start of Claude's final text message in the session's own turns, collapsed to
  one line and capped at 200 characters; `lastReply` in session detail is the same message capped at
  4,000. Both are `null` when the session has no turns of its own or Claude wrote no text in them.
- A turn's `reply` is Claude's final text message in that turn, capped at 4,000 characters with its
  line breaks kept, and `replyTruncated` is true when it was cut; `reply` is `null` when Claude wrote
  no text in the turn (interrupted, or it ended on a tool call).
- A turn's `earlier` is every text message Claude wrote in the turn before the final one, in order,
  each capped at 4,000 characters with `truncated` true when cut; `[]` when there were none. Search
  finds matches in them.
- `last.assistantTail` is the last 160 characters of Claude's final message, only when
  `endsOnQuestion` is true; otherwise `null`.
- Text is data. Views render it with `textContent` or escaping, never as HTML.

**Search**
- A turn is searched as its prompt, every text message Claude wrote in it (not only the last), and the
  files it edited. Tool calls and their output aren't searched. A rewound prompt is searched on its own.
- Case-insensitive. Words match anywhere, inside longer words too ("pay" finds `Payment.tsx`). Every word
  must be in the same turn, in any order. A `"quoted phrase"` must appear as written, as whole words
  (`"pay"` finds "Apple Pay" but not `Payment.tsx`; `"payment"` finds `Payment.tsx`, since `.` and `/` end
  a word), with any whitespace between its words, a line break included.
- Each turn is searched once, in the session that owns it: a fork's inherited turns don't repeat their
  parent's results.
- A query under 2 characters (quotes and spaces don't count) finds nothing: `total` 0.
- The snippet comes from the first part listed in `where`.
- A match is a run of characters that query words cover; overlapping or touching words make one match.
- Places don't overlap, and a place's `matches` are exactly the ones its snippet shows. Each of Claude's
  messages in the turn gives its own places. `shown` is true for the prompt and Claude's messages,
  which a session's detail has as text (`prompt`, `earlier`, `reply`); false for files.
  When the places stop at 10, `count` minus their `matches` is how many come after.
- Order: turns found in a prompt or reply, newest first, then turns found only by a file, newest first.

**Full text**
- `text` is the whole prompt or final message, line breaks kept. Over 500,000 characters it is `null`:
  `length` and `line` say how long it is and where to find it in the transcript.
- A turn number is a conversation number, and only the session's own turns are there: a fork's inherited
  turns are in the session that owns them.

**Context**
- A call's `total` is exact: the same number as the turn's `contextByCall` entry (input, cache read and cache
  creation tokens). `turn` and `call` place it: `call` counts from 1 within the turn.
- Every part's `tokens` is an estimate: its text's length, scaled so the parts add up to the exact number they
  split. Integers, rounded so the sum is exact (largest remainder).
- `start.total` = `setup.total` + `copied`. For a root, `start.total` plus the first call's `added` equals the
  first call's `total`.
- `added` is what a call holds that the call before it didn't, by kind: `prompt` (your prompts), `text` (Claude's
  text and tool calls), `tool:<name>` (results, by tool name as recorded), `reminder` (what Claude Code adds
  between calls: system reminders, hook output, notes on changed files), `setup` (setup that arrived after the
  start: tools loaded later, an MCP server that connected late), `summary` (a compaction's summary), `other`.
  Unknown kinds may appear; views show them by their key.
- While the total grows, `added` adds up to this call's `total` less the previous call's. When it drops, the call
  has `after`: `compaction` when a compaction came between, else `cleared` (Claude Code removed part of the
  conversation). Such a call's `added` is its whole conversation, not a change: the count starts again there.
- Subagents' calls aren't the session's (as with `toolCalls`). Rewound calls aren't there: only the active path.
- `setup.parts` kinds: `system`, `tools`, `mcp` (one per server), `instructions`, `skills`, `agents`, `hooks`,
  `other`; an attachment type the parser doesn't know is its own part, `attachment:<type>`, not a warning. `count`
  is optional. `itemised: false` gives one part, `{ "kind": "setup", "label": "Setup" }`, its size the first call's
  total less the estimated conversation.
- Labels are names, never content: tool and server names, instruction file paths as recorded, `Event · hook name`.

**Redo**
- The fork's first prompt is compared with the parent's turn `afterTurn + 1`, both lowercased with
  whitespace collapsed. Equal: `same`. `edited` when the shorter (at least 12 characters) is a prefix of
  the longer at a word boundary, or when at least 60% of the distinct words are shared and both name the
  same file paths. Otherwise `null`. `null` too when the parent has no turn `afterTurn + 1`.

**Warnings**
- `malformed-line`: a line that isn't a JSON object. `detail`: "3 lines, first at line 2".
- `unknown-record`: a record type the parser doesn't know, which may mean the format changed.
  `detail`: the type, or "(none)".
- One warning per session, code and record type, not one per line.

**Shape**
- Sessions are ordered by `start` (sessions with no start last), then id. Projects are ordered by
  `lastActive`, newest first.
- Families are derived in the view from `parent.id`; the contract stays flat. So is where each fork leaves its
  parent: after the parent's turn `parent.afterTurn` of the child.
