import { sortedQuantile } from './statistics';
import {
  assessmentMeasurement,
  isUnknownClub,
  isWedge,
  shiftDate,
  type Basis,
  type Session,
  type Shot,
} from './model';

/**
 * Versioned automatic per-shot assessment (ADR-0001). Conservative by design:
 * every assessment carries a reason, and the classifier abstains when the
 * causal per-club baseline is too thin. Derived only — never persisted, never
 * overwrites recorded data or manual reviews (see assessment.ts precedence).
 *
 * intent-contact-3: intent and contact are decided independently. Contact uses
 * carry, ball speed and — where measured — launch, apex and the carry-to-total
 * share, so a severe low-launch mishit with retained ball speed is still caught.
 * Intent for wedges (including PW) distinguishes likely partials from full
 * swings using carry relative to the baseline and flight height; a low-flight
 * short shot is not called a partial. Club identity is resolved first (manual,
 * then provisional sequence inference, then the recorded label), so inferred
 * clubs receive club-specific assessments.
 */
export const CLASSIFIER_VERSION = 'intent-contact-3';

export type IntentValue = 'full' | 'partial' | 'unknown';
export type ContactValue = 'typical' | 'mishit' | 'uncertain';

export type ShotAssessment = {
  intent: { value: IntentValue; reason: string };
  contact: { value: ContactValue; reason: string };
  baselineCount: number;
  classifierVersion: typeof CLASSIFIER_VERSION;
};

/** Minimum earlier shots before the classifier assesses a club at all. */
const MIN_BASELINE = 10;
/** Baselines use a recent window relative to the shot, so improving golfers are not held back. */
const RECENT_DAYS = 60;
/** Cap the baseline at the most recent N earlier shots per club. */
const BASELINE_CAP = 50;
/** A shot this far below the recent upper-quartile carry looks like a mishit. */
const MISHIT_CARRY_FACTOR = 0.65;
const MISHIT_SPEED_FACTOR = 0.8;
/** A wedge this far below its typical carry looks like intentional distance control. */
const PARTIAL_CARRY_FACTOR = 0.7;
/** Launch this many degrees below the recent median counts as low flight. */
const LOW_LAUNCH_DROP_DEG = 4;
/** Apex this far below the recent median counts as low flight. */
const LOW_APEX_FACTOR = 0.6;
/** Carry-to-total share this far below the recent median counts as a ground ball. */
const LOW_CARRY_SHARE_FACTOR = 0.85;

type Signals = {
  carry: number | null;
  speed: number | null;
  launch: number | null;
  apex: number | null;
  total: number | null;
};

type Baseline = {
  n: number;
  carryMedian: number | null;
  carryP75: number | null;
  speedP75: number | null;
  launchMedian: number | null;
  apexMedian: number | null;
  /** Median carry / total share of the baseline — ground-ball corroboration. */
  carryShareMedian: number | null;
};

/**
 * Total chronological order for visits: date, then recorded start time with
 * missing times ordered first ('' sorts before any HH:MM), then session id
 * purely as a deterministic tiebreak — the id is not evidence of real-world
 * chronology. Missing times must order consistently (not "tie") so the
 * comparator stays transitive when known and unknown times mix; the
 * same-day eligibility rules that require a known, earlier time are applied
 * separately as filters.
 */
function compareSessionStarts(a: Session, b: Session): number {
  return (
    a.date.localeCompare(b.date) ||
    (a.time ?? '').localeCompare(b.time ?? '') ||
    a.id.localeCompare(b.id)
  );
}

/**
 * Club identity for assessment: a manual correction or confirmation wins, then
 * a provisional sequence inference, then the recorded label. Mirrors
 * resolveClub in assessment.ts (kept local to avoid a module cycle).
 */
function assessmentClubOf(
  shot: Shot,
  inferred: Map<string, string> | undefined,
): string {
  const decision = shot.review.club;
  if (decision.kind === 'corrected') return decision.club;
  if (decision.kind === 'confirmed') return shot.recordedClub;
  return inferred?.get(shot.id) ?? shot.recordedClub;
}

/** Total chronological order over shots: visit start, then row index. */
function compareShotsChrono(
  a: Shot,
  b: Shot,
  sessionMap: Map<string, Session>,
): number {
  const sa = sessionMap.get(a.sessionId);
  const sb = sessionMap.get(b.sessionId);
  if (!sa || !sb) return 0;
  // Total order makes the BASELINE_CAP cutoff independent of input order.
  return compareSessionStarts(sa, sb) || a.rowIndex - b.rowIndex;
}

/** Baseline-eligible: included, not a reviewed mishit/partial, measured. */
function baselineEligible(s: Shot, sessionMap: Map<string, Session>): boolean {
  const session = sessionMap.get(s.sessionId);
  if (!session || session.archived) return false;
  if (s.review.exclusion.kind !== 'included') return false;
  if (s.review.contact === 'mishit' || s.review.intent === 'partial') return false;
  const carry = assessmentMeasurement(s, 'carry');
  const speed = assessmentMeasurement(s, 'speed');
  return carry !== null && speed !== null && carry > 0 && speed > 0;
}

/**
 * Per-club chronological index of baseline-eligible shots, built once per
 * assessShots run so each shot's causal baseline is a bucket lookup plus a
 * bounded backward scan instead of a full history scan per shot.
 */
function buildBaselineIndex(
  shots: Shot[],
  sessionMap: Map<string, Session>,
  inferred: Map<string, string> | undefined,
): Map<string, Shot[]> {
  const buckets = new Map<string, Shot[]>();
  for (const s of shots) {
    if (!baselineEligible(s, sessionMap)) continue;
    const club = assessmentClubOf(s, inferred);
    const list = buckets.get(club) ?? [];
    list.push(s);
    buckets.set(club, list);
  }
  for (const list of buckets.values())
    list.sort((a, b) => compareShotsChrono(a, b, sessionMap));
  return buckets;
}

/**
 * Causal baseline for one shot: the most recent earlier included shots of the
 * same resolved club with positive carry and speed, excluding reviewed mishits
 * and partials so incorrect labels cannot reinforce themselves. Same-day other
 * visits count only when their recorded start time is unambiguously earlier.
 */
function baselineBefore(
  shot: Shot,
  sessionMap: Map<string, Session>,
  index: Map<string, Shot[]>,
  club: string,
): Baseline | null {
  const shotSession = sessionMap.get(shot.sessionId);
  const shotDate = shotSession?.date;
  if (!shotDate) return null;
  const cutoff = shiftDate(shotDate, -RECENT_DAYS);
  const bucket = index.get(club);
  if (!bucket) return null;
  // Position of the shot in its club's chronological bucket; entries before it
  // are positional predecessors, refined by the same-day/session rules below.
  let lo = 0;
  let hi = bucket.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (compareShotsChrono(bucket[mid]!, shot, sessionMap) < 0) lo = mid + 1;
    else hi = mid;
  }
  // Walk backwards collecting the BASELINE_CAP most recent eligible shots —
  // identical to the previous sort-descending + slice(0, BASELINE_CAP).
  const carries: number[] = [];
  const speeds: number[] = [];
  const launches: number[] = [];
  const apexes: number[] = [];
  const carryShares: number[] = [];
  for (let i = lo - 1; i >= 0 && carries.length < BASELINE_CAP; i--) {
    const s = bucket[i]!;
    const session = sessionMap.get(s.sessionId)!;
    if (session.date < cutoff) break; // bucket is date-ascending
    if (session.date === shotDate && session.id !== shot.sessionId) {
      if (
        !(
          session.time !== null &&
          shotSession.time !== null &&
          session.time < shotSession.time
        )
      )
        continue;
    }
    if (s.sessionId === shot.sessionId && s.rowIndex >= shot.rowIndex) continue;
    // The index only contains shots with positive carry and speed.
    const carry = assessmentMeasurement(s, 'carry')!;
    carries.push(carry);
    speeds.push(assessmentMeasurement(s, 'speed')!);
    const launch = assessmentMeasurement(s, 'launch');
    const apex = assessmentMeasurement(s, 'apex');
    const total = assessmentMeasurement(s, 'total');
    if (launch !== null) launches.push(launch);
    if (apex !== null) apexes.push(apex);
    if (total !== null && total > 0) carryShares.push(carry / total);
  }
  // These buffers belong to this baseline. Sort once, including for the
  // two carry percentiles, without copying or mutating the source shots.
  const ascending = (a: number, b: number) => a - b;
  carries.sort(ascending);
  const median = (values: number[]) =>
    values.length >= 5 ? sortedQuantile(values.sort(ascending), 0.5) : null;
  return {
    n: carries.length,
    carryMedian: sortedQuantile(carries, 0.5),
    carryP75: sortedQuantile(carries, 0.75),
    speedP75: sortedQuantile(speeds.sort(ascending), 0.75),
    launchMedian: median(launches),
    apexMedian: median(apexes),
    carryShareMedian: median(carryShares),
  };
}

/** Low-flight corroboration from launch and apex where measured. */
function lowFlight(s: Signals, base: Baseline): boolean {
  const lowLaunch =
    s.launch !== null &&
    base.launchMedian !== null &&
    s.launch < base.launchMedian - LOW_LAUNCH_DROP_DEG;
  // A deliberate partial naturally flies lower: scale the apex floor by the
  // carry ratio so a clean short wedge is not read as a low-flight mishit.
  const carryRatio =
    s.carry !== null && base.carryMedian !== null && base.carryMedian > 0
      ? Math.min(1, s.carry / base.carryMedian)
      : 1;
  const apexFloor =
    base.apexMedian !== null ? LOW_APEX_FACTOR * base.apexMedian * carryRatio : null;
  const lowApex = s.apex !== null && apexFloor !== null && s.apex < apexFloor;
  return lowLaunch || lowApex;
}

/**
 * Contact from independent signals: a mishit needs a low carry corroborated by
 * low speed, low flight or a low carry-to-total share — a low-launch strike
 * with retained ball speed is still caught, and a normal shot is never flagged
 * on one weak signal alone.
 */
function contactFor(
  s: Signals,
  base: Baseline,
  club: string,
): { value: ContactValue; reason: string } {
  if (s.carry === null || s.speed === null || s.carry <= 0 || s.speed <= 0)
    return { value: 'uncertain', reason: 'Needs positive carry and ball speed.' };
  if (carryLowSignal(s, base) && corroboration(s, base).length > 0) {
    const why = corroboration(s, base).join(', ');
    return {
      value: 'mishit',
      reason: `Carry ${s.carry.toFixed(0)} m is far below the recent ${club} upper range with ${why} — likely mishit.`,
    };
  }
  return {
    value: 'typical',
    reason: `Within the recent ${club} carry, speed and flight range.`,
  };
}

/** Carry far below the recent upper range. */
function carryLowSignal(s: Signals, base: Baseline): boolean {
  return (
    base.carryP75 !== null &&
    s.carry !== null &&
    s.carry < MISHIT_CARRY_FACTOR * base.carryP75
  );
}

/**
 * Independent corroboration for a mishit: low ball speed, low flight, or a low
 * carry-to-total share. Speed alone scales with intended distance, so targeted
 * partials rely on flight/share corroboration only (see the targeted rule).
 */
function corroboration(s: Signals, base: Baseline): string[] {
  const speedLow =
    base.speedP75 !== null &&
    s.speed !== null &&
    s.speed < MISHIT_SPEED_FACTOR * base.speedP75;
  const lowShare =
    s.total !== null &&
    s.total > 0 &&
    base.carryShareMedian !== null &&
    s.carry !== null &&
    s.carry / s.total < LOW_CARRY_SHARE_FACTOR * base.carryShareMedian;
  return [
    speedLow ? 'low ball speed' : null,
    lowFlight(s, base) ? 'low launch/apex' : null,
    lowShare ? 'low carry share of total' : null,
  ].filter((w): w is string => w !== null);
}

/** Flight/share corroboration — the signals that do not scale with distance. */
function flightCorroboration(s: Signals, base: Baseline): string[] {
  return corroboration(s, base).filter((w) => w !== 'low ball speed');
}

/**
 * Intent, independent of contact. Wedges (including PW) are partial when carry
 * is well below the recent median and the flight is not low — a short,
 * low-flight shot is a full-swing mishit, not a partial. Non-wedges are full
 * swings unless reviewed otherwise.
 */
function intentFor(
  club: string,
  s: Signals,
  base: Baseline,
): { value: IntentValue; reason: string } {
  if (!isWedge(club))
    return { value: 'full', reason: 'Non-wedge shots are treated as full swings unless reviewed otherwise.' };
  if (s.carry === null || base.carryMedian === null)
    return { value: 'unknown', reason: 'Needs measured carry to judge wedge intent.' };
  if (
    s.carry < PARTIAL_CARRY_FACTOR * base.carryMedian &&
    !lowFlight(s, base)
  )
    return {
      value: 'partial',
      reason: `Carry ${s.carry.toFixed(0)} m is well below the recent ${club} median ${base.carryMedian.toFixed(0)} m with normal flight — likely distance control.`,
    };
  return { value: 'full', reason: `Carry is near the recent ${club} median — likely a full wedge shot.` };
}

/**
 * Assess intent and contact for every shot. Dimensions stay independent:
 * a likely-partial wedge can be typical or a mishit; a mishit can have the
 * correct recorded club. `inferredClubs` carries provisional sequence
 * inferences (shot id → club) so unknown labels can be assessed against their
 * inferred club; manual decisions always win.
 */
export function assessShots(
  shots: Shot[],
  sessions: Session[],
  _basis: Basis = 'premium-flat',
  inferredClubs?: Map<string, string>,
): Map<string, ShotAssessment> {
  // _basis is the caller's display basis; classification itself uses the
  // canonical per-shot policy (assessmentMeasurement), so it never changes
  // when the display basis changes.
  const sessionMap = new Map(sessions.map((s) => [s.id, s]));
  const out = new Map<string, ShotAssessment>();
  const baselineIndex = buildBaselineIndex(shots, sessionMap, inferredClubs);

  for (const shot of shots) {
    const session = sessionMap.get(shot.sessionId);
    const club = assessmentClubOf(shot, inferredClubs);
    const base: ShotAssessment = {
      intent: { value: 'unknown', reason: '' },
      contact: { value: 'uncertain', reason: '' },
      baselineCount: 0,
      classifierVersion: CLASSIFIER_VERSION,
    };
    if (!session || session.archived || shot.review.exclusion.kind !== 'included') {
      base.intent.reason = 'Archived or excluded shots are not assessed.';
      base.contact.reason = 'Archived or excluded shots are not assessed.';
      out.set(shot.id, base);
      continue;
    }
    if (isUnknownClub(club)) {
      base.intent.reason = 'Club label is unknown; sequence inference may resolve it.';
      base.contact.reason = 'Club label is unknown; no baseline available.';
      out.set(shot.id, base);
      continue;
    }
    const baseline = baselineBefore(shot, sessionMap, baselineIndex, club);
    if (
      !baseline ||
      baseline.n < MIN_BASELINE ||
      baseline.carryMedian === null ||
      baseline.carryP75 === null ||
      baseline.speedP75 === null
    ) {
      base.intent.reason = `Needs at least ${MIN_BASELINE} earlier ${club} shots with carry and speed.`;
      base.contact.reason = base.intent.reason;
      base.baselineCount = baseline?.n ?? 0;
      out.set(shot.id, base);
      continue;
    }
    base.baselineCount = baseline.n;
    const signals: Signals = {
      carry: assessmentMeasurement(shot, 'carry'),
      speed: assessmentMeasurement(shot, 'speed'),
      launch: assessmentMeasurement(shot, 'launch'),
      apex: assessmentMeasurement(shot, 'apex'),
      total: assessmentMeasurement(shot, 'total'),
    };
    // Recorded-target evidence informs intent only: a wedge whose carry both
    // matches the recorded target AND sits well below the full-swing baseline
    // is a targeted partial. Target agreement alone is not proof (a successful
    // full swing at the target distance stays full), and contact is still
    // assessed independently by contactFor — a corroborated dud near the
    // target remains a mishit.
    const target = shot.measurements.target;
    const targeted =
      isWedge(club) &&
      signals.carry !== null &&
      target !== null &&
      target > 0 &&
      Math.abs(signals.carry - target) <= Math.max(5, 0.1 * target) &&
      baseline.carryMedian !== null &&
      signals.carry < PARTIAL_CARRY_FACTOR * baseline.carryMedian;
    base.contact =
      targeted && flightCorroboration(signals, baseline).length === 0
        ? signals.speed !== null && signals.speed > 0
          ? { value: 'typical', reason: 'Targeted partial: low speed alone scales with the shorter distance, and flight/share are normal.' }
          : { value: 'uncertain', reason: 'Needs positive ball speed.' }
        : contactFor(signals, baseline, club);
    base.intent = targeted
      ? {
          value: 'partial',
          reason: `Carry ${signals.carry!.toFixed(0)} m matches the recorded target ${target!.toFixed(0)} m and is well below the recent ${club} median ${baseline.carryMedian!.toFixed(0)} m — intentional distance control.`,
        }
      : intentFor(club, signals, baseline);
    out.set(shot.id, base);
  }
  return out;
}
