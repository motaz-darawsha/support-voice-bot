import type { ChatInputCommandInteraction, SlashCommandBuilder } from 'discord.js';

/**
 * A slash command handler written against our own typed shape.
 *
 * CommandKit adapters (see `./handler.ts`) narrow the framework context to this
 * interface once, so every command body works with a single concrete
 * `ChatInputCommandInteraction<'cached'>` type instead of repeating casts.
 */
export interface SlashHandlerContext {
  readonly interaction: ChatInputCommandInteraction<'cached'>;
}

export type SlashHandler = (context: SlashHandlerContext) => Promise<void>;

/**
 * Shared definition of a configuration command.
 *
 * Every configuration command is declared through `defineConfigCommand` so the
 * permission model, rate limiting and deferral cannot drift between
 * subcommands.
 */
export interface ConfigCommandSpec {
  /** Discord command name, also used in logs. */
  readonly name: string;
  readonly description: string;
  /** Adds options; permission metadata is applied afterwards. */
  readonly configure?: (builder: SlashCommandBuilder) => void;
  readonly run: (interaction: ChatInputCommandInteraction<'cached'>) => Promise<void>;
}
