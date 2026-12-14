import { dashboardRequest, catalogRequest } from '../app/recentRequests';
import { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase/client';
import { selectRoutineAccount } from '../features/routines/repository';
import { clearSessionHistoryCache } from '../features/routines/sessionHistoryCache';
import { clearProgressCache } from '../features/progress/progressCache';
import { syncQueue, syncStateManager, syncStatusManager } from '../services/syncQueue';

export function useAccount() {
  const [user, setUser] = useState<User | null | undefined>(undefined);

  useEffect(() => {
    if (!supabase) {
      setUser(null);
      return;
    }

    let disposed = false;
    let current: string | null | undefined;
    const select = (next: User | null) => {
      const id = next?.id ?? null;
      if (disposed || id === current) return;
      current = id;
      dashboardRequest.clear();
      catalogRequest.clear();
      selectRoutineAccount(id);
      syncQueue.setUser(id);
      syncStateManager.reset();
      syncStatusManager.setUser(id);
      clearSessionHistoryCache();
      clearProgressCache();
      try {
        for (const key of ['kinetic.selectorSource', 'kinetic.focusedExerciseId', 'kinetic.createExerciseName']) {
          sessionStorage.removeItem(key);
        }
      } catch { /* Browser storage may be unavailable. */ }
      setUser(next);
    };

    // Only change local state here. The account component loads data after render.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_, session) => {
      select(session?.user ?? null);
    });
    void supabase.auth.getSession().then(({ data }) => {
      if (current === undefined) select(data.session?.user ?? null);
    }).catch(() => {
      if (current === undefined) select(null);
    });
    return () => {
      disposed = true;
      subscription.unsubscribe();
    };
  }, []);

  return user;
}
