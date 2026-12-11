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
- CI on Node 22 and 24, on macOS, Linux and Windows.
