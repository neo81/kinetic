import { catalogRequest } from '../app/recentRequests';
import React, { useEffect, useState, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowLeft, Search, Loader2, Star, User, Edit2, Trash2,
  SlidersHorizontal, X, ChevronDown, AlertTriangle,
} from 'lucide-react';
import { PageShell } from '../components/layout/PageShell';
import type { Exercise, ExerciseEquipmentFilter, ExerciseFilter, ExerciseSourceFilter, UserProfile, View } from '../types';
import { supabase, isSupabaseConfigured } from '../lib/supabase/client';
import { fallbackExerciseLibrary } from '../app/initialData';
import { matchesExercise } from '../utils/exerciseSearch';
import { refreshInbox } from '../features/catalog/ReviewInbox';
import { EXERCISE_GROUP_IMAGES, getExerciseGroupImage } from '../utils/exerciseGroupImages';
import { useLanguage } from '../i18n/LanguageContext';
import type { TranslationKey } from '../i18n/translations';
import { getExerciseDisplayDescription, getExerciseDisplayName } from '../i18n/exerciseLocalization';

// ─── Types ────────────────────────────────────────────────────────────────────

type ExerciseLibraryItem = Exercise & {
  aliases?: string[];
  type?: string;
  pr?: string;
  img?: string;
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

const EQUIPMENT_OPTIONS: ExerciseEquipmentFilter[] = [
  'Todos', 'Barra', 'Mancuerna', 'Maquina', 'Peso corporal', 'Cable',
];
const DEFAULT_FILTER: ExerciseFilter = {
  equipment: 'Todos',
  source: 'todos',
  onlyFavorites: false,
};
const FOCUSED_EXERCISE_STORAGE_KEY = 'kinetic.focusedExerciseId';
const equipmentKeys: Record<string, TranslationKey> = {
  Todos: 'equipment.all',
  'Peso corporal': 'equipment.bodyweight',
  Barra: 'equipment.barbell',
  Mancuerna: 'equipment.dumbbell',
  Mancuernas: 'equipment.dumbbell',
  Maquina: 'equipment.machine',
  Máquina: 'equipment.machine',
  Cable: 'equipment.cable',
  Polea: 'equipment.cable',
  Estación: 'equipment.station',
  Disco: 'equipment.plate',
  'Banco Romano': 'equipment.romanBench',
};
const muscleKeys: Record<string, TranslationKey> = {
  hombros: 'muscle.hombros', pectorales: 'muscle.pectorales', biceps: 'muscle.biceps',
  abdomen: 'muscle.abdomen', oblicuos: 'muscle.oblicuos', antebrazo: 'muscle.antebrazo',
  abductores: 'muscle.abductores', aductores: 'muscle.aductores', cuadriceps: 'muscle.cuadriceps',
  trapecio: 'muscle.trapecio', triceps: 'muscle.triceps', dorsales: 'muscle.dorsales',
  lumbares: 'muscle.lumbares', gluteos: 'muscle.gluteos', isquiotibiales: 'muscle.isquiotibiales',
  pantorrillas: 'muscle.pantorrillas',
};
const normalizeLabel = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ─── Delete Confirmation Modal ─────────────────────────────────────────────────

const DeleteConfirmModal = ({
  exerciseName,
  onConfirm,
  onCancel,
  isDeleting,
}: {
  exerciseName: string;
  onConfirm: () => void;
  onCancel: () => void;
  isDeleting: boolean;
}) => {
  const { t } = useLanguage();
  return (
  <motion.div
    initial={{ opacity: 0 }}
    animate={{ opacity: 1 }}
    exit={{ opacity: 0 }}
    className="theme-overlay fixed inset-0 z-50 flex items-end justify-center px-4 pb-8 backdrop-blur-sm"
    onClick={onCancel}
  >
    <motion.div
      initial={{ y: 60, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: 60, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 280, damping: 28 }}
      className="theme-elevated-surface w-full max-w-sm rounded-[2rem] p-6"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-500/10 text-red-400">
        <AlertTriangle size={22} strokeWidth={2.5} />
      </div>
      <h3 className="mb-1 font-headline text-lg font-black uppercase tracking-tight text-on-surface">
        {t('engine.deleteExercise')}
      </h3>
      <p className="mb-6 text-sm font-medium leading-relaxed text-on-surface-variant">
        {t('engine.deletePrefix')} <span className="font-bold text-on-surface">"{exerciseName}"</span>? {t('engine.deleteSuffix')}
      </p>
      <div className="flex gap-3">
        <button
          onClick={onCancel}
          className="theme-muted-surface theme-interactive-hover flex-1 rounded-xl py-3 text-xs font-bold uppercase tracking-widest text-on-surface-variant transition-colors"
        >
          {t('common.cancel')}
        </button>
        <button
          onClick={onConfirm}
          disabled={isDeleting}
          className="flex-1 rounded-xl bg-red-500/80 py-3 text-xs font-bold uppercase tracking-widest text-on-background hover:bg-red-500 disabled:opacity-50 transition-colors"
        >
          {isDeleting ? t('engine.deleting') : t('routines.delete')}
        </button>
      </div>
    </motion.div>
  </motion.div>
  );
};

// ─── Filter Panel ──────────────────────────────────────────────────────────────

const FilterPanel = ({
  filters,
  onChange,
  resultCount,
}: {
  filters: ExerciseFilter;
  onChange: (f: ExerciseFilter) => void;
  resultCount: number;
}) => {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);

  const hasActiveFilters =
    filters.equipment !== 'Todos' ||
    filters.source !== 'todos' ||
    filters.onlyFavorites;

  const activeCount = [
    filters.equipment !== 'Todos',
    filters.source !== 'todos',
    filters.onlyFavorites,
  ].filter(Boolean).length;

  return (
    <div className="space-y-3">
      {/* Toggle button */}
      <div className="flex items-center justify-between">
        <button
          onClick={() => setOpen((v) => !v)}
          className={`flex items-center gap-2 rounded-full border px-4 py-2 text-[11px] font-black uppercase tracking-widest transition-all ${
            hasActiveFilters
              ? 'border-primary bg-primary/10 text-primary'
              : 'theme-hairline-border theme-muted-surface text-on-surface-variant hover:border-outline'
          }`}
        >
          <SlidersHorizontal size={13} strokeWidth={2.5} />
          {t('engine.filters')}
          {activeCount > 0 && (
            <span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[9px] font-black text-black">
              {activeCount}
            </span>
          )}
          <ChevronDown
            size={13}
            strokeWidth={2.5}
            className={`transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </button>

        <span className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant/50">
          {resultCount} {t(resultCount === 1 ? 'engine.result' : 'engine.results')}
        </span>
      </div>

      {/* Expandable panel */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="theme-hairline-border theme-muted-surface rounded-[1.5rem] border p-5 space-y-5 backdrop-blur-sm">

              {/* Equipamiento */}
              <div>
                <p className="mb-2.5 text-[9px] font-black uppercase tracking-[0.3em] text-on-surface-variant/60">
                  {t('engine.equipment')}
                </p>
                <div className="flex flex-wrap gap-2">
                  {EQUIPMENT_OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      onClick={() => onChange({ ...filters, equipment: opt })}
                      className={`rounded-full border px-3 py-1.5 text-[10px] font-black uppercase tracking-wider transition-all ${
                        filters.equipment === opt
                          ? 'border-primary bg-primary text-black shadow-md'
                          : 'theme-hairline-border theme-muted-surface text-on-surface-variant hover:border-outline'
                      }`}
                    >
                      {t(equipmentKeys[opt] ?? 'engine.unspecified')}
                    </button>
                  ))}
                </div>
              </div>

              {/* Fuente */}
              <div>
                <p className="mb-2.5 text-[9px] font-black uppercase tracking-[0.3em] text-on-surface-variant/60">
                  {t('engine.source')}
                </p>
                <div className="flex gap-2">
                  {([
                    { val: 'todos', label: t('engine.all') },
                    { val: 'global', label: t('engine.catalog') },
                    { val: 'custom', label: t('engine.myExercises') },
                  ] as { val: ExerciseSourceFilter; label: string }[]).map(({ val, label }) => (
                    <button
                      key={val}
                      onClick={() => onChange({ ...filters, source: val })}
                      className={`flex-1 rounded-xl border py-2 text-[10px] font-black uppercase tracking-wider transition-all ${
                        filters.source === val
                          ? 'border-primary bg-primary text-black'
                          : 'theme-hairline-border theme-muted-surface text-on-surface-variant hover:border-outline'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Solo favoritos */}
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-black uppercase tracking-[0.2em] text-on-surface-variant">
                  {t('engine.favoritesOnly')}
                </p>
                <button
                  onClick={() => onChange({ ...filters, onlyFavorites: !filters.onlyFavorites })}
                  className={`flex h-7 w-12 items-center rounded-full border px-1 transition-all ${
                    filters.onlyFavorites
                      ? 'border-primary bg-primary justify-end'
                      : 'theme-hairline-border theme-muted-surface justify-start'
                  }`}
                >
                  <span className={`h-5 w-5 rounded-full shadow transition-all ${
                    filters.onlyFavorites ? 'theme-inverted-surface' : 'bg-on-surface-variant/40'
                  }`} />
                </button>
              </div>

              {/* Reset */}
              {hasActiveFilters && (
                <button
                  onClick={() => onChange(DEFAULT_FILTER)}
                  className="flex w-full items-center justify-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-on-surface-variant/50 hover:text-primary transition-colors"
                >
                  <X size={11} strokeWidth={3} />
                  {t('engine.clearFilters')}
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

// ─── Exercise Card ─────────────────────────────────────────────────────────────

type ExerciseCardProps = {
  exercise: ExerciseLibraryItem;
  muscle: string;
  index: number;
  onSelect: (e: Exercise) => void;
  onEdit: (e: ExerciseLibraryItem, ev: React.MouseEvent) => void;
  onToggleFavorite: (e: ExerciseLibraryItem) => void | Promise<void>;
  onDeleteRequest: (e: ExerciseLibraryItem) => void;
  isTogglingFavorite: boolean;
  isViewerMode: boolean;
};

const ExerciseCard: React.FC<ExerciseCardProps> = ({
  exercise,
  muscle,
  index,
  onSelect,
  onEdit,
  onToggleFavorite,
  onDeleteRequest,
  isTogglingFavorite,
  isViewerMode,
}) => {
  const { language, t } = useLanguage();
  return (
  <motion.div
    initial={{ opacity: 0, y: 30 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ delay: index * 0.04, type: 'spring', stiffness: 100 }}
    className="group relative flex cursor-pointer flex-col overflow-hidden rounded-[1.2rem] border theme-hairline-border bg-surface-container-low transition-all duration-300 hover:scale-[1.02] hover:shadow-[0_20px_50px_color-mix(in_srgb,var(--strong-foreground)_18%,transparent)]"
  >
    {/* Image area */}
    <div
      className="theme-contrast-surface relative flex aspect-[4/3] w-full items-center justify-center p-2"
      onClick={() => onSelect(exercise)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(exercise);
        }
      }}
      role="button"
      tabIndex={0}
    >
      {/* Favorite button */}
      <button
        className={`absolute right-2.5 top-2.5 z-10 flex h-7 w-7 items-center justify-center rounded-full border transition-all active:scale-90 ${
          exercise.isFavorite
            ? 'border-secondary/30 bg-secondary/10 text-secondary'
            : 'theme-hairline-border theme-inverted-surface text-on-background/25 hover:text-secondary'
        } ${isTogglingFavorite ? 'pointer-events-none opacity-50' : ''}`}
        onClick={(ev) => { ev.stopPropagation(); onToggleFavorite(exercise); }}
        title={exercise.isFavorite ? t('engine.removeFavorite') : t('engine.addFavorite')}
      >
        <Star
          size={13}
          strokeWidth={2.5}
          fill={exercise.isFavorite ? 'currentColor' : 'none'}
        />
      </button>
      <img
        src={exercise.image ?? getExerciseGroupImage(exercise.muscleGroupCode ?? muscle)}
        alt={t('engine.exerciseImage')}
        className="h-[90%] w-[90%] object-contain mix-blend-multiply opacity-90"
      />
    </div>

    {/* Info area */}
    <div
      className="flex w-full flex-col bg-surface-container p-4"
      onClick={() => onSelect(exercise)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(exercise);
        }
      }}
      role="button"
      tabIndex={0}
    >
      <div className="flex items-start justify-between">
        <h3 className="break-words text-sm font-semibold leading-tight text-on-surface group-hover:text-primary transition-colors pr-2">
          {getExerciseDisplayName(exercise, language)}
        </h3>
        {exercise.isCustom && (
          <div className="flex shrink-0 items-center justify-center rounded bg-primary/20 px-1.5 py-0.5 border border-primary/30 ml-2">
            <User size={10} strokeWidth={3} className="text-primary mr-1" />
            <span className="text-[8px] font-black uppercase text-primary tracking-wider">{t('engine.custom')}</span>
          </div>
        )}
      </div>
      {exercise.equipment && (
        <span className="mt-1 text-[10px] font-medium tracking-wide text-on-surface-variant/60">
          ({exercise.equipment && equipmentKeys[exercise.equipment] ? t(equipmentKeys[exercise.equipment]) : exercise.equipment})
        </span>
      )}
    </div>

    {/* Custom exercise actions */}
    {exercise.isCustom && (
      <div className="theme-hairline-top flex border-t bg-surface-container-low">
        <button
          onClick={(ev) => onEdit(exercise, ev)}
          className="theme-hairline-right flex flex-1 items-center justify-center gap-1.5 border-r py-2.5 text-[9px] font-black uppercase tracking-wider text-on-surface-variant transition-colors hover:text-primary"
        >
          <Edit2 size={10} strokeWidth={2.5} />
          {t('routines.edit')}
        </button>
        <button
          onClick={(ev) => { ev.stopPropagation(); onDeleteRequest(exercise); }}
          className="flex flex-1 items-center justify-center gap-1.5 py-2.5 text-[9px] font-black uppercase tracking-wider text-on-surface-variant hover:text-red-400 transition-colors"
        >
          <Trash2 size={10} strokeWidth={2.5} />
          {t('routines.delete')}
        </button>
      </div>
    )}
  </motion.div>
  );
};

// ─── Create / Edit Form ────────────────────────────────────────────────────────

const ExerciseForm = ({
  muscle,
  editingId,
  initialName,
  initialEquipment,
  initialImage,
  onSave,
  onCancel,
  isSubmitting,
  nameErrorCode,
}: {
  muscle: string;
  editingId: string | null;
  initialName: string;
  initialEquipment: string;
  initialImage: string;
  onSave: (name: string, equipment: string, group: string, image: string, suggest: boolean) => void;
  onCancel: () => void;
  isSubmitting: boolean;
  nameErrorCode: 'duplicate' | 'save' | null;
}) => {
  const { t } = useLanguage();
  const nameError = nameErrorCode === 'duplicate'
    ? t('engine.duplicateName')
    : nameErrorCode === 'save'
      ? t('engine.saveError')
      : '';
  const [name, setName] = useState(initialName);
  const [equipment, setEquipment] = useState(initialEquipment);
  const [group, setGroup] = useState(muscle);
  const [image, setImage] = useState(initialImage);
  const [gallery, setGallery] = useState(false);
  const [suggest, setSuggest] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const canSave = name.trim().length >= 3 && name.trim().length <= 60;

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
      className="theme-elevated-surface rounded-[2rem] p-6"
    >
      <h3 className="mb-4 font-headline text-xl font-black uppercase italic tracking-widest text-on-surface">
        {editingId ? t('engine.editExercise') : t('engine.createNew')}
      </h3>
      <div className="space-y-3">
        <label className="block space-y-2 text-sm text-on-surface">
          <span>{t('engine.optionalGroup')}</span>
          <span className="relative block">
            <select className="theme-hairline-border theme-input-surface block w-full appearance-none rounded-xl border py-4 pl-5 pr-12 text-sm text-on-surface outline-none focus:border-primary/50" value={group} onChange={e => setGroup(e.target.value)}>
              <option value=""></option>
              {Object.entries(muscleKeys).map(([code,key]) => <option key={code} value={code}>{t(key)}</option>)}
            </select>
            <ChevronDown aria-hidden="true" size={18} className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-on-surface-variant" />
          </span>
        </label>
        {/* Nombre */}
        <div>
          <label htmlFor="exercise-name" className="mb-2 block text-sm text-on-surface">{t('engine.exerciseName')}</label>
          <input
            id="exercise-name"
            ref={inputRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('engine.namePlaceholder')}
            maxLength={60}
            className={`theme-input-surface w-full rounded-xl border px-5 py-4 text-sm text-on-surface outline-none transition-colors focus:border-primary/50 ${
              nameError ? 'border-red-500/60' : 'theme-hairline-border'
            }`}
          />
          <div className="mt-1 flex justify-between px-1">
            {nameError ? (
              <span className="text-[10px] text-red-400 font-medium">{nameError}</span>
            ) : (
              <span />
            )}
            <span className={`text-[10px] font-medium ${name.length > 55 ? 'text-secondary' : 'text-on-surface-variant/30'}`}>
              {name.length}/60
            </span>
          </div>
        </div>

        {/* Equipamiento */}
        <div>
        <label htmlFor="exercise-equipment" className="mb-2 block text-sm text-on-surface">{t('engine.optionalEquipment')}</label>
        <div className="relative">
        <select
          id="exercise-equipment"
          value={equipment}
          onChange={(e) => setEquipment(e.target.value)}
          className="theme-hairline-border theme-input-surface w-full appearance-none rounded-xl border py-4 pl-5 pr-12 text-sm text-on-surface outline-none focus:border-primary/50"
        >
          <option value=""></option>
          <option value="Peso corporal">{t('equipment.bodyweight')}</option>
          <option value="Barra">{t('equipment.barbell')}</option>
          <option value="Mancuerna">{t('equipment.dumbbell')}</option>
          <option value="Maquina">{t('equipment.machine')}</option>
          <option value="Cable">{t('equipment.cable')}</option>
        </select>
        <ChevronDown aria-hidden="true" size={18} className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-on-surface-variant" />
        </div>
        </div>

        <button type="button" aria-expanded={gallery} className="flex items-center gap-2 text-sm text-primary" onClick={() => setGallery(!gallery)}>
          <img src={getExerciseGroupImage(image || group)} alt="" className="h-10 w-10 rounded-lg object-contain" />{t('engine.chooseImage')}
        </button>
        {gallery && createPortal(
          <div className="theme-overlay fixed inset-0 z-[100] flex items-center justify-center px-4 py-6 backdrop-blur-sm" onClick={() => setGallery(false)}>
            <div role="dialog" aria-modal="true" aria-labelledby="exercise-gallery-title" className="theme-elevated-surface max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-[1.5rem] p-5" onClick={event => event.stopPropagation()}>
              <div className="mb-4 flex items-center justify-between gap-4">
                <h4 id="exercise-gallery-title" className="text-lg font-bold text-on-surface">{t('engine.chooseImage')}</h4>
                <button type="button" aria-label={t('common.close')} onClick={() => setGallery(false)} className="rounded-full p-2 text-on-surface-variant"><X size={20} /></button>
              </div>
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
                {Object.entries(EXERCISE_GROUP_IMAGES).map(([code,url]) => (
                  <button type="button" key={code} aria-pressed={image === code} onClick={() => {setImage(code); setGallery(false);}} className="theme-hairline-border rounded-xl border p-2 text-center aria-pressed:border-primary">
                    <img src={url} alt="" loading="lazy" className="aspect-square w-full object-contain" />
                    <span className="mt-1 block break-words text-xs text-on-surface">{t(muscleKeys[code])}</span>
                  </button>
                ))}
              </div>
              <button type="button" className="mt-4 w-full rounded-xl border py-3 text-sm text-on-surface-variant" onClick={() => {setImage(''); setGallery(false);}}>{t('engine.resetImage')}</button>
            </div>
          </div>, document.body,
        )}
        {!editingId && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={suggest} onChange={e => setSuggest(e.target.checked)} />{t('engine.suggest')}</label>}
        {/* Buttons */}
        <div className="flex gap-3 pt-2">
          <button
            onClick={onCancel}
            className="theme-muted-surface theme-interactive-hover flex-1 rounded-xl py-3 text-xs font-bold uppercase tracking-widest text-on-surface-variant transition-colors"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={() => onSave(name.trim(), equipment, group, image, suggest)}
            disabled={isSubmitting || !canSave}
            className="flex-1 rounded-xl bg-primary py-3 text-xs font-bold uppercase tracking-widest text-black hover:bg-primary/90 disabled:opacity-40 transition-all"
          >
            {isSubmitting ? t('settings.saving') : t('settings.save')}
          </button>
        </div>
      </div>
    </motion.div>
  );
};

// ─── Main Component ────────────────────────────────────────────────────────────

export const ExerciseListView = ({
  setView,
  muscle,
  onSelectExercise,
  profile,
}: {
  setView: (v: View) => void;
  muscle: string;
  onSelectExercise: (e: Exercise) => void;
  profile?: UserProfile | null;
}) => {
  const { language, t } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [filters, setFilters] = useState<ExerciseFilter>(DEFAULT_FILTER);
  const [allExercises, setAllExercises] = useState<ExerciseLibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const selectorSource = typeof window !== 'undefined' ? window.sessionStorage.getItem('kinetic.selectorSource') : null;
  const isViewerMode = selectorSource === 'global';
  const equipmentLabel = (value?: string) => value && equipmentKeys[value] ? t(equipmentKeys[value]) : value || t('engine.general');
  const muscleLabel = (value?: string) => value && muscleKeys[normalizeLabel(value)] ? t(muscleKeys[normalizeLabel(value)]) : value || '';

  // Create / Edit form state
  const [seed] = useState(() => sessionStorage.getItem('kinetic.createExerciseName'));
  useEffect(() => { sessionStorage.removeItem('kinetic.createExerciseName'); }, []);
  const [isCreating, setIsCreating] = useState(seed !== null);
  const [initialGroup, setInitialGroup] = useState(normalizeLabel(muscle));
  const [initialImage, setInitialImage] = useState('');
  const [previewExercise, setPreviewExercise] = useState<ExerciseLibraryItem | null>(null);
  const [editingExerciseId, setEditingExerciseId] = useState<string | null>(null);
  const [editingInitialName, setEditingInitialName] = useState(seed ?? '');
  const [editingInitialEq, setEditingInitialEq] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [nameErrorCode, setNameErrorCode] = useState<'duplicate' | 'save' | null>(null);

  // Delete state
  const [deletingExercise, setDeletingExercise] = useState<ExerciseLibraryItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Favorite toggling
  const [togglingFavoriteId, setTogglingFavoriteId] = useState<string | null>(null);

  // ── Fetch ──────────────────────────────────────────────────────────────────

  const fetchExercises = useCallback(async () => {
    setLoading(true);

    if (!isSupabaseConfigured || !supabase) {
      const fallback = fallbackExerciseLibrary
        .filter((ex) => !muscle || ex.muscleGroupCode === muscle.toLowerCase())
        .map((ex) => ({ ...ex, muscleGroup: ex.muscleGroup || muscle, notes: '' }));
      setAllExercises(fallback);
      setLoading(false);
      return;
    }

    try {
      const { data: { user } } = await supabase.auth.getUser();

      // 1. Fetch exercises for this muscle group
      const query = supabase
        .from('exercises')
        .select(`
          id,
          name,
          name_en,
          equipment,
          description,
          description_en,
          muscle_group_id,
          user_id,
          is_active,
          image_key, search_aliases,
          muscle_groups${muscle ? "!inner" : ""}(code, name)
        `)
        .eq('is_active', true);
      const { data: exData, error: exError } = await (muscle ? query.eq('muscle_groups.code', muscle.toLowerCase()) : query);

      if (exError) throw exError;

      // 2. Fetch user's favorites for this batch
      let favoriteIds = new Set<string>();
      if (user && exData && exData.length > 0) {
        const ids = exData.map((e: any) => e.id);
        const { data: favData } = await (supabase.from('exercise_favorites') as any)
          .select('exercise_id')
          .eq('user_id', user.id)
          .in('exercise_id', ids);
        if (favData) {
          favoriteIds = new Set((favData as any[]).map((f: any) => f.exercise_id));
        }
      }

      // 3. Map to local shape
      const mapped: ExerciseLibraryItem[] = (exData ?? []).map((item: any) => ({
        id: item.id,
        name: item.name,
        nameEn: item.name_en ?? undefined,
        muscleGroup: item.muscle_groups?.name || muscle,
        muscleGroupCode: item.muscle_groups?.code || muscle.toLowerCase(),
        aliases: item.search_aliases,
        imageKey: item.image_key ?? undefined,
        image: item.image_key ? getExerciseGroupImage(item.image_key) : undefined,
        equipment: item.equipment ?? undefined,
        description: item.description,
        descriptionEn: item.description_en ?? undefined,
        notes: '',
        sets: [],
        isCustom: !!item.user_id,
        isFavorite: favoriteIds.has(item.id),
      }));

      // Sort: favorites first, then custom, then global
      mapped.sort((a, b) => {
        if (a.isFavorite && !b.isFavorite) return -1;
        if (!a.isFavorite && b.isFavorite) return 1;
        if (a.isCustom && !b.isCustom) return -1;
        if (!a.isCustom && b.isCustom) return 1;
        return a.name.localeCompare(b.name);
      });

      setAllExercises(mapped);
    } catch (err) {
      console.error('Error al cargar ejercicios:', err);
      const fallback = fallbackExerciseLibrary
        .filter((ex) => !muscle || ex.muscleGroupCode === muscle.toLowerCase())
        .map((ex) => ({ ...ex, muscleGroup: ex.muscleGroup || muscle, notes: '' }));
      setAllExercises(fallback);
    } finally {
      setLoading(false);
    }
  }, [muscle, t]);

  useEffect(() => {
    window.scrollTo(0, 0);
    fetchExercises();
  }, [fetchExercises]);

  useEffect(() => {
    if (!isViewerMode || loading) return;

    const focusedExerciseId = window.sessionStorage.getItem(FOCUSED_EXERCISE_STORAGE_KEY);
    if (!focusedExerciseId) return;

    window.sessionStorage.removeItem(FOCUSED_EXERCISE_STORAGE_KEY);
    const focusedExercise = allExercises.find((exercise) => exercise.id === focusedExerciseId);
    if (focusedExercise) {
      setPreviewExercise(focusedExercise);
    }
  }, [allExercises, isViewerMode, loading]);

  // ── Filtering ──────────────────────────────────────────────────────────────

  const filteredExercises = allExercises.filter((ex) => {
    if (searchQuery.trim() && !matchesExercise(searchQuery, ex.name, ex.nameEn, ...(ex.aliases ?? []))) return false;
    if (filters.equipment !== 'Todos' && !(ex.equipment ?? '').toLowerCase().includes(filters.equipment.toLowerCase())) return false;
    if (filters.source === 'global' && ex.isCustom) return false;
    if (filters.source === 'custom' && !ex.isCustom) return false;
    if (filters.onlyFavorites && !ex.isFavorite) return false;
    return true;
  });

  const handleSelectExercise = (exercise: ExerciseLibraryItem) => {
    if (isViewerMode) {
      setPreviewExercise(exercise);
      return;
    }

    onSelectExercise(exercise);
  };

  // ── Toggle Favorite ────────────────────────────────────────────────────────

  const handleToggleFavorite = async (exercise: ExerciseLibraryItem) => {
    if (!supabase) return;
    setTogglingFavoriteId(exercise.id);

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setTogglingFavoriteId(null); return; }

    // Optimistic update
    setAllExercises((prev) =>
      prev.map((ex) => ex.id === exercise.id ? { ...ex, isFavorite: !ex.isFavorite } : ex)
    );

    try {
      if (exercise.isFavorite) {
        await supabase
          .from('exercise_favorites')
          .delete()
          .eq('user_id', user.id)
          .eq('exercise_id', exercise.id);
      } else {
        await (supabase.from('exercise_favorites') as any).insert({
          user_id: user.id,
          exercise_id: exercise.id,
        });
      }
    } catch (err) {
      console.error('Error toggling favorite:', err);
      // Revert on failure
      setAllExercises((prev) =>
        prev.map((ex) => ex.id === exercise.id ? { ...ex, isFavorite: exercise.isFavorite } : ex)
      );
    } finally {
      setTogglingFavoriteId(null);
    }
  };

  // ── Create / Edit ──────────────────────────────────────────────────────────

  const startCreate = () => {
    setIsCreating(true);
    setEditingExerciseId(null);
    setInitialGroup(normalizeLabel(muscle));
    setInitialImage('');
    setEditingInitialName('');
    setEditingInitialEq('');
    setNameErrorCode(null);
  };

  const startEdit = (ex: ExerciseLibraryItem, e: React.MouseEvent) => {
    e.stopPropagation();
    setIsCreating(true);
    setEditingExerciseId(ex.id);
    setInitialGroup(ex.muscleGroupCode ?? '');
    setInitialImage(ex.imageKey ?? '');
    setEditingInitialName(ex.name);
    setEditingInitialEq(ex.equipment ?? '');
    setNameErrorCode(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSaveExercise = async (name: string, equipment: string, group: string, image: string, suggest: boolean) => {
    if (!supabase) { setNameErrorCode('save'); return; }
    setIsSubmitting(true);
    setNameErrorCode(null);

    try {
      const groupRow = group ? await supabase.from('muscle_groups').select('id').eq('code', group).single() : null;
      if (groupRow?.error) throw groupRow.error;
      const fields = {name, equipment: equipment || null, muscle_group_id: groupRow?.data?.id ?? null, image_key: image || null};
      if (editingExerciseId) {
        // Check for duplicate name (exclude self)
        const { data: dup } = await supabase
          .from('exercises')
          .select('id')
          .ilike('name', name)
          .neq('id', editingExerciseId)
          .eq('is_active', true)
          .maybeSingle();

        if (dup) {
          setNameErrorCode('duplicate');
          return;
        }

        const { error } = await supabase.from('exercises').update(fields).eq('id', editingExerciseId);
        if (error) throw error;
      } else {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) throw new Error('Authentication required');

        // Check for duplicate name
        const { data: dup } = await supabase
          .from('exercises')
          .select('id')
          .ilike('name', name)
          .eq('is_active', true)
          .maybeSingle();

        if (dup) {
          setNameErrorCode('duplicate');
          return;
        }

        const { error } = await supabase.from('exercises').insert({
          ...fields, catalog_suggested: suggest, user_id: user.id,
        });
        if (error) throw error;
      }

      setIsCreating(false);
      setEditingExerciseId(null);
      catalogRequest.clear();
      if (suggest) refreshInbox();
      if (!muscle) setSearchQuery(name);
      await fetchExercises();
    } catch (err) {
      console.error('Error guardando ejercicio:', err);
      setNameErrorCode('save');
    } finally {
      setIsSubmitting(false);
    }
  };

  // ── Soft Delete ────────────────────────────────────────────────────────────

  const handleConfirmDelete = async () => {
    if (!deletingExercise || !supabase) return;
    setIsDeleting(true);
    try {
      const { error } = await supabase
        .from('exercises')
        .update({ is_active: false })
        .eq('id', deletingExercise.id);

      if (error) throw error;

      catalogRequest.clear();
      // Remove from local state immediately
      setAllExercises((prev) => prev.filter((ex) => ex.id !== deletingExercise.id));
      setDeletingExercise(null);
    } catch (err) {
      console.error('Error eliminando ejercicio:', err);
    } finally {
      setIsDeleting(false);
    }
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <>
      {/* Delete confirmation modal */}
      <AnimatePresence>
        {deletingExercise && (
          <DeleteConfirmModal
            exerciseName={deletingExercise.name}
            onConfirm={handleConfirmDelete}
            onCancel={() => setDeletingExercise(null)}
            isDeleting={isDeleting}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {previewExercise && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="theme-overlay fixed inset-0 z-[80] flex items-end justify-center px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-4 backdrop-blur-sm"
            onClick={() => setPreviewExercise(null)}
          >
            <motion.div
              initial={{ y: 60, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 60, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 280, damping: 28 }}
              className="theme-elevated-surface max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-[2rem] p-6"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="mb-5 flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-[0.24em] text-primary">
                    {muscleLabel(previewExercise.muscleGroup || muscle)}
                  </p>
                  <h3 className="mt-2 font-headline text-2xl font-black uppercase italic leading-tight text-on-surface">
                    {getExerciseDisplayName(previewExercise, language)}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewExercise(null)}
                  aria-label={t('common.close')}
                  className="liquid-glass-context-button relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-[color,transform] hover:text-on-surface active:scale-95"
                >
                  <X size={16} strokeWidth={2.5} />
                </button>
              </div>

              <div className="theme-contrast-surface mb-5 flex aspect-[4/3] w-full items-center justify-center rounded-[1.4rem] p-4">
                <img
                  src={previewExercise.image ?? getExerciseGroupImage(previewExercise.muscleGroupCode ?? muscle)}
                  alt={t('engine.exerciseImage')}
                  className="h-full w-full object-contain mix-blend-multiply opacity-90"
                />
              </div>

              <div className="space-y-3 text-sm text-on-surface-variant">
                <div className="flex items-center justify-between rounded-xl bg-surface-container-low px-4 py-3">
                  <span className="text-[10px] font-black uppercase tracking-[0.18em]">{t('engine.equipment')}</span>
                  <span className="font-semibold text-on-surface">{equipmentLabel(previewExercise.equipment)}</span>
                </div>
                {getExerciseDisplayDescription(previewExercise, language) ? (
                  <p className="rounded-xl bg-surface-container-low px-4 py-3 leading-relaxed">
                    {getExerciseDisplayDescription(previewExercise, language)}
                  </p>
                ) : null}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <PageShell
        activeView="exercise-selector"
        setView={setView}
        profile={profile}
        contentClassName="space-y-6 sm:space-y-10"
      >
        {/* Header */}
        <section>
          <header className="space-y-3">
             <div className="flex items-center justify-between pr-2">
               <div className="flex items-center gap-3">
                 <button
                   type="button"
                   onClick={() => setView('exercise-selector')}
                   aria-label={t('engine.backToGroups')}
                   title={t('engine.backToGroups')}
                   className="theme-muted-surface flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:text-primary"
                 >
                   <ArrowLeft aria-hidden="true" size={16} strokeWidth={2.5} />
                 </button>
                 <div className="h-1.5 w-12 rounded-full bg-primary/80"></div>
                 <span className="text-[10px] font-black uppercase tracking-[0.4em] text-on-surface-variant/40">{t('engine.movementLibrary')}</span>
               </div>
                 <button
                    onClick={startCreate}
                    className="text-[0.7rem] font-black uppercase tracking-widest text-secondary transition-transform hover:scale-105 sm:text-xs"
                  >
                    {t('engine.create')}
                 </button>
             </div>
             <h1 className="font-headline text-[3.2rem] font-bold uppercase italic leading-none tracking-tight text-on-surface">
                {muscleLabel(muscle) || t('engine.movementLibrary')}
             </h1>
          </header>
        </section>

        {/* Create / Edit form */}
        <AnimatePresence>
          {isCreating && (
            <ExerciseForm
              key={editingExerciseId ?? 'new'}
              muscle={initialGroup}
              initialImage={initialImage}
              editingId={editingExerciseId}
              initialName={editingInitialName}
              initialEquipment={editingInitialEq}
              onSave={handleSaveExercise}
              onCancel={() => { setIsCreating(false); setEditingExerciseId(null); setNameErrorCode(null); }}
              isSubmitting={isSubmitting}
              nameErrorCode={nameErrorCode}
            />
          )}
        </AnimatePresence>

        {/* Search */}
        <div className="liquid-glass-search group flex h-14 items-center rounded-full">
          <div className="liquid-glass-search__icon pointer-events-none absolute inset-y-0 left-5 flex items-center text-primary transition-transform group-focus-within:scale-110">
            <Search size={20} strokeWidth={3} />
          </div>
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="liquid-glass-search__input h-full w-full bg-transparent pl-14 pr-12 text-sm font-semibold tracking-[0.02em] text-on-surface outline-none placeholder:font-medium placeholder:text-on-surface-variant/45"
            placeholder={t('engine.searchMovement')}
            type="text"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label={t('common.close')}
              className="liquid-glass-search__clear absolute inset-y-0 right-5 flex items-center text-on-surface-variant/55 transition-colors hover:text-on-surface"
              onClick={() => setSearchQuery('')}
            >
              <X size={16} strokeWidth={2.5} />
            </button>
          )}
        </div>

        {/* Filter Panel */}
        <FilterPanel
          filters={filters}
          onChange={setFilters}
          resultCount={filteredExercises.length}
        />

        {/* Supabase offline banner */}
        {!isSupabaseConfigured && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-[1.5rem] border border-primary/20 bg-primary/5 p-5 backdrop-blur-xl"
          >
            <div className="flex items-center gap-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <Loader2 size={22} className="animate-pulse" />
              </div>
              <div>
                <p className="font-headline text-[0.75rem] font-black uppercase tracking-[0.25em] text-primary">{t('engine.fallbackMode')}</p>
                <p className="mt-0.5 text-[0.68rem] font-medium text-on-surface-variant/70">
                  {t('engine.fallbackHint')}
                </p>
              </div>
            </div>
          </motion.div>
        )}

        {/* Exercise grid */}
        <div className="space-y-4 pb-20">
          {loading ? (
            <div className="flex flex-col items-center justify-center space-y-4 py-24 opacity-70">
              <Loader2 size={40} className="animate-spin text-primary" />
              <p className="text-[11px] font-black uppercase italic tracking-[0.3em] text-primary">
                {t('engine.loadingLibrary')}
              </p>
            </div>
          ) : filteredExercises.length === 0 ? (
            <div className="theme-muted-surface rounded-[4rem] border-2 border-dashed theme-hairline-border py-24 text-center opacity-70">
              <div className="theme-muted-surface mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full">
                <Search size={32} className="text-on-surface-variant/20" />
              </div>
              <p className="px-8 text-[11px] font-black uppercase italic tracking-[0.2em] text-on-surface-variant/40">
                {filters.onlyFavorites
                  ? t('engine.noFavorites')
                  : filters.source === 'custom'
                  ? t('engine.noCustom')
                  : t('engine.noFiltered')}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:gap-4">
              {filteredExercises.map((exercise, index) => (
                <ExerciseCard
                  key={exercise.id}
                  exercise={exercise}
                  muscle={muscle}
                  index={index}
                  onSelect={handleSelectExercise}
                  onEdit={startEdit}
                  onToggleFavorite={handleToggleFavorite}
                  onDeleteRequest={(ex) => setDeletingExercise(ex)}
                  isTogglingFavorite={togglingFavoriteId === exercise.id}
                  isViewerMode={isViewerMode}
                />
              ))}
            </div>
          )}
        </div>
      </PageShell>
    </>
  );
};
