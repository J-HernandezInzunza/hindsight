import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doctorReport } from '../src/doctor.mjs';

const index = (sessions, projects, warnings = []) => ({
  sessions: Array.from({ length: sessions }, (_, i) => ({ id: `s${i}` })),
  projects: Array.from({ length: projects }, (_, i) => ({ key: `p${i}` })),
  warnings,
});

test('a healthy config dir', () => {
  assert.equal(doctorReport({ version: '0.1.0', node: '22.22.3', configDir: '/home/me/.claude', exists: true, index: index(2, 1), ms: 40 }), [
    'hindsight doctor',
    'hindsight: 0.1.0',
    'Node: 22.22.3',
    'Config dir: /home/me/.claude',
    'Sessions: 2 in 1 project',
    'Read 2 sessions in 0.0 s.',
    'Format warnings: none',
  ].join('\n'));
});

test('a missing config dir says so', () => {
  const out = doctorReport({ node: '24.1.0', configDir: '/nope', exists: false, index: index(0, 0), ms: 1 });
  assert.match(out, /^Config dir: \/nope \(not found\)$/m);
  assert.match(out, /^Sessions: 0 in 0 projects$/m);
});

test('a slow read carries the same note as serve', () => {
  assert.match(doctorReport({ node: '22.0.0', configDir: '/c', exists: true, index: index(700, 78), ms: 4_200 }), /Read 700 sessions in 4\.2 s\.\nThat's slower than hindsight aims for/);
});

test('format warnings are grouped by code: sessions affected, and record types for unknown records', () => {
  const warnings = [
    { sessionId: 'a', code: 'unknown-record', detail: 'hologram-sync' },
    { sessionId: 'a', code: 'unknown-record', detail: 'quantum-note' },
    { sessionId: 'b', code: 'unknown-record', detail: 'hologram-sync' },
    { sessionId: 'c', code: 'malformed-line', detail: '3 lines, first at line 2' },
  ];
  const out = doctorReport({ node: '22.0.0', configDir: '/c', exists: true, index: index(3, 1, warnings), ms: 1 });
  assert.match(out, /^Format warnings:\n {2}malformed-line: 1 session\n {2}unknown-record: 2 sessions \(hologram-sync, quantum-note\)$/m);
});
