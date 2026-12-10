import type { AvailableLandingModel } from './prediction';

import {
  containsPoint,
  prepareSurface,
  type MultiPolygon,
  type Point,
} from './geometry';

export { containsPoint, type Point } from './geometry';

export type Hazard = { kind: 'water' | 'bunker'; ring: readonly Point[] };
type Position = { player: Point; centre: Point };
export type VirtualApproach = Position & {
  green: readonly Point[];
  hazards: readonly Hazard[];
};
export type MappedSurface = {
  id: string;
  kind:
    | 'green'
    | 'other-green'
    | 'bunker'
    | 'water'
    | 'fairway'
    | 'unknown'
    | 'out-of-bounds';
  polygons: MultiPolygon;
};
export type MappedApproach = Position & { surfaces: readonly MappedSurface[] };
export type Approach = VirtualApproach | MappedApproach;
export type Outcome =
  'green' | 'bunker' | 'water' | 'other' | 'unknown' | 'out-of-bounds';
export const LANDING_OUTCOMES: readonly Outcome[] = [
  'green',
  'bunker',
  'water',
  'out-of-bounds',
  'other',
  'unknown',
];
export type Frequencies = Record<Outcome, number>;
type LandingMarker = { point: Point; outcome: Outcome; weight: number };
type ApproachSummary = { frequencies: Frequencies; meanDistanceM: number };

function prepareClassifier(hole: Approach): (point: Point) => Outcome {
  if ('surfaces' in hole) {
    const surfaces = hole.surfaces.map(({ kind, polygons }) => ({
      kind,
      contains: prepareSurface(polygons),
    }));
    return (point) => {
      let outcome: Outcome | undefined;
      let fairway = false;
      for (const { kind, contains } of surfaces) {
        if (!contains(point)) continue;
        if (kind === 'fairway') {
          fairway = true;
          continue;
        }
        const landing = kind === 'other-green' ? 'other' : kind;
        if (outcome && outcome !== landing) return 'unknown';
        outcome = landing;
      }
      return outcome ?? (fairway ? 'other' : 'unknown');
    };
  }
  return (point) => {
    let bunker = false;
    for (const hazard of hole.hazards) {
      if (!containsPoint(hazard.ring, point)) continue;
      if (hazard.kind === 'water') return 'water';
      bunker = true;
    }
    if (bunker) return 'bunker';
    return containsPoint(hole.green, point) ? 'green' : 'other';
  };
}

function measure(
  hole: Approach,
  aim: Point,
  model: AvailableLandingModel,
  classify: (point: Point) => Outcome,
  markers?: LandingMarker[],
): ApproachSummary {
  const dx = aim.x - hole.player.x;
  const dy = aim.y - hole.player.y;
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length === 0)
    throw new RangeError('Aim must be distinct from the player position');
  const x = dx / length;
  const y = dy / length;
  const frequencies: Frequencies = {
    green: 0,
    bunker: 0,
    water: 0,
    other: 0,
    unknown: 0,
    'out-of-bounds': 0,
  };
  let mass = 0;
  let distance = 0;
  for (const { forwardM, rightM, weight } of model.landings) {
    const point = {
      x: hole.player.x + forwardM * x + rightM * y,
      y: hole.player.y + forwardM * y - rightM * x,
    };
    const outcome = classify(point);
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
  return {
    ...measure(hole, aim, model, prepareClassifier(hole), markers),
    markers,
  };
}

export type Objective =
  | { kind: 'green' }
  | { kind: 'water' }
  | { kind: 'distance' }
  | {
      kind: 'weighted';
      costs: Record<'green' | 'bunker' | 'water' | 'other', number> &
        Partial<Record<'unknown' | 'out-of-bounds', number>>;
    };
export type Candidate = ApproachSummary & {
  clubId: string;
  aim: Point;
  direction: Point;
  evidence: AvailableLandingModel['evidence'];
  basis: AvailableLandingModel['basis'];
};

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
      // Virtual callers have no unknown or OB outcome. Mapped searches
      // require deliberate costs when either of those outcomes is possible.
      if (
        (f.unknown > 0 && c.unknown === undefined) ||
        (f['out-of-bounds'] > 0 && c['out-of-bounds'] === undefined)
      )
        throw new RangeError(
          'Set explicit costs for unknown and out-of-bounds landings',
        );
      score =
        f.green * c.green +
        f.bunker * c.bunker +
        f.water * c.water +
        f.other * c.other +
        f.unknown * (c.unknown ?? 0) +
        f['out-of-bounds'] * (c['out-of-bounds'] ?? 0);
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

export function prepareCandidateEvaluation(
  hole: Approach,
  models: readonly AvailableLandingModel[],
) {
  const context = models[0];
  const orderedModels = [...models].sort((a, b) =>
    a.clubId < b.clubId ? -1 : a.clubId > b.clubId ? 1 : 0,
  );
  for (const model of orderedModels) {
    if (
      context &&
      (model.basis !== context.basis ||
        (model.basis !== 'synthetic' &&
          context.basis !== 'synthetic' &&
          model.protocolId !== context.protocolId))
    )
      throw new RangeError(
        'Club and aim search requires one compatible landing basis and protocol',
      );
  }
  const classify = prepareClassifier(hole);
  return (aims: readonly Point[]): Candidate[] =>
    orderedModels.flatMap((model) =>
      aims.map((aim) => {
        const dx = aim.x - hole.player.x;
        const dy = aim.y - hole.player.y;
        const length = Math.hypot(dx, dy);
        return {
          clubId: model.clubId,
          aim,
          direction: { x: dx / length, y: dy / length },
          evidence: model.evidence,
          basis: model.basis,
          ...measure(hole, aim, model, classify),
        };
      }),
    );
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
  let best: { candidate: Candidate; rank: number[] } | null = null;
  for (const candidate of prepareCandidateEvaluation(hole, models)(aims)) {
    const order = rank(candidate, hole.centre, objective);
    if (!best || precedes(order, best.rank)) best = { candidate, rank: order };
  }
  return best?.candidate ?? null;
}
