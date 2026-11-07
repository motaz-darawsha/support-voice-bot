import { defineConfigSubcommand } from '../../_kit/command-kit.js';
import { resolveRole } from '../../_kit/options.js';
import { editPanel } from '../../../../utils/command-ui.js';
import { applyNotifications, requireConfiguredGuild } from '../../../guild-settings.js';
import { getServices } from '../../../services-registry.js';

/**
 * `/notify role <role>` — role mentioned in support-request notifications.
 *
 * Any role of this server is accepted: the bot has Administrator, so it can
 * mention every role regardless of that role's "Allow anyone to @mention"
 * setting. `resolveRole` only verifies that the role belongs to this guild.
 */
const module = defineConfigSubcommand(
  'role',
  'Set the role mentioned in support-request notifications',
  (builder) =>
    builder.addRoleOption((option) =>
      option.setName('role').setDescription('Role to mention in notifications').setRequired(true),
    ),
  async (interaction) => {
    const app = getServices();
    const current = requireConfiguredGuild(app, interaction.guildId);
    const option = interaction.options.getRole('role', true);
    const role = await resolveRole(interaction, option.id);

    await applyNotifications(app, interaction.guildId, {
      channelId: current.notificationChannelId,
      roleId: role.id,
      enabled: current.notificationsEnabled,
    });

    await editPanel(
      interaction,
      'success',
      'Notification role set',
      [
        `Notifications will mention **@${role.name}**.`,
        current.notificationChannelId
          ? `They are posted in <#${current.notificationChannelId}>.`
          : 'No notification channel is set yet: use `/notify channel` next.',
      ].join('\n'),
    );
  },
);

export const { command, metadata, chatInput } = module;
export default module;
