import {
  AudioPlayerStatus,
  entersState,
  type AudioPlayer,
  type AudioResource,
} from '@discordjs/voice';
import type { Guild, GuildMember, VoiceBasedChannel } from 'discord.js';
import {
  COOLDOWN_RETRY_MS,
  DUPLICATE_ENTRY_WINDOW_MS,
  INTERRUPTED_PLAYBACK_GRACE_MS,
} from '../../constants/index.js';
import type { CooldownManager } from '../cooldown.js';
import { NotificationService } from '../notifications.js';
import { AudioBatchQueue, type Batch } from '../queue/batch-queue.js';
import { KeyedSerialQueue } from '../queue/serial-queue.js';
import type {
  AudioResourceFactory,
  PlaybackHandle,
  ResourceMetadata,
} from '../audio/audio-resource-factory.js';
import { PlaybackScheduler } from '../audio/playback-scheduler.js';
import {
  VoiceConnectionController,
  isRetryableDisconnect,
} from '../voice/voice-connection-controller.js';
import type { GuildConfig } from '../../types/guild.js';
import type { AppLogger } from '../../utils/logger.js';
import type { GuildRepository } from '../../services/database/guild-repository.js';

export interface GamesManagerDeps {
  readonly guild: Guild;
  readonly config: GuildConfig;
  readonly logger: AppLogger;
  readonly repository: GuildRepository;
  readonly cooldowns: CooldownManager;
  readonly notifications: NotificationService;
  readonly resources: AudioResourceFactory;
  readonly queueCapacity: number;
}

export interface EntryOutcome {
  readonly notification: 'sent' | 'skipped' | 'failed';
  readonly audio:
    'accepted' | 'cooldown' | 'no-audio' | 'not-configured' | 'capacity' | 'duplicate' | 'ignored';
  readonly cooldownRemainingMs: number;
}

interface LastEntry {
  readonly fromChannelId: string | null;
  readonly at: number;
}

/** One playback attempt: the handle whose stream the player is reading right now. */
interface ActivePlayback {
  readonly round: number;
  readonly batchId: string;
  readonly handle: PlaybackHandle;
  readonly finished: Promise<void>;
  readonly resolveFinished: () => void;
  /** The cooldown window this round opened, or `null` when it opened none. */
  readonly windowStart: number | null;
  /** When the player actually reached `Playing`, or `null` if it never did. */
  startedAt: number | null;
}

type PlaybackOutcome = 'completed' | 'interrupted' | 'stalled' | 'error';

/**
 * Guild-scoped support audio engine.
 *
 * All Discord voice/queue events for one guild are funnelled through `enqueue`
 * (KeyedSerialQueue), guaranteeing serialized, race-free state transitions.
 * Every instance owns its own queue, player, voice connection and timers;
 * nothing is shared between guilds.
 *
 * Playback invariants:
 *
 * - **One playback at a time.** A resource is created for one attempt only and
 *   handed to the player exactly once; a member arriving while the audio plays
 *   waits for the next round and never touches the running stream.
 * - **Arrivals during playback are not served.** A member who joins after the
 *   current round started is moved out of the playing batch into a fresh one, so
 *   a cooldown window opened by this round never covers someone who has not
 *   heard it.
 * - **Nothing is dropped silently.** If a playback is cut short (every listener
 *   left, the connection failed) the members still waiting are requeued and
 *   retried, so a batch is never skipped or abandoned in the middle.
 */
export class GamesManager {
  private readonly serial = new KeyedSerialQueue();
  private readonly queue: AudioBatchQueue;
  private readonly scheduler = new PlaybackScheduler();
  private readonly voice: VoiceConnectionController;
  private readonly lastEntries = new Map<string, LastEntry>();
  /**
   * Members who heard the audio of the currently open cooldown window. Replaced
   * whenever a new window opens, so it never grows without bound and never
   * leaks between windows.
   */
  private heardInWindow = new Set<string>();
  /**
   * Members whose arrival was refused by the open window but who are still in
   * the channel. They hear the audio once the window closes, so the bot never
   * joins voice for them while it is running. Replaced with every new window.
   */
  private readonly deferred = new Set<string>();
  /** Pending re-evaluation for a guild waiting on its cooldown window. */
  private cooldownRetry: NodeJS.Timeout | null = null;
  private currentConfig: GuildConfig;
  private disposed = false;
  private active: ActivePlayback | null = null;
  private readonly onPlayerIdle = (): void => {
    void this.handlePlayerTerminal(AudioPlayerStatus.Idle);
  };
  private readonly onPlayerError = (): void => {
    void this.handlePlayerTerminal('error');
  };

  public constructor(private readonly deps: GamesManagerDeps) {
    this.currentConfig = deps.config;
    this.queue = new AudioBatchQueue(deps.queueCapacity);
    this.voice = new VoiceConnectionController({
      guildId: deps.guild.id,
      adapterCreator: deps.guild.voiceAdapterCreator,
      logger: deps.logger,
      onUnexpectedDisconnect: () => {
        void this.serial.run('voice', async () => this.handleUnexpectedDisconnect());
      },
      onInterrupted: () => {
        void this.handleVoiceInterruption();
      },
    });

    const player = this.voice.ensurePlayer();
    player.on(AudioPlayerStatus.Idle, this.onPlayerIdle);
    player.on('error', this.onPlayerError);
  }

  public get guildId(): string {
    return this.deps.guild.id;
  }

  private logger(): AppLogger {
    return this.deps.logger;
  }

  public get config(): GuildConfig {
    return this.currentConfig;
  }

  /** Apply a new configuration snapshot; never tears down unrelated state. */
  public async updateConfig(config: GuildConfig): Promise<void> {
    const previous = this.currentConfig;
    this.currentConfig = config;

    const botId = this.deps.guild.client.user?.id;
    const botState = botId ? this.deps.guild.voiceStates.cache.get(botId) : undefined;
    const botChannelId = botState?.channelId ?? this.voice.joinedChannelId;
    const wasConnected = this.voice.isConnected;

    if (
      previous.cooldownScope !== config.cooldownScope ||
      previous.cooldownSeconds !== config.cooldownSeconds
    ) {
      // A re-scoped or re-timed window cannot be judged against the old policy.
      this.deps.cooldowns.start(this.guildId, 0);
      this.heardInWindow.clear();
      this.logger().info(
        {
          guildId: this.guildId,
          operation: 'config-update',
          cooldownScope: config.cooldownScope,
          cooldownSeconds: config.cooldownSeconds,
        },
        'Audio cooldown policy updated',
      );
    }

    if (previous.voiceChannelId !== config.voiceChannelId && wasConnected) {
      this.logger().info(
        { guildId: this.guildId, operation: 'config-update' },
        'Target voice channel changed; leaving previous channel',
      );
      this.interruptPlayback('channel-changed');
      this.voice.disconnect();
      this.queue.clear();
    }

    if (
      config.stillInVoice &&
      config.voiceChannelId &&
      (!wasConnected || botChannelId !== config.voiceChannelId)
    ) {
      try {
        await this.voice.join(config.voiceChannelId);
      } catch (error) {
        this.logger().error(
          {
            guildId: this.guildId,
            operation: 'voice-join',
            errorCategory: 'voice',
          },
          'Failed to join the configured voice channel for Still-in-Voice',
          error,
        );
      }
    }

    if (!config.stillInVoice) {
      // Turning Still-in-Voice off must take effect immediately: the connection
      // is released as soon as nobody is left to hear it. Turning it on already
      // joined above. Both cases are judged on the live channel, not on whether
      // the setting changed, so `/config stay enabled:false` always disconnects
      // an empty channel and never drops one that still has listeners.
      const channel = await this.resolveChannel(config.voiceChannelId);
      if (!channel || countEligible(channel) === 0) {
        this.interruptPlayback('still-in-voice-off');
        this.voice.disconnect();
      }
    }
  }

  /**
   * Process a valid human entry (transition into the configured voice channel).
   * Notifications are sent FIRST and independently of cooldown/queue state.
   */
  public entry(member: GuildMember, fromChannelId: string | null): Promise<EntryOutcome> {
    return this.serial.run('entry', async () => {
      const now = Date.now();
      const previous = this.lastEntries.get(member.id);
      if (
        previous &&
        previous.fromChannelId === fromChannelId &&
        now - previous.at < DUPLICATE_ENTRY_WINDOW_MS
      ) {
        return {
          notification: 'skipped',
          audio: 'ignored',
          cooldownRemainingMs: 0,
        } satisfies EntryOutcome;
      }
      this.lastEntries.set(member.id, { fromChannelId, at: now });

      const config = this.currentConfig;

      // 1. Notifications: always for every valid human entry (even on cooldown).
      let notification: EntryOutcome['notification'] = 'skipped';
      if (config.notificationsEnabled && config.notificationChannelId) {
        const channel = await this.deps.guild.channels
          .fetch(config.notificationChannelId)
          .catch(() => null);
        const target = channel && channel.isSendable() ? channel : null;
        const result = await this.deps.notifications.send(
          this.guildId,
          { channel: target, configured: true },
          NotificationService.payloadFromMember(
            member,
            member.voice.channel?.name ?? 'support channel',
            config.notificationRoleId,
            now,
          ),
        );
        notification = result.sent ? 'sent' : 'failed';
      }

      // 2. Audio request (independent of notification outcome).
      //
      // The cooldown is only *read* here. It is opened later, when the audio
      // actually starts (`playCurrentBatch`), so arrivals during the window can
      // never refresh it and never cause a voice join.
      const audio = this.requestAudio(member.id);
      return {
        notification,
        audio: audio.outcome,
        cooldownRemainingMs: audio.cooldownRemainingMs,
      };
    });
  }

  /**
   * Decide what an entry may hear, and queue it when it may.
   *
   * A member who already heard the audio in the open window is refused for
   * good. Anybody else who arrives during the window is refused for now and
   * remembered in `deferred`: the audio plays for them once the window closes.
   * When the member is already queued for the open window their request is
   * simply recorded as a duplicate: the round they are waiting for will play.
   */
  private requestAudio(userId: string): {
    outcome: EntryOutcome['audio'];
    cooldownRemainingMs: number;
  } {
    const config = this.currentConfig;
    if (!config.audioId) return { outcome: 'no-audio', cooldownRemainingMs: 0 };
    if (config.cooldownScope === null) return { outcome: 'not-configured', cooldownRemainingMs: 0 };

    const cooldown = this.deps.cooldowns.check(this.guildId);
    if (config.cooldownScope === 'server' && !cooldown.accepted) {
      if (this.isPendingForWindow(userId)) {
        return { outcome: 'duplicate', cooldownRemainingMs: cooldown.remainingMs };
      }
      // A member who heard this window and left is now back in the channel: the
      // bot is already in voice, so the only thing between them and the audio is
      // the window itself. Deferring them means they are served the moment it
      // ends, without anybody having to join again.
      const heardIt = this.heardInWindow.has(userId);
      this.logger().debug(
        {
          guildId: this.guildId,
          userId,
          operation: 'queue-enqueue',
          cooldownRemainingMs: cooldown.remainingMs,
          heardInWindow: heardIt,
        },
        heardIt
          ? 'Entry deferred: the member already heard this window and must wait for it to end'
          : 'Entry refused: the audio was already played for this guild',
      );
      this.deferred.add(userId);
      this.retryWhenCooldownEnds();
      return { outcome: 'cooldown', cooldownRemainingMs: cooldown.remainingMs };
    }

    const result = this.queue.enqueue(userId);
    if (result.kind === 'capacity') {
      this.logger().warn(
        {
          guildId: this.guildId,
          userId,
          operation: 'queue-enqueue',
          errorCategory: 'capacity',
        },
        'Audio queue capacity reached; request rejected (notification still delivered)',
      );
      return { outcome: 'capacity', cooldownRemainingMs: 0 };
    }
    if (result.kind === 'duplicate') return { outcome: 'duplicate', cooldownRemainingMs: 0 };

    this.logger().info(
      {
        guildId: this.guildId,
        userId,
        operation: 'queue-enqueue',
        queueSize: this.queue.queuedCount,
      },
      'Audio request accepted',
    );
    this.driveQueue();
    return { outcome: 'accepted', cooldownRemainingMs: 0 };
  }

  /**
   * Whether `userId` is queued for a round that has not played yet — that is, a
   * request that the open window has not answered.
   */
  private isPendingForWindow(userId: string): boolean {
    const snapshot = this.queue.snapshot();
    const current = snapshot.current;
    if (current) {
      const served = new Set(snapshot.lastPlayback?.served ?? []);
      if (!served.has(userId) && current.members.some((member) => member.userId === userId)) {
        return true;
      }
    }
    return snapshot.pending.some((batch) =>
      batch.members.some((member) => member.userId === userId),
    );
  }

  /** Process a departure from the configured channel. */
  public leave(member: GuildMember, toChannelId: string | null): Promise<void> {
    return this.serial.run('leave', async () => {
      this.lastEntries.delete(member.id);
      // A member waiting for the window to close who walks out is gone: their
      // deferred request must not keep them in the next round.
      this.deferred.delete(member.id);
      const action = this.queue.removeMember(member.id);
      // The finished batch is closed, so a member of it who leaves is no longer
      // part of the live queue; keep the snapshot of a partially interrupted
      // batch accurate for the members who still have to hear it.
      this.queue.removeFromCurrent(member.id);
      if (action === 'removed-pending') {
        this.logger().debug(
          {
            guildId: this.guildId,
            userId: member.id,
            operation: 'queue-leave',
          },
          'Member removed from pending batch',
        );
      } else if (action === 'continue') {
        this.logger().debug(
          {
            guildId: this.guildId,
            userId: member.id,
            operation: 'queue-leave',
          },
          'Member left during playback; playback continues for remaining members',
        );
      } else if (action === 'stop') {
        this.logger().info(
          {
            guildId: this.guildId,
            userId: member.id,
            operation: 'queue-leave',
          },
          'All batch members left; stopping playback and advancing',
        );
        this.interruptPlayback('listeners-left');
      }
      await this.applyChannelPolicy();
      void toChannelId;
    });
  }

  /** Called when the bot is moved, disconnected or the channel empties. */
  public async handleBotVoiceState(channelId: string | null, disconnected = false): Promise<void> {
    await this.serial.run('voice', async () => {
      const config = this.currentConfig;
      if (!config.voiceChannelId) return;

      if (disconnected) {
        this.logger().warn(
          { guildId: this.guildId, operation: 'voice-state' },
          'Bot was disconnected from voice',
        );
        if (!config.stillInVoice) {
          const channel = await this.resolveChannel(config.voiceChannelId);
          if (!channel || countEligible(channel) === 0) {
            this.interruptPlayback('disconnected');
            this.queue.clear();
            return;
          }
        }
        await this.recoverVoice(config.voiceChannelId);
        return;
      }

      if (channelId === config.voiceChannelId) {
        if (config.stillInVoice) return;
        const channel = await this.resolveChannel(config.voiceChannelId);
        if (countEligible(channel) === 0) {
          this.interruptPlayback('channel-empty');
          this.queue.clear();
          this.voice.disconnect();
        }
        return;
      }

      if (channelId === null) {
        this.logger().warn(
          { guildId: this.guildId, operation: 'voice-state' },
          'Bot lost its voice connection unexpectedly',
        );
        await this.recoverVoice(config.voiceChannelId);
        return;
      }

      this.logger().warn(
        {
          guildId: this.guildId,
          operation: 'voice-state',
          unexpectedChannel: channelId,
        },
        'Bot was moved to another voice channel; returning to the configured channel',
      );
      this.interruptPlayback('moved');
      this.queue.clear();
      await this.recoverVoice(config.voiceChannelId);
    });
  }

  /** Called from guild-member voice-state updates about *other* members. */
  public async handleMemberVoiceState(
    member: GuildMember,
    oldChannelId: string | null,
    newChannelId: string | null,
  ): Promise<void> {
    const config = this.currentConfig;
    if (!config.voiceChannelId) return;
    if (oldChannelId === config.voiceChannelId && newChannelId === config.voiceChannelId) {
      return; // unrelated state changes (mute/deafen/stream) are ignored
    }
    if (newChannelId === config.voiceChannelId) {
      if (member.user.bot) return;
      if (!member.voice.channel) return;
      await this.entry(member, oldChannelId);
    } else if (oldChannelId === config.voiceChannelId) {
      await this.leave(member, newChannelId);
    }
  }

  /** Startup / recovery hooks. */
  public async onReady(): Promise<void> {
    await this.serial.run('voice', async () => {
      const config = this.currentConfig;
      if (!config.voiceChannelId) return;
      const channel = await this.resolveChannel(config.voiceChannelId);
      if (!channel) {
        this.logger().warn(
          { guildId: this.guildId, operation: 'voice-startup' },
          'Configured voice channel not found; skipping voice startup',
        );
        return;
      }
      if (config.stillInVoice || countEligible(channel) > 0) {
        try {
          await this.voice.join(config.voiceChannelId);
        } catch (error) {
          this.logger().error(
            {
              guildId: this.guildId,
              operation: 'voice-startup',
              errorCategory: 'voice',
            },
            'Startup voice join failed',
            error,
          );
        }
      }
    });
  }

  public snapshot() {
    return this.queue.snapshot();
  }

  public getVoiceStatus() {
    return this.voice.voiceStatus;
  }

  /**
   * Release everything the guild owns. Synchronous and terminal: nothing is
   * restarted, no promise is left waiting for an `Idle` that will not come, and
   * the order guarantees the stream is closed before the player is discarded.
   */
  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scheduler.dispose();

    const active = this.active;
    this.active = null;
    if (active) {
      active.handle.close();
      active.resolveFinished();
    }

    const player = this.voice.audioPlayer;
    if (player) {
      player.stop(true);
      player.off(AudioPlayerStatus.Idle, this.onPlayerIdle);
      player.off('error', this.onPlayerError);
    }
    this.queue.clear();
    if (this.cooldownRetry) clearTimeout(this.cooldownRetry);
    this.cooldownRetry = null;
    this.heardInWindow.clear();
    this.deferred.clear();
    this.lastEntries.clear();
    this.voice.destroy();
  }

  // ---------------------------------------------------------------- internals

  /**
   * Start the next playback if nothing is running.
   *
   * Called after every state change (arrival, cooldown end, retry). Both a
   * running playback and an already scheduled start block a new one; a player
   * is never handed a second resource while one is playing.
   */
  private driveQueue(): void {
    if (this.disposed) return;
    if (this.isPlayerActive()) return;
    if (this.scheduler.isWaiting) return;
    void this.processCurrentBatch().catch((error: unknown) => {
      this.logger().error(
        { guildId: this.guildId, operation: 'playback', errorCategory: 'internal' },
        'Playback scheduling failed',
        error,
      );
    });
  }

  private isPlayerActive(): boolean {
    const player = this.voice.audioPlayer;
    return player ? player.state.status === AudioPlayerStatus.Playing : false;
  }

  /**
   * Open the guild cooldown window because playback is starting now.
   *
   * Called only from `playCurrentBatch`, at the moment the audio starts — never
   * on arrival — so leaving and re-entering cannot move it. Returns the window's
   * `playbackAt` anchor, or `null` when no window was opened.
   *
   * `member` scope opens nothing: every requested member hears the audio once and
   * a batch must not block the next one.
   */
  private openCooldownWindow(served: readonly string[]): number | null {
    const config = this.currentConfig;
    if (config.cooldownScope !== 'server') return null;

    // Only the members this round serves are marked as having heard it.
    this.heardInWindow = new Set(served);
    if (config.cooldownSeconds <= 0) return null;
    if (this.deps.cooldowns.remainingMs(this.guildId) > 0) return null;

    return this.deps.cooldowns.start(this.guildId, config.cooldownSeconds);
  }

  /**
   * Retry a guild whose request was refused by the cooldown.
   *
   * The refused member is put in the queue by `processCurrentBatch` once the
   * window is really over, so this timer only has to wake
   * the engine up: without it a member who joined just before the window closed
   * would be notified and then never hear the audio.
   */
  public retryWhenCooldownEnds(): void {
    if (this.disposed || this.cooldownRetry) return;
    const config = this.currentConfig;
    if (config.cooldownScope !== 'server' || !config.voiceChannelId) return;
    if (this.deps.cooldowns.remainingMs(this.guildId) === 0) return;

    this.cooldownRetry = setTimeout(() => {
      this.cooldownRetry = null;
      void this.serial.run('cooldown', () => {
        if (this.disposed) return;
        if (this.deps.cooldowns.remainingMs(this.guildId) > 0) {
          this.retryWhenCooldownEnds();
          return;
        }
        // The members refused by the window are not in the queue: put them
        // back before waking the engine, otherwise the window expires and
        // nobody is ever served.
        for (const userId of this.deferred) this.queue.enqueue(userId);
        this.deferred.clear();
        this.driveQueue();
      });
    }, COOLDOWN_RETRY_MS);
    this.cooldownRetry.unref?.();
  }

  /**
   * Start the current batch's playback after the configured delay.
   *
   * The delay starts from the moment the request was processed; arrivals during
   * it join the same group (the batch is still open) and are served together.
   */
  private async processCurrentBatch(): Promise<void> {
    const batch = this.queue.currentBatch();
    if (!batch) return;
    const config = this.currentConfig;
    if (!config.audioId || !config.voiceChannelId) return;

    // The window may have been reopened while this batch waited; a member who
    // must not hear the audio yet is never joined for. They are held aside and
    // served by the retry when the window closes.
    if (!this.deps.cooldowns.check(this.guildId).accepted) {
      if (this.deps.cooldowns.getWindowStart(this.guildId) !== null) {
        for (const member of batch.members.values()) this.deferred.add(member.userId);
      }
      this.queue.advance();
      this.retryWhenCooldownEnds();
      return;
    }

    // Connect (or reconnect) before waiting: the delay starts after the request.
    // A connection that exists but points at another channel (the bot was moved)
    // is not usable: `join` replaces it, `recover` is the fallback.
    if (!this.voice.isReadyIn(config.voiceChannelId)) {
      try {
        await this.voice.join(config.voiceChannelId);
      } catch (error) {
        this.logger().error(
          {
            guildId: this.guildId,
            operation: 'voice-join',
            errorCategory: 'voice',
          },
          'Failed to connect for playback',
          error,
        );
        const recovered = await this.voice.recover(config.voiceChannelId).catch(() => false);
        if (!recovered) {
          this.queue.setState('idle');
          this.queue.clear();
          this.voice.audioPlayer?.stop(true);
          return;
        }
      }
    }

    this.queue.setState('waiting');
    // `playbackDelayMs` on the snapshot is a stored copy of the environment
    // setting; reading the live configuration keeps `.env` authoritative, so
    // tuning `PLAYBACK_DELAY_MS` actually takes effect for existing servers.
    this.scheduler.schedule(
      this.deps.repository.get(this.guildId)?.playbackDelayMs ?? config.playbackDelayMs,
      async () => {
        await this.serial.run('playback', async () => {
          await this.playCurrentBatch();
        });
      },
    );
  }

  /**
   * Play the current batch.
   *
   * Every attempt builds its **own** resource: the player destroys the stream of
   * a resource it finished with, so a handle can only ever be played once. This
   * is what makes a retry (and a second round) safe where re-playing the same
   * resource used to cut the running audio.
   */
  private async playCurrentBatch(): Promise<void> {
    if (this.disposed) return;
    const batch = this.queue.currentBatch();
    const config = this.currentConfig;
    const voiceChannelId = config.voiceChannelId;
    const audio = config.audioId;
    if (!batch || !audio || !voiceChannelId) return;
    if (batch.members.size === 0) {
      // Everybody of the batch walked out during the playback delay: there is
      // nobody to speak to, so the bot never joins voice for an empty room.
      this.queue.advance();
      this.advanceToNext();
      return;
    }

    if (!this.voice.isReadyIn(voiceChannelId)) {
      const recovered = await this.voice.recover(voiceChannelId).catch(() => false);
      if (!recovered) {
        this.queue.clear();
        this.queue.setState('idle');
        return;
      }
    }

    const player = this.voice.ensurePlayer();
    // Building a resource opens and demuxes a file: it can fail (missing file, a
    // corrupt upload, no file descriptor). That must end the round cleanly instead
    // of leaving the batch as the current one forever.
    let handle: PlaybackHandle;
    try {
      handle = this.deps.resources.create(this.guildId, audio, batch.id);
    } catch (error) {
      this.logger().error(
        { guildId: this.guildId, operation: 'playback', batchId: batch.id, errorCategory: 'audio' },
        'Could not open the audio; batch dropped',
        error,
      );
      this.queue.advance();
      this.advanceToNext();
      return;
    }
    if (handle.ended) {
      // Defensive: an exhausted stream must never be handed to the player.
      handle.close();
      this.logger().error(
        { guildId: this.guildId, operation: 'playback', batchId: batch.id, errorCategory: 'audio' },
        'Audio stream ended before playback; request dropped',
      );
      this.queue.clear();
      this.queue.setState('idle');
      return;
    }

    const { round, served } = this.queue.startPlayback();
    // Never resolve a promise created by a previous attempt.
    player.stop(true);
    let resolveFinished = (): void => undefined;
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });
    this.active = {
      round,
      batchId: batch.id,
      handle,
      finished,
      resolveFinished,
      windowStart: null,
      startedAt: null,
    };
    try {
      this.voice.play(handle.resource);
    } catch (error) {
      // The player refuses a resource it cannot accept (already consumed, or a
      // transport error): the round failed before it produced a single packet.
      this.logger().error(
        { guildId: this.guildId, operation: 'playback', batchId: batch.id, errorCategory: 'audio' },
        'Player rejected the audio; round restarted for the next one',
        error,
      );
      await this.finishRound(round, 'error');
      return;
    }
    // The window opens here — the moment the audio starts — and nowhere else.
    const windowStart = this.openCooldownWindow(served);

    let outcome: PlaybackOutcome = 'completed';
    try {
      await entersState(player, AudioPlayerStatus.Playing, 15_000);
      this.logger().info(
        {
          guildId: this.guildId,
          operation: 'playback',
          batchId: batch.id,
          round,
          listeners: served.length,
          subscribed: this.voice.hasSubscription,
        },
        'Playback started',
      );
      if (this.active?.round === round) {
        this.active = { ...this.active, windowStart, startedAt: Date.now() };
      }
    } catch {
      outcome = 'stalled';
    }

    if (outcome === 'completed') outcome = await this.waitForPlayback(handle, finished);
    await this.finishRound(round, outcome);
  }

  /**
   * End a round: hand everybody who still has to hear the audio to the queue,
   * settle the cooldown window it opened, and start whatever comes next.
   *
   * This is the only exit of a round. Every kind of ending — the audio finished,
   * a listener left, the round never started, the player failed — funnels here so
   * no member can be lost on one path and no window can be left open on another.
   *
   * The audio belongs to a *round*, not to a batch: a member who arrived while
   * it ran, and a member whose arrival the window refused
   * (`deferred`) both still have to hear it, and they get it in the next round
   * as soon as the cooldown allows.
   */
  /** Whether an interrupted round ran long enough that its listeners heard it. */
  private playedLongEnough(active: ActivePlayback | null): boolean {
    if (!active || active.startedAt === null) return false;
    return Date.now() - active.startedAt >= INTERRUPTED_PLAYBACK_GRACE_MS;
  }

  private async finishRound(round: number, outcome: PlaybackOutcome): Promise<void> {
    if (this.disposed) return;
    const active = this.active;
    // Only the attempt that owns the active round may end it; anything else is a
    // stale signal from a playback that was already superseded.
    if (!active || active.round !== round) return;
    this.active = null;
    active.handle.close();
    active.resolveFinished();

    // Everybody still waiting for this audio, wherever they came from.
    const waiting = new Set<string>(this.deferred);
    this.deferred.clear();
    const snapshot = this.queue.snapshot();
    const current = snapshot.current;
    if (current && current.id === active.batchId) {
      const served = new Set(snapshot.lastPlayback?.served ?? []);
      for (const member of current.members) {
        if (!served.has(member.userId) && this.queue.removeFromCurrent(member.userId)) {
          waiting.add(member.userId);
        }
      }
    }
    // Close the round's batch and promote whatever waits behind it.
    this.queue.advance();

    // A window exists to stop a *replay*: it is kept whenever the round really
    // delivered audio, so leaving and re-entering cannot play it again. It is
    // handed back when the round never got going — the player never reached
    // `Playing`, or it was cut before the listeners had time to hear anything —
    // because blocking the guild then protects nothing and only silences it.
    const windowStart = active?.windowStart ?? null;
    const delivered = outcome === 'completed' || this.playedLongEnough(active);
    if (windowStart !== null && !delivered) {
      this.deps.cooldowns.release(this.guildId, windowStart);
    }

    this.logger().debug(
      {
        guildId: this.guildId,
        operation: 'playback',
        reason: outcome,
        batchId: active?.batchId ?? null,
        round,
        waiting: waiting.size,
      },
      'Round finished',
    );

    // Still inside a window: hold them until it closes, never join voice early.
    if (!this.deps.cooldowns.check(this.guildId).accepted) {
      if (waiting.size > 0) this.retryWhenCooldownEnds();
      for (const userId of waiting) {
        if (this.deferred.size >= this.deps.queueCapacity) break;
        this.deferred.add(userId);
      }
      await this.applyChannelPolicy();
      return;
    }
    // Members who left the channel are dropped by their own `leave()` (they are
    // removed from `deferred` and from every batch), so whoever is left here was
    // in the channel when the round ended and still has to hear the audio.
    for (const userId of waiting) this.queue.enqueue(userId);
    this.advanceToNext();
    await this.applyChannelPolicy();
  }

  /** Wait for the resource to finish, the connection to fail, or the stream to stall. */
  private waitForPlayback(
    handle: PlaybackHandle,
    finished: Promise<void>,
  ): Promise<PlaybackOutcome> {
    const stream = handle.resource.playStream;
    return new Promise<PlaybackOutcome>((resolve) => {
      let settled = false;
      const settle = (outcome: PlaybackOutcome): void => {
        if (settled) return;
        settled = true;
        stream.off('end', onEnd);
        stream.off('close', onEnd);
        stream.off('error', onError);
        resolve(outcome);
      };
      const onEnd = (): void => settle('completed');
      const onError = (): void => settle('error');
      stream.once('end', onEnd);
      stream.once('close', onEnd);
      stream.once('error', onError);
      void finished.then(() => settle('interrupted'));
    });
  }

  /** The player stopped without a stream event (error or forced Idle). */
  private async handlePlayerTerminal(reason: 'error' | 'idle'): Promise<void> {
    const active = this.active;
    if (!active) return;
    if (reason === 'error') {
      this.logger().warn(
        { guildId: this.guildId, operation: 'playback', errorCategory: 'audio' },
        'Playback failed',
      );
    }
    // Only an unexpected stop ends the round here. A normal end (`Idle` after the
    // last packet) is reported by the stream itself in `waitForPlayback`, which
    // owns the outcome and funnels into `finishRound`.
    await this.serial.run('playback', () => {
      active.resolveFinished();
    });
    await active.finished;
    if (this.active?.round === active.round) {
      await this.finishRound(active.round, reason === 'error' ? 'error' : 'interrupted');
    }
  }

  /** Release the finished playback: close the file and forget the round. */
  private completePlayback(): void {
    const active = this.active;
    if (!active) return;
    this.active = null;
    active.handle.close();
    active.resolveFinished();
  }

  /**
   * Cut the running playback short (a listener left, the connection failed...).
   *
   * The batch is made playable again and the engine retries it for the members
   * who still have to hear it; the queue never auto-advances past it.
   */
  private interruptPlayback(reason: string): void {
    this.scheduler.cancel();
    const active = this.active;
    if (!active) {
      // Nothing is playing: whatever waits is still in the queue and just needs
      // a nudge once the connection is back.
      this.driveQueue();
      return;
    }
    this.logger().info(
      { guildId: this.guildId, operation: 'playback', reason },
      'Playback interrupted',
    );
    // Stop the audio first: the round ends through `finishRound`, which closes
    // the handle, settles the window and re-queues everybody still waiting.
    this.voice.audioPlayer?.stop(true);
    void this.serial.run('playback', () => this.finishRound(active.round, 'interrupted'));
  }

  /**
   * Start the next round if the queue has one.
   *
   * `finishRound` already closed the finished batch; this only starts whatever
   * waits next.
   */
  private advanceToNext(): void {
    if (this.isPlayerActive()) return;
    if (!this.queue.currentBatch()) {
      this.queue.setState(this.queue.pendingCount > 0 ? 'waiting' : 'idle');
    }
    this.driveQueue();
  }

  /**
   * Leave the channel only when it is truly empty.
   *
   * The connection is what keeps the bot *in* the channel after the audio ends:
   * dropping it the instant the last packet is sent makes the clip sound like it
   * was cut. It is released only when no eligible member is left **and** nobody
   * is still waiting to hear the audio, so a member who is merely between rounds
   * never sees the bot leave.
   */
  private async applyChannelPolicy(): Promise<void> {
    const config = this.currentConfig;
    if (!config.voiceChannelId) return;
    if (config.stillInVoice) return;
    if (this.active) return;
    if (this.deferred.size > 0) return;
    if (this.queue.currentBatch() || this.queue.pendingCount > 0) return;
    const channel = await this.resolveChannel(config.voiceChannelId);
    if (!channel || countEligible(channel) === 0) {
      this.voice.disconnect();
    }
  }

  private async handleUnexpectedDisconnect(): Promise<void> {
    const config = this.currentConfig;
    if (!config.voiceChannelId || this.disposed) return;

    const detail = this.voice.lastDisconnect;
    if (detail && !isRetryableDisconnect(detail)) {
      // E.g. 4017 (channel requires E2EE), 4004 (bad token) or 4022 (call
      // terminated). Every retry would fail the same way, so stop loudly
      // instead of feeding a recovery loop.
      this.logger().error(
        {
          guildId: this.guildId,
          operation: 'voice-recovery',
          closeCode: detail.closeCode,
        },
        'Voice disconnect is not retryable; leaving the channel',
      );
      this.interruptPlayback('disconnect-permanent');
      this.queue.clear();
      this.voice.disconnect();
      return;
    }

    if (!config.stillInVoice) {
      const channel = await this.resolveChannel(config.voiceChannelId);
      if (!channel || countEligible(channel) === 0) {
        this.logger().info(
          { guildId: this.guildId, operation: 'voice-recovery' },
          'Still-in-Voice disabled and channel empty; not reconnecting',
        );
        this.interruptPlayback('channel-empty');
        this.queue.clear();
        return;
      }
    }
    await this.recoverVoice(config.voiceChannelId);
  }

  /**
   * The connection dropped while audio was playing.
   *
   * The playback is cut here (so the player never resumes into a dead
   * connection) and the connection is restored; the batch is retried after that.
   */
  private async handleVoiceInterruption(): Promise<void> {
    await this.serial.run('playback', () => {
      if (!this.active) return;
      this.interruptPlayback('voice-failure');
    });
  }

  private async recoverVoice(channelId: string): Promise<void> {
    const ok = await this.voice.recover(channelId).catch(() => false);
    if (!ok) {
      this.queue.clear();
      this.queue.setState('idle');
      return;
    }
    if (this.queue.currentBatch() && !this.isPlayerActive()) this.driveQueue();
  }

  private async resolveChannel(channelId: string | null): Promise<VoiceBasedChannel | null> {
    if (!channelId) return null;
    const channel = await this.deps.guild.channels.fetch(channelId).catch(() => null);
    if (!channel) return null;
    return channel.isVoiceBased() ? channel : null;
  }
}

export const countEligible = (channel: VoiceBasedChannel | null): number =>
  channel ? channel.members.filter((member) => !member.user.bot).size : 0;

export type { Batch, AudioPlayer, AudioResource, ResourceMetadata };
