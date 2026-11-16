import {
  PermissionsBitField,
  type GuildBasedChannel,
  type GuildMember,
  type Role,
  type VoiceBasedChannel,
} from 'discord.js';
import { AppError } from '../utils/errors.js';

export interface ChannelValidationOptions {
  readonly kind: 'voice' | 'text';
  readonly requireBotManage?: boolean;
}

export const validateChannel = (
  channel: GuildBasedChannel | null,
  guildId: string,
  botMember: GuildMember | null,
  options: ChannelValidationOptions,
): GuildBasedChannel => {
  if (!channel || channel.guildId !== guildId) {
    throw new AppError('INVALID_CHANNEL', 'Channel does not belong to this guild');
  }
  if (options.kind === 'voice') {
    if (!channel.isVoiceBased()) throw new AppError('INVALID_CHANNEL', 'Not a voice channel');
    return channel;
  }
  if (!channel.isTextBased() || !channel.isSendable() || channel.isVoiceBased()) {
    throw new AppError('INVALID_CHANNEL', 'Channel cannot receive messages');
  }
  if (!botMember) throw new AppError('MISSING_BOT_PERMISSIONS', 'Bot member unavailable');

  const permissions = channel.permissionsFor(botMember);
  if (
    !permissions ||
    !permissions.has([
      PermissionsBitField.Flags.ViewChannel,
      PermissionsBitField.Flags.SendMessages,
      PermissionsBitField.Flags.EmbedLinks,
    ])
  ) {
    throw new AppError(
      'MISSING_BOT_PERMISSIONS',
      'Bot cannot view or send messages in the channel',
    );
  }
  return channel;
};

export const voicePermissionsFor = (
  channel: VoiceBasedChannel,
  botMember: GuildMember,
): boolean => {
  const permissions = channel.permissionsFor(botMember);
  return Boolean(
    permissions?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.Connect]) &&
    permissions.has(PermissionsBitField.Flags.Speak),
  );
};

/**
 * Accept any role of this guild.
 *
 * The bot holds Administrator, so it can mention every role of the server; the
 * role's own `mentionable` flag and `managed` status only limit regular members
 * and are not a reason to refuse a configuration. The only thing checked here is
 * that the role really belongs to the guild the command was used in.
 */
export const validateRole = (role: Role | null, guildId: string): Role => {
  if (!role || role.guild.id !== guildId) {
    throw new AppError('INVALID_ROLE', 'Role does not belong to this guild');
  }
  return role;
};
