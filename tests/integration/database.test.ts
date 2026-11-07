import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AppDatabase, MIGRATIONS } from '../../src/services/database/database.js';
import { GuildRepository } from '../../src/services/database/guild-repository.js';

const directories: string[] = [];

const makeDatabase = async (name: string): Promise<AppDatabase> => {
  const directory = await mkdtemp(path.join(tmpdir(), `voice-bot-${name}-`));
  directories.push(directory);
  return AppDatabase.open(path.join(directory, 'guilds.sqlite'));
};

afterEach(async () => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory) await rm(directory, { recursive: true, force: true });
  }
});

describe('database migrations', () => {
  it('records every migration version exactly once', async () => {
    const database = await makeDatabase('migrations');
    try {
      const versions = database.db
        .prepare('SELECT version FROM schema_migrations ORDER BY version')
        .all() as { version: number }[];
      expect(versions.map((row) => row.version)).toEqual(MIGRATIONS.map((m) => m.version));
    } finally {
      database.close();
    }
  });

  it('is idempotent: reopening the same file keeps a single version row', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'voice-bot-reopen-'));
    directories.push(directory);
    const file = path.join(directory, 'guilds.sqlite');

    const first = AppDatabase.open(file);
    const firstRow = first.db.prepare('SELECT COUNT(*) AS total FROM schema_migrations').get() as {
      total: number;
    };
    first.close();

    const second = AppDatabase.open(file);
    const secondRow = second.db
      .prepare('SELECT COUNT(*) AS total FROM schema_migrations')
      .get() as {
      total: number;
    };
    second.close();

    expect(firstRow.total).toBe(MIGRATIONS.length);
    expect(secondRow.total).toBe(MIGRATIONS.length);
  });
});

describe('guild repository persistence', () => {
  it('persists configuration and cooldowns across a restart', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'voice-bot-persist-'));
    directories.push(directory);
    const file = path.join(directory, 'guilds.sqlite');
    const guildId = '123456789012345678';

    const first = AppDatabase.open(file);
    const repository = new GuildRepository(first, 1_750);
    repository.ensure(guildId);
    repository.setNotifications(guildId, {
      channelId: '223456789012345678',
      roleId: '323456789012345678',
      enabled: true,
    });
    repository.setStillInVoice(guildId, true);
    repository.setVoiceChannel(guildId, '423456789012345678');
    repository.setCooldown(guildId, 'server', 60);
    repository.tryStartGuildCooldown(guildId, 1_000, 61_000);
    first.close();

    const second = AppDatabase.open(file);
    try {
      const reopened = new GuildRepository(second, 1_750);
      const config = reopened.get(guildId);
      expect(config).not.toBeNull();
      expect(config?.notificationChannelId).toBe('223456789012345678');
      expect(config?.notificationRoleId).toBe('323456789012345678');
      expect(config?.notificationsEnabled).toBe(true);
      expect(config?.stillInVoice).toBe(true);
      expect(config?.voiceChannelId).toBe('423456789012345678');
      expect(reopened.getGuildCooldown(guildId)?.expiresAt).toBe(61_000);
      expect(reopened.get(guildId)?.cooldownScope).toBe('server');
      expect(reopened.get(guildId)?.cooldownSeconds).toBe(60);
    } finally {
      second.close();
    }
  });

  it('keeps guilds isolated from each other', async () => {
    const database = await makeDatabase('isolation');
    try {
      const repository = new GuildRepository(database, 1_750);
      repository.ensure('111111111111111111');
      repository.ensure('222222222222222222');

      repository.tryStartGuildCooldown('111111111111111111', 1_000, 9_000);

      expect(repository.getGuildCooldown('222222222222222222')).toBeNull();
      // Both rows were created by `ensure`, so both take the injected default.
      expect(repository.get('111111111111111111')?.playbackDelayMs).toBe(1_750);
      expect(repository.get('222222222222222222')?.playbackDelayMs).toBe(1_750);
    } finally {
      database.close();
    }
  });
});

describe('database file layout', () => {
  it('exposes the sqlite path and creates the main file plus WAL journal', async () => {
    const database = await makeDatabase('layout');
    try {
      expect(database.path.endsWith('guilds.sqlite')).toBe(true);
      const files = await readdir(path.dirname(database.path));
      expect(files).toContain('guilds.sqlite');
      expect(files.some((file) => file.endsWith('-wal'))).toBe(true);
    } finally {
      database.close();
    }
  });
});
