import {
  ContainerBuilder,
  MessageFlags,
  TextDisplayBuilder,
  type ChatInputCommandInteraction,
  type InteractionReplyOptions,
} from 'discord.js';

export type ReplyKind = 'success' | 'error' | 'info' | 'warning';

const ACCENTS: Record<ReplyKind, number> = {
  success: 0x57f287,
  error: 0xed4245,
  info: 0x5865f2,
  warning: 0xfee75c,
};

/** Components V2 panel used for every visible command response. */
export const panel = (kind: ReplyKind, title: string, body: string): ContainerBuilder =>
  new ContainerBuilder()
    .setAccentColor(ACCENTS[kind])
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### ${title}`))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(body));

/**
 * Components V2 flags for the create path (reply / follow-up).
 *
 * Discord accepts `EPHEMERAL` together with `IS_COMPONENTS_V2` there. Typed as a
 * tuple of exactly those literals so it stays assignable to the option type.
 */
const REPLY_FLAGS: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral] = [
  MessageFlags.IsComponentsV2,
  MessageFlags.Ephemeral,
];

/**
 * Components V2 flags for the edit path.
 *
 * Discord's edit-webhook endpoint accepts only `SUPPRESS_EMBEDS` and
 * `IS_COMPONENTS_V2`; `EPHEMERAL` is rejected there because the visibility of
 * the original deferred response is already fixed. discord.js mirrors this in
 * `MessageEditOptions` and additionally ignores `ephemeral` for edits — only
 * `flags` reaches the request body — so the flag must be passed explicitly.
 * Omitting it would publish a Components V2 message without its flag.
 */
const EDIT_FLAGS: [MessageFlags.IsComponentsV2] = [MessageFlags.IsComponentsV2];

/**
 * Edit an already-deferred interaction with a Components V2 panel.
 *
 * The only supported way to answer after `deferEphemeral()`.
 */
export const editPanel = async (
  interaction: ChatInputCommandInteraction | ChatInputCommandInteraction<'cached'>,
  kind: ReplyKind,
  title: string,
  body: string,
): Promise<void> => {
  await interaction.editReply({
    components: [panel(kind, title, body)],
    flags: EDIT_FLAGS,
  });
};

/** Best-effort error response; the interaction may already have expired. */
export async function respondSafely(
  interaction: ChatInputCommandInteraction | ChatInputCommandInteraction<'cached'>,
  kind: ReplyKind,
  title: string,
  body: string,
): Promise<void> {
  try {
    if (interaction.deferred && !interaction.replied) {
      await editPanel(interaction, kind, title, body);
      return;
    }
    const payload: InteractionReplyOptions = {
      components: [panel(kind, title, body)],
      flags: REPLY_FLAGS,
    };
    if (!interaction.replied) {
      await interaction.reply(payload);
    } else {
      await interaction.followUp(payload);
    }
  } catch {
    // The interaction may have expired; nothing more can be done.
  }
}
