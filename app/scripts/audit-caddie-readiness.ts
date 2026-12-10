import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import {
  assessDatasetReadiness,
  csvExportsToDataset,
  READINESS_POLICIES,
  type DatasetReadinessReport,
} from '../src/domain/caddie/readiness';
import {
  RADIAL_BASIS,
  RADIAL_PROTOCOL_ID,
  tentativeRadialEndpoints,
} from '../src/domain/caddie/radial';

const paths = process.argv.slice(2);
if (!paths.length) throw new Error('Pass one or more dated Inrange CSV files.');
const parsed = await csvExportsToDataset(
  await Promise.all(
    paths.map(async (path) => ({
      name: basename(path),
      bytes: await readFile(path),
    })),
  ),
);
const endpoints = tentativeRadialEndpoints(parsed.data.shots);
const through = parsed.dates.at(-1);
if (!through) throw new Error('No dated visits');
const request = {
  data: parsed.data,
  endpoints,
  basis: RADIAL_BASIS,
  protocolId: RADIAL_PROTOCOL_ID,
  through,
};
const observed = assessDatasetReadiness(request);
const ceiling = assessDatasetReadiness({
  ...request,
  blocks: [
    {
      id: 'coverage-ceiling',
      label: 'Hypothetical full intent on all exports',
      dates: parsed.dates,
      intent: 'full',
    },
  ],
});

function compare(report: DatasetReadinessReport) {
  return READINESS_POLICIES.map((policy) => {
    const groups = report.clubs.flatMap(({ unknownClub, wedge, report }) =>
      unknownClub || wedge ? [] : [report.tiers[policy].series.unassigned],
    );
    return {
      policy,
      clubsWithPairs: groups.filter((series) => series.paired > 0).length,
      pairs: groups.reduce((sum, series) => sum + series.paired, 0),
      maxQualifyingDates: groups.reduce(
        (max, series) => Math.max(max, series.qualifyingVisits),
        0,
      ),
      readyClubs: groups.filter((series) => series.ready).length,
    };
  });
}

console.log(
  JSON.stringify(
    {
      exports: parsed.exports,
      visits: parsed.dates.length,
      shots: parsed.shots,
      parserWarnings: parsed.warnings,
      conversion: parsed.conversion,
      datesWithPairs: parsed.perDate.filter(
        ({ tentativePairs }) => tentativePairs > 0,
      ).length,
      clubs: observed.clubs.length,
      observed: compare(observed),
      hypotheticalBlocks: compare(ceiling),
    },
    null,
    2,
  ),
);
