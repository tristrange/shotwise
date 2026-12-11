import type { WeatherSnapshot } from './weather';

/**
 * Environmental calculations (roadmap §15 W2, ADR-0010). Pure and tested.
 * SI units throughout: Pa, K, kg/m³, m/s, degrees true north.
 *
 * Moist-air density uses the standard two-term formulation
 *   ρ = (p − p_v) / (R_d · T) + p_v / (R_v · T)
 * with saturation vapor pressure from the Magnus (Tetens) formula over
 * water, p_sat(T) = 610.94 · exp(17.625·T / (T + 243.04)) Pa.
 * Surface pressure (not sea-level pressure) is required because it is the
 * local pressure that determines air density.
 */

export const R_DRY_AIR = 287.05; // J/(kg·K)
export const R_WATER_VAPOR = 461.5; // J/(kg·K)

/** Saturation vapor pressure over water, Pa (Magnus/Tetens), T in °C. */
export function saturationVaporPressurePa(tempC: number): number {
  return 610.94 * Math.exp((17.625 * tempC) / (tempC + 243.04));
}

/** Water-vapor partial pressure, Pa, from relative humidity (%) and °C. */
export function vaporPressurePa(
  relativeHumidityPct: number,
  tempC: number,
): number {
  return (
    (Math.min(100, Math.max(0, relativeHumidityPct)) / 100) *
    saturationVaporPressurePa(tempC)
  );
}

export type AirDensityInput = {
  tempC: number;
  /** Local surface pressure, hPa (NOT sea-level pressure). */
  surfacePressureHpa: number;
  /** Relative humidity %; when null a clearly-labelled dry-air estimate is returned. */
  relativeHumidityPct?: number | null;
};

export type AirDensityResult = {
  /** Moist-air density, kg/m³. */
  densityKgM3: number;
  /** Dry-air density at the same p and T — used only when humidity is missing. */
  dryDensityKgM3: number;
  vaporPressurePa: number | null;
  /** True when the density is the dry-air estimate rather than moist air. */
  dryEstimate: boolean;
};

export function airDensity(input: AirDensityInput): AirDensityResult {
  const tK = input.tempC + 273.15;
  const pPa = input.surfacePressureHpa * 100;
  const dryDensityKgM3 = pPa / (R_DRY_AIR * tK);
  if (
    input.relativeHumidityPct === null ||
    input.relativeHumidityPct === undefined
  ) {
    return {
      densityKgM3: dryDensityKgM3,
      dryDensityKgM3,
      vaporPressurePa: null,
      dryEstimate: true,
    };
  }
  const pv = vaporPressurePa(input.relativeHumidityPct, input.tempC);
  const pd = pPa - pv;
  const densityKgM3 = pd / (R_DRY_AIR * tK) + pv / (R_WATER_VAPOR * tK);
  return {
    densityKgM3,
    dryDensityKgM3,
    vaporPressurePa: pv,
    dryEstimate: false,
  };
}

/**
 * Candidate reference atmosphere — an experimental Shotwise product
 * convention, NOT a universal golf normalization standard:
 * 20 °C, 1013.25 hPa local surface pressure, 50 % RH, calm.
 */
export const REFERENCE_ATMOSPHERE = {
  tempC: 20,
  surfacePressureHpa: 1013.25,
  relativeHumidityPct: 50,
  windSpeedMs: 0,
} as const;

export function referenceAirDensityKgM3(): number {
  return airDensity(REFERENCE_ATMOSPHERE).densityKgM3;
}

// ------------------------------------------------------------- wind vectors

export type WindComponents = {
  /** Positive = wind into the face (opposing the shot), m/s. */
  headwindMs: number;
  /** Positive = pushes the ball to the RIGHT of the shot line, m/s. */
  crosswindRightMs: number;
};

/**
 * Decompose wind into shot-line components. Wind uses the meteorological
 * wind-FROM convention φ; the shot's intended bearing is θ (true north):
 *   headwind       = w · cos(φ − θ)
 *   crosswindRight = −w · sin(φ − θ)
 * Returns null when speed, direction or shot bearing is missing/uncertain —
 * no headwind/crosswind is invented without a valid orientation.
 */
export function windComponents(input: {
  windSpeedMs: number | null;
  windFromDeg: number | null;
  shotBearingDeg: number | null;
}): WindComponents | null {
  const { windSpeedMs, windFromDeg, shotBearingDeg } = input;
  if (
    windSpeedMs === null ||
    windFromDeg === null ||
    shotBearingDeg === null ||
    !Number.isFinite(windSpeedMs) ||
    !Number.isFinite(windFromDeg) ||
    !Number.isFinite(shotBearingDeg)
  )
    return null;
  const rad = ((windFromDeg - shotBearingDeg) * Math.PI) / 180;
  return {
    // `+ 0` normalizes -0 so calm conditions compare equal to literal 0.
    headwindMs: windSpeedMs * Math.cos(rad) + 0,
    crosswindRightMs: -windSpeedMs * Math.sin(rad) + 0,
  };
}

/** Human-readable summary of a snapshot's conditions (no wind components). */
export function snapshotSummary(snapshot: WeatherSnapshot): {
  label: string;
  detail: string;
} {
  const parts: string[] = [];
  if (snapshot.temperatureC !== null)
    parts.push(`${snapshot.temperatureC.toFixed(1)} °C`);
  if (snapshot.windSpeedMs !== null) {
    const dir =
      snapshot.windFromDeg !== null
        ? ` ${Math.round(snapshot.windFromDeg)}°`
        : '';
    parts.push(`wind ${snapshot.windSpeedMs.toFixed(1)} m/s${dir}`);
  }
  if (snapshot.precipitationMm !== null && snapshot.precipitationMm > 0)
    parts.push(`${snapshot.precipitationMm.toFixed(1)} mm`);
  return {
    label: parts.join(' · ') || 'Weather unavailable',
    detail:
      snapshot.method === 'date-daily' ? 'day-level' : 'near session time',
  };
}
