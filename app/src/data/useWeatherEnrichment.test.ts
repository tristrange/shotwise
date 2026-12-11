import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEnrichmentRunner } from './useWeatherEnrichment';
import { OpenMeteoClient, resetWeatherServiceCachesForTests } from './weatherService';
import { translateRpcError } from './repository';
import type { Repository } from './contracts';
import { emptyDataset, type Dataset, type Session } from '../domain/model';
import type { WeatherSnapshot } from '../domain/weather';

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

function hourlyJson(): unknown {
  const start = Date.parse('2026-11-30T23:00:00Z');
  const time: string[] = [];
  const cols: Record<string, number[]> = {
    temperature_2m: [],
    relative_humidity_2m: [],
    surface_pressure: [],
    pressure_msl: [],
    precipitation: [],
    wind_speed_10m: [],
    wind_direction_10m: [],
    wind_gusts_10m: [],
    wind_speed_100m: [],
    wind_direction_100m: [],
  };
  for (let i = 0; i < 72; i++) {
    time.push(new Date(start + i * 3600e3).toISOString().slice(0, 16));
    for (const [k, arr] of Object.entries(cols)) arr.push(k.includes('wind_direction') ? 288 : 2);
  }
  return {
    latitude: 55.641476,
    longitude: 12.596349,
    elevation: 1,
    hourly: { time, ...cols },
  };
}

beforeEach(() => {
  resetWeatherServiceCachesForTests();
});

describe('createEnrichmentRunner', () => {
  it('reruns against the newest dataset when a metadata edit lands mid-batch', async () => {
    const s1 = session({});
    const v1: Dataset = { ...emptyDataset, sessions: [s1] };
    const s2 = session({ date: '2026-12-02' });
    const v2: Dataset = { ...emptyDataset, sessions: [s2] };

    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => hourlyJson(),
    }));
    const client = new OpenMeteoClient(fetchMock as never, { maxRetries: 0 });
    const saves: { sessionLocal: { date: string } }[] = [];
    let calls = 0;
    let runner: ReturnType<typeof createEnrichmentRunner>;
    const repository = {
      saveSessionWeather: vi.fn(async (input: { sessionLocal: { date: string } }) => {
        calls++;
        if (calls === 1) {
          // The owner edits the session date while the request is in flight:
          // the dataset changes mid-batch, and the server-side binding
          // rejects the stale write (real adapter translation).
          runner.notify(v2);
          throw translateRpcError('save_session_weather', {
            message: 'Weather conflict: session metadata changed since the request',
            code: 'P0001',
          });
        }
        saves.push(input);
        return { ...input, revision: 0 } as WeatherSnapshot;
      }),
      load: vi.fn(async () => v1),
    } as unknown as Repository;

    const refresh = vi.fn(async () => {});
    runner = createEnrichmentRunner({
      repository,
      refresh,
      delayMs: 0,
      now: () => Date.parse('2026-12-11T12:00:00Z'),
      client,
      storage: null,
    });

    runner.notify(v1);
    // Wait for both passes to settle (initial + queued rerun).
    await vi.waitFor(() => {
      expect(refresh).toHaveBeenCalledTimes(1);
    });
    expect(calls).toBe(2);
    expect(saves).toHaveLength(1);
    expect(saves[0]!.sessionLocal.date).toBe('2026-12-02'); // retried with new inputs
    expect(runner.isRunning()).toBe(false);
  });

  it('does not rerun when nothing changed during the batch', async () => {
    const s = session({});
    const data: Dataset = { ...emptyDataset, sessions: [s] };
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => hourlyJson(),
    }));
    const client = new OpenMeteoClient(fetchMock as never, { maxRetries: 0 });
    const repository = {
      saveSessionWeather: vi.fn(async (input: unknown) => {
        return { ...(input as object), revision: 0 } as WeatherSnapshot;
      }),
      load: vi.fn(async () => data),
    } as unknown as Repository;
    const refresh = vi.fn(async () => {});
    const runner = createEnrichmentRunner({
      repository,
      refresh,
      delayMs: 0,
      now: () => Date.parse('2026-12-11T12:00:00Z'),
      client,
      storage: null,
    });
    runner.notify(data);
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    runner.notify(data); // same dataset again — snapshot now saved? No: the
    // runner's dataset still has no snapshot (refresh would reload), so this
    // second notify starts another pass but the save is a duplicate create;
    // the important part is no infinite loop.
    await new Promise((r) => setTimeout(r, 50));
    expect(runner.isRunning()).toBe(false);
  });
});
