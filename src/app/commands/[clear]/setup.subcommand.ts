import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  TextDisplayBuilder,
} from 'discord.js';
import { defineConfigSubcommand } from '../_kit/command-kit.js';

export const CLEAR_SETUP_CONFIRM_ID = 'clear:setup:confirm';

const confirmPanel = (guildId: string): ContainerBuilder =>
  new ContainerBuilder()
    .setAccentColor(0xed4245)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('### Confirm data deletion'))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        'This will **permanently delete all stored data for this server**, including the configured voice channel, audio file, cooldown, and notification settings.\n\nThis action cannot be undone.',
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`${CLEAR_SETUP_CONFIRM_ID}:${guildId}`)
          .setLabel('Confirm delete')
          .setStyle(ButtonStyle.Danger),
      ),
    );

/**
 * `/clear setup` — asks for confirmation before permanently deleting all
 * guild data. The actual deletion runs only when the confirmation button is used.
 */
const module = defineConfigSubcommand(
  'setup',
  'Permanently delete all stored data for this server',
  () => undefined,
  async (interaction) => {
    await interaction.editReply({
      components: [confirmPanel(interaction.guildId)],
      flags: [MessageFlags.IsComponentsV2],
    });
  },
);

export const { command, metadata, chatInput } = module;
export default module;
