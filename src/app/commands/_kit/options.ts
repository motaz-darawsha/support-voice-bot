import type { ChatInputCommandInteraction, GuildBasedChannel, VoiceBasedChannel } from 'discord.js';
import { z } from 'zod';
import type { ValidatedAttachment } from '../../../services/guild-setup.js';
import { validateChannel, validateRole } from '../../../services/permissions.js';
import { AppError } from '../../../utils/errors.js';

/**
 * Validate an attachment *descriptor* before any network or disk work.
 *
 * This only rejects obviously invalid metadata (scheme, size, absurd name
 * length). The real content is validated later by FFprobe; never trust the
 * MIME type or the extension Discord reports.
 */
export const validateAttachment = (
  attachment: { url: string; size: number; name: string } | null,
  maxBytes: number,
): ValidatedAttachment => {
  if (!attachment) throw new AppError('INVALID_INPUT', 'A required attachment is missing');
  if (attachment.size > maxBytes) {
    throw new AppError('FILE_TOO_LARGE', 'Attachment exceeds the configured limit');
  }
  const parsed = z
    .object({
      url: z.string().url().startsWith('https://'),
      size: z.number().int().positive().max(maxBytes),
      name: z.string().min(1).max(256),
    })
    .safeParse(attachment);
  if (!parsed.success) throw new AppError('INVALID_INPUT', 'Invalid attachment descriptor');
  return {
    url: parsed.data.url,
    size: parsed.data.size,
    name: parsed.data.name,
  };
};

/**
 * Resolve the `channel` option to a voice channel of the interaction's guild.
 *
 * Only the option id is trusted; the channel is re-fetched and validated
 * against this guild before it can be stored.
 */
export async function resolveVoiceChannel(
  interaction: ChatInputCommandInteraction<'cached'>,
  option: { readonly id: string } | null,
): Promise<VoiceBasedChannel> {
  if (!option) throw new AppError('INVALID_INPUT', 'A voice channel is required');
  const fetched = await interaction.guild.channels.fetch(option.id).catch(() => null);
  const channel = validateChannel(fetched, interaction.guildId, interaction.guild.members.me, {
    kind: 'voice',
  });
  if (!channel.isVoiceBased()) throw new AppError('INVALID_CHANNEL', 'Not a voice channel');
  return channel;
}

/** Resolve the `role` option; any role of this guild is accepted. */
export async function resolveRole(
  interaction: ChatInputCommandInteraction<'cached'>,
  roleId: string | null,
): Promise<{ readonly id: string; readonly name: string }> {
  if (!roleId) throw new AppError('INVALID_INPUT', 'A role is required');
  const role =
    interaction.guild.roles.cache.get(roleId) ??
    (await interaction.guild.roles.fetch(roleId).catch(() => null));
  const validated = validateRole(role, interaction.guildId);
  return { id: validated.id, name: validated.name };
}

/** Resolve and validate a text channel of this guild able to receive notifications. */
export async function resolveTextChannel(
  interaction: ChatInputCommandInteraction<'cached'>,
  option: { readonly id: string } | null,
): Promise<GuildBasedChannel> {
  if (!option) throw new AppError('INVALID_INPUT', 'A text channel is required');
  const fetched = await interaction.guild.channels.fetch(option.id).catch(() => null);
  return validateChannel(fetched, interaction.guildId, interaction.guild.members.me, {
    kind: 'text',
  });
}
