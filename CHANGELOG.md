# Changelog

Notable changes to hindsight. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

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

[Unreleased]: https://github.com/J-HernandezInzunza/hindsight/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/J-HernandezInzunza/hindsight/releases/tag/v0.1.0
