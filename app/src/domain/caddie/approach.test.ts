import { describe, expect, it } from 'vitest';
import {
  containsPoint,
  evaluateApproach,
  optimizeApproach,
  type Approach,
  type Point,
} from './approach';
import type { AvailableLandingModel, WeightedLanding } from './prediction';

const origin = { x: 0, y: 0 };
function box(x1: number, x2: number, y1: number, y2: number): Point[] {
  return [
    { x: x1, y: y1 },
    { x: x2, y: y1 },
    { x: x2, y: y2 },
    { x: x1, y: y2 },
  ];
}
const hole: Approach = {
  player: origin,
  centre: { x: 0, y: 100 },
  green: box(-5, 5, 95, 105),
  hazards: [
    { kind: 'water', ring: box(5, 20, 85, 110) },
    { kind: 'bunker', ring: box(2, 8, 94, 110) },
  ],
};
function model(
  clubId: string,
  landings: [WeightedLanding, ...WeightedLanding[]],
): AvailableLandingModel {
  return {
    kind: 'available',
    basis: 'synthetic',
    clubId,
    landings,
    evidence: {
      clubRows: 30,
      excluded: 0,
      partial: 0,
      unknownIntent: 0,
      assessedFull: 0,
      incompatibleBasis: 0,
      missingPair: 0,
      paired: 30,
      pairedVisits: 3,
      used: 30,
      qualifyingVisits: 3,
      usedMishits: 0,
      usedUncertainContact: 0,
    },
  };
}
const landing = (
  forwardM: number,
  rightM: number,
  weight = 1,
): WeightedLanding => ({
  forwardM,
  rightM,
  weight,
  visitId: 'v1',
});

describe('virtual approach', () => {
  it('rotates both shot axes and translates by the player position', () => {
    const east = { ...hole, player: { x: 4, y: 9 } };
    const result = evaluateApproach(
      east,
      { x: 14, y: 9 },
      model('7i', [landing(100, 8)]),
    );
    expect(result.markers[0]?.point).toEqual({ x: 104, y: 1 });
  });

  it('includes polygon edges and vertices and handles concavity and closed rings', () => {
    const ring = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 4 },
      { x: 2, y: 2 },
      { x: 0, y: 4 },
      origin,
    ];
    expect(containsPoint(ring, { x: 0, y: 0 })).toBe(true);
    expect(containsPoint(ring, { x: 3, y: 3 })).toBe(true);
    expect(containsPoint(ring, { x: 2, y: 3 })).toBe(false);
    expect(containsPoint(ring, { x: 2, y: 1 })).toBe(true);
  });

  it('assigns each first-landing marker once with water > bunker > green precedence', () => {
    const result = evaluateApproach(
      hole,
      hole.centre,
      model('7i', [
        landing(100, 5, 0.1),
        landing(100, 2, 0.2),
        landing(100, 0, 0.4),
        landing(60, 0, 0.3),
      ]),
    );
    expect(result.markers.map(({ outcome }) => outcome)).toEqual([
      'water',
      'bunker',
      'green',
      'other',
    ]);
    expect(result.frequencies).toEqual({
      green: 0.4,
      water: 0.1,
      bunker: 0.2,
      other: 0.3,
      unknown: 0,
      'out-of-bounds': 0,
    });
    expect(
      Object.values(result.frequencies).reduce((sum, p) => sum + p),
    ).toBeCloseTo(1);
  });

  it('requires a distinct aim and player position', () => {
    expect(() =>
      evaluateApproach(hole, origin, model('7i', [landing(100, 0)])),
    ).toThrow(RangeError);
  });

  it('withholds a strategy when there are no clubs or no aims', () => {
    const objective = { kind: 'green' } as const;
    const models = [model('7i', [landing(100, 0)])];
    expect(optimizeApproach({ hole, models, aims: [], objective })).toBeNull();
    expect(
      optimizeApproach({ hole, models: [], aims: [hole.centre], objective }),
    ).toBeNull();
  });

  it('minimizes mean remaining distance and resolves exact ties by club ID', () => {
    const long = model('7i', [landing(106, 0)]);
    const near = model('8i', [landing(104, 0)]);
    const tied = { ...near, clubId: '9i' };
    const search = {
      hole,
      aims: [hole.centre],
      objective: { kind: 'distance' },
    } as const;
    expect(
      optimizeApproach({ ...search, models: [long, tied, near] }),
    ).toMatchObject({ clubId: '8i', meanDistanceM: 4 });
    expect(
      optimizeApproach({ ...search, models: [near, tied, long] }),
    ).toMatchObject({ clubId: '8i', meanDistanceM: 4 });
  });

  it('refuses to rank clubs across incompatible landing bases or protocols', () => {
    const sample = model('7i', [landing(100, 0)]);
    const measured: AvailableLandingModel = {
      ...sample,
      basis: 'range',
      protocolId: 'target',
    };
    const search = {
      hole,
      aims: [hole.centre],
      objective: { kind: 'green' } as const,
    };
    expect(() =>
      optimizeApproach({ ...search, models: [sample, measured] }),
    ).toThrow(RangeError);
    expect(() =>
      optimizeApproach({
        ...search,
        models: [measured, { ...measured, protocolId: 'bay' }],
      }),
    ).toThrow(RangeError);
  });

  it('compares club and aim jointly and finds analytically distinct objective winners', () => {
    const models = [
      model('7i', [landing(100, 10, 0.75), landing(100, 26, 0.25)]),
      model('9i', [landing(80, 0)]),
    ];
    const aims = [{ x: -10, y: 100 }, hole.centre];
    const green = optimizeApproach({
      hole,
      models,
      aims,
      objective: { kind: 'green' },
    });
    expect(green).toMatchObject({
      clubId: '7i',
      aim: aims[0],
      frequencies: { green: 0.75, water: 0.25 },
    });
    const water = optimizeApproach({
      hole,
      models,
      aims,
      objective: { kind: 'water' },
    });
    expect(water).toMatchObject({
      clubId: '9i',
      aim: hole.centre,
      frequencies: { water: 0, other: 1 },
    });
    const weighted = optimizeApproach({
      hole,
      models,
      aims,
      objective: {
        kind: 'weighted',
        costs: { green: 0, other: 1, bunker: 2, water: 8 },
      },
    });
    expect(weighted?.clubId).toBe('9i');
    expect(
      optimizeApproach({
        hole,
        models: [...models].reverse(),
        aims: [...aims].reverse(),
        objective: { kind: 'green' },
      }),
    ).toEqual(green);
  });
});

describe('mapped approach', () => {
  it('counts disjoint water, unresolved overlaps, holes and unmapped landings', () => {
    const mapped: Approach = {
      player: origin,
      centre: { x: 0, y: 100 },
      surfaces: [
        {
          id: 'green',
          kind: 'green',
          polygons: [{ outer: box(-10, 10, 95, 110), holes: [] }],
        },
        {
          id: 'water',
          kind: 'water',
          polygons: [
            { outer: box(5, 25, 92, 111), holes: [box(12, 18, 98, 102)] },
            { outer: box(-20, -10, 90, 110), holes: [] },
          ],
        },
        {
          id: 'fairway',
          kind: 'fairway',
          polygons: [{ outer: box(-40, 40, 40, 85), holes: [] }],
        },
      ],
    };
    const result = evaluateApproach(
      mapped,
      mapped.centre,
      model('7i', [
        landing(100, 0),
        landing(100, 7),
        landing(100, 15),
        landing(100, 19),
        landing(100, -15),
        landing(70, 0),
        landing(20, 0),
      ]),
    );
    expect(result.markers.map(({ outcome }) => outcome)).toEqual([
      'green',
      'unknown',
      'unknown',
      'water',
      'water',
      'other',
      'unknown',
    ]);
    expect(result.frequencies.unknown).toBeCloseTo(3 / 7);
  });
});
