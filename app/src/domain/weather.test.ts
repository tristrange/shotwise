import { describe, expect, it } from 'vitest';
import {
  buildSnapshot,
  dailySummary,
  localDayWindowUtcMs,
  parseHourlyResponse,
  planWeatherRequest,
  sampleAt,
  sourceHash,
  windFromVector,
  windMotionVector,
  zonedTimeToUtcMs,
  utcToZonedWallClock,
  type HourlySeries,
} from './weather';

const TZ = 'Europe/Copenhagen';

describe('time zone handling', () => {
  it('converts Copenhagen winter time (CET, UTC+1) correctly', () => {
    // 2026-12-05 14:00 Europe/Copenhagen = 13:00 UTC
    expect(zonedTimeToUtcMs('2026-12-05', '14:00', TZ)).toBe(
      Date.parse('2026-12-05T13:00:00Z'),
    );
  });

  it('converts Copenhagen summer time (CEST, UTC+2) correctly', () => {
    // 2026-07-05 14:00 Europe/Copenhagen = 12:00 UTC
    expect(zonedTimeToUtcMs('2026-07-05', '14:00', TZ)).toBe(
      Date.parse('2026-07-05T12:00:00Z'),
    );
  });

  it('handles the spring-forward transition (2026-03-29 02:00 does not exist)', () => {
    expect(zonedTimeToUtcMs('2026-03-29', '02:30', TZ)).toBeNull();
    // 01:59 CET = 00:59 UTC; 03:00 CEST = 01:00 UTC
    expect(zonedTimeToUtcMs('2026-03-29', '01:59', TZ)).toBe(
      Date.parse('2026-03-29T00:59:00Z'),
    );
    expect(zonedTimeToUtcMs('2026-03-29', '03:00', TZ)).toBe(
      Date.parse('2026-03-29T01:00:00Z'),
    );
  });

  it('handles the fall-back transition (2026-10-25 03:00 occurs twice)', () => {
    // Ambiguous 02:30 resolves to the first occurrence (CEST, 00:30 UTC).
    expect(zonedTimeToUtcMs('2026-10-25', '02:30', TZ)).toBe(
      Date.parse('2026-10-25T00:30:00Z'),
    );
    expect(zonedTimeToUtcMs('2026-10-25', '03:00', TZ)).toBe(
      Date.parse('2026-10-25T02:00:00Z'),
    );
  });

  it('never interprets local time as UTC', () => {
    const winter = zonedTimeToUtcMs('2026-01-15', '10:00', TZ);
    expect(winter).toBe(Date.parse('2026-01-15T09:00:00Z'));
    expect(winter).not.toBe(Date.parse('2026-01-15T10:00:00Z'));
  });

  it('computes local day windows in UTC across DST days', () => {
    // Winter day: 2026-12-05 local = 2026-12-04T23:00Z .. 2026-12-05T23:00Z
    const winter = localDayWindowUtcMs('2026-12-05', TZ);
    expect(new Date(winter.startMs).toISOString()).toBe(
      '2026-12-04T23:00:00.000Z',
    );
    expect(new Date(winter.endMs).toISOString()).toBe(
      '2026-12-05T23:00:00.000Z',
    );
    // Summer day: 2026-07-05 local = 2026-07-04T22:00Z .. 2026-07-05T22:00Z
    const summer = localDayWindowUtcMs('2026-07-05', TZ);
    expect(new Date(summer.startMs).toISOString()).toBe(
      '2026-07-04T22:00:00.000Z',
    );
    expect(new Date(summer.endMs).toISOString()).toBe(
      '2026-07-05T22:00:00.000Z',
    );
    // Spring-forward day is 23 h long
    const spring = localDayWindowUtcMs('2026-03-29', TZ);
    expect(spring.endMs - spring.startMs).toBe(23 * 3600e3);
    // Fall-back day is 25 h long
    const fall = localDayWindowUtcMs('2026-10-25', TZ);
    expect(fall.endMs - fall.startMs).toBe(25 * 3600e3);
  });

  it('round-trips UTC instants to wall clock', () => {
    const ms = Date.parse('2026-06-15T12:00:00Z');
    expect(utcToZonedWallClock(ms, TZ)).toEqual({
      date: '2026-06-15',
      time: '14:00',
    });
  });
});

function series(
  startIso: string,
  hours: number,
  fill: (h: number) => Record<string, number | null>,
): HourlySeries {
  const start = Date.parse(startIso);
  const timesUtcMs = Array.from(
    { length: hours },
    (_, i) => start + i * 3600e3,
  );
  const keys = [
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
  const values = Object.fromEntries(
    keys.map((k) => [k, timesUtcMs.map((_, i) => fill(i)[k] ?? null)]),
  ) as HourlySeries['values'];
  return {
    timesUtcMs,
    values,
    grid: { lat: 55.64, lon: 12.57, elevationM: 1 },
  };
}

describe('wind vector helpers', () => {
  it('converts wind-from to motion vector and back', () => {
    // Wind FROM north (0°) blows toward south: u=0, v=-w
    const v = windMotionVector(10, 0);
    expect(v.u).toBeCloseTo(0, 9);
    expect(v.v).toBeCloseTo(-10, 9);
    expect(windFromVector(v.u, v.v)).toEqual({
      speedMs: expect.closeTo(10, 9),
      fromDeg: expect.closeTo(0, 6),
    });
    // Wind FROM 90° (east) blows toward west: u=-w
    const e = windMotionVector(5, 90);
    expect(e.u).toBeCloseTo(-5, 9);
    expect(e.v).toBeCloseTo(0, 9);
  });
});

describe('hourly sampling', () => {
  const s = series('2026-12-05T00:00:00Z', 24, (h) => ({
    temperature_2m: 10 + h * 0.5,
    relative_humidity_2m: 80,
    surface_pressure: 1000 + h,
    pressure_msl: 1001 + h,
    precipitation: h === 5 ? 1.2 : 0,
    wind_speed_10m: 4,
    wind_direction_10m: 350 + (h % 24) * 1, // drifts across north
    wind_gusts_10m: 6,
    wind_speed_100m: 5,
    wind_direction_100m: 350,
  }));

  it('returns exact hourly values at an exact hour', () => {
    const sample = sampleAt(s, Date.parse('2026-12-05T05:00:00Z'));
    expect(sample.temperature_2m).toBeCloseTo(12.5, 9);
    expect(sample.wind_direction_10m).toBeCloseTo(355, 9);
  });

  it('interpolates scalars linearly between hours', () => {
    const sample = sampleAt(s, Date.parse('2026-12-05T05:30:00Z'));
    expect(sample.temperature_2m).toBeCloseTo(12.75, 9);
    expect(sample.surface_pressure).toBeCloseTo(1005.5, 9);
  });

  it('interpolates wind across north via components (359°→1° averages to 0°)', () => {
    const across = series('2026-12-05T00:00:00Z', 3, (h) => ({
      wind_speed_10m: 10,
      wind_direction_10m: h === 0 ? 350 : h === 1 ? 10 : 30,
    }));
    const mid = sampleAt(across, Date.parse('2026-12-05T00:30:00Z'));
    // 350° and 10° are 20° apart across north; midpoint should be 0°/360°, not 180°.
    expect(mid.wind_direction_10m).toBeCloseTo(0, 0);
    // Vector midpoint of two 10 m/s winds 20° apart has magnitude 10·cos(10°).
    expect(mid.wind_speed_10m).toBeCloseTo(
      10 * Math.cos((10 * Math.PI) / 180),
      6,
    );
    const mid2 = sampleAt(across, Date.parse('2026-12-05T01:30:00Z'));
    expect(mid2.wind_direction_10m).toBeCloseTo(20, 0);
  });

  it('returns null for variables missing at bracketing hours', () => {
    const sparse = series('2026-12-05T00:00:00Z', 3, (h) => ({
      temperature_2m: h === 1 ? null : 5,
      wind_speed_10m: null,
    }));
    const sample = sampleAt(sparse, Date.parse('2026-12-05T01:30:00Z'));
    expect(sample.temperature_2m).toBeNull();
    expect(sample.wind_speed_10m).toBeNull();
  });
});

describe('daily summary', () => {
  it('aggregates a local day window with vector-mean wind', () => {
    const s = series('2026-12-05T00:00:00Z', 48, (h) => ({
      temperature_2m: h < 24 ? 2 : 12,
      precipitation: 0.1,
      wind_speed_10m: 6,
      wind_direction_10m: h % 2 === 0 ? 350 : 10, // mean should be ~0°
      surface_pressure: 1010,
    }));
    const d = dailySummary(
      s,
      Date.parse('2026-12-05T00:00:00Z'),
      Date.parse('2026-12-06T00:00:00Z'),
    );
    // The window covers the first 24 h only (all temps 2 °C there).
    expect(d.minTempC).toBeCloseTo(2, 9);
    expect(d.maxTempC).toBeCloseTo(2, 9);
    expect(d.meanTempC).toBeCloseTo(2, 9);
    expect(d.totalPrecipitationMm).toBeCloseTo(2.4, 9);
    expect(d.meanWindSpeedMs).toBeCloseTo(6, 9);
    expect(d.dominantWindFromDeg).toBeCloseTo(0, 0);
  });
});

describe('provider response parsing', () => {
  it('parses an Open-Meteo hourly response with UTC times', () => {
    const parsed = parseHourlyResponse({
      latitude: 55.641476,
      longitude: 12.596349,
      elevation: 1.0,
      timezone: 'UTC',
      hourly_units: { time: 'iso8601', temperature_2m: '°C' },
      hourly: {
        time: ['2026-12-01T00:00', '2026-12-01T01:00'],
        temperature_2m: [3.1, 2.9],
        relative_humidity_2m: [97, 98],
        surface_pressure: [1039.4, 1039.2],
        pressure_msl: [1039.5, 1039.3],
        precipitation: [0, null],
        wind_speed_10m: [1.74, 2.0],
        wind_direction_10m: [288, 290],
        wind_gusts_10m: [4.3, 5.0],
        wind_speed_100m: [2.29, 2.5],
        wind_direction_100m: [290, 291],
      },
    });
    expect(parsed.timesUtcMs[0]).toBe(Date.parse('2026-12-01T00:00:00Z'));
    expect(parsed.values.precipitation[1]).toBeNull();
    expect(parsed.grid).toEqual({
      lat: 55.641476,
      lon: 12.596349,
      elevationM: 1,
    });
  });

  it('rejects malformed responses', () => {
    expect(() => parseHourlyResponse({ hourly: { time: ['nope'] } })).toThrow();
    expect(() =>
      parseHourlyResponse({
        latitude: 1,
        longitude: 2,
        hourly: {
          time: ['2026-12-01T00:00'],
          temperature_2m: [1, 2],
        },
      }),
    ).toThrow();
  });
});

describe('request planning', () => {
  const now = Date.parse('2026-12-11T12:00:00Z');
  it('uses the archive for days older than the latency', () => {
    const plan = planWeatherRequest({
      date: '2026-12-01',
      time: '15:00',
      timeZone: TZ,
      lat: 55.640253,
      lon: 12.572547,
      nowMs: now,
    });
    expect(plan.kind).toBe('archive-reanalysis');
    expect(plan.url).toContain('archive-api.open-meteo.com');
    expect(plan.url).toContain('timezone=UTC');
    expect(plan.url).toContain('wind_speed_unit=ms');
    expect(plan.sessionInstantMs).toBe(Date.parse('2026-12-01T14:00:00Z')); // 15:00 CET
    expect(plan.requestKey).toContain('archive-reanalysis');
  });

  it('uses past_days forecast for recent days and marks it preliminary', () => {
    const plan = planWeatherRequest({
      date: '2026-12-10',
      time: '18:30',
      timeZone: TZ,
      lat: 55.640253,
      lon: 12.572547,
      nowMs: now,
    });
    expect(plan.kind).toBe('forecast-past-days');
    expect(plan.url).toContain('api.open-meteo.com/v1/forecast');
    expect(plan.url).toContain('past_days=');
    expect(plan.sessionInstantMs).toBe(Date.parse('2026-12-10T17:30:00Z')); // 18:30 CET
  });

  it('handles date-only sessions with a day window and no session instant', () => {
    const plan = planWeatherRequest({
      date: '2026-12-10',
      time: null,
      timeZone: TZ,
      lat: 55.640253,
      lon: 12.572547,
      nowMs: now,
    });
    expect(plan.sessionInstantMs).toBeNull();
    expect(plan.localDayUtcMs[0]).toBe(Date.parse('2026-12-09T23:00:00Z'));
    expect(plan.localDayUtcMs[1]).toBe(Date.parse('2026-12-10T23:00:00Z'));
  });

  it('produces stable, deduplicable request keys', () => {
    const a = planWeatherRequest({
      date: '2026-12-01',
      time: '15:00',
      timeZone: TZ,
      lat: 55.640253,
      lon: 12.572547,
      nowMs: now,
    });
    const b = planWeatherRequest({
      date: '2026-12-01',
      time: '15:00',
      timeZone: TZ,
      lat: 55.640253,
      lon: 12.572547,
      nowMs: now + 60000,
    });
    expect(a.requestKey).toBe(b.requestKey);
    const c = planWeatherRequest({
      date: '2026-12-02',
      time: '15:00',
      timeZone: TZ,
      lat: 55.640253,
      lon: 12.572547,
      nowMs: now,
    });
    expect(c.requestKey).not.toBe(a.requestKey);
  });
});

describe('buildSnapshot', () => {
  // Old enough that 2026-12-05 is past the archive latency.
  const now = Date.parse('2026-12-13T12:00:00Z');
  const plan = planWeatherRequest({
    date: '2026-12-05',
    time: '15:00',
    timeZone: TZ,
    lat: 55.640253,
    lon: 12.572547,
    nowMs: now,
  });
  const s = series('2026-12-04T22:00:00Z', 50, (h) => ({
    temperature_2m: 3 + (h % 24) * 0.2,
    relative_humidity_2m: 90,
    surface_pressure: 1039,
    pressure_msl: 1040,
    precipitation: 0,
    wind_speed_10m: 2,
    wind_direction_10m: 288,
    wind_gusts_10m: 4,
    wind_speed_100m: 3,
    wind_direction_100m: 290,
  }));

  it('builds an instant-interpolated snapshot for a timed session', () => {
    const snap = buildSnapshot({
      sessionId: 'aaaaaaaa-0000-4000-8000-000000000001',
      date: '2026-12-05',
      time: '15:00',
      timeZone: TZ,
      plan,
      series: s,
      retrievedAtMs: now,
    });
    expect(snap.schemaVersion).toBe(1);
    expect(snap.method).toBe('instant-interpolated');
    expect(snap.observationTimeUtc).toBe('2026-12-05T14:00:00.000Z');
    expect(snap.temperatureC).not.toBeNull();
    expect(snap.surfacePressureHpa).toBeCloseTo(1039, 6);
    expect(snap.mslPressureHpa).toBeCloseTo(1040, 6);
    expect(snap.windFromDeg).toBeCloseTo(288, 6);
    expect(snap.windReferenceHeightM).toBe(10);
    expect(snap.preliminary).toBe(false);
    expect(snap.completeness).toBe(1);
    expect(snap.qualityFlags).toEqual([]);
    expect(snap.sessionLocal).toEqual({
      date: '2026-12-05',
      time: '15:00',
      timeZone: TZ,
    });
    expect(snap.sourceHash).toBe(sourceHash(s));
  });

  it('builds a labelled date-daily snapshot when time is missing', () => {
    const planNoTime = planWeatherRequest({
      date: '2026-12-05',
      time: null,
      timeZone: TZ,
      lat: 55.640253,
      lon: 12.572547,
      nowMs: now,
    });
    const snap = buildSnapshot({
      sessionId: 'aaaaaaaa-0000-4000-8000-000000000001',
      date: '2026-12-05',
      time: null,
      timeZone: TZ,
      plan: planNoTime,
      series: s,
      retrievedAtMs: now,
    });
    expect(snap.method).toBe('date-daily');
    expect(snap.observationTimeUtc).toBeNull();
    expect(snap.qualityFlags).toContain('date-level-only');
    expect(snap.daily).not.toBeNull();
    expect(snap.daily?.meanTempC).not.toBeNull();
  });

  it('marks recent forecast-archive snapshots preliminary and flags missing values', () => {
    const planRecent = planWeatherRequest({
      date: '2026-12-10',
      time: '10:00',
      timeZone: TZ,
      lat: 55.640253,
      lon: 12.572547,
      nowMs: now,
    });
    const sparse = series('2026-12-09T00:00:00Z', 72, () => ({
      temperature_2m: 5,
      wind_speed_10m: 3,
      wind_direction_10m: 200,
    }));
    const snap = buildSnapshot({
      sessionId: 'aaaaaaaa-0000-4000-8000-000000000001',
      date: '2026-12-10',
      time: '10:00',
      timeZone: TZ,
      plan: planRecent,
      series: sparse,
      retrievedAtMs: now,
    });
    expect(snap.preliminary).toBe(true);
    expect(snap.sourceKind).toBe('forecast-past-days');
    expect(snap.qualityFlags).toContain('preliminary-recent');
    expect(snap.qualityFlags).toContain('humidity-missing');
    expect(snap.qualityFlags).toContain('surface-pressure-missing');
    expect(snap.relativeHumidityPct).toBeNull();
    expect(snap.completeness).toBeLessThan(1);
    expect(snap.wind100m).toBeNull();
  });
});
