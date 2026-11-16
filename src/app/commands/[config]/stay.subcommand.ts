import { defineConfigSubcommand } from '../_kit/command-kit.js';
import { editPanel } from '../../../utils/command-ui.js';
import { applyStillInVoice, requireConfiguredGuild } from '../../guild-settings.js';
import { getServices } from '../../services-registry.js';

/**
 * `/config stay` — keep or release the voice connection while the channel is
 * empty.
 *
 * When enabled the bot stays connected after the last member leaves, so the next
 * member finds it already there. When disabled it disconnects as soon as nobody
 * is left, and never joins for a member who is still inside the cooldown.
 *
 * The option is optional and defaults to `true`: `/config stay` on its own is the
 * enable action, which is what a user typing the command expects. Requiring the
 * option made a bare `/config stay` fail with Discord's "required option" error,
 * which looks exactly like the command being broken.
 */
const module = defineConfigSubcommand(
  'stay',
  'Keep the bot in the voice channel while it is empty',
  (builder) =>
    builder.addBooleanOption((option) =>
      option
        .setName('enabled')
        .setDescription('Stay connected while the channel is empty (default: true)')
        .setRequired(false),
    ),
  async (interaction) => {
    const app = getServices();
    requireConfiguredGuild(app, interaction.guildId);
    const enabled = interaction.options.getBoolean('enabled') ?? true;

    await applyStillInVoice(app, interaction.guildId, enabled);

    await editPanel(
      interaction,
      'success',
      'Stay in voice updated',
      enabled
        ? [
            'The bot will **stay connected** to the voice channel when it becomes empty.',
            'Use `/config stay enabled:false` to disconnect again when nobody is waiting.',
          ].join('\n')
        : [
            'The bot will **disconnect** when no eligible member remains in the channel.',
            'Use `/config stay enabled:true` to keep it connected.',
          ].join('\n'),
    );
  },
);

export const { command, metadata, chatInput } = module;
export default module;
