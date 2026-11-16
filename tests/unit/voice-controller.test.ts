import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoiceConnectionStatus } from '@discordjs/voice';
import type * as DiscordVoice from '@discordjs/voice';
import { createTestLogger } from '../helpers/logger.js';

/**
 * Connection lifecycle tests.
 *
 * The library is mocked with a fake that behaves like a `VoiceConnection` for
 * the only things the controller relies on: `state`, `joinConfig`, `subscribe`
 * and the `stateChange`/`error` events. The bug these guard against is that our
 * own teardown was reported as an unexpected disconnect, so every intentional
 * destroy started a recovery that destroyed the connection again.
 *
 * Vitest hoists `vi.mock` above the module body, so the fake and the shared
 * record of join options live in `vi.hoisted` and are never referenced from the
 * factory body directly.
 */

interface FakeState {
  readonly status: string;
  readonly reason?: number;
  readonly closeCode?: number;
}

const fake = vi.hoisted(() => ({
  joinOptions: [] as { selfMute: boolean; selfDeaf: boolean }[],
  instances: [] as {
    joinConfig: { channelId: string | null };
    state: { status: string; reason?: number; closeCode?: number };
    destroyed: boolean;
    on: (event: string, listener: (...args: never[]) => void) => void;
    off: (event: string, listener: (...args: never[]) => void) => void;
    setState: (status: string, extra?: { reason?: number; closeCode?: number }) => void;
    destroy: () => void;
  }[],
}));

vi.mock('@discordjs/voice', async (importOriginal) => {
  const actual = await importOriginal<typeof DiscordVoice>();
  const SIGNALLING = 'signalling';
  const READY = 'ready';
  const DESTROYED = 'destroyed';

  interface Fake {
    joinConfig: { channelId: string | null };
    state: { status: string; reason?: number; closeCode?: number };
    destroyed: boolean;
    on: (event: string, listener: (old: FakeState, next: FakeState) => void) => void;
    off: (event: string, listener: (old: FakeState, next: FakeState) => void) => void;
    emit: (event: string, old: FakeState, next: FakeState) => boolean;
  }

  const make = (channelId: string): Fake => {
    const listeners = new Map<string, ((old: FakeState, next: FakeState) => void)[]>();
    const connection: Fake = {
      joinConfig: { channelId },
      state: { status: SIGNALLING },
      destroyed: false,
      on: (event, listener) => {
        listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      },
      off: (event, listener) => {
        listeners.set(
          event,
          (listeners.get(event) ?? []).filter((entry) => entry !== listener),
        );
      },
      emit: (event, oldState, newState) => {
        for (const listener of listeners.get(event) ?? []) listener(oldState, newState);
        return true;
      },
    };
    const subscribe = { unsubscribe: () => undefined };
    Object.assign(connection, {
      subscribe: () => subscribe,
      setState: (status: string, extra: { reason?: number; closeCode?: number } = {}) => {
        const oldState = connection.state;
        connection.state = { status, ...extra };
        connection.emit('stateChange', oldState, connection.state);
      },
      disconnect: () => {
        connection.joinConfig.channelId = null;
        connection.state = { status: 'disconnected', reason: 3 };
        connection.emit('stateChange', { status: 'ready' }, connection.state);
        return true;
      },
      destroy: () => {
        connection.destroyed = true;
        connection.state = { status: DESTROYED };
        connection.emit('stateChange', { status: 'disconnected' }, connection.state);
      },
    });
    fake.instances.push(connection as never);
    return connection;
  };

  return {
    ...actual,
    entersState: async (target: Fake, status: string, timeoutMs: number): Promise<Fake> => {
      if (target.state.status === status) return target;
      return new Promise<Fake>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
        const onChange = (): void => {
          if (target.state.status !== status) return;
          clearTimeout(timer);
          target.off('stateChange', onChange);
          resolve(target);
        };
        target.on('stateChange', onChange);
      });
    },
    joinVoiceChannel: (options: { channelId: string; selfMute: boolean; selfDeaf: boolean }) => {
      fake.joinOptions.push({ selfMute: options.selfMute, selfDeaf: options.selfDeaf });
      const connection = make(options.channelId);
      setTimeout(() => {
        if (connection.destroyed) return;
        (connection as unknown as { setState: (s: string) => void }).setState(READY);
      }, 1);
      return connection;
    },
    getVoiceConnection: (): Fake | null => {
      const live = fake.instances.filter(
        (connection) => !connection.destroyed && connection.state.status !== DESTROYED,
      );
      return (live.at(-1) as Fake | undefined) ?? null;
    },
    createAudioPlayer: () => ({
      on: () => undefined,
      play: () => undefined,
      stop: () => undefined,
    }),
  };
});

const { VoiceConnectionController, isRetryableDisconnect } =
  await import('../../src/core/voice/voice-connection-controller.js');

const GUILD = '123456789012345678';
const CHANNEL = '234567890123456789';

const controllers: { destroy: () => void }[] = [];
afterEach(() => {
  while (controllers.length > 0) controllers.pop()?.destroy();
  fake.instances.length = 0;
});

const open = () => {
  fake.joinOptions.length = 0;
  fake.instances.length = 0;
  const onUnexpectedDisconnect = vi.fn();
  const onInterrupted = vi.fn();
  const controller = new VoiceConnectionController({
    guildId: GUILD,
    adapterCreator: () => ({ sendPayload: () => true, destroy: () => undefined }),
    logger: createTestLogger(),
    onUnexpectedDisconnect,
    onInterrupted,
    random: () => 0,
  });
  controllers.push(controller);
  return { controller, onUnexpectedDisconnect, onInterrupted };
};

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

const live = () => fake.instances.filter((connection) => !connection.destroyed);

describe('VoiceConnectionController', () => {
  it('never joins self-muted, so the bot is allowed to speak', async () => {
    const { controller } = open();
    await controller.join(CHANNEL);

    expect(fake.joinOptions).toEqual([{ selfMute: false, selfDeaf: true }]);
  });

  it('does not report our own disconnect as an unexpected disconnect', async () => {
    const { controller, onUnexpectedDisconnect } = open();
    await controller.join(CHANNEL);
    expect(controller.isConnected).toBe(true);

    controller.disconnect();
    await settle();

    expect(onUnexpectedDisconnect).not.toHaveBeenCalled();
    expect(controller.isConnected).toBe(false);
  });

  it('reports a real outage exactly once, even though it emits two states', async () => {
    const { controller, onUnexpectedDisconnect } = open();
    await controller.join(CHANNEL);
    const connection = live().at(-1);

    // A network drop (reason 0), then the library tearing the connection down.
    connection?.setState(VoiceConnectionStatus.Disconnected, { reason: 0, closeCode: 4015 });
    connection?.setState(VoiceConnectionStatus.Destroyed);
    await settle();

    expect(onUnexpectedDisconnect).toHaveBeenCalledTimes(1);
    expect(onUnexpectedDisconnect).toHaveBeenCalledWith('disconnected', {
      reason: 0,
      closeCode: 4015,
    });
  });

  it('never reports an adapter refusal, which is retried instead', async () => {
    const { controller, onUnexpectedDisconnect } = open();
    await controller.join(CHANNEL);
    const connection = live().at(-1);

    connection?.setState(VoiceConnectionStatus.Disconnected, { reason: 1, closeCode: 4014 });
    await settle();

    expect(onUnexpectedDisconnect).not.toHaveBeenCalled();
  });

  it('treats an already-ready connection as recovered instead of replacing it', async () => {
    const { controller } = open();
    await controller.join(CHANNEL);
    const before = live();

    const result = await Promise.race([
      controller.recover(CHANNEL),
      new Promise<'slow'>((resolve) => setTimeout(() => resolve('slow'), 200)),
    ]);

    expect(result).toBe(true);
    expect(live()).toHaveLength(before.length);
    expect(before[0]?.destroyed).toBe(false);
  });

  it('rejoins into the same channel after an adapter refusal, without starting a second recovery', async () => {
    const { controller, onUnexpectedDisconnect } = open();
    await controller.join(CHANNEL);
    const first = live().at(-1);
    first?.setState(VoiceConnectionStatus.Disconnected, { reason: 1 });

    const result = await Promise.race([
      controller.recover(CHANNEL),
      new Promise<'slow'>((resolve) => setTimeout(() => resolve('slow'), 6_000)),
    ]);

    expect(result).toBe(true);
    expect(first?.destroyed).toBe(true);
    expect(controller.isConnected).toBe(true);
    expect(controller.joinedChannelId).toBe(CHANNEL);
    // The adapter refusal is not an outage: it is retried, never reported.
    expect(onUnexpectedDisconnect).not.toHaveBeenCalled();
  }, 10_000);

  it('replaces a disconnected connection immediately instead of waiting for it', async () => {
    const { controller } = open();
    await controller.join(CHANNEL);
    const dead = live().at(-1);
    // What a 4014 close or `disconnect()` leaves behind: the call is over, but
    // the connection is only `Disconnected`, never `Ready` again.
    dead?.setState(VoiceConnectionStatus.Disconnected, { reason: 1, closeCode: 4014 });

    const started = Date.now();
    await controller.join(CHANNEL);

    // The old code waited the whole 20 s connection timeout on the dead one.
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(dead?.destroyed).toBe(true);
    expect(controller.joinedChannelId).toBe(CHANNEL);
    expect(controller.isConnected).toBe(true);
  }, 10_000);

  it('reuses the live connection when joined again in the same channel', async () => {
    const { controller } = open();
    await controller.join(CHANNEL);
    await controller.join(CHANNEL);

    expect(fake.instances).toHaveLength(1);
    expect(controller.isConnected).toBe(true);
  });
});

describe('isRetryableDisconnect', () => {
  it('retries network drops and server crashes', () => {
    expect(isRetryableDisconnect({ reason: 0 })).toBe(true);
    expect(isRetryableDisconnect({ reason: 0, closeCode: 4015 })).toBe(true);
  });

  it('retries 4014, which Discord sends whenever the voice server moves', () => {
    // The bot must come back on its own: leaving the channel and waiting for a
    // new join is what made it look like it never returned.
    expect(isRetryableDisconnect({ reason: 1, closeCode: 4014 })).toBe(true);
  });

  it('never retries codes Discord reports as permanent', () => {
    for (const closeCode of [4004, 4006, 4012, 4016, 4017, 4021, 4022]) {
      expect(isRetryableDisconnect({ reason: 0, closeCode })).toBe(false);
    }
  });
});
