import type { SlashCommandBuilder } from 'discord.js';
import { defineConfigCommand } from './_kit/command-kit.js';
import { resolveVoiceChannel, validateAttachment } from './_kit/options.js';
import { audioSummary } from './_kit/format.js';
import { editPanel } from '../../utils/command-ui.js';
import { getServices } from '../services-registry.js';

/**
 * `/setup` — first-time configuration of a guild.
 *
 * Both options are required: the bot has nothing to play and nowhere to watch
 * until they exist, so a partial setup would only create a broken guild state.
 */
const module = defineConfigCommand({
  name: 'setup',
  description: 'Configure the support voice channel and the audio played to new members',
  configure: (builder: SlashCommandBuilder) =>
    builder
      .addChannelOption((option) =>
        option
          .setName('voice_channel')
          .setDescription('Voice channel monitored for support requests')
          .setRequired(true),
      )
      .addAttachmentOption((option) =>
        option
          .setName('audio')
          .setDescription('Audio file (Ogg/Opus, MP3, WAV, FLAC, M4A - validated with FFprobe)')
          .setRequired(true),
      ),
  run: async (interaction) => {
    const services = getServices();

    const attachment = validateAttachment(
      interaction.options.getAttachment('audio'),
      services.config.audio.maxFileBytes,
    );
    const channel = await resolveVoiceChannel(
      interaction,
      interaction.options.getChannel('voice_channel'),
    );

    const result = await services.setup.setup(interaction.guild, channel, attachment);

    await editPanel(
      interaction,
      'success',
      'Setup complete',
      [`Voice channel: <#${channel.id}>`, '', audioSummary(result)].join('\n'),
    );
  },
});

export const { command, metadata, chatInput } = module;
export default module;
