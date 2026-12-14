import { beforeEach, expect, it } from 'vitest';
import type { Routine } from '../../types';
import { loadCachedRoutines, recoverLegacyRoutines, saveCachedRoutines } from './localRoutineCache';

const routine = (id: string): Routine => ({
  id, name: id, frequency: '', days: [], focus: '', exercises: [], dayEntries: [], syncPending: true,
});

beforeEach(() => localStorage.clear());

it('only adopts pending entries confirmed by the server and leaves unidentified drafts untouched', () => {
  const key = 'kinetic:v1:routines-local-cache';
  const a = routine('a');
  const b = routine('b');
  const draft = routine('offline');
  localStorage.setItem(key, JSON.stringify([a, b, draft]));
  expect(loadCachedRoutines('B')).toEqual([]);
  expect(recoverLegacyRoutines('B', [b], [])).toEqual([b]);
  expect(loadCachedRoutines('A')).toEqual([]);
  expect(recoverLegacyRoutines('A', [a], [])).toEqual([a]);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual([draft]);
  saveCachedRoutines('B', []);
  expect(loadCachedRoutines('A')).toEqual([a]);
});
