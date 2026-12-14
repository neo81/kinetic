import { externalVolume, percentageChange as calculatePercentageChange } from '../../utils/trainingMetrics';
import { dashboardRequest } from '../../app/recentRequests';
import { supabase } from '../../lib/supabase/client';
import { getCachedSessionHistory } from './sessionHistoryCache';
import { dashboardHistoryStart, HISTORY_PAGE_SIZE } from './historyWindow';
import type { Database } from '../../lib/supabase/database.types';
import type { Exercise, Routine, CompletedSession, UserGoals, WeeklyStats, DashboardData, SessionWeightProgression } from '../../types';
import { mapSupabaseErrorCode, RoutineRepositoryError } from './errors';
import { loadCachedRoutines, recoverLegacyRoutines, saveCachedRoutines } from './localRoutineCache';
import { reorderRoutineDayExercises } from './reorderExercises';
import { syncQueue } from '../../services/syncQueue';
import { applyWeightProgressionsToRoutine } from '../../services/sessionCompletion/weightProgression';

type RoutineRow = Database['public']['Tables']['routines']['Row'];
type RoutineDayRow = Database['public']['Tables']['routine_days']['Row'];
type RoutineDayExerciseRow = Database['public']['Tables']['routine_day_exercises']['Row'];
type ExerciseRow = Database['public']['Tables']['exercises']['Row'];
type MuscleGroupRow = Database['public']['Tables']['muscle_groups']['Row'];
type ExerciseSetRow = Database['public']['Tables']['exercise_sets']['Row'];

type RoutineQueryRow = RoutineRow & {
  routine_days?: Array<
    RoutineDayRow & {
      routine_day_exercises?: Array<
        RoutineDayExerciseRow & {
          exercises?: (ExerciseRow & {
            muscle_groups?: MuscleGroupRow | null;
          }) | null;
          exercise_sets?: ExerciseSetRow[];
        }
      >;
    }
  >;
};

type SaveRoutineInput = {
  name: string;
  days: number[];
  focus?: string;
  notes?: string;
};

type RoutineDayInput = {
  id?: string;
  dayType: 'core' | 'weekday';
  dayNumber: number | null;
  title: string;
  position: number;
  exercises: Routine['dayEntries'][number]['exercises'];
};

type RepositoryNotice = {
  level: 'warning';
  code: 'partialSync' | 'localSave';
};

let localRoutines: Routine[] = [];
let lastRepositoryNotice: RepositoryNotice | null = null;

const setRepositoryNotice = (notice: RepositoryNotice) => {
  lastRepositoryNotice = notice;
};

export const consumeRoutinesRepositoryNotice = (): RepositoryNotice | null => {
  const notice = lastRepositoryNotice;
  lastRepositoryNotice = null;
  return notice;
};

// Invalidate pending async results even for an A → B → A transition.
let routineOwner: string | null = null;
let generation = 0;

export const selectRoutineAccount = (userId: string | null) => {
  if (routineOwner === userId) return;
  generation++;
  routineOwner = userId;
  localRoutines = [];
  lastRepositoryNotice = null;
};

const checkAccount = (scope: number) => {
  if (scope !== generation || !routineOwner) {
    throw new RoutineRepositoryError('SUPABASE_AUTH', 'La cuenta activa cambió.');
  }
};

type PendingSave = { operation: 'save'; routine: Routine };
const pendingSaves = () => syncQueue.getAll().filter(item =>
  item.type === 'routine_save' && (item.payload as PendingSave)?.operation === 'save');
const pendingSave = (id: string) => pendingSaves().find(item => (item.payload as PendingSave).routine.id === id);
const queueSave = (routine: Routine) => {
  const previous = pendingSave(routine.id);
  const payload: PendingSave = { operation: 'save', routine };
  if (previous) {
    syncQueue.update(previous.id, { payload, attemptCount: 0, nextRetryAt: undefined, error: undefined });
  } else {
    syncQueue.add({ type: 'routine_save', priority: 'normal', payload, createdAt: Date.now(), attemptCount: 0 });
  }
};

const savedListeners = new Set<(routine: Routine) => void>();
export function onRoutineSynced(listener: (routine: Routine) => void) {
  savedListeners.add(listener);
  return () => { savedListeners.delete(listener); };
}

const ensureHydratedFromStorage = () => {
  if (localRoutines.length > 0) {
    return;
  }
  const cached = routineOwner ? loadCachedRoutines(routineOwner) : [];
  const queued = pendingSaves().map(item => (item.payload as PendingSave).routine);
  localRoutines = [...queued, ...cached.filter(row => !queued.some(q => q.id === row.id))];
};

const commitLocalRoutines = (next: Routine[], confirmedId?: string) => {
  for (const entry of pendingSaves()) {
    const previous = (entry.payload as PendingSave).routine;
    if (previous.id === confirmedId) continue;
    const updated = next.find(row => row.id === previous.id);
    if (updated?.syncPending && updated !== previous) queueSave(updated);
  }
  localRoutines = next;
  if (routineOwner) saveCachedRoutines(routineOwner, localRoutines);
};

const normalizeExerciseNote = (notes: string): string | null => notes.trim() || null;

const applyExerciseNote = (
  routine: Routine,
  routineDayId: string,
  exerciseInstanceId: string,
  notes: string | null,
): Routine => applyRoutineDerivedFields({
  ...routine,
  dayEntries: (routine.dayEntries ?? []).map((day) => (
    day.id !== routineDayId
      ? day
      : {
          ...day,
          exercises: day.exercises.map((item) => (
            item.id !== exerciseInstanceId
              ? item
              : {
                  ...item,
                  notes,
                  exercise: {
                    ...item.exercise,
                    notes: notes ?? undefined,
                  },
                }
          )),
        }
  )),
  updatedAt: new Date().toISOString(),
});

const enqueueExerciseNoteSync = (
  routineId: string,
  routineDayId: string,
  exerciseInstanceId: string,
  notes: string | null,
) => {
  for (const item of syncQueue.getAll()) {
    if (item.type !== 'routine_save' || !item.payload || typeof item.payload !== 'object') continue;
    const payload = item.payload as { operation?: unknown; exerciseInstanceId?: unknown };
    if (payload.operation === 'exercise_notes' && payload.exerciseInstanceId === exerciseInstanceId) {
      syncQueue.remove(item.id);
    }
  }

  syncQueue.add({
    type: 'routine_save',
    priority: 'normal',
    payload: {
      operation: 'exercise_notes',
      routineId,
      routineDayId,
      exerciseInstanceId,
      notes,
    },
    createdAt: Date.now(),
    attemptCount: 0,
  });
};

const mergeRemoteWithPendingLocal = (remote: Routine[], previousLocal: Routine[]): Routine[] => {
  const byId = new Map<string, Routine>();
  for (const routine of remote) {
    byId.set(routine.id, routine);
  }
  for (const routine of previousLocal) {
    if (routine.syncPending) {
      byId.set(routine.id, routine);
    }
  }

  // Keep optimistic weight progressions visible while their completed session
  // is waiting in the durable offline queue. Once the queue item succeeds, the
  // same values already exist remotely and this guard becomes a no-op.
  for (const item of syncQueue.getAll()) {
    if (item.type === 'routine_save' && item.payload && typeof item.payload === 'object') {
      const payload = item.payload as {
        operation?: unknown;
        routineId?: unknown;
        routineDayId?: unknown;
        exerciseInstanceId?: unknown;
        notes?: unknown;
      };
      if (
        payload.operation === 'exercise_notes'
        && typeof payload.routineId === 'string'
        && typeof payload.routineDayId === 'string'
        && typeof payload.exerciseInstanceId === 'string'
        && (typeof payload.notes === 'string' || payload.notes === null)
      ) {
        const routine = byId.get(payload.routineId);
        if (routine) {
          const queuedNotes = payload.notes as string | null;
          byId.set(
            payload.routineId,
            applyExerciseNote(
              routine,
              payload.routineDayId,
              payload.exerciseInstanceId,
              queuedNotes,
            ),
          );
        }
      }
      continue;
    }

    if (item.type !== 'session_end' || !item.payload || typeof item.payload !== 'object') continue;

    const payload = item.payload as {
      routineId?: unknown;
      weightProgressions?: unknown;
    };
    if (typeof payload.routineId !== 'string' || !Array.isArray(payload.weightProgressions)) continue;

    const progressions = payload.weightProgressions.filter(
      (progression): progression is SessionWeightProgression => (
        !!progression
        && typeof progression === 'object'
        && typeof progression.routineDayExerciseId === 'string'
        && typeof progression.previousWeight === 'number'
        && typeof progression.newWeight === 'number'
      ),
    );
    const routine = byId.get(payload.routineId);
    if (routine && progressions.length > 0) {
      byId.set(payload.routineId, applyWeightProgressionsToRoutine(routine, progressions));
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    if (!!a.syncPending !== !!b.syncPending) {
      return a.syncPending ? -1 : 1;
    }
    const ta = a.updatedAt ? Date.parse(a.updatedAt) : 0;
    const tb = b.updatedAt ? Date.parse(b.updatedAt) : 0;
    return tb - ta;
  });
};

const buildFrequencyLabel = (days: number[]) =>
  `${Math.max(days.length, 1)} vez${days.length === 1 ? '' : 'es'} / semana`;

const flattenRoutineExercises = (routine: Routine) =>
  (routine.dayEntries ?? []).flatMap((day) => day.exercises.map((entry) => entry.exercise));

const normalizeDayExercises = (exercises: Routine['dayEntries'][number]['exercises']) =>
  exercises.map((item, index) => ({
    ...item,
    position: index + 1,
  }));

const normalizeRoutineDayEntries = (dayEntries: Routine['dayEntries'] = []) => {
  const sorted = [...dayEntries].sort((left, right) => left.position - right.position);
  const coreDays = sorted
    .filter((day) => day.dayType === 'core')
    .map((day) => ({
      ...day,
      position: 0,
      title: day.title || 'Core',
      exercises: normalizeDayExercises(day.exercises),
    }));

  const weekdayDays = sorted
    .filter((day) => day.dayType === 'weekday')
    .sort((left, right) => (left.dayNumber ?? 0) - (right.dayNumber ?? 0))
    .map((day, index) => ({
      ...day,
      position: index + 1,
      title: day.title || `Día ${day.dayNumber}`,
      exercises: normalizeDayExercises(day.exercises),
    }));

  return [...coreDays, ...weekdayDays];
};

const applyRoutineDerivedFields = (routine: Routine): Routine => {
  const dayEntries = normalizeRoutineDayEntries(routine.dayEntries);
  const weekdayDays = dayEntries.filter((day) => day.dayType === 'weekday');

  return {
    ...routine,
    dayEntries,
    days: weekdayDays
      .map((day) => day.dayNumber)
      .filter((dayNumber): dayNumber is number => typeof dayNumber === 'number'),
    frequency: buildFrequencyLabel(
      weekdayDays
        .map((day) => day.dayNumber)
        .filter((dayNumber): dayNumber is number => typeof dayNumber === 'number'),
    ),
    focus: dayEntries.find((day) => day.dayType === 'core')?.title || weekdayDays[0]?.title || '',
    exercises: dayEntries.flatMap((day) => day.exercises.map((entry) => entry.exercise)),
  };
};

const buildRoutineDayInputs = (
  currentRoutine: Routine | null,
  input: SaveRoutineInput,
): RoutineDayInput[] => {
  const sortedDays = [...input.days].sort((left, right) => left - right);
  const currentDayEntries = currentRoutine?.dayEntries ?? [];
  const currentCoreDay = currentDayEntries.find((day) => day.dayType === 'core');
  const shouldIncludeCore = !!currentCoreDay || input.focus?.toLowerCase() === 'dia core';

  return [
    ...(shouldIncludeCore
      ? [
          {
            id: currentCoreDay?.id,
            dayType: 'core' as const,
            dayNumber: null,
            title: currentCoreDay?.title || 'Core',
            position: 0,
            exercises: currentCoreDay?.exercises ?? [],
          },
        ]
      : []),
    ...sortedDays.map((dayNumber, index) => {
      const existingDay = currentDayEntries.find(
        (day) => day.dayType === 'weekday' && day.dayNumber === dayNumber,
      );

      return {
        id: existingDay?.id,
        dayType: 'weekday' as const,
        dayNumber,
        title: existingDay?.title || `Día ${dayNumber}`,
        position: index + 1,
        exercises: existingDay?.exercises ?? [],
      };
    }),
  ];
};

const buildRoutineFallback = (
  currentRoutine: Routine | null,
  input: SaveRoutineInput,
): Routine => {
  const dayEntries = buildRoutineDayInputs(currentRoutine, input).map((day) => ({
    id: day.id ?? crypto.randomUUID(),
    dayType: day.dayType,
    dayNumber: day.dayNumber,
    title: day.title,
    position: day.position,
    exercises: day.exercises,
  }));

  const routine: Routine = currentRoutine
    ? {
        ...currentRoutine,
        name: input.name,
        days: [...input.days].sort((left, right) => left - right),
        focus: input.focus || currentRoutine.focus,
        frequency: buildFrequencyLabel(input.days),
        notes: input.notes,
        syncPending: true,
        dayEntries,
        updatedAt: new Date().toISOString(),
      }
    : {
        id: crypto.randomUUID(),
        name: input.name,
        frequency: buildFrequencyLabel(input.days),
        days: [...input.days].sort((left, right) => left - right),
        focus: input.focus || '',
        exercises: [],
        notes: input.notes,
        syncPending: true,
        dayEntries,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

  return applyRoutineDerivedFields(routine);
};

const mapExercise = (
  routineExercise: RoutineDayExerciseRow & {
    exercises?: (ExerciseRow & { muscle_groups?: MuscleGroupRow | null }) | null;
    exercise_sets?: ExerciseSetRow[];
  },
): Exercise => ({
  id: routineExercise.exercises?.id || routineExercise.exercise_id,
  name: routineExercise.exercises?.name || 'Ejercicio sin nombre',
  nameEn: routineExercise.exercises?.name_en ?? undefined,
  description: routineExercise.exercises?.description ?? undefined,
  descriptionEn: routineExercise.exercises?.description_en ?? undefined,
  muscleGroup: routineExercise.exercises?.muscle_groups?.name || '',
  muscleGroupCode: routineExercise.exercises?.muscle_groups?.code || undefined,
  imageKey: routineExercise.exercises?.image_key ?? undefined,
  equipment: routineExercise.exercises?.equipment ?? undefined,
  isCustom: !!routineExercise.exercises?.user_id,
  measureUnit: (routineExercise as any).measure_unit || 'kg',
  loadType: (routineExercise as any).load_type || 'external',
  sets:
    routineExercise.exercise_sets?.map((set) => ({
      setNumber: set.set_number,
      reps: set.reps === null ? null : Number(set.reps),
      weight: set.weight === null ? null : Number(set.weight),
      durationMinutes: Number(set.duration_minutes ?? 0),
      durationSeconds: Number(set.duration_seconds ?? 0),
      targetType: (set as any).target_type || 'fixed_reps',
    })) ?? [],
  notes: routineExercise.notes ?? undefined,
});

const mapRoutine = (row: RoutineQueryRow): Routine => {
  const routineDays = (row.routine_days ?? []).sort((left, right) => left.position - right.position);
  const weekdayNumbers = routineDays
    .filter((day) => day.day_type === 'weekday' && typeof day.day_number === 'number')
    .map((day) => day.day_number as number);

  const flattenedExercises = routineDays.flatMap((day) =>
    (day.routine_day_exercises ?? [])
      .sort((left, right) => left.position - right.position)
      .map(mapExercise),
  );

  return {
    id: row.id,
    name: row.name,
    frequency: buildFrequencyLabel(weekdayNumbers),
    days: weekdayNumbers,
    focus: routineDays[0]?.title || '',
    exercises: flattenedExercises,
    notes: row.notes ?? undefined,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    dayEntries: routineDays.map((day) => ({
      id: day.id,
      dayType: day.day_type === 'core' ? 'core' : 'weekday',
      dayNumber: day.day_number,
      title:
        day.title ||
        (day.day_type === 'core'
          ? 'Core'
          : `Día ${day.day_number}`),
      position: day.position,
      exercises: (day.routine_day_exercises ?? [])
        .sort((left, right) => left.position - right.position)
        .map((routineExercise) => ({
          id: routineExercise.id,
          exerciseId: routineExercise.exercise_id,
          exercise: mapExercise(routineExercise),
          position: routineExercise.position,
          restSeconds: routineExercise.rest_seconds,
          notes: routineExercise.notes,
        })),
    })),
    syncPending: false,
  };
};

const syncExerciseSets = async (
  routineDayExerciseId: string,
  sets: Exercise['sets'],
) => {
  if (!supabase) {
    return;
  }

  if (sets.length === 0) {
    const { error: deleteSetsError } = await supabase
      .from('exercise_sets')
      .delete()
      .eq('routine_day_exercise_id', routineDayExerciseId);

    if (deleteSetsError) {
      throw new RoutineRepositoryError(
        mapSupabaseErrorCode(deleteSetsError.message),
        'No se pudieron actualizar las series del ejercicio.',
        { cause: deleteSetsError },
      );
    }
    return;
  }

  const setRows: Database['public']['Tables']['exercise_sets']['Insert'][] = sets.map((set, index) => ({
    routine_day_exercise_id: routineDayExerciseId,
    set_number: index + 1,
    reps: set.reps,
    weight: set.weight,
    duration_minutes: set.durationMinutes ?? null,
    duration_seconds: set.durationSeconds ?? null,
    target_type: set.targetType ?? 'fixed_reps',
  }));

  const { error: upsertSetsError } = await supabase
    .from('exercise_sets')
    .upsert(setRows, {
      onConflict: 'routine_day_exercise_id,set_number',
    });

  if (upsertSetsError) {
    throw new RoutineRepositoryError(
      mapSupabaseErrorCode(upsertSetsError.message),
      'No se pudieron guardar las series del ejercicio.',
      { cause: upsertSetsError },
    );
  }

  const { error: deleteExtraSetsError } = await supabase
    .from('exercise_sets')
    .delete()
    .eq('routine_day_exercise_id', routineDayExerciseId)
    .gt('set_number', sets.length);

  if (deleteExtraSetsError) {
    throw new RoutineRepositoryError(
      mapSupabaseErrorCode(deleteExtraSetsError.message),
      'No se pudieron quitar las series sobrantes del ejercicio.',
      { cause: deleteExtraSetsError },
    );
  }
};

const syncRoutineDayExercises = async (
  routineDayId: string,
  exercises: Routine['dayEntries'][number]['exercises'],
) => {
  if (!supabase) {
    return;
  }

  const { data: existingRows, error: existingRowsError } = await supabase
    .from('routine_day_exercises')
    .select('id')
    .eq('routine_day_id', routineDayId);

  if (existingRowsError) {
    throw new RoutineRepositoryError(
      mapSupabaseErrorCode(existingRowsError.message),
      'No se pudieron cargar los ejercicios del día.',
      { cause: existingRowsError },
    );
  }

  const desiredIds = new Set(exercises.map((item) => item.id));
  const removableIds = (existingRows ?? [])
    .map((row) => row.id)
    .filter((id) => !desiredIds.has(id));

  if (removableIds.length > 0) {
    const { error: deleteRowsError } = await supabase
      .from('routine_day_exercises')
      .delete()
      .in('id', removableIds);

    if (deleteRowsError) {
      throw new RoutineRepositoryError(
        mapSupabaseErrorCode(deleteRowsError.message),
        'No se pudieron quitar ejercicios eliminados del día.',
        { cause: deleteRowsError },
      );
    }
  }

  for (const [index, item] of exercises.entries()) {
    const payload: Database['public']['Tables']['routine_day_exercises']['Insert'] = {
      id: item.id,
      routine_day_id: routineDayId,
      exercise_id: item.exerciseId,
      position: index + 1,
      rest_seconds: item.restSeconds ?? null,
      notes: item.notes ?? item.exercise.notes ?? null,
      measure_unit: (item.exercise.measureUnit ?? 'kg') as any,
      load_type: (item.exercise.loadType ?? 'external') as any,
    };

    const { data: savedRow, error: upsertRowError } = await supabase
      .from('routine_day_exercises')
      .upsert(payload)
      .select('id')
      .single();

    if (upsertRowError || !savedRow) {
      throw new RoutineRepositoryError(
        mapSupabaseErrorCode(upsertRowError?.message),
        'No se pudo guardar un ejercicio del día.',
        { cause: upsertRowError ?? undefined },
      );
    }

    await syncExerciseSets(savedRow.id, item.exercise.sets);
  }
};

const listSupabaseRoutines = async (): Promise<Routine[] | null> => {
  if (!supabase) {
    return null;
  }

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError) {
    throw new RoutineRepositoryError(
      'SUPABASE_AUTH',
      'No se pudo validar la sesión del usuario.',
      { cause: userError },
    );
  }

  if (!user || user.id !== routineOwner) {
    throw new RoutineRepositoryError('SUPABASE_AUTH', 'La cuenta activa cambió.');
  }

  const { data, error } = await supabase
    .from('routines')
    .select(
      `
        id,
        user_id,
        name,
        notes,
        is_active,
        created_at,
        updated_at,
        routine_days (
          id,
          routine_id,
          day_type,
          day_number,
          title,
          position,
          created_at,
          routine_day_exercises (
            id,
            routine_day_id,
            exercise_id,
            position,
            rest_seconds,
            notes,
            measure_unit,
            load_type,
            created_at,
            exercises (
              id,
              name,
              name_en,
              description,
              description_en,
              muscle_group_id,
              equipment,
              image_key,
              user_id,
              is_active,
              created_at,
              muscle_groups (
                id,
                code,
                name,
                body_side,
                sort_order
              )
            ),
            exercise_sets (
              id,
              routine_day_exercise_id,
              set_number,
              reps,
              weight,
              duration_minutes,
              duration_seconds,
              target_type,
              created_at
            )
          )
        )
      `,
    )
    .eq('user_id', user.id)
    .order('updated_at', { ascending: false });

  if (error) {
    console.error('Error al cargar rutinas desde Supabase:', error.message);
    throw new RoutineRepositoryError(
      mapSupabaseErrorCode(error.message),
      'No se pudieron cargar las rutinas remotas.',
      { cause: error },
    );
  }

  return (data as unknown as RoutineQueryRow[]).map(mapRoutine);
};

const saveSupabaseRoutine = async (
  currentRoutine: Routine | null,
  input: SaveRoutineInput,
): Promise<Routine | null> => {
  if (!supabase) {
    return null;
  }

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError) {
    throw new RoutineRepositoryError(
      'SUPABASE_AUTH',
      'No se pudo validar la sesión del usuario.',
      { cause: userError },
    );
  }

  if (!user || user.id !== routineOwner) {
    throw new RoutineRepositoryError('SUPABASE_AUTH', 'La cuenta activa cambió.');
  }

  const routinePayload = {
    user_id: user.id,
    name: input.name,
    notes: input.notes ?? null,
  };

  const upsertPayload = currentRoutine
    ? { ...routinePayload, id: currentRoutine.id }
    : routinePayload;

  const { data: routineRow, error: routineError } = await supabase
    .from('routines')
    .upsert(upsertPayload)
    .select('id, user_id, name, notes, is_active, created_at, updated_at')
    .single();

  if (routineError || !routineRow) {
    console.error('Error al guardar rutina en Supabase:', routineError?.message);
    throw new RoutineRepositoryError(
      mapSupabaseErrorCode(routineError?.message),
      'No se pudo guardar la rutina en el servidor.',
      { cause: routineError ?? undefined },
    );
  }

  const routineId = routineRow.id;
  const desiredDays = buildRoutineDayInputs(currentRoutine, input);

  const { data: existingDays, error: existingDaysError } = await supabase
    .from('routine_days')
    .select('id')
    .eq('routine_id', routineId);

  if (existingDaysError) {
    throw new RoutineRepositoryError(
      mapSupabaseErrorCode(existingDaysError.message),
      'No se pudieron cargar los días actuales de la rutina.',
      { cause: existingDaysError },
    );
  }

  const desiredDayIds = new Set(desiredDays.flatMap((day) => (day.id ? [day.id] : [])));
  const removableDayIds = (existingDays ?? [])
    .map((day) => day.id)
    .filter((id) => !desiredDayIds.has(id));

  if (removableDayIds.length > 0) {
    const { error: deleteDaysError } = await supabase.from('routine_days').delete().in('id', removableDayIds);
    if (deleteDaysError) {
      throw new RoutineRepositoryError(
        mapSupabaseErrorCode(deleteDaysError.message),
        'No se pudieron eliminar los días quitados de la rutina.',
        { cause: deleteDaysError },
      );
    }
  }

  for (const day of desiredDays) {
    const dayPayload: Database['public']['Tables']['routine_days']['Insert'] = {
      id: day.id,
      routine_id: routineId,
      day_type: day.dayType,
      day_number: day.dayNumber,
      title: day.title,
      position: day.position,
    };

    const { data: savedDay, error: upsertDayError } = await supabase
      .from('routine_days')
      .upsert(dayPayload)
      .select('id')
      .single();

    if (upsertDayError || !savedDay) {
      throw new RoutineRepositoryError(
        mapSupabaseErrorCode(upsertDayError?.message),
        'No se pudo guardar un día de la rutina.',
        { cause: upsertDayError ?? undefined },
      );
    }

    await syncRoutineDayExercises(savedDay.id, day.exercises);
  }

  const routines = await listSupabaseRoutines();
  return routines?.find((routine) => routine.id === routineId) ?? null;
};

const fetchCompletedSessions = (userId: string, page: number): Promise<CompletedSession[]> =>
  getCachedSessionHistory(userId, () => fetchCompletedSessionsRemote(userId, { page }), page);

const fetchCompletedSessionsRemote = async (
  userId: string,
  options: { page: number } | { from: Date } | { latest: true },
): Promise<CompletedSession[]> => {
  if (!supabase) {
    return [];
  }

  try {
    let query = supabase
      .from('routine_sessions')
      .select(`
        id,
        routine_id,
        started_at,
        ended_at,
        routine_name_snapshot,
        routines (
          name
        ),
        session_day_logs (
          id,
          routine_day_id,
          day_type_snapshot,
          day_number_snapshot,
          day_title_snapshot,
          routine_days (
            day_type,
            day_number,
            position,
            title
          ),
          session_exercise_logs (
            id,
            position,
            notes,
            exercise_name_snapshot,
            exercise_name_en_snapshot,
            exercises (
              name,
              name_en
            ),
            session_set_logs (
              id,
              set_number,
              completed,
              reps,
              weight,
              duration_minutes,
              duration_seconds,
              load_type,
              target_type,
              body_weight_kg_snapshot
            )
          )
        )
      `)
      .eq('user_id', userId)
      .eq('status', 'completed')
      .order('ended_at', { ascending: false })
      .order('id', { ascending: false });

    if ('latest' in options) {
      query = query.limit(1);
    } else if ('page' in options) {
      const start = options.page * HISTORY_PAGE_SIZE;
      query = query.range(start, start + HISTORY_PAGE_SIZE);
    } else {
      query = query.gte('ended_at', options.from.toISOString());
    }
    const { data, error } = await query;

    if (error) {
      console.error('Error fetching completed sessions:', error);
      throw error;
    }

    if (!data || data.length === 0) {
      return [];
    }

    // Process and aggregate session data
    const sessions: CompletedSession[] = data.map((session: any) => {
      const startDate = new Date(session.started_at);
      const endDate = new Date(session.ended_at);
      const durationMs = endDate.getTime() - startDate.getTime();

      const dayLogs = [...(session.session_day_logs || [])].sort((left: any, right: any) => {
        const leftPosition = Number(left.routine_days?.position ?? left.day_number_snapshot ?? left.routine_days?.day_number ?? 0);
        const rightPosition = Number(right.routine_days?.position ?? right.day_number_snapshot ?? right.routine_days?.day_number ?? 0);
        return leftPosition - rightPosition;
      });
      const dayCount = dayLogs.length;

      // Build day info string (e.g., "Core + Día 1", "Día 1, Día 2")
      const dayNames = dayLogs
        .map((dayLog: any) => {
          const dayType = dayLog.day_type_snapshot ?? dayLog.routine_days?.day_type;
          if (dayType === 'core') {
            return '⚡ Core';
          }
          const dayNum = dayLog.day_number_snapshot ?? dayLog.routine_days?.day_number ?? 0;
          return `Día ${dayNum}`;
        })
        .join(', ');

      // Count exercises and calculate total volume (weight and time)
      let exerciseCount = 0;
      let totalVolumeWeight = 0;
      let totalVolumeMinutes = 0;
      const detailedDays: CompletedSession['days'] = dayLogs.map((dayLog: any) => {
        const dayType = dayLog.day_type_snapshot ?? dayLog.routine_days?.day_type;
        const dayNumber = dayLog.day_number_snapshot ?? dayLog.routine_days?.day_number ?? null;
        const dayTitle = dayLog.day_title_snapshot ?? dayLog.routine_days?.title;
        const dayLabel = dayType === 'core'
          ? 'Core'
          : dayTitle || `Día ${dayNumber ?? '-'}`;
        const exercises = [...(dayLog.session_exercise_logs || [])]
          .sort((left: any, right: any) => Number(left.position ?? 0) - Number(right.position ?? 0))
          .map((exercise: any) => ({
            id: exercise.id,
            name: exercise.exercise_name_snapshot || exercise.exercises?.name || '',
            nameEn: exercise.exercise_name_en_snapshot ?? exercise.exercises?.name_en ?? undefined,
            notes: exercise.notes ?? null,
            position: Number(exercise.position ?? 0),
            sets: [...(exercise.session_set_logs || [])]
              .filter(set => set.completed !== false)
              .sort((left: any, right: any) => Number(left.set_number ?? 0) - Number(right.set_number ?? 0))
              .map((set: any) => ({
                id: set.id,
                setNumber: Number(set.set_number ?? 0),
                reps: set.reps ?? null,
                weight: set.weight ?? null,
                durationMinutes: set.duration_minutes ?? null,
                durationSeconds: set.duration_seconds ?? null,
                loadType: set.load_type ?? 'external',
                targetType: set.target_type ?? 'fixed_reps',
                bodyWeightKgSnapshot: set.body_weight_kg_snapshot ?? null,
              })),
          }));

        return {
          id: dayLog.id,
          label: dayLabel,
          dayType: dayType === 'core' ? 'core' : 'weekday',
          dayNumber,
          exercises,
        };
      });

      dayLogs.forEach((dayLog: any) => {
        const exercises = dayLog.session_exercise_logs || [];
        exerciseCount += exercises.length;

        exercises.forEach((exercise: any) => {
          const sets = exercise.session_set_logs || [];
          sets.forEach((set: any) => {
            if (set.completed === false) return;
            // Weight-based exercises (reps × weight)
            totalVolumeWeight += externalVolume(set);

            // Time-based exercises (duration in minutes)
            const durationMinutes = Number(set.duration_minutes ?? 0);
            const durationSeconds = Number(set.duration_seconds ?? 0);
            totalVolumeMinutes += durationMinutes + durationSeconds / 60;
          });
        });
      });

      return {
        id: session.id,
        routineId: session.routine_id,
        routineName: session.routine_name_snapshot || session.routines?.name || '',
        endedAt: endDate,
        startedAt: startDate,
        durationMs,
        dayCount,
        dayInfo: dayNames || `${dayCount} días`,
        exerciseCount,
        totalVolume: totalVolumeWeight, // For backward compatibility
        totalVolumeWeight,
        totalVolumeMinutes,
        days: detailedDays,
      };
    });

    return sessions;
  } catch (error) {
    console.error('Error in fetchCompletedSessions:', error);
    throw error;
  }
};

// Helper function to calculate progress toward a goal (0-100)
const calculateProgressToGoal = (current: number, target: number): number => {
  if (target <= 0) return 0;
  return Math.min(100, (current / target) * 100);
};

// Get user's weekly goals (with defaults if not set)
const fetchUserGoals = async (userId: string): Promise<UserGoals> => {
  if (!supabase) {
    return {
      weeklyVolumeTarget: 20000,
      weeklyExercisesTarget: 30,
      weeklyDurationTarget: 300,
    };
  }

  try {
    const { data, error } = await supabase
      .from('user_goals')
      .select('weekly_volume_target, weekly_exercises_target, weekly_duration_target')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    if (!data) {
      // Return defaults if not found
      return {
        weeklyVolumeTarget: 20000,
        weeklyExercisesTarget: 30,
        weeklyDurationTarget: 300,
      };
    }

    return {
      weeklyVolumeTarget: Number(data.weekly_volume_target) || 20000,
      weeklyExercisesTarget: data.weekly_exercises_target || 30,
      weeklyDurationTarget: data.weekly_duration_target || 300,
    };
  } catch (error) {
    console.error('Error fetching user goals:', error);
    return {
      weeklyVolumeTarget: 20000,
      weeklyExercisesTarget: 30,
      weeklyDurationTarget: 300,
    };
  }
};

// Calculate weekly statistics for a given week (weekOffset: 0 = this week, -1 = last week)
const calculateWeeklyStats = (sessions: CompletedSession[], weekOffset: number = 0): WeeklyStats => {
  const now = new Date();
  const startOfCurrentWeek = new Date(now);
  startOfCurrentWeek.setDate(now.getDate() - now.getDay()); // Sunday
  startOfCurrentWeek.setHours(0, 0, 0, 0);

  const weekStart = new Date(startOfCurrentWeek);
  weekStart.setDate(weekStart.getDate() + weekOffset * 7);
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 7);

  // Filter sessions for the target week
  const weekSessions = sessions.filter(sess => {
    const sessDate = new Date(sess.endedAt);
    return sessDate >= weekStart && sessDate < weekEnd;
  });

  // Aggregate stats
  let totalVolume = 0;
  let totalVolumeMinutes = 0;
  let totalExercises = 0;
  let totalDuration = 0;

  weekSessions.forEach(session => {
    totalVolume += session.totalVolumeWeight;
    totalVolumeMinutes += session.totalVolumeMinutes;
    totalExercises += session.exerciseCount;
    totalDuration += session.durationMs / (1000 * 60); // Convert to minutes
  });

  return {
    volume: totalVolume,
    volumeMinutes: totalVolumeMinutes,
    exercises: totalExercises,
    sessions: weekSessions.length,
    totalDuration,
    avgDuration: weekSessions.length > 0 ? Math.round(totalDuration / weekSessions.length) : 0,
    changeVsLastWeek: { volumeChange: 0, exerciseChange: 0, durationChange: 0 }, // Will be filled in comparison
  };
};

export const routinesRepository = {
  cachedFor(userId: string): Routine[] {
    if (!userId || routineOwner !== userId || syncQueue.userId !== userId) return [];
    ensureHydratedFromStorage();
    return localRoutines;
  },

  rememberImported(routine: Routine) {
    ensureHydratedFromStorage();
    commitLocalRoutines([routine, ...localRoutines.filter(row => row.id !== routine.id)]);
  },

  async list(): Promise<Routine[]> {
    const scope = generation;
    ensureHydratedFromStorage();
    const before = localRoutines;
    try {
      const routines = await listSupabaseRoutines();
      checkAccount(scope);
      if (before !== localRoutines) return localRoutines;
      if (routines !== null) {
        const previous = routineOwner ? recoverLegacyRoutines(routineOwner, routines, localRoutines) : localRoutines;
        const merged = mergeRemoteWithPendingLocal(routines, previous);
        commitLocalRoutines(merged);
        return merged;
      }
    } catch (error) {
      checkAccount(scope);
      ensureHydratedFromStorage();
      if (localRoutines.length === 0) {
        throw error;
      }

      console.error('Fallo la sincronizacion remota, usando cache local:', error);
      setRepositoryNotice({
        level: 'warning',
        code: 'partialSync',
      });
    }

    return localRoutines;
  },

  applyLocalWeightProgressions(
    routineId: string,
    progressions: SessionWeightProgression[],
  ): Routine | null {
    ensureHydratedFromStorage();
    const targetRoutine = localRoutines.find((routine) => routine.id === routineId);
    if (!targetRoutine) return null;

    const updatedRoutine = applyWeightProgressionsToRoutine(targetRoutine, progressions);
    if (updatedRoutine === targetRoutine) return targetRoutine;

    commitLocalRoutines(
      localRoutines.map((routine) => (routine.id === routineId ? updatedRoutine : routine)),
    );
    return updatedRoutine;
  },

  async saveRoutine(currentRoutine: Routine | null, input: SaveRoutineInput, shouldSync = true): Promise<Routine> {
    const scope = generation;
    ensureHydratedFromStorage();
    // Fix the ids before the first network call, even if only the response is lost.
    const fallbackRoutine = buildRoutineFallback(currentRoutine, input);
    try {
      if (shouldSync && !pendingSave(fallbackRoutine.id)) {
        const savedRoutine = await saveSupabaseRoutine(fallbackRoutine, input);
        checkAccount(scope);
        if (savedRoutine) {
          const next = localRoutines.some((routine) => routine.id === savedRoutine.id)
            ? localRoutines.map((routine) => (routine.id === savedRoutine.id ? savedRoutine : routine))
            : [savedRoutine, ...localRoutines];
          commitLocalRoutines(next);
          return savedRoutine;
        }
      }
    } catch (error) {
      checkAccount(scope);
      console.error('Fallo el guardado remoto, usando almacenamiento local:', error);
    }

    if (shouldSync) {
      queueSave(fallbackRoutine);
      setRepositoryNotice({ level: 'warning', code: 'localSave' });
    }

    const nextLocal = localRoutines.some(row => row.id === fallbackRoutine.id)
      ? localRoutines.map((routine) => (routine.id === fallbackRoutine.id ? fallbackRoutine : routine))
      : [fallbackRoutine, ...localRoutines];
    commitLocalRoutines(nextLocal);

    return fallbackRoutine;
  },

  async saveExercise(currentRoutine: Routine, exercise: Exercise, routineDayId: string, instanceId?: string): Promise<Routine> {
    const scope = generation;
    const updatedDayEntries = (currentRoutine.dayEntries ?? []).map((day) => {
      if (day.id !== routineDayId) {
        return day;
      }

      // Si existe instanceId, buscamos para actualizar en lugar de añadir
      const existingIndex = instanceId 
        ? day.exercises.findIndex(ex => ex.id === instanceId)
        : -1;

      let newExercises = [...day.exercises];
      if (existingIndex >= 0) {
        // Actualizar existente
        newExercises[existingIndex] = {
          ...newExercises[existingIndex],
          notes: exercise.notes?.trim() || null,
          exercise,
        };
      } else {
        // Añadir nuevo
        newExercises.push({
          id: crypto.randomUUID(),
          exerciseId: exercise.id,
          exercise,
          position: day.exercises.length + 1,
          notes: exercise.notes?.trim() || null,
        });
      }

      return {
        ...day,
        exercises: newExercises,
      };
    });

    const updatedRoutine: Routine = {
      ...currentRoutine,
      dayEntries: updatedDayEntries,
      updatedAt: new Date().toISOString(),
    };
    const normalizedRoutine = applyRoutineDerivedFields(updatedRoutine);

    if (supabase && !normalizedRoutine.syncPending) {
      const targetDay = normalizedRoutine.dayEntries?.find((day) => day.id === routineDayId);
      if (targetDay) {
        const targetItem = instanceId
          ? targetDay.exercises.find((item) => item.id === instanceId)
          : targetDay.exercises[targetDay.exercises.length - 1];

        if (targetItem) {
          const payload: Database['public']['Tables']['routine_day_exercises']['Insert'] = {
            id: targetItem.id,
            routine_day_id: routineDayId,
            exercise_id: targetItem.exerciseId,
            position: targetItem.position,
            rest_seconds: targetItem.restSeconds ?? null,
            notes: targetItem.notes ?? targetItem.exercise.notes ?? null,
            measure_unit: (targetItem.exercise.measureUnit ?? 'kg') as any,
            load_type: (targetItem.exercise.loadType ?? 'external') as any,
          };

          const { data: savedRow, error: upsertRowError } = await supabase
            .from('routine_day_exercises')
            .upsert(payload)
            .select('id')
            .single();

          if (upsertRowError || !savedRow) {
            throw new RoutineRepositoryError(
              mapSupabaseErrorCode(upsertRowError?.message),
              'No se pudo guardar el ejercicio en el servidor.',
              { cause: upsertRowError ?? undefined },
            );
          }

          await syncExerciseSets(savedRow.id, targetItem.exercise.sets);
        }
      }
    }

    checkAccount(scope);
    commitLocalRoutines(
      localRoutines.map((routine) =>
        routine.id === normalizedRoutine.id ? normalizedRoutine : routine,
      ),
    );

    return normalizedRoutine;
  },

  async updateExerciseNotes(
    currentRoutine: Routine,
    routineDayId: string,
    exerciseInstanceId: string,
    notes: string,
  ): Promise<Routine> {
    const scope = generation;
    const normalizedNotes = normalizeExerciseNote(notes);
    const updatedRoutine = applyExerciseNote(
      currentRoutine,
      routineDayId,
      exerciseInstanceId,
      normalizedNotes,
    );

    let savedRemotely = false;
    if (supabase && !currentRoutine.syncPending) {
      const { data, error } = await supabase
        .from('routine_day_exercises')
        .update({ notes: normalizedNotes })
        .eq('id', exerciseInstanceId)
        .select('id')
        .single();

      savedRemotely = !error && !!data;
      if (error) {
        console.error('Fallo el guardado remoto de la nota; se reintentará:', error);
      }
    }

    checkAccount(scope);
    if (!savedRemotely && !currentRoutine.syncPending) {
      enqueueExerciseNoteSync(
        currentRoutine.id,
        routineDayId,
        exerciseInstanceId,
        normalizedNotes,
      );
      setRepositoryNotice({ level: 'warning', code: 'localSave' });
    }

    ensureHydratedFromStorage();
    commitLocalRoutines(
      localRoutines.map((routine) => (
        routine.id === updatedRoutine.id ? updatedRoutine : routine
      )),
    );

    return updatedRoutine;
  },

  async reorderDayExercises(
    currentRoutine: Routine,
    routineDayId: string,
    orderedExerciseIds: string[],
  ): Promise<Routine> {
    const scope = generation;
    const updatedRoutine = reorderRoutineDayExercises(
      currentRoutine,
      routineDayId,
      orderedExerciseIds,
    );

    if (!supabase || currentRoutine.syncPending) {
      throw new RoutineRepositoryError(
        'SUPABASE_NETWORK',
        'Necesitas conexión para cambiar el orden de los ejercicios.',
      );
    }

    const { error } = await supabase.rpc('reorder_routine_day_exercises', {
      p_routine_day_id: routineDayId,
      p_ordered_exercise_ids: orderedExerciseIds,
    });

    if (error) {
      throw new RoutineRepositoryError(
        mapSupabaseErrorCode(error.message),
        'No se pudo guardar el nuevo orden de ejercicios.',
        { cause: error },
      );
    }

    checkAccount(scope);
    const { data: persistedOrder, error: persistedOrderError } = await supabase
      .from('routine_day_exercises')
      .select('id, position')
      .eq('routine_day_id', routineDayId)
      .order('position', { ascending: true });

    checkAccount(scope);
    if (
      persistedOrderError
      || !persistedOrder
      || persistedOrder.map((item) => item.id).join(',') !== orderedExerciseIds.join(',')
    ) {
      throw new RoutineRepositoryError(
        mapSupabaseErrorCode(persistedOrderError?.message),
        'El servidor no confirmó el nuevo orden de ejercicios.',
        { cause: persistedOrderError ?? undefined },
      );
    }

    commitLocalRoutines(
      localRoutines.map((routine) => (
        routine.id === updatedRoutine.id ? updatedRoutine : routine
      )),
    );

    return updatedRoutine;
  },

  async deleteRoutine(routineId: string): Promise<void> {
    const scope = generation;
    if (supabase) {
      const { error } = await supabase.from('routines').delete().eq('id', routineId);
      if (error) {
        console.error('Error al borrar rutina:', error);
        throw new RoutineRepositoryError(
          mapSupabaseErrorCode(error.message),
          'No se pudo borrar la rutina remotamente.',
          { cause: error },
        );
      }
    }
    checkAccount(scope);
    const queued = pendingSave(routineId);
    if (queued) syncQueue.remove(queued.id);
    const nextLocal = localRoutines.filter((r) => r.id !== routineId);
    commitLocalRoutines(nextLocal);
  },

  async deleteRoutineDay(routineId: string, routineDayId: string): Promise<Routine> {
    const scope = generation;
    if (supabase) {
      const { error } = await supabase.from('routine_days').delete().eq('id', routineDayId);
      if (error) {
        console.error('Error al borrar día de rutina:', error);
        throw new RoutineRepositoryError(
          mapSupabaseErrorCode(error.message),
          'No se pudo borrar el día de forma remota.',
          { cause: error },
        );
      }
    }
    
    checkAccount(scope);
    const targetRoutine = localRoutines.find((r) => r.id === routineId);
    if (!targetRoutine) {
      throw new Error('Rutina no encontrada en cache.');
    }

    const nextDays = (targetRoutine.dayEntries ?? []).filter((d) => d.id !== routineDayId);
    const updatedRoutine = applyRoutineDerivedFields({
      ...targetRoutine,
      dayEntries: nextDays,
      updatedAt: new Date().toISOString(),
    });

    commitLocalRoutines(localRoutines.map((r) => (r.id === routineId ? updatedRoutine : r)));
    return updatedRoutine;
  },

  async deleteExercise(routineId: string, dayId: string, exerciseId: string): Promise<Routine> {
    const scope = generation;
    if (supabase) {
      const { error } = await supabase.from('routine_day_exercises').delete().eq('id', exerciseId);
      if (error) {
        console.error('Error al borrar ejercicio de rutina:', error);
        throw new RoutineRepositoryError(
          mapSupabaseErrorCode(error.message),
          'No se pudo borrar el ejercicio remotamente.',
          { cause: error },
        );
      }
    }

    checkAccount(scope);
    const targetRoutine = localRoutines.find((r) => r.id === routineId);
    if (!targetRoutine) {
      throw new Error('Rutina no encontrada en cache.');
    }

    const updatedDayEntries = (targetRoutine.dayEntries ?? []).map((day) => {
      if (day.id !== dayId) return day;
      return {
        ...day,
        exercises: normalizeDayExercises(day.exercises.filter((ex) => ex.id !== exerciseId)),
      };
    });

    const updatedRoutine = applyRoutineDerivedFields({
      ...targetRoutine,
      dayEntries: updatedDayEntries,
      updatedAt: new Date().toISOString(),
    });

    commitLocalRoutines(localRoutines.map((r) => (r.id === routineId ? updatedRoutine : r)));
    return updatedRoutine;
  },

  async getCompletedSessions(userId: string, page = 0): Promise<CompletedSession[]> {
    return fetchCompletedSessions(userId, page);
  },

  async getUserGoals(userId: string): Promise<UserGoals> {
    return fetchUserGoals(userId);
  },

  async getDashboardData(userId: string): Promise<DashboardData> {
    try {
      return await dashboardRequest.read(userId, async () => {
        const [allSessions, goals] = await Promise.all([
          fetchCompletedSessionsRemote(userId, { from: dashboardHistoryStart() }),
          fetchUserGoals(userId),
        ]);

        const latest = allSessions[0] ?? (await fetchCompletedSessionsRemote(userId, { latest: true }).catch(() => []))[0];
        // Calculate this week and last week stats
        const thisWeek = calculateWeeklyStats(allSessions, 0);
        const lastWeek = calculateWeeklyStats(allSessions, -1);

        // Calculate percentage changes
        thisWeek.changeVsLastWeek.volumeChange = calculatePercentageChange(thisWeek.volume, lastWeek.volume);
        thisWeek.changeVsLastWeek.exerciseChange = calculatePercentageChange(thisWeek.exercises, lastWeek.exercises);
        thisWeek.changeVsLastWeek.durationChange = calculatePercentageChange(thisWeek.totalDuration, lastWeek.totalDuration);

        return {
          latest,
          thisWeek,
          lastWeek,
          goals,
        };
      });
    } catch (error) {
      console.error('Error in getDashboardData:', error);
      // Return default empty structure
      return {
        thisWeek: {
          volume: 0,
          volumeMinutes: 0,
          exercises: 0,
          sessions: 0,
          avgDuration: 0, totalDuration: 0,
          changeVsLastWeek: { volumeChange: 0, exerciseChange: 0, durationChange: 0 },
        },
        lastWeek: {
          volume: 0,
          volumeMinutes: 0,
          exercises: 0,
          sessions: 0,
          avgDuration: 0, totalDuration: 0,
          changeVsLastWeek: { volumeChange: 0, exerciseChange: 0, durationChange: 0 },
        },
        goals: {
          weeklyVolumeTarget: 20000,
          weeklyExercisesTarget: 30,
          weeklyDurationTarget: 300,
        },
      };
    }
  },

  async saveUserGoals(userId: string, goals: Partial<UserGoals>): Promise<UserGoals> {
    if (!supabase) {
      throw new Error('Supabase not available');
    }

    try {
      const payload: any = {
        user_id: userId,
      };

      if (goals.weeklyVolumeTarget !== undefined) {
        payload.weekly_volume_target = goals.weeklyVolumeTarget;
      }
      if (goals.weeklyExercisesTarget !== undefined) {
        payload.weekly_exercises_target = goals.weeklyExercisesTarget;
      }
      if (goals.weeklyDurationTarget !== undefined) {
        payload.weekly_duration_target = goals.weeklyDurationTarget;
      }

      const { data, error } = await supabase
        .from('user_goals')
        .upsert(payload)
        .select('weekly_volume_target, weekly_exercises_target, weekly_duration_target')
        .maybeSingle();

      if (error) {
        console.error('Error saving user goals:', error);
        throw error;
      }

      if (!data) {
        console.error('No data returned from saveUserGoals upsert');
        throw new Error('No se pudo guardar los objetivos');
      }

      dashboardRequest.clear();
      return {
        weeklyVolumeTarget: Number(data.weekly_volume_target) || 20000,
        weeklyExercisesTarget: data.weekly_exercises_target || 30,
        weeklyDurationTarget: data.weekly_duration_target || 300,
      };
    } catch (error) {
      console.error('Error in saveUserGoals:', error);
      throw error;
    }
  },

  /**
   * SYNC QUEUE HANDLERS
   * These are called by the sync processor to handle queued operations
   */

  async handleRoutineSaveSync(payload: any): Promise<void> {
    if (payload?.operation === 'exercise_notes') {
      if (!supabase || typeof payload.exerciseInstanceId !== 'string') {
        throw new Error('Invalid exercise note sync payload');
      }

      const notes = typeof payload.notes === 'string' ? payload.notes : null;
      const { data, error } = await supabase
        .from('routine_day_exercises')
        .update({ notes })
        .eq('id', payload.exerciseInstanceId)
        .select('id')
        .single();

      if (error || !data) {
        throw new RoutineRepositoryError(
          mapSupabaseErrorCode(error?.message),
          'No se pudo sincronizar la nota del ejercicio.',
          { cause: error ?? undefined },
        );
      }
      return;
    }

    const scope = generation;
    ensureHydratedFromStorage();
    const { routine } = payload as PendingSave;
    if (!routine || pendingSave(routine.id)?.payload !== payload) return;
    let saved: Routine | null;
    try {
      saved = await saveSupabaseRoutine(routine, routine);
    } catch (error) {
      if (error instanceof RoutineRepositoryError && /network|offline|fetch|timeout|load failed|503|429/i.test(
        String((error.cause as Error)?.message ?? error.message))) {
        throw new Error('Network error syncing routine', { cause: error });
      }
      throw error;
    }
    checkAccount(scope);
    if (!saved) throw new Error('Network: routine was not confirmed');
    if (pendingSave(routine.id)?.payload !== payload) return;
    commitLocalRoutines(localRoutines.map(row => row.id === saved.id ? saved : row), saved.id);
    savedListeners.forEach(listener => listener(saved));
  },

  async handleSessionEndSync(payload: any): Promise<void> {
    // This will be handled differently since session end requires special logic
    // For now, just log
    console.log('[repository] Session end sync not implemented via queue yet');
    throw new Error('Session end sync requires direct implementation in useAppState');
  },

  async handleGoalsUpdateSync(payload: any): Promise<void> {
    const { userId, goals } = payload;
    console.log('[repository] Syncing goals update:', userId);

    await this.saveUserGoals(userId, goals);
  },

  async handleProfileUpdateSync(payload: any): Promise<void> {
    // This will be implemented when profile sync is added
    console.log('[repository] Profile update sync not fully implemented yet');
    throw new Error('Profile sync not implemented');
  },
};
