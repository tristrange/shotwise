import type { AvailableLandingModel } from './prediction';

/** Local metres, x right and y up the hole. Rings are simple polygons, with
 * an optional repeated closing vertex. The boundary belongs to its polygon.
 */
export type Point = { x: number; y: number };
export type Hazard = { kind: 'water' | 'bunker'; ring: readonly Point[] };
export type Approach = {
  player: Point;
  centre: Point;
  green: readonly Point[];
  hazards: readonly Hazard[];
};
export type Outcome = 'green' | 'bunker' | 'water' | 'other';
export const LANDING_OUTCOMES: readonly Outcome[] = [
  'green',
  'bunker',
  'water',
  'other',
];
export type Frequencies = Record<Outcome, number>;
type LandingMarker = { point: Point; outcome: Outcome; weight: number };
type ApproachSummary = { frequencies: Frequencies; meanDistanceM: number };

const EDGE_TOLERANCE_M = 1e-8;

export function containsPoint(ring: readonly Point[], point: Point): boolean {
  let previous = ring.at(-1);
  if (!previous || ring.length < 3) return false;
  let inside = false;
  for (const current of ring) {
    const dx = current.x - previous.x;
    const dy = current.y - previous.y;
    const px = point.x - previous.x;
    const py = point.y - previous.y;
    if (
      Math.abs(dx * py - dy * px) <=
        EDGE_TOLERANCE_M * (Math.abs(dx) + Math.abs(dy)) &&
      point.x >= Math.min(previous.x, current.x) - EDGE_TOLERANCE_M &&
      point.x <= Math.max(previous.x, current.x) + EDGE_TOLERANCE_M &&
      point.y >= Math.min(previous.y, current.y) - EDGE_TOLERANCE_M &&
      point.y <= Math.max(previous.y, current.y) + EDGE_TOLERANCE_M
    )
      return true;
    if (current.y > point.y !== previous.y > point.y && px < (dx * py) / dy) {
      inside = !inside;
    }
    previous = current;
  }
  return inside;
}

function classify(hole: Approach, point: Point): Outcome {
  let bunker = false;
  for (const hazard of hole.hazards) {
    if (!containsPoint(hazard.ring, point)) continue;
    if (hazard.kind === 'water') return 'water';
    bunker = true;
  }
  if (bunker) return 'bunker';
  return containsPoint(hole.green, point) ? 'green' : 'other';
}

function measure(
  hole: Approach,
  aim: Point,
  model: AvailableLandingModel,
  markers?: LandingMarker[],
): ApproachSummary {
  const dx = aim.x - hole.player.x;
  const dy = aim.y - hole.player.y;
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length === 0)
    throw new RangeError('Aim must be distinct from the player position');
  const x = dx / length;
  const y = dy / length;
  const frequencies: Frequencies = { green: 0, bunker: 0, water: 0, other: 0 };
  let mass = 0;
  let distance = 0;
  for (const { forwardM, rightM, weight } of model.landings) {
    const point = {
      x: hole.player.x + forwardM * x + rightM * y,
      y: hole.player.y + forwardM * y - rightM * x,
    };
    const outcome = classify(hole, point);
    frequencies[outcome] += weight;
    mass += weight;
    distance +=
      weight * Math.hypot(point.x - hole.centre.x, point.y - hole.centre.y);
    markers?.push({ point, outcome, weight });
  }
  for (const outcome of LANDING_OUTCOMES) frequencies[outcome] /= mass;
  return { frequencies, meanDistanceM: distance / mass };
}

export function evaluateApproach(
  hole: Approach,
  aim: Point,
  model: AvailableLandingModel,
) {
  const markers: LandingMarker[] = [];
  return { ...measure(hole, aim, model, markers), markers };
}

export type Objective =
  | { kind: 'green' }
  | { kind: 'water' }
  | { kind: 'distance' }
  | { kind: 'weighted'; costs: Frequencies };
type Candidate = ApproachSummary & { clubId: string; aim: Point };

function rank(
  candidate: Candidate,
  centre: Point,
  objective: Objective,
): number[] {
  const { frequencies: f, meanDistanceM, aim } = candidate;
  let score: number;
  switch (objective.kind) {
    case 'green':
      score = -f.green;
      break;
    case 'water':
      score = f.water;
      break;
    case 'distance':
      score = meanDistanceM;
      break;
    case 'weighted': {
      const c = objective.costs;
      score =
        f.green * c.green +
        f.bunker * c.bunker +
        f.water * c.water +
        f.other * c.other;
      break;
    }
  }
  return [
    score,
    f.water,
    -f.green,
    meanDistanceM,
    Math.hypot(aim.x - centre.x, aim.y - centre.y),
    aim.x,
    aim.y,
  ];
}

function precedes(a: number[], b: number[]): boolean {
  for (const [i, value] of a.entries()) {
    const diff = value - (b[i] ?? value);
    if (Math.abs(diff) > 1e-10) return diff < 0;
  }
  return false;
}

export function optimizeApproach({
  hole,
  models,
  aims,
  objective,
}: {
  hole: Approach;
  models: readonly AvailableLandingModel[];
  aims: readonly Point[];
  objective: Objective;
}): Candidate | null {
  const context = models[0];
  if (!context) return null;
  const protocol =
    context.basis === 'synthetic' ? undefined : context.protocolId;
  let best: { candidate: Candidate; rank: number[] } | null = null;
  // Stable ID order is the last tie-break. All actions use the same fixed
  // empirical support for a given club, including its rare observed misses.
  for (const model of [...models].sort((a, b) =>
    a.clubId < b.clubId ? -1 : a.clubId > b.clubId ? 1 : 0,
  )) {
    if (
      model.basis !== context.basis ||
      (model.basis !== 'synthetic' && model.protocolId !== protocol)
    ) {
      throw new RangeError(
        'Club and aim search requires one compatible landing basis and protocol',
      );
    }
    for (const aim of aims) {
      const candidate = {
        clubId: model.clubId,
        aim,
        ...measure(hole, aim, model),
      };
      const order = rank(candidate, hole.centre, objective);
      if (!best || precedes(order, best.rank))
        best = { candidate, rank: order };
    }
  }
  return best?.candidate ?? null;
}
