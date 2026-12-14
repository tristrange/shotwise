import { describe, expect, it } from 'vitest';
import {
  CALM_WIND,
  GOLF_BALL,
  simulateFlight,
} from './ballFlight';
import { airDensity, referenceAirDensityKgM3 } from './environment';
import {
  runInverseStudy,
  retainedSpinRange,
  type InverseObservation,
} from './inverseModel';

const REF = referenceAirDensityKgM3();
const ACTUAL_DENSITY = airDensity({
  tempC: 2,
  surfacePressureHpa: 1035,
  relativeHumidityPct: 90,
}).densityKgM3;
const HEADWIND = { downrangeMs: -8, crossMs: 0, upMs: 0 };

const LAUNCH = {
  speedMs: 70,
  launchAngleDeg: 11,
  launchDirectionDeg: 0,
};

// Small grid keeps the test fast; the full grid is exercised by the script.
const TEST_GRID = {
  spinMinRpm: 1500,
  spinMaxRpm: 4500,
  spinStepRpm: 250,
  cds: [0.18, 0.21, 0.27, 0.35],
  clSlopes: [2.0, 2.75, 3.5],
  spinDecayTauS: [2.0, 2.5, 4.0],
  dtS: 0.004,
};

function observationFor(
  spinRpm: number,
  model = GOLF_BALL,
): InverseObservation {
  const flight = simulateFlight(
    { ...LAUNCH, spinRpm },
    { densityKgM3: ACTUAL_DENSITY, wind: HEADWIND, model },
  );
  return { ...LAUNCH, carryM: flight.carryM, apexM: flight.apexM };
}

describe('runInverseStudy', () => {
  it('narrows the correction range dramatically when conditioning on carry+apex', () => {
    const obs = observationFor(2500);
    const result = runInverseStudy(obs, { densityKgM3: ACTUAL_DENSITY, wind: HEADWIND }, TEST_GRID);
    expect(result.gridSize).toBe(13 * 4 * 3 * 3);
    expect(result.retained.length).toBeGreaterThan(0);
    expect(result.correction).not.toBeNull();
    // Unconditional range is tens of metres wide; retained range is ~metres.
    expect(result.unconditional.max - result.unconditional.min).toBeGreaterThan(30);
    expect(result.correction!.max - result.correction!.min).toBeLessThan(5);
    // The truth's own correction lies inside the retained range.
    const truth = simulateFlight(
      { ...LAUNCH, spinRpm: 2500 },
      { densityKgM3: REF, wind: CALM_WIND },
    );
    const truthCorrection =
      truth.carryM - simulateFlight({ ...LAUNCH, spinRpm: 2500 }, { densityKgM3: ACTUAL_DENSITY, wind: HEADWIND }).carryM;
    expect(truthCorrection).toBeGreaterThanOrEqual(result.correction!.min - 1e-9);
    expect(truthCorrection).toBeLessThanOrEqual(result.correction!.max + 1e-9);
  });

  it('conditions on carry only (wider range) when apex is null, with a withhold note', () => {
    const obs = observationFor(2500);
    const withApex = runInverseStudy(obs, { densityKgM3: ACTUAL_DENSITY, wind: HEADWIND }, TEST_GRID);
    const carryOnly = runInverseStudy(
      { ...obs, apexM: null },
      { densityKgM3: ACTUAL_DENSITY, wind: HEADWIND },
      TEST_GRID,
    );
    expect(carryOnly.withholdReasons.some((r) => r.includes('apex'))).toBe(true);
    expect(carryOnly.retained.length).toBeGreaterThan(withApex.retained.length);
    expect(
      carryOnly.correction!.max - carryOnly.correction!.min,
    ).toBeGreaterThan(withApex.correction!.max - withApex.correction!.min);
  });

  it('returns an empty retained set with a withhold reason when no candidate fits (misspecified truth)', () => {
    const obs = observationFor(2500, { ...GOLF_BALL, cd: 0.45 }); // outside the grid
    const result = runInverseStudy(obs, { densityKgM3: ACTUAL_DENSITY, wind: HEADWIND }, TEST_GRID);
    expect(result.retained).toHaveLength(0);
    expect(result.correction).toBeNull();
    expect(result.withholdReasons.some((r) => r.includes('no candidate model'))).toBe(true);
    expect(retainedSpinRange(result)).toBeNull();
  });

  it('retains the true spin as one of the compatible spins (equifinality: not unique)', () => {
    const obs = observationFor(2500);
    const result = runInverseStudy(obs, { densityKgM3: ACTUAL_DENSITY, wind: HEADWIND }, TEST_GRID);
    const spinRange = retainedSpinRange(result)!;
    expect(spinRange.min).toBeLessThanOrEqual(2500);
    expect(spinRange.max).toBeGreaterThanOrEqual(2500);
    // …but the retained spin set is not a single point — parameters stay
    // non-identifiable even though the correction is tightly constrained.
    expect(result.retained.length).toBeGreaterThan(1);
  });
});

it('rejects invalid grids, incomplete wind and excessive integration work before searching', () => {
  const obs = observationFor(2500);
  const actual = { densityKgM3: REF, wind: HEADWIND };
  for (const grid of [
    { spinStepRpm: 0 },
    { spinStepRpm: -1 },
    { spinStepRpm: 1e-14 },
    { spinMaxRpm: Infinity },
    { spinMinRpm: 9999 },
    { cds: [] },
    { clSlopes: [NaN] },
    { tolCarryM: -1 },
    { tolApexM: Infinity },
    { spinDecayTauS: [0.0001] },
    { dtS: 0.0001 },
    { spinStepRpm: 1 },
  ]) {
    expect(() => runInverseStudy(obs, actual, grid)).toThrow(RangeError);
  }
  expect(() => runInverseStudy({ ...obs, carryM: NaN }, actual)).toThrow(
    RangeError,
  );
  expect(() =>
    runInverseStudy(obs, { ...actual, wind: { ...HEADWIND, crossMs: NaN } }),
  ).toThrow(RangeError);
});
