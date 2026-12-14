import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { DragDropProvider } from '@dnd-kit/react';
import { useSortable } from '@dnd-kit/react/sortable';
import { move } from '@dnd-kit/helpers';
import { ArrowRight, ChevronDown, Edit2, GripVertical, Plus, Trash2 } from 'lucide-react';
import { PageShell } from '../components/layout/PageShell';
import { ConfirmDialog } from '../components/layout/ConfirmDialog';
import type { Routine, View, Exercise, RoutineDayExercise, UserProfile } from '../types';
import { useLanguage } from '../i18n/LanguageContext';
import { getExerciseDisplayName } from '../i18n/exerciseLocalization';

const SortableExerciseCard = ({
  dayId,
  item,
  index,
  disabled,
  onEdit,
  onDelete,
}: {
  dayId: string;
  item: RoutineDayExercise;
  index: number;
  disabled: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) => {
  const { language, t } = useLanguage();
  const exerciseName = getExerciseDisplayName(item.exercise, language);
  const { ref, handleRef, isDragging } = useSortable({
    id: item.id,
    index,
    group: dayId,
    disabled,
  });

  return (
    <motion.div
      ref={ref}
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95 }}
      key={item.id}
      className={`group relative flex items-center rounded-[1rem] border theme-hairline-border bg-surface-container-low/60 px-3 py-4 transition-[opacity,box-shadow,border-color] hover:border-primary/20 hover:shadow-[0_8px_30px_color-mix(in_srgb,var(--strong-foreground)_16%,transparent)] ${
        isDragging ? 'z-20 opacity-60 shadow-2xl' : ''
      }`}
    >
      <button
        ref={handleRef}
        type="button"
        disabled={disabled}
        className="mr-2 flex h-11 w-9 shrink-0 touch-none cursor-grab items-center justify-center rounded-xl text-on-surface-variant transition-colors hover:bg-primary/10 hover:text-primary active:cursor-grabbing disabled:cursor-wait disabled:opacity-35"
        title={t('routines.dragToReorder')}
        aria-label={`${t('routines.move')} ${exerciseName}`}
      >
        <GripVertical size={20} strokeWidth={2.4} />
      </button>

      <div className="min-w-0 flex-1 pr-2">
        <div className="break-words text-[0.9rem] font-bold leading-snug tracking-tight text-on-surface">{exerciseName}</div>
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[0.62rem] font-black uppercase tracking-[0.15em] text-primary">
            {item.exercise.sets.length} {t(item.exercise.sets.length === 1 ? 'routines.setSingular' : 'routines.setPlural')}
          </span>
          <span className="theme-muted-surface h-1 w-1 rounded-full" />
          <span className="text-[0.65rem] font-medium italic text-on-surface-variant">
            {item.exercise.muscle || item.exercise.muscleGroup}
          </span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onEdit}
          disabled={disabled}
          className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-container-highest text-on-surface-variant transition-all hover:bg-primary hover:text-black active:scale-90 disabled:opacity-35"
          title={t('routines.edit')}
        >
          <Edit2 size={15} strokeWidth={2.5} />
        </button>
        <button
          type="button"
          onClick={onDelete}
          disabled={disabled}
          className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-container-highest text-on-surface-variant transition-all hover:bg-red-500 hover:text-white active:scale-90 disabled:opacity-35"
          title={t('routines.delete')}
        >
          <Trash2 size={15} strokeWidth={2.5} />
        </button>
      </div>
    </motion.div>
  );
};

export const RoutineCreatorView = ({
  setView,
  onSave,
  nameDraft,
  setNameDraft,
  currentRoutine,
  selectedRoutineDayId,
  onSelectRoutineDay,
  onDeleteRoutineDay,
  onSelectMuscle,
  onDeleteExercise,
  onReorderExercises,
  onEditExercise,
  navigationSource,
  setNavigationSource,
  profile,
}: {
  setView: (v: View) => void;
  nameDraft: string | null;
  setNameDraft: (value: string | null) => void;
  onSave: (r: Partial<Routine>, targetSelection?: { dayNum?: number | 'core' }, shouldSync?: boolean) => Promise<Routine | void> | void;
  currentRoutine: Routine | null;
  selectedRoutineDayId: string | null;
  onSelectRoutineDay: (dayId: string | null) => void;
  onDeleteRoutineDay: (dayId: string) => void;
  onSelectMuscle: (muscle: string) => void;
  onDeleteExercise: (exId: string, dayId?: string) => void;
  onReorderExercises: (dayId: string, orderedExerciseIds: string[]) => Promise<void>;
  onEditExercise: (ex: Exercise, instanceId?: string) => void;
  navigationSource?: View;
  setNavigationSource: (view: View) => void;
  profile?: UserProfile | null;
}) => {
  const { t } = useLanguage();
  const name = nameDraft ?? currentRoutine?.name ?? '';
  const [choosing, setChoosing] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);
  const [adding, setAdding] = useState(false);
  const orderedDayEntries = [...(currentRoutine?.dayEntries ?? [])].sort((a, b) =>
    Number(a.dayType === 'core') - Number(b.dayType === 'core') || a.position - b.position);
  const activeDayEntry = orderedDayEntries.find(day => day.id === selectedRoutineDayId);
  const available = ([1, 2, 3, 4, 5, 6, 7, 'core'] as const).filter(num =>
    !orderedDayEntries.some(day => num === 'core' ? day.dayType === 'core' : day.dayNumber === num));
  const exit = () => setView(currentRoutine && navigationSource === 'routine-detail' ? 'routine-detail' : 'routines-list');

  const [errorCode, setErrorCode] = useState<'name' | 'exercise' | null>(null);
  const errorMsg = errorCode === 'name'
    ? t('routines.nameRequired')
    : errorCode === 'exercise'
      ? t('routines.exerciseRequired')
      : '';
  const [itemToTrash, setItemToTrash] = useState<{ type: 'day' | 'exercise'; id: string } | null>(null);
  const [isReordering, setIsReordering] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const hasUnsavedChanges = name.trim() !== (currentRoutine?.name ?? '').trim();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const busy = isSaving || isReordering || adding;
  const handleAddExerciseClick = async (localActiveDayNum: number | 'core', newDay = false) => {
    if (busy) return;
    if (newDay) {
      if (!name.trim()) {
        setErrorCode('name');
        document.getElementById('routine-name')?.focus();
        return;
      }
      setAdding(true);
      try {
        const days = currentRoutine?.days ?? [];
        const saved = await onSave({
          name: name.trim(),
          days: localActiveDayNum === 'core' ? days : [...new Set([...days, localActiveDayNum])].sort((a, b) => a - b),
          focus: localActiveDayNum === 'core' ? 'Dia core' : currentRoutine?.focus,
        }, { dayNum: localActiveDayNum }, false);
        if (!saved) return;
        setNameDraft(null);
      } finally {
        setAdding(false);
      }
    }

    // Navigation logic
    if (localActiveDayNum === 'core') {
      setNavigationSource('routine-creator');
      window.sessionStorage.setItem('kinetic.selectorSource', 'routine-creator');
      onSelectMuscle('core');
      setView('exercise-list');
    } else {
      setNavigationSource('routine-creator');
      window.sessionStorage.setItem('kinetic.selectorSource', 'routine-creator');
      setView('exercise-selector');
    }
  };

  const persistExerciseOrder = (orderedIds: string[]) => {
    if (!activeDayEntry || isReordering) {
      return;
    }

    const currentIds = activeDayEntry.exercises.map((exercise) => exercise.id);
    const orderChanged = orderedIds.some((id, index) => id !== currentIds[index]);
    if (!orderChanged) return;

    setIsReordering(true);
    void onReorderExercises(activeDayEntry.id, orderedIds)
      .catch(() => {
        // The app-level banner reports the failure and restores the previous order.
      })
      .finally(() => setIsReordering(false));
  };

  const handleGlobalSave = async () => {
    if (!name.trim()) {
      setErrorCode('name');
      window.scrollTo(0, 0);
      return;
    }
    const totalExercises = orderedDayEntries.reduce((acc, day) => acc + (day.exercises ?? []).length, 0);
    
    if (totalExercises === 0) {
      setErrorCode('exercise');
      const gridSection = document.getElementById('day-list-section');
      if (gridSection) {
        gridSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }
    
    setErrorCode(null);
    setIsSaving(true);

    try {
      const savedRoutine = await onSave({ name: name.trim() });
      if (!savedRoutine) {
        return;
      }

      exit();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <PageShell
        activeView="routine-creator"
        setView={setView}
        profile={profile}
        hasUnsavedChanges={hasUnsavedChanges}
        contentClassName="pb-32"
      >
        <section className="space-y-5">
          <header className="space-y-3">
             <div className="flex items-center justify-between gap-4">
               <div className="flex items-center gap-3">
                 <div className="h-1.5 w-12 rounded-full bg-primary/80"></div>
                 <span className="text-[10px] font-black uppercase tracking-[0.4em] text-on-surface-variant">{t('routines.planSetup')}</span>
               </div>
               <button
                 type="button"
                 disabled={busy}
                 onClick={() => hasUnsavedChanges ? setConfirmExit(true) : exit()}
                 className="shrink-0 text-[0.68rem] font-black uppercase tracking-[0.16em] text-on-surface-variant transition-colors hover:text-secondary"
               >
                 {t('common.cancel')}
               </button>
             </div>
             <h1 className="font-headline text-[2.5rem] font-bold uppercase italic leading-none tracking-tight text-on-surface">
                {currentRoutine ? t('routines.editRoutine') : t('routines.newRoutine')}
             </h1>
          </header>
          <div className="space-y-3">
            <label htmlFor="routine-name" className="block text-[0.62rem] font-bold uppercase tracking-[0.22em] text-on-surface-variant">
              {t('routines.name')}
            </label>
            {errorMsg && !name.trim() && (
              <motion.p initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} className="text-[0.62rem] font-bold uppercase tracking-widest text-secondary">
                {errorMsg}
              </motion.p>
            )}
            <div className="group relative">
              <input
                id="routine-name"
                disabled={busy}
                value={name}
                onChange={(e) => {
                  setNameDraft(e.target.value);
                  setErrorCode(null);
                }}
                className={`w-full rounded-[0.95rem] border bg-surface-container-highest px-4 py-4 text-base text-on-surface outline-none transition-all placeholder:text-on-surface-variant/45 focus:ring-2 focus:ring-primary/15 ${
                  errorMsg && !name.trim() ? 'border-secondary/50 focus:border-secondary' : 'border-transparent focus:border-primary/30'
                }`}
                placeholder={t('routines.namePlaceholder')}
                type="text"
              />
              <div className={`absolute bottom-0 left-0 h-0.5 w-0 rounded-full transition-all duration-300 group-focus-within:w-full ${errorMsg && !name.trim() ? 'bg-secondary' : 'bg-primary'}`}></div>
            </div>
          </div>

          <section id="day-list-section" className="scroll-mt-24 space-y-3">
            <h2 className="text-sm font-semibold">{t('routines.yourDays')}</h2>
            {orderedDayEntries.map(day => {
              const core = day.dayType === 'core';
              const dayNum = core ? 'core' : day.dayNumber!;
              const title = core ? 'CORE' : t('routines.day') + ' ' + dayNum;
              const custom = day.title && !/^(core|día core|dia core|(?:día|dia|day)\s*\d+)$/i.test(day.title.trim());
              const expanded = activeDayEntry?.id === day.id;
              return (
                <div key={day.id} className={`rounded-2xl border bg-surface-container ${expanded ? 'border-primary/60' : 'theme-hairline-border'}`}>
                  <div className="flex items-center pr-2">
                    <button disabled={busy} aria-expanded={expanded}
                      onClick={() => { setChoosing(false); onSelectRoutineDay(expanded ? null : day.id); }}
                      className="flex min-w-0 flex-1 items-center gap-2 p-4 text-left">
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold [overflow-wrap:anywhere]">{title}{custom && ' · ' + day.title}</span>
                        <span className="block text-sm text-on-surface-variant">{core && t('routines.optional') + ' · '}{day.exercises.length} {t(day.exercises.length === 1 ? 'routines.exerciseSingular' : 'routines.exercisePlural')}</span>
                      </span>
                      <ChevronDown size={18} className={expanded ? 'rotate-180' : ''} />
                    </button>
                    <button disabled={busy} aria-label={t('routines.deleteDay') + ': ' + title}
                      className="flex h-11 w-11 items-center justify-center rounded-full text-on-surface-variant hover:text-secondary"
                      onClick={() => setItemToTrash({ type: 'day', id: day.id })}><Trash2 size={17} /></button>
                  </div>
                  {expanded && <div className="space-y-3 px-3 pb-3">
                    <div id="active-day-exercises" className="space-y-3">
                      <DragDropProvider
                        onDragEnd={(event) => {
                          if (event.canceled || !activeDayEntry) return;

                          const currentIds = activeDayEntry.exercises.map((exercise) => exercise.id);
                          persistExerciseOrder(move(currentIds, event));
                        }}
                      >
                        <AnimatePresence mode="popLayout">
                          {activeDayEntry && activeDayEntry.exercises.length > 0 ? (
                            activeDayEntry.exercises.map((item, index) => (
                              <SortableExerciseCard
                                key={item.id}
                                dayId={activeDayEntry.id}
                                item={item}
                                index={index}
                                disabled={busy}
                                onEdit={() => onEditExercise(item.exercise, item.id)}
                                onDelete={() => setItemToTrash({ type: 'exercise', id: item.id })}
                              />
                            ))
                          ) : (
                            <motion.div
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              className="rounded-[1rem] border border-dashed theme-hairline-border px-4 py-10 text-center"
                            >
                              <p className="text-[0.65rem] font-bold uppercase tracking-[0.2em] text-on-surface-variant/40">
                                {t('routines.noExercises')}
                              </p>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </DragDropProvider>
                    </div>

                    <button
                      disabled={busy}
                      onClick={() => handleAddExerciseClick(dayNum)}
                      className={`w-full mt-2 rounded-[0.95rem] border border-dashed px-4 py-4 transition-all active:scale-[0.98] hover:bg-primary/10 group ${
                        errorCode === 'exercise' ? 'border-secondary bg-secondary/5' : 'border-primary/30 bg-primary/5'
                      }`}
                    >
                      <div className="flex items-center justify-center gap-2">
                        <Plus size={16} className={`${errorCode === 'exercise' ? 'text-secondary' : 'text-primary'} transition-transform group-hover:rotate-90`} />
                        <span className={`text-[0.72rem] font-bold uppercase tracking-[0.16em] ${errorCode === 'exercise' ? 'text-secondary' : 'text-primary'}`}>
                          {t('routines.addExerciseTo')} {dayNum === 'core' ? 'CORE' : `${t('routines.day')} ${dayNum}`}
                        </span>
                      </div>
                    </button>
                    {errorCode === 'exercise' && (
                      <motion.p
                        initial={{ opacity: 0, y: -5 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="mt-2 text-center text-[10px] font-bold uppercase tracking-widest text-secondary"
                      >
                        {errorMsg}
                      </motion.p>
                    )}
                  </div>}
                </div>
              );
            })}
            {available.length > 0 && <>
              <button disabled={busy} aria-expanded={choosing} onClick={() => setChoosing(!choosing)}
                className="theme-primary-text flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-primary/50 bg-primary/5">
                <Plus size={18} />{t('routines.addDay')}
              </button>
              {choosing && <div className="space-y-2">
                <p className="text-sm text-on-surface-variant">{t('routines.pickDayHint')}</p>
                <div className="flex flex-wrap gap-2">
                  {available.map(num => <button key={num} disabled={busy}
                    className="min-h-11 rounded-xl bg-surface-container-high px-3"
                    onClick={() => handleAddExerciseClick(num, true)}>
                    {num === 'core' ? 'CORE · ' + t('routines.optional') : t('routines.day') + ' ' + num}
                  </button>)}
                </div>
              </div>}
            </>}
            {errorCode === 'exercise' && !activeDayEntry && <p role="alert" className="text-sm text-secondary">{errorMsg}</p>}
          </section>

          <div className="space-y-3">
            <p role="status" className="text-sm text-on-surface-variant">{t(isReordering ? 'routines.saving' : !currentRoutine ? 'routines.pickDayHint' : hasUnsavedChanges ? 'routines.namePending' : currentRoutine.syncPending ? 'routines.localHint' : 'routines.saveHint')}</p>
            <button
              type="button"
              onClick={handleGlobalSave}
              disabled={busy}
              className="neon-button flex w-full items-center justify-center gap-3 rounded-[1.2rem] py-5 shadow-[0_20px_50px_rgba(212,255,0,0.25)] transition-all active:scale-[0.97] disabled:cursor-wait disabled:opacity-60"
            >
              <span className="font-headline text-[1.1rem] font-bold uppercase tracking-[0.15em] text-black">
                {isSaving ? t('routines.saving') : t('routines.save')}
              </span>
              <ArrowRight size={20} strokeWidth={3} className="text-black" />
            </button>
          </div>
        </section>

        <ConfirmDialog isOpen={confirmExit} title={t('navigation.unsavedTitle')} message={t('navigation.unsavedMessage')} confirmText={t('navigation.leave')} cancelText={t('navigation.stay')} onCancel={() => setConfirmExit(false)} onConfirm={exit} />
        <ConfirmDialog
          isOpen={!!itemToTrash}
          title={itemToTrash?.type === 'day' ? t('routines.deleteDay') : t('routines.deleteExercise')}
          message={itemToTrash?.type === 'day' 
            ? t('routines.deleteDayConfirm')
            : t('routines.deleteExerciseConfirm')}
          confirmText={t('routines.delete')}
          cancelText={t('common.cancel')}
          variant="danger"
          onConfirm={() => {
            if (itemToTrash) {
              if (itemToTrash.type === 'day') onDeleteRoutineDay(itemToTrash.id);
              else onDeleteExercise(itemToTrash.id, activeDayEntry?.id);
            }
            setItemToTrash(null);
          }}
          onCancel={() => setItemToTrash(null)}
        />
      </PageShell>
    </>
  );
};
