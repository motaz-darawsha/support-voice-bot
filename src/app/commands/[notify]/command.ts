import { PermissionsBitField, SlashCommandBuilder } from 'discord.js';
import { configMetadata } from '../_kit/command-kit.js';

/**
 * `/notify` — root of a hierarchical command.
 *
 * Each `*.subcommand.ts` here (and in the folders below it) is one subcommand
 * and declares its own description and options: CommandKit registers the leaf's
 * `command` as the subcommand payload and ignores options declared here, so a
 * parameter must live in the leaf that reads it or Discord never shows it.
 *
 * The root exports no `chatInput`: a node with children must stay handler-free.
 */
export const command = new SlashCommandBuilder()
  .setName('notify')
  .setDescription('Manage support-request notifications')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
  .toJSON();

export const metadata = configMetadata();
