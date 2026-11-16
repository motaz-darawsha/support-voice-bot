import { defineConfigSubcommand } from '../../_kit/command-kit.js';
import { editPanel } from '../../../../utils/command-ui.js';
import { requireConfiguredGuild } from '../../../guild-settings.js';
import { getServices } from '../../../services-registry.js';

/** `/notify status` — read-only view of the notification settings for this guild. */
const module = defineConfigSubcommand(
  'status',
  'Show the current notification settings',
  () => undefined,
  async (interaction) => {
    const current = requireConfiguredGuild(getServices(), interaction.guildId);
    await editPanel(
      interaction,
      'info',
      'Notification settings',
      [
        `Status: ${current.notificationsEnabled ? '**enabled**' : '**disabled**'}`,
        `Channel: ${current.notificationChannelId ? `<#${current.notificationChannelId}>` : 'not set'}`,
        `Role: ${current.notificationRoleId ? `<@&${current.notificationRoleId}>` : 'not set'}`,
      ].join('\n'),
    );
  },
);

export const { command, metadata, chatInput } = module;
export default module;
