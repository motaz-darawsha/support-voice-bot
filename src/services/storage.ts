import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, type ReadStream } from 'node:fs';
import { mkdir, open, rename, rm, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import type { AudioConverter } from './audio-processing/converter.js';
import type { AudioInspector } from './audio-processing/audio-inspector.js';

const AUDIO_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const GUILD_ID_PATTERN = /^\d{17,20}$/;

/** Expected audio pipeline: a single lossless Ogg/Opus copy for Discord. */
export interface PreparedAudio {
  readonly durationSeconds: number;
  readonly codec: string;
  readonly sampleRate: number;
  readonly channels: number;
}

/**
 * Guild-isolated, atomic audio storage.
 *
 * Layout: `<audioRoot>/<guildId>/<audioId>.ogg` (+ `.json` metadata).
 * Every path is validated against strict patterns so a stored reference can
 * never escape the audio root.
 */
export class FileStorage {
  private readonly audioRoot: string;
  private readonly tempRoot: string;

  public constructor(
    private readonly dataDir: string,
    private readonly deps: {
      readonly inspector: Pick<AudioInspector, 'probe'>;
      readonly converter: Pick<AudioConverter, 'toOggOpus'>;
      readonly limits: {
        readonly maxFileBytes: number;
        readonly maxDurationSeconds: number;
        readonly timeoutMs: number;
        readonly minFreeBytes: number;
      };
    },
  ) {
    this.audioRoot = path.join(dataDir, 'audio');
    this.tempRoot = path.join(dataDir, 'temp');
  }

  public async init(): Promise<void> {
    await mkdir(this.audioRoot, { recursive: true, mode: 0o750 });
    await mkdir(this.tempRoot, { recursive: true, mode: 0o750 });
    await mkdir(path.join(this.dataDir, 'database'), {
      recursive: true,
      mode: 0o750,
    });
  }

  public get tempDirectory(): string {
    return this.tempRoot;
  }

  private assertGuildId(guildId: string): void {
    if (!GUILD_ID_PATTERN.test(guildId)) throw new Error('Invalid guild id');
  }

  private assertAudioId(audioId: string): void {
    if (!AUDIO_ID_PATTERN.test(audioId)) throw new Error('Invalid audio id');
  }

  public guildDirectory(guildId: string): string {
    this.assertGuildId(guildId);
    return path.join(this.audioRoot, guildId);
  }

  public audioPath(guildId: string, audioId: string): string {
    this.assertAudioId(audioId);
    const candidate = path.join(this.guildDirectory(guildId), `${audioId}.ogg`);
    if (!this.isInside(this.guildDirectory(guildId), candidate)) {
      throw new Error('Invalid audio id');
    }
    return candidate;
  }

  private metadataPath(guildId: string, audioId: string): string {
    this.assertAudioId(audioId);
    return path.join(this.guildDirectory(guildId), `${audioId}.json`);
  }

  public newAudioId(): string {
    return randomUUID();
  }

  /** Create a unique, unpredictable temporary path inside the temp root. */
  public async createTempFile(
    prefix: string,
  ): Promise<{ path: string; write: (stream: Readable) => Promise<number> }> {
    const target = path.join(this.tempRoot, `${prefix}-${randomUUID()}.part`);
    const handle = await open(target, 'wx', 0o600);
    await handle.close();
    return {
      path: target,
      write: async (stream: Readable) => {
        let bytes = 0;
        const sink = createWriteStream(target, { flags: 'w', mode: 0o600 });
        stream.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > this.deps.limits.maxFileBytes) {
            stream.destroy(new Error('MAX_BYTES_EXCEEDED'));
          }
        });
        await pipeline(stream, sink);
        return bytes;
      },
    };
  }

  public async cleanupTempFile(target: string): Promise<void> {
    if (!this.isInside(this.tempRoot, target)) return;
    await rm(target, { force: true }).catch(() => undefined);
  }

  public async purgeTempDirectory(): Promise<void> {
    await mkdir(this.tempRoot, { recursive: true });
    const { readdir } = await import('node:fs/promises');
    const entries = await readdir(this.tempRoot).catch(() => [] as string[]);
    await Promise.all(
      entries.map((entry) => rm(path.join(this.tempRoot, entry), { force: true, recursive: true })),
    );
  }

  private isInside(root: string, candidate: string): boolean {
    const relative = path.relative(root, candidate);
    return relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative);
  }

  /** Check free disk space before accepting a large upload. */
  public async hasCapacity(requiredBytes: number): Promise<boolean> {
    try {
      const stats = await import('node:fs/promises').then((fs) => fs.statfs(this.dataDir));
      const free = stats.bavail * stats.bsize;
      return free > requiredBytes * 3 + this.deps.limits.minFreeBytes;
    } catch {
      return true;
    }
  }

  /**
   * Validate and prepare an uploaded file, then atomically install it for the guild.
   * The previous audio file is only removed after the new one is in place.
   */
  public async prepareAndInstall(
    guildId: string,
    source: { path: string; sizeBytes: number; originalName: string | null },
  ): Promise<{ audioId: string; info: PreparedAudio }> {
    this.assertGuildId(guildId);

    if (source.sizeBytes <= 0) {
      throw new Error('EMPTY_FILE');
    }
    if (source.sizeBytes > this.deps.limits.maxFileBytes) {
      throw new Error('FILE_TOO_LARGE');
    }

    const probed = await this.deps.inspector.probe(source.path, source.sizeBytes, {
      maxDurationSeconds: this.deps.limits.maxDurationSeconds,
      maxFileBytes: this.deps.limits.maxFileBytes,
      timeoutMs: this.deps.limits.timeoutMs,
    });

    const audioId = this.newAudioId();
    const directory = this.guildDirectory(guildId);
    await mkdir(directory, { recursive: true, mode: 0o750 });

    const staged = path.join(directory, `${audioId}.staged`);
    try {
      await this.deps.converter.toOggOpus(source.path, staged);

      const stagedStat = await stat(staged);
      if (stagedStat.size <= 0) throw new Error('EMPTY_OUTPUT');

      const finalPath = this.audioPath(guildId, audioId);
      await rename(staged, finalPath);

      const metadata = {
        audioId,
        guildId,
        originalName: source.originalName,
        preparedAt: Date.now(),
        probed,
        sizeBytes: stagedStat.size,
      };
      const metaTmp = `${this.metadataPath(guildId, audioId)}.tmp`;
      await (
        await import('node:fs/promises')
      ).writeFile(metaTmp, JSON.stringify(metadata), {
        mode: 0o640,
      });
      await rename(metaTmp, this.metadataPath(guildId, audioId));

      return {
        audioId,
        info: {
          durationSeconds: probed.durationSeconds,
          codec: probed.codecName,
          sampleRate: probed.sampleRate,
          channels: probed.channels,
        },
      };
    } catch (error) {
      await rm(staged, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  public exists(guildId: string, audioId: string): Promise<boolean> {
    try {
      return stat(this.audioPath(guildId, audioId)).then(
        (value) => value.isFile() && value.size > 0,
        () => false,
      );
    } catch {
      return Promise.resolve(false);
    }
  }

  /** Delete all but the currently active audio file of a guild. */
  public async removeStaleAudio(guildId: string, keepAudioId: string | null): Promise<void> {
    const directory = this.guildDirectory(guildId);
    const { readdir } = await import('node:fs/promises');
    const entries = await readdir(directory).catch(() => [] as string[]);
    for (const entry of entries) {
      const id = entry.replace(/\.(ogg|json|staged|tmp)$/, '');
      if (keepAudioId && id === keepAudioId) continue;
      await unlink(path.join(directory, entry)).catch(() => undefined);
    }
  }

  public createAudioStream(guildId: string, audioId: string): ReadStream {
    return createReadStream(this.audioPath(guildId, audioId));
  }
}
