// hindsight doctor: what to paste into a bug report. Counts, paths and record types only: no prompts.

import { readReport } from './server.mjs';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function doctorReport({ version, node, configDir, exists, index, ms }) {
  const lines = [
    'hindsight doctor',
    `hindsight: ${version}`,
    `Node: ${node}`,
    `Config dir: ${configDir}${exists ? '' : ' (not found)'}`,
    `Sessions: ${index.sessions.length} in ${plural(index.projects.length, 'project')}`,
    readReport(index.sessions.length, ms),
  ];
  const byCode = new Map(); // code -> { sessions, types }
  for (const w of index.warnings) {
    if (!byCode.has(w.code)) byCode.set(w.code, { sessions: new Set(), types: new Set() });
    byCode.get(w.code).sessions.add(w.sessionId);
    if (w.code === 'unknown-record') byCode.get(w.code).types.add(w.detail);
  }
  if (!byCode.size) return [...lines, 'Format warnings: none'].join('\n');
  lines.push('Format warnings:');
  for (const code of [...byCode.keys()].sort()) {
    const { sessions, types } = byCode.get(code);
    lines.push(`  ${code}: ${plural(sessions.size, 'session')}${types.size ? ` (${[...types].join(', ')})` : ''}`);
  }
  return lines.join('\n');
}
