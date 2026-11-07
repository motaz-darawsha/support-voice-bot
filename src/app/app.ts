import { loadConfig, type AppConfig } from '../config/env.js';
import { AppDatabase } from '../services/database/database.js';
import { GuildRepository } from '../services/database/guild-repository.js';
import { FileStorage } from '../services/storage.js';
import { MediaRunner } from '../services/audio-processing/media-process.js';
import { AudioInspector } from '../services/audio-processing/audio-inspector.js';
import { AudioConverter } from '../services/audio-processing/converter.js';
import { AttachmentDownloader } from '../services/audio-processing/downloader.js';
import { CooldownManager } from '../core/cooldown.js';
import { NotificationService } from '../core/notifications.js';
import { AudioResourceFactory } from '../core/audio/audio-resource-factory.js';
import { GuildManagerRegistry } from '../core/guild/guild-registry.js';
import { GuildConfigService } from '../services/guild-setup.js';
import { createLogger, type AppLogger } from '../utils/logger.js';
import { setServices, type AppServices } from './services-registry.js';

export interface BootstrapOptions {
  readonly config?: AppConfig;
  readonly logger?: AppLogger;
}

/**
 * Build the full dependency graph. Every guild-scoped object is created per
 * guild by GuildManagerRegistry; this function only wires singletons that are
 * inherently process-wide (database, process pool, logger).
 */
export async function createServices(
  client: AppServices['client'],
  options: BootstrapOptions = {},
): Promise<AppServices> {
  const config = options.config ?? loadConfig();
  const logger =
    options.logger ??
    createLogger({
      level: config.log.level,
      pretty: config.log.pretty,
      logDir: config.log.dir,
    });

  const database = AppDatabase.open(config.databasePath);
  const repository = new GuildRepository(database, config.playbackDelayMs);

  const mediaRunner = new MediaRunner(config.audio.concurrency);
  const inspector = new AudioInspector(mediaRunner, config.audio.ffprobePath);

  const uid = config.audio.runAs ? await resolveUid(config.audio.runAs) : undefined;
  const converter = new AudioConverter(
    mediaRunner,
    config.audio.ffmpegPath,
    { timeoutMs: config.audio.timeoutMs, uid: uid?.uid, gid: uid?.gid },
    logger,
  );

  const storage = new FileStorage(config.dataDir, {
    inspector,
    converter,
    limits: {
      maxFileBytes: config.audio.maxFileBytes,
      maxDurationSeconds: config.audio.maxDurationSeconds,
      timeoutMs: config.audio.timeoutMs,
      minFreeBytes: 64 * 1024 * 1024,
    },
  });
  await storage.init();
  await storage.purgeTempDirectory();

  const downloader = new AttachmentDownloader(config.httpTimeoutMs);
  const cooldowns = new CooldownManager(repository, logger);
  const notifications = new NotificationService(logger);
  const resources = new AudioResourceFactory({
    openAudioFile: (guildId, audioId) => storage.createAudioStream(guildId, audioId),
  });
  const guilds = new GuildManagerRegistry({
    client,
    config,
    logger,
    repository,
    storage,
    cooldowns,
    notifications,
    resources,
  });

  const setupService = new GuildConfigService({
    config,
    logger,
    repository,
    storage,
    downloader,
    guilds,
  });

  const services: AppServices = {
    config,
    logger,
    database,
    repository,
    storage,
    mediaRunner,
    inspector,
    converter,
    downloader,
    cooldowns,
    notifications,
    resources,
    guilds,
    client,
    startedAt: Date.now(),
    shuttingDown: false,
    setup: setupService,
  };

  setServices(services);

  logger.info(
    {
      operation: 'startup',
      nodeVersion: process.version,
      schemaVersion: database.schemaVersion(),
      ffmpeg: config.audio.ffmpegPath,
      concurrency: config.audio.concurrency,
    },
    'Services initialized',
  );

  return services;
}

const resolveUid = async (user: string): Promise<{ uid: number; gid: number } | undefined> => {
  const { default: nodeProcess } = await import('node:process');
  if (typeof nodeProcess.getuid !== 'function') return undefined;
  const { execFile } = await import('node:child_process');
  return new Promise((resolve) => {
    execFile('id', ['-u', user], (error, stdout) => {
      if (error) {
        resolve(undefined);
        return;
      }
      const uid = Number(stdout.trim());
      execFile('id', ['-g', user], (groupError, groupStdout) => {
        resolve(groupError ? undefined : { uid, gid: Number(groupStdout.trim()) });
      });
    });
  });
};

/** Graceful shutdown: stop work, dispose guild engines, kill FFmpeg, close DB. */
export async function shutdownServices(
  services: AppServices,
  logger: AppLogger,
  exitCode = 0,
): Promise<void> {
  if (services.shuttingDown) return;
  services.shuttingDown = true;
  logger.info({ operation: 'shutdown' }, 'Graceful shutdown started');

  const timeout = setTimeout(() => {
    logger.error({ operation: 'shutdown' }, 'Shutdown timed out');
    process.exit(1);
  }, services.config.shutdownTimeoutMs);
  timeout.unref?.();

  try {
    services.cooldowns.dispose();
    services.guilds.disposeAll();
    services.mediaRunner.shutdown();
    await services.storage.purgeTempDirectory().catch(() => undefined);
    try {
      const backupDir = `${services.config.dataDir}/database`;
      await services.database.backup(`${backupDir}/bot.backup.sqlite`).catch(() => undefined);
    } catch {
      // Backup failures are non-fatal.
    }
    services.database.close();
    await services.client.destroy().catch(() => undefined);
    logger.info({ operation: 'shutdown' }, 'Graceful shutdown complete');
  } catch (error) {
    logger.error({ operation: 'shutdown', errorCategory: 'internal' }, 'Shutdown error', error);
  } finally {
    clearTimeout(timeout);
    await logger.flush();
    process.exit(exitCode);
  }
}
