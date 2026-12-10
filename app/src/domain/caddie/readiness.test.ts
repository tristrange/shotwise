import { describe, expect, it } from 'vitest';
import { csvFixture, makeEquipment, makeSession, makeShot } from '../fixtures';
import {
  emptyDataset,
  initialReview,
  type Dataset,
  type ReviewEvent,
  type Shot,
} from '../model';
import { personalLandingModel, type VerifiedLanding } from './personal';
import { RADIAL_BASIS, RADIAL_PROTOCOL_ID } from './radial';
import {
  assessDatasetReadiness,
  assessReadiness,
  csvExportsToDataset,
  READINESS_POLICIES,
  readinessFromLocalExports,
  type ReadinessBlock,
  type ReadinessEndpoint,
  type ReadinessReport,
} from './readiness';

const PROTOCOL = 'aimed-flat-range';
const BASIS = 'range' as const;
const THROUGH = '2026-10-12';
const DATES = ['2026-10-10', '2026-10-11', '2026-10-12'];

function verified(forwardM = 150, rightM = 0): VerifiedLanding {
  return {
    verified: true,
    basis: BASIS,
    protocolId: PROTOCOL,
    forwardM,
    rightM,
  };
}

/** assign modes: 'all' pins every shot to the physical 7i; 'last-other' pins
 * the last row of each date to a second physical 7i; 'none' leaves all
 * unassigned. */
function buildData({
  dates = DATES,
  perDate = 12,
  intent = 'full' as 'full' | 'unknown' | 'partial',
  mishit = false,
  assign = 'all' as 'all' | 'none' | 'last-other',
}: {
  dates?: string[];
  perDate?: number;
  intent?: 'full' | 'unknown' | 'partial';
  mishit?: boolean;
  assign?: 'all' | 'none' | 'last-other';
} = {}) {
  const equipment = makeEquipment({ inrangeLabel: '7i' });
  const other = makeEquipment({ inrangeLabel: '7i', name: 'Second 7i' });
  const sessions = dates.map((date) => makeSession({ date }));
  const shots: Shot[] = [];
  const rows: { shotId: string; equipmentId: string; clubLabel: string }[] = [];
  for (const session of sessions) {
    for (let i = 0; i < perDate; i += 1) {
      const shot = makeShot({
        sessionId: session.id,
        rowIndex: i + 1,
        recordedClub: '7i',
        measurements: {
          carryRange: 150,
          flatCarryRange: 150,
          speedRange: 165,
          speedPremium: 165,
          fromCentre: i % 2 === 0 ? 2 : -2,
        },
        review: {
          intent,
          contact: mishit && i === 0 ? 'mishit' : 'typical',
        },
      });
      shots.push(shot);
      if (assign === 'all')
        rows.push({
          shotId: shot.id,
          equipmentId: equipment.id,
          clubLabel: '7i',
        });
      else if (assign === 'last-other' && i === perDate - 1)
        rows.push({ shotId: shot.id, equipmentId: other.id, clubLabel: '7i' });
      else if (assign === 'last-other')
        rows.push({
          shotId: shot.id,
          equipmentId: equipment.id,
          clubLabel: '7i',
        });
    }
  }
  const data: Dataset = {
    ...emptyDataset,
    sessions,
    shots,
    equipment: [equipment, other],
    equipmentAssignments: rows,
  };
  return { data, equipment, other, shots, sessions };
}

function verifiedEndpointsFor(shots: readonly Shot[]) {
  return new Map<string, VerifiedLanding>(
    shots.map((shot) => [shot.id, verified()]),
  );
}

function reportFor(
  data: Dataset,
  equipmentId: string | null,
  endpoints: ReadonlyMap<string, ReadinessEndpoint>,
  blocks?: readonly ReadinessBlock[],
): ReadinessReport {
  return assessReadiness({
    data,
    clubLabel: '7i',
    equipmentId,
    endpoints,
    basis: BASIS,
    protocolId: PROTOCOL,
    through: THROUGH,
    blocks,
  });
}

function savedUnknownEvent(shotId: string): ReviewEvent {
  return {
    id: crypto.randomUUID(),
    shotId,
    before: { ...initialReview, intent: 'full' },
    after: { ...initialReview, intent: 'unknown' },
    createdAt: '2026-10-10T10:00:00Z',
  };
}

describe('evidence readiness tiers (C1.1)', () => {
  it('reports the three policies and mirrors the strict personal gate in confirmed-physical', () => {
    const { data, equipment, shots } = buildData({
      mishit: true,
      assign: 'last-other',
    });
    const endpoints = verifiedEndpointsFor(shots);
    const report = reportFor(data, equipment.id, endpoints);
    expect(Object.keys(report.tiers)).toEqual([...READINESS_POLICIES]);
    expect(report.blocks).toEqual([]);

    const strict = report.tiers['confirmed-physical'];
    expect(strict.series.assigned).toMatchObject({
      admitted: 33,
      paired: 33,
      qualifyingVisits: 3,
      used: 33,
      usedMishits: 3,
      verifiedEndpoints: 33,
      tentativeEndpoints: 0,
      ready: true,
    });
    expect(strict.series.unassigned.admitted).toBe(0);
    expect(strict.evidence).toMatchObject({
      candidates: 36,
      otherEquipment: 3,
      confirmedFull: 36,
      assessedFull: 0,
    });

    // The strict verified adapter gate stays intact and agrees.
    const gate = personalLandingModel({
      data,
      equipmentId: equipment.id,
      endpoints,
      basis: BASIS,
      protocolId: PROTOCOL,
      through: THROUGH,
    });
    expect(gate.kind).toBe('available');
    if (gate.kind !== 'available') throw new Error('expected available');
    expect(strict.series.assigned.paired).toBe(gate.evidence.paired);
    expect(strict.series.assigned.used).toBe(gate.evidence.used);
    expect(strict.series.assigned.usedMishits).toBe(gate.evidence.usedMishits);
  });

  it('keeps unassigned shots in a distinct series instead of blending them', () => {
    const { data, shots } = buildData({ assign: 'none' });
    const report = reportFor(
      { ...data, equipment: [] },
      null,
      verifiedEndpointsFor(shots),
    );
    const tier = report.tiers['confirmed-incl-block-unassigned'];
    // All rows are unassigned: nothing reaches the assigned series; the
    // unassigned series carries the confirmed-full evidence on its own.
    expect(tier.series.assigned.admitted).toBe(0);
    expect(tier.series.unassigned).toMatchObject({
      admitted: 36,
      paired: 36,
      ready: true,
    });
    expect(tier.evidence.unassigned).toBe(36);
    expect(report.tiers['confirmed-physical'].series.assigned.admitted).toBe(0);
    expect(report.tiers['confirmed-physical'].series.unassigned.admitted).toBe(
      0,
    );
  });

  it('withholds unassigned readiness across replacement equipment while retaining coverage', () => {
    const { data, equipment, other, shots } = buildData({ assign: 'none' });
    const endpoints = verifiedEndpointsFor(shots);
    const input: Dataset = {
      ...data,
      equipment: [{ ...equipment, status: 'retired' }, other],
    };
    for (const policy of [
      'confirmed-incl-block-unassigned',
      'assessed-full',
    ] as const) {
      expect(
        reportFor(input, null, endpoints).tiers[policy].series.unassigned,
      ).toMatchObject({
        recordedPairs: 36,
        paired: 36,
        qualifyingVisits: 3,
        ready: false,
      });
    }
  });

  it('counts intent within each physical or unassigned series', () => {
    const { data, equipment, other, shots } = buildData({ assign: 'all' });
    const unassigned = shots.at(-1);
    if (!unassigned) throw new Error('Expected shot evidence');
    const input: Dataset = {
      ...data,
      shots: shots.map((shot, index) =>
        index < 12
          ? { ...shot, review: { ...shot.review, intent: 'partial' } }
          : shot,
      ),
      equipmentAssignments: data.equipmentAssignments
        .filter(({ shotId }) => shotId !== unassigned.id)
        .map((assignment, index) =>
          index < 12 ? { ...assignment, equipmentId: other.id } : assignment,
        ),
    };
    const endpoints = verifiedEndpointsFor(shots);
    const first = reportFor(input, equipment.id, endpoints).tiers[
      'assessed-full'
    ].series;
    const second = reportFor(input, other.id, endpoints).tiers['assessed-full']
      .series;
    expect(first.assigned.intent).toMatchObject({
      confirmedFull: 23,
      partial: 0,
    });
    expect(second.assigned.intent).toMatchObject({
      confirmedFull: 0,
      partial: 12,
    });
    expect(first.unassigned.intent).toMatchObject({
      confirmedFull: 1,
      partial: 0,
    });
  });

  it('admits assessed full (incl. unassigned) only in the widest tier', () => {
    const { data, shots } = buildData({ intent: 'unknown', assign: 'none' });
    const report = reportFor(data, null, verifiedEndpointsFor(shots));
    const widest = report.tiers['assessed-full'];
    // Automatic intent needs a 10-shot baseline, so the earliest shots abstain.
    expect(widest.evidence.unknownIntent).toBeGreaterThanOrEqual(10);
    expect(widest.evidence.assessedFull).toBe(
      widest.evidence.candidates - widest.evidence.unknownIntent,
    );
    expect(widest.series.unassigned.admitted).toBe(
      widest.evidence.assessedFull,
    );
    expect(widest.series.unassigned.paired).toBe(
      widest.series.unassigned.admitted,
    );
    expect(widest.series.unassigned.pairedVisits).toBe(3);
    expect(
      report.tiers['confirmed-incl-block-unassigned'].series.unassigned
        .admitted,
    ).toBe(0);
    expect(report.tiers['confirmed-physical'].series.assigned.admitted).toBe(0);
  });

  it('excludes manual partial and abstains an explicit saved unknown', () => {
    const base = buildData({ intent: 'unknown', assign: 'none' });
    const baseReport = reportFor(
      base.data,
      null,
      verifiedEndpointsFor(base.shots),
    );
    const baseTier = baseReport.tiers['assessed-full'];

    const partial = base.shots[0];
    const savedUnknown = base.shots[20]; // beyond the baseline window
    if (!partial || !savedUnknown) throw new Error('missing fixtures');
    const withReviews: Dataset = {
      ...base.data,
      shots: base.data.shots.map((shot) =>
        shot.id === partial.id
          ? { ...shot, review: { ...shot.review, intent: 'partial' } }
          : shot,
      ),
      events: [savedUnknownEvent(savedUnknown.id)],
    };
    const report = reportFor(
      withReviews,
      null,
      verifiedEndpointsFor(base.shots),
    );
    const tier = report.tiers['assessed-full'];
    expect(tier.evidence.partial).toBe(1);
    // The saved-unknown shot abstains: one more unknown, one less admitted.
    expect(tier.evidence.unknownIntent).toBe(
      baseTier.evidence.unknownIntent + 1,
    );
    const beforeAbstention = reportFor(
      { ...withReviews, events: [] },
      null,
      verifiedEndpointsFor(base.shots),
    ).tiers['assessed-full'];
    expect(tier.evidence.assessedFull).toBe(
      beforeAbstention.evidence.assessedFull - 1,
    );
    expect(tier.series.unassigned.admitted).toBe(tier.evidence.assessedFull);
  });

  it('lets a block confirm only unapplied intent, preserving partial and saved unknown', () => {
    const base = buildData({ intent: 'unknown', assign: 'none' });
    const baseReport = reportFor(
      base.data,
      null,
      verifiedEndpointsFor(base.shots),
    );
    const target = base.shots[2]; // baseline-unknown, review unapplied
    const partial = base.shots[3]; // saved partial
    const savedUnknown = base.shots[20]; // explicit unknown via event
    if (!target || !partial || !savedUnknown)
      throw new Error('missing fixtures');
    const withReviews: Dataset = {
      ...base.data,
      shots: base.data.shots.map((shot) =>
        shot.id === partial.id
          ? { ...shot, review: { ...shot.review, intent: 'partial' } }
          : shot,
      ),
      events: [savedUnknownEvent(savedUnknown.id)],
    };
    const blocks: readonly ReadinessBlock[] = [
      {
        id: 'drill-1',
        label: 'Full-swing drill',
        shotIds: [target.id, partial.id, savedUnknown.id],
        intent: 'full',
      },
    ];
    const withBlocks = reportFor(
      withReviews,
      null,
      verifiedEndpointsFor(base.shots),
      blocks,
    );
    const withoutBlocks = reportFor(
      withReviews,
      null,
      verifiedEndpointsFor(base.shots),
    );

    const tier = withBlocks.tiers['confirmed-incl-block-unassigned'];
    // Only the unapplied shot is block-confirmed; saved partial and saved
    // unknown are preserved and never confirmed.
    expect(tier.evidence.blockConfirmed).toBe(1);
    expect(tier.evidence.partial).toBe(1);
    expect(tier.series.unassigned.admitted).toBe(
      withoutBlocks.tiers['confirmed-incl-block-unassigned'].series.unassigned
        .admitted + 1,
    );
    expect(withBlocks.blocks).toEqual(blocks);
    // The saved-unknown shot still abstains even inside the block.
    expect(withBlocks.tiers['assessed-full'].evidence.unknownIntent).toBe(
      withoutBlocks.tiers['assessed-full'].evidence.unknownIntent - 1,
    );

    // Reversible: dropping the block reproduces the original report exactly.
    expect(withoutBlocks.tiers).toEqual(
      reportFor(withReviews, null, verifiedEndpointsFor(base.shots)).tiers,
    );
    expect(withBlocks.tiers).not.toEqual(withoutBlocks.tiers);
    expect(
      baseReport.tiers['confirmed-incl-block-unassigned'].evidence
        .blockConfirmed,
    ).toBe(0);
  });

  it('retains mishits in the admitted series (no contact gate)', () => {
    const { data, equipment, shots } = buildData({
      mishit: true,
      assign: 'last-other',
    });
    const report = reportFor(data, equipment.id, verifiedEndpointsFor(shots));
    const assigned = report.tiers['confirmed-physical'].series.assigned;
    expect(assigned.usedMishits).toBe(3);
    expect(assigned.ready).toBe(true);
  });

  it('counts needs-review and other-equipment rows without admitting them (no blending)', () => {
    const { data, equipment, other, shots } = buildData({ assign: 'none' });
    const withAssignments: Dataset = {
      ...data,
      equipmentAssignments: [
        // Stale label: current effective club no longer matches the pinned label.
        {
          shotId: shots[0]?.id ?? '',
          equipmentId: equipment.id,
          clubLabel: '6i',
        },
        // Current but pinned to a different physical club.
        { shotId: shots[1]?.id ?? '', equipmentId: other.id, clubLabel: '7i' },
      ],
    };
    const report = reportFor(
      withAssignments,
      equipment.id,
      verifiedEndpointsFor(shots),
    );
    const evidence = report.tiers['confirmed-incl-block-unassigned'].evidence;
    expect(evidence.needsReview).toBe(1);
    expect(evidence.otherEquipment).toBe(1);
    expect(evidence.unassigned).toBe(34);
    for (const policy of READINESS_POLICIES) {
      expect(report.tiers[policy].series.assigned.admitted).toBe(0);
    }
    expect(
      report.tiers['confirmed-incl-block-unassigned'].series.unassigned,
    ).toMatchObject({
      admitted: 34,
      paired: 34,
      ready: false,
    });
  });

  it('applies the same-day rule: same-day sessions count as one visit', () => {
    const { data, equipment, shots } = buildData({
      dates: ['2026-10-12', '2026-10-12', '2026-10-12'],
      assign: 'last-other',
    });
    const report = reportFor(data, equipment.id, verifiedEndpointsFor(shots));
    expect(report.tiers['confirmed-physical'].series.assigned).toMatchObject({
      paired: 33,
      pairedVisits: 1,
      qualifyingVisits: 1,
      ready: false,
    });
  });

  it('applies the existing 30/3/5 sample and date gates', () => {
    const enough = buildData({ assign: 'all' });
    expect(
      reportFor(
        enough.data,
        enough.equipment.id,
        verifiedEndpointsFor(enough.shots),
      ).tiers['confirmed-physical'].series.assigned.ready,
    ).toBe(true);
    const twoDates = buildData({
      dates: ['2026-10-11', '2026-10-12'],
      assign: 'all',
    });
    const sparse = reportFor(
      twoDates.data,
      twoDates.equipment.id,
      verifiedEndpointsFor(twoDates.shots),
    ).tiers['confirmed-physical'].series.assigned;
    expect(sparse).toMatchObject({
      paired: 24,
      qualifyingVisits: 2,
      ready: false,
    });
  });

  it('counts missing pairs and incompatible endpoints separately', () => {
    const { data, equipment, shots } = buildData({ assign: 'last-other' });
    const endpoints = verifiedEndpointsFor(shots);
    const first = shots[0];
    const second = shots[1];
    if (!first || !second) throw new Error('missing fixtures');
    endpoints.set(first.id, {
      verified: true,
      basis: 'premium-flat',
      protocolId: 'other-protocol',
      forwardM: 150,
      rightM: 0,
    });
    endpoints.delete(second.id);
    const report = reportFor(data, equipment.id, endpoints);
    const assigned = report.tiers['confirmed-physical'].series.assigned;
    expect(assigned.missingPair).toBe(1);
    expect(assigned.incompatibleBasis).toBe(1);
    expect(assigned.verifiedEndpoints).toBe(32);
    expect(assigned.paired).toBe(31);
  });
});

describe('local CSV export readiness API', () => {
  const csvRows = (lateral: string[]) =>
    Array.from({ length: 12 }, (_, i) => ({
      'Flat Carry Dist. Range (m)': '150',
      'Ball Speed (kph)': '165',
      'From Centre (m)': lateral[i % lateral.length] ?? '2R',
    }));
  const csv = (name: string, lateral: string[]) => ({
    name,
    bytes: new TextEncoder().encode(csvFixture(csvRows(lateral))),
  });

  it('shares parsing for audit and browser: one visit per date, dedup by content, no synthetic equipment', async () => {
    const fileA = csv('shot_data_2026-11-05.csv', ['2R', '-3R']);
    const fileB = csv('shot_data_2026-11-05-copy.csv', ['2R', '-3R']);
    const fileC = csv('shot_data_2026-11-20.csv', ['1R', '-4R']);
    const parsed = await csvExportsToDataset([fileA, fileB, fileC]);
    expect(parsed.exports).toBe(2);
    expect(parsed.duplicateExports).toBe(1);
    expect(parsed.dates).toEqual(['2026-11-05', '2026-11-20']);
    expect(parsed.shots).toBe(24);
    expect(parsed.parserVersion).toBe('inrange-1');
    expect(parsed.conversion.pairs).toBe(24);
    expect(parsed.conversion.rejected['lateral-exceeds-radial']).toBe(0);
    expect(parsed.perDate).toEqual([
      { date: '2026-11-05', rows: 12, tentativePairs: 12 },
      { date: '2026-11-20', rows: 12, tentativePairs: 12 },
    ]);
    expect(parsed.data.equipment).toEqual([]);
    expect(parsed.data.shots[0]?.id).toMatch(/^[0-9a-f]{64}:1$/);
    await expect(
      csvExportsToDataset([csv('nodate.csv', ['2R'])]),
    ).rejects.toThrow(/date/);
  });

  it('reports per-club tiers with tentative-only endpoints and no landings exposed', async () => {
    const files = [
      csv('shot_data_2026-11-05.csv', ['2R', '-3R']),
      csv('shot_data_2026-11-20.csv', ['1R', '-4R']),
    ];
    const report = await readinessFromLocalExports({
      files,
      through: '2026-12-31',
    });
    expect(report.exports).toBe(2);
    const club = report.clubs.find((entry) => entry.club === '7i');
    if (!club) throw new Error('missing 7i report');
    expect(club.wedge).toBe(false);
    const tier = club.report.tiers['assessed-full'];
    // CSV exports carry no reviews or assignments: everything is unassigned
    // and automatic; the earliest shots lack the classifier baseline.
    expect(tier.series.assigned.admitted).toBe(0);
    expect(tier.evidence.unassigned).toBe(24);
    expect(tier.series.unassigned.admitted).toBe(tier.evidence.assessedFull);
    expect(tier.series.unassigned.admitted).toBeGreaterThan(0);
    expect(tier.series.unassigned.tentativeEndpoints).toBe(
      tier.series.unassigned.admitted,
    );
    expect(tier.series.unassigned.verifiedEndpoints).toBe(0);
    expect(
      club.report.tiers['confirmed-physical'].series.assigned.admitted,
    ).toBe(0);
    // Tentative findings never take the AvailableLandingModel shape.
    for (const policy of READINESS_POLICIES) {
      for (const series of Object.values(club.report.tiers[policy].series)) {
        expect(series).not.toHaveProperty('landings');
        expect(typeof series.ready).toBe('boolean');
      }
    }
    expect(club.report.basis).toBe(RADIAL_BASIS);
    expect(club.report.protocolId).toBe(RADIAL_PROTOCOL_ID);
  });

  it('accepts in-memory blocks by explicit shotIds and stays reversible', async () => {
    const files = [csv('shot_data_2026-11-05.csv', ['2R', '-3R'])];
    const parsed = await csvExportsToDataset(files);
    const shotId = parsed.data.shots[2]?.id;
    if (!shotId) throw new Error('missing shot');
    const blocks: readonly ReadinessBlock[] = [
      { id: 'b1', label: 'Drill', shotIds: [shotId], intent: 'full' },
    ];
    const withBlocks = await readinessFromLocalExports({
      files,
      through: '2026-12-31',
      blocks,
    });
    const withoutBlocks = await readinessFromLocalExports({
      files,
      through: '2026-12-31',
    });
    const clubWith = withBlocks.clubs.find((c) => c.club === '7i');
    const clubWithout = withoutBlocks.clubs.find((c) => c.club === '7i');
    if (!clubWith || !clubWithout) throw new Error('missing 7i');
    const tierWith = clubWith.report.tiers['confirmed-incl-block-unassigned'];
    const tierWithout =
      clubWithout.report.tiers['confirmed-incl-block-unassigned'];
    expect(tierWith.evidence.blockConfirmed).toBe(1);
    expect(tierWith.series.unassigned.admitted).toBe(
      tierWithout.series.unassigned.admitted + 1,
    );
    expect(clubWith.report.blocks).toEqual(blocks);
    // Removing the block reverses the policy exactly.
    const again = await readinessFromLocalExports({
      files,
      through: '2026-12-31',
    });
    expect(clubWithout.report.tiers).toEqual(
      again.clubs.find((c) => c.club === '7i')?.report.tiers,
    );
  });

  it('assessDatasetReadiness needs no registered equipment', () => {
    const { data, shots } = buildData({ assign: 'none' });
    const report = assessDatasetReadiness({
      data,
      endpoints: verifiedEndpointsFor(shots),
      basis: BASIS,
      protocolId: PROTOCOL,
      through: THROUGH,
    });
    const club = report.clubs.find((entry) => entry.club === '7i');
    if (!club) throw new Error('missing 7i');
    expect(club.report.equipmentId).toBeNull();
    expect(
      club.report.tiers['confirmed-incl-block-unassigned'].evidence.candidates,
    ).toBe(36);
  });
});
