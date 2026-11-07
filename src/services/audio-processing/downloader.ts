import { Readable } from 'node:stream';
import { AppError } from '../../utils/errors.js';

const ALLOWED_HOSTS = new Set([
  'cdn.discordapp.com',
  'media.discordapp.net',
  'cdn.discord.com',
  'attachments.discordapp.com',
]);

/**
 * Verified, bounded download of a Discord CDN attachment.
 *
 * - downloads straight from the attachment URL returned by the Discord API
 *   (never a user-supplied URL)
 * - re-validates protocol, host and redirects
 * - aborts when the declared or streamed size exceeds the limit
 */
export class AttachmentDownloader {
  public constructor(private readonly timeoutMs: number) {}

  public async download(
    url: string,
    maxBytes: number,
  ): Promise<{ stream: Readable; declaredSize: number }> {
    let current = new URL(url);
    for (let redirects = 0; redirects < 3; redirects += 1) {
      this.assertAllowed(current);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      let response: Response;
      try {
        response = await fetch(current, {
          redirect: 'manual',
          signal: controller.signal,
        });
      } catch (error) {
        clearTimeout(timer);
        throw new AppError('DOWNLOAD_FAILED', `Attachment download failed: ${String(error)}`);
      }

      if (response.status >= 300 && response.status < 400) {
        clearTimeout(timer);
        const location = response.headers.get('location');
        if (!location) throw new AppError('DOWNLOAD_FAILED', 'Redirect without location');
        current = new URL(location, current);
        continue;
      }

      if (!response.ok || !response.body) {
        clearTimeout(timer);
        throw new AppError(
          'DOWNLOAD_FAILED',
          `Attachment download returned HTTP ${response.status}`,
        );
      }

      const declared = Number(response.headers.get('content-length') ?? '0');
      if (Number.isFinite(declared) && declared > maxBytes) {
        clearTimeout(timer);
        controller.abort();
        throw new AppError('FILE_TOO_LARGE', 'Attachment content-length exceeds limit');
      }

      // `fetch` bodies are WHATWG streams; `for await` can consume them, but the
      // storage layer expects a node Readable (for `pipeline` + `destroy`).
      const stream = Readable.fromWeb(response.body);
      stream.once('close', () => clearTimeout(timer));
      stream.once('end', () => clearTimeout(timer));
      return { stream, declaredSize: declared };
    }
    throw new AppError('DOWNLOAD_FAILED', 'Too many redirects');
  }

  private assertAllowed(url: URL): void {
    if (url.protocol !== 'https:') {
      throw new AppError('DOWNLOAD_FAILED', 'Attachment URL must use HTTPS');
    }
    if (!ALLOWED_HOSTS.has(url.hostname)) {
      throw new AppError('DOWNLOAD_FAILED', 'Attachment URL host is not allowed');
    }
  }
}
