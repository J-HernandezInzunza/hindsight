# <img src="docs/images/logo.svg" alt="" width="36" height="36" align="top"> hindsight

Your Claude Code history as a map. See which attempt worked, where it hit rough patches, and where the context blew up.

[![License: MIT](https://img.shields.io/github/license/J-HernandezInzunza/hindsight)](LICENSE)
[![Node 24+](https://img.shields.io/badge/node-%3E%3D24-brightgreen)](https://nodejs.org)
[![Sponsor](https://img.shields.io/badge/sponsor-%E2%99%A5-ea4aaa)](https://github.com/sponsors/J-HernandezInzunza)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/timeline-dark.png">
  <img alt="hindsight's map of a session fixing a double charge on payment retry, and the two forks that left it after turn 2, when the bug was reproduced. Which attempt worked: the original carried on and got stuck, with a rewind, 4 failed calls, a compaction and a stop, and no commits; a fork putting a lock around the charge ended on Claude's question about Redis on the preview deploys; a fork sending an idempotency key with each charge ran 4 turns to 2 commits, a push and a pull request. The panel lists the original's rough patches in order: failed test runs, a rewound &quot;Skip those three for now&quot;, two more failed runs, and the turn where you stopped Claude." src="docs/images/timeline-light.png">
</picture>

Claude Code lets you fork and rewind conversations, but `/resume` shows them as a flat list. hindsight
reads your local transcripts and draws every session and fork as a map.

- **Which attempt worked.** How each fork ended: commits, pushes, or a question Claude left you on. Copy the command to pick the one you want back up.
- **Rough patches.** Rewound prompts, failed or blocked tool calls, and turns where you stopped Claude. Compare a rewound prompt with its replacement, or a redo fork with the original, side by side.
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
  <img alt="hindsight searching for &quot;idempotency&quot;: four matching turns in two sessions and two projects replace the map, grouped by session. Two are in the storefront fork that sent an idempotency key with each charge; two are in an api-gateway session from two days earlier that added Idempotency-Key headers to POST /orders. The panel previews that earlier turn: its three matches, your prompt and Claude's reply where the word appears, and the file it edited." src="docs/images/search-light.png">
</picture>

Zoom into a session and read it turn by turn, with where it forked, rewound and compacted.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/turns-dark.png">
  <img alt="hindsight zoomed into the original session's turns, read top to bottom: the bug investigated and reproduced in turns 1 and 2, then the two forks that left after turn 2, side by side with how each ended (one left on a question, the other with 2 commits and a push), then the original's own turn 3, where the retry test still fails. A minimap on the right shows the family's three sessions." src="docs/images/turns-light.png">
</picture>

Zoom into a fork: the turns it shares with its parent fold away, and the panel sets its ending beside the original's.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/fork-dark.png">
  <img alt="hindsight zoomed into the fork that fixed the double charge: its two inherited turns folded away, a marker saying it split after turn 2, then its own turns: the idempotency key and a commit, a rewind of &quot;Key it on the cart id&quot;, the key on a hash of the cart contents and a second commit, the whole suite passing, and the push. The panel's How it split sets the original's ending (no commits, stopped) beside this fork's (2 commits, pushed)." src="docs/images/fork-light.png">
</picture>

Compare a rewound prompt with the one that replaced it, and see where each way went.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/rewind-dark.png">
  <img alt="hindsight comparing a rewound prompt with the one that replaced it, turn 4 two ways in the fork that fixed the double charge. Left, discarded: &quot;Key it on the cart id, so the same cart always gets the same charge&quot;, 1 turn, no commits, 1 file. Right, kept: &quot;Key it on a hash of the cart contents, so a changed cart is a new charge&quot; and a commit, then the whole suite and the push, 3 turns, ending on the pull request. Words that differ between the two prompts are underlined." src="docs/images/rewind-light.png">
</picture>

See what Claude had in context at any call: what was loaded before your first prompt, then how your prompts, Claude's replies and the tools' results added up, call by call.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/context-dark.png">
  <img alt="hindsight's Context breakdown for the original session at its fullest call, 171k tokens at the end of turn 5. An area chart over the session's calls shows setup at the bottom, then your prompts, Claude's text and tool calls, and tool results, climbing as the full test suite ran three times, and dropping where it compacted automatically. Under it, the setup sent with every call (18k) and the conversation so far (153k), led by Bash results (106k), with what was new since the call before." src="docs/images/context-light.png">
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
