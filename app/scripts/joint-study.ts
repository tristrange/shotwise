/** Synthetic W4 only. Exhaust the finite design, sharing flights across observations. */
import {
  simulateFlight,
  CALM_WIND,
  type FlightVariation,
  type FlightResult,
} from '../src/domain/ballFlight';
import { candidateModel } from '../src/domain/inverseModel';
import {
  referenceAirDensityKgM3,
  windComponents,
} from '../src/domain/environment';
import { quantile } from '../src/domain/statistics';

const dtS = process.argv.includes('--fine') ? 0.005 : 0.01;
const nominal = {
  spinRpm: 2500,
  cd: 0.21,
  clSlope: 2.75,
  spinDecayTauS: 2.5,
  speedMs: 70,
  launchAngleDeg: 11,
  launchDirectionDeg: 5,
  wind: 6,
  from: 300,
  bearing: 270,
  density: 1.27,
  profile: 0,
  gust: 0,
  elevation: 0,
};
type Scenario = typeof nominal;
function flight(
  p: Scenario,
  reference: boolean,
  alternative: FlightVariation = {},
) {
  const c = windComponents({
    windSpeedMs: p.wind,
    windFromDeg: p.from,
    shotBearingDeg: p.bearing,
  })!;
  const variation: FlightVariation = { ...alternative };
  if (!reference && !alternative.windAt && (p.profile || p.gust)) {
    variation.windAt = (z, t, w) => {
      const scale =
        (Math.max(1, z) / 10) ** p.profile * (1 + p.gust * Math.sin(2 * t));
      return {
        downrangeMs: w.downrangeMs * scale,
        crossMs: w.crossMs * scale,
        upMs: 0,
      };
    };
  }
  return simulateFlight(p, {
    model: candidateModel(p),
    dtS,
    landingElevationM: p.elevation,
    densityKgM3: reference ? referenceAirDensityKgM3() : p.density,
    wind: reference
      ? CALM_WIND
      : { downrangeMs: -c.headwindMs, crossMs: c.crosswindRightMs, upMs: 0 },
    variation,
  });
}
const off = {
  ...nominal,
  spinRpm: 2670,
  cd: 0.215,
  clSlope: 2.67,
  launchAngleDeg: 11.2,
  speedMs: 69.9,
  profile: 0.11,
  gust: 0.08,
};
const drag: FlightVariation = {
  dragAt: (v, cd) => cd * (1 + 0.22 * Math.tanh((v - 45) / 12)),
};
const shear: FlightVariation = {
  windAt: (z, t, w) => ({
    ...w,
    downrangeMs: w.downrangeMs * (z < 10 ? 0.25 : 1.8) + 2 * Math.cos(t),
  }),
};
function observation(
  name: string,
  p: Scenario,
  variation: FlightVariation = {},
  noise = 0,
) {
  const actual = flight(p, false, variation);
  // Remove wind variation at reference, preserve structural aerodynamics.
  const ref = flight(p, true, { ...variation, windAt: undefined });
  return { name, actual, ref, noise };
}
const truths = [
  observation('control', nominal),
  observation('off-grid noisy', off, {}, 0.6),
  observation('speed drag', off, drag),
  observation('tilt', off, { axisTiltDeg: 25 }),
  observation('shear', off, shear),
  observation('weak wind', { ...off, wind: 1 }, drag),
  observation('outside', { ...off, spinRpm: 6800, wind: 14 }, shear),
];
type Distance = keyof Pick<FlightResult, 'carryM' | 'radialCarryM'>;
function study(distance: Distance) {
  return truths.map(({ name, actual, ref, noise }) => ({
    name,
    distance,
    carry: actual[distance] + noise,
    apex: actual.apexM - noise / 2,
    target: ref[distance],
    corrections: [] as number[],
  }));
}
const trials = [...study('carryM'), ...study('radialCarryM')];
const axes: Partial<Record<keyof Scenario, number[]>> = {
  spinRpm: [2000, 2500, 3000],
  cd: [0.21, 0.23],
  clSlope: [2.5, 2.75],
  spinDecayTauS: [2.5, 3],
  speedMs: [70, 69.6],
  launchAngleDeg: [11, 11.4],
  launchDirectionDeg: [5, 6],
  wind: [4, 6, 8],
  from: [285, 300],
  bearing: [270, 280],
  density: [1.23, 1.27],
  profile: [0, 0.16],
  gust: [0, 0.2],
  elevation: [0, -2],
};
const keys = Object.keys(axes) as (keyof Scenario)[];
const size = keys.reduce((n, k) => n * axes[k]!.length, 1);
if (size > 40000) throw new Error('Exceeded joint study budget');
let references = 0;
function search(p: Scenario, i = 0) {
  const key = keys[i];
  if (key) {
    for (const value of axes[key]!) search({ ...p, [key]: value }, i + 1);
    return;
  }
  const actual = flight(p, false);
  let ref: FlightResult | undefined;
  for (const t of trials) {
    const simulated = actual[t.distance];
    if (
      Math.abs(simulated - t.carry) > 1 ||
      Math.abs(actual.apexM - t.apex) > 1.5
    )
      continue;
    if (!ref) {
      ref = flight(p, true);
      references++;
    }
    t.corrections.push(ref[t.distance] - simulated);
  }
}
search(nominal);
console.log({ size, references });
for (const t of trials) {
  const xs = t.corrections;
  const median = quantile(xs, 0.5);
  const needed = t.target - t.carry;
  console.log(
    t.name,
    t.distance,
    xs.length,
    ...[
      needed,
      quantile(xs, 0),
      quantile(xs, 1),
      median,
      Math.abs(needed),
      median === null ? null : Math.abs(median - needed),
    ].map((x) => x?.toFixed(2) ?? '—'),
  );
}
