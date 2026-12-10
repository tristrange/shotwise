import type { Basis } from '../model';

export type LandingBasis = 'synthetic' | Basis;
export type LandingPair = { forwardM: number; rightM: number };
export type WeightedLanding = LandingPair & { weight: number; visitId: string };

/** Coordinates must describe one first-landing endpoint in the shot's aim frame.
 * Exact duplicates share a shot ID. Conflicting copies of an ID are invalid.
 * Visits represent independent practice days.
 * A source adapter must establish endpoint and basis compatibility before
 * setting a basis other than "unverified". The engine has no CSV conversion.
 */
export type LandingObservation = {
  id: string;
  clubId: string | null;
  visitId: string;
  basis: LandingBasis | 'unverified';
  intent: 'confirmed-full' | 'assessed-full' | 'partial' | 'unknown';
  contact: 'typical' | 'mishit' | 'uncertain';
  excluded: boolean;
  forwardM: number | null;
  rightM: number | null;
};

export const LANDING_EVIDENCE_MINIMUM = {
  pairs: 30,
  visits: 3,
  pairsPerVisit: 5,
} as const;

type LandingRequest = { clubId: string } & (
  { basis: 'synthetic' } | { basis: Basis; protocolId: string }
);
type LandingEvidence = {
  clubRows: number;
  excluded: number;
  partial: number;
  unknownIntent: number;
  assessedFull: number;
  incompatibleBasis: number;
  missingPair: number;
  paired: number;
  pairedVisits: number;
  used: number;
  qualifyingVisits: number;
  usedMishits: number;
  usedUncertainContact: number;
};

export type AvailableLandingModel = LandingRequest & {
  kind: 'available';
  evidence: LandingEvidence;
  landings: readonly [WeightedLanding, ...WeightedLanding[]];
};
export type LandingModel =
  | AvailableLandingModel
  | (LandingRequest & {
      kind: 'withheld';
      evidence: LandingEvidence;
    });

function sameObservation(
  a: LandingObservation,
  b: LandingObservation,
): boolean {
  return (
    a.clubId === b.clubId &&
    a.visitId === b.visitId &&
    a.basis === b.basis &&
    a.intent === b.intent &&
    a.contact === b.contact &&
    a.excluded === b.excluded &&
    Object.is(a.forwardM, b.forwardM) &&
    Object.is(a.rightM, b.rightM)
  );
}

export function buildLandingModel(
  observations: readonly LandingObservation[],
  request: LandingRequest,
): LandingModel {
  const evidence: LandingEvidence = {
    clubRows: 0,
    excluded: 0,
    partial: 0,
    unknownIntent: 0,
    assessedFull: 0,
    incompatibleBasis: 0,
    missingPair: 0,
    paired: 0,
    pairedVisits: 0,
    used: 0,
    qualifyingVisits: 0,
    usedMishits: 0,
    usedUncertainContact: 0,
  };
  const visits = new Map<
    string,
    { pair: LandingPair; contact: LandingObservation['contact'] }[]
  >();
  const seen = new Map<string, LandingObservation>();
  for (const shot of [...observations].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  )) {
    const prior = seen.get(shot.id);
    if (prior) {
      if (!sameObservation(prior, shot))
        throw new RangeError('Conflicting copies of a landing observation');
      continue;
    }
    seen.set(shot.id, shot);
    if (shot.clubId !== request.clubId) continue;
    evidence.clubRows += 1;
    if (shot.excluded) evidence.excluded += 1;
    else if (shot.intent === 'partial') evidence.partial += 1;
    else if (shot.intent === 'unknown') evidence.unknownIntent += 1;
    else if (shot.intent === 'assessed-full') evidence.assessedFull += 1;
    else if (shot.basis !== request.basis) evidence.incompatibleBasis += 1;
    else {
      const { forwardM, rightM } = shot;
      if (
        forwardM === null ||
        rightM === null ||
        !Number.isFinite(forwardM) ||
        !Number.isFinite(rightM)
      ) {
        evidence.missingPair += 1;
        continue;
      }
      const visit = visits.get(shot.visitId) ?? [];
      visit.push({ pair: { forwardM, rightM }, contact: shot.contact });
      visits.set(shot.visitId, visit);
      evidence.paired += 1;
    }
  }

  evidence.pairedVisits = visits.size;
  const qualifying = [...visits].filter(
    ([, visit]) => visit.length >= LANDING_EVIDENCE_MINIMUM.pairsPerVisit,
  );
  evidence.qualifyingVisits = qualifying.length;
  const landings = qualifying.flatMap(([visitId, visit]) => {
    const weight = 1 / (qualifying.length * visit.length);
    return visit.map(({ pair, contact }) => {
      if (contact === 'mishit') evidence.usedMishits += 1;
      if (contact === 'uncertain') evidence.usedUncertainContact += 1;
      return { ...pair, weight, visitId };
    });
  });
  evidence.used = landings.length;

  const [first, ...rest] = landings;
  return first &&
    landings.length >= LANDING_EVIDENCE_MINIMUM.pairs &&
    qualifying.length >= LANDING_EVIDENCE_MINIMUM.visits
    ? { ...request, kind: 'available', evidence, landings: [first, ...rest] }
    : { ...request, kind: 'withheld', evidence };
}

/** Draw whole pairs with replacement from the empirical mass. These draws
 * approximate that mass and introduce no additional evidence or confidence.
 */
export function resampleLandings(
  model: AvailableLandingModel,
  count: number,
  seed: number,
): LandingPair[] {
  if (!Number.isSafeInteger(count) || count < 0)
    throw new RangeError('Invalid sample count');
  let sum = 0;
  const cumulative = model.landings.map(({ weight }) => (sum += weight));
  let state = seed >>> 0;
  return Array.from({ length: count }, () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const value = (state / 4294967296) * sum;
    let low = 0;
    let high = cumulative.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if ((cumulative[mid] ?? sum) > value) high = mid;
      else low = mid + 1;
    }
    const { forwardM, rightM } = model.landings[low] ?? model.landings[0];
    return { forwardM, rightM };
  });
}
