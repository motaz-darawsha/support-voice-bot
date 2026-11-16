import { PermissionsBitField } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/utils/errors.js';
import { configMetadata, publicMetadata } from '../../src/app/commands/_kit/command-kit.js';
import {
  validateChannel,
  validateRole,
  voicePermissionsFor,
} from '../../src/services/permissions.js';
import type { GuildBasedChannel, GuildMember, Role } from 'discord.js';

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
    return undefined;
  } catch (error) {
    return error instanceof AppError ? error.code : undefined;
  }
};

describe('command permission metadata', () => {
  it('requires ManageGuild for configuration commands', () => {
    expect(configMetadata().userPermissions).toEqual(['ManageGuild']);
    expect(configMetadata().botPermissions).toEqual(['ManageGuild']);
  });

  it('requires no permission for public commands', () => {
    expect(publicMetadata().userPermissions).toEqual([]);
  });
});

describe('validateChannel', () => {
  const channel = (overrides: Partial<Record<string, unknown>>) =>
    ({
      guildId: '123456789012345678',
      isVoiceBased: () => false,
      isTextBased: () => true,
      isSendable: () => true,
      permissionsFor: () => new PermissionsBitField(PermissionsBitField.Flags.ViewChannel),
      ...overrides,
    }) as unknown as GuildBasedChannel;

  const bot = {} as GuildMember;

  it('rejects a null channel', () => {
    expect(codeOf(() => validateChannel(null, '123456789012345678', bot, { kind: 'text' }))).toBe(
      'INVALID_CHANNEL',
    );
  });

  it('rejects a channel from another guild', () => {
    expect(
      codeOf(() =>
        validateChannel(channel({ guildId: '999999999999999999' }), '123456789012345678', bot, {
          kind: 'text',
        }),
      ),
    ).toBe('INVALID_CHANNEL');
  });

  it('rejects a voice channel passed where text is required', () => {
    expect(
      codeOf(() =>
        validateChannel(channel({ isVoiceBased: () => true }), '123456789012345678', bot, {
          kind: 'text',
        }),
      ),
    ).toBe('INVALID_CHANNEL');
  });

  it('rejects a text channel the bot cannot post in', () => {
    expect(
      codeOf(() =>
        validateChannel(
          channel({ permissionsFor: () => new PermissionsBitField(0n) }),
          '123456789012345678',
          bot,
          { kind: 'text' },
        ),
      ),
    ).toBe('MISSING_BOT_PERMISSIONS');
  });
});

describe('voicePermissionsFor', () => {
  const voiceChannel = (flags: bigint) =>
    ({
      permissionsFor: () => new PermissionsBitField(flags),
    }) as unknown as Parameters<typeof voicePermissionsFor>[0];

  it('requires View, Connect and Speak', () => {
    const all = voicePermissionsFor(
      voiceChannel(
        PermissionsBitField.Flags.ViewChannel |
          PermissionsBitField.Flags.Connect |
          PermissionsBitField.Flags.Speak,
      ),
      {} as GuildMember,
    );
    expect(all).toBe(true);

    const noSpeak = voicePermissionsFor(
      voiceChannel(PermissionsBitField.Flags.ViewChannel | PermissionsBitField.Flags.Connect),
      {} as GuildMember,
    );
    expect(noSpeak).toBe(false);
  });
});

describe('validateRole', () => {
  const role = (overrides: Partial<Record<string, unknown>>) =>
    ({
      guild: { id: '123456789012345678' },
      mentionable: false,
      managed: false,
      ...overrides,
    }) as unknown as Role;

  it('accepts any role of the same guild, mentionable or not', () => {
    expect(() => validateRole(role({}), '123456789012345678')).not.toThrow();
    expect(() => validateRole(role({ mentionable: true }), '123456789012345678')).not.toThrow();
    expect(() => validateRole(role({ managed: true }), '123456789012345678')).not.toThrow();
  });

  it('rejects missing and foreign roles', () => {
    expect(
      codeOf(() =>
        validateRole(role({ guild: { id: '999999999999999999' } }), '123456789012345678'),
      ),
    ).toBe('INVALID_ROLE');
    expect(codeOf(() => validateRole(null, '123456789012345678'))).toBe('INVALID_ROLE');
  });
});
