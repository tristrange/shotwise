import { resolveShots, resolvedClub } from './assessment';
import { assignmentStatus } from './equipment';
import {
  BASES,
  isConventionalWedge,
  isUnknownClub,
  type AutomaticGoalEvent,
  type Dataset,
  type Session,
  type Shot,
} from './model';
import { recapCohorts } from './recap';
import { quantile } from './statistics';

type Boundary = AutomaticGoalEvent['boundary'];
type Evidence = AutomaticGoalEvent['evidence'][number];
type Series = {
  club: string;
  equipmentId: string | null;
  visits: Map<
    string,
    { session: Session; carries: number[]; shotIds: string[] }
  >;
};

/** A boundary with null time means the whole date was consumed. */
function isAfter(
  visit: Pick<Session, 'date' | 'time'>,
  boundary: Boundary,
): boolean {
  if (visit.date !== boundary.date) return visit.date > boundary.date;
  return (
    visit.time !== null && boundary.time !== null && visit.time > boundary.time
  );
}

function latestBoundary(visits: Pick<Session, 'date' | 'time'>[]): Boundary {
  const date = visits.reduce(
    (latest, visit) => (visit.date > latest ? visit.date : latest),
    '',
  );
  const sameDate = visits.filter((visit) => visit.date === date);
  if (sameDate.some((visit) => visit.time === null))
    return { date, time: null };
  const times = sameDate.map((visit) => visit.time!);
  if (new Set(times).size !== times.length) return { date, time: null };
  return { date, time: times.sort().at(-1)! };
}

function laterBoundary(a: Boundary, b: Boundary): Boundary {
  if (a.date !== b.date) return a.date > b.date ? a : b;
  if (a.time === null || b.time === null) return { date: a.date, time: null };
  return a.time >= b.time ? a : b;
}

function evidenceFor(
  visits: { session: Session; carries: number[]; shotIds: string[] }[],
): Evidence[] {
  return visits.map(({ session, carries, shotIds }) => ({
    sessionId: session.id,
    date: session.date,
    time: session.time,
    n: carries.length,
    p80: quantile(carries, 0.8)!,
    shotIds,
  }));
}

function equipmentForShot(
  shot: Shot,
  assignments: Map<string, Dataset['equipmentAssignments'][number]>,
): string | null {
  const assignment = assignments.get(shot.id);
  return assignment && assignmentStatus(shot, assignment) === 'current'
    ? assignment.equipmentId
    : null;
}

/** Propose at most one append per series using a version-checked dataset snapshot. */
export function proposeAutomaticGoals(
  data: Dataset,
  today: string,
): AutomaticGoalEvent[] {
  const sessions = new Map(
    data.sessions
      .filter((session) => !session.archived && session.date <= today)
      .map((session) => [session.id, session]),
  );
  const assignments = new Map(
    data.equipmentAssignments.map((assignment) => [
      assignment.shotId,
      assignment,
    ]),
  );
  const eligibleShots = data.shots.filter((shot) =>
    sessions.has(shot.sessionId),
  );
  const resolved = resolveShots(
    eligibleShots,
    [...sessions.values()],
    'premium-flat',
  );
  const shotById = new Map(data.shots.map((s) => [s.id, s]));
  const seriesByClub = new Map<string, Map<string | null, Series>>();
  for (const shot of eligibleShots) {
    const session = sessions.get(shot.sessionId);
    const assessment = resolved.get(shot.id);
    const carry = shot.measurements[BASES['premium-flat'].carry];
    if (
      !session ||
      shot.review.exclusion.kind !== 'included' ||
      !assessment ||
      !recapCohorts.broader(assessment) ||
      carry === null ||
      !Number.isFinite(carry) ||
      carry <= 0
    )
      continue;
    const club = resolvedClub(assessment);
    // Raw imports accept longer labels than the personal reference contract.
    // Conventional wedges (GW/SW/LW…) are out of scope for full-swing goals
    // (ADR-0007 §3); their recorded history stays untouched and inactive.
    if (isUnknownClub(club) || isConventionalWedge(club) || club.length > 30) continue;
    const equipmentId = equipmentForShot(shot, assignments);
    const byEquipment =
      seriesByClub.get(club) ?? new Map<string | null, Series>();
    seriesByClub.set(club, byEquipment);
    const series = byEquipment.get(equipmentId) ?? {
      club,
      equipmentId,
      visits: new Map(),
    };
    byEquipment.set(equipmentId, series);
    const visit = series.visits.get(session.id) ?? {
      session,
      carries: [],
      shotIds: [],
    };
    series.visits.set(session.id, visit);
    visit.carries.push(carry);
    visit.shotIds.push(shot.id);
  }
  const proposals: AutomaticGoalEvent[] = [];
  for (const byEquipment of seriesByClub.values()) {
    for (const series of byEquipment.values()) {
      const visits = [...series.visits.values()];
      const carries = visits.flatMap((visit) => visit.carries);
      const history = data.automaticGoalHistory
        .filter(
          (event) =>
            event.club === series.club &&
            event.equipmentId === series.equipmentId,
        )
        .sort((a, b) => a.revision - b.revision);
      const active = history.at(-1);
      const established = carries.length >= 20 && visits.length >= 2;
      if (!active && carries.length >= 10) {
        proposals.push({
          club: series.club,
          equipmentId: series.equipmentId,
          revision: 1,
          valueM: Math.max(1, Math.round(quantile(carries, 0.9)!)),
          reason: 'initial',
          status: established ? 'established' : 'provisional',
          recordedOn: today,
          formulaVersion: 'adaptive-1',
          boundary: latestBoundary(visits.map((visit) => visit.session)),
          evidence: evidenceFor(visits),
        });
        continue;
      }
      if (!active) continue;
      if (active.status === 'provisional' && established) {
        proposals.push({
          ...active,
          revision: active.revision + 1,
          reason: 'established',
          status: 'established',
          recordedOn: today,
          boundary: laterBoundary(
            latestBoundary(visits.map((visit) => visit.session)),
            active.boundary,
          ),
          evidence: evidenceFor(visits),
        });
        continue;
      }
      if (active.status !== 'established') continue;
      // ADR-0007 §1: evidence-quality recalibration. If any shot in the active
      // event's evidence has since been corrected (excluded by review, club
      // corrected away, session archived, or no longer broader-eligible),
      // recompute the goal from the remaining evidence. This is the ONLY path
      // that can lower an established goal — ordinary poor performance never
      // triggers it, and the reason is recorded explicitly in the ledger.
      const corrected = new Set<string>();
      for (const entry of active.evidence)
        for (const id of entry.shotIds) {
          const s = shotById.get(id);
          if (!s) {
            corrected.add(id);
            continue;
          }
          const sess = sessions.get(s.sessionId);
          const r = resolved.get(id);
          if (
            !sess ||
            s.review.exclusion.kind !== 'included' ||
            !r ||
            !recapCohorts.broader(r) ||
            resolvedClub(r) !== series.club
          )
            corrected.add(id);
        }
      if (corrected.size) {
        const remaining = active.evidence
          .map((entry) => {
            const shotIds = entry.shotIds.filter((id) => !corrected.has(id));
            const visitCarries = shotIds.flatMap((id) => {
              const v = shotById.get(id)?.measurements[
                BASES['premium-flat'].carry
              ];
              return v != null && Number.isFinite(v) && v > 0 ? [v] : [];
            });
            return {
              ...entry,
              shotIds,
              n: shotIds.length,
              p80: quantile(visitCarries, 0.8),
            };
          })
          .filter(
            (entry): entry is typeof entry & { p80: number } =>
              entry.n > 0 && entry.p80 !== null,
          );
        const calibration = [...history].reverse().find(
          (event) => event.reason === 'initial' || event.reason === 'increase',
        )!;
        let valueM: number | null = null;
        if (calibration.reason === 'increase') {
          const visits = remaining.filter((entry) => entry.n >= 10);
          if (visits.length === 3)
            valueM = Math.round(quantile(visits.map((entry) => entry.p80!), 0.5)!);
        } else {
          const allCarries = remaining.flatMap((entry) =>
            entry.shotIds.flatMap((id) => [
              shotById.get(id)!.measurements[BASES['premium-flat'].carry]!,
            ]),
          );
          if (allCarries.length >= 10)
            valueM = Math.max(1, Math.round(quantile(allCarries, 0.9)!));
        }
        if (valueM !== null) {
          proposals.push({
            ...active,
            revision: active.revision + 1,
            valueM,
            reason: 'recalibration',
            status: 'established',
            recordedOn: today,
            boundary: laterBoundary(
              latestBoundary(
                remaining.map((entry) => ({ date: entry.date, time: entry.time })),
              ),
              active.boundary,
            ),
            evidence: remaining,
          });
          continue;
        }
        // Recalibration withheld (insufficient remaining evidence): keep the
        // active goal, but do not block the normal increase path below.
      }
      const consumed = new Set(
        history.flatMap((event) =>
          event.evidence.map((entry) => entry.sessionId),
        ),
      );
      const qualifying = visits.filter(
        ({ session, carries: values }) =>
          values.length >= 10 &&
          !consumed.has(session.id) &&
          isAfter(session, active.boundary),
      );
      qualifying.sort(
        (a, b) =>
          b.session.date.localeCompare(a.session.date) ||
          (b.session.time ?? '').localeCompare(a.session.time ?? ''),
      );
      if (qualifying.length < 3) continue;
      const window = qualifying.slice(0, 3);
      const last = window[2]!.session;
      if (
        qualifying
          .slice(3)
          .some(
            ({ session }) =>
              session.date === last.date &&
              (session.time === null ||
                last.time === null ||
                session.time === last.time),
          )
      )
        continue;
      const evidence = evidenceFor(window);
      const median = quantile(
        evidence.map((visit) => visit.p80),
        0.5,
      )!;
      if (median < active.valueM + Math.max(3, active.valueM * 0.03)) continue;
      proposals.push({
        ...active,
        revision: active.revision + 1,
        valueM: Math.round(median),
        reason: 'increase',
        recordedOn: today,
        boundary: latestBoundary(window.map((visit) => visit.session)),
        evidence,
      });
    }
  }
  return proposals;
}

export type EquipmentIdentity =
  | { kind: 'verified'; equipmentId: string }
  | { kind: 'unverified' | 'partial' | 'mixed' };

export function equipmentIdentityForShots(
  data: Dataset,
  shots: Shot[],
): EquipmentIdentity {
  const assignments = new Map(
    data.equipmentAssignments.map((assignment) => [
      assignment.shotId,
      assignment,
    ]),
  );
  const ids = new Set(shots.map((shot) => equipmentForShot(shot, assignments)));
  const assigned = [...ids].filter((id): id is string => id !== null);
  if (assigned.length > 1) return { kind: 'mixed' };
  if (assigned.length && ids.has(null)) return { kind: 'partial' };
  return assigned.length
    ? { kind: 'verified', equipmentId: assigned[0]! }
    : { kind: 'unverified' };
}

export type AutomaticGoalResolution =
  | {
      goal: AutomaticGoalEvent;
      calibration: AutomaticGoalEvent;
      overlap: 'self-referenced' | 'partial' | 'independent';
      equipment: 'verified' | 'unverified';
    }
  | {
      goal: null;
      reason:
        | 'no-shots'
        | 'partial-equipment'
        | 'mixed-equipment'
        | 'no-goal'
        | 'long-label'
        | 'conventional-wedge';
    };

/** Resolve against the exact eligible carry shots used by the rating. */
export function automaticGoalForShots(
  data: Dataset,
  club: string,
  shots: Shot[],
): AutomaticGoalResolution {
  if (!shots.length) return { goal: null, reason: 'no-shots' };
  if (club.length > 30) return { goal: null, reason: 'long-label' };
  // ADR-0007 §3: wedge goal events become inactive by derivation — the ledger
  // rows are preserved for provenance and backups, never deleted or rewritten.
  if (isConventionalWedge(club))
    return { goal: null, reason: 'conventional-wedge' };
  const identity = equipmentIdentityForShots(data, shots);
  if (identity.kind === 'mixed')
    return { goal: null, reason: 'mixed-equipment' };
  if (identity.kind === 'partial')
    return { goal: null, reason: 'partial-equipment' };
  const equipmentId =
    identity.kind === 'verified' ? identity.equipmentId : null;
  const history = data.automaticGoalHistory
    .filter((event) => event.club === club && event.equipmentId === equipmentId)
    .sort((a, b) => a.revision - b.revision);
  const goal = history.at(-1);
  if (!goal) return { goal: null, reason: 'no-goal' };
  const calibration = [...history]
    .reverse()
    .find((event) => event.reason === 'initial' || event.reason === 'increase')!;
  const calibrationIds = new Set(
    calibration.evidence.flatMap((visit) => visit.shotIds),
  );
  const shotIds = new Set(shots.map((shot) => shot.id));
  const overlapping = [...shotIds].filter((id) =>
    calibrationIds.has(id),
  ).length;
  const overlap =
    overlapping === 0
      ? 'independent'
      : overlapping === shotIds.size && overlapping === calibrationIds.size
        ? 'self-referenced'
        : 'partial';
  return {
    goal,
    calibration,
    overlap,
    equipment: equipmentId === null ? 'unverified' : 'verified',
  };
}

/** Resolve a past visit only against a goal known before its evidence boundary. */
export function historicalAutomaticGoal(
  data: Dataset,
  club: string,
  shots: Shot[],
  session: Session,
): AutomaticGoalEvent | null {
  if (!shots.length) return null;
  if (isConventionalWedge(club)) return null;
  const identity = equipmentIdentityForShots(data, shots);
  if (identity.kind === 'mixed' || identity.kind === 'partial') return null;
  const equipmentId =
    identity.kind === 'verified' ? identity.equipmentId : null;
  const history = data.automaticGoalHistory
    // initial/increase set the target; recalibration (ADR-0007 §1) is also
    // value-changing, so historical visits after a correction resolve against it.
    .filter(event => event.club === club && event.equipmentId === equipmentId && (event.reason === 'initial' || event.reason === 'increase' || event.reason === 'recalibration'))
    .sort((a, b) => a.revision - b.revision);
  // A later date correction cannot make the visit outlive its own decision.
  const triggerIndex = history.findIndex(event =>
    event.evidence.some(visit => visit.sessionId === session.id),
  );
  const prior = triggerIndex === -1 ? history : history.slice(0, triggerIndex);
  for (const event of prior.reverse()) {
    if (event.recordedOn > session.date) continue;
    if (event.recordedOn === session.date) {
      const beforeDecision = event.evidence.some(entry => isAfter(entry, session));
      if (!beforeDecision) return null;
      continue;
    }
    if (isAfter(session, event.boundary)) return event;
  }
  return null;
}
