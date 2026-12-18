import type { ActiveSession, Routine, SessionEntry } from '../../types';

export function needsRecovery(session: ActiveSession, now: number) {
  const last = session.lastActivityMs ?? session.startTimeMs;
  if (now <= last) return false;
  return now - last >= 3 * 3600000 || new Date(last).toDateString() !== new Date(now).toDateString();
}

export function sessionPlan(plan: Routine | null, session: ActiveSession | null) {
  if (!plan || plan.id !== session?.routineId || !session.temporary?.length) return plan;
  const dayEntries = plan.dayEntries?.map(day => {
    const changes = session.temporary!.filter(item => item.dayId === day.id);
    if (!changes.length) return day;
    // The server links sets by day, exercise and position. A refreshed plan
    // can have new positions, so allocate extras after the current last row.
    const exercises = day.exercises.map(original => {
      const replacement = changes.find(item => item.replaces?.id === original.id);
      return replacement ? { ...replacement, position: original.position } : original;
    });
    let position = Math.max(0, ...day.exercises.map(e => e.position));
    for (const item of changes) {
      if (item.replaces && day.exercises.some(e => e.id === item.replaces?.id)) continue;
      exercises.push({ ...item, position: ++position });
    }
    return { ...day, exercises };
  });
  return { ...plan, dayEntries };
}

export function changeEntry(session: ActiveSession, item: SessionEntry, remove: boolean, now: number): ActiveSession {
  if (!session.routineDayIds.includes(item.dayId)) return session;
  const entries = session.temporary ?? [];
  const id = remove ? item.id : item.replaces?.id;
  if (remove && !entries.some(e => e.id === item.id)) return session;
  if (remove && item.replaces && Object.values(session.performanceData[item.id] ?? {}).some(s => s.captured)) return session;
  if (!remove && id && (entries.some(e => e.replaces?.id === id) ||
    Object.values(session.performanceData[id] ?? {}).some(set => set.captured))) return session;
  const performanceData = { ...session.performanceData };
  if (id) delete performanceData[id];
  return { ...session, lastActivityMs: now, performanceData,
    temporary: remove ? entries.filter(e => e.id !== item.id) : [...entries, item],
    skippedExercises: session.skippedExercises?.filter(key => key !== id),
    completedExercises: session.completedExercises.filter(key => key !== id),
  };
}
