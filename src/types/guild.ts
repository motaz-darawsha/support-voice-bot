/**
 * `server`: one window per guild, anchored to playback — after someone hears the
 * audio nobody does for the configured time. `member`: every requested member
 * hears it once per window.
 */
export type CooldownScope = 'server' | 'member';

/** Persistent, per-guild configuration as stored in SQLite. */
export interface GuildConfig {
  readonly guildId: string;
  readonly audioId: string | null;
  readonly audioFileName: string | null;
  readonly audioSizeBytes: number | null;
  readonly audioDurationSeconds: number | null;
  readonly audioCodec: string | null;
  readonly audioSampleRate: number | null;
  readonly audioChannels: number | null;
  readonly audioUpdatedAt: number | null;
  readonly voiceChannelId: string | null;
  readonly notificationChannelId: string | null;
  readonly notificationRoleId: string | null;
  readonly notificationsEnabled: boolean;
  readonly stillInVoice: boolean;
  /**
   * Scope of the guild audio cooldown. `null` means the guild never configured
   * it, and the engine refuses to play until it is set (no silent defaults).
   */
  readonly cooldownScope: CooldownScope | null;
  /** Length of one cooldown window, in seconds. */
  readonly cooldownSeconds: number;
  readonly playbackDelayMs: number;
  readonly maxAudioBytes: number;
  readonly maxAudioDurationSeconds: number;
  readonly updatedAt: number;
}

/** A member assigned to a playback batch. */
export interface BatchMember {
  readonly userId: string;
  readonly enteredAt: number;
}

export type BatchState = 'pending' | 'playing' | 'completed' | 'dismissed';

export interface BatchSnapshot {
  readonly id: string;
  readonly state: BatchState;
  readonly members: readonly BatchMember[];
  readonly createdAt: number;
  readonly startedAt: number | null;
}

export type PlaybackState = 'idle' | 'waiting' | 'playing' | 'recovering';

export interface PlaybackSnapshot {
  readonly state: PlaybackState;
  readonly current: BatchSnapshot | null;
  readonly pending: readonly BatchSnapshot[];
  /** Maximum number of members the queue accepts, current batch included. */
  readonly capacity: number;
  /** Members currently queued across the current and every pending batch. */
  readonly queuedCount: number;
  /** Number of playbacks that started so far. */
  readonly round: number;
  /**
   * The members the current batch's playback already served, and when it
   * started. `null` when the current batch has not started playing.
   */
  readonly lastPlayback: { readonly served: readonly string[]; readonly servedAt: number } | null;
}

export interface AudioFileInfo {
  readonly codecName: string;
  readonly sampleRate: number;
  readonly channels: number;
  readonly durationSeconds: number;
  readonly formatName: string;
  readonly bitRate: number | null;
}
