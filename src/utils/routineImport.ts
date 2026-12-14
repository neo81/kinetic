/**
 * routineImport.ts
 * Parsea un payload .kinetic.json, resuelve los IDs de ejercicios contra
 * la BD del importador y persiste la rutina como nueva (nuevos UUIDs siempre).
 *
 * Estrategia de resolución:
 *  - Ejercicio global (isCustom=false):
 *      1. Buscar por globalId en exercises WHERE user_id IS NULL
 *      2. Si no → buscar por name (case-insensitive)
 *      3. Si no → insertar copia como ejercicio custom del importador
 *  - Ejercicio custom (isCustom=true):
 *      1. Buscar en exercises del importador por name (case-insensitive)
 *      2. Si no → insertar nueva copia como ejercicio custom del importador
 */

import { catalogRequest } from '../app/recentRequests';
import type { Json } from '../lib/supabase/database.types';
import { supabase } from '../lib/supabase/client';
import type { Routine, RoutineDay, RoutineDayExercise, Exercise, ExerciseSet } from '../types';
import type { RoutineExportPayload, RoutineExportExercise } from './routineExport';

// ─── Tipos ────────────────────────────────────────────────────────────────────

export interface ImportResult {
  routine: Routine;
  warnings: RoutineImportWarning[];
}

export type RoutineImportWarning = {
  code: 'matchedByName' | 'customReused' | 'customCreated';
  exerciseName: string;
};

export type RoutineImportErrorCode =
  | 'invalidJson'
  | 'invalidFormat'
  | 'unsupportedVersion'
  | 'invalidRoutineData'
  | 'noConnection'
  | 'muscleGroupMissing'
  | 'customCreateFailed'
  | 'noSession'
  | 'routineSaveFailed'
  | 'daySaveFailed'
  | 'exerciseSaveFailed'
  | 'setsSaveFailed'
  | 'authenticationRequired';

export class RoutineImportError extends Error {
  constructor(
    readonly code: RoutineImportErrorCode,
    readonly context: { exerciseName?: string; dayTitle?: string; version?: string } = {},
  ) {
    super(code);
    this.name = 'RoutineImportError';
  }
}

// ─── Validación del payload ───────────────────────────────────────────────────

export function parseAndValidatePayload(jsonText: string): RoutineExportPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new RoutineImportError('invalidJson');
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new RoutineImportError('invalidFormat');
  }

  const p = parsed as Record<string, unknown>;

  if (p['version'] !== 1) {
    throw new RoutineImportError('unsupportedVersion', { version: String(p['version']) });
  }

  const routine = p.routine as RoutineExportPayload['routine'];
  if (!routine || typeof routine.name !== 'string' || !routine.name.trim() ||
      !Array.isArray(routine.days) || routine.days.some(day =>
        !Array.isArray(day?.exercises) || day.exercises.some(entry =>
          typeof entry?.exerciseRef?.name !== 'string' || !entry.exerciseRef.name.trim() ||
          !Array.isArray(entry.sets) || entry.sets.some(set => !set || typeof set !== 'object')))) {
    throw new RoutineImportError('invalidRoutineData');
  }

  return parsed as RoutineExportPayload;
}

export function resolveImportedExerciseNote(exportExercise: RoutineExportExercise): string | null {
  const legacySetNote = exportExercise.sets
    .map((set) => set.notes?.trim())
    .find((note): note is string => !!note);

  return exportExercise.notes?.trim() || legacySetNote || null;
}

// ─── Resolución de ejercicios ─────────────────────────────────────────────────

function buildRoutineFromPayload(payload: RoutineExportPayload, nextId: () => string): Routine {
  const routineId = nextId();
  const dayEntries: RoutineDay[] = [];

  for (const exportDay of payload.routine.days) {
    const dayId = nextId();
    const exercises: RoutineDayExercise[] = exportDay.exercises.map(exportExercise => {
      const resolvedExerciseId = exportExercise.exerciseRef.globalId;
      const sets: ExerciseSet[] = exportExercise.sets.map((s, index) => ({
        setNumber: s.setNumber ?? index + 1,
        reps: (s as any).targetType === 'failure' ? null : (s.reps ?? 0),
        weight: s.weight ?? null,
        durationMinutes: s.durationMinutes ?? undefined,
        durationSeconds: s.durationSeconds ?? undefined,
        targetType: ((s as any).targetType ?? 'fixed_reps') as any,
      }));

      // Compatibilidad con archivos v1 antiguos, que repetían la misma nota
      // dentro de cada serie en lugar de guardarla en el ejercicio de la rutina.
      const exerciseNote = resolveImportedExerciseNote(exportExercise);

      const exercise: Exercise = {
        id: resolvedExerciseId,
        name: exportExercise.exerciseRef.name,
        muscleGroup: exportExercise.exerciseRef.muscleGroupCode,
        muscleGroupCode: exportExercise.exerciseRef.muscleGroupCode,
        imageKey: exportExercise.exerciseRef.imageKey,
        description: exportExercise.exerciseRef.description,
        equipment: exportExercise.exerciseRef.equipment,
        measureUnit: (exportExercise.measureUnit as any) ?? 'kg',
        loadType: ((exportExercise as any).loadType ?? 'external') as any,
        sets,
        notes: exerciseNote ?? undefined,
        isCustom: exportExercise.exerciseRef.isCustom,
      };

      return {
        id: nextId(),
        exerciseId: resolvedExerciseId,
        exercise,
        position: exportExercise.position,
        restSeconds: exportExercise.restSeconds ?? null,
        notes: exerciseNote,
      };
    });

    dayEntries.push({
      id: dayId,
      dayType: exportDay.dayType,
      dayNumber: exportDay.dayNumber,
      title: exportDay.title,
      position: exportDay.position,
      exercises,
    });
  }

  // Reconstruir campos derivados (days[], frequency, focus, exercises[])
  const weekdayNumbers = dayEntries
    .filter((d) => d.dayType === 'weekday' && d.dayNumber !== null)
    .map((d) => d.dayNumber as number);

  const frequency = `${Math.max(weekdayNumbers.length, 1)} vez${weekdayNumbers.length === 1 ? '' : 'es'} / semana`;
  const focusDay = dayEntries.find((d) => d.dayType === 'core') ?? dayEntries[0];
  const allExercises = dayEntries.flatMap((d) => d.exercises.map((e) => e.exercise));

  const routine: Routine = {
    id: routineId,
    name: payload.routine.name,
    notes: payload.routine.notes ?? undefined,
    frequency,
    days: weekdayNumbers.sort((a, b) => a - b),
    focus: focusDay?.title ?? '',
    exercises: allExercises,
    dayEntries,
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    syncPending: false,
  };

  return routine;
}

// ─── Persistencia en Supabase ─────────────────────────────────────────────────

// Keep only random ids, never the file or its notes. A retry after a lost
// response reuses the same hierarchy; a confirmed new import gets fresh ids.
const pendingIds = new Map<string, string[]>();

export async function importRoutineFromJson(jsonText: string): Promise<ImportResult> {
  if (!supabase) {
    throw new RoutineImportError('noConnection');
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new RoutineImportError('authenticationRequired');
  }

  const payload = parseAndValidatePayload(jsonText);
  const warnings: RoutineImportWarning[] = [];

  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(jsonText));
  const key = 'kinetic:import:' + user.id + ':' + Array.from(new Uint8Array(hash)).join('-');
  let ids = pendingIds.get(key) ?? [];
  try {
    const cached = sessionStorage.getItem(key);
    if (cached) ids = JSON.parse(cached);
  } catch { /* In-memory fallback */ }
  let index = 0;
  const routine = buildRoutineFromPayload(payload, () => ids[index++] ??= crypto.randomUUID());
  pendingIds.set(key, ids);
  try { sessionStorage.setItem(key, JSON.stringify(ids)); } catch { /* In-memory fallback */ }

  const { data, error } = await supabase.rpc('import_routine_atomic', {
    p_owner: user.id,
    p_routine: { id: routine.id, name: routine.name, notes: routine.notes, dayEntries: routine.dayEntries } as unknown as Json,
  });
  if (error || !data) throw new RoutineImportError('routineSaveFailed');
  const resolved = data as Record<string, { id: string; custom: boolean; warning?: RoutineImportWarning['code'] }>;
  for (const day of routine.dayEntries ?? []) {
    for (const entry of day.exercises) {
      const match = resolved[entry.id];
      if (!match?.id) throw new RoutineImportError('routineSaveFailed');
      entry.exerciseId = entry.exercise.id = match.id;
      entry.exercise.isCustom = match.custom;
      if (match.warning) warnings.push({ code: match.warning, exerciseName: entry.exercise.name });
    }
  }
  catalogRequest.clear();
  pendingIds.delete(key);
  try { sessionStorage.removeItem(key); } catch { /* Storage unavailable */ }

  return { routine, warnings };
}
