import { ABUSE_POLICY } from '../../../constants/index.js';
import { AppError } from '../../../utils/errors.js';

/**
 * Sliding-window limiter for configuration commands.
 *
 * Purpose is purely protective: each configuration command may download and
 * transcode media, so a single member cannot queue unbounded CPU work. It is
 * independent from the per-member playback cooldown.
 */
const recentCalls = new Map<string, number[]>();

const pruneExpired = (now: number): void => {
  for (const [key, calls] of recentCalls) {
    const active = calls.filter((at) => now - at < ABUSE_POLICY.configCommandWindowMs);
    if (active.length === 0) recentCalls.delete(key);
    else recentCalls.set(key, active);
  }
};

/**
 * Record one attempt and reject when the caller exceeds the window limit.
 *
 * Keyed by `guildId:userId`, so limits are per member per guild and one server
 * can never exhaust another server's budget.
 *
 * A rejected attempt is **not** recorded: otherwise every retry from a member
 * clicking the command again extends their own lockout, and the window never
 * drains while they keep trying.
 */
export const assertConfigRateLimit = (guildId: string, userId: string): void => {
  const now = Date.now();
  pruneExpired(now);

  const key = `${guildId}:${userId}`;
  const calls = recentCalls.get(key) ?? [];
  if (calls.length >= ABUSE_POLICY.maxConfigCommandsPerWindow) {
    throw new AppError('RATE_LIMITED', 'Too many configuration commands', { guildId, userId });
  }
  calls.push(now);
  recentCalls.set(key, calls);
};

/** Test hook: forget every recorded attempt. */
export const resetConfigRateLimit = (): void => {
  recentCalls.clear();
};
