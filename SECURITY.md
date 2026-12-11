# Security

hindsight reads your Claude Code transcripts, which hold your prompts, your code and anything you
pasted into a session. It is built so that nothing in them leaves your machine.

## What hindsight does and doesn't do

- **Reads only.** It reads `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`) and never writes to
  any Claude config dir. It shows `claude --resume` commands for you to copy; it doesn't run them.
- **Local only.** The view is served from `127.0.0.1`, never from a public interface. No telemetry, no
  analytics, no network calls of its own.
- **Only for you.** The server answers only loopback `Host` headers, and its API only with the random
  token in the URL it opens, so another user or process on the same machine can't read your sessions
  through its port.
- **No dependencies.** Plain Node, nothing installed from npm, so there is no third-party code to trust.

A report that any of these doesn't hold is a security issue.

## Supported versions

Only the latest release gets fixes. hindsight is in early development; there is no release yet.

## Reporting a vulnerability

Don't open a public issue. Report it privately through GitHub:
[Security → Report a vulnerability](https://github.com/J-HernandezInzunza/hindsight/security/advisories/new).

Include what you found, how to reproduce it, and what it exposes. Use synthetic sessions, not your real
transcripts. You'll get a reply within a week.
