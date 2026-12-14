import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { AlertTriangle, CheckCircle2, Download, Ellipsis, Edit2, Play, Plus, Trash2, Upload, X } from 'lucide-react';
import { supabase } from '../lib/supabase/client';
import { formatSessionDate } from '../utils/formatting';
import { RoutineSyncPendingBadge } from '../components/RoutineSyncPendingBadge';
import { PageShell } from '../components/layout/PageShell';
import { ConfirmDialog } from '../components/layout/ConfirmDialog';
import { downloadRoutineAsJson } from '../utils/routineExport';
import { importRoutineFromJson, RoutineImportError, type RoutineImportWarning } from '../utils/routineImport';
import type { Routine, View, UserProfile } from '../types';
import { useLanguage } from '../i18n/LanguageContext';
import type { TranslationKey } from '../i18n/translations';

const importErrorKeys: Record<RoutineImportError['code'], TranslationKey> = {
  invalidJson: 'routines.import.invalidJson',
  invalidFormat: 'routines.import.invalidFormat',
  unsupportedVersion: 'routines.import.unsupportedVersion',
  invalidRoutineData: 'routines.import.invalidRoutineData',
  noConnection: 'routines.import.noConnection',
  muscleGroupMissing: 'routines.import.muscleGroupMissing',
  customCreateFailed: 'routines.import.customCreateFailed',
  noSession: 'routines.import.noSession',
  routineSaveFailed: 'routines.import.routineSaveFailed',
  daySaveFailed: 'routines.import.daySaveFailed',
  exerciseSaveFailed: 'routines.import.exerciseSaveFailed',
  setsSaveFailed: 'routines.import.setsSaveFailed',
  authenticationRequired: 'routines.import.authenticationRequired',
};

const importWarningKeys: Record<RoutineImportWarning['code'], TranslationKey> = {
  matchedByName: 'routines.import.warning.matchedByName',
  customReused: 'routines.import.warning.customReused',
  customCreated: 'routines.import.warning.customCreated',
};

function revealActions(element: HTMLDivElement | null) {
  element?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}

interface RoutinesListViewProps {
  setView: (view: View) => void;
  routines: Routine[];
  onNewRoutine: () => void;
  setCurrentRoutine: (routine: Routine | null) => void;
  onDeleteRoutine: (routineId: string) => void;
  onImportRoutine?: (routine: Routine) => void;
  profile?: UserProfile | null;
}

export const RoutinesListView = ({
  setView,
  routines,
  onNewRoutine,
  setCurrentRoutine,
  onDeleteRoutine,
  onImportRoutine,
  profile,
}: RoutinesListViewProps) => {
  const { t, language } = useLanguage();
  const [openId, setOpenId] = useState<string | null>(null);
  const [dates, setDates] = useState<Map<string, string | null>>(new Map());
  const userId = profile?.id;
  useEffect(() => {
    if (!userId || !supabase) return;
    const controller = new AbortController();
    // Limit the nested relation, not the number of routines.
    void supabase.from('routines').select('id,routine_sessions(ended_at)')
      .eq('user_id', userId).eq('is_active', true)
      .eq('routine_sessions.user_id', userId).eq('routine_sessions.status', 'completed')
      .order('ended_at', { referencedTable: 'routine_sessions', ascending: false, nullsFirst: false })
      .limit(1, { referencedTable: 'routine_sessions' })
      .abortSignal(controller.signal)
      .then(({ data }) => {
        if (!controller.signal.aborted && data) {
          setDates(new Map(data.map(row => [row.id, row.routine_sessions?.[0]?.ended_at ?? null])));
        }
      });
    return () => controller.abort();
  }, [userId]);
  const [routineToTrash, setRoutineToTrash] = useState<Routine | null>(null);

  // Import state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importResult, setImportResult] = useState<{
    success: boolean;
    routineName?: string;
    warnings?: RoutineImportWarning[];
    error?: string;
  } | null>(null);

  const formatImportError = (error: RoutineImportError) => {
    const base = t(importErrorKeys[error.code]);
    if (error.context.exerciseName) return `${base} "${error.context.exerciseName}".`;
    if (error.context.dayTitle) return `${base} "${error.context.dayTitle}".`;
    if (error.code === 'unsupportedVersion' && error.context.version) {
      return `${base} (${t('common.version')} ${error.context.version})`;
    }
    return base;
  };

  const formatImportWarning = (warning: RoutineImportWarning) =>
    `"${warning.exerciseName}": ${t(importWarningKeys[warning.code])}`;

  const handleImportClick = () => fileInputRef.current?.click();

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // Reset input so same file can be re-imported
    e.target.value = '';

    setIsImporting(true);
    setImportResult(null);

    try {
      const text = await file.text();
      const result = await importRoutineFromJson(text);
      setImportResult({
        success: true,
        routineName: result.routine.name,
        warnings: result.warnings,
      });
      onImportRoutine?.(result.routine);
    } catch (err) {
      const message =
        err instanceof RoutineImportError
          ? formatImportError(err)
          : t('routines.unexpectedImportError');
      setImportResult({ success: false, error: message });
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <PageShell activeView="routines-list" setView={setView} profile={profile}>
      <header className="mb-5">
        <div className="flex items-center justify-between gap-3">
          <h1 className="font-headline text-[2.5rem] font-bold uppercase italic leading-tight">{t('routines.myRoutines')}</h1>
          <button onClick={onNewRoutine} aria-label={t('routines.create')} title={t('routines.create')}
            className="neon-button flex h-11 w-11 shrink-0 items-center justify-center rounded-full">
            <Plus size={23} strokeWidth={2.6} />
          </button>
        </div>
        <button id="import-routine-btn" onClick={handleImportClick} disabled={isImporting}
          className="mt-2 flex min-h-11 items-center gap-2 rounded-full border theme-hairline-border bg-surface-container px-4 text-on-surface disabled:opacity-50">
          <Upload size={16} />
          <span className="text-sm font-semibold">{isImporting ? t('routines.importing') : t('routines.importShort')}</span>
        </button>
        <input ref={fileInputRef} type="file" accept=".json,.kinetic.json" className="hidden" onChange={handleFileChange} />
      </header>
      {!routines.length && (
        <div className="rounded-3xl border border-dashed theme-hairline-border p-6 text-center">
          <p className="font-headline text-2xl font-bold">{t('routines.empty')}</p>
          <button onClick={onNewRoutine} className="neon-button mt-4 w-full rounded-2xl py-3">{t('routines.create')}</button>
        </div>
      )}
      <div className="space-y-3">
        {routines.map(routine => {
          const entries = routine.dayEntries;
          const days = entries?.filter(day => day.dayType === 'weekday').length ?? routine.days.length;
          const count = entries?.reduce((sum, day) => sum + day.exercises.length, 0) ?? routine.exercises.length;
          const last = dates.get(routine.id);
          const expanded = openId === routine.id;
          const openRoutine = () => {
            setCurrentRoutine(routine);
            setView('routine-detail');
          };
          return (
            <article key={routine.id} className="rounded-3xl border theme-hairline-border bg-surface-container p-4">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <h2 className="text-lg font-bold leading-tight">
                    <button onClick={openRoutine} className="text-left [overflow-wrap:anywhere]">{routine.name}</button>
                  </h2>
                  {routine.syncPending && <RoutineSyncPendingBadge />}
                  <p className="mt-1 text-sm text-on-surface-variant">
                    {days} {t(days === 1 ? 'routines.day' : 'routines.dayPlural')}{entries?.some(day => day.dayType === 'core') && ' + CORE'} · {count} {t(count === 1 ? 'routines.exerciseSingular' : 'routines.exercisePlural')}
                  </p>
                </div>
                <div onBlur={event => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setOpenId(null);
                }} onKeyDown={event => {
                  if (event.key === 'Escape') {
                    setOpenId(null);
                    event.currentTarget.querySelector('button')?.focus();
                  }
                }} className="relative shrink-0">
                  <button aria-expanded={expanded} aria-label={t('session.routineActions') + ': ' + routine.name}
                    onClick={event => {
                      event.currentTarget.focus({ preventScroll: true });
                      setOpenId(expanded ? null : routine.id);
                    }} className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-container-highest">
                    <Ellipsis />
                  </button>
                  {expanded && (
                    <div ref={revealActions} className="absolute right-0 top-12 z-20 w-52 scroll-mb-[calc(7rem+env(safe-area-inset-bottom))] rounded-2xl border theme-hairline-border bg-surface-container-low p-1 shadow-xl [&>button]:flex [&>button]:min-h-11 [&>button]:w-full [&>button]:items-center [&>button]:gap-3 [&>button]:rounded-xl [&>button]:px-3 [&>button:hover]:bg-surface-container-highest"
                      onMouseDown={event => event.preventDefault()}>
                      <button onClick={() => { setCurrentRoutine(routine); setView('routine-creator'); }}>
                        <Edit2 size={17} />{t('routines.edit')}
                      </button>
                      <button id={`export-routine-${routine.id}`} onClick={() => {
                        setOpenId(null);
                        downloadRoutineAsJson(routine, profile?.username ?? null);
                      }}><Download size={17} />{t('routines.export')}</button>
                      <button className="text-error" onClick={() => { setOpenId(null); setRoutineToTrash(routine); }}>
                        <Trash2 size={17} />{t('routines.delete')}
                      </button>
                    </div>
                  )}
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between gap-3">
                <div className="text-xs text-on-surface-variant">
                  {last !== undefined && <><span className="block">{t('dashboard.lastSession')}</span>
                    <span className="font-medium text-on-surface">{last ? formatSessionDate(last, language) : t('dashboard.noRecords')}</span></>}
                </div>
                <button onClick={openRoutine} className="neon-button flex min-h-11 shrink-0 items-center gap-2 rounded-full px-4">
                  <Play size={15} fill="currentColor" /><span className="text-sm font-bold">{t('routines.train')}</span>
                </button>
              </div>
            </article>
          );
        })}
      </div>

      <ConfirmDialog
        isOpen={!!routineToTrash}
        title={t('routines.deleteRoutine')}
        message={`${t('routines.deleteRoutinePrefix')} "${routineToTrash?.name}" ${t('routines.deleteRoutineSuffix')}`}
        confirmText={t('routines.delete')}
        cancelText={t('common.cancel')}
        variant="danger"
        onConfirm={() => {
          if (routineToTrash) {
            onDeleteRoutine(routineToTrash.id);
          }
          setRoutineToTrash(null);
        }}
        onCancel={() => setRoutineToTrash(null)}
      />

      {/* Modal de resultado de importación */}
      <AnimatePresence>
        {importResult && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 px-5 py-[calc(env(safe-area-inset-top)+1.25rem)] backdrop-blur-sm"
            onClick={() => setImportResult(null)}
          >
            <motion.div
              initial={{ y: 16, scale: 0.96, opacity: 0 }}
              animate={{ y: 0, scale: 1, opacity: 1 }}
              exit={{ y: 12, scale: 0.97, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 300, damping: 28 }}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-labelledby="routine-import-result-title"
              className="max-h-[calc(100dvh-2.5rem)] w-full max-w-sm overflow-y-auto rounded-[2rem] border theme-hairline-border bg-surface-container p-6 shadow-2xl"
            >
              <div className={`mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl ${
                importResult.success
                  ? 'bg-emerald-500/20 text-emerald-400'
                  : 'bg-red-500/20 text-red-400'
              }`}>
                {importResult.success
                  ? <CheckCircle2 size={28} />
                  : <AlertTriangle size={28} />}
              </div>

              <h3 id="routine-import-result-title" className="text-center font-headline text-2xl font-black uppercase italic leading-tight text-on-surface">
                {importResult.success ? t('routines.imported') : t('routines.importError')}
              </h3>

              {importResult.success && importResult.routineName && (
                <div className="mt-4 rounded-2xl bg-surface-container-high px-4 py-3 text-center">
                  <p className="text-base font-black text-primary">{importResult.routineName}</p>
                  <p className="mt-1 text-xs font-semibold leading-relaxed text-on-surface-variant">
                    {t('routines.importSuccessHint')}
                  </p>
                </div>
              )}

              {importResult.error && (
                <p className="mt-3 text-sm text-red-400">{importResult.error}</p>
              )}

              {/* Advertencias */}
              {importResult.warnings && importResult.warnings.length > 0 && (
                <div className="mt-4 space-y-2 rounded-2xl bg-amber-500/10 p-4">
                  <p className="text-[9px] font-black uppercase tracking-widest text-amber-400">{t('routines.warnings')}</p>
                  {importResult.warnings.map((w, i) => (
                    <p key={i} className="text-xs text-amber-300/80 leading-snug">{formatImportWarning(w)}</p>
                  ))}
                </div>
              )}

              <button
                onClick={() => setImportResult(null)}
                className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-4 py-3 text-sm font-black uppercase tracking-widest text-black transition-all hover:opacity-90 active:scale-95"
              >
                {importResult.success ? <CheckCircle2 size={18} /> : <X size={18} />}
                {importResult.success ? t('common.done') : t('common.close')}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </PageShell>
  );
};
