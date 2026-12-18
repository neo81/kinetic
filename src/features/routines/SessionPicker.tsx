import { useEffect, useState } from 'react';
import type { Exercise, RoutineDay, RoutineDayExercise, SessionEntry, View, UserProfile } from '../../types';
import { useLanguage } from '../../i18n/LanguageContext';
import { getExerciseDisplayName } from '../../i18n/exerciseLocalization';
import { loadCatalog } from '../catalog/loadCatalog';
import { matchesExercise } from '../../utils/exerciseSearch';
import { ExerciseEditorView } from '../../views/ExerciseEditorView';
import { WorkoutDialog } from '../../views/RoutineDetailKineticView';
import { PreviousSets, usePreviousByIds } from './previousSets';

export default function SessionPicker({ day, original, profile, setView, cancel, save }: {
  day: RoutineDay; original?: RoutineDayExercise; profile?: UserProfile | null;
  setView: (v: View) => void; cancel: () => void; save: (entry: SessionEntry) => void;
}) {
  const { t, language } = useLanguage();
  const [items, setItems] = useState<Awaited<ReturnType<typeof loadCatalog>>>();
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [duplicate, setDuplicate] = useState<Exercise>();
  const [choice, choose] = useState<Exercise>();
  const prev = usePreviousByIds(choice?.id ?? '', profile?.id);
  useEffect(() => {
    let live = true;
    loadCatalog(profile?.id ?? '').then(data => { if (live) setItems(data); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [profile?.id]);
  const title = t(original ? 'session.swap' : 'session.addExtra');
  const name = (ex: Exercise) => getExerciseDisplayName(ex, language);
  const group = original?.exercise.muscleGroup;
  const results = items?.filter(ex => ex.id !== original?.exerciseId && (!query.trim() ||
    matchesExercise(query.trim().toLowerCase(), ex.name, ex.nameEn, ex.muscleGroup, ...(ex.aliases ?? []))))
    .sort((a,b) => Number(b.muscleGroup === group) - Number(a.muscleGroup === group));
  function select(ex: Exercise) {
    const sets = original?.exercise.sets.map(set => ({
      reps: (original.exercise.measureUnit ?? 'kg') === 'kg' ? set.reps : null,
      weight: null, targetType: (original.exercise.measureUnit ?? 'kg') === 'kg' ? set.targetType : 'fixed_reps' as const,
    })) ?? [];
    choose({ ...ex, sets });
    setDuplicate(undefined);
  }
  if (choice) return <ExerciseEditorView day={day} setView={setView} exercise={choice} profile={profile}
    sessionHint={<div className="text-sm font-semibold">
      {t('session.temporary')}{original && ' · ' + t('session.instead') + ' ' + name(original.exercise)}
      <PreviousSets rows={prev?.get(choice.id)} />
    </div>}
    onBack={() => choose(undefined)}
    onSave={async exercise => save({
      id: 'local-' + crypto.randomUUID(), dayId: day.id, exerciseId: exercise.id, exercise, notes: exercise.notes,
      position: original?.position ?? Math.max(0, ...day.exercises.map(e => e.position)) + 1,
      replaces: original && { id: original.id, exercise: original.exercise },
    })} />;
  return <WorkoutDialog label={title} onDismiss={cancel}>
    <section className="theme-elevated-surface flex max-h-[85dvh] w-full max-w-md flex-col gap-3 rounded-3xl p-5">
      <h2 className="text-lg font-bold">{title}</h2>
      {original && <p className="text-sm">{name(original.exercise)}</p>}
      {duplicate ? <>
        <p>{name(duplicate)} · {t('session.duplicate')}</p>
        <button className="neon-button min-h-12 rounded-xl" onClick={() => select(duplicate)}>{t('common.confirm')}</button>
      </> : <>
        <input className="min-h-12 rounded-xl bg-surface-container-high px-3" type="search"
          aria-label={t('engine.searchMovement')} placeholder={t('engine.searchMovement')} value={query} onChange={e => setQuery(e.target.value)} />
        <div className="min-h-0 overflow-auto overscroll-contain">
          {failed ? t('session.catalogError') : !results ? t('engine.searching') : !results.length ? t('engine.noExerciseName') :
            results.map(ex => <button key={ex.id} className="block min-h-12 w-full border-b border-on-surface/10 py-3 text-left [overflow-wrap:anywhere]"
              onClick={() => day.exercises.some(item => item.exerciseId === ex.id) ? setDuplicate(ex) : select(ex)}>
              <span className="font-semibold">{name(ex)}</span>
              <span className="block text-sm text-on-surface-variant">{ex.muscleGroup}</span>
            </button>)}
        </div>
      </>}
      <button className="min-h-11" onClick={() => duplicate ? setDuplicate(undefined) : cancel()}>{t('common.cancel')}</button>
    </section>
  </WorkoutDialog>;
}
