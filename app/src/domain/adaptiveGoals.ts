import { resolveShots, resolvedClub, type ResolvedShot } from './assessment';
import { assignmentStatus } from './equipment';
import { clubOrder } from './model';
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

/**
 * ADR-0007 §2: the automatic iron goal chain — PW plus numbered irons. Goals
 * must be non-increasing from longer to shorter club (PW ≤ 9i ≤ 8i ≤ … ≤ 4i),
 * i.e. non-decreasing when walked shortest→longest by clubOrder. Equal
 * neighbouring goals are acceptable; no fixed gaps. Hybrids/woods are never
 * chained (no global ordering without equipment evidence), and the constraint
 * never touches recorded measurements or measured P80.
 */
function ironChainClub(club: string): boolean {
  const c = club.trim().toLowerCase();
  return c === 'pw' || /^\d{1,2}i?$/.test(c);
}


/**
 * ADR-0007 §2: a goal whose original evidence has been substantially corrected
 * (fewer than 10 still-valid evidence shots remain) is weakly calibrated and
 * must not act as a neighbour anchor or constraint-repair target until it is
 * recalibrated (ADR-0007 §1). Returns the count of still-valid evidence shots.
 */
function validEvidenceCount(
  event: AutomaticGoalEvent,
  sessions: Map<string, Session>,
  resolved: Map<string, ResolvedShot>,
  shotById: Map<string, Shot>,
): number {
  let n = 0;
  for (const entry of event.evidence)
    for (const id of entry.shotIds) {
      const s = shotById.get(id);
      if (!s) continue;
      const sess = sessions.get(s.sessionId);
      const r = resolved.get(id);
      if (
        !sess ||
        s.review.exclusion.kind !== 'included' ||
        !r ||
        !recapCohorts.broader(r) ||
        resolvedClub(r) !== event.club
      )
        continue;
      n++;
    }
  return n;
}

type GoalLike = Pick<AutomaticGoalEvent, 'club' | 'equipmentId' | 'valueM' | 'status' | 'revision'>;

/** Active goal value per chain club within one equipment series. */
function chainGoals(
  equipmentId: string | null,
  data: Dataset,
  proposals: GoalLike[],
  validEvidence: (event: AutomaticGoalEvent) => number,
): Map<string, number> {
  const active = new Map<string, GoalLike>();
  for (const event of data.automaticGoalHistory)
    if (event.equipmentId === equipmentId) active.set(event.club, event);
  for (const p of proposals)
    if (p.equipmentId === equipmentId && p.status === 'established')
      active.set(p.club, p);
  const out = new Map<string, number>();
  for (const [c, event] of active)
    if (
      ironChainClub(c) &&
      event.status === 'established' &&
      // Weakly calibrated goals (corrected evidence < 10 shots) never anchor.
      validEvidence(event as AutomaticGoalEvent) >= 10
    )
      out.set(c, event.valueM);
  return out;
}

/** Feasible band [goal(shorter neighbour), goal(longer neighbour)] for a new goal. */
function chainBand(
  club: string,
  equipmentId: string | null,
  data: Dataset,
  proposals: GoalLike[],
  validEvidence: (event: AutomaticGoalEvent) => number,
): { lower: number; upper: number } | null {
  if (!ironChainClub(club)) return null;
  const goals = chainGoals(equipmentId, data, proposals, validEvidence);
  const order = clubOrder(club);
  let lower = 0;
  let upper = Number.POSITIVE_INFINITY;
  for (const [c, value] of goals) {
    if (c === club) continue;
    const o = clubOrder(c);
    if (o > order && value > lower) lower = value; // shorter neighbour (higher order)
    if (o < order && value < upper) upper = value; // longer neighbour (lower order)
  }
  if (!Number.isFinite(upper) && lower === 0) return null;
  return { lower, upper };
}

/** Clamp a raw estimate into the chain band, preserving the raw estimate. */
function applyChainBand<T extends { valueM: number }>(
  event: T,
  band: { lower: number; upper: number } | null,
): T & { unconstrainedValueM?: number } {
  if (!band) return event;
  const clamped = Math.max(1, Math.min(Math.max(event.valueM, band.lower), band.upper));
  if (clamped === event.valueM) return event;
  return { ...event, valueM: Math.round(clamped), unconstrainedValueM: event.valueM };
}

/**
 * ADR-0007 §2 constraint repair: walk each equipment series' established chain
 * goals shortest→longest and repair violations with explicit, recorded
 * 'constraint' events (raising the longer club's goal to the binding bound).
 * Established goals are never lowered here; the independent estimate stays in
 * unconstrainedValueM. With insufficient reliable evidence the conflict is
 * left as-is (flagged by the recorded reason of the neighbouring event).
 */
function constraintRepairs(
  data: Dataset,
  proposals: (AutomaticGoalEvent & { unconstrainedValueM?: number })[],
  today: string,
  validEvidence: (event: AutomaticGoalEvent) => number,
): AutomaticGoalEvent[] {
  const active = new Map<string, AutomaticGoalEvent>();
  for (const event of data.automaticGoalHistory)
    if (event.status === 'established')
      active.set(`${event.equipmentId ?? ''}${event.club}`, event);
  // Only established proposals may be repaired — a provisional initial must
  // never be promoted through a constraint event (the SQL validator and backup
  // parsing both require an established predecessor).
  for (const p of proposals)
    if (p.status === 'established')
      active.set(`${p.equipmentId ?? ''}${p.club}`, p);
  const byEquipment = new Map<string | null, Map<string, AutomaticGoalEvent>>();
  for (const event of active.values()) {
    const group = byEquipment.get(event.equipmentId) ?? new Map();
    group.set(event.club, event);
    byEquipment.set(event.equipmentId, group);
  }
  const repairs: AutomaticGoalEvent[] = [];
  for (const group of byEquipment.values()) {
    const chain = [...group.entries()]
      .filter(([club]) => ironChainClub(club))
      .sort((a, b) => clubOrder(b[0]) - clubOrder(a[0])); // shortest first
    let floor = 0;
    for (const [, event] of chain) {
      // Weakly calibrated goals (corrected evidence < 10 shots) are neither
      // anchors nor repair targets until recalibrated.
      if (validEvidence(event) < 10) continue;
      let value = event.valueM;
      if (value < floor) {
        repairs.push({
          ...event,
          revision: event.revision + 1,
          valueM: floor,
          unconstrainedValueM: value,
          reason: 'constraint',
          status: 'established',
          recordedOn: today,
        });
        value = floor;
      }
      floor = Math.max(floor, value);
    }
  }
  return repairs;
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
  const validEvidence = (event: AutomaticGoalEvent) =>
    validEvidenceCount(event, sessions, resolved, shotById);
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
        // ADR-0007 §2: clamp the raw P90 into the iron-chain band of the same
        // equipment series; the independent estimate is preserved when clamped.
        const raw = Math.max(1, Math.round(quantile(carries, 0.9)!));
        const band = chainBand(series.club, series.equipmentId, data, proposals, validEvidence);
        const clamped = applyChainBand({ valueM: raw }, band);
        proposals.push({
          club: series.club,
          equipmentId: series.equipmentId,
          revision: 1,
          valueM: clamped.valueM,
          ...(clamped.unconstrainedValueM !== undefined
            ? { unconstrainedValueM: clamped.unconstrainedValueM }
            : {}),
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
      const band = chainBand(series.club, series.equipmentId, data, proposals, validEvidence);
      const raw = Math.round(median);
      const clamped = applyChainBand({ valueM: raw }, band);
      if (clamped.valueM <= active.valueM) continue; // never lower an established goal
      proposals.push({
        ...active,
        revision: active.revision + 1,
        valueM: clamped.valueM,
        ...(clamped.unconstrainedValueM !== undefined
          ? { unconstrainedValueM: clamped.unconstrainedValueM }
          : {}),
        // A performance-driven increase stays reason 'increase' even when the
        // chain clamps it; the pre-clamp estimate is preserved in
        // unconstrainedValueM so calibration provenance and the DB's
        // median-of-P80 check keep working (ADR-0007 §2).
        reason: 'increase',
        recordedOn: today,
        boundary: latestBoundary(window.map((visit) => visit.session)),
        evidence,
      });
    }
  }
  // ADR-0007 §2: repair existing chain violations with explicit recorded
  // 'constraint' events (never lowering an established goal).
  proposals.push(...constraintRepairs(data, proposals, today, validEvidence));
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
