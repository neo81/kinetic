import { lazy, Suspense, useEffect, useState } from 'react';
import type { ActiveSession, Exercise, Routine, UserProfile, View } from '../types';
import type { ResolvedTheme, ThemePreference } from '../theme/theme';
import type { AppLanguage } from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import { PageShell } from '../components/layout/PageShell';
import type { SessionReturnTarget } from '../features/routines/sessionReturnTarget';
import { DashboardView } from '../views/DashboardView';
import { KineticLoginView } from '../views/KineticLoginView';

const ExerciseSelectorKineticView = lazy(() =>
  import('../views/ExerciseSelectorKineticView').then((module) => ({ default: module.ExerciseSelectorKineticView })),
);
const HistoryView = lazy(() =>
  import('../views/HistoryView').then((module) => ({ default: module.HistoryView })),
);
const RoutinesListView = lazy(() =>
  import('../views/RoutinesListView').then((module) => ({ default: module.RoutinesListView })),
);
const SettingsView = lazy(() =>
  import('../views/SettingsView').then((module) => ({ default: module.SettingsView })),
);

const RoutineCreatorView = lazy(() =>
  import('../views/RoutineCreatorView').then((module) => ({ default: module.RoutineCreatorView })),
);
const ExerciseEditorView = lazy(() =>
  import('../views/ExerciseEditorView').then((module) => ({ default: module.ExerciseEditorView })),
);
const ExerciseListView = lazy(() =>
  import('../views/ExerciseListView').then((module) => ({ default: module.ExerciseListView })),
);
const RoutineDetailKineticView = lazy(() =>
  import('../views/RoutineDetailKineticView').then((module) => ({ default: module.RoutineDetailKineticView })),
);

const LazyViewFallback = ({ view, setView, profile }: {
  view: View;
  setView: (view: View) => void;
  profile: UserProfile | null;
}) => {
  const { t } = useLanguage();

  return (
    <PageShell activeView={view} setView={setView} profile={profile}>
      <div className="flex min-h-[50dvh] items-center justify-center" role="status" aria-live="polite">
        <div className="flex flex-col items-center gap-4">
          <div className="h-10 w-10 animate-pulse rounded-full border-2 border-primary/30 border-t-primary" aria-hidden="true" />
          <span className="font-headline text-xs font-semibold uppercase tracking-[0.22em] text-on-surface-variant">
            {t('common.loading')}
          </span>
        </div>
      </div>
    </PageShell>
  );
};

type AppRouterProps = {
  view: View;
  setView: (view: View) => void;
  routines: Routine[];
  currentRoutine: Routine | null;
  setCurrentRoutine: (routine: Routine | null) => void;
  selectedRoutineDayId: string | null;
  setSelectedRoutineDayId: (dayId: string | null) => void;
  userEmail: string | null;
  selectedMuscle: string;
  selectedExercise: Exercise | null;
  profile: UserProfile | null;
  onLoginWithGoogle: () => Promise<{ started: boolean; error?: string }>;
  onLoginWithEmail: (email: string, pass: string) => void;
  onRegisterWithEmail: (email: string, pass: string) => void;
  onLogout: () => void;
  onSaveProfile: (input: {
    fullName: string;
    username: string;
    bio: string;
    fitnessLevel: string;
    unitSystem: 'kg' | 'lb';
    heightCm?: number | null;
    bodyWeightKg?: number | null;
    avatarUrl?: string;
  }) => Promise<unknown>;
  onNewRoutine: () => void;
  onSaveRoutine: (routineData: Partial<Routine>) => void;
  onEditRoutine: (routine: Routine) => void;
  onDeleteRoutineFromDashboard: (routineId: string) => void;
  onSelectMuscle: (muscle: string) => void;
  onSelectExercise: (exercise: Exercise, instanceId?: string) => void;
  onSaveExercise: (exercise: Exercise) => Promise<void>;
  onUpdateExerciseNotes: (dayId: string, exerciseInstanceId: string, notes: string) => Promise<void>;
  onDeleteRoutine: (routineId: string) => void;
  onDeleteRoutineDay: (routineDayId: string) => void;
  onDeleteExercise: (exerciseId: string, dayId?: string) => void;
  onReorderDayExercises: (dayId: string, orderedExerciseIds: string[]) => Promise<void>;
  onImportRoutine: (routine: Routine) => void;
  navigationSource: View;
  setNavigationSource: (view: View) => void;
  openDayId: string | null;
  setOpenDayId: (dayId: string | null) => void;
  activeSession: ActiveSession | null;
  sessionReturnTarget: SessionReturnTarget | null;
  onResumeWorkout: () => void;
  onSessionReturnHandled: () => void;
  restTimerPresets: number[];
  startSession: (routineId: string, routineName: string, routineDayId: string | string[]) => Promise<void>;
  endSession: () => Promise<void>;
  cancelSession: () => Promise<void>;
  onToggleExerciseComplete: (exerciseInstanceId: string) => void;
  onCaptureSetPerformance: (exerciseId: string, setNumber: number, reps: number | null, weight: number | null, durationMin: number | null, durationSec: number | null, totalSets?: number) => void;
  onClearCapturedSetPerformance: (exerciseId: string, setNumber: number, totalSets?: number) => void;
  onSwitchSessionDay: (dayId: string) => void;
  themePreference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  onThemeChange: (theme: ThemePreference) => Promise<void>;
  onLanguageChange: (language: AppLanguage) => Promise<void>;
  onRestTimerPresetsChange: (values: number[]) => Promise<void>;
  onOpenReleaseNotes: () => void;
};

export const AppRouter = ({
  view,
  setView,
  routines,
  currentRoutine,
  setCurrentRoutine,
  selectedRoutineDayId,
  setSelectedRoutineDayId,
  userEmail,
  selectedMuscle,
  selectedExercise,
  profile,
  onLoginWithGoogle,
  onLoginWithEmail,
  onRegisterWithEmail,
  onLogout,
  onSaveProfile,
  onNewRoutine,
  onSaveRoutine,
  onEditRoutine,
  onDeleteRoutineFromDashboard,
  onSelectMuscle,
  onSelectExercise,
  onSaveExercise,
  onUpdateExerciseNotes,
  onDeleteRoutine,
  onDeleteRoutineDay,
  onDeleteExercise,
  onReorderDayExercises,
  onImportRoutine,
  navigationSource,
  setNavigationSource,
  openDayId,
  setOpenDayId,
  activeSession,
  sessionReturnTarget,
  onResumeWorkout,
  onSessionReturnHandled,
  restTimerPresets,
  startSession,
  endSession,
  cancelSession,
  onToggleExerciseComplete,
  onCaptureSetPerformance,
  onClearCapturedSetPerformance,
  onSwitchSessionDay,
  themePreference,
  resolvedTheme,
  onThemeChange,
  onLanguageChange,
  onRestTimerPresetsChange,
  onOpenReleaseNotes,
}: AppRouterProps) => {
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  useEffect(() => {
    if (!['routine-creator', 'exercise-selector', 'exercise-list', 'exercise-editor'].includes(view)) {
      setNameDraft(null);
    }
  }, [view]);
  switch (view) {
    case 'login':
      return (
        <KineticLoginView
          onLoginWithGoogle={onLoginWithGoogle}
          onLoginWithEmail={onLoginWithEmail}
          onRegisterWithEmail={onRegisterWithEmail}
        />
      );
    case 'dashboard':
      return (
        <DashboardView
          activeSession={activeSession}
          onResumeWorkout={onResumeWorkout}
          setView={setView}
          routines={routines}
          onNewRoutine={onNewRoutine}
          profile={profile}
          currentRoutine={currentRoutine}
          onEditRoutine={onEditRoutine}
          onDeleteRoutine={onDeleteRoutineFromDashboard}
          setCurrentRoutine={(routine) => {
            setCurrentRoutine(routine);
            setSelectedRoutineDayId(null);
          }}
        />
      );
    case 'routines-list':
      return (
        <Suspense fallback={<LazyViewFallback view={view} setView={setView} profile={profile} />}>
          <RoutinesListView
            setView={setView}
            routines={routines}
            onNewRoutine={onNewRoutine}
            setCurrentRoutine={setCurrentRoutine}
            onDeleteRoutine={onDeleteRoutine}
            onImportRoutine={onImportRoutine}
            profile={profile}
          />
        </Suspense>
      );
    case 'routine-creator':
      return (
        <Suspense fallback={<LazyViewFallback view={view} setView={setView} profile={profile} />}>
          <RoutineCreatorView
            nameDraft={nameDraft}
            setNameDraft={setNameDraft}
            setView={setView}
            onSave={onSaveRoutine}
            currentRoutine={currentRoutine}
            profile={profile}
            selectedRoutineDayId={selectedRoutineDayId}
            onSelectRoutineDay={setSelectedRoutineDayId}
            onDeleteRoutineDay={onDeleteRoutineDay}
            onDeleteExercise={onDeleteExercise}
            onReorderExercises={onReorderDayExercises}
            onEditExercise={(ex, instanceId) => {
              setNavigationSource('routine-creator');
              onSelectExercise(ex, instanceId);
              setView('exercise-editor');
            }}
            onSelectMuscle={(muscle) => {
              setNavigationSource('routine-creator');
              onSelectMuscle(muscle);
            }}
            navigationSource={navigationSource}
            setNavigationSource={setNavigationSource}
          />
        </Suspense>
      );
    case 'exercise-selector':
      return (
        <Suspense fallback={<LazyViewFallback view={view} setView={setView} profile={profile} />}>
          <ExerciseSelectorKineticView
            setView={setView}
            onSelectMuscle={onSelectMuscle}
            onSelectExercise={onSelectExercise}
            selectedMuscle={selectedMuscle}
            navigationSource={navigationSource}
            profile={profile}
          />
        </Suspense>
      );
    case 'exercise-list':
      return (
        <Suspense fallback={<LazyViewFallback view={view} setView={setView} profile={profile} />}>
          <ExerciseListView
            setView={setView}
            muscle={selectedMuscle}
            onSelectExercise={onSelectExercise}
            profile={profile}
          />
        </Suspense>
      );
    case 'exercise-editor':
      return (
        <Suspense fallback={<LazyViewFallback view="routine-creator" setView={setView} profile={profile} />}>
          <ExerciseEditorView
            day={currentRoutine?.dayEntries?.find(day => day.id === selectedRoutineDayId)}
            setView={setView}
            exercise={selectedExercise}
            onSave={onSaveExercise}
            onBack={() => setView(navigationSource === 'exercise-selector' ? 'routine-creator' : navigationSource)}
            profile={profile}
          />
        </Suspense>
      );
    case 'routine-detail':
      return (
        <Suspense fallback={<LazyViewFallback view={view} setView={setView} profile={profile} />}>
          <RoutineDetailKineticView
            setView={setView}
            routine={currentRoutine ?? routines[0] ?? null}
            profile={profile}
            activeSession={activeSession}
            sessionReturnTarget={sessionReturnTarget}
            onSessionReturnHandled={onSessionReturnHandled}
            restTimerPresets={restTimerPresets}
            onStartSession={startSession}
            onEndSession={endSession}
            onCancelSession={cancelSession}
            onRestTimerPresetsChange={onRestTimerPresetsChange}
            onToggleExerciseComplete={onToggleExerciseComplete}
            onCaptureSetPerformance={onCaptureSetPerformance}
            onClearCapturedSetPerformance={onClearCapturedSetPerformance}
            onUpdateExerciseNotes={onUpdateExerciseNotes}
            onSwitchSessionDay={onSwitchSessionDay}
            onDeleteRoutine={onDeleteRoutine}
            onDeleteRoutineDay={onDeleteRoutineDay}
            onDeleteExercise={onDeleteExercise}
            onEditExercise={(ex, instanceId, dayId) => {
              setNavigationSource('routine-detail');
              setSelectedRoutineDayId(dayId);
              onSelectExercise(ex, instanceId);
              setView('exercise-editor');
            }}
            onEditRoutine={(r) => {
              setNavigationSource('routine-detail');
              setCurrentRoutine(r);
              setSelectedRoutineDayId(null);
              setView('routine-creator');
            }}
            onSelectRoutineDay={setSelectedRoutineDayId}
            openDayId={openDayId}
            onOpenDayChange={setOpenDayId}
          />
        </Suspense>
      );
    case 'history':
      return (
        <Suspense fallback={<LazyViewFallback view={view} setView={setView} profile={profile} />}>
          <HistoryView setView={setView} profile={profile} />
        </Suspense>
      );
    case 'progress':
      return (
        <Suspense fallback={<LazyViewFallback view={view} setView={setView} profile={profile} />}>
          <HistoryView setView={setView} profile={profile} initialSection="progress" />
        </Suspense>
      );
    case 'settings':
      return (
        <Suspense fallback={<LazyViewFallback view={view} setView={setView} profile={profile} />}>
          <SettingsView
            setView={setView}
            profile={profile}
            userEmail={userEmail}
            onLogout={onLogout}
            onSaveProfile={onSaveProfile}
            themePreference={themePreference}
            resolvedTheme={resolvedTheme}
            onThemeChange={onThemeChange}
            onLanguageChange={onLanguageChange}
            onOpenReleaseNotes={onOpenReleaseNotes}
          />
        </Suspense>
      );
    default:
      return null;
  }
};
