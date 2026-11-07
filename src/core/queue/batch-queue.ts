import { randomUUID } from 'node:crypto';
import type {
  BatchMember,
  BatchSnapshot,
  PlaybackSnapshot,
  PlaybackState,
} from '../../types/guild.js';

export interface Batch {
  readonly id: string;
  readonly members: Map<string, BatchMember>;
  readonly createdAt: number;
  state: 'pending' | 'playing' | 'completed';
  startedAt: number | null;
  /**
   * Whether late arrivals may still join this batch. The current batch is
   * closed as soon as its playback starts, so a running playback is never
   * extended behind the members' back; the tail pending batch stays open until
   * it becomes current.
   */
  open: boolean;
}

/** Deterministic result codes for queue operations. */
export type EnqueueResult =
  | {
      readonly kind: 'accepted';
      readonly batchId: string;
      readonly created: boolean;
    }
  | { readonly kind: 'duplicate' }
  | { readonly kind: 'capacity' };

export type StartResult =
  { readonly kind: 'started'; readonly batch: Batch } | { readonly kind: 'none' };

/**
 * FIFO queue of GROUPS (batches), never one job per member.
 *
 * Boundary rule (deterministic): arrivals are processed in FIFO order by the
 * guild's serialized event queue. The first arrival of an idle queue opens the
 * current batch and is played immediately. Every later arrival joins the open
 * tail batch, or opens a new pending batch when the tail is closed. Arrivals
 * that happen while a batch plays therefore never extend that playback: they
 * belong to the next group, which starts when the previous playback finishes.
 * Because every transition runs inside the same serialized queue, an arrival
 * can never be lost, duplicated, or cause overlapping playback.
 *
 * Capacity bounds the total number of members queued for the guild — the
 * current batch plus every waiting batch. Members who are already queued are
 * reported as duplicates and never count twice, so `capacity` acts as a
 * per-guild flood budget while a single batch still plays one group at a time.
 */
export class AudioBatchQueue {
  private readonly pending: Batch[] = [];
  private current: Batch | null = null;
  private state: PlaybackState = 'idle';

  /** Incremented for every playback that starts. */
  private round = 0;
  /**
   * The members of the current batch whose playback actually started, and when.
   * A member admitted to the batch later was never part of that round and must
   * still hear the audio; `served` is what tells the two cases apart.
   */
  private lastPlayback: { batchId: string; served: ReadonlySet<string>; servedAt: number } | null =
    null;

  public constructor(private readonly capacity: number) {}

  public get pendingCount(): number {
    return this.pending.length;
  }

  /** Total members queued across the current and all waiting batches. */
  public get queuedCount(): number {
    const current = this.current?.members.size ?? 0;
    return this.pending.reduce((total, batch) => total + batch.members.size, current);
  }

  public get playbackState(): PlaybackState {
    return this.state;
  }

  public setState(state: PlaybackState): void {
    this.state = state;
  }

  public currentBatch(): Batch | null {
    return this.current;
  }

  /** Whether the member is part of the current or any pending batch. */
  public contains(userId: string): boolean {
    if (this.current?.members.has(userId)) return true;
    return this.pending.some((batch) => batch.members.has(userId));
  }

  /**
   * Assign an arriving member to a playback group.
   *
   * Returns `capacity` when the guild already has `capacity` members queued;
   * the caller decides what to log (notifications already went out
   * independently). Duplicates never consume capacity.
   */
  public enqueue(userId: string): EnqueueResult {
    const now = Date.now();
    if (this.contains(userId)) return { kind: 'duplicate' };
    if (this.isAtCapacity()) return { kind: 'capacity' };

    if (!this.current) {
      const batch = this.createBatch([{ userId, enteredAt: now }]);
      this.current = batch;
      // A batch created while another one is still playing must not pretend the
      // guild is waiting for it: the playback in progress owns that state.
      if (this.state !== 'playing') this.state = 'waiting';
      return { kind: 'accepted', batchId: batch.id, created: true };
    }

    // Members arriving during the playback-delay window join the current group
    // until its playback starts and closes it.
    if (this.current.open) {
      this.current.members.set(userId, { userId, enteredAt: now });
      return { kind: 'accepted', batchId: this.current.id, created: false };
    }

    // Join the open waiting group when there is one, otherwise open a new one.
    const joinable = this.pending[this.pending.length - 1];
    if (joinable !== undefined && joinable.open) {
      joinable.members.set(userId, { userId, enteredAt: now });
      return { kind: 'accepted', batchId: joinable.id, created: false };
    }

    const batch = this.createBatch([{ userId, enteredAt: now }]);
    this.pending.push(batch);
    return { kind: 'accepted', batchId: batch.id, created: true };
  }

  /**
   * Mark the current batch as started and close it to new members.
   *
   * Closing the current batch fixes the deterministic boundary: everything
   * admitted before playback started stays in that window's group, and later
   * arrivals wait in a fresh group. The pending tail keeps its own openness so
   * a waiting group can still grow up to the member capacity.
   *
   * Returns the round number and the members this round serves; both are the
   * engine's proof that a later arrival was not part of it.
   */
  public startPlayback(): { readonly round: number; readonly served: readonly string[] } {
    this.state = 'playing';
    this.closeCurrent();
    this.round += 1;
    const served = [...(this.current?.members.keys() ?? [])];
    this.lastPlayback = {
      batchId: this.current?.id ?? '',
      served: new Set(served),
      servedAt: Date.now(),
    };
    return { round: this.round, served };
  }

  /**
   * Close the current batch: its playback has started and can no longer be
   * modified. Subsequent arrivals open the next group instead.
   */
  public closeCurrent(): void {
    if (this.current) this.current.open = false;
  }

  /**
   * Remove a member from the batch that just finished playing.
   *
   * Their entry was archived at playback start, so the member is no longer in
   * the live queue; this only keeps the post-playback snapshot accurate while
   * the remaining members of the same group are still waiting to be replayed.
   */
  public removeFromCurrent(userId: string): boolean {
    if (!this.current?.members.has(userId)) return false;
    this.current.members.delete(userId);
    return true;
  }

  /**
   * Remove a member who left before their batch started.
   * Returns the batch id if the member was removed from a pending batch.
   */
  public removeFromPending(userId: string): string | null {
    for (let index = 0; index < this.pending.length; index += 1) {
      const batch = this.pending[index];
      if (!batch?.members.has(userId)) continue;
      batch.members.delete(userId);
      if (batch.members.size === 0) {
        batch.state = 'completed';
        this.pending.splice(index, 1);
      }
      return batch.id;
    }
    return null;
  }

  /**
   * Handle a departure. Returns:
   * - `removed-pending` when the member left a waiting batch,
   * - `continue` when a playing batch keeps playing for remaining members,
   * - `stop` when every member of the playing batch has left,
   * - `ignored` when the member was not queued at all.
   */
  public removeMember(userId: string): 'removed-pending' | 'continue' | 'stop' | 'ignored' {
    const removedFromPending = this.removeFromPending(userId);
    if (removedFromPending) return 'removed-pending';
    if (!this.current || !this.current.members.has(userId)) return 'ignored';
    this.current.members.delete(userId);
    return this.current.members.size === 0 ? 'stop' : 'continue';
  }

  /**
   * Mark the playing batch as finished and take the next pending batch.
   *
   * The finished batch is closed to arrivals as soon as its playback ends, so a
   * member of that group who is queued again for the next round (or a member
   * whose playback was interrupted) is reported as a duplicate instead of being
   * added to a batch that is already over.
   */
  public advance(): StartResult {
    if (this.current) {
      this.current.state = 'completed';
      this.current.open = false;
    }
    // The playback that just ended no longer owns the guild's state: a promoted
    // batch waits for its own start, and an empty queue is simply idle.
    const result = this.loadNext();
    if (result.kind === 'none') this.state = 'idle';
    return result;
  }

  private loadNext(): StartResult {
    this.current = null;
    const next = this.pending.shift();
    if (!next) return { kind: 'none' };
    // The promoted batch becomes current in the waiting phase; it stays open
    // until its own playback starts, so arrivals during the playback delay
    // still join it (see `startPlayback`).
    next.state = 'pending';
    next.startedAt = null;
    next.open = true;
    this.current = next;
    this.state = 'waiting';
    return { kind: 'started', batch: next };
  }

  /** Abort current playback (e.g. departure of all members) and advance. */
  public clear(): void {
    this.pending.length = 0;
    if (this.current) this.current.open = false;
    this.current = null;
    this.lastPlayback = null;
    this.state = 'idle';
  }

  /** Remove members no longer present in the voice channel from pending batches. */
  public reconcile(eligibleUserIds: ReadonlySet<string>): string[] {
    const removed: string[] = [];
    for (const batch of [...this.pending]) {
      for (const userId of [...batch.members.keys()]) {
        if (eligibleUserIds.has(userId)) continue;
        batch.members.delete(userId);
        removed.push(userId);
      }
      if (batch.members.size === 0) {
        batch.state = 'completed';
        this.pending.splice(this.pending.indexOf(batch), 1);
      }
    }
    return removed;
  }

  public snapshot(): PlaybackSnapshot {
    const current = this.current;
    const lastPlayback = this.lastPlayback;
    return {
      state: this.state,
      current: current ? toSnapshot(current) : null,
      pending: this.pending.map(toSnapshot),
      capacity: this.capacity,
      queuedCount: this.queuedCount,
      round: this.round,
      lastPlayback:
        lastPlayback && current?.id === lastPlayback.batchId
          ? { served: [...lastPlayback.served], servedAt: lastPlayback.servedAt }
          : null,
    };
  }

  /** Whether the guild already has `capacity` members queued. */
  private isAtCapacity(): boolean {
    return this.queuedCount >= this.capacity;
  }

  private createBatch(entries: BatchMember[]): Batch {
    return {
      id: randomUUID(),
      members: new Map(entries.map((entry) => [entry.userId, entry])),
      createdAt: Date.now(),
      state: 'pending',
      startedAt: null,
      open: true,
    };
  }
}

export const toSnapshot = (batch: Batch): BatchSnapshot => ({
  id: batch.id,
  state: batch.state,
  members: [...batch.members.values()],
  createdAt: batch.createdAt,
  startedAt: batch.startedAt,
});
