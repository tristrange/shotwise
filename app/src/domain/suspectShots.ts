import { quantile } from './statistics';
import {
  assessmentMeasurement,
  effectiveClub,
  isUnknownClub,
  shiftDate,
  type Session,
  type Shot,
} from './model';

/**
 * High-side plausibility review aid, versioned `high-side-1` (ADR-0007 §1).
 *
 * Advisory only: a suspect-long flag NEVER reassigns a club, excludes a
 * measurement, or changes any cohort, rating or goal. It exists so a
 * golfer can review implausibly long rows (misreads, wrong-club labels,
 * range-ball artifacts) that the low-side classifier (`intent-contact-3`)
 * structurally cannot see. Confirmed invalid measurements are corrected by
 * manual review (exclusion with a reason, or a club correction), which is
 * what can later trigger an evidence-quality `recalibration` goal event.
 *
 * Conservative by design: the causal per-club baseline needs at least
 * MIN_BASELINE_SUSPECT earlier paired shots, and a flag needs a carry far
 * above the recent upper range PLUS an implausibility corroboration (launch
 * well below the club median, ball speed not scaling with carry, or a
 * carry-to-speed ratio far above the club's own norm). Note: carry ÷ ball
 * speed is a ratio, not smash factor — clubhead speed is not exported.
 */
export const SUSPECT_LONG_RULE_VERSION = 'high-side-1';

export type SuspectLongAssessment =
  | { kind: 'abstained'; reason: string; baselineCount: number }
  | {
      kind: 'assessed';
      suspectLong: boolean;
      baselineCount: number;
      carry: number;
      speed: number;
      carryP75: number;
      speedP75: number;
      launchMedian: number | null;
      ratioP90: number | null;
      reason: string;
      ruleVersion: typeof SUSPECT_LONG_RULE_VERSION;
    };

/** Minimum earlier paired shots before the aid assesses a club at all. */
const MIN_BASELINE_SUSPECT = 20;
/** Baseline window and cap, mirroring the contact classifier. */
const RECENT_DAYS = 60;
const BASELINE_CAP = 50;
/** Carry this far above the recent P75 is the high-side signal. */
const HIGH_CARRY_FACTOR = 1.15;
const HIGH_CARRY_MIN_M = 10;
/** Ball speed below this share of the recent speed P75 did not scale with carry. */
const SPEED_UNSCALED_FACTOR = 1.05;
/** Launch this many degrees below the recent median corroborates low flight. */
const LOW_LAUNCH_DROP_DEG = 4;
/** Carry-to-speed ratio this far above the club's own P90 is implausible. */
const RATIO_FACTOR = 1.08;

function compareSessionStarts(a: Session, b: Session): number {
  return (
    a.date.localeCompare(b.date) ||
    (a.time ?? '').localeCompare(b.time ?? '') ||
    a.id.localeCompare(b.id)
  );
}

function compareShotsChrono(
  a: Shot,
  b: Shot,
  sessionMap: Map<string, Session>,
): number {
  const sa = sessionMap.get(a.sessionId);
  const sb = sessionMap.get(b.sessionId);
  if (!sa || !sb) return 0;
  return compareSessionStarts(sa, sb) || a.rowIndex - b.rowIndex;
}

function baselineEligible(s: Shot, sessionMap: Map<string, Session>): boolean {
  const session = sessionMap.get(s.sessionId);
  if (!session || session.archived) return false;
  if (s.review.exclusion.kind !== 'included') return false;
  if (s.review.contact === 'mishit' || s.review.intent === 'partial') return false;
  const club = effectiveClub(s);
  if (isUnknownClub(club)) return false;
  const carry = assessmentMeasurement(s, 'carry');
  const speed = assessmentMeasurement(s, 'speed');
  return carry !== null && speed !== null && carry > 0 && speed > 0;
}

/** Causal baseline: the most recent earlier same-club paired shots. */
function baselineBefore(
  shot: Shot,
  sessionMap: Map<string, Session>,
  index: Map<string, Shot[]>,
  club: string,
): Shot[] {
  const shotSession = sessionMap.get(shot.sessionId);
  if (!shotSession) return [];
  const cutoff = shiftDate(shotSession.date, -RECENT_DAYS);
  const bucket = index.get(club);
  if (!bucket) return [];
  const candidates: Shot[] = [];
  for (let i = bucket.length - 1; i >= 0 && candidates.length < BASELINE_CAP; i--) {
    const s = bucket[i]!;
    if (compareShotsChrono(s, shot, sessionMap) >= 0) continue;
    const session = sessionMap.get(s.sessionId)!;
    if (session.date < cutoff) break;
    if (session.date === shotSession.date && session.id !== shot.sessionId) {
      if (
        !(
          session.time !== null &&
          shotSession.time !== null &&
          session.time < shotSession.time
        )
      )
        continue;
    }
    candidates.push(s);
  }
  return candidates;
}

/**
 * Assess every included shot of every non-archived session for high-side
 * implausibility. Pure and derived: nothing is modified or excluded.
 */
export function assessSuspectLongShots(
  shots: Shot[],
  sessions: Session[],
): Map<string, SuspectLongAssessment> {
  const sessionMap = new Map(sessions.map((s) => [s.id, s]));
  const index = new Map<string, Shot[]>();
  for (const s of shots) {
    if (!baselineEligible(s, sessionMap)) continue;
    const club = effectiveClub(s);
    const list = index.get(club) ?? [];
    list.push(s);
    index.set(club, list);
  }
  for (const list of index.values())
    list.sort((a, b) => compareShotsChrono(a, b, sessionMap));

  const out = new Map<string, SuspectLongAssessment>();
  for (const shot of shots) {
    const session = sessionMap.get(shot.sessionId);
    const club = effectiveClub(shot);
    if (
      !session ||
      session.archived ||
      shot.review.exclusion.kind !== 'included' ||
      isUnknownClub(club)
    ) {
      out.set(shot.id, {
        kind: 'abstained',
        reason: 'Archived, excluded or unknown-club shots are not assessed.',
        baselineCount: 0,
      });
      continue;
    }
    const baseline = baselineBefore(shot, sessionMap, index, club);
    if (baseline.length < MIN_BASELINE_SUSPECT) {
      out.set(shot.id, {
        kind: 'abstained',
        reason: `Needs at least ${MIN_BASELINE_SUSPECT} earlier ${club} shots with carry and speed.`,
        baselineCount: baseline.length,
      });
      continue;
    }
    const carries = baseline.flatMap((s) => assessmentMeasurement(s, 'carry') ?? []);
    const speeds = baseline.flatMap((s) => assessmentMeasurement(s, 'speed') ?? []);
    const launches = baseline.flatMap((s) => assessmentMeasurement(s, 'launch') ?? []);
    const ratios = baseline.flatMap((s) => {
      const carry = assessmentMeasurement(s, 'carry');
      const speed = assessmentMeasurement(s, 'speed');
      return carry !== null && speed !== null && speed > 0 ? [carry / speed] : [];
    });
    const carryP75 = quantile(carries, 0.75);
    const speedP75 = quantile(speeds, 0.75);
    const launchMedian = launches.length >= 5 ? quantile(launches, 0.5) : null;
    const ratioP90 = ratios.length >= 5 ? quantile(ratios, 0.9) : null;
    const carry = assessmentMeasurement(shot, 'carry');
    const speed = assessmentMeasurement(shot, 'speed');
    const launch = assessmentMeasurement(shot, 'launch');
    if (
      carry === null ||
      speed === null ||
      carry <= 0 ||
      speed <= 0 ||
      carryP75 === null ||
      speedP75 === null
    ) {
      out.set(shot.id, {
        kind: 'abstained',
        reason: 'Needs positive carry and ball speed on the shot and baseline.',
        baselineCount: baseline.length,
      });
      continue;
    }
    const carryHigh =
      carry > Math.max(carryP75 * HIGH_CARRY_FACTOR, carryP75 + HIGH_CARRY_MIN_M);
    const speedUnscaled = speed < SPEED_UNSCALED_FACTOR * speedP75;
    const lowLaunch =
      launch !== null &&
      launchMedian !== null &&
      launch < launchMedian - LOW_LAUNCH_DROP_DEG;
    const ratioHigh =
      ratioP90 !== null && carry / speed > RATIO_FACTOR * ratioP90;
    const corroborations = [
      lowLaunch ? 'low launch vs club median' : null,
      speedUnscaled ? 'ball speed not scaling with carry' : null,
      ratioHigh ? 'carry-to-speed ratio above club norm' : null,
    ].filter((w): w is string => w !== null);
    const suspectLong = carryHigh && corroborations.length > 0;
    out.set(shot.id, {
      kind: 'assessed',
      suspectLong,
      baselineCount: baseline.length,
      carry,
      speed,
      carryP75,
      speedP75,
      launchMedian,
      ratioP90,
      reason: suspectLong
        ? `Carry ${carry.toFixed(0)} m is far above the recent ${club} upper range (${corroborations.join(', ')}) — review the measurement or label; nothing is changed automatically.`
        : `Within the recent ${club} high-side range.`,
      ruleVersion: SUSPECT_LONG_RULE_VERSION,
    });
  }
  return out;
}
