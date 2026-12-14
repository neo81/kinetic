import type { DashboardData, Exercise } from '../types';

// One entry per resource, memory only. Invalidation also detaches in-flight work.
export function recentRequest<T>(ttlMs: number) {
  let entry: { userId: string; expires: number; request: Promise<T> } | undefined;
  return {
    clear() { entry = undefined; },
    read(userId: string, fetcher: () => Promise<T>) {
      if (!userId) return fetcher();
      if (entry?.userId === userId && entry.expires > Date.now()) return entry.request;
      const request = fetcher();
      entry = { userId, request, expires: Infinity };
      request.then(() => {
        if (entry?.request === request) entry.expires = Date.now() + ttlMs;
      }, () => {
        if (entry?.request === request) entry = undefined;
      });
      return request;
    },
  };
}

export const dashboardRequest = recentRequest<DashboardData>(30_000);
export const catalogRequest = recentRequest<(Exercise & { aliases?: string[]; muscleGroupCode: string })[]>(60_000);
