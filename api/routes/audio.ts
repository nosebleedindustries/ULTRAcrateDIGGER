import { Hono } from 'hono';
import { spawn, spawnSync, type ChildProcessByStdio } from 'node:child_process';
import type { Readable } from 'node:stream';

const YT_DLP = process.env.YT_DLP_PATH || 'yt-dlp';
const YT_DLP_SCRIPT = process.env.YT_DLP_SCRIPT;
const YT_DLP_PREFIX = YT_DLP_SCRIPT ? [YT_DLP_SCRIPT] : [];
const MAX_ACTIVE = 2;
let active = 0;
let availabilityChecked = 0;
let availability = false;

function available() {
  const now = Date.now();
  if (now - availabilityChecked < 60_000) return availability;
  availabilityChecked = now;
  const probe = spawnSync(YT_DLP, [...YT_DLP_PREFIX, '--version'], { stdio: 'ignore', timeout: 5000 });
  availability = !probe.error && probe.status === 0;
  return availability;
}

export const audioRoutes = new Hono();
audioRoutes.get('/health', c => c.json({ ok: true, audioBridge: available(), active }));

audioRoutes.get('/:videoId', async c => {
  const videoId = c.req.param('videoId');
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId))
    return c.json({ error: 'Invalid YouTube video ID.' }, 400);
  if (!available())
    return c.json({ error: 'Audio bridge unavailable: yt-dlp is required.' }, 503);
  if (active >= MAX_ACTIVE)
    return c.json({ error: 'Two audio transfers are already running. Try again shortly.' }, 503);

  active++;
  let yt: ChildProcessByStdio<null, Readable, Readable> | undefined;
  let timeout: NodeJS.Timeout | undefined;
  let firstTimeout: NodeJS.Timeout | undefined;
  let stderr = '';
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    active = Math.max(0, active - 1);
    if (timeout) clearTimeout(timeout);
    if (firstTimeout) clearTimeout(firstTimeout);
    c.req.raw.signal.removeEventListener('abort', abort);
  };
  const kill = () => { yt?.kill('SIGKILL'); cleanup(); };
  const abort = () => kill();
  c.req.raw.signal.addEventListener('abort', abort, { once: true });

  try {
    const ytProcess = spawn(YT_DLP, [
      ...YT_DLP_PREFIX,
      '--no-playlist', '--no-warnings', '--force-ipv4',
      '--socket-timeout', '20', '--retries', '2',
      '-f', 'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio', '-o', '-',
      `https://www.youtube.com/watch?v=${videoId}`,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    yt = ytProcess;
    ytProcess.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-8000); });
    timeout = setTimeout(kill, 180_000);

    const firstChunk = await new Promise<Buffer>((resolve, reject) => {
      const settle = () => {
        ytProcess.stdout.off('data', onData);
        ytProcess.off('error', onError);
        ytProcess.off('close', onClose);
        if (firstTimeout) clearTimeout(firstTimeout);
      };
      const onData = (chunk: Buffer) => { settle(); resolve(chunk); };
      const onError = (error: Error) => { settle(); reject(error); };
      const onClose = (code: number | null) => {
        settle();
        reject(new Error(code === 0 ? 'The source returned no audio.' : stderr.trim() || `Audio extraction failed (${code}).`));
      };
      ytProcess.stdout.once('data', onData);
      ytProcess.once('error', onError);
      ytProcess.once('close', onClose);
      firstTimeout = setTimeout(() => {
        settle(); reject(new Error('The audio source took too long to respond.'));
      }, 90_000);
      c.req.raw.signal.addEventListener('abort', () => {
        settle(); reject(new Error('Audio transfer cancelled.'));
      }, { once: true });
    });

    const source = ytProcess.stdout;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(firstChunk);
        source.on('data', (chunk: Buffer) => {
          controller.enqueue(new Uint8Array(chunk));
          if (controller.desiredSize != null && controller.desiredSize <= 0) source.pause();
        });
        source.on('end', () => { cleanup(); controller.close(); });
        source.on('error', error => { kill(); controller.error(error); });
      },
      pull() { source.resume(); },
      cancel() { kill(); },
    });
    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `inline; filename="auto-crate-${videoId}.audio"`,
      },
    });
  } catch (error) {
    kill();
    let message = error instanceof Error ? error.message : 'Audio extraction failed.';
    let code = 'AUDIO_SOURCE_ERROR';
    if (/ERROR:\s*$/.test(message) || /SSL|NETWORK|TIMED OUT|UNREACHABLE/i.test(message)) {
      code = 'YOUTUBE_NETWORK_BLOCKED';
      message = 'YouTube is unreachable from this server.';
    }
    console.error(`Audio bridge: ${videoId}: ${code}: ${message}`);
    return c.json({ error: message.slice(0, 700), code }, 502);
  }
});
