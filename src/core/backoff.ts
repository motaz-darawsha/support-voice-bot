import { RECOVERY_POLICY } from '../constants/index.js';

export interface BackoffOptions {
  readonly maxAttempts: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
  /** Injectable RNG for deterministic tests. */
  readonly random?: () => number;
}

/**
 * Exponential backoff with full jitter.
 * delay = random(0, min(maxDelay, base * 2^attempt)) with equal jitter floor.
 * Attempt 0 => base/2..base, attempt 1 => base..2*base, ...
 */
export class RecoveryBackoff {
  private attempt = 0;
  private readonly random: () => number;

  public constructor(private readonly options: BackoffOptions) {
    this.random = options.random ?? Math.random;
  }

  public get attempts(): number {
    return this.attempt;
  }

  public get exhausted(): boolean {
    return this.attempt >= this.options.maxAttempts;
  }

  /** Record an attempt and return the delay before the next one, or null if exhausted. */
  public nextDelay(constantFloorMs = 0): number | null {
    if (this.attempt >= this.options.maxAttempts) return null;
    const exponential = Math.min(
      this.options.maxDelayMs,
      this.options.baseDelayMs * 2 ** this.attempt,
    );
    const lower = Math.max(constantFloorMs, Math.floor(exponential / 2));
    const delay = Math.floor(lower + this.random() * (exponential - lower));
    this.attempt += 1;
    return delay;
  }

  public reset(): void {
    this.attempt = 0;
  }
}

export const createRecoveryBackoff = (random?: () => number): RecoveryBackoff =>
  new RecoveryBackoff({
    maxAttempts: RECOVERY_POLICY.maxAttempts,
    baseDelayMs: RECOVERY_POLICY.baseDelayMs,
    maxDelayMs: RECOVERY_POLICY.maxDelayMs,
    random,
  });
