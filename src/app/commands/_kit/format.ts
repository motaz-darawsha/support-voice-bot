/** Human-friendly value formatting shared by `/setup`, `/edit` and `/config status`. */

export const formatDuration = (seconds: number): string => {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

export const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
};

export interface InstalledAudio {
  readonly durationSeconds: number;
  readonly codec: string;
  readonly sampleRate: number;
  readonly channels: number;
  readonly sizeBytes: number;
  readonly replaced: boolean;
}

export const audioSummary = (audio: InstalledAudio): string =>
  [
    '**Audio installed**',
    `- Duration: ${formatDuration(audio.durationSeconds)}`,
    `- Source codec: \`${audio.codec}\` • ${audio.sampleRate} Hz • ${audio.channels} channel(s)`,
    `- Upload size: ${formatBytes(audio.sizeBytes)}`,
    '- Stored format: Ogg/Opus 48 kHz stereo (validated with FFprobe)',
    audio.replaced ? '- Previous audio replaced.' : '- Audio configured for the first time.',
    '',
    'Members who join the voice channel will now receive a notification and a batched audio playback.',
  ].join('\n');
