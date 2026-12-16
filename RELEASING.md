# Releasing hindsight

How to cut a release: follow the steps in order, run the commands as written,
and stop where a step says the maintainer decides.

## What a release is

- A version in two files that always agree: `package.json` and `.claude-plugin/plugin.json`. The
  marketplace entry in `.claude-plugin/marketplace.json` has no version.
- A section for that version in `CHANGELOG.md`.
- A git tag `v<version>` (for example `v0.1.0`) on the commit in `main` that carries the version.
- A GitHub Release for that tag, with the changelog section as its notes.

Installed plugins update when `plugin.json`'s version changes, so every release changes it.

## Choosing the version

[Semantic Versioning](https://semver.org/). While the version is 0.x:

- **0.x.0** (minor): new features, or anything that breaks how people use hindsight (a higher Node
  floor, a changed command, a changed `hindsight json` shape).
- **0.x.y** (patch): fixes only.

From 1.0.0 on, breaking changes need a major version.

## Steps

### 1. Prepare (on a branch)

Start from an up-to-date `main` with a clean working tree:

```sh
git switch main && git pull --ff-only
git switch -c release-<version>
```

- Set `"version"` to the new version in `package.json` and `.claude-plugin/plugin.json`.
- In `CHANGELOG.md`, move what's under `[Unreleased]` into a new `## [<version>] - <YYYY-MM-DD>`
  section, leave `[Unreleased]` empty, and update the compare links at the bottom.
- If the README or SECURITY.md mention the version or release status, update them.

### 2. Check

```sh
npm test                                   # on Node 24 or later
claude plugin tag --dry-run -f .           # plugin.json and the marketplace entry agree
```

`claude plugin tag` is used only as this check. It would name the tag `hindsight--v<version>`, a
convention for repos with several plugins; this repo tags `v<version>`.

`claude plugin validate --strict .` runs in CI. Locally it fails if an untracked `CLAUDE.local.md`
sits at the root; run it on a clean clone if you need it locally.

### 3. Release PR

**The maintainer decides.** Commit, push and open the PR only with their go:

```sh
git add -A
git commit -m "chore: Release <version>"
git push -u origin release-<version>
gh pr create --base main --title "Release <version>" --body "<the changelog section>"
```

Wait for CI to pass. The maintainer merges it (`main` is protected).

### 4. Tag and publish

**The maintainer decides.** This is public: people can install by tag. Tag the merge commit:

```sh
git switch main && git pull --ff-only
git log -1 --oneline                       # the release PR's merge commit
git tag -a v<version> -m "hindsight <version>"
git push origin v<version>
gh release create v<version> --title "hindsight <version>" --notes "<the changelog section>"
```

### 5. Verify

```sh
claude plugin update hindsight@hindsight   # refreshes the marketplace, then installs the new version
claude plugin list                         # hindsight@hindsight shows the new version
```

Then run `/hindsight:lookback` in a new session: the page opens on that session.
`/hindsight:doctor` shows the new version.

## If something goes wrong

- **Wrong tag, not yet pushed:** `git tag -d v<version>`, then tag again.
- **Wrong tag, already pushed:** don't move it. Release a new patch version with the fix.
- **Broken release:** fix it on a branch and release a patch version. Mark the broken GitHub Release
  in its notes rather than deleting it.
- **CI job cancelled after about 15 minutes with no steps:** it never got a runner (macOS runners
  queue on the free tier). Re-run it: `gh run rerun <run-id> --failed`.
