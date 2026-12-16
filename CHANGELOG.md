# Changelog

Notable changes to hindsight. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- A logo: a lowercase h whose stem is a session and whose arch is a fork leaving it at the coral split
  dot. It's the page's favicon, sits beside the name in the header, and heads the README.

### Changed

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

[Unreleased]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.3.2...v0.4.0
[0.3.2]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/J-HernandezInzunza/hindsight/releases/tag/v0.1.0
