import { describe, expect, it } from 'vitest';
import {
  REFERENCE_ATMOSPHERE,
  airDensity,
  referenceAirDensityKgM3,
  saturationVaporPressurePa,
  vaporPressurePa,
  windComponents,
} from './environment';

describe('air density', () => {
  it('computes saturation vapor pressure (Magnus)', () => {
    expect(saturationVaporPressurePa(0)).toBeCloseTo(610.94, 1);
    expect(saturationVaporPressurePa(20)).toBeCloseTo(2333.4, 1);
    expect(saturationVaporPressurePa(30)).toBeCloseTo(4234.6, -1);
  });

  it('computes vapor pressure from RH', () => {
    expect(vaporPressurePa(100, 20)).toBeCloseTo(
      saturationVaporPressurePa(20),
      6,
    );
    expect(vaporPressurePa(50, 20)).toBeCloseTo(
      saturationVaporPressurePa(20) / 2,
      6,
    );
    expect(vaporPressurePa(0, 20)).toBe(0);
  });

  it('computes moist-air density at reference conditions (~1.199 kg/m³)', () => {
    const r = airDensity({
      tempC: 20,
      surfacePressureHpa: 1013.25,
      relativeHumidityPct: 50,
    });
    expect(r.densityKgM3).toBeCloseTo(1.1989, 3);
    expect(r.dryEstimate).toBe(false);
    expect(r.vaporPressurePa).toBeCloseTo(1166.7, 0);
    // Dry air at the same p,T is slightly denser than moist air.
    expect(r.dryDensityKgM3).toBeCloseTo(1.2041, 3);
    expect(r.dryDensityKgM3).toBeGreaterThan(r.densityKgM3);
  });

  it('returns a labelled dry-air estimate when humidity is missing', () => {
    const r = airDensity({ tempC: 20, surfacePressureHpa: 1013.25 });
    expect(r.dryEstimate).toBe(true);
    expect(r.densityKgM3).toBeCloseTo(r.dryDensityKgM3, 12);
    expect(r.vaporPressurePa).toBeNull();
  });

  it('density decreases with temperature and increases with pressure', () => {
    const base = airDensity({
      tempC: 20,
      surfacePressureHpa: 1013.25,
      relativeHumidityPct: 50,
    });
    const hot = airDensity({
      tempC: 35,
      surfacePressureHpa: 1013.25,
      relativeHumidityPct: 50,
    });
    const high = airDensity({
      tempC: 20,
      surfacePressureHpa: 1030,
      relativeHumidityPct: 50,
    });
    expect(hot.densityKgM3).toBeLessThan(base.densityKgM3);
    expect(high.densityKgM3).toBeGreaterThan(base.densityKgM3);
    // Roughly 1.2 % per 5 °C near 20 °C at constant pressure.
    expect(
      (base.densityKgM3 - hot.densityKgM3) / base.densityKgM3,
    ).toBeGreaterThan(0.04);
    expect(
      (base.densityKgM3 - hot.densityKgM3) / base.densityKgM3,
    ).toBeLessThan(0.07);
  });

  it('reference atmosphere is 20 °C / 1013.25 hPa / 50 % RH / calm', () => {
    expect(REFERENCE_ATMOSPHERE).toEqual({
      tempC: 20,
      surfacePressureHpa: 1013.25,
      relativeHumidityPct: 50,
      windSpeedMs: 0,
    });
    expect(referenceAirDensityKgM3()).toBeCloseTo(1.1989, 3);
  });

  it('uses surface pressure, not sea-level pressure, for density', () => {
    // At 1 m elevation the two are nearly identical, but the API takes surface.
    const r = airDensity({
      tempC: 10,
      surfacePressureHpa: 1000,
      relativeHumidityPct: 80,
    });
    expect(r.densityKgM3).toBeCloseTo(1.2254, 3);
  });
});

describe('wind decomposition (meteorological wind-from, true-north bearings)', () => {
  // Shot bearing west (270°) — Copenhagen Driving Range default.
  const shot = 270;

  it('wind directly opposing the shot (from 270°) is a full headwind', () => {
    const c = windComponents({
      windSpeedMs: 8,
      windFromDeg: 270,
      shotBearingDeg: shot,
    });
    expect(c).not.toBeNull();
    expect(c!.headwindMs).toBeCloseTo(8, 9);
    expect(c!.crosswindRightMs).toBeCloseTo(0, 9);
  });

  it('wind directly behind the shot (from 90°) is a full tailwind', () => {
    const c = windComponents({
      windSpeedMs: 8,
      windFromDeg: 90,
      shotBearingDeg: shot,
    });
    expect(c!.headwindMs).toBeCloseTo(-8, 9);
    expect(c!.crosswindRightMs).toBeCloseTo(0, 9);
  });

  it('left-to-right crosswind (from 180° for a westward shot) is positive rightward', () => {
    // Wind from south blows toward north; for a shot heading west, north is right.
    const c = windComponents({
      windSpeedMs: 10,
      windFromDeg: 180,
      shotBearingDeg: shot,
    });
    expect(c!.headwindMs).toBeCloseTo(0, 9);
    expect(c!.crosswindRightMs).toBeCloseTo(10, 9);
  });

  it('right-to-left crosswind (from 0°/360°) is negative rightward', () => {
    const c = windComponents({
      windSpeedMs: 10,
      windFromDeg: 0,
      shotBearingDeg: shot,
    });
    expect(c!.crosswindRightMs).toBeCloseTo(-10, 9);
    expect(c!.headwindMs).toBeCloseTo(0, 9);
  });

  it('calm conditions give zero components', () => {
    const c = windComponents({
      windSpeedMs: 0,
      windFromDeg: 123,
      shotBearingDeg: 45,
    });
    expect(c).toEqual({ headwindMs: 0, crosswindRightMs: 0 });
  });

  it('handles compass wraparound (350° vs 10° shot)', () => {
    const c = windComponents({
      windSpeedMs: 6,
      windFromDeg: 350,
      shotBearingDeg: 10,
    });
    // φ−θ = 340° ≡ −20°: cos = 0.9397, sin(−20°) = −0.342 → cross = +2.05
    expect(c!.headwindMs).toBeCloseTo(6 * Math.cos((-20 * Math.PI) / 180), 9);
    expect(c!.crosswindRightMs).toBeCloseTo(
      6 * Math.sin((20 * Math.PI) / 180),
      9,
    );
  });

  it('returns null when direction is missing (speed shown alone, no components)', () => {
    expect(
      windComponents({
        windSpeedMs: 5,
        windFromDeg: null,
        shotBearingDeg: shot,
      }),
    ).toBeNull();
  });

  it('returns null when the shot bearing is uncertain', () => {
    expect(
      windComponents({
        windSpeedMs: 5,
        windFromDeg: 200,
        shotBearingDeg: null,
      }),
    ).toBeNull();
    expect(
      windComponents({
        windSpeedMs: null,
        windFromDeg: 200,
        shotBearingDeg: shot,
      }),
    ).toBeNull();
  });

  it('quartering example: wind from 225° against a 270° shot', () => {
    const c = windComponents({
      windSpeedMs: 10,
      windFromDeg: 225,
      shotBearingDeg: 270,
    });
    // φ−θ = −45°: headwind = 10·cos(45°) ≈ 7.07, cross = −10·sin(−45°) = +7.07
    expect(c!.headwindMs).toBeCloseTo(10 * Math.SQRT1_2, 9);
    expect(c!.crosswindRightMs).toBeCloseTo(10 * Math.SQRT1_2, 9);
  });
});
