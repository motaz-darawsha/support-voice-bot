import { afterEach, describe, expect, it, vi } from 'vitest';
import { ABUSE_POLICY } from '../../src/constants/index.js';
import {
  assertConfigRateLimit,
  resetConfigRateLimit,
} from '../../src/app/commands/_kit/rate-limit.js';
import { AudioBatchQueue } from '../../src/core/queue/batch-queue.js';
import { AppDatabase } from '../../src/services/database/database.js';
import { GuildRepository } from '../../src/services/database/guild-repository.js';
import { CooldownManager } from '../../src/core/cooldown.js';
import { createTestLogger } from '../helpers/logger.js';

const GUILD_A = '123456789012345678';
const GUILD_B = '223456789012345678';

describe('queue flooding', () => {
  it('rejects arrivals beyond the member capacity', () => {
    const queue = new AudioBatchQueue(3);
    expect(queue.enqueue('user-1').kind).toBe('accepted');
    queue.startPlayback();
    expect(queue.enqueue('user-2').kind).toBe('accepted');
    expect(queue.enqueue('user-3').kind).toBe('accepted');
    for (let index = 4; index <= 100; index += 1) {
      expect(queue.enqueue(`user-${index}`)).toEqual({ kind: 'capacity' });
    }
    expect(queue.queuedCount).toBe(3);
  });

  it('is not fooled into growing the queue with duplicate arrivals', () => {
    const queue = new AudioBatchQueue(2);
    queue.enqueue('user-1');
    queue.startPlayback();
    expect(queue.enqueue('user-2').kind).toBe('accepted');
    for (let index = 0; index < 50; index += 1) {
      expect(queue.enqueue('user-2')).toEqual({ kind: 'duplicate' });
    }
    expect(queue.snapshot().pending[0]?.members).toHaveLength(1);
  });
});

describe('cooldown isolation and abuse', () => {
  it('does not let a guild share its window with another guild', () => {
    const database = AppDatabase.openInMemory();
    const repository = new GuildRepository(database, 1_750);
    const now = 1_000;
    const manager = new CooldownManager(repository, createTestLogger(), () => now);
    try {
      expect(manager.start(GUILD_A, 60)).not.toBeNull();
      // The other guild is untouched.
      expect(manager.check(GUILD_B).accepted).toBe(true);
      expect(manager.check(GUILD_A).accepted).toBe(false);
    } finally {
      manager.dispose();
      database.close();
    }
  });

  it('never extends the window by repeated playback or re-entries', () => {
    const database = AppDatabase.openInMemory();
    const repository = new GuildRepository(database, 1_750);
    let now = 1_000;
    const manager = new CooldownManager(repository, createTestLogger(), () => now);
    try {
      manager.start(GUILD_A, 30);
      const originalExpiry = repository.getGuildCooldown(GUILD_A)?.expiresAt;

      // Every arrival checks the window (that is what a voice join does); a
      // stray start must also be ignored while it is active.
      for (let index = 0; index < 100; index += 1) {
        now += 100;
        manager.check(GUILD_A);
        manager.start(GUILD_A, 30);
      }
      expect(repository.getGuildCooldown(GUILD_A)?.expiresAt).toBe(originalExpiry);
      expect(manager.remainingMs(GUILD_A)).toBe(20_000);
    } finally {
      manager.dispose();
      database.close();
    }
  });

  it('cannot be influenced by SQL injection attempts in the guild id', () => {
    const database = AppDatabase.openInMemory();
    const repository = new GuildRepository(database, 1_750);
    const now = 1_000;
    const manager = new CooldownManager(repository, createTestLogger(), () => now);
    try {
      const malicious = "1'); DROP TABLE guild_cooldown; --";
      expect(manager.start(malicious, 30)).not.toBeNull();
      expect(repository.getGuildCooldown(malicious)).not.toBeNull();
      // The table still exists and works.
      expect(manager.start(GUILD_A, 30)).not.toBeNull();
      expect(repository.getGuildCooldown(GUILD_A)).not.toBeNull();
    } finally {
      manager.dispose();
      database.close();
    }
  });
});

describe('configuration rate limit', () => {
  afterEach(() => {
    resetConfigRateLimit();
    vi.useRealTimers();
  });

  it('locks a member out for the window and then lets them back in', () => {
    vi.useFakeTimers();
    const limit = ABUSE_POLICY.maxConfigCommandsPerWindow;

    for (let call = 0; call < limit; call += 1) {
      expect(() => assertConfigRateLimit(GUILD_A, 'admin')).not.toThrow();
    }
    expect(() => assertConfigRateLimit(GUILD_A, 'admin')).toThrow(
      /Too many configuration commands/,
    );

    vi.advanceTimersByTime(ABUSE_POLICY.configCommandWindowMs);
    expect(() => assertConfigRateLimit(GUILD_A, 'admin')).not.toThrow();
  });

  it('does not extend the lockout when a rejected member keeps retrying', () => {
    vi.useFakeTimers();
    const limit = ABUSE_POLICY.maxConfigCommandsPerWindow;

    for (let call = 0; call < limit; call += 1) assertConfigRateLimit(GUILD_A, 'admin');

    // Hammering the rejected command for most of the window must not push the
    // expiry out: the member is let back in exactly when the window ends.
    for (let attempt = 0; attempt < 20; attempt += 1) {
      vi.advanceTimersByTime(ABUSE_POLICY.configCommandWindowMs / 40);
      expect(() => assertConfigRateLimit(GUILD_A, 'admin')).toThrow();
    }
    vi.advanceTimersByTime(ABUSE_POLICY.configCommandWindowMs);
    expect(() => assertConfigRateLimit(GUILD_A, 'admin')).not.toThrow();
  });

  it("keeps one server from exhausting another server's budget", () => {
    for (let call = 0; call < ABUSE_POLICY.maxConfigCommandsPerWindow; call += 1) {
      assertConfigRateLimit(GUILD_A, 'admin');
    }
    expect(() => assertConfigRateLimit(GUILD_B, 'admin')).not.toThrow();
  });
});
