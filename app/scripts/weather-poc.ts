/**
 * Development-only physics proof of concept for weather normalization
 * (roadmap §15 W3, docs/weather-normalization.md). NOT part of the app bundle;
 * run with:
 *
 *   npx tsx scripts/weather-poc.ts
 *
 * Uses SYNTHETIC launch conditions. Compares simulated trajectories under
 * "actual" vs reference weather and prints sensitivity ranges for the uncertain
 * parameters (spin, aerodynamic coefficients, wind, bearing). No corrected
 * carry values are exposed anywhere in the app.
 */
import {
  CALM_WIND,
  GOLF_BALL,
  modelDifferenceCorrection,
  simulateFlight,
  type BallModel,
  type WindVector,
} from '../src/domain/ballFlight';
import {
  REFERENCE_ATMOSPHERE,
  airDensity,
  referenceAirDensityKgM3,
  windComponents,
} from '../src/domain/environment';

// Synthetic driver launch (not measured data).
const LAUNCH = {
  speedMs: 70,
  launchAngleDeg: 11,
  launchDirectionDeg: 0,
  spinRpm: 2500,
};

// Shot bearing at Copenhagen Driving Range (venue default, estimated 270° ± 20°).
const SHOT_BEARING = 270;

function windFor(speedMs: number, fromDeg: number): WindVector {
  const c = windComponents({
    windSpeedMs: speedMs,
    windFromDeg: fromDeg,
    shotBearingDeg: SHOT_BEARING,
  });
  if (!c) throw new Error('bad wind');
  // Positive headwind opposes the shot => negative downrange component.
  return { downrangeMs: -c.headwindMs, crossMs: c.crosswindRightMs, upMs: 0 };
}

function actualAtmosphere(tempC: number, hpa: number, rh: number) {
  return airDensity({ tempC, surfacePressureHpa: hpa, relativeHumidityPct: rh }).densityKgM3;
}

function fmt(n: number, digits = 1) {
  return n.toFixed(digits);
}

function main() {
  const refDensity = referenceAirDensityKgM3();
  console.log('Reference atmosphere (experimental product convention):');
  console.log(
    `  ${REFERENCE_ATMOSPHERE.tempC} °C, ${REFERENCE_ATMOSPHERE.surfacePressureHpa} hPa surface, ${REFERENCE_ATMOSPHERE.relativeHumidityPct}% RH, calm → ρ = ${fmt(refDensity, 4)} kg/m³`,
  );
  console.log('');

  // Baseline simulated flight in reference conditions, calm.
  const refFlight = simulateFlight(LAUNCH, { densityKgM3: refDensity, wind: CALM_WIND });
  console.log(
    `Synthetic driver launch ${LAUNCH.speedMs} m/s, ${LAUNCH.launchAngleDeg}°, ${LAUNCH.spinRpm} rpm → reference carry ${fmt(refFlight.carryM)} m, apex ${fmt(refFlight.apexM)} m, flight ${fmt(refFlight.flightTimeS, 2)} s`,
  );
  console.log('');

  // "Actual" session: cold, high pressure, 8 m/s headwind (wind from 270°).
  const actualDensity = actualAtmosphere(2, 1035, 90);
  const headwind = windFor(8, 270);
  const actualFlight = simulateFlight(LAUNCH, { densityKgM3: actualDensity, wind: headwind });
  console.log(
    `Actual session (2 °C, 1035 hPa, 90% RH → ρ = ${fmt(actualDensity, 4)} kg/m³; wind 8 m/s from 270° = pure headwind at bearing ${SHOT_BEARING}°):`,
  );
  console.log(
    `  simulated carry ${fmt(actualFlight.carryM)} m, lateral ${fmt(actualFlight.lateralM)} m, apex ${fmt(actualFlight.apexM)} m`,
  );
  console.log('');

  const correction = modelDifferenceCorrection({
    measuredCarryM: actualFlight.carryM, // synthetic: measurement = simulated actual
    launch: LAUNCH,
    actualDensityKgM3: actualDensity,
    referenceDensityKgM3: refDensity,
    actualWind: headwind,
  });
  console.log('Model-difference correction (normalizedCarry = measured + simRef − simActual):');
  console.log(
    `  measured(simulated actual) ${fmt(correction.simulatedActualCarryM)} m → normalized ${fmt(correction.normalizedCarryM)} m (simRef ${fmt(correction.simulatedReferenceCarryM)} m, Δ ${fmt(correction.normalizedCarryM - correction.simulatedActualCarryM)} m)`,
  );
  console.log('');

  // Sensitivity: spin unknown (exports have no spin).
  console.log('Sensitivity to assumed spin (actual weather, correction vs reference):');
  for (const spin of [1500, 2000, 2500, 3000, 3500]) {
    const launch = { ...LAUNCH, spinRpm: spin };
    const simActual = simulateFlight(launch, { densityKgM3: actualDensity, wind: headwind }).carryM;
    const simRef = simulateFlight(launch, { densityKgM3: refDensity, wind: CALM_WIND }).carryM;
    console.log(
      `  spin ${spin} rpm: simActual ${fmt(simActual)} m, simRef ${fmt(simRef)} m, correction ${fmt(simRef - simActual)} m`,
    );
  }
  console.log('');

  // Sensitivity: aerodynamic coefficients.
  console.log('Sensitivity to C_D / C_L slope (2500 rpm, actual weather):');
  for (const cd of [0.18, 0.21, 0.25, 0.30]) {
    for (const clSlope of [2.0, 2.75, 3.5]) {
      const model: BallModel = { ...GOLF_BALL, cd, clSlope };
      const simActual = simulateFlight(LAUNCH, { densityKgM3: actualDensity, wind: headwind, model }).carryM;
      const simRef = simulateFlight(LAUNCH, { densityKgM3: refDensity, wind: CALM_WIND, model }).carryM;
      console.log(
        `  C_D ${cd}, C_L slope ${clSlope}: correction ${fmt(simRef - simActual)} m (simActual ${fmt(simActual)}, simRef ${fmt(simRef)})`,
      );
    }
  }
  console.log('');

  // Sensitivity: wind speed/direction and shot-bearing uncertainty.
  console.log('Sensitivity to wind and bearing (2500 rpm):');
  for (const [speed, from] of [
    [0, 0],
    [4, 270],
    [8, 270],
    [12, 270],
    [8, 250],
    [8, 290],
    [8, 90],
  ] as const) {
    const wind = windFor(speed, from);
    const simActual = simulateFlight(LAUNCH, { densityKgM3: actualDensity, wind }).carryM;
    const simRef = simulateFlight(LAUNCH, { densityKgM3: refDensity, wind: CALM_WIND }).carryM;
    console.log(
      `  wind ${speed} m/s from ${from}°: correction ${fmt(simRef - simActual)} m, lateral ${fmt(simulateFlight(LAUNCH, { densityKgM3: actualDensity, wind }).lateralM)} m`,
    );
  }
  console.log('');

  // Atmosphere-only effect (calm wind): cold+high pressure vs reference.
  const calmActual = simulateFlight(LAUNCH, { densityKgM3: actualDensity, wind: CALM_WIND }).carryM;
  console.log(
    `Atmosphere-only (calm): actual density ${fmt(actualDensity, 4)} vs reference ${fmt(refDensity, 4)} kg/m³ → Δcarry ${fmt(refFlight.carryM - calmActual)} m for Δρ ${fmt((actualDensity - refDensity) / refDensity * 100)} % (density % ≠ carry %).`,
  );
}

main();
