import { describe, expect, it } from 'vitest';
import {
  buildLandingModel,
  resampleLandings,
  type LandingObservation,
} from './prediction';

function shot(overrides: Partial<LandingObservation> = {}): LandingObservation {
  return {
    id: 'a',
    clubId: 'current-7i',
    visitId: 'visit-1',
    basis: 'synthetic',
    intent: 'confirmed-full',
    contact: 'typical',
    excluded: false,
    forwardM: 148,
    rightM: -3,
    ...overrides,
  };
}

const sample = [
  ...Array.from({ length: 20 }, (_, i) => shot({ id: `a${i}` })),
  ...Array.from({ length: 5 }, (_, i) =>
    shot({ id: `b${i}`, visitId: 'visit-2', forwardM: 121, rightM: -17 }),
  ),
  ...Array.from({ length: 5 }, (_, i) =>
    shot({
      id: `c${i}`,
      visitId: 'visit-3',
      forwardM: 51,
      rightM: 24,
      contact: 'mishit',
    }),
  ),
];
const request = { clubId: 'current-7i', basis: 'synthetic' } as const;

describe('landing population', () => {
  it('rejects conflicting copies of a shot in either order', () => {
    const original = shot({ id: 'replicate' });
    const conflict = { ...original, forwardM: 200 };
    for (const copies of [
      [original, conflict],
      [conflict, original],
    ]) {
      expect(() => buildLandingModel([...sample, ...copies], request)).toThrow(
        RangeError,
      );
    }
  });

  it('counts exact duplicates once and reports uncertain contact without dropping it', () => {
    const original = shot({ id: 'replicate', contact: 'uncertain' });
    expect(
      buildLandingModel([...sample, original, { ...original }], request),
    ).toMatchObject({
      kind: 'available',
      evidence: { paired: 31, used: 31, usedUncertainContact: 1 },
    });
  });

  it('requires 30 pairs from qualifying dates and assigns no mass to a sparse visit', () => {
    const sparse = Array.from({ length: 4 }, (_, i) =>
      shot({ id: `d${i}`, visitId: 'sparse' }),
    );
    const below = sample.filter(({ id }) => id !== 'a0');
    expect(buildLandingModel([...below, ...sparse], request)).toMatchObject({
      kind: 'withheld',
      evidence: { paired: 33, used: 29, pairedVisits: 4, qualifyingVisits: 3 },
    });
    const result = buildLandingModel([...sample, ...sparse], request);
    expect(result).toMatchObject({
      kind: 'available',
      evidence: { paired: 34, used: 30, pairedVisits: 4, qualifyingVisits: 3 },
    });
    if (result.kind !== 'available')
      throw new Error('Expected available model');
    expect(result.landings.some(({ visitId }) => visitId === 'sparse')).toBe(
      false,
    );
  });

  it('gives visits equal mass and retains the short, wide mishit cluster', () => {
    const model = buildLandingModel(sample, request);
    expect(model.kind).toBe('available');
    if (model.kind !== 'available') return;
    expect(model.evidence.paired).toBe(30);
    expect(
      model.landings
        .filter((p) => p.forwardM === 51)
        .reduce((sum, p) => sum + p.weight, 0),
    ).toBeCloseTo(1 / 3);
    expect(
      model.landings.every((p) => p.forwardM !== 51 || p.rightM === 24),
    ).toBe(true);
  });

  it('abstains when missing coordinates, unresolved intent or a replacement club leave too little evidence', () => {
    const extra = [
      shot({ id: 'missing', rightM: null }),
      shot({ id: 'zero', rightM: 0 }),
      shot({ id: 'wrong-basis', basis: 'range' }),
      shot({ id: 'unverified', basis: 'unverified' }),
      shot({ id: 'unknown', intent: 'unknown' }),
      shot({ id: 'partial', intent: 'partial' }),
      shot({ id: 'auto', intent: 'assessed-full' }),
      shot({ id: 'excluded', excluded: true }),
      shot({ id: 'old-equipment', clubId: 'retired-7i' }),
    ];
    expect(buildLandingModel(extra, request)).toMatchObject({
      kind: 'withheld',
      evidence: {
        clubRows: 8,
        paired: 1,
        missingPair: 1,
        incompatibleBasis: 2,
        unknownIntent: 1,
        assessedFull: 1,
        partial: 1,
        excluded: 1,
      },
    });
  });

  it('counts explicit zero and withholds when most observations come from two visits', () => {
    const input = sample.map((row) => ({
      ...row,
      rightM: 0,
      visitId: row.visitId === 'visit-3' ? 'visit-2' : row.visitId,
    }));
    expect(buildLandingModel(input, request)).toMatchObject({
      kind: 'withheld',
      evidence: { paired: 30, qualifyingVisits: 2 },
    });
  });

  it('retains a finite extreme without moving or smoothing the rest', () => {
    const extreme = shot({ id: 'a20', forwardM: 310 });
    const model = buildLandingModel([...sample, extreme], request);
    if (model.kind !== 'available') throw new Error('Expected available model');
    expect(
      model.landings.find((point) => point.forwardM === 310)?.weight,
    ).toBeCloseTo(1 / 63);
    expect(
      model.landings.filter((point) => point.forwardM === 148),
    ).toHaveLength(20);
  });

  it('replays paired bootstrap draws with the same seed across input permutations', () => {
    const first = buildLandingModel(sample, request);
    const second = buildLandingModel([...sample].reverse(), request);
    if (first.kind !== 'available' || second.kind !== 'available')
      throw new Error('Expected available models');
    const draws = resampleLandings(first, 90, 43);
    expect(draws).toEqual(resampleLandings(second, 90, 43));
    expect(
      new Set(draws.map(({ forwardM, rightM }) => `${forwardM}:${rightM}`)),
    ).toEqual(new Set(['148:-3', '121:-17', '51:24']));
  });
});
