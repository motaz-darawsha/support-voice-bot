import { describe, expect, it } from 'vitest';
import { ConfigurationError, parseEnvironment } from '../../src/config/env.js';

/** 72 characters, the shape of a real bot token (redacted from logs). */
const TOKEN = 'x'.repeat(72);

const baseEnv = (): NodeJS.ProcessEnv => ({
  DISCORD_TOKEN: TOKEN,
  DISCORD_CLIENT_ID: '',
  COMMAND_GUILD_IDS: '',
});

describe('parseEnvironment', () => {
  it('treats empty optional variables as absent', () => {
    const config = parseEnvironment(baseEnv());
    expect(config.clientId).toBeUndefined();
    expect(config.commandGuildIds).toBeUndefined();
  });

  it('treats whitespace-only optional variables as absent', () => {
    const config = parseEnvironment({
      ...baseEnv(),
      DISCORD_CLIENT_ID: '   ',
      FFMPEG_RUN_AS: ' ',
    });
    expect(config.clientId).toBeUndefined();
    expect(config.audio.runAs).toBeUndefined();
  });

  it('falls back to the default for an empty variable that has one', () => {
    const config = parseEnvironment({ ...baseEnv(), LOG_LEVEL: '', DATA_DIR: '  ' });
    expect(config.log.level).toBe('info');
    expect(config.dataDir).toMatch(/data$/);
  });

  it('still rejects an empty required variable', () => {
    expect(() => parseEnvironment({ DISCORD_TOKEN: '' })).toThrow(ConfigurationError);
  });

  it('parses a guild id list when present', () => {
    const config = parseEnvironment({
      ...baseEnv(),
      DISCORD_CLIENT_ID: '123456789012345678',
      COMMAND_GUILD_IDS: '123456789012345678, 234567890123456789',
    });
    expect(config.clientId).toBe('123456789012345678');
    expect(config.commandGuildIds).toEqual(['123456789012345678', '234567890123456789']);
  });
});
