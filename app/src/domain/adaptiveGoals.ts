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
import { assessSuspectLongShots } from './suspectShots';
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
 * Evidence quality of one ledger event against the current snapshot: how many
 * of its recorded evidence shots are still valid calibration evidence (ADR-0007
 * §1), over how many distinct visits, their carries, and how many are flagged
 * by the advisory high-side plausibility aid. A large sample count alone does
 * not make a goal reliably calibrated — visit diversity, upper-tail
 * sensitivity and suspect evidence all matter (ADR-0007 §5 stabilization).
 */
type EvidenceQuality = {
  n: number;
  visits: number;
  carries: number[];
  suspect: number;
};

function evidenceQuality(
  event: AutomaticGoalEvent,
  sessions: Map<string, Session>,
  resolved: Map<string, ResolvedShot>,
  shotById: Map<string, Shot>,
  suspectLongIds: Set<string>,
): EvidenceQuality {
  let n = 0;
  let suspect = 0;
  let visits = 0;
  const carries: number[] = [];
  for (const entry of event.evidence) {
    let entryValid = 0;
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
      const carry = s.measurements[BASES['premium-flat'].carry];
      if (carry === null || !Number.isFinite(carry) || carry <= 0) continue;
      n++;
      entryValid++;
      carries.push(carry);
      if (suspectLongIds.has(id)) suspect++;
    }
    // A visit only counts towards diversity with at least 3 valid shots; a
    // one- or two-shot straggler is not visit diversity.
    if (entryValid >= 3) visits++;
  }
  return { n, visits, carries, suspect };
}

/**
 * Upper-tail sensitivity of a calibration sample, computed from the evidence
 * carries alone — no causal baseline required (ADR-0007 §1 stabilization):
 * how much P90 moves when the top decile is dropped. A single extreme top-end
 * row (e.g. the confirmed 182 m 4i suspect) inflates P90 and shows up here at
 * small n, which is exactly the small-sample calibration risk the 20-shot
 * causal high-side aid cannot see.
 */
function upperTailSensitive(carries: number[]): boolean {
  const p90 = quantile(carries, 0.9);
  if (p90 === null || carries.length < 10) return false;
  const sorted = [...carries].sort((a, b) => a - b);
  const drop = Math.max(1, Math.ceil(0.1 * sorted.length));
  const trimmed = quantile(sorted.slice(0, sorted.length - drop), 0.9);
  if (trimmed === null) return false;
  return p90 - trimmed > Math.max(5, 0.05 * p90);
}

/**
 * ADR-0007 §2/§5: a weakly calibrated goal must not act as a neighbour anchor
 * or constraint-repair target until it is recalibrated. Weak means: not
 * established, fewer than 10 still-valid evidence shots, fewer than two
 * substantive visits (≥3 valid shots each), an upper-tail-sensitive
 * calibration sample, or evidence shots flagged suspect by the advisory
 * high-side aid (owner-confirmed exclusions already reduce n). A large sample
 * count alone never implies reliable calibration. Uncertain measurements are
 * never excluded or reassigned — they only stop anchoring the chain.
 */
function anchorWeak(
  event: AutomaticGoalEvent,
  quality: EvidenceQuality,
): boolean {
  return (
    event.status !== 'established' ||
    quality.n < 10 ||
    quality.visits < 2 ||
    quality.suspect > 0 ||
    upperTailSensitive(quality.carries)
  );
}

/**
 * ADR-0007 §3 stabilization: the chain context of one equipment series. All
 * in-bag physical clubs form one bag context, so different numbered irons
 * (which normally have different equipment IDs) chain together; retired or
 * otherwise non-bag equipment keeps its own isolated context so old and
 * replacement equipment are never mixed indiscriminately; unassigned shots
 * keep their own context and stay fully automatic.
 */
function chainContext(equipmentId: string | null, data: Dataset): string {
  if (equipmentId === null) return 'unassigned';
  const equipment = data.equipment.find((entry) => entry.id === equipmentId);
  if (equipment && equipment.status === 'in-bag') return 'bag';
  return `equipment:${equipmentId}`;
}

type QualityOf = (event: AutomaticGoalEvent) => EvidenceQuality;

/**
 * Active goal value per chain club within one chain context (the bag, one
 * retired physical club, or the unassigned series). The latest revision of
 * each series (club + equipment id) is selected first — a superseded revision
 * never anchors even when it has more evidence — and only then are the active
 * series ranked against each other when several physical clubs share one
 * label in the same context (strongest evidence, then latest revision, then
 * highest value).
 */
function chainGoals(
  context: string,
  data: Dataset,
  proposals: AutomaticGoalEvent[],
  qualityOf: QualityOf,
): Map<string, number> {
  // Latest revision per series within this context.
  const latestBySeries = new Map<string, AutomaticGoalEvent>();
  const putLatest = (event: AutomaticGoalEvent) => {
    const key = `${event.equipmentId ?? ''}\0${event.club}`;
    const prev = latestBySeries.get(key);
    if (!prev || event.revision > prev.revision)
      latestBySeries.set(key, event);
  };
  for (const event of data.automaticGoalHistory)
    if (chainContext(event.equipmentId, data) === context) putLatest(event);
  for (const p of proposals)
    if (chainContext(p.equipmentId, data) === context && p.status === 'established')
      putLatest(p);
  const active = new Map<string, AutomaticGoalEvent>();
  const keepStrongest = (club: string, event: AutomaticGoalEvent) => {
    const prev = active.get(club);
    if (!prev) {
      active.set(club, event);
      return;
    }
    const a = qualityOf(prev);
    const b = qualityOf(event);
    if (
      b.n > a.n ||
      (b.n === a.n && event.revision > prev.revision) ||
      (b.n === a.n &&
        event.revision === prev.revision &&
        event.valueM > prev.valueM)
    )
      active.set(club, event);
  };
  for (const event of latestBySeries.values()) keepStrongest(event.club, event);
  const out = new Map<string, number>();
  for (const [c, event] of active)
    if (
      ironChainClub(c) &&
      event.status === 'established' &&
      // Weakly calibrated goals never anchor (ADR-0007 §2/§5).
      !anchorWeak(event, qualityOf(event))
    )
      out.set(c, event.valueM);
  return out;
}

/** Feasible band [goal(shorter neighbour), goal(longer neighbour)] for a new goal. */
function chainBand(
  club: string,
  equipmentId: string | null,
  data: Dataset,
  proposals: AutomaticGoalEvent[],
  qualityOf: QualityOf,
): { lower: number; upper: number } | null {
  if (!ironChainClub(club)) return null;
  const goals = chainGoals(chainContext(equipmentId, data), data, proposals, qualityOf);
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

/** Drop a stale unconstrainedValueM inherited from a previous constraint event. */
function withoutUnconstrained<T extends { unconstrainedValueM?: number }>(
  event: T,
): T {
  if (event.unconstrainedValueM === undefined) return event;
  const copy = { ...event };
  delete copy.unconstrainedValueM;
  return copy;
}

/**
 * ADR-0007 §2 constraint repair: walk each chain context's established chain
 * goals shortest→longest and repair violations with explicit, recorded
 * 'constraint' events (raising the longer club's goal to the binding bound).
 * Established goals are never lowered here; the independent estimate stays in
 * unconstrainedValueM. Weakly calibrated goals (ADR-0007 §5) are neither
 * anchors nor repair targets until recalibrated, so with insufficient reliable
 * evidence the conflict is left as-is.
 */
function constraintRepairs(
  data: Dataset,
  proposals: AutomaticGoalEvent[],
  today: string,
  qualityOf: QualityOf,
): AutomaticGoalEvent[] {
  // Latest established event per series (club + equipment id): history first,
  // then this batch's established proposals on top, so revisions sequence
  // consecutively within one append batch.
  const series = new Map<string, AutomaticGoalEvent>();
  const put = (event: AutomaticGoalEvent) => {
    const key = `${chainContext(event.equipmentId, data)}\0${event.equipmentId ?? ''}\0${event.club}`;
    const prev = series.get(key);
    if (!prev || event.revision > prev.revision) series.set(key, event);
  };
  for (const event of data.automaticGoalHistory)
    if (event.status === 'established') put(event);
  // Only established proposals may be repaired — a provisional initial must
  // never be promoted through a constraint event (the SQL validator and backup
  // parsing both require an established predecessor).
  for (const p of proposals)
    if (p.status === 'established') put(p);
  const byContext = new Map<string, AutomaticGoalEvent[]>();
  for (const event of series.values()) {
    const context = chainContext(event.equipmentId, data);
    byContext.set(context, [...(byContext.get(context) ?? []), event]);
  }
  const repairs: AutomaticGoalEvent[] = [];
  for (const events of byContext.values()) {
    // Strongest reliable anchor per club decides the running floor.
    const anchor = new Map<string, number>();
    for (const event of events) {
      if (!ironChainClub(event.club)) continue;
      if (anchorWeak(event, qualityOf(event))) continue;
      const prev = anchor.get(event.club);
      if (prev === undefined || event.valueM > prev)
        anchor.set(event.club, event.valueM);
    }
    const chain = [...anchor.entries()].sort(
      (a, b) => clubOrder(b[0]) - clubOrder(a[0]),
    ); // shortest first
    let floor = 0;
    for (const [club, value] of chain) {
      floor = Math.max(floor, value);
      for (const event of events) {
        if (event.club !== club) continue;
        if (anchorWeak(event, qualityOf(event))) continue;
        if (event.valueM < floor) {
          repairs.push({
            ...withoutUnconstrained(event),
            revision: event.revision + 1,
            valueM: floor,
            unconstrainedValueM: event.valueM,
            reason: 'constraint',
            status: 'established',
            recordedOn: today,
          });
        }
      }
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
  // Advisory high-side flags (which never exclude or reassign anything) feed
  // the evidence-quality gate: suspect-flagged calibration evidence cannot
  // anchor the iron chain (ADR-0007 §5 stabilization).
  const suspectLongIds = new Set(
    [...assessSuspectLongShots(eligibleShots, [...sessions.values()])].filter(
      ([, assessment]) =>
        assessment.kind === 'assessed' && assessment.suspectLong,
    ).map(([id]) => id),
  );
  const qualityOf = (event: AutomaticGoalEvent) =>
    evidenceQuality(event, sessions, resolved, shotById, suspectLongIds);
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
        const band = chainBand(series.club, series.equipmentId, data, proposals, qualityOf);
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
      let current = active;
      if (active.status === 'provisional' && established) {
        // ADR-0007 §1: the provisional→established transition keeps the pinned
        // value (the ledger transition rule requires it); the reassessment
        // against the complete evidence runs immediately below, so stronger
        // evidence at establishment is applied in the same batch when the
        // recomputed value differs from the pinned provisional one.
        const establishedEvent: AutomaticGoalEvent = {
          ...withoutUnconstrained(active),
          revision: active.revision + 1,
          reason: 'established',
          status: 'established',
          recordedOn: today,
          boundary: laterBoundary(
            latestBoundary(visits.map((visit) => visit.session)),
            active.boundary,
          ),
          evidence: evidenceFor(visits),
        };
        proposals.push(establishedEvent);
        current = establishedEvent;
      }
      if (current.status !== 'established') continue;
      // ADR-0007 §1: value review of the active established goal. Two distinct
      // triggers, both recorded explicitly as 'recalibration' revisions:
      //  (a) evidence-quality correction — a shot in the active event's
      //      evidence has since been corrected (excluded by review, club
      //      corrected away, session archived, or no longer broader-eligible),
      //      so the goal is recomputed from the remaining evidence. This is the
      //      ONLY path that can lower an established goal.
      //  (b) establishment reassessment — with intact evidence, a provisional
      //      value pinned from a small early subset is reassessed against the
      //      complete calibration evidence once establishment criteria are met.
      // Both recompute from the goal's OWN evidence only — never from new
      // performance — so ordinary poor sessions can never move an established
      // goal through this path.
      const corrected = new Set<string>();
      for (const entry of current.evidence)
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
      const remaining = current.evidence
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
      const recompute = (): number | null => {
        if (calibration.reason === 'increase') {
          const bigVisits = remaining.filter((entry) => entry.n >= 10);
          if (bigVisits.length === 3)
            return Math.round(
              quantile(bigVisits.map((entry) => entry.p80!), 0.5)!,
            );
          return null;
        }
        const allCarries = remaining.flatMap((entry) =>
          entry.shotIds.flatMap((id) => {
            const v = shotById.get(id)?.measurements[
              BASES['premium-flat'].carry
            ];
            return v != null && Number.isFinite(v) && v > 0 ? [v] : [];
          }),
        );
        if (allCarries.length >= 10)
          return Math.max(1, Math.round(quantile(allCarries, 0.9)!));
        return null;
      };
      const pushRecalibration = (valueM: number) => {
        // Ordering adjustments apply at proposal time here too: a recalibrated
        // value is clamped into the chain band with the raw estimate preserved
        // in unconstrainedValueM, so valid ordering constraints survive
        // evidence corrections (ADR-0007 §2/§4 stabilization).
        const band = chainBand(
          series.club,
          series.equipmentId,
          data,
          proposals,
          qualityOf,
        );
        const clamped = applyChainBand({ valueM }, band);
        proposals.push({
          ...withoutUnconstrained(current),
          revision: current.revision + 1,
          valueM: clamped.valueM,
          ...(clamped.unconstrainedValueM !== undefined
            ? { unconstrainedValueM: clamped.unconstrainedValueM }
            : {}),
          reason: 'recalibration',
          status: 'established',
          recordedOn: today,
          boundary: laterBoundary(
            latestBoundary(
              remaining.map((entry) => ({ date: entry.date, time: entry.time })),
            ),
            current.boundary,
          ),
          evidence: remaining,
        });
      };
      if (corrected.size) {
        const valueM = recompute();
        if (valueM !== null) {
          pushRecalibration(valueM);
          continue;
        }
        // Recalibration withheld (insufficient remaining evidence): keep the
        // active goal, but do not block the normal increase path below.
      } else if (current.reason !== 'constraint') {
        // Establishment reassessment with intact evidence (trigger (b) above),
        // compared against the pinned calibration value (a chain-clamped
        // increase keeps its raw estimate in unconstrainedValueM). Constraint-
        // adjusted goals keep their ordering provenance instead.
        const pinned = current.unconstrainedValueM ?? current.valueM;
        const valueM = recompute();
        if (valueM !== null && valueM !== pinned) {
          pushRecalibration(valueM);
          continue;
        }
      }
      const consumed = new Set(
        [
          ...history,
          ...proposals.filter(
            (p) =>
              p.club === series.club && p.equipmentId === series.equipmentId,
          ),
        ].flatMap((event) =>
          event.evidence.map((entry) => entry.sessionId),
        ),
      );
      const qualifying = visits.filter(
        ({ session, carries: values }) =>
          values.length >= 10 &&
          !consumed.has(session.id) &&
          isAfter(session, current.boundary),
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
      if (median < current.valueM + Math.max(3, current.valueM * 0.03)) continue;
      const band = chainBand(series.club, series.equipmentId, data, proposals, qualityOf);
      const raw = Math.round(median);
      const clamped = applyChainBand({ valueM: raw }, band);
      if (clamped.valueM <= current.valueM) continue; // never lower an established goal
      proposals.push({
        ...withoutUnconstrained(current),
        revision: current.revision + 1,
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
  proposals.push(...constraintRepairs(data, proposals, today, qualityOf));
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
  // Calibration provenance is the last performance/evidence-based event:
  // 'initial', 'increase' or an evidence-quality 'recalibration'. A
  // 'constraint' event changes only the effective target (ordering
  // provenance, with the raw estimate in unconstrainedValueM), so it never
  // replaces the calibration event the overlap is computed against.
  const calibration = [...history]
    .reverse()
    .find(
      (event) =>
        event.reason === 'initial' ||
        event.reason === 'increase' ||
        event.reason === 'recalibration',
    )!;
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
    // initial/increase set the target; recalibration (ADR-0007 §1) and
    // constraint repairs (ADR-0007 §2) also change the effective value, so
    // historical visits after them resolve against the corrected/ordered
    // target. 'established' events never change the value and stay excluded.
    .filter(event => event.club === club && event.equipmentId === equipmentId && (event.reason === 'initial' || event.reason === 'increase' || event.reason === 'recalibration' || event.reason === 'constraint'))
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
