import { useEffect, useRef } from 'react';
import type { Repository } from './contracts';
import type { Dataset } from '../domain/model';
import { findVenue } from '../domain/venues';
import { enrichEligibleSessions } from './weatherService';

/**
 * Automatic, non-blocking weather enrichment (roadmap §15 W1).
 *
 * Whenever the dataset loads or changes, sessions with a recognized venue and
 * no snapshot are enriched in the background (sequentially, with a small
 * delay). Provider failures never surface: they are cached briefly and the
 * session simply shows "weather unavailable". Imports and analytics never wait
 * on this.
 */
export function useWeatherEnrichment(
  data: Dataset,
  repository: Repository | null,
  refresh: () => Promise<void>,
): void {
  const running = useRef(false);
  useEffect(() => {
    if (!repository || running.current) return;
    const eligible = data.sessions.filter(
      (s) =>
        findVenue(s.venueId) !== null &&
        !data.sessionWeather.some((w) => w.sessionId === s.id),
    );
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
