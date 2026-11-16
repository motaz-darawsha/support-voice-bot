import { spawn, type ChildProcess } from 'node:child_process';

export interface MediaProcessOptions {
  readonly binPath: string;
  /** Explicit argument array. Never pass user-controlled strings here. */
  readonly args: readonly string[];
  readonly timeoutMs: number;
  /** Max bytes kept from stderr (sanitized, truncated). */
  readonly maxStderrBytes?: number;
  /** Optional uid/gid to drop privileges to (requires root). */
  readonly uid?: number;
  readonly gid?: number;
}

export interface MediaProcessResult {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}

const DEFAULT_MAX_STDERR = 64 * 1024;

/** Sanitize stderr for logs (paths scrubbed, length bounded). */
export function sanitizeStderr(raw: string): string {
  return raw
    .replace(/\/[^\s'"]+?(?=[:\s'"])/g, '<path>')
    .replace(/\b[A-Za-z]:\\[^\s'"]+/g, '<path>')
    .slice(0, DEFAULT_MAX_STDERR);
}

export { sanitizeStderr as forwardStderr };

/**
 * Build the audited FFmpeg argument prefix used for every invocation.
 *
 * These flags are FFmpeg-only: FFprobe does not understand `-y` or `-nostdin`
 * in this position and exits with an option error, so probing uses
 * `probeArgs()` instead.
 */
export function baseMediaArgs(): string[] {
  return ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y'];
}

/** Audited FFprobe argument prefix (no `-y`, no `-nostdin`). */
export function probeArgs(): string[] {
  return ['-hide_banner', '-loglevel', 'error'];
}

export class MediaProcessError extends Error {
  public constructor(
    message: string,
    public readonly result: MediaProcessResult,
  ) {
    super(message);
    this.name = 'MediaProcessError';
  }
}

/**
 * The single capability the inspectors/converters need from a media runner.
 *
 * Depending on this instead of the concrete class lets the parsing and
 * validation logic be unit-tested without spawning FFmpeg.
 */
export type MediaProcessRunner = Pick<MediaRunner, 'runToCompletion'>;

export class MediaRunner {
  private active = new Set<ChildProcess>();

  public constructor(private readonly maxConcurrent: number) {}

  public get activeCount(): number {
    return this.active.size;
  }

  /**
   * Spawn a media subprocess safely:
   * - argument arrays only, no shell
   * - hard timeout with SIGKILL of the whole process group
   * - bounded, sanitized stderr capture
   * - no inherited environment secrets
   */
  public runToCompletion(options: MediaProcessOptions): Promise<MediaProcessResult> {
    return new Promise((resolve, reject) => {
      if (this.active.size >= this.maxConcurrent) {
        reject(new Error('Media processing concurrency limit reached'));
        return;
      }

      const child = spawn(options.binPath, [...options.args], {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          PATH: process.env.PATH ?? '/usr/bin:/bin',
          LANG: 'C',
          LC_ALL: 'C',
        },
        detached: process.platform !== 'win32',
        windowsHide: true,
        uid: options.uid,
        gid: options.gid,
      });

      this.active.add(child);
      const maxStderr = options.maxStderrBytes ?? DEFAULT_MAX_STDERR;
      const stderrChunks: Buffer[] = [];
      let stderrBytes = 0;
      let stdout = '';
      let timedOut = false;
      let settled = false;

      const cleanup = () => {
        clearTimeout(timer);
        this.active.delete(child);
        if (!child.killed) {
          try {
            killTree(child);
          } catch {
            // already gone
          }
        }
      };

      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child);
      }, options.timeoutMs);
      timer.unref?.();

      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderrBytes >= maxStderr) return;
        const remaining = maxStderr - stderrBytes;
        stderrChunks.push(chunk.subarray(0, remaining));
        stderrBytes += Math.min(chunk.length, remaining);
      });

      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
        if (stdout.length > 4 * 1024 * 1024) {
          killTree(child);
        }
      });

      child.on('error', (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(
          new MediaProcessError(`Failed to start media process: ${error.message}`, {
            code: null,
            signal: null,
            stdout,
            stderr: '',
            timedOut,
          }),
        );
      });

      child.on('close', (code, signal) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({
          code,
          signal,
          stdout,
          stderr: sanitizeStderr(Buffer.concat(stderrChunks).toString('utf8')),
          timedOut,
        });
      });
    });
  }

  public shutdown(): void {
    for (const child of this.active) {
      killTree(child);
    }
    this.active.clear();
  }
}

/** Kill the subprocess and, where possible, its entire process group. */
export function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform !== 'win32' && child.pid) {
      process.kill(-child.pid, 'SIGKILL');
    } else {
      child.kill('SIGKILL');
    }
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // already terminated
    }
  }
}
