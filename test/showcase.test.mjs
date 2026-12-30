// The showcase's demos (showcase/): that each plays what its captions say, and how a film is put together. No Chrome here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { frames } from '../showcase/film.mjs';
import { cueSheet, setStage } from '../showcase/stage.mjs';

const readJson = (file) => JSON.parse(fs.readFileSync(new URL(file, import.meta.url), 'utf8'));

// A page where everything is found at once, and nothing waits.
const page = { cdp: async () => ({}), js: async () => ({ x: 600, y: 415 }) };

for (const id of readJson('../showcase/showcase.json').stories) {
  test(`${id}: plays a step for each caption, in order, starting with the caption`, async () => {
    const story = { id, ...readJson(`../showcase/stories/${id}/story.json`) };
    const { play, session, setUp } = await import(`../showcase/stories/${id}/play.mjs`);
    const { actions, cues } = setStage(page, story, { pause: async () => {}, say: () => {} });
    await setUp?.(actions);
    assert.deepEqual(cues, [], 'what setUp does comes before the film');
    await play(actions);
    assert.deepEqual(cues.flatMap((cue) => cue.scene ?? []), story.scenes.map((scene) => scene.id));
    assert.ok(cues[0].scene, 'something happens before the first caption');
    for (const { caption } of story.scenes) assert.ok(caption.length <= 48, caption);
    const made = fs.readdirSync(new URL('./fixtures', import.meta.url), { recursive: true });
    assert.ok(made.some((file) => file.endsWith(`${session}.jsonl`)), `no made-up session named ${session}`);
  });
}

test('a caption can say which part of the page to light up first', async () => {
  const map = { x: 0.2, y: 0.1, width: 0.5, height: 0.85 };
  const { actions, cues } = setStage({ ...page, js: async () => map }, { id: 'any', scenes: [{ id: 'map', caption: 'One map' }] }, { pause: async () => {}, say: () => {} });
  await actions.scene('map', { highlight: '.lin' });
  assert.partialDeepStrictEqual(cues, [{ scene: 'map', highlight: map }]);
});

test('a film holds each picture until the next one', () => {
  const pictures = [{ at: 1000, data: 'a' }, { at: 1050, data: 'b' }, { at: 1055, data: 'c' }];
  assert.deepEqual([...frames({ pictures, start: 1000, end: 1200 })], ['a', 'a', 'c', 'c', 'c', 'c']);
});

test('cues are in seconds from the film’s first picture', () => {
  const cues = [{ at: 1400, scene: 'told' }, { at: 3350, click: { x: 0.5, y: 0.5 } }];
  assert.deepEqual(cueSheet(cues, { start: 1000, end: 9000 }, { width: 2400, height: 1660 }), {
    size: { width: 2400, height: 1660 },
    duration: 8,
    cues: [{ t: 0.4, scene: 'told' }, { t: 2.35, click: { x: 0.5, y: 0.5 } }],
  });
});
