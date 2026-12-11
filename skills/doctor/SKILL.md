---
description: Report hindsight's setup (versions, config dir, session count, read time, format warnings) for a bug report.
disable-model-invocation: true
---

# hindsight doctor

hindsight's doctor ran and printed (counts, paths and record types only, no prompts):

!`node "${CLAUDE_PLUGIN_ROOT}/src/cli.mjs" doctor 2>&1; echo "Claude Code: $(claude --version 2>&1)"`

Show the user that output as it is, in a code block, and say it's safe to paste into a bug report at
https://github.com/J-HernandezInzunza/hindsight/issues/new?template=bug_report.yml. If it says `node`
was not found, or that Node is too old: hindsight needs Node.js 24 or later, from https://nodejs.org.
Don't run anything else.
