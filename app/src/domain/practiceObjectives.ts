import { metricStats } from './analytics';
import { resolveShots } from './assessment';
import { equipmentByCohort } from './equipment';
import {
  BASES,
  clubOrder,
  isConventionalWedge,
  isUnknownClub,
  shiftDate,
  venueKey,
  type Basis,
  type Dataset,
  type Session,
} from './model';
import { clubShotGroups, recapCohorts, HIGHLIGHT_RULES } from './recap';
import { quantile } from './statistics';

export const minimumPracticeCarries = 10;
export const spreadTarget = 0.25;
// Only absorb arithmetic noise at inclusive decimal thresholds.
const tolerance = 1e-10;

export function practiceInstruction({ target }: { target: number | null }) {
  const aim = 'Hit 12 full swings at one physical aim point.';
  if (target === null)
    return aim + ' Repeat your Inrange mode. Scored target unknown.';
  if (target === 0)
    return (
      aim +
      ' Repeat the previous mode (target recorded as zero, meaning unknown).'
    );
  return aim + ' Use the same ' + target + ' m Inrange target.';
}

type Visit = {
  session: Session;
  shotIds: string[];
  missing: number;
  median: number;
  iqr: number;
  ratio: number;
};
type Day = { date: string; visits: Visit[]; wide: boolean };
type Series = {
  club: string;
  equipment: string | null;
  target: number | null;
  key: string;
  dates: Map<string, Visit[]>;
};

function comparableDays(series: Series) {
  const days: Day[] = [];
  let unassessed = '';
  for (const [date, visits] of [...series.dates].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const eligible = visits.filter(
      (v) => v.shotIds.length >= minimumPracticeCarries,
    );
    const wide = eligible.filter((v) => v.ratio > spreadTarget);
    if (!eligible.length || (wide.length && wide.length !== eligible.length)) {
      unassessed = date;
      continue;
    }
    eligible.sort(
      (a, b) =>
        (a.session.time ?? '').localeCompare(b.session.time ?? '') ||
        a.session.id.localeCompare(b.session.id),
    );
    days.push({ date, visits: eligible, wide: wide.length > 0 });
  }
  return { days, unassessed };
}

function assess(series: Series, today: string) {
  const { days, unassessed } = comparableDays(series);
  // Two clear dates close an episode. Only new recurrence can reactivate it.
  let supports: Day[] = [];
  let cleared = 0;
  let completed: Day[] = [];
  for (const day of days) {
    if (day.wide) {
      completed = [];
      supports.push(day);
      cleared = 0;
    } else if (++cleared === 2) {
      if (supports.length >= 2) completed = supports;
      supports = [];
    }
  }
  const met = supports.length < 2;
  if (met) supports = completed;
  if (supports.length < 2) return;
  // Each checkpoint owns its first two eligible follow-ups. When a third
  // arrives, roll to the latest wide date in the completed pair. A closed
  // episode always ends with the two clears after its last wide date.
  let checkpoint = met ? supports.at(-1)! : supports[1]!;
  if (!met) {
    let index = days.indexOf(checkpoint);
    while (index + 3 < days.length) {
      index += days[index + 2]!.wide ? 2 : 1;
    }
    checkpoint = days[index]!;
  }
  const baseline = supports
    .filter((d) => d.date <= checkpoint.date)
    .flatMap((d) => d.visits);
  const later = days.filter((d) => d.date > checkpoint.date).slice(0, 2);
  const last = later.at(-1);
  if (met && last && last.date < shiftDate(today, -13)) return;
  const followup = later.flatMap((d) => d.visits);
  const status =
    later.length === 2 && later.every((d) => !d.wide)
      ? 'Met on two visits'
      : last?.wide
        ? 'Pattern still present'
        : last
          ? 'One visit met the objective'
          : unassessed > checkpoint.date
            ? 'Insufficient evidence'
            : 'Awaiting a comparable visit';
  const rule = HIGHLIGHT_RULES.spread;
  const reference = quantile(
    baseline.map((v) => v.iqr),
    0.5,
  )!;
  const count = baseline.reduce((n, v) => n + v.shotIds.length, 0);
  const narrower =
    !!last?.wide &&
    count >= rule.prior &&
    last.visits.every(
      (v) =>
        v.shotIds.length >= rule.current &&
        reference - v.iqr + tolerance >=
          Math.max(rule.metres, rule.fraction * reference) &&
        baseline.every((b) => v.iqr + tolerance < b.iqr),
    );
  return {
    club: series.club,
    key: series.key,
    equipment: series.equipment,
    target: series.target,
    checkpoint: checkpoint.date,
    latest: supports.at(-1)!.date,
    dates: supports.length,
    count,
    baseline,
    followup,
    status,
    narrower,
    met,
  };
}

type SetEvidence =
  | { kind: 'equipment' | 'mixed-targets' }
  | {
      kind: 'set';
      key: string;
      target: number | null;
      measured: number;
      missing: number;
    };

function practiceVenue(session: Session) {
  return session.venueId
    ? 'id:' + session.venueId
    : 'text:' + venueKey(session);
}

function collectSeries(
  data: Dataset,
  basis: Basis,
  today: string,
  selectedId?: string,
) {
  const selected = new Map<string, SetEvidence>();
  const start = shiftDate(today, -59);
  const resolved = resolveShots(data.shots, data.sessions, basis);
  const groups = clubShotGroups(data);
  const equipment = equipmentByCohort(data);
  const assigned = new Set(data.equipmentAssignments.map((a) => a.shotId));
  const series = new Map<string, Series>();
  const key = BASES[basis].carry;
  for (const session of data.sessions) {
    if (session.archived || session.date < start || session.date > today)
      continue;
    for (const [club, shots] of groups.get(session.id) ?? []) {
      if (isUnknownClub(club)) continue;
      const cohort = shots.filter((s) => {
        const r = resolved.get(s.id);
        return (
          r &&
          r.club.kind !== 'inferred' &&
          recapCohorts.reliability(r) &&
          (!isConventionalWedge(club) || s.review.intent === 'full')
        );
      });
      if (!cohort.length) continue;
      const bag = equipment(cohort);
      const physical = bag.equipment[0];
      if (
        cohort.filter((s) => assigned.has(s.id)).length !== bag.assigned ||
        bag.needsReview ||
        bag.equipment.length > 1 ||
        (physical && (bag.unassigned || physical.status === 'retired'))
      ) {
        if (session.id === selectedId)
          selected.set(club, { kind: 'equipment' });
        continue;
      }
      const targets = new Set(cohort.map((s) => s.measurements.target));
      if (targets.size !== 1) {
        if (session.id === selectedId)
          selected.set(club, { kind: 'mixed-targets' });
        continue;
      }
      const id = JSON.stringify([
        club,
        physical?.id ?? null,
        practiceVenue(session),
        ...targets,
      ]);
      const group: Series = series.get(id) ?? {
        club,
        key: id,
        equipment: physical?.name ?? null,
        target: cohort[0]!.measurements.target,
        dates: new Map(),
      };
      const visits = group.dates.get(session.date) ?? [];
      const measured = cohort.filter((s) => (s.measurements[key] ?? 0) > 0);
      if (session.id === selectedId)
        selected.set(club, {
          kind: 'set',
          key: id,
          target: group.target,
          measured: measured.length,
          missing: cohort.length - measured.length,
        });
      const stats = metricStats(measured, key);
      if (stats.iqr !== null && stats.median !== null)
        visits.push({
          session,
          shotIds: measured.map((s) => s.id),
          missing: cohort.length - measured.length,
          median: stats.median,
          iqr: stats.iqr,
          ratio:
            Math.abs(stats.iqr / stats.median - spreadTarget) <= tolerance
              ? spreadTarget
              : stats.iqr / stats.median,
        });
      group.dates.set(session.date, visits);
      series.set(id, group);
    }
  }
  return { series: [...series.values()], selected };
}

export function practiceSeries(data: Dataset, basis: Basis, today: string) {
  return collectSeries(data, basis, today).series;
}

export function practiceObjectives(data: Dataset, basis: Basis, today: string) {
  return rank(practiceSeries(data, basis, today), today);
}

function rank(series: Series[], today: string) {
  const ranked = series
    .map((group) => assess(group, today))
    .filter((x) => x !== undefined)
    .sort(
      (a, b) =>
        Number(a.met) - Number(b.met) ||
        b.latest.localeCompare(a.latest) ||
        b.dates - a.dates ||
        b.count - a.count ||
        clubOrder(a.club) - clubOrder(b.club) ||
        a.key.localeCompare(b.key),
    );
  return ranked
    .filter((v, i) => ranked.findIndex((x) => x.club === v.club) === i)
    .slice(0, 2);
}

function withheldReason(
  set: SetEvidence | undefined,
  objective: ReturnType<typeof rank>[number],
  session: Session,
) {
  if (!set) return { kind: 'no-set' } as const;
  if (set.kind !== 'set') return set;
  if (practiceVenue(session) !== practiceVenue(objective.baseline[0]!.session))
    return { kind: 'venue' } as const;
  if (set.target !== objective.target)
    return { kind: 'target', actual: set.target } as const;
  if (set.key !== objective.key) return { kind: 'equipment' } as const;
  if (set.measured < minimumPracticeCarries)
    return {
      kind: 'sparse',
      measured: set.measured,
      missing: set.missing,
    } as const;
  // A matching, sufficiently large set can only be withheld on a split date.
  return { kind: 'conflict' } as const;
}

// Replay at the start of this date using the same rolling window as Home.
// Later dates cannot affect classification. Keep the prior selection fixed even
// when a new pattern would displace a completed objective from the top two.
export function practiceFollowUps(
  data: Dataset,
  basis: Basis,
  session: Session,
) {
  const date = session.date;
  const { series, selected } = collectSeries(data, basis, date, session.id);
  const prior = series.map((group) => {
    const dates = new Map(group.dates);
    dates.delete(date);
    return { ...group, dates };
  });
  return rank(prior, date)
    .filter((o) => !o.met)
    .map((o) => {
      const group = series.find((s) => s.key === o.key)!;
      const updated = assess(group, date);
      const visit = updated?.followup.find((v) => v.session.id === session.id);
      const context = {
        club: o.club,
        equipment: o.equipment,
        venue: o.baseline[0]!.session.venue,
        target: o.target,
      };
      if (!updated || !visit)
        return {
          ...context,
          withheld: withheldReason(selected.get(o.club), o, session),
          result: null,
        };
      return {
        ...context,
        withheld: null,
        result: {
          visit,
          status: updated.status,
          narrower: updated.narrower,
          checkpoint: updated.checkpoint,
          count: updated.count,
        },
      };
    });
}
