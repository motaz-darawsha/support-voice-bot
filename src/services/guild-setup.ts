import type { Guild, VoiceBasedChannel } from 'discord.js';
import { AppError } from '../utils/errors.js';
import type { AppConfig } from '../config/env.js';
import type { AppLogger } from '../utils/logger.js';
import type { GuildRepository } from './database/guild-repository.js';
import type { FileStorage } from './storage.js';
import type { AttachmentDownloader } from './audio-processing/downloader.js';
import type { GuildManagerRegistry } from '../core/guild/guild-registry.js';

/** Dependencies of the guild setup service (all process-wide singletons). */
export interface SetupDependencies {
  readonly config: AppConfig;
  readonly logger: AppLogger;
  readonly repository: GuildRepository;
  readonly storage: FileStorage;
  readonly downloader: AttachmentDownloader;
  readonly guilds: GuildManagerRegistry;
}

/**
 * An attachment descriptor that passed cheap structural validation (scheme,
 * size bound, name shape). The bytes are still untrusted: only FFprobe decides
 * whether the content is usable audio.
 */
export interface ValidatedAttachment {
  readonly url: string;
  readonly size: number;
  readonly name: string;
}

export interface SetupResult {
  readonly audioId: string;
  readonly voiceChannelName: string;
  readonly durationSeconds: number;
  readonly codec: string;
  readonly sampleRate: number;
  readonly channels: number;
  readonly sizeBytes: number;
  readonly replaced: boolean;
}

/**
 * Handles audio acquisition (download → validate → atomically install).
 *
 * Failure policy: the previous working audio file and configuration stay intact
 * until the new file has been fully validated and installed.
 */
export class GuildConfigService {
  public constructor(private readonly deps: SetupDependencies) {}

  public async setup(
    guild: Guild,
    voiceChannel: VoiceBasedChannel,
    attachment: ValidatedAttachment,
  ): Promise<SetupResult> {
    const existing = this.deps.repository.ensure(guild.id);
    const maxBytes = Math.min(this.deps.config.audio.maxFileBytes, existing.maxAudioBytes);
    const replaced = Boolean(existing.audioId);

    if (attachment.size <= 0) throw new AppError('FILE_EMPTY', 'Empty attachment');
    if (attachment.size > maxBytes)
      throw new AppError('FILE_TOO_LARGE', 'Attachment exceeds the size limit');

    const hasCapacity = await this.deps.storage.hasCapacity(attachment.size);
    if (!hasCapacity) {
      throw new AppError('STORAGE_UNAVAILABLE', 'Insufficient free disk space for the upload');
    }

    const temp = await this.deps.storage.createTempFile('upload');
    try {
      const { stream } = await this.deps.downloader.download(attachment.url, maxBytes);
      try {
        await temp.write(stream);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message === 'MAX_BYTES_EXCEEDED') {
          throw new AppError('FILE_TOO_LARGE', 'Streamed attachment exceeded the size limit');
        }
        throw new AppError('DOWNLOAD_FAILED', `Attachment stream failed: ${message}`);
      }

      const prepared = await this.deps.storage.prepareAndInstall(guild.id, {
        path: temp.path,
        sizeBytes: Math.min(attachment.size, maxBytes),
        originalName: sanitizeOriginalName(attachment.name),
      });

      try {
        this.deps.repository.setAudioAndChannel(
          guild.id,
          {
            audioId: prepared.audioId,
            fileName: sanitizeOriginalName(attachment.name) ?? 'audio.ogg',
            sizeBytes: attachment.size,
            durationSeconds: prepared.info.durationSeconds,
            codec: prepared.info.codec,
            sampleRate: prepared.info.sampleRate,
            channels: prepared.info.channels,
            updatedAt: Date.now(),
          },
          voiceChannel.id,
        );
      } catch (error) {
        // Configuration write failed: roll back the freshly installed file.
        await this.deps.storage.removeStaleAudio(guild.id, existing.audioId).catch(() => undefined);
        throw new AppError('DATABASE_FAILURE', `Persisting configuration failed: ${String(error)}`);
      }

      const saved = this.deps.repository.get(guild.id);
      if (saved) await this.deps.guilds.reconfigure(guild.id, saved);

      // Safe point: only now remove previous assets.
      await this.deps.storage
        .removeStaleAudio(guild.id, prepared.audioId)
        .catch((error: unknown) => {
          this.deps.logger.warn(
            { guildId: guild.id, operation: 'storage-cleanup' },
            'Stale audio cleanup failed',
          );
          this.deps.logger.debug({ guildId: guild.id }, 'Cleanup error', error);
        });

      return {
        audioId: prepared.audioId,
        voiceChannelName: voiceChannel.name,
        durationSeconds: prepared.info.durationSeconds,
        codec: prepared.info.codec,
        sampleRate: prepared.info.sampleRate,
        channels: prepared.info.channels,
        sizeBytes: attachment.size,
        replaced,
      };
    } finally {
      await this.deps.storage.cleanupTempFile(temp.path);
    }
  }

  /** /edit: change the target voice channel only. */
  public async editChannel(
    guild: Guild,
    voiceChannel: VoiceBasedChannel,
  ): Promise<GuildConfigSnapshot> {
    const existing = this.deps.repository.get(guild.id);
    if (!existing) throw new AppError('MISSING_CONFIG', 'Guild has no configuration');
    this.deps.repository.setVoiceChannel(guild.id, voiceChannel.id);
    const saved = this.deps.repository.get(guild.id);
    if (!saved) throw new AppError('INTERNAL_ERROR', 'Configuration disappeared after update');
    await this.deps.guilds.reconfigure(guild.id, saved);
    return toSnapshot(saved);
  }

  /** /edit: replace only the audio file, keeping the configured channel. */
  public async editAudio(guild: Guild, attachment: ValidatedAttachment): Promise<SetupResult> {
    const existing = this.deps.repository.get(guild.id);
    if (!existing?.voiceChannelId)
      throw new AppError('MISSING_CONFIG', 'Guild has no configured channel');
    const channel = await guild.channels.fetch(existing.voiceChannelId).catch(() => null);
    if (!channel || !channel.isVoiceBased()) {
      throw new AppError('INVALID_CHANNEL', 'Configured voice channel no longer exists');
    }
    return this.setup(guild, channel, attachment);
  }

  /**
   * /edit with both fields. The attachment is installed first; the channel is
   * switched only after the audio succeeded, so a failed upload never changes
   * the working channel.
   */
  public async editBoth(
    guild: Guild,
    voiceChannel: VoiceBasedChannel,
    attachment: ValidatedAttachment,
  ): Promise<SetupResult> {
    return this.setup(guild, voiceChannel, attachment);
  }
}

export interface GuildConfigSnapshot {
  readonly voiceChannelId: string | null;
  readonly audioId: string | null;
}

const toSnapshot = (config: {
  voiceChannelId: string | null;
  audioId: string | null;
}): GuildConfigSnapshot => ({
  voiceChannelId: config.voiceChannelId,
  audioId: config.audioId,
});

/** Never trust user-supplied file names: strip paths, control chars and length. */
export const sanitizeOriginalName = (name: unknown): string | null => {
  if (typeof name !== 'string') return null;
  const base = name.split(/[\\/]/).pop() ?? '';
  // Whitespace-collapse first (control chars count as whitespace), then whitelist.
  const cleaned = base
    .replace(/\s+/g, ' ')
    .replace(/[^\w.\- ()]/g, '_')
    .trim()
    .slice(0, 120);
  return cleaned.length > 0 ? cleaned : null;
};
