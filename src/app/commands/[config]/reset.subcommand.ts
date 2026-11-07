import { defineConfigSubcommand } from '../_kit/command-kit.js';
import { editPanel } from '../../../utils/command-ui.js';
import { requireConfiguredGuild } from '../../guild-settings.js';
import { getServices } from '../../services-registry.js';

/**
 * `/config reset` — clear the running cooldown window.
 *
 * The configured policy (`/config cooldown`) is untouched; only the current
 * window is dropped, so the next member who joins hears the audio immediately.
 * This is the "this server deserves an exception right now" control.
 */
const module = defineConfigSubcommand(
  'reset',
  'Clear the cooldown right now and let everyone hear it',
  () => undefined,
  async (interaction) => {
    const app = getServices();
    requireConfiguredGuild(app, interaction.guildId);

    const remaining = app.cooldowns.remainingMs(interaction.guildId);
    app.cooldowns.start(interaction.guildId, 0);

    await editPanel(
      interaction,
      'success',
      'Cooldown cleared',
      remaining > 0
        ? [
            `Removed the active window (${Math.ceil(remaining / 1_000)}s were left).`,
            'The next member who joins the channel hears the audio immediately.',
          ].join('\n')
        : 'There was no active cooldown. Nothing changed.',
    );
  },
);

export const { command, metadata, chatInput } = module;
export default module;
