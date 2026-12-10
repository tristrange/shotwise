import {
  evaluateApproach,
  prepareCandidateEvaluation,
  type Approach,
  type Candidate,
  type Point,
} from './approach';
import {
  LANDING_EVIDENCE_MINIMUM,
  type AvailableLandingModel,
} from './prediction';

const EPSILON = 1e-10;
const MAX_OFFSET = 24;
const PREFERENCES = [0, 25, 50, 75, 100];

export function severeFrequency({
  frequencies,
}: Pick<Candidate, 'frequencies'>) {
  return frequencies.water + frequencies['out-of-bounds'];
}

function dominates(a: Candidate, b: Candidate) {
  const green = a.frequencies.green - b.frequencies.green;
  const severe = severeFrequency(b) - severeFrequency(a);
  const unknown = b.frequencies.unknown - a.frequencies.unknown;
  const distance = b.meanDistanceM - a.meanDistanceM;
  return (
    green >= -EPSILON &&
    severe >= -EPSILON &&
    unknown >= -EPSILON &&
    distance >= -EPSILON &&
    (green > EPSILON ||
      severe > EPSILON ||
      unknown > EPSILON ||
      distance > EPSILON)
  );
}

export function paretoStrategies(candidates: readonly Candidate[]) {
  return candidates.filter(
    (row) => !candidates.some((other) => dominates(other, row)),
  );
}

const rounded = (value: number) => Math.round(value / EPSILON);
function compareGreen(a: Candidate, b: Candidate) {
  return (
    rounded(b.frequencies.green) - rounded(a.frequencies.green) ||
    rounded(severeFrequency(a)) - rounded(severeFrequency(b)) ||
    rounded(a.frequencies.unknown) - rounded(b.frequencies.unknown) ||
    rounded(a.meanDistanceM) - rounded(b.meanDistanceM) ||
    (a.clubId < b.clubId ? -1 : a.clubId > b.clubId ? 1 : 0) ||
    a.aim.x - b.aim.x ||
    a.aim.y - b.aim.y
  );
}

function exposureLimit(ordered: readonly Candidate[], preference: number) {
  if (!Number.isFinite(preference) || preference < 0 || preference > 100)
    throw new RangeError('Risk preference must be between 0 and 100');
  const first = ordered[0];
  if (!first) return 0;
  const aggressive = severeFrequency(first);
  const conservative = ordered.reduce(
    (best, row) => Math.min(best, severeFrequency(row)),
    aggressive,
  );
  return conservative + (aggressive - conservative) * (1 - preference / 100);
}

/** Unknown-terrain exposure limit. Unmapped areas are not known-severe, but a
 * conservative choice must not shift risk into them: the limit interpolates
 * between the front's least-unknown action and the most-green action's
 * unknown share, exactly like the severe-exposure limit.
 */
export function unknownExposureLimit(
  ordered: readonly Candidate[],
  preference: number,
) {
  if (!Number.isFinite(preference) || preference < 0 || preference > 100)
    throw new RangeError('Risk preference must be between 0 and 100');
  const first = ordered[0];
  if (!first) return 0;
  const aggressive = first.frequencies.unknown;
  const conservative = ordered.reduce(
    (best, row) => Math.min(best, row.frequencies.unknown),
    aggressive,
  );
  return conservative + (aggressive - conservative) * (1 - preference / 100);
}

function constrainedChoice(ordered: readonly Candidate[], preference: number) {
  const severeLimit = exposureLimit(ordered, preference);
  const unknownLimit = unknownExposureLimit(ordered, preference);
  const withinSevere = ordered.filter(
    (row) => severeFrequency(row) <= severeLimit + EPSILON,
  );
  const withinBoth = withinSevere.find(
    (row) => row.frequencies.unknown <= unknownLimit + EPSILON,
  );
  if (withinBoth) return withinBoth;
  // The unknown limit is a hard preference when feasible; when no action
  // satisfies it, take the least-unknown action that respects the severe
  // limit so risk is never shifted into unmapped terrain unnecessarily.
  return withinSevere.reduce<Candidate | undefined>(
    (best, row) =>
      !best || row.frequencies.unknown < best.frequencies.unknown ? row : best,
    undefined,
  );
}

function similarAction(a: Candidate, b: Candidate) {
  return (
    a.clubId === b.clubId &&
    Math.hypot(a.aim.x - b.aim.x, a.aim.y - b.aim.y) <= 3 &&
    Math.abs(a.frequencies.green - b.frequencies.green) <= 0.02 &&
    Math.abs(severeFrequency(a) - severeFrequency(b)) <= 0.02 &&
    Math.abs(a.frequencies.unknown - b.frequencies.unknown) <= 0.02 &&
    Math.abs(a.meanDistanceM - b.meanDistanceM) <= 2
  );
}

export function compareStrategies(
  front: readonly Candidate[],
  preference: number,
) {
  const ordered = [...front].sort(compareGreen);
  const recommended = constrainedChoice(ordered, preference);
  if (!recommended) return null;
  const alternatives: { label: string; action: Candidate }[] = [];
  const closest = ordered.reduce(
    (best, row) => (row.meanDistanceM < best.meanDistanceM ? row : best),
    recommended,
  );
  for (const [label, action] of [
    ['More green', ordered[0]],
    ['Less mapped hazard', constrainedChoice(ordered, 100)],
    ['Closer to target', closest],
    ['Middle ground', constrainedChoice(ordered, 50)],
  ] as const) {
    if (
      action &&
      !similarAction(action, recommended) &&
      !alternatives.some((row) => similarAction(row.action, action))
    ) {
      alternatives.push({ label, action });
      if (alternatives.length === 2) break;
    }
  }
  return {
    recommended,
    alternatives,
    exposureLimit: exposureLimit(ordered, preference),
    unknownLimit: unknownExposureLimit(ordered, preference),
  };
}

function aimFrame({ player, centre }: Approach) {
  const dx = centre.x - player.x;
  const dy = centre.y - player.y;
  const distance = Math.hypot(dx, dy);
  if (!(distance > 0) || !Number.isFinite(distance))
    throw new RangeError('Target must be distinct from the player position');
  return { distance, right: { x: dy / distance, y: -dx / distance } };
}

export function aimAtOffset(hole: Approach, offset: number): Point {
  const { right } = aimFrame(hole);
  return {
    x: hole.centre.x + offset * right.x,
    y: hole.centre.y + offset * right.y,
  };
}

export function lateralAimOffset(hole: Approach, aim: Point) {
  const { right } = aimFrame(hole);
  return (aim.x - hole.centre.x) * right.x + (aim.y - hole.centre.y) * right.y;
}

/** At fixed carry the action depends on bearing. Project front and back
 * target-plane candidates onto the centre plane to evaluate each ray once.
 */
export function searchStrategies(
  hole: Approach,
  models: readonly AvailableLandingModel[],
) {
  const { distance } = aimFrame(hole);
  const evaluate = prepareCandidateEvaluation(hole, models);
  const offsets = new Set<number>();
  const add = (offset: number) => {
    if (Math.abs(offset) <= MAX_OFFSET) offsets.add(Math.round(offset * 4) / 4);
  };
  for (let offset = -MAX_OFFSET; offset <= MAX_OFFSET; offset += 1) add(offset);
  // Stay ahead of the ball when the golfer is a few metres from the target.
  const depth = Math.min(12, distance / 4);
  for (let offset = -MAX_OFFSET; offset <= MAX_OFFSET; offset += 6) {
    add((offset * distance) / (distance - depth));
    add((offset * distance) / (distance + depth));
  }
  const coarse = Array.from(offsets, (offset) => aimAtOffset(hole, offset));
  const candidates = evaluate(coarse);
  const ordered = [...paretoStrategies(candidates)].sort(compareGreen);
  const seeds = [
    ...PREFERENCES.map((preference) => constrainedChoice(ordered, preference)),
    ordered.reduce<Candidate | undefined>(
      (best, row) =>
        !best || row.meanDistanceM < best.meanDistanceM ? row : best,
      undefined,
    ),
  ];
  const initialOffsets = new Set(offsets);
  for (const seed of seeds) {
    if (!seed) continue;
    const offset = lateralAimOffset(hole, seed.aim);
    for (const delta of [-1, -0.5, -0.25, 0.25, 0.5, 1]) add(offset + delta);
  }
  const refined = Array.from(offsets)
    .filter((offset) => !initialOffsets.has(offset))
    .map((offset) => aimAtOffset(hole, offset));
  candidates.push(...evaluate(refined));
  return {
    aims: [...coarse, ...refined],
    candidates,
    front: paretoStrategies(candidates),
  };
}

function omitVisit(
  model: AvailableLandingModel,
  visitId: string,
): AvailableLandingModel | null {
  const pairs = model.landings.filter((pair) => pair.visitId !== visitId);
  const visits = new Map<string, number>();
  for (const pair of pairs)
    visits.set(pair.visitId, (visits.get(pair.visitId) ?? 0) + 1);
  const {
    pairs: minPairs,
    visits: minVisits,
    pairsPerVisit,
  } = LANDING_EVIDENCE_MINIMUM;
  if (
    pairs.length < minPairs ||
    visits.size < minVisits ||
    [...visits.values()].some((count) => count < pairsPerVisit)
  )
    return null;
  const [first, ...rest] = pairs;
  if (!first) return null;
  // Renormalization in the shared evaluator keeps equal visit mass after omission.
  return { ...model, landings: [first, ...rest] };
}

export function visitSensitivity(
  hole: Approach,
  models: readonly AvailableLandingModel[],
  aims: readonly Point[],
  action: Candidate,
  preference: number,
) {
  const visitIds = [
    ...new Set(
      models.flatMap((model) => model.landings.map(({ visitId }) => visitId)),
    ),
  ].sort();
  const omissions = [];
  for (const visitId of visitIds) {
    const heldOut = models.flatMap((model) => {
      const remaining = omitVisit(model, visitId);
      return remaining ? [remaining] : [];
    });
    if (heldOut.length !== models.length) return { kind: 'withheld' } as const;
    const club = heldOut.find(({ clubId }) => clubId === action.clubId);
    const candidates = prepareCandidateEvaluation(hole, heldOut)(aims);
    const next = constrainedChoice(
      [...paretoStrategies(candidates)].sort(compareGreen),
      preference,
    );
    if (!next || !club) return { kind: 'withheld' } as const;
    const fixed = evaluateApproach(hole, action.aim, club);
    omissions.push({
      visitId,
      recommended: next,
      fixedAction: fixed.frequencies,
    });
  }
  return omissions.length
    ? ({ kind: 'available', omissions } as const)
    : ({ kind: 'withheld' } as const);
}

export function bearingOffset(hole: Approach, point: Point) {
  const { distance, right } = aimFrame(hole);
  const x = point.x - hole.player.x;
  const y = point.y - hole.player.y;
  const forward = -x * right.y + y * right.x;
  return forward > 0
    ? (distance * (x * right.x + y * right.y)) / forward
    : null;
}
