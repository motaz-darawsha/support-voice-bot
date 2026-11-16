import type { SlashCommandBuilder } from 'discord.js';
import { defineConfigCommand } from './_kit/command-kit.js';
import { resolveVoiceChannel, validateAttachment } from './_kit/options.js';
import { audioSummary } from './_kit/format.js';
import { editPanel } from '../../utils/command-ui.js';
import { AppError } from '../../utils/errors.js';
import { getServices } from '../services-registry.js';

/**
 * `/edit` — change the monitored channel and/or replace the audio.
 *
 * At least one option must be supplied; supplying both updates them atomically
 * through a single setup call so a half-applied change is impossible.
 */
const module = defineConfigCommand({
  name: 'edit',
  description: 'Change the support voice channel and/or replace the support audio',
  configure: (builder: SlashCommandBuilder) =>
    builder
      .addChannelOption((option) =>
        option
          .setName('voice_channel')
          .setDescription('New voice channel to monitor (optional when audio is provided)')
          .setRequired(false),
      )
      .addAttachmentOption((option) =>
        option
          .setName('audio')
          .setDescription('Replacement audio file (optional when a channel is provided)')
          .setRequired(false),
      ),
  run: async (interaction) => {
    const services = getServices();

    const existing = services.repository.get(interaction.guildId);
    if (!existing?.audioId || !existing.voiceChannelId) {
      throw new AppError('MISSING_CONFIG', 'Run /setup before editing the configuration');
    }

    const channelOption = interaction.options.getChannel('voice_channel');
    const attachmentOption = interaction.options.getAttachment('audio');
    if (!channelOption && !attachmentOption) {
      throw new AppError('INVALID_INPUT', 'Provide a voice channel, an audio file, or both');
    }

    const channel = channelOption ? await resolveVoiceChannel(interaction, channelOption) : null;

    if (!attachmentOption) {
      if (!channel) throw new AppError('INVALID_INPUT', 'A voice channel is required');
      const snapshot = await services.setup.editChannel(interaction.guild, channel);
      await editPanel(
        interaction,
        'success',
        'Voice channel updated',
        [
          `Voice channel: <#${snapshot.voiceChannelId}>`,
          `Audio file: ${existing.audioFileName ?? 'configured'}`,
          '',
          'Future entries are handled in the new channel. The pending audio queue for this server was reset.',
        ].join('\n'),
      );
      return;
    }

    const attachment = validateAttachment(attachmentOption, services.config.audio.maxFileBytes);
    const result = channel
      ? await services.setup.editBoth(interaction.guild, channel, attachment)
      : await services.setup.editAudio(interaction.guild, attachment);

    await editPanel(
      interaction,
      'success',
      'Configuration updated',
      [
        `Voice channel: <#${channel?.id ?? existing.voiceChannelId}>`,
        '',
        audioSummary(result),
      ].join('\n'),
    );
  },
});

export const { command, metadata, chatInput } = module;
export default module;
