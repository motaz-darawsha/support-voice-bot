import type { GuildMember } from 'discord.js';
import type { GamesManager } from '../core/guild/games-manager.js';
import type { AppLogger } from '../utils/logger.js';

/**
 * Structural view of the parts of `VoiceState` the router reads.
 *
 * Typing the router against this shape (instead of the concrete discord.js
 * class) keeps the module testable without constructing a live gateway object
 * and avoids the dual `import`/`require` declaration split of the discord.js
 * typings.
 */
export interface VoiceStateLike {
  readonly id: string;
  readonly channelId: string | null;
  readonly guild: { readonly id: string };
  readonly member: GuildMember | null;
}

export interface VoiceStateDeps {
  readonly client: { readonly user: { readonly id: string } | null };
  readonly logger: AppLogger;
  readonly getManager: (guildId: string) => GamesManager | undefined;
  readonly ensureManager: (guildId: string) => Promise<GamesManager | null>;
}

/**
 * Route a VOICE_STATE_UPDATE to the guild engine.
 *
 * Semantics handled here:
 *  - bot account events (the bot itself) → connection policy
 *  - other bots → completely ignored (no notification, cooldown or request)
 *  - transitions are computed from oldState/newState only, so unrelated state
 *    changes (mute/deafen/stream) never look like entries
 */
export async function handleVoiceStateUpdate(
  deps: VoiceStateDeps,
  oldState: VoiceStateLike,
  newState: VoiceStateLike,
): Promise<void> {
  const guildId = newState.guild.id;
  const botId = deps.client.user?.id;
  if (!botId) return;
  const member = newState.member ?? oldState.member;
  if (!member) return;

  // Bots other than this application are completely ignored.
  if (newState.id !== botId && member.user.bot) return;

  const manager = deps.getManager(guildId) ?? (await deps.ensureManager(guildId));
  if (!manager) return;
  const target = manager.config.voiceChannelId;
  if (!target) return;

  try {
    if (newState.id === botId) {
      if (newState.channelId === oldState.channelId) return;
      const disconnected = newState.channelId === null;
      await manager.handleBotVoiceState(newState.channelId, disconnected);
      return;
    }

    // Unrelated channel changes (elsewhere in the guild) are ignored early.
    if (oldState.channelId !== target && newState.channelId !== target) return;
    if (oldState.channelId === newState.channelId) return;

    await manager.handleMemberVoiceState(member, oldState.channelId, newState.channelId);
  } catch (error) {
    deps.logger.error(
      {
        guildId,
        userId: newState.id,
        operation: 'voice-state-update',
        errorCategory: 'internal',
      },
      'Voice state processing failed',
      error,
    );
  }
}
