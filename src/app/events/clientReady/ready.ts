import { existsSync } from 'node:fs';
import type { EventHandler } from 'commandkit';
import { ActivityType } from 'discord.js';
import { createServices, shutdownServices } from '../../app.js';
import { getServices, hasServices, type AppServices } from '../../services-registry.js';
import { bootLogger } from '../../../utils/logger.js';

let initialized = false;

/**
 * Application bootstrap. Runs exactly once. Any failure is fatal: the bot never
 * continues in a half-configured state.
 *
 * When the environment file is missing (e.g. a deployment without
 * DISCORD_TOKEN) the bot stays alive, logs the misconfiguration and retries on
 * the next ready event instead of crash-looping.
 */
const handler: EventHandler<'clientReady'> = async (client) => {
  if (initialized) return;
  if (hasServices()) {
    initialized = true;
    return;
  }
  if (!existsSync('.env') && !process.env.DISCORD_TOKEN) {
    bootLogger.error(
      { operation: 'startup', errorCategory: 'configuration' },
      'No .env file and no DISCORD_TOKEN found; copy .env.example to .env and restart',
    );
    return;
  }

  try {
    // CommandKit ships CommonJS-flavoured discord.js declarations while this
    // project is ESM, so the handler's Client type is a nominal twin of ours.
    // The runtime value is a plain discord.js Client; the casts document that.
    const services = await createServices(client as unknown as AppServices['client']);
    initialized = true;
    const readyLogger = services.logger;

    // Load persisted guild configuration and validate stored references.
    await services.guilds.loadAll();

    // Restore Still-in-Voice connections (queues always start empty).
    await services.guilds.readyAll();

    // Clear stale cooldown rows only; active timestamps stay persisted.
    services.cooldowns.purgeExpired();

    client.user?.setPresence({
      status: 'online',
      activities: [
        {
          name: 'support requests',
          type: ActivityType.Custom,
          state: '/setup to configure support audio',
        },
      ],
    });

    readyLogger.info(
      {
        operation: 'startup',
        user: client.user?.tag,
        guilds: client.guilds.cache.size,
        configuredGuilds: services.repository.listAll().length,
      },
      'Bot is ready',
    );

    installProcessGuards(services);
  } catch (error) {
    bootLogger.error({ operation: 'startup', errorCategory: 'fatal' }, 'Startup failed', error);
    initialized = false;
    if (hasServices()) {
      await shutdownServices(getServices(), getServices().logger, 1);
    }
  }
};

const installProcessGuards = (services: ReturnType<typeof getServices>): void => {
  process.on('uncaughtException', (error) => {
    services.logger.error(
      { operation: 'process', errorCategory: 'uncaught-exception' },
      'Uncaught exception',
      error,
    );
  });
  process.on('unhandledRejection', (reason) => {
    services.logger.error(
      { operation: 'process', errorCategory: 'unhandled-rejection' },
      'Unhandled rejection',
      reason,
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    services.logger.info({ operation: 'shutdown', signal }, 'Shutdown signal received');
    await shutdownServices(services, services.logger, 0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
};

export default handler;
