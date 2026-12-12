import { describe, expect, it } from 'vitest';
import { backfillReadiness } from './backfill';
import type { Session } from './model';
import {
  buildSnapshot,
  planWeatherRequest,
  type WeatherSnapshot,
} from './weather';
import { findVenue } from './venues';

function session(partial: Partial<Session>): Session {
  return {
    id: partial.id ?? 'aaaaaaaa-0000-4000-8000-000000000001',
    date: '2026-12-01',
    time: null,
    venue: '',
    ...partial,
    notes: '',
    archived: false,
    filename: 'x.csv',
    revision: 0,
  } as Session;
}

const NOW = Date.parse('2026-12-13T12:00:00Z');

const HOURLY_VARS = [
  'temperature_2m',
  'relative_humidity_2m',
  'surface_pressure',
  'pressure_msl',
  'precipitation',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
  'wind_speed_100m',
  'wind_direction_100m',
] as const;

/** Build a real snapshot sampled for `dateOverride ?? s.date` (use an older
 *  date to simulate a snapshot saved before the session date was edited). */
function snapshotFor(
  s: Session,
  nowMs: number,
  dateOverride?: string,
): WeatherSnapshot {
  const venue = findVenue(s.venueId)!;
  const date = dateOverride ?? s.date;
  const plan = planWeatherRequest({
    date,
    time: s.time,
    timeZone: venue.ianaTimeZone,
    lat: venue.coordinates.lat,
    lon: venue.coordinates.lon,
    nowMs,
  });
  return buildSnapshot({
    sessionId: s.id,
    date,
    time: s.time,
    timeZone: venue.ianaTimeZone,
    venueId: venue.id,
    plan,
    series: {
      timesUtcMs: [plan.windowUtcMs[0]!],
      values: Object.fromEntries(HOURLY_VARS.map((v) => [v, [1]])) as never,
      grid: { lat: 55.641476, lon: 12.596349, elevationM: 1 },
    },
    retrievedAtMs: nowMs,
  });
}

describe('backfillReadiness', () => {
  it('classifies ready, missing-time, approximate, venue and enriched cases', () => {
    const sessions = [
      session({
        id: 'aaaaaaaa-0000-4000-8000-000000000001',
        venueId: 'cph-driving-range',
        venue: 'Copenhagen Driving Range',
        time: '15:00',
      }),
      session({
        id: 'aaaaaaaa-0000-4000-8000-000000000002',
        venueId: 'cph-driving-range',
        venue: 'Copenhagen Driving Range',
        time: null,
      }),
      session({
        id: 'aaaaaaaa-0000-4000-8000-000000000003',
        venueId: 'cph-driving-range',
        venue: 'Copenhagen Driving Range',
        date: '2026-03-29',
        time: '02:30',
      }),
      session({
        id: 'aaaaaaaa-0000-4000-8000-000000000004',
        venue: '',
        venueId: null,
      }),
      session({
        id: 'aaaaaaaa-0000-4000-8000-000000000005',
        venue: 'Some other range',
        venueId: null,
      }),
      session({
        id: 'aaaaaaaa-0000-4000-8000-000000000006',
        venueId: 'cph-driving-range',
        venue: 'Copenhagen Driving Range',
        time: '10:00',
      }),
    ];
    const enrichedSession = sessions.find(
      (s) => s.id === 'aaaaaaaa-0000-4000-8000-000000000006',
    )!;
    const snapshot = snapshotFor(enrichedSession, NOW);
    const { entries, counts } = backfillReadiness(sessions, [snapshot], {
      nowMs: NOW,
    });
    const byId = new Map(entries.map((e) => [e.session.id, e]));
    expect(byId.get('aaaaaaaa-0000-4000-8000-000000000001')?.status).toBe(
      'ready',
    );
    expect(byId.get('aaaaaaaa-0000-4000-8000-000000000001')?.mode).toBe(
      'instant',
    );
    expect(byId.get('aaaaaaaa-0000-4000-8000-000000000002')?.status).toBe(
      'missing-time',
    );
    expect(byId.get('aaaaaaaa-0000-4000-8000-000000000002')?.mode).toBe(
      'daily',
    );
    expect(byId.get('aaaaaaaa-0000-4000-8000-000000000003')?.status).toBe(
      'approximate-time',
    );
    expect(byId.get('aaaaaaaa-0000-4000-8000-000000000004')?.status).toBe(
      'missing-venue',
    );
    expect(byId.get('aaaaaaaa-0000-4000-8000-000000000005')?.status).toBe(
      'unrecognized-venue',
    );
    expect(byId.get('aaaaaaaa-0000-4000-8000-000000000006')?.status).toBe(
      'enriched',
    );
    expect(counts.ready).toBe(1);
    expect(counts['missing-time']).toBe(1);
    expect(counts['approximate-time']).toBe(1);
    expect(counts['missing-venue']).toBe(1);
    expect(counts['unrecognized-venue']).toBe(1);
    expect(counts.enriched).toBe(1);
  });

  it('marks eligible sessions unavailable when their request recently failed', () => {
    const s = session({
      venueId: 'cph-driving-range',
      venue: 'Copenhagen Driving Range',
      time: '15:00',
    });
    const first = backfillReadiness([s], [], { nowMs: NOW });
    const key = first.entries[0]!.requestKey!;
    const second = backfillReadiness([s], [], {
      nowMs: NOW,
      failedRequestKeys: new Set([key]),
    });
    expect(second.entries[0]!.status).toBe('unavailable');
    expect(second.counts.unavailable).toBe(1);
  });

  it('never guesses: legacy sessions without venueId stay unrecognized even when text matches', () => {
    const s = session({
      venue: 'Copenhagen Driving Range',
      venueId: undefined,
    });
    const { entries } = backfillReadiness([s], [], { nowMs: NOW });
    expect(entries[0]!.status).toBe('unrecognized-venue');
  });

  it('treats a snapshot as stale (re-eligible) when the session date changed after saving', () => {
    const s = session({
      venueId: 'cph-driving-range',
      venue: 'Copenhagen Driving Range',
      time: '15:00',
    });
    const stale = snapshotFor(s, NOW, '2026-11-30'); // saved for an older date
    const { entries, counts } = backfillReadiness([s], [stale], { nowMs: NOW });
    expect(entries[0]!.status).toBe('ready');
    expect(counts.enriched).toBe(0);
  });

  it('keeps counting a snapshot as enriched when only notes changed (inputs match)', () => {
    const s = session({
      venueId: 'cph-driving-range',
      venue: 'Copenhagen Driving Range',
      time: '15:00',
      notes: 'edited notes afterwards',
    });
    const { entries, counts } = backfillReadiness([s], [snapshotFor(s, NOW)], {
      nowMs: NOW,
    });
    expect(entries[0]!.status).toBe('enriched');
    expect(counts.enriched).toBe(1);
  });

  it('treats a snapshot as stale when the recognized venue was cleared', () => {
    const s = session({
      venueId: 'cph-driving-range',
      venue: 'Copenhagen Driving Range',
      time: '15:00',
    });
    const saved = snapshotFor(s, NOW);
    const cleared = session({ ...s, venueId: null, venue: '' });
    const { entries } = backfillReadiness([cleared], [saved], { nowMs: NOW });
    expect(entries[0]!.status).toBe('missing-venue');
  });
});
