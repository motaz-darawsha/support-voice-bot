import { describe, expect, it } from 'vitest';
import { AudioBatchQueue, type Batch } from '../../src/core/queue/batch-queue.js';
import type { BatchSnapshot } from '../../src/types/guild.js';

/**
 * Scenario-driven tests for the batched FIFO queue (Scenarios A-L).
 *
 * The queue under test is the real production implementation. Only the voice
 * platform is simulated: `startPlayback` reproduces what the guild engine does
 * when the scheduler begins a playback (mark playing, close the batch).
 */
const membersOf = (batch: Batch | BatchSnapshot | null | undefined): string[] => {
  if (!batch) return [];
  // Live batches hold a Map, snapshots hold an array of the same members.
  if (batch.members instanceof Map) return [...batch.members.values()].map((m) => m.userId);
  return batch.members.map((m) => m.userId);
};

const arrived = (queue: AudioBatchQueue, userId: string): void => {
  expect(queue.enqueue(userId)).toMatchObject({ kind: 'accepted', created: true });
};

/** Any accepted arrival, whether it opens a new group or joins the open one. */
const joined = (queue: AudioBatchQueue, userId: string): void => {
  expect(queue.enqueue(userId)).toMatchObject({ kind: 'accepted' });
};

/**
 * Prepare a queue whose first group is playing, then feed the given waiting
 * arrivals and return the resulting queue. `capacity` must leave room for the
 * waiting group plus the `playing` members' own group.
 *
 * `playing` members are admitted while the batch is still open, so they all
 * share one playback group — the same way a support session groups arrivals
 * during the playback delay.
 */
const playingQueue = (capacity: number, playing: string[], waiting: string[]): AudioBatchQueue => {
  const queue = new AudioBatchQueue(capacity);
  playing.forEach((userId) => joined(queue, userId));
  queue.startPlayback();
  waiting.forEach((userId) => joined(queue, userId));
  return queue;
};

/**
 * Like `playingQueue` but explicitly builds a multi-member playing group: the
 * batch stays open while every member of `group` is admitted, then playback
 * starts so the group is closed for good.
 */
const groupOf = (capacity: number, group: string[]): AudioBatchQueue => {
  const queue = new AudioBatchQueue(capacity);
  group.forEach((userId) => joined(queue, userId));
  queue.startPlayback();
  return queue;
};

describe('AudioBatchQueue', () => {
  it('A: the first arrival starts immediately as its own batch', () => {
    const queue = new AudioBatchQueue(10);
    const result = queue.enqueue('user-1');

    expect(result).toMatchObject({ kind: 'accepted', created: true });
    expect(membersOf(queue.currentBatch())).toEqual(['user-1']);
    expect(queue.pendingCount).toBe(0);
    expect(queue.playbackState).toBe('waiting');
  });

  it('B: arrivals during playback join one new group, never the running one', () => {
    const queue = playingQueue(10, ['first'], ['second']);
    expect(queue.enqueue('third')).toMatchObject({ kind: 'accepted', created: false });
    expect(queue.enqueue('fourth')).toMatchObject({ kind: 'accepted', created: false });

    expect(queue.pendingCount).toBe(1);
    const [pending] = queue.snapshot().pending;
    expect(pending && membersOf(pending)).toEqual(['second', 'third', 'fourth']);
    expect(membersOf(queue.currentBatch())).toEqual(['first']);
  });

  it('C: a member who is already queued is never duplicated', () => {
    const queue = playingQueue(10, ['first'], ['second']);

    expect(queue.enqueue('second')).toEqual({ kind: 'duplicate' });
    expect(queue.enqueue('first')).toEqual({ kind: 'duplicate' });
    expect(queue.snapshot().pending[0]?.members).toHaveLength(1);
  });

  it('D: batches are played strictly FIFO, one at a time', () => {
    const queue = playingQueue(10, ['a'], ['b']);

    expect(queue.advance()).toMatchObject({ kind: 'started' });
    expect(membersOf(queue.currentBatch())).toEqual(['b']);
    // The promoted batch waits for the engine to start its stream.
    expect(queue.playbackState).toBe('waiting');
    queue.startPlayback();
    expect(queue.playbackState).toBe('playing');
    expect(queue.currentBatch()?.open).toBe(false);

    // A later arrival cannot extend the running batch; it opens the next one.
    arrived(queue, 'c');
    expect(queue.advance()).toMatchObject({ kind: 'started' });
    expect(membersOf(queue.currentBatch())).toEqual(['c']);
    queue.startPlayback();
    expect(queue.advance()).toEqual({ kind: 'none' });
    expect(queue.playbackState).toBe('idle');
  });

  it('E1: capacity bounds queued members, including the current group', () => {
    // capacity 4: one playing member + three waiting members fit.
    const queue = playingQueue(4, ['a'], ['b']);
    expect(queue.queuedCount).toBe(2);
    expect(queue.enqueue('c')).toMatchObject({ kind: 'accepted', created: false });
    expect(queue.enqueue('d')).toMatchObject({ kind: 'accepted', created: false });
    expect(queue.queuedCount).toBe(4);
    expect(queue.pendingCount).toBe(1);

    // The fifth member is rejected; nothing changes.
    expect(queue.enqueue('rejected')).toEqual({ kind: 'capacity' });
    expect(queue.queuedCount).toBe(4);
    const [pending] = queue.snapshot().pending;
    expect(pending && membersOf(pending)).toEqual(['b', 'c', 'd']);
  });

  it('E2: duplicates never consume capacity', () => {
    const queue = playingQueue(2, ['a'], ['b']);
    expect(queue.queuedCount).toBe(2);
    // Already queued: reported as duplicate even though the queue is full.
    expect(queue.enqueue('a')).toEqual({ kind: 'duplicate' });
    expect(queue.enqueue('b')).toEqual({ kind: 'duplicate' });
    // A genuinely new member is still rejected.
    expect(queue.enqueue('c')).toEqual({ kind: 'capacity' });
    expect(queue.queuedCount).toBe(2);
  });

  it('F: a member leaving a pending batch is removed; empty batches disappear', () => {
    const queue = playingQueue(10, ['playing'], ['waiting-1']);

    expect(queue.enqueue('waiting-2')).toMatchObject({ kind: 'accepted', created: false });
    expect(queue.removeMember('waiting-1')).toBe('removed-pending');
    expect(membersOf(queue.snapshot().pending[0])).toEqual(['waiting-2']);

    expect(queue.removeMember('waiting-2')).toBe('removed-pending');
    expect(queue.pendingCount).toBe(0);
  });

  it('G: the playing batch continues when a member leaves but others remain', () => {
    const queue = groupOf(10, ['a', 'b']);
    expect(queue.enqueue('c')).toMatchObject({ kind: 'accepted' });

    expect(queue.removeMember('c')).toBe('removed-pending');
    expect(membersOf(queue.currentBatch())).toEqual(['a', 'b']);
    expect(queue.removeMember('a')).toBe('continue');
    expect(queue.removeMember('b')).toBe('stop');
    expect(queue.removeMember('nobody')).toBe('ignored');
  });

  it('H: all members leaving the playing batch stops playback before the next group', () => {
    const queue = groupOf(10, ['a', 'b']);

    expect(queue.removeMember('a')).toBe('continue');
    expect(queue.removeMember('b')).toBe('stop');
    expect(queue.currentBatch()?.members.size).toBe(0);
    expect(queue.advance()).toEqual({ kind: 'none' });
    expect(queue.playbackState).toBe('idle');
  });

  it('I: a departure of an unknown member is ignored', () => {
    const queue = playingQueue(10, ['a'], []);
    expect(queue.removeMember('stranger')).toBe('ignored');
  });

  it('J: reconcile removes everyone no longer present and keeps survivors', () => {
    const queue = playingQueue(10, ['playing'], ['stayed']);

    expect(queue.enqueue('left')).toMatchObject({ kind: 'accepted', created: false });
    const removed = queue.reconcile(new Set(['playing', 'stayed']));
    expect(removed).toEqual(['left']);
    expect(membersOf(queue.snapshot().pending[0])).toEqual(['stayed']);
  });

  it('K: an arrival after completion starts a fresh batch (deterministic boundary)', () => {
    const queue = playingQueue(10, ['a'], []);
    expect(queue.advance()).toEqual({ kind: 'none' });

    const late = queue.enqueue('late');
    expect(late).toMatchObject({ kind: 'accepted', created: true });
    expect(membersOf(queue.currentBatch())).toEqual(['late']);
    expect(queue.pendingCount).toBe(0);
    expect(queue.playbackState).toBe('waiting');
  });

  it('L: clear() drops every pending batch and the current one', () => {
    const queue = playingQueue(10, ['a'], ['b']);
    queue.clear();

    expect(queue.currentBatch()).toBeNull();
    expect(queue.pendingCount).toBe(0);
    expect(queue.playbackState).toBe('idle');
    expect(queue.snapshot().pending).toEqual([]);
  });

  it('keeps insertion order inside a batch and exposes consistent snapshots', () => {
    const queue = playingQueue(10, ['a'], ['b']);
    joined(queue, 'c');

    const snapshot = queue.snapshot();
    expect(snapshot.pending).toHaveLength(1);
    expect(membersOf(snapshot.pending[0])).toEqual(['b', 'c']);
    expect(snapshot.state).toBe('playing');
    expect(snapshot.capacity).toBe(10);
  });

  it('tracks membership for duplicate detection across current and pending', () => {
    const queue = playingQueue(10, ['a'], ['b']);
    queue.advance();

    expect(queue.contains('a')).toBe(false);
    expect(queue.contains('b')).toBe(true);
    expect(queue.contains('ghost')).toBe(false);
  });
});
