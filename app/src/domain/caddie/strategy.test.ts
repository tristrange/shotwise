import { describe, expect, it } from 'vitest';
import {
  demoModels,
  DEFAULT_SCENARIO,
  makeApproach,
} from '../../caddie/scenario';
import { prepareCandidateEvaluation, type Candidate } from './approach';
import {
  compareStrategies,
  paretoStrategies,
  searchStrategies,
  severeFrequency,
  visitSensitivity,
} from './strategy';

const hole = makeApproach(DEFAULT_SCENARIO);
const models = demoModels();
const [base] = prepareCandidateEvaluation(hole, models)([hole.centre]);
if (!base) throw new Error('Expected a demo action');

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
