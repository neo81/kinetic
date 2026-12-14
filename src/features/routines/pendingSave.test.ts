import { beforeEach, expect, it, vi } from 'vitest';
import { routinesRepository as repo, selectRoutineAccount } from './repository';
import { syncProcessor, syncQueue } from '../../services/syncQueue';

const api = vi.hoisted(() => ({
  auth: { getUser: async () => ({ data: { user: { id: 'a' } } }) },
  from: vi.fn(),
}));
vi.mock('../../lib/supabase/client', () => ({ supabase: api }));

beforeEach(() => {
  localStorage.clear();
  selectRoutineAccount(null);
  selectRoutineAccount('a');
  syncQueue.setUser(null);
  syncQueue.setUser('a');
  syncProcessor.registerHandler('routine_save', item => repo.handleRoutineSaveSync(item.payload));
  api.from.mockImplementation(() => { throw new Error('Network'); });
});

it('does not publish an intentional draft', async () => {
  await repo.saveRoutine(null, { name: 'draft', days: [1] }, false);
  expect(syncQueue.getCount()).toBe(0);
  expect(api.from).not.toHaveBeenCalled();
});

it('restores the last revision after reload and uses stable ids after a lost response', async () => {
  const ids = new Set<string>();
  let online = false;
  let row: any;
  let day: any;
  api.from.mockImplementation((table: string) => {
    const query = {
      select: () => query,
      eq: () => table === 'routine_days' ? { data: [] } : query,
      order: () => ({ data: [{ ...row, routine_days: [{ ...day, routine_day_exercises: [] }] }] }),
      upsert: (input: any) => {
        if (table === 'routines') {
          ids.add(input.id);
          row = input;
          if (!online) throw new Error('Network');
        } else day = input;
        return query;
      },
      single: () => ({ data: table === 'routines' ? row : day }),
    };
    return query;
  });
  const first = await repo.saveRoutine(null, { name: 'one', days: [1] });
  const last = await repo.saveRoutine(first, { name: 'two', days: [1] });
  expect(syncQueue.getCount()).toBe(1);
  selectRoutineAccount(null);
  syncQueue.setUser(null);
  selectRoutineAccount('a');
  syncQueue.setUser('a');
  online = true;
  const results = await syncProcessor.processQueue();
  expect(results[0].success).toBe(true);
  expect(ids).toEqual(new Set([first.id]));
  expect(day.id).toBe(last.dayEntries![0].id);
  expect(row.name).toBe('two');
  expect(syncQueue.getCount()).toBe(0);
  expect((await repo.list())[0].syncPending).toBe(false);
});

it('keeps a newer edit when a previous retry finishes late', async () => {
  const first = await repo.saveRoutine(null, { name: 'one', days: [] });
  let finish!: () => void;
  syncProcessor.registerHandler('routine_save', () => new Promise(resolve => { finish = resolve; }));
  const sending = syncProcessor.processQueue();
  await repo.saveRoutine(first, { name: 'two', days: [] });
  finish();
  await sending;
  expect(syncQueue.getAll()[0].payload).toMatchObject({ routine: { name: 'two' } });
});
