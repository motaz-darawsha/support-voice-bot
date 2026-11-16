import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppDatabase } from '../../src/services/database/database.js';
import { GuildRepository } from '../../src/services/database/guild-repository.js';
import { CooldownManager } from '../../src/core/cooldown.js';
import { createTestLogger } from '../helpers/logger.js';
import type { GuildConfig } from '../../src/types/guild.js';
import type { Guild, GuildMember } from 'discord.js';
import type { GamesManagerDeps as ModuleDeps } from '../../src/core/guild/games-manager.js';

/**
 * Engine-level scenarios for the guild audio engine.
 *
 * The real `GamesManager` runs here; only Discord is simulated. The fake player
 * copies the parts of `@discordjs/voice` that decide what a listener actually
 * hears:
 *
 * - `play()` on a resource whose stream already ended **throws**;
 * - `play()` while something is playing **destroys the running stream** and
 *   swaps resources without emitting `Idle`;
 * - the state becomes `Idle` when the playing stream ends.
 *
 * Those three rules are what turn a late arrival into "the audio cuts and
 * restarts", so every scenario below asserts against them.
 */

const GUILD = '1464360291557970001';
const CHANNEL = '1565426630913036298';
const ADMIN = '411264530153472000';
const SECOND = '1385561005836341288';
const THIRD = '921482248727978024';

type PlayCall = { resource: AudioResourceLike; ordinal: number };

class FakeStream extends Readable {
  public ended = false;
  private draining = false;
  /** Set whenever the stream is destroyed — including when a second `play()` replaces it. */
  public override destroyed = false;

  public constructor() {
    super({ objectMode: true });
  }

  public override _read(): void {
    this.startDraining();
  }

  /**
   * The real player calls `read()` on every dispatch tick (~20 ms) and the
   * stream refills itself until it is finished. The fake consumes its own
   * packets the same way, so a finite stream really reaches `end` and `close`
   * instead of buffering forever.
   */
  public startDraining(): void {
    if (this.draining) return;
    this.draining = true;
    try {
      if (!this.ended) this.push(Buffer.from('packet'));
      // Drain everything, including a buffered packet after `push(null)`: only
      // then does Node emit `end`, exactly as it does for the real player.
      for (let guard = 0; guard < 64 && this.read() !== null; guard += 1);
    } finally {
      this.draining = false;
    }
  }

  public finish(): void {
    this.ended = true;
    this.push(null);
    this.startDraining();
  }

  public stopDraining(): void {
    // Nothing to release: the stream holds no timers.
  }

  public override _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    this.destroyed = true;
    this.stopDraining();
    callback(error);
  }
}

interface AudioResourceLike {
  playStream: FakeStream;
  /** Set by the player once the resource is finished; it can never play again. */
  ended: boolean;
  audioPlayer?: unknown;
}

class FakePlayer extends EventEmitter {
  public state: { status: string } = { status: 'idle' };
  public readonly plays: PlayCall[] = [];

  public play(resource: AudioResourceLike): void {
    this.plays.push({ resource, ordinal: this.plays.length + 1 });
    if (this.played.has(resource.playStream)) {
      throw new Error('Cannot play a resource that has already ended.');
    }
    this.played.add(resource.playStream);
    if (this.state.status === 'playing') {
      // What the real player does: the running resource is unusable afterwards.
      const current = this.current;
      current?.destroy();
    }
    this.current = resource.playStream;
    if (!this.hold) resource.playStream.startDraining();
    // Mirrors the real player: whichever of `end`/`close`/`finish` the stream
    // emits first, the resource is finished — it can never play again and the
    // player reports `Idle`.
    const finish = (): void => {
      resource.ended = true;
      resource.playStream.stopDraining();
      if (this.finished.includes(resource.playStream)) return;
      this.finished.push(resource.playStream);
      if (this.current !== resource.playStream) return;
      this.current = null;
      this.state = { status: 'idle' };
      this.emit('idle');
    };
    resource.playStream.once('end', finish);
    resource.playStream.once('close', finish);
    resource.playStream.once('finish', finish);
    this.state = { status: 'playing' };
    this.emit('playing');
  }

  public stop(): boolean {
    const current = this.current;
    this.current = null;
    this.state = { status: 'idle' };
    if (current) {
      current.destroy();
      this.emit('idle');
    }
    return true;
  }

  public readonly played = new Set<FakeStream>();
  /** Streams that reached their end, so a repeated stream event is ignored. */
  public readonly finished: FakeStream[] = [];
  public current: FakeStream | null = null;
  /**
   * When set, `play()` starts the round but does not consume the stream: the
   * playback stays running until the test calls `finishCurrent()`. Real audio
   * lasts seconds, so this is how a test gets a playback that is still going.
   */
  public hold = false;
}

/**
 * Fake voice platform. Every join creates a connection that is immediately
 * ready and every played resource is tracked, so a test can decide when the
 * "audio" ends.
 */
class FakeVoice {
  public readonly player = new FakePlayer();
  public joins = 0;
  public joinedChannelId: string | null = null;
  public connected = false;
  public readonly streams: FakeStream[] = [];

  public create(
    _guildId: string,
    _audioId: string,
    _batchId: string,
  ): { resource: AudioResourceLike; ended: boolean; close: () => void } {
    const stream = new FakeStream();
    this.streams.push(stream);
    // `ended` is writable on purpose: the real player marks the resource it
    // finished with, and the factory reports that state to the engine.
    const resource: AudioResourceLike = { playStream: stream, ended: false };
    return { resource, ended: resource.ended, close: () => stream.destroy() };
  }

  /** Finish whatever is playing, as a real stream would after its last packet. */
  public finishCurrent(): void {
    this.player.current?.finish();
  }
}

const createHarness = (overrides: Partial<GuildConfig> = {}) => {
  const database = AppDatabase.openInMemory();
  const repository = new GuildRepository(database, 1_750);
  const now = 1_700_000_000_000;
  // The cooldown window runs on `Date.now`, which vitest fakes together with the
  // timers: a window expires by advancing the clock, never by sleeping.
  const cooldowns = new CooldownManager(repository, createTestLogger());
  const voice = new FakeVoice();

  const config: GuildConfig = {
    guildId: GUILD,
    audioId: '0f921738-94ca-4e61-8164-a9bcd116ee2b',
    audioFileName: 'audio.ogg',
    audioSizeBytes: 1,
    audioDurationSeconds: 7,
    audioCodec: 'opus',
    audioSampleRate: 48_000,
    audioChannels: 2,
    audioUpdatedAt: now,
    voiceChannelId: CHANNEL,
    notificationChannelId: null,
    notificationRoleId: null,
    notificationsEnabled: false,
    stillInVoice: true,
    cooldownScope: 'server',
    cooldownSeconds: 0,
    playbackDelayMs: 0,
    maxAudioBytes: 1_000_000,
    maxAudioDurationSeconds: 60,
    updatedAt: now,
    ...overrides,
  };
  // The engine reads the stored delay; without a row it falls back to the config.

  const humanMembers = new Set<string>([ADMIN]);
  const voiceChannel = {
    id: CHANNEL,
    name: 'support',
    isVoiceBased: () => true,
    // `discord.js` returns a Collection (has `size`); the engine counts with
    // `.size`, so the fake must expose the same shape instead of a bare array.
    members: {
      filter: (predicate: (member: { user: { bot: boolean } }) => boolean) => {
        const matched = [...humanMembers]
          .map((id) => ({ id, user: { bot: false } }))
          .filter(predicate);
        return Object.assign(matched, { size: matched.length });
      },
    },
  };
  const guild = {
    id: GUILD,
    name: 'Test guild',
    client: { user: { id: 'bot' } },
    voiceAdapterCreator: () => undefined,
    voiceStates: { cache: new Map() },
    channels: {
      fetch: (id: string) => Promise.resolve(id === CHANNEL ? voiceChannel : null),
    },
  };

  return { database, repository, cooldowns, voice, config, guild, humanMembers };
};

const { GamesManager } = await import('../../src/core/guild/games-manager.js');
type GamesManagerDeps = ModuleDeps;

const openEngine = (harness: ReturnType<typeof createHarness>) => {
  const logger = createTestLogger();
  const engine = new GamesManager({
    guild: harness.guild as unknown as Guild,
    config: harness.config,
    logger,
    repository: harness.repository,
    cooldowns: harness.cooldowns,
    notifications: { send: () => Promise.resolve({ sent: true }) } as never,
    // The fake platform builds a minimal resource; the engine only ever hands it
    // to the fake player, which is typed against the same minimal shape.
    resources: {
      create: harness.voice.create.bind(harness.voice),
    } as unknown as GamesManagerDeps['resources'],
    queueCapacity: 25,
  });
  // The controller is replaced by a deterministic fake so the tests exercise
  // the engine, not the Discord voice transport.
  const controller = {
    isConnected: true,
    joinedChannelId: CHANNEL as string | null,
    hasSubscription: true,
    lastDisconnect: null,
    get audioPlayer() {
      return harness.voice.player;
    },
    ensurePlayer: () => harness.voice.player as never,
    play: (resource: unknown) => harness.voice.player.play(resource as AudioResourceLike),
    stop: () => harness.voice.player.stop(),
    join: () => {
      harness.voice.joins += 1;
      return Promise.resolve();
    },
    recover: () => {
      harness.voice.joins += 1;
      return Promise.resolve(true);
    },
    isReadyIn: (channelId: string) => channelId === CHANNEL,
    disconnect: () => undefined,
    destroy: () => undefined,
    get voiceStatus() {
      return { kind: 'ready' as const, channelId: CHANNEL };
    },
  };
  Object.defineProperty(engine, 'voice', { value: controller });

  const member = (id: string): GuildMember =>
    ({
      id,
      user: { bot: false },
      voice: { channel: { name: 'support' } },
    }) as unknown as GuildMember;

  return {
    engine,
    logger,
    enter: (id: string) => engine.entry(member(id), null),
    leave: (id: string) => engine.leave(member(id), null),
    /** Run every pending promise and timer of the engine to completion. */
    settle: async () => {
      await vi.advanceTimersByTimeAsync(50);
    },
  };
};

const closers: (() => void)[] = [];
afterEach(() => {
  while (closers.length > 0) closers.pop()?.();
  vi.useRealTimers();
});

const setup = (overrides: Partial<GuildConfig> = {}) => {
  vi.useFakeTimers();
  const harness = createHarness(overrides);
  closers.push(() => {
    harness.cooldowns.dispose();
    harness.database.close();
  });
  return { harness, ...openEngine(harness) };
};

describe('audio engine scenarios', () => {
  it('a member joining during playback never restarts or cuts the audio', async () => {
    const ctx = setup({ cooldownSeconds: 0 });

    await ctx.enter(ADMIN);
    await ctx.settle();
    expect(ctx.harness.voice.player.plays).toHaveLength(1);
    const first = ctx.harness.voice.player.current;

    // A second member walks in while the audio plays.
    await ctx.enter(SECOND);
    await ctx.settle();

    // Nothing touched the running stream and no second playback started.
    expect(ctx.harness.voice.player.plays).toHaveLength(1);
    expect(ctx.harness.voice.player.current).toBe(first);
    expect(first?.destroyed).toBe(false);
  });

  it('plays again for the waiting member once the running audio ends', async () => {
    const ctx = setup({ cooldownSeconds: 0 });
    await ctx.enter(ADMIN);
    await vi.advanceTimersByTimeAsync(1_750);
    await ctx.settle();
    await ctx.enter(SECOND);
    await ctx.settle();
    expect(ctx.harness.voice.player.plays).toHaveLength(1);

    ctx.harness.voice.finishCurrent();
    await ctx.settle();

    expect(ctx.harness.voice.player.plays).toHaveLength(2);
    expect(ctx.harness.voice.player.plays[1]?.resource).not.toBe(
      ctx.harness.voice.player.plays[0]?.resource,
    );
  });

  it('under server scope, a member arriving during the window is notified but not played', async () => {
    const ctx = setup({ cooldownSeconds: 60 });

    await ctx.enter(ADMIN);
    await ctx.settle();
    const windowStart = ctx.harness.cooldowns.remainingMs(GUILD);
    expect(windowStart).toBeGreaterThan(0);
    expect(windowStart).toBeLessThanOrEqual(60_000);

    const outcome = await ctx.enter(SECOND);
    await ctx.settle();

    expect(outcome.audio).toBe('cooldown');
    expect(outcome.cooldownRemainingMs).toBeGreaterThan(0);
    expect(ctx.harness.voice.player.plays).toHaveLength(1);
    // The window keeps running down; it was never refreshed by the arrival.
    expect(ctx.harness.cooldowns.remainingMs(GUILD)).toBeLessThanOrEqual(windowStart);
  });

  it('a leave and re-enter during the window never starts a second playback', async () => {
    const ctx = setup({ cooldownSeconds: 60 });

    await ctx.enter(ADMIN);
    await ctx.settle();
    const windowStart = ctx.harness.cooldowns.remainingMs(GUILD);

    for (let index = 0; index < 3; index += 1) {
      await ctx.leave(ADMIN);
      await ctx.settle();
      await ctx.enter(ADMIN);
      await ctx.settle();
    }

    expect(ctx.harness.voice.player.plays).toHaveLength(1);
    // Re-entering never pushed the expiry out.
    expect(ctx.harness.cooldowns.remainingMs(GUILD)).toBeLessThanOrEqual(windowStart);
  });

  it('a member who leaves mid-playback stops it and the next member hears it in full', async () => {
    const ctx = setup({ cooldownSeconds: 0 });

    await ctx.enter(ADMIN);
    await ctx.settle();
    await ctx.enter(SECOND);
    await ctx.settle();
    const first = ctx.harness.voice.player.current;

    // The first listener leaves while the audio plays: it stops for them.
    await ctx.leave(ADMIN);
    await ctx.settle();

    expect(first?.destroyed).toBe(true);
    // The waiting member gets a fresh, complete playback.
    expect(ctx.harness.voice.player.plays).toHaveLength(2);
    expect(ctx.harness.voice.player.current).not.toBeNull();
  });

  it('walks the whole leave / re-enter cycle with the cooldown disabled', async () => {
    const ctx = setup({ cooldownSeconds: 0 });

    for (let round = 1; round <= 3; round += 1) {
      await ctx.enter(ADMIN);
      await ctx.settle();
      expect(ctx.harness.voice.player.plays).toHaveLength(round);
      ctx.harness.voice.finishCurrent();
      await ctx.settle();
      await ctx.leave(ADMIN);
      await ctx.settle();
      expect(ctx.harness.cooldowns.check(GUILD).accepted).toBe(true);
    }
  });

  it('never plays again for the same member inside the window', async () => {
    const ctx = setup({ cooldownSeconds: 60 });

    await ctx.enter(ADMIN);
    await ctx.settle();
    ctx.harness.voice.finishCurrent();
    await ctx.settle();

    // The audio is over but its window is open: a re-entry must not play.
    await ctx.enter(ADMIN);
    await ctx.settle();
    expect(ctx.harness.voice.player.plays).toHaveLength(1);
  });

  it('lets the next member in once the window is over', async () => {
    const ctx = setup({ cooldownSeconds: 10 });

    await ctx.enter(ADMIN);
    await ctx.settle();
    ctx.harness.voice.finishCurrent();
    await ctx.settle();

    await ctx.enter(SECOND);
    await ctx.settle();
    expect(ctx.harness.voice.player.plays).toHaveLength(1);

    // The window runs out on its own; nobody has to join again for it.
    await vi.advanceTimersByTimeAsync(10_000);
    await ctx.settle();
    expect(ctx.harness.voice.player.plays).toHaveLength(2);
  });

  it('refuses to play until the guild configured a cooldown', async () => {
    const ctx = setup({ cooldownScope: null });
    const outcome = await ctx.enter(ADMIN);
    await ctx.settle();

    expect(outcome.audio).toBe('not-configured');
    expect(ctx.harness.voice.player.plays).toHaveLength(0);
  });

  it('reports no-audio when the guild has no audio file', async () => {
    const ctx = setup({ audioId: null });
    expect((await ctx.enter(ADMIN)).audio).toBe('no-audio');
    expect(ctx.harness.voice.player.plays).toHaveLength(0);
  });

  it('ignores a duplicated join event for the same transition', async () => {
    const ctx = setup();
    await ctx.enter(ADMIN);
    await ctx.settle();
    expect((await ctx.enter(ADMIN)).audio).toBe('ignored');
  });

  it('groups arrivals during the playback delay into one round', async () => {
    const ctx = setup({ playbackDelayMs: 1_750 });

    await ctx.enter(ADMIN);
    await ctx.enter(SECOND);
    await ctx.settle();
    expect(ctx.harness.voice.player.plays).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1_750);
    await ctx.settle();
    expect(ctx.harness.voice.player.plays).toHaveLength(1);
  });

  it('plays the third member without disturbing the second', async () => {
    const ctx = setup({ cooldownSeconds: 0, playbackDelayMs: 1_750 });

    // The second member joins while the first plays, so they wait for the next
    // round and the delay of that round gives them a window of their own.
    await ctx.enter(ADMIN);
    await vi.advanceTimersByTimeAsync(1_750);
    await ctx.settle();
    await ctx.enter(SECOND);
    await ctx.settle();
    expect(ctx.harness.voice.player.plays).toHaveLength(1);

    ctx.harness.voice.finishCurrent();
    await ctx.settle();
    // The second round is waiting out its delay; the third member joins it.
    await vi.advanceTimersByTimeAsync(1_750);
    await ctx.settle();
    const second = ctx.harness.voice.player.current;
    expect(ctx.harness.voice.player.plays).toHaveLength(2);

    // The third member arrives during the second playback: they must not cut
    // it, they wait for the round after.
    await ctx.enter(THIRD);
    await ctx.settle();
    expect(ctx.harness.voice.player.plays).toHaveLength(2);
    expect(ctx.harness.voice.player.current).toBe(second);

    ctx.harness.voice.finishCurrent();
    await ctx.settle();
    await vi.advanceTimersByTimeAsync(1_750);
    await ctx.settle();

    expect(ctx.harness.voice.player.plays).toHaveLength(3);
    expect(second?.destroyed).toBe(true);
  });

  it('stays in voice after the audio ends while a member is still there', async () => {
    const ctx = setup({ cooldownSeconds: 60, stillInVoice: false });
    let disconnects = 0;
    const controller = (ctx.engine as unknown as { voice: Record<string, unknown> }).voice;
    controller.disconnect = () => {
      disconnects += 1;
    };

    await ctx.enter(ADMIN);
    await ctx.settle();
    expect(ctx.harness.voice.player.plays).toHaveLength(1);

    // The member is still in the channel while the clip ends: the connection is
    // what keeps the bot in voice, so it must not be released at the audio's
    // last packet.
    ctx.harness.voice.finishCurrent();
    await ctx.settle();

    expect(disconnects).toBe(0);
  });

  it('releases the connection once the audio ended and the channel is empty', async () => {
    const ctx = setup({ cooldownSeconds: 60, stillInVoice: false });
    let disconnects = 0;
    const controller = (ctx.engine as unknown as { voice: Record<string, unknown> }).voice;
    controller.disconnect = () => {
      disconnects += 1;
    };

    await ctx.enter(ADMIN);
    await ctx.settle();
    ctx.harness.voice.finishCurrent();
    await ctx.settle();
    expect(disconnects).toBe(0);

    // The channel is now empty: the bot leaves instead of sitting in silence.
    ctx.harness.humanMembers.delete(ADMIN);
    await ctx.leave(ADMIN);
    await ctx.settle();

    expect(disconnects).toBe(1);
  });

  it('serves a member who comes back once the window ends, without a new join', async () => {
    const ctx = setup({ cooldownSeconds: 5 });

    await ctx.enter(ADMIN);
    await ctx.settle();
    ctx.harness.voice.finishCurrent();
    await ctx.settle();
    const plays = ctx.harness.voice.player.plays.length;

    // Walk out and straight back in: the window still has seconds left.
    await ctx.leave(ADMIN);
    await ctx.settle();
    const back = await ctx.enter(ADMIN);
    await ctx.settle();
    expect(back.audio).toBe('cooldown');

    // Nobody joins again; the deferred member is served when it expires.
    await vi.advanceTimersByTimeAsync(6_000);
    await ctx.settle();
    expect(ctx.harness.voice.player.plays.length).toBeGreaterThan(plays);
  });

  it('never starts a playback for a batch everybody left during the delay', async () => {
    const ctx = setup({ cooldownSeconds: 0, playbackDelayMs: 1_750 });

    await ctx.enter(ADMIN);
    await ctx.settle();
    // The member walks out before the delay elapses.
    await ctx.leave(ADMIN);
    await ctx.settle();
    expect(ctx.harness.voice.player.plays).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(5_000);
    await ctx.settle();

    // The bot does not join voice for an empty room.
    expect(ctx.harness.voice.player.plays).toHaveLength(0);
    expect(ctx.harness.voice.joins).toBe(0);
  });

  it('keeps serving the deferred member after the listener walks out mid-playback', async () => {
    const ctx = setup({ cooldownSeconds: 60 });
    ctx.harness.voice.player.hold = true;

    await ctx.enter(ADMIN);
    await ctx.settle();
    // The window is open now, so this arrival is refused for the moment.
    const refused = await ctx.enter(SECOND);
    expect(refused.audio).toBe('cooldown');

    // The only listener walks out while the audio still plays. Their departure
    // must not strand the member who is waiting for the window to close.
    await ctx.leave(ADMIN);
    await ctx.settle();
    expect(ctx.harness.voice.player.state.status).toBe('idle');

    // Repeating the walk-out must not lock the guild out either.
    for (let index = 0; index < 2; index += 1) {
      await ctx.leave(ADMIN);
      await ctx.settle();
    }

    // Once the window is over the waiting member hears the audio, without
    // anybody having to join again.
    await vi.advanceTimersByTimeAsync(60_000);
    await ctx.settle();

    expect(ctx.harness.voice.player.plays.length).toBeGreaterThanOrEqual(2);
  });

  it('does not replay the audio for a member who re-enters right after leaving', async () => {
    const ctx = setup({ cooldownSeconds: 60 });
    ctx.harness.voice.player.hold = true;

    await ctx.enter(ADMIN);
    await ctx.settle();
    // Long enough that the audio really reached the listener.
    await vi.advanceTimersByTimeAsync(2_000);

    await ctx.leave(ADMIN);
    await ctx.settle();
    const playsAfterLeave = ctx.harness.voice.player.plays.length;

    // Coming back is a fresh transition (not a duplicate), but the window the
    // delivered audio opened still protects the guild from a replay.
    await ctx.enter(ADMIN);
    await ctx.settle();

    expect(ctx.harness.voice.player.plays).toHaveLength(playsAfterLeave);
  });
});
