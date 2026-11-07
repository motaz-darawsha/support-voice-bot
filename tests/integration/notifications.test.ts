import { MessageFlags } from 'discord.js';
import { describe, expect, it } from 'vitest';
import {
  buildNotificationMessage,
  discordTimestamp,
  escapeMarkdown,
  NotificationService,
  type NotificationPayload,
} from '../../src/core/notifications.js';
import { createTestLogger } from '../helpers/logger.js';

const payload = (overrides: Partial<NotificationPayload> = {}): NotificationPayload => ({
  displayName: 'Support User',
  username: 'support-user',
  avatarUrl: 'https://cdn.discordapp.com/avatars/1/a.png',
  userId: '123456789012345678',
  roleId: '223456789012345678',
  voiceChannelName: 'Support 1',
  enteredAt: 1_700_000_000_000,
  guildName: 'Example Guild',
  ...overrides,
});

const flatten = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(flatten).join('\n');
  if (value && typeof value === 'object') return JSON.stringify(value);
  return '';
};

describe('escapeMarkdown', () => {
  it('neutralizes mentions, markdown and link syntax', () => {
    const escaped = escapeMarkdown('@everyone **bold** <@123> [x](https://evil)');
    expect(escaped).not.toMatch(/@everyone/);
    expect(escaped).not.toContain('<@123>');
    expect(escaped).not.toContain('](');
    expect(escaped).toContain('\\*\\*bold\\*\\*');
  });

  it('bounds the escaped output length', () => {
    expect(escapeMarkdown('a'.repeat(500)).length).toBe(100);
  });
});

describe('discordTimestamp', () => {
  it('renders seconds with the requested style', () => {
    expect(discordTimestamp(1_700_000_000_000, 'R')).toBe('<t:1700000000:R>');
  });
});

describe('buildNotificationMessage', () => {
  it('uses Components V2 with no embed fallback', () => {
    const message = buildNotificationMessage(payload());
    expect(message.flags).toBe(MessageFlags.IsComponentsV2);
    expect(message.embeds).toBeUndefined();
    expect(message.components?.length).toBeGreaterThan(0);
  });

  it('mentions only the requesting user and role, never everyone', () => {
    const message = buildNotificationMessage(payload());
    expect(message.allowedMentions).toEqual({
      parse: [],
      users: ['123456789012345678'],
      roles: ['223456789012345678'],
    });
  });

  it('does not allow role mentions when no role is configured', () => {
    const message = buildNotificationMessage(payload({ roleId: null }));
    expect(message.allowedMentions).toEqual({
      parse: [],
      users: ['123456789012345678'],
      roles: [],
    });
  });

  it('escapes user-controlled names before rendering', () => {
    const rendered = flatten(
      buildNotificationMessage(payload({ displayName: '@everyone' })).components,
    );
    expect(rendered).not.toContain('@everyone');
  });
});

describe('NotificationService delivery', () => {
  it('skips delivery when notifications are not configured', async () => {
    const service = new NotificationService(createTestLogger());
    const result = await service.send(
      '123456789012345678',
      { channel: null, configured: false },
      payload(),
    );
    expect(result).toEqual({ sent: false, reason: 'not-configured' });
  });

  it('skips delivery when the configured channel is gone', async () => {
    const service = new NotificationService(createTestLogger());
    const result = await service.send(
      '123456789012345678',
      { channel: null, configured: true },
      payload(),
    );
    expect(result).toEqual({ sent: false, reason: 'channel-missing' });
  });

  it('reports a delivery failure without throwing', async () => {
    const service = new NotificationService(createTestLogger());
    const channel = {
      send: () => Promise.reject(new Error('Missing Access')),
    } as unknown as Parameters<typeof service.send>[1]['channel'];
    const result = await service.send(
      '123456789012345678',
      { channel, configured: true },
      payload(),
    );
    expect(result).toEqual({ sent: false, reason: 'delivery-failed' });
  });

  it('sends exactly one Components V2 message per notification', async () => {
    const service = new NotificationService(createTestLogger());
    const sent: unknown[] = [];
    const channel = {
      send: (message: unknown) => {
        sent.push(message);
        return Promise.resolve({ id: '1' });
      },
    } as unknown as Parameters<typeof service.send>[1]['channel'];
    const result = await service.send(
      '123456789012345678',
      { channel, configured: true },
      payload(),
    );
    expect(result.sent).toBe(true);
    expect(sent).toHaveLength(1);
    expect((sent[0] as { flags: number }).flags).toBe(MessageFlags.IsComponentsV2);
  });
});
