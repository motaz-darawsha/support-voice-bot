import { z } from 'zod';
import type { AudioFileInfo } from '../../types/guild.js';
import { AppError } from '../../utils/errors.js';
import { probeArgs, type MediaProcessRunner } from './media-process.js';

/**
 * Shape of the FFprobe JSON we consume.
 *
 * The input is untrusted (attacker-supplied media), so the payload is parsed
 * rather than asserted: every field is optional and loosely typed because
 * FFprobe emits numbers as strings in some formats.
 */
const probeStreamSchema = z.object({
  codec_type: z.string().optional(),
  codec_name: z.string().optional(),
  sample_rate: z.string().optional(),
  channels: z.number().optional(),
  duration: z.string().optional(),
  bit_rate: z.string().optional(),
});

const probeJsonSchema = z.object({
  format: z
    .object({
      format_name: z.string().optional(),
      duration: z.string().optional(),
      size: z.string().optional(),
      bit_rate: z.string().optional(),
    })
    .optional(),
  streams: z.array(probeStreamSchema).optional(),
});

type ProbeJson = z.infer<typeof probeJsonSchema>;

export interface ProbeLimits {
  readonly maxDurationSeconds: number;
  readonly maxFileBytes: number;
  readonly timeoutMs: number;
}

/**
 * Inspect a media file using FFprobe. Only `file:<path>` is passed; no user
 * input reaches the argument array.
 */
export class AudioInspector {
  public constructor(
    private readonly runner: MediaProcessRunner,
    private readonly ffprobePath: string,
  ) {}

  public async probe(
    filePath: string,
    fileSize: number,
    limits: ProbeLimits,
  ): Promise<AudioFileInfo> {
    const args = [
      ...probeArgs(),
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      '-select_streams',
      'a',
      '-i',
      `file:${filePath}`,
    ];

    let result;
    try {
      result = await this.runner.runToCompletion({
        binPath: this.ffprobePath,
        args,
        timeoutMs: limits.timeoutMs,
      });
    } catch {
      throw new AppError('AUDIO_PROCESSING_FAILED', 'FFprobe failed to start');
    }

    if (result.timedOut) {
      throw new AppError('AUDIO_PROCESSING_FAILED', 'FFprobe timed out');
    }
    if (result.code !== 0) {
      throw new AppError('CORRUPTED_MEDIA', `FFprobe rejected the input (exit ${result.code})`);
    }

    let parsed: ProbeJson;
    try {
      parsed = probeJsonSchema.parse(JSON.parse(result.stdout));
    } catch {
      throw new AppError('CORRUPTED_MEDIA', 'FFprobe returned unparseable metadata');
    }

    const [stream] = (parsed.streams ?? []).filter((entry) => entry.codec_type === 'audio');
    if (!stream) {
      throw new AppError('NO_AUDIO_STREAM', 'No audio stream found');
    }

    const formatDuration = Number(parsed.format?.duration ?? 'NaN');
    const streamDuration = Number(stream.duration ?? 'NaN');
    const duration = Number.isFinite(formatDuration) ? formatDuration : streamDuration;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new AppError('CORRUPTED_MEDIA', 'Audio duration could not be determined');
    }
    if (duration > limits.maxDurationSeconds) {
      throw new AppError('DURATION_EXCEEDED', `Duration ${duration}s exceeds limit`);
    }

    const reportedSize = Number(parsed.format?.size ?? 'NaN');
    if (Number.isFinite(reportedSize) && reportedSize > limits.maxFileBytes) {
      throw new AppError('FILE_TOO_LARGE', `Decoded size ${reportedSize} exceeds limit`);
    }
    if (fileSize > limits.maxFileBytes) {
      throw new AppError('FILE_TOO_LARGE', 'File exceeds size limit');
    }

    const sampleRate = Number(stream.sample_rate ?? '0');
    const channels = Number(stream.channels ?? 0);
    if (!Number.isFinite(sampleRate) || sampleRate <= 0 || channels <= 0) {
      throw new AppError('CORRUPTED_MEDIA', 'Invalid audio stream parameters');
    }

    const bitRateRaw = Number(stream.bit_rate ?? parsed.format?.bit_rate ?? 'NaN');

    return {
      codecName: stream.codec_name ?? 'unknown',
      sampleRate,
      channels,
      durationSeconds: Math.round(duration * 1000) / 1000,
      formatName: parsed.format?.format_name ?? 'unknown',
      bitRate: Number.isFinite(bitRateRaw) ? bitRateRaw : null,
    };
  }
}
