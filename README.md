# hindsight

See where your Claude Code sessions forked, why, and what each line did.

[![License: MIT](https://img.shields.io/github/license/J-HernandezInzunza/hindsight)](LICENSE)
[![Node 22+](https://img.shields.io/badge/node-%3E%3D22-brightgreen)](https://nodejs.org)
[![Sponsor](https://img.shields.io/badge/sponsor-%E2%99%A5-ea4aaa)](https://github.com/sponsors/J-HernandezInzunza)

Claude Code lets you fork a conversation (`/branch`, `--fork-session`) and rewind one (`/rewind`, Esc Esc).
The `/resume` picker shows forks as a flat list, often with identical names. hindsight reads your local
transcripts and draws each family of sessions as a top-to-bottom timeline: the parent runs down its
column, each fork leaves at the turn where it split and runs down its own, and you can zoom into any
session to read every turn, see where forks, rewinds and compactions happened, and compare a redo
against the original.

**Status: early development.** The parser and the view work from a clone (`node bin/hindsight.mjs serve`);
the Claude Code plugin is next.

## Install

Coming with the first release, as a Claude Code plugin.

## Usage

Coming with the first release: one command that starts a small local server and opens the view in your
browser.

## Requirements

- Claude Code.
- Node 22 or later. No `npm install`: hindsight has no dependencies.
- A browser.
- macOS, Linux or Windows.

## Privacy and security

- **Local only.** Transcripts are read from `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR`) each time
  the page asks. The server binds to `127.0.0.1`. Nothing leaves your machine: no telemetry, no network
  calls.
- **Read-only.** It never edits your transcripts or anything else in your Claude config dir. It shows
  `claude --resume` and `--fork-session` commands for you to copy.
- **No dependencies.** No third-party code runs.

Tests and screenshots use synthetic sessions only. No real transcripts are in this repository. To report
a vulnerability, see [SECURITY.md](SECURITY.md).

## How it works

Claude Code's transcript format is internal and can change between releases. hindsight keeps all
knowledge of it in one module, and degrades to showing sessions without fork data rather than failing.

| File | What it holds |
|---|---|
| [docs/data-contract.md](docs/data-contract.md) | The JSON the extractor produces and every view reads |
| [docs/transcript-format.md](docs/transcript-format.md) | What hindsight reads from Claude Code's transcripts, and the traps |

## Development

```sh
npm test               # node --test
npm run fixtures       # rebuild the synthetic fixtures in test/fixtures/
node bin/hindsight.mjs serve [--no-open]       # start the view on 127.0.0.1 and open it
node bin/hindsight.mjs json [--session <id>]   # print the data contract for your config dir
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the rules (one parser, read-only, synthetic data) and how to
add a fixture. Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Support hindsight

hindsight is free and open source. If it saves you time, you can
[leave a one-time tip or sponsor it monthly](https://github.com/sponsors/J-HernandezInzunza) on GitHub
(the **Sponsor** button at the top of this page).

## License

[MIT](LICENSE).
