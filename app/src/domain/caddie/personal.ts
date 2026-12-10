import { resolveShots } from '../assessment';
import { assignmentStatus } from '../equipment';
import {
  effectiveClub,
  isConventionalWedge,
  isUnknownClub,
  type Basis,
  type Dataset,
} from '../model';
import {
  buildLandingModel,
  type LandingObservation,
  type LandingPair,
} from './prediction';

/** Supplied only by a source that establishes first landing, both Cartesian
 * axes, and a comparable aim protocol. Inrange CSV alone supplies no endpoints
 * that satisfy this contract. The `verified` discriminant keeps tentative
 * radial conversions (radial.ts) from being assignable here, and the gate
 * rejects them at runtime even if force-cast.
 */
export type VerifiedLanding = LandingPair & {
  verified: true;
  basis: Basis;
  protocolId: string;
};

export type PersonalGateInput = {
  data: Dataset;
  equipmentId: string;
  endpoints: ReadonlyMap<string, VerifiedLanding>;
  basis: Basis;
  protocolId: string;
  from?: string;
  through: string;
};

/** The strict verified personal adapter gate: the observations the personal
 * landing model may consider. Assigned physical club, current assignment,
 * confirmed full intent, compatible basis and protocol, active dates and
 * exclusions are all evaluated before fitting. Exported so the readiness
 * domain can report the same population without weakening it.
 */
export function personalGateObservations({
  data,
  equipmentId,
  endpoints,
  protocolId,
  from,
  through,
}: PersonalGateInput): LandingObservation[] {
  for (const endpoint of endpoints.values()) {
    if (endpoint.verified !== true)
      throw new RangeError(
        'Tentative endpoints are not verified landings; the personal adapter rejects them',
      );
  }
  const equipment = data.equipment.find((item) => item.id === equipmentId);
  if (
    equipment?.status !== 'in-bag' ||
    isConventionalWedge(equipment.inrangeLabel)
  ) {
    return [];
  }

  const sessions = data.sessions.filter(
    (session) => !session.archived && session.date <= through,
  );
  const dateBySession = new Map(sessions.map(({ id, date }) => [id, date]));
  const shots = data.shots.filter(({ sessionId }) =>
    dateBySession.has(sessionId),
  );
  const assessments = resolveShots(shots, sessions);
  const assignments = new Map(
    data.equipmentAssignments.map((assignment) => [
      assignment.shotId,
      assignment,
    ]),
  );
  const observations: LandingObservation[] = [];

  for (const [id, row] of assessments) {
    const { shot } = row;
    const date = dateBySession.get(shot.sessionId);
    if (!date || (from && date < from)) continue;
    const assignment = assignments.get(id);
    const label = effectiveClub(shot);
    if (
      assignment?.equipmentId !== equipmentId ||
      assignmentStatus(shot, assignment) !== 'current' ||
      row.suspectedWrongClub ||
      isUnknownClub(label) ||
      isConventionalWedge(label)
    )
      continue;
    const endpoint = endpoints.get(id);
    const intent =
      row.intent === 'full'
        ? shot.review.intent === 'full'
          ? 'confirmed-full'
          : 'assessed-full'
        : row.intent;
    observations.push({
      id,
      clubId: equipmentId,
      visitId: date,
      intent,
      contact: row.contact,
      excluded: shot.review.exclusion.kind === 'excluded',
      basis:
        endpoint && endpoint.protocolId === protocolId
          ? endpoint.basis
          : 'unverified',
      forwardM: endpoint?.forwardM ?? null,
      rightM: endpoint?.rightM ?? null,
    });
  }
  return observations;
}

export function personalLandingModel(input: PersonalGateInput) {
  const { equipmentId, basis, protocolId } = input;
  const request = { clubId: equipmentId, basis, protocolId };
  return buildLandingModel(personalGateObservations(input), request);
}
