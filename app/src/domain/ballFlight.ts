/**
 * Experimental ball-flight model (roadmap §15 W3/A2, ADR-0010) —
 * development-only. NOT wired into any production view; no corrected carry is
 * exposed in the app. Pure point-mass integration used by
 * app/scripts/weather-poc.ts, app/scripts/identifiability-study.ts and unit
 * tests.
 *
 * Model: gravity + quadratic aerodynamic drag + spin-dependent Magnus lift.
 *   F_drag = ½ ρ C_D A |v_air| v_air        (opposes motion relative to air)
 *   F_lift = ½ ρ C_L A |v_air|²  n_lift      (Magnus, n_lift = ω × v_air / |…|)
 * with C_L = clSlope · s, s = r·ω / |v_air| the spin factor, capped at clMax,
 * and exponential spin decay ω(t) = ω0 · exp(−t/τ).
 *
 * Explicit approximations (this is a point-mass PoC, NOT a validated
 * golf-flight model — no precise spin recovery is claimed):
 *   - C_D is constant; the Reynolds drag crisis is folded into the cd
 *     sensitivity range, not modelled.
 *   - The spin axis is fixed horizontal, perpendicular to the launch
 *     direction (pure backspin). Spin-axis tilt and side spin are ignored —
 *     real shots have both, which is a first-order identifiability limit.
 *   - Wind is uniform through the whole flight. A 10 m measurement is NOT
 *     assumed to describe the whole flight profile (100 m values exist in
 *     snapshots for sensitivity analysis only).
 *   - Landing is on a single plane at `landingElevationM` relative to the
 *     launch point (flat-carry semantics); actual terrain is not modelled.
 *   - No ball-temperature/compression effects, no golfer effects.
 *
 * Coefficients are the published ranges for a golf ball (Bearman & Harvey
 * 1976; Davies et al. 2010, Proc. IMechE Part C — formulas/facts, no code
 * reused): C_D ≈ 0.2–0.35, C_L ≈ (1–3)·s with saturation ≈ 0.3–0.4 at high
 * spin, spin decay τ ≈ 1.5–4 s.
 *
 * Coordinate conventions: x = downrange (along the aim line), y = cross-range
 * (positive = right of the aim line), z = up. Launch origin is (0,0,0).
 * Wind `downrangeMs` positive = tailwind; `crossMs` positive pushes right.
 */

export type BallModel = {
  massKg: number;
  radiusM: number;
  /** Drag coefficient (constant approximation; see sensitivity ranges). */
  cd: number;
  /** Lift slope: C_L = clSlope · spinFactor, capped at clMax (published saturation ≈ 0.3–0.4 at high spin). */
  clSlope: number;
  clMax: number;
  /** Spin decay time constant, s. */
  spinDecayTauS: number;
};

export const GOLF_BALL: BallModel = {
  massKg: 0.04593,
  radiusM: 0.02135,
  cd: 0.21,
  clSlope: 2.75,
  clMax: 0.4,
  spinDecayTauS: 2.5,
};

export type LaunchConditions = {
  /** Ball speed at launch, m/s. */
  speedMs: number;
  /** Launch angle above horizontal, degrees. Negative = downward (allowed). */
  launchAngleDeg: number;
  /** Launch direction relative to the aim line, degrees (right positive). */
  launchDirectionDeg: number;
  /** Backspin rate, rpm (spin axis horizontal, ⟂ to launch direction; tilt ignored). */
  spinRpm: number;
};

export type WindVector = {
  /** Downrange component (along the aim line), m/s — positive = tailwind. */
  downrangeMs: number;
  /** Cross-range component, m/s — positive = pushes right. */
  crossMs: number;
  /** Vertical component, m/s. */
  upMs: number;
};

export const CALM_WIND: WindVector = {
  downrangeMs: 0,
  crossMs: 0,
  upMs: 0,
};

/** Optional W4 synthetic perturbations evaluated at each RK stage. */
export type FlightVariation = {
  windAt?: (heightM:number, timeS:number, wind:WindVector)=>WindVector;
  dragAt?: (speedMs:number, cd:number)=>number;
  axisTiltDeg?: number;
};

export type FlightEnvironment = {
  variation?: FlightVariation;
  /** Air density, kg/m³. Must be finite and in (0, 2.5] (plausible atmosphere ≈ 0.9–1.6). */
  densityKgM3: number;
  wind?: WindVector;
  model?: BallModel;
  /** Integration timestep in seconds, must be within [MIN_DT_S, MAX_DT_S]. */
  dtS?: number;
  /** Landing-plane elevation relative to the launch point, m (0 = flat). */
  landingElevationM?: number;
};

export type FlightResult = {
  /** Longitudinal (downrange) displacement at first ground contact, m. */
  carryM: number;
  /** Lateral displacement (right positive), m. */
  lateralM: number;
  /** Radial distance from the launch point: hypot(carry, lateral) — always ≥ carryM. */
  radialCarryM: number;
  apexM: number;
  flightTimeS: number;
  landingSpeedMs: number;
  /** Integration steps taken (bounded by MAX_FLIGHT_TIME_S / dtS). */
  steps: number;
};

export type TrajectoryPoint = {
  t: number;
  x: number;
  y: number;
  z: number;
  speedMs: number;
};

/** Hard bounds: flight longer than this is treated as non-convergent. */
export const MAX_FLIGHT_TIME_S = 30;
export const MAX_DT_S = 0.05;
export const MIN_DT_S = 1e-4;

// Documented plausibility bounds for validation (generous; not physics proofs).
const MAX_BALL_SPEED_MS = 120;
const MAX_SPIN_RPM = 20000;
const MAX_WIND_MS = 60;
const MAX_DENSITY_KG_M3 = 2.5;

function assertFinite(name: string, value: number): void {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be finite, got ${value}`);
}

/** Validate launch parameters. Throws RangeError on non-physical input. */
export function validateLaunch(launch: LaunchConditions): void {
  assertFinite('speedMs', launch.speedMs);
  assertFinite('launchAngleDeg', launch.launchAngleDeg);
  assertFinite('launchDirectionDeg', launch.launchDirectionDeg);
  assertFinite('spinRpm', launch.spinRpm);
  if (launch.speedMs <= 0 || launch.speedMs > MAX_BALL_SPEED_MS)
    throw new RangeError(`speedMs must be in (0, ${MAX_BALL_SPEED_MS}], got ${launch.speedMs}`);
  if (Math.abs(launch.launchAngleDeg) >= 90)
    throw new RangeError(`launchAngleDeg must be in (-90, 90), got ${launch.launchAngleDeg}`);
  if (launch.spinRpm < 0 || launch.spinRpm > MAX_SPIN_RPM)
    throw new RangeError(`spinRpm must be in [0, ${MAX_SPIN_RPM}], got ${launch.spinRpm}`);
}

/** Validate ball/aerodynamic model parameters. Throws RangeError. */
export function validateModel(model: BallModel): void {
  for (const [name, value] of Object.entries(model)) assertFinite(name, value);
  if (model.massKg <= 0) throw new RangeError('massKg must be positive');
  if (model.radiusM <= 0 || model.radiusM > 0.05)
    throw new RangeError(`radiusM must be in (0, 0.05], got ${model.radiusM}`);
  if (model.cd < 0 || model.cd > 2) throw new RangeError(`cd must be in [0, 2], got ${model.cd}`);
  if (model.clSlope < 0 || model.clSlope > 10)
    throw new RangeError(`clSlope must be in [0, 10], got ${model.clSlope}`);
  if (model.clMax < 0 || model.clMax > 2)
    throw new RangeError(`clMax must be in [0, 2], got ${model.clMax}`);
  if (model.spinDecayTauS <= 0)
    throw new RangeError(`spinDecayTauS must be positive, got ${model.spinDecayTauS}`);
}

/** Validate the atmosphere/wind/integrator inputs. Throws RangeError. */
export function validateEnvironment(env: FlightEnvironment): void {
  assertFinite('densityKgM3', env.densityKgM3);
  if (env.densityKgM3 <= 0 || env.densityKgM3 > MAX_DENSITY_KG_M3)
    throw new RangeError(
      `densityKgM3 must be in (0, ${MAX_DENSITY_KG_M3}], got ${env.densityKgM3}`,
    );
  const wind = env.wind ?? CALM_WIND;
  for (const [name, value] of Object.entries(wind)) {
    assertFinite(`wind.${name}`, value);
    if (Math.abs(value) > MAX_WIND_MS)
      throw new RangeError(`wind.${name} exceeds ±${MAX_WIND_MS} m/s, got ${value}`);
  }
  if (env.model) validateModel(env.model);
  const dt = env.dtS ?? 0.002;
  if (!(dt >= MIN_DT_S && dt <= MAX_DT_S))
    throw new RangeError(`dtS must be in [${MIN_DT_S}, ${MAX_DT_S}], got ${dt}`);
  assertFinite('landingElevationM', env.landingElevationM ?? 0);
}

const G = 9.80665;

type State = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  t: number;
  omega: number;
};

function derivatives(
  s: State,
  densityKgM3: number,
  wind: WindVector,
  model: BallModel,
  variation?: FlightVariation,
): Omit<State, 't' | 'omega'> & { omegaDot: number } {
  if (variation?.windAt) wind = variation.windAt(s.z, s.t, wind);
  const vax = s.vx - wind.downrangeMs;
  const vay = s.vy - wind.crossMs;
  const vaz = s.vz - wind.upMs;
  const vAir = Math.hypot(vax, vay, vaz);
  const area = Math.PI * model.radiusM ** 2;
  const q = 0.5 * densityKgM3 * area * vAir; // ½ρA|v|
  const spinFactor = (model.radiusM * s.omega) / Math.max(vAir, 1e-6);
  const cd = variation?.dragAt?.(vAir, model.cd) ?? model.cd;
  const cl = Math.min(model.clSlope * spinFactor, model.clMax);
  // Drag: −q·cd·v_air. Lift direction n = (ω × v_air)/|ω × v_air|; for pure
  // backspin the axis points to the left of the shot (−y).
  const wx = 0;
  const tilt = ((variation?.axisTiltDeg ?? 0) * Math.PI) / 180;
  const wy = -s.omega * Math.cos(tilt);
  const wz = s.omega * Math.sin(tilt);
  const cx = wy * vaz - wz * vay;
  const cy = wz * vax - wx * vaz;
  const cz = wx * vay - wy * vax;
  const cNorm = Math.hypot(cx, cy, cz) || 1;
  const liftMag = q * cl * vAir;
  return {
    x: s.vx,
    y: s.vy,
    z: s.vz,
    vx: (-q * cd * vax + (liftMag * cx) / cNorm) / model.massKg,
    vy: (-q * cd * vay + (liftMag * cy) / cNorm) / model.massKg,
    vz: (-q * cd * vaz + (liftMag * cz) / cNorm) / model.massKg - G,
    omegaDot: -s.omega / model.spinDecayTauS,
  };
}

function addState(a: State, b: Omit<State, 't' | 'omega'> & { omegaDot: number }, h: number): State {
  return {
    x: a.x + b.x * h,
    y: a.y + b.y * h,
    z: a.z + b.z * h,
    vx: a.vx + b.vx * h,
    vy: a.vy + b.vy * h,
    vz: a.vz + b.vz * h,
    t: a.t + h,
    omega: a.omega + b.omegaDot * h,
  };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Integrate the trajectory with RK4 until first contact with the landing
 * plane z = landingElevationM. All inputs are validated first; the iteration
 * count is bounded by MAX_FLIGHT_TIME_S / dtS and a non-landing flight throws.
 */
function integrate(
  launch: LaunchConditions,
  env: FlightEnvironment,
  collect?: (point: TrajectoryPoint) => void,
): FlightResult {
  validateLaunch(launch);
  validateEnvironment(env);
  const model = env.model ?? GOLF_BALL;
  validateModel(model);
  const wind = env.wind ?? CALM_WIND;
  const densityKgM3 = env.densityKgM3;
  const dtS = env.dtS ?? 0.002;
  const elevation = env.landingElevationM ?? 0;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const angle = rad(launch.launchAngleDeg);
  const dir = rad(launch.launchDirectionDeg);
  const v0 = launch.speedMs;
  let s: State = {
    x: 0,
    y: 0,
    z: 0,
    vx: v0 * Math.cos(angle) * Math.cos(dir),
    vy: v0 * Math.cos(angle) * Math.sin(dir),
    vz: v0 * Math.sin(angle),
    t: 0,
    omega: (launch.spinRpm * 2 * Math.PI) / 60,
  };
  let apex = 0;
  const maxSteps = Math.ceil(MAX_FLIGHT_TIME_S / dtS) + 1;
  let steps = 0;
  for (;;) {
    if (++steps > maxSteps || s.t > MAX_FLIGHT_TIME_S)
      throw new Error(`Flight did not land within ${MAX_FLIGHT_TIME_S} s (dt=${dtS})`);
    const k1 = derivatives(s, densityKgM3, wind, model, env.variation);
    const k2 = derivatives(addState(s, k1, dtS / 2), densityKgM3, wind, model, env.variation);
    const k3 = derivatives(addState(s, k2, dtS / 2), densityKgM3, wind, model, env.variation);
    const k4 = derivatives(addState(s, k3, dtS), densityKgM3, wind, model, env.variation);
    const next = addState(
      addState(addState(addState(s, k1, dtS / 6), k2, dtS / 3), k3, dtS / 3),
      k4,
      dtS / 6,
    );
    next.t = s.t + dtS;
    next.omega = s.omega + ((k1.omegaDot + 2 * k2.omegaDot + 2 * k3.omegaDot + k4.omegaDot) / 6) * dtS;
    if (next.z > apex) apex = next.z;
    collect?.({
      t: next.t,
      x: next.x,
      y: next.y,
      z: next.z,
      speedMs: Math.hypot(next.vx, next.vy, next.vz),
    });
    // Ground contact requires a REAL DESCENDING CROSSING of the landing plane
    // (s above it, next at/below) — never merely "below the plane and slowing
    // down", which would falsely report a landing at the apex when the plane
    // sits above the apex. Exception: a launch that starts on/below the plane
    // and is already descending (zero/negative launch angle without enough
    // lift) contacts immediately at the launch point.
    const crossed = s.z > elevation && next.z <= elevation;
    const immediate =
      s.t === 0 && s.z <= elevation && s.vz <= 0 && next.z <= elevation;
    if (crossed || immediate) {
      // Linear interpolation of the contact point between s and next,
      // clamped to the segment; the immediate case contacts at the launch.
      const denom = s.z - next.z;
      const f = crossed && denom > 1e-12 ? clamp01((s.z - elevation) / denom) : 0;
      const x = s.x + (next.x - s.x) * f;
      const y = s.y + (next.y - s.y) * f;
      const vx = s.vx + (next.vx - s.vx) * f;
      const vy = s.vy + (next.vy - s.vy) * f;
      const vz = s.vz + (next.vz - s.vz) * f;
      return {
        carryM: x,
        lateralM: y,
        radialCarryM: Math.hypot(x, y),
        apexM: apex,
        flightTimeS: s.t + f * dtS,
        landingSpeedMs: Math.hypot(vx, vy, vz),
        steps,
      };
    }
    // The ball is descending and already at/below the landing plane without
    // ever having crossed it from above: the plane is unreachable. Report that
    // instead of fabricating a landing (and any downstream correction).
    if (s.t > 0 && s.vz <= 0 && s.z <= elevation) {
      throw new Error(
        `Landing plane at ${elevation} m is unreachable (apex ${apex.toFixed(2)} m); no contact reported`,
      );
    }
    s = next;
  }
}

/**
 * Integrate the trajectory until first ground contact. Returns carry
 * (longitudinal), lateral offset, radial carry, apex, flight time, landing
 * speed and the step count. Launch at origin, z = 0.
 */
export function simulateFlight(
  launch: LaunchConditions,
  env: FlightEnvironment,
): FlightResult {
  return integrate(launch, env);
}

/** Full trajectory samples (every integration step) for exploratory/lab views. */
export function simulateTrajectory(
  launch: LaunchConditions,
  env: FlightEnvironment,
): TrajectoryPoint[] {
  const points: TrajectoryPoint[] = [{ t: 0, x: 0, y: 0, z: 0, speedMs: launch.speedMs }];
  integrate(launch, env, (p) => points.push(p));
  return points;
}

/**
 * Model-difference correction (candidate architecture, W3):
 *   normalizedCarry = measuredCarry + simulatedReferenceCarry − simulatedActualCarry
 * The measured value is kept; only the simulated difference is applied.
 */
export function modelDifferenceCorrection(opts: {
  measuredCarryM: number;
  launch: LaunchConditions;
  actualDensityKgM3: number;
  referenceDensityKgM3: number;
  actualWind: WindVector;
  referenceWind?: WindVector;
  model?: BallModel;
  dtS?: number;
  /** Landing elevation for the actual simulation (flat-carry semantics). */
  actualLandingElevationM?: number;
  /** Landing elevation for the reference simulation (usually the same). */
  referenceLandingElevationM?: number;
}): {
  normalizedCarryM: number;
  simulatedActualCarryM: number;
  simulatedReferenceCarryM: number;
  actual: FlightResult;
  reference: FlightResult;
} {
  const model = opts.model ?? GOLF_BALL;
  const actual = simulateFlight(opts.launch, {
    densityKgM3: opts.actualDensityKgM3,
    wind: opts.actualWind,
    model,
    dtS: opts.dtS,
    landingElevationM: opts.actualLandingElevationM ?? 0,
  });
  const reference = simulateFlight(opts.launch, {
    densityKgM3: opts.referenceDensityKgM3,
    wind: opts.referenceWind ?? CALM_WIND,
    model,
    dtS: opts.dtS,
    landingElevationM: opts.referenceLandingElevationM ?? opts.actualLandingElevationM ?? 0,
  });
  return {
    normalizedCarryM: opts.measuredCarryM + reference.carryM - actual.carryM,
    simulatedActualCarryM: actual.carryM,
    simulatedReferenceCarryM: reference.carryM,
    actual,
    reference,
  };
}
