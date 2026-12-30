# Contributing to hindsight

## Setup

Node 24 or later. There are no dependencies, so there is nothing to install:

```sh
git clone https://github.com/J-HernandezInzunza/hindsight.git
cd hindsight
npm test
```

## Commands

| Command | Does |
|---|---|
| `npm test` | runs every `test/*.test.mjs` with `node --test` |
| `npm run record:preview` | plays the website's demos in a Chrome window, on made-up sessions; saves nothing |
| `npm run record` | films those demos (see [Demo videos](#demo-videos)) |
| `npm run fixtures` | rebuilds `test/fixtures/` from `scripts/build-fixtures.mjs` |
| `node src/cli.mjs serve [--no-open] [--session <id>] [--detach]` | starts the view on `127.0.0.1` (a random port) and opens it, on the given session; `--detach` returns once it's up and leaves it running. Stops after 15 minutes with no page open, or 12 hours |
| `node src/cli.mjs json [--session <id> \| --search <query>]` | prints the data contract for your config dir (`$CLAUDE_CONFIG_DIR`, else `~/.claude`) |
| `node src/cli.mjs doctor` | prints versions, the config dir, session count, read time and format warnings (what `/hindsight:doctor` shows) |

To try it on a fixture instead of your own sessions:

```sh
CLAUDE_CONFIG_DIR=test/fixtures/fork-of-fork node src/cli.mjs serve
```

The view (`web/`) is plain HTML, CSS and JavaScript with no build step. `web/model.js` (families, lanes,
segments) has no DOM and is tested with the rest; `web/app.js` draws the page from the data contract.

## Rules

- **One parser.** `src/parse.mjs` is the only module that knows Claude Code's transcript format. The
  format is internal and changes between releases, so keeping it in one place keeps a format change to
  one file. Everything else reads the JSON in [docs/data-contract.md](docs/data-contract.md).
- **Read-only.** Nothing writes to a Claude config dir, in code or in tests. Tests point
  `CLAUDE_CONFIG_DIR` at a fixture.
- **Text is data.** Prompts and titles are escaped before they reach the page, never inserted as HTML.
- **Synthetic data only.** Never commit a real transcript, a piece of one, or a screenshot of real
  sessions. Fixtures, examples and screenshots are invented.
- **Test first.** A test fails before the code that makes it pass.

## Fixtures

Each fixture in `test/fixtures/<case>/` is a small, self-contained config dir. They're written by
`scripts/build-fixtures.mjs` (deterministic ids and a fixed clock), not by hand, and a test checks that
the generator reproduces them byte for byte.

To add a case:

1. Add it to `CASES` in `scripts/build-fixtures.mjs`.
2. Run `npm run fixtures` and commit the generated files with the change.
3. Add a test in `test/extract.test.mjs` that asserts the exact contract output for it.

When you learn something new about the transcript format, add it to
[docs/transcript-format.md](docs/transcript-format.md) with a fixture that shows it.

### Screenshots

The README's screenshots show the `demo-*` fixtures (invented projects under `/Users/demo`). After any
change to `web/` or the demo fixtures, retake them and commit the result:

```sh
npm run screenshots   # writes docs/images/{timeline,attempts,turns,fork,rewind,search,context}-{light,dark}.png
```

It serves the demo fixtures from `/tmp/hindsight-demo`, so no username shows in the header, and
captures each shot at 1800×900 (the website's `attempts` shot at 1800×1100) with your installed Chrome, in
Eastern time, with reduced motion so no shot lands mid-transition. A shot that needs the page driven (a search, a comparison, the context breakdown at a
given call) says so in `SHOTS` in `scripts/screenshots.mjs`; add new shots there. Set `CHROME_PATH` if
Chrome isn't found. For sharper copies elsewhere, `npm run screenshots -- --scale 2 --out <dir>` takes
the same shots at twice the pixel density (3600×1800) into `<dir>`, leaving `docs/images` alone. CI
warns on a pull request that changes `web/` without new images.

### Demo videos

The website's demos of hindsight are filmed here and finished in the `tools-showcase` repo, which adds the captions
and the pointer. You need Chrome and ffmpeg (`brew install ffmpeg`).

| Run | To | It saves |
|---|---|---|
| `npm run record:preview` | watch the demos in a window, at the pace they're filmed; their captions show in the terminal, and highlights don't show yet | nothing |
| `npm run record` | film them in light and dark, in a Chrome you don't see, so you can keep working | `showcase/recorded/<story>/`, which git ignores |
| `npm run showcase -- hindsight`, in `tools-showcase` | finish what you last recorded | the finished demo, in your copy of the site |

Add a demo's name to run only that one, as in `npm run record:preview -- attempts`.

A demo is a folder in `showcase/stories/`: `story.json` has its captions, and `play.mjs` what happens under each one.

| To change | Edit | Then |
|---|---|---|
| a caption (up to 48 characters) | `showcase/stories/<story>/story.json` | finish |
| what's clicked, how long it stays on a page (`linger`), or the part a step lights up first (`highlight`) | `showcase/stories/<story>/play.mjs` | preview, record, finish |
| the pace of every demo, or how far and how fast the map zooms | `showcase/timing.mjs` | preview, record, finish |
| what the made-up sessions say | `scripts/build-fixtures.mjs`, then `npm run fixtures` | preview, record, finish |

Demos show the fixtures named `showcase-*` and `demo-*`, never your own sessions. Commit before you record: the live
site won't show a film made with uncommitted changes, or of something hindsight hasn't released.

## CI

`.github/workflows/ci.yml` runs `npm test` on Node 24 and 26, on macOS, Linux and Windows, for every pull
request and every push to `main`.

## Commits

Semantic messages (`feat(extractor): …`, `fix(parse): …`, `docs: …`, `ci: …`). Add a line to
`CHANGELOG.md` under Unreleased for anything a user would notice.

## Releases

Maintainers release by following [RELEASING.md](RELEASING.md).
