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

/**
 * ADR-0008: bag-aware automatic goal estimator, `adaptive-2`. All new
 * proposals are emitted with this formula version; legacy `adaptive-1`
 * ledger events stay valid and are transitioned once, explicitly, via
 * `refit` revisions (never rewritten).
 */
export const AUTOMATIC_GOAL_FORMULA_VERSION = 'adaptive-2' as const;
export const LEGACY_AUTOMATIC_GOAL_FORMULA_VERSION = 'adaptive-1' as const;

/** Reasons whose event changed the effective target (historical resolution). */
export const VALUE_CHANGING_REASONS = [
  'initial',
  'increase',
  'recalibration',
  'constraint',
  'refit',
] as const;

/** True when a visit is strictly after a decision boundary (ADR-0006 timing). */
export function isAfterBoundary(
  visit: Pick<Session, 'date' | 'time'>,
  boundary: Boundary,
): boolean {
  return isAfter(visit, boundary);
}

// ---------------------------------------------------------------------------
// ADR-0008 estimator primitives — deterministic, versioned, no owner settings
// ---------------------------------------------------------------------------

/**
 * Evidence strength of one calibration sample (ADR-0008 §3): sample-size,
 * visit-diversity and upper-tail factors only. Product constants: a full
 * strength sample is 30 carries (REF_SAMPLE_N); one substantive visit halves
 * the visit factor (a visit is substantive with >= 3 valid shots, matching
 * the ledger gate); an upper-tail-sensitive sample keeps a quarter.
 */
export const REF_SAMPLE_N = 30;
export const SUBSTANTIVE_VISIT_MIN_SHOTS = 3;
export const TAIL_SENSITIVE_WEIGHT = 0.25;

export function evidenceStrength(
  n: number,
  substantiveVisits: number,
  tailSensitive: boolean,
): number {
  const sample = Math.min(1, n / REF_SAMPLE_N);
  const visit =
    substantiveVisits >= 2 ? 1 : substantiveVisits === 1 ? 0.5 : 0.25;
  return sample * visit * (tailSensitive ? TAIL_SENSITIVE_WEIGHT : 1);
}

/**
 * ADR-0008 §4: advisory-suspect influence. An advisory high-side flag never
 * excludes or modifies a shot; it only affects anchoring. The calibration is
 * materially sensitive when P90 moves by more than
 * max(ADVISORY_SENSITIVITY_M, ADVISORY_SENSITIVITY_RATIO x P90) when the
 * advisory-flagged shots are dropped. A stable estimate keeps the club
 * anchor-eligible; a sensitive one is withheld as an anchor.
 */
export const ADVISORY_SENSITIVITY_M = 2;
export const ADVISORY_SENSITIVITY_RATIO = 0.02;

export function advisorySensitivity(
  carries: number[],
  carriesWithoutSuspect: number[],
): { p90: number | null; delta: number; sensitive: boolean } {
  const p90 = quantile(carries, 0.9);
  const p90Clean = quantile(carriesWithoutSuspect, 0.9);
  if (p90 === null || p90Clean === null || carries.length < 10)
    return { p90, delta: 0, sensitive: false };
  const delta = Math.abs(p90 - p90Clean);
  return {
    p90,
    delta,
    sensitive: delta > Math.max(ADVISORY_SENSITIVITY_M, ADVISORY_SENSITIVITY_RATIO * p90),
  };
}

/** Weighted pool-adjacent-violators: the monotone (non-decreasing) fit. */
export function pavaWeighted(values: number[], weights: number[]): number[] {
  const blocks: { value: number; weight: number; count: number }[] = [];
  for (let i = 0; i < values.length; i++) {
    blocks.push({ value: values[i]!, weight: weights[i]!, count: 1 });
    while (
      blocks.length > 1 &&
      blocks[blocks.length - 2]!.value > blocks[blocks.length - 1]!.value
    ) {
      const b = blocks.pop()!;
      const a = blocks.pop()!;
      const w = a.weight + b.weight;
      blocks.push({
        value: (a.value * a.weight + b.value * b.weight) / w,
        weight: w,
        count: a.count + b.count,
      });
    }
  }
  const out: number[] = [];
  for (const b of blocks) for (let i = 0; i < b.count; i++) out.push(b.value);
  return out;
}

export type BagAwareFitInput = {
  club: string;
  /** Position in the chain walk (0 = shortest club, e.g. PW). */
  index: number;
  /** The club's own raw estimate: P90 of its calibration carries. */
  raw: number;
  weight: number;
  anchor: boolean;
};

export type BagAwareFit = {
  /** Weighted-PAVA-fitted goal per input, same order as the inputs. */
  fitted: number[];
  /** Own-estimate share lambda_i = w_i / (w_i + w_lo + w_hi); 1 when one-sided. */
  lambda: number[];
  /** Two-sided neighbour interpolation, null when no two-sided anchors exist. */
  interp: (number | null)[];
};

/**
 * ADR-0008 §3: bag-aware fit over one iron chain. Two-sided linear
 * interpolation in chain index between the nearest anchor-eligible neighbours;
 * chain ends are never extrapolated (one-sided => own raw stands, lambda 1);
 * each value blends own raw with the interpolation by evidence weight; a
 * weighted PAVA then enforces non-decreasing goals. No fixed gaps, no
 * hard-coded distances, no cross-category ordering (inputs are iron-chain
 * clubs only).
 */
export function fitBagAwareChain(inputs: BagAwareFitInput[]): BagAwareFit {
  const sorted = [...inputs].sort((a, b) => a.index - b.index);
  const raw = sorted.map((e) => e.raw);
  const w = sorted.map((e) => Math.max(0.01, e.weight));
  const anchorAt = sorted.map((e) => e.anchor);
  const interp = sorted.map((_, i) => {
    let lo = -1;
    let hi = -1;
    for (let j = 0; j < sorted.length; j++) {
      if (!anchorAt[j]) continue;
      if (j < i) lo = j;
      if (j > i) {
        hi = j;
        break;
      }
    }
    if (lo < 0 || hi < 0) return null;
    return raw[lo]! + (raw[hi]! - raw[lo]!) * ((i - lo) / (hi - lo));
  });
  const lambda = sorted.map((_, i) => {
    if (interp[i] === null) return 1;
    let lo = -1;
    let hi = -1;
    for (let j = 0; j < sorted.length; j++) {
      if (!anchorAt[j]) continue;
      if (j < i) lo = j;
      if (j > i) {
        hi = j;
        break;
      }
    }
    return w[i]! / (w[i]! + w[lo]! + w[hi]! + 1e-9);
  });
  const values = sorted.map(
    (_, i) => lambda[i]! * raw[i]! + (1 - lambda[i]!) * (interp[i] ?? raw[i]!),
  );
  const fitted = pavaWeighted(values, w);
  return { fitted, lambda, interp };
}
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
  /** Still-valid carries with advisory high-side-flagged shots removed. */
  carriesWithoutSuspect: number[];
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
  const carriesWithoutSuspect: number[] = [];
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
      else carriesWithoutSuspect.push(carry);
    }
    // A visit only counts towards diversity with at least 3 valid shots; a
    // one- or two-shot straggler is not visit diversity.
    if (entryValid >= SUBSTANTIVE_VISIT_MIN_SHOTS) visits++;
  }
  return { n, visits, carries, carriesWithoutSuspect, suspect };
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
 * ADR-0007 §2/§5, revised by ADR-0008 §4: a weakly calibrated goal must not
 * act as a neighbour anchor or constraint-repair target until it is
 * recalibrated. Weak means: not established, fewer than 10 still-valid
 * evidence shots, fewer than two substantive visits (≥3 valid shots each),
 * or an upper-tail-sensitive calibration sample. Advisory high-side flags no
 * longer disqualify outright (a single unconfirmed flag among 151 shots is
 * not evidence against the calibration): instead the calibration is
 * withheld as an anchor only when it is MATERIALLY SENSITIVE to the
 * advisory-flagged shots (advisorySensitivity threshold, ADR-0008 §4).
 * Owner-confirmed corrections (exclusions, club corrections) still reduce n.
 * A large sample count alone never implies reliable calibration. Uncertain
 * measurements are never excluded or reassigned — they only affect anchoring.
 */
function anchorWeak(
  event: AutomaticGoalEvent,
  quality: EvidenceQuality,
): boolean {
  return (
    event.status !== 'established' ||
    quality.n < 10 ||
    quality.visits < 2 ||
    upperTailSensitive(quality.carries) ||
    advisorySensitivity(quality.carries, quality.carriesWithoutSuspect).sensitive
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
  /**
   * ADR-0008 §4: a recorded event's still-valid evidence entries — shots
   * corrected since (excluded, club-corrected, archived, no longer
   * broader-eligible) are removed and each visit's P80 is recomputed from
   * the remaining shots. This is the series' own recorded calibration
   * population, never subsequent performance.
   */
  const validEntriesOf = (event: AutomaticGoalEvent) =>
    event.evidence
      .map((entry) => {
        const shotIds = entry.shotIds.filter((id) => {
          const s = shotById.get(id);
          if (!s) return false;
          const sess = sessions.get(s.sessionId);
          const r = resolved.get(id);
          return (
            !!sess &&
            s.review.exclusion.kind === 'included' &&
            !!r &&
            recapCohorts.broader(r) &&
            resolvedClub(r) === event.club
          );
        });
        const visitCarries = shotIds.flatMap((id) => {
          const v = shotById.get(id)?.measurements[BASES['premium-flat'].carry];
          return v != null && Number.isFinite(v) && v > 0 ? [v] : [];
        });
        return { ...entry, shotIds, n: shotIds.length, p80: quantile(visitCarries, 0.8) };
      })
      .filter(
        (entry): entry is typeof entry & { p80: number } =>
          entry.n > 0 && entry.p80 !== null,
      );
  const carriesOfEntries = (entries: { shotIds: string[] }[]) =>
    entries.flatMap((entry) =>
      entry.shotIds.flatMap((id) => {
        const v = shotById.get(id)?.measurements[BASES['premium-flat'].carry];
        return v != null && Number.isFinite(v) && v > 0 ? [v] : [];
      }),
    );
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

  /**
   * ADR-0008: bag-aware fits per chain context over the current calibration
   * evidence. The fit is a pure function of the recorded evidence plus the
   * anchor gates — never of prior fitted goals — so re-running on an
   * unchanged snapshot proposes nothing (idempotent, no oscillation).
   * Key: `${club}\0${equipmentId ?? ''}`.
   */
  const fits = new Map<
    string,
    { fitted: number; raw: number; lambda: number; interp: number | null }
  >();
  {
    const byContext = new Map<string, { series: Series; history: AutomaticGoalEvent[] }[]>();
    for (const [club, byEquipment] of seriesByClub)
      for (const series of byEquipment.values()) {
        if (!ironChainClub(club)) continue;
        const context = chainContext(series.equipmentId, data);
        const history = data.automaticGoalHistory
          .filter(
            (event) =>
              event.club === club && event.equipmentId === series.equipmentId,
          )
          .sort((a, b) => a.revision - b.revision);
        byContext.set(context, [...(byContext.get(context) ?? []), { series, history }]);
      }
    for (const entries of byContext.values()) {
      const keyed = entries
        .map(({ series, history }) => {
          const active = history.at(-1);
          let carries: number[];
          let substantiveVisits: number;
          let rawOverride: number | null = null;
          if (active && active.status === 'established') {
            // ADR-0008 §4 (owner review): a methodology refit of an
            // established series estimates from the series' OWN RECORDED
            // calibration evidence — the active event's still-valid evidence
            // (corrections respected), never subsequent performance — using
            // the recorded estimator (median visit P80 for increase-calibrated
            // series, P90 otherwise).
            const calibration =
              [...history].reverse().find(
                (event) => event.reason === 'initial' || event.reason === 'increase',
              ) ?? active;
            const entriesOfCalibration = validEntriesOf(active);
            carries = carriesOfEntries(entriesOfCalibration);
            substantiveVisits = entriesOfCalibration.filter(
              (entry) => entry.n >= SUBSTANTIVE_VISIT_MIN_SHOTS,
            ).length;
            if (calibration.reason === 'increase') {
              const bigVisits = entriesOfCalibration.filter((entry) => entry.n >= 10);
              if (bigVisits.length === 3)
                rawOverride = Math.round(
                  quantile(bigVisits.map((entry) => entry.p80), 0.5)!,
                );
            }
          } else {
            carries = [...series.visits.values()].flatMap((v) => v.carries);
            substantiveVisits = [...series.visits.values()].filter(
              (v) => v.carries.length >= SUBSTANTIVE_VISIT_MIN_SHOTS,
            ).length;
          }
          if (carries.length < 10) return null;
          const raw = rawOverride ?? quantile(carries, 0.9)!;
          const anchor =
            active !== undefined &&
            active.status === 'established' &&
            !anchorWeak(active, qualityOf(active));
          return {
            key: `${series.club}\0${series.equipmentId ?? ''}`,
            input: {
              club: series.club,
              index: 0, // assigned below by chain order
              raw,
              weight: evidenceStrength(
                carries.length,
                substantiveVisits,
                upperTailSensitive(carries),
              ),
              anchor,
            } satisfies BagAwareFitInput,
          };
        })
        .filter((e): e is { key: string; input: BagAwareFitInput } => e !== null)
        .sort((a, b) => clubOrder(b.input.club) - clubOrder(a.input.club)); // shortest first
      keyed.forEach(({ input }, index) => {
        input.index = index;
      });
      if (!keyed.length) continue;
      const fit = fitBagAwareChain(keyed.map((k) => k.input));
      keyed.forEach(({ key, input }, i) => {
        fits.set(key, {
          fitted: fit.fitted[i]!,
          raw: input.raw,
          lambda: fit.lambda[i]!,
          interp: fit.interp[i]!,
        });
      });
    }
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
        // ADR-0007 §2 / ADR-0008: a new provisional goal uses the bag-aware
        // fitted value when reliable anchor neighbours actually informed it
        // (two-sided interpolation, lambda < 1); otherwise the raw P90 stands
        // and the chain band clamp applies exactly as before. The
        // independent raw P90 estimate is preserved in unconstrainedValueM
        // whenever the recorded value differs from it.
        const raw = Math.max(1, Math.round(quantile(carries, 0.9)!));
        const fit = fits.get(`${series.club}\0${series.equipmentId ?? ''}`);
        const blended = fit !== undefined && fit.interp !== null && fit.lambda < 1;
        const base = blended ? Math.max(1, Math.round(fit.fitted)) : raw;
        const band = chainBand(series.club, series.equipmentId, data, proposals, qualityOf);
        const clamped = applyChainBand({ valueM: base }, band);
        proposals.push({
          club: series.club,
          equipmentId: series.equipmentId,
          revision: 1,
          valueM: clamped.valueM,
          ...(clamped.valueM !== raw ? { unconstrainedValueM: raw } : {}),
          reason: 'initial',
          status: established ? 'established' : 'provisional',
          recordedOn: today,
          formulaVersion: AUTOMATIC_GOAL_FORMULA_VERSION,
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
          formulaVersion: AUTOMATIC_GOAL_FORMULA_VERSION,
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
      const remaining = validEntriesOf(current);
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
          formulaVersion: AUTOMATIC_GOAL_FORMULA_VERSION,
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
      } else if (current.formulaVersion === LEGACY_AUTOMATIC_GOAL_FORMULA_VERSION) {
        // ADR-0008 transition: one explicit bag-aware `refit` per legacy
        // (adaptive-1) established series. A valid established goal is a
        // LOWER BOUND for a methodology refit — the recorded value is
        // max(fitted, current), never lower — and the club's independent raw
        // estimate is preserved in unconstrainedValueM when it differs.
        // Fires once: afterwards the series is adaptive-2 and re-runs propose
        // nothing (idempotent transition, no silent rewrites).
        // ADR-0008 §4 (owner review): the refit estimates from the series'
        // OWN RECORDED calibration evidence (`remaining`, via the recorded
        // estimator in `recompute`) — never from subsequent performance —
        // and records that evidence, not all current visits.
        const fit = fits.get(`${series.club}\0${series.equipmentId ?? ''}`);
        const raw = Math.max(
          1,
          Math.round(recompute() ?? fit?.raw ?? quantile(carries, 0.9)!),
        );
        const fitted = Math.max(1, Math.round(fit?.fitted ?? raw));
        const floor = Math.max(fitted, current.valueM);
        const band = chainBand(series.club, series.equipmentId, data, proposals, qualityOf);
        let valueM = floor;
        if (band) {
          valueM = Math.max(valueM, band.lower);
          if (Number.isFinite(band.upper))
            // The established lower bound wins over an upper band bound;
            // constraintRepairs below repairs any resulting ordering.
            valueM = Math.min(valueM, Math.max(band.upper, floor));
        }
        proposals.push({
          ...withoutUnconstrained(current),
          revision: current.revision + 1,
          valueM: Math.max(1, Math.round(valueM)),
          ...(Math.round(valueM) !== raw ? { unconstrainedValueM: raw } : {}),
          reason: 'refit',
          status: 'established',
          recordedOn: today,
          formulaVersion: AUTOMATIC_GOAL_FORMULA_VERSION,
          boundary: laterBoundary(
            latestBoundary(
              remaining.map((entry) => ({ date: entry.date, time: entry.time })),
            ),
            current.boundary,
          ),
          evidence: remaining,
        });
        continue;
      } else if (current.reason !== 'constraint' && current.reason !== 'refit') {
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
        formulaVersion: AUTOMATIC_GOAL_FORMULA_VERSION,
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
/** The latest value-changing event of a series — its decision boundary. */
export function lastValueChangingEvent(
  history: AutomaticGoalEvent[],
): AutomaticGoalEvent | undefined {
  return [...history]
    .sort((a, b) => a.revision - b.revision)
    .filter((event) =>
      (VALUE_CHANGING_REASONS as readonly string[]).includes(event.reason),
    )
    .at(-1);
}

/**
 * ADR-0008 §5 provenance: the session IDs of the neighbour anchors that
 * ACTUALLY fed one fitted target's bag-aware fit, at that target's decision
 * boundary. The independent-attainment label uses this to avoid claiming
 * 'independent' when evaluated-window sessions contributed to the fitted
 * target through a neighbouring club's calibration.
 *
 * Only fit-driven targets (`initial`/`refit`, adaptive-2) can have neighbour
 * influence; woods/hybrids never chain; only anchors recorded at or before
 * the target's own recording are considered (never events recorded after the
 * target was set); and the influence exists only when anchors sat on BOTH
 * sides of the target in the chain (two-sided interpolation — a one-sided or
 * chain-end target keeps its own raw estimate, λ = 1).
 */
export function anchorEvidenceSessionIds(
  data: Dataset,
  /** The fitted target event whose neighbour influence is being labelled. */
  target: AutomaticGoalEvent,
): Set<string> {
  const out = new Set<string>();
  if (!ironChainClub(target.club)) return out;
  if (target.reason !== 'initial' && target.reason !== 'refit') return out;
  const sessions = new Map(
    data.sessions.filter((s) => !s.archived).map((s) => [s.id, s]),
  );
  const eligibleShots = data.shots.filter((s) => sessions.has(s.sessionId));
  const resolved = resolveShots(eligibleShots, [...sessions.values()], 'premium-flat');
  const shotById = new Map(data.shots.map((s) => [s.id, s]));
  const suspectLongIds = new Set(
    [...assessSuspectLongShots(eligibleShots, [...sessions.values()])].filter(
      ([, a]) => a.kind === 'assessed' && a.suspectLong,
    ).map(([id]) => id),
  );
  const qualityOf = (event: AutomaticGoalEvent) =>
    evidenceQuality(event, sessions, resolved, shotById, suspectLongIds);
  const context = chainContext(target.equipmentId, data);
  // Latest event per neighbouring series, restricted to events recorded at or
  // before the target was set — later events never anchored it.
  const latestBySeries = new Map<string, AutomaticGoalEvent>();
  for (const event of data.automaticGoalHistory) {
    if (chainContext(event.equipmentId, data) !== context) continue;
    if (!ironChainClub(event.club)) continue;
    if (event.club === target.club && event.equipmentId === target.equipmentId)
      continue;
    if (event.recordedOn > target.recordedOn) continue;
    const key = `${event.equipmentId ?? ''}\0${event.club}`;
    const prev = latestBySeries.get(key);
    if (!prev || event.revision > prev.revision) latestBySeries.set(key, event);
  }
  const anchors = [...latestBySeries.values()].filter(
    (event) => event.status === 'established' && !anchorWeak(event, qualityOf(event)),
  );
  const below = anchors
    .filter((event) => clubOrder(event.club) < clubOrder(target.club))
    .sort((a, b) => clubOrder(b.club) - clubOrder(a.club))[0];
  const above = anchors
    .filter((event) => clubOrder(event.club) > clubOrder(target.club))
    .sort((a, b) => clubOrder(a.club) - clubOrder(b.club))[0];
  // Two-sided interpolation only: both nearest anchors actually blended into
  // the fitted target (λ < 1).
  if (!below || !above) return out;
  for (const anchor of [below, above])
    for (const entry of anchor.evidence) out.add(entry.sessionId.toLowerCase());
  return out;
}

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
    // initial/increase set the target; recalibration (ADR-0007 §1),
    // constraint repairs (ADR-0007 §2) and bag-aware refits (ADR-0008) also
    // change the effective value, so historical visits after them resolve
    // against the corrected/ordered/refitted target. 'established' events
    // never change the value and stay excluded.
    .filter(event => event.club === club && event.equipmentId === equipmentId && (VALUE_CHANGING_REASONS as readonly string[]).includes(event.reason))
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
