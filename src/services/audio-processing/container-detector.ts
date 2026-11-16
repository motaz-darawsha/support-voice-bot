/**
 * Content-based container detection. Extensions and MIME types are never used
 * to decide whether a file is audio; only the leading bytes are inspected here
 * and the real verdict comes from FFprobe.
 */
export type DetectedContainer =
  'ogg' | 'flac' | 'wav' | 'webm-matroska' | 'mp4' | 'mp3' | 'aiff' | 'aac-adts' | 'unknown';

const startsWith = (buffer: Buffer, bytes: readonly number[], offset = 0): boolean =>
  buffer.length >= offset + bytes.length &&
  bytes.every((byte, index) => buffer[offset + index] === byte);

const ascii = (buffer: Buffer, offset: number, length: number): string =>
  buffer.subarray(offset, offset + length).toString('latin1');

export function detectContainer(head: Buffer): DetectedContainer {
  if (head.length < 12) return 'unknown';

  if (ascii(head, 0, 4) === 'OggS') return 'ogg';
  if (ascii(head, 0, 4) === 'fLaC') return 'flac';
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WAVE') return 'wav';
  if (ascii(head, 0, 4) === 'FORM' && /^AI(FF|FC)$/.test(ascii(head, 8, 4))) return 'aiff';
  if (startsWith(head, [0x1a, 0x45, 0xdf, 0xa3])) return 'webm-matroska';
  if (ascii(head, 4, 4) === 'ftyp') return 'mp4';
  if (startsWith(head, [0x49, 0x44, 0x33])) return 'mp3'; // ID3v2 tag
  const byte0 = head[0] ?? 0;
  const byte1 = head[1] ?? 0;
  if (byte0 === 0xff && (byte1 & 0xe0) === 0xe0) {
    // MPEG audio frame sync (0xFFEx/0xFFFx) or ADTS AAC (0xFFF1/0xFFF9).
    const layerBits = (byte1 >> 1) & 0x03;
    return layerBits === 0 ? 'aac-adts' : 'mp3';
  }
  return 'unknown';
}
