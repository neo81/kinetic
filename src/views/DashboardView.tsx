import { findSessionReturnTarget } from '../features/routines/sessionReturnTarget';
import { getExerciseDisplayName } from '../i18n/exerciseLocalization';
import type { ActiveSession } from '../types';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase/client';
import { motion } from 'motion/react';
import { Activity, ChevronRight, ArrowUp, ArrowDown } from 'lucide-react';
import { PageShell } from '../components/layout/PageShell';
import { formatSessionDate, formatSessionDuration } from '../utils/formatting';
import { routinesRepository } from '../features/routines/repository';
import type { Routine, View, DashboardData, UserProfile } from '../types';
import { useLanguage } from '../i18n/LanguageContext';

interface DashboardViewProps {
  activeSession: ActiveSession | null;
  onResumeWorkout: () => void;
  setView: (view: View) => void;
  routines: Routine[];
  currentRoutine: Routine | null;
  onNewRoutine: () => void;
  onEditRoutine: (routine: Routine) => void;
  onDeleteRoutine: (routineId: string) => void;
  setCurrentRoutine: (routine: Routine | null) => void;
  profile?: UserProfile | null;
}

const TrendIndicator = ({ change }: { change: number | null }) => {
  if (change === null) return <span>—</span>;
  const isPositive = change > 0;
  const isNeutral = Math.abs(change) < 0.1;
  const Icon = isPositive ? ArrowUp : ArrowDown;
  const color = isNeutral ? 'text-on-surface-variant' : isPositive ? 'text-primary' : 'text-secondary';

  if (isNeutral) return <span className="text-[10px] font-black uppercase text-on-surface-variant">-</span>;

  return (
    <div className={`flex items-center gap-1 ${color}`}>
      <Icon size={12} />
      <span className="text-[10px] font-black">{Math.abs(change).toFixed(0)}%</span>
    </div>
  );
};

const ProgressBar = ({ current, target, label }: { current: number; target: number; label: string }) => {
  const percent = target > 0 ? Math.min(100, (current / target) * 100) : 0;
  return (
    <div className="w-full space-y-1">
      <div className="flex justify-between items-center">
        <p className="text-[9px] font-bold uppercase tracking-[0.1em] text-on-surface-variant">{label}</p>
        <p className="theme-primary-text text-[9px] font-bold uppercase tracking-[0.1em]">{Math.round(percent)}%</p>
      </div>
      <div className="theme-muted-surface h-1.5 w-full overflow-hidden rounded-full">
        <motion.div
          className="h-full rounded-full bg-gradient-to-r from-primary to-primary/70"
          initial={{ width: 0 }}
          animate={{ width: `${percent}%` }}
          transition={{ duration: 0.6, ease: 'easeOut' }}
        />
      </div>
    </div>
  );
};

export const DashboardView = ({
  setView,
  routines,
  currentRoutine,
  onNewRoutine,
  activeSession,
  onResumeWorkout,
  setCurrentRoutine,
  profile,
}: DashboardViewProps) => {
  const { language, t } = useLanguage();

  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const currentHour = new Date().getHours();
  const greeting = currentHour < 12
    ? t('dashboard.greetingMorning')
    : currentHour < 18
      ? t('dashboard.greetingAfternoon')
      : t('dashboard.greetingEvening');

  useEffect(() => {
    window.scrollTo(0, 0);

    let cancelled = false;
    const fetchStats = async () => {
      if (!supabase) {
        setLoading(false);
        return;
      }

      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (cancelled) return;
        if (!session) {
          setLoading(false);
          return;
        }

        const data = await routinesRepository.getDashboardData(session.user.id);
        setDashboardData(data);
      } catch (error) {
        console.error('Error fetching dashboard data:', error);
      } finally {
        setLoading(false);
      }
    };

    // A cached workout may replace the dashboard before its first paint.
    const start = window.setTimeout(fetchStats, 0);
    return () => { cancelled = true; window.clearTimeout(start); };
  }, []);

  const activeRoutine = routines.find(row => row.id === activeSession?.routineId);
  const target = activeRoutine && activeSession ? findSessionReturnTarget(activeRoutine, activeSession) : null;
  const day = activeRoutine?.dayEntries?.find(row => row.id === (target?.dayId ?? activeSession?.activeRoutineDayId));
  const entry = day?.exercises.find(row => row.id === target?.exerciseId);
  const latest = dashboardData?.latest;
  const lastActiveRoutine = routines.find(row => row.id === latest?.routineId)
    ?? routines.find(row => row.id === currentRoutine?.id) ?? routines[0];
  const weekdays = (lastActiveRoutine?.dayEntries ?? []).filter(row => row.dayType === 'weekday')
    .sort((a, b) => a.position - b.position);
  const previousIndex = latest?.routineId === lastActiveRoutine?.id
    ? weekdays.reduce((last, row, i) => latest?.days.some(log => log.dayType === 'weekday' && log.dayNumber === row.dayNumber) ? i : last, -1)
    : -1;
  const suggested = weekdays.length ? weekdays[(previousIndex + 1) % weekdays.length] : null;
  const dayName = (title: string, number: number | null) =>
    title && !/^(día|dia|day)\s*\d+$/i.test(title) ? title : t('routines.day') + ' ' + (number ?? '–');
  const week = dashboardData?.thisWeek;

  return (
    <PageShell
      activeView="dashboard"
      setView={setView}
      profile={profile}
    >
        <section className="space-y-10">
          <header className="space-y-3">
             <div className="flex items-center gap-3">
               <div className="h-1.5 w-12 rounded-full bg-primary/80"></div>
               <span className="text-[10px] font-black uppercase tracking-[0.4em] text-on-surface-variant">{greeting}</span>
             </div>
             <h1 className="font-headline text-[3.2rem] font-bold uppercase leading-none tracking-tight text-on-surface">{t('dashboard.title')}</h1>
          </header>

          <div className="space-y-6">
            <div className="flex items-center justify-between px-2">
              <div className="flex items-center gap-3">
                <div className="theme-primary-indicator-glow h-6 w-1 rounded-full bg-primary"></div>
                <h3 className="text-[10px] font-black uppercase italic tracking-[0.4em] text-on-surface-variant">{t(activeSession ? 'session.activeWorkout' : 'dashboard.nextStep')}</h3>
              </div>
              <button
                onClick={() => setView('routines-list')}
                className="theme-muted-surface theme-primary-text flex items-center gap-2 rounded-full py-1.5 pl-4 pr-2 text-[9px] font-black uppercase tracking-widest transition-all hover:bg-primary/10 active:scale-95"
              >
                {t('dashboard.viewAll')}
                <div className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-black">
                  <ChevronRight size={14} />
                </div>
              </button>
            </div>

            {activeSession || lastActiveRoutine ? (
              <div className="rounded-3xl border theme-hairline-border bg-surface-container p-5 space-y-3">
                <h2 className="text-xl font-bold break-words">{activeRoutine?.name ?? activeSession?.routineName ?? lastActiveRoutine?.name}</h2>
                {!activeSession && suggested && !loading && <p className="text-sm text-on-surface-variant">{t('dashboard.suggested')}: <strong className="text-on-surface">{dayName(suggested.title, suggested.dayNumber)}</strong></p>}
                {day && <p className="text-sm text-on-surface-variant">{day.dayType === 'core' ? 'CORE' : dayName(day.title, day.dayNumber)}</p>}
                {entry && activeSession && <p className="font-semibold">{getExerciseDisplayName(entry.exercise, language)} · {Object.values(activeSession.performanceData[entry.id] ?? {}).filter(s => s?.captured).length}/{entry.exercise.sets.length} {t('routines.setPlural')}</p>}
                <button className={activeSession
                  ? 'neon-button w-full rounded-2xl py-3'
                  : 'neon-button theme-primary-shadow-strong flex w-full items-center justify-center gap-3 rounded-2xl px-3 py-4 uppercase tracking-[0.14em] transition-transform active:scale-[0.98]'}
                  disabled={!!activeSession && !activeRoutine} onClick={() => {
                  if (activeSession) return onResumeWorkout();
                  if (lastActiveRoutine) {
                    setCurrentRoutine(lastActiveRoutine);
                    setView('routine-detail');
                  }
                }}>
                  {activeSession ? t('dashboard.continueWorkout') : (
                    <>
                      <Activity size={21} strokeWidth={2.6} aria-hidden="true" />
                      <span className="text-sm font-extrabold">{t('dashboard.trainNow')}</span>
                    </>
                  )}
                </button>
              </div>
            ) : (
              <button className="neon-button w-full rounded-2xl py-3" onClick={onNewRoutine}>{t('routines.create')}</button>
            )}
          </div>
        </section>

        <section className="mt-6 space-y-4 rounded-3xl border theme-hairline-border bg-surface-container-low p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-bold">{t('dashboard.weekPerformance')}</h2>
            <button onClick={() => setView('progress')} className="theme-primary-text shrink-0 rounded-full bg-surface-container-high px-3 py-2 text-xs font-bold">{t('dashboard.viewProgress')}</button>
          </div>
          {week && dashboardData ? <>
            <p className="text-sm font-semibold">{t('progress.sessions')}: {week.sessions}</p>
            {[
              { label: t('progress.externalVolume'), value: week.volume, goal: dashboardData.goals.weeklyVolumeTarget, change: week.changeVsLastWeek.volumeChange, unit: ' kg' },
              { label: t('dashboard.completedExercises'), value: week.exercises, goal: dashboardData.goals.weeklyExercisesTarget, change: week.changeVsLastWeek.exerciseChange, unit: '' },
              { label: t('dashboard.trainingTime'), value: week.totalDuration, goal: dashboardData.goals.weeklyDurationTarget, change: week.changeVsLastWeek.durationChange, unit: ' min' },
            ].map(metric => (
              <div key={metric.label} className="space-y-1">
                <div className="flex justify-between gap-2 text-sm text-on-surface-variant">
                  {metric.label}<TrendIndicator change={metric.change} />
                </div>
                <div className="text-sm tabular-nums">
                  <strong className="text-lg">{Math.round(metric.value).toLocaleString(language)}{metric.unit}</strong>
                  <span className="text-on-surface-variant"> / {metric.goal.toLocaleString(language)}{metric.unit}</span>
                </div>
                <ProgressBar current={metric.value} target={metric.goal} label={t('dashboard.weeklyGoal')} />
              </div>
            ))}
          </> : <p>{t(loading ? 'common.loading' : 'dashboard.noRecords')}</p>}
        </section>
        {latest && (
          <button onClick={() => setView('history')} className="mt-5 block w-full rounded-3xl bg-surface-container p-5 text-left">
            <span className="block text-xs font-semibold text-on-surface-variant">{t('dashboard.lastSession')}</span>
            <strong className="my-1 block break-words">{[latest.days.map(d => d.dayType === 'core' ? 'CORE' : dayName(d.label, d.dayNumber)).join(', '), latest.routineName].filter(Boolean).join(' · ')}</strong>
            <span className="text-sm text-on-surface-variant">{formatSessionDate(latest.endedAt, language)} · {formatSessionDuration(latest.startedAt.getTime(), latest.endedAt.getTime())}</span>
          </button>
        )}
        <div className="pb-10" />

    </PageShell>
  );
};
