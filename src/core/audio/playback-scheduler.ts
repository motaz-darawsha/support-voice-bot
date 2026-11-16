/**
 * PlaybackScheduler: serializes "wait initial delay → play once → advance"
 * per guild. Only one scheduled transition may exist at a time; every method
 * is called from the guild's serialized event loop.
 */
export class PlaybackScheduler {
  private timer: NodeJS.Timeout | null = null;

  public get isWaiting(): boolean {
    return this.timer !== null;
  }

  /**
   * Schedule `task` after `delayMs`.
   *
   * An already-scheduled transition is kept, not replaced: re-scheduling from
   * every new arrival would restart the delay forever while members keep
   * joining. Callers that really want to replace it call `cancel()` first.
   */
  public schedule(delayMs: number, task: () => Promise<void>): void {
    if (this.timer !== null) return;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        void task();
      },
      Math.max(0, delayMs),
    );
    this.timer.unref?.();
  }

  public cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  public dispose(): void {
    this.cancel();
  }
}
