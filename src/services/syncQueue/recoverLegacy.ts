import { supabase } from '../../lib/supabase/client';
import { syncQueue } from './SyncQueue';

export async function recoverLegacy(userId: string) {
  if (syncQueue.userId !== userId) return;
  await syncQueue.recoverLegacy(async items => {
    const verified = new Set<string>();
    if (!supabase) return verified;
    const pending = items.map(item => ({
      item,
      data: item.payload as { sessionId?: string; operation?: string; routineId?: string; userId?: string } | null,
    }));
    const sessions = pending.filter(({ item, data }) => item.type === 'session_end' && data?.sessionId);
    const notes = pending.filter(({ item, data }) =>
      item.type === 'routine_save' && data?.operation === 'exercise_notes' && data.routineId);
    if (sessions.length) {
      const { data } = await supabase.from('routine_sessions').select('id')
        .eq('user_id', userId).in('id', sessions.map(entry => entry.data!.sessionId!));
      for (const entry of sessions) {
        if (data?.some(row => row.id === entry.data?.sessionId)) verified.add(entry.item.id);
      }
    }
    if (notes.length) {
      const { data } = await supabase.from('routines').select('id')
        .eq('user_id', userId).in('id', notes.map(entry => entry.data!.routineId!));
      for (const entry of notes) {
        if (data?.some(row => row.id === entry.data?.routineId)) verified.add(entry.item.id);
      }
    }
    for (const { item, data } of pending) {
      if ((item.type === 'goals_update' || item.type === 'profile_update') && data?.userId === userId) {
        verified.add(item.id);
      }
    }
    return verified;
  });
}
