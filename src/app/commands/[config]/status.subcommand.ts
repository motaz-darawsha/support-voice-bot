import { defineConfigSubcommand } from '../_kit/command-kit.js';
import { formatBytes, formatDuration } from '../_kit/format.js';
import { editPanel } from '../../../utils/command-ui.js';
import { getServices } from '../../services-registry.js';

/**
 * `/config status` — read-only view of the guild configuration.
 *
 * Read-only does not mean unprotected: it exposes channel ids, queue ids and
 * runtime state, so ManageGuild is enforced exactly like every mutating command.
 */
const module = defineConfigSubcommand(
  'status',
  'Show the current configuration',
  () => undefined,
  async (interaction) => {
    const app = getServices();
    const config = app.repository.get(interaction.guildId);
    if (!config) {
      await editPanel(
        interaction,
        'info',
        'Configuration status',
        'This server is not configured yet. Run `/setup` to choose a voice channel and upload the audio.',
      );
      return;
    }

    const manager = app.guilds.get(interaction.guildId);
    const queue = manager?.snapshot() ?? null;
    const voice = manager?.getVoiceStatus() ?? { kind: 'disconnected' as const };
    const cooldownRemaining = app.cooldowns.remainingMs(interaction.guildId);

    const cooldownLine =
      config.cooldownScope === null
        ? '- Cooldown: **not configured** — run `/config cooldown` (audio will not play until set)'
        : config.cooldownSeconds === 0
          ? '- Cooldown: **disabled** (every request plays immediately)'
          : `- Cooldown: **${config.cooldownScope}** • ${config.cooldownSeconds}s • ${
              cooldownRemaining > 0
                ? `active, ${Math.ceil(cooldownRemaining / 1_000)}s left`
                : 'ready'
            }`;

    const lines = [
      '**Voice & audio**',
      `- Voice channel: ${config.voiceChannelId ? `<#${config.voiceChannelId}>` : 'not set'}`,
      `- Audio file: ${config.audioFileName ?? 'not set'}`,
      config.audioDurationSeconds !== null
        ? `- Duration: ${formatDuration(config.audioDurationSeconds)} • ${formatBytes(config.audioSizeBytes ?? 0)}`
        : '- Duration: unknown',
      config.audioCodec
        ? `- Source: \`${config.audioCodec}\` • ${config.audioSampleRate ?? 0} Hz`
        : null,
      config.audioUpdatedAt
        ? `- Audio updated: <t:${Math.floor(config.audioUpdatedAt / 1000)}:R>`
        : null,
      `- Still in voice: ${config.stillInVoice ? 'enabled' : 'disabled'}`,
      '',
      '**Cooldown**',
      cooldownLine,
      '',
      '**Notifications**',
      `- Status: ${config.notificationsEnabled ? 'enabled' : 'disabled'}`,
      `- Channel: ${config.notificationChannelId ? `<#${config.notificationChannelId}>` : 'not set'}`,
      `- Role: ${config.notificationRoleId ? `<@&${config.notificationRoleId}>` : 'not set'}`,
      '',
      '**Runtime**',
      `- Voice connection: \`${voice.kind}\``,
      queue
        ? `- Playback: \`${queue.current ? 'playing' : 'idle'}\` • queued members: ${queue.queuedCount} / ${queue.capacity}`
        : '- Playback: no active engine for this server',
    ].filter((line): line is string => line !== null);

    await editPanel(interaction, 'info', 'Configuration status', lines.join('\n'));
  },
);

export const { command, metadata, chatInput } = module;
export default module;
