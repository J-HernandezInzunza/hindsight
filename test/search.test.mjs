// Full-text search: prompts, Claude's replies and edited files, every word in one turn, each turn
// found once in the session that owns it, rewound prompts marked. Uses the demo-storefront fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createExtractor } from '../src/index.mjs';
import { readTranscript } from '../src/parse.mjs';

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));
const open = (name) => createExtractor({ configDir: path.join(FIXTURES, name) });
const demo = open('demo-storefront');
const hits = (r) => r.results.map((x) => [x.sessionId, x.turn, x.rewound]);
const t = (hhmm) => `2026-01-05T${hhmm}:00.000Z`;

// Words match inside longer ones ("charge" in charge.ts), which is what finds paths and identifiers.
test('search: a word in a prompt and a reply finds the turn, and the rewound prompt too, newest first', () => {
  const r = demo.search('cart charge');
  assert.equal(r.q, 'cart charge');
  assert.equal(r.total, 3);
  assert.deepEqual(r.results.slice(0, 2), [
    { sessionId: 'demo-idempotency', turn: 4, ts: t('09:33'), rewound: false, where: ['prompt', 'reply', 'file'], snippet: 'Key it on a hash of the cart contents, so a changed cart is a new charge', file: 'server/charge.ts', at: 24, length: 72,
      count: 9, places: [
        { where: 'prompt', snippet: 'Key it on a hash of the cart contents, so a changed cart is a new charge', matches: 3, shown: true },
        { where: 'reply', snippet: 'The key now includes a hash of the cart, so a changed cart is a new charge and a retry of the same cart is not. Added a test for both.', matches: 4, shown: true },
        { where: 'file', snippet: 'server/charge.ts', matches: 1, shown: false },
        { where: 'file', snippet: 'server/charge.retry.test.ts', matches: 1, shown: false },
      ] },
    { sessionId: 'demo-idempotency', turn: 4, ts: t('09:30'), rewound: true, where: ['prompt'], snippet: 'Key it on the cart id, so the same cart always gets the same charge', file: null, at: 14, length: 67,
      count: 3, places: [{ where: 'prompt', snippet: 'Key it on the cart id, so the same cart always gets the same charge', matches: 3, shown: true }] },
  ]);
  assert.deepEqual(hits(r)[2], ['demo-charge-lock', 3, false]); // the other fork's prompt
});

test('search: a turn a fork inherited is found once, in the session that owns it', () => {
  assert.deepEqual(hits(demo.search('find out why')), [['demo-double-charge', 1, false]]);
});

test('search: every word must be in the same turn, in any order and case', () => {
  assert.deepEqual(hits(demo.search('REDIS preview')), [['demo-charge-lock', 4, false]]);
  assert.equal(demo.search('reproduces idempotency').total, 0); // turn 2 and turn 3
});

test('search: a quoted phrase matches only as written', () => {
  assert.deepEqual(hits(demo.search('"retry test"')), [['demo-double-charge', 4, false], ['demo-idempotency', 3, false], ['demo-charge-lock', 3, false], ['demo-double-charge', 3, false]]);
  assert.equal(demo.search('"test retry"').total, 0);
});

test('search: a quoted word matches whole words only, in any case', () => {
  // "Pay" in a prompt and a reply, not inside PayButton.tsx or payments.ts.
  assert.deepEqual(hits(demo.search('"pay"')), [['demo-double-charge', 3, false], ['demo-double-charge', 1, false]]);
  assert.deepEqual(hits(demo.search('"PAY"')), hits(demo.search('"pay"')));
  // "." and "/" end a word, so a quoted word still finds a path; "payments" isn't "payment".
  assert.ok(demo.search('"lock"').results.some((r) => r.file === 'server/lock.ts'));
  assert.ok(!demo.search('"payment"').results.some((r) => r.file === 'src/api/payments.ts'));
  // An edge that isn't a word character has no boundary to check.
  assert.equal(demo.search('".tsx"').total, demo.search('.tsx').total);
});

test('search: a quoted phrase matches across a line break or extra spaces', (tt) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hindsight-phrase-'));
  tt.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'projects', 'p'), { recursive: true });
  const rec = (o) => JSON.stringify({ cwd: '/p', sessionId: 's1', timestamp: t('09:00'), isSidechain: false, ...o });
  fs.writeFileSync(path.join(dir, 'projects', 'p', 's1.jsonl'), [
    rec({ type: 'user', uuid: 'u1', parentUuid: null, message: { role: 'user', content: 'Check the payment\nform, then the payment   form tests' } }),
    rec({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } }),
  ].join('\n'));
  const r = createExtractor({ configDir: dir }).search('"Payment Form"');
  assert.equal(r.total, 1);
  assert.equal(r.results[0].count, 2);
  assert.equal(r.results[0].at, 10);
});

test('search: a file path matches, and says which file', () => {
  const [r] = demo.search('lock.ts').results;
  assert.deepEqual([r.sessionId, r.turn, r.where, r.file, r.snippet], ['demo-charge-lock', 3, ['file'], 'server/lock.ts', 'server/lock.ts']);
});

test('search: a reply match shows the reply around the words', () => {
  const [r] = demo.search('216 tests').results;
  assert.deepEqual([r.turn, r.where], [5, ['reply']]);
  assert.equal(r.snippet, 'All 216 tests pass, including the two new ones.');
});

test('search: turns found only by a file come after turns found in a prompt or reply', () => {
  // "retry" is in the prompts or replies of turns 1 and 3 to 6; turn 2 only writes server/charge.retry.test.ts.
  const r = demo.search('retry').results.filter((x) => x.sessionId === 'demo-double-charge' && !x.rewound);
  const fileOnly = r.map((x) => x.where.length === 1 && x.where[0] === 'file');
  assert.deepEqual(fileOnly, [...fileOnly].sort((a, b) => a - b), 'no prompt or reply match after a file-only one');
  assert.deepEqual(r.filter((x) => !fileOnly[r.indexOf(x)]).map((x) => x.turn), [6, 5, 4, 3, 1]);
  assert.deepEqual(r.filter((x) => fileOnly[r.indexOf(x)]).map((x) => x.turn), [2]);
});

test('search: a query under 2 characters, or only spaces and quotes, finds nothing', () => {
  for (const q of ['', ' ', 'a', '""', ' " ']) assert.deepEqual(demo.search(q), { q, total: 0, results: [] });
});

test('search: results stop at the limit, and total counts them all', () => {
  const r = demo.search('charge', 2);
  assert.equal(r.results.length, 2);
  assert.ok(r.total > 2);
});

test('search: a long text gives a snippet of about 160 characters around the match, cut with …', () => {
  const x = open('long-prompt');
  const id = x.index().sessions[0].id;
  const { prompt } = x.session(id).turns[0];
  const word = [...prompt.matchAll(/line \d+/g)].at(-1)[0]; // near the end, past the first 160
  const [r] = x.search(`"${word}"`).results;
  assert.ok(r.snippet.length <= 162, `snippet is ${r.snippet.length} characters`);
  assert.ok(r.snippet.toLowerCase().includes(word.toLowerCase()));
  assert.ok(r.snippet.startsWith('…'));
  // Where the match is in the whole prompt, and how long the prompt is, past the detail's 4,000 cut.
  assert.equal(r.at, x.text(id, 1).prompt.text.indexOf(word));
  const [far] = x.search('"line 499"').results;
  assert.equal(far.length, 6516);
  assert.equal(far.at, 6516 - 'line 499: ok'.length);
});

test('search: every text block of a reply is searched, not only the last', () => {
  const line = (o) => JSON.stringify({ timestamp: t('09:00'), cwd: '/x', ...o });
  const tr = readTranscript([
    line({ type: 'user', uuid: 'u1', parentUuid: null, message: { role: 'user', content: 'Explain the plan' } }),
    line({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'First, the webhook retries.' }, { type: 'text', text: 'Then the queue.' }] } }),
  ].join('\n'));
  assert.equal(tr.lines[1].assistant.text, 'Then the queue.'); // unchanged: the reply is the last block
  assert.deepEqual(tr.lines[1].assistant.texts, ['First, the webhook retries.', 'Then the queue.']);
});

// ---------- every place in a turn ----------

test('search: every match in the turn is counted; nearby matches share a place, one per snippet', () => {
  const x = open('long-prompt');
  const id = x.index().sessions[0].id;
  const { prompt, reply } = x.text(id, 1);
  const [r] = x.search('line').results;
  const n = (text) => text.toLowerCase().split('line').length - 1;
  assert.equal(r.count, n(prompt.text) + n(reply.text), 'the prompt and the reply');
  assert.equal(r.places.length, 10, 'at most 10 places');
  assert.ok(r.places.reduce((a, p) => a + p.matches, 0) < r.count, 'the rest are past the last place');
  for (const p of r.places) {
    assert.equal(p.where, 'prompt');
    assert.ok(p.snippet.length <= 162, p.snippet);
    assert.equal(p.snippet.toLowerCase().split('line').length - 1, p.matches, p.snippet);
  }
  assert.equal(new Set(r.places.map((p) => p.snippet)).size, 10, 'no two places repeat a snippet');
});

test("search: each of Claude's messages gives its own places, all shown in the turn", (tt) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hindsight-places-'));
  tt.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'projects', 'p'), { recursive: true });
  const rec = (o) => JSON.stringify({ cwd: '/p', sessionId: 's1', timestamp: t('09:00'), isSidechain: false, ...o });
  fs.writeFileSync(path.join(dir, 'projects', 'p', 's1.jsonl'), [
    rec({ type: 'user', uuid: 'u1', parentUuid: null, message: { role: 'user', content: 'Fix the webhook' } }),
    rec({ type: 'assistant', uuid: 'a1', parentUuid: 'u1', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'Looking at the webhook handler.' }] } }),
    rec({ type: 'assistant', uuid: 'a2', parentUuid: 'a1', message: { id: 'm2', role: 'assistant', content: [{ type: 'text', text: 'The webhook now retries.' }] } }),
  ].join('\n'));
  const [r] = createExtractor({ configDir: dir }).search('webhook').results;
  assert.equal(r.count, 3);
  assert.deepEqual(r.places, [
    { where: 'prompt', snippet: 'Fix the webhook', matches: 1, shown: true },
    { where: 'reply', snippet: 'Looking at the webhook handler.', matches: 1, shown: true },
    { where: 'reply', snippet: 'The webhook now retries.', matches: 1, shown: true },
  ]);
});

test("session: each turn carries Claude's earlier messages, before its last, each cut at 4,000", (tt) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hindsight-earlier-'));
  tt.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'projects', 'p'), { recursive: true });
  const rec = (o) => JSON.stringify({ cwd: '/p', sessionId: 's1', timestamp: t('09:00'), isSidechain: false, ...o });
  const long = 'x'.repeat(4100);
  const said = (uuid, parentUuid, id, text) => rec({ type: 'assistant', uuid, parentUuid, message: { id, role: 'assistant', content: [{ type: 'text', text }] } });
  fs.writeFileSync(path.join(dir, 'projects', 'p', 's1.jsonl'), [
    rec({ type: 'user', uuid: 'u1', parentUuid: null, message: { role: 'user', content: 'Fix the webhook' } }),
    said('a1', 'u1', 'm1', 'Looking at the webhook handler.'),
    said('a2', 'a1', 'm2', long),
    said('a3', 'a2', 'm3', 'The webhook now retries.'),
    rec({ type: 'user', uuid: 'u2', parentUuid: 'a3', message: { role: 'user', content: 'Thanks' } }),
    said('a4', 'u2', 'm4', 'Done.'),
  ].join('\n'));
  const [one, two] = createExtractor({ configDir: dir }).session('s1').turns;
  assert.deepEqual(one.earlier, [
    { text: 'Looking at the webhook handler.', truncated: false },
    { text: long.slice(0, 4000), truncated: true },
  ]);
  assert.equal(one.reply, 'The webhook now retries.');
  assert.deepEqual(two.earlier, []);
});

test('search: the server counts matches as the view marks them', () => {
  const [r] = demo.search('cart charge').results;
  const { prompt } = demo.text('demo-idempotency', 4);
  assert.equal(r.places[0].matches, splitMatches(prompt.text, queryTerms('cart charge')).filter(([, m]) => m).length);
});

// ---------- the view's side (web/model.js) ----------
import { queryTerms, splitMatches, groupHits, sessionMatches, matchCount } from '../web/model.js';
import { searchTerms } from '../src/index.mjs';

test('queryTerms: the view reads a query exactly as the server does', () => {
  for (const q of ['', 'a', 'Apple Pay', '  "payment form"  stripe', '"unclosed quote', '""', 'a"b"c', ' " ', 'WEBHOOK   retry', '"Pay"', '"  a  b "']) {
    assert.deepEqual(queryTerms(q), searchTerms(q), q);
  }
  assert.deepEqual(queryTerms('Stripe "card form"'), ['"card form"', 'stripe']);
  assert.deepEqual(queryTerms('"a"'), [], 'quotes don\'t count toward 2 characters');
});

test('splitMatches: marks every term in any case, merging overlaps, and keeps the rest as is', () => {
  assert.deepEqual(splitMatches('Retry the Webhook retry', ['retry', 'webhook']),
    [['Retry', true], [' the ', false], ['Webhook', true], [' ', false], ['retry', true]]);
  assert.deepEqual(splitMatches('webhooks', ['web', 'hook']), [['webhook', true], ['s', false]]);
  assert.deepEqual(splitMatches('nothing here', ['zzz']), [['nothing here', false]]);
  assert.deepEqual(splitMatches('', ['a']), []);
});

test('splitMatches: a quoted term marks whole words, across any whitespace', () => {
  assert.deepEqual(splitMatches('Pay for payment, pay.', ['"pay"']),
    [['Pay', true], [' for payment, ', false], ['pay', true], ['.', false]]);
  assert.deepEqual(splitMatches('the payment\n  form', ['"payment form"']), [['the ', false], ['payment\n  form', true]]);
  assert.deepEqual(splitMatches('a.tsx b', ['".tsx"']), [['a', false], ['.tsx', true], [' b', false]]);
  assert.deepEqual(splitMatches('Payment.tsx', ['"payment"', 'tsx']), [['Payment', true], ['.', false], ['tsx', true]]);
});

test('groupHits: sessions in the order they first appear, each one\'s hits in reading order, with their index', () => {
  const r = [
    { sessionId: 'b', turn: 11, ts: '4' }, { sessionId: 'a', turn: 3, ts: '3' },
    { sessionId: 'b', turn: 2, ts: '2' }, { sessionId: 'b', turn: 2, ts: '1', rewound: true },
  ];
  assert.deepEqual(groupHits(r), [
    { sessionId: 'b', hits: [{ r: r[3], i: 3 }, { r: r[2], i: 2 }, { r: r[0], i: 0 }] },
    { sessionId: 'a', hits: [{ r: r[1], i: 1 }] },
  ]);
});

test('matchCount: names the places when they hold more than one match each, so rows and count agree', () => {
  const r = (count, matches) => ({ count, places: matches.map((m) => ({ matches: m })) });
  assert.equal(matchCount(r(1, [1])), '1 match');
  assert.equal(matchCount(r(3, [1, 1, 1])), '3 matches');
  assert.equal(matchCount(r(5, [1, 1, 2, 1])), '5 matches in 4 places');
  assert.equal(matchCount(r(2, [2])), '2 matches in 1 place');
  // Places stop at 10: how many more places there are isn't known, so only the matches.
  assert.equal(matchCount(r(504, [11, 13, 12, 12, 12, 13, 12, 12, 12, 13])), '504 matches');
});

// ---------- full text ----------
const fixtureFile = (name, id) => {
  const dir = path.join(FIXTURES, name, 'projects');
  return path.join(dir, fs.readdirSync(dir)[0], `${id}.jsonl`);
};

test("text: a turn's prompt and final reply in full, with their length and transcript line", () => {
  const r = open('long-prompt').text('lp-main', 1);
  assert.equal(r.sessionId, 'lp-main');
  assert.equal(r.turn, 1);
  assert.equal(r.file, fixtureFile('long-prompt', 'lp-main'));
  assert.deepEqual([r.prompt.text.length, r.prompt.length, r.prompt.line], [6516, 6516, 1]);
  assert.ok(r.prompt.text.endsWith('line 499: ok'));
  assert.deepEqual([r.reply.length, r.reply.line], [247, 2]);
  const lr = open('long-reply').text('lr-main', 1);
  assert.deepEqual([lr.reply.text.length, lr.reply.length, lr.reply.line], [6468, 6468, 3]); // the last message
});

test('text: a rewound prompt is picked by its time; it has no reply', () => {
  const r = demo.text('demo-idempotency', 4, { rewound: t('09:30') });
  assert.deepEqual(r.prompt, { text: 'Key it on the cart id, so the same cart always gets the same charge', length: 67, line: 27 }); // its line in the fork's transcript
  assert.equal(r.reply, null);
  assert.equal(demo.text('demo-idempotency', 4).prompt.text, 'Key it on a hash of the cart contents, so a changed cart is a new charge');
});

test('text: an unknown session, turn or rewound time is null', () => {
  assert.equal(demo.text('nope', 1), null);
  assert.equal(demo.text('demo-double-charge', 99), null);
  assert.equal(demo.text('demo-idempotency', 1), null); // inherited, not the fork's own
  assert.equal(demo.text('demo-idempotency', 4, { rewound: t('10:00') }), null);
});

test('text: over the cap, no text, only its length and line', () => {
  const x = createExtractor({ configDir: path.join(FIXTURES, 'long-prompt'), textCap: 1000 });
  const r = x.text('lp-main', 1);
  assert.deepEqual(r.prompt, { text: null, length: 6516, line: 1 });
  assert.equal(r.reply.text.length, 247); // under the cap
});

test("sessionMatches: one session's results top to bottom, a rewound prompt before the turn that replaced it", () => {
  const r = [
    { sessionId: 'a', turn: 6, ts: '06' }, { sessionId: 'b', turn: 1, ts: '01' },
    { sessionId: 'a', turn: 4, ts: '05', rewound: false }, { sessionId: 'a', turn: 4, ts: '04', rewound: true },
  ];
  assert.deepEqual(sessionMatches(r, 'a').map((x) => x.i), [3, 2, 0]);
  assert.deepEqual(sessionMatches(r, 'zz'), []);
});
