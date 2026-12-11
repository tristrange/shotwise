/**
 * Experimental ball-flight model (roadmap §15 W3, ADR-0010) — development-only
 * proof of concept. NOT wired into any production view; no corrected carry is
 * exposed in the app. Pure point-mass integration used by
 * app/scripts/weather-poc.ts and unit tests.
 *
 * Model: gravity + quadratic aerodynamic drag + spin-dependent Magnus lift.
 *   F_drag = ½ ρ C_D A |v_air| v_air        (opposes motion relative to air)
 *   F_lift = ½ ρ C_L A |v_air|²  n_lift      (Magnus, n_lift ⟂ v_air in the
 *                                            plane of the spin axis)
 * with C_L = clSlope · s, s = r·ω / |v_air| the spin factor, and exponential
 * spin decay ω(t) = ω0 · exp(−t/τ). C_D is treated as constant (Reynolds
 * effects folded into the sensitivity range). Coefficients are the published
 * ranges for a golf ball (Bearman & Harvey 1976; Davies et al. 2010,
 * Proc. IMechE Part C — formulas/facts, no code reused): C_D ≈ 0.2–0.35,
 * C_L ≈ (1–2)·s for s ≲ 0.3, spin decay τ ≈ 1.5–4 s. Wind enters through the
 * air-relative velocity; a 10 m measurement is NOT assumed to describe the
 * whole flight (see docs/weather-normalization.md §5).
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
  /** Launch angle above horizontal, degrees. */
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

export type FlightResult = {
  carryM: number;
  lateralM: number;
  apexM: number;
  flightTimeS: number;
  landingSpeedMs: number;
};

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
): Omit<State, 't' | 'omega'> & { omegaDot: number } {
  const vax = s.vx - wind.downrangeMs;
  const vay = s.vy - wind.crossMs;
  const vaz = s.vz - wind.upMs;
  const vAir = Math.hypot(vax, vay, vaz);
  const area = Math.PI * model.radiusM ** 2;
  const q = 0.5 * densityKgM3 * area * vAir; // ½ρA|v|
  const spinFactor = (model.radiusM * s.omega) / Math.max(vAir, 1e-6);
  const cd = model.cd;
  const cl = Math.min(model.clSlope * spinFactor, model.clMax);
  // Drag: −q·cd·v_air. Lift: magnitude q·cl·|v_air|, direction ⟂ v_air in the
  // plane containing the spin axis. For pure backspin with the axis along −y
  // (cross-range), lift is perpendicular to v_air in the x-z plane:
  //   n_lift ∝ (−vaz, 0, vax) normalized-ish (for horizontal-ish flight the
  //   vertical component dominates). General form: n = (ω × v_air)/|ω × v_air|.
  const wx = 0;
  const wy = -s.omega; // backspin axis points to the left of the shot (−y)
  const wz = 0;
  // ω × v_air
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

/**
 * Integrate the trajectory with RK4 until first ground contact (z ≤ 0).
 * Returns carry (downrange distance), lateral offset, apex, flight time and
 * landing speed. Launch at origin, z = 0.
 */
export function simulateFlight(
  launch: LaunchConditions,
  densityKgM3: number,
  wind: WindVector = CALM_WIND,
  model: BallModel = GOLF_BALL,
  dtS = 0.002,
): FlightResult {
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
  for (;;) {
    const k1 = derivatives(s, densityKgM3, wind, model);
    const k2 = derivatives(addState(s, k1, dtS / 2), densityKgM3, wind, model);
    const k3 = derivatives(addState(s, k2, dtS / 2), densityKgM3, wind, model);
    const k4 = derivatives(addState(s, k3, dtS), densityKgM3, wind, model);
    const next = addState(
      addState(addState(addState(s, k1, dtS / 6), k2, dtS / 3), k3, dtS / 3),
      k4,
      dtS / 6,
    );
    next.t = s.t + dtS;
    next.omega = s.omega + ((k1.omegaDot + 2 * k2.omegaDot + 2 * k3.omegaDot + k4.omegaDot) / 6) * dtS;
    if (next.z > apex) apex = next.z;
    if (next.z <= 0 && next.t > 0.05) {
      // Linear interpolation of the landing point between s and next.
      const f = s.z / (s.z - next.z);
      const x = s.x + (next.x - s.x) * f;
      const y = s.y + (next.y - s.y) * f;
      const v = Math.hypot(next.vx, next.vy, next.vz);
      return {
        carryM: x,
        lateralM: y,
        apexM: apex,
        flightTimeS: next.t,
        landingSpeedMs: v,
      };
    }
    s = next;
    if (s.t > 30) throw new Error('Flight did not land within 30 s');
  }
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
}): { normalizedCarryM: number; simulatedActualCarryM: number; simulatedReferenceCarryM: number } {
  const model = opts.model ?? GOLF_BALL;
  const simulatedActualCarryM = simulateFlight(
    opts.launch,
    opts.actualDensityKgM3,
    opts.actualWind,
    model,
  ).carryM;
  const simulatedReferenceCarryM = simulateFlight(
    opts.launch,
    opts.referenceDensityKgM3,
    opts.referenceWind ?? CALM_WIND,
    model,
  ).carryM;
  return {
    normalizedCarryM:
      opts.measuredCarryM + simulatedReferenceCarryM - simulatedActualCarryM,
    simulatedActualCarryM,
    simulatedReferenceCarryM,
  };
}
