import { useEffect, useRef } from 'react';
import type { Repository } from './contracts';
import type { Dataset } from '../domain/model';
import { enrichEligibleSessions, sessionsNeedingEnrichment } from './weatherService';

/**
 * Automatic, non-blocking weather enrichment (roadmap §15 W1, A1.1).
 *
 * Whenever the dataset loads or changes, sessions with a recognized venue and
 * no CURRENT snapshot are enriched in the background (sequentially, with a
 * small delay). "Current" means the snapshot's session inputs (date, time,
 * venue) still match — so a session whose date/time/venue was edited is
 * re-enriched automatically instead of showing stale conditions. Archived
 * sessions are skipped here (explicit backfill/refresh still covers them).
 * Provider failures never surface: they are cached briefly and the session
 * simply shows "weather unavailable". Imports and analytics never wait on
 * this.
 */
export function useWeatherEnrichment(
  data: Dataset,
  repository: Repository | null,
  refresh: () => Promise<void>,
): void {
  const running = useRef(false);
  useEffect(() => {
    if (!repository || running.current) return;
    const eligible = sessionsNeedingEnrichment(data, Date.now());
    if (eligible.length === 0) return;
    running.current = true;
    void (async () => {
      try {
        const summary = await enrichEligibleSessions(
          eligible,
          data,
          { repository },
          { delayMs: 400 },
        );
        if (summary.saved > 0) await refresh();
      } catch {
        // Weather enrichment must never break the app.
      } finally {
        running.current = false;
      }
    })();
  }, [data, repository, refresh]);
}
