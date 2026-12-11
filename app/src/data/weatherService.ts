import type { Repository } from './contracts';
import type { Dataset, Session } from '../domain/model';
import { findVenue, type Venue } from '../domain/venues';
import {
  WeatherProviderError,
  buildSnapshot,
  parseHourlyResponse,
  planWeatherRequest,
  type HourlySeries,
  type WeatherSnapshot,
} from '../domain/weather';

/**
 * Client-side weather enrichment (roadmap §15 W1, ADR-0010).
 *
 * Open-Meteo is called directly from the browser (CORS enabled, no API key,
 * CC BY 4.0). Requests contain ONLY the venue coordinates and a UTC time
 * window — never shots, identity or notes. Failures never block imports or
 * analytics; they are remembered briefly so a page load does not re-hammer a
 * failing provider.
 *
 * Caching/dedup layers:
 *  1. Persisted snapshots in the dataset (one per session) — loaded with the
 *     dataset, so no provider request happens on page load when present.
 *  2. requestKey equality — equivalent venue/time windows share one request.
 *  3. An in-flight map — concurrent triggers share one request.
 *  4. A short-lived failure cache (localStorage, 60 min) — failed windows are
 *     not retried on every render.
 */

export type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class OpenMeteoClient {
  private readonly fetchImpl: FetchLike;
  private readonly opts: {
    maxRetries?: number;
    baseDelayMs?: number;
    timeoutMs?: number;
  };
  constructor(
    fetchImpl?: FetchLike,
    opts: {
      maxRetries?: number;
      baseDelayMs?: number;
      timeoutMs?: number;
    } = {},
  ) {
    this.fetchImpl =
      fetchImpl ??
      ((url, init) =>
        fetch(url, init) as Promise<{
          ok: boolean;
          status: number;
          json(): Promise<unknown>;
        }>);
    this.opts = opts;
  }

  private async get(url: string): Promise<unknown> {
    const maxRetries = this.opts.maxRetries ?? 2;
    const baseDelayMs = this.opts.baseDelayMs ?? 1500;
    const timeoutMs = this.opts.timeoutMs ?? 15000;
    let attempt = 0;
    for (;;) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await this.fetchImpl(url, {
          signal: controller.signal,
        });
        if (response.ok) return await response.json();
        if (response.status === 429 && attempt < maxRetries) {
          attempt++;
          await new Promise((r) =>
            setTimeout(r, baseDelayMs * 2 ** (attempt - 1)),
          );
          continue;
        }
        throw new WeatherProviderError(
          `Weather provider returned HTTP ${response.status}`,
          response.status,
        );
      } catch (error) {
        if (error instanceof WeatherProviderError) throw error;
        if (
          attempt < maxRetries &&
          !(
            error instanceof DOMException &&
            error.name === 'AbortError' &&
            attempt > 0
          )
        ) {
          // Network errors and first-attempt timeouts: retry with backoff.
          attempt++;
          await new Promise((r) =>
            setTimeout(r, baseDelayMs * 2 ** (attempt - 1)),
          );
          continue;
        }
        throw new WeatherProviderError(
          'Weather provider unreachable. Imports and analytics are unaffected.',
          null,
        );
      } finally {
        clearTimeout(timer);
      }
    }
  }

  async fetchSeries(url: string): Promise<HourlySeries> {
    return parseHourlyResponse(await this.get(url));
  }
}

const FAILURE_STORAGE_KEY = 'shotwise.weather.failures';
const FAILURE_TTL_MS = 60 * 60 * 1000;

function readFailures(storage: Storage | null): Map<string, number> {
  if (!storage) return new Map();
  try {
    const raw = storage.getItem(FAILURE_STORAGE_KEY);
    if (!raw) return new Map();
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object')
      return new Map(Object.entries(parsed as Record<string, number>));
  } catch {
    // Corrupt cache: start fresh.
  }
  return new Map();
}

function writeFailure(
  storage: Storage | null,
  key: string,
  nowMs: number,
): void {
  if (!storage) return;
  try {
    const failures = readFailures(storage);
    failures.set(key, nowMs);
    for (const [k, at] of failures) {
      if (nowMs - at > FAILURE_TTL_MS) failures.delete(k);
    }
    storage.setItem(
      FAILURE_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(failures)),
    );
  } catch {
    // Storage unavailable: failure cache is best-effort.
  }
}

export type EnrichResult =
  | 'saved'
  | 'exists'
  | 'skipped-no-venue'
  | 'skipped-failed-recently'
  | 'failed';

export type EnrichOutcome = {
  status: EnrichResult;
  snapshot: WeatherSnapshot | null;
};

export type WeatherServiceDeps = {
  repository: Repository;
  client?: OpenMeteoClient;
  storage?: Storage | null;
  now?: () => number;
};

// In-flight dedup shared by all callers in this tab. Only the provider fetch is
// shared (keyed by requestKey); each session still builds and saves its own
// snapshot, because the sampled instant differs per session.
const pending = new Map<string, Promise<HourlySeries | null>>();

export function existingSnapshot(
  dataset: Dataset,
  sessionId: string,
): WeatherSnapshot | null {
  return dataset.sessionWeather.find((w) => w.sessionId === sessionId) ?? null;
}

/**
 * Enrich one session if eligible. Never throws: provider or save failures
 * return 'failed' and are cached briefly.
 */
export async function ensureSessionWeather(
  session: Session,
  dataset: Dataset,
  deps: WeatherServiceDeps,
): Promise<EnrichOutcome> {
  const venue = findVenue(session.venueId);
  if (!venue) return { status: 'skipped-no-venue', snapshot: null };
  const existing = existingSnapshot(dataset, session.id);
  const nowMs = deps.now?.() ?? Date.now();
  const plan = planWeatherRequest({
    date: session.date,
    time: session.time,
    timeZone: venue.ianaTimeZone,
    lat: venue.coordinates.lat,
    lon: venue.coordinates.lon,
    nowMs,
  });
  // A snapshot whose recorded session local time or request window no longer
  // matches the session (date/time/venue edited after import) is stale and is
  // re-enriched in place via its revision — never silently kept.
  const stale =
    existing !== null &&
    (existing.sessionLocal.date !== session.date ||
      existing.sessionLocal.time !== session.time ||
      existing.requestKey !== plan.requestKey);
  if (existing && !stale) return { status: 'exists', snapshot: existing };
  const storage = deps.storage === undefined ? safeStorage() : deps.storage;
  const failures = readFailures(storage);
  const failedAt = failures.get(plan.requestKey);
  if (failedAt !== undefined && nowMs - failedAt < FAILURE_TTL_MS)
    return { status: 'skipped-failed-recently', snapshot: null };

  const client = deps.client ?? new OpenMeteoClient();
  const inFlight = pending.get(plan.requestKey);
  const seriesPromise =
    inFlight ??
    (async (): Promise<HourlySeries | null> => {
      try {
        return await client.fetchSeries(plan.url);
      } catch {
        writeFailure(storage, plan.requestKey, nowMs);
        return null;
      } finally {
        pending.delete(plan.requestKey);
      }
    })();
  pending.set(plan.requestKey, seriesPromise);
  const series = await seriesPromise;
  if (!series) return { status: 'failed', snapshot: null };
  try {
    const snapshot = buildSnapshot({
      sessionId: session.id,
      date: session.date,
      time: session.time,
      timeZone: venue.ianaTimeZone,
      plan,
      series,
      retrievedAtMs: deps.now?.() ?? Date.now(),
    });
    const saved = await deps.repository.saveSessionWeather({
      ...snapshot,
      revision: stale ? (existing?.revision ?? null) : null,
    });
    return { status: 'saved', snapshot: saved };
  } catch {
    writeFailure(storage, plan.requestKey, nowMs);
    return { status: 'failed', snapshot: null };
  }
}

/**
 * Explicit refresh: re-fetches and replaces the snapshot only when the
 * provider's series changed (sourceHash), the session sampling inputs changed
 * (local date/time, request window, method), or none exists yet. A failed
 * refresh never removes the existing snapshot.
 */
export async function refreshSessionWeather(
  session: Session,
  dataset: Dataset,
  deps: WeatherServiceDeps,
): Promise<EnrichOutcome> {
  const venue = findVenue(session.venueId);
  if (!venue) return { status: 'skipped-no-venue', snapshot: null };
  const existing = existingSnapshot(dataset, session.id);
  const nowMs = deps.now?.() ?? Date.now();
  const plan = planWeatherRequest({
    date: session.date,
    time: session.time,
    timeZone: venue.ianaTimeZone,
    lat: venue.coordinates.lat,
    lon: venue.coordinates.lon,
    nowMs,
  });
  try {
    const client = deps.client ?? new OpenMeteoClient();
    const series = await client.fetchSeries(plan.url);
    const snapshot = buildSnapshot({
      sessionId: session.id,
      date: session.date,
      time: session.time,
      timeZone: venue.ianaTimeZone,
      plan,
      series,
      retrievedAtMs: nowMs,
    });
    // The source hash covers the provider series only; the sampling inputs
    // (session local date/time, request window, method) must match too,
    // otherwise a corrected practice time would keep the old sampled hour.
    const unchanged =
      existing !== null &&
      existing.sourceHash === snapshot.sourceHash &&
      existing.requestKey === snapshot.requestKey &&
      existing.sessionLocal.date === snapshot.sessionLocal.date &&
      existing.sessionLocal.time === snapshot.sessionLocal.time &&
      existing.method === snapshot.method;
    if (unchanged) return { status: 'exists', snapshot: existing };
    const saved = await deps.repository.saveSessionWeather({
      ...snapshot,
      revision: existing?.revision ?? null,
    });
    return { status: 'saved', snapshot: saved };
  } catch {
    const storage = deps.storage === undefined ? safeStorage() : deps.storage;
    writeFailure(storage, plan.requestKey, nowMs);
    return { status: 'failed', snapshot: existing };
  }
}

export type BulkEnrichmentSummary = {
  saved: number;
  exists: number;
  skipped: number;
  failed: number;
};

/**
 * Bulk backfill for eligible sessions (readiness classified by
 * backfillReadiness). Sequential with a small delay to stay far below the
 * provider rate limits; equivalent windows dedup through the in-flight map
 * and the persisted snapshots.
 */
export async function enrichEligibleSessions(
  sessions: readonly Session[],
  dataset: Dataset,
  deps: WeatherServiceDeps,
  opts: {
    eligible?: (session: Session) => boolean;
    delayMs?: number;
    onProgress?: (done: number, total: number) => void;
  } = {},
): Promise<BulkEnrichmentSummary> {
  const summary: BulkEnrichmentSummary = {
    saved: 0,
    exists: 0,
    skipped: 0,
    failed: 0,
  };
  const eligible = sessions.filter((s) =>
    opts.eligible ? opts.eligible(s) : true,
  );
  let done = 0;
  const snapshots = new Map(
    dataset.sessionWeather.map((w) => [w.sessionId, w]),
  );
  for (const session of eligible) {
    const result = await ensureSessionWeather(session, dataset, deps);
    if (result.snapshot) snapshots.set(session.id, result.snapshot);
    // Freshly saved snapshots count as existing for later sessions in this run.
    dataset = {
      ...dataset,
      sessionWeather: [...snapshots.values()],
    };
    if (result.status === 'saved') summary.saved++;
    else if (result.status === 'exists') summary.exists++;
    else if (result.status === 'failed') summary.failed++;
    else summary.skipped++;
    done++;
    opts.onProgress?.(done, eligible.length);
    if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
  }
  return summary;
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function venueForSession(session: Session): Venue | null {
  return findVenue(session.venueId);
}
