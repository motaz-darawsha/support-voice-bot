import type { Client } from 'discord.js';
import type { AppConfig } from '../config/env.js';
import type { AppDatabase } from '../services/database/database.js';
import type { GuildRepository } from '../services/database/guild-repository.js';
import type { FileStorage } from '../services/storage.js';
import type { MediaRunner } from '../services/audio-processing/media-process.js';
import type { AudioInspector } from '../services/audio-processing/audio-inspector.js';
import type { AudioConverter } from '../services/audio-processing/converter.js';
import type { AttachmentDownloader } from '../services/audio-processing/downloader.js';
import type { AppLogger } from '../utils/logger.js';
import type { CooldownManager } from '../core/cooldown.js';
import type { NotificationService } from '../core/notifications.js';
import type { AudioResourceFactory } from '../core/audio/audio-resource-factory.js';
import type { GuildManagerRegistry } from '../core/guild/guild-registry.js';
import type { GuildConfigService } from '../services/guild-setup.js';

export interface AppServices {
  readonly config: AppConfig;
  readonly logger: AppLogger;
  readonly database: AppDatabase;
  readonly repository: GuildRepository;
  readonly storage: FileStorage;
  readonly mediaRunner: MediaRunner;
  readonly inspector: AudioInspector;
  readonly converter: AudioConverter;
  readonly downloader: AttachmentDownloader;
  readonly cooldowns: CooldownManager;
  readonly notifications: NotificationService;
  readonly resources: AudioResourceFactory;
  readonly guilds: GuildManagerRegistry;
  readonly client: Client<true>;
  readonly startedAt: number;
  readonly setup: GuildConfigService;
  shuttingDown: boolean;
}

const KEY = Symbol.for('support-voice-bot.services');

interface GlobalWithServices {
  [KEY]?: AppServices;
}

export const setServices = (services: AppServices): void => {
  (globalThis as GlobalWithServices)[KEY] = services;
};

export const hasServices = (): boolean => (globalThis as GlobalWithServices)[KEY] !== undefined;

export const getServices = (): AppServices => {
  const services = (globalThis as GlobalWithServices)[KEY];
  if (!services) {
    throw new Error('Application services are not initialized yet');
  }
  return services;
};
