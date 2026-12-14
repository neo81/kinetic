import { describe, expect, it, vi } from 'vitest';
import { importRoutineFromJson } from './routineImport';

const api = vi.hoisted(() => ({
  auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
  rpc: vi.fn(),
}));
vi.mock('../lib/supabase/client', () => ({ supabase: api }));

const file = JSON.stringify({
  version: 1, routine: { name: 'Demo', days: [{
    dayType: 'weekday', dayNumber: 1, title: 'Día 1', position: 1,
    exercises: [{ position: 1, exerciseRef: { name: 'Fixture', globalId: 'old', isCustom: true },
      sets: [{ reps: 8, weight: 20, notes: 'Nota anterior' }] }],
  }] },
});

describe('atomic import', () => {
  it('sends one transaction, retries with identical ids and renews them after confirmation', async () => {
    const requests: string[] = [];
    api.rpc.mockImplementation(async (_, args) => {
        requests.push(JSON.stringify(args));
        if (requests.length === 1) return { error: new Error('Network') };
        const entry = args.p_routine.dayEntries[0].exercises[0];
        return { data: { [entry.id]: { id: 'resolved', custom: true, warning: 'customCreated' } } };
      });
    await expect(importRoutineFromJson(file)).rejects.toMatchObject({ code: 'routineSaveFailed' });
    const imported = await importRoutineFromJson(file);
    expect(requests[0]).toEqual(requests[1]);
    expect(api.rpc.mock.calls[0][0]).toBe('import_routine_atomic');
    expect(imported.routine.dayEntries![0].exercises[0]).toMatchObject({
      notes: 'Nota anterior', exerciseId: 'resolved', exercise: { id: 'resolved', isCustom: true },
    });
    expect(imported.warnings).toEqual([{ code: 'customCreated', exerciseName: 'Fixture' }]);
    const another = await importRoutineFromJson(file);
    expect(another.routine.id).not.toEqual(imported.routine.id);
  });

  it('rejects incomplete files before sending writes', async () => {
    api.rpc.mockClear();
    await expect(importRoutineFromJson(file.replace('"sets"', '"missing"')))
      .rejects.toMatchObject({ code: 'invalidRoutineData' });
    expect(api.rpc).not.toHaveBeenCalled();
  });
});
