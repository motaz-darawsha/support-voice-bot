import type { GuildRepository } from '../services/database/guild-repository.js';
import type { AppLogger } from '../utils/logger.js';

export interface CooldownDecision {
  /** Whether the guild may play the audio right now. */
  readonly accepted: boolean;
  /** Remaining milliseconds of the active window (0 when accepted). */
  readonly remainingMs: number;
  readonly expiresAt: number | null;
}

/** What the guild-wide audio cooldown is scoped to. */
export type CooldownScope = 'server' | 'member';

/**
 * Guild-wide audio cooldown, anchored to the moment playback started.
 *
 * Semantics, all deliberate:
 *
 * - **One window per guild.** After a member hears the audio, nobody hears it
 *   again for `seconds`. Members who arrive during the window are notified but
 *   never trigger playback, so the bot never joins voice for someone who must
 *   not hear it yet.
 * - **Anchored to playback, never to arrival.** `start` is called when the audio
 *   actually starts. Arrivals, re-entries and departures never move the window,
 *   so a member who repeatedly leaves and re-enters cannot refresh it.
 * - **Never extended.** `start` only writes when no window is active; a second
 *   start during a window is ignored instead of pushing the expiry further.
 * - **`server` scope only.** With `member` scope every requested member hears it
 *   once per window; the window then runs from the first request of the batch.
 * - **Explicitly configured.** A guild whose cooldown was never set does not play
 *   at all: the engine reports the guild as needing `/config cooldown` rather
 *   than guessing a duration.
 */
export class CooldownManager {
  private readonly purgeInterval: NodeJS.Timeout;
  private readonly now: () => number;

  public constructor(
    private readonly repository: GuildRepository,
    private readonly logger: AppLogger,
    now: () => number = Date.now,
  ) {
    this.now = now;
    this.purgeInterval = setInterval(() => this.purgeExpired(), 60_000);
    this.purgeInterval.unref?.();
  }

  /** Read-only check; never writes, so it cannot refresh or start a window. */
  public check(guildId: string): CooldownDecision {
    const record = this.repository.getGuildCooldown(guildId);
    if (!record) return { accepted: true, remainingMs: 0, expiresAt: null };
    const remaining = Math.max(0, record.expiresAt - this.now());
    return remaining > 0
      ? { accepted: false, remainingMs: remaining, expiresAt: record.expiresAt }
      : { accepted: true, remainingMs: 0, expiresAt: record.expiresAt };
  }

  /**
   * Open the window because playback just started.
   *
   * Returns the window's `playbackAt` anchor when it was opened, or `null` when
   * it was not: a window was already running (the call is ignored, the expiry
   * is never pushed further) or `seconds: 0` explicitly disabled the cooldown.
   */
  public start(guildId: string, seconds: number): number | null {
    if (seconds <= 0) {
      this.repository.clearGuildCooldown(guildId);
      return null;
    }
    const now = this.now();
    const started = this.repository.tryStartGuildCooldown(guildId, now, now + seconds * 1_000);
    return started ? now : null;
  }

  /** Clears the window only if it started before `playbackAt` (rollback of a failed start). */
  public release(guildId: string, playbackAt: number): void {
    this.repository.clearGuildCooldown(guildId, playbackAt);
  }

  public remainingMs(guildId: string): number {
    return this.check(guildId).remainingMs;
  }

  /** Unix epoch milliseconds when the active window ends, or `null`. */
  public expiresAt(guildId: string): number | null {
    const record = this.repository.getGuildCooldown(guildId);
    return record && record.expiresAt > this.now() ? record.expiresAt : null;
  }

  /** Unix epoch milliseconds when the active window's playback started, or `null`. */
  public getWindowStart(guildId: string): number | null {
    const record = this.repository.getGuildCooldown(guildId);
    return record && record.expiresAt > this.now() ? record.playbackAt : null;
  }

  public purgeExpired(): number {
    try {
      const deleted = this.repository.purgeExpiredGuildCooldowns(this.now());
      if (deleted > 0)
        this.logger.debug({ operation: 'cooldown-purge', deleted }, 'Purged expired cooldowns');
      return deleted;
    } catch (error) {
      this.logger.error({ operation: 'cooldown-purge' }, 'Failed to purge cooldowns', error);
      return 0;
    }
  }

  public dispose(): void {
    clearInterval(this.purgeInterval);
  }
}
