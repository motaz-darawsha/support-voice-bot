import { describe, expect, it } from 'vitest';
import { AudioInspector } from '../../src/services/audio-processing/audio-inspector.js';
import type {
  MediaProcessResult,
  MediaProcessRunner,
} from '../../src/services/audio-processing/media-process.js';
import { AppError } from '../../src/utils/errors.js';

const LIMITS = { maxDurationSeconds: 300, maxFileBytes: 10_000_000, timeoutMs: 5_000 };

const result = (
  stdout: string,
  overrides: Partial<MediaProcessResult> = {},
): MediaProcessResult => ({
  code: 0,
  signal: null,
  stdout,
  stderr: '',
  timedOut: false,
  ...overrides,
});

const inspectorFor = (output: MediaProcessResult): AudioInspector => {
  const runner: MediaProcessRunner = { runToCompletion: () => Promise.resolve(output) };
  return new AudioInspector(runner, '/usr/bin/ffprobe');
};

const payload = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    format: { format_name: 'ogg', duration: '12.5', size: '1200', bit_rate: '64000' },
    streams: [
      {
        codec_type: 'audio',
        codec_name: 'opus',
        sample_rate: '48000',
        channels: 2,
        duration: '12.5',
      },
    ],
    ...overrides,
  });

const codeOf = async (probe: Promise<unknown>): Promise<string | undefined> => {
  try {
    await probe;
    return undefined;
  } catch (error) {
    return error instanceof AppError ? error.code : undefined;
  }
};

describe('AudioInspector (untrusted FFprobe output)', () => {
  it('maps a well-formed probe result', async () => {
    const info = await inspectorFor(result(payload())).probe('a.ogg', 1200, LIMITS);
    expect(info).toEqual({
      codecName: 'opus',
      sampleRate: 48_000,
      channels: 2,
      durationSeconds: 12.5,
      formatName: 'ogg',
      bitRate: 64_000,
    });
  });

  it('rejects output that is not JSON', async () => {
    expect(await codeOf(inspectorFor(result('not json')).probe('a.ogg', 10, LIMITS))).toBe(
      'CORRUPTED_MEDIA',
    );
  });

  it('rejects JSON of the wrong shape instead of trusting it', async () => {
    // `streams` must be an array. Before the schema, a string here reached
    // `.filter` and threw a raw TypeError instead of a classified AppError.
    const wrongShape = JSON.stringify({ streams: 'audio', format: { duration: '10' } });
    expect(await codeOf(inspectorFor(result(wrongShape)).probe('a.ogg', 10, LIMITS))).toBe(
      'CORRUPTED_MEDIA',
    );
  });

  it('rejects output with no audio stream', async () => {
    const videoOnly = JSON.stringify({ streams: [{ codec_type: 'video' }] });
    expect(await codeOf(inspectorFor(result(videoOnly)).probe('a.mp4', 10, LIMITS))).toBe(
      'NO_AUDIO_STREAM',
    );
  });

  it('falls back to the stream duration when the container has none', async () => {
    const noFormatDuration = payload({ format: { format_name: 'ogg' } });
    const info = await inspectorFor(result(noFormatDuration)).probe('a.ogg', 1200, LIMITS);
    expect(info.durationSeconds).toBe(12.5);
  });

  it('rejects media longer than the duration limit', async () => {
    const long = payload({
      format: { duration: '999' },
      streams: [{ codec_type: 'audio', sample_rate: '48000', channels: 2 }],
    });
    expect(await codeOf(inspectorFor(result(long)).probe('a.ogg', 10, LIMITS))).toBe(
      'DURATION_EXCEEDED',
    );
  });

  it('rejects invalid stream parameters', async () => {
    const bad = payload({
      streams: [{ codec_type: 'audio', sample_rate: '0', channels: 2, duration: '10' }],
    });
    expect(await codeOf(inspectorFor(result(bad)).probe('a.ogg', 10, LIMITS))).toBe(
      'CORRUPTED_MEDIA',
    );
  });

  it('reports a non-zero exit as corrupted media', async () => {
    expect(await codeOf(inspectorFor(result('', { code: 1 })).probe('a.ogg', 10, LIMITS))).toBe(
      'CORRUPTED_MEDIA',
    );
  });
});
