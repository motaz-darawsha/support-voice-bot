/**
 * Error taxonomy. Every user-facing failure maps to one AppError with a safe,
 * English message. Internal details stay in logs.
 */
export type AppErrorCode =
  | 'PERMISSION_DENIED'
  | 'GUILD_ONLY'
  | 'RATE_LIMITED'
  | 'MISSING_CONFIG'
  | 'INVALID_INPUT'
  | 'INVALID_CHANNEL'
  | 'INVALID_ROLE'
  | 'MISSING_BOT_PERMISSIONS'
  | 'FILE_TOO_LARGE'
  | 'FILE_EMPTY'
  | 'UNSUPPORTED_FORMAT'
  | 'CORRUPTED_MEDIA'
  | 'NO_AUDIO_STREAM'
  | 'DURATION_EXCEEDED'
  | 'AUDIO_PROCESSING_FAILED'
  | 'DOWNLOAD_FAILED'
  | 'STORAGE_UNAVAILABLE'
  | 'VOICE_CONNECTION_FAILED'
  | 'DATABASE_FAILURE'
  | 'QUEUE_CAPACITY'
  | 'DUPLICATE_REQUEST'
  | 'NOT_CONFIGURED'
  | 'INTERNAL_ERROR';

const USER_MESSAGES: Record<AppErrorCode, string> = {
  PERMISSION_DENIED: 'You need the **Manage Server** permission to use this command.',
  GUILD_ONLY: 'This command can only be used inside a server.',
  RATE_LIMITED: 'You are sending configuration commands too quickly. Please wait a few seconds.',
  MISSING_CONFIG: 'This server is not configured yet. Run `/setup` first.',
  INVALID_INPUT: 'One or more options are invalid.',
  INVALID_CHANNEL:
    'The selected channel is not valid for this setting. Choose a channel that still exists in this server.',
  INVALID_ROLE: 'That role is not part of this server. Pick a role of this server instead.',
  MISSING_BOT_PERMISSIONS:
    'The bot is missing permissions for this action. Check **View Channel**, **Send Messages**, **Connect** and **Speak**.',
  FILE_TOO_LARGE: 'The audio file is too large. Please upload a smaller file.',
  FILE_EMPTY: 'The uploaded file is empty.',
  UNSUPPORTED_FORMAT: 'The uploaded file is not a supported audio format.',
  CORRUPTED_MEDIA: 'The uploaded file appears to be corrupted and cannot be used.',
  NO_AUDIO_STREAM: 'The uploaded file does not contain an audio stream.',
  DURATION_EXCEEDED: 'The audio file is longer than the allowed duration limit.',
  AUDIO_PROCESSING_FAILED: 'The audio file could not be processed. Please try a different file.',
  DOWNLOAD_FAILED: 'The audio file could not be downloaded from Discord. Please try again.',
  STORAGE_UNAVAILABLE: 'Audio storage is currently unavailable. Please try again later.',
  VOICE_CONNECTION_FAILED: 'The bot could not connect to the voice channel. Check its permissions.',
  DATABASE_FAILURE:
    'The configuration database is temporarily unavailable. Please try again later.',
  QUEUE_CAPACITY:
    'The audio queue is full right now, so no new playback request could be accepted. Your entry was logged and notifications were still sent.',
  DUPLICATE_REQUEST: 'You already have an active audio request in this server.',
  NOT_CONFIGURED: 'This feature is not configured for this server yet.',
  INTERNAL_ERROR: 'Something went wrong while processing your request. Please try again later.',
};

export class AppError extends Error {
  public constructor(
    public readonly code: AppErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }

  public get userMessage(): string {
    return USER_MESSAGES[this.code];
  }

  public static fromUnknown(error: unknown, code: AppErrorCode = 'INTERNAL_ERROR'): AppError {
    if (error instanceof AppError) return error;
    const message = error instanceof Error ? error.message : String(error);
    return new AppError(code, message);
  }
}
