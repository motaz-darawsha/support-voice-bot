import { SlashCommandBuilder } from 'discord.js';
import { createChatInput } from './_kit/handler.js';
import { publicMetadata } from './_kit/command-kit.js';
import { editPanel } from '../../utils/command-ui.js';
import { getServices } from '../services-registry.js';
import type { CommandModule } from './_kit/command-kit.js';

const formatUptime = (ms: number): string => {
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const parts = [
    days > 0 ? `${days}d` : null,
    hours > 0 ? `${hours}h` : null,
    `${minutes}m`,
    `${seconds}s`,
  ];
  return parts.filter((part): part is string => part !== null).join(' ');
};

export const command = new SlashCommandBuilder()
  .setName('ping')
  .setDescription('Show the bot latency and uptime')
  .toJSON();

/** Public command: no extra permissions, guild-scoped like every other command. */
export const metadata = publicMetadata();

export const chatInput = createChatInput(async ({ interaction }) => {
  if (!interaction.deferred && !interaction.replied) {
    await interaction.deferReply();
  }
  const uptimeMs = getServices().client.uptime ?? Math.round(process.uptime() * 1000);
  await editPanel(
    interaction,
    'info',
    'Pong',
    [
      `Gateway latency: **${Math.round(interaction.client.ws.ping)} ms**`,
      `Uptime: **${formatUptime(uptimeMs)}**`,
      `Servers: **${interaction.client.guilds.cache.size}**`,
    ].join('\n'),
  );
});

const commandModule: CommandModule = { command, metadata, chatInput };
export default commandModule;
