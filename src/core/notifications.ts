import {
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  SectionBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
  type GuildMember,
  type MessageCreateOptions,
  type SendableChannels,
} from 'discord.js';
import { NOTIFICATION_TIMESTAMP_FORMAT } from '../constants/index.js';
import type { AppLogger } from '../utils/logger.js';

export interface NotificationPayload {
  readonly displayName: string;
  readonly username: string;
  readonly avatarUrl: string | null;
  readonly userId: string;
  readonly roleId: string | null;
  readonly voiceChannelName: string;
  /** Unix epoch milliseconds of the entry. */
  readonly enteredAt: number;
  readonly guildName: string;
}

/** Escape user-controlled text so it cannot produce mentions, links or markup. */
export const escapeMarkdown = (value: string): string =>
  value
    .replace(/\\/g, '\\\\')
    .replace(/([*_~`|>])/g, '\\$1')
    .replace(/@(everyone|here)/gi, '@\u200b$1')
    .replace(/<@!?(\d+)>/g, 'user')
    .replace(/<@&(\d+)>/g, 'role')
    .replace(/<#(\d+)>/g, '#channel')
    .replace(/\]\(/g, ']\\(')
    .slice(0, 100);

/** Discord `<t:seconds:style>` markup; `R` renders live elapsed time client-side. */
export const discordTimestamp = (epochMs: number, style: string): string =>
  `<t:${Math.floor(epochMs / 1000)}:${style}>`;

/**
 * Build the Components V2 notification message. Only the explicitly configured
 * role may be mentioned; every user-controlled string is escaped.
 */
export function buildNotificationMessage(payload: NotificationPayload): MessageCreateOptions {
  const { roleId, userId } = payload;
  const allowedRoleIds = roleId ? [roleId] : [];

  const container = new ContainerBuilder().setAccentColor(0x5865f2);

  const lines = [
    `## New support request`,
    `**${escapeMarkdown(payload.displayName)}** (\`@${escapeMarkdown(payload.username)}\`)`,
    `> **User:** <@${userId}>${roleId ? ` • <@&${roleId}>` : ''}`,
    `> **Voice channel:** ${escapeMarkdown(payload.voiceChannelName)}`,
    `> **Entered:** ${discordTimestamp(payload.enteredAt, NOTIFICATION_TIMESTAMP_FORMAT.full)}`,
    `> **Waiting:** ${discordTimestamp(payload.enteredAt, NOTIFICATION_TIMESTAMP_FORMAT.relative)}`,
  ].join('\n');

  const text = new TextDisplayBuilder().setContent(lines);

  if (payload.avatarUrl) {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(text)
        .setThumbnailAccessory(
          new ThumbnailBuilder().setURL(payload.avatarUrl).setDescription('User avatar'),
        ),
    );
  } else {
    container.addTextDisplayComponents(text);
  }

  container
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    )
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `-# ${escapeMarkdown(payload.guildName)} • Support voice request`,
      ),
    );

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [], users: [userId], roles: allowedRoleIds },
  };
}

export interface NotificationTarget {
  readonly channel: SendableChannels | null;
  readonly configured: boolean;
}

/**
 * Notification delivery. Runs completely independently from audio playback:
 * callers await nothing else, failures are logged and never propagate into the
 * audio queue.
 */
export class NotificationService {
  public constructor(private readonly logger: AppLogger) {}

  public async send(
    guildId: string,
    target: NotificationTarget,
    payload: NotificationPayload,
  ): Promise<{ sent: boolean; reason?: string }> {
    if (!target.configured) return { sent: false, reason: 'not-configured' };
    if (!target.channel) return { sent: false, reason: 'channel-missing' };

    try {
      await target.channel.send(buildNotificationMessage(payload));
      this.logger.debug(
        { guildId, userId: payload.userId, operation: 'notification-send' },
        'Notification delivered',
      );
      return { sent: true };
    } catch (error) {
      this.logger.warn(
        {
          guildId,
          userId: payload.userId,
          operation: 'notification-send',
          errorCategory: 'discord-api',
        },
        'Notification delivery failed',
      );
      this.logger.debug({ guildId }, 'Notification error detail', error);
      return { sent: false, reason: 'delivery-failed' };
    }
  }

  /** Build payload data from a guild member without leaking extra PII. */
  public static payloadFromMember(
    member: GuildMember,
    voiceChannelName: string,
    channelRoleId: string | null,
    enteredAt: number,
  ): NotificationPayload {
    return {
      displayName: member.displayName,
      username: member.user.username,
      avatarUrl: member.displayAvatarURL({ size: 128, extension: 'png' }),
      userId: member.id,
      roleId: channelRoleId,
      voiceChannelName,
      enteredAt,
      guildName: member.guild.name,
    };
  }
}
