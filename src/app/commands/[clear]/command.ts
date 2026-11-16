import { PermissionsBitField, SlashCommandBuilder } from 'discord.js';
import { configMetadata } from '../_kit/command-kit.js';

/**
 * `/clear` — destructive maintenance commands.
 *
 * Each `*.subcommand.ts` sibling owns its own behavior; this root only declares
 * the command group, because CommandKit builds subcommand payloads from leaves.
 */
export const command = new SlashCommandBuilder()
  .setName('clear')
  .setDescription('Permanently clear stored data for this server')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
  .toJSON();

export const metadata = configMetadata();
