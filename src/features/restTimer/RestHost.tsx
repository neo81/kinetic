import { createContext, lazy, Suspense, useContext, useState, type ReactNode } from 'react';
import { useLanguage } from '../../i18n/LanguageContext';

const Timer = lazy(() => import('../../views/RoutineDetailKineticView').then(m => ({ default: m.RestTimerModal })));
const Rest = createContext({ open: () => {}, label: '' });
export const useRest = () => useContext(Rest);

export function RestHost({ touch, children, presets, save, sessionId }: {
  touch: () => void; children: ReactNode; presets: number[]; save: (values: number[]) => Promise<void>; sessionId?: string;
}) {
  const [timer, setTimer] = useState<{ sessionId?: string; visible: boolean }>();
  const [label, setLabel] = useState('');
  const mounted = timer && timer.sessionId === sessionId;
  return <Rest.Provider value={{ open: () => { touch(); setTimer({ sessionId, visible: true }); }, label: mounted ? label : '' }}>
    {children}
    {mounted && <Suspense fallback={null}>
      <div onClickCapture={touch}>
      <Timer open={timer.visible} onClose={() => setTimer({ sessionId, visible: false })}
        presets={presets} onPresetsChange={save} onDisplay={setLabel} />
      </div>
    </Suspense>}
  </Rest.Provider>;
}

export function MinimizedRest() {
  const { label, open } = useRest();
  const { t } = useLanguage();
  return label ? <button type="button" onClick={open} aria-label={t('session.restTimer')}
    className="liquid-glass-active-session pointer-events-auto min-h-11 rounded-full px-3 text-sm font-bold tabular-nums text-secondary">{label}</button> : null;
}
