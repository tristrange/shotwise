import { z } from 'zod';
import { findVenue } from './venues';

/**
 * Weather domain layer (roadmap §15 W1, ADR-0010). Pure functions and schemas:
 * time-zone handling, Open-Meteo request planning/parsing, hourly sampling with
 * u/v wind interpolation, and the versioned session weather snapshot. No I/O,
 * no model.ts import (model.ts imports the snapshot schema from here).
 *
 * Conventions:
 * - All stored/computed units are SI: °C, %, hPa, m/s, mm, metres.
 * - Wind direction is meteorological wind-FROM, degrees true north.
 * - Provider requests always use timezone=UTC; local interpretation happens
 *   here via the venue's IANA time zone.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const ISO_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

export const weatherSourceKindSchema = z.enum([
  'archive-reanalysis',
  'forecast-past-days',
]);
export type WeatherSourceKind = z.infer<typeof weatherSourceKindSchema>;

export const weatherSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  sessionId: z.uuid(),
  /** Dedup key: provider|kind|grid|window|variables. */
  requestKey: z.string().min(1).max(300),
  provider: z.literal('open-meteo'),
  sourceKind: weatherSourceKindSchema,
  /** Human-readable dataset label, e.g. 'ERA5/ERA5-Land/IFS best match' or 'ECMWF IFS 9 km forecast archive'. */
  sourceDataset: z.string().max(120),
  providerGrid: z.object({
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    elevationM: z.number().nullable(),
  }),
  retrievedAtUtc: z.string().regex(ISO_RE),
  /** True while sourced from the forecast archive (recent, not yet reanalysis-final). */
  preliminary: z.boolean(),
  temporalResolutionMin: z.literal(60),
  /** UTC window covered by the retrieved series. */
  windowUtc: z.tuple([z.string().regex(ISO_RE), z.string().regex(ISO_RE)]),
  method: z.enum(['instant-interpolated', 'date-daily']),
  /** The practice instant in UTC when the session time is known, else null. */
  observationTimeUtc: z.string().regex(ISO_RE).nullable(),
  sessionLocal: z.object({
    date: z.string().regex(DATE_RE),
    time: z.string().regex(TIME_RE).nullable(),
    timeZone: z.string().max(60),
  }),
  /**
   * Registry venue the snapshot was sampled for. Written by current clients
   * and verified server-side against the session row on every RPC write, so a
   * stale in-flight result for an edited session is rejected. Optional so
   * snapshots written before this field existed (backup v4, older clients) stay
   * valid; those are matched on date/time and the requestKey venue segment.
   */
  venueId: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,59}$/)
    .nullable()
    .optional(),
  temperatureC: z.number().nullable(),
  relativeHumidityPct: z.number().nullable(),
  surfacePressureHpa: z.number().nullable(),
  mslPressureHpa: z.number().nullable(),
  windSpeedMs: z.number().nullable(),
  windFromDeg: z.number().nullable(),
  windGustMs: z.number().nullable(),
  precipitationMm: z.number().nullable(),
  windReferenceHeightM: z.literal(10),
  wind100m: z
    .object({ speedMs: z.number().nullable(), fromDeg: z.number().nullable() })
    .nullable(),
  daily: z
    .object({
      minTempC: z.number().nullable(),
      maxTempC: z.number().nullable(),
      meanTempC: z.number().nullable(),
      totalPrecipitationMm: z.number().nullable(),
      meanWindSpeedMs: z.number().nullable(),
      dominantWindFromDeg: z.number().nullable(),
      meanSurfacePressureHpa: z.number().nullable(),
    })
    .nullable(),
  qualityFlags: z.array(z.string().max(120)).max(20),
  /** Fraction of the core variables available for the sampled point/window. */
  completeness: z.number().min(0).max(1),
  /** Hash of the raw provider series, for change detection on refresh. */
  sourceHash: z.string().max(100),
  revision: z.number().int().nonnegative(),
});
export type WeatherSnapshot = z.infer<typeof weatherSnapshotSchema>;

// ---------------------------------------------------------------- time zones

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let dtf = dtfCache.get(timeZone);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    dtfCache.set(timeZone, dtf);
  }
  return dtf;
}

/** Offset of `timeZone` east of UTC, in minutes, at the given instant. */
export function utcOffsetMinutes(atMs: number, timeZone: string): number {
  const parts = Object.fromEntries(
    formatter(timeZone)
      .formatToParts(new Date(atMs))
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, p.value]),
  );
  const hour = Number(parts.hour) % 24; // some engines report hour '24'
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    hour,
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUtc - atMs) / 60000);
}

export function utcToZonedWallClock(
  atMs: number,
  timeZone: string,
): { date: string; time: string } {
  const parts = Object.fromEntries(
    formatter(timeZone)
      .formatToParts(new Date(atMs))
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, p.value]),
  );
  const hour = Number(parts.hour) % 24;
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${pad(hour)}:${parts.minute}`,
  };
}

/**
 * Convert a local wall-clock date/time in `timeZone` to a UTC instant.
 * Returns null for nonexistent local times (spring-forward gap); ambiguous
 * fall-back times resolve to the first occurrence. Never interprets local time
 * as UTC.
 */
export function zonedTimeToUtcMs(
  date: string,
  time: string,
  timeZone: string,
): number | null {
  if (!DATE_RE.test(date) || !TIME_RE.test(time)) return null;
  const [y, mo, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  if (!y || !mo || !d || hh === undefined || mm === undefined) return null;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59) return null;
  const guess = Date.UTC(y, mo - 1, d, hh, mm);
  // Use the larger offset seen around the guess so an ambiguous fall-back
  // wall time resolves to its FIRST occurrence; a nonexistent spring-forward
  // time fails the round-trip check below and returns null.
  const offset = Math.max(
    utcOffsetMinutes(guess, timeZone),
    utcOffsetMinutes(guess - 7200e3, timeZone),
  );
  let ts = guess - offset * 60000;
  ts = guess - utcOffsetMinutes(ts, timeZone) * 60000;
  const back = utcToZonedWallClock(ts, timeZone);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (back.date !== date || back.time !== `${pad(hh)}:${pad(mm)}`) return null;
  return ts;
}

/** UTC instants of [local 00:00, next local 00:00) for `date` in `timeZone`. */
export function localDayWindowUtcMs(
  date: string,
  timeZone: string,
): { startMs: number; endMs: number } {
  const [y, mo, d] = date.split('-').map(Number);
  const dayGuess = Date.UTC(y ?? 2000, (mo ?? 1) - 1, d ?? 1, 12, 0); // noon local-ish
  const offset = utcOffsetMinutes(dayGuess, timeZone);
  const startLocalGuess = Date.UTC(y ?? 2000, (mo ?? 1) - 1, d ?? 1, 0, 0);
  let startMs =
    startLocalGuess - utcOffsetMinutes(startLocalGuess, timeZone) * 60000;
  // Re-anchor across a DST transition inside the day: use the offset at each boundary.
  startMs = startLocalGuess - utcOffsetMinutes(startMs, timeZone) * 60000;
  const endLocalGuess = startLocalGuess + 86400000;
  let endMs = endLocalGuess - utcOffsetMinutes(endLocalGuess, timeZone) * 60000;
  endMs = endLocalGuess - utcOffsetMinutes(endMs, timeZone) * 60000;
  void offset;
  return { startMs, endMs };
}

// ---------------------------------------------------------------- provider

export const HOURLY_VARIABLES = [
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
export type HourlyVariable = (typeof HOURLY_VARIABLES)[number];

export type HourlySeries = {
  timesUtcMs: number[];
  values: Record<HourlyVariable, (number | null)[]>;
  grid: { lat: number; lon: number; elevationM: number | null };
};

export class WeatherProviderError extends Error {
  status: number | null;
  constructor(message: string, status: number | null) {
    super(message);
    this.name = 'WeatherProviderError';
    this.status = status;
  }
}

function parseUtcHour(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  // Open-Meteo with timezone=UTC returns 'YYYY-MM-DDTHH:MM' (no zone).
  const normalized = value.length === 16 ? `${value}Z` : value;
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? null : ms;
}

/** Parse an Open-Meteo hourly response (archive or forecast) into a series. */
export function parseHourlyResponse(json: unknown): HourlySeries {
  const root = z
    .object({
      latitude: z.number(),
      longitude: z.number(),
      elevation: z.number().nullable().optional(),
      hourly: z.object({ time: z.array(z.string()) }).passthrough(),
    })
    .parse(json);
  const hourlyRecord = root.hourly as Record<string, unknown>;
  const times = root.hourly.time.map(parseUtcHour);
  if (times.some((t) => t === null))
    throw new WeatherProviderError('Provider returned unparseable times', null);
  const values = Object.fromEntries(
    HOURLY_VARIABLES.map((v) => [
      v,
      z.array(z.number().nullable()).parse(hourlyRecord[v]),
    ]),
  ) as Record<HourlyVariable, (number | null)[]>;
  for (const v of HOURLY_VARIABLES) {
    if (values[v].length !== times.length)
      throw new WeatherProviderError(
        `Provider variable ${v} length mismatch`,
        null,
      );
  }
  return {
    timesUtcMs: times as number[],
    values,
    grid: {
      lat: root.latitude,
      lon: root.longitude,
      elevationM: root.elevation ?? null,
    },
  };
}

const ARCHIVE_BASE = 'https://archive-api.open-meteo.com/v1/archive';
const FORECAST_BASE = 'https://api.open-meteo.com/v1/forecast';

function utcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/**
 * Plan a provider request for a session. Archive (reanalysis, finalized) is
 * used once the local day is older than the conservative archive latency;
 * otherwise the forecast archive (`past_days`) covers recent sessions and is
 * marked preliminary.
 */
export const ARCHIVE_LATENCY_DAYS = 6;

export type WeatherRequestPlan = {
  kind: WeatherSourceKind;
  requestKey: string;
  /** UTC window the series must cover. */
  windowUtcMs: [number, number];
  /** The practice instant in UTC, when the session time is known and valid. */
  sessionInstantMs: number | null;
  localDayUtcMs: [number, number];
  archive?: { startDate: string; endDate: string };
  forecast?: { pastDays: number };
  /** UTC date window for the request (archive uses dates; forecast uses pastDays). */
  url: string;
  lat: number;
  lon: number;
};

export function planWeatherRequest(opts: {
  date: string;
  time: string | null;
  timeZone: string;
  lat: number;
  lon: number;
  nowMs: number;
}): WeatherRequestPlan {
  const { date, time, timeZone, lat, lon, nowMs } = opts;
  const localDay = localDayWindowUtcMs(date, timeZone);
  const windowUtcMs: [number, number] = [
    localDay.startMs - 3600e3,
    localDay.endMs + 3600e3,
  ];
  const sessionInstantMs =
    time !== null ? zonedTimeToUtcMs(date, time, timeZone) : null;
  const kind: WeatherSourceKind =
    nowMs >= localDay.endMs + ARCHIVE_LATENCY_DAYS * 86400e3
      ? 'archive-reanalysis'
      : 'forecast-past-days';
  const latR = lat.toFixed(5);
  const lonR = lon.toFixed(5);
  const vars = HOURLY_VARIABLES.join(',');
  let url: string;
  let archive: WeatherRequestPlan['archive'];
  let forecast: WeatherRequestPlan['forecast'];
  if (kind === 'archive-reanalysis') {
    const startDate = utcDate(windowUtcMs[0]);
    const endDate = utcDate(windowUtcMs[1]);
    archive = { startDate, endDate };
    url =
      `${ARCHIVE_BASE}?latitude=${latR}&longitude=${lonR}` +
      `&start_date=${startDate}&end_date=${endDate}` +
      `&hourly=${vars}&timezone=UTC&wind_speed_unit=ms`;
  } else {
    const pastDays = Math.min(
      92,
      Math.max(1, Math.ceil((nowMs - windowUtcMs[0]) / 86400e3) + 1),
    );
    forecast = { pastDays };
    url =
      `${FORECAST_BASE}?latitude=${latR}&longitude=${lonR}` +
      `&past_days=${pastDays}&forecast_days=1` +
      `&hourly=${vars}&timezone=UTC&wind_speed_unit=ms`;
  }
  const requestKey = `open-meteo|${kind}|${latR},${lonR}|${iso(windowUtcMs[0])}|${iso(windowUtcMs[1])}|${vars}`;
  return {
    kind,
    requestKey,
    windowUtcMs,
    sessionInstantMs,
    localDayUtcMs: [localDay.startMs, localDay.endMs],
    archive,
    forecast,
    url,
    lat,
    lon,
  };
}

// ---------------------------------------------------------------- sampling

/** Wind motion vector (direction the air moves TO) from speed + wind-from. */
export function windMotionVector(
  speedMs: number,
  fromDeg: number,
): { u: number; v: number } {
  const toRad = ((fromDeg + 180) % 360) * (Math.PI / 180);
  return { u: speedMs * Math.sin(toRad), v: speedMs * Math.cos(toRad) };
}

/** Speed + wind-from from a motion vector (u east, v north). */
export function windFromVector(
  u: number,
  v: number,
): {
  speedMs: number;
  fromDeg: number;
} {
  const speedMs = Math.hypot(u, v);
  const toDeg = (Math.atan2(u, v) * 180) / Math.PI;
  return { speedMs, fromDeg: (((toDeg - 180) % 360) + 360) % 360 };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Sample the hourly series at `atMs`. Scalars interpolate linearly; wind
 * speed/direction interpolate as motion-vector components, so interpolation
 * across north (359° ↔ 1°) is wraparound-safe. Returns null for variables
 * missing at both bracketing hours.
 */
export function sampleAt(
  series: HourlySeries,
  atMs: number,
): Record<HourlyVariable, number | null> {
  const { timesUtcMs, values } = series;
  const out = {} as Record<HourlyVariable, number | null>;
  if (timesUtcMs.length === 0) {
    for (const v of HOURLY_VARIABLES) out[v] = null;
    return out;
  }
  let i = 0;
  while (i < timesUtcMs.length - 1 && timesUtcMs[i + 1]! <= atMs) i++;
  // i is the last index with time <= atMs (or 0)
  const t0 = timesUtcMs[i]!;
  const t1 = timesUtcMs[Math.min(i + 1, timesUtcMs.length - 1)]!;
  const exact = t0 === atMs ? i : timesUtcMs[i + 1] === atMs ? i + 1 : -1;
  const pick = (v: HourlyVariable): number | null => {
    if (exact >= 0) return values[v][exact]!;
    const a = values[v][i]!;
    const b = values[v][i + 1]!;
    if (a === null || b === null) return null;
    if (t1 === t0) return a;
    return lerp(a, b, (atMs - t0) / (t1 - t0));
  };
  for (const v of HOURLY_VARIABLES) out[v] = pick(v);
  // Wind as vector interpolation when both bracketing directions exist.
  if (exact < 0) {
    const s0 = values.wind_speed_10m[i]!;
    const d0 = values.wind_direction_10m[i]!;
    const s1 = values.wind_speed_10m[i + 1]!;
    const d1 = values.wind_direction_10m[i + 1]!;
    if (s0 !== null && d0 !== null && s1 !== null && d1 !== null && t1 > t0) {
      const a = windMotionVector(s0, d0);
      const b = windMotionVector(s1, d1);
      const t = (atMs - t0) / (t1 - t0);
      const w = windFromVector(lerp(a.u, b.u, t), lerp(a.v, b.v, t));
      out.wind_speed_10m = w.speedMs;
      out.wind_direction_10m = w.fromDeg;
    }
    const s0b = values.wind_speed_100m[i]!;
    const d0b = values.wind_direction_100m[i]!;
    const s1b = values.wind_speed_100m[i + 1]!;
    const d1b = values.wind_direction_100m[i + 1]!;
    if (
      s0b !== null &&
      d0b !== null &&
      s1b !== null &&
      d1b !== null &&
      t1 > t0
    ) {
      const a = windMotionVector(s0b, d0b);
      const b = windMotionVector(s1b, d1b);
      const t = (atMs - t0) / (t1 - t0);
      const w = windFromVector(lerp(a.u, b.u, t), lerp(a.v, b.v, t));
      out.wind_speed_100m = w.speedMs;
      out.wind_direction_100m = w.fromDeg;
    }
  }
  return out;
}

export type DailySummary = {
  minTempC: number | null;
  maxTempC: number | null;
  meanTempC: number | null;
  totalPrecipitationMm: number | null;
  meanWindSpeedMs: number | null;
  dominantWindFromDeg: number | null;
  meanSurfacePressureHpa: number | null;
};

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** Aggregate the series over [startMs, endMs) — date-level context only. */
export function dailySummary(
  series: HourlySeries,
  startMs: number,
  endMs: number,
): DailySummary {
  const idx = series.timesUtcMs
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => t >= startMs && t < endMs)
    .map(({ i }) => i);
  const val = (v: HourlyVariable) =>
    idx.map((i) => series.values[v][i]!).filter((x): x is number => x !== null);
  const temps = val('temperature_2m');
  const windSpeeds = val('wind_speed_10m');
  const u: number[] = [];
  const w: number[] = [];
  for (const i of idx) {
    const s = series.values.wind_speed_10m[i]!;
    const d = series.values.wind_direction_10m[i]!;
    if (s !== null && d !== null) {
      const vec = windMotionVector(s, d);
      u.push(vec.u);
      w.push(vec.v);
    }
  }
  return {
    minTempC: temps.length ? Math.min(...temps) : null,
    maxTempC: temps.length ? Math.max(...temps) : null,
    meanTempC: temps.length ? mean(temps) : null,
    totalPrecipitationMm: (() => {
      const p = val('precipitation');
      return p.length ? p.reduce((a, b) => a + b, 0) : null;
    })(),
    meanWindSpeedMs: windSpeeds.length ? mean(windSpeeds) : null,
    dominantWindFromDeg: u.length
      ? windFromVector(mean(u), mean(w)).fromDeg
      : null,
    meanSurfacePressureHpa: (() => {
      const p = val('surface_pressure');
      return p.length ? mean(p) : null;
    })(),
  };
}

/** FNV-1a 64-bit-ish hash as hex — stable across runs, no crypto dependency. */
export function sourceHash(series: HourlySeries): string {
  const text = JSON.stringify([series.timesUtcMs, series.values]);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0xdeadbeef;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

const CORE_VARIABLES: HourlyVariable[] = [
  'temperature_2m',
  'relative_humidity_2m',
  'surface_pressure',
  'pressure_msl',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
  'precipitation',
];

/** Build a versioned snapshot for a session from a retrieved series. */
export function buildSnapshot(opts: {
  sessionId: string;
  date: string;
  time: string | null;
  timeZone: string;
  venueId?: string | null;
  plan: WeatherRequestPlan;
  series: HourlySeries;
  retrievedAtMs: number;
}): WeatherSnapshot {
  const { sessionId, date, time, timeZone, venueId, plan, series, retrievedAtMs } =
    opts;
  const flags: string[] = [];
  let sampled: Record<HourlyVariable, number | null>;
  let method: WeatherSnapshot['method'];
  let observationTimeUtc: string | null;
  let daily: DailySummary | null = null;
  const instantMs = plan.sessionInstantMs;
  if (instantMs !== null) {
    method = 'instant-interpolated';
    observationTimeUtc = iso(instantMs);
    sampled = sampleAt(series, instantMs);
    const hourMs = 3600e3;
    const first = series.timesUtcMs[0] ?? instantMs;
    const nearest = series.timesUtcMs.reduce(
      (best, t) =>
        Math.abs(t - instantMs) < Math.abs(best - instantMs) ? t : best,
      first,
    );
    if (Math.abs(nearest - instantMs) > hourMs / 2)
      flags.push('interpolated-between-hours');
  } else {
    method = 'date-daily';
    observationTimeUtc = null;
    flags.push('date-level-only');
    daily = dailySummary(series, plan.localDayUtcMs[0], plan.localDayUtcMs[1]);
    const daySample = sampleAt(
      series,
      (plan.localDayUtcMs[0] + plan.localDayUtcMs[1]) / 2,
    );
    sampled = { ...daySample };
    // Date-level context uses the daily aggregates where available.
    sampled.temperature_2m = daily.meanTempC;
    sampled.surface_pressure = daily.meanSurfacePressureHpa;
    sampled.precipitation = daily.totalPrecipitationMm;
    sampled.wind_speed_10m = daily.meanWindSpeedMs;
    sampled.wind_direction_10m = daily.dominantWindFromDeg;
  }
  if (plan.kind === 'forecast-past-days') flags.push('preliminary-recent');
  const missing: [string, HourlyVariable][] = [
    ['temperature-missing', 'temperature_2m'],
    ['humidity-missing', 'relative_humidity_2m'],
    ['surface-pressure-missing', 'surface_pressure'],
    ['msl-pressure-missing', 'pressure_msl'],
    ['wind-missing', 'wind_speed_10m'],
    ['wind-direction-missing', 'wind_direction_10m'],
    ['gusts-missing', 'wind_gusts_10m'],
    ['precipitation-missing', 'precipitation'],
  ];
  for (const [flag, v] of missing) if (sampled[v] === null) flags.push(flag);
  const available = CORE_VARIABLES.filter((v) => sampled[v] !== null).length;
  const completeness = available / CORE_VARIABLES.length;
  const wind100 =
    sampled.wind_speed_100m !== null || sampled.wind_direction_100m !== null
      ? {
          speedMs: sampled.wind_speed_100m,
          fromDeg: sampled.wind_direction_100m,
        }
      : null;
  return {
    schemaVersion: 1,
    sessionId,
    requestKey: plan.requestKey,
    provider: 'open-meteo',
    sourceKind: plan.kind,
    sourceDataset:
      plan.kind === 'archive-reanalysis'
        ? 'ERA5 / ERA5-Land / ECMWF IFS best-match reanalysis'
        : 'ECMWF IFS 9 km forecast archive (past days)',
    providerGrid: {
      lat: series.grid.lat,
      lon: series.grid.lon,
      elevationM: series.grid.elevationM,
    },
    retrievedAtUtc: iso(retrievedAtMs),
    preliminary: plan.kind === 'forecast-past-days',
    temporalResolutionMin: 60,
    windowUtc: [iso(plan.windowUtcMs[0]), iso(plan.windowUtcMs[1])],
    method,
    observationTimeUtc,
    sessionLocal: { date, time, timeZone },
    venueId: venueId ?? null,
    temperatureC: sampled.temperature_2m,
    relativeHumidityPct: sampled.relative_humidity_2m,
    surfacePressureHpa: sampled.surface_pressure,
    mslPressureHpa: sampled.pressure_msl,
    windSpeedMs: sampled.wind_speed_10m,
    windFromDeg: sampled.wind_direction_10m,
    windGustMs: sampled.wind_gusts_10m,
    precipitationMm: sampled.precipitation,
    windReferenceHeightM: 10,
    wind100m: wind100,
    daily:
      daily === null
        ? null
        : {
            minTempC: daily.minTempC,
            maxTempC: daily.maxTempC,
            meanTempC: daily.meanTempC,
            totalPrecipitationMm: daily.totalPrecipitationMm,
            meanWindSpeedMs: daily.meanWindSpeedMs,
            dominantWindFromDeg: daily.dominantWindFromDeg,
            meanSurfacePressureHpa: daily.meanSurfacePressureHpa,
          },
    qualityFlags: flags,
    completeness,
    sourceHash: sourceHash(series),
    revision: 0,
  };
}

// ------------------------------------------------- snapshot/session binding

/** The venue grid segment of a requestKey ('open-meteo|kind|lat,lon|…'). */
export function requestKeyVenueSegment(requestKey: string): string | null {
  const parts = requestKey.split('|');
  return parts.length >= 3 ? (parts[2] ?? null) : null;
}

/**
 * True when a snapshot was sampled for exactly these session inputs (date,
 * time, recognized venue). This is the invalidation predicate: any change to
 * the session date, time or recognized venue makes the snapshot stale — it must
 * not be presented as current conditions and the session must be re-enriched.
 *
 * A source-kind change alone (recent forecast archive → finalized reanalysis for
 * the same venue/day) does NOT make a snapshot stale: a preliminary snapshot
 * stays valid and current until the explicit Refresh reconciles it, so it is
 * never hidden as "stale" merely because the day aged past the archive latency.
 */
export function snapshotInputsMatchSession(
  session: { date: string; time: string | null; venueId?: string | null },
  snapshot: WeatherSnapshot,
  nowMs: number,
): boolean {
  if (snapshot.sessionLocal.date !== session.date) return false;
  if (snapshot.sessionLocal.time !== (session.time || null)) return false;
  const venue = findVenue(session.venueId);
  if (!venue) return false;
  if (snapshot.venueId !== undefined && snapshot.venueId !== null) {
    if (snapshot.venueId !== venue.id) return false;
  }
  const plan = planWeatherRequest({
    date: session.date,
    time: session.time,
    timeZone: venue.ianaTimeZone,
    lat: venue.coordinates.lat,
    lon: venue.coordinates.lon,
    nowMs,
  });
  // Venue identity via the grid segment also covers legacy snapshots written
  // before venueId was stored on the snapshot itself.
  return (
    requestKeyVenueSegment(snapshot.requestKey) ===
    requestKeyVenueSegment(plan.requestKey)
  );
}
