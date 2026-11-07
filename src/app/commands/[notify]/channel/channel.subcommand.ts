import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { defineConfigSubcommand } from '../../_kit/command-kit.js';
import { resolveTextChannel } from '../../_kit/options.js';
import { editPanel } from '../../../../utils/command-ui.js';
import { AppError } from '../../../../utils/errors.js';
import { applyNotifications, requireConfiguredGuild } from '../../../guild-settings.js';
import { getServices } from '../../../services-registry.js';

/**
 * `/notify channel <channel>` — choose where support-request notifications post.
 *
 * The option itself is declared on the root `command.ts`; this leaf only reads
 * it. The channel is re-fetched and validated against this guild, and the bot's
 * own permissions on it are checked before saving, so a guild is never left with
 * a notification target the bot cannot use.
 */
const module = defineConfigSubcommand(
  'channel',
  'Set the text channel that receives support-request notifications',
  (builder) =>
    builder.addChannelOption((option) =>
      option
        .setName('channel')
        .setDescription('Text channel for notifications')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(true),
    ),
  async (interaction) => {
    const app = getServices();
    const current = requireConfiguredGuild(app, interaction.guildId);

    const channel = await resolveTextChannel(
      interaction,
      interaction.options.getChannel('channel'),
    );

    const me = interaction.guild.members.me;
    const permissions = me ? channel.permissionsFor(me) : null;
    const required = [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.EmbedLinks,
    ];
    if (!permissions?.has(required)) {
      throw new AppError(
        'MISSING_BOT_PERMISSIONS',
        'Bot cannot post notifications in that channel',
      );
    }

    await applyNotifications(app, interaction.guildId, {
      channelId: channel.id,
      roleId: current.notificationRoleId,
      enabled: true,
    });

    await editPanel(
      interaction,
      'success',
      'Notification channel set',
      [
        `Notifications will be posted in <#${channel.id}>.`,
        current.notificationRoleId
          ? `Role mention: <@&${current.notificationRoleId}>`
          : 'No role mention configured.',
      ].join('\n'),
    );
  },
);

export const { command, metadata, chatInput } = module;
export default module;
