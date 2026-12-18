import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase/client';
import type { Database } from '../../lib/supabase/database.types';
import type { Routine, ActiveSession } from '../../types';
import { useLanguage } from '../../i18n/LanguageContext';

type Rows = Database['public']['Functions']['last_exercise_sets']['Returns'];

export function usePreviousSets(routine: Routine | null, session: ActiveSession | null) {
  const ids = routine?.id === session?.routineId
    ? routine?.dayEntries?.filter(d => session?.routineDayIds.includes(d.id)).flatMap(d => d.exercises.map(e => e.exerciseId)) : [];
  const list = [...new Set(ids?.filter(Boolean))].sort().join(',');
  return usePreviousByIds(list, session?.id);
}

export function usePreviousByIds(list: string, scope?: string) {
  const key = scope + ':' + list;
  const [result, setResult] = useState<{key: string; groups: Map<string, Rows>}>();
  useEffect(() => {
    if (!list || !supabase) return;
    const controller = new AbortController();
    void supabase.rpc('last_exercise_sets', { p_ids: list.split(',') }).abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (error || !data || controller.signal.aborted) return;
        const groups = new Map<string, Rows>();
        for (const row of data) {
          const rows = groups.get(row.exercise_id) ?? [];
          rows.push(row);
          groups.set(row.exercise_id, rows);
        }
        setResult({ key, groups });
      });
    return () => controller.abort();
  }, [key, list]);
  return result?.key === key ? result.groups : undefined;
}

export function PreviousSets({ rows, number }: { rows?: Rows; number?: number }) {
  const { t, language } = useLanguage();
  if (!rows?.length) return null;
  const value = (r: Rows[number]) => {
    if (r.minutes || r.seconds) return [r.minutes && r.minutes + ' min', r.seconds && r.seconds + ' ' + t('exerciseEditor.secondsShort')].filter(Boolean).join(' ');
    const load = r.bodyweight ? t('exerciseEditor.bodyweight') : r.weight != null ? r.weight + ' kg' : '';
    return [r.reps != null ? r.reps + ' reps' : '', load].filter(Boolean).join(' · ');
  };
  if (number != null) {
    const match = rows.find(r => r.set_number === number);
    return match ? <p className="text-center text-sm text-on-surface-variant">{t('session.previous')}: {value(match)}</p> : null;
  }
  const date = new Date(rows[0].ended_at).toLocaleDateString(language, { day: 'numeric', month: 'short', year: 'numeric' });
  const first = rows[0];
  const uniform = !first.bodyweight && first.weight != null && rows.every(row =>
    !row.bodyweight && !row.minutes && !row.seconds && row.weight === first.weight && row.reps != null);
  const preview = uniform
    ? first.weight + ' kg · ' + rows.map(row => row.reps).join(', ') + ' reps'
    : rows.length === 1 ? value(first) : '';
  return <details className="text-sm text-on-surface-variant">
    <summary className="cursor-pointer py-3">{t('session.previous')} · {date}
      {preview && <span className="mt-0.5 block font-medium tabular-nums text-on-surface">{preview}</span>}
    </summary>
    {rows.map(row => <div key={row.set_number} className="flex justify-between gap-2 py-1 tabular-nums">
      <span>{t('exerciseEditor.set')} {row.set_number}</span><strong>{value(row)}</strong>
    </div>)}
  </details>;
}
