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
 * that satisfy this contract.
 */
export type VerifiedLanding = LandingPair & {
  basis: Basis;
  protocolId: string;
};

export function personalLandingModel({
  data,
  equipmentId,
  endpoints,
  basis,
  protocolId,
  from,
  through,
}: {
  data: Dataset;
  equipmentId: string;
  endpoints: ReadonlyMap<string, VerifiedLanding>;
  basis: Basis;
  protocolId: string;
  from?: string;
  through: string;
}) {
  const request = { clubId: equipmentId, basis, protocolId };
  const equipment = data.equipment.find((item) => item.id === equipmentId);
  if (
    equipment?.status !== 'in-bag' ||
    isConventionalWedge(equipment.inrangeLabel)
  ) {
    return buildLandingModel([], request);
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
  return buildLandingModel(observations, request);
}
