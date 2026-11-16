import type { ChatInputCommand, CommandData } from 'commandkit';
import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { AppError } from '../../../utils/errors.js';
import type { AppLogger } from '../../../utils/logger.js';
import { getServices, hasServices } from '../../services-registry.js';
import { bootLogger } from '../../../utils/logger.js';
import { respondSafely } from '../../../utils/command-ui.js';
import type { SlashHandler } from './types.js';

/**
 * Adapters between CommandKit's command contract and our typed handlers.
 *
 * CommandKit calls `chatInput(ctx)` and gives no TypeScript guarantee that the
 * interaction is a guild slash command, because a module may also serve context
 * menus or message commands. Every module in this project is slash-only and
 * guild-only, so the narrowing happens here exactly once and is documented.
 */

/** Logger available inside handlers (services first, boot logger as fallback). */
export const commandLogger = (): AppLogger => (hasServices() ? getServices().logger : bootLogger);

/**
 * CommandKit ships the CommonJS declaration copy of discord.js, so its
 * `Interaction` type is a nominal twin of the ESM type over the same runtime
 * object. The bridge is `as unknown as`, so the value stays untrusted until the
 * runtime guard below has actually proven it; a bare `as` would let a
 * non-slash interaction through untyped.
 */
const asInteraction = (value: object): ChatInputCommandInteraction =>
  value as unknown as ChatInputCommandInteraction;

const asCachedInteraction = (
  interaction: ChatInputCommandInteraction,
): ChatInputCommandInteraction<'cached'> =>
  interaction as unknown as ChatInputCommandInteraction<'cached'>;

/** Guild-only guard shared by every slash command. */
export const requireGuildInteraction = (
  interaction: ChatInputCommandInteraction,
): ChatInputCommandInteraction<'cached'> => {
  if (!interaction.inCachedGuild()) {
    throw new AppError('GUILD_ONLY', 'Command executed outside of a guild');
  }
  return asCachedInteraction(interaction);
};

const logRejection = (
  logger: AppLogger,
  interaction: ChatInputCommandInteraction,
  error: AppError,
): void => {
  const context = {
    guildId: interaction.guildId,
    userId: interaction.user.id,
    command: interaction.commandName,
    operation: 'command',
  };
  if (error.code === 'INTERNAL_ERROR') {
    logger.error({ ...context, errorCategory: 'internal' }, 'Command failed', error);
    return;
  }
  logger.warn({ ...context, errorCode: error.code, errorCategory: 'expected' }, 'Command rejected');
  logger.debug(context, 'Command rejection detail', error);
};

/**
 * Build the `chatInput` export of a command module from a typed handler.
 *
 * Cross-cutting behaviour lives here and nowhere else:
 *  - guild-only execution
 *  - one error pipeline (`AppError` → safe English message, internal → generic)
 *  - structured logging with guild/user/command context
 *
 * Permission enforcement is intentionally *not* done here: CommandKit's native
 * permission middleware runs before this handler, and configuration commands
 * re-validate server-side inside their own guard.
 */
export const createChatInput = (handler: SlashHandler): ChatInputCommand => {
  const chatInput: ChatInputCommand = async (ctx) => {
    const { interaction } = ctx;
    // Untrusted until proven: `isChatInputCommand` is Discord's own narrowing
    // predicate and runs on the untouched value.
    if (!interaction.isChatInputCommand()) {
      return;
    }

    const logger = commandLogger();
    try {
      const cached = requireGuildInteraction(asInteraction(interaction));
      await handler({ interaction: cached });
    } catch (error) {
      const appError = AppError.fromUnknown(error);
      logRejection(logger, asInteraction(interaction), appError);
      await respondSafely(
        asInteraction(interaction),
        'error',
        'Command failed',
        appError.userMessage,
      );
    }
  };
  return chatInput;
};

/**
 * Defer an interaction ephemerally unless it was already acknowledged, so slow
 * work (downloads, FFprobe, database writes) never trips the 3 second window.
 */
export const deferEphemeral = async (
  interaction: ChatInputCommandInteraction<'cached'>,
): Promise<void> => {
  if (interaction.deferred || interaction.replied) return;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
};

export type { ChatInputCommand, CommandData };
