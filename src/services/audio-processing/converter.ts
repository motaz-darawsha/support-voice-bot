import { AppError } from '../../utils/errors.js';
import type { AppLogger } from '../../utils/logger.js';
import { baseMediaArgs, forwardStderr, type MediaProcessRunner } from './media-process.js';

/**
 * Transcodes arbitrary supported input into a single Ogg/Opus file at the
 * Discord-native sample rate (48 kHz, stereo).
 *
 * Quality policy: libopus at 128 kbps VBR — the highest core bitrate Discord's
 * voice pipeline supports — and no loudness normalisation, so the original
 * loudness character is preserved. Opus input at 48 kHz/stereo is remuxed
 * (packet copy) rather than re-encoded.
 */
export class AudioConverter {
  public constructor(
    private readonly runner: MediaProcessRunner,
    private readonly ffmpegPath: string,
    private readonly options: {
      readonly timeoutMs: number;
      readonly uid?: number;
      readonly gid?: number;
    },
    private readonly logger: AppLogger,
  ) {}

  public async toOggOpus(inputPath: string, outputPath: string): Promise<void> {
    const base = [...baseMediaArgs(), '-i', `file:${inputPath}`];

    // Attempt 1: stream copy, only when the source really is Opus. Ogg is a
    // container, not a codec: copying FLAC into an .ogg file "succeeds" but
    // produces audio Discord cannot play, so the codec must be checked first.
    if (await this.hasOpusStream(inputPath)) {
      const copyArgs = [
        ...base,
        '-map',
        '0:a:0',
        '-c:a',
        'copy',
        '-vn',
        '-sn',
        '-dn',
        '-f',
        'ogg',
        `file:${outputPath}`,
      ];
      const copy = await this.run(copyArgs, 'copy');
      if (copy) return;
    }

    // Attempt 2: encode to Opus.
    const encodeArgs = [
      ...base,
      '-map',
      '0:a:0',
      '-vn',
      '-sn',
      '-dn',
      '-ac',
      '2',
      '-ar',
      '48000',
      '-c:a',
      'libopus',
      '-b:a',
      '128k',
      '-vbr',
      'on',
      '-compression_level',
      '10',
      '-application',
      'audio',
      '-map_metadata',
      '-1',
      '-fflags',
      '+bitexact',
      '-flags:a',
      '+bitexact',
      '-f',
      'ogg',
      `file:${outputPath}`,
    ];
    const encode = await this.run(encodeArgs, 'encode');
    if (!encode) {
      throw new AppError('AUDIO_PROCESSING_FAILED', 'FFmpeg could not produce Ogg/Opus output');
    }
  }

  /** True only when the first audio stream is Opus, so a remux is lossless. */
  private async hasOpusStream(inputPath: string): Promise<boolean> {
    try {
      const result = await this.runner.runToCompletion({
        binPath: this.ffmpegPath,
        args: [
          '-hide_banner',
          '-nostdin',
          '-loglevel',
          'info',
          '-i',
          `file:${inputPath}`,
          '-map',
          '0:a:0',
          '-f',
          'null',
          '-',
        ],
        timeoutMs: this.options.timeoutMs,
        uid: this.options.uid,
        gid: this.options.gid,
      });
      // FFmpeg prints the stream list on stderr even when the sink is null.
      return /Stream #0:\d+.*?: Audio: opus/.test(result.stderr);
    } catch {
      return false;
    }
  }

  private async run(args: string[], strategy: 'copy' | 'encode'): Promise<boolean> {
    let result;
    try {
      result = await this.runner.runToCompletion({
        binPath: this.ffmpegPath,
        args,
        timeoutMs: this.options.timeoutMs,
        uid: this.options.uid,
        gid: this.options.gid,
      });
    } catch (error) {
      this.logger.error(
        { operation: 'ffmpeg-transcode', strategy },
        'FFmpeg failed to start',
        error,
      );
      return false;
    }
    if (result.timedOut) {
      this.logger.warn(
        { operation: 'ffmpeg-transcode', strategy },
        'FFmpeg timed out and was killed',
      );
      return false;
    }
    if (result.code !== 0) {
      this.logger.debug(
        {
          operation: 'ffmpeg-transcode',
          strategy,
          exitCode: result.code,
          stderr: forwardStderr(result.stderr),
        },
        'FFmpeg attempt failed',
      );
      return false;
    }
    return true;
  }
}
