import type { AppLogger } from '../../src/utils/logger.js';

/**
 * Silent logger for unit tests. Records entries so assertions can inspect what
 * was logged without touching stdout.
 */
export interface TestLogger extends AppLogger {
  readonly entries: { level: string; context: Record<string, unknown>; message: string }[];
}

export const createTestLogger = (): TestLogger => {
  const entries: TestLogger['entries'] = [];
  const record =
    (level: string) =>
    (context: Record<string, unknown>, message: string): void => {
      entries.push({ level, context, message });
    };
  return {
    entries,
    debug: record('debug'),
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
    flush: () => Promise.resolve(),
    raw: {
      level: 'silent',
      child: () => undefined,
    } as unknown as AppLogger['raw'],
  };
};
