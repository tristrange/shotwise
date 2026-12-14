/**
 * Synthetic unit tests for the offline private-audit CLI
 * (scripts/audit-private.ts). All fixtures are synthetic; no private exports,
 * paths or identifiers are used. Run from app/:
 *   npx vitest run --config scripts/audit-private.vitest.config.ts
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCsv } from '../src/domain/csv';
import { serializeBackup } from '../src/domain/backup';
import {
  FIELD_HEADERS,
  initialReview,
  metricKeySchema,
  type Dataset,
  type Measurements,
  type MetricKey,
} from '../src/domain/model';
import {
  planWeatherRequest,
  type WeatherSnapshot,
} from '../src/domain/weather';
import { copenhagenDrivingRange } from '../src/domain/venues';
import {
  basisCoverageOf,
  buildReport,
  clubOf,
  crossBasisOf,
  formatReport,
  loadCsvDirectory,
  loadInput,
  parseArgs,
  runAudit,
  scoringContextOf,
  sgSessionReport,
  sessionContextOf,
  sgClassOf,
  sgDistribution,
  spearman,
  targetProximityOf,
  withinSessionSg,
  type AuditSession,
  type AuditShot,
} from './audit-private';

// ------------------------------------------------------------- fixtures

const NOW = Date.parse('2026-12-01T00:00:00.000Z');

const CSV_HEADERS = [
  'Shot #',
  'Club',
  ...metricKeySchema.options.map((k) => FIELD_HEADERS[k]),
];

type CsvRow = { shot?: string; club?: string } & Partial<
  Record<MetricKey, string>
>;

function csvBytes(rows: CsvRow[]): Uint8Array {
  const lines = [
    CSV_HEADERS.join(','),
    ...rows.map((row, index) =>
      CSV_HEADERS.map((_, column) => {
        if (column === 0) return row.shot ?? String(index + 1);
        if (column === 1) return row.club ?? '7i';
        return row[metricKeySchema.options[column - 2]!] ?? '';
      }).join(','),
    ),
  ];
  return new TextEncoder().encode(lines.join('\n'));
}

function makeMeasurements(
  overrides: Partial<Record<MetricKey, number | null>> = {},
): Measurements {
  const base = {} as Record<MetricKey, number | null>;
  for (const key of metricKeySchema.options) base[key] = null;
  return { ...base, ...overrides };
}

function makeShot(
  overrides: Partial<Record<MetricKey, number | null>> = {},
  club = '7i',
  review: AuditShot['review'] = null,
): AuditShot {
  return {
    measurements: makeMeasurements(overrides),
    recordedClub: club,
    review,
  };
}

function makeSession(overrides: Partial<AuditSession> = {}): AuditSession {
  return {
    origin: 'test input',
    source: 'csv',
    date: '2026-11-05',
    time: null,
    venue: '',
    venueId: null,
    shots: [],
    weather: [],
    warnings: 0,
    ...overrides,
  };
}

function makeSnapshot(
  overrides: Partial<WeatherSnapshot> = {},
): WeatherSnapshot {
  return {
    schemaVersion: 1,
    sessionId: crypto.randomUUID(),
    requestKey:
      'open-meteo|archive-reanalysis|55.64025,12.57255|2026-11-05T00:00:00.000Z|2026-11-06T00:00:00.000Z|vars',
    provider: 'open-meteo',
    sourceKind: 'archive-reanalysis',
    sourceDataset: 'synthetic test dataset',
    providerGrid: { lat: 55.640253, lon: 12.572547, elevationM: 1 },
    retrievedAtUtc: '2026-11-06T00:00:00.000Z',
    preliminary: false,
    temporalResolutionMin: 60,
    windowUtc: ['2026-11-05T00:00:00.000Z', '2026-11-06T00:00:00.000Z'],
    method: 'instant-interpolated',
    observationTimeUtc: '2026-11-05T13:30:00.000Z',
    sessionLocal: {
      date: '2026-11-05',
      time: '14:30',
      timeZone: copenhagenDrivingRange.ianaTimeZone,
    },
    venueId: copenhagenDrivingRange.id,
    temperatureC: 8,
    relativeHumidityPct: 70,
    surfacePressureHpa: 1013,
    mslPressureHpa: 1015,
    windSpeedMs: 3,
    windFromDeg: 180,
    windGustMs: 5,
    precipitationMm: 0,
    windReferenceHeightM: 10,
    wind100m: null,
    daily: null,
    qualityFlags: [],
    completeness: 1,
    sourceHash: 'synthetic',
    revision: 0,
    ...overrides,
  };
}

/** A snapshot whose requestKey matches the registry venue grid segment. */
function boundSnapshot(
  overrides: Partial<WeatherSnapshot> = {},
): WeatherSnapshot {
  const plan = planWeatherRequest({
    date: '2026-11-05',
    time: '14:30',
    timeZone: copenhagenDrivingRange.ianaTimeZone,
    lat: copenhagenDrivingRange.coordinates.lat,
    lon: copenhagenDrivingRange.coordinates.lon,
    nowMs: NOW,
  });
  return makeSnapshot({
    requestKey: plan.requestKey,
    sessionLocal: {
      date: '2026-11-05',
      time: '14:30',
      timeZone: copenhagenDrivingRange.ianaTimeZone,
    },
    venueId: copenhagenDrivingRange.id,
    ...overrides,
  });
}

// ------------------------------------------------------------------- tests

describe('sgClassOf / sgDistribution / scoringContextOf', () => {
  it('classifies null, zero, positive and negative distinctly', () => {
    expect(sgClassOf(null)).toBe('null');
    expect(sgClassOf(0)).toBe('zero');
    expect(sgClassOf(2.5)).toBe('positive');
    expect(sgClassOf(-1)).toBe('negative');
    const shots = [
      makeShot({ strokesGained: null }),
      makeShot({ strokesGained: 0 }),
      makeShot({ strokesGained: 2.5 }),
      makeShot({ strokesGained: -1 }),
    ];
    expect(sgDistribution(shots)).toEqual({
      n: 4,
      null: 1,
      zero: 1,
      positive: 1,
      negative: 1,
      nonzero: 2,
    });
  });

  it('labels scoring contexts without assuming blank-vs-zero equivalence', () => {
    expect(
      scoringContextOf(sgDistribution([makeShot({ strokesGained: null })]))
        .kind,
    ).toBe('all-missing');
    expect(
      scoringContextOf(sgDistribution([makeShot({ strokesGained: 0 })])).kind,
    ).toBe('all-zero');
    expect(
      scoringContextOf(sgDistribution([makeShot({ strokesGained: 0.5 })])).kind,
    ).toBe('all-scored');
    expect(
      scoringContextOf(
        sgDistribution([
          makeShot({ strokesGained: null }),
          makeShot({ strokesGained: 0.5 }),
        ]),
      ),
    ).toEqual({
      kind: 'possibly-mixed',
      classesPresent: ['null', 'positive'],
    });
    expect(scoringContextOf(sgDistribution([])).kind).toBe('empty');
  });
});

describe('withinSessionSg', () => {
  it('summarizes nonzero values only, within one session', () => {
    const shots = [
      makeShot({ strokesGained: 2.5 }),
      makeShot({ strokesGained: -1 }),
      makeShot({ strokesGained: 0 }),
      makeShot({ strokesGained: null }),
    ];
    expect(withinSessionSg(shots)).toEqual({
      n: 2,
      mean: 0.75,
      median: 0.75,
      min: -1,
      max: 2.5,
    });
    expect(withinSessionSg([makeShot({ strokesGained: 0 })])).toBeNull();
  });
});

describe('spearman', () => {
  it('detects monotone association and refuses tiny or constant samples', () => {
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 40])).toBeCloseTo(1);
    expect(spearman([1, 2, 3, 4], [40, 30, 20, 10])).toBeCloseTo(-1);
    expect(spearman([0.1, 0.4, 0.9], [12, 8, 5])).toBeCloseTo(-1);
    expect(spearman([1, 2], [1, 2])).toBeNull();
    expect(spearman([1, 2, 3], [5, 5, 5])).toBeNull();
  });
});

describe('targetProximityOf', () => {
  it('reports joint cells, presence counts and within-session associations', () => {
    const shots = [
      makeShot({ strokesGained: 0.1, proximity: 12, target: 150 }),
      makeShot({ strokesGained: 0.4, proximity: 8, target: 150 }),
      makeShot({ strokesGained: 0.9, proximity: 5, target: 150 }),
      makeShot({ strokesGained: null, target: 100 }),
      makeShot({ strokesGained: -0.5 }), // scored tee shot without target
    ];
    const tp = targetProximityOf(shots);
    expect(tp.cells['target|proximity|positive']).toBe(3);
    expect(tp.cells['target|no-proximity|null']).toBe(1);
    expect(tp.cells['no-target|no-proximity|negative']).toBe(1);
    expect(tp.targetPresentSgNonzero).toBe(3);
    expect(tp.targetPresentSgNull).toBe(1);
    expect(tp.targetAbsentSgNonzero).toBe(1);
    expect(tp.sgVsProximity.n).toBe(3);
    expect(tp.sgVsProximity.rho).toBeCloseTo(-1);
    expect(tp.sgVsTarget.n).toBe(3);
    expect(tp.sgVsTarget.rho).toBeNull(); // constant target → no variance
  });
});

describe('club / intent / contact coverage', () => {
  it('covers effective club and review dimensions, unknown when absent', () => {
    const confirmed = {
      ...initialReview,
      intent: 'full' as const,
      contact: 'typical' as const,
      club: { kind: 'confirmed' as const },
    };
    const corrected = {
      ...initialReview,
      intent: 'full' as const,
      contact: 'mishit' as const,
      club: { kind: 'corrected' as const, club: 'Driver' },
    };
    const session = makeSession({
      shots: [
        makeShot({ strokesGained: 0.4 }, '7i', confirmed),
        makeShot({ strokesGained: null }, '7i', { ...initialReview }),
        makeShot({ strokesGained: -0.5 }, 'D', corrected),
      ],
    });
    const report = sgSessionReport(session);
    expect(report.clubs.map((c) => c.key)).toEqual(['7i', 'Driver']);
    expect(report.clubs[1]!.nonzero).toBe(1);
    expect(clubOf(session.shots[2]!)).toBe('Driver');
    expect(report.intent).not.toBeNull();
    expect(report.intent!.map((r) => r.key).sort()).toEqual([
      'full',
      'unknown',
    ]);
    expect(report.contact).not.toBeNull();
    // CSV-sourced sessions have no reviews: intent/contact stay unknown.
    const csvOnly = sgSessionReport(makeSession({ shots: [makeShot()] }));
    expect(csvOnly.intent).toBeNull();
    expect(csvOnly.contact).toBeNull();
  });
});

describe('basisCoverageOf / crossBasisOf (W4)', () => {
  const shots = [
    // full range-basis data
    makeShot({
      speedRange: 180,
      launchRange: 12,
      carryRange: 200,
      apexRange: 30,
      launchDirection: 1.5,
    }),
    // positive launch but missing carry/apex/direction
    makeShot({ speedRange: 175, launchRange: 11 }),
    // not positive on range launch
    makeShot({ speedRange: 0, launchRange: 12, carryRange: 10 }),
    // premium-basis only
    makeShot({
      speedPremium: 170,
      launchPremium: 10,
      carryPremium: 190,
      apexPremium: 28,
      launchDirection: -2,
    }),
    // both bases positive and complete
    makeShot({
      speedRange: 181,
      launchRange: 12.1,
      carryRange: 201,
      apexRange: 31,
      speedPremium: 171,
      launchPremium: 10.1,
      carryPremium: 191,
      apexPremium: 29,
      launchDirection: 0.5,
    }),
  ];

  it('counts coverage within the positive-launch subset per basis', () => {
    const range = basisCoverageOf(shots, 'range');
    expect(range).toEqual({
      basis: 'range',
      nPositiveLaunch: 3,
      carry: 2,
      apex: 2,
      direction: 2,
      joint: 2,
    });
    const premium = basisCoverageOf(shots, 'premium');
    expect(premium).toEqual({
      basis: 'premium',
      nPositiveLaunch: 2,
      carry: 2,
      apex: 2,
      direction: 2,
      joint: 2,
    });
  });

  it('counts the both-bases joint subset', () => {
    expect(crossBasisOf(shots)).toEqual({
      nBothPositiveLaunch: 1,
      nBothComplete: 1,
    });
  });
});

describe('sessionContextOf (W4 context)', () => {
  it('reports time precision, registry venue orientation and bound weather', () => {
    const session = makeSession({
      date: '2026-11-05',
      time: '14:30',
      venue: copenhagenDrivingRange.displayName,
      venueId: copenhagenDrivingRange.id,
      weather: [boundSnapshot()],
    });
    const ctx = sessionContextOf(session, NOW);
    expect(ctx.timePrecision).toBe('minute');
    expect(ctx.venueOrientation).toEqual({
      status: 'registry',
      bearingDeg: 270,
      uncertaintyDeg: 20,
      verificationStatus: 'estimated',
    });
    expect(ctx.weather.status).toBe('current-final');
    expect(ctx.weather.instant).toBe(true);
    expect(ctx.weather.completeness).toBe(1);
  });

  it('marks preliminary, stale and missing snapshots distinctly', () => {
    const base = makeSession({
      date: '2026-11-05',
      time: '14:30',
      venueId: copenhagenDrivingRange.id,
    });
    expect(sessionContextOf(base, NOW).weather.status).toBe('none');
    expect(
      sessionContextOf(
        makeSession({
          ...base,
          weather: [boundSnapshot({ preliminary: true })],
        }),
        NOW,
      ).weather.status,
    ).toBe('current-preliminary');
    expect(
      sessionContextOf(
        makeSession({
          ...base,
          weather: [
            boundSnapshot({
              sessionLocal: {
                date: '2026-11-05',
                time: '15:00',
                timeZone: copenhagenDrivingRange.ianaTimeZone,
              },
            }),
          ],
        }),
        NOW,
      ).weather.status,
    ).toBe('stale');
  });

  it('keeps unknown metadata unknown', () => {
    const ctx = sessionContextOf(
      makeSession({ time: null, venue: 'Some private range', venueId: null }),
      NOW,
    );
    expect(ctx.timePrecision).toBe('date-only-unknown');
    expect(ctx.venueOrientation.status).toBe('unknown');
    const noVenue = sessionContextOf(makeSession({ venue: '' }), NOW);
    expect(noVenue.venueOrientation).toEqual({
      status: 'unknown',
      reason: 'no venue recorded',
    });
  });
});

describe('buildReport', () => {
  it('never pools strokes gained across sessions', () => {
    const report = buildReport(
      [
        makeSession({
          origin: 'a',
          shots: [
            makeShot({ strokesGained: 1 }),
            makeShot({ strokesGained: null }),
          ],
        }),
        makeSession({
          origin: 'b',
          date: '2026-11-06',
          shots: [makeShot({ strokesGained: -2 })],
        }),
      ],
      { nowMs: NOW, generatedAtMs: NOW },
    );
    expect(report.totals).toEqual({ sessions: 2, shots: 3 });
    expect('sg' in report.totals).toBe(false);
    expect(report.sessions).toHaveLength(2);
    expect(report.sessions[0]!.sg.distribution.nonzero).toBe(1);
    expect(report.sessions[1]!.sg.distribution.negative).toBe(1);
    expect(report.summary.scoringContexts).toEqual({
      'possibly-mixed': 1,
      'all-scored': 1,
    });
    expect(report.guardrails.join(' ')).toContain('never pooled');
  });
});

describe('parseArgs', () => {
  it('parses inputs, --json and --now', () => {
    expect(parseArgs(['--json', 'a', 'b'])).toEqual({
      inputs: ['a', 'b'],
      json: true,
      nowMs: null,
      help: false,
    });
    const args = parseArgs(['--now', '2026-12-01T00:00:00.000Z', 'x']);
    expect(args.nowMs).toBe(NOW);
    expect(() => parseArgs(['--now', 'nope', 'x'])).toThrow();
    expect(() => parseArgs(['--wat'])).toThrow();
  });
});

describe('loaders (existing parsers, synthetic data only)', () => {
  it('loads a CSV directory, collecting per-file parse errors', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'audit-private-csv-'));
    writeFileSync(
      join(dir, '2026-11-05 AM.csv'),
      csvBytes([{ club: '7i', strokesGained: '0.4' }]),
    );
    writeFileSync(
      join(dir, 'no-date-in-name.csv'),
      csvBytes([{ club: 'D', strokesGained: '--' }]),
    );
    writeFileSync(
      join(dir, 'broken.csv'),
      new TextEncoder().encode('a,b\n1,2\n'),
    );
    const { sessions, errors, files } = await loadCsvDirectory(dir, 'input 1');
    expect(files).toBe(3);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]!.date).toBe('2026-11-05');
    expect(sessions[1]!.date).toBeNull();
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain('Missing required headers');

    const report = await runAudit([dir], NOW);
    expect(report.totals).toEqual({ sessions: 2, shots: 2 });
    expect(report.loadErrors).toHaveLength(1);
    const text = formatReport(report);
    // The report never leaks paths or filenames.
    expect(text).not.toContain(dir);
    expect(text).not.toContain('2026-11-05 AM.csv');
    // Per-session contexts: one all-scored session, one all-missing session.
    expect(text).toContain('all-scored=1');
    expect(text).toContain('all-missing=1');
  });

  it('loads a backup through the existing backup parser (hash-verified)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'audit-private-backup-'));
    const rows: CsvRow[] = [
      {
        club: '7i',
        target: '150',
        proximity: '8',
        strokesGained: '0.4',
        carryRange: '152',
        speedRange: '180',
        launchRange: '12',
        apexRange: '30',
        launchDirection: '1.5',
      },
      {
        club: '7i',
        target: '150',
        proximity: '5',
        strokesGained: '0.9',
        carryRange: '155',
        speedRange: '182',
        launchRange: '12.5',
        apexRange: '31',
        launchDirection: '1',
      },
      {
        club: 'D',
        strokesGained: '-0.5',
        speedRange: '210',
        launchRange: '11',
        carryRange: '240',
        apexRange: '33',
        launchDirection: '-2',
      },
      { club: '7i', target: '100', strokesGained: '0' },
      { club: 'PW' },
    ];
    const preview = await parseCsv(csvBytes(rows));
    const sessionId = crypto.randomUUID();
    const session = {
      id: sessionId,
      date: '2026-11-05',
      time: '14:30',
      venue: copenhagenDrivingRange.displayName,
      venueId: copenhagenDrivingRange.id,
      notes: '',
      archived: false,
      filename: 'synthetic.csv',
      revision: 0,
    };
    const shots = preview.shots.map((shot, index) => ({
      ...shot,
      id: crypto.randomUUID(),
      sessionId,
      review:
        index === 2
          ? {
              ...initialReview,
              intent: 'full' as const,
              contact: 'typical' as const,
              club: { kind: 'corrected' as const, club: 'Driver' },
            }
          : { ...initialReview },
      revision: 0,
    }));
    const dataset: Dataset = {
      version: 4,
      sessions: [session],
      shots,
      imports: [
        {
          id: crypto.randomUUID(),
          sessionId,
          originalBase64: preview.originalBase64,
          fileHash: preview.fileHash,
          contentHash: preview.contentHash,
          parserVersion: preview.parserVersion,
        },
      ],
      events: [],
      equipment: [],
      equipmentAssignments: [],
      userReferenceValues: [],
      automaticGoalHistory: [],
      sessionWeather: [boundSnapshot({ sessionId })],
    };
    const file = join(dir, 'backup.json');
    writeFileSync(file, serializeBackup(dataset));

    const loaded = await loadInput(file, 'input 1');
    expect(loaded.kind).toBe('backup');
    expect(loaded.sessions).toHaveLength(1);

    const report = await runAudit([file], NOW);
    const s = report.sessions[0]!;
    expect(s.source).toBe('backup');
    expect(s.sg.distribution).toEqual({
      n: 5,
      null: 1,
      zero: 1,
      positive: 2,
      negative: 1,
      nonzero: 3,
    });
    expect(s.sg.scoringContext.kind).toBe('possibly-mixed');
    expect(s.sg.withinSession).toEqual({
      n: 3,
      mean: (0.4 + 0.9 - 0.5) / 3,
      median: 0.4,
      min: -0.5,
      max: 0.9,
    });
    expect(s.sg.clubs.map((c) => c.key)).toContain('Driver');
    expect(s.sg.intent).not.toBeNull();
    expect(s.w4.range.nPositiveLaunch).toBe(3);
    expect(s.w4.context.weather.status).toBe('current-final');
    expect(s.w4.context.venueOrientation).toMatchObject({
      status: 'registry',
      bearingDeg: 270,
    });
    const text = formatReport(report);
    expect(text).not.toContain(file);
    expect(text).not.toContain(sessionId);
    expect(text).toContain('per session only');
    expect(JSON.stringify(report)).not.toContain(sessionId);
  });

  it('rejects unreadable or unsupported inputs', async () => {
    await expect(loadInput('/nonexistent/path', 'x')).rejects.toThrow(
      'cannot read input',
    );
    const dir = mkdtempSync(join(tmpdir(), 'audit-private-misc-'));
    const file = join(dir, 'notes.txt');
    writeFileSync(file, 'hello');
    await expect(loadInput(file, 'x')).rejects.toThrow('unsupported input');
  });
});
