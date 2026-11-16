import { afterEach, describe, expect, it } from 'vitest';
import { AppDatabase } from '../../src/services/database/database.js';
import { GuildRepository } from '../../src/services/database/guild-repository.js';
import { CooldownManager } from '../../src/core/cooldown.js';
import { createTestLogger } from '../helpers/logger.js';

const GUILD = '111111111111111111';
const OTHER_GUILD = '211111111111111111';

const setup = () => {
  const database = AppDatabase.openInMemory();
  const repository = new GuildRepository(database, 1_750);
  let now = 1_000_000;
  const manager = new CooldownManager(repository, createTestLogger(), () => now);
  return {
    database,
    repository,
    manager,
    advance: (ms: number) => {
      now += ms;
    },
  };
};

const closers: (() => void)[] = [];
afterEach(() => {
  while (closers.length > 0) closers.pop()?.();
});

const open = () => {
  const ctx = setup();
  closers.push(() => {
    ctx.manager.dispose();
    ctx.database.close();
  });
  return ctx;
};

describe('CooldownManager', () => {
  it('is ready when no window exists', () => {
    const { manager } = open();
    expect(manager.check(GUILD)).toEqual({ accepted: true, remainingMs: 0, expiresAt: null });
  });

  it('blocks everyone for the window that playback opened', () => {
    const { manager } = open();
    expect(manager.start(GUILD, 60)).not.toBeNull();

    const blocked = manager.check(GUILD);
    expect(blocked.accepted).toBe(false);
    expect(blocked.remainingMs).toBe(60_000);
  });

  it('never extends: starting again inside the window changes nothing', () => {
    const { manager, advance } = open();
    manager.start(GUILD, 60);
    const first = manager.getWindowStart(GUILD);

    advance(20_000);
    // A second playback during the window must not push the expiry away.
    expect(manager.start(GUILD, 60)).toBeNull();

    expect(manager.remainingMs(GUILD)).toBe(40_000);
    expect(manager.getWindowStart(GUILD)).toBe(first);
  });

  it('a re-anchor attempt keeps the original playback time', () => {
    const { manager, advance } = open();
    manager.start(GUILD, 30);
    const openedAt = manager.getWindowStart(GUILD);

    // This is the leave/re-enter loop: nothing here calls start, but even a
    // stray start must not move the anchor.
    advance(29_000);
    expect(manager.check(GUILD).accepted).toBe(false);
    manager.start(GUILD, 30);
    expect(manager.getWindowStart(GUILD)).toBe(openedAt);
    expect(manager.remainingMs(GUILD)).toBe(1_000);
  });

  it('frees the guild once the window ends', () => {
    const { manager, advance } = open();
    manager.start(GUILD, 10);
    advance(9_999);
    expect(manager.check(GUILD).accepted).toBe(false);
    advance(1);
    expect(manager.check(GUILD).accepted).toBe(true);
    expect(manager.remainingMs(GUILD)).toBe(0);
  });

  it('zero seconds disables the cooldown and clears an active window', () => {
    const { manager } = open();
    manager.start(GUILD, 60);
    expect(manager.start(GUILD, 0)).toBeNull();
    expect(manager.check(GUILD).accepted).toBe(true);
    expect(manager.getWindowStart(GUILD)).toBeNull();
  });

  it('keeps guilds isolated', () => {
    const { manager } = open();
    manager.start(GUILD, 60);
    expect(manager.check(OTHER_GUILD).accepted).toBe(true);
  });

  it('release only removes the window it was given', () => {
    const { manager, advance } = open();
    manager.start(GUILD, 30);
    const anchor = manager.getWindowStart(GUILD);
    expect(anchor).not.toBeNull();

    // A stale release (from an older batch) must not clear a newer window.
    manager.release(GUILD, (anchor ?? 0) - 1);
    expect(manager.check(GUILD).accepted).toBe(false);

    manager.release(GUILD, anchor ?? 0);
    expect(manager.check(GUILD).accepted).toBe(true);
    advance(0);
  });

  it('checking never starts or refreshes a window', () => {
    const { manager, advance, repository } = open();
    manager.check(GUILD);
    expect(repository.getGuildCooldown(GUILD)).toBeNull();

    manager.start(GUILD, 10);
    advance(5_000);
    for (let index = 0; index < 20; index += 1) manager.check(GUILD);
    expect(manager.remainingMs(GUILD)).toBe(5_000);
  });

  it('persists across restarts', () => {
    const { manager, repository, database, advance } = open();
    manager.start(GUILD, 60);
    advance(10_000);

    // The restart keeps the clock, so only persistence is under test here.
    let now = 1_010_000;
    const restarted = new CooldownManager(repository, createTestLogger(), () => now);
    try {
      expect(restarted.check(GUILD).accepted).toBe(false);
      expect(restarted.remainingMs(GUILD)).toBe(50_000);
      now += 50_000;
      expect(restarted.check(GUILD).accepted).toBe(true);
    } finally {
      restarted.dispose();
      database.close();
    }
  });

  it('purges only expired windows', () => {
    const { manager, repository, advance } = open();
    manager.start(GUILD, 10);
    manager.start(OTHER_GUILD, 10);
    advance(10_000);
    expect(repository.purgeExpiredGuildCooldowns(Date.now() + 1_000_000)).toBe(2);
    expect(repository.getGuildCooldown(GUILD)).toBeNull();
  });
});
