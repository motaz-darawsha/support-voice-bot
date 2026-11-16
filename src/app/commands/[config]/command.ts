import { PermissionsBitField, SlashCommandBuilder } from 'discord.js';
import { configMetadata } from '../_kit/command-kit.js';

/**
 * `/config` — root of a hierarchical command.
 *
 * Each `*.subcommand.ts` sibling is one subcommand and owns its own description
 * and options; this file only declares the root, because CommandKit builds the
 * subcommand payload from the leaf's `command`, not from here.
 *
 * The root exports no `chatInput`: a node with children must stay handler-free.
 */
export const command = new SlashCommandBuilder()
  .setName('config')
  .setDescription('Inspect and tune the bot configuration for this server')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
  .toJSON();

export const metadata = configMetadata();
