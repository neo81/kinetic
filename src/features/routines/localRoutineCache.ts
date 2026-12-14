import type { Routine } from '../../types';

const legacyKey = 'kinetic:v1:routines-local-cache';
const cacheKey = (userId: string) => legacyKey + ':' + userId;

const isRoutineLike = (item: unknown): item is Routine => {
  if (!item || typeof item !== 'object') return false;
  const r = item as any;
  if (typeof r.id !== 'string') return false;
  if (!Array.isArray(r.exercises)) return false;
  if (!Array.isArray(r.dayEntries)) return false;
  return true;
};

export const loadCachedRoutines = (userId: string): Routine[] => {
  if (typeof window === 'undefined') {
    return [];
  }

  try {
    const raw = window.localStorage.getItem(cacheKey(userId));
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isRoutineLike) : [];
  } catch (err) {
    console.error('Error cargando cache local:', err);
    return [];
  }
};

// A matching server id is required; never guess the owner of an offline draft.
export function recoverLegacyRoutines(userId: string, remote: Routine[], local: Routine[]): Routine[] {
  let recovered = local;
  try {
    const raw = localStorage.getItem(legacyKey);
    if (!raw) return local;
    const legacy: unknown = JSON.parse(raw);
    if (!Array.isArray(legacy)) return local;
    const owned = new Set(remote.map(routine => routine.id));
    const known = new Set(local.map(routine => routine.id));
    const pending = legacy.filter(isRoutineLike).filter(routine =>
      routine.syncPending && owned.has(routine.id) && !known.has(routine.id));
    if (!pending.length) return local;
    const result = [...local, ...pending];
    localStorage.setItem(cacheKey(userId), JSON.stringify(result));
    recovered = result;
    if (localStorage.getItem(legacyKey) === raw) {
      const remaining = legacy.filter(entry => !pending.includes(entry));
      localStorage.setItem(legacyKey, JSON.stringify(remaining));
    }
    return result;
  } catch {
    // Leave the previous key intact on failure, and try again on the next sync.
    return recovered;
  }
}

export const saveCachedRoutines = (userId: string, routines: Routine[]): void => {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(cacheKey(userId), JSON.stringify(routines));
  } catch (error) {
    console.warn('No se pudo guardar la cache local de rutinas:', error);
  }
};
