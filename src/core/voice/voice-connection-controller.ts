/**
 * Voice connection controller.
 *
 * One voice connection per guild (the "default" group), owned here. The rules
 * exist because every self-inflicted disconnect is indistinguishable from a real
 * one unless the lifecycle is explicit:
 *
 * - **Intent is recorded, not inferred.** `destroy()` and `disconnect()` mark
 *   the transition as intentional *before* touching the library, and the
 *   library's `stateChange` is turned into callbacks only for transitions we did
 *   not ask for. Reacting to our own destroy is what produced the endless
 *   "recovered → disconnected → recovered" loop.
 * - **Recovery never destroys our own live connection.** It replaces only a
 *   connection that is gone or still signalling; a `ready` connection in the
 *   right channel is returned immediately.
 * - **Recovery is single-flight and bounded.** One run per guild, exponential
 *   backoff with jitter, and a generation token so a stale run exits quietly.
 * - `selfMute: false` — a self-muted client cannot speak, so it would join,
 *   stay silent and be moved or disconnected by Discord.
 */
import {
  NoSubscriberBehavior,
  VoiceConnectionDisconnectReason,
  VoiceConnectionStatus,
  createAudioPlayer,
  entersState,
  getVoiceConnection,
  joinVoiceChannel,
  type AudioPlayer,
  type AudioResource,
  type DiscordGatewayAdapterCreator,
  type PlayerSubscription,
  type VoiceConnection,
} from '@discordjs/voice';
import { RECOVERY_POLICY } from '../../constants/index.js';
import type { AppLogger } from '../../utils/logger.js';
import { createRecoveryBackoff, type RecoveryBackoff } from '../backoff.js';
import { Deferred } from '../queue/serial-queue.js';

export interface VoiceControllerOptions {
  readonly guildId: string;
  readonly adapterCreator: DiscordGatewayAdapterCreator;
  readonly logger: AppLogger;
  /** Called when the connection unexpectedly leaves Ready. */
  readonly onUnexpectedDisconnect: (reason: string, detail: VoiceDisconnectDetail) => void;
  /** Called when playback was interrupted by a connection failure. */
  readonly onInterrupted: () => void;
  readonly random?: () => number;
}

/** Why Discord/the network dropped the connection, as reported by the library. */
export interface VoiceDisconnectDetail {
  readonly reason: string | number;
  readonly closeCode?: number;
}

/**
 * Close codes that will never succeed on retry (Discord's voice close-code
 * table): a bad token, an unknown protocol, a channel that requires a client we
 * are not, or a rejected session. Retrying them is what turns one failure into a
 * permanent recovery loop.
 *
 * 4014 ("Disconnected: call terminated") is deliberately **not** here: Discord
 * sends it whenever the voice server for the channel moves, which happens
 * routinely. Treating it as permanent made the bot leave the channel and stay
 * out until somebody joined again.
 */
const PERMANENT_CLOSE_CODES = new Set([4004, 4006, 4012, 4016, 4017, 4021, 4022]);

/** Whether a disconnect is worth another join attempt. */
export const isRetryableDisconnect = (detail: VoiceDisconnectDetail): boolean =>
  detail.closeCode === undefined || !PERMANENT_CLOSE_CODES.has(detail.closeCode);

export type VoiceStatus =
  | { readonly kind: 'disconnected' }
  | { readonly kind: 'connecting'; readonly channelId: string }
  | { readonly kind: 'ready'; readonly channelId: string }
  | {
      readonly kind: 'recovering';
      readonly channelId: string;
      readonly attempt: number;
    }
  | {
      readonly kind: 'failed';
      readonly channelId: string;
      readonly reason: string;
    };

export class VoiceConnectionController {
  private connection: VoiceConnection | null = null;
  private player: AudioPlayer | null = null;
  private subscription: PlayerSubscription | null = null;
  private ready = new Deferred<void>();
  private closed = false;
  private readonly backoff: RecoveryBackoff;
  private lastAttemptAt = 0;
  private stableTimer: NodeJS.Timeout | null = null;
  private generation = 0;
  private recovering = false;
  /** The recovery run other callers await instead of starting their own. */
  private recovery: Promise<boolean> | null = null;
  /** Incremented by every privileged caller so a stale recovery can bail out. */
  private runToken = 0;
  private currentChannelId: string | null = null;
  /** Connection whose teardown we requested ourselves. */
  private intentional: VoiceConnection | null = null;
  /** Last reported `Disconnected` status, so one outage is reported once. */
  private outageReported = false;
  /** Why the library last left `Ready`, for callers that classify the outage. */
  private lastDetail: VoiceDisconnectDetail | null = null;

  public constructor(private readonly options: VoiceControllerOptions) {
    this.backoff = createRecoveryBackoff(options.random);
  }

  public get voiceStatus(): VoiceStatus {
    if (!this.currentChannelId) return { kind: 'disconnected' };
    if (this.recovering) {
      return {
        kind: 'recovering',
        channelId: this.currentChannelId,
        attempt: this.backoff.attempts,
      };
    }
    const status = this.connection?.state.status;
    if (status === VoiceConnectionStatus.Ready)
      return { kind: 'ready', channelId: this.currentChannelId };
    if (status === VoiceConnectionStatus.Connecting)
      return { kind: 'connecting', channelId: this.currentChannelId };
    return { kind: 'disconnected' };
  }

  /**
   * Whether a voice session exists or is being established.
   *
   * A refused adapter payload leaves the connection permanently in
   * `Disconnected`, and a slow gateway in `Signalling`/`Connecting`. All three
   * still represent "we asked to be in voice", so callers waiting for a
   * connection must not tear it down.
   */
  public get isConnected(): boolean {
    const status = this.connection?.state.status;
    return (
      status === VoiceConnectionStatus.Ready ||
      status === VoiceConnectionStatus.Signalling ||
      status === VoiceConnectionStatus.Connecting
    );
  }

  public get audioPlayer(): AudioPlayer | null {
    return this.player;
  }

  public get joinedChannelId(): string | null {
    return this.currentChannelId;
  }

  /** The detail of the most recent outage, or `null` before the first one. */
  public get lastDisconnect(): VoiceDisconnectDetail | null {
    return this.lastDetail;
  }

  /**
   * Whether the audio player is subscribed to the live connection. Without a
   * subscription the player still reports `Playing` and sends silence, so this
   * is the difference between "playing" and "audible".
   */
  public get hasSubscription(): boolean {
    return this.subscription !== null;
  }

  public ensurePlayer(): AudioPlayer {
    if (this.player) return this.player;
    const player = createAudioPlayer({
      behaviors: {
        noSubscriber: NoSubscriberBehavior.Pause,
        maxMissedFrames: 2_000,
      },
    });
    player.on('error', (error) => {
      this.options.logger.error(
        { guildId: this.options.guildId, operation: 'audio-player' },
        'Audio player error',
        error,
      );
    });
    this.player = player;
    return player;
  }

  /**
   * Join `channelId`, or reuse the live connection when it is already there.
   *
   * A connection that is `ready` in the same channel is reused as-is: creating a
   * second one for the same guild replaces the first, which drops the audio
   * player's subscription and silently kills playback.
   */
  public async join(channelId: string): Promise<void> {
    if (this.closed) throw new Error('Voice controller is closed');
    this.currentChannelId = channelId;

    const existing = this.connection ?? getVoiceConnection(this.options.guildId) ?? null;
    if (existing) {
      const status = existing.state.status;
      if (status === VoiceConnectionStatus.Ready) {
        if (existing.joinConfig.channelId === channelId) {
          this.attach(existing);
          this.ready.resolve();
          return;
        }
        this.destroyConnection(existing);
      } else if (
        status === VoiceConnectionStatus.Signalling ||
        status === VoiceConnectionStatus.Connecting
      ) {
        // A connection that is still handshaking may become ready by itself;
        // giving it a bounded chance avoids tearing down a join in progress.
        try {
          await entersState(
            existing,
            VoiceConnectionStatus.Ready,
            RECOVERY_POLICY.connectionTimeoutMs,
          );
          if (existing.joinConfig.channelId === channelId) {
            this.attach(existing);
            this.ready.resolve();
            return;
          }
        } catch {
          // Signalling started but never became ready: replace it below.
        }
      } else if (status !== VoiceConnectionStatus.Destroyed) {
        // `Disconnected`: the call is over (a close code such as 4014, a
        // region move, `disconnect()`). Waiting on it can only burn the whole
        // connection timeout before it is replaced anyway, so replace it now.
        this.destroyConnection(existing);
      }
    }

    this.ready = new Deferred<void>();
    const connection = joinVoiceChannel({
      guildId: this.options.guildId,
      channelId,
      adapterCreator: this.options.adapterCreator,
      // `selfMute` MUST stay false: a self-muted client is treated as unable to
      // speak, so the bot joins, never sends audio and gets disconnected.
      selfDeaf: true,
      selfMute: false,
    });
    this.attach(connection);

    // `joinVoiceChannel` can build a connection that is already unusable: the
    // discord.js adapter refuses to send the join payload while the gateway
    // shard is not Ready and the connection is then stuck in `Disconnected`.
    // That connection is only `signalling`/`disconnected`, so joining it once
    // the shard is ready is safe and is the difference between a silent bot and
    // a working one.
    if (connection.state.status === VoiceConnectionStatus.Disconnected) {
      await this.waitForAdapter(connection, () => this.resendJoin(connection));
    }

    await entersState(connection, VoiceConnectionStatus.Ready, RECOVERY_POLICY.connectionTimeoutMs);
    this.ready.resolve();
    this.resetStabilityTimer();
  }

  /**
   * Ask the adapter to (re)send the join payload.
   *
   * `VoiceConnection.joinConfig` is mutable and `joinVoiceChannel` with the same
   * guild simply re-sends on the tracked connection, which is exactly the retry
   * needed when the first payload was refused. Returns whether it was sent.
   */
  private resendJoin(connection: VoiceConnection): boolean {
    const channelId = connection.joinConfig.channelId;
    if (!channelId) return false;
    try {
      joinVoiceChannel({
        guildId: this.options.guildId,
        channelId,
        adapterCreator: this.options.adapterCreator,
        selfDeaf: true,
        selfMute: false,
      });
      return connection.state.status !== VoiceConnectionStatus.Disconnected;
    } catch {
      return false;
    }
  }

  /**
   * Retry `attempt` until it reports success, the connection starts connecting,
   * or the join timeout expires. Callers wait for `Ready` afterwards.
   */
  private async waitForAdapter(connection: VoiceConnection, attempt: () => boolean): Promise<void> {
    const deadline = Date.now() + RECOVERY_POLICY.connectionTimeoutMs;
    while (Date.now() < deadline) {
      if (this.closed) throw new Error('Voice controller is closed');
      if (attempt()) return;
      if (connection.state.status !== VoiceConnectionStatus.Disconnected) return;
      await sleep(250);
    }
    throw new Error('Voice adapter unavailable: the gateway did not become ready in time');
  }

  /** Wire listeners exactly once per connection object. */
  private attach(connection: VoiceConnection): void {
    if (this.connection === connection) return;
    this.connection = connection;
    this.outageReported = false;
    this.generation += 1;

    // Captured before any await: `this.connection` may already point somewhere
    // else by the time an old connection reports `Destroyed`.
    const isCurrent = (): boolean => this.connection === connection;

    connection.on('stateChange', (oldState, newState) => {
      if (!isCurrent()) return;
      this.options.logger.debug(
        {
          guildId: this.options.guildId,
          operation: 'voice-state',
          from: oldState.status,
          to: newState.status,
        },
        'Voice state change',
      );
      if (newState.status === VoiceConnectionStatus.Ready) {
        this.outageReported = false;
        this.resetStabilityTimer();
        return;
      }
      if (
        newState.status !== VoiceConnectionStatus.Disconnected &&
        newState.status !== VoiceConnectionStatus.Destroyed
      ) {
        return;
      }

      this.ready = new Deferred<void>();
      if (this.intentional === connection) return;

      // Adapter refusals are expected while the gateway shard is not ready (the
      // join payload was never sent) and are retried by `join()`/`recover()`.
      // Reporting them would start a second recovery for a connection that is
      // still being established.
      if (
        newState.status === VoiceConnectionStatus.Disconnected &&
        newState.reason === VoiceConnectionDisconnectReason.AdapterUnavailable
      ) {
        return;
      }

      // `reason` and `closeCode` are what tell a Discord-triggered move/kick
      // apart from a network drop; without them a disconnect log is unactionable.
      const disconnected =
        newState.status === VoiceConnectionStatus.Disconnected
          ? {
              reason: newState.reason,
              closeCode: 'closeCode' in newState ? newState.closeCode : undefined,
            }
          : { reason: 'destroyed' as const };

      // A single outage emits both Disconnected and Destroyed; report it once,
      // otherwise every outage starts two competing recoveries.
      if (this.outageReported) return;
      this.outageReported = true;
      this.lastDetail = disconnected;
      this.options.onInterrupted();
      this.options.onUnexpectedDisconnect(
        newState.status === VoiceConnectionStatus.Destroyed ? 'destroyed' : 'disconnected',
        disconnected,
      );
    });

    connection.on('error', (error) => {
      if (!isCurrent()) return;
      this.options.logger.error(
        { guildId: this.options.guildId, operation: 'voice-connection' },
        'Voice connection error',
        error,
      );
    });

    this.attachPlayer(connection);
  }

  private attachPlayer(connection: VoiceConnection): void {
    const player = this.ensurePlayer();
    this.subscription?.unsubscribe();
    this.subscription = connection.subscribe(player) ?? null;
  }

  /** Tear a connection down on purpose; its `Destroyed` must not look like a failure. */
  private destroyConnection(connection: VoiceConnection): void {
    this.intentional = connection;
    if (this.connection === connection) this.connection = null;
    try {
      connection.destroy();
    } catch {
      // Already destroyed.
    } finally {
      this.intentional = null;
    }
  }

  private resetStabilityTimer(): void {
    if (this.stableTimer) clearTimeout(this.stableTimer);
    this.stableTimer = setTimeout(() => {
      this.backoff.reset();
    }, RECOVERY_POLICY.stableConnectionMs);
    this.stableTimer.unref?.();
  }

  /**
   * Bounded, jittered recovery. Resolves true when a ready connection exists for
   * `channelId`. Safe to call concurrently: one run per guild at a time.
   */
  public recover(channelId: string): Promise<boolean> {
    if (this.closed) return Promise.resolve(false);
    this.currentChannelId = channelId;

    // A healthy connection in the right channel is the answer to every caller.
    if (this.isReadyIn(channelId)) return Promise.resolve(true);
    // Another caller is already recovering: they must await the same run. A
    // second caller used to read a bare `false` as failure, clear the queued
    // batch and leave the guild silent for a connection that came back a moment
    // later.
    const inFlight = this.recovery;
    if (inFlight) return inFlight;

    const run = this.runRecovery(channelId).finally(() => {
      this.recovery = null;
    });
    this.recovery = run;
    return run;
  }

  /** Whether a usable connection exists for exactly this channel. */
  public isReadyIn(channelId: string): boolean {
    return this.isConnected && this.connection?.joinConfig.channelId === channelId;
  }

  private async runRecovery(channelId: string): Promise<boolean> {
    this.recovering = true;
    // Own token, not `generation`: `attach()` bumps the generation on every new
    // connection, including the one this run creates, which would make the run
    // consider itself stale right after a successful join.
    const token = this.runToken;
    const stale = (): boolean => this.closed || this.runToken !== token;
    try {
      for (;;) {
        if (stale()) return false;
        const sinceLast = Date.now() - this.lastAttemptAt;
        const wait = Math.max(0, RECOVERY_POLICY.minIntervalMs - sinceLast);
        if (wait > 0) await sleep(wait);

        const delay = this.backoff.nextDelay(RECOVERY_POLICY.minIntervalMs);
        if (delay === null) {
          this.options.logger.error(
            {
              guildId: this.options.guildId,
              operation: 'voice-recovery',
              attempts: this.backoff.attempts,
            },
            'Voice recovery attempts exhausted',
          );
          return false;
        }
        await sleep(delay);
        if (stale()) return false;
        this.lastAttemptAt = Date.now();

        const previous = this.connection ?? getVoiceConnection(this.options.guildId) ?? null;
        if (previous) this.destroyConnection(previous);
        if (stale()) return false;

        try {
          this.ready = new Deferred<void>();
          const fresh = joinVoiceChannel({
            guildId: this.options.guildId,
            channelId,
            adapterCreator: this.options.adapterCreator,
            selfDeaf: true,
            selfMute: false,
          });
          this.attach(fresh);
          if (fresh.state.status === VoiceConnectionStatus.Disconnected) {
            // Same adapter refusal as a first join: retry the payload instead of
            // burning a recovery attempt on a connection that never left.
            await this.waitForAdapter(fresh, () => this.resendJoin(fresh));
          }
          await entersState(
            fresh,
            VoiceConnectionStatus.Ready,
            RECOVERY_POLICY.connectionTimeoutMs,
          );
          if (stale()) {
            this.destroyConnection(fresh);
            return false;
          }
          this.ready.resolve();
          this.options.logger.info(
            {
              guildId: this.options.guildId,
              operation: 'voice-recovery',
              attempts: this.backoff.attempts,
            },
            'Voice connection recovered',
          );
          return true;
        } catch (error) {
          this.options.logger.warn(
            {
              guildId: this.options.guildId,
              operation: 'voice-recovery',
              attempt: this.backoff.attempts,
            },
            'Voice recovery attempt failed',
          );
          this.options.logger.debug(
            { guildId: this.options.guildId },
            'Recovery failure detail',
            error,
          );
          const failed = this.connection;
          if (failed) this.destroyConnection(failed);
        }
      }
    } finally {
      this.recovering = false;
    }
  }

  public play(resource: AudioResource): void {
    this.ensurePlayer().play(resource);
  }

  public stop(): void {
    this.player?.stop(true);
  }

  /**
   * Leave the channel. The connection object stays alive (Discord allows a
   * rejoin) so the audio player keeps its subscription for the next join, but
   * the transition is intentional and never starts a recovery.
   */
  public disconnect(): void {
    this.generation += 1;
    this.runToken += 1;
    this.currentChannelId = null;
    const connection = this.connection;
    if (!connection) return;
    this.intentional = connection;
    try {
      connection.disconnect();
    } catch {
      // Already gone.
    } finally {
      this.intentional = null;
    }
    this.ready = new Deferred<void>();
  }

  public destroy(): void {
    this.closed = true;
    this.generation += 1;
    this.runToken += 1;
    this.recovering = false;
    if (this.stableTimer) clearTimeout(this.stableTimer);
    this.subscription?.unsubscribe();
    this.subscription = null;
    this.player?.stop(true);
    this.player = null;
    const connection = this.connection ?? getVoiceConnection(this.options.guildId) ?? null;
    if (connection) this.destroyConnection(connection);
    this.connection = null;
    this.currentChannelId = null;
  }
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
