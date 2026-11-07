import type { Client, Guild } from 'discord.js';
import type { AppConfig } from '../../config/env.js';
import type { GuildConfig } from '../../types/guild.js';
import type { GuildRepository } from '../../services/database/guild-repository.js';
import type { FileStorage } from '../../services/storage.js';
import type { AppLogger } from '../../utils/logger.js';
import type { CooldownManager } from '../cooldown.js';
import type { NotificationService } from '../notifications.js';
import type { AudioResourceFactory } from '../audio/audio-resource-factory.js';
import { GamesManager } from './games-manager.js';

export type ManagerBuildDeps = {
  readonly client: Client<true>;
  readonly config: AppConfig;
  readonly logger: AppLogger;
  readonly repository: GuildRepository;
  readonly storage: FileStorage;
  readonly cooldowns: CooldownManager;
  readonly notifications: NotificationService;
  readonly resources: AudioResourceFactory;
};

/** Cached, guild-scoped manager registry. One manager per guild, created once. */
export class GuildManagerRegistry {
  private readonly managers = new Map<string, GamesManager>();
  private readonly updates = new Map<string, Promise<GamesManager>>();

  public constructor(private readonly deps: ManagerBuildDeps) {}

  public get(guildId: string): GamesManager | undefined {
    return this.managers.get(guildId);
  }

  public all(): GamesManager[] {
    return [...this.managers.values()];
  }

  /** Idempotent: concurrent calls for the same guild share one creation. */
  public ensure(guildId: string): Promise<GamesManager> {
    const existing = this.managers.get(guildId);
    if (existing) return Promise.resolve(existing);
    const pending = this.updates.get(guildId);
    if (pending) return pending;

    const creation = (async () => {
      const guild = await this.deps.client.guilds.fetch(guildId).catch(() => null);
      if (!guild) throw new Error(`Guild ${guildId} not available`);
      const config = this.deps.repository.ensure(guildId);
      const manager = new GamesManager({
        guild,
        config,
        logger: this.deps.logger,
        repository: this.deps.repository,
        cooldowns: this.deps.cooldowns,
        notifications: this.deps.notifications,
        resources: this.deps.resources,
        queueCapacity: this.deps.config.queue.maxQueuedMembers,
      });
      this.managers.set(guildId, manager);
      return manager;
    })().finally(() => {
      this.updates.delete(guildId);
    });

    this.updates.set(guildId, creation);
    return creation;
  }

  /** Recreate/reload configuration for an existing manager. */
  public async reconfigure(guildId: string, config: GuildConfig): Promise<GamesManager> {
    const manager = await this.ensure(guildId);
    await manager.updateConfig(config);
    return manager;
  }

  public remove(guildId: string): void {
    const manager = this.managers.get(guildId);
    this.managers.delete(guildId);
    manager?.dispose();
  }

  /** Bootstrap all guilds present in the database where the bot is a member. */
  public async loadAll(): Promise<void> {
    const configs = this.deps.repository.listAll();
    for (const config of configs) {
      const guild = await this.deps.client.guilds.fetch(config.guildId).catch(() => null);
      if (!guild) {
        this.deps.logger.warn(
          { guildId: config.guildId, operation: 'startup' },
          'Stored guild is not available to the bot; keeping its configuration intact',
        );
        continue;
      }
      await this.validateStoredConfiguration(guild, config);
      await this.ensure(config.guildId);
    }
  }

  /** Validate stored channel/role/audio references; warn but never delete data. */
  public async validateStoredConfiguration(guild: Guild, config: GuildConfig): Promise<void> {
    const logger = this.deps.logger;
    if (config.audioId && !(await this.deps.storage.exists(guild.id, config.audioId))) {
      logger.warn(
        {
          guildId: guild.id,
          operation: 'startup-validation',
          category: 'audio-missing',
        },
        'Stored audio file is missing; guild needs /setup again',
      );
    }
    if (config.voiceChannelId) {
      const channel = await guild.channels.fetch(config.voiceChannelId).catch(() => null);
      if (!channel || !channel.isVoiceBased()) {
        logger.warn(
          {
            guildId: guild.id,
            operation: 'startup-validation',
            category: 'voice-channel-missing',
          },
          'Stored voice channel is missing; run /edit or /setup',
        );
      }
    }
    if (config.notificationsEnabled && config.notificationChannelId) {
      const channel = await guild.channels.fetch(config.notificationChannelId).catch(() => null);
      if (!channel || !channel.isSendable()) {
        logger.warn(
          {
            guildId: guild.id,
            operation: 'startup-validation',
            category: 'notification-channel-missing',
          },
          'Stored notification channel is missing or unsendable',
        );
      }
    }
    if (config.notificationRoleId && !guild.roles.cache.get(config.notificationRoleId)) {
      logger.warn(
        {
          guildId: guild.id,
          operation: 'startup-validation',
          category: 'notification-role-missing',
        },
        'Stored notification role is missing',
      );
    }
  }

  public async readyAll(): Promise<void> {
    await Promise.allSettled(this.all().map((manager) => manager.onReady()));
  }

  public disposeAll(): void {
    for (const manager of this.all()) manager.dispose();
    this.managers.clear();
  }
}
