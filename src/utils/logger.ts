import { mkdirSync } from 'node:fs';
import pino, { type Logger as PinoLogger } from 'pino';

export type LogContext = Record<string, string | number | boolean | null | undefined>;

export interface AppLogger {
  debug(context: LogContext, message: string, error?: unknown): void;
  info(context: LogContext, message: string, error?: unknown): void;
  warn(context: LogContext, message: string, error?: unknown): void;
  error(context: LogContext, message: string, error?: unknown): void;
  /** Flush pending writes (used during graceful shutdown). */
  flush(): Promise<void>;
  readonly raw: PinoLogger;
}

const REDACT_PATHS = [
  'token',
  '*.token',
  'DISCORD_TOKEN',
  'headers.authorization',
  'err.config.headers.authorization',
];

/** Serialize errors without leaking non-enumerable secrets. */
function serializeError(error: unknown): LogContext {
  if (error instanceof Error) {
    return {
      errorName: error.name,
      errorMessage: error.message,
      stack: error.stack,
    };
  }
  return { errorMessage: String(error) };
}

export interface LoggerOptions {
  level: string;
  pretty: boolean;
  logDir?: string;
}

export function createLogger(options: LoggerOptions): AppLogger {
  const pinoOptions: pino.LoggerOptions = {
    level: options.level,
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    base: { service: 'support-voice-bot', pid: process.pid },
  };

  let stream: pino.DestinationStream;
  if (options.logDir) {
    try {
      mkdirSync(options.logDir, { recursive: true });
      const fileStream = pino.destination({
        dest: `${options.logDir}/app.log`,
        mkdir: true,
        sync: false,
      });
      stream = options.pretty
        ? pino.transport({
            targets: [
              {
                target: 'pino-pretty',
                level: options.level,
                options: {
                  colorize: true,
                  translateTime: 'SYS:standard',
                  destination: 1,
                },
              },
              {
                target: 'pino/file',
                level: options.level,
                options: {
                  destination: `${options.logDir}/app.log`,
                  mkdir: true,
                },
              },
            ],
          })
        : pino.multistream([{ stream: process.stdout }, fileStream]);
    } catch {
      stream = process.stdout;
    }
  } else {
    stream = options.pretty
      ? pino.transport({
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'SYS:standard' },
        })
      : pino.destination({ dest: 1, sync: false });
  }

  const raw = pino(pinoOptions, stream);

  return {
    raw,
    debug: (ctx, msg, error) =>
      error === undefined
        ? raw.debug(ctx, msg)
        : raw.debug({ ...ctx, ...serializeError(error) }, msg),
    info: (ctx, msg, error) =>
      error === undefined
        ? raw.info(ctx, msg)
        : raw.info({ ...ctx, ...serializeError(error) }, msg),
    warn: (ctx, msg, error) =>
      error === undefined
        ? raw.warn(ctx, msg)
        : raw.warn({ ...ctx, ...serializeError(error) }, msg),
    error: (ctx, msg, error) => raw.error({ ...ctx, ...serializeError(error) }, msg),
    flush: () =>
      new Promise<void>((resolve) => {
        raw.flush(() => resolve());
      }),
  };
}

/** Logger used before configuration is loaded (boot errors). */
export const bootLogger: AppLogger = {
  raw: pino({ level: 'info', base: { service: 'support-voice-bot' } }),
  debug: (ctx, msg) => process.stderr.write(`${msg} ${JSON.stringify(ctx)}\n`),
  info: (ctx, msg) => process.stdout.write(`[info] ${msg} ${JSON.stringify(ctx)}\n`),
  warn: (ctx, msg) => process.stderr.write(`[warn] ${msg} ${JSON.stringify(ctx)}\n`),
  error: (ctx, msg, error) =>
    process.stderr.write(
      `[error] ${msg} ${JSON.stringify({ ...ctx, ...serializeError(error) })}\n`,
    ),
  flush: () => Promise.resolve(),
};
