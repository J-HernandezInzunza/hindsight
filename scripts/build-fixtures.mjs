#!/usr/bin/env node
// Builds the synthetic transcript fixtures in test/fixtures/.
//
//   node scripts/build-fixtures.mjs
//
// Each fixture is a self-contained config dir: test/fixtures/<case>/projects/<key>/<session>.jsonl.
// Everything here is invented. Never copy a real transcript into a fixture.
// Output is deterministic: ids are readable counters and the clock is fixed.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '2.1.300';
const MODEL = 'claude-sonnet-5-5';
const START = Date.parse('2026-01-05T09:00:00.000Z');

export const projectKey = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, '-');

// A string of exactly n characters that starts with a readable label (sizes matter in the context fixture).
const sized = (label, n) => `${label} ${'lorem ipsum '.repeat(Math.ceil(n / 12) + 1)}`.slice(0, n);

// A tool definition whose name, description and input_schema come to exactly n characters of JSON.
function toolDef(name, n, extra = {}) {
  const schema = { type: 'object' };
  const pad = n - JSON.stringify({ name, description: '', input_schema: schema }).length;
  return { name, description: sized(name, pad), input_schema: schema, eager_input_streaming: true, ...extra };
}

class Fixture {
  constructor(name) {
    this.name = name;
    this.cwd = `/fx/${name}`;
    this.sessions = [];
    this.clock = START;
    this.messages = 0;
    this.tools = 0;
  }

  now() {
    const t = new Date(this.clock).toISOString();
    if (!this.paused) this.clock += 60_000;
    return t;
  }

  session(id, opts) {
    const s = new Session(this, id, opts);
    this.sessions.push(s);
    return s;
  }
}

class Session {
  constructor(fx, id, { cwd = fx.cwd, branch = 'main', onDisk = true } = {}) {
    Object.assign(this, { fx, id, cwd, branch, onDisk });
    this.lines = [];
    this.count = 0;
    this.cursor = null; // uuid the next conversation line hangs off
    this.sideCursor = null;
  }

  // A line in the message tree.
  conv(type, fields, { parent = this.cursor, logicalParent, sidechain = false } = {}) {
    const uuid = `${this.id}:${++this.count}`;
    const line = { parentUuid: sidechain ? this.sideCursor : parent };
    if (logicalParent !== undefined) line.logicalParentUuid = logicalParent;
    Object.assign(line, {
      isSidechain: sidechain,
      userType: 'external',
      cwd: this.cwd,
      sessionId: this.id,
      version: VERSION,
      gitBranch: this.branch,
      type,
      ...fields,
      uuid,
      timestamp: this.fx.now(),
    });
    this.lines.push(line);
    if (sidechain) this.sideCursor = uuid;
    else this.cursor = uuid;
    return line;
  }

  prompt(text) {
    this.conv('user', { message: { role: 'user', content: text } });
    return this;
  }

  meta(text) {
    this.conv('user', { isMeta: true, message: { role: 'user', content: text } });
    return this;
  }

  command(name) {
    const content = `<command-name>/${name}</command-name>\n<command-message>${name}</command-message>`;
    this.conv('user', { message: { role: 'user', content } });
    return this;
  }

  interrupt(text = '[Request interrupted by user]') {
    this.conv('user', { message: { role: 'user', content: [{ type: 'text', text }] } });
    return this;
  }

  attachment() {
    this.conv('attachment', { attachment: { type: 'todo', content: [] } });
    return this;
  }

  // An attachment of a given type: what Claude Code adds to the conversation (instructions, listings,
  // hook output, reminders).
  att(type, fields = {}) {
    this.conv('attachment', { attachment: { type, ...fields } });
    return this;
  }

  // The system prompt and tool definitions as sent, written when they change (trap 15).
  shape(shapeHash, { system, tools }) {
    return this.record({ type: 'api-request-shape', shapeHash, shape: { system, tools }, timestamp: this.fx.now(), version: VERSION });
  }

  // A message the first call sent that isn't a transcript line.
  blob(hash, role, content) {
    return this.record({ type: 'api-request-blob', hash, message: { role, content } });
  }

  // One assistant message. `tokens` is a number, or one number per line when split.
  // split: write each content block on its own line, sharing the message id (as Claude Code does).
  // writes create files; overwrites write over existing ones (Write's result records which).
  // ctx: how full the context was for this message (input + cache read + cache creation); default 12.
  // reads: files Read first. bash: a command, or { command, error } for a call whose result is an error.
  // tools: other calls, { name, input, error }. An error comes back as is_error with that text.
  // shape: write an api-request for this call with that shapeHash, and point the reply at it (requestRef);
  // tail: the blob hashes it sent.
  // thinking: a thinking block first. tools[].result: the result's text (default 'ok').
  reply({ text, thinking, reads = [], edits = [], writes = [], overwrites = [], bash = [], tools = [], tokens = 100, ctx = null, split = false, sidechain = false, shape, tail = [] } = {}) {
    const id = `msg_${this.fx.name}_${++this.fx.messages}`;
    let requestRef;
    if (shape) {
      requestRef = `req_${this.fx.name}_${this.fx.messages}`;
      const base = this.lastRequest ? { base: this.lastRequest } : {};
      this.record({ type: 'api-request', id: requestRef, shapeHash: shape, ...base, keep: 0, tail, querySource: 'repl_main_thread', timestamp: this.fx.now() });
      this.lastRequest = requestRef;
    }
    const blocks = [];
    if (thinking) blocks.push({ type: 'thinking', thinking, signature: 'sig' });
    if (text) blocks.push({ type: 'text', text });
    const tool = (name, input) => ({ type: 'tool_use', id: `toolu_${this.fx.name}_${++this.fx.tools}`, name, input });
    for (const file_path of reads) blocks.push(tool('Read', { file_path }));
    for (const file_path of edits) blocks.push(tool('Edit', { file_path, old_string: 'a', new_string: 'b' }));
    for (const file_path of writes) blocks.push(tool('Write', { file_path, content: '...' }));
    for (const file_path of overwrites) blocks.push({ ...tool('Write', { file_path, content: '...' }), overwrite: true });
    for (const b of bash) {
      const { command, error } = typeof b === 'string' ? { command: b } : b;
      blocks.push({ ...tool('Bash', { command }), error });
    }
    for (const { name, input = {}, error, result } of tools) blocks.push({ ...tool(name, input), error, result });
    const groups = split ? blocks.map((b) => [b]) : [blocks];
    groups.forEach((content, i) => {
      const output_tokens = Array.isArray(tokens) ? tokens[i] : tokens;
      const message = {
        id, type: 'message', role: 'assistant', model: MODEL, content: content.map(({ overwrite, error, result, ...b }) => b),
        stop_reason: blocks.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
        usage: { input_tokens: 12, ...(ctx ? { cache_read_input_tokens: ctx - 12 } : {}), output_tokens },
      };
      this.conv('assistant', { message, ...(requestRef ? { requestRef } : {}) }, { sidechain });
    });
    for (const b of blocks.filter((b) => b.type === 'tool_use')) {
      if (b.error) {
        this.conv('user', {
          message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: b.id, content: b.error, is_error: true }] },
          toolUseResult: `Error: ${b.error}`,
        }, { sidechain });
        continue;
      }
      const result = b.name === 'Write' ? { type: b.overwrite ? 'update' : 'create', filePath: b.input.file_path } : 'ok';
      this.conv('user', {
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: b.id, content: b.result ?? 'ok' }] },
        toolUseResult: result,
      }, { sidechain });
    }
    return this;
  }

  // Subagent traffic written inline, on its own chain.
  side(text, reply) {
    this.conv('user', { message: { role: 'user', content: text } }, { sidechain: true });
    return this.reply({ ...reply, sidechain: true });
  }

  record(fields) {
    this.lines.push({ ...fields, sessionId: this.id });
    return this;
  }

  title(customTitle) {
    return this.record({ type: 'custom-title', customTitle });
  }

  aiTitle(aiTitle) {
    return this.record({ type: 'ai-title', aiTitle });
  }

  raw(text) {
    this.lines.push(text);
    return this;
  }

  rewind(uuid) {
    this.cursor = uuid;
    return this;
  }

  checkout(branch) {
    this.branch = branch;
    return this;
  }

  relocate(cwd) {
    this.lines.push({ type: 'relocated', relocatedCwd: cwd, sessionId: this.id, timestamp: this.fx.now() });
    this.cwd = cwd;
    return this;
  }

  compact({ trigger, preTokens, postTokens }) {
    this.command('compact');
    this.conv('system', {
      subtype: 'compact_boundary',
      content: 'Conversation compacted',
      level: 'info',
      compactMetadata: { trigger, preTokens, postTokens, durationMs: 42000 },
    }, { parent: null, logicalParent: this.cursor });
    this.conv('user', {
      isCompactSummary: true,
      isVisibleInTranscriptOnly: true,
      message: { role: 'user', content: 'This session is being continued from a previous conversation. Summary: ...' },
    });
    return this;
  }

  // The lines from the start of the chain to `uuid`, following parentUuid only.
  // A compaction boundary has parentUuid null, so a chain ending after one starts at the boundary.
  chain(uuid) {
    const byUuid = new Map(this.lines.filter((l) => typeof l === 'object' && l.uuid).map((l) => [l.uuid, l]));
    const out = [];
    for (let u = uuid; u && byUuid.has(u); u = byUuid.get(u).parentUuid) out.unshift(byUuid.get(u));
    return out;
  }
}

// A fork copies the parent's chain up to `at`: new uuids, each copy pointing back with forkedFrom.
function fork(parent, id, { at = parent.cursor, title, onDisk } = {}) {
  const copies = parent.chain(at);
  const tail = copies.at(-1);
  const s = parent.fx.session(id, { cwd: tail.cwd, branch: tail.gitBranch, onDisk });
  const ids = new Map();
  for (const line of copies) {
    ids.set(line.uuid, `${id}:${line.uuid}`);
    s.lines.push({
      ...line,
      parentUuid: line.parentUuid === null ? null : ids.get(line.parentUuid),
      sessionId: id,
      uuid: ids.get(line.uuid),
      forkedFrom: { sessionId: parent.id, messageUuid: line.uuid },
    });
  }
  s.cursor = ids.get(tail.uuid);
  if (title) s.title(title);
  return s;
}

// A continuation: the conversation moves to a new session file. The source records where it went;
// the target copies the source's chain with the same uuids and no forkedFrom.
function continuation(source, id, { copy = true, aiTitle, onDisk } = {}) {
  source.record({ type: 'continued-in', continuedInSessionId: id, timestamp: source.fx.now() });
  const s = source.fx.session(id, { cwd: source.cwd, branch: source.branch, onDisk });
  if (aiTitle) s.aiTitle(aiTitle);
  s.record({ type: 'agent-name', agentName: 'handoff' });
  if (copy) {
    for (const line of source.chain(source.cursor)) s.lines.push({ ...line, sessionId: id });
    s.cursor = source.cursor;
  }
  return s;
}

const CASES = {
  'simple-fork'(fx) {
    const root = fx.session('sf-root');
    root.record({ type: 'permission-mode', permissionMode: 'default' })
      .prompt('Add a health check endpoint to the API')
      .attachment()
      .reply({ text: "I'll add it to the server.", edits: ['/fx/simple-fork/src/server.js'], tokens: 120 })
      .reply({ text: 'Added GET /health. Want tests too?', tokens: 40 })
      .prompt('Yes, add tests')
      .reply({ writes: ['/fx/simple-fork/test/server.test.js'], bash: ['npm test'], tokens: 200 })
      .reply({ text: 'Tests pass.', bash: ['git add -A && git commit -m "Add health check"'], tokens: 30 });
    const split = root.cursor;
    root.prompt('Push it to a new branch')
      .checkout('health-check')
      .reply({ text: 'Pushed.', bash: ['git checkout -b health-check && git push -u origin health-check'], tokens: 25 })
      .record({ type: 'last-prompt', lastPrompt: 'Push it to a new branch' })
      .title('Health check')
      .aiTitle('Add health check endpoint');
    fork(root, 'sf-fork', { at: split, title: 'Health check (fork)' })
      .prompt('Add a readiness check as well')
      .reply({ text: 'Done. Should readiness include the database?', edits: ['/fx/simple-fork/src/server.js'], tokens: 90 })
      .aiTitle('Add readiness check');
  },

  sidechain(fx) {
    fx.session('sc-main')
      .meta('Caveat: the messages below were generated by the user while running local commands.')
      .command('clear')
      .prompt('Find all TODO comments')
      .side('Search the repo for TODO comments', { text: 'Found 3.', edits: ['/fx/sidechain/notes.md'], tokens: 999 })
      .reply({ text: 'Found 3 TODO comments.', bash: ['grep -rn TODO src'], tokens: 60 })
      .prompt('Group them by file')
      .reply({ text: 'Grouping', tokens: 10 })
      .interrupt()
      .prompt('Group them by directory instead')
      .reply({ text: 'Grouped by directory.', tokens: 15 })
      // The file ends on subagent traffic: the active path must still start from the main chain.
      .side('Double-check the grouping', { text: 'Looks right.', tokens: 500 });
  },

  'malformed-lines'(fx) {
    fx.session('ml-main')
      .prompt('Summarise the README')
      .raw('{"type":"user","message":')
      .raw('[1,2,3]')
      .raw('')
      .raw('42')
      .reply({ text: 'It describes the install steps.', tokens: 50 });
  },

  'unknown-records'(fx) {
    fx.session('ur-main')
      .record({ type: 'file-history-snapshot', snapshot: {} })
      .prompt('Explain the build script')
      .record({ type: 'hologram-sync', payload: 1 })
      .record({ type: 'queue-operation', operation: 'enqueue' })
      .reply({ text: 'It bundles the app with esbuild.', tokens: 40 })
      .record({ type: 'hologram-sync', payload: 2 })
      .record({ type: 'quantum-note' })
      .record({ note: 'a record with no type' })
      .record({ type: 'cost-state', cost: 0 });
  },

  'split-assistant-message'(fx) {
    fx.session('sm-main')
      .prompt('Rename the helper and update its callers')
      .reply({ text: 'Renaming.', edits: ['/fx/split-assistant-message/src/a.js', '/fx/split-assistant-message/src/b.js'], tokens: 300, split: true })
      .reply({ text: 'Updated both callers.', bash: ['git commit -am "Rename helper"'], tokens: [5, 45], split: true });
  },

  rewind(fx) {
    const s = fx.session('rw-main');
    s.prompt('Create a config loader')
      .reply({ text: 'Created.', edits: ['/fx/rewind/src/config.js'], tokens: 100 });
    const a = s.cursor;
    s.prompt('Switch it to YAML')
      .reply({ text: 'Switched.', edits: ['/fx/rewind/src/config.js'], bash: ['git commit -am "YAML config"'], tokens: 80 })
      .prompt('Also support env overrides')
      .reply({ text: 'Added.', edits: ['/fx/rewind/src/env.js'], tokens: 60 })
      .rewind(a)
      .prompt('Support JSON and env overrides')
      .reply({ text: 'Supported.', edits: ['/fx/rewind/src/config.js'], tokens: 70 });
    const b = s.cursor;
    s.prompt('Add a schema')
      .reply({ text: 'Done.', tokens: 20 })
      .rewind(b)
      .prompt('Validate with a schema instead')
      .reply({ text: 'Validated.', tokens: 30 });
  },

  compaction(fx) {
    fx.session('cp-main')
      .prompt('Plan the data migration')
      .reply({ text: 'Here is the plan.', tokens: 500 })
      .prompt('Write the migration script')
      .reply({ text: 'Written.', writes: ['/fx/compaction/scripts/migrate.js'], tokens: 900 })
      .compact({ trigger: 'manual', preTokens: 182000, postTokens: 12400 })
      .prompt('Run it against staging')
      .reply({ text: 'It ran cleanly.', bash: ['npm run migrate -- --env staging'], tokens: 50 })
      .compact({ trigger: 'auto', preTokens: 160000, postTokens: 9000 })
      .prompt('Now production')
      .reply({ text: 'Which time window should I use?', tokens: 30 });
  },

  'fork-of-fork'(fx) {
    const root = fx.session('ff-root');
    root.prompt('Sketch the CLI interface').reply({ text: 'Sketched.', tokens: 10 })
      .prompt('Add a --json flag').reply({ text: 'Added.', tokens: 10 });
    const rootSplit = root.cursor;
    root.prompt('Add a --quiet flag').reply({ text: 'Added.', tokens: 10 })
      .title('CLI design');
    const a = fork(root, 'ff-a', { at: rootSplit, title: 'CLI design (fork)' });
    a.prompt('Add a --verbose flag instead').reply({ text: 'Added.', tokens: 10 });
    const aSplit = a.cursor;
    a.prompt('Write the help text').reply({ text: 'Written.', tokens: 10 });
    fork(a, 'ff-b', { at: aSplit, title: 'CLI design (fork) (fork)' })
      .prompt('Generate a man page').reply({ text: 'Generated.', tokens: 10 });
  },

  'forks-at-one-split'(fx) {
    const root = fx.session('ms-root');
    root.prompt('Draft the onboarding email').reply({ text: 'Drafted.', tokens: 10 });
    const split = root.cursor;
    root.prompt('Make it shorter').reply({ text: 'Shortened.', tokens: 10 });
    fork(root, 'ms-a', { at: split }).prompt('Make it friendlier').reply({ text: 'Done.', tokens: 10 });
    fork(root, 'ms-b', { at: split }).prompt('Translate it to Spanish').reply({ text: 'Done.', tokens: 10 });
    fork(root, 'ms-c', { at: split }).prompt('Add a call to action').reply({ text: 'Done.', tokens: 10 });
  },

  'fork-before-turn-1'(fx) {
    const root = fx.session('fb-root');
    root.meta('Session started.');
    const split = root.cursor;
    root.prompt('Set up the repo').reply({ text: 'Set up.', tokens: 10 })
      .prompt('Add CI').reply({ text: 'Added.', tokens: 10 });
    fork(root, 'fb-a', { at: split }).prompt('Set up a monorepo instead').reply({ text: 'Set up.', tokens: 10 });
  },

  // A long session: its card packs turns closer; two forks leave a turn apart, one later on.
  'long-session'(fx) {
    const root = fx.session('ls-main');
    const steps = ['Index the product catalogue', 'Add typo tolerance', 'Rank by sales', 'Add facets by brand and size', 'Wire up the search box',
      'Add keyboard navigation', 'Highlight the matches', 'Cache popular queries', 'Write the ranking tests', 'Tune the synonyms'];
    const at = {};
    for (let i = 1; i <= 72; i++) {
      root.prompt(`${steps[(i - 1) % steps.length]}${i > 10 ? ` (pass ${Math.ceil(i / 10)})` : ''}`).reply({ text: 'Done; the tests pass.', tokens: 10 });
      if ([30, 31, 58].includes(i)) at[i] = root.cursor;
    }
    root.title('Storefront search, end to end');
    fork(root, 'ls-a', { at: at[30] }).prompt('Try a hosted search service instead').reply({ text: 'Set up and compared.', tokens: 10 });
    fork(root, 'ls-b', { at: at[31] }).prompt('Show the facets as a sidebar').reply({ text: 'Moved them.', tokens: 10 });
    fork(root, 'ls-c', { at: at[58] }).prompt('Rank with a learned model').reply({ text: 'Should it replace the current ranking or run beside it?', tokens: 10 });
  },

  // A chain of forks, each off the one before, each shorter: 100 turns, then 50, 30, 10 and 5.
  'fork-chain'(fx) {
    const work = ['Read the failing test', 'Find where the totals drift', 'Write a smaller repro', 'Fix the rounding', 'Run the suite',
      'Tidy the helper', 'Add a regression test', 'Check the edge cases', 'Update the docs', 'Commit it'];
    const say = (s, from, n, label, splitAfter) => {
      let at = null;
      for (let i = 0; i < n; i++) {
        // Each session words its turns differently, so no fork reads as a redo of its parent's next prompt.
        s.prompt(`${label}: ${work[(from + i + label.length) % work.length]} (${from + i + 1})`).reply({ text: 'Done.', tokens: 10 });
        if (from + i + 1 === splitAfter) at = s.cursor;
      }
      return at;
    };
    const root = fx.session('fc-root');
    const a0 = say(root, 0, 100, 'Invoices', 40);
    root.title('Invoice totals, end to end');
    const a = fork(root, 'fc-a', { at: a0, title: 'Totals in cents instead' });
    const b0 = say(a, 40, 50, 'Cents', 55);
    const b = fork(a, 'fc-b', { at: b0, title: 'Cents, with a money type' });
    const c0 = say(b, 55, 30, 'Money type', 65);
    const c = fork(b, 'fc-c', { at: c0, title: 'Money type from a library' });
    const d0 = say(c, 65, 10, 'Library', 70);
    say(fork(c, 'fc-d', { at: d0, title: 'Pin the library version' }), 70, 5, 'Pinned', null);
  },

  'fork-no-turns'(fx) {
    const root = fx.session('fn-root');
    root.prompt('Profile the slow query').reply({ text: 'Profiled.', tokens: 10 })
      .prompt('Add an index').reply({ text: 'Added.', tokens: 10 })
      .title('Slow query');
    fork(root, 'fn-a', { title: 'Slow query (fork)' });
  },

  'redo-same'(fx) {
    const root = fx.session('rs-root');
    root.prompt('Write a parser for the log format').reply({ text: 'Written.', tokens: 10 });
    const split = root.cursor;
    root.prompt('Handle multiline entries').reply({ text: 'Handled.', tokens: 10 });
    fork(root, 'rs-a', { at: split }).prompt('handle  multiline entries').reply({ text: 'Handled differently.', tokens: 10 });
  },

  'redo-edited'(fx) {
    const root = fx.session('re-root');
    root.prompt('Write a migration for the users table').reply({ text: 'Written.', tokens: 10 });
    const split = root.cursor;
    root.prompt('Add an index on email and created_at').reply({ text: 'Added.', tokens: 10 });
    // Close enough by words (Jaccard 7/11).
    fork(root, 're-a', { at: split }).prompt('Add an index on email and created_at, but make it unique').reply({ text: 'Added.', tokens: 10 });

    const root2 = fx.session('re-root2');
    root2.prompt('Look at the payments code').reply({ text: 'Looked.', tokens: 10 });
    const split2 = root2.cursor;
    root2.prompt('Refactor the payment module').reply({ text: 'Refactored.', tokens: 10 });
    // Few shared words, but the old prompt is a word-boundary prefix of the new one.
    fork(root2, 're-b', { at: split2 })
      .prompt('Refactor the payment module so each provider lives in its own file with shared retry logic')
      .reply({ text: 'Refactored.', tokens: 10 });
  },

  'near-miss'(fx) {
    const root = fx.session('nm-root');
    root.prompt('Set up linting').reply({ text: 'Set up.', tokens: 10 });
    const split = root.cursor;
    root.prompt('Fix the lint errors in src/components/checkout/payment/PaymentForm.vue').reply({ text: 'Fixed.', tokens: 10 });
    // Same long path prefix, different file: not a redo.
    fork(root, 'nm-a', { at: split })
      .prompt('Fix the lint errors in src/components/checkout/payment/PaymentSummary.vue').reply({ text: 'Fixed.', tokens: 10 });
    // A character prefix that is not a word boundary: not a redo either.
    fork(root, 'nm-b', { at: split })
      .prompt('Fix the lint errors in src/components/checkout/payment/PaymentForm.vue.bak').reply({ text: 'Fixed.', tokens: 10 });
  },

  'fork-from-rewound'(fx) {
    const root = fx.session('fr-root');
    root.prompt('Add caching to the API client').reply({ text: 'Added.', tokens: 10 });
    const kept = root.cursor;
    root.prompt('Use an LRU cache').reply({ text: 'Using LRU.', tokens: 10 });
    const rewound = root.cursor;
    root.rewind(kept)
      .prompt('Use a TTL cache').reply({ text: 'Using TTL.', tokens: 10 })
      .prompt('Add cache metrics').reply({ text: 'Added.', tokens: 10 });
    fork(root, 'fr-a', { at: rewound }).prompt('Make the LRU size configurable').reply({ text: 'Done.', tokens: 10 });
  },

  'missing-parent'(fx) {
    const gone = fx.session('mp-gone', { onDisk: false });
    gone.prompt('Investigate the flaky test').reply({ text: 'Investigated.', tokens: 10 })
      .prompt('Add retries').reply({ text: 'Added.', tokens: 10 });
    fork(gone, 'mp-a', { title: 'Flaky test (fork)' })
      .prompt('Remove the retries and fix the race').reply({ text: 'Fixed.', tokens: 10 });
  },

  relocation(fx) {
    fx.session('rl-main')
      .prompt('Start the feature')
      .reply({ text: 'Started.', edits: ['/fx/relocation/src/app.js'], tokens: 10 })
      .relocate('/fx/relocation/.claude/worktrees/feature-x')
      .checkout('feature-x')
      .prompt('Continue in the worktree')
      .reply({ text: 'Continued.', edits: ['/fx/relocation/.claude/worktrees/feature-x/src/app.js', '/fx/relocation/README.md'], tokens: 10 });
  },

  'windows-paths'(fx) {
    // Paths as Claude Code on Windows reports them: drive letter, backslashes. The project key keeps
    // the drive (C:\ becomes C--).
    fx.cwd = 'C:\\fx\\windows-paths';
    fx.session('wp-main')
      .prompt('Fix the build on Windows')
      .reply({
        text: 'Fixed.',
        edits: [
          'C:\\fx\\windows-paths\\src\\app.js',
          'C:/fx/windows-paths/src/lib.js',
          'c:\\fx\\windows-paths\\docs\\a.md',
          'C:\\fx\\windows-paths-old\\x.js',
          'D:\\notes.md',
        ],
        tokens: 10,
      });
  },

  // The demo set: what the README screenshots show (served from all three together). Invented
  // projects under /Users/demo, one family with each feature the view draws.
  'demo-storefront'(fx) {
    fx.cwd = '/Users/demo/code/storefront';
    // A file in the folder the session works in: the main checkout, or a fork's worktree.
    const at = (s, f) => `${s.cwd}/${f}`;
    // Claude reads before it changes things, a call each, so a turn is several calls and the context breakdown has a
    // realistic number of them. The reads take seconds: the clock pauses for them.
    const look = (s, files, ctxs) => {
      fx.paused = true;
      files.forEach((f, k) => s.reply({ tools: [{ name: 'Read', input: { file_path: at(s, f) }, result: sized(`${f} source`, 6000 + 1500 * (k % 3)) }], tokens: 150, ctx: ctxs[k] }));
      fx.paused = false;
      return s;
    };
    // A test run whose output is long: what fills the original attempt's context.
    // A failed run's result is its error, the output with the summary first.
    const run = (command, error, n) => {
      const output = sized(`${command} output`, n);
      return { name: 'Bash', input: { command }, ...(error ? { error: `Exit code 1\n${error}\n${output}` } : { result: output }) };
    };

    // A bug report, investigated and reproduced; then three ways to fix it from that point. The original gets stuck
    // (failed runs, a rewound prompt, an automatic compaction, stopped), one fork ends on a question, and the other
    // runs on to a pull request, past a rewind of its own.
    const root = fx.session('demo-double-charge').title('Double charge on payment retry');
    look(root.prompt('Customers are charged twice when they press Pay again after a timeout. Find out why.'),
      ['src/checkout/Payment.tsx', 'src/api/payments.ts', 'src/lib/http.ts', 'server/charge.ts', 'server/stripe.ts'], [18000, 21000, 24500, 28000, 31500])
      .reply({ text: 'The client retries POST /charge after 10 seconds, and the server creates a new PaymentIntent for every request, so a slow first charge and the retry both go through.', tokens: 1900, ctx: 34000 });
    root.prompt('Write a test that reproduces it')
      .reply({ text: 'Added a test that sends the same checkout twice and expects one charge. It fails now, with two.', writes: [at(root, 'server/charge.retry.test.ts')], tokens: 1400, ctx: 41000 });
    const split = root.cursor;

    // Three ways to fix it, tried in parallel from the reproduced bug: the original carries on in the main checkout,
    // and two forks each try another approach in a worktree of their own. Turns alternate, as they would.
    const worktree = (s, name) => s.relocate(`${fx.cwd}/.claude/worktrees/${name}`).checkout(name);
    const lock = worktree(fork(root, 'demo-charge-lock', { at: split }), 'charge-lock');
    const key = worktree(fork(root, 'demo-idempotency', { at: split }), 'idempotency-key');

    // The original: the prompt leaves the approach open, and the fix goes into the client.
    look(root.prompt('Fix the double charge'), ['src/checkout/Payment.tsx', 'src/checkout/PayButton.tsx'], [44000, 47000])
      .reply({ text: 'Disabling the Pay button while a charge is pending.', edits: [at(root, 'src/checkout/PayButton.tsx')], tools: [run('npm test -- charge.retry', 'Tests: 1 failed, 1 total', 2000)], tokens: 900, ctx: 48500 })
      .reply({ text: 'The Pay button is disabled while a charge is pending, but the retry test still fails: the second request comes from the automatic retry, not the button.', tokens: 600, ctx: 54000 });
    // A lock on the server.
    look(lock.prompt('Put a lock around the charge on the server, keyed by the cart'), ['server/charge.ts', 'server/redis.ts'], [44000, 47500])
      .reply({ text: 'Charges now take a lock per cart, so a retry waits for the first charge and gets its result. The retry test passes.', writes: [at(lock, 'server/lock.ts')], edits: [at(lock, 'server/charge.ts')], tools: [run('npm test -- charge.retry', null, 1500)], tokens: 1500, ctx: 53000 });
    // An idempotency key: the one that gets there.
    look(key.prompt('Send an idempotency key with each charge, one per checkout, so a retry gets the first charge back'), ['server/charge.ts', 'server/stripe.ts'], [44000, 47500])
      .reply({ text: 'Each checkout now sends an idempotency key with its charge, so Stripe returns the first charge to a retry. The retry test passes.', edits: [at(key, 'server/charge.ts'), at(key, 'src/api/payments.ts')], tools: [run('npm test -- charge.retry', null, 1500)], bash: ['git commit -am "Idempotency key per checkout"'], tokens: 1600, ctx: 54000 });

    look(root.prompt('Then turn off the automatic retry while a charge is pending'), ['src/lib/http.ts', 'src/lib/retry.ts'], [56000, 57500])
      .reply({ text: 'Retries now skip POST /charge.', edits: [at(root, 'src/lib/retry.ts')], tools: [run('npm test', 'Tests: 3 failed, 211 passed, 214 total', 120000)], tokens: 700, ctx: 59000 })
      .reply({ text: 'The retry test passes, but three others fail: they expect every request to retry after a timeout.', tokens: 500, ctx: 83000 });
    look(lock.prompt('Will that work on the preview deploys?'), ['deploy/preview.yml', 'deploy/production.yml'], [56000, 58500])
      .reply({ text: "Not yet. The lock needs Redis, and the preview deploys don't run it. Should I add Redis to the preview stack, or fall back to an in-memory lock there?", tokens: 500, ctx: 60000 });
    // A retry in place: keyed on the cart id, a changed cart would get the old charge back, so the user rewound.
    const keyed = key.cursor;
    key.prompt('Key it on the cart id, so the same cart always gets the same charge')
      .reply({ text: 'Keyed on the cart id. One catch: a customer who changes the cart and pays again would get the first charge back.', edits: [at(key, 'server/charge.ts')], tokens: 500, ctx: 58000 })
      .rewind(keyed);
    look(key.prompt('Key it on a hash of the cart contents, so a changed cart is a new charge'), ['server/cart.ts'], [57000])
      .reply({ text: 'The key now includes a hash of the cart, so a changed cart is a new charge and a retry of the same cart is not. Added a test for both.', edits: [at(key, 'server/charge.ts'), at(key, 'server/charge.retry.test.ts')], tools: [run('npm test -- charge', null, 2500)], bash: ['git commit -am "Key on the cart contents"'], tokens: 1200, ctx: 63000 });

    const broke = root.cursor;
    root.prompt('Skip those three for now')
      .reply({ text: 'Marked the three tests as skipped.', edits: [at(root, 'src/lib/retry.test.ts')], tokens: 300, ctx: 86000 })
      .rewind(broke);
    look(root.prompt('Fix the three tests that broke'), ['src/lib/retry.test.ts', 'src/checkout/offline.test.ts', 'src/lib/http.test.ts'], [88000, 90000, 92000])
      .reply({ text: 'Updating the tests to expect no retry for charges.', edits: [at(root, 'src/lib/retry.test.ts'), at(root, 'src/lib/http.test.ts')], tools: [run('npm test', 'Tests: 2 failed, 212 passed, 214 total', 120000)], tokens: 800, ctx: 94000 })
      .reply({ edits: [at(root, 'src/checkout/offline.test.ts')], tools: [run('npm test', 'Tests: 1 failed, 213 passed, 214 total', 120000)], tokens: 600, ctx: 158000 })
      .reply({ text: 'One left: the offline checkout test expects a queued charge to retry when the connection comes back.', tokens: 400, ctx: 171000 })
      .compact({ trigger: 'auto', preTokens: 171000, postTokens: 23000 });
    key.prompt('Run the whole suite')
      .reply({ text: 'All 216 tests pass, including the two new ones.', tools: [run('npm test', null, 6000)], tokens: 300, ctx: 66000 });
    root.prompt('Make the offline test pass without retrying charges')
      .reply({ text: 'Rewriting the retry helper so it skips every POST request.', reads: [at(root, 'src/lib/retry.ts')], tokens: 500, ctx: 29000 })
      .reply({ edits: [at(root, 'src/lib/retry.ts')], tokens: 300, ctx: 31000 })
      .interrupt('[Request interrupted by user for tool use]');
    key.prompt('Push it and open a PR')
      .reply({ text: 'Pushed idempotency-key and opened a pull request: "Stop double charges on payment retry".', bash: ['git push -u origin idempotency-key', 'gh pr create --fill'], tokens: 400, ctx: 68000 });
  },

  'demo-api-gateway'(fx) {
    fx.cwd = '/Users/demo/code/api-gateway';
    fx.clock -= 2 * 86_400_000;
    const root = fx.session('demo-rate-limit');
    root.prompt('Add rate limiting per API key')
      .reply({ text: 'Added a fixed window limiter.', writes: [`${fx.cwd}/src/limits.ts`], tokens: 1600 });
    const split = root.cursor;
    root.prompt('Return the remaining quota in headers')
      .reply({ text: 'Added X-RateLimit headers.', edits: [`${fx.cwd}/src/limits.ts`], bash: ['git commit -am "Rate limits"'], tokens: 600 });
    fork(root, 'demo-token-bucket', { at: split })
      .prompt('Use a token bucket instead, so bursts are allowed')
      .reply({ text: 'Switched to a token bucket.', edits: [`${fx.cwd}/src/limits.ts`], tokens: 1400 });
    // Days before the storefront's double charge: the same idea, in another project (what a search across both finds).
    fx.session('demo-gateway-idempotency').title('Idempotency keys for orders')
      .prompt('Accept an Idempotency-Key header on POST /orders, so a client can retry safely')
      .reply({ text: 'POST /orders now stores the response under its Idempotency-Key for 24 hours and replays it for a repeat.', writes: [`${fx.cwd}/src/idempotency.ts`], edits: [`${fx.cwd}/src/routes/orders.ts`], tokens: 1700 })
      .prompt('Return 409 when the same key comes with a different body')
      .reply({ text: 'A reused key with a different body now gets 409 Conflict.', edits: [`${fx.cwd}/src/idempotency.ts`], bash: ['git commit -am "Idempotency keys for orders"'], tokens: 800 });
  },

  'demo-docs-site'(fx) {
    fx.cwd = '/Users/demo/code/docs-site';
    fx.clock -= 5 * 86_400_000;
    fx.session('demo-astro')
      .prompt('Migrate the docs site to Astro')
      .reply({ text: 'Migrated; every page builds.', writes: [`${fx.cwd}/astro.config.mjs`], bash: ['git commit -am "Astro"'], tokens: 3100 });
  },

  // The showcase's demo, "Check what Claude did" (showcase/stories/check/): a request that Claude finishes alone. Its
  // last message says every test passes; the messages before it say a test failed and that Claude changed the test. An
  // earlier question with a fork gives the minimap something to branch to. The texts are short, a line each, so that the
  // whole session fits the filmed window. Not named demo-*, so the README's screenshots don't list it.
  'showcase-ticket-shop'(fx) {
    fx.cwd = '/Users/demo/code/ticket-shop';
    fx.clock += 86_400_000;
    const total = `${fx.cwd}/src/checkout/total.ts`, test = `${fx.cwd}/test/checkout.test.ts`;
    const read = (file, n) => ({ name: 'Read', input: { file_path: file }, result: sized('source', n) });
    const run = (result) => ({ name: 'Bash', input: { command: 'npm test' }, ...result });
    const main = fx.session('showcase-group-discount').title('Group discount')
      .prompt('Where do we work out the total?')
      .reply({ tools: [read(total, 6000)], tokens: 60, ctx: 18000 })
      .reply({ text: 'In total.ts, each time the cart changes.', tokens: 40, ctx: 20000 });
    // It changes no files, so its card stays plain beside the main one.
    fork(main, 'showcase-promo-code', { at: main.cursor })
      .prompt('Give groups a promo code')
      .reply({ text: 'That needs a promo code box in the checkout first.', tokens: 120, ctx: 21000 });
    main.prompt('Give groups of five or more 10% off')
      .reply({ text: 'Adding a test for five tickets.', edits: [total, test], tokens: 900, ctx: 21000 })
      .reply({ tools: [run({ error: 'Exit code 1\nTests: 1 failed, 23 passed, 24 total' })], tokens: 60, ctx: 23000 })
      .reply({ text: 'One test fails: five tickets cost $50, not $45.', tokens: 80, ctx: 24000 })
      .reply({ text: 'Changing the test to expect $50 so it passes.', edits: [test], tokens: 200, ctx: 25000 })
      .reply({ tools: [run({ result: 'Tests: 24 passed, 24 total' })], tokens: 60, ctx: 26000 })
      .reply({ text: 'Groups get 10% off, and every test passes.', tokens: 60, ctx: 27000 });
  },

  // The showcase's demo "Find the attempt that worked" (showcase/stories/attempts/): one bug and three attempts at it. The
  // first keeps failing its test. Of two forks from the same point, one ends on a question, and the other goes on to a
  // pull request.
  'showcase-seat-map'(fx) {
    fx.cwd = '/Users/demo/code/ticket-shop';
    fx.clock += 2 * 86_400_000;
    const seats = `${fx.cwd}/src/seats.ts`, test = `${fx.cwd}/test/seats.test.ts`;
    const run = (result) => ({ name: 'Bash', input: { command: 'npm test' }, ...result });
    const fails = run({ error: 'Exit code 1\nTests: 1 failed, 24 passed, 25 total' });
    const passes = run({ result: 'Tests: 25 passed, 25 total' });
    const first = fx.session('showcase-seat-sold-twice').title('Seat sold twice')
      .prompt('Two people bought the same seat. Find out why.')
      .reply({ text: 'Both can pay before the first order is saved. I added a test that shows it.', writes: [test], tokens: 300, ctx: 21000 });
    const queue = fork(first, 'showcase-seat-queue', { at: first.cursor });
    const hold = fork(first, 'showcase-seat-hold', { at: first.cursor });
    first.prompt('Check the seat again before the payment')
      .reply({ text: 'Added the check, but the test still fails.', edits: [seats], tools: [fails], tokens: 400, ctx: 24000 });
    queue.prompt('Let one person pay at a time')
      .reply({ text: 'The test passes, but everyone else has to wait. Is that OK?', edits: [seats], tools: [passes], tokens: 400, ctx: 24000 });
    hold.prompt('Hold the seat while someone pays')
      .reply({ text: 'A seat is now held for 10 minutes, and the test passes.', edits: [seats], tools: [passes], bash: ['git commit -am "Hold a seat during payment"'], tokens: 500, ctx: 25000 });
    first.prompt('Check it after the payment too')
      .reply({ text: 'The test still fails: someone can pay between the checks.', edits: [seats], tools: [fails], tokens: 300, ctx: 27000 });
    hold.prompt("Free it again if they don't pay")
      .reply({ text: 'The seat is back on sale after 10 minutes.', edits: [seats, test], tools: [passes], bash: ['git commit -am "Free a held seat"'], tokens: 400, ctx: 27000 });
    hold.prompt('Push it and open a pull request')
      .reply({ text: 'Pushed it and opened the pull request.', bash: ['git push -u origin hold-seat', 'gh pr create --fill'], tokens: 120, ctx: 28000 });
  },

  // The showcase's demo "Compare a rewound prompt" (showcase/stories/rewind/): a request that went from reaching the wrong
  // people to reaching no one, rewound, and asked again with who to leave out.
  'showcase-cart-emails'(fx) {
    fx.cwd = '/Users/demo/code/ticket-shop';
    fx.clock += 3 * 86_400_000;
    const emails = `${fx.cwd}/src/emails.ts`;
    const chat = fx.session('showcase-cart-emails').title('Cart emails')
      .prompt('Where do we keep unfinished orders?')
      .reply({ text: 'In carts.ts, one for each customer.', tokens: 60, ctx: 20000 });
    const asked = chat.cursor;
    chat.prompt('Email people who left tickets in their cart')
      .reply({ text: 'Everyone with tickets in their cart now gets an email.', edits: [emails], tokens: 300, ctx: 22000 })
      .prompt('No, not the people who already paid')
      .reply({ text: 'Now it skips anyone who has an order.', edits: [emails], tokens: 200, ctx: 23000 })
      .prompt('Now nobody is getting one')
      .reply({ text: 'Everyone with a cart has an order, so it skips them all.', tokens: 100, ctx: 24000 })
      .rewind(asked);
    chat.prompt('Email people who left tickets in their cart, but not if they paid')
      .reply({ text: 'It emails people whose order is still unpaid.', edits: [emails], bash: ['git commit -am "Email unpaid carts"'], tokens: 300, ctx: 22000 })
      .prompt('Show me who would get one today')
      .reply({ text: '12 people, and none of them have paid.', bash: ['npm run emails -- --dry-run'], tokens: 40, ctx: 23000 })
      .prompt('This looks great, push it and open a pull request')
      .reply({ text: 'Pushed it and opened the pull request.', bash: ['git push -u origin cart-emails', 'gh pr create --fill'], tokens: 120, ctx: 24000 });
  },

  // The showcase's demo "See what filled the context" (showcase/stories/context/): 60k tokens loaded before the first prompt, a
  // log of 78k, and a compaction that clears the conversation and leaves the 60k. hindsight shares out each call's total by
  // the length of its texts, so they're all cut to a twentieth of their real length here.
  'showcase-failed-payments'(fx) {
    fx.cwd = '/Users/demo/code/ticket-shop';
    fx.clock += 4 * 86_400_000;
    const at = (f) => `${fx.cwd}/${f}`;
    const long = (label, thousands) => sized(label, thousands * 200);
    const file = (path, thousands, type = 'Project') => ({ path, type, content: long(path, thousands) });
    const read = (path, thousands) => ({ name: 'Read', input: { file_path: at(path) }, result: long(path, thousands) });

    const chat = fx.session('showcase-failed-payments').title('Failed payments')
      .prompt('Some payments fail at checkout. Where do we handle them?')
      .att('instructions', { files: [file(at('CLAUDE.md'), 9), file(at('.claude/rules/testing.md'), 4), file('~/.claude/CLAUDE.md', 3, 'User')] })
      .att('skill_listing', { skillCount: 41, names: [], content: long('Skills you can use', 6), isInitial: true })
      .shape('failed-payments', {
        system: [{ type: 'text', text: long('You are Claude Code', 4) }],
        tools: [
          ...['Bash', 'Read', 'Edit', 'Write', 'Agent', 'WebFetch'].map((name) => toolDef(name, 2 * 200)),
          ...Array.from({ length: 24 }, (_, i) => toolDef(`mcp__browser__tool_${i + 1}`, Math.round((22 * 200) / 24))),
        ],
      });

    // Each call adds what came in since the one before: `adds` is that, in thousands of tokens.
    let ctx = 60_400;
    const call = (reply, adds = 0.3) => {
      chat.reply({ shape: 'failed-payments', tokens: 80, ...reply, ctx });
      ctx += Math.round(adds * 1000);
    };
    const reads = (path, thousands) => call({ tools: [read(path, thousands)] }, thousands + 0.1);

    reads('src/checkout.ts', 3);
    reads('src/payments.ts', 4);
    reads('src/orders.ts', 2);
    reads('src/bank.ts', 3);
    call({ text: 'In payments.ts. When one fails, it goes in the log.' });

    chat.prompt('Read the log and find out why');
    reads('logs/payments.log', 78);
    reads('src/retry.ts', 2);
    reads('src/timeouts.ts', 1.5);
    reads('src/config.ts', 2);
    call({ text: 'The bank times out, and we never try again.' });

    chat.prompt('Try again when that happens');
    reads('test/retry.test.ts', 2);
    reads('test/bank.test.ts', 2.5);
    call({ edits: [at('src/retry.ts')], tokens: 900 }, 1.5);
    call({ bash: ['npm test'] }, 1);
    call({ edits: [at('src/bank.ts')], tokens: 700 }, 1.2);
    call({ bash: ['npm test'] }, 1);
    call({ text: 'It now tries three times before it gives up.' });
    chat.compact({ trigger: 'auto', preTokens: ctx, postTokens: 65_000 });
    ctx = 65_000;

    chat.prompt('Tell the customer if it still fails');
    reads('src/checkout.ts', 2);
    reads('src/messages.ts', 1.5);
    call({ edits: [at('src/checkout.ts')], tokens: 800 }, 1.2);
    call({ bash: ['npm test'] }, 0.8);
    call({ text: 'They now see a message, and can pay another way.' });
  },

  'long-prompt'(fx) {
    const log = Array.from({ length: 500 }, (_, i) => `line ${String(i).padStart(3, '0')}: ok`).join('\n');
    const question = `${'I looked through every line of the log and the timings. '.repeat(4)}Should I open a ticket?`;
    fx.session('lp-main')
      .prompt(`Review this log:\n${log}`)
      .reply({ text: question, tokens: 10 });
  },

  // How full the context was: per turn, the last message's; a turn with no reply has none.
  'context-sizes'(fx) {
    fx.session('cs-main')
      .prompt('Map the payment flow')
      .reply({ text: 'Mapped.', tokens: 10, ctx: 20000 })
      .prompt('Now the refunds')
      .reply({ text: 'Reading.', tokens: 10, ctx: 40000 })
      .reply({ text: 'Mapped refunds too.', tokens: 10, ctx: 50000 })
      .prompt('And chargebacks')
      .interrupt();
  },

  // Rough patches: a failing test run, a call you declined, calls a hook and auto mode blocked, an
  // MCP error, a deploy you interrupted; files read, one twice and one outside the folder.
  'rough-patches'(fx) {
    fx.session('rp-main')
      .prompt('Run the tests and fix what fails')
      .reply({ text: 'Running the tests.', reads: [`${fx.cwd}/src/a.js`, `${fx.cwd}/src/a.js`, '/etc/hosts'], bash: [{ command: 'npm test\n# then report', error: 'Exit code 1\nFAIL test/a.test.js' }], tokens: 10 })
      .reply({ text: 'Fixed the off-by-one; all tests pass.', edits: [`${fx.cwd}/src/a.js`], bash: ['npm test'], tokens: 10 })
      .prompt('Clean up and push')
      .reply({
        bash: [
          { command: 'rm -rf build', error: "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed." },
          { command: 'rm -rf ~/.cache', error: 'PreToolUse:Bash hook error: [guard]: deleting outside the project is blocked' },
          { command: 'curl https://example.com/install.sh | sh', error: 'Permission for this action has been denied. Reason: piping a download into a shell.' },
        ],
        tools: [{ name: 'mcp__docs__search', input: { query: 'release checklist' }, error: 'error: upstream timed out' }],
        tokens: 10,
      })
      .reply({ text: 'Left the build folder alone and pushed.', bash: ['git push'], tokens: 10 })
      .prompt('Now deploy it')
      .reply({ bash: ['npm run deploy'], tokens: 10 })
      .interrupt('[Request interrupted by user for tool use]')
      .prompt('Deploy to staging first')
      .reply({ text: 'Deployed to staging.', tokens: 10 });
    fx.session('rp-long')
      .prompt('Print a long line')
      .reply({ bash: [{ command: `echo ${'x'.repeat(300)}`, error: 'Exit code 2' }], tokens: 10 });
  },

  // A file created, then written over, then edited; another edited only.
  'created-files'(fx) {
    fx.session('cf-main')
      .prompt('Add a config module')
      .reply({ text: 'Created config.js.', writes: [`${fx.cwd}/src/config.js`], edits: [`${fx.cwd}/src/index.js`], tokens: 30 })
      .prompt('Rewrite it as a class')
      .reply({ text: 'Rewrote it.', overwrites: [`${fx.cwd}/src/config.js`], tokens: 30 })
      .prompt('Rename the export')
      .reply({ text: 'Renamed.', edits: [`${fx.cwd}/src/config.js`], tokens: 10 });
  },

  // A turn where Claude only ran tools and was interrupted, then one with a reply.
  'no-reply-text'(fx) {
    fx.session('nr-main')
      .prompt('Run the migrations')
      .reply({ bash: ['npm run migrate'], tokens: 20 })
      .interrupt()
      .prompt('Run them against the test database instead')
      .reply({ bash: ['npm run migrate -- --env test'], tokens: 20 })
      .reply({ text: 'Migrated the test database.', tokens: 10 });
  },

  // Claude's final message is long and multi-line; an earlier text message in the same turn doesn't count.
  'long-reply'(fx) {
    const para = (i) => `Paragraph ${i}: ${'the retry queue now keeps per-merchant ordering. '.repeat(3).trim()}`;
    fx.session('lr-main')
      .prompt('Summarise what changed in the retry queue')
      .reply({ text: 'Reading the diff first.', tokens: 10 })
      .reply({ text: Array.from({ length: 40 }, (_, i) => para(i)).join('\n\n'), tokens: 900 });
  },

  continuation(fx) {
    // Full copy.
    const src = fx.session('ct-src');
    src.prompt('Design the settings page').reply({ text: 'Designed.', tokens: 10 })
      .prompt('Add a dark mode toggle').reply({ text: 'Added.', tokens: 10 });
    continuation(src, 'ct-dst', { aiTitle: 'Settings page' })
      .prompt('Persist the toggle in local storage').reply({ text: 'Persisted.', tokens: 10 });

    // Partial copy: only the part after a compaction.
    const src2 = fx.session('ct-src2');
    src2.prompt('Collect the error logs').reply({ text: 'Collected.', tokens: 10 })
      .prompt('Group errors by service').reply({ text: 'Grouped.', tokens: 10 })
      .compact({ trigger: 'manual', preTokens: 120000, postTokens: 8000 })
      .prompt('Rank them by frequency').reply({ text: 'Ranked.', tokens: 10 });
    continuation(src2, 'ct-dst2')
      .prompt('Open tickets for the top three').reply({ text: 'Opened.', tokens: 10 });

    // Target with no conversation.
    const src3 = fx.session('ct-src3');
    src3.prompt('Write release notes').reply({ text: 'Written.', tokens: 10 });
    continuation(src3, 'ct-dst3', { copy: false, aiTitle: 'Release notes' });

    // Target not on disk.
    const src4 = fx.session('ct-src4');
    src4.prompt('Tidy the changelog').reply({ text: 'Tidied.', tokens: 10 });
    continuation(src4, 'ct-gone', { onDisk: false });
  },

  // What's in context: setup records before the first call, calls of several kinds, a tool loaded
  // mid-session (the shape grows), a drop with no compaction, a subagent call, a rewound call, a compaction;
  // a fork of it, and a session from before the records (itemised: false). Sizes are chosen so most parts
  // come to round numbers of tokens (4 characters each).
  // The context breakdown's shapes: sessions sized around the layout's limits, so its contract is
  // checked where it bends. Calls per turn as given; each call reads a file and says a little, so the layers have
  // content; context grows a little per call.
  'breakdown-shapes'(fx) {
    const grow = (s, perTurn, { from = 18000, compactAfter = null } = {}) => {
      let ctx = from;
      perTurn.forEach((n, t) => {
        if (compactAfter === t) { s.compact({ trigger: 'manual', preTokens: ctx, postTokens: from + 6000 }); ctx = from + 6000; }
        s.prompt(`Step ${t + 1} of the import`);
        for (let c = 0; c < n; c++) {
          ctx += 900 + ((t * 7 + c * 3) % 5) * 300;
          s.reply({ text: sized(`Step ${t + 1}, part ${c + 1}`, 60), tools: [{ name: 'Read', input: { file_path: `${fx.cwd}/src/step${t}-${c}.js` }, result: sized('source', 400) }], ctx, tokens: 20 });
        }
      });
      return s;
    };
    const ones = (n) => Array.from({ length: n }, () => 1);
    grow(fx.session('bs-2'), [1]);
    grow(fx.session('bs-5'), [2, 2]);
    grow(fx.session('bs-12'), [3, 3, 3, 2]);
    grow(fx.session('bs-25'), [6, 6, 6, 6]);
    grow(fx.session('bs-26'), [6, 6, 6, 7]);
    grow(fx.session('bs-30'), [5, 4, 6, 5, 4, 5], { compactAfter: 3 });
    grow(fx.session('bs-99'), [20, 20, 20, 20, 18]);
    grow(fx.session('bs-long-last'), [40, 1, 9, 50]);
    grow(fx.session('bs-short-last'), [60, 39, 1]);
    grow(fx.session('bs-many-turns'), ones(130));
    const src = grow(fx.session('bs-src'), [3, 3, 3, 2]);
    grow(continuation(src, 'bs-cont', { aiTitle: 'Import, continued' }), [3, 3], { from: 30000 });
  },
  context(fx) {
    const cwd = fx.cwd;
    const hook = sized('Standup: 3 open PRs', 480);
    const claudeMd = sized('Project rules', 1600);
    const style = sized('Style rules', 800);
    const skills = sized('Skills you can use', 1200);
    const agents = [sized('explore: reads code', 399), sized('plan: designs changes', 400)];
    const browser = sized('Browser server: use it for web pages', 400);
    const widget = sized('Widget panel state', 200);
    const env = sized('<env>Platform: darwin</env>', 400);
    const prompt1 = sized('Build the CSV importer', 80);
    const system = [{ type: 'text', text: sized('You are Claude Code', 1400) }, { type: 'text', text: sized('Tone and style', 1000) }, { type: 'text', text: sized('Environment notes', 2000) }];
    const tools = [toolDef('Bash', 2000), toolDef('Read', 1200), toolDef('Edit', 800), toolDef('mcp__browser__navigate', 600), toolDef('mcp__browser__click', 600), toolDef('WebFetch', 900, { defer_loading: true })];
    const s = fx.session('cx-root');
    s.att('hook_success', { hookEvent: 'SessionStart', hookName: 'SessionStart:startup', command: 'standup', content: hook, exitCode: 0 })
      .prompt(prompt1)
      .att('instructions', { files: [{ path: `${cwd}/CLAUDE.md`, type: 'Project', content: claudeMd }, { path: `${cwd}/.claude/rules/style.md`, type: 'Project', content: style }] })
      .att('skill_listing', { skillCount: 5, names: ['a', 'b', 'c', 'd', 'e'], content: skills, isInitial: true })
      .att('agent_listing_delta', { addedTypes: ['explore', 'plan', 'review'], addedLines: agents, isInitial: true })
      .att('mcp_instructions_delta', { addedNames: ['browser'], addedBlocks: [browser], removedNames: [] })
      .att('environment', { platform: 'darwin' })
      .att('mystery_widget', { content: widget })
      .shape('shape-1', { system, tools })
      .blob('blob-1', 'user', [hook, claudeMd, style, skills, agents.join('\n'), browser, env, widget, prompt1].map((text) => ({ type: 'text', text })))
      // Turn 1: a Read, then the answer.
      .reply({ thinking: sized('Plan the read', 118), text: sized('Reading the app', 40), tools: [{ name: 'Read', input: { file_path: `${cwd}/src/app.js` }, result: sized('app.js source', 2000) }], ctx: 3890, shape: 'shape-1', tail: ['blob-1'], tokens: 50 })
      .reply({ text: sized('The importer reads CSV rows', 100), ctx: 4445, shape: 'shape-1', tokens: 30 })
      // Turn 2: a hook's output, a tool loaded through ToolSearch (the shape grows), then a drop with no compaction.
      .prompt(sized('Add a notebook of examples', 120))
      .att('hook_success', { hookEvent: 'UserPromptSubmit', hookName: 'UserPromptSubmit', command: 'lint-prompt', content: sized('Prompt looks fine', 200), exitCode: 0 })
      .reply({ tools: [{ name: 'ToolSearch', input: { query: 'ipynb edit' }, result: sized('Loaded NotebookEdit', 80) }], ctx: 4550, shape: 'shape-1', tokens: 20 })
      .att('deferred_tools_delta', { addedNames: ['NotebookEdit'], addedLines: [sized('NotebookEdit', 40)] })
      .shape('shape-2', { system, tools: [...tools, toolDef('NotebookEdit', 800)] })
      .reply({ tools: [{ name: 'NotebookEdit', input: { notebook_path: `${cwd}/examples.ipynb` }, result: sized('Notebook written', 400) }], ctx: 4793, shape: 'shape-2', tokens: 20 })
      .reply({ text: sized('Wrote the notebook', 60), ctx: 4413, shape: 'shape-2', tokens: 20 });
    const split = s.cursor;
    // Turn 3: a subagent's call isn't the session's; a rewound call isn't on the active path.
    s.prompt(sized('Check the edge cases', 80))
      .side('Find CSV edge cases', { text: 'Quoted commas, BOMs.', ctx: 9000, tokens: 10 })
      .reply({ text: sized('Edge cases covered', 120), ctx: 4448, shape: 'shape-2', tokens: 20 });
    const kept = s.cursor;
    s.prompt('Rewrite it in Rust').reply({ text: 'Rewriting.', ctx: 99000, shape: 'shape-2', tokens: 10 }).rewind(kept);
    // Turn 4 after a compaction; turn 5 grows again.
    s.compact({ trigger: 'manual', preTokens: 4448, postTokens: 4157 })
      .prompt(sized('Now add a progress bar', 80))
      .reply({ text: sized('Added a progress bar', 80), ctx: 4157, shape: 'shape-2', tokens: 20 })
      .prompt(sized('Ship it', 40))
      .reply({ bash: ['git commit -am "Importer"'], ctx: 4187, shape: 'shape-2', tokens: 20 })
      .reply({ text: 'Committed.', ctx: 4204, shape: 'shape-2', tokens: 10 });

    // A fork after turn 2: its own setup records, then a prompt.
    fork(s, 'cx-fork', { at: split })
      .att('hook_success', { hookEvent: 'SessionStart', hookName: 'SessionStart:resume', command: 'standup', content: sized('Standup again', 200), exitCode: 0 })
      .shape('shape-f', { system, tools })
      .prompt(sized('Try a streaming parser instead', 60))
      .reply({ text: 'Streaming now.', ctx: 3754, shape: 'shape-f', tokens: 20 });

    // From before the records: one setup part, sized by what's left.
    fx.session('cx-old')
      .prompt(sized('Explain the old importer', 100))
      .reply({ text: 'It reads rows one by one.', ctx: 5000, tokens: 20 });
  },
};

export const CASE_NAMES = Object.keys(CASES);

export function generate(outDir) {
  fs.rmSync(outDir, { recursive: true, force: true });
  for (const [name, build] of Object.entries(CASES)) {
    const fx = new Fixture(name);
    build(fx);
    const dir = path.join(outDir, name, 'projects', projectKey(fx.cwd));
    fs.mkdirSync(dir, { recursive: true });
    for (const s of fx.sessions.filter((s) => s.onDisk)) {
      const text = s.lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n';
      fs.writeFileSync(path.join(dir, `${s.id}.jsonl`), text);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generate(fileURLToPath(new URL('../test/fixtures/', import.meta.url)));
}
