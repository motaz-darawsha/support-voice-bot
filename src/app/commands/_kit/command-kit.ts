import type { CommandData, CommandMetadata } from 'commandkit';
import {
  PermissionsBitField,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { CONFIG_PERMISSION } from '../../../constants/index.js';
import { AppError } from '../../../utils/errors.js';
import { assertConfigRateLimit } from './rate-limit.js';
import {
  commandLogger,
  createChatInput,
  deferEphemeral,
  type ChatInputCommand,
} from './handler.js';
import type { ConfigCommandSpec } from './types.js';

/** A top-level command module: `command` + `metadata` + `chatInput`. */
export interface CommandModule {
  readonly command: CommandData;
  readonly metadata: CommandMetadata;
  readonly chatInput: ChatInputCommand;
}

/**
 * A hierarchical leaf (subcommand) module.
 *
 * `command` is required by CommandKit's loader: `AppCommandHandler` imports
 * every node that has a `definitionPath` and throws
 * `no command definition found` when the module does not export `command`
 * (`node_modules/commandkit/dist/commandkit-*.js` → `processCommandFile`). For a
 * leaf the loader forces the name to the filesystem token and the Discord
 * payload is assembled from the parent `command.ts`.
 */
export interface SubcommandModule {
  readonly command: CommandData;
  readonly metadata: CommandMetadata;
  readonly chatInput: ChatInputCommand;
}

/**
 * Permission metadata, declared in the command file that owns the rule.
 *
 * CommandKit's built-in permission middleware replies ephemerally and stops the
 * chain when it is not satisfied. It is a UX fast-path only — handlers that touch
 * state still re-check from the live interaction (see `requirePermission` below).
 */
export const configMetadata = (): CommandMetadata => ({
  userPermissions: [CONFIG_PERMISSION],
  botPermissions: [CONFIG_PERMISSION],
});

/** Metadata for commands open to every member. */
export const publicMetadata = (): CommandMetadata => ({
  userPermissions: [],
  botPermissions: [],
});

/**
 * Discord command path for logging, e.g. `notify role` or `ping`.
 * Subcommand leaves are identified by their real path, never a placeholder.
 */
const commandPath = (interaction: ChatInputCommandInteraction<'cached'>): string => {
  const options = interaction.options;
  const parts = [interaction.commandName];
  const group = options.getSubcommandGroup(false);
  const subcommand = options.getSubcommand(false);
  if (group) parts.push(group);
  if (subcommand) parts.push(subcommand);
  return parts.join(' ');
};

/**
 * Handler body shared by every configuration command and subcommand.
 *
 * The permission is re-read from the live interaction here, immediately before
 * any side effect, so it holds even if an administrator disables CommandKit's
 * permission middleware. Order matters:
 *  1. server-side permission re-check
 *  2. rate limit before any expensive work
 *  3. acknowledge the interaction so slow work never trips the 3 s window
 */
const guardedRun = (run: ConfigCommandSpec['run']): ChatInputCommand =>
  createChatInput(async ({ interaction }) => {
    if (!interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) {
      throw new AppError('PERMISSION_DENIED', `Missing ${CONFIG_PERMISSION} permission`, {
        guildId: interaction.guildId,
        userId: interaction.user.id,
      });
    }
    assertConfigRateLimit(interaction.guildId, interaction.user.id);
    await deferEphemeral(interaction);

    commandLogger().debug(
      {
        guildId: interaction.guildId,
        userId: interaction.user.id,
        command: commandPath(interaction),
        operation: 'command',
      },
      'Configuration command accepted',
    );

    await run(interaction);
  });

/**
 * Build a complete CommandKit module for a top-level command.
 *
 * `default_member_permissions` hides the command for members who cannot use it,
 * but it is a UI hint only: guild administrators can override command
 * permissions in Server Settings. The boundary is the native permission
 * middleware (`configMetadata`) plus the re-check in `guardedRun`.
 */
export const defineConfigCommand = (spec: ConfigCommandSpec): CommandModule => {
  const builder = new SlashCommandBuilder()
    .setName(spec.name)
    .setDescription(spec.description)
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild);
  spec.configure?.(builder);

  return {
    command: builder.toJSON(),
    metadata: configMetadata(),
    chatInput: guardedRun(spec.run),
  };
};

/**
 * Build a CommandKit module for a configuration subcommand leaf.
 *
 * The leaf's `command` is the subcommand payload Discord registers: CommandKit
 * builds it as `{ ...loadedLeaf.data.command, type: Subcommand }` and does **not**
 * read the parent's options (`buildHierarchicalOption` in the installed
 * package). So the leaf must carry its own description and options; anything
 * left out here silently disappears from Discord as "No command description
 * set." with no parameters.
 *
 * `name` must equal the leaf file's token (the loader overrides and warns
 * otherwise, and that is what Discord dispatches on).
 */
export const defineConfigSubcommand = (
  name: string,
  description: string,
  configure: (builder: SlashCommandBuilder) => void,
  run: ConfigCommandSpec['run'],
): SubcommandModule => {
  const builder = new SlashCommandBuilder().setName(name).setDescription(description);
  configure(builder);
  return {
    command: builder.toJSON(),
    metadata: configMetadata(),
    chatInput: guardedRun(run),
  };
};
