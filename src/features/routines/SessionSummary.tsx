import type { useAppState } from '../../app/useAppState';
import { useLanguage } from '../../i18n/LanguageContext';
import { getExerciseDisplayName } from '../../i18n/exerciseLocalization';
import { WorkoutDialog, getCapturedSetDisplayValue } from '../../views/RoutineDetailKineticView';

type Props = NonNullable<ReturnType<typeof useAppState>['summary']> & { dismiss: () => void };

export default function SessionSummary({ routine, session, ended, result, dismiss }: Props) {
  const { t, language } = useLanguage();
  const title = t(result.queued ? 'banner.sessionQueued' : 'banner.workoutFinished');
  const days = routine.dayEntries?.filter(day => session.routineDayIds.includes(day.id)) ?? [];
  const entries = days.flatMap(day => day.exercises.map(entry => ({
    day, entry, name: getExerciseDisplayName(entry.exercise, language),
    sets: Object.entries(session.performanceData[entry.id] ?? {}).filter(([, set]) => set.captured),
  }))).filter(item => item.sets.length);
  const sets = entries.flatMap(({ entry, sets }) => sets.map(([, set]) => ({ exercise: entry.exercise, set })));
  const volume = sets.reduce((sum, { exercise, set }) => sum + (
    (exercise.measureUnit ?? 'kg') === 'kg' && exercise.loadType !== 'bodyweight'
      ? (set.actualWeight ?? 0) * (set.actualReps ?? 0) : 0
  ), 0);
  const seconds = Math.max(0, Math.floor((ended - session.startTimeMs) / 1000));
  const duration = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
  const metrics = [
    [t('history.duration'), duration],
    [t('progress.externalVolume'), volume.toLocaleString(language) + ' kg'],
    [t('routines.exercisePlural'), entries.length],
    [t('routines.setPlural'), sets.length],
  ] as const;
  return <WorkoutDialog label={title} onDismiss={dismiss}>
    <section className="theme-elevated-surface max-h-[90dvh] w-full max-w-sm space-y-4 overflow-y-auto rounded-3xl p-5 [overflow-wrap:anywhere]">
      <h2 className="text-xl font-bold">{title}</h2>
      <p className="text-sm">{routine.name} · {days.filter(day => entries.some(e => e.day === day)).map(day => day.title).join(' + ')}</p>
      {result.queued && <p className="text-sm font-semibold text-on-surface-variant">{t('banner.sessionQueuedMessage')}</p>}
      <dl className="grid grid-cols-2 gap-2">
        {metrics.map(([name, value]) => <div key={name} className="rounded-xl bg-surface-container-high p-3">
          <dt className="text-xs capitalize text-on-surface-variant">{name}</dt>
          <dd className="text-lg font-bold tabular-nums">{value}</dd>
        </div>)}
      </dl>
      {!!result.weightProgressions.length && <div className="space-y-2 text-sm">
        <h3 className="font-bold">{t(result.queued ? 'session.pendingChanges' : 'session.changes')}</h3>
        {result.weightProgressions.map(change => <div key={change.routineDayExerciseId} className="flex justify-between gap-3">
          <span>{entries.find(item => item.entry.id === change.routineDayExerciseId)?.name}</span>
          <strong className="shrink-0">{change.previousWeight} → {change.newWeight} kg</strong>
        </div>)}
      </div>}
      <details>
        <summary className="cursor-pointer py-3 font-semibold">{t('session.viewDetail')}</summary>
        {entries.map(({ entry, name, sets }) => <div key={entry.id} className="mb-3 text-sm">
          <strong>{name}</strong>
          {sets.map(([n, set]) => <p key={n}>{t('exerciseEditor.set')} {n}: {getCapturedSetDisplayValue(entry.exercise, set, t)}</p>)}
        </div>)}
      </details>
      <button data-initial-focus className="neon-button min-h-12 w-full rounded-xl font-semibold" onClick={dismiss}>{t('common.done')}</button>
    </section>
  </WorkoutDialog>;
}
