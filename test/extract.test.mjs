// One test per fixture, asserting the exact contract output (index and session detail).
// Fixtures are built by scripts/build-fixtures.mjs; times there tick one minute per line from 09:00.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createExtractor } from '../src/index.mjs';

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const NOW = '2026-12-10T18:00:00.000Z';
const t = (hhmm) => `2026-01-05T${hhmm}:00.000Z`;

function open(name) {
  const configDir = path.join(FIXTURES, name);
  const x = createExtractor({ configDir, now: () => new Date(NOW) });
  return { configDir, index: x.index(), session: (id) => x.session(id), context: (id) => x.context(id) };
}

const zero = { commits: 0, pushes: 0, files: 0, outputTokens: 0, rewinds: 0, compactions: 0 };
const noQuestion = (prompt, reply) => ({ prompt, endsOnQuestion: false, assistantTail: null, reply });

test('simple-fork', () => {
  const { configDir, index, session } = open('simple-fork');
  assert.deepEqual(index, {
    version: 1,
    generatedAt: NOW,
    configDir,
    warnings: [],
    projects: [{ key: '-fx-simple-fork', cwd: '/fx/simple-fork', lastActive: t('09:16') }],
    sessions: [
      {
        id: 'sf-root',
        projectKey: '-fx-simple-fork',
        name: { custom: 'Health check', ai: 'Add health check endpoint', firstPrompt: 'Add a health check endpoint to the API' },
        parent: null,
        start: t('09:00'), end: t('09:13'),
        turnCount: 3,
        branches: ['main', 'health-check'],
        cwds: ['/fx/simple-fork'],
        totals: { commits: 1, pushes: 1, files: 2, outputTokens: 415, rewinds: 0, compactions: 0 },
        last: noQuestion('Push it to a new branch', 'Pushed.'),
      },
      {
        id: 'sf-fork',
        projectKey: '-fx-simple-fork',
        // The fork-generated "Health check (fork)" is not a user rename.
        name: { custom: null, ai: 'Add readiness check', firstPrompt: 'Add a readiness check as well' },
        parent: { id: 'sf-root', kind: 'fork', missing: false, afterTurn: 2, promptAtSplit: 'Yes, add tests', redo: null },
        start: t('09:14'), end: t('09:16'),
        turnCount: 1,
        branches: ['main'],
        cwds: ['/fx/simple-fork'],
        totals: { ...zero, files: 1, outputTokens: 90 },
        last: { prompt: 'Add a readiness check as well', endsOnQuestion: true, assistantTail: 'Done. Should readiness include the database?', reply: 'Done. Should readiness include the database?' },
      },
    ],
  });

  assert.deepEqual(session('sf-root'), {
    id: 'sf-root',
    inherited: [],
    turns: [
      { turn: 1, ts: t('09:00'), prompt: 'Add a health check endpoint to the API', truncated: false, outputTokens: 160, commits: 0, pushes: 0, files: ['src/server.js'], created: [], branchChange: null, reply: 'Added GET /health. Want tests too?', replyTruncated: false, earlier: [{ text: "I'll add it to the server.", truncated: false }], context: 12, contextByCall: [12, 12], toolCalls: 1, tools: { Edit: 1 }, failed: [], stopped: 0, read: [] },
      { turn: 2, ts: t('09:05'), prompt: 'Yes, add tests', truncated: false, outputTokens: 230, commits: 1, pushes: 0, files: ['test/server.test.js'], created: ['test/server.test.js'], branchChange: null, reply: 'Tests pass.', replyTruncated: false, earlier: [], context: 12, contextByCall: [12, 12], toolCalls: 3, tools: { Write: 1, Bash: 2 }, failed: [], stopped: 0, read: [] },
      { turn: 3, ts: t('09:11'), prompt: 'Push it to a new branch', truncated: false, outputTokens: 25, commits: 0, pushes: 1, files: [], created: [], branchChange: 'health-check', reply: 'Pushed.', replyTruncated: false, earlier: [], context: 12, contextByCall: [12], toolCalls: 1, tools: { Bash: 1 }, failed: [], stopped: 0, read: [] },
    ],
    rewinds: [],
    compactions: [],
    lastReply: 'Pushed.',
    // Fixtures before the records: setup is what's left after the prompt, at 4 characters a token.
    start: { total: 2, setup: { total: 2, itemised: false, parts: [{ kind: 'setup', label: 'Setup', tokens: 2 }] }, copied: 0 },
  });

  assert.deepEqual(session('sf-fork'), {
    id: 'sf-fork',
    inherited: [
      { sessionId: 'sf-root', turn: 1, ts: t('09:00'), prompt: 'Add a health check endpoint to the API' },
      { sessionId: 'sf-root', turn: 2, ts: t('09:05'), prompt: 'Yes, add tests' },
    ],
    turns: [
      { turn: 3, ts: t('09:14'), prompt: 'Add a readiness check as well', truncated: false, outputTokens: 90, commits: 0, pushes: 0, files: ['src/server.js'], created: [], branchChange: null, reply: 'Done. Should readiness include the database?', replyTruncated: false, earlier: [], context: 12, contextByCall: [12], toolCalls: 1, tools: { Edit: 1 }, failed: [], stopped: 0, read: [] },
    ],
    rewinds: [],
    compactions: [],
    lastReply: 'Done. Should readiness include the database?',
    start: { total: 11, setup: { total: 0, itemised: false, parts: [{ kind: 'setup', label: 'Setup', tokens: 0 }] }, copied: 11 },
  });

  assert.equal(session('no-such-session'), null);
});

test('sidechain: subagent lines, meta lines, commands, interrupts and tool results are not turns', () => {
  const { index, session } = open('sidechain');
  assert.deepEqual(index.sessions, [
    {
      id: 'sc-main',
      projectKey: '-fx-sidechain',
      name: { custom: null, ai: null, firstPrompt: 'Find all TODO comments' },
      parent: null,
      start: t('09:00'), end: t('09:14'),
      turnCount: 3,
      branches: ['main'],
      cwds: ['/fx/sidechain'],
      totals: { ...zero, outputTokens: 85 },
      last: noQuestion('Group them by directory instead', 'Grouped by directory.'),
    },
  ]);
  assert.deepEqual(session('sc-main').turns.map((x) => [x.turn, x.ts, x.prompt, x.outputTokens, x.files]), [
    [1, t('09:02'), 'Find all TODO comments', 60, []],
    [2, t('09:08'), 'Group them by file', 10, []],
    [3, t('09:11'), 'Group them by directory instead', 15, []],
  ]);
  // The subagent's edit and its "Found 3." are not the turn's; the trailing subagent reply isn't turn 3's.
  assert.deepEqual(session('sc-main').turns.map((x) => [x.turn, x.reply, x.toolCalls]), [
    [1, 'Found 3 TODO comments.', 1],
    [2, 'Grouping', 0],
    [3, 'Grouped by directory.', 0],
  ]);
});

test('malformed-lines: one warning per session, the rest still parses', () => {
  const { index } = open('malformed-lines');
  assert.deepEqual(index.warnings, [
    { sessionId: 'ml-main', code: 'malformed-line', detail: '3 lines, first at line 2' },
  ]);
  assert.deepEqual(index.sessions.map((s) => [s.id, s.turnCount, s.totals.outputTokens, s.last.prompt]), [
    ['ml-main', 1, 50, 'Summarise the README'],
  ]);
});

test('unknown-records: one warning per unknown type, none for known types', () => {
  const { index } = open('unknown-records');
  assert.deepEqual(index.warnings, [
    { sessionId: 'ur-main', code: 'unknown-record', detail: 'hologram-sync' },
    { sessionId: 'ur-main', code: 'unknown-record', detail: 'quantum-note' },
    { sessionId: 'ur-main', code: 'unknown-record', detail: '(none)' },
  ]);
  assert.deepEqual(index.sessions.map((s) => [s.id, s.turnCount, s.totals.outputTokens]), [['ur-main', 1, 40]]);
});

test('split-assistant-message: tokens count once per message id, the largest value', () => {
  const { index, session } = open('split-assistant-message');
  assert.deepEqual(index.sessions[0].totals, { ...zero, commits: 1, files: 2, outputTokens: 345 });
  assert.deepEqual(session('sm-main').turns, [
    { turn: 1, ts: t('09:00'), prompt: 'Rename the helper and update its callers', truncated: false, outputTokens: 345, commits: 1, pushes: 0, files: ['src/a.js', 'src/b.js'], created: [], branchChange: null, reply: 'Updated both callers.', replyTruncated: false, earlier: [{ text: 'Renaming.', truncated: false }], context: 12, contextByCall: [12, 12], toolCalls: 3, tools: { Edit: 2, Bash: 1 }, failed: [], stopped: 0, read: [] },
  ]);
});

test('rewind: only active-path turns count; each rewind lists what it discarded', () => {
  const { index, session } = open('rewind');
  assert.deepEqual(index.sessions, [
    {
      id: 'rw-main',
      projectKey: '-fx-rewind',
      name: { custom: null, ai: null, firstPrompt: 'Create a config loader' },
      parent: null,
      start: t('09:00'), end: t('09:16'),
      turnCount: 3,
      branches: ['main'],
      cwds: ['/fx/rewind'],
      // The commit and src/env.js were on discarded turns.
      totals: { commits: 0, pushes: 0, files: 1, outputTokens: 200, rewinds: 2, compactions: 0 },
      last: noQuestion('Validate with a schema instead', 'Validated.'),
    },
  ]);
  const detail = session('rw-main');
  assert.deepEqual(detail.turns.map((x) => [x.turn, x.ts, x.prompt, x.outputTokens, x.files]), [
    [1, t('09:00'), 'Create a config loader', 100, ['src/config.js']],
    [2, t('09:10'), 'Support JSON and env overrides', 70, ['src/config.js']],
    [3, t('09:15'), 'Validate with a schema instead', 30, []],
  ]);
  assert.deepEqual(detail.turns.map((x) => [x.turn, x.reply, x.toolCalls]), [
    [1, 'Created.', 1],
    [2, 'Supported.', 1],
    [3, 'Validated.', 0],
  ]);
  assert.deepEqual(detail.rewinds, [
    {
      afterTurn: 1,
      discarded: [{ ts: t('09:03'), prompt: 'Switch it to YAML' }, { ts: t('09:07'), prompt: 'Also support env overrides' }],
      commits: 1, files: 2,
    },
    { afterTurn: 2, discarded: [{ ts: t('09:13'), prompt: 'Add a schema' }], commits: 0, files: 0 },
  ]);
});

test('compaction: turns before a boundary still count; each compaction is listed', () => {
  const { index, session } = open('compaction');
  assert.deepEqual(index.sessions, [
    {
      id: 'cp-main',
      projectKey: '-fx-compaction',
      name: { custom: null, ai: null, firstPrompt: 'Plan the data migration' },
      parent: null,
      start: t('09:00'), end: t('09:15'),
      turnCount: 4,
      branches: ['main'],
      cwds: ['/fx/compaction'],
      totals: { commits: 0, pushes: 0, files: 1, outputTokens: 1480, rewinds: 0, compactions: 2 },
      last: { prompt: 'Now production', endsOnQuestion: true, assistantTail: 'Which time window should I use?', reply: 'Which time window should I use?' },
    },
  ]);
  const detail = session('cp-main');
  assert.deepEqual(detail.turns.map((x) => [x.turn, x.prompt, x.outputTokens]), [
    [1, 'Plan the data migration', 500],
    [2, 'Write the migration script', 900],
    [3, 'Run it against staging', 50],
    [4, 'Now production', 30],
  ]);
  assert.deepEqual(detail.rewinds, []);
  assert.deepEqual(detail.compactions, [
    { afterTurn: 2, ts: t('09:06'), trigger: 'manual', preTokens: 182000, postTokens: 12400 },
    { afterTurn: 3, ts: t('09:12'), trigger: 'auto', preTokens: 160000, postTokens: 9000 },
  ]);
});

test('fork-of-fork: conversation turn numbers, inherited turns credited to the session that owns them', () => {
  const { index, session } = open('fork-of-fork');
  const pick = (s) => [s.id, s.name.custom, s.parent, s.start, s.turnCount, s.last.prompt];
  assert.deepEqual(index.sessions.map(pick), [
    ['ff-root', 'CLI design', null, t('09:00'), 3, 'Add a --quiet flag'],
    ['ff-a', null, { id: 'ff-root', kind: 'fork', missing: false, afterTurn: 2, promptAtSplit: 'Add a --json flag', redo: null }, t('09:06'), 2, 'Write the help text'],
    ['ff-b', null, { id: 'ff-a', kind: 'fork', missing: false, afterTurn: 3, promptAtSplit: 'Add a --verbose flag instead', redo: null }, t('09:10'), 1, 'Generate a man page'],
  ]);
  assert.deepEqual(session('ff-b').inherited, [
    { sessionId: 'ff-root', turn: 1, ts: t('09:00'), prompt: 'Sketch the CLI interface' },
    { sessionId: 'ff-root', turn: 2, ts: t('09:02'), prompt: 'Add a --json flag' },
    { sessionId: 'ff-a', turn: 3, ts: t('09:06'), prompt: 'Add a --verbose flag instead' },
  ]);
  assert.deepEqual(session('ff-b').turns.map((x) => [x.turn, x.prompt]), [[4, 'Generate a man page']]);
  assert.deepEqual(session('ff-a').turns.map((x) => [x.turn, x.prompt]), [[3, 'Add a --verbose flag instead'], [4, 'Write the help text']]);
});

test('forks-at-one-split: several forks share the split turn', () => {
  const { index } = open('forks-at-one-split');
  assert.deepEqual(index.sessions.map((s) => [s.id, s.parent?.afterTurn ?? null, s.parent?.promptAtSplit ?? null, s.parent?.redo ?? null]), [
    ['ms-root', null, null, null],
    ['ms-a', 1, 'Draft the onboarding email', null],
    ['ms-b', 1, 'Draft the onboarding email', null],
    ['ms-c', 1, 'Draft the onboarding email', null],
  ]);
});

test('fork-before-turn-1: a fork that copied only a pre-prompt line splits after turn 0', () => {
  const { index, session } = open('fork-before-turn-1');
  assert.deepEqual(index.sessions.find((s) => s.id === 'fb-a').parent,
    { id: 'fb-root', kind: 'fork', missing: false, afterTurn: 0, promptAtSplit: null, redo: null });
  assert.deepEqual(session('fb-a').inherited, []);
  assert.deepEqual(session('fb-a').turns.map((x) => [x.turn, x.prompt]), [[1, 'Set up a monorepo instead']]);
});

test('fork-no-turns: a fork with no turns of its own', () => {
  const { index, session } = open('fork-no-turns');
  assert.deepEqual(index.sessions.map((s) => s.id), ['fn-root', 'fn-a']);
  assert.deepEqual(index.sessions[1], {
    id: 'fn-a',
    projectKey: '-fx-fork-no-turns',
    name: { custom: null, ai: null, firstPrompt: null },
    parent: { id: 'fn-root', kind: 'fork', missing: false, afterTurn: 2, promptAtSplit: 'Add an index', redo: null },
    start: null, end: null,
    turnCount: 0,
    branches: [],
    cwds: [],
    totals: zero,
    last: { prompt: null, endsOnQuestion: false, assistantTail: null, reply: null },
  });
  assert.deepEqual(session('fn-a'), {
    id: 'fn-a',
    inherited: [
      { sessionId: 'fn-root', turn: 1, ts: t('09:00'), prompt: 'Profile the slow query' },
      { sessionId: 'fn-root', turn: 2, ts: t('09:02'), prompt: 'Add an index' },
    ],
    turns: [],
    rewinds: [],
    compactions: [],
    lastReply: null,
    start: null,
  });
});

const redoOf = (index) => Object.fromEntries(index.sessions.filter((s) => s.parent).map((s) => [s.id, s.parent.redo]));

test('redo-same: same prompt after normalizing case and whitespace', () => {
  const { index } = open('redo-same');
  assert.deepEqual(redoOf(index), { 'rs-a': 'same' });
  assert.equal(index.sessions.find((s) => s.id === 'rs-a').parent.promptAtSplit, 'Write a parser for the log format');
});

test('redo-edited: close by words, or the old prompt is a word-boundary prefix of the new one', () => {
  const { index } = open('redo-edited');
  assert.deepEqual(redoOf(index), { 're-a': 'edited', 're-b': 'edited' });
});

test('near-miss: same long path prefix, different file, is not a redo', () => {
  const { index } = open('near-miss');
  assert.deepEqual(redoOf(index), { 'nm-a': null, 'nm-b': null });
});

test('fork-from-rewound: a fork of rewound turns splits at the rewind point and keeps its copied turns', () => {
  const { index, session } = open('fork-from-rewound');
  assert.deepEqual(index.sessions.find((s) => s.id === 'fr-a').parent,
    { id: 'fr-root', kind: 'fork', missing: false, afterTurn: 1, promptAtSplit: 'Add caching to the API client', redo: null });
  assert.deepEqual(session('fr-a').inherited, [
    { sessionId: 'fr-root', turn: 1, ts: t('09:00'), prompt: 'Add caching to the API client' },
    { sessionId: 'fr-root', turn: 2, ts: t('09:02'), prompt: 'Use an LRU cache' },
  ]);
  assert.deepEqual(session('fr-a').turns.map((x) => [x.turn, x.prompt]), [[3, 'Make the LRU size configurable']]);
  assert.deepEqual(session('fr-root').rewinds.map((r) => [r.afterTurn, r.discarded.map((d) => d.prompt)]), [[1, ['Use an LRU cache']]]);
});

test('missing-parent: the parent file is gone; numbering and history come from the copies', () => {
  const { index, session } = open('missing-parent');
  assert.deepEqual(index.sessions, [
    {
      id: 'mp-a',
      projectKey: '-fx-missing-parent',
      name: { custom: null, ai: null, firstPrompt: 'Remove the retries and fix the race' },
      parent: { id: 'mp-gone', kind: 'fork', missing: true, afterTurn: null, promptAtSplit: null, redo: null },
      start: t('09:04'), end: t('09:05'),
      turnCount: 1,
      branches: ['main'],
      cwds: ['/fx/missing-parent'],
      totals: { ...zero, outputTokens: 10 },
      last: noQuestion('Remove the retries and fix the race', 'Fixed.'),
    },
  ]);
  assert.deepEqual(session('mp-a').inherited, [
    { sessionId: 'mp-gone', turn: 1, ts: t('09:00'), prompt: 'Investigate the flaky test' },
    { sessionId: 'mp-gone', turn: 2, ts: t('09:02'), prompt: 'Add retries' },
  ]);
  assert.deepEqual(session('mp-a').turns.map((x) => [x.turn, x.prompt]), [[3, 'Remove the retries and fix the race']]);
});

test('relocation: a move into a worktree is noted; paths stay relative to where each edit ran', () => {
  const { index, session } = open('relocation');
  assert.deepEqual(index.projects, [{ key: '-fx-relocation', cwd: '/fx/relocation', lastActive: t('09:07') }]);
  const s = index.sessions[0];
  assert.deepEqual([s.branches, s.cwds, s.totals.files], [
    ['main', 'feature-x'],
    ['/fx/relocation', '/fx/relocation/.claude/worktrees/feature-x'],
    2,
  ]);
  assert.deepEqual(session('rl-main').turns.map((x) => [x.turn, x.files, x.branchChange]), [
    [1, ['src/app.js'], null],
    [2, ['src/app.js', '/fx/relocation/README.md'], 'feature-x'],
  ]);
});

test('continuation: the conversation moved to a new file; copied turns are inherited, not counted twice', () => {
  const { index, session } = open('continuation');
  const cont = (id, afterTurn, promptAtSplit) => ({ id, kind: 'continuation', missing: false, afterTurn, promptAtSplit, redo: null });
  const pick = (s) => [s.id, s.name, s.parent, s.start, s.end, s.turnCount, s.totals.compactions];
  assert.deepEqual(index.sessions.map(pick), [
    ['ct-src', { custom: null, ai: null, firstPrompt: 'Design the settings page' }, null, t('09:00'), t('09:03'), 2, 0],
    ['ct-dst', { custom: null, ai: 'Settings page', firstPrompt: 'Persist the toggle in local storage' },
      cont('ct-src', 2, 'Add a dark mode toggle'), t('09:05'), t('09:06'), 1, 0],
    ['ct-src2', { custom: null, ai: null, firstPrompt: 'Collect the error logs' }, null, t('09:07'), t('09:15'), 3, 1],
    // Only the part after the source's compaction was copied; numbering still follows the source.
    ['ct-dst2', { custom: null, ai: null, firstPrompt: 'Open tickets for the top three' },
      cont('ct-src2', 3, 'Rank them by frequency'), t('09:17'), t('09:18'), 1, 0],
    ['ct-src3', { custom: null, ai: null, firstPrompt: 'Write release notes' }, null, t('09:19'), t('09:20'), 1, 0],
    // The target of ct-src4 is not on disk: ct-src4 is an ordinary root.
    ['ct-src4', { custom: null, ai: null, firstPrompt: 'Tidy the changelog' }, null, t('09:22'), t('09:23'), 1, 0],
    // A target with no conversation.
    ['ct-dst3', { custom: null, ai: 'Release notes', firstPrompt: null }, cont('ct-src3', 1, 'Write release notes'), null, null, 0, 0],
  ]);
  assert.deepEqual(index.warnings, []);

  assert.deepEqual(session('ct-dst'), {
    id: 'ct-dst',
    inherited: [
      { sessionId: 'ct-src', turn: 1, ts: t('09:00'), prompt: 'Design the settings page' },
      { sessionId: 'ct-src', turn: 2, ts: t('09:02'), prompt: 'Add a dark mode toggle' },
    ],
    turns: [
      { turn: 3, ts: t('09:05'), prompt: 'Persist the toggle in local storage', truncated: false, outputTokens: 10, commits: 0, pushes: 0, files: [], created: [], branchChange: null, reply: 'Persisted.', replyTruncated: false, earlier: [], context: 12, contextByCall: [12], toolCalls: 0, tools: {}, failed: [], stopped: 0, read: [] },
    ],
    rewinds: [],
    compactions: [],
    lastReply: 'Persisted.',
    start: { total: 8, setup: { total: 0, itemised: false, parts: [{ kind: 'setup', label: 'Setup', tokens: 0 }] }, copied: 8 },
  });
  assert.deepEqual(session('ct-dst2').inherited, [{ sessionId: 'ct-src2', turn: 3, ts: t('09:14'), prompt: 'Rank them by frequency' }]);
  assert.deepEqual(session('ct-dst2').turns.map((x) => [x.turn, x.prompt]), [[4, 'Open tickets for the top three']]);
  assert.deepEqual(session('ct-dst2').compactions, []);
  assert.deepEqual(session('ct-src2').compactions, [{ afterTurn: 2, ts: t('09:12'), trigger: 'manual', preTokens: 120000, postTokens: 8000 }]);
  assert.deepEqual(session('ct-dst3').inherited, []);
  // Claude's text before the move belongs to the source, not the target.
  assert.equal(index.sessions.find((s) => s.id === 'ct-dst3').last.reply, null);
  assert.equal(session('ct-dst3').lastReply, null);
});

test('windows-paths: drive letters and backslashes; inside the cwd is relative, separators as reported', () => {
  const { index, session } = open('windows-paths');
  assert.deepEqual(index.projects.map((p) => [p.key, p.cwd]), [['C--fx-windows-paths', 'C:\\fx\\windows-paths']]);
  assert.equal(index.sessions[0].totals.files, 5);
  assert.deepEqual(session('wp-main').turns[0].files, [
    'src\\app.js',
    'src/lib.js',
    'docs\\a.md',
    'C:\\fx\\windows-paths-old\\x.js',
    'D:\\notes.md',
  ]);
});

test('long-prompt: text caps (index 200 on one line, detail 4,000 flagged, assistant tail 160)', () => {
  const { index, session } = open('long-prompt');
  const log = Array.from({ length: 500 }, (_, i) => `line ${String(i).padStart(3, '0')}: ok`).join('\n');
  const full = `Review this log:\n${log}`;
  const s = index.sessions[0];
  assert.equal(s.name.firstPrompt, full.replace(/\s+/g, ' ').slice(0, 200));
  assert.equal(s.last.prompt, s.name.firstPrompt);
  assert.equal(s.last.endsOnQuestion, true);
  assert.equal(s.last.assistantTail.length, 160);
  assert.ok(s.last.assistantTail.endsWith('timings. Should I open a ticket?'));
  const [turn] = session('lp-main').turns;
  assert.equal(turn.truncated, true);
  assert.equal(turn.prompt, full.slice(0, 4000));
});

test('long-reply: Claude\'s last reply (index 200 on one line, detail 4,000); only the last text message counts', () => {
  const { index, session } = open('long-reply');
  const para = (i) => `Paragraph ${i}: ${'the retry queue now keeps per-merchant ordering. '.repeat(3).trim()}`;
  const full = Array.from({ length: 40 }, (_, i) => para(i)).join('\n\n');
  const s = index.sessions[0];
  assert.equal(s.last.reply, full.replace(/\s+/g, ' ').slice(0, 200));
  assert.equal(s.last.endsOnQuestion, false);
  assert.equal(session('lr-main').lastReply, full.slice(0, 4000));
  // Per turn: the turn's final text, newlines kept, capped at 4,000, and marked when cut.
  assert.equal(session('lr-main').turns[0].reply, full.slice(0, 4000));
  assert.equal(session('lr-main').turns[0].replyTruncated, true);
});

test('no-reply-text: a turn where Claude wrote no text has a null reply but still counts its tool calls', () => {
  const { session } = open('no-reply-text');
  assert.deepEqual(session('nr-main').turns.map((x) => [x.turn, x.reply, x.toolCalls]), [
    [1, null, 1],
    [2, 'Migrated the test database.', 1],
  ]);
});

test('created-files: a turn lists the files it created; writing over or editing one isn\'t creating it', () => {
  const { session } = open('created-files');
  assert.deepEqual(session('cf-main').turns.map((x) => [x.turn, x.files, x.created]), [
    [1, ['src/index.js', 'src/config.js'], ['src/config.js']],
    [2, ['src/config.js'], []],
    [3, ['src/config.js'], []],
  ]);
});

test('context-sizes: each turn\'s context is its last message\'s (input + cache read + cache creation); none without a reply', () => {
  const { session } = open('context-sizes');
  assert.deepEqual(session('cs-main').turns.map((x) => [x.turn, x.context]), [[1, 20000], [2, 50000], [3, null]]);
  // Every call in order, one per message (a message split across lines is one call).
  assert.deepEqual(session('cs-main').turns.map((x) => x.contextByCall), [[20000], [40000, 50000], []]);
});

test('demo (README screenshots): parses cleanly; three attempts from one point, each ending its own way', () => {
  const { index, session } = open('demo-storefront');
  assert.deepEqual(index.warnings, []);
  const byId = Object.fromEntries(index.sessions.map((s) => [s.id, s]));
  const root = byId['demo-double-charge'];
  assert.equal(root.name.custom, 'Double charge on payment retry');
  // The original: stuck, with a rewind, a compaction, failed runs and a stop, and nothing committed.
  assert.deepEqual([root.totals.rewinds, root.totals.compactions, root.totals.commits, root.totals.pushes], [1, 1, 0, 0]);
  assert.deepEqual(session('demo-double-charge').turns.map((t) => [t.failed.length, t.stopped]), [[0, 0], [0, 0], [1, 0], [1, 0], [2, 0], [0, 1]]);
  // Two forks after turn 2, each another way rather than a redo, each in its own worktree.
  for (const id of ['demo-charge-lock', 'demo-idempotency']) {
    assert.deepEqual([byId[id].parent.afterTurn, byId[id].parent.redo], [2, null]);
    assert.ok(byId[id].cwds.at(-1).includes('/.claude/worktrees/'), id);
  }
  assert.equal(byId['demo-charge-lock'].last.endsOnQuestion, true);
  // The one that got there: four turns past a rewind, two commits and a push.
  const won = byId['demo-idempotency'];
  assert.deepEqual([won.turnCount, won.totals.rewinds, won.totals.commits, won.totals.pushes, won.last.endsOnQuestion], [4, 1, 2, 1, false]);
  assert.deepEqual(session('demo-idempotency').turns.map((t) => t.files), [['server/charge.ts', 'src/api/payments.ts'], ['server/charge.ts', 'server/charge.retry.test.ts'], [], []]);
  for (const name of ['demo-api-gateway', 'demo-docs-site']) assert.deepEqual(open(name).index.warnings, []);
});

test('showcase demo: Claude says every test passes, and its earlier messages say how', () => {
  const { index, session } = open('showcase-ticket-shop');
  assert.deepEqual(index.warnings, []);
  const [asked, turn] = session('showcase-group-discount').turns;
  assert.deepEqual([asked.earlier ?? [], asked.files], [[], []]);
  assert.equal(turn.reply, 'Groups get 10% off, and every test passes.');
  assert.deepEqual(turn.earlier.map((m) => m.text), [
    'Adding a test for five tickets.',
    'One test fails: five tickets cost $50, not $45.',
    'Changing the test to expect $50 so it passes.',
  ]);
  const promo = index.sessions.find((s) => s.id === 'showcase-promo-code');
  assert.deepEqual([promo.parent.id, promo.parent.afterTurn, promo.totals.files], ['showcase-group-discount', 1, 0]);
});

test('showcase demo: three attempts at one bug, and only the last reaches a pull request', () => {
  const { index, session } = open('showcase-seat-map');
  assert.deepEqual(index.warnings, []);
  const byId = Object.fromEntries(index.sessions.map((s) => [s.id, s]));
  const [first, queue, hold] = [byId['showcase-seat-sold-twice'], byId['showcase-seat-queue'], byId['showcase-seat-hold']];
  for (const fork of [queue, hold]) assert.deepEqual([fork.parent.id, fork.parent.afterTurn], [first.id, 1]);
  const facts = (s) => [s.turnCount, s.totals.commits, s.totals.pushes];
  assert.deepEqual([first, queue, hold].map(facts), [[3, 0, 0], [1, 0, 0], [3, 2, 1]]);
  assert.deepEqual(session(first.id).turns.map((t) => t.failed?.length ?? 0), [0, 1, 1]);
  assert.equal(first.last.reply, 'The test still fails: someone can pay between the checks.');
  assert.equal(queue.last.reply, 'The test passes, but everyone else has to wait. Is that OK?');
  assert.equal(hold.last.reply, 'Pushed it and opened the pull request.');
});

test('showcase demo: a prompt rewound after three turns, and its new wording kept to a pull request', () => {
  const { index, session } = open('showcase-cart-emails');
  assert.deepEqual(index.warnings, []);
  const { turns, rewinds } = session('showcase-cart-emails');
  assert.deepEqual(rewinds.map((r) => [r.afterTurn, r.discarded.map((t) => t.prompt)]), [
    [1, ['Email people who left tickets in their cart', 'No, not the people who already paid', 'Now nobody is getting one']],
  ]);
  assert.equal(turns[1].prompt, 'Email people who left tickets in their cart, but not if they paid');
  assert.deepEqual(turns.map((t) => [t.commits ?? 0, t.pushes ?? 0]), [[0, 0], [1, 0], [0, 0], [0, 1]]);
  assert.equal(turns[2].reply, '12 people, and none of them have paid.');
  assert.equal(turns[3].reply, 'Pushed it and opened the pull request.');
});

test('showcase demo: 60k before the first prompt, a log that more than doubles it, and a compaction that leaves the 60k', () => {
  const { index, context } = open('showcase-failed-payments');
  assert.deepEqual(index.warnings, []);
  const { start, calls } = context('showcase-failed-payments');
  assert.equal(Math.round(start.setup.total / 1000), 60);
  assert.deepEqual(start.setup.parts.map((p) => p.label), ['browser', 'CLAUDE.md files', 'Built-in tools', 'Skills listing', 'System prompt']);
  const [before, after] = [calls[5], calls[6]]; // the chart's 7th call has the log in it
  assert.ok(after.total > 2 * before.total);
  assert.equal(Math.round(after.added['tool:Read'] / 1000), 78);
  assert.equal(calls[17].after, 'compaction');
});

test('rough-patches: tools by name, failed calls with why, stops and files read', () => {
  const { index, session } = open('rough-patches');
  assert.deepEqual(index.warnings, []);
  const turns = session('rp-main').turns;
  assert.deepEqual(turns.map((x) => [x.turn, x.toolCalls, x.tools]), [
    [1, 6, { Read: 3, Bash: 2, Edit: 1 }],
    [2, 5, { Bash: 4, mcp__docs__search: 1 }],
    [3, 1, { Bash: 1 }],
    [4, 0, {}],
  ]);
  assert.deepEqual(turns.map((x) => x.failed), [
    // A failing test run: only the command's first line.
    [{ at: 4, tool: 'Bash', command: 'npm test', why: 'error' }],
    [
      { at: 1, tool: 'Bash', command: 'rm -rf build', why: 'declined' }, // you said no at the prompt
      { at: 2, tool: 'Bash', command: 'rm -rf ~/.cache', why: 'blocked' }, // a PreToolUse hook
      { at: 3, tool: 'Bash', command: 'curl https://example.com/install.sh | sh', why: 'blocked' }, // auto mode
      { at: 4, tool: 'mcp__docs__search', command: null, why: 'error' },
    ],
    [],
    [],
  ]);
  // Interrupted mid-deploy ("…for tool use"): the stop counts in the turn it cut short.
  assert.deepEqual(turns.map((x) => x.stopped), [0, 0, 1, 0]);
  // Distinct, in order; inside the working directory relative to it, else absolute.
  assert.deepEqual(turns.map((x) => x.read), [['src/a.js', '/etc/hosts'], [], [], []]);
});

test('stopped: the plain interruption marker counts too', () => {
  assert.deepEqual(open('context-sizes').session('cs-main').turns.map((x) => x.stopped), [0, 0, 1]);
  assert.deepEqual(open('no-reply-text').session('nr-main').turns.map((x) => x.stopped), [1, 0]);
});

test('failed: a long command is cut to 200 characters', () => {
  const turn = open('rough-patches').session('rp-long').turns[0];
  assert.equal(turn.failed[0].command, `echo ${'x'.repeat(195)}`);
});

// What's in context. The fixture's sizes are chosen so parts come to round numbers: 4 characters a
// token at the start, 1 in 10 for the drop, 1 in 2 after the compaction, 1 in 5 for the fork.
function openContext() {
  const x = createExtractor({ configDir: path.join(FIXTURES, 'context'), now: () => new Date(NOW) });
  return { session: (id) => x.session(id), context: (id) => x.context(id) };
}

const CX_START = {
  total: 3870,
  setup: {
    total: 3870,
    itemised: true,
    parts: [
      { kind: 'system', label: 'System prompt', tokens: 1100 },
      { kind: 'tools', label: 'Built-in tools', tokens: 1000, items: [{ label: 'Bash', tokens: 500 }, { label: 'Read', tokens: 300 }, { label: 'Edit', tokens: 200 }] },
      { kind: 'instructions', label: 'CLAUDE.md files', tokens: 600, items: [{ label: '/fx/context/CLAUDE.md', tokens: 400 }, { label: '/fx/context/.claude/rules/style.md', tokens: 200 }] },
      { kind: 'mcp', label: 'browser', tokens: 400, items: [{ label: '2 tools', tokens: 300 }, { label: 'Instructions', tokens: 100 }] },
      { kind: 'skills', label: 'Skills listing', count: 5, tokens: 300 },
      { kind: 'agents', label: 'Agent types', count: 3, tokens: 200 },
      { kind: 'hooks', label: 'Hook output', tokens: 120, items: [{ label: 'SessionStart · startup', tokens: 120 }] },
      { kind: 'other', label: 'Other', tokens: 100 }, // the first message's text no record accounts for
      { kind: 'attachment:mystery_widget', label: 'mystery_widget', tokens: 50 }, // a type the parser doesn't know
    ],
  },
  copied: 0,
};

test('context: session detail has start, what the first call held before your first prompt, by part', () => {
  const { session } = openContext();
  assert.deepEqual(session('cx-root').start, CX_START);
});

test('context: every own call, exact totals, what each added; the count restarts after a drop and a compaction', () => {
  const { context } = openContext();
  assert.deepEqual(context('cx-root'), {
    sessionId: 'cx-root',
    start: CX_START,
    calls: [
      { turn: 1, call: 1, total: 3890, added: { prompt: 20 } },
      { turn: 1, call: 2, total: 4445, added: { text: 55, 'tool:Read': 500 } }, // thinking counts as text
      { turn: 2, call: 1, total: 4550, added: { text: 25, prompt: 30, reminder: 50 } }, // a hook's output is a reminder
      { turn: 2, call: 2, total: 4793, added: { text: 13, 'tool:ToolSearch': 20, setup: 210 } }, // NotebookEdit loaded
      // Dropped with no compaction: the whole conversation, scaled to the total less setup (3870 + 210).
      { turn: 2, call: 3, total: 4413, after: 'cleared', added: { prompt: 20, text: 45, 'tool:Read': 200, reminder: 20, 'tool:ToolSearch': 8, 'tool:NotebookEdit': 40 } },
      { turn: 3, call: 1, total: 4448, added: { text: 15, prompt: 20 } }, // the subagent's and the rewound calls aren't here
      { turn: 4, call: 1, total: 4157, after: 'compaction', added: { summary: 37, prompt: 40 } },
      { turn: 5, call: 1, total: 4187, added: { text: 20, prompt: 10 } },
      { turn: 5, call: 2, total: 4204, added: { text: 16, 'tool:Bash': 1 } }, // largest remainder: 16.49 and 0.51
    ],
  });
});

test('context: a fork\'s start is its own setup plus the copied conversation', () => {
  const { context } = openContext();
  assert.deepEqual(context('cx-fork'), {
    sessionId: 'cx-fork',
    start: {
      total: 3742,
      setup: {
        total: 1960,
        itemised: true,
        parts: [
          { kind: 'system', label: 'System prompt', tokens: 880 },
          { kind: 'tools', label: 'Built-in tools', tokens: 800, items: [{ label: 'Bash', tokens: 400 }, { label: 'Read', tokens: 240 }, { label: 'Edit', tokens: 160 }] },
          { kind: 'mcp', label: 'browser', tokens: 240, items: [{ label: '2 tools', tokens: 240 }] },
          { kind: 'hooks', label: 'Hook output', tokens: 40, items: [{ label: 'SessionStart · resume', tokens: 40 }] },
        ],
      },
      copied: 1782,
    },
    calls: [{ turn: 3, call: 1, total: 3754, added: { prompt: 12 } }],
  });
});

test('context: a session from before the records has one setup part, itemised false', () => {
  const { context } = openContext();
  assert.deepEqual(context('cx-old'), {
    sessionId: 'cx-old',
    start: { total: 4975, setup: { total: 4975, itemised: false, parts: [{ kind: 'setup', label: 'Setup', tokens: 4975 }] }, copied: 0 },
    calls: [{ turn: 1, call: 1, total: 5000, added: { prompt: 25 } }],
  });
});

test('context: an unknown session is null; a session with no call of its own has start null and no calls', () => {
  const x = createExtractor({ configDir: path.join(FIXTURES, 'fork-no-turns') });
  assert.equal(x.context('nope'), null);
  assert.deepEqual(x.context('fn-a'), { sessionId: 'fn-a', start: null, calls: [] });
  assert.equal(x.session('fn-a').start, null);
});

test('context: on every fixture the numbers reconcile as the data contract says', () => {
  const sum = (o) => Object.values(o).reduce((n, v) => n + v, 0);
  for (const name of fs.readdirSync(FIXTURES)) {
    const x = createExtractor({ configDir: path.join(FIXTURES, name) });
    for (const { id, parent } of x.index().sessions) {
      const { start, calls } = x.context(id);
      const detail = x.session(id);
      assert.deepEqual(detail.start, start, `${name}/${id}: detail's start is the payload's`);
      assert.deepEqual(calls.map((c) => c.total), detail.turns.flatMap((t) => t.contextByCall), `${name}/${id}: totals are contextByCall`);
      assert.deepEqual(calls.map((c) => [c.turn, c.call]), detail.turns.flatMap((t) => t.contextByCall.map((_, i) => [t.turn, i + 1])), `${name}/${id}: turn and call place each`);
      if (!start) { assert.equal(calls.length, 0); continue; }
      assert.equal(sum(Object.fromEntries(start.setup.parts.map((p, i) => [i, p.tokens]))), start.setup.total, `${name}/${id}: parts add up`);
      for (const p of start.setup.parts) if (p.items) assert.equal(p.items.reduce((n, i) => n + i.tokens, 0), p.tokens, `${name}/${id}: items add up`);
      assert.equal(start.total, start.setup.total + start.copied, `${name}/${id}: start = setup + copied`);
      if (!parent) assert.equal(start.copied, 0);
      assert.equal(start.total + sum(calls[0].added), calls[0].total, `${name}/${id}: start + first added = first total`);
      for (let i = 1; i < calls.length; i++) {
        const c = calls[i];
        const grew = c.total - calls[i - 1].total;
        if (c.after) assert.ok(['compaction', 'cleared'].includes(c.after));
        else assert.equal(sum(c.added), grew, `${name}/${id}: call ${i + 1} adds up to its growth`);
        if (grew < 0) assert.ok(c.after, `${name}/${id}: a drop has after`);
        for (const v of Object.values(c.added)) assert.ok(Number.isInteger(v) && v >= 0);
      }
    }
  }
});
