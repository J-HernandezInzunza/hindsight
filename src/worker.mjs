// The extractor, in a worker thread (D120): reading the transcripts takes seconds on a large config dir, and on
// the main thread it held up everything, the page itself included. The server sends each API call here and
// awaits the answer; the extractor and its read cache live as long as the server does.

import { parentPort, workerData } from 'node:worker_threads';
import { createExtractor } from './index.mjs';

const extractor = createExtractor({ configDir: workerData.configDir });
const CALLS = new Set(['index', 'session', 'search', 'text', 'context']);

parentPort.on('message', ({ id, method, args }) => {
  try {
    if (!CALLS.has(method)) throw new Error(`no such call: ${method}`);
    parentPort.postMessage({ id, value: extractor[method](...args) });
  } catch (err) {
    parentPort.postMessage({ id, error: String(err?.message ?? err) });
  }
});
