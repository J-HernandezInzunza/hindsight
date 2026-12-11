# Changelog

Notable changes to hindsight. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Transcript parser and extractor: active path, turns, forks, rewinds, compactions, continuations and
  redo matching, as JSON described in [docs/data-contract.md](docs/data-contract.md).
- `hindsight json [--session <id>]` prints that JSON for your config dir.
- Synthetic transcript fixtures for every case in [docs/transcript-format.md](docs/transcript-format.md),
  built by a generator.
- `hindsight serve`: a local view of your sessions on `127.0.0.1`. A project rail, a split timeline per
  family of sessions (forks branch right where they split), a detail panel, a turn-by-turn zoom with
  rewinds and compactions marked, and side-by-side compare for redo forks and rewinds. Light and dark.
  It reads your sessions as it starts and prints how long that took.
- Claude Code plugin: `/hindsight:hindsight` opens the view on the session you ran it from. The server
  runs detached, and stops 15 minutes after the page closes or after 12 hours.
- Requires Node 24 or later, with a clear message on older Node. Node 22 reaches end of life on
  2027-04-30.
- `/hindsight:doctor` (`hindsight doctor`): versions, config dir, session count, read time and format
  warnings, safe to paste into an issue (no prompts).
- The server's API answers only with a random token from the URL it opens, so other users and processes
  on the same machine can't read your sessions.
- CI on Node 24 and 26, on macOS, Linux and Windows, and `claude plugin validate --strict`.

### Changed

- The CLI moved from `bin/hindsight.mjs` to `src/cli.mjs`, so the plugin puts nothing on Claude's `PATH`.
- The server's idle timer counts only requests it serves; refused requests no longer keep it running.

### Fixed

- Timeline cards with many chips no longer clip their last row.
- Windows: edited files inside the working directory are shown relative to it (backslashes, forward
  slashes and either drive-letter case).
