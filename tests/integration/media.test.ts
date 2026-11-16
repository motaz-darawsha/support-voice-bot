import { execFile } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { MediaRunner, sanitizeStderr } from '../../src/services/audio-processing/media-process.js';
import { AudioInspector } from '../../src/services/audio-processing/audio-inspector.js';
import { AudioConverter } from '../../src/services/audio-processing/converter.js';
import { createTestLogger } from '../helpers/logger.js';

const run = promisify(execFile);
const directories: string[] = [];
const runner = new MediaRunner(2);

const which = async (binary: string): Promise<string | null> => {
  try {
    const { stdout } = await run('sh', ['-c', `command -v ${binary}`]);
    const found = stdout.trim();
    return found.length > 0 ? found : null;
  } catch {
    return null;
  }
};

const [ffmpeg, ffprobe] = await Promise.all([which('ffmpeg'), which('ffprobe')]);
const hasMediaTools = ffmpeg !== null && ffprobe !== null;

afterAll(async () => {
  runner.shutdown();
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory) await rm(directory, { recursive: true, force: true });
  }
});

const makeFixture = async (): Promise<string> => {
  const directory = await mkdtemp(path.join(tmpdir(), 'voice-bot-media-'));
  directories.push(directory);
  const file = path.join(directory, 'tone.flac');
  await run(ffmpeg as string, [
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=1',
    '-ac',
    '2',
    '-ar',
    '48000',
    file,
  ]);
  return file;
};

describe.runIf(hasMediaTools)('media pipeline with real FFmpeg', () => {
  it('probes a generated file and reports its real properties', async () => {
    const file = await makeFixture();
    const size = (await stat(file)).size;
    const inspector = new AudioInspector(runner, ffprobe as string);
    const info = await inspector.probe(file, size, {
      maxDurationSeconds: 60,
      maxFileBytes: 10 * 1024 * 1024,
      timeoutMs: 10_000,
    });
    expect(info.sampleRate).toBe(48_000);
    expect(info.channels).toBe(2);
    expect(info.durationSeconds).toBeGreaterThan(0.9);
  });

  it('converts FLAC to Ogg/Opus at 48 kHz stereo', async () => {
    const file = await makeFixture();
    const directory = path.dirname(file);
    const output = path.join(directory, 'out.ogg');
    const converter = new AudioConverter(
      runner,
      ffmpeg as string,
      { timeoutMs: 15_000 },
      createTestLogger(),
    );
    await converter.toOggOpus(file, output);

    const size = (await stat(output)).size;
    expect(size).toBeGreaterThan(0);

    const inspector = new AudioInspector(runner, ffprobe as string);
    const info = await inspector.probe(output, size, {
      maxDurationSeconds: 60,
      maxFileBytes: 10 * 1024 * 1024,
      timeoutMs: 10_000,
    });
    expect(info.codecName.toLowerCase()).toContain('opus');
    expect(info.sampleRate).toBe(48_000);
    expect(info.channels).toBe(2);
  });

  it('rejects a non-audio file through FFprobe', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'voice-bot-bad-'));
    directories.push(directory);
    const file = path.join(directory, 'fake.ogg');
    await import('node:fs/promises').then((fs) =>
      fs.writeFile(file, 'definitely not audio'.repeat(20)),
    );
    const size = (await stat(file)).size;
    const inspector = new AudioInspector(runner, ffprobe as string);
    await expect(
      inspector.probe(file, size, {
        maxDurationSeconds: 60,
        maxFileBytes: 10 * 1024 * 1024,
        timeoutMs: 10_000,
      }),
    ).rejects.toThrow();
  });
});

describe('MediaRunner lifecycle', () => {
  it('enforces the concurrency limit', async () => {
    const limited = new MediaRunner(1);
    const sleeper = () =>
      limited.runToCompletion({
        binPath: '/bin/sh',
        args: ['-c', 'sleep 0.4'],
        timeoutMs: 5_000,
      });
    const first = sleeper();
    await expect(sleeper()).rejects.toThrow(/concurrency limit/);
    await first;
    limited.shutdown();
  });

  it('kills a stalled process on timeout and reports timedOut', async () => {
    const isolated = new MediaRunner(1);
    const result = await isolated.runToCompletion({
      binPath: '/bin/sh',
      args: ['-c', 'sleep 30'],
      timeoutMs: 150,
    });
    expect(result.timedOut).toBe(true);
    expect(isolated.activeCount).toBe(0);
    isolated.shutdown();
  });

  it('passes arguments literally, never through a shell', async () => {
    const isolated = new MediaRunner(1);
    const result = await isolated.runToCompletion({
      binPath: '/bin/echo',
      args: ['$(echo injected)', ';', 'rm -rf /'],
      timeoutMs: 5_000,
    });
    expect(result.stdout.trim()).toBe('$(echo injected) ; rm -rf /');
    isolated.shutdown();
  });
});

describe('sanitizeStderr', () => {
  it('scrubs absolute paths and bounds the payload', () => {
    const raw = 'Error at /home/opencode/secret/audio.ogg: codec invalid\n' + 'x'.repeat(100_000);
    const sanitized = sanitizeStderr(raw);
    expect(sanitized).not.toContain('/home/opencode/secret/audio.ogg');
    expect(sanitized.length).toBeLessThanOrEqual(64 * 1024);
  });
});
