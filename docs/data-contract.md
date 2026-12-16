# Data contract

The JSON the extractor produces. Every view reads this and nothing else, so a new view (a terminal
command, an editor panel) can be built without touching the parser.

It is versioned. Additive changes keep the version; anything else bumps it.

There are two payloads, so the first load stays fast: a light **index** of every session, and the
**session detail** fetched when you zoom into one. `hindsight json` prints the index;
`hindsight json --session <id>` prints one session's detail.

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
      "context": 168000,                // how full the context was at the turn's last call; null if none
      "contextByCall": [151000, 168000], // the same at each of the turn's calls, in order
      "toolCalls": 7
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
  "lastReply": "…|null"                 // Claude's final text message on the active path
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
- `last.assistantTail` is the last 160 characters of Claude's final message, only when
  `endsOnQuestion` is true; otherwise `null`.
- Text is data. Views render it with `textContent` or escaping, never as HTML.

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
- Families are derived in the view from `parent.id`; the contract stays flat. So are the points where a
  column splits into segments: the `parent.afterTurn` of each child.
