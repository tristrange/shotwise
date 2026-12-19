import { describe, expect, it } from 'vitest';

import {
  BENCHMARK_MODEL_VERSION,
  BENCHMARK_REFERENCE_RECORDS,
  BENCHMARK_SOURCES,
  attributionFor,
  benchmarkCoverageForClub,
  benchmarkHygieneProblems,
  benchmarkRecordsForClub,
  benchmarkReferencesForClub,
  compareWithExternalRecord,
  compareWithReference,
  localRecordAsReference,
  normalizeBenchmarkClub,
  parseLocalReferenceFile,
  REFERENCE_STATISTIC_LABEL,
  REFERENCE_TYPE_LABEL,
  referenceBasisCompatible,
  referenceRecordCompatibility,
  validateUserReferenceValue,
  type BenchmarkReferenceRecord,
} from './benchmarks';
import {
  userReferenceValueSchema,
  type UserReferenceValueRecord,
} from './model';

describe('normalizeBenchmarkClub', () => {
  it('maps driver aliases to the registry key', () => {
    expect(normalizeBenchmarkClub('D')).toBe('driver');
    expect(normalizeBenchmarkClub('DR')).toBe('driver');
    expect(normalizeBenchmarkClub('1w')).toBe('driver');
    expect(normalizeBenchmarkClub('Driver')).toBe('driver');
  });

  it('normalizes irons, woods, hybrids and wedges', () => {
    expect(normalizeBenchmarkClub('7i')).toBe('7i');
    expect(normalizeBenchmarkClub('7I')).toBe('7i');
    expect(normalizeBenchmarkClub('3-wood')).toBe('3-wood');
    expect(normalizeBenchmarkClub('hybrid')).toBe('hybrid');
    expect(normalizeBenchmarkClub('PW')).toBe('pw');
  });

  it('maps recorded numbered wood and hybrid labels to registry keys', () => {
    expect(normalizeBenchmarkClub('3w')).toBe('3-wood');
    expect(normalizeBenchmarkClub('5W')).toBe('5-wood');
    expect(normalizeBenchmarkClub('4h')).toBe('hybrid');
    expect(normalizeBenchmarkClub('4H')).toBe('hybrid');
    expect(normalizeBenchmarkClub('hy')).toBe('hybrid');
  });
});

describe('benchmark registry hygiene', () => {
  it('has no hygiene problems', () => {
    expect(benchmarkHygieneProblems()).toEqual([]);
  });

  it('keeps every entry link-only — no embedded datasets without a license', () => {
    expect(BENCHMARK_SOURCES.length).toBeGreaterThan(0);
    for (const source of BENCHMARK_SOURCES) {
      expect(source.license).toBe('link-only');
      expect(source.licenseEvidence).toBeUndefined();
    }
  });

  it('flags embedded-with-license entries that lack license evidence', () => {
    const problems = benchmarkHygieneProblems([
      {
        id: 'x',
        name: 'X',
        publisher: 'X',
        url: 'https://example.com/x',
        publicationDate: null,
        license: 'embedded-with-license',
        metric: 'carry',
        venue: 'range',
        audience: 'amateur',
        population: 'n/a',
        clubs: ['driver'],
        retrievedAt: '2026-11-25',
      },
    ]);
    expect(problems).toContain(
      'x: embedded-with-license requires licenseEvidence',
    );
  });

  it('uses https URLs and unique ids', () => {
    const ids = BENCHMARK_SOURCES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const source of BENCHMARK_SOURCES) {
      expect(source.url.startsWith('https://')).toBe(true);
    }
  });
});

describe('attributionFor', () => {
  it('includes name, publisher, metric, venue, population and license status', () => {
    const found = BENCHMARK_SOURCES.find((s) => s.id === 'arccos-ddr-2026');
    expect(found).toBeDefined();
    const source = found!;
    const text = attributionFor(source);
    expect(text).toContain(source.name);
    expect(text).toContain(source.publisher);
    expect(text).toContain(source.population);
    expect(text).toContain('link-only');
    expect(text).toContain('total distance');
  });
});

describe('benchmarkReferencesForClub', () => {
  it('returns the amateur on-course driver reference for D/DR/1w', () => {
    for (const label of ['D', 'DR', '1w']) {
      const refs = benchmarkReferencesForClub(label);
      expect(refs.length).toBeGreaterThan(0);
      const arccos = refs.find((r) => r.sourceId === 'arccos-ddr-2026');
      expect(arccos).toBeDefined();
      // On-course totals must carry the comparison caveat, never presented as range carry.
      expect(arccos!.caveat).toContain('total');
      expect(arccos!.audience).toBe('amateur');
    }
  });

  it('flags professional references so the UI can badge them', () => {
    const refs = benchmarkReferencesForClub('driver');
    const pro = refs.filter((r) => r.audience === 'professional');
    expect(pro.length).toBeGreaterThan(0);
    for (const ref of pro) {
      expect(['trackman-tour-averages', 'pgatour-stats-driving']).toContain(
        ref.sourceId,
      );
    }
  });

  it('returns no references for unknown club labels', () => {
    expect(benchmarkReferencesForClub('unknown')).toEqual([]);
  });

  it('never returns references for range-ball bases', () => {
    // No external source measures limited-flight range balls.
    expect(benchmarkReferencesForClub('driver', 'range')).toEqual([]);
    expect(benchmarkReferencesForClub('7i', 'range-flat')).toEqual([]);
    expect(
      benchmarkReferencesForClub('driver', 'premium').length,
    ).toBeGreaterThan(0);
    expect(
      benchmarkReferencesForClub('driver', 'premium-flat').length,
    ).toBeGreaterThan(0);
  });

  it('returns references for iron labels covered by the registry', () => {
    const refs = benchmarkReferencesForClub('7i');
    expect(refs.some((r) => r.sourceId === 'trackman-tour-averages')).toBe(true);
  });

  it('returns references for recorded wood and hybrid labels', () => {
    for (const label of ['3w', '5w']) {
      const refs = benchmarkReferencesForClub(label);
      expect(refs.some((r) => r.sourceId === 'trackman-tour-averages')).toBe(true);
      expect(refs.every((r) => r.club.endsWith('-wood'))).toBe(true);
    }
    const hybridRefs = benchmarkReferencesForClub('4h');
    expect(hybridRefs.some((r) => r.sourceId === 'trackman-tour-averages')).toBe(true);
    expect(hybridRefs.every((r) => r.club === 'hybrid')).toBe(true);
  });
});

describe('validateUserReferenceValue', () => {
  it('accepts a valid carry reference', () => {
    expect(
      validateUserReferenceValue({ club: '7i', metric: 'carry', valueM: 142 }),
    ).toBeNull();
  });

  it('rejects unknown clubs, non-positive and implausible values', () => {
    expect(
      validateUserReferenceValue({ club: 'unknown', metric: 'carry', valueM: 100 }),
    ).toBe('Club label is unknown');
    expect(
      validateUserReferenceValue({ club: '7i', metric: 'carry', valueM: 0 }),
    ).toBe('Reference must be a positive distance in metres');
    expect(
      validateUserReferenceValue({ club: '7i', metric: 'total', valueM: 600 }),
    ).toBe('Reference looks implausible (> 500 m)');
  });

  it('rejects unknown metrics', () => {
    expect(
      validateUserReferenceValue({
        club: '7i',
        metric: 'launch' as never,
        valueM: 100,
      }),
    ).toBe('Unknown metric');
  });
});

describe('reference rating metadata (C1 follow-up, roadmap §13.8)', () => {
  const legacyRow = {
    id: crypto.randomUUID(),
    club: '7i',
    metric: 'carry',
    valueM: 150,
    note: null,
    revision: 0,
  };

  it('legacy rows without the new fields parse with safe defaults', () => {
    const parsed = userReferenceValueSchema.parse(legacyRow);
    expect(parsed.basis).toBe('unknown');
    expect(parsed.source).toBe('manual');
    expect(parsed.referenceType).toBe('goal');
    expect(parsed.statistic).toBe('other');
    expect(parsed.recordedOn).toBeNull();
    expect(parsed.equipmentId).toBeNull();
  });

  it('accepts full rating metadata: reference type, statistic, date, equipment identity', () => {
    const parsed = userReferenceValueSchema.parse({
      ...legacyRow,
      basis: 'premium-flat',
      source: 'fitting',
      referenceType: 'observed',
      statistic: 'p80',
      recordedOn: '2026-11-20',
      equipmentId: crypto.randomUUID(),
    });
    expect(parsed.referenceType).toBe('observed');
    expect(parsed.statistic).toBe('p80');
    expect(parsed.recordedOn).toBe('2026-11-20');
    expect(parsed.equipmentId).not.toBeNull();
  });

  it('rejects invalid reference types, statistics, dates and equipment ids', () => {
    expect(() =>
      userReferenceValueSchema.parse({ ...legacyRow, referenceType: 'target' }),
    ).toThrow();
    expect(() =>
      userReferenceValueSchema.parse({ ...legacyRow, statistic: 'p90' }),
    ).toThrow();
    expect(() =>
      userReferenceValueSchema.parse({ ...legacyRow, recordedOn: '20/11/2026' }),
    ).toThrow();
    expect(() =>
      userReferenceValueSchema.parse({ ...legacyRow, recordedOn: '2026-13-40' }),
    ).toThrow();
    expect(() =>
      userReferenceValueSchema.parse({ ...legacyRow, equipmentId: 'not-a-uuid' }),
    ).toThrow();
  });

  it('reference type and statistic labels exist for every value (distinct reference concepts)', () => {
    expect(REFERENCE_TYPE_LABEL.goal).toBe('Personal goal');
    expect(REFERENCE_TYPE_LABEL.observed).toBe('Observed personal best');
    expect(REFERENCE_TYPE_LABEL['historical-potential']).toBe('Historical personal potential');
    expect(REFERENCE_STATISTIC_LABEL.p80).toBe('P80');
  });
});

describe('reference comparisons (C2)', () => {
  const ref = (overrides: Partial<UserReferenceValueRecord>): UserReferenceValueRecord =>
    userReferenceValueSchema.parse({
      id: crypto.randomUUID(),
      club: '7i',
      metric: 'carry',
      valueM: 150,
      note: null,
      revision: 0,
      ...overrides,
    });

  const measurements = {
    selected: { mean: 134, median: 140, n: 24 },
    potential: { value: 158, n: 18 },
  };

  it.each([
    ['mean', 134, 24],
    ['median', 140, 24],
    ['p80', 158, 18],
  ] as const)('compares only the declared %s with its own sample', (statistic, value, n) => {
    const c = compareWithReference(ref({ basis: 'premium', statistic }), measurements, 'premium-flat');
    expect(c).toMatchObject({ compatible: true, value, reference: 150, label: expect.stringContaining('n = ' + n) });
  });

  it('withholds direct comparisons for unspecified statistics', () => {
    expect(compareWithReference(ref({ basis: 'premium' }), measurements, 'premium-flat').compatible).toBe(false);
  });

  it('matches range references with range bases only', () => {
    expect(referenceBasisCompatible('range', 'range-flat')).toBe(true);
    expect(referenceBasisCompatible('range', 'range')).toBe(true);
    expect(referenceBasisCompatible('range', 'premium-flat')).toBe(false);
    expect(referenceBasisCompatible('premium', 'premium')).toBe(true);
    expect(referenceBasisCompatible('premium', 'range-flat')).toBe(false);
  });

  it('keeps flat and unadjusted bases distinct', () => {
    expect(referenceBasisCompatible('range-flat', 'range-flat')).toBe(true);
    expect(referenceBasisCompatible('range-flat', 'range')).toBe(false);
    expect(referenceBasisCompatible('premium-flat', 'premium-flat')).toBe(true);
    expect(referenceBasisCompatible('premium-flat', 'premium')).toBe(false);
    // Family-level references match either member of their family.
    expect(referenceBasisCompatible('range', 'range-flat')).toBe(true);
    expect(referenceBasisCompatible('premium', 'premium-flat')).toBe(true);
  });

  it('never silently compares an unknown-basis (legacy) reference', () => {
    const c = compareWithReference(
      ref({ basis: 'unknown' }),
      measurements,
      'premium-flat',
    );
    expect(c.compatible).toBe(false);
    expect(c.reason).toMatch(/unknown/i);
    expect(c).not.toHaveProperty('value');
  });

  it('never silently compares a range reference on a premium view', () => {
    const c = compareWithReference(
      ref({ basis: 'range' }),
      measurements,
      'premium-flat',
    );
    expect(c.compatible).toBe(false);
    expect(c.reason).toMatch(/range/);
  });

  it('handles missing measured values without inventing numbers', () => {
    const c = compareWithReference(
      ref({ basis: 'premium', statistic: 'p80' }),
      { ...measurements, potential: { value: null, n: 9 } },
      'premium-flat',
    );
    expect(c.compatible).toBe(true);
    expect(c).toMatchObject({ value: null, label: expect.stringContaining('n = 9') });
  });
});

describe('reference value metadata (C1)', () => {
  it('defaults basis/source on legacy rows so they never parse as a guessed basis', () => {
    const legacy = userReferenceValueSchema.parse({
      id: crypto.randomUUID(),
      club: '7i',
      metric: 'carry',
      valueM: 142,
      note: null,
      revision: 0,
    });
    expect(legacy.basis).toBe('unknown');
    expect(legacy.source).toBe('manual');
  });

  it('keeps explicit basis and source', () => {
    const parsed = userReferenceValueSchema.parse({
      id: crypto.randomUUID(),
      club: '7i',
      metric: 'carry',
      valueM: 142,
      note: 'Fitting',
      basis: 'range',
      source: 'fitting',
      revision: 3,
    });
    expect(parsed.basis).toBe('range');
    expect(parsed.source).toBe('fitting');
    // The flat/unadjusted distinction is preserved, not collapsed to a family.
    expect(
      userReferenceValueSchema.parse({
        id: crypto.randomUUID(),
        club: '7i',
        metric: 'carry',
        valueM: 142,
        note: null,
        basis: 'premium-flat',
        source: 'chart',
        revision: 0,
      }).basis,
    ).toBe('premium-flat');
  });
});

describe('model version', () => {
  it('is pinned', () => {
    expect(BENCHMARK_MODEL_VERSION).toBe('benchmark-2');
  });
});

describe('benchmark-2 reference records and compatibility (B1)', () => {
  const driverMeanCarryCourse: BenchmarkReferenceRecord = {
    recordVersion: 1,
    sourceId: 'example-licensed',
    source: 'embedded-licensed',
    licenseEvidence: 'test license ref',
    club: 'driver',
    loftDeg: 10.5,
    metric: 'carry',
    statistic: 'mean',
    value: 230,
    unit: 'm',
    basis: 'premium',
    population: 'male 10-14.9 handicap, amateur',
    venue: 'range',
    ballBasis: 'premium-ball',
    normalization: 'actual',
    retrievedAt: '2026-12-11',
  };

  it('link-only registry carries no numerical records and hygiene passes', () => {
    expect(BENCHMARK_REFERENCE_RECORDS).toEqual([]);
    expect(BENCHMARK_SOURCES.every((s) => s.license === 'link-only')).toBe(true);
    expect(benchmarkHygieneProblems()).toEqual([]);
  });

  it('hygiene rejects records without license evidence or with link-only source', () => {
    const bad: BenchmarkReferenceRecord = { ...driverMeanCarryCourse, licenseEvidence: undefined };
    expect(
      benchmarkHygieneProblems(BENCHMARK_SOURCES, [bad]).some((p) =>
        p.includes('embedded-licensed requires licenseEvidence'),
      ),
    ).toBe(true);
    const linkOnly: BenchmarkReferenceRecord = { ...driverMeanCarryCourse, source: 'link-only' as never };
    expect(
      benchmarkHygieneProblems(BENCHMARK_SOURCES, [linkOnly]).some((p) =>
        p.includes('link-only sources carry no numerical records'),
      ),
    ).toBe(true);
  });

  it('metric must match exactly — carry never compares with total, dispersion with error', () => {
    const base = { statistic: 'mean' as const, basis: 'premium' as const, venue: 'range' as const, club: 'driver', loftDeg: 10.5 };
    expect(
      referenceRecordCompatibility(driverMeanCarryCourse, { ...base, metric: 'carry' }).compatible,
    ).toBe(true);
    expect(
      referenceRecordCompatibility(driverMeanCarryCourse, { ...base, metric: 'total' }).compatible,
    ).toBe(false);
    const lateral: BenchmarkReferenceRecord = { ...driverMeanCarryCourse, metric: 'lateral-dispersion', statistic: 'iqr' };
    expect(
      referenceRecordCompatibility(lateral, { ...base, metric: 'lateral-dispersion', statistic: 'iqr' }).compatible,
    ).toBe(true);
    // a dispersion width never compares with a signed lateral error
    expect(
      referenceRecordCompatibility(lateral, { ...base, metric: 'lateral-dispersion', statistic: 'mean' }).compatible,
    ).toBe(false);
  });

  it('statistic must match — an external mean never compares with a personal P80', () => {
    const base = { metric: 'carry' as const, basis: 'premium' as const, venue: 'range' as const, club: 'driver', loftDeg: 10.5 };
    const verdict = referenceRecordCompatibility(driverMeanCarryCourse, { ...base, statistic: 'p80' });
    expect(verdict.compatible).toBe(false);
    expect(verdict.reasons.join(' ')).toContain('statistic mismatch');
    // 'other' (undefined statistic) never matches
    expect(
      referenceRecordCompatibility({ ...driverMeanCarryCourse, statistic: 'other' }, { ...base, statistic: 'other' }).compatible,
    ).toBe(false);
  });

  it('preserves the flat/unadjusted basis and enforces it in compatibility', () => {
    const flatRecord: BenchmarkReferenceRecord = { ...driverMeanCarryCourse, basis: 'premium-flat' };
    const base = { metric: 'carry' as const, statistic: 'mean' as const, venue: 'range' as const, club: 'driver', loftDeg: 10.5 };
    // flat reference vs unadjusted measurement: never mixed
    expect(
      referenceRecordCompatibility(flatRecord, { ...base, basis: 'premium' }).compatible,
    ).toBe(false);
    expect(
      referenceRecordCompatibility(flatRecord, { ...base, basis: 'premium-flat' }).compatible,
    ).toBe(true);
  });

  it('rejects a unit that does not match the metric, in records and in the local file', () => {
    const wrongUnit: BenchmarkReferenceRecord = { ...driverMeanCarryCourse, unit: 'deg' };
    const base = { metric: 'carry' as const, statistic: 'mean' as const, basis: 'premium' as const, venue: 'range' as const, club: 'driver', loftDeg: 10.5 };
    const verdict = referenceRecordCompatibility(wrongUnit, base);
    expect(verdict.compatible).toBe(false);
    expect(verdict.reasons.join(' ')).toContain('unit mismatch');
    const file = {
      formatVersion: 1,
      kind: 'shotwise-private-references',
      records: [
        {
          club: '7i',
          metric: 'carry',
          statistic: 'mean',
          value: 142,
          unit: 'deg',
          basis: 'premium-flat',
          venue: 'range',
          source: 'local-import',
          recordedAt: '2026-11-20',
        },
      ],
    };
    const parsed = parseLocalReferenceFile(file);
    expect(parsed.ok).toBe(false);
    expect(parsed.problems.join(' ')).toContain('unit must match the metric');
  });

  it('ball basis, venue, normalization and loft mismatches are all reported', () => {
    const base = { metric: 'carry' as const, statistic: 'mean' as const, club: 'driver', loftDeg: 10.5, venue: 'range' as const };
    expect(
      referenceRecordCompatibility(driverMeanCarryCourse, { ...base, basis: 'range' }).compatible,
    ).toBe(false); // premium-ball record vs range basis
    expect(
      referenceRecordCompatibility(driverMeanCarryCourse, { ...base, basis: 'premium', venue: 'course' }).compatible,
    ).toBe(false); // course record vs range measurement
    expect(
      referenceRecordCompatibility(
        { ...driverMeanCarryCourse, normalization: 'normalized:20C-1013hPa-calm' },
        { ...base, basis: 'premium' },
      ).compatible,
    ).toBe(false);
    expect(
      referenceRecordCompatibility(driverMeanCarryCourse, { ...base, basis: 'premium', loftDeg: 9 }).compatible,
    ).toBe(false); // loft difference visible
    expect(
      referenceRecordCompatibility({ ...driverMeanCarryCourse, ballBasis: 'unknown' }, { ...base, basis: 'premium' }).compatible,
    ).toBe(false);
  });

  it('compareWithExternalRecord returns a delta only when compatible', () => {
    const base = { metric: 'carry' as const, statistic: 'mean' as const, basis: 'premium' as const, venue: 'range' as const, club: 'driver', loftDeg: 10.5 };
    const ok = compareWithExternalRecord(driverMeanCarryCourse, 235, base);
    expect(ok.compatible).toBe(true);
    expect(ok.delta).toBe(5);
    const bad = compareWithExternalRecord(driverMeanCarryCourse, 235, { ...base, statistic: 'p80' });
    expect(bad.compatible).toBe(false);
    expect(bad.delta).toBeNull();
    expect(compareWithExternalRecord(driverMeanCarryCourse, null, base).delta).toBeNull();
  });

  it('coverage lists only metric kinds that actually have records — missing categories stay unavailable', () => {
    expect(benchmarkCoverageForClub('driver')).toEqual([]);
    expect(benchmarkRecordsForClub('7i')).toEqual([]);
    const records = [driverMeanCarryCourse];
    expect(benchmarkCoverageForClub('driver', records)).toEqual(['carry']);
    expect(benchmarkCoverageForClub('7i', records)).toEqual([]); // club-specific record does not cover 7i
    const clubLess: BenchmarkReferenceRecord = { ...driverMeanCarryCourse, club: undefined };
    expect(benchmarkCoverageForClub('7i', [clubLess])).toEqual([]); // missing identity cannot establish numerical coverage
    expect(benchmarkCoverageForClub('?', records)).toEqual([]);
  });

  it('parses and rejects the private local reference-file format', () => {
    const good = {
      formatVersion: 1,
      kind: 'shotwise-private-references',
      note: 'fitting session 2026-11',
      records: [
        {
          club: '7i',
          metric: 'carry',
          statistic: 'mean',
          value: 142,
          unit: 'm',
          basis: 'premium-flat',
          venue: 'range',
          source: 'fitting' as never,
          recordedAt: '2026-11-20',
        },
      ],
    };
    // 'fitting' is a personal-source enum value; the file format allows user-entered/local-import
    const fixed = { ...good, records: [{ ...good.records[0], source: 'local-import' }] };
    const parsed = parseLocalReferenceFile(fixed);
    expect(parsed.ok).toBe(true);
    expect(parsed.file?.records).toHaveLength(1);
    const asRecord = localRecordAsReference(parsed.file!.records[0]!);
    expect(asRecord.source).toBe('private-user');
    expect(asRecord.ballBasis).toBe('premium-ball');
    expect(asRecord.metric).toBe('carry');
    // Legacy files lack permission, population and atmospheric metadata.
    expect(asRecord.normalization).toBe('unknown');
    expect(asRecord.basis).toBe('premium-flat');
    expect(
      referenceRecordCompatibility(asRecord, {
        metric: 'carry',
        statistic: 'mean',
        basis: 'premium-flat',
        venue: 'range',
        club: '7i',
      }).compatible,
    ).toBe(false);
    // …but never against the unadjusted premium basis
    expect(
      referenceRecordCompatibility(asRecord, {
        metric: 'carry',
        statistic: 'mean',
        basis: 'premium',
        venue: 'range',
        club: '7i',
      }).compatible,
    ).toBe(false);
    expect(parseLocalReferenceFile({ formatVersion: 2 }).ok).toBe(false);
    expect(parseLocalReferenceFile({ ...fixed, records: [{ ...fixed.records[0], value: -3 }] }).ok).toBe(false);
  });
});
