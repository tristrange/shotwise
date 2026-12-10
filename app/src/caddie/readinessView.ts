import {
  assessDatasetReadiness,
  assessReadiness,
  READINESS_POLICIES,
  type ReadinessBlock,
  type ReadinessReport,
} from '../domain/caddie/readiness';
import {
  RADIAL_BASIS,
  RADIAL_PROTOCOL_ID,
  tentativeRadialEndpoints,
} from '../domain/caddie/radial';
import type { Dataset } from '../domain/model';

function displayRow(
  report: ReadinessReport,
  seriesKey: 'assigned' | 'unassigned',
  equipment: string,
  reason: string,
) {
  function displayTier(policy: (typeof READINESS_POLICIES)[number]) {
    const { evidence, series } = report.tiers[policy];
    const sample = series[seriesKey];
    return {
      eligible: sample.ready && !reason,
      paired: sample.paired,
      qualifyingVisits: sample.qualifyingVisits,
      availablePairs: sample.recordedPairs,
      availableDates: sample.datesWithPairs,
      missing: sample.missingMeasurements,
      incompatible: sample.incompatibleBasis,
      confirmed: evidence.confirmedFull - evidence.blockConfirmed,
      blockFull: evidence.blockConfirmed,
      assessed: evidence.assessedFull,
      partial: evidence.partial,
      unknown: evidence.unknownIntent,
      mishits: sample.usedMishits,
      uncertainContact: sample.usedUncertainContact,
    };
  }
  return {
    id: report.equipmentId ?? `label:${report.clubLabel}`,
    label: report.clubLabel,
    equipment,
    reason,
    tiers: {
      'confirmed-physical': displayTier('confirmed-physical'),
      'confirmed-incl-block-unassigned': displayTier(
        'confirmed-incl-block-unassigned',
      ),
      'assessed-full': displayTier('assessed-full'),
    },
  };
}

export function clubReadinessView(
  data: Dataset,
  blocks: readonly ReadinessBlock[],
) {
  const through = data.sessions.reduce(
    (latest, { date }) => (date > latest ? date : latest),
    '',
  );
  const input = {
    data,
    endpoints: tentativeRadialEndpoints(data.shots),
    basis: RADIAL_BASIS,
    protocolId: RADIAL_PROTOCOL_ID,
    through,
    blocks,
  };
  return assessDatasetReadiness(input).clubs.flatMap(
    ({ club, report, wedge, unknownClub }) => {
      const bag = data.equipment.filter((item) => item.inrangeLabel === club);
      const all = report.tiers['assessed-full'].evidence;
      const labelReason = wedge
        ? 'Wedges need a target-specific full-swing population.'
        : unknownClub
          ? 'Club identity is unresolved.'
          : '';
      const disputed = all.needsReview > 0;
      const mixed = bag.length > 1 || disputed;
      const labelPopulation = displayRow(
        report,
        'unassigned',
        mixed ? 'Unassigned · continuity unclear' : 'Unassigned recorded club',
        labelReason ||
          (mixed ? 'Reconcile equipment before combining practice dates.' : ''),
      );
      return [
        ...(all.unassigned || !bag.length ? [labelPopulation] : []),
        ...bag.map((item) =>
          displayRow(
            assessReadiness({
              ...input,
              clubLabel: club,
              equipmentId: item.id,
            }),
            'assigned',
            item.status === 'retired' ? `${item.name} · retired` : item.name,
            labelReason ||
              (item.status === 'retired' ? 'Retired physical equipment.' : ''),
          ),
        ),
      ];
    },
  );
}
