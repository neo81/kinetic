import { useEffect } from 'react';
import { syncProcessor } from '../services/syncQueue';
import { recoverLegacy } from '../services/syncQueue/recoverLegacy';
import { setupSyncHandlers } from '../services/syncQueue/setupSyncHandlers';

/**
 * Hook to start and manage the sync processor
 * Should be called once in AppRoot or a top-level component
 */
export function useSync(userId?: string) {
  useEffect(() => {
    if (!userId) return;
    // Setup handlers first (only done once)
    setupSyncHandlers();

    // Start sync processor on mount
    syncProcessor.start();
    const recover = () => {
      void recoverLegacy(userId).catch(error => console.warn('No se pudo recuperar la cola anterior', error));
    };
    recover();

    // Handle app regain focus: trigger sync attempt
    const handleVisibilityChange = () => {
      if (!document.hidden) {
        console.log('[useSync] App regained focus, triggering sync');
        syncProcessor.processQueue().catch(err =>
          console.error('[useSync] Error in focus sync:', err)
        );
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Handle online/offline events
    const handleOnline = () => {
      recover();
      console.log('[useSync] Network online, triggering sync');
      syncProcessor.processQueue().catch(err =>
        console.error('[useSync] Error in online sync:', err)
      );
    };

    window.addEventListener('online', handleOnline);

    // Cleanup on unmount
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
      syncProcessor.stop();
    };
  }, [userId]);
}
