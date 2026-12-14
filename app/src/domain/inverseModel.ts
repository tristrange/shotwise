import {
  CALM_WIND,
  GOLF_BALL,
  MAX_FLIGHT_TIME_S,
  validateEnvironment,
  validateLaunch,
  validateModel,
  simulateFlight,
  type BallModel,
  type WindVector,
} from './ballFlight';
import { referenceAirDensityKgM3 } from './environment';

/**
 * A2.2/A2.4 — constrained inverse ball-flight modelling (research /
 * development-only). Pure functions; used by app/scripts/identifiability-study.ts,
 * the dev-only NormalizationLab, and unit tests. NOTHING here feeds ratings,
 * goals, classifiers or production analytics.
 *
 * Idea (docs/weather-normalization.md §5, docs/inverse-identifiability.md):
 * W3 showed the model-difference correction varies by tens of metres across
 * assumed spin. This module tests whether conditioning candidate models on
 * the OBSERVED shot summary (carry + apex, launch known) narrows the
 * plausible correction. Findings: the correction is far more identifiable than
 * the individual parameters (equifinality remains — many spin/coefficient
 * combinations fit), and a misspecified model class can empty the retained set
 * entirely, in which case no estimate is produced.
 */

export type InverseObservation = {
  /** Observed ball speed at launch, m/s (treated as known). */
  speedMs: number;
  /** Observed launch angle, degrees (treated as known). */
  launchAngleDeg: number;
  /** Observed launch direction relative to the aim line, degrees (if recorded). */
  launchDirectionDeg: number;
  /** Observed carry under actual conditions, m. */
  carryM: number;
  /** Observed apex, m — the key additional constraint; null = carry-only conditioning. */
  apexM: number | null;
};

export type InverseEnvironment = {
  /** Actual-condition air density, kg/m³ (from the session weather snapshot). */
  densityKgM3: number;
  /** Actual-condition wind in shot coordinates (downrange + = tailwind). */
  wind: WindVector;
};

export type CandidateParams = {
  spinRpm: number;
  cd: number;
  clSlope: number;
  spinDecayTauS: number;
};

export type RetainedCandidate = {
  params: CandidateParams;
  simulatedActualCarryM: number;
  simulatedReferenceCarryM: number;
  /** Model-difference correction: simRef − simActual, m. */
  correctionM: number;
};

export type RangeStats = { min: number; max: number; mean: number; sd: number };

export type InverseStudyResult = {
  observation: InverseObservation;
  /** Number of grid candidates evaluated. */
  gridSize: number;
  /** Correction range over the WHOLE grid (unconditional — for comparison). */
  unconditional: RangeStats;
  /** Candidates whose simulated actual carry (and apex, when observed) match the observation. */
  retained: RetainedCandidate[];
  /** Correction distribution over retained candidates; null when none retained. */
  correction: RangeStats | null;
  /** Why an estimate is withheld, when it is. */
  withholdReasons: string[];
};

export type InverseGridOptions = {
  spinMinRpm?: number;
  spinMaxRpm?: number;
  spinStepRpm?: number;
  cds?: number[];
  clSlopes?: number[];
  spinDecayTauS?: number[];
  /** |simulated − observed| carry tolerance, m. */
  tolCarryM?: number;
  /** |simulated − observed| apex tolerance, m; null disables the apex constraint. */
  tolApexM?: number | null;
  dtS?: number;
  referenceDensityKgM3?: number;
};

export const DEFAULT_GRID: Required<
  Omit<InverseGridOptions, 'tolApexM' | 'referenceDensityKgM3'>
> = {
  spinMinRpm: 1000,
  spinMaxRpm: 9000,
  spinStepRpm: 500,
  cds: [0.18, 0.21, 0.24, 0.27, 0.3, 0.33, 0.35],
  clSlopes: [1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0, 3.25, 3.5],
  spinDecayTauS: [1.5, 2.0, 2.5, 3.0, 3.5, 4.0],
  tolCarryM: 1.0,
  dtS: 0.004, // convergence-verified against 0.002 within 0.05 m (ballFlight tests)
};

function stats(xs: number[]): RangeStats {
  const sorted = [...xs].sort((a, b) => a - b);
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
  return { min: sorted[0]!, max: sorted[sorted.length - 1]!, mean, sd };
}

export function candidateModel(p: CandidateParams): BallModel {
  return {
    ...GOLF_BALL,
    cd: p.cd,
    clSlope: p.clSlope,
    spinDecayTauS: p.spinDecayTauS,
  };
}

/**
 * Run the constrained grid search. For every candidate (spin, C_D, C_L slope,
 * spin decay) in the grid: simulate under the actual atmosphere and under the
 * reference atmosphere; retain candidates reproducing the observed carry (and
 * apex, when observed) within tolerance; collect their model-difference
 * corrections. Returns an empty retained set (with a withhold reason) when no
 * candidate fits — no fit is ever forced.
 */
export function runInverseStudy(
  observation: InverseObservation,
  actual: InverseEnvironment,
  opts: InverseGridOptions = {},
): InverseStudyResult {
  const g = { ...DEFAULT_GRID, ...opts };
  const tolApex =
    opts.tolApexM === undefined
      ? observation.apexM !== null
        ? 1.5
        : null
      : opts.tolApexM;
  const refDensity = opts.referenceDensityKgM3 ?? referenceAirDensityKgM3();
  const launchBase = {
    speedMs: observation.speedMs,
    launchAngleDeg: observation.launchAngleDeg,
    launchDirectionDeg: observation.launchDirectionDeg,
  };
  if (
    ![
      g.spinMinRpm,
      g.spinMaxRpm,
      g.spinStepRpm,
      g.dtS,
      g.tolCarryM,
      tolApex ?? 0,
      observation.carryM,
      observation.apexM ?? 0,
      actual.wind?.downrangeMs,
      actual.wind?.crossMs,
      actual.wind?.upMs,
    ].every(Number.isFinite) ||
    g.spinStepRpm < 1 ||
    g.spinMaxRpm < g.spinMinRpm ||
    g.tolCarryM < 0 ||
    (tolApex ?? 0) < 0 ||
    observation.carryM <= 0 ||
    (observation.apexM ?? 0) < 0
  )
    throw new RangeError('Invalid observation, wind or grid limits');
  validateLaunch({ ...launchBase, spinRpm: g.spinMinRpm });
  validateLaunch({ ...launchBase, spinRpm: g.spinMaxRpm });
  validateEnvironment({ ...actual, dtS: g.dtS });
  validateEnvironment({ densityKgM3: refDensity });
  const spins = Math.floor((g.spinMaxRpm - g.spinMinRpm) / g.spinStepRpm) + 1;
  const size =
    spins * g.cds.length * g.clSlopes.length * g.spinDecayTauS.length;
  if (
    !size ||
    size > 25000 ||
    size * 2 * Math.ceil(MAX_FLIGHT_TIME_S / g.dtS) > 200_000_000
  )
    throw new RangeError('Empty or excessive inverse grid');
  for (const cd of g.cds) validateModel({ ...GOLF_BALL, cd });
  for (const clSlope of g.clSlopes) validateModel({ ...GOLF_BALL, clSlope });
  for (const spinDecayTauS of g.spinDecayTauS) {
    validateModel({ ...GOLF_BALL, spinDecayTauS });
    if (spinDecayTauS < g.dtS)
      throw new RangeError('Spin decay is faster than the integration step');
  }
  const withholdReasons: string[] = [];
  if (observation.apexM === null) {
    withholdReasons.push(
      'apex not observed — carry-only conditioning leaves a much wider correction range',
    );
  }

  const unconditional: number[] = [];
  const retained: RetainedCandidate[] = [];
  let gridSize = 0;
  for (let i = 0; i < spins; i++) {
    const spin = g.spinMinRpm + i * g.spinStepRpm;
    for (const cd of g.cds)
      for (const clSlope of g.clSlopes)
        for (const tau of g.spinDecayTauS) {
          gridSize++;
          const params: CandidateParams = {
            spinRpm: spin,
            cd,
            clSlope,
            spinDecayTauS: tau,
          };
          const model = candidateModel(params);
          const simActual = simulateFlight(
            { ...launchBase, spinRpm: spin },
            {
              densityKgM3: actual.densityKgM3,
              wind: actual.wind,
              model,
              dtS: g.dtS,
            },
          );
          const simRef = simulateFlight(
            { ...launchBase, spinRpm: spin },
            { densityKgM3: refDensity, wind: CALM_WIND, model, dtS: g.dtS },
          );
          const correctionM = simRef.carryM - simActual.carryM;
          unconditional.push(correctionM);
          const carryOk =
            Math.abs(simActual.carryM - observation.carryM) <= g.tolCarryM;
          const apexOk =
            tolApex === null ||
            observation.apexM === null ||
            Math.abs(simActual.apexM - observation.apexM) <= tolApex;
          if (carryOk && apexOk) {
            retained.push({
              params,
              simulatedActualCarryM: simActual.carryM,
              simulatedReferenceCarryM: simRef.carryM,
              correctionM,
            });
          }
        }
  }
  if (retained.length === 0) {
    withholdReasons.push(
      'no candidate model in the plausible grid reproduces the observed carry' +
        (observation.apexM !== null ? ' and apex' : '') +
        ' — model class may be misspecified; no estimate is produced',
    );
  }
  return {
    observation,
    gridSize,
    unconditional: stats(unconditional),
    retained,
    correction: retained.length
      ? stats(retained.map((r) => r.correctionM))
      : null,
    withholdReasons,
  };
}

/** Distinct retained spin range, for display. */
export function retainedSpinRange(result: InverseStudyResult): {
  min: number;
  max: number;
} | null {
  if (result.retained.length === 0) return null;
  const spins = result.retained.map((r) => r.params.spinRpm);
  return { min: Math.min(...spins), max: Math.max(...spins) };
}
