# <img src="docs/images/logo.svg" alt="" width="36" height="36" align="top"> hindsight

Your Claude Code history as a map. See which attempt worked, where it hit rough patches, and where the context blew up.

[![License: MIT](https://img.shields.io/github/license/J-HernandezInzunza/hindsight)](LICENSE)
[![Node 24+](https://img.shields.io/badge/node-%3E%3D24-brightgreen)](https://nodejs.org)
[![Sponsor](https://img.shields.io/badge/sponsor-%E2%99%A5-ea4aaa)](https://github.com/sponsors/J-HernandezInzunza)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/timeline-dark.png">
  <img alt="hindsight's map of a checkout redesign session and the two forks that left it after turn 2. Which attempt worked: the original went on to 4 commits and a push; a fork trying a single-page checkout made 1 commit; a redo fork wiring up Stripe Elements ended on Claude's question about 3-D Secure challenges, each shown on a Last active card under its line. The panel beside the map shows the session's rough patches, a rewound prompt and a failed npm test run, and its context, which peaked at 168k tokens with one compaction." src="docs/images/timeline-light.png">
</picture>

Claude Code lets you fork and rewind conversations, but `/resume` shows them as a flat list. hindsight
reads your local transcripts and draws every session and fork as a map.

- **Which attempt worked.** How each fork ended: commits, pushes, or a question Claude left you on. Compare a redo with the original, then copy the command to pick it back up.
- **Rough patches.** Rewound prompts, failed or blocked tool calls, and turns where you stopped Claude.
- **Where the context blew up.** How full it got each turn, and every compaction.

Use it to debug a session that went wrong, or walk a teammate through how you got there.

Local and read-only: nothing leaves your machine, and it spends no tokens.

## Try it

In Claude Code (2.1.275+, Node 24+). It's early, so expect rough edges:

```
/plugin install hindsight --marketplace J-HernandezInzunza/hindsight
/reload-plugins
/hindsight:lookback
```

The map opens in your browser, on the session you ran it from.

## A closer look

Search every prompt, reply and edited file across your sessions.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/search-dark.png">
  <img alt="hindsight searching for &quot;payment&quot;: seven matching turns in two sessions replace the map, grouped by session, each with the prompt, reply or file that matched and the word marked, a rewound prompt struck through. The panel previews the selected turn: its four matches, your prompt and Claude's reply where the word appears, and the files it edited." src="docs/images/search-light.png">
</picture>

Zoom into a session and read it turn by turn, with where it forked, rewound and compacted.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/turns-dark.png">
  <img alt="hindsight zoomed into a session's turns, read top to bottom: markers where two forks left it, a rewind showing the discarded prompt before the retry that replaced it, ordinary turns with their commits and files, and a compaction. A minimap on the right shows the family's three sessions." src="docs/images/turns-light.png">
</picture>

Zoom into a fork: the turns it shares with its parent fold away, and a likely redo can be compared side by side with the original.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/fork-dark.png">
  <img alt="hindsight zoomed into a redo fork: its two inherited turns folded away, a coral marker saying it split after turn 2 and redid turn 3 with an edited prompt, with a Compare side by side button, its own two turns, and an ending on Claude's question. The minimap shows the path back to the start in coral." src="docs/images/fork-light.png">
</picture>

See what Claude had in context at any call: what was loaded before your first prompt, then how your prompts, Claude's replies and the tools' results added up, call by call.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/context-dark.png">
  <img alt="hindsight's Context breakdown for a checkout redesign session at its last call: 31k tokens in context at the end of turn 6. An area chart over the whole session's 29 calls shows setup at the bottom, then layers for your prompts, Claude's text and tool calls, and file reads, climbing to a 168k peak, dropping where a manual compaction cleared the conversation, and rising a little in the last turn. Under it, the setup sent with every call (18k) and the conversation so far (13k): the compaction's summary, the files read since, your prompts and Claude's text, with what was new since the call before." src="docs/images/context-light.png">
</picture>

## Privacy and security

- **Local only.** It reads your transcripts on your machine and serves them on `127.0.0.1`, behind a random token. No telemetry, no network calls.
- **Read-only.** It never changes your transcripts or your Claude config. It shows `claude --resume` commands for you to copy.
- **No dependencies.** No third-party code runs.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## More

<details>
<summary>Install from a terminal, or an older Claude Code</summary>

```sh
claude plugin marketplace add J-HernandezInzunza/hindsight
claude plugin install hindsight@hindsight
```

</details>

<details>
<summary>Updating</summary>

Auto-update is off by default for marketplaces other than Anthropic's. To update, run:

```sh
claude plugin update hindsight@hindsight
```

It refreshes the hindsight marketplace and installs the new version. If it can't refresh (offline, for
example), run `claude plugin marketplace update hindsight` once it can, then update again.

To get updates automatically instead, open `/plugin` in Claude Code, go to **Marketplaces**, select
**hindsight** and turn on auto-update.

</details>

<details>
<summary>Uninstall</summary>

```sh
claude plugin uninstall hindsight@hindsight
claude plugin marketplace remove hindsight
```

hindsight leaves nothing else behind: it writes no files.

</details>

<details>
<summary>Troubleshooting</summary>

- **"hindsight needs Node 24 or later"**, or `node` not found: install Node 24 or later from
  [nodejs.org](https://nodejs.org). Claude Code's native installer doesn't include Node.
- **No browser opened**: open the URL Claude shows you.
- **The page says the server stopped**: run `/hindsight:lookback` again.
- **`/hindsight` is an unknown command**: plugin commands carry the plugin's name; use
  `/hindsight:lookback`.
- **Slow to load**: hindsight prints how long it took to read your sessions. If it notes that this was
  slow, please [open an issue](https://github.com/J-HernandezInzunza/hindsight/issues) with your session
  count.
- **Reporting a bug**: run `/hindsight:doctor` and paste its output: versions, config dir, session count
  and read time, with no prompts in it.

</details>

<details>
<summary>How it works</summary>

Claude Code's transcript format is internal and can change between releases. hindsight keeps all
knowledge of it in one module, and degrades to showing sessions without fork data rather than failing.

| File | What it holds |
|---|---|
| [docs/data-contract.md](docs/data-contract.md) | The JSON the extractor produces and every view reads |
| [docs/transcript-format.md](docs/transcript-format.md) | What hindsight reads from Claude Code's transcripts, and the traps |

</details>

<details>
<summary>Development</summary>

```sh
npm test               # node --test
npm run fixtures       # rebuild the synthetic fixtures in test/fixtures/
node src/cli.mjs serve [--no-open] [--session <id>] [--detach]   # start the view and open it
node src/cli.mjs json [--session <id> | --context <id> | --search <query>]  # print the data contract
node src/cli.mjs doctor                                           # versions, config dir, counts, read time
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the rules (one parser, read-only, synthetic data) and how to
add a fixture. Try the plugin from a clone with `claude --plugin-dir .`. Changes are listed in [CHANGELOG.md](CHANGELOG.md).

</details>

## Support hindsight

hindsight is free and open source. If it saves you time, you can
[leave a one-time tip or sponsor it monthly](https://github.com/sponsors/J-HernandezInzunza) on GitHub
(the **Sponsor** button at the top of this page).

## License

[MIT](LICENSE).
