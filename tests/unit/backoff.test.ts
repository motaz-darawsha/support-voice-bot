import { describe, expect, it } from 'vitest';
import { createRecoveryBackoff, RecoveryBackoff } from '../../src/core/backoff.js';
import { RECOVERY_POLICY } from '../../src/constants/index.js';

describe('RecoveryBackoff', () => {
  it('grows exponentially and respects the cap', () => {
    const backoff = new RecoveryBackoff({
      maxAttempts: 10,
      baseDelayMs: 1_000,
      maxDelayMs: 16_000,
      random: () => 1,
    });

    const delays = Array.from({ length: 6 }, () => backoff.nextDelay());
    expect(delays).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 16_000]);
  });

  it('applies jitter that stays inside the configured window', () => {
    const low = new RecoveryBackoff({
      maxAttempts: 3,
      baseDelayMs: 1_000,
      maxDelayMs: 60_000,
      random: () => 0,
    });
    const high = new RecoveryBackoff({
      maxAttempts: 3,
      baseDelayMs: 1_000,
      maxDelayMs: 60_000,
      random: () => 0.999,
    });

    expect(low.nextDelay()).toBeGreaterThanOrEqual(500);
    expect(high.nextDelay()).toBeLessThanOrEqual(1_000);
  });

  it('honours the constant floor (minimum interval between attempts)', () => {
    const backoff = new RecoveryBackoff({
      maxAttempts: 3,
      baseDelayMs: 1_000,
      maxDelayMs: 60_000,
      random: () => 0,
    });
    expect(backoff.nextDelay(2_000)).toBe(2_000);
  });

  it('stops after maxAttempts and can be reset', () => {
    const backoff = createRecoveryBackoff(() => 0.5);
    for (let index = 0; index < RECOVERY_POLICY.maxAttempts; index += 1) {
      expect(backoff.nextDelay()).not.toBeNull();
    }
    expect(backoff.exhausted).toBe(true);
    expect(backoff.nextDelay()).toBeNull();

    backoff.reset();
    expect(backoff.exhausted).toBe(false);
    expect(backoff.attempts).toBe(0);
  });
});
