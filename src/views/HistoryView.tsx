import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ChevronDown, History, RotateCcw } from 'lucide-react';
import { supabase } from '../lib/supabase/client';
import { PageShell } from '../components/layout/PageShell';
import { routinesRepository } from '../features/routines/repository';
import { HISTORY_PAGE_SIZE } from '../features/routines/historyWindow';
import { clearSessionHistoryCache, peekLoadedSessionHistory, peekSessionHistory } from '../features/routines/sessionHistoryCache';
import type { View, CompletedSession, CompletedSessionSet, UserProfile } from '../types';
import { formatSessionDate, formatSessionDuration, formatSessionVolume } from '../utils/formatting';
import { useLanguage } from '../i18n/LanguageContext';
import type { TranslationKey } from '../i18n/translations';
import { getExerciseDisplayName } from '../i18n/exerciseLocalization';

const ProgressView = lazy(() =>
  import('../features/progress/ProgressView').then((module) => ({ default: module.ProgressView })),
);

const formatSessionSetValue = (set: CompletedSessionSet, t: (key: TranslationKey) => string) => {
  const parts: string[] = [];

  if (set.targetType === 'failure') {
    parts.push(`${set.reps ?? '-'} ${t('history.toFailure')}`);
  } else if (set.reps !== null) {
    parts.push(`${set.reps} reps`);
  }

  if (set.durationMinutes || set.durationSeconds) {
    const minutes = set.durationMinutes ?? 0;
    const seconds = set.durationSeconds ?? 0;
    parts.push(minutes > 0 ? `${minutes} min` : `${seconds} ${t('exerciseEditor.secondsShort')}`);
  } else if (set.loadType === 'bodyweight') {
    parts.push(set.bodyWeightKgSnapshot ? `${set.bodyWeightKgSnapshot} ${t('session.bodyweightKg')}` : t('exerciseEditor.bodyweight'));
  } else if (set.weight !== null) {
    parts.push(`${set.weight} kg`);
  }

  return parts.length > 0 ? parts.join(' · ') : t('history.noValues');
};

export const HistoryView = ({
  setView,
  profile,
  initialSection = 'sessions',
}: {
  setView: (v: View) => void;
  profile?: UserProfile | null;
  initialSection?: 'sessions' | 'progress';
}) => {
  const { language, t } = useLanguage();
  const [section, setSection] = useState<'sessions' | 'progress'>(initialSection);
  const [sessions, setSessions] = useState<CompletedSession[]>(() => peekLoadedSessionHistory(profile?.id)?.sessions ?? []);
  const [page, setPage] = useState(() => peekLoadedSessionHistory(profile?.id)?.page ?? 0);
  const [hasMore, setHasMore] = useState(() => peekLoadedSessionHistory(profile?.id)?.hasMore ?? false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const requestVersion = useRef(0);
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => !peekSessionHistory(profile?.id));
  const [hasError, setHasError] = useState(false);
  const getDayLabel = (day: CompletedSession['days'][number]) => day.dayType === 'core'
    ? 'Core'
    : `${t('routines.day')} ${day.dayNumber ?? '-'}`;
  const getSessionDayInfo = (session: CompletedSession) => session.days
    .map((day) => `${day.dayType === 'core' ? '⚡ ' : ''}${getDayLabel(day)}`)
    .join(', ');

  const loadSessions = async () => {
    const version = ++requestVersion.current;
    let requestedUserId: string | undefined;
    if (!supabase) {
      setLoading(false);
      return;
    }

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (version !== requestVersion.current) return;
      if (!session?.user.id) {
        setLoading(false);
        return;
      }
      requestedUserId = session.user.id;

      const cached = peekSessionHistory(session.user.id);
      const loadedPages = peekLoadedSessionHistory(session.user.id);
      if (loadedPages) {
        setSessions(loadedPages.sessions);
        setPage(loadedPages.page);
        setHasMore(loadedPages.hasMore);
      }
      setLoading(!cached);
      setHasError(false);
      setLoadMoreError(false);
      const completedSessions = await routinesRepository.getCompletedSessions(session.user.id);
      if (version !== requestVersion.current) return;
      if (cached && (
        cached.length !== completedSessions.length
        || cached.some((item, index) => item.id !== completedSessions[index]?.id)
      )) {
        clearSessionHistoryCache();
      }
      const currentPages = peekLoadedSessionHistory(session.user.id);
      if (currentPages && currentPages.sessions[0]?.id === completedSessions[0]?.id) {
        setSessions(currentPages.sessions);
        setHasMore(currentPages.hasMore);
        setPage(currentPages.page);
      } else {
        setSessions(completedSessions.slice(0, HISTORY_PAGE_SIZE));
        setHasMore(completedSessions.length > HISTORY_PAGE_SIZE);
        setPage(0);
      }
    } catch (err) {
      console.error('Error loading completed sessions:', err);
      if (version === requestVersion.current && !peekSessionHistory(requestedUserId ?? profile?.id)) {
        setHasError(true);
        setSessions([]);
      }
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  };

  const loadMore = async () => {
    if (loadingMore || !hasMore || !supabase) return;
    const version = requestVersion.current;
    setLoadingMore(true);
    setLoadMoreError(false);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user.id) throw new Error('Session unavailable');
      const nextPage = page + 1;
      const older = await routinesRepository.getCompletedSessions(session.user.id, nextPage);
      if (version !== requestVersion.current) return;
      setSessions(current => {
        const seen = new Set(current.map(item => item.id));
        return [...current, ...older.slice(0, HISTORY_PAGE_SIZE).filter(item => !seen.has(item.id))];
      });
      setPage(nextPage);
      setHasMore(older.length > HISTORY_PAGE_SIZE);
    } catch (error) {
      if (version === requestVersion.current) {
        console.error('Error loading older sessions:', error);
        setLoadMoreError(true);
      }
    } finally {
      if (version === requestVersion.current) setLoadingMore(false);
    }
  };

  useEffect(() => () => { requestVersion.current++; }, []);

  useEffect(() => {
    if (section === 'sessions') void loadSessions();
  }, [section]);

  return (
    <PageShell
      activeView="history"
      setView={setView}
      profile={profile}
      contentClassName=""
    >
      <header className="mb-8 space-y-3">
        <div className="flex items-center gap-3">
          <div className="h-1.5 w-12 rounded-full bg-primary/80"></div>
          <span className="text-[10px] font-black uppercase tracking-[0.4em] text-on-surface-variant">{t('history.activityLog')}</span>
        </div>
        <h1 className="font-headline text-[3.2rem] font-bold uppercase italic leading-none tracking-tight text-on-surface">
          {t('history.title')}
        </h1>
      </header>

      <div className="sticky top-[4.75rem] z-30 mb-6 grid grid-cols-2 gap-1 rounded-full border theme-hairline-border bg-surface-container-high/90 p-1 shadow-xl backdrop-blur-xl">
        <button
          type="button"
          onClick={() => {
            setSection('sessions');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          aria-pressed={section === 'sessions'}
          className={`rounded-full px-4 py-2.5 text-[0.7rem] font-black uppercase tracking-[0.12em] transition-colors ${section === 'sessions' ? 'bg-primary text-black' : 'text-on-surface-variant'}`}
        >
          {t('history.sessionsTab')}
        </button>
        <button
          type="button"
          onClick={() => {
            setSection('progress');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          aria-pressed={section === 'progress'}
          className={`rounded-full px-4 py-2.5 text-[0.7rem] font-black uppercase tracking-[0.12em] transition-colors ${section === 'progress' ? 'bg-primary text-black' : 'text-on-surface-variant'}`}
        >
          {t('history.progressTab')}
        </button>
      </div>

      {section === 'progress' && (
        <Suspense fallback={(
          <div className="flex min-h-72 items-center justify-center" role="status">
            <div className="h-12 w-12 animate-pulse rounded-full border-2 border-primary/30 border-t-primary" />
          </div>
        )}>
          <ProgressView userId={profile?.id} />
        </Suspense>
      )}

      {section === 'sessions' && loading && (
        <div className="flex flex-col items-center justify-center space-y-6 py-20">
          <div className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-primary/30 animate-spin">
            <History size={32} className="text-primary/60" />
          </div>
          <p className="font-headline text-sm font-semibold uppercase tracking-[0.2em] text-on-surface-variant">
            {t('history.loading')}
          </p>
        </div>
      )}

      {section === 'sessions' && hasError && !loading && (
        <div className="flex flex-col items-center justify-center space-y-6 py-20">
          <div className="flex h-20 w-20 items-center justify-center rounded-full border-2 border-secondary/40 bg-secondary/5">
            <History size={40} className="text-secondary/70" />
          </div>
          <div className="space-y-3 text-center">
            <p className="font-headline text-sm font-semibold uppercase tracking-[0.2em] text-secondary">
              {t('history.loadError')}
            </p>
            <button
              onClick={loadSessions}
              className="inline-flex items-center gap-2 rounded-[0.8rem] border border-secondary/40 px-4 py-2 text-sm font-bold uppercase tracking-[0.15em] text-secondary transition-colors hover:bg-secondary/10"
            >
              <RotateCcw size={14} />
              {t('history.retry')}
            </button>
          </div>
        </div>
      )}

      {section === 'sessions' && !loading && !hasError && sessions.length === 0 && (
        <div className="flex flex-col items-center justify-center space-y-6 py-20 opacity-50">
          <div className="flex h-24 w-24 items-center justify-center rounded-full border-2 border-dashed border-on-surface-variant">
            <History size={40} />
          </div>
          <p className="font-headline text-sm font-black uppercase italic tracking-[0.3em]">
            {t('history.empty')}
          </p>
          <p className="max-w-xs text-center text-xs text-on-surface-variant">
            {t('history.emptyHint')}
          </p>
        </div>
      )}

      {section === 'sessions' && !loading && !hasError && sessions.length > 0 && (
        <div className="space-y-3">
          {sessions.map((session) => {
            const isExpanded = expandedSessionId === session.id;

            return (
              <div
                key={session.id}
                className="overflow-hidden rounded-[1.2rem] border theme-hairline-border bg-surface-container-high text-left transition-all hover:border-outline hover:bg-surface-container-high/80"
              >
                <button
                  type="button"
                  onClick={() => setExpandedSessionId(isExpanded ? null : session.id)}
                  className="w-full p-4 text-left transition-all active:scale-[0.99]"
                >
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[0.75rem] font-bold uppercase tracking-[0.15em] text-on-surface-variant">
                        {formatSessionDate(session.endedAt, language)}
                      </p>
                      <h3 className="mt-1 font-headline text-[1.25rem] font-bold uppercase leading-tight tracking-[0.04em] text-primary">
                        {getSessionDayInfo(session)}
                      </h3>
                      <p className="mt-1 truncate text-[0.72rem] font-semibold uppercase tracking-[0.12em] text-on-surface-variant">
                        <span className="font-bold">{t('history.routineLabel')}</span>
                        <span aria-hidden="true"> · </span>
                        {session.routineName || t('history.unnamedRoutine')}
                      </p>
                    </div>
                    <ChevronDown
                      size={18}
                      className={`mt-1 shrink-0 text-on-surface-variant transition-transform ${isExpanded ? 'rotate-180 text-primary' : ''}`}
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div className="rounded-[0.7rem] bg-surface-container p-2 text-center">
                      <p className="text-[0.65rem] font-bold uppercase tracking-[0.1em] text-on-surface-variant">
                        {t('history.duration')}
                      </p>
                      <p className="font-headline text-[0.95rem] font-semibold text-on-surface">
                        {formatSessionDuration(session.startedAt.getTime(), session.endedAt.getTime())}
                      </p>
                    </div>
                    <div className="rounded-[0.7rem] bg-surface-container p-2 text-center">
                      <p className="text-[0.65rem] font-bold uppercase tracking-[0.1em] text-on-surface-variant">
                        {t('progress.externalVolume')}
                      </p>
                      <p className="font-headline text-[0.95rem] font-semibold text-secondary">
                        {session.days.some(day => day.exercises.some(ex => ex.sets.length > 0)) &&
                          session.days.every(day => day.exercises.every(ex => ex.sets.every(set => set.loadType === 'bodyweight')))
                          ? t('history.bodyOnly') : formatSessionVolume(session.totalVolumeWeight, 0, language)}
                      </p>
                      {session.totalVolumeMinutes > 0 && <p className="text-xs text-on-surface-variant">{t('history.timedWork')}: {formatSessionVolume(0, session.totalVolumeMinutes, language)}</p>}
                    </div>
                    <div className="rounded-[0.7rem] bg-surface-container p-2 text-center">
                      <p className="text-[0.65rem] font-bold uppercase tracking-[0.1em] text-on-surface-variant">
                        {t('routines.exercisePlural')}
                      </p>
                      <p className="font-headline text-[0.95rem] font-semibold text-on-surface">
                        {session.exerciseCount}
                      </p>
                    </div>
                  </div>
                </button>

                {isExpanded && (
                  <div className="space-y-4 border-t theme-hairline-border px-4 pb-4 pt-2">
                    {session.days.length === 0 ? (
                      <p className="rounded-[0.8rem] bg-surface-container p-3 text-sm text-on-surface-variant">
                        {t('history.noDetails')}
                      </p>
                    ) : (
                      session.days.map((day) => (
                        <section key={day.id} className="rounded-[0.9rem] bg-surface-container p-3">
                          <p className="mb-3 text-[0.72rem] font-black uppercase tracking-[0.18em] text-primary">
                            {getDayLabel(day)}
                          </p>
                          <div className="space-y-3">
                            {day.exercises.map((exercise) => (
                              <div key={exercise.id} className="rounded-[0.8rem] bg-surface-container-high/70 p-3">
                                <div className="mb-2 flex items-start justify-between gap-3">
                                  <h4 className="font-headline text-[1rem] font-semibold uppercase leading-tight text-on-surface">
                                    {getExerciseDisplayName(exercise, language) || t('history.unnamedExercise')}
                                  </h4>
                                  <span className="shrink-0 text-[0.62rem] font-bold uppercase tracking-[0.12em] text-on-surface-variant">
                                    {exercise.sets.length} {t(exercise.sets.length === 1 ? 'routines.setSingular' : 'routines.setPlural')}
                                  </span>
                                </div>

                                <div className="space-y-2">
                                  {exercise.sets.map((set) => (
                                    <div key={set.id} className="flex items-center justify-between gap-3 rounded-[0.65rem] bg-background/40 px-3 py-2">
                                      <span className="font-headline text-[0.95rem] font-semibold uppercase text-primary">
                                        {t('exerciseEditor.set')} {set.setNumber}
                                      </span>
                                      <span className="text-right text-[0.8rem] font-bold text-on-surface">
                                        {formatSessionSetValue(set, t)}
                                      </span>
                                    </div>
                                  ))}
                                </div>

                                {exercise.notes && (
                                  <p className="mt-2 text-xs italic leading-relaxed text-on-surface-variant">
                                    {exercise.notes}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        </section>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {hasMore && (
            <div className="flex flex-col items-center gap-2 pt-4">
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="theme-hairline-border rounded-lg border px-5 py-3 text-sm font-bold text-on-surface-variant disabled:opacity-50"
              >
                {loadingMore ? t('history.loading') : t('history.loadMore')}
              </button>
              {loadMoreError && <p role="alert" className="text-xs text-secondary">{t('history.loadError')}</p>}
            </div>
          )}
        </div>
      )}
    </PageShell>
  );
};
