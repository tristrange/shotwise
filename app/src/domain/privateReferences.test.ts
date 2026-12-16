import { describe, expect, it } from 'vitest';

import {
  convertToCanonical,
  convertibleUnitsForMetric,
  isProfileComparableStatistic,
  parsePrivateReferenceFile,
  parsePrivateReferenceFileText,
  populationKey,
  populationLabel,
  populationOptions,
  PRIVATE_REFERENCE_FILE_KIND,
  PRIVATE_REFERENCE_FILE_MAX_BYTES,
  PRIVATE_REFERENCE_FORMAT_VERSION,
  privateCompatibilityForClub,
  privateRecordToBenchmarkRecord,
  privateRecordsForClub,
  recordsForPopulation,
  type PrivateReferenceFile,
  type PrivateReferenceRecordInput,
} from './privateReferences';

// All fixtures are synthetic: example.com URLs, invented populations and
// publishers. No real private data is used anywhere in these tests.

const selection = {
  cohort: 'reviewed',
  intent: 'all',
  contact: 'all',
  hideLikelyMishits: false,
} as const;
const permission = {
  status: 'written-permission' as const,
  evidence: 'synthetic test license ref SW-TEST-1',
  url: 'https://example.com/license/sw-test-1',
};

const publisher = {
  name: 'Synthetic Golf Lab',
  url: 'https://example.com/synthetic-lab/benchmarks',
  publicationDate: '2026-10-01',
  accessedOn: '2026-12-11',
};

function record(
  overrides: Partial<PrivateReferenceRecordInput> = {},
): PrivateReferenceRecordInput {
  return {
    club: '7i',
    loftDeg: 32,
    equipment: 'synthetic test 7-iron',
    metric: 'carry',
    statistic: 'median',
    selection,
    value: 142,
    unit: 'm',
    basis: 'premium-flat',
    venue: 'range',
    normalization: 'actual',
    population: {
      label: 'synthetic amateur cohort',
      skill: '10-14.9 handicap',
    },
    methodology:
      'synthetic launch-monitor range test, premium balls, first 10 drives per player',
    sampleSize: 'synthetic n = 40 players',
    sampleN: 40,
    publisher,
    source: 'local-import',
    recordedAt: '2026-12-01',
    ...overrides,
  };
}

function file(
  records: PrivateReferenceRecordInput[],
  overrides: Record<string, unknown> = {},
) {
  return {
    formatVersion: PRIVATE_REFERENCE_FORMAT_VERSION,
    kind: PRIVATE_REFERENCE_FILE_KIND,
    note: 'synthetic fixture',
    permission,
    records,
    ...overrides,
  };
}

function parsedFile(
  records: PrivateReferenceRecordInput[],
  overrides: Record<string, unknown> = {},
): PrivateReferenceFile {
  const result = parsePrivateReferenceFile(file(records, overrides));
  expect(result.ok).toBe(true);
  expect(result.problems).toEqual([]);
  return result.file!;
}

describe('private reference file format v2 — parsing', () => {
  it('accepts a fully explicit v2 file and attaches normalized club keys', () => {
    const f = parsedFile([
      record(),
      record({ club: 'D', metric: 'carry', value: 230 }),
    ]);
    expect(f.formatVersion).toBe(2);
    expect(f.permission.status).toBe('written-permission');
    expect(f.records).toHaveLength(2);
    expect(f.records[0]!.clubKey).toBe('7i');
    expect(f.records[1]!.clubKey).toBe('driver');
  });

  it('rejects files without an explicit provenance permission', () => {
    const noPermission = parsePrivateReferenceFile({
      ...file([record()]),
      permission: undefined,
    });
    expect(noPermission.ok).toBe(false);
    expect(noPermission.problems.join(' ')).toMatch(/permission/i);
    const emptyEvidence = parsePrivateReferenceFile(
      file([record()], {
        permission: { status: 'owner-personal-use', evidence: '  ' },
      }),
    );
    expect(emptyEvidence.ok).toBe(false);
  });

  it('rejects unsupported format versions and kinds — v1 stays with the B1 parser', () => {
    expect(
      parsePrivateReferenceFile(file([record()], { formatVersion: 1 })).ok,
    ).toBe(false);
    expect(
      parsePrivateReferenceFile(file([record()], { formatVersion: 3 })).ok,
    ).toBe(false);
    expect(
      parsePrivateReferenceFile(file([record()], { kind: 'other' })).ok,
    ).toBe(false);
  });

  it('rejects guessed metadata: missing venue, methodology, sample, population or publisher fields', () => {
    for (const missing of [
      'venue',
      'methodology',
      'sampleSize',
      'population',
      'publisher',
      'statistic',
      'basis',
      'normalization',
    ] as const) {
      const r = record() as Record<string, unknown>;
      delete r[missing];
      const result = parsePrivateReferenceFile(
        file([r as PrivateReferenceRecordInput]),
      );
      expect(result.ok).toBe(false);
      expect(result.problems.join(' ')).toContain(missing);
    }
  });

  it('rejects non-https publisher/permission URLs and invalid dates', () => {
    expect(
      parsePrivateReferenceFile(
        file([
          record({ publisher: { ...publisher, url: 'http://example.com/x' } }),
        ]),
      ).ok,
    ).toBe(false);
    expect(
      parsePrivateReferenceFile(
        file([
          record({ publisher: { ...publisher, accessedOn: '11/12/2026' } }),
        ]),
      ).ok,
    ).toBe(false);
    expect(
      parsePrivateReferenceFile(file([record({ recordedAt: '2026-13-40' })]))
        .ok,
    ).toBe(false);
    // publicationDate: null is explicitly "not stated" and is accepted
    expect(
      parsePrivateReferenceFile(
        file([record({ publisher: { ...publisher, publicationDate: null } })]),
      ).ok,
    ).toBe(true);
  });

  it('requires the canonical unit per metric and computes original-unit conversions', () => {
    // carry in deg is rejected
    expect(
      parsePrivateReferenceFile(file([record({ unit: 'deg' as never })])).ok,
    ).toBe(false);
    // 142 m ≈ 155.3 yd — accepted
    expect(
      parsePrivateReferenceFile(
        file([record({ original: { value: 155.3, unit: 'yd' } })]),
      ).ok,
    ).toBe(true);
    // a disagreeing original value is rejected (no guessed conversion)
    const bad = parsePrivateReferenceFile(
      file([record({ original: { value: 200, unit: 'yd' } })]),
    );
    expect(bad.ok).toBe(false);
    expect(bad.problems.join(' ')).toMatch(/convert/);
    // a non-convertible original unit is rejected
    expect(
      parsePrivateReferenceFile(
        file([record({ original: { value: 10, unit: 'deg' } })]),
      ).ok,
    ).toBe(false);
    // ball-speed: 70 m/s ≈ 156.5 mph
    expect(
      parsePrivateReferenceFile(
        file([
          record({
            metric: 'ball-speed',
            value: 70,
            unit: 'ms',
            original: { value: 156.5, unit: 'mph' },
          }),
        ]),
      ).ok,
    ).toBe(true);
  });

  it('requires an uncertainty value unless the kind is explicitly unknown', () => {
    expect(
      parsePrivateReferenceFile(
        file([record({ uncertainty: { kind: 'sd', value: 4 } })]),
      ).ok,
    ).toBe(true);
    expect(
      parsePrivateReferenceFile(
        file([
          record({ uncertainty: { kind: 'unknown', note: 'not published' } }),
        ]),
      ).ok,
    ).toBe(true);
    const bad = parsePrivateReferenceFile(
      file([record({ uncertainty: { kind: 'ci95' } })]),
    );
    expect(bad.ok).toBe(false);
    expect(bad.problems.join(' ')).toMatch(/uncertainty value is required/);
  });

  it('rejects empty record lists, non-positive values and implausible values', () => {
    expect(parsePrivateReferenceFile(file([])).ok).toBe(false);
    expect(parsePrivateReferenceFile(file([record({ value: 0 })])).ok).toBe(
      false,
    );
    expect(parsePrivateReferenceFile(file([record({ value: 501 })])).ok).toBe(
      false,
    );
  });

  it('parses text with a size cap and reports invalid JSON without throwing', () => {
    const good = parsePrivateReferenceFileText(
      JSON.stringify(file([record()])),
    );
    expect(good.ok).toBe(true);
    expect(parsePrivateReferenceFileText('{ not json').ok).toBe(false);
    expect(
      parsePrivateReferenceFileText('{ not json').problems.join(' '),
    ).toMatch(/not valid JSON/);
    const big = parsePrivateReferenceFileText(
      'x'.repeat(PRIVATE_REFERENCE_FILE_MAX_BYTES + 1),
    );
    expect(big.ok).toBe(false);
    expect(big.problems.join(' ')).toMatch(/too large/);
  });
});

describe('unit conversion', () => {
  it('converts yd and mph exactly, and refuses cross-dimension guesses', () => {
    expect(convertToCanonical(100, 'yd', 'carry')).toBeCloseTo(91.44, 10);
    expect(convertToCanonical(100, 'mph', 'ball-speed')).toBeCloseTo(
      44.704,
      10,
    );
    expect(convertToCanonical(50, 'm', 'carry')).toBe(50);
    expect(convertToCanonical(10, 'deg', 'launch-angle')).toBe(10);
    expect(convertToCanonical(10, 'yd', 'launch-angle')).toBeNull();
    expect(convertToCanonical(10, 'mph', 'carry')).toBeNull();
    expect(convertibleUnitsForMetric('carry')).toEqual(['m', 'yd']);
    expect(convertibleUnitsForMetric('expected-strokes')).toEqual(['ratio']);
  });
});

describe('conversion to B1 benchmark records + strict compatibility', () => {
  const measurement = {
    statistic: 'median' as const,
    selection,
    metric: 'carry' as const,
    basis: 'premium-flat' as const,
    venue: 'range' as const,
    club: '7i',
    loftDeg: 32,
    equipment: 'synthetic test 7-iron',
  };

  it('maps all fields, derives ball basis incl. flat variants, and labels private-user', () => {
    const f = parsedFile([record()]);
    const rec = f.records[0]!;
    const b = privateRecordToBenchmarkRecord(rec, f.permission);
    expect(b.source).toBe('private-user');
    expect(b.sourceId).toBe('private-local-file');
    expect(b.ballBasis).toBe('premium-ball');
    expect(b.basis).toBe('premium-flat');
    expect(b.normalization).toBe('actual');
    expect(b.club).toBe('7i');
    expect(b.loftDeg).toBe(32);
    expect(b.population).toBe('synthetic amateur cohort — 10-14.9 handicap');
    expect(b.sampleSize).toContain('n = 40');
    expect(b.licenseEvidence).toContain('written-permission');
    const asRecord = (r: PrivateReferenceRecordInput) => ({
      ...r,
      clubKey: '7i',
    });
    expect(
      privateRecordToBenchmarkRecord(
        asRecord(record({ basis: 'range-flat' })),
        permission,
      ).ballBasis,
    ).toBe('range-ball');
    expect(
      privateRecordToBenchmarkRecord(
        asRecord(record({ basis: 'unknown' })),
        permission,
      ).ballBasis,
    ).toBe('unknown');
  });

  it('compatible when metric, statistic, basis (flat preserved), venue, normalization and club all match', () => {
    const f = parsedFile([record(), record({ club: '5i', value: 160 })]);
    // lookup is club-scoped: the 5i record never reaches the verdict
    const { compatible, incompatible } = privateCompatibilityForClub(
      f,
      '7i',
      measurement,
    );
    expect(compatible).toHaveLength(1);
    expect(incompatible).toHaveLength(0);
    // a venue-mismatched record for the same club lands in incompatible with reasons
    const f2 = parsedFile([record({ venue: 'course' })]);
    const r2 = privateCompatibilityForClub(f2, '7i', measurement);
    expect(r2.compatible).toHaveLength(0);
    expect(r2.incompatible[0]!.verdict.reasons.join(' ')).toMatch(
      /venue mismatch/,
    );
  });

  it('never compares across flat/unadjusted, ball families, venues, normalization or loft', () => {
    const cases: [Partial<PrivateReferenceRecordInput>, RegExp][] = [
      [{ basis: 'range-flat' }, /mismatch/], // range-ball record vs premium-flat measurement
      [{ venue: 'course' }, /venue mismatch/],
      [{ venue: 'mixed' }, /venue mismatch/],
      [{ normalization: 'unknown' }, /normalization mismatch/],
      [
        { normalization: 'normalized:20C-1013hPa-calm' },
        /normalization mismatch/,
      ],
      [{ basis: 'unknown' }, /ball-basis unknown|basis mismatch/],
      [{ loftDeg: 34 }, /loft mismatch/], // record loft 34 vs measurement loft 32
      [{ statistic: 'other' }, /statistic/],
    ];
    for (const [overrides, pattern] of cases) {
      const f = parsedFile([record(overrides)]);
      const m = { ...measurement, loftDeg: overrides.loftDeg ? 32 : undefined };
      const { compatible, incompatible } = privateCompatibilityForClub(
        f,
        '7i',
        m,
      );
      expect(compatible).toHaveLength(0);
      expect(incompatible[0]!.verdict.reasons.join(' ')).toMatch(pattern);
    }
  });

  it('rejects mixing flat and unadjusted in either direction', () => {
    const family = parsedFile([record({ basis: 'premium' })]);
    expect(
      privateCompatibilityForClub(family, '7i', measurement).compatible,
    ).toHaveLength(0);
    const flat = parsedFile([record({ basis: 'premium-flat' })]);
    // flat reference vs unadjusted measurement: never mixed
    expect(
      privateCompatibilityForClub(flat, '7i', {
        ...measurement,
        basis: 'premium',
      }).compatible,
    ).toHaveLength(0);
  });

  it('looks up records by normalized club label', () => {
    const f = parsedFile([record({ club: '7I' }), record({ club: 'PW' })]);
    expect(privateRecordsForClub(f, '7i').map((r) => r.club)).toEqual(['7I']);
    expect(privateRecordsForClub(f, 'pw')).toHaveLength(1);
    expect(privateRecordsForClub(f, '9i')).toEqual([]);
  });
});

describe('population selection helpers', () => {
  it('builds distinct options and filters by population key', () => {
    const f = parsedFile([
      record({ population: { label: 'cohort A', skill: '5-9.9' } }),
      record({
        population: { label: 'cohort A', skill: '5-9.9' },
        statistic: 'p80',
        value: 150,
      }),
      record({ population: { label: 'cohort B' } }),
    ]);
    const options = populationOptions(f.records);
    expect(options).toEqual([
      { value: '["cohort A","5-9.9",null]', label: 'cohort A — 5-9.9' },
      { value: '["cohort B",null,null]', label: 'cohort B' },
    ]);
    expect(populationKey({ label: 'cohort B' })).toBe('["cohort B",null,null]');
    expect(populationLabel({ label: 'cohort B' })).toBe('cohort B');
    expect(
      recordsForPopulation(f.records, '["cohort A","5-9.9",null]'),
    ).toHaveLength(2);
    expect(
      recordsForPopulation(f.records, '["cohort B",null,null]'),
    ).toHaveLength(1);
  });

  it('limits profile-comparable statistics to median/mean/p80', () => {
    expect(isProfileComparableStatistic('median')).toBe(true);
    expect(isProfileComparableStatistic('mean')).toBe(true);
    expect(isProfileComparableStatistic('p80')).toBe(true);
    expect(isProfileComparableStatistic('iqr')).toBe(false);
    expect(isProfileComparableStatistic('other')).toBe(false);
  });
});

it('withholds uncertain club, equipment, permission and population matches', () => {
  const f = parsedFile([record()]);
  const measurement = {
    statistic: 'median' as const,
    selection,
    metric: 'carry' as const,
    basis: 'premium-flat' as const,
    venue: 'range' as const,
    club: '7i',
    equipment: 'synthetic test 7-iron',
    loftDeg: 32,
  };
  for (const override of [
    { club: undefined },
    { club: '?' },
    { equipment: undefined },
    { loftDeg: undefined },
    { normalization: 'inrange-export' as const },
  ]) {
    expect(
      privateCompatibilityForClub(f, '7i', { ...measurement, ...override })
        .compatible,
    ).toHaveLength(0);
  }
  expect(
    privateRecordsForClub(parsedFile([record({ club: '3h' })]), '4h'),
  ).toHaveLength(0);
  expect(
    parsePrivateReferenceFile(
      file([record({ population: { label: 'unknown' } })]),
    ).ok,
  ).toBe(false);
  expect(populationKey({ label: 'A :: B' })).not.toBe(
    populationKey({ label: 'A', skill: 'B' }),
  );
});
