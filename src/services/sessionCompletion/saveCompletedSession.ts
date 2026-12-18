import type { ActiveSession, Routine } from '../../types';
import type { Json } from '../../lib/supabase/database.types';
import { syncQueue } from '../syncQueue/SyncQueue';
import { exportSessionDataForRPC } from './exportSessionData';
import { invokeEndSession } from './invokeEndSession';
import { deriveSessionWeightProgressions } from './weightProgression';

export async function saveCompletedSession(session: ActiveSession, routine: Routine | null, scope: number, ended = Date.now()) {
  if (!routine || routine.id !== session.routineId || !syncQueue.userId || syncQueue.scope !== scope) {
    throw new Error('No active account or matching routine');
  }
  const sessionData = exportSessionDataForRPC(session, routine);
  const captured = Object.values(session.performanceData)
    .flatMap(sets => Object.values(sets)).filter(set => set?.captured);
  if (sessionData.sets.length !== captured.length) {
    throw new Error('The routine no longer matches the recorded sets');
  }
  const weightProgressions = deriveSessionWeightProgressions(session, routine);
  const request = {
    sessionId: session.id,
    endedAt: new Date(ended).toISOString(),
    sessionData: sessionData as unknown as Json,
  };
  try {
    await invokeEndSession(request, scope);
    return { queued: false, weightProgressions };
  } catch (error) {
    if (scope !== syncQueue.scope) throw error;
    const payload = { ...request, routineId: routine.id, weightProgressions };
    const existing = syncQueue.getAll().find(item => item.type === 'session_end' &&
      (item.payload as { sessionId?: string })?.sessionId === session.id);
    if (existing) {
      syncQueue.update(existing.id, { payload, attemptCount: 0, nextRetryAt: undefined, error: undefined });
    } else {
      syncQueue.add({
        type: 'session_end', priority: 'high', payload,
        createdAt: Date.now(), attemptCount: 0,
      });
    }
    return { queued: true, weightProgressions };
  }
}
