import { catalogRequest } from '../../app/recentRequests';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase } from '../../lib/supabase/client';
import { useLanguage } from '../../i18n/LanguageContext';
import { getExerciseGroupImage } from '../../utils/exerciseGroupImages';

type Suggestion = { id: string; name: string; equipment: string | null; group_code: string | null; image_key: string | null };
const ReviewContext = createContext<Suggestion[] | null>(null);
export const useCatalogInbox = () => useContext(ReviewContext);
export function refreshInbox() { window.dispatchEvent(new Event('kinetic-review')); }

export function ReviewProvider({userId, children}: {userId?: string; children: ReactNode}) {
  const [entries, setEntries] = useState<Suggestion[] | null>(null);
  useEffect(() => {
    let sequence = 0;
    let reviewer: boolean | undefined;
    const refresh = async (event?: Event) => {
      if (reviewer === false && event?.type !== 'kinetic-review') return;
      if (!userId || !supabase || document.hidden) return;
      const ticket = ++sequence;
      const {data,error} = await supabase.rpc('catalog_review_inbox');
      if (ticket !== sequence || error) return;
      reviewer = Array.isArray(data);
      setEntries(reviewer ? data as unknown as Suggestion[] : null);
    };
    void refresh();
    const timer = window.setInterval(refresh, 120_000);
    window.addEventListener('kinetic-review', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      sequence++;
      window.clearInterval(timer);
      window.removeEventListener('kinetic-review', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [userId]);
  return <ReviewContext.Provider value={entries}>{children}</ReviewContext.Provider>;
}

export function ReviewInbox() {
  const entries = useCatalogInbox();
  const {t} = useLanguage();
  const [catalog,setCatalog] = useState<{id:string;name:string}[]>([]);
  const [targets,setTargets] = useState<Record<string,string>>({});
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    if (entries?.length && supabase) void supabase.from('exercises').select('id,name').is('user_id',null).eq('is_active',true).order('name').then(({data,error}) => {
      if (active) { setCatalog(data ?? []); setFailed(!!error); }
    });
    return () => { active = false; };
  }, [entries]);
  const resolve = async (id:string, action:'publish'|'alias'|'personal') => {
    if (!supabase || busy) return;
    setBusy(true);
    try {
      const {error} = await supabase.rpc('resolve_catalog_review',{p_id:id,p_action:action,p_target:action==='alias'?targets[id]:undefined});
      setFailed(!!error);
      catalogRequest.clear();
      refreshInbox();
    } finally { setBusy(false); }
  };
  if (!entries) return null;
  return <section className="space-y-3">
    {failed && <p role="alert">{t('error.tryAgain')}</p>}
    {!entries.length && <p>{t('engine.emptyInbox')}</p>}
    {entries.map(item => <article key={item.id} className="space-y-3 rounded-xl bg-surface-container p-4">
      <img className="h-12 w-12 rounded-lg object-contain" alt="" src={getExerciseGroupImage(item.image_key ?? item.group_code ?? '')}/>
      <h3 className="font-bold">{item.name}</h3>
      <p className="text-sm">{[item.group_code,item.equipment].filter(Boolean).join(' · ')}</p>
      <select aria-label={t('engine.chooseTarget')} className="theme-input-surface w-full p-2" value={targets[item.id] ?? ''} onChange={e=>setTargets({...targets,[item.id]:e.target.value})}>
        <option value="">{t('engine.chooseTarget')}</option>
        {catalog.map(ex=><option key={ex.id} value={ex.id}>{ex.name}</option>)}
      </select>
      <div className="flex flex-wrap gap-3">{(['publish','alias','personal'] as const).map(action=>
        <button key={action} disabled={busy || (action==='alias' && !targets[item.id])} className="rounded-lg border px-3 py-2 text-sm disabled:opacity-40" onClick={()=>void resolve(item.id,action)}>{t(`engine.${action}`)}</button>)}</div>
    </article>)}
  </section>;
}
