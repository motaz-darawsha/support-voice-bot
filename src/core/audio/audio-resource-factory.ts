import { StreamType, createAudioResource, type AudioResource } from '@discordjs/voice';
import type { Readable } from 'node:stream';
import { OggOpusDemuxer } from './ogg-opus-demuxer.js';

export interface ResourceMetadata {
  readonly guildId: string;
  readonly audioId: string;
  readonly batchId: string;
}

export interface AudioFactoryDeps {
  readonly openAudioFile: (guildId: string, audioId: string) => Readable;
}

/** A resource together with the file stream it reads; `close` releases the file. */
export interface PlaybackHandle {
  readonly resource: AudioResource<ResourceMetadata>;
  /** Whether the packet stream was already consumed, which makes the resource unusable. */
  readonly ended: boolean;
  readonly close: () => void;
}

/**
 * Builds Discord-ready audio resources from the guild's lossless Ogg/Opus file.
 *
 * The demuxer emits packets immediately (no prebuffer) and validates that the
 * file really is Ogg/Opus at 48 kHz stereo before it reaches the player.
 *
 * **One handle per playback.** A resource can be played exactly once: the
 * player marks it `ended` once its stream finishes, and `play()` on an ended
 * resource throws. Re-using a handle for a second playback — for example when
 * a member joins during playback — therefore fails after the current audio has
 * already been cut. Callers obtain a fresh handle for every attempt.
 */
export class AudioResourceFactory {
  public constructor(private readonly deps: AudioFactoryDeps) {}

  public create(guildId: string, audioId: string, batchId: string): PlaybackHandle {
    const fileStream = this.deps.openAudioFile(guildId, audioId);
    const demuxer = new OggOpusDemuxer();

    demuxer.once('head', (info: { channels: number; sampleRate: number }) => {
      if (info.channels > 2 || info.sampleRate !== 48_000) {
        demuxer.destroy(new Error('Stored audio is not 48 kHz stereo Ogg/Opus'));
      }
    });

    fileStream.once('error', (error) => demuxer.destroy(error));
    fileStream.pipe(demuxer);

    const resource = createAudioResource(demuxer, {
      inputType: StreamType.Opus,
      metadata: { guildId, audioId, batchId },
    });

    let closed = false;
    const close = (): void => {
      if (closed) return;
      closed = true;
      demuxer.destroy();
      fileStream.destroy();
    };

    return { resource, ended: resource.ended, close };
  }
}
