import { WeatherConflict, type Repository } from './contracts';
import type { Dataset, Session } from '../domain/model';
import { findVenue, type Venue } from '../domain/venues';
import {
  WeatherProviderError,
  buildSnapshot,
  parseHourlyResponse,
  planWeatherRequest,
  snapshotInputsMatchSession,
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
 *  2. A bounded in-memory success cache (requestKey, TTL 30 min, max 32
 *     entries, LRU) — sequential backfill of the same venue/day shares one
 *     request; explicit refresh bypasses it on read.
 *  3. An in-flight map — concurrent triggers share one request.
 *  4. A short-lived failure cache (localStorage, 60 min) — failed windows are
 *     not retried on every render.
 *
 * Invalidation: a snapshot is only "current" while its session inputs
 * (date, time, recognized venue) still match (snapshotInputsMatchSession in
 * domain/weather.ts). Any metadata edit makes it stale: it is hidden from the
 * UI immediately and re-enriched in place by the automatic hook. Weather writes
 * are additionally bound to the session metadata server-side: the
 * save_session_weather RPC rejects a snapshot whose sessionLocal/venueId no
 * longer match the session row, so stale in-flight results are rejected.
 */

export type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  headers?: { get(name: string): string | null };
}>;

export class OpenMeteoClient {
  private readonly fetchImpl: FetchLike;
  private readonly opts: {
    maxRetries?: number;
    baseDelayMs?: number;
    timeoutMs?: number;
    /** Cap for honouring a Retry-After header, ms. */
    maxRetryAfterMs?: number;
  };
  constructor(
    fetchImpl?: FetchLike,
    opts: {
      maxRetries?: number;
      baseDelayMs?: number;
      timeoutMs?: number;
      maxRetryAfterMs?: number;
    } = {},
  ) {
    this.fetchImpl =
      fetchImpl ??
      ((url, init) =>
        fetch(url, init) as Promise<{
          ok: boolean;
          status: number;
          json(): Promise<unknown>;
          headers?: { get(name: string): string | null };
        }>);
    this.opts = opts;
  }

  private async get(url: string): Promise<unknown> {
    const maxRetries = this.opts.maxRetries ?? 2;
    const baseDelayMs = this.opts.baseDelayMs ?? 1500;
    const timeoutMs = this.opts.timeoutMs ?? 15000;
    const maxRetryAfterMs = this.opts.maxRetryAfterMs ?? 60000;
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
          const backoff = baseDelayMs * 2 ** (attempt - 1);
          // Honour Retry-After (seconds or HTTP-date) when present, capped so
          // a hostile value cannot stall enrichment for long.
          let retryAfterMs = 0;
          const header = response.headers?.get('retry-after');
          if (header !== null && header !== undefined) {
            const seconds = Number(header);
            if (Number.isFinite(seconds)) retryAfterMs = seconds * 1000;
            else {
              const asDate = Date.parse(header);
              if (!Number.isNaN(asDate))
                retryAfterMs = Math.max(0, asDate - Date.now());
            }
          }
          await new Promise((r) =>
            setTimeout(r, Math.min(maxRetryAfterMs, Math.max(backoff, retryAfterMs))),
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
  | 'failed'
  | 'conflict';

/**
 * Bounded in-memory cache of SUCCESSFUL provider responses, keyed by requestKey
 * (venue grid + UTC window + variables + source kind). Sequential backfill of
 * many sessions on the same venue/day shares one request through it, while
 * different session times still sample their own instant from the one hourly
 * series. Explicit refresh bypasses the read so it always re-validates with
 * the provider.
 */
const SUCCESS_CACHE_TTL_MS = 30 * 60 * 1000;
const SUCCESS_CACHE_MAX_ENTRIES = 32;
const seriesCache = new Map<string, { series: HourlySeries; atMs: number }>();

function readSeriesCache(requestKey: string, nowMs: number): HourlySeries | null {
  const hit = seriesCache.get(requestKey);
  if (!hit) return null;
  if (nowMs - hit.atMs > SUCCESS_CACHE_TTL_MS) {
    seriesCache.delete(requestKey);
    return null;
  }
  seriesCache.delete(requestKey);
  seriesCache.set(requestKey, hit); // LRU touch
  return hit.series;
}

function writeSeriesCache(
  requestKey: string,
  series: HourlySeries,
  nowMs: number,
): void {
  seriesCache.delete(requestKey);
  seriesCache.set(requestKey, { series, atMs: nowMs });
  while (seriesCache.size > SUCCESS_CACHE_MAX_ENTRIES) {
    const oldest = seriesCache.keys().next();
    if (oldest.done) break;
    seriesCache.delete(oldest.value);
  }
}

/** Test-only: clears the in-flight map and the success cache. */
export function resetWeatherServiceCachesForTests(): void {
  seriesCache.clear();
  pending.clear();
}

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

/** The snapshot for a session, but only while its inputs still match. */
export function currentSnapshotForSession(
  dataset: Dataset,
  session: Session,
  nowMs: number = Date.now(),
): WeatherSnapshot | null {
  const existing = existingSnapshot(dataset, session.id);
  if (!existing) return null;
  return snapshotInputsMatchSession(session, existing, nowMs) ? existing : null;
}

/**
 * Sessions the automatic hook should enrich: recognized venue, not archived,
 * and no input-matching snapshot yet (missing OR stale after a date/time/venue
 * edit). Stale snapshots are re-enriched in place; venue-cleared sessions drop
 * out entirely so no misleading chip remains.
 */
export function sessionsNeedingEnrichment(
  data: Dataset,
  nowMs: number = Date.now(),
): Session[] {
  return data.sessions.filter(
    (s) =>
      !s.archived &&
      findVenue(s.venueId) !== null &&
      currentSnapshotForSession(data, s, nowMs) === null,
  );
}

/**
 * Enrich one session if eligible. Never throws: provider failures return
 * 'failed' (cached briefly), save conflicts return 'conflict' (never cached as
 * a provider failure — the next dataset change re-runs enrichment).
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
  // A snapshot whose session inputs (date/time/venue) no longer match is
  // stale: re-enrich in place via its revision — never silently kept. A mere
  // source-kind change (preliminary → archive) is NOT stale; refresh reconciles.
  const stale =
    existing !== null && !snapshotInputsMatchSession(session, existing, nowMs);
  if (existing && !stale) return { status: 'exists', snapshot: existing };
  const storage = deps.storage === undefined ? safeStorage() : deps.storage;
  const failures = readFailures(storage);
  const failedAt = failures.get(plan.requestKey);
  if (failedAt !== undefined && nowMs - failedAt < FAILURE_TTL_MS)
    return { status: 'skipped-failed-recently', snapshot: null };

  const cached = readSeriesCache(plan.requestKey, nowMs);
  const client = deps.client ?? new OpenMeteoClient();
  let seriesPromise: Promise<HourlySeries | null>;
  if (cached) {
    seriesPromise = Promise.resolve(cached);
  } else {
    const inFlight = pending.get(plan.requestKey);
    seriesPromise =
      inFlight ??
      (async (): Promise<HourlySeries | null> => {
        try {
          const series = await client.fetchSeries(plan.url);
          writeSeriesCache(plan.requestKey, series, nowMs);
          return series;
        } catch {
          writeFailure(storage, plan.requestKey, nowMs);
          return null;
        } finally {
          pending.delete(plan.requestKey);
        }
      })();
    pending.set(plan.requestKey, seriesPromise);
  }
  const series = await seriesPromise;
  if (!series) return { status: 'failed', snapshot: null };
  // Race guard: if the session row in the current dataset moved on while the
  // request was in flight, do not write a snapshot sampled for old inputs.
  // The server-side RPC performs the same binding check authoritatively.
  const current = dataset.sessions.find((s) => s.id === session.id);
  if (
    current &&
    (current.date !== session.date ||
      current.time !== session.time ||
      current.venueId !== session.venueId)
  ) {
    return { status: 'conflict', snapshot: existing };
  }
  try {
    const snapshot = buildSnapshot({
      sessionId: session.id,
      date: session.date,
      time: session.time,
      timeZone: venue.ianaTimeZone,
      venueId: venue.id,
      plan,
      series,
      retrievedAtMs: deps.now?.() ?? Date.now(),
    });
    const saved = await deps.repository.saveSessionWeather({
      ...snapshot,
      revision: stale ? (existing?.revision ?? null) : null,
    });
    return { status: 'saved', snapshot: saved };
  } catch (error) {
    // Stale in-flight result (session metadata or revision moved). The adapter
    // preserves this as a typed WeatherConflict; the message fallback covers
    // callers that see the raw RPC error. Not a provider failure: never write
    // the failure cache for this.
    if (
      error instanceof WeatherConflict ||
      (error instanceof Error && /weather conflict/i.test(error.message))
    ) {
      return { status: 'conflict', snapshot: existing };
    }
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
    // Explicit refresh always re-validates with the provider: it bypasses the
    // success cache on read (and refreshes it on success).
    const client = deps.client ?? new OpenMeteoClient();
    const series = await client.fetchSeries(plan.url);
    writeSeriesCache(plan.requestKey, series, nowMs);
    const snapshot = buildSnapshot({
      sessionId: session.id,
      date: session.date,
      time: session.time,
      timeZone: venue.ianaTimeZone,
      venueId: venue.id,
      plan,
      series,
      retrievedAtMs: nowMs,
    });
    // The source hash covers the provider series only; the sampling inputs
    // (session local date/time/venue, request window, method) must match too,
    // otherwise a corrected practice time would keep the old sampled hour.
    const unchanged =
      existing !== null &&
      existing.sourceHash === snapshot.sourceHash &&
      existing.requestKey === snapshot.requestKey &&
      snapshotInputsMatchSession(session, existing, nowMs) &&
      existing.method === snapshot.method;
    if (unchanged) return { status: 'exists', snapshot: existing };
    const saved = await deps.repository.saveSessionWeather({
      ...snapshot,
      revision: existing?.revision ?? null,
    });
    return { status: 'saved', snapshot: saved };
  } catch (error) {
    const storage = deps.storage === undefined ? safeStorage() : deps.storage;
    // A metadata/revision conflict is not a provider failure — don't cache it.
    if (
      !(
        error instanceof WeatherConflict ||
        (error instanceof Error && /weather conflict/i.test(error.message))
      )
    ) {
      writeFailure(storage, plan.requestKey, nowMs);
    }
    return { status: 'failed', snapshot: existing };
  }
}

export type BulkEnrichmentSummary = {
  saved: number;
  exists: number;
  skipped: number;
  failed: number;
  conflicts: number;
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
    conflicts: 0,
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
    else if (result.status === 'conflict') summary.conflicts++;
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
