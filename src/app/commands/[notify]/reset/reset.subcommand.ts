import { defineConfigSubcommand } from '../../_kit/command-kit.js';
import { editPanel } from '../../../../utils/command-ui.js';
import { applyNotifications, requireConfiguredGuild } from '../../../guild-settings.js';
import { getServices } from '../../../services-registry.js';

/**
 * `/notify reset` — clear the channel, the role and disable notifications.
 *
 * Requires an existing configuration so a typo here cannot silently wipe the
 * guild's stored setup; the audio configuration is left untouched.
 */
const module = defineConfigSubcommand(
  'reset',
  'Remove the notification channel and role, and stop notifications',
  () => undefined,
  async (interaction) => {
    const app = getServices();
    requireConfiguredGuild(app, interaction.guildId);

    await applyNotifications(app, interaction.guildId, {
      channelId: null,
      roleId: null,
      enabled: false,
    });

    await editPanel(
      interaction,
      'success',
      'Notifications reset',
      'Notifications, channel and role were cleared for this server.',
    );
  },
);

export const { command, metadata, chatInput } = module;
export default module;
