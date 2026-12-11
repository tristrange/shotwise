import type { Session } from './model';
import { findVenue } from './venues';
import {
  planWeatherRequest,
  snapshotInputsMatchSession,
  zonedTimeToUtcMs,
  type WeatherSnapshot,
} from './weather';

/**
 * Historical backfill readiness (roadmap §15 W1). Classifies each session for
 * weather enrichment WITHOUT guessing missing metadata:
 *  - 'ready'              recognized venue and a valid practice time → time-specific enrichment
 *  - 'missing-time'       recognized venue, no time → date-level (day) context only
 *  - 'approximate-time'   time present but not a valid local wall time (e.g. a DST gap)
 *  - 'missing-venue'      no venue text at all
 *  - 'unrecognized-venue' venue text present but not in the registry
 *  - 'enriched'           a current weather snapshot exists (its session inputs
 *                         still match; a stale snapshot is re-enriched, not counted)
 *  - 'unavailable'        eligible, but the provider request for this window failed recently
 * The classifier is read-only and deterministic; the caller decides what to fetch.
 */
export type BackfillStatus =
  | 'ready'
  | 'missing-time'
  | 'approximate-time'
  | 'missing-venue'
  | 'unrecognized-venue'
  | 'enriched'
  | 'unavailable';

export type BackfillEntry = {
  session: Session;
  status: BackfillStatus;
  /** 'instant' when a time-specific snapshot is possible, 'daily' when date-only. */
  mode: 'instant' | 'daily';
  venueId?: string;
  requestKey?: string;
};

export function backfillReadiness(
  sessions: readonly Session[],
  snapshots: readonly WeatherSnapshot[],
  opts: { failedRequestKeys?: ReadonlySet<string>; nowMs?: number } = {},
): { entries: BackfillEntry[]; counts: Record<BackfillStatus, number> } {
  const bySession = new Map(snapshots.map((w) => [w.sessionId, w]));
  const failed = opts.failedRequestKeys ?? new Set<string>();
  const nowMs = opts.nowMs ?? Date.now();
  const entries: BackfillEntry[] = sessions.map((session) => {
    const venue = findVenue(session.venueId);
    const existing = bySession.get(session.id);
    // Only an input-matching snapshot counts as enriched; a stale snapshot
    // (session date/time/venue edited after it was saved) falls through and is
    // re-enriched like any eligible session.
    if (existing && snapshotInputsMatchSession(session, existing, nowMs)) {
      return { session, status: 'enriched', mode: 'daily' };
    }
    if (!venue) {
      if (!session.venue.trim())
        return { session, status: 'missing-venue', mode: 'daily' };
      return { session, status: 'unrecognized-venue', mode: 'daily' };
    }
    const base = {
      date: session.date,
      timeZone: venue.ianaTimeZone,
      lat: venue.coordinates.lat,
      lon: venue.coordinates.lon,
      nowMs,
    };
    const instant =
      session.time === null
        ? null
        : zonedTimeToUtcMs(session.date, session.time, venue.ianaTimeZone);
    if (session.time !== null && instant === null) {
      return {
        session,
        status: 'approximate-time',
        mode: 'daily',
        venueId: venue.id,
      };
    }
    const plan = planWeatherRequest({ ...base, time: session.time });
    const status: BackfillStatus = failed.has(plan.requestKey)
      ? 'unavailable'
      : session.time === null
        ? 'missing-time'
        : 'ready';
    return {
      session,
      status,
      mode: instant !== null ? 'instant' : 'daily',
      venueId: venue.id,
      requestKey: plan.requestKey,
    };
  });
  const counts = Object.fromEntries(
    (
      [
        'ready',
        'missing-time',
        'approximate-time',
        'missing-venue',
        'unrecognized-venue',
        'enriched',
        'unavailable',
      ] as BackfillStatus[]
    ).map((k) => [k, 0]),
  ) as Record<BackfillStatus, number>;
  for (const e of entries) counts[e.status]++;
  return { entries, counts };
}
