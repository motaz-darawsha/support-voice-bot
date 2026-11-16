import type { EventHandler } from 'commandkit';
import {
  ContainerBuilder,
  MessageFlags,
  PermissionsBitField,
  TextDisplayBuilder,
} from 'discord.js';
import { CLEAR_SETUP_CONFIRM_ID } from '../../commands/[clear]/setup.subcommand.js';
import { getServices, hasServices } from '../../services-registry.js';

const EDIT_FLAGS: [MessageFlags.IsComponentsV2] = [MessageFlags.IsComponentsV2];

const resultPanel = (title: string, body: string, accent: number): ContainerBuilder =>
  new ContainerBuilder()
    .setAccentColor(accent)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${title}`))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(body));

const clearGuildData = async (guildId: string): Promise<void> => {
  const services = getServices();
  services.guilds.remove(guildId);
  services.repository.delete(guildId);
  await services.storage.removeStaleAudio(guildId, null);
};

/**
 * Handles command interactions and the destructive `/clear setup` confirmation.
 * CommandKit dispatches slash commands; this listener also processes the
 * confirmation button so server data is deleted only after explicit approval.
 */
const handler: EventHandler<'interactionCreate'> = async (interaction) => {
  if (!hasServices()) return;
  const services = getServices();

  if (interaction.isButton()) {
    const prefix = `${CLEAR_SETUP_CONFIRM_ID}:`;
    if (!interaction.customId.startsWith(prefix)) return;

    const guildId = interaction.customId.slice(prefix.length);
    if (!interaction.inCachedGuild() || interaction.guildId !== guildId) {
      await interaction
        .reply({
          components: [
            resultPanel('Action unavailable', 'This confirmation is not valid here.', 0xed4245),
          ],
          flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
        })
        .catch(() => undefined);
      return;
    }

    if (!interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) {
      await interaction
        .reply({
          components: [
            resultPanel(
              'Permission denied',
              'You need **Manage Server** to confirm this action.',
              0xed4245,
            ),
          ],
          flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
        })
        .catch(() => undefined);
      return;
    }

    await interaction.deferUpdate().catch(() => undefined);
    try {
      await clearGuildData(guildId);
      await interaction.editReply({
        components: [
          resultPanel(
            'Server data deleted',
            'All stored data for this server has been permanently deleted.',
            0x57f287,
          ),
        ],
        flags: EDIT_FLAGS,
      });
    } catch (error) {
      services.logger.error(
        { guildId, operation: 'clear-setup' },
        'Failed to clear server data',
        error,
      );
      await interaction
        .editReply({
          components: [
            resultPanel(
              'Deletion failed',
              'Could not delete all server data. Please try again.',
              0xed4245,
            ),
          ],
          flags: EDIT_FLAGS,
        })
        .catch(() => undefined);
    }
    return;
  }

  if (!interaction.isChatInputCommand()) return;
  services.logger.debug(
    {
      guildId: interaction.guildId,
      userId: interaction.user.id,
      command: interaction.commandName,
      operation: 'interaction',
    },
    'Slash command interaction received',
  );
};
export default handler;
