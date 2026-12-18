import {
  GAP_THRESHOLDS,
  metricStats,
  reviewCoverage,
} from '../src/domain/analytics';
import { resolveShots } from '../src/domain/assessment';
import {
  clubOrder,
  isWedge,
  isConventionalWedge,
  type Dataset,
  type Shot,
} from '../src/domain/model';
import { practiceSeries } from '../src/domain/practiceObjectives';
import { clubShotGroups } from '../src/domain/recap';
import { historicalAutomaticAttainment } from '../src/domain/ratings';
import { equipmentByCohort } from '../src/domain/equipment';
import { quantile } from '../src/domain/statistics';

const key = 'flatCarryPremium';
function distribution(shots: Shot[]) {
  const values = shots.map((s) => s.measurements[key]!);
  const { n, median, iqr, p80 } = metricStats(shots, key);
  return {
    n,
    median,
    iqr,
    p80,
    q1: n >= 4 ? quantile(values, 0.25) : null,
    q3: n >= 4 ? quantile(values, 0.75) : null,
  };
}

// One line per date in the replay. Do not pool sessions, even on the same day.
export function candidateEvidence(data: Dataset, date: string) {
  const resolved = resolveShots(data.shots, data.sessions, 'premium-flat');
  const groups = clubShotGroups(data);
  const equipment = equipmentByCohort(data);
  const series = practiceSeries(data, 'premium-flat', date);
  const clubs = [...new Set([...groups.values()].flatMap((g) => [...g.keys()]))]
    .filter((c) => !isConventionalWedge(c) && clubOrder(c) < 200)
    .sort((a, b) => clubOrder(a) - clubOrder(b) || a.localeCompare(b));
  const visits = data.sessions
    .filter((s) => !s.archived && s.date === date)
    .map((session) => {
      const rows = groups.get(session.id)!;
      const sets = series.flatMap((group) => {
        const visit = group.dates
          .get(date)
          ?.find((v) => v.session.id === session.id);
        if (!visit) return [];
        const shots = visit.shotIds
          .map((id) => resolved.get(id)!.shot)
          .sort((a, b) => a.measurements[key]! - b.measurements[key]!);
        const coverage = reviewCoverage(shots, resolved);
        const contact = (s: Shot) => resolved.get(s.id)!.contact;
        return [
          {
            club: group.club,
            series: group.key,
            equipment: group.equipment,
            target: group.target,
            missing: visit.missing,
            ...distribution(shots),
            manualFull: shots.filter((s) => s.review.intent === 'full').length,
            assumedFull: shots.filter(
              (s) => resolved.get(s.id)!.intent === 'unknown',
            ).length,
            manualContact: coverage.reviewed,
            unassessed: coverage.total - coverage.assessed,
            mishits: shots.filter((s) => contact(s) === 'mishit').length,
            withoutFlags: distribution(
              shots.filter(
                (s) =>
                  s.review.contact !== 'uncertain' || contact(s) !== 'mishit',
              ),
            ),
            withoutLow: distribution(shots.slice(1)),
            withoutHigh: distribution(shots.slice(0, -1)),
          },
        ];
      });
      const pairs = clubs.slice(1).flatMap((club, index) => {
        const a = sets.find((s) => s.club === clubs[index]);
        const b = sets.find((s) => s.club === club);
        if (
          !a ||
          !b ||
          a.target !== b.target ||
          Math.min(a.n, b.n) < GAP_THRESHOLDS.minSamples
        )
          return [];
        return [
          {
            longer: a.club,
            shorter: b.club,
            gap: a.median! - b.median!,
            potentialGap: a.p80! - b.p80!,
            middleOverlapM: Math.max(
              0,
              Math.min(a.q3!, b.q3!) - Math.max(a.q1!, b.q1!),
            ),
          },
        ];
      });
      const wedges = new Map<string, Shot[]>();
      for (const [club, shots] of rows) {
        if (!isWedge(club)) continue;
        for (const shot of shots) {
          const r = resolved.get(shot.id)!;
          if (r.suspectedWrongClub || r.club.kind === 'inferred') continue;
          const bag = equipment([shot]);
          const id = JSON.stringify([
            club,
            shot.measurements.target,
            shot.review.intent,
            bag.equipment[0]?.id ?? null,
            bag.needsReview > 0,
          ]);
          const group = wedges.get(id) ?? [];
          group.push(shot);
          wedges.set(id, group);
        }
      }
      return {
        // The ledger uses its own distance population, independent of carry spread.
        attainment: [...rows.keys()].flatMap((club) => {
          const result = historicalAutomaticAttainment(data, club, date).get(
            session.id,
          );
          return result ? [{ club, ...result }] : [];
        }),
        sets,
        pairs,
        wedges: [...wedges].map(([group, shots]) => ({
          group,
          total: shots.length,
          ...distribution(shots.filter((s) => (s.measurements[key] ?? 0) > 0)),
        })),
      };
    });
  return { visits };
}
