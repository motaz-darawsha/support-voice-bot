import type { CooldownScope, GuildConfig } from '../types/guild.js';
import { AppError } from '../utils/errors.js';
import type { AppServices } from './services-registry.js';

/**
 * Writes for `/config` settings, shared by the subcommands.
 *
 * Every mutation goes through here so the database row and the live guild engine
 * can never disagree: the row is written, re-read, and only then applied to the
 * engine. Lives outside `src/app/commands/` because CommandKit treats every
 * `.ts` file in a command directory as a command.
 */

/** Guild configuration is only meaningful once `/setup` configured a channel. */
export const requireConfiguredGuild = (app: AppServices, guildId: string): GuildConfig => {
  const config = app.repository.get(guildId);
  if (!config?.voiceChannelId) {
    throw new AppError('MISSING_CONFIG', 'Run /setup before changing this setting');
  }
  return config;
};

/** Re-read the row after a write and push it into the running engine. */
const persistAndApply = async (app: AppServices, guildId: string): Promise<GuildConfig> => {
  const saved = app.repository.get(guildId);
  if (!saved) throw new AppError('DATABASE_FAILURE', 'Saved configuration is missing');
  await app.guilds.reconfigure(guildId, saved);
  return saved;
};

export const applyStillInVoice = async (
  app: AppServices,
  guildId: string,
  enabled: boolean,
): Promise<GuildConfig> => {
  app.repository.setStillInVoice(guildId, enabled);
  return persistAndApply(app, guildId);
};

export const applyCooldown = async (
  app: AppServices,
  guildId: string,
  scope: CooldownScope,
  seconds: number,
): Promise<GuildConfig> => {
  app.repository.setCooldown(guildId, scope, seconds);
  return persistAndApply(app, guildId);
};

/**
 * Setting A then B must never leave A stored with B's old value: every caller
 * reads the current row and writes both fields explicitly.
 */
export const applyNotifications = async (
  app: AppServices,
  guildId: string,
  update: {
    readonly channelId: string | null;
    readonly roleId: string | null;
    readonly enabled: boolean;
  },
): Promise<GuildConfig> => {
  app.repository.setNotifications(guildId, update);
  return persistAndApply(app, guildId);
};
