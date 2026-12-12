import { describe, expect, it } from 'vitest';
import {
  demoModels,
  DEFAULT_SCENARIO,
  makeApproach,
} from '../../caddie/scenario';
import { prepareCandidateEvaluation, type Candidate } from './approach';
import {
  aimAtOffset,
  compareStrategies,
  paretoStrategies,
  searchStrategies,
  severeFrequency,
  visitSensitivity,
} from './strategy';

const hole = makeApproach(DEFAULT_SCENARIO);
const models = demoModels();
const [demoAction] = prepareCandidateEvaluation(hole, models)([hole.centre]);
if (!demoAction) throw new Error('Expected a demo action');
const base = demoAction;

function candidate(
  clubId: string,
  green: number,
  water: number,
  meanDistanceM: number,
): Candidate {
  return {
    ...base,
    clubId,
    frequencies: {
      ...base.frequencies,
      green,
      water,
      other: 1 - green - water,
      bunker: 0,
    },
    meanDistanceM,
  };
}

describe('strategy preferences', () => {
  const high = candidate('5i', 0.8, 0.2, 10);
  const mid = candidate('7i', 0.6, 0.1, 15);
  const safe = candidate('9i', 0.3, 0, 20);
  const dominated = candidate('8i', 0.59, 0.11, 16);

  it('keeps real trade-offs and excludes strictly dominated actions', () => {
    expect(paretoStrategies([dominated, safe, high, mid])).toEqual([
      safe,
      high,
      mid,
    ]);
  });

  it('selects the most green from a progressively tighter severe-exposure limit', () => {
    const choices = [dominated, safe, high, mid];
    const recommendations = [0, 25, 50, 75, 100].map(
      (preference) => compareStrategies(choices, preference)?.recommended,
    );
    expect(recommendations.map((row) => row?.clubId)).toEqual([
      '5i',
      '7i',
      '7i',
      '9i',
      '9i',
    ]);
    expect(
      recommendations.flatMap((row) => (row ? [severeFrequency(row)] : [])),
    ).toEqual([0.2, 0.1, 0.1, 0, 0]);
  });

  it('clusters near-identical actions and breaks ties deterministically', () => {
    const nearby = { ...high, aim: { x: 1, y: high.aim.y } };
    expect(compareStrategies([nearby, high], 0)?.alternatives).toHaveLength(0);
    expect(compareStrategies([nearby, high, safe], 50)).toEqual(
      compareStrategies([safe, high, nearby], 50),
    );
  });

  it('reports whole-visit omission and withholds after a three-visit fit', () => {
    const search = searchStrategies(hole, models);
    const action = compareStrategies(search.front, 50)?.recommended;
    if (!action) throw new Error('Expected a recommendation');
    expect(
      visitSensitivity(hole, models, search.aims, action, 50),
    ).toMatchObject({
      kind: 'available',
      omissions: Array.from({ length: 4 }, (_, i) => ({ visitId: String(i) })),
    });
    const sparse = models.flatMap((row) => {
      const [first, ...rest] = row.landings.filter(
        ({ visitId }) => visitId !== '0',
      );
      return first
        ? [{ ...row, landings: [first, ...rest] satisfies typeof row.landings }]
        : [];
    });
    expect(visitSensitivity(hole, sparse, search.aims, action, 50).kind).toBe(
      'withheld',
    );
  });
});

describe('adaptive aim search', () => {
  it.each([
    DEFAULT_SCENARIO,
    { ...DEFAULT_SCENARIO, distance: 120, width: 16, depth: 12, playerX: -16 },
    { ...DEFAULT_SCENARIO, distance: 152, width: 16, depth: 20, playerX: 12 },
    { ...DEFAULT_SCENARIO, distance: 161, width: 23, depth: 18, playerX: 16 },
  ])(
    'compares coarse and refined search with a 5 cm reference ($distance m)',
    (setup) => {
      const hole = makeApproach(setup);
      const evaluate = prepareCandidateEvaluation(hole, models);
      const grid = evaluate(
        Array.from({ length: 49 }, (_, i) => aimAtOffset(hole, i - 24)),
      );
      const ref = evaluate(
        Array.from({ length: 961 }, (_, i) => aimAtOffset(hole, i / 20 - 24)),
      );
      const adaptive = searchStrategies(hole, models);
      const mostGreen = (set: readonly Candidate[]) =>
        set.reduce((best, row) => Math.max(best, row.frequencies.green), 0);
      const leastSevere = (set: readonly Candidate[]) =>
        set.reduce((best, row) => Math.min(best, severeFrequency(row)), 1);
      const closest = (set: readonly Candidate[]) =>
        set.reduce((best, row) => Math.min(best, row.meanDistanceM), Infinity);
      expect(adaptive.aims.length).toBeLessThan(110);
      expect(mostGreen(adaptive.candidates)).toBeGreaterThanOrEqual(
        mostGreen(grid),
      );
      expect(
        mostGreen(ref) - mostGreen(adaptive.candidates),
      ).toBeLessThanOrEqual(1 / 96 + 1e-10);
      expect(
        leastSevere(adaptive.candidates) - leastSevere(ref),
      ).toBeLessThanOrEqual(1 / 96 + 1e-10);
      expect(closest(adaptive.candidates) - closest(ref)).toBeLessThan(0.01);
      if (setup.distance === 120)
        expect(mostGreen(adaptive.candidates)).toBeGreaterThan(mostGreen(grid));
    },
  );
});

describe('unknown-terrain constraint', () => {
  const withUnknown = (
    clubId: string,
    green: number,
    severe: number,
    unknown: number,
    meanDistanceM: number,
  ): Candidate => ({
    ...base,
    clubId,
    frequencies: {
      ...base.frequencies,
      green,
      water: severe,
      'out-of-bounds': 0,
      bunker: 0,
      unknown,
      other: Math.max(0, 1 - green - severe - unknown),
    },
    meanDistanceM,
  });

  it('does not let a conservative strategy shift risk into unmapped terrain', () => {
    // All three stay on the Pareto front: more green costs more unknown.
    const aggressive = withUnknown('5i', 0.8, 0.2, 0.9, 10);
    const greenish = withUnknown('7i', 0.7, 0, 0.8, 12);
    const safeUnknown = withUnknown('9i', 0.6, 0, 0.1, 14);
    const front = paretoStrategies([aggressive, greenish, safeUnknown]);
    expect(front).toHaveLength(3);
    const conservative = compareStrategies(front, 100);
    // Severe limit 0 leaves greenish and safeUnknown; the unknown limit at
    // preference 100 is the front minimum (0.1), so greenish (0.8) is
    // rejected instead of shifting risk into unmapped areas.
    expect(conservative?.recommended.clubId).toBe('9i');
    expect(conservative?.unknownLimit).toBeCloseTo(0.1, 10);
    expect(conservative?.exposureLimit).toBeCloseTo(0, 10);
    // Aggressive preference still allows the most-green action.
    expect(compareStrategies(front, 0)?.recommended.clubId).toBe('5i');
  });

  it('falls back to the least-unknown severe-feasible action when the unknown limit is infeasible', () => {
    const aggressive = withUnknown('5i', 0.8, 0.2, 0.1, 10);
    const greenish = withUnknown('7i', 0.7, 0, 0.9, 12);
    const safeUnknown = withUnknown('9i', 0.6, 0, 0.5, 14);
    const front = paretoStrategies([aggressive, greenish, safeUnknown]);
    expect(front).toHaveLength(3);
    const conservative = compareStrategies(front, 100);
    // Severe limit 0 leaves greenish and safeUnknown; the front's minimum
    // unknown (0.1) belongs to the severe-infeasible aggressive action, so no
    // severe-feasible action meets the unknown limit and the fallback picks the
    // least-unknown one (safeUnknown, 0.5) rather than greenish (0.9).
    expect(conservative?.recommended.clubId).toBe('9i');
    expect(conservative?.recommended.frequencies.unknown).toBeCloseTo(0.5, 10);
    // A2/D fix: the fallback is disclosed — the unknown-terrain limit is NOT
    // satisfied and must not be presented as satisfied.
    expect(conservative?.constraints.severeSatisfied).toBe(true);
    expect(conservative?.constraints.unknownSatisfied).toBe(false);
    expect(conservative?.constraints.violated).toEqual(['unknown-terrain limit']);
  });

  it('reports no violation when the recommended action satisfies both limits', () => {
    const aggressive = withUnknown('5i', 0.8, 0.2, 0.1, 10);
    const greenish = withUnknown('7i', 0.7, 0, 0.05, 12);
    const safeUnknown = withUnknown('9i', 0.6, 0, 0.02, 14);
    const front = paretoStrategies([aggressive, greenish, safeUnknown]);
    const comparison = compareStrategies(front, 50);
    expect(comparison?.constraints.violated).toEqual([]);
    expect(comparison?.constraints.severeSatisfied).toBe(true);
    expect(comparison?.constraints.unknownSatisfied).toBe(true);
  });

  it('reports the unknown limit alongside the severe limit', () => {
    const a = withUnknown('7i', 0.6, 0.1, 0.4, 15);
    const b = withUnknown('9i', 0.3, 0, 0.1, 20);
    const comparison = compareStrategies(paretoStrategies([a, b]), 50);
    expect(comparison?.unknownLimit).toBeCloseTo(0.1 + (0.4 - 0.1) * 0.5, 10);
    expect(comparison?.exposureLimit).toBeCloseTo(0.05, 10);
  });
});
