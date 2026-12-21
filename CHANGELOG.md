# Changelog

Notable changes to hindsight. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- What's in context: the session and turn panels get a Context breakdown tab, and Session start is its own pick (the
  turn view's "Session start · 33k loaded" pill). The breakdown shows the total in context at any call, the setup
  sent with every call (system prompt, tools, CLAUDE.md files, skills, agents, MCP servers, hook output), the
  conversation so far by kind, and what's new since the call before; as a bar per call or as layers over time, with a
  slider through the calls. Totals are exact; parts are estimated from text length. The ⓘ on the tab row explains it.
- The overview's Context is now Context at a glance: Session start, then each turn's end, and what the session
  started with. A turn's "in context" chip and the strips' bars open the breakdown.
# Changelog

Notable changes to hindsight. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- What's in context: the session and turn panels get a Context breakdown tab, and Session start is its own pick (the
  turn view's "Session start · 33k loaded" pill). The breakdown shows the total in context at any call, the setup
  sent with every call (system prompt, tools, CLAUDE.md files, skills, agents, MCP servers, hook output), the
  conversation so far by kind, and what's new since the call before; as a bar per call or as layers over time, with a
  slider through the calls. Totals are exact; parts are estimated from text length. The ⓘ on the tab row explains it.
- The overview's Context is now Context at a glance: Session start, then each turn's end, and what the session
  started with. A turn's "in context" chip and the strips' bars open the breakdown.
- `hindsight json --context <id>` and `/api/context/<id>`: every call's total and what it added; session detail gains
  `start` (see docs/data-contract.md).

### Changed

- Token counts under 10,000 show one decimal (3.9k), so a few hundred tokens of change shows; 10k and up stay whole.

## [0.7.0] - 2026-12-18

### Added

- A theme button at the header's top right: System, Light or Dark, its icon showing which. The choice is kept in
  the browser and applied before the page paints.

### Fixed

- With filters on, a red line showed beside the first filter pill in the rail, and the pills were indented. The
  turn view's row of fork pills shared their class name.
- Clicking a turn that matched a search, in the turn view, showed the search preview in the panel instead of the turn.
- The green buttons (Zoom out, Back, Open this turn, Zoom into turns) didn't change on hover. They lighten now, and
  darken while pressed.
- A thin line showed between a search group's heading and its first result when that result was selected.
- The page opened blank for as long as reading your sessions took (a few seconds with hundreds of them). It now
  appears at once under a frosted loading layer, the logo drawing itself, which clears when your sessions are read.
  Reading runs off the server's main thread, so the page is never held up by it.

### Changed

- What you select is blue, and the path to it is coral: the line from Session start through every session and fork
  on the way, with a coral border on each card and pill it passes through. Failures stay berry, so a selection never
  looks like an error. The focus ring, a picked turn and the turn a search opened are blue too.
- Pointing at something on the map draws one dashed blue frame around everything a click would select: a session's
  pill, card and outcome card together, or an outcome card alone. A fork's card in the turn view hovers blue too.
- A read is reported as slow past 4 seconds (it was 3.5), and the note says what hindsight aims for: "(<4.0 s)".
- The logo in the page's header is as tall as the name and the summary beside it.
- The panel opens the same way for everything you select, in fewer lines: one line saying what it is ("Session",
  "Fork" or "Continuation", and the tokens Claude wrote) with when it ran in a chip at its end, then its name and
  the zoom button. The name keeps two lines' room, so the button stays put. Its turns are left to the map's card
  and the turn view.
- A search result's preview and a turn's panel open the same way too, so nothing above the button moves from
  result to result or when you open one. Opening a result now shows that turn in the panel, not the whole session.
- A search result's preview shows only where the words matched: the prompt, Claude's reply or the files that hold
  them, as the same bubbles as the rest of the panel. A bubble starts at four lines and, when the match is further
  in, opens scrolled to it.
- A turn's panel shows Claude's reply as well as your prompt, in the same bubbles, with the words you searched for
  marked.
- Stepping through a session's matches with ‹ › shows each turn in the panel as you go. The turn panel's way back
  is "Session overview", which says under it that it also ends the search; its up and down buttons are gone.
- The panel crossfades whenever what it shows changes: selecting on the map, clicking a search result, stepping
  through matches, picking a turn, going back.
- A session's last exchange has a heading, "Last exchange" or "Left on a question", and starts short: two lines of
  your prompt and four of Claude's reply, with See more for the rest. A question at the end of a cut reply stays in
  view.
- The panel's sections read as sections: a divider above each, a larger chevron that turns as a section folds, and
  the whole heading row as the place to click. The rail's projects use the same chevron. The Context chart's caption
  marks which bar is the fullest.
- "You" and "Claude" look the same wherever a prompt or a reply is quoted: on the map's outcome cards, in the turn
  view, search, and the panel. The last exchange in the panel shows them as bubbles, like the rest of a conversation.

## [0.6.0] - 2026-12-18

### Added

- Pick a turn: click a turn in the turn view, or a row in a session's Turns list, and the panel shows that turn:
  its tokens, tool calls by tool (with how many failed), the files it edited and read, how full the context
  was at each call, and what went wrong. ↑ and ↓ step through turns; "← Whole session" goes back.
- Rough patches: calls that failed, calls you declined, calls a hook, auto mode or a permission rule
  blocked, and times you stopped Claude. They show as chips on the map's cards, in a session's panel next to
  its rewinds, and in a turn's panel with the command that failed.
- A session's panel lists its turns, with the start of Claude's reply under each prompt and a row where each
  fork left it.
- A fork's panel shows how it split, as a thread: what you said and what Claude replied at the turn it split
  after, then each way side by side, what you sent next and how long after, and how each way ended. Other forks
  at the same split are listed with when.
- Pointing at a session's name in the panel highlights that session on the map.
- In the turn view, the forks that left after a turn branch off the line as on the map: a dot, a pill and a card
  for each, side by side; past four, a row of pills that each open their card.
- Session detail (`hindsight json --session`) gives each turn `tools`, `failed`, `stopped` and `read`
  (see the data contract).

### Changed

- Each session is one card on the map, with its line running through it: the header sits on the line, and
  each fork leaves from a dot at the turn it split after, so no line crosses a card. A card no fork leaves is
  just its header; a long session packs its turns closer. Clicking a card shows the whole session.
- The map no longer gives a session's first prompt a card of its own: its card starts at turn 1.
  Cards no longer carry a branch chip or a "latest" chip; branches show in the turn view and the panel.
- The panel's "Prompts" section is now "Turns": it sits near the end of a session's panel and starts folded,
  folds its middle behind "+N more" (keeping the rows where forks left), and clamps each prompt to two lines.
- The session panel keeps its title when you zoom in, so only its button changes; "Last active" moved to the
  turn view's header, beside how the session ended.
- The turn view's and search's headers share one layout: the way back beside where the session came from and
  its name, its facts under them ("? Left on a question" next to what the session is), and Collapse all at the
  top right in both, so switching between them moves nothing. The path to a deep fork keeps its parent and folds
  the sessions between behind a "…" you can open.
- Every action button looks the same: one height, its arrow and key as icons, and the faster way on a second
  line ("or double-click it on the map", "or press Esc").
- Pointing at a session's card or its pill lights both, on the map and in the turn view.
- The last-active panel has its Zoom button under the heading, like the other panels.
- Colours mean one thing each. Coral is what you selected, the path to it, and where things split. What
  went wrong (failed, declined, blocked or stopped calls, rewinds, context going down) is berry, with a "!"
  on its chips; Claude's questions are violet; "See more" and similar links are green. A fork's marker in
  the turn view no longer looks like an alarm.
- Compare side by side shows each turn's rough patches and how each way ended (left on a question, or
  Claude's last words), underlines the words that differ instead of filling them, keeps the column's full
  name (cut with "…" only when it must be), and a turn's number opens that turn.

### Fixed

- The turn view's header cut the path and the title short on narrow windows, hid a deep fork's parent, and a
  click on its "…" went to the wrong session (#40).
- The line in the turn view broke between two markers in a row.

## [0.5.0] - 2026-12-17

### Added

- Search every session: type in the rail's search box and hindsight finds the turns where your prompt,
  Claude's reply or an edited file holds every word you typed. Put a word or phrase in "quotes" to
  match whole words only: `"pay"` finds "Apple Pay" but not "payment", and a quoted phrase is found
  across a line break. The results replace the map, grouped by session, with the words marked; click
  one to read the turn in the panel, double-click to open it in its session, and Back returns to the
  results. Esc goes back to the map and keeps your search. Rewound prompts are found too, marked as
  rewound.
- Each result shows every place its words appear in the turn, not just the first: up to three on the
  card, each marked You, Claude or File, with "+N more places" for the rest, and how many matches the
  turn holds. The panel lists them all; click one to open the turn at that match. Within a session,
  results read top to bottom. Each session's results sit under a tinted header that folds them, with
  Collapse all (and Expand all) in the results header, where the turn view has its own. The results
  header is laid out like the turn view's: "← Back" (or Esc) on the left, your query as the title, and
  the counts on the right.
- A turn shows what Claude wrote before its last message, folded under your prompt ("5 earlier messages
  from Claude"). Opened, each is a small bubble, and a long list scrolls inside the card. During a
  search the fold says how many matches it holds, and opens by itself when you step to one.
- "Collapse all" in the turn view's header folds every bubble, full text and list of earlier messages
  you opened. It shows only while something is open.
- While you read a turn a result opened, a strip says which of the session's matches it is, steps
  through them top to bottom, goes back to the results, or ends the search and leaves you where you are.
  On the map, the rail says how many turns matched, with a link back to the results.
- Text past the 4,000-character cut: a cut prompt or reply offers "Show the full prompt" (or reply), which
  loads the rest into a scroll area inside the bubble. Opening a search result loads it on its own for
  any matching turn with matches past the cut, so every match is counted and you land on yours; the
  panel says how far in the match is. Texts over 500,000 characters aren't loaded; hindsight says where
  they are in the transcript instead.
- `hindsight json --search <query>` and `/api/search` return the same results as JSON (each with its
  match count and places), and
  `/api/text/<session>/<turn>` returns a turn's full text (see the data contract).
- A logo: a lowercase h whose stem is a session and whose arch is a fork leaving it at the coral split
  dot. It's the page's favicon, sits beside the name in the header, and heads the README.

### Changed

- The rail keeps the row under your pointer in place when it redraws, for example when you clear a
  search or a project moves up because one of its sessions is active, so your next click lands where you
  aimed it.
- Compact headers: the turn view's header is two rows (the way back, the title, Collapse all; then what
  the session is, and whether it was left on a question), and the results header is one row. The
  session's turns, dates and last active moved to the top of the panel, which now opens the same way on
  the map and zoomed in. On narrow windows the minimap in the header is shorter.
- The map's reading notes (how to read it, and what Redo, Rewind and Compacted mean) moved behind a "?"
  beside the scale buttons, so the map fills the whole column like the other views. The minimap's
  legend no longer explains the fork split, which the map makes plain.
- The header: the logo beside the name, the summary on the line under it, and the config folder on
  the right, on the summary's line. As tall as before on a wide window, and shorter where it used to
  wrap.
- A fork's pill floats between the split and the fork's first card, with a line into it and out of it,
  like Session start; the fork's connector turns down through a rounder corner on the map, and its turn
  is rounded on the minimap too.
- Token counts say what they count: a turn shows how many tokens Claude wrote in it ("33k written"),
  and the Context strip how much Claude read ("96k in context"), so the two no longer look alike. Each
  turn's card shows its context total in its top right.
- Dragging the map past its edge gives a little, up to 64px, and eases back when you let go, so the
  map feels movable even when the whole family fits the view.
- The resume and fork commands use the panel's full width, with a clipboard in each box's top right that
  copies the command in one click (a tick says it worked) instead of a separate Copy button.
- The session panel's "Forks off it" comes after Files changed and folds like the other sections; folded,
  it says how many forks are likely redos and how many ended on a question.
- On the Context strip, hovering or clicking works anywhere in a bar's column, which shades while you're
  over it, so short bars are as easy to reach as tall ones.

### Fixed

- A map card's branch chip no longer runs off the card: a session that moved through more than two
  branches shows where it started and ended ("a → … → z", the full chain on hover), and a long branch
  name is cut with "…".
- The Context readout's change always adds up with the sizes it shows (317k + 93k = 410k). Each was
  rounded on its own, which put about one readout in four off by 1k.
- The Context section's "Started at" is the session's first call, not the end of its first turn, and
  turn 1's bar shows its growth from that first call.

## [0.4.0] - 2026-12-16

The turn view reads as a conversation: Claude's replies sit beside your prompts, each turn is a card,
and the session panel shows what changed, how full the context got, and folds what you don't need.

### Added

- Claude's reply under each prompt in the turn view, two lines at first, and how many tool calls each
  turn made. Your prompt sits in a "You" bubble, cut at 10 lines. A cut bubble opens when you click it
  or its "See more"; text hindsight cut at 4,000 characters says so on its own line.
- Each turn is a card holding your prompt, Claude's reply and what changed. Hovering a turn deepens its
  card; hovering a bubble outlines it in the speaker's colour.
- When a session ends on Claude's question, its last reply shows how it started and the question
  itself, in one bubble; expanded, the whole message in order.
- Drag on the turn view's minimap to scroll through the turns.
- Files changed marks files a turn created as "new", shows on every file how many turns changed it, and
  lists files outside the session's folder apart. Long paths are cut in the middle, so the file name
  stays visible; "+N more" opens the rest of the list.
- A Context section in the session panel: how full the context was at each turn (at each call, for
  sessions of 5 turns or fewer), where it compacted, its fullest, where it started and where it ended.
  Hovering a bar reads out its size and change and marks its turn on the minimap; clicking it goes to
  that turn.
- How it went, Context and Files changed fold, keep a one-line summary when folded, and stay as you
  left them.
- `hindsight json --session <id>`: each turn carries `reply`, `replyTruncated`, `toolCalls`, `created`,
  `context` and `contextByCall`. Additive; the data contract stays at version 1.

### Changed

- Zooming in and out of a session is calmer: a plain sheet with a soft shadow grows from the session's
  column instead of a coral frame, a little quicker, and it fades as it lands on the way back.
- The session panel's first line shows the tokens Claude wrote, with the dates on their own line, and
  How it went shows about 6 lines, with "+N more" for the rest.
- The session panel is wider on wide windows (330 to 460px, growing with the window).
- The turn view's minimap fills the height of its strip.
- In the panel's list of turns, a turn's marks (kept, commits, pushes, rewound) sit on their own line
  under its prompt, so they no longer narrow every prompt in the list.

### Fixed

- Clicking the turn view's minimap below the last turn now scrolls to the end instead of doing nothing.
- The turn view's minimap no longer runs past the bottom of its strip after you switch sessions or its
  caption changes.

## [0.3.2] - 2026-12-14

Running `/hindsight:lookback` again reuses the view that's already open.

### Fixed

- Running `/hindsight:lookback` again while hindsight is running opens the running view on the
  session instead of starting a second server ([#13](https://github.com/J-HernandezInzunza/hindsight/issues/13)).

## [0.3.1] - 2026-12-14

A small fix to the session list's filters.

### Changed

- Under the Forks and Redo forks filters, a fork's parent session is no longer dimmed in the session
  list. It can't be a fork itself, so dimming it said nothing; other filters still dim what didn't match.

## [0.3.0] - 2026-12-14

The map and the panel are rebuilt: the map shows how each session started and where it ended, and the
panel reads whatever you click.

### Added

- A first-prompt card at the top of each session's column, and the last exchange on the outcome card:
  your last prompt and the start of Claude's reply (coral when Claude asked a question).
- The panel follows the card you click: the full first prompt; a turns card's prompts, with rewound
  prompts struck through where they were discarded, compactions with context tokens, and files
  changed; or the last exchange in full. A fork's first card shows how it split from its parent and the
  other forks at that split.
- Click Session start, a fork's pill or a rail row to see the whole session as a story: rewinds,
  compactions, forks left, pushes and how it ended.
- The turn view's header says what the session is (fork, likely redo or continuation, and after which
  turn) and counts its forks, rewinds and compactions; on the right, its turns, span and how it ended.
- Hovering any row of the turn view shows its spot on the minimap: turns, forks, rewinds,
  compactions, the continuation, and the session's start and end.
- A session that ended on Claude's question ends on a coral "?" in the turn view and on the minimap.
- Resume and Fork again also come in a form that starts from where the session ended: its folder, or,
  for a session in a Claude worktree, `claude --worktree <name> --resume <id>` from the main checkout.
- The view teaches its shortcuts: the first few times you click a card, a tip says double-click opens
  the session's turns and Esc comes back, and the panel's Zoom buttons show their shortcuts.
- A dot grid on the map that moves as you drag and scale.
- `last.reply` in the index and `lastReply` in session detail (data contract, still version 1).

### Changed

- Forks carry a "Fork" or "↻ Redo fork" pill on their first card instead of a line of text.
- Clicking a card outlines only that card; the connectors show its path back to the start.
- Cards at the same depth line up in rows across columns.
- Double-clicking a card opens the turn view at that card's turns; double-clicking Session start or a
  fork's pill opens it at the top. The session's column grows into the turn view and shrinks back on
  the way out, instead of a fade.
- A session with no name of its own is called by its branch (when that isn't main, master, trunk,
  develop or dev), else "Untitled" with when it started, instead of its first prompt; a fork with no
  name is still called by its first prompt, which is what it tried. Search still finds sessions by
  their first prompt.
- The minimap's on-screen band includes the session's start and end when they're on screen.
- The turn view's line starts at Session start and stops at the session's end, or where it continued
  in a new session.

### Fixed

- The config folder in the header uses the free width at the right edge, is cut at its start so its
  end stays readable, and copies itself when clicked
  ([#14](https://github.com/J-HernandezInzunza/hindsight/issues/14)).

## [0.2.0] - 2026-12-11

### Added

- Search and filters in the rail: search by session or project name, and filter for forks, redo
  forks, rewinds, compactions and sessions left on a question, with a count for each.
- A minimap in the turn view: the whole family on one map, with the path to the session you're in,
  the turns on screen and the turn under the pointer. A strip beside the turns on wide windows
  (drag its edge to resize), a map in the header on narrower ones. Click a session on it to open it.
- Drag the timeline to move around, and scale it from 50% to 150% (Ctrl+scroll, pinch, or the
  − 100% + control).
- Browser Back and Forward step through what you looked at: the selected session, the turn view and
  comparisons, each with its scroll position. The URL keeps the turn view, so a reload reopens it.
- Double-click a card to open its turns.
- Single-turn sessions on their own are hidden by default, so the rail opens on the sessions worth a
  look. The header says how many are hidden, with a button to show them. The session the view opened
  on is never hidden, and a one-turn fork still shows as part of its family.
- `npm run screenshots` retakes the README images, now including the turn view with its minimap.
  CI warns when a change to the view comes without them.

### Changed

- The command that opens the view is now `/hindsight:lookback` (it was `/hindsight:hindsight`): look
  back at your sessions in hindsight.
- The page fills the window; the rail, timeline and detail panel each scroll on their own. On medium
  widths the rail and timeline fill the window and the detail panel sits below.
- Hovering a card highlights its whole path back to the start, and a click selects that path.
- Fork rows across columns line up, outcome cards fit their content, and the page uses the full
  width of large screens.
- In the turn view, a fork's marker matches the timeline's coral, Compare sits inside it, and the
  list starts with a "Session start" row. Back to turns returns to where you were.
- Format warnings open in a dialog.

### Fixed

- In families three or more forks deep, the deepest forks' connecting lines were cut off.
- Long session names in the detail panel's breadcrumb ran over each other.

## [0.1.0] - 2026-12-11

First release.

### Added

- Claude Code plugin: `/hindsight:hindsight` opens a local view of your sessions on the one you ran it
  from. A project rail, a split timeline per family of sessions (forks branch right where they split),
  a detail panel, a turn-by-turn zoom with rewinds and compactions marked, and side-by-side compare for
  redo forks and rewinds. Light and dark.
- The server runs on `127.0.0.1` only, answers only with a random token from the URL it opens, and
  stops 15 minutes after the page closes or after 12 hours. It reads your sessions as it starts and
  prints how long that took.
- `/hindsight:doctor` (`hindsight doctor`): versions, config dir, session count, read time and format
  warnings, safe to paste into an issue (no prompts).
- `hindsight json [--session <id>]` prints the data the view reads, described in
  [docs/data-contract.md](docs/data-contract.md): active path, turns, forks, rewinds, compactions,
  continuations and redo matching.
- Windows paths: edited files inside the working directory are shown relative to it.
- Requires Node 24 or later, with a clear message on older Node.

[Unreleased]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.7.0...HEAD
[0.7.0]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.3.2...v0.4.0
[0.3.2]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/J-HernandezInzunza/hindsight/releases/tag/v0.1.0
: every call's total and what it added; session detail gains
  `start` (see docs/data-contract.md).

## [0.7.0] - 2026-12-18

### Added

- A theme button at the header's top right: System, Light or Dark, its icon showing which. The choice is kept in
  the browser and applied before the page paints.

### Fixed

- With filters on, a red line showed beside the first filter pill in the rail, and the pills were indented. The
  turn view's row of fork pills shared their class name.
- Clicking a turn that matched a search, in the turn view, showed the search preview in the panel instead of the turn.
- The green buttons (Zoom out, Back, Open this turn, Zoom into turns) didn't change on hover. They lighten now, and
  darken while pressed.
- A thin line showed between a search group's heading and its first result when that result was selected.
- The page opened blank for as long as reading your sessions took (a few seconds with hundreds of them). It now
  appears at once under a frosted loading layer, the logo drawing itself, which clears when your sessions are read.
  Reading runs off the server's main thread, so the page is never held up by it.

### Changed

- What you select is blue, and the path to it is coral: the line from Session start through every session and fork
  on the way, with a coral border on each card and pill it passes through. Failures stay berry, so a selection never
  looks like an error. The focus ring, a picked turn and the turn a search opened are blue too.
- Pointing at something on the map draws one dashed blue frame around everything a click would select: a session's
  pill, card and outcome card together, or an outcome card alone. A fork's card in the turn view hovers blue too.
- A read is reported as slow past 4 seconds (it was 3.5), and the note says what hindsight aims for: "(<4.0 s)".
- The logo in the page's header is as tall as the name and the summary beside it.
- The panel opens the same way for everything you select, in fewer lines: one line saying what it is ("Session",
  "Fork" or "Continuation", and the tokens Claude wrote) with when it ran in a chip at its end, then its name and
  the zoom button. The name keeps two lines' room, so the button stays put. Its turns are left to the map's card
  and the turn view.
- A search result's preview and a turn's panel open the same way too, so nothing above the button moves from
  result to result or when you open one. Opening a result now shows that turn in the panel, not the whole session.
- A search result's preview shows only where the words matched: the prompt, Claude's reply or the files that hold
  them, as the same bubbles as the rest of the panel. A bubble starts at four lines and, when the match is further
  in, opens scrolled to it.
- A turn's panel shows Claude's reply as well as your prompt, in the same bubbles, with the words you searched for
  marked.
- Stepping through a session's matches with ‹ › shows each turn in the panel as you go. The turn panel's way back
  is "Session overview", which says under it that it also ends the search; its up and down buttons are gone.
- The panel crossfades whenever what it shows changes: selecting on the map, clicking a search result, stepping
  through matches, picking a turn, going back.
- A session's last exchange has a heading, "Last exchange" or "Left on a question", and starts short: two lines of
  your prompt and four of Claude's reply, with See more for the rest. A question at the end of a cut reply stays in
  view.
- The panel's sections read as sections: a divider above each, a larger chevron that turns as a section folds, and
  the whole heading row as the place to click. The rail's projects use the same chevron. The Context chart's caption
  marks which bar is the fullest.
- "You" and "Claude" look the same wherever a prompt or a reply is quoted: on the map's outcome cards, in the turn
  view, search, and the panel. The last exchange in the panel shows them as bubbles, like the rest of a conversation.

## [0.6.0] - 2026-12-18

### Added

- Pick a turn: click a turn in the turn view, or a row in a session's Turns list, and the panel shows that turn:
  its tokens, tool calls by tool (with how many failed), the files it edited and read, how full the context
  was at each call, and what went wrong. ↑ and ↓ step through turns; "← Whole session" goes back.
- Rough patches: calls that failed, calls you declined, calls a hook, auto mode or a permission rule
  blocked, and times you stopped Claude. They show as chips on the map's cards, in a session's panel next to
  its rewinds, and in a turn's panel with the command that failed.
- A session's panel lists its turns, with the start of Claude's reply under each prompt and a row where each
  fork left it.
- A fork's panel shows how it split, as a thread: what you said and what Claude replied at the turn it split
  after, then each way side by side, what you sent next and how long after, and how each way ended. Other forks
  at the same split are listed with when.
- Pointing at a session's name in the panel highlights that session on the map.
- In the turn view, the forks that left after a turn branch off the line as on the map: a dot, a pill and a card
  for each, side by side; past four, a row of pills that each open their card.
- Session detail (`hindsight json --session`) gives each turn `tools`, `failed`, `stopped` and `read`
  (see the data contract).

### Changed

- Each session is one card on the map, with its line running through it: the header sits on the line, and
  each fork leaves from a dot at the turn it split after, so no line crosses a card. A card no fork leaves is
  just its header; a long session packs its turns closer. Clicking a card shows the whole session.
- The map no longer gives a session's first prompt a card of its own: its card starts at turn 1.
  Cards no longer carry a branch chip or a "latest" chip; branches show in the turn view and the panel.
- The panel's "Prompts" section is now "Turns": it sits near the end of a session's panel and starts folded,
  folds its middle behind "+N more" (keeping the rows where forks left), and clamps each prompt to two lines.
- The session panel keeps its title when you zoom in, so only its button changes; "Last active" moved to the
  turn view's header, beside how the session ended.
- The turn view's and search's headers share one layout: the way back beside where the session came from and
  its name, its facts under them ("? Left on a question" next to what the session is), and Collapse all at the
  top right in both, so switching between them moves nothing. The path to a deep fork keeps its parent and folds
  the sessions between behind a "…" you can open.
- Every action button looks the same: one height, its arrow and key as icons, and the faster way on a second
  line ("or double-click it on the map", "or press Esc").
- Pointing at a session's card or its pill lights both, on the map and in the turn view.
- The last-active panel has its Zoom button under the heading, like the other panels.
- Colours mean one thing each. Coral is what you selected, the path to it, and where things split. What
  went wrong (failed, declined, blocked or stopped calls, rewinds, context going down) is berry, with a "!"
  on its chips; Claude's questions are violet; "See more" and similar links are green. A fork's marker in
  the turn view no longer looks like an alarm.
- Compare side by side shows each turn's rough patches and how each way ended (left on a question, or
  Claude's last words), underlines the words that differ instead of filling them, keeps the column's full
  name (cut with "…" only when it must be), and a turn's number opens that turn.

### Fixed

- The turn view's header cut the path and the title short on narrow windows, hid a deep fork's parent, and a
  click on its "…" went to the wrong session (#40).
- The line in the turn view broke between two markers in a row.

## [0.5.0] - 2026-12-17

### Added

- Search every session: type in the rail's search box and hindsight finds the turns where your prompt,
  Claude's reply or an edited file holds every word you typed. Put a word or phrase in "quotes" to
  match whole words only: `"pay"` finds "Apple Pay" but not "payment", and a quoted phrase is found
  across a line break. The results replace the map, grouped by session, with the words marked; click
  one to read the turn in the panel, double-click to open it in its session, and Back returns to the
  results. Esc goes back to the map and keeps your search. Rewound prompts are found too, marked as
  rewound.
- Each result shows every place its words appear in the turn, not just the first: up to three on the
  card, each marked You, Claude or File, with "+N more places" for the rest, and how many matches the
  turn holds. The panel lists them all; click one to open the turn at that match. Within a session,
  results read top to bottom. Each session's results sit under a tinted header that folds them, with
  Collapse all (and Expand all) in the results header, where the turn view has its own. The results
  header is laid out like the turn view's: "← Back" (or Esc) on the left, your query as the title, and
  the counts on the right.
- A turn shows what Claude wrote before its last message, folded under your prompt ("5 earlier messages
  from Claude"). Opened, each is a small bubble, and a long list scrolls inside the card. During a
  search the fold says how many matches it holds, and opens by itself when you step to one.
- "Collapse all" in the turn view's header folds every bubble, full text and list of earlier messages
  you opened. It shows only while something is open.
- While you read a turn a result opened, a strip says which of the session's matches it is, steps
  through them top to bottom, goes back to the results, or ends the search and leaves you where you are.
  On the map, the rail says how many turns matched, with a link back to the results.
- Text past the 4,000-character cut: a cut prompt or reply offers "Show the full prompt" (or reply), which
  loads the rest into a scroll area inside the bubble. Opening a search result loads it on its own for
  any matching turn with matches past the cut, so every match is counted and you land on yours; the
  panel says how far in the match is. Texts over 500,000 characters aren't loaded; hindsight says where
  they are in the transcript instead.
- `hindsight json --search <query>` and `/api/search` return the same results as JSON (each with its
  match count and places), and
  `/api/text/<session>/<turn>` returns a turn's full text (see the data contract).
- A logo: a lowercase h whose stem is a session and whose arch is a fork leaving it at the coral split
  dot. It's the page's favicon, sits beside the name in the header, and heads the README.

### Changed

- The rail keeps the row under your pointer in place when it redraws, for example when you clear a
  search or a project moves up because one of its sessions is active, so your next click lands where you
  aimed it.
- Compact headers: the turn view's header is two rows (the way back, the title, Collapse all; then what
  the session is, and whether it was left on a question), and the results header is one row. The
  session's turns, dates and last active moved to the top of the panel, which now opens the same way on
  the map and zoomed in. On narrow windows the minimap in the header is shorter.
- The map's reading notes (how to read it, and what Redo, Rewind and Compacted mean) moved behind a "?"
  beside the scale buttons, so the map fills the whole column like the other views. The minimap's
  legend no longer explains the fork split, which the map makes plain.
- The header: the logo beside the name, the summary on the line under it, and the config folder on
  the right, on the summary's line. As tall as before on a wide window, and shorter where it used to
  wrap.
- A fork's pill floats between the split and the fork's first card, with a line into it and out of it,
  like Session start; the fork's connector turns down through a rounder corner on the map, and its turn
  is rounded on the minimap too.
- Token counts say what they count: a turn shows how many tokens Claude wrote in it ("33k written"),
  and the Context strip how much Claude read ("96k in context"), so the two no longer look alike. Each
  turn's card shows its context total in its top right.
- Dragging the map past its edge gives a little, up to 64px, and eases back when you let go, so the
  map feels movable even when the whole family fits the view.
- The resume and fork commands use the panel's full width, with a clipboard in each box's top right that
  copies the command in one click (a tick says it worked) instead of a separate Copy button.
- The session panel's "Forks off it" comes after Files changed and folds like the other sections; folded,
  it says how many forks are likely redos and how many ended on a question.
- On the Context strip, hovering or clicking works anywhere in a bar's column, which shades while you're
  over it, so short bars are as easy to reach as tall ones.

### Fixed

- A map card's branch chip no longer runs off the card: a session that moved through more than two
  branches shows where it started and ended ("a → … → z", the full chain on hover), and a long branch
  name is cut with "…".
- The Context readout's change always adds up with the sizes it shows (317k + 93k = 410k). Each was
  rounded on its own, which put about one readout in four off by 1k.
- The Context section's "Started at" is the session's first call, not the end of its first turn, and
  turn 1's bar shows its growth from that first call.

## [0.4.0] - 2026-12-16

The turn view reads as a conversation: Claude's replies sit beside your prompts, each turn is a card,
and the session panel shows what changed, how full the context got, and folds what you don't need.

### Added

- Claude's reply under each prompt in the turn view, two lines at first, and how many tool calls each
  turn made. Your prompt sits in a "You" bubble, cut at 10 lines. A cut bubble opens when you click it
  or its "See more"; text hindsight cut at 4,000 characters says so on its own line.
- Each turn is a card holding your prompt, Claude's reply and what changed. Hovering a turn deepens its
  card; hovering a bubble outlines it in the speaker's colour.
- When a session ends on Claude's question, its last reply shows how it started and the question
  itself, in one bubble; expanded, the whole message in order.
- Drag on the turn view's minimap to scroll through the turns.
- Files changed marks files a turn created as "new", shows on every file how many turns changed it, and
  lists files outside the session's folder apart. Long paths are cut in the middle, so the file name
  stays visible; "+N more" opens the rest of the list.
- A Context section in the session panel: how full the context was at each turn (at each call, for
  sessions of 5 turns or fewer), where it compacted, its fullest, where it started and where it ended.
  Hovering a bar reads out its size and change and marks its turn on the minimap; clicking it goes to
  that turn.
- How it went, Context and Files changed fold, keep a one-line summary when folded, and stay as you
  left them.
- `hindsight json --session <id>`: each turn carries `reply`, `replyTruncated`, `toolCalls`, `created`,
  `context` and `contextByCall`. Additive; the data contract stays at version 1.

### Changed

- Zooming in and out of a session is calmer: a plain sheet with a soft shadow grows from the session's
  column instead of a coral frame, a little quicker, and it fades as it lands on the way back.
- The session panel's first line shows the tokens Claude wrote, with the dates on their own line, and
  How it went shows about 6 lines, with "+N more" for the rest.
- The session panel is wider on wide windows (330 to 460px, growing with the window).
- The turn view's minimap fills the height of its strip.
- In the panel's list of turns, a turn's marks (kept, commits, pushes, rewound) sit on their own line
  under its prompt, so they no longer narrow every prompt in the list.

### Fixed

- Clicking the turn view's minimap below the last turn now scrolls to the end instead of doing nothing.
- The turn view's minimap no longer runs past the bottom of its strip after you switch sessions or its
  caption changes.

## [0.3.2] - 2026-12-14

Running `/hindsight:lookback` again reuses the view that's already open.

### Fixed

- Running `/hindsight:lookback` again while hindsight is running opens the running view on the
  session instead of starting a second server ([#13](https://github.com/J-HernandezInzunza/hindsight/issues/13)).

## [0.3.1] - 2026-12-14

A small fix to the session list's filters.

### Changed

- Under the Forks and Redo forks filters, a fork's parent session is no longer dimmed in the session
  list. It can't be a fork itself, so dimming it said nothing; other filters still dim what didn't match.

## [0.3.0] - 2026-12-14

The map and the panel are rebuilt: the map shows how each session started and where it ended, and the
panel reads whatever you click.

### Added

- A first-prompt card at the top of each session's column, and the last exchange on the outcome card:
  your last prompt and the start of Claude's reply (coral when Claude asked a question).
- The panel follows the card you click: the full first prompt; a turns card's prompts, with rewound
  prompts struck through where they were discarded, compactions with context tokens, and files
  changed; or the last exchange in full. A fork's first card shows how it split from its parent and the
  other forks at that split.
- Click Session start, a fork's pill or a rail row to see the whole session as a story: rewinds,
  compactions, forks left, pushes and how it ended.
- The turn view's header says what the session is (fork, likely redo or continuation, and after which
  turn) and counts its forks, rewinds and compactions; on the right, its turns, span and how it ended.
- Hovering any row of the turn view shows its spot on the minimap: turns, forks, rewinds,
  compactions, the continuation, and the session's start and end.
- A session that ended on Claude's question ends on a coral "?" in the turn view and on the minimap.
- Resume and Fork again also come in a form that starts from where the session ended: its folder, or,
  for a session in a Claude worktree, `claude --worktree <name> --resume <id>` from the main checkout.
- The view teaches its shortcuts: the first few times you click a card, a tip says double-click opens
  the session's turns and Esc comes back, and the panel's Zoom buttons show their shortcuts.
- A dot grid on the map that moves as you drag and scale.
- `last.reply` in the index and `lastReply` in session detail (data contract, still version 1).

### Changed

- Forks carry a "Fork" or "↻ Redo fork" pill on their first card instead of a line of text.
- Clicking a card outlines only that card; the connectors show its path back to the start.
- Cards at the same depth line up in rows across columns.
- Double-clicking a card opens the turn view at that card's turns; double-clicking Session start or a
  fork's pill opens it at the top. The session's column grows into the turn view and shrinks back on
  the way out, instead of a fade.
- A session with no name of its own is called by its branch (when that isn't main, master, trunk,
  develop or dev), else "Untitled" with when it started, instead of its first prompt; a fork with no
  name is still called by its first prompt, which is what it tried. Search still finds sessions by
  their first prompt.
- The minimap's on-screen band includes the session's start and end when they're on screen.
- The turn view's line starts at Session start and stops at the session's end, or where it continued
  in a new session.

### Fixed

- The config folder in the header uses the free width at the right edge, is cut at its start so its
  end stays readable, and copies itself when clicked
  ([#14](https://github.com/J-HernandezInzunza/hindsight/issues/14)).

## [0.2.0] - 2026-12-11

### Added

- Search and filters in the rail: search by session or project name, and filter for forks, redo
  forks, rewinds, compactions and sessions left on a question, with a count for each.
- A minimap in the turn view: the whole family on one map, with the path to the session you're in,
  the turns on screen and the turn under the pointer. A strip beside the turns on wide windows
  (drag its edge to resize), a map in the header on narrower ones. Click a session on it to open it.
- Drag the timeline to move around, and scale it from 50% to 150% (Ctrl+scroll, pinch, or the
  − 100% + control).
- Browser Back and Forward step through what you looked at: the selected session, the turn view and
  comparisons, each with its scroll position. The URL keeps the turn view, so a reload reopens it.
- Double-click a card to open its turns.
- Single-turn sessions on their own are hidden by default, so the rail opens on the sessions worth a
  look. The header says how many are hidden, with a button to show them. The session the view opened
  on is never hidden, and a one-turn fork still shows as part of its family.
- `npm run screenshots` retakes the README images, now including the turn view with its minimap.
  CI warns when a change to the view comes without them.

### Changed

- The command that opens the view is now `/hindsight:lookback` (it was `/hindsight:hindsight`): look
  back at your sessions in hindsight.
- The page fills the window; the rail, timeline and detail panel each scroll on their own. On medium
  widths the rail and timeline fill the window and the detail panel sits below.
- Hovering a card highlights its whole path back to the start, and a click selects that path.
- Fork rows across columns line up, outcome cards fit their content, and the page uses the full
  width of large screens.
- In the turn view, a fork's marker matches the timeline's coral, Compare sits inside it, and the
  list starts with a "Session start" row. Back to turns returns to where you were.
- Format warnings open in a dialog.

### Fixed

- In families three or more forks deep, the deepest forks' connecting lines were cut off.
- Long session names in the detail panel's breadcrumb ran over each other.

## [0.1.0] - 2026-12-11

First release.

### Added

- Claude Code plugin: `/hindsight:hindsight` opens a local view of your sessions on the one you ran it
  from. A project rail, a split timeline per family of sessions (forks branch right where they split),
  a detail panel, a turn-by-turn zoom with rewinds and compactions marked, and side-by-side compare for
  redo forks and rewinds. Light and dark.
- The server runs on `127.0.0.1` only, answers only with a random token from the URL it opens, and
  stops 15 minutes after the page closes or after 12 hours. It reads your sessions as it starts and
  prints how long that took.
- `/hindsight:doctor` (`hindsight doctor`): versions, config dir, session count, read time and format
  warnings, safe to paste into an issue (no prompts).
- `hindsight json [--session <id>]` prints the data the view reads, described in
  [docs/data-contract.md](docs/data-contract.md): active path, turns, forks, rewinds, compactions,
  continuations and redo matching.
- Windows paths: edited files inside the working directory are shown relative to it.
- Requires Node 24 or later, with a clear message on older Node.

[Unreleased]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.7.0...HEAD
[0.7.0]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.3.2...v0.4.0
[0.3.2]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/J-HernandezInzunza/hindsight/releases/tag/v0.1.0
