import { describe, expect, it } from 'vitest';
import { KeyedSerialQueue } from '../../src/core/queue/serial-queue.js';

describe('KeyedSerialQueue', () => {
  it('runs tasks of the same key strictly in order', async () => {
    const queue = new KeyedSerialQueue();
    const order: number[] = [];
    let active = 0;
    let maxActive = 0;

    const tasks = Array.from({ length: 20 }, (_, index) =>
      queue.run('guild', async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 1));
        order.push(index);
        active -= 1;
      }),
    );

    await Promise.all(tasks);
    expect(order).toEqual(Array.from({ length: 20 }, (_, index) => index));
    expect(maxActive).toBe(1);
  });

  it('runs different keys concurrently', async () => {
    const queue = new KeyedSerialQueue();
    const started: string[] = [];
    let releaseA!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseA = resolve;
    });

    const first = queue.run('a', async () => {
      started.push('a');
      await gate;
    });
    const second = queue.run('b', () => {
      started.push('b');
      return Promise.resolve();
    });
    await second;
    expect(started).toEqual(['a', 'b']);
    releaseA();
    await first;
  });

  it('keeps working after a task rejects', async () => {
    const queue = new KeyedSerialQueue();
    await expect(
      queue.run('guild', () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await expect(queue.run('guild', () => Promise.resolve('ok'))).resolves.toBe('ok');
  });

  it('idle() waits for all queued work', async () => {
    const queue = new KeyedSerialQueue();
    let done = false;
    void queue.run('guild', async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      done = true;
    });
    await queue.idle();
    expect(done).toBe(true);
    expect(queue.size()).toBe(0);
  });
});
