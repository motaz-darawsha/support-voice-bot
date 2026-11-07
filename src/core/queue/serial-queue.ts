/**
 * Serializes asynchronous work per key (e.g. per guild) so that concurrent
 * Discord events are processed strictly one after another. This is the
 * concurrency-control primitive behind race-safe batch assignment.
 */
export class KeyedSerialQueue {
  private readonly tails = new Map<string, Promise<unknown>>();

  public run<T>(key: string, task: () => Promise<T> | T): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const next = previous.then(task, task);
    // Keep the chain alive even if the task rejects.
    const guarded = next.catch(() => undefined);
    this.tails.set(key, guarded);
    void guarded.finally(() => {
      if (this.tails.get(key) === guarded) this.tails.delete(key);
    });
    return next;
  }

  public async idle(): Promise<void> {
    await Promise.allSettled([...this.tails.values()]);
  }

  public size(): number {
    return this.tails.size;
  }
}

/** Small cancellable deferred used instead of ad-hoc promise plumbing. */
export class Deferred<T> {
  public readonly promise: Promise<T>;
  public settled = false;
  private resolveFn!: (value: T) => void;
  private rejectFn!: (reason: unknown) => void;

  public constructor() {
    this.promise = new Promise<T>((resolve, reject) => {
      this.resolveFn = resolve;
      this.rejectFn = reject;
    });
    void this.promise.catch(() => undefined);
  }

  public resolve(value: T): void {
    if (this.settled) return;
    this.settled = true;
    this.resolveFn(value);
  }

  public reject(reason: unknown): void {
    if (this.settled) return;
    this.settled = true;
    this.rejectFn(reason);
  }
}
