/**
 * A2.2/A2.3 — Conditional identifiability study for inverse ball-flight
 * modelling (roadmap §15 W3/A2, docs/weather-normalization.md §5,
 * docs/inverse-identifiability.md). DEVELOPMENT/RESEARCH ONLY — synthetic
 * experiments; no measured data, no production output.
 *
 *   npx tsx scripts/identifiability-study.ts
 *
 * Question: W3 showed the model-difference correction varies by tens of metres
 * across plausible assumed spin rates. Does conditioning candidate models on
 * the OBSERVED shot summary (carry + apex, with launch speed/angle known)
 * narrow the plausible correction range enough to be useful?
 *
 * Method per scenario:
 *   1. Pick "true" launch + atmosphere + aerodynamic parameters; simulate the
 *      actual-condition trajectory → observed (carry, apex).
 *   2. Grid-search candidate (spin, C_D, C_L slope, spin decay) models;
 *      simulate each under the actual atmosphere; retain candidates whose
 *      simulated carry AND apex match the observation within tolerance.
 *   3. For retained candidates, simulate under the reference atmosphere and
 *      collect the model-difference correction distribution.
 *   4. Compare with the UNCONDITIONAL correction range over the whole grid.
 *   5. Recovery tests: is the true parameter set retained (within-model), and
 *      what happens when the truth lies outside the candidate model class
 *      (misspecified)?
 *   6. Environmental sensitivity of the retained correction range: wind
 *      height/gusts, bearing uncertainty, timing, pressure/temperature/RH.
 */
import {
  CALM_WIND,
  GOLF_BALL,
  simulateFlight,
  type BallModel,
  type LaunchConditions,
  type WindVector,
} from '../src/domain/ballFlight';
import {
  REFERENCE_ATMOSPHERE,
  airDensity,
  referenceAirDensityKgM3,
  windComponents,
} from '../src/domain/environment';

const REF_DENSITY = referenceAirDensityKgM3();
const DT = 0.002;

// ---------------------------------------------------------------- helpers

function quantile(sorted: number[], q: number): number {
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (i - lo);
}

function stats(xs: number[]): {
  min: number;
  max: number;
  p25: number;
  p75: number;
  sd: number;
  mean: number;
} {
  const sorted = [...xs].sort((a, b) => a - b);
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
  return {
    min: sorted[0]!,
    max: sorted[sorted.length - 1]!,
    p25: quantile(sorted, 0.25),
    p75: quantile(sorted, 0.75),
    sd,
    mean,
  };
}

const fmt = (n: number, d = 1) => n.toFixed(d);

// Candidate grid over the published plausible ranges. Spin range is per
// scenario (irons spin much higher than drivers).
const CDS = [0.18, 0.21, 0.24, 0.27, 0.3, 0.33, 0.35];
const CL_SLOPES = [1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0, 3.25, 3.5];
const TAUS = [1.5, 2.0, 2.5, 3.0, 3.5, 4.0];

type Candidate = { spin: number; model: BallModel };

function candidates(spinMin: number, spinMax: number): Candidate[] {
  const out: Candidate[] = [];
  for (let spin = spinMin; spin <= spinMax; spin += 250)
    for (const cd of CDS)
      for (const clSlope of CL_SLOPES)
        for (const spinDecayTauS of TAUS)
          out.push({
            spin,
            model: { ...GOLF_BALL, cd, clSlope, spinDecayTauS },
          });
  return out;
}

type Scenario = {
  name: string;
  launch: LaunchConditions;
  actualDensity: number;
  actualWind: WindVector;
  truth: Candidate;
  spinMin: number;
  spinMax: number;
};

function windFor(speedMs: number, fromDeg: number, bearingDeg: number): WindVector {
  const c = windComponents({ windSpeedMs: speedMs, windFromDeg: fromDeg, shotBearingDeg: bearingDeg });
  if (!c) throw new Error('bad wind');
  return { downrangeMs: -c.headwindMs, crossMs: c.crosswindRightMs, upMs: 0 };
}

function makeScenario(
  name: string,
  launch: LaunchConditions,
  tempC: number,
  hpa: number,
  rh: number,
  wind: WindVector,
  truth: Candidate,
  spinMin: number,
  spinMax: number,
): Scenario {
  return {
    name,
    launch,
    actualDensity: airDensity({ tempC, surfacePressureHpa: hpa, relativeHumidityPct: rh }).densityKgM3,
    actualWind: wind,
    truth,
    spinMin,
    spinMax,
  };
}

const BEARING = 270;

// ---------------------------------------------------------------- study

function studyScenario(
  sc: Scenario,
  tolCarry: number,
  tolApex: number | null, // null = condition on carry only
) {
  const launch = sc.launch;
  const truthFlight = simulateFlight(launch, {
    densityKgM3: sc.actualDensity,
    wind: sc.actualWind,
    model: sc.truth.model,
    dtS: DT,
  });
  const truthRef = simulateFlight(launch, {
    densityKgM3: REF_DENSITY,
    wind: CALM_WIND,
    model: sc.truth.model,
    dtS: DT,
  });
  const observed = { carryM: truthFlight.carryM, apexM: truthFlight.apexM };
  const trueCorrection = truthRef.carryM - truthFlight.carryM;

  const all = candidates(sc.spinMin, sc.spinMax);
  const unconditional: number[] = [];
  const retained: { cand: Candidate; correction: number }[] = [];
  for (const cand of all) {
    const simActual = simulateFlight(
      { ...launch, spinRpm: cand.spin },
      { densityKgM3: sc.actualDensity, wind: sc.actualWind, model: cand.model, dtS: DT },
    );
    const simRef = simulateFlight(
      { ...launch, spinRpm: cand.spin },
      { densityKgM3: REF_DENSITY, wind: CALM_WIND, model: cand.model, dtS: DT },
    );
    const correction = simRef.carryM - simActual.carryM;
    unconditional.push(correction);
    if (
      Math.abs(simActual.carryM - observed.carryM) <= tolCarry &&
      (tolApex === null || Math.abs(simActual.apexM - observed.apexM) <= tolApex)
    ) {
      retained.push({ cand, correction });
    }
  }
  const truthRetained = retained.some(
    (r) =>
      r.cand.spin === sc.truth.spin &&
      r.cand.model.cd === sc.truth.model.cd &&
      r.cand.model.clSlope === sc.truth.model.clSlope &&
      r.cand.model.spinDecayTauS === sc.truth.model.spinDecayTauS,
  );
  const retainedCorrections = retained.map((r) => r.correction);
  const truthInsideRetainedRange =
    retainedCorrections.length > 0 &&
    trueCorrection >= Math.min(...retainedCorrections) - 1e-9 &&
    trueCorrection <= Math.max(...retainedCorrections) + 1e-9;
  return { observed, unconditional, retained, truthRetained, trueCorrection, truthInsideRetainedRange };
}

function main() {
  console.log('# Conditional identifiability study (synthetic, A2.2/A2.3)');
  console.log('');
  console.log(
    `Reference atmosphere: ${REFERENCE_ATMOSPHERE.tempC} °C, ${REFERENCE_ATMOSPHERE.surfacePressureHpa} hPa, ${REFERENCE_ATMOSPHERE.relativeHumidityPct}% RH, calm → ρ = ${fmt(REF_DENSITY, 4)} kg/m³`,
  );
  console.log('Candidate grid per scenario: spin × C_D × C_L slope × τ over published plausible ranges');
  console.log('');

  const scenarios: Scenario[] = [
    makeScenario(
      'Driver, cold + 8 m/s headwind',
      { speedMs: 70, launchAngleDeg: 11, launchDirectionDeg: 0, spinRpm: 2500 },
      2, 1035, 90,
      windFor(8, 270, BEARING),
      { spin: 2500, model: GOLF_BALL },
      1000, 4500,
    ),
    makeScenario(
      'Driver, warm calm',
      { speedMs: 68, launchAngleDeg: 12, launchDirectionDeg: 1, spinRpm: 2800 },
      24, 1008, 40,
      CALM_WIND,
      { spin: 2800, model: { ...GOLF_BALL, cd: 0.24, clSlope: 3.0, spinDecayTauS: 3.0 } },
      1000, 4500,
    ),
    makeScenario(
      '7-iron, mild + 4 m/s crosswind',
      { speedMs: 45, launchAngleDeg: 17, launchDirectionDeg: -2, spinRpm: 6000 },
      12, 1020, 65,
      windFor(4, 250, BEARING),
      { spin: 6000, model: { ...GOLF_BALL, cd: 0.27, clSlope: 2.5, spinDecayTauS: 2.0 } },
      3000, 9000,
    ),
    // Misspecified truth: C_D above the candidate grid (drag-crisis mismatch).
    makeScenario(
      'Driver, truth C_D=0.40 outside grid (misspecified)',
      { speedMs: 70, launchAngleDeg: 11, launchDirectionDeg: 0, spinRpm: 2500 },
      2, 1035, 90,
      windFor(8, 270, BEARING),
      { spin: 2500, model: { ...GOLF_BALL, cd: 0.4 } },
      1000, 4500,
    ),
  ];

  for (const [tolCarry, tolApex, label] of [
    [1.0, 1.5, 'carry ±1.0 m AND apex ±1.5 m'],
    [1.0, null, 'carry ±1.0 m only'],
    [0.5, 0.8, 'carry ±0.5 m AND apex ±0.8 m'],
  ] as const) {
    console.log(`## Conditioning: ${label}`);
    console.log('');
    for (const sc of scenarios) {
      const { observed, unconditional, retained, truthRetained, trueCorrection, truthInsideRetainedRange } =
        studyScenario(sc, tolCarry, tolApex);
      const u = stats(unconditional);
      const c = stats(retained.map((r) => r.correction));
      console.log(`### ${sc.name}`);
      console.log(
        `- observed (truth-simulated): carry ${fmt(observed.carryM)} m, apex ${fmt(observed.apexM)} m; true correction ${fmt(trueCorrection)} m`,
      );
      console.log(
        `- unconditional correction over grid: ${fmt(u.min)} … ${fmt(u.max)} m (IQR ${fmt(u.p25)}…${fmt(u.p75)}, sd ${fmt(u.sd)})`,
      );
      if (retained.length === 0) {
        console.log('- retained candidates: NONE — no plausible model reproduces the observation (honest negative result; no fit is forced)');
      } else {
        console.log(
          `- retained: ${retained.length}/${unconditional.length} candidates; correction ${fmt(c.min)} … ${fmt(c.max)} m (IQR ${fmt(c.p25)}…${fmt(c.p75)}, sd ${fmt(c.sd)}, mean ${fmt(c.mean)})`,
        );
        console.log(
          `- uncertainty reduction: range ${fmt(u.max - u.min)} m → ${fmt(c.max - c.min)} m (${fmt(((u.max - u.min) - (c.max - c.min)) / (u.max - u.min) * 100, 0)}% narrower); sd ${fmt(u.sd)} → ${fmt(c.sd)} m`,
        );
        console.log(`- true parameters retained exactly: ${truthRetained ? 'YES' : 'NO (equifinality/grid resolution)'}; true correction inside retained range: ${truthInsideRetainedRange ? 'YES' : 'NO'}`);
        const spins = [...new Set(retained.map((r) => r.cand.spin))].sort((a, b) => a - b);
        console.log(`- retained spin range: ${spins[0]}–${spins[spins.length - 1]!} rpm (${spins.length} distinct)`);
      }
      console.log('');
    }
  }

  // A2.3: environmental sensitivity of the retained correction range.
  console.log('## A2.3 environmental sensitivity of the retained set (driver, cold + headwind, tol ±1.0/±1.5)');
  console.log('');
  const sc = scenarios[0]!;
  const { retained } = studyScenario(sc, 1.0, 1.5);
  if (retained.length === 0) {
    console.log('no retained candidates');
    return;
  }
  const variations: [string, (s: Scenario) => Scenario][] = [
    ['wind 8 m/s at 100 m instead of 10 m (≈ +30% speed)', (s) => ({ ...s, actualWind: windFor(10.4, 270, BEARING) })],
    ['gust 12 m/s instead of 8 m/s', (s) => ({ ...s, actualWind: windFor(12, 270, BEARING) })],
    ['bearing 250° instead of 270° (±20°)', (s) => ({ ...s, actualWind: windFor(8, 290, BEARING) })],
    ['bearing 290° instead of 270°', (s) => ({ ...s, actualWind: windFor(8, 250, BEARING) })],
    ['pressure 1033 instead of 1035 hPa', (s) => ({ ...s, actualDensity: airDensity({ tempC: 2, surfacePressureHpa: 1033, relativeHumidityPct: 90 }).densityKgM3 })],
    ['temp 3 °C instead of 2 °C', (s) => ({ ...s, actualDensity: airDensity({ tempC: 3, surfacePressureHpa: 1035, relativeHumidityPct: 90 }).densityKgM3 })],
    ['RH 80% instead of 90%', (s) => ({ ...s, actualDensity: airDensity({ tempC: 2, surfacePressureHpa: 1035, relativeHumidityPct: 80 }).densityKgM3 })],
  ];
  for (const [label, mutate] of variations) {
    const m = mutate(sc);
    const corrections: number[] = [];
    for (const r of retained) {
      const simActual = simulateFlight(
        { ...sc.launch, spinRpm: r.cand.spin },
        { densityKgM3: m.actualDensity, wind: m.actualWind, model: r.cand.model, dtS: DT },
      );
      const simRef = simulateFlight(
        { ...sc.launch, spinRpm: r.cand.spin },
        { densityKgM3: REF_DENSITY, wind: CALM_WIND, model: r.cand.model, dtS: DT },
      );
      corrections.push(simRef.carryM - simActual.carryM);
    }
    const st = stats(corrections);
    console.log(
      `- ${label}: correction ${fmt(st.min)} … ${fmt(st.max)} m (mean ${fmt(st.mean)}, sd ${fmt(st.sd)})`,
    );
  }
  console.log('');
  console.log('Note: range-ball and premium-ball models are kept separate — this study models a premium ball only; range-ball limited-flight physics is a different model class and is out of scope here.');
}

main();
