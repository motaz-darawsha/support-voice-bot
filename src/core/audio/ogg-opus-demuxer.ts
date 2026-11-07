/**
 * Minimal, typed Ogg page reader for Opus audio.
 *
 * Discord requires packets <= 60 bytes at 48 kHz stereo and that streaming
 * sources buffer reproducibly. We parse Ogg pages ourselves (a few dozen lines)
 * rather than relying on an untyped 4 s-prebuffering demuxer.
 */
import { Transform } from 'node:stream';

const PAGE_HEADER = 27;
const CAPTURE = Buffer.from('OggS', 'latin1');
const OPUS_HEAD = Buffer.from('OpusHead', 'latin1');
const OPUS_TAGS = Buffer.from('OpusTags', 'latin1');

export interface OggStreamInfo {
  readonly channels: number;
  readonly sampleRate: number;
}

export class OggOpusDemuxer extends Transform {
  private remainder: Buffer = Buffer.alloc(0);
  private bitstream: number | null = null;
  private headSeen = false;
  public info: OggStreamInfo | null = null;

  public constructor() {
    super({ readableObjectMode: true });
  }

  public override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    if (this.destroyed) {
      callback();
      return;
    }
    let buffer = this.remainder.length > 0 ? Buffer.concat([this.remainder, chunk]) : chunk;
    try {
      for (;;) {
        const parsed = this.readPage(buffer);
        if (!parsed) break;
        buffer = parsed.rest;
        for (const segment of parsed.packets) {
          if (this.bitstream === null) {
            if (segment.subarray(0, 8).equals(OPUS_HEAD)) {
              this.bitstream = parsed.bitstream;
              this.headSeen = true;
              this.info = {
                channels: segment.readUInt8(9),
                sampleRate: segment.readUInt32LE(12),
              };
              this.emit('head', this.info);
            }
            continue;
          }
          if (parsed.bitstream !== this.bitstream) continue;
          if (segment.length >= 8 && segment.subarray(0, 8).equals(OPUS_TAGS)) continue;
          if (segment.subarray(0, 8).equals(OPUS_HEAD)) continue;
          this.push(segment);
        }
      }
      this.remainder = buffer;
      callback();
    } catch (error) {
      callback(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private readPage(buffer: Buffer): { rest: Buffer; packets: Buffer[]; bitstream: number } | null {
    if (buffer.length < PAGE_HEADER) return null;
    if (!buffer.subarray(0, 4).equals(CAPTURE)) throw new Error('Not an Ogg stream');
    if (buffer.readUInt8(4) !== 0) throw new Error('Unsupported Ogg version');
    const segments = buffer.readUInt8(26);
    if (buffer.length < PAGE_HEADER + segments) return null;
    const table = buffer.subarray(PAGE_HEADER, PAGE_HEADER + segments);

    const sizes: number[] = [];
    let total = 0;
    for (let index = 0; index < table.length; index += 1) {
      let size = 0;
      let value = 255;
      while (value === 255) {
        if (index >= table.length) return null;
        value = table.readUInt8(index);
        index += 1;
        size += value;
      }
      index -= 1;
      sizes.push(size);
      total += size;
    }

    const dataStart = PAGE_HEADER + segments;
    if (buffer.length < dataStart + total) return null;

    const packets: Buffer[] = [];
    let offset = dataStart;
    for (const size of sizes) {
      packets.push(buffer.subarray(offset, offset + size));
      offset += size;
    }
    return {
      rest: buffer.subarray(offset),
      packets,
      bitstream: buffer.readUInt32BE(14),
    };
  }

  public override _flush(callback: (error?: Error | null) => void): void {
    if (!this.headSeen) {
      callback(new Error('Ogg stream does not contain an Opus track'));
      return;
    }
    callback();
  }
}
