import { useState } from 'react';
import { WorkoutDialog } from '../../views/RoutineDetailKineticView';
import { useLanguage } from '../../i18n/LanguageContext';
import type { ActiveSession, Routine } from '../../types';

function localTime(ms: number) {
  return new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 19);
}

export default function Recovery({ session, plan, resume, finish, discard }: {
  session: ActiveSession; plan?: Routine; resume: () => void;
  finish: (ms: number) => Promise<void>; discard: () => Promise<void>;
}) {
  const { t, language } = useLanguage();
  const [time, setTime] = useState(session.lastActivityMs ? localTime(session.lastActivityMs) : '');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const ms = new Date(time).getTime();
  const recorded = Object.values(session.performanceData).map(sets => Object.values(sets).filter(s => s.captured).length).filter(Boolean);
  const date = (stamp: number) => new Date(stamp).toLocaleString(language);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try { await action(); } finally { setBusy(false); setFailed(true); }
  };
  const button = 'w-full rounded-xl min-h-12 p-2 font-semibold disabled:opacity-45';
  return <WorkoutDialog label={t('session.pending')}>
    <section className="theme-elevated-surface max-h-[90dvh] w-full max-w-sm space-y-3 overflow-auto rounded-3xl p-5 text-sm [overflow-wrap:anywhere]">
      <h2 className="text-xl font-bold">{t('session.pending')}</h2>
      <strong>{session.routineName} · {plan?.dayEntries?.find(d => d.id === session.activeRoutineDayId)?.title}</strong>
      <p>{date(session.startTimeMs)}</p>
      <p>{recorded.length} {t('routines.exercisePlural')} · {recorded.reduce((a,b) => a+b,0)} {t('routines.setPlural')}</p>
      <p>{session.lastActivityMs ? t('session.lastAction') + ': ' + date(session.lastActivityMs) : t('session.unknownTime')}</p>
      {failed && <p role="alert">{t('banner.tryAgainSoon')}</p>}
      {confirm ? <>
        <p>{t('session.cancelMessage')}</p>
        <button className={button} disabled={busy} onClick={() => setConfirm(false)}>{t('session.back')}</button>
        <button className={button + ' bg-secondary text-black'} disabled={busy} onClick={() => run(discard)}>{t('session.confirmCancel')}</button>
      </> : <>
        <button className={button + ' neon-button'} disabled={busy} onClick={resume}>{t('session.continue')}</button>
        <label className="block">{t('session.endTime')}
          <input type="datetime-local" step="1" min={localTime(session.startTimeMs)} max={localTime(Date.now())}
            className="mt-1 block min-h-11 w-full min-w-0 rounded-xl bg-surface-container-high px-2"
            value={time} onChange={e => setTime(e.target.value)} />
        </label>
        <button disabled={busy || !plan || !recorded.length || !(ms >= session.startTimeMs && ms <= Date.now())}
          className={button + ' bg-surface-container-high'} onClick={() => run(() => finish(ms))}>{t('session.saveEnd')}</button>
        <button disabled={busy} className={button + ' text-secondary'} onClick={() => setConfirm(true)}>{t('session.discard')}</button>
      </>}
    </section>
  </WorkoutDialog>;
}
