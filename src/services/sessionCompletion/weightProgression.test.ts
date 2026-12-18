import { describe, expect, it } from 'vitest';
import { changeEntry, needsRecovery, sessionPlan } from '../../features/routines/sessionPlan';
import type { ActiveSession, Routine } from '../../types';
import { exportSessionDataForRPC } from './exportSessionData';
import { applyWeightProgressionsToRoutine, deriveSessionWeightProgressions } from './weightProgression';

const buildRoutine = (): Routine => ({
  id: 'routine-1',
  name: 'Rutina',
  frequency: '1 vez / semana',
  days: [1],
  focus: 'Día 1',
  exercises: [],
  dayEntries: [{
    id: 'day-1',
    dayType: 'weekday',
    dayNumber: 1,
    title: 'Día 1',
    position: 1,
    exercises: [{
      id: 'routine-exercise-1',
      exerciseId: 'exercise-1',
      position: 1,
      exercise: {
        id: 'exercise-1',
        name: 'Press',
        muscleGroup: 'Pectorales',
        measureUnit: 'kg',
        loadType: 'external',
        sets: [1, 2, 3].map((setNumber) => ({ setNumber, reps: 12, weight: 15 })),
      },
    }],
  }],
});

const buildSession = (values: Array<[number, number]>): ActiveSession => ({
  id: 'session-1',
  routineId: 'routine-1',
  routineName: 'Rutina',
  routineDayIds: ['day-1'],
  activeRoutineDayId: 'day-1',
  startTimeMs: 0,
  completedExercises: ['routine-exercise-1'],
  completedDayIds: [],
  performanceData: {
    'routine-exercise-1': Object.fromEntries(values.map(([reps, weight], index) => [
      index + 1,
      {
        actualReps: reps,
        actualWeight: weight,
        actualDurationMinutes: null,
        actualDurationSeconds: null,
        captured: true,
      },
    ])),
  },
});

describe('session-only exercises', () => {
  it('keeps duplicate logs separate and only updates prescribed loads', () => {
    const plan = buildRoutine();
    const original = plan.dayEntries![0].exercises[0];
    const extra = { ...original, id: 'local', dayId: 'day-1', notes: 'extra' };
    const session = changeEntry(buildSession([[12,20],[11,20],[8,20]]), extra, false, 10);
    session.performanceData.local = buildSession([[12,30],[12,30],[12,30]]).performanceData[original.id];
    const applied = sessionPlan(plan, session)!;
    const payload = exportSessionDataForRPC(session, applied);
    expect(payload.exercises.map(e => e.position)).toEqual([1, 2]);
    expect(payload.sets.slice(3).every(s => s.exercise_position === 2 && s.routine_day_exercise_id === null)).toBe(true);
    expect(deriveSessionWeightProgressions(session, applied).map(p => p.newWeight)).toEqual([20]);
    expect(plan).toEqual(buildRoutine());
    const removed = changeEntry(session, extra, true, 20);
    expect(removed.performanceData.local).toBeUndefined();
    expect(removed.performanceData[original.id]).toBeDefined();
  });

  it('protects existing sets and exports the replacement instead of the plan', () => {
    const plan = buildRoutine();
    const original = plan.dayEntries![0].exercises[0];
    const item = { ...original, id: 'swap', exerciseId: 'new', dayId: 'day-1', replaces: original };
    const logged = buildSession([[12,20],[10,20],[9,20]]);
    expect(changeEntry(logged, item, false, 10)).toBe(logged);
    const session = changeEntry(buildSession([]), item, false, 10);
    session.performanceData.swap = logged.performanceData[original.id];
    const applied = sessionPlan(plan, session)!;
    expect(changeEntry(session, item, true, 20)).toBe(session);
    expect(exportSessionDataForRPC(session, applied).exercises).toMatchObject([{exercise_id:'new', routine_day_exercise_id:null}]);
    expect(deriveSessionWeightProgressions(session, applied)).toEqual([]);
  });

  it('checks inactivity and local midnight independently', () => {
    const session = buildSession([]);
    const now = new Date(2026,11,14,15).getTime();
    expect(needsRecovery({...session,lastActivityMs:now-179*60000},now)).toBe(false);
    expect(needsRecovery({...session,lastActivityMs:now-180*60000},now)).toBe(true);
    const midnight = new Date(2026,11,14).getTime();
    expect(needsRecovery({...session,startTimeMs:midnight-60000},midnight)).toBe(true);
  });
});

describe('timed sets', () => {
  it.each(['min', 'sec'] as const)('exports %s without weight or load progression', unit => {
    const routine = buildRoutine();
    const exercise = routine.dayEntries![0].exercises[0].exercise;
    exercise.measureUnit = unit;
    const minutes = unit === 'min';
    exercise.sets.forEach(set => {
      if (minutes) set.durationMinutes = 2;
      else set.durationSeconds = 30;
    });
    const session = buildSession([[1, 45], [1, 45], [1, 45]]);
    const set = session.performanceData['routine-exercise-1'][1];
    set.actualWeight = null;
    if (minutes) set.actualDurationMinutes = 3;
    else set.actualDurationSeconds = 45;
    const payload = exportSessionDataForRPC(session, routine);
    expect(payload.sets[0]).toMatchObject({
      planned_weight: null, actual_weight: null,
      actual_duration_minutes: minutes ? 3 : null,
      actual_duration_seconds: minutes ? null : 45,
      planned_duration_minutes: minutes ? 2 : null,
      planned_duration_seconds: minutes ? null : 30,
    });
    expect(payload.sets[1].actual_weight).toBeNull();
    expect(payload.sets[1][minutes ? 'actual_duration_minutes' : 'actual_duration_seconds']).toBe(45);
    expect(deriveSessionWeightProgressions(session, routine)).toEqual([]);
  });
});

describe('session weight progression', () => {
  it('lowers all planned weights without changing the original plan snapshot', () => {
    const routine = buildRoutine();
    const changes = deriveSessionWeightProgressions(buildSession([[12, 10], [8, 10], [6, 10]]), routine);
    expect(changes).toEqual([{ routineDayExerciseId: 'routine-exercise-1', previousWeight: 15, newWeight: 10 }]);
    expect(applyWeightProgressionsToRoutine(routine, changes).dayEntries![0].exercises[0].exercise.sets.map(set => set.weight)).toEqual([10, 10, 10]);
    expect(routine.dayEntries![0].exercises[0].exercise.sets.map(set => set.weight)).toEqual([15, 15, 15]);
  });

  it.each([
    [[12, 15], [12, 15], [12, 15]],
    [[12, 10], [12, 10]],
    [[12, 10], [12, 10], [12, 12]],
    [[12, 0], [12, 0], [12, 0]],
    [[12, 10], [0, 10], [12, 10]],
  ])('keeps the plan for unchanged or ineligible loads: %j', (...values) => {
    expect(deriveSessionWeightProgressions(buildSession(values.map(([reps, weight]) => [reps, weight])), buildRoutine())).toEqual([]);
  });

  it('exports the routine exercise instance needed by the atomic database update', () => {
    const payload = exportSessionDataForRPC(
      buildSession([[12, 20], [11, 20], [8, 20]]),
      buildRoutine(),
    );

    expect(payload.exercises[0].routine_day_exercise_id).toBe('routine-exercise-1');
    expect(payload.sets).toHaveLength(3);
    expect(payload.sets.every(
      (set) => set.routine_day_exercise_id === 'routine-exercise-1',
    )).toBe(true);
  });

  it('raises the planned weight even when repetitions fall across completed sets', () => {
    const routine = buildRoutine();
    const progressions = deriveSessionWeightProgressions(
      buildSession([[12, 20], [11, 20], [8, 20]]),
      routine,
    );

    expect(progressions).toEqual([{
      routineDayExerciseId: 'routine-exercise-1',
      previousWeight: 15,
      newWeight: 20,
    }]);
    expect(
      applyWeightProgressionsToRoutine(routine, progressions)
        .dayEntries?.[0].exercises[0].exercise.sets.map((set) => set.weight),
    ).toEqual([20, 20, 20]);
  });

  it('does not progress an exercise when a planned set was not recorded', () => {
    expect(deriveSessionWeightProgressions(buildSession([[12, 20], [11, 20]]), buildRoutine())).toEqual([]);
  });

  it('does not progress an exercise when recorded weights are mixed', () => {
    expect(
      deriveSessionWeightProgressions(buildSession([[12, 20], [11, 20], [8, 17.5]]), buildRoutine()),
    ).toEqual([]);
  });

  it('progresses an exercise whose initial planned weight was zero', () => {
    const routine = buildRoutine();
    routine.dayEntries![0].exercises[0].exercise.sets.forEach((set) => {
      set.weight = 0;
    });

    expect(
      deriveSessionWeightProgressions(buildSession([[12, 10], [11, 10], [8, 10]]), routine),
    ).toEqual([{
      routineDayExerciseId: 'routine-exercise-1',
      previousWeight: 0,
      newWeight: 10,
    }]);
  });

  it('does not progress bodyweight exercises', () => {
    const routine = buildRoutine();
    routine.dayEntries![0].exercises[0].exercise.loadType = 'bodyweight';

    expect(
      deriveSessionWeightProgressions(buildSession([[12, 80], [11, 80], [8, 80]]), routine),
    ).toEqual([]);
  });

  it('does not overwrite a routine that changed after the progression was detected', () => {
    const routine = buildRoutine();
    const progressions = deriveSessionWeightProgressions(
      buildSession([[12, 20], [11, 20], [8, 20]]),
      routine,
    );
    routine.dayEntries![0].exercises[0].exercise.sets[0].weight = 17.5;

    expect(applyWeightProgressionsToRoutine(routine, progressions)).toBe(routine);
  });
});
