---
description: Look back at your sessions in your browser, on a timeline of where they forked, rewound and compacted.
disable-model-invocation: true
---

# hindsight: lookback

hindsight was just started (`src/cli.mjs serve --detach` on this session) and printed:

!`node "${CLAUDE_PLUGIN_ROOT}/src/cli.mjs" serve --detach --session "${CLAUDE_SESSION_ID}" 2>&1`

Tell the user in two or three short lines, and do nothing else:

- If it printed `hindsight is running at <url>`: the view opened in their browser on this session
  (if no browser opened, they can open the URL). It reads their transcripts locally and read-only,
  and it stops on its own 15 minutes after the page is closed. Repeat the `Read … sessions` line,
  and any note after it.
- If it printed `hindsight is already running at <url>`: the view that was already running opened in
  their browser on this session (or they can open the URL). It stops on its own 15 minutes after its
  pages are closed.
- If it says `node` was not found: hindsight needs Node.js 24 or later, from https://nodejs.org.
- Anything else: show the output as it is and suggest reporting it at
  https://github.com/J-HernandezInzunza/hindsight/issues.

Don't run the command again or try to fix anything.
