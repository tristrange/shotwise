import { describe, expect, it } from 'vitest';
import {
  CALM_WIND,
  GOLF_BALL,
  modelDifferenceCorrection,
  simulateFlight,
  type BallModel,
} from './ballFlight';
import { airDensity, referenceAirDensityKgM3 } from './environment';

// Vacuum model for analytic checks.
const VACUUM: BallModel = {
  massKg: GOLF_BALL.massKg,
  radiusM: GOLF_BALL.radiusM,
  cd: 0,
  clSlope: 0,
  clMax: 0,
  spinDecayTauS: 1e9,
};

const DRIVER = {
  speedMs: 70,
  launchAngleDeg: 11,
  launchDirectionDeg: 0,
  spinRpm: 2500,
};

describe('ball flight integrator', () => {
  it('matches the vacuum projectile range v²·sin(2θ)/g when aero is off', () => {
    const r = simulateFlight(DRIVER, 1.2, CALM_WIND, VACUUM);
    const expected = (70 ** 2 * Math.sin((2 * 11 * Math.PI) / 180)) / 9.80665;
    expect(r.carryM).toBeCloseTo(expected, 0);
    expect(r.apexM).toBeCloseTo((70 * Math.sin((11 * Math.PI) / 180)) ** 2 / (2 * 9.80665), 1);
  });

  it('produces a plausible driver carry in the reference atmosphere, calm', () => {
    const r = simulateFlight(DRIVER, referenceAirDensityKgM3());
    // Published driver carries for ~250 kph ball speed are ~240-270 m.
    expect(r.carryM).toBeGreaterThan(225);
    expect(r.carryM).toBeLessThan(270);
    expect(r.apexM).toBeGreaterThan(25);
    expect(r.flightTimeS).toBeGreaterThan(5);
    expect(r.lateralM).toBeCloseTo(0, 6);
  });

  it('headwind shortens carry, tailwind lengthens it, crosswind moves laterally', () => {
    const rho = referenceAirDensityKgM3();
    const calm = simulateFlight(DRIVER, rho);
    const head = simulateFlight(DRIVER, rho, { ...CALM_WIND, downrangeMs: -8 });
    const tail = simulateFlight(DRIVER, rho, { ...CALM_WIND, downrangeMs: 8 });
    const cross = simulateFlight(DRIVER, rho, { ...CALM_WIND, crossMs: 8 });
    expect(head.carryM).toBeLessThan(calm.carryM - 5);
    expect(tail.carryM).toBeGreaterThan(calm.carryM + 5);
    expect(cross.lateralM).toBeGreaterThan(3);
    expect(cross.carryM).toBeLessThan(calm.carryM); // drag rises with airspeed
  });

  it('cold dense air shortens carry relative to warm air', () => {
    const cold = airDensity({ tempC: 0, surfacePressureHpa: 1030, relativeHumidityPct: 50 }).densityKgM3;
    const warm = airDensity({ tempC: 30, surfacePressureHpa: 1000, relativeHumidityPct: 30 }).densityKgM3;
    expect(cold).toBeGreaterThan(warm);
    const rCold = simulateFlight(DRIVER, cold);
    const rWarm = simulateFlight(DRIVER, warm);
    expect(rCold.carryM).toBeLessThan(rWarm.carryM);
    // Order of magnitude: a few metres for a ~5 % density change — NOT 5 % of carry.
    expect(rWarm.carryM - rCold.carryM).toBeLessThan(rWarm.carryM * 0.05);
  });

  it('more spin increases carry (up to a point) via lift', () => {
    const rho = referenceAirDensityKgM3();
    const low = simulateFlight({ ...DRIVER, spinRpm: 1200 }, rho);
    const high = simulateFlight({ ...DRIVER, spinRpm: 3500 }, rho);
    expect(high.carryM).toBeGreaterThan(low.carryM);
  });
});

describe('model-difference correction', () => {
  it('reduces to the simulated reference carry when the measurement equals the simulated actual', () => {
    const rho = referenceAirDensityKgM3();
    const actual = simulateFlight(DRIVER, airDensity({ tempC: 2, surfacePressureHpa: 1035, relativeHumidityPct: 90 }).densityKgM3, { downrangeMs: -6, crossMs: 0, upMs: 0 });
    const result = modelDifferenceCorrection({
      measuredCarryM: actual.carryM,
      launch: DRIVER,
      actualDensityKgM3: airDensity({ tempC: 2, surfacePressureHpa: 1035, relativeHumidityPct: 90 }).densityKgM3,
      referenceDensityKgM3: rho,
      actualWind: { downrangeMs: -6, crossMs: 0, upMs: 0 },
    });
    expect(result.simulatedActualCarryM).toBeCloseTo(actual.carryM, 6);
    expect(result.normalizedCarryM).toBeCloseTo(result.simulatedReferenceCarryM, 6);
    // Headwind + cold dense air => reference carry is longer than actual.
    expect(result.normalizedCarryM).toBeGreaterThan(actual.carryM);
  });
});
