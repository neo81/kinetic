import { afterEach, expect, it, vi } from 'vitest';
import { recentRequest } from './recentRequests';

afterEach(() => { vi.useRealTimers(); });

it('shares an in-flight request and expires the result after resolution', async () => {
  vi.useFakeTimers();
  const cache = recentRequest<number>(100);
  const fetcher = vi.fn(async () => 1);
  const first = cache.read('a', fetcher);
  vi.advanceTimersByTime(200);
  expect(cache.read('a', fetcher)).toBe(first);
  await first;
  expect(cache.read('a', fetcher)).toBe(first);
  vi.advanceTimersByTime(100);
  expect(cache.read('a', fetcher)).not.toBe(first);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('isolates accounts and ignores results invalidated during a save', async () => {
  const cache = recentRequest<number>(1000);
  await cache.read('a', async () => 1);
  expect(await cache.read('b', async () => 2)).toBe(2);
  cache.clear();
  const old = cache.read('b', async () => 3);
  cache.clear();
  const fresh = cache.read('b', async () => 4);
  await old;
  expect(await cache.read('b', async () => 5)).toBe(4);
  expect(await fresh).toBe(4);
});

it('retries after failure and never caches anonymous requests', async () => {
  const cache = recentRequest<number>(1000);
  await expect(cache.read('a', async () => { throw Error('offline'); })).rejects.toThrow('offline');
  expect(await cache.read('a', async () => 1)).toBe(1);
  await cache.read('', async () => 2);
  expect(await cache.read('', async () => 3)).toBe(3);
});
