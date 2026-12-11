import { describe, expect, it, vi } from 'vitest';
import {
  OpenMeteoClient,
  enrichEligibleSessions,
  ensureSessionWeather,
  refreshSessionWeather,
  type WeatherServiceDeps,
} from './weatherService';
import type { Repository } from './contracts';
import { emptyDataset, type Dataset, type Session } from '../domain/model';
import {
  planWeatherRequest,
  WeatherProviderError,
  type WeatherSnapshot,
} from '../domain/weather';
import { findVenue } from '../domain/venues';

function session(partial: Partial<Session>): Session {
  return {
    id: 'aaaaaaaa-0000-4000-8000-000000000001',
    date: '2026-12-01',
    time: '15:00',
    venue: 'Copenhagen Driving Range',
    venueId: 'cph-driving-range',
    notes: '',
    archived: false,
    filename: 'x.csv',
    revision: 0,
    ...partial,
  } as Session;
}

function hourlyJson(hours = 48): unknown {
  const start = Date.parse('2026-11-30T23:00:00Z');
  const time: string[] = [];
  const temp: number[] = [];
  const rh: number[] = [];
  const sp: number[] = [];
  const msl: number[] = [];
  const precip: number[] = [];
  const ws: number[] = [];
  const wd: number[] = [];
  const gust: number[] = [];
  const ws100: number[] = [];
  const wd100: number[] = [];
  for (let i = 0; i < hours; i++) {
    const d = new Date(start + i * 3600e3);
    time.push(d.toISOString().slice(0, 16));
    temp.push(4 + (i % 24) * 0.1);
    rh.push(90);
    sp.push(1039);
    msl.push(1040);
    precip.push(0);
    ws.push(2);
    wd.push(288);
    gust.push(4);
    ws100.push(3);
    wd100.push(290);
  }
  return {
    latitude: 55.641476,
    longitude: 12.596349,
    elevation: 1,
    hourly: {
      time,
      temperature_2m: temp,
      relative_humidity_2m: rh,
      surface_pressure: sp,
      pressure_msl: msl,
      precipitation: precip,
      wind_speed_10m: ws,
      wind_direction_10m: wd,
      wind_gusts_10m: gust,
      wind_speed_100m: ws100,
      wind_direction_100m: wd100,
    },
  };
}

function makeDeps(opts: {
  fetchImpl?: ReturnType<typeof vi.fn>;
  saved?: WeatherSnapshot[];
  now?: number;
}): {
  deps: WeatherServiceDeps;
  saves: unknown[];
  fetchMock: ReturnType<typeof vi.fn>;
} {
  const fetchMock =
    opts.fetchImpl ??
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => hourlyJson(),
    }));
  const client = new OpenMeteoClient(fetchMock as never);
  const saves: unknown[] = [];
  const dataset: Dataset = {
    ...emptyDataset,
    sessionWeather: opts.saved ?? [],
  };
  const repository = {
    saveSessionWeather: vi.fn(async (input: unknown) => {
      saves.push(input);
      return { ...(input as object), revision: 0 } as WeatherSnapshot;
    }),
    load: vi.fn(async () => dataset),
  } as unknown as Repository;
  return {
    deps: {
      repository,
      client,
      storage: null,
      now: () => opts.now ?? Date.parse('2026-12-11T12:00:00Z'),
    },
    saves,
    fetchMock,
  };
}

describe('OpenMeteoClient', () => {
  it('parses a successful response', async () => {
    const client = new OpenMeteoClient(
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => hourlyJson(3),
      })) as never,
    );
    const series = await client.fetchSeries('https://example.test/x');
    expect(series.timesUtcMs).toHaveLength(3);
    expect(series.values.wind_direction_10m[0]).toBe(288);
    expect(series.grid.elevationM).toBe(1);
  });

  it('retries once on 429 then succeeds', async () => {
    let calls = 0;
    const client = new OpenMeteoClient(
      vi.fn(async () => {
        calls++;
        return calls === 1
          ? { ok: false, status: 429, json: async () => ({}) }
          : { ok: true, status: 200, json: async () => hourlyJson(2) };
      }) as never,
      { baseDelayMs: 1 },
    );
    const series = await client.fetchSeries('https://example.test/x');
    expect(series.timesUtcMs).toHaveLength(2);
    expect(calls).toBe(2);
  });

  it('gives up after retries on persistent 429 with a WeatherProviderError', async () => {
    const client = new OpenMeteoClient(
      vi.fn(async () => ({
        ok: false,
        status: 429,
        json: async () => ({}),
      })) as never,
      { maxRetries: 1, baseDelayMs: 1 },
    );
    await expect(
      client.fetchSeries('https://example.test/x'),
    ).rejects.toBeInstanceOf(WeatherProviderError);
  });

  it('maps network errors to WeatherProviderError', async () => {
    const client = new OpenMeteoClient(
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }) as never,
      { maxRetries: 0, baseDelayMs: 1 },
    );
    await expect(
      client.fetchSeries('https://example.test/x'),
    ).rejects.toBeInstanceOf(WeatherProviderError);
  });
});

describe('ensureSessionWeather', () => {
  it('fetches, builds and saves a snapshot for an eligible session', async () => {
    const s = session({});
    const { deps, saves, fetchMock } = makeDeps({});
    const outcome = await ensureSessionWeather(s, emptyDataset, deps);
    expect(outcome.status).toBe('saved');
    expect(outcome.snapshot?.temperatureC).not.toBeNull();
    expect(outcome.snapshot?.method).toBe('instant-interpolated');
    expect(outcome.snapshot?.observationTimeUtc).toBe(
      '2026-12-01T14:00:00.000Z',
    );
    expect(outcome.snapshot?.preliminary).toBe(false); // 2026-12-01 is past archive latency
    expect(saves).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = fetchMock.mock.calls[0]![0] as string;
    expect(url).toContain('archive-api.open-meteo.com');
    // Privacy: the request carries only coordinates + dates, no shot data.
    expect(url).not.toContain('7i');
    expect(url).toContain('latitude=55.64025');
  });

  it('uses the forecast archive for recent sessions and marks preliminary', async () => {
    const s = session({ date: '2026-12-10', time: '18:00' });
    const { deps, fetchMock } = makeDeps({
      now: Date.parse('2026-12-11T12:00:00Z'),
    });
    const outcome = await ensureSessionWeather(s, emptyDataset, deps);
    expect(outcome.status).toBe('saved');
    expect(outcome.snapshot?.preliminary).toBe(true);
    expect(outcome.snapshot?.sourceKind).toBe('forecast-past-days');
    const url = fetchMock.mock.calls[0]![0] as string;
    expect(url).toContain('api.open-meteo.com/v1/forecast');
    expect(url).toContain('past_days=');
  });

  it('skips when a snapshot already exists (no provider request)', async () => {
    const s = session({});
    const venue = findVenue(s.venueId);
    const nowMs = Date.parse('2026-12-11T12:00:00Z');
    const plan = planWeatherRequest({
      date: s.date,
      time: s.time,
      timeZone: venue!.ianaTimeZone,
      lat: venue!.coordinates.lat,
      lon: venue!.coordinates.lon,
      nowMs,
    });
    const existing = {
      sessionId: s.id,
      revision: 0,
      sessionLocal: { date: s.date, time: s.time, timeZone: venue!.ianaTimeZone },
      requestKey: plan.requestKey,
    } as unknown as WeatherSnapshot;
    const { deps, fetchMock } = makeDeps({ saved: [existing] });
    const outcome = await ensureSessionWeather(
      s,
      { ...emptyDataset, sessionWeather: [existing] },
      deps,
    );
    expect(outcome.status).toBe('exists');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('re-enriches in place when the session date/time changed after the snapshot', async () => {
    const s = session({});
    const staleSnapshot = {
      sessionId: s.id,
      revision: 2,
      sessionLocal: { date: '2026-11-30', time: '15:00', timeZone: 'Europe/Copenhagen' },
      requestKey: 'open-meteo|archive-reanalysis|old',
    } as unknown as WeatherSnapshot;
    const dataset: Dataset = { ...emptyDataset, sessionWeather: [staleSnapshot] };
    const { deps, saves, fetchMock } = makeDeps({ saved: [staleSnapshot] });
    const outcome = await ensureSessionWeather(s, dataset, deps);
    expect(outcome.status).toBe('saved');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Updated with the previously read revision, not created fresh.
    expect((saves[0] as { revision: number | null }).revision).toBe(2);
  });

  it('skips sessions without a recognized venue', async () => {
    const s = session({ venueId: null, venue: 'Somewhere else' });
    const { deps, fetchMock } = makeDeps({});
    const outcome = await ensureSessionWeather(s, emptyDataset, deps);
    expect(outcome.status).toBe('skipped-no-venue');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns failed without throwing when the provider errors, and caches the failure', async () => {
    const storage = memoryStorage();
    const s = session({});
    const { deps, fetchMock } = makeDeps({
      fetchImpl: vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    });
    deps.storage = storage;
    deps.client = new OpenMeteoClient(fetchMock as never, {
      maxRetries: 0,
      baseDelayMs: 1,
    });
    const first = await ensureSessionWeather(s, emptyDataset, deps);
    expect(first.status).toBe('failed');
    // Second call within the TTL must not hit the provider again.
    const second = await ensureSessionWeather(s, emptyDataset, deps);
    expect(second.status).toBe('skipped-failed-recently');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('deduplicates concurrent requests for the same window', async () => {
    const s1 = session({ id: 'aaaaaaaa-0000-4000-8000-000000000001' });
    const s2 = session({
      id: 'aaaaaaaa-0000-4000-8000-000000000002',
      date: '2026-12-01',
      time: '16:00',
    });
    const { deps, fetchMock, saves } = makeDeps({});
    const [a, b] = await Promise.all([
      ensureSessionWeather(s1, emptyDataset, deps),
      ensureSessionWeather(s2, emptyDataset, deps),
    ]);
    expect(a.status).toBe('saved');
    expect(b.status).toBe('saved');
    // Same venue + same local day => same requestKey => one provider call,
    // but each session saves its OWN snapshot (different sampled instant).
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(saves).toHaveLength(2);
    expect(saves.map((x) => (x as { sessionId: string }).sessionId).sort()).toEqual(
      [s1.id, s2.id].sort(),
    );
    expect(a.snapshot?.sessionId).toBe(s1.id);
    expect(b.snapshot?.sessionId).toBe(s2.id);
  });
});

describe('refreshSessionWeather', () => {
  it('replaces the snapshot only when the source series changed', async () => {
    const s = session({});
    const existing = {
      sessionId: s.id,
      revision: 3,
      sourceHash: 'old-hash',
    } as WeatherSnapshot;
    const dataset: Dataset = { ...emptyDataset, sessionWeather: [existing] };
    const { deps, saves } = makeDeps({ saved: [existing] });
    const outcome = await refreshSessionWeather(s, dataset, deps);
    expect(outcome.status).toBe('saved');
    expect(saves).toHaveLength(1);
    expect((saves[0] as { revision: number | null }).revision).toBe(3); // update with read revision
  });

  it('reuses the snapshot when the series and sampling inputs are unchanged', async () => {
    const s = session({});
    const { deps, saves, fetchMock } = makeDeps({});
    const first = await refreshSessionWeather(s, emptyDataset, deps);
    expect(first.status).toBe('saved');
    const dataset: Dataset = { ...emptyDataset, sessionWeather: [first.snapshot!] };
    const second = await refreshSessionWeather(s, dataset, deps);
    expect(second.status).toBe('exists');
    expect(second.snapshot).toBe(first.snapshot);
    expect(saves).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2); // refresh always re-fetches
  });

  it('re-samples on refresh when the session time changed but the series did not', async () => {
    const s = session({ time: '16:00' });
    const { deps, saves } = makeDeps({});
    const first = await refreshSessionWeather(session({}), emptyDataset, deps);
    expect(first.status).toBe('saved');
    expect(first.snapshot?.sessionLocal.time).toBe('15:00');
    const dataset: Dataset = { ...emptyDataset, sessionWeather: [first.snapshot!] };
    const second = await refreshSessionWeather(s, dataset, deps);
    expect(second.status).toBe('saved');
    expect(second.snapshot?.sessionLocal.time).toBe('16:00');
    expect(saves).toHaveLength(2);
    // Updated with the previously read revision, not created fresh.
    expect((saves[1] as { revision: number | null }).revision).toBe(0);
  });

  it('keeps the existing snapshot when refresh fails', async () => {
    const s = session({});
    const existing = {
      sessionId: s.id,
      revision: 1,
      sourceHash: 'h',
    } as WeatherSnapshot;
    const dataset: Dataset = { ...emptyDataset, sessionWeather: [existing] };
    const { deps, saves } = makeDeps({
      saved: [existing],
      fetchImpl: vi.fn(async () => {
        throw new TypeError('down');
      }),
    });
    deps.storage = null;
    deps.client = new OpenMeteoClient(
      deps.client ? (undefined as never) : undefined,
      {},
    );
    deps.client = new OpenMeteoClient(
      vi.fn(async () => {
        throw new TypeError('down');
      }) as never,
      { maxRetries: 0, baseDelayMs: 1 },
    );
    const outcome = await refreshSessionWeather(s, dataset, deps);
    expect(outcome.status).toBe('failed');
    expect(outcome.snapshot).toBe(existing);
    expect(saves).toHaveLength(0);
  });
});

describe('enrichEligibleSessions', () => {
  it('processes eligible sessions and summarizes outcomes', async () => {
    const eligible = [
      session({
        id: 'aaaaaaaa-0000-4000-8000-000000000001',
        date: '2026-12-01',
        time: '15:00',
      }),
      session({
        id: 'aaaaaaaa-0000-4000-8000-000000000002',
        date: '2026-12-02',
        time: null,
      }),
      session({
        id: 'aaaaaaaa-0000-4000-8000-000000000003',
        venueId: null,
        venue: 'elsewhere',
      }),
    ];
    const { deps, fetchMock } = makeDeps({});
    const summary = await enrichEligibleSessions(eligible, emptyDataset, deps, {
      delayMs: 0,
    });
    expect(summary.saved).toBe(2);
    expect(summary.skipped).toBe(1);
    expect(summary.failed).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(2); // two distinct day windows
  });
});

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  } as Storage;
}
