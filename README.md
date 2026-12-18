# <img src="docs/images/logo.svg" alt="" width="36" height="36" align="top"> hindsight

See where your Claude Code sessions went: where they forked, rewound and compacted, and where they ended up.

[![License: MIT](https://img.shields.io/github/license/J-HernandezInzunza/hindsight)](LICENSE)
[![Node 24+](https://img.shields.io/badge/node-%3E%3D24-brightgreen)](https://nodejs.org)
[![Sponsor](https://img.shields.io/badge/sponsor-%E2%99%A5-ea4aaa)](https://github.com/sponsors/J-HernandezInzunza)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/timeline-dark.png">
  <img alt="hindsight showing a session that forked twice after its second turn: one fork tries a different approach, the other redoes turn 3 with an edited prompt. The panel beside it tells the selected session's whole story: the forks that left it, a rewound prompt and what replaced it, a compaction, the push it ended on, and how each fork ended." src="docs/images/timeline-light.png">
</picture>

Claude Code lets you fork a conversation (`/branch`, `--fork-session`) and rewind one (`/rewind`, Esc Esc).
The `/resume` picker shows forks as a flat list, often with identical names. hindsight reads your local
transcripts and draws each family of sessions as a top-to-bottom timeline: the parent runs down its
column, each fork leaves at the turn where it split and runs down its own, and you can zoom into any
session to read every turn, see where forks, rewinds and compactions happened, and compare a redo
against the original.

**Status: early development** (0.6.0). Expect rough edges; [issues](https://github.com/J-HernandezInzunza/hindsight/issues) are welcome.

## Install

In Claude Code (2.1.275 or later):

```
/plugin install hindsight --marketplace J-HernandezInzunza/hindsight
/reload-plugins
```

<details>
<summary>From a terminal, or an older Claude Code</summary>

```sh
claude plugin marketplace add J-HernandezInzunza/hindsight
claude plugin install hindsight@hindsight
```

</details>

## Usage

```
/hindsight:lookback
```

It starts a small server on `127.0.0.1` and opens the view in your browser, on the session you ran it
from. Pick any project or session from the rail on the left, or search it and filter for forks,
rewinds and compactions. The server stops on its own 15 minutes
after you close the page, and after 12 hours in any case; run the command again to reopen it.
Claude Code prints the server's process id if you want to stop it sooner.

Search finds any turn by what you typed, what Claude replied, or a file it edited, across every
session: type in the rail's search box and the matching turns replace the map, grouped by session, with
your words marked. Every word has to appear in the same turn; put a word or phrase in "quotes" to match
it as whole words. Click a result to read the turn in the panel, double-click to open it in its session.
It runs on your machine against your local transcripts, like the rest of hindsight, and spends no tokens.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/search-dark.png">
  <img alt="hindsight searching for &quot;payment&quot;: seven matching turns in two sessions replace the map, grouped by session, each with the prompt, reply or file that matched and the word marked, a rewound prompt struck through. The panel previews the selected turn: its four matches, your prompt and Claude's reply where the word appears, and the files it edited." src="docs/images/search-light.png">
</picture>

Click a session's card, Session start or a fork's pill for that session's whole story in the panel
beside the map: how it went, every turn, and where forks left it. Double-click to zoom into the session and read it turn by turn. The
minimap beside the turns shows where you are in the family: the path back to the start in coral, the
turns on screen, and where each fork split off.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/turns-dark.png">
  <img alt="hindsight zoomed into a session's turns, read top to bottom: markers where two forks left it, a rewind showing the discarded prompt before the retry that replaced it, ordinary turns with their commits and files, and a compaction. A minimap on the right shows the family's three sessions." src="docs/images/turns-light.png">
</picture>

Zoom into a fork and the turns it inherited fold away. The marker says where it split, and for a likely
redo, which prompt it redid; Compare side by side puts it next to the original.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/fork-dark.png">
  <img alt="hindsight zoomed into a redo fork: its two inherited turns folded away, a coral marker saying it split after turn 2 and redid turn 3 with an edited prompt, with a Compare side by side button, its own two turns, and an ending on Claude's question. The minimap shows the path back to the start in coral." src="docs/images/fork-light.png">
</picture>

To report a bug, run `/hindsight:doctor` and paste its output: versions, config dir, session count and
read time, with no prompts in it.

## Requirements

- Claude Code.
- Node 24 or later. No `npm install`: hindsight has no dependencies.
- A browser.
- macOS, Linux or Windows.

## Privacy and security

- **Local only.** Transcripts are read from `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR`) each time
  the page asks. The server binds to `127.0.0.1`, and its API answers only with the random token in the
  URL it opens. Nothing leaves your machine: no telemetry, no network calls.
- **Read-only.** It never edits your transcripts or anything else in your Claude config dir. It shows
  `claude --resume` and `--fork-session` commands for you to copy.
- **No dependencies.** No third-party code runs.

Tests and screenshots use synthetic sessions only. No real transcripts are in this repository. To report
a vulnerability, see [SECURITY.md](SECURITY.md).

## Updating

Auto-update is off by default for marketplaces other than Anthropic's. To update, run:

```sh
claude plugin update hindsight@hindsight
```

It refreshes the hindsight marketplace and installs the new version. If it can't refresh (offline, for
example), run `claude plugin marketplace update hindsight` once it can, then update again.

To get updates automatically instead, open `/plugin` in Claude Code, go to **Marketplaces**, select
**hindsight** and turn on auto-update.

## Uninstall

```sh
claude plugin uninstall hindsight@hindsight
claude plugin marketplace remove hindsight
```

hindsight leaves nothing else behind: it writes no files.

## Troubleshooting

- **"hindsight needs Node 24 or later"**, or `node` not found: install Node 24 or later from
  [nodejs.org](https://nodejs.org). Claude Code's native installer doesn't include Node.
- **No browser opened**: open the URL Claude shows you.
- **The page says the server stopped**: run `/hindsight:lookback` again.
- **`/hindsight` is an unknown command**: plugin commands carry the plugin's name; use
  `/hindsight:lookback`.
- **Slow to load**: hindsight prints how long it took to read your sessions. If it notes that this was
  slow, please [open an issue](https://github.com/J-HernandezInzunza/hindsight/issues) with your session
  count.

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
node src/cli.mjs serve [--no-open] [--session <id>] [--detach]   # start the view and open it
node src/cli.mjs json [--session <id> | --search <query>]        # print the data contract
node src/cli.mjs doctor                                           # versions, config dir, counts, read time
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the rules (one parser, read-only, synthetic data) and how to
add a fixture. Try the plugin from a clone with `claude --plugin-dir .`. Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Support hindsight

hindsight is free and open source. If it saves you time, you can
[leave a one-time tip or sponsor it monthly](https://github.com/sponsors/J-HernandezInzunza) on GitHub
(the **Sponsor** button at the top of this page).

## License

[MIT](LICENSE).
