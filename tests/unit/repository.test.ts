import { afterEach, describe, expect, it } from 'vitest';
import { AppDatabase } from '../../src/services/database/database.js';
import { GuildRepository } from '../../src/services/database/guild-repository.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const GUILD = '111111111111111111';
const OTHER_GUILD = '222222222222222222';
const closers: (() => void)[] = [];

afterEach(() => {
  while (closers.length > 0) closers.pop()?.();
});

const repository = () => {
  const database = AppDatabase.openInMemory();
  closers.push(() => database.close());
  return new GuildRepository(database, 1_750);
};

describe('GuildRepository', () => {
  it('creates a guild row with safe defaults and is idempotent', () => {
    const repo = repository();
    const created = repo.ensure(GUILD);
    const again = repo.ensure(GUILD);

    expect(created.notificationsEnabled).toBe(false);
    expect(created.stillInVoice).toBe(false);
    // A fresh guild takes the injected default; `ensure` never overwrites it.
    expect(created.playbackDelayMs).toBe(1_750);
    expect(again.playbackDelayMs).toBe(1_750);
    expect(repo.listAll()).toHaveLength(1);
  });

  it('stores audio metadata and channel atomically', () => {
    const repo = repository();
    repo.setAudioAndChannel(
      GUILD,
      {
        audioId: '5f0f7e9c-4a2f-4a8b-9a7e-2a1c3d4e5f60',
        fileName: 'support.ogg',
        sizeBytes: 1234,
        durationSeconds: 12.5,
        codec: 'opus',
        sampleRate: 48_000,
        channels: 2,
        updatedAt: 1,
      },
      '333333333333333333',
    );

    const config = repo.get(GUILD);
    expect(config?.audioFileName).toBe('support.ogg');
    expect(config?.voiceChannelId).toBe('333333333333333333');
    expect(config?.audioDurationSeconds).toBe(12.5);
  });

  it('keeps guilds isolated', () => {
    const repo = repository();
    repo.setNotifications(GUILD, { channelId: '333333333333333333', roleId: null, enabled: true });
    expect(repo.get(OTHER_GUILD)).toBeNull();
    expect(repo.get(GUILD)?.notificationsEnabled).toBe(true);
  });

  it('treats guild ids as data, never as SQL', () => {
    const repo = repository();
    const hostile = "'; DROP TABLE guild_configs; --";
    repo.ensure(hostile);
    expect(repo.get(hostile)?.guildId).toBe(hostile);
    // Table still exists and holds only the hostile row.
    expect(repo.listAll()).toHaveLength(1);
    repo.ensure(GUILD);
    expect(repo.listAll()).toHaveLength(2);
  });

  it('start cooldown never overwrites an active window', () => {
    const repo = repository();
    expect(repo.tryStartGuildCooldown(GUILD, 100, 1_100)).toBe(true);
    expect(repo.tryStartGuildCooldown(GUILD, 200, 5_000)).toBe(false);
    expect(repo.getGuildCooldown(GUILD)?.expiresAt).toBe(1_100);
    expect(repo.getGuildCooldown(GUILD)?.playbackAt).toBe(100);
    expect(repo.tryStartGuildCooldown(GUILD, 1_100, 2_000)).toBe(true);
    expect(repo.getGuildCooldown(GUILD)?.expiresAt).toBe(2_000);
  });

  it('stores the cooldown policy and defaults to unconfigured', () => {
    const repo = repository();
    const created = repo.ensure(GUILD);
    expect(created.cooldownScope).toBeNull();
    expect(created.cooldownSeconds).toBe(30);
    repo.setCooldown(GUILD, 'server', 120);
    expect(repo.get(GUILD)?.cooldownScope).toBe('server');
    expect(repo.get(GUILD)?.cooldownSeconds).toBe(120);
  });

  it('delete() removes the guild configuration and its cooldown', () => {
    const repo = repository();
    repo.ensure(GUILD);
    repo.tryStartGuildCooldown(GUILD, 100, 1_100);
    repo.delete(GUILD);
    expect(repo.get(GUILD)).toBeNull();
    expect(repo.getGuildCooldown(GUILD)).toBeNull();
  });

  it('persists across reopen (file-backed database)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'voicebot-db-'));
    try {
      const dbPath = join(dir, 'bot.sqlite');
      const first = AppDatabase.open(dbPath);
      new GuildRepository(first, 1_750).setVoiceChannel(GUILD, '333333333333333333');
      first.close();

      const second = AppDatabase.open(dbPath);
      expect(new GuildRepository(second, 1_750).get(GUILD)?.voiceChannelId).toBe(
        '333333333333333333',
      );
      second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('migrations are idempotent and versioned', () => {
    const database = AppDatabase.openInMemory();
    closers.push(() => database.close());
    expect(database.schemaVersion()).toBeGreaterThanOrEqual(1);
    database.migrate();
    database.migrate();
    expect(database.schemaVersion()).toBeGreaterThanOrEqual(1);
    expect(database.healthCheck()).toBe(true);
  });
});
