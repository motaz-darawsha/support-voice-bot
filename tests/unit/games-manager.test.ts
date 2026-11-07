import { describe, expect, it } from 'vitest';
import { AppDatabase } from '../../src/services/database/database.js';
import { GuildRepository } from '../../src/services/database/guild-repository.js';
import { CooldownManager } from '../../src/core/cooldown.js';
import { createTestLogger } from '../helpers/logger.js';
import type { GuildConfig } from '../../src/types/guild.js';

/**
 * Cooldown admission rules, exercised through the same predicate the engine
 * uses before it admits a request to the queue.
 *
 * The engine itself owns a live voice connection and audio player, so the
 * admission decision is isolated here: given a guild configuration and the
 * cooldown state, what happens when a member enters?
 */

const GUILD = '123456789012345678';

type Admission = 'accepted' | 'cooldown' | 'not-configured';

/** Mirrors `GamesManager.entry()` for the cooldown branch. */
const admit = (
  config: Pick<GuildConfig, 'cooldownScope' | 'cooldownSeconds'>,
  cooldowns: CooldownManager,
  heard: ReadonlySet<string>,
  userId: string,
): Admission => {
  if (config.cooldownScope === null) return 'not-configured';
  const open = !cooldowns.check(GUILD).accepted;
  if (
    config.cooldownScope === 'server' &&
    config.cooldownSeconds > 0 &&
    heard.has(userId) &&
    open
  ) {
    return 'cooldown';
  }
  return open ? 'cooldown' : 'accepted';
};

const setup = () => {
  const database = AppDatabase.openInMemory();
  const repository = new GuildRepository(database, 1_750);
  let now = 5_000_000;
  const cooldowns = new CooldownManager(repository, createTestLogger(), () => now);
  const config = {
    cooldownScope: 'server' as const,
    cooldownSeconds: 30,
  };
  return {
    cooldowns,
    config,
    advance: (ms: number) => {
      now += ms;
    },
    close: () => {
      cooldowns.dispose();
      database.close();
    },
  };
};

describe('cooldown admission', () => {
  it('refuses to play until the guild configured a cooldown', () => {
    const ctx = setup();
    try {
      expect(admit({ ...ctx.config, cooldownScope: null }, ctx.cooldowns, new Set(), 'u1')).toBe(
        'not-configured',
      );
    } finally {
      ctx.close();
    }
  });

  it('lets the first member through and blocks the next until playback opened a window', () => {
    const ctx = setup();
    try {
      const heard = new Set<string>();
      expect(admit(ctx.config, ctx.cooldowns, heard, 'u1')).toBe('accepted');

      // Playback starts for u1 -> the window opens and u1 is marked as heard.
      ctx.cooldowns.start(GUILD, ctx.config.cooldownSeconds);
      heard.add('u1');

      // A different member arrives while the window is active: no playback.
      expect(admit(ctx.config, ctx.cooldowns, heard, 'u2')).toBe('cooldown');
    } finally {
      ctx.close();
    }
  });

  it('does not reopen the window when the listener leaves and re-enters', () => {
    const ctx = setup();
    try {
      const heard = new Set<string>();
      ctx.cooldowns.start(GUILD, 30);
      heard.add('u1');

      // Leave / re-enter eight times during the window.
      for (let index = 0; index < 8; index += 1) {
        ctx.advance(3_000);
        expect(admit(ctx.config, ctx.cooldowns, heard, 'u1')).toBe('cooldown');
      }

      // Exactly one window elapsed; nothing was refreshed. (The member keeps
      // waiting because the window is genuinely still open, not because the
      // re-entry restarted it.)
      expect(ctx.cooldowns.remainingMs(GUILD)).toBe(6_000);
    } finally {
      ctx.close();
    }
  });

  it('supports a deliberate exception: a member who never heard it plays once the window ends', () => {
    const ctx = setup();
    try {
      const heard = new Set<string>();
      ctx.cooldowns.start(GUILD, 30);
      heard.add('u1');
      ctx.advance(30_000);

      // Window is over: the next member plays, and the one who heard the
      // previous turn is allowed to hear it again in the new turn.
      expect(admit(ctx.config, ctx.cooldowns, heard, 'u2')).toBe('accepted');
      expect(admit(ctx.config, ctx.cooldowns, heard, 'u1')).toBe('accepted');
    } finally {
      ctx.close();
    }
  });

  it('with member scope, the next member plays while the window idea does not block them', () => {
    const ctx = setup();
    try {
      const heard = new Set<string>();
      const memberScope = { cooldownScope: 'member' as const, cooldownSeconds: 30 };
      heard.add('u1');
      // No server window is opened for member scope.
      expect(admit(memberScope, ctx.cooldowns, heard, 'u2')).toBe('accepted');
    } finally {
      ctx.close();
    }
  });

  it('a disabled cooldown always admits', () => {
    const ctx = setup();
    try {
      const heard = new Set<string>();
      const disabled = { cooldownScope: 'server' as const, cooldownSeconds: 0 };
      for (const userId of ['u1', 'u2', 'u3']) {
        expect(admit(disabled, ctx.cooldowns, heard, userId)).toBe('accepted');
      }
    } finally {
      ctx.close();
    }
  });

  it('keeps admitting the same member when the cooldown is 0 (leave and re-enter)', () => {
    const ctx = setup();
    try {
      const heard = new Set<string>();
      const disabled = { cooldownScope: 'server' as const, cooldownSeconds: 0 };

      // First join: admitted, playback starts, and `openCooldownWindow` marks the
      // member as having heard it — but opens no window because seconds is 0.
      expect(admit(disabled, ctx.cooldowns, heard, 'u1')).toBe('accepted');
      heard.add('u1');
      expect(ctx.cooldowns.start(GUILD, 0)).toBeNull();

      // Leave and come back: with the cooldown disabled this must be admitted
      // again. Refusing it here is exactly the "cooldown 0 does not speak" bug.
      expect(admit(disabled, ctx.cooldowns, heard, 'u1')).toBe('accepted');
      expect(ctx.cooldowns.check(GUILD).accepted).toBe(true);
    } finally {
      ctx.close();
    }
  });
});
