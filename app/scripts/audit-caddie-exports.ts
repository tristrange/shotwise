import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { resolveShots, resolvedClub } from '../src/domain/assessment';
import { parseCsv, suggestDate } from '../src/domain/csv';
import { makeSession, makeShot } from '../src/domain/fixtures';
import {
  BASES,
  clubOrder,
  isConventionalWedge,
  isUnknownClub,
  type Session,
  type Shot,
} from '../src/domain/model';

const paths = process.argv.slice(2);
if (!paths.length) throw new Error('Pass one or more dated Inrange CSV paths.');
const sessions: Session[] = [];
const shots: Shot[] = [];
const hashes = new Set<string>();
const headerSets = new Set<string>();
let warnings = 0;
for (const path of paths) {
  const csv = await parseCsv(await readFile(path));
  if (hashes.has(csv.contentHash)) continue;
  const date = suggestDate(basename(path));
  if (!date) throw new Error('Every export needs a date in its filename.');
  hashes.add(csv.contentHash);
  headerSets.add(JSON.stringify(csv.headers));
  warnings += csv.warnings.length;
  const session = makeSession({ id: csv.contentHash, date });
  sessions.push(session);
  shots.push(
    ...csv.shots.map((shot) =>
      makeShot({
        ...shot,
        id: `${session.id}:${shot.rowIndex}`,
        sessionId: session.id,
      }),
    ),
  );
}
const dates = new Map(sessions.map(({ id, date }) => [id, date]));
const resolved = [...resolveShots(shots, sessions).values()];
const labels = [...new Set(resolved.map(resolvedClub))].sort(
  (a, b) => clubOrder(a) - clubOrder(b) || a.localeCompare(b),
);
const lateral = (shot: Shot) => shot.measurements.fromCentre !== null;
const hasLaunchDirection = (shot: Shot) =>
  shot.measurements.launchDirection !== null;
const hasBothDirections = (shot: Shot) =>
  lateral(shot) && hasLaunchDirection(shot);
const dateCount = (rows: readonly Shot[]) =>
  new Set(rows.map(({ sessionId }) => dates.get(sessionId))).size;
const allDates = [...new Set(dates.values())].sort();
const positiveTarget = (shot: Shot) => (shot.measurements.target ?? 0) > 0;
const hasProximity = (shot: Shot) => shot.measurements.proximity !== null;

console.log({
  lateralWithLaunchDirection: shots.filter(hasBothDirections).length,
  shots: shots.length,
  exports: sessions.length,
  distinctDates: allDates.length,
  headerFormats: headerSets.size,
  warnings,
});
console.log({
  targetWithLateral: shots.filter(
    (shot) => positiveTarget(shot) && lateral(shot),
  ).length,
  lateralWithoutTarget: shots.filter(
    (shot) => !positiveTarget(shot) && lateral(shot),
  ).length,
  targetProximityWithoutLateral: shots.filter(
    (shot) => positiveTarget(shot) && hasProximity(shot) && !lateral(shot),
  ).length,
});
console.table(
  allDates.map((date) => {
    const group = shots.filter(
      ({ sessionId }) => dates.get(sessionId) === date,
    );
    return {
      date,
      rows: group.length,
      FromCentre: group.filter(lateral).length,
      launchDirection: group.filter(hasLaunchDirection).length,
      lateralWithLaunchDirection: group.filter(hasBothDirections).length,
      curve: group.filter((s) => s.measurements.curve !== null).length,
      positiveTarget: group.filter(positiveTarget).length,
      targetWithProximity: group.filter(
        (s) => positiveTarget(s) && hasProximity(s),
      ).length,
    };
  }),
);

// Descriptive consistency check. It assumes Target is on the reference line
// and Prox to Hole refers to the same planar endpoint, both still unverified.
const aimed = shots.flatMap(({ measurements }) => {
  const { target, proximity, fromCentre } = measurements;
  return target !== null &&
    target > 0 &&
    proximity !== null &&
    fromCentre !== null
    ? [{ measurements, target, proximity, fromCentre }]
    : [];
});
console.log({
  proximityCheckRows: aimed.length,
  lateralExceedsProximityByOver2m: aimed.filter(
    (row) => Math.abs(row.fromCentre) - row.proximity > 2,
  ).length,
});
console.table(
  Object.entries(BASES).flatMap(([basis, fields]) =>
    (['carry', 'total'] as const).flatMap((endpoint) =>
      (['longitudinal', 'radial'] as const).map((axes) => {
        const errors = aimed.flatMap(
          ({ measurements, target, proximity, fromCentre }) => {
            const distance = measurements[fields[endpoint]];
            if (
              distance === null ||
              (axes === 'radial' && distance < Math.abs(fromCentre))
            )
              return [];
            const forward =
              axes === 'radial'
                ? Math.sqrt(distance ** 2 - fromCentre ** 2)
                : distance;
            return [
              Math.abs(Math.hypot(forward - target, fromCentre) - proximity),
            ];
          },
        );
        return {
          basis,
          endpoint,
          axes,
          usable: errors.length,
          within2m: errors.filter((error) => error <= 2).length,
        };
      }),
    ),
  ),
);

console.table(
  labels.map((club) => {
    const group = resolved.filter((row) => resolvedClub(row) === club);
    const candidates = group.filter(
      (row) =>
        !isUnknownClub(club) &&
        !row.suspectedWrongClub &&
        row.club.kind !== 'inferred' &&
        row.shot.review.exclusion.kind === 'included',
    );
    const full = candidates.filter((row) => row.intent === 'full');
    const pairs = full.filter((row) => lateral(row.shot));
    const pairsByDate = new Map<string, number>();
    for (const { shot } of pairs) {
      const date = dates.get(shot.sessionId);
      if (date) pairsByDate.set(date, (pairsByDate.get(date) ?? 0) + 1);
    }
    return {
      club,
      rows: group.length,
      dates: dateCount(group.map((row) => row.shot)),
      wedge: isConventionalWedge(club),
      identityUncertain: group.length - candidates.length,
      autoFull: full.length,
      unknownIntent: candidates.filter((row) => row.intent === 'unknown')
        .length,
      partial: candidates.filter((row) => row.intent === 'partial').length,
      fullMishit: full.filter((row) => row.contact === 'mishit').length,
      pairedMishit: pairs.filter((row) => row.contact === 'mishit').length,
      fullContactUncertain: full.filter((row) => row.contact === 'uncertain')
        .length,
      fullMissingLateral: full.length - pairs.length,
      pairs: pairs.length,
      pairDates: dateCount(pairs.map((row) => row.shot)),
      largestVisit: Math.max(0, ...pairsByDate.values()),
      pairCarryByBasis: Object.values(BASES)
        .map(
          ({ carry }) =>
            pairs.filter((row) => (row.shot.measurements[carry] ?? -1) >= 0)
              .length,
        )
        .join('/'),
      pairTotalByBasis: Object.values(BASES)
        .map(
          ({ total }) =>
            pairs.filter((row) => (row.shot.measurements[total] ?? -1) >= 0)
              .length,
        )
        .join('/'),
    };
  }),
);
