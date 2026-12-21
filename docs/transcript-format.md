# Transcript format

Claude Code's transcript format is **internal and undocumented**. Everything here was learned by
reading transcripts written by Claude Code 2.1.x (late 2026), and may change in any release.

hindsight keeps all of this knowledge in one module, `src/parse.mjs`, tested against synthetic fixtures
for every case below. When the format changes, that module and its fixtures are the only things to update.

## Location

`<config dir>/projects/<project key>/<session id>.jsonl`

- Config dir: `$CLAUDE_CONFIG_DIR`, else `~/.claude`.
- Project key: derived from the session's working directory (`/Users/me/Projects/app` becomes
  `-Users-me-Projects-app`). Use the `cwd` field inside the file for the real path; don't reverse the key.
- One JSON object per line. Some lines fail to parse or aren't objects: skip them.
- Subagent transcripts live in subdirectories of the project directory; hindsight reads only the
  top-level session files.

## Fields used

| Field / record | Use |
|---|---|
| `uuid`, `parentUuid` | The message tree. Used for the active path and rewinds. |
| `logicalParentUuid` | The parent across a compaction boundary, where `parentUuid` is null. |
| `isSidechain: true` | Subagent traffic. Not part of the tree or the turn counts. |
| `type: "user"`, text content | A prompt you typed, unless `isMeta`, `isCompactSummary`, or the text starts with `<` (command and hook wrappers) or `[Request interrupted`. Tool results are `user` lines without a text block. |
| `type: "assistant"`, `message.content[]` | `tool_use` blocks (`id`, `name`, `input`): edits (`Edit`, `Write`, `MultiEdit`, `NotebookEdit` → `input.file_path`), reads (`Read` → `input.file_path`), commits and pushes (`Bash` `input.command` matching `git commit` / `git push`). The last `text` block is Claude's message. |
| `type: "user"`, `tool_result` with `is_error: true` | A call that came back as an error. The result's text tells why: "The user doesn't want to proceed with this tool use" (declined at the prompt); "PreToolUse…" (a hook), "Permission for this action…" (auto mode) or "Permission to use…" (a permission rule) blocked it; anything else is a failure, often "Exit code N" from Bash. |
| `type: "user"`, text `[Request interrupted by user]` or `[Request interrupted by user for tool use]` | You stopped Claude. Not a prompt; counted in the turn it cut short. |
| `type: "user"` with a `tool_result` block, `toolUseResult` | For `Write`, `toolUseResult.type` is `"create"` when the file was new and `"update"` when it wrote over one, with `toolUseResult.filePath`. `Edit` results carry no `type`: an edit always changes an existing file. For other tools `toolUseResult` may be a string. |
| `message.id`, `message.usage.output_tokens` | Output tokens, once per message. |
| `type: "system"`, `subtype: "compact_boundary"` | A compaction. `compactMetadata` holds `trigger`, `preTokens`, `postTokens`. |
| `timestamp` | ISO time, UTC. |
| `gitBranch` | Branch at that line. |
| `cwd` | Working directory at that line. |
| `forkedFrom: {sessionId, messageUuid}` | On every line a fork copied from its parent. |
| `type: "continued-in"`, `continuedInSessionId` | The conversation moved to that session file. |
| `type: "custom-title"`, `customTitle` | Name set by `/rename`, or by forking (`… (fork)`). Last one wins. |
| `type: "api-request"` | One per call to Claude: `id` (the reply's `assistant` lines carry it as `requestRef`), `shapeHash`, and `base`, `keep` and `tail[]` (the previous request, how many of its messages carry over, hashes of the messages added). The first call has no `base`. |
| `type: "api-request-shape"`, `shapeHash`, `shape.system[]`, `shape.tools[]` | The system prompt (`{type, text}` blocks) and tool definitions (`name`, `description`, `input_schema`) as sent. Written only when they change. MCP tools are named `mcp__<server>__<tool>`; a tool with `defer_loading: true` isn't loaded into context until searched. |
| `type: "api-request-blob"`, `hash`, `message` | A message a request sent that isn't a transcript line: for the first call, the blocks of the first user message, with everything Claude Code added to it. |
| `type: "attachment"`, `attachment.type` | What Claude Code adds to the conversation. Before the first call: `instructions` (`files[]` with `path` and `content`: CLAUDE.md and rules files), `skill_listing` (`skillCount`, `content`), `agent_listing_delta` (`addedTypes`, `addedLines`), `mcp_instructions_delta` (`addedNames`, `addedBlocks`), `deferred_tools_delta`, `hook_success` (`hookEvent`, `hookName`, `content`) and others; later, mostly hook output and reminders. New types appear often. |
| `type: "ai-title"`, `aiTitle` | Generated title. Last one wins. |

Every other record type is known and ignored on purpose; the list is `KNOWN_TYPES` in
`src/parse.mjs`. A type outside that list produces an `unknown-record` warning.

## Traps

1. **The fork point is the *last* copied line, not the first.** Every copied line carries its own
   `forkedFrom.messageUuid`. Reading the first one puts every fork at turn 0.
2. **Turns before a fork point** = prompts on the parent's active path at or before the parent line that
   the last copied line points to.
3. **Rewinds leave abandoned turns in the file.** Counting every prompt in file order over-counts. Count
   only prompts on the **active path**: start at the last `user`/`assistant` line and follow parents to
   the root.
4. **Detecting a rewind:** lines off the active path, grouped by their topmost off-path ancestor. The
   group rejoins the path where the rewind happened. A group with at least one prompt is one rewind.
5. **A fork can come from turns the parent later rewound.** Its `messageUuid` is then off the parent's
   active path. Map it to the rewind point on the active path.
6. **The parent may be gone.** `forkedFrom.sessionId` can name a file that no longer exists. The fork's
   own copies still give its history.
7. **Sessions keep growing.** Two reads minutes apart disagree. Read each file once per request and derive
   everything from that read.
8. **Fork titles mislead.** A fork's `customTitle` is usually its parent's title plus ` (fork)`, or its
   first prompt.
9. **Inherited lines are copies.** Skip copied lines when collecting a session's own turns and events;
   they belong to the parent.
10. **One assistant message can span several lines.** Each content block can be its own line, sharing
    `message.id` and repeating `message.usage`. Count usage once per message id (the largest value).
11. **A fork that copies nothing can't be detected.** Without a copied line there is no `forkedFrom`.
    A fork taken before turn 1 is visible only when it copied a line from before the first prompt.
12. **Compaction cuts the `parentUuid` chain.** The `compact_boundary` line has `parentUuid: null` and
    `logicalParentUuid` pointing at the line before it, followed by a `user` line with
    `isCompactSummary: true` that is not a prompt. Following `parentUuid` alone stops at the boundary
    and loses every turn before it.
13. **A continuation copies without `forkedFrom`.** After a `continued-in` record, the new session file
    starts with copies of the old one's messages: same `uuid`s, `sessionId` rewritten, no `forkedFrom`.
    Recognise them by uuid, or those turns count twice. The copy may cover only part of the old session,
    and the new file may hold no conversation at all.
14. **A session can move.** A `relocated` record (`relocatedCwd`) mid-file, often into a git worktree;
    later lines carry the new `cwd`. The file stays in the original project directory.

15. **A request's shape is written once per change.** Look up each `api-request`'s `shapeHash`; there is
    no `api-request-shape` per call. Sessions from before about October 2026 have none of these records.
16. **The context can shrink without a compaction.** Claude Code clears earlier turns' thinking and other
    parts of the conversation between calls, so a call can hold less than the one before with no
    `compact_boundary` between them. The thinking text in the transcript is a summary: its length isn't
    what was sent.
17. **Only the first call can be read back as sent.** Later requests add messages by hash, and most of
    those hashes have no blob (the message is a transcript line, hashed in a form that isn't recorded).
    Sizes for later calls come from the transcript's lines between calls.
18. **A fork copies attachments, not requests.** Copied `attachment` lines carry `forkedFrom`; the fork's
    own shape and attachments come before its first own call, which has no `base`.

## Fixtures

`test/fixtures/` holds a synthetic config dir per case, generated by `scripts/build-fixtures.mjs`
(`npm run fixtures`). They are invented; no real transcript is in this repository. Cases: simple fork ·
fork of a fork · several forks at one split · fork before turn 1 · fork with no turns · redo with the
same prompt · redo with an edited prompt · near miss that is *not* a redo · in-session rewind · fork
taken from rewound turns · missing parent · subagent lines · malformed lines · unknown record types ·
one assistant message split across lines · compaction · relocation into a worktree · continuation
(full copy, partial copy, empty target, missing target) · long prompts · long reply · a turn with no reply
text · a file created, written over and edited · failed, declined and blocked tool calls, an interrupted
call and files read.
