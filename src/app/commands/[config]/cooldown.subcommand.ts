import { z } from 'zod';
import { defineConfigSubcommand } from '../_kit/command-kit.js';
import { editPanel } from '../../../utils/command-ui.js';
import { applyCooldown, requireConfiguredGuild } from '../../guild-settings.js';
import { getServices } from '../../services-registry.js';

/**
 * `/config cooldown <scope> <seconds>` — the guild audio cooldown.
 *
 * `server` (recommended): one window per guild. It opens the moment the audio
 * starts playing and blocks everyone else until it ends. Members are notified
 * when they join but the bot does not join voice for them. Leaving and
 * re-entering never moves the window.
 *
 * `member`: every requested member hears the audio once per window.
 *
 * `0` disables the cooldown for this server immediately.
 */
const scopeSchema = z.enum(['server', 'member']);
const secondsSchema = z.number().int().min(0).max(86_400);

const module = defineConfigSubcommand(
  'cooldown',
  'Audio cooldown: after playback nobody hears the audio again for this time',
  (builder) =>
    builder
      .addStringOption((option) =>
        option
          .setName('scope')
          .setDescription('server = one window for the whole server; member = once per member')
          .setRequired(true)
          .addChoices({ name: 'server', value: 'server' }, { name: 'member', value: 'member' }),
      )
      .addIntegerOption((option) =>
        option
          .setName('seconds')
          .setDescription('Length of one window, anchored to playback (0 disables it)')
          .setRequired(true)
          .setMinValue(0)
          .setMaxValue(86_400),
      ),
  async (interaction) => {
    const app = getServices();
    requireConfiguredGuild(app, interaction.guildId);

    // Discord validated these, but the values cross into a stored policy and a
    // timer, so they are re-validated rather than trusted.
    const parsed = z
      .object({
        scope: scopeSchema,
        seconds: secondsSchema,
      })
      .parse({
        scope: interaction.options.getString('scope', true),
        seconds: interaction.options.getInteger('seconds', true),
      });

    const saved = await applyCooldown(app, interaction.guildId, parsed.scope, parsed.seconds);

    if (parsed.seconds === 0) {
      await editPanel(
        interaction,
        'success',
        'Cooldown disabled',
        [
          'There is **no cooldown** any more: every request plays the audio immediately.',
          'Use `/config cooldown scope:server seconds:60` to turn it back on.',
        ].join('\n'),
      );
      return;
    }

    await editPanel(
      interaction,
      'success',
      'Cooldown updated',
      [
        `Scope: **${saved.cooldownScope ?? 'server'}** • Window: **${saved.cooldownSeconds}s**`,
        '',
        saved.cooldownScope === 'member'
          ? 'Every member hears the audio once per window.'
          : [
              'After the audio starts, nobody else hears it for the whole window.',
              'The window starts at playback and never restarts when someone leaves or re-enters.',
            ].join('\n'),
        '',
        'Use `/config reset` to clear the current window immediately.',
      ].join('\n'),
    );
  },
);

export const { command, metadata, chatInput } = module;
export default module;
