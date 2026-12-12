import { useEffect, useMemo } from 'react';
import type { Repository } from './contracts';
import type { Dataset } from '../domain/model';
import {
  enrichEligibleSessions,
  sessionsNeedingEnrichment,
  type OpenMeteoClient,
} from './weatherService';

/**
 * Automatic, non-blocking weather enrichment (roadmap §15 W1, A1.1).
 *
 * `createEnrichmentRunner` serializes batches and QUEUES dataset changes that
 * arrive while a batch is running: when the active pass finishes, it reruns
 * against the newest dataset, so an edit made mid-flight (whose stale write
 * the server rejects) is retried with the new inputs instead of waiting for
 * the next unrelated dataset change.
 */
export function createEnrichmentRunner(deps: {
  repository: Repository;
  refresh: () => Promise<void>;
  delayMs?: number;
  now?: () => number;
  client?: OpenMeteoClient;
  storage?: Storage | null;
}) {
  let running = false;
  let queued = false;
  let latest: Dataset | null = null;

  async function pass(data: Dataset): Promise<void> {
    running = true;
    try {
      const eligible = sessionsNeedingEnrichment(data, (deps.now ?? Date.now)());
      if (eligible.length === 0) return;
      const summary = await enrichEligibleSessions(eligible, data, {
        repository: deps.repository,
        client: deps.client,
        storage: deps.storage,
        now: deps.now,
      }, { delayMs: deps.delayMs ?? 400 });
      if (summary.saved > 0) await deps.refresh();
    } catch {
      // Weather enrichment must never break the app.
    } finally {
      running = false;
      if (queued && latest) {
        queued = false;
        const next = latest;
        latest = null;
        void pass(next);
      }
    }
  }

  return {
    /** Call on every dataset load/change. */
    notify(data: Dataset): void {
      latest = data;
      if (running) {
        queued = true; // rerun against the newest dataset after this batch
        return;
      }
      void pass(data);
    },
    /** True while a batch is in flight (test/introspection). */
    isRunning(): boolean {
      return running;
    },
  };
}

export function useWeatherEnrichment(
  data: Dataset,
  repository: Repository | null,
  refresh: () => Promise<void>,
): void {
  const runner = useMemo(
    () => (repository ? createEnrichmentRunner({ repository, refresh }) : null),
    [repository, refresh],
  );
  useEffect(() => {
    runner?.notify(data);
  }, [runner, data]);
}
