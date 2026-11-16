import { type MessageFlagsResolvable, MessageFlagsBitField } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { editPanel, respondSafely } from '../../src/utils/command-ui.js';

type CallKind = 'reply' | 'followUp' | 'editReply';

interface CapturedCall {
  readonly kind: CallKind;
  readonly payload: { readonly flags?: unknown };
}

/**
 * Minimal chat-input interaction stand-in exposing only the surface that
 * `command-ui` is allowed to touch: the `deferred`/`replied` bookkeeping and the
 * three response methods.
 */
class FakeInteraction {
  public readonly calls: CapturedCall[] = [];

  public constructor(
    public deferred: boolean,
    public replied: boolean,
  ) {}

  public reply(payload: CapturedCall['payload']): Promise<void> {
    this.calls.push({ kind: 'reply', payload });
    this.replied = true;
    return Promise.resolve();
  }

  public followUp(payload: CapturedCall['payload']): Promise<void> {
    this.calls.push({ kind: 'followUp', payload });
    return Promise.resolve();
  }

  public editReply(payload: CapturedCall['payload']): Promise<void> {
    this.calls.push({ kind: 'editReply', payload });
    this.replied = true;
    return Promise.resolve();
  }
}

/** The union member type the two production call sites pass. */
type InteractionArgument = Parameters<typeof editPanel>[0];

const asInteraction = (fake: FakeInteraction): InteractionArgument =>
  fake as unknown as InteractionArgument;

const flagsOf = (call: CapturedCall): string[] =>
  new MessageFlagsBitField(call.payload.flags as MessageFlagsResolvable).toArray().sort();

describe('command-ui Components V2 flags', () => {
  it('sets only IsComponentsV2 on the edit path (Discord rejects Ephemeral there)', async () => {
    const interaction = new FakeInteraction(true, false);

    await editPanel(asInteraction(interaction), 'success', 'Title', 'Body');

    expect(interaction.calls).toHaveLength(1);
    const [call] = interaction.calls;
    expect(call?.kind).toBe('editReply');
    expect(call && flagsOf(call)).toEqual(['IsComponentsV2']);
  });

  it('sets Ephemeral and IsComponentsV2 on the reply path', async () => {
    const interaction = new FakeInteraction(false, false);

    await respondSafely(asInteraction(interaction), 'error', 'Title', 'Body');

    expect(interaction.calls).toHaveLength(1);
    const [call] = interaction.calls;
    expect(call?.kind).toBe('reply');
    expect(call && flagsOf(call)).toEqual(['Ephemeral', 'IsComponentsV2']);
  });

  it('follows up when the interaction was already answered', async () => {
    const interaction = new FakeInteraction(false, true);

    await respondSafely(asInteraction(interaction), 'info', 'Title', 'Body');

    expect(interaction.calls.map((call) => call.kind)).toEqual(['followUp']);
  });
});
