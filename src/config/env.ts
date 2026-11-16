import path from 'node:path';
import { z } from 'zod';

/**
 * Typed environment configuration.
 *
 * All values are validated at startup. Invalid values fail fast: the process
 * refuses to boot with a dangerous or ambiguous configuration.
 */

const booleanFromEnv = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const integerFromEnv =
  (min: number, max: number) =>
  (defaultValue: number): z.ZodType<number> => {
    const integer = z
      .string()
      .trim()
      .regex(/^\d+$/, 'must be a non-negative integer')
      .transform((value) => Number(value))
      .refine(
        (value) => Number.isSafeInteger(value) && value >= min && value <= max,
        `must be an integer between ${min} and ${max}`,
      );
    // The default is already known to satisfy the same bounds, so feeding it
    // through the schema keeps the input and output types identical.
    return integer.default(defaultValue);
  };

const rawEnvironmentSchema = z.object({
  DISCORD_TOKEN: z
    .string()
    .trim()
    .min(50, 'DISCORD_TOKEN looks too short to be a bot token')
    .regex(/^[A-Za-z0-9_.-]+$/, 'DISCORD_TOKEN contains unexpected characters'),

  DISCORD_CLIENT_ID: z
    .string()
    .trim()
    .regex(/^\d{17,20}$/, 'DISCORD_CLIENT_ID must be a Discord snowflake')
    .optional(),

  /** Optional: register commands only in these guilds (comma separated). */
  COMMAND_GUILD_IDS: z
    .string()
    .trim()
    .optional()
    .transform((value) =>
      value
        ? value
            .split(',')
            .map((id) => id.trim())
            .filter(Boolean)
        : undefined,
    )
    .refine(
      (ids) => ids === undefined || ids.every((id) => /^\d{17,20}$/.test(id)),
      'COMMAND_GUILD_IDS must be a comma separated list of snowflakes',
    ),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  LOG_PRETTY: booleanFromEnv.default(false),

  DATA_DIR: z.string().trim().min(1).default('./data'),
  LOG_DIR: z.string().trim().min(1).default('./logs'),
  DATABASE_PATH: z.string().trim().min(1).optional(),

  /** Maximum accepted upload size in bytes (default 25 MiB). */
  MAX_AUDIO_FILE_BYTES: integerFromEnv(64 * 1024, 500 * 1024 * 1024)(25 * 1024 * 1024),
  /** Maximum accepted audio duration in seconds (default 10 minutes). */
  MAX_AUDIO_DURATION_SECONDS: integerFromEnv(1, 24 * 60 * 60)(600),

  /** Maximum number of members that may be queued in one guild at a time. */
  QUEUE_MAX_QUEUED_MEMBERS: integerFromEnv(1, 1000)(25),

  /** Default initial playback delay in milliseconds (default 1 s). */
  PLAYBACK_DELAY_MS: integerFromEnv(0, 60_000)(1_750),

  FFMPEG_PATH: z.string().trim().min(1).default('ffmpeg'),
  FFPROBE_PATH: z.string().trim().min(1).default('ffprobe'),
  FFMPEG_TIMEOUT_MS: integerFromEnv(1_000, 10 * 60 * 1000)(30_000),
  FFMPEG_CONCURRENCY: integerFromEnv(1, 8)(2),

  HTTP_TIMEOUT_MS: integerFromEnv(1_000, 120_000)(30_000),

  /** Optional OS user name to drop to for media subprocesses (needs root). */
  FFMPEG_RUN_AS: z.string().trim().optional(),

  /** Exit code used for graceful shutdown hooks. */
  SHUTDOWN_TIMEOUT_MS: integerFromEnv(1_000, 120_000)(15_000),
});

export type AppConfig = {
  readonly token: string;
  readonly clientId: string | undefined;
  readonly commandGuildIds: readonly string[] | undefined;
  readonly log: {
    readonly level: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
    readonly pretty: boolean;
    readonly dir: string;
  };
  readonly dataDir: string;
  readonly databasePath: string;
  readonly audio: {
    readonly maxFileBytes: number;
    readonly maxDurationSeconds: number;
    readonly ffmpegPath: string;
    readonly ffprobePath: string;
    readonly timeoutMs: number;
    readonly concurrency: number;
    readonly runAs: string | undefined;
  };
  readonly queue: {
    readonly maxQueuedMembers: number;
  };
  readonly playbackDelayMs: number;
  readonly httpTimeoutMs: number;
  readonly shutdownTimeoutMs: number;
};

export class ConfigurationError extends Error {
  public constructor(public readonly issues: readonly string[]) {
    super(`Invalid environment configuration:\n- ${issues.join('\n- ')}`);
    this.name = 'ConfigurationError';
  }
}

/**
 * `KEY=` in a `.env` file (the documented way to leave an optional value empty)
 * reaches `process.env` as an empty string, not as an absent key. Treating it as
 * absent keeps `.optional()` and `.default()` behaving as documented instead of
 * failing validation on a value the operator never set.
 */
const blankToUndefined = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(env).map(([key, value]) =>
      value === undefined || value.trim() === '' ? [key, undefined] : [key, value],
    ),
  );

/**
 * Parse and validate the environment. Pure function so it can be tested.
 */
export function parseEnvironment(env: NodeJS.ProcessEnv): AppConfig {
  const parsed = rawEnvironmentSchema.safeParse(blankToUndefined(env));
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
    );
    throw new ConfigurationError(issues);
  }

  const value = parsed.data;

  return {
    token: value.DISCORD_TOKEN,
    clientId: value.DISCORD_CLIENT_ID,
    commandGuildIds: value.COMMAND_GUILD_IDS,
    log: {
      level: value.LOG_LEVEL,
      pretty: value.LOG_PRETTY,
      dir: path.resolve(value.LOG_DIR),
    },
    dataDir: path.resolve(value.DATA_DIR),
    databasePath: path.resolve(
      value.DATABASE_PATH ?? path.join(value.DATA_DIR, 'database', 'bot.sqlite'),
    ),
    audio: {
      maxFileBytes: value.MAX_AUDIO_FILE_BYTES,
      maxDurationSeconds: value.MAX_AUDIO_DURATION_SECONDS,
      ffmpegPath: value.FFMPEG_PATH,
      ffprobePath: value.FFPROBE_PATH,
      timeoutMs: value.FFMPEG_TIMEOUT_MS,
      concurrency: value.FFMPEG_CONCURRENCY,
      runAs: value.FFMPEG_RUN_AS,
    },
    queue: {
      maxQueuedMembers: value.QUEUE_MAX_QUEUED_MEMBERS,
    },
    playbackDelayMs: value.PLAYBACK_DELAY_MS,
    httpTimeoutMs: value.HTTP_TIMEOUT_MS,
    shutdownTimeoutMs: value.SHUTDOWN_TIMEOUT_MS,
  };
}

let cached: AppConfig | undefined;

/** Load the environment once for the process. */
export function loadConfig(): AppConfig {
  cached ??= parseEnvironment(process.env);
  return cached;
}
