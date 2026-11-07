/** Window within which duplicate voice-state events for the same transition are ignored. */
export const DUPLICATE_ENTRY_WINDOW_MS = 1_000;

/** Discord timestamp styles used in notifications. */
export const NOTIFICATION_TIMESTAMP_FORMAT = {
  full: 'F',
  relative: 'R',
} as const;

/** Voice recovery policy. */
export const RECOVERY_POLICY = {
  maxAttempts: 6,
  baseDelayMs: 1_000,
  maxDelayMs: 60_000,
  /** Minimum spacing between recovery attempts for the same guild. */
  minIntervalMs: 2_000,
  connectionTimeoutMs: 20_000,
  /** A stable connection must last this long before the attempt budget resets. */
  stableConnectionMs: 30_000,
} as const;

/**
 * How often a guild whose request was refused by the audio cooldown is
 * re-evaluated. Small enough that a waiting member hears the audio promptly once
 * the window ends, large enough that the check never becomes a polling loop.
 */
export const COOLDOWN_RETRY_MS = 1_000;

/**
 * How much of a playback has to have been heard before a cooldown window opened
 * by it counts as delivered.
 *
 * When a listener leaves and the round is cut, two different things can have
 * happened: the bot barely started (the member who caused the join is gone, so
 * nobody must be blocked), or people heard a real part of the audio and a later
 * arrival must not make it replay. This threshold separates the two.
 */
export const INTERRUPTED_PLAYBACK_GRACE_MS = 1_000;

/** Permission required by every configuration command. */
export const CONFIG_PERMISSION = 'ManageGuild' as const;

/** Application-level command/rate-limit policy (independent from audio cooldown). */
export const ABUSE_POLICY = {
  configCommandWindowMs: 5_000,
  maxConfigCommandsPerWindow: 3,
} as const;
