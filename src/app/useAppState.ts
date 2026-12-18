import { changeEntry, sessionPlan } from '../features/routines/sessionPlan';
import type { SessionEntry } from '../types';
import { useEffect, useLayoutEffect, useState, useCallback, useRef } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase/client';
import type { Database } from '../lib/supabase/database.types';
import { reconcileActiveSession } from './reconcileActiveSession';
import { onRoutineSynced, consumeRoutinesRepositoryNotice, routinesRepository } from '../features/routines/repository';
import { RoutineRepositoryError } from '../features/routines/errors';
import type { ActiveSession, Exercise, Routine, UserProfile, View } from '../types';
import { syncQueue, syncStatusManager } from '../services/syncQueue';
import { saveCompletedSession } from '../services/sessionCompletion/saveCompletedSession';
import { applyWeightProgressionsToRoutine } from '../services/sessionCompletion/weightProgression';
import { ensureWeeklyStatsBackfilled } from '../services/dataBackfill/backfillWeeklyStats';
import { preferencesService } from '../services/preferencesService';
import { normalizeRestTimerPresets } from '../features/restTimer/presets';
import { reorderRoutineDayExercises } from '../features/routines/reorderExercises';
import { useTheme } from '../hooks/useTheme';
import type { ThemePreference } from '../theme/theme';
import { useLanguage } from '../i18n/LanguageContext';
import { normalizeLanguage } from '../i18n/languageStorage';
import type { AppLanguage } from '../i18n/translations';

type AppBannerState = {
  level: 'error' | 'warning';
  title: string;
  message: string;
};

const ACTIVE_SESSION_STORAGE_KEY = 'kinetic.activeSession';
const LAST_ROUTINE_STORAGE_KEY = 'kinetic.lastRoutineId';

const getDefaultRoutineDayId = (routine: Routine | null) =>
  routine?.dayEntries?.find((day) => day.dayType === 'core')?.id ||
  routine?.dayEntries?.[0]?.id ||
  null;

const getUserProfilePayload = (user: User): Database['public']['Tables']['profiles']['Insert'] => ({
  id: user.id,
  full_name:
    user.user_metadata?.full_name ||
    user.user_metadata?.name ||
    null,
  avatar_url:
    user.user_metadata?.avatar_url ||
    user.user_metadata?.picture ||
    null,
});

const mapProfileRow = (
  profile: Database['public']['Tables']['profiles']['Row'],
): UserProfile => ({
  id: profile.id,
  fullName: profile.full_name,
  username: profile.username,
  avatarUrl: profile.avatar_url,
  unitSystem: profile.unit_system === 'lb' ? 'lb' : 'kg',
  bio: profile.bio,
  fitnessLevel: profile.fitness_level,
  heightCm: profile.height_cm === null ? null : Number(profile.height_cm),
  bodyWeightKg: profile.body_weight_kg === null ? null : Number(profile.body_weight_kg),
});

const loadPersistedActiveSession = (key: string): ActiveSession | null => {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveSession & { exerciseGroupsByDay?: unknown };
    if (!parsed?.id || !parsed.routineId || !parsed.activeRoutineDayId || !Array.isArray(parsed.routineDayIds)) return null;
    delete parsed.exerciseGroupsByDay;
    if (!Array.isArray(parsed.skippedExercises)) parsed.skippedExercises = [];
    return parsed;
  } catch {
    return null;
  }
};

export const useAppState = (user: User | null) => {
  const userId = user?.id;
  const accountScope = syncQueue.scope;
  const activeKey = ACTIVE_SESSION_STORAGE_KEY + ':' + userId;
  const lastKey = LAST_ROUTINE_STORAGE_KEY + ':' + userId;
  const persistActiveSession = useCallback((session: ActiveSession | null) => {
    if (!userId) return;
    try {
      if (session) localStorage.setItem(activeKey, JSON.stringify(session));
      else localStorage.removeItem(activeKey);
      return true;
    } catch (error) {
      syncStatusManager.recordSyncError(error instanceof Error ? error : String(error));
      return false;
    }
  }, [activeKey, userId]);
  const loadLastRoutineId = useCallback(() => {
    try { return userId ? localStorage.getItem(lastKey) : null; }
    catch { return null; }
  }, [lastKey, userId]);
  const persistLastRoutineId = useCallback((id: string | null) => {
    if (!userId) return;
    try {
      if (id) localStorage.setItem(lastKey, id);
      else localStorage.removeItem(lastKey);
    } catch { /* Optional navigation hint. */ }
  }, [lastKey, userId]);
  const {
    themePreference,
    resolvedTheme,
    setThemePreference,
  } = useTheme();
  const { language, setLanguage, t } = useLanguage();
  const getErrorMessage = useCallback((error: unknown, fallbackMessage: string) => {
    if (error instanceof RoutineRepositoryError) {
      switch (error.code) {
        case 'SUPABASE_AUTH':
          return t('error.sessionInvalid');
        case 'SUPABASE_NETWORK':
          return t('error.unstableConnection');
        case 'SUPABASE_QUERY':
          return t('error.serverUnavailable');
        default:
          return fallbackMessage;
      }
    }

    return fallbackMessage;
  }, [t]);
  const [view, setView] = useState<View>(user ? 'dashboard' : 'login');
  const isLoggedIn = !!user;
  const [routines, setRoutines] = useState<Routine[]>(() => userId ? routinesRepository.cachedFor(userId) : []);
  const [currentRoutine, setCurrentRoutine] = useState<Routine | null>(null);
  const [selectedRoutineDayId, setSelectedRoutineDayId] = useState<string | null>(null);
  const [selectedMuscle, setSelectedMuscle] = useState('');
  const [selectedExercise, setSelectedExercise] = useState<Exercise | null>(null);
  const [editingInstanceId, setEditingInstanceId] = useState<string | null>(null);
  const [navigationSource, setNavigationSource] = useState<View>('dashboard');
  const [appBanner, setAppBanner] = useState<AppBannerState | null>(null);
  const [openDayId, setOpenDayId] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [summary, setSummary] = useState<{
    routine: Routine; session: ActiveSession; ended: number;
    result: Awaited<ReturnType<typeof saveCompletedSession>>;
  } | null>(null);
  const [activeSession, setActiveSession] = useState<ActiveSession | null>(() =>
    userId ? loadPersistedActiveSession(activeKey) : null);
  const [isAppLoading, setIsAppLoading] = useState(() => !!user &&
    !routines.some(row => row.id === activeSession?.routineId));
  const [restTimerPresets, setRestTimerPresets] = useState<number[]>([]);
  
  // Persist committed changes before the next paint. Never perform I/O inside
  // a React state updater, which may be replayed.
  const storageWarning = useRef(false);
  useLayoutEffect(() => {
    if (!activeSession) {
      storageWarning.current = false;
      return;
    }
    if (persistActiveSession(activeSession)) {
      storageWarning.current = false;
    } else if (!storageWarning.current) {
      storageWarning.current = true;
      setAppBanner({
        level: 'error', title: t('banner.saveSessionError'), message: t('banner.activeStorageError'),
      });
    }
  }, [activeSession, persistActiveSession, t]);

  useEffect(() => onRoutineSynced(saved => {
    setRoutines(previous => previous.map(row => row.id === saved.id ? saved : row));
    setCurrentRoutine(previous => previous?.id === saved.id ? saved : previous);
  }), []);

  const syncRoutines = useCallback(async () => {
    try {
      const routines = await routinesRepository.list();
      setRoutines(routines);
      setCurrentRoutine(current => current && (routines.find(row => row.id === current.id) ?? current));
      const repositoryNotice = consumeRoutinesRepositoryNotice();
      if (repositoryNotice) {
        setAppBanner({
          level: repositoryNotice.level,
          title: t(repositoryNotice.code === 'partialSync' ? 'routines.partialSyncTitle' : 'routines.localSaveTitle'),
          message: t(repositoryNotice.code === 'partialSync' ? 'routines.partialSyncMessage' : 'routines.localSaveMessage'),
        });
      }
    } catch (error) {
      console.error('No se pudieron sincronizar las rutinas:', error);
      setAppBanner({
        level: 'error',
        title: t('banner.syncFailed'),
        message: getErrorMessage(error, t('banner.checkConnection')),
      });
    }
  }, [getErrorMessage, t]);

  const syncRoutinesRef = useRef(syncRoutines);
  useEffect(() => {
    syncRoutinesRef.current = syncRoutines;
  }, [syncRoutines]);

  const loadProfile = useCallback(async (account: User) => {
    if (!supabase) return;
    const { data, error } = await supabase.from('profiles').select('*').eq('id', account.id).maybeSingle();
    if (error) throw error;
    const profile = data ?? (await supabase.from('profiles')
      .insert(getUserProfilePayload(account)).select('*').single().throwOnError()).data;
    if (profile) setProfile(current => current ?? mapProfileRow(profile));
  }, []);

  const loadUserPreferences = useCallback(async (userId: string) => {
    const preferences = await preferencesService.getPreferences(userId);
    if (syncQueue.scope !== accountScope) return;
    if (preferences?.theme) {
      setThemePreference(preferences.theme);
    } else {
      setThemePreference('dark');
    }

    const remoteLanguage = normalizeLanguage(preferences?.language);
    if (remoteLanguage) {
      setLanguage(remoteLanguage);
    }

    setRestTimerPresets(normalizeRestTimerPresets(preferences?.rest_timer_presets_seconds));

    return preferences;
  }, [accountScope, setLanguage, setThemePreference]);

  const handleRestTimerPresetsChange = useCallback(async (nextValues: number[]) => {
    if (!user?.id) return;

    const normalizedValues = normalizeRestTimerPresets(nextValues);
    const previousValues = restTimerPresets;
    setRestTimerPresets(normalizedValues);

    try {
      await preferencesService.updatePreferences(user.id, {
        rest_timer_presets_seconds: normalizedValues,
      });
    } catch (error) {
      setRestTimerPresets(previousValues);
      setAppBanner({
        level: 'error',
        title: t('session.presetSaveFailed'),
        message: t('session.presetSaveFailedHint'),
      });
    }
  }, [restTimerPresets, t, user?.id]);

  const syncActiveSessionFromStorage = useCallback(async () => {
    if (!supabase) return;

    if (!userId) return;
    const owned = loadPersistedActiveSession(activeKey);
    const persisted = owned ?? loadPersistedActiveSession(ACTIVE_SESSION_STORAGE_KEY);
    if (!persisted?.id) {
      setActiveSession(null);
      return;
    }

    const { data, error } = await supabase
      .from('routine_sessions')
      .select('id, routine_id, status')
      .eq('user_id', userId)
      .eq('id', persisted.id)
      .maybeSingle();

    if (syncQueue.scope !== accountScope) return;
    // Older snapshots have no owner. Only adopt one after a matching server response.
    if (!owned) {
      if (error || !data || data.id !== persisted.id || data.routine_id !== persisted.routineId ||
          data.status !== 'in_progress' || loadPersistedActiveSession(activeKey)) return;
      const legacy = loadPersistedActiveSession(ACTIVE_SESSION_STORAGE_KEY);
      if (legacy?.id !== persisted.id) return;
      if (!persistActiveSession(legacy)) return;
      localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
    }
    const latestStored = loadPersistedActiveSession(activeKey);
    // A missing row is not confirmation of completion or cancellation.
    if (error || !data || !data.routine_id || data.id !== persisted.id) return;
    if (latestStored?.id === persisted.id && data.status !== 'in_progress') {
      persistActiveSession(null);
    }
    setActiveSession(current => reconcileActiveSession(current, latestStored, persisted.id, data, false));
  }, [accountScope, activeKey, userId, persistActiveSession]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view]);

  useEffect(() => {
    if (view === 'routine-creator') return;
    if (currentRoutine || routines.length === 0) return;
    const lastRoutineId = loadLastRoutineId();
    if (!lastRoutineId) return;
    const matched = routines.find((routine) => routine.id === lastRoutineId) ?? null;
    if (matched) {
      setCurrentRoutine(current => current ?? matched);
    }
  }, [currentRoutine, routines, view, loadLastRoutineId]);

  useEffect(() => {
    if (!user) return;
    let disposed = false;
    const fallbackTimeout = setTimeout(() => setIsAppLoading(false), 6000);
    // Defer API requests until the auth callback releases its lock.
    const start = setTimeout(() => {
      if (disposed || syncQueue.scope !== accountScope) return;
      const validation = syncActiveSessionFromStorage();
      // Only legacy sessions need remote identity verification before display.
      const hasLocal = !!loadPersistedActiveSession(activeKey);
      if (hasLocal) void validation.catch(error => console.error('Error validating session:', error));
      void Promise.allSettled([
        loadProfile(user),
        ...(hasLocal ? [] : [validation]),
        loadUserPreferences(user.id),
        syncRoutinesRef.current(),
      ]).then(results => {
        if (disposed) return;
        for (const result of results) {
          if (result.status === 'rejected') console.error('Error de inicio:', result.reason);
        }
        clearTimeout(fallbackTimeout);
        setIsAppLoading(false);
      });
    }, 0);
    return () => {
      disposed = true;
      clearTimeout(start);
      clearTimeout(fallbackTimeout);
    };
  }, [accountScope, user, activeKey, loadProfile, loadUserPreferences, syncActiveSessionFromStorage]);

  useEffect(() => {
    if (isAppLoading || !userId || activeSession) return;
    const timer = setTimeout(() => {
      void ensureWeeklyStatsBackfilled(userId).catch(error => console.error('Error updating weekly statistics:', error));
    }, 1000);
    return () => clearTimeout(timer);
  }, [isAppLoading, userId, !!activeSession]);

  const handleThemeChange = useCallback(async (nextTheme: ThemePreference) => {
    const previousTheme = themePreference;
    setThemePreference(nextTheme);

    if (!user?.id) {
      return;
    }

    try {
      const existingPreferences = await preferencesService.getPreferences(user.id);
      if (!existingPreferences) {
        await preferencesService.createDefaultPreferences(user.id);
      }

      await preferencesService.updatePreferences(user.id, { theme: nextTheme });
    } catch (error) {
      console.error('No se pudo actualizar el tema:', error);
      setThemePreference(previousTheme);
      throw error;
    }
  }, [setThemePreference, themePreference, user?.id]);

  const handleLanguageChange = useCallback(async (nextLanguage: AppLanguage) => {
    setLanguage(nextLanguage);

    if (!user?.id) {
      return;
    }

    try {
      const existingPreferences = await preferencesService.getPreferences(user.id);
      if (!existingPreferences) {
        await preferencesService.createDefaultPreferences(user.id, {
          language: nextLanguage,
          theme: themePreference,
        });
        return;
      }

      await preferencesService.updatePreferences(user.id, { language: nextLanguage });
    } catch (error) {
      console.error('No se pudo actualizar el idioma:', error);
      throw error;
    }
  }, [setLanguage, themePreference, user?.id]);

  const handleLoginWithGoogle = async (): Promise<{ started: boolean; error?: string }> => {
    if (!supabase) {
      const message = t('login.configError');
      setAppBanner({ level: 'error', title: t('common.error'), message });
      return { started: false, error: message };
    }

    setIsAppLoading(true);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
        queryParams: {
          prompt: 'select_account',
        },
      },
    });

    if (error) {
      setIsAppLoading(false);
      setAppBanner({ level: 'error', title: t('login.authError'), message: t('login.authFailedMessage') });
      return { started: false, error: error.message };
    }

    return { started: true };
  };

  const handleLoginWithEmail = async (email: string, pass: string) => {
    if (!supabase) return;
    const { error } = await supabase.auth.signInWithPassword({ email, password: pass });
    if (error) {
      setAppBanner({ level: 'error', title: t('login.accessDenied'), message: t('login.invalidCredentials') });
    }
  };

  const handleRegisterWithEmail = async (email: string, pass: string) => {
    if (!supabase) return;
    const { error, data } = await supabase.auth.signUp({ email, password: pass });
    if (error) {
      setAppBanner({ level: 'error', title: t('login.registrationError'), message: t('login.registrationFailedMessage') });
    } else if (data.session || data.user) {
      setAppBanner({ level: 'warning', title: t('login.confirmAccount'), message: t('login.checkEmail') });
    }
  };

  const handleLogout = async () => {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut({ scope: 'global' });
    if (error) setAppBanner({ level: 'error', title: t('common.error'), message: t('banner.checkConnection') });
  };

  const handleSetCurrentRoutine = useCallback((routine: Routine | null) => {
    setCurrentRoutine(routine);
    if (routine?.id) {
      persistLastRoutineId(routine.id);
    }
  }, [persistLastRoutineId]);

  const handleSaveProfile = async (input: {
    fullName: string;
    username: string;
    bio: string;
    fitnessLevel: string;
    unitSystem: 'kg' | 'lb';
    heightCm?: number | null;
    bodyWeightKg?: number | null;
    avatarUrl?: string;
  }) => {
    if (!supabase || !user) throw new Error('No hay una sesión activa.');

    const updateData: Database['public']['Tables']['profiles']['Update'] = {
      full_name: input.fullName.trim() || null,
      username: input.username.trim() || null,
      bio: input.bio.trim() || null,
      fitness_level: input.fitnessLevel || null,
      unit_system: input.unitSystem,
      height_cm: input.heightCm ?? null,
      body_weight_kg: input.bodyWeightKg ?? null,
    };

    // Only update avatar_url if provided
    if (input.avatarUrl !== undefined) {
      updateData.avatar_url = input.avatarUrl;
    }

    const { data, error } = await supabase
      .from('profiles')
      .update(updateData)
      .eq('id', user.id)
      .select('*')
      .single();

    if (error) throw error;

    const mapped = mapProfileRow(data);
    setProfile(mapped);
    setAppBanner({
      level: 'warning',
      title: t('banner.profileUpdated'),
      message: t('banner.changesSaved'),
    });
    return mapped;
  };

  const startSession = async (routineId: string, routineName: string, routineDayIds: string | string[]) => {
    if (!supabase || !user) return;
    if (activeSession) {
      setAppBanner({
        level: 'warning',
        title: t('banner.sessionInProgress'),
        message: t('banner.finishCurrentFirst'),
      });
      return;
    }
    try {
      // Support both single string (backward compat) and array
      const dayIdsArray = Array.isArray(routineDayIds) ? routineDayIds : [routineDayIds];

      const { data, error } = await supabase.from('routine_sessions').insert({
        routine_id: routineId,
        user_id: user.id,
        status: 'in_progress',
        started_at: new Date().toISOString()
      }).select('id').single();

      if (error) throw error;

      const nextSession: ActiveSession = {
        id: data.id,
        routineId,
        routineName,
        routineDayIds: dayIdsArray,
        activeRoutineDayId: dayIdsArray[0],
        startTimeMs: Date.now(),
        completedExercises: [],
        skippedExercises: [],
        completedDayIds: [],
        performanceData: {}
      };
      setActiveSession(nextSession);
      persistLastRoutineId(routineId);
      setAppBanner({
        level: 'warning',
        title: t('banner.workoutStarted'),
        message: t('banner.sessionBackground'),
      });
    } catch (error) {
      console.error('Error al iniciar sesión', error);
      setAppBanner({
        level: 'error',
        title: t('banner.startFailed'),
        message: t('banner.tryConnection'),
      });
    }
  };

  const cancelSession = async () => {
    if (!supabase || !activeSession) return;

    try {
      const { error } = await supabase
        .from('routine_sessions')
        .update({
          status: 'cancelled',
          ended_at: new Date().toISOString(),
        })
        .eq('id', activeSession.id);

      if (error) throw error;

      setActiveSession(null);
      persistActiveSession(null);
      setAppBanner({
        level: 'warning',
        title: t('banner.workoutCanceled'),
        message: t('banner.canceledNoProgress'),
      });
    } catch (error) {
      console.error('Error al cancelar sesión', error);
      setAppBanner({
        level: 'error',
        title: t('banner.cancelFailed'),
        message: t('banner.tryAgainSoon'),
      });
    }
  };

  const touchSession = useCallback(() => {
    const now = Date.now();
    setActiveSession(current => current ? { ...current, lastActivityMs: now } : current);
  }, []);
  const updateEntry = (item: SessionEntry, remove = false) => {
    const now = Date.now();
    setActiveSession(current => current ? changeEntry(current, item, remove, now) : current);
  };

  const toggleExerciseComplete = useCallback((exerciseInstanceId: string) => {
    setActiveSession((prev) => {
      if (!prev) return prev;
      const skippedExercises = prev.skippedExercises ?? [];
      const isSkipped = skippedExercises.includes(exerciseInstanceId);
      const nextSession = {
        ...prev,
        lastActivityMs: Date.now(),
        skippedExercises: isSkipped
          ? skippedExercises.filter(id => id !== exerciseInstanceId)
          : [...skippedExercises, exerciseInstanceId],
      };
      return nextSession;
    });
  }, []);

  const captureSetPerformance = useCallback((
    exerciseId: string,
    setNumber: number,
    actualReps: number | null,
    actualWeight: number | null,
    actualDurationMinutes: number | null,
    actualDurationSeconds: number | null,
    totalSets?: number
  ) => {
    setActiveSession((prev) => {
      if (!prev) return prev;
      const currentExercisePerformance = {
        ...(prev.performanceData[exerciseId] || {}),
        [setNumber]: {
          actualReps,
          actualWeight,
          actualDurationMinutes,
          actualDurationSeconds,
          captured: true
        }
      };
      const skippedExercises = (prev.skippedExercises ?? []).filter((id) => id !== exerciseId);
      const completedSetCount = Object.values(currentExercisePerformance).filter(
        (set): set is typeof currentExercisePerformance[number] => !!set && typeof set === 'object' && 'captured' in set && !!set.captured,
      ).length;
      const shouldMarkExerciseComplete = typeof totalSets === 'number' && totalSets > 0 && completedSetCount >= totalSets;
      const nextSession = {
        ...prev,
        lastActivityMs: Date.now(),
        completedExercises: shouldMarkExerciseComplete
          ? Array.from(new Set([...prev.completedExercises, exerciseId]))
          : prev.completedExercises.filter((id) => id !== exerciseId),
        skippedExercises,
        performanceData: {
          ...prev.performanceData,
          [exerciseId]: currentExercisePerformance,
        }
      };
      return nextSession;
    });
  }, []);

  const clearCapturedSetPerformance = useCallback((
    exerciseId: string,
    setNumber: number,
    totalSets?: number,
  ) => {
    setActiveSession((prev) => {
      if (!prev?.performanceData[exerciseId]?.[setNumber]) return prev;

      const nextExercisePerformance = { ...prev.performanceData[exerciseId] };
      delete nextExercisePerformance[setNumber];

      const nextPerformanceData = { ...prev.performanceData };
      if (Object.keys(nextExercisePerformance).length === 0) {
        delete nextPerformanceData[exerciseId];
      } else {
        nextPerformanceData[exerciseId] = nextExercisePerformance;
      }

      const completedSetCount = Object.values(nextExercisePerformance).filter(
        (set): set is typeof nextExercisePerformance[number] => !!set && typeof set === 'object' && 'captured' in set && !!set.captured,
      ).length;
      const shouldKeepExerciseComplete = typeof totalSets === 'number' && totalSets > 0 && completedSetCount >= totalSets;

      const nextSession = {
        ...prev,
        lastActivityMs: Date.now(),
        completedExercises: shouldKeepExerciseComplete
          ? Array.from(new Set([...prev.completedExercises, exerciseId]))
          : prev.completedExercises.filter((id) => id !== exerciseId),
        performanceData: nextPerformanceData,
      };

      return nextSession;
    });
  }, []);

  const switchSessionDay = useCallback((dayId: string) => {
    setActiveSession((prev) => {
      if (!prev || !prev.routineDayIds.includes(dayId)) return prev;
      const nextSession = {
        ...prev,
        activeRoutineDayId: dayId,
      };
      return nextSession;
    });
  }, []);

  const ending = useRef(false);
  const endSession = async (finishAt?: number) => {
    if (!supabase || !activeSession || ending.current) return;
    const original = currentRoutine?.id === activeSession.routineId
      ? currentRoutine
      : routines.find(item => item.id === activeSession.routineId) ?? null;
    const routine = sessionPlan(original, activeSession);
    if (finishAt !== undefined && !(finishAt >= activeSession.startTimeMs && finishAt <= Date.now())) return;
    ending.current = true;
    try {
      const ended = finishAt ?? Date.now();
      const result = await saveCompletedSession(activeSession, routine, accountScope, ended);
      const { queued, weightProgressions } = result;
      if (syncQueue.scope !== accountScope) return;
      setActiveSession(null);
      persistActiveSession(null);
      if (weightProgressions.length) {
        const update = (item: Routine) => item.id === activeSession.routineId
          ? applyWeightProgressionsToRoutine(item, weightProgressions) : item;
        routinesRepository.applyLocalWeightProgressions(activeSession.routineId, weightProgressions);
        setRoutines(previous => previous.map(update));
        setCurrentRoutine(previous => previous && update(previous));
      }
      setAppBanner(null);
      if (routine) setSummary({ routine, session: activeSession, ended, result });
      if (!queued) void syncRoutines();
    } catch (error) {
      if (syncQueue.scope !== accountScope) return;
      syncStatusManager.recordSyncError(error instanceof Error ? error : String(error));
      setAppBanner({
        level: 'error',
        title: t('banner.saveSessionError'),
        message: t('banner.saveSessionErrorMessage'),
      });
    } finally {
      ending.current = false;
    }
  };

  const handleStartNewRoutine = () => {
    setCurrentRoutine(null);
    setSelectedRoutineDayId(null);
    setView('routine-creator');
  };

  const handleSaveRoutine = async (routineData: Partial<Routine>, targetSelection?: { dayNum?: number | 'core' }, shouldSync = true) => {
    try {
      const savedRoutine = await routinesRepository.saveRoutine(currentRoutine, {
        name: routineData.name || currentRoutine?.name || 'Nueva Rutina',
        days: routineData.days || currentRoutine?.days || [],
        focus: routineData.focus || currentRoutine?.focus,
        notes: routineData.notes || currentRoutine?.notes,
      }, shouldSync);

      setCurrentRoutine(savedRoutine);
      setRoutines((prev) =>
        prev.some((routine) => routine.id === savedRoutine.id)
          ? prev.map((routine) => (routine.id === savedRoutine.id ? savedRoutine : routine))
          : [savedRoutine, ...prev],
      );

      let targetDayId = null;
      if (targetSelection?.dayNum === 'core') {
        targetDayId = savedRoutine.dayEntries?.find(d => d.dayType === 'core')?.id;
      } else if (typeof targetSelection?.dayNum === 'number') {
        targetDayId = savedRoutine.dayEntries?.find(d => d.dayType === 'weekday' && d.dayNumber === targetSelection.dayNum)?.id;
      } else if (routineData.focus === 'Dia core') {
        targetDayId = savedRoutine.dayEntries?.find(d => d.dayType === 'core')?.id;
      } else if (routineData.days && routineData.days.length === 1) {
        targetDayId = savedRoutine.dayEntries?.find(d => d.dayType === 'weekday' && d.dayNumber === routineData.days[0])?.id;
      }

      if (targetDayId) {
        setSelectedRoutineDayId(targetDayId);
      } else if (!selectedRoutineDayId || !savedRoutine.dayEntries?.some(d => d.id === selectedRoutineDayId)) {
        setSelectedRoutineDayId(getDefaultRoutineDayId(savedRoutine));
      }
      
      const repositoryNotice = consumeRoutinesRepositoryNotice();
      setAppBanner(repositoryNotice ? {
        level: repositoryNotice.level,
        title: t(repositoryNotice.code === 'partialSync' ? 'routines.partialSyncTitle' : 'routines.localSaveTitle'),
        message: t(repositoryNotice.code === 'partialSync' ? 'routines.partialSyncMessage' : 'routines.localSaveMessage'),
      } : null);
      return savedRoutine;
    } catch (error) {
      console.error('Error guardando rutina:', error);
      setAppBanner({
        level: 'error',
        title: t('common.error'),
        message: getErrorMessage(error, t('error.tryAgain')),
      });
    }
  };

  const handleSelectMuscle = (muscle: string) => {
    setSelectedMuscle(muscle);
  };

  const handleSelectExercise = (exercise: Exercise, instanceId?: string) => {
    setSelectedExercise({
      ...exercise,
      sets: exercise.sets.length > 0 ? [...exercise.sets] : [],
    });
    setEditingInstanceId(instanceId || null);
    setView('exercise-editor');
  };

  const handleSaveExercise = async (exercise: Exercise) => {
    if (!currentRoutine || !selectedRoutineDayId) return;

    try {
      const updatedRoutine = await routinesRepository.saveExercise(currentRoutine, exercise, selectedRoutineDayId, editingInstanceId || undefined);
      setCurrentRoutine(updatedRoutine);
      setRoutines((prev) =>
        prev.map((routine) => (routine.id === updatedRoutine.id ? updatedRoutine : routine)),
      );
      
      setView(navigationSource === 'exercise-selector' ? 'routine-creator' : navigationSource);
      setEditingInstanceId(null);
      setAppBanner(null);
    } catch (error) {
      console.error('Error guardando ejercicio:', error);
      setAppBanner({
        level: 'error',
        title: t('common.error'),
        message: getErrorMessage(error, t('error.checkData')),
      });
    }
  };

  const handleUpdateExerciseNotes = async (
    dayId: string,
    exerciseInstanceId: string,
    notes: string,
  ) => {
    if (!currentRoutine) return;

    if (activeSession?.temporary?.some(item => item.id === exerciseInstanceId)) {
      setActiveSession(current => current && ({ ...current, lastActivityMs: Date.now(),
        temporary: current.temporary?.map(item => item.id === exerciseInstanceId
          ? { ...item, notes, exercise: { ...item.exercise, notes } } : item) }));
      return;
    }
    try {
      const updatedRoutine = await routinesRepository.updateExerciseNotes(
        currentRoutine,
        dayId,
        exerciseInstanceId,
        notes,
      );
      touchSession();
      setCurrentRoutine(updatedRoutine);
      setRoutines((previous) => previous.map((routine) => (
        routine.id === updatedRoutine.id ? updatedRoutine : routine
      )));

      const repositoryNotice = consumeRoutinesRepositoryNotice();
      setAppBanner(repositoryNotice ? {
        level: 'warning',
        title: t('routines.localSaveTitle'),
        message: t('routines.localSaveMessage'),
      } : null);
    } catch (error) {
      console.error('Error guardando la nota del ejercicio:', error);
      setAppBanner({
        level: 'error',
        title: t('common.error'),
        message: getErrorMessage(error, t('error.tryAgain')),
      });
      throw error;
    }
  };

  const handleDeleteRoutine = async (routineId: string) => {
    try {
      await routinesRepository.deleteRoutine(routineId);
      setRoutines((prev) => prev.filter((r) => r.id !== routineId));
      if (loadLastRoutineId() === routineId) {
        persistLastRoutineId(null);
      }
      if (currentRoutine?.id === routineId) {
        setCurrentRoutine(null);
        setSelectedRoutineDayId(null);
      }
      setAppBanner(null);
    } catch (error) {
      console.error('Error eliminando rutina:', error);
      setAppBanner({
        level: 'error',
        title: t('common.error'),
        message: getErrorMessage(error, t('error.tryLater')),
      });
    }
  };

  const handleDeleteRoutineDay = async (routineDayId: string) => {
    if (!currentRoutine) return;
    try {
      const updatedRoutine = await routinesRepository.deleteRoutineDay(currentRoutine.id, routineDayId);
      setCurrentRoutine(updatedRoutine);
      setRoutines((prev) => prev.map((r) => r.id === updatedRoutine.id ? updatedRoutine : r));
      if (selectedRoutineDayId === routineDayId) {
        setSelectedRoutineDayId(getDefaultRoutineDayId(updatedRoutine));
      }
      setAppBanner(null);
    } catch (error) {
      console.error('Error eliminando día:', error);
      setAppBanner({ level: 'error', title: t('common.error'), message: getErrorMessage(error, t('error.tryLater')) });
    }
  };

  const handleDeleteExercise = async (exerciseId: string, dayId?: string) => {
    const targetDayId = dayId || selectedRoutineDayId;
    if (!currentRoutine || !targetDayId) return;
    try {
      const updatedRoutine = await routinesRepository.deleteExercise(currentRoutine.id, targetDayId, exerciseId);
      setCurrentRoutine(updatedRoutine);
      setRoutines((prev) => prev.map((r) => r.id === updatedRoutine.id ? updatedRoutine : r));
      if (dayId && selectedRoutineDayId !== dayId) {
        setSelectedRoutineDayId(dayId);
      }
      setAppBanner(null);
    } catch (error) {
      console.error('Error eliminando ejercicio:', error);
      setAppBanner({ level: 'error', title: t('common.error'), message: getErrorMessage(error, t('error.tryLater')) });
    }
  };

  const handleReorderDayExercises = async (dayId: string, orderedExerciseIds: string[]) => {
    if (!currentRoutine) return;

    const previousRoutine = currentRoutine;
    const optimisticRoutine = reorderRoutineDayExercises(
      previousRoutine,
      dayId,
      orderedExerciseIds,
    );

    setCurrentRoutine(optimisticRoutine);
    setRoutines((prev) => prev.map((routine) => (
      routine.id === optimisticRoutine.id ? optimisticRoutine : routine
    )));

    try {
      const updatedRoutine = await routinesRepository.reorderDayExercises(
        previousRoutine,
        dayId,
        orderedExerciseIds,
      );
      setCurrentRoutine(updatedRoutine);
      setRoutines((prev) => prev.map((routine) => (
        routine.id === updatedRoutine.id ? updatedRoutine : routine
      )));
      setAppBanner(null);
    } catch (error) {
      setCurrentRoutine(previousRoutine);
      setRoutines((prev) => prev.map((routine) => (
        routine.id === previousRoutine.id ? previousRoutine : routine
      )));
      setAppBanner({
        level: 'error',
        title: t('error.reorderTitle'),
        message: getErrorMessage(error, t('error.orderRestored')),
      });
      throw error;
    }
  };

  /**
   * Agrega al estado local una rutina que ya fue persistida por routineImport.ts.
   * No hace llamadas adicionales a Supabase; simplemente prepende la rutina
   * al array y la establece como rutina actual.
   */
  const handleImportRoutine = useCallback((importedRoutine: Routine) => {
    if (syncQueue.scope !== accountScope) return;
    routinesRepository.rememberImported(importedRoutine);
    setRoutines((prev) => [importedRoutine, ...prev.filter(item => item.id !== importedRoutine.id)]);
    setCurrentRoutine(importedRoutine);
    persistLastRoutineId(importedRoutine.id);
  }, [accountScope, persistLastRoutineId]);

  return {
    view,
    setView,
    isLoggedIn,
    user,
    profile,
    routines,
    currentRoutine,
    setCurrentRoutine: handleSetCurrentRoutine,
    selectedRoutineDayId,
    setSelectedRoutineDayId,
    selectedMuscle,
    selectedExercise,
    appBanner,
    clearAppBanner: () => setAppBanner(null),
    handleLoginWithGoogle,
    handleLoginWithEmail,
    handleRegisterWithEmail,
    handleLogout,
    handleSaveProfile,
    handleStartNewRoutine,
    handleSaveRoutine,
    handleSelectMuscle,
    handleSelectExercise,
    handleSaveExercise,
    handleUpdateExerciseNotes,
    handleDeleteRoutine,
    handleDeleteRoutineDay,
    handleDeleteExercise,
    handleReorderDayExercises,
    handleImportRoutine,
    editingInstanceId,
    navigationSource,
    setNavigationSource,
    openDayId,
    setOpenDayId,
    activeSession,
    restTimerPresets,
    startSession,
    endSession,
    updateEntry,
    touchSession,
    summary,
    dismissSummary: () => setSummary(null),
    cancelSession,
    toggleExerciseComplete,
    captureSetPerformance,
    clearCapturedSetPerformance,
    switchSessionDay,
    isAppLoading,
    themePreference,
    resolvedTheme,
    handleThemeChange,
    handleLanguageChange,
    handleRestTimerPresetsChange,
  };
};
