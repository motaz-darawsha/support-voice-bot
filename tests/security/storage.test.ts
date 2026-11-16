import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { FileStorage } from '../../src/services/storage.js';
import type { AudioFileInfo } from '../../src/types/guild.js';
import { detectContainer } from '../../src/services/audio-processing/container-detector.js';

const directories: string[] = [];

const makeStorage = async (overrides?: {
  maxFileBytes?: number;
  inspect?: () => Promise<AudioFileInfo>;
  convert?: (input: string, output: string) => Promise<void>;
}): Promise<{ storage: FileStorage; directory: string }> => {
  const directory = await mkdtemp(path.join(tmpdir(), 'voice-bot-storage-'));
  directories.push(directory);
  const storage = new FileStorage(directory, {
    inspector: {
      probe: () =>
        overrides?.inspect
          ? overrides.inspect()
          : Promise.resolve({
              codecName: 'flac',
              sampleRate: 48_000,
              channels: 2,
              durationSeconds: 30,
              formatName: 'flac',
              bitRate: null,
            }),
    },
    converter: {
      toOggOpus:
        overrides?.convert ??
        ((_input, output) => import('node:fs/promises').then((fs) => fs.writeFile(output, 'opus'))),
    },
    limits: {
      maxFileBytes: overrides?.maxFileBytes ?? 1024 * 1024,
      maxDurationSeconds: 600,
      timeoutMs: 5_000,
      minFreeBytes: 0,
    },
  });
  await storage.init();
  return { storage, directory };
};

afterEach(async () => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory) await rm(directory, { recursive: true, force: true });
  }
});

const GUILD = '123456789012345678';

describe('FileStorage path safety', () => {
  it('rejects a guild id containing traversal sequences', async () => {
    const { storage } = await makeStorage();
    expect(() => storage.guildDirectory('../../etc')).toThrow(/Invalid guild id/);
    expect(() => storage.guildDirectory('12345')).toThrow(/Invalid guild id/);
    expect(() => storage.guildDirectory('123456789012345678\n')).toThrow(/Invalid guild id/);
  });

  it('rejects an audio id that is not a UUID', async () => {
    const { storage } = await makeStorage();
    expect(() => storage.audioPath(GUILD, '../../etc/passwd')).toThrow(/Invalid audio id/);
    expect(() => storage.audioPath(GUILD, 'not-a-uuid')).toThrow(/Invalid audio id/);
    expect(() => storage.audioPath(GUILD, '../../12345678-1234-1234-1234-123456789abc')).toThrow(
      /Invalid audio id/,
    );
  });

  it('keeps generated audio paths inside the guild directory', async () => {
    const { storage } = await makeStorage();
    const audioId = storage.newAudioId();
    const audioPath = storage.audioPath(GUILD, audioId);
    const guildDirectory = storage.guildDirectory(GUILD);
    expect(path.dirname(audioPath)).toBe(guildDirectory);
    expect(path.relative(guildDirectory, audioPath)).toBe(`${audioId}.ogg`);
  });
});

describe('FileStorage validation', () => {
  it('rejects empty files before probing', async () => {
    const { storage } = await makeStorage();
    await expect(
      storage.prepareAndInstall(GUILD, {
        path: '/nonexistent',
        sizeBytes: 0,
        originalName: 'a.ogg',
      }),
    ).rejects.toThrow(/EMPTY_FILE/);
  });

  it('rejects oversized files before probing', async () => {
    let probed = false;
    const { storage } = await makeStorage({
      maxFileBytes: 10,
      inspect: () => {
        probed = true;
        return Promise.resolve({
          codecName: 'flac',
          sampleRate: 48_000,
          channels: 2,
          durationSeconds: 1,
          formatName: 'flac',
          bitRate: null,
        });
      },
    });
    await expect(
      storage.prepareAndInstall(GUILD, {
        path: '/nonexistent',
        sizeBytes: 11,
        originalName: 'a.ogg',
      }),
    ).rejects.toThrow(/FILE_TOO_LARGE/);
    expect(probed).toBe(false);
  });

  it('propagates a converter failure and leaves no staged file behind', async () => {
    const { storage, directory } = await makeStorage({
      convert: () => Promise.reject(new Error('FFMPEG_FAILED')),
    });
    await expect(
      storage.prepareAndInstall(GUILD, {
        path: '/nonexistent',
        sizeBytes: 100,
        originalName: 'a.ogg',
      }),
    ).rejects.toThrow(/FFMPEG_FAILED/);
    const entries = await readdir(path.join(directory, 'audio', GUILD));
    expect(entries).toEqual([]);
  });

  it('installs audio and metadata atomically for a valid upload', async () => {
    const { storage, directory } = await makeStorage();
    const result = await storage.prepareAndInstall(GUILD, {
      path: '/nonexistent',
      sizeBytes: 100,
      originalName: 'song.flac',
    });
    const guildDirectory = path.join(directory, 'audio', GUILD);
    const files = (await readdir(guildDirectory)).sort();
    expect(files).toEqual([`${result.audioId}.json`, `${result.audioId}.ogg`]);
    expect((await stat(storage.audioPath(GUILD, result.audioId))).size).toBeGreaterThan(0);
    expect(await storage.exists(GUILD, result.audioId)).toBe(true);
  });
});

describe('FileStorage temp handling', () => {
  it('enforces the byte limit while streaming into a temp file', async () => {
    const { storage } = await makeStorage({ maxFileBytes: 8 });
    const temp = await storage.createTempFile('upload');
    await expect(temp.write(Readable.from([Buffer.alloc(32)]))).rejects.toThrow(
      /MAX_BYTES_EXCEEDED/,
    );
    await storage.cleanupTempFile(temp.path);
  });

  it('refuses to delete files outside the temp root', async () => {
    const { storage, directory } = await makeStorage();
    const outside = path.join(directory, 'keep.txt');
    await import('node:fs/promises').then((fs) => fs.writeFile(outside, 'keep'));
    await storage.cleanupTempFile(outside);
    await expect(stat(outside)).resolves.toBeTruthy();
  });
});

describe('container detection', () => {
  it('identifies real container signatures and ignores unknown bytes', () => {
    expect(detectContainer(Buffer.from('OggS\0\0\0\0\0\0\0\0', 'latin1'))).toBe('ogg');
    expect(detectContainer(Buffer.from('fLaC\0\0\0\0\0\0\0\0', 'latin1'))).toBe('flac');
    expect(detectContainer(Buffer.from('RIFF\0\0\0\0WAVEfmt ', 'latin1'))).toBe('wav');
    expect(detectContainer(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(
      'webm-matroska',
    );
    expect(detectContainer(Buffer.from('ID3\x04\0\0\0\0\0\0\0\0', 'latin1'))).toBe('mp3');
    expect(
      detectContainer(Buffer.from('MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00', 'latin1')),
    ).toBe('unknown');
  });

  it('never trusts a file extension because it only sees bytes', () => {
    // A Windows executable named song.mp3 still has MZ magic bytes.
    const executable = Buffer.concat([Buffer.from('MZ', 'latin1'), Buffer.alloc(64, 0)]);
    expect(detectContainer(executable)).toBe('unknown');
  });
});
