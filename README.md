# hindsight

See where your Claude Code sessions forked, why, and what each line did.

Claude Code lets you fork a conversation (`/branch`, `--fork-session`) and rewind one (`/rewind`, Esc Esc).
The `/resume` picker shows forks as a flat list, often with identical names. hindsight reads your local
transcripts and draws each family of sessions as a top-to-bottom timeline: the parent runs down its
column, each fork leaves at the turn where it split and runs down its own, and you can zoom into any
session to read every turn, see where forks, rewinds and compactions happened, and compare a redo against the original.

**Status: early development.** Not usable yet.

## How it works

- A **Claude Code plugin** with one command that starts a small local server and opens the view in your
  browser.
- **Local only.** Transcripts are read from `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR`) each time
  the page asks. The server binds to `127.0.0.1`. Nothing leaves your machine: no telemetry, no network
  calls.
- **Read-only.** It never edits your transcripts. It shows `claude --resume` and `--fork-session`
  commands for you to copy.
- **Node 18+, zero dependencies.** No `npm install`.

Claude Code's transcript format is internal and can change between releases. hindsight keeps all
knowledge of it in one module, and degrades to showing sessions without fork data rather than failing.

Tests and screenshots use synthetic sessions only. No real transcripts are in this repository.

## Docs

| File | What it holds |
|---|---|
| [docs/data-contract.md](docs/data-contract.md) | The JSON the extractor produces and every view reads |
| [docs/transcript-format.md](docs/transcript-format.md) | What hindsight reads from Claude Code's transcripts, and the traps |

## Development

```
npm test               # node --test
npm run fixtures       # rebuild the synthetic fixtures in test/fixtures/
node bin/hindsight.mjs json [--session <id>]   # print the data contract for your config dir
```

## License

MIT.
