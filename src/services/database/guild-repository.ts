import type { AppDatabase } from './database.js';
import type { CooldownScope, GuildConfig } from '../../types/guild.js';

interface GuildRow {
  guild_id: string;
  audio_id: string | null;
  audio_file_name: string | null;
  audio_size_bytes: number | null;
  audio_duration_seconds: number | null;
  audio_codec: string | null;
  audio_sample_rate: number | null;
  audio_channels: number | null;
  audio_updated_at: number | null;
  voice_channel_id: string | null;
  notification_channel_id: string | null;
  notification_role_id: string | null;
  notifications_enabled: number;
  still_in_voice: number;
  playback_delay_ms: number;
  cooldown_scope: string;
  cooldown_seconds: number;
  max_audio_bytes: number | null;
  max_audio_duration_seconds: number | null;
  updated_at: number;
}

const toGuildConfig = (row: GuildRow): GuildConfig => ({
  guildId: row.guild_id,
  audioId: row.audio_id,
  audioFileName: row.audio_file_name,
  audioSizeBytes: row.audio_size_bytes,
  audioDurationSeconds: row.audio_duration_seconds,
  audioCodec: row.audio_codec,
  audioSampleRate: row.audio_sample_rate,
  audioChannels: row.audio_channels,
  audioUpdatedAt: row.audio_updated_at,
  voiceChannelId: row.voice_channel_id,
  notificationChannelId: row.notification_channel_id,
  notificationRoleId: row.notification_role_id,
  notificationsEnabled: row.notifications_enabled === 1,
  stillInVoice: row.still_in_voice === 1,
  playbackDelayMs: row.playback_delay_ms,
  cooldownScope:
    row.cooldown_scope === 'server' || row.cooldown_scope === 'member' ? row.cooldown_scope : null,
  cooldownSeconds: row.cooldown_seconds,
  maxAudioBytes: row.max_audio_bytes ?? Number.MAX_SAFE_INTEGER,
  maxAudioDurationSeconds: row.max_audio_duration_seconds ?? Number.MAX_SAFE_INTEGER,
  updatedAt: row.updated_at,
});

export interface AudioRecord {
  readonly audioId: string;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly durationSeconds: number;
  readonly codec: string;
  readonly sampleRate: number;
  readonly channels: number;
  readonly updatedAt: number;
}

export interface NotificationSettings {
  readonly channelId: string | null;
  readonly roleId: string | null;
  readonly enabled: boolean;
}

/**
 * Per-guild configuration repository. All queries are parameterized.
 * Every method is scoped by guild id; nothing crosses guild boundaries.
 */
export class GuildRepository {
  /**
   * `playbackDelayMs` is the delay a guild gets when its row is first created.
   * It comes from the environment so that a guild first seen through `/config`
   * or `/notify` gets the same delay as one configured with `/setup`; storing a
   * constant here silently pinned new guilds to an outdated value.
   */
  public constructor(
    private readonly database: AppDatabase,
    private readonly playbackDelayMs: number,
  ) {}

  private get db() {
    return this.database.db;
  }

  public get(guildId: string): GuildConfig | null {
    const row = this.db.prepare('SELECT * FROM guild_configs WHERE guild_id = ?').get(guildId) as
      GuildRow | undefined;
    return row ? toGuildConfig(row) : null;
  }

  public listAll(): GuildConfig[] {
    const rows = this.db.prepare('SELECT * FROM guild_configs').all() as GuildRow[];
    return rows.map(toGuildConfig);
  }

  /** Create the guild's row with the configured defaults when it is missing. */
  public ensure(guildId: string): GuildConfig {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO guild_configs (guild_id, playback_delay_ms, created_at, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (guild_id) DO NOTHING`,
      )
      .run(guildId, this.playbackDelayMs, now, now);
    const created = this.get(guildId);
    if (!created) throw new Error(`Guild configuration row missing for ${guildId} after upsert`);
    return created;
  }

  /** Persist audio metadata and optionally the voice channel atomically. */
  public setAudioAndChannel(
    guildId: string,
    audio: AudioRecord,
    voiceChannelId: string | null,
  ): void {
    const now = Date.now();
    this.database.transaction(() => {
      this.ensure(guildId);
      this.db
        .prepare(
          `UPDATE guild_configs SET
             audio_id = ?, audio_file_name = ?, audio_size_bytes = ?, audio_duration_seconds = ?,
             audio_codec = ?, audio_sample_rate = ?, audio_channels = ?, audio_updated_at = ?,
             voice_channel_id = COALESCE(?, voice_channel_id),
             updated_at = ?
           WHERE guild_id = ?`,
        )
        .run(
          audio.audioId,
          audio.fileName,
          audio.sizeBytes,
          audio.durationSeconds,
          audio.codec,
          audio.sampleRate,
          audio.channels,
          audio.updatedAt,
          voiceChannelId,
          now,
          guildId,
        );
    });
  }

  public setVoiceChannel(guildId: string, voiceChannelId: string): void {
    this.ensure(guildId);
    this.db
      .prepare('UPDATE guild_configs SET voice_channel_id = ?, updated_at = ? WHERE guild_id = ?')
      .run(voiceChannelId, Date.now(), guildId);
  }

  public setNotifications(guildId: string, settings: NotificationSettings): void {
    const now = Date.now();
    this.database.transaction(() => {
      this.ensure(guildId);
      this.db
        .prepare(
          `UPDATE guild_configs SET
             notification_channel_id = ?, notification_role_id = ?, notifications_enabled = ?,
             updated_at = ?
           WHERE guild_id = ?`,
        )
        .run(settings.channelId, settings.roleId, settings.enabled ? 1 : 0, now, guildId);
    });
  }

  public setStillInVoice(guildId: string, enabled: boolean): void {
    this.ensure(guildId);
    this.db
      .prepare('UPDATE guild_configs SET still_in_voice = ?, updated_at = ? WHERE guild_id = ?')
      .run(enabled ? 1 : 0, Date.now(), guildId);
  }

  public delete(guildId: string): void {
    this.database.transaction(() => {
      this.db.prepare('DELETE FROM guild_cooldown WHERE guild_id = ?').run(guildId);
      this.db.prepare('DELETE FROM guild_configs WHERE guild_id = ?').run(guildId);
    });
  }

  /** Persist the guild-wide audio cooldown policy. */
  public setCooldown(guildId: string, scope: CooldownScope, seconds: number): void {
    this.ensure(guildId);
    this.db
      .prepare(
        `UPDATE guild_configs SET cooldown_scope = ?, cooldown_seconds = ?, updated_at = ?
         WHERE guild_id = ?`,
      )
      .run(scope, seconds, Date.now(), guildId);
  }

  /**
   * Open the guild cooldown window ONLY if none is currently active.
   *
   * The `WHERE expires_at <= now` guard makes "never extend" atomic: a second
   * request during an active window changes nothing. Returns true when a window
   * was inserted.
   */
  public tryStartGuildCooldown(guildId: string, playbackAt: number, expiresAt: number): boolean {
    const result = this.db
      .prepare(
        `INSERT INTO guild_cooldown (guild_id, playback_at, expires_at)
         VALUES (?, ?, ?)
         ON CONFLICT (guild_id) DO UPDATE SET
           playback_at = excluded.playback_at,
           expires_at = excluded.expires_at
         WHERE guild_cooldown.expires_at <= ?`,
      )
      .run(guildId, playbackAt, expiresAt, playbackAt);
    return result.changes > 0;
  }

  public getGuildCooldown(
    guildId: string,
  ): { readonly playbackAt: number; readonly expiresAt: number } | null {
    const row = this.db
      .prepare('SELECT playback_at, expires_at FROM guild_cooldown WHERE guild_id = ?')
      .get(guildId) as { playback_at: number; expires_at: number } | undefined;
    return row ? { playbackAt: row.playback_at, expiresAt: row.expires_at } : null;
  }

  /** Clears the window. With `onlyIfPlaybackAt`, only that exact window is removed. */
  public clearGuildCooldown(guildId: string, onlyIfPlaybackAt?: number): void {
    if (onlyIfPlaybackAt === undefined) {
      this.db.prepare('DELETE FROM guild_cooldown WHERE guild_id = ?').run(guildId);
      return;
    }
    this.db
      .prepare('DELETE FROM guild_cooldown WHERE guild_id = ? AND playback_at = ?')
      .run(guildId, onlyIfPlaybackAt);
  }

  /** Delete expired cooldown rows. Returns number deleted. */
  public purgeExpiredGuildCooldowns(now: number): number {
    return this.db.prepare('DELETE FROM guild_cooldown WHERE expires_at <= ?').run(now).changes;
  }
}
