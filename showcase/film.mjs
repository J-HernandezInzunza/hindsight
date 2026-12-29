// Films a Chrome tab without a window: Chrome sends a picture each time the page changes, with when it did, and ffmpeg
// makes a film of them.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { until } from '../scripts/chrome.mjs';

const FPS = 30;

/** Starts filming, once the first picture is in. The returned stop() gives the pictures and when the film starts and ends. */
export async function startFilming({ cdp, on }) {
  const pictures = [];
  on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    pictures.push({ at: metadata.timestamp * 1000, data: Buffer.from(data, 'base64') });
    cdp('Page.screencastFrameAck', { sessionId }).catch(() => {}); // Chrome sends no more until it has this
  });
  await cdp('Page.startScreencast', { format: 'jpeg', quality: 95 });
  await until(() => pictures.length > 0, "Chrome's first picture of the page");
  return async () => {
    const end = Date.now();
    await cdp('Page.stopScreencast');
    return { pictures, start: pictures[0].at, end };
  };
}

/** The picture on screen at each frame of the film: the last one from before it. */
export function* frames({ pictures, start, end }) {
  let i = 0;
  for (let n = 0; n < ((end - start) / 1000) * FPS; n++) {
    while (pictures[i + 1]?.at <= start + (n * 1000) / FPS) i++;
    yield pictures[i].data;
  }
}

export async function develop(film, mp4) {
  // JPEG has its own idea of colour, so it's converted to what a video player expects. H.264 needs even sides.
  const colour = 'scale=in_range=pc:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709';
  const ffmpeg = spawn('ffmpeg', ['-v', 'error', '-y',
    '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-',
    '-vf', `crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0,${colour},format=yuv420p`,
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '12', '-movflags', '+faststart', mp4],
  { stdio: ['pipe', 'inherit', 'inherit'] });
  const finished = once(ffmpeg, 'close');
  await pipeline(Readable.from(frames(film)), ffmpeg.stdin);
  const [code] = await finished;
  if (code !== 0) throw new Error(`ffmpeg couldn't make ${mp4}`);
}

export function filmSize(mp4) {
  const [width, height] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', mp4], { encoding: 'utf8' }).split(',').map(Number);
  return { width, height };
}
