import { SlashCommandBuilder } from 'discord.js';
import { publicMetadata } from './_kit/command-kit.js';
import { createChatInput, deferEphemeral } from './_kit/handler.js';
import { editPanel } from '../../utils/command-ui.js';
import type { AppServices } from '../services-registry.js';
import { getServices } from '../services-registry.js';
import type { GuildConfig } from '../../types/guild.js';

/**
 * `/help` — every command, its subcommands and its permission, in one panel.
 *
 * The list is static because it describes what is registered with Discord: it
 * is updated in the same change as the command tree, so a subcommand can never
 * be silently missing from the help text. Only the stateful hints (whether this
 * server is configured, whether the cooldown is set) are read at runtime.
 */
const PUBLIC_COMMANDS = [
  ['`/help`', 'This list.'],
  ['`/ping`', 'Latency and uptime.'],
] as const;

const ADMIN_COMMANDS: readonly (readonly [string, string])[] = [
  ['`/setup`', 'Pick the voice channel and upload the audio clip.'],
  ['`/edit`', 'Change the channel and/or replace the audio.'],
  ['`/clear setup`', 'Permanently delete all stored server data (with confirmation).'],
  ['`/config status`', 'Show the full configuration and the cooldown state.'],
  ['`/config stay`', 'Keep the bot in voice while the channel is empty.'],
  ['`/config cooldown`', 'Set the cooldown: `server` or `member`, in seconds.'],
  ['`/config reset`', 'Clear the running cooldown so the next join plays.'],
  ['`/notify channel`', 'Text channel for support-request notifications.'],
  ['`/notify role`', 'Role mentioned in those notifications.'],
  ['`/notify status`', 'Show the notification settings.'],
  ['`/notify reset`', 'Remove the channel/role and stop notifications.'],
];

/** One-line, plain-English description of the cooldown currently in force. */
const cooldownHint = (config: GuildConfig | null, remainingMs: number): string => {
  if (!config || config.cooldownScope === null) {
    return 'Not configured yet — the audio stays **off** until an admin runs `/config cooldown`.';
  }
  if (config.cooldownSeconds === 0) {
    return 'Disabled — every request plays immediately.';
  }
  const window = `${config.cooldownSeconds}s`;
  const state =
    remainingMs > 0 ? `active, ${Math.ceil(remainingMs / 1_000)}s left` : 'ready to play';
  return config.cooldownScope === 'server'
    ? `One window per server (${window}; ${state}). It opens when the audio starts and is never extended.`
    : `Once per member (${window}; ${state}).`;
};

const format = (rows: readonly (readonly [string, string])[]): string =>
  rows.map(([name, text]) => `${name} — ${text}`).join('\n');

const body = (services: AppServices, guildId: string): string => {
  const config = services.repository.get(guildId);
  const remainingMs = services.cooldowns.remainingMs(guildId);
  return [
    '**Everyone**',
    format(PUBLIC_COMMANDS),
    '',
    '**Administrators** (Manage Server)',
    format(ADMIN_COMMANDS),
    '',
    '**Cooldown on this server**',
    cooldownHint(config, remainingMs),
    '',
    '**How it works**',
    'When someone joins the monitored channel the bot posts a notification and plays the clip.',
    'Audio only starts for members whose cooldown is over: the bot does not join voice for someone who must wait.',
  ].join('\n');
};

export const command = new SlashCommandBuilder()
  .setName('help')
  .setDescription('List every command and how the cooldown works on this server')
  .toJSON();

/** Public command: every member may read the command list. */
export const metadata = publicMetadata();

export const chatInput = createChatInput(async ({ interaction }) => {
  const services = getServices();
  await deferEphemeral(interaction);
  await editPanel(interaction, 'info', 'Support voice bot', body(services, interaction.guildId));
});
