import { describe, expect, it } from 'vitest';
import {
  CALM_WIND,
  GOLF_BALL,
  MAX_DT_S,
  MAX_FLIGHT_TIME_S,
  MIN_DT_S,
  modelDifferenceCorrection,
  simulateFlight,
  simulateTrajectory,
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
    const r = simulateFlight(DRIVER, { densityKgM3: 1.2, wind: CALM_WIND, model: VACUUM });
    const expected = (70 ** 2 * Math.sin((2 * 11 * Math.PI) / 180)) / 9.80665;
    expect(r.carryM).toBeCloseTo(expected, 0);
    expect(r.apexM).toBeCloseTo((70 * Math.sin((11 * Math.PI) / 180)) ** 2 / (2 * 9.80665), 1);
  });

  it('produces a plausible driver carry in the reference atmosphere, calm', () => {
    const r = simulateFlight(DRIVER, { densityKgM3: referenceAirDensityKgM3() });
    // Published driver carries for ~250 kph ball speed are ~240-270 m.
    expect(r.carryM).toBeGreaterThan(225);
    expect(r.carryM).toBeLessThan(270);
    expect(r.apexM).toBeGreaterThan(25);
    expect(r.flightTimeS).toBeGreaterThan(5);
    expect(r.lateralM).toBeCloseTo(0, 6);
  });

  it('headwind shortens carry, tailwind lengthens it, crosswind moves laterally', () => {
    const rho = referenceAirDensityKgM3();
    const calm = simulateFlight(DRIVER, { densityKgM3: rho });
    const head = simulateFlight(DRIVER, { densityKgM3: rho, wind: { ...CALM_WIND, downrangeMs: -8 } });
    const tail = simulateFlight(DRIVER, { densityKgM3: rho, wind: { ...CALM_WIND, downrangeMs: 8 } });
    const cross = simulateFlight(DRIVER, { densityKgM3: rho, wind: { ...CALM_WIND, crossMs: 8 } });
    expect(head.carryM).toBeLessThan(calm.carryM - 5);
    expect(tail.carryM).toBeGreaterThan(calm.carryM + 5);
    expect(cross.lateralM).toBeGreaterThan(3);
    expect(cross.carryM).toBeLessThan(calm.carryM); // drag rises with airspeed
  });

  it('cold dense air shortens carry relative to warm air', () => {
    const cold = airDensity({ tempC: 0, surfacePressureHpa: 1030, relativeHumidityPct: 50 }).densityKgM3;
    const warm = airDensity({ tempC: 30, surfacePressureHpa: 1000, relativeHumidityPct: 30 }).densityKgM3;
    expect(cold).toBeGreaterThan(warm);
    const rCold = simulateFlight(DRIVER, { densityKgM3: cold });
    const rWarm = simulateFlight(DRIVER, { densityKgM3: warm });
    expect(rCold.carryM).toBeLessThan(rWarm.carryM);
    // Order of magnitude: a few metres for a ~5 % density change — NOT 5 % of carry.
    expect(rWarm.carryM - rCold.carryM).toBeLessThan(rWarm.carryM * 0.05);
  });

  it('more spin increases carry (up to a point) via lift', () => {
    const rho = referenceAirDensityKgM3();
    const low = simulateFlight({ ...DRIVER, spinRpm: 1200 }, { densityKgM3: rho });
    const high = simulateFlight({ ...DRIVER, spinRpm: 3500 }, { densityKgM3: rho });
    expect(high.carryM).toBeGreaterThan(low.carryM);
  });
});

describe('A2.1 input validation', () => {
  const rho = referenceAirDensityKgM3();
  it('rejects non-finite or non-physical launch parameters', () => {
    expect(() => simulateFlight({ ...DRIVER, speedMs: 0 }, { densityKgM3: rho })).toThrow(RangeError);
    expect(() => simulateFlight({ ...DRIVER, speedMs: -5 }, { densityKgM3: rho })).toThrow(RangeError);
    expect(() => simulateFlight({ ...DRIVER, speedMs: 500 }, { densityKgM3: rho })).toThrow(RangeError);
    expect(() => simulateFlight({ ...DRIVER, launchAngleDeg: NaN }, { densityKgM3: rho })).toThrow(RangeError);
    expect(() => simulateFlight({ ...DRIVER, launchAngleDeg: 95 }, { densityKgM3: rho })).toThrow(RangeError);
    expect(() => simulateFlight({ ...DRIVER, spinRpm: -1 }, { densityKgM3: rho })).toThrow(RangeError);
    expect(() => simulateFlight({ ...DRIVER, spinRpm: 99999 }, { densityKgM3: rho })).toThrow(RangeError);
  });

  it('rejects invalid atmosphere, wind, timestep and model', () => {
    expect(() => simulateFlight(DRIVER, { densityKgM3: 0 })).toThrow(RangeError);
    expect(() => simulateFlight(DRIVER, { densityKgM3: -1.2 })).toThrow(RangeError);
    expect(() => simulateFlight(DRIVER, { densityKgM3: 3 })).toThrow(RangeError);
    expect(() => simulateFlight(DRIVER, { densityKgM3: rho, wind: { ...CALM_WIND, downrangeMs: 100 } })).toThrow(RangeError);
    expect(() => simulateFlight(DRIVER, { densityKgM3: rho, wind: { ...CALM_WIND, crossMs: NaN } })).toThrow(RangeError);
    expect(() => simulateFlight(DRIVER, { densityKgM3: rho, dtS: 0 })).toThrow(RangeError);
    expect(() => simulateFlight(DRIVER, { densityKgM3: rho, dtS: -0.001 })).toThrow(RangeError);
    expect(() => simulateFlight(DRIVER, { densityKgM3: rho, dtS: MAX_DT_S + 0.001 })).toThrow(RangeError);
    expect(() => simulateFlight(DRIVER, { densityKgM3: rho, dtS: MIN_DT_S / 10 })).toThrow(RangeError);
    expect(() => simulateFlight(DRIVER, { densityKgM3: rho, model: { ...GOLF_BALL, massKg: 0 } })).toThrow(RangeError);
    expect(() => simulateFlight(DRIVER, { densityKgM3: rho, model: { ...GOLF_BALL, spinDecayTauS: 0 } })).toThrow(RangeError);
    expect(() => simulateFlight(DRIVER, { densityKgM3: rho, model: { ...GOLF_BALL, cd: -0.2 } })).toThrow(RangeError);
  });
});

describe('A2.1 edge cases and consistency', () => {
  const rho = referenceAirDensityKgM3();

  it('handles a zero launch angle without hanging or NaN', () => {
    const r = simulateFlight({ ...DRIVER, launchAngleDeg: 0 }, { densityKgM3: rho });
    expect(Number.isFinite(r.carryM)).toBe(true);
    expect(r.carryM).toBeGreaterThanOrEqual(0);
    // With backspin the Magnus lift keeps even a flat launch aloft, but it
    // flies shorter than a normal 11° launch.
    expect(r.carryM).toBeLessThan(simulateFlight(DRIVER, { densityKgM3: rho }).carryM);
    expect(r.flightTimeS).toBeGreaterThan(0);
    expect(r.steps).toBeLessThanOrEqual(Math.ceil(MAX_FLIGHT_TIME_S / 0.002) + 1);
  });

  it('handles a negative launch angle (downward) as an immediate ground contact', () => {
    const r = simulateFlight({ ...DRIVER, launchAngleDeg: -5 }, { densityKgM3: rho });
    expect(Number.isFinite(r.carryM)).toBe(true);
    expect(r.carryM).toBeLessThan(5);
    expect(r.landingSpeedMs).toBeGreaterThan(0);
  });

  it('keeps radial carry ≥ longitudinal carry and consistent with lateral offset', () => {
    const straight = simulateFlight(DRIVER, { densityKgM3: rho });
    expect(straight.radialCarryM).toBeCloseTo(straight.carryM, 9);
    const angled = simulateFlight({ ...DRIVER, launchDirectionDeg: 10 }, { densityKgM3: rho });
    expect(angled.lateralM).toBeGreaterThan(1);
    expect(angled.radialCarryM).toBeCloseTo(Math.hypot(angled.carryM, angled.lateralM), 9);
    expect(angled.radialCarryM).toBeGreaterThan(angled.carryM);
  });

  it('landing elevation changes carry monotonically (actual vs flat landing)', () => {
    const flat = simulateFlight(DRIVER, { densityKgM3: rho, landingElevationM: 0 });
    const downhill = simulateFlight(DRIVER, { densityKgM3: rho, landingElevationM: -5 });
    const uphill = simulateFlight(DRIVER, { densityKgM3: rho, landingElevationM: 5 });
    expect(downhill.carryM).toBeGreaterThan(flat.carryM);
    expect(uphill.carryM).toBeLessThan(flat.carryM);
    // Flat carry semantics: the flat simulation is the reference for elevation-only correction.
    expect(flat.carryM).toBeCloseTo(simulateFlight(DRIVER, { densityKgM3: rho }).carryM, 9);
  });

  it('reports an unreachable landing plane instead of fabricating a landing at the apex', () => {
    // 10 m/s at 10°, no spin: apex ≈ 0.15 m, so a 1 m plane is never reached.
    const weak = { speedMs: 10, launchAngleDeg: 10, launchDirectionDeg: 0, spinRpm: 0 };
    expect(() =>
      simulateFlight(weak, { densityKgM3: rho, landingElevationM: 1 }),
    ).toThrow(/unreachable/);
    // A reachable elevated plane still lands via a real crossing.
    const r = simulateFlight(DRIVER, { densityKgM3: rho, landingElevationM: 5 });
    expect(r.carryM).toBeLessThan(simulateFlight(DRIVER, { densityKgM3: rho }).carryM);
    expect(r.apexM).toBeGreaterThan(5);
  });

  it('flight time and landing speed are consistent with the trajectory', () => {
    const r = simulateFlight(DRIVER, { densityKgM3: rho });
    expect(r.flightTimeS).toBeGreaterThan(5);
    expect(r.flightTimeS).toBeLessThan(MAX_FLIGHT_TIME_S);
    expect(r.landingSpeedMs).toBeGreaterThan(0);
    expect(r.landingSpeedMs).toBeLessThan(DRIVER.speedMs + 1); // drag dissipates
    expect(r.apexM).toBeGreaterThan(25);
    expect(r.steps).toBeLessThanOrEqual(Math.ceil(MAX_FLIGHT_TIME_S / 0.002) + 1);
  });

  it('converges across timesteps (carry stable to well under 0.1 m)', () => {
    const coarse = simulateFlight(DRIVER, { densityKgM3: rho, dtS: 0.004 });
    const base = simulateFlight(DRIVER, { densityKgM3: rho, dtS: 0.002 });
    const fine = simulateFlight(DRIVER, { densityKgM3: rho, dtS: 0.001 });
    expect(Math.abs(coarse.carryM - base.carryM)).toBeLessThan(0.05);
    expect(Math.abs(fine.carryM - base.carryM)).toBeLessThan(0.05);
    expect(Math.abs(fine.apexM - base.apexM)).toBeLessThan(0.05);
  });

  it('trajectory sampler starts at the origin and ends at the landing point', () => {
    const pts = simulateTrajectory(DRIVER, { densityKgM3: rho });
    expect(pts[0]).toMatchObject({ t: 0, x: 0, y: 0, z: 0 });
    const last = pts[pts.length - 1]!;
    const r = simulateFlight(DRIVER, { densityKgM3: rho });
    // The final sample is the raw step that crossed the ground plane, so its
    // time is within one dt of the interpolated contact time.
    expect(Math.abs(last.t - r.flightTimeS)).toBeLessThanOrEqual(0.002 + 1e-9);
    expect(last.x).toBeGreaterThanOrEqual(r.carryM - 0.01);
    for (let i = 1; i < pts.length; i++) expect(pts[i]!.t).toBeGreaterThan(pts[i - 1]!.t);
  });
});

describe('model-difference correction', () => {
  it('reduces to the simulated reference carry when the measurement equals the simulated actual', () => {
    const rho = referenceAirDensityKgM3();
    const actual = simulateFlight(DRIVER, { densityKgM3: airDensity({ tempC: 2, surfacePressureHpa: 1035, relativeHumidityPct: 90 }).densityKgM3, wind: { downrangeMs: -6, crossMs: 0, upMs: 0 } });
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

  it('passes landing elevation through to both simulations', () => {
    const rho = referenceAirDensityKgM3();
    const cold = airDensity({ tempC: 2, surfacePressureHpa: 1035, relativeHumidityPct: 90 }).densityKgM3;
    const result = modelDifferenceCorrection({
      measuredCarryM: 200,
      launch: DRIVER,
      actualDensityKgM3: cold,
      referenceDensityKgM3: rho,
      actualWind: CALM_WIND,
      actualLandingElevationM: -3,
    });
    expect(result.actual.carryM).toBeGreaterThan(
      simulateFlight(DRIVER, { densityKgM3: cold, wind: CALM_WIND, landingElevationM: 0 }).carryM,
    );
  });
});

it('samples W4 wind at intermediate RK stages and keeps axis tilt signed', () => {
  const launch = {
    speedMs: 64,
    launchAngleDeg: 13,
    launchDirectionDeg: 0,
    spinRpm: 2800,
  };
  const times: number[] = [];
  const run = (axisTiltDeg: number) =>
    simulateFlight(launch, {
      densityKgM3: 1.2,
      dtS: 0.01,
      variation: {
        axisTiltDeg,
        windAt: (_z, t, w) => {
          if (times.length < 4) times.push(t);
          return w;
        },
      },
    });
  const left = run(-15),
    right = run(15);
  expect(times).toEqual([0, 0.005, 0.005, 0.01]);
  expect(left.lateralM).toBeLessThan(0);
  expect(right.lateralM).toBeCloseTo(-left.lateralM);
  expect(left.carryM).toBeCloseTo(right.carryM);
});
