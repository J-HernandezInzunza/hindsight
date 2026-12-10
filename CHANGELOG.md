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
- CI on Node 22 and 24, on macOS, Linux and Windows.
