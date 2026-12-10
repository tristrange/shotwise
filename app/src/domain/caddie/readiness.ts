import { resolveShots } from '../assessment';
import { assignmentStatus } from '../equipment';
import { parseCsv, suggestDate } from '../csv';
import {
  clubOrder,
  emptyDataset,
  effectiveClub,
  initialReview,
  isConventionalWedge,
  isUnknownClub,
  type Basis,
  type Dataset,
  type Session,
  type Shot,
} from '../model';
import type { VerifiedLanding } from './personal';
import {
  LANDING_EVIDENCE_MINIMUM,
  type LandingObservation,
} from './prediction';
import {
  RADIAL_BASIS,
  RADIAL_PROTOCOL_ID,
  tentativeRadialEndpoints,
  tentativeRadialPair,
  type RadialRejection,
  type TentativeRadialLanding,
} from './radial';

/**
 * C1.1 — reversible evidence readiness domain.
 *
 * Experimental admission policies for first-landing evidence, reported as
 * distinct tiers so the parent (Caddie Lab) can compare them side by side.
 * Everything here is a pure function of its inputs: block metadata is
 * supplied in memory and never persisted, so removing a block from the input
 * reverses its effect exactly. Tentative findings never take the
 * AvailableLandingModel shape — tiers expose counts and a readiness flag
 * only. The strict verified personal adapter (personal.ts) is untouched and
 * rejects tentative endpoints; only verified endpoints can reach a
 * production model.
 */

/** An endpoint the readiness domain may consider: a verified landing from a
 * source adapter, or a tentative radial conversion (radial.ts). */
export type ReadinessEndpoint = VerifiedLanding | TentativeRadialLanding;

/** In-memory practice-block metadata. Never persisted or written to the
 * dataset (the UI addresses session/club blocks by explicit shotIds): pass a
 * different list to the same inputs to reverse the policy exactly. */
export type ReadinessBlock = {
  id: string;
  label: string;
  /** Whole dates (YYYY-MM-DD) belonging to the block. Same-day exports share
   * one date and therefore one visit. */
  dates?: readonly string[];
  /** Explicit shot IDs (`<contentHash>:<rowIndex>` for local CSV exports). */
  shotIds?: readonly string[];
  /** Optional block-level full-intent confirmation. It overrides only
   * unapplied (auto/default) intent: a saved unknown or partial review is
   * preserved, and contact — including retained mishits — is never touched. */
  intent?: 'full';
};

export const READINESS_POLICIES = [
  'confirmed-physical',
  'confirmed-incl-block-unassigned',
  'assessed-full',
] as const;
export type ReadinessPolicy = (typeof READINESS_POLICIES)[number];
export const READINESS_POLICY_LABELS: Record<ReadinessPolicy, string> = {
  'confirmed-physical': 'Confirmed full + current physical club',
  'confirmed-incl-block-unassigned':
    'Confirmed full, incl. blocks + unassigned',
  'assessed-full': 'Assessed full (incl. automatic), incl. unassigned',
};

type IntentEvidence = {
  partial: number;
  unknownIntent: number;
  assessedFull: number;
  confirmedFull: number;
  blockConfirmed: number;
};

/** Candidate-level counts shared by every tier. */
export type ReadinessEvidence = IntentEvidence & {
  /** Candidate rows for the club label in the date window. */
  candidates: number;
  /** Rows admitted under the tier policy (sum of both series). */
  admitted: number;
  excluded: number;
  unassigned: number;
  needsReview: number;
  /** Assigned to a different physical equipment — never blended in. */
  otherEquipment: number;
  /** Rows gated out by label (unknown or conventional wedge). */
  gatedLabel: number;
  suspectedWrong: number;
};

/** One homogeneous exploratory series. Assigned and unassigned shots are
 * reported as separate series and never blended into a single physical
 * series when continuity is unknown. `ready` applies the existing 30/3/5
 * sample/date gates (30 pairs, 3 qualifying visits, 5 pairs per visit). */
export type ReadinessSeries = {
  intent: IntentEvidence;
  admitted: number;
  recordedPairs: number;
  datesWithPairs: number;
  missingMeasurements: number;
  blocked: number;
  tentativeEndpoints: number;
  verifiedEndpoints: number;
  paired: number;
  missingPair: number;
  incompatibleBasis: number;
  pairedVisits: number;
  qualifyingVisits: number;
  used: number;
  usedMishits: number;
  usedUncertainContact: number;
  ready: boolean;
};

export type ReadinessTier = {
  policy: ReadinessPolicy;
  series: { assigned: ReadinessSeries; unassigned: ReadinessSeries };
  evidence: ReadinessEvidence;
};

export type ReadinessReport = {
  clubLabel: string;
  /** Physical equipment the 'confirmed-physical' tier resolves against, if any. */
  equipmentId: string | null;
  unassignedContinuityUncertain: boolean;
  basis: Basis;
  protocolId: string;
  from: string | null;
  through: string;
  /** Echo of the in-memory block input, so the parent can show and remove it. */
  blocks: readonly ReadinessBlock[];
  tiers: Record<ReadinessPolicy, ReadinessTier>;
};

type AssignmentClass = 'this' | 'unassigned' | 'needs-review' | 'other';
type IntentClass = 'confirmed-full' | 'assessed-full' | 'partial' | 'unknown';

type Candidate = {
  date: string;
  intent: IntentClass;
  blockConfirmed: boolean;
  contact: LandingObservation['contact'];
  excluded: boolean;
  assignmentClass: AssignmentClass;
  blocked: boolean;
  endpoint: ReadinessEndpoint | undefined;
};

/** Shot IDs whose review explicitly saved 'unknown' intent (a non-undone
 * event changing intent to 'unknown'). Such shots abstain; only never-applied
 * (auto/default) intent can be overridden by a block confirmation. */
function savedUnknownIntents(data: Dataset): Set<string> {
  const out = new Set<string>();
  for (const event of data.events) {
    if (event.undone) continue;
    if (event.after.intent === 'unknown' && event.before.intent !== 'unknown')
      out.add(event.shotId);
  }
  return out;
}

function scanCandidates({
  data,
  clubLabel,
  equipmentId,
  endpoints,
  from,
  through,
  blocks,
}: {
  data: Dataset;
  clubLabel: string;
  equipmentId: string | null;
  endpoints: ReadonlyMap<string, ReadinessEndpoint>;
  from?: string;
  through: string;
  blocks: readonly ReadinessBlock[];
}) {
  const assignedEquipmentIds = new Set<string>();
  const active = data.sessions.filter(
    (session) => !session.archived && session.date <= through,
  );
  const sessions =
    active.length === data.sessions.length ? data.sessions : active;
  const dateBySession = new Map(sessions.map(({ id, date }) => [id, date]));
  const rows = data.shots.filter(({ sessionId }) =>
    dateBySession.has(sessionId),
  );
  const assessments = resolveShots(
    rows.length === data.shots.length ? data.shots : rows,
    sessions,
  );
  const assignments = new Map(
    data.equipmentAssignments.map((assignment) => [
      assignment.shotId,
      assignment,
    ]),
  );
  const savedUnknown = savedUnknownIntents(data);
  const equipment = data.equipment.find(({ id }) => id === equipmentId);
  const fullBlocks = blocks.filter(({ intent }) => intent === 'full');
  const confirmedIds = new Set(
    fullBlocks.flatMap(({ shotIds }) => shotIds ?? []),
  );
  const confirmedDates = new Set(
    fullBlocks.flatMap(({ dates }) => dates ?? []),
  );
  const candidates: Candidate[] = [];
  let gatedLabel = 0;
  let suspectedWrong = 0;
  for (const [id, row] of assessments) {
    const { shot } = row;
    const date = dateBySession.get(shot.sessionId);
    if (!date || (from && date < from)) continue;
    const label = effectiveClub(shot);
    if (label !== clubLabel) continue;
    if (isUnknownClub(label) || isConventionalWedge(label)) {
      gatedLabel += 1;
      continue;
    }
    if (row.suspectedWrongClub) {
      suspectedWrong += 1;
      continue;
    }
    const assignment = assignments.get(id);
    if (assignment) assignedEquipmentIds.add(assignment.equipmentId);
    const status = assignmentStatus(shot, assignment);
    let assignmentClass: AssignmentClass;
    if (!assignment) assignmentClass = 'unassigned';
    else if (status === 'needs-review') assignmentClass = 'needs-review';
    else if (equipment && assignment.equipmentId === equipment.id)
      assignmentClass = 'this';
    else assignmentClass = 'other';
    const blocked = confirmedIds.has(id) || confirmedDates.has(date);
    const reviewIntent = shot.review.intent;
    const explicitUnknown = reviewIntent === 'unknown' && savedUnknown.has(id);
    let intent: IntentClass;
    let blockConfirmed = false;
    if (explicitUnknown) intent = 'unknown';
    else if (blocked && reviewIntent === 'unknown') {
      intent = 'confirmed-full';
      blockConfirmed = true;
    } else
      intent =
        row.intent === 'full'
          ? reviewIntent === 'full'
            ? 'confirmed-full'
            : 'assessed-full'
          : row.intent;
    candidates.push({
      date,
      intent,
      blockConfirmed,
      contact: row.contact,
      excluded: shot.review.exclusion.kind === 'excluded',
      assignmentClass,
      blocked,
      endpoint: endpoints.get(id),
    });
  }
  return { candidates, gatedLabel, suspectedWrong, assignedEquipmentIds };
}

/** Tier admission. No contact gate (mishits and uncertain contact stay in
 * and are counted), no equipment blending (rows assigned to another physical
 * equipment, or stale needs-review rows, are never admitted). */
function tierAdmitted(policy: ReadinessPolicy, candidate: Candidate): boolean {
  if (candidate.excluded) return false;
  const physicalOk =
    candidate.assignmentClass === 'this' ||
    candidate.assignmentClass === 'unassigned';
  switch (policy) {
    case 'confirmed-physical':
      return (
        candidate.assignmentClass === 'this' &&
        candidate.intent === 'confirmed-full' &&
        !candidate.blockConfirmed
      );
    case 'confirmed-incl-block-unassigned':
      return physicalOk && candidate.intent === 'confirmed-full';
    case 'assessed-full':
      return (
        physicalOk &&
        (candidate.intent === 'confirmed-full' ||
          candidate.intent === 'assessed-full')
      );
  }
}

function count<T>(items: readonly T[], predicate: (item: T) => boolean) {
  return items.reduce((sum, item) => sum + (predicate(item) ? 1 : 0), 0);
}

function summarizeIntent(population: readonly Candidate[]): IntentEvidence {
  return {
    partial: count(population, (row) => row.intent === 'partial'),
    unknownIntent: count(population, (row) => row.intent === 'unknown'),
    assessedFull: count(population, (row) => row.intent === 'assessed-full'),
    confirmedFull: count(population, (row) => row.intent === 'confirmed-full'),
    blockConfirmed: count(population, (row) => row.blockConfirmed),
  };
}

function hasPair(
  endpoint: ReadinessEndpoint | undefined,
): endpoint is ReadinessEndpoint {
  return (
    !!endpoint &&
    Number.isFinite(endpoint.forwardM) &&
    Number.isFinite(endpoint.rightM)
  );
}

function seriesFor(
  population: readonly Candidate[],
  policy: ReadinessPolicy,
  basis: Basis,
  protocolId: string,
  active = true,
): ReadinessSeries {
  const measured = population.filter((row) => hasPair(row.endpoint));
  const admitted = active
    ? population.filter((row) => tierAdmitted(policy, row))
    : [];
  const visits = new Map<
    string,
    { pairs: number; mishits: number; uncertain: number }
  >();
  let missingPair = 0;
  let incompatibleBasis = 0;
  let paired = 0;
  for (const { date, endpoint, contact } of admitted) {
    if (!hasPair(endpoint)) {
      missingPair += 1;
    } else if (
      endpoint.basis !== basis ||
      endpoint.protocolId !== protocolId ||
      ('tentative' in endpoint && policy === 'confirmed-physical')
    ) {
      incompatibleBasis += 1;
    } else {
      const visit = visits.get(date) ?? { pairs: 0, mishits: 0, uncertain: 0 };
      visit.pairs += 1;
      if (contact === 'mishit') visit.mishits += 1;
      if (contact === 'uncertain') visit.uncertain += 1;
      visits.set(date, visit);
      paired += 1;
    }
  }
  const eligible = [...visits.values()].filter(
    ({ pairs }) => pairs >= LANDING_EVIDENCE_MINIMUM.pairsPerVisit,
  );
  const used = eligible.reduce((n, { pairs }) => n + pairs, 0);
  return {
    admitted: admitted.length,
    intent: summarizeIntent(population),
    recordedPairs: measured.length,
    datesWithPairs: new Set(measured.map(({ date }) => date)).size,
    missingMeasurements: population.length - measured.length,
    blocked: count(admitted, (row) => row.blocked),
    tentativeEndpoints: count(
      admitted,
      ({ endpoint }) => hasPair(endpoint) && 'tentative' in endpoint,
    ),
    verifiedEndpoints: count(
      admitted,
      ({ endpoint }) => hasPair(endpoint) && 'verified' in endpoint,
    ),
    paired,
    missingPair,
    incompatibleBasis,
    pairedVisits: visits.size,
    qualifyingVisits: eligible.length,
    used,
    usedMishits: eligible.reduce((n, { mishits }) => n + mishits, 0),
    usedUncertainContact: eligible.reduce(
      (n, { uncertain }) => n + uncertain,
      0,
    ),
    ready:
      eligible.length >= LANDING_EVIDENCE_MINIMUM.visits &&
      used >= LANDING_EVIDENCE_MINIMUM.pairs,
  };
}

export function assessReadiness({
  data,
  clubLabel,
  equipmentId = null,
  endpoints,
  basis,
  protocolId,
  from,
  through,
  blocks = [],
}: {
  data: Dataset;
  clubLabel: string;
  equipmentId?: string | null;
  endpoints: ReadonlyMap<string, ReadinessEndpoint>;
  basis: Basis;
  protocolId: string;
  from?: string;
  through: string;
  blocks?: readonly ReadinessBlock[];
}): ReadinessReport {
  const { candidates, gatedLabel, suspectedWrong, assignedEquipmentIds } =
    scanCandidates({
      data,
      clubLabel,
      equipmentId,
      endpoints,
      from,
      through,
      blocks,
    });
  const assigned = candidates.filter((row) => row.assignmentClass === 'this');
  const currentEquipment = data.equipment.some(
    ({ id, status }) => id === equipmentId && status === 'in-bag',
  );
  const unassigned = candidates.filter(
    (row) => row.assignmentClass === 'unassigned',
  );
  const baseEvidence = {
    candidates: candidates.length,
    excluded: count(candidates, (row) => row.excluded),
    ...summarizeIntent(candidates),
    unassigned: unassigned.length,
    needsReview: count(
      candidates,
      (row) => row.assignmentClass === 'needs-review',
    ),
    otherEquipment: count(candidates, (row) => row.assignmentClass === 'other'),
    gatedLabel,
    suspectedWrong,
  };
  const unassignedContinuityUncertain =
    assignedEquipmentIds.size > 1 ||
    baseEvidence.needsReview > 0 ||
    data.equipment.filter(({ inrangeLabel }) => inrangeLabel === clubLabel)
      .length > 1;
  function evaluate(policy: ReadinessPolicy): ReadinessTier {
    const unassignedEvidence = seriesFor(unassigned, policy, basis, protocolId);
    const series = {
      assigned: seriesFor(
        assigned,
        policy,
        basis,
        protocolId,
        currentEquipment,
      ),
      unassigned: {
        ...unassignedEvidence,
        ready: unassignedEvidence.ready && !unassignedContinuityUncertain,
      },
    };
    return {
      policy,
      series,
      evidence: {
        ...baseEvidence,
        admitted: series.assigned.admitted + series.unassigned.admitted,
      },
    };
  }
  const tiers = {
    'confirmed-physical': evaluate('confirmed-physical'),
    'confirmed-incl-block-unassigned': evaluate(
      'confirmed-incl-block-unassigned',
    ),
    'assessed-full': evaluate('assessed-full'),
  };

  return {
    clubLabel,
    equipmentId,
    unassignedContinuityUncertain,
    basis,
    protocolId,
    from: from ?? null,
    through,
    blocks,
    tiers,
  };
}

export type DatasetClubReadiness = {
  club: string;
  unknownClub: boolean;
  wedge: boolean;
  report: ReadinessReport;
};

export type DatasetReadinessReport = {
  basis: Basis;
  protocolId: string;
  from: string | null;
  through: string;
  blocks: readonly ReadinessBlock[];
  clubs: readonly DatasetClubReadiness[];
};

/** Dataset-wide readiness: one report per resolved club label, with no
 * synthetic or registered equipment required. With no `equipmentId`, every
 * assigned row counts as `otherEquipment` and the confirmed-physical tier
 * admits nothing — assigned and unassigned evidence stays in distinct series.
 */
export function assessDatasetReadiness({
  data,
  endpoints,
  basis,
  protocolId,
  from,
  through,
  blocks,
}: {
  data: Dataset;
  endpoints: ReadonlyMap<string, ReadinessEndpoint>;
  basis: Basis;
  protocolId: string;
  from?: string;
  through: string;
  blocks?: readonly ReadinessBlock[];
}): DatasetReadinessReport {
  const labels = [...new Set(data.shots.map(effectiveClub))].sort(
    (a, b) => clubOrder(a) - clubOrder(b) || a.localeCompare(b),
  );
  return {
    basis,
    protocolId,
    from: from ?? null,
    through,
    blocks: blocks ?? [],
    clubs: labels.map((club) => ({
      club,
      unknownClub: isUnknownClub(club),
      wedge: isConventionalWedge(club),
      report: assessReadiness({
        data,
        clubLabel: club,
        endpoints,
        basis,
        protocolId,
        from,
        through,
        blocks,
      }),
    })),
  };
}

/** One user-selected local export file, as bytes (browser File via
 * arrayBuffer(), or a Node read). Read-only: nothing is written back. */
export type LocalExportFile = { name: string; bytes: Uint8Array };

export type CsvExportDataset = {
  data: Dataset;
  parserVersion: string;
  exports: number;
  duplicateExports: number;
  shots: number;
  warnings: number;
  dates: readonly string[];
  /** Aggregate per-date row and convertible-pair counts (no row values). */
  perDate: readonly { date: string; rows: number; tentativePairs: number }[];
  /** Aggregate conversion outcome over all shots (no coordinates). */
  conversion: { pairs: number; rejected: Record<RadialRejection, number> };
};

/**
 * Shared CSV-to-Dataset parsing for the audit script and the browser lab
 * alike: production parser, content-hash dedup, one visit per distinct date
 * (same-day files count once), no synthetic equipment and no writes.
 * Aggregate conversion counts only — raw cells never leave this function.
 */
export async function csvExportsToDataset(
  files: readonly LocalExportFile[],
): Promise<CsvExportDataset> {
  const sessions: Session[] = [];
  const shots: Shot[] = [];
  const seen = new Map<string, string>();
  let duplicateExports = 0;
  let warnings = 0;
  let parserVersion = '';
  for (const file of files) {
    const csv = await parseCsv(file.bytes);
    parserVersion = csv.parserVersion;
    const date = suggestDate(file.name);
    if (!date)
      throw new Error('Each export needs its practice date in the filename.');
    const priorDate = seen.get(csv.contentHash);
    if (priorDate) {
      if (priorDate !== date)
        throw new RangeError(
          'Two copies of the same CSV have conflicting dates.',
        );
      duplicateExports += 1;
      continue;
    }
    seen.set(csv.contentHash, date);
    warnings += csv.warnings.length;
    const session: Session = {
      id: csv.contentHash,
      date,
      time: null,
      venue: '',
      notes: '',
      archived: false,
      filename: file.name,
      revision: 0,
    };
    sessions.push(session);
    for (const parsed of csv.shots) {
      shots.push({
        ...parsed,
        id: `${session.id}:${parsed.rowIndex}`,
        sessionId: session.id,
        review: initialReview,
        revision: 0,
      });
    }
  }

  const conversion = {
    pairs: 0,
    rejected: {
      'missing-radial': 0,
      'missing-lateral': 0,
      'non-finite': 0,
      'lateral-exceeds-radial': 0,
    } satisfies Record<RadialRejection, number>,
  };
  const rowsByDate = new Map<string, number>();
  const pairsByDate = new Map<string, number>();
  const dateBySession = new Map(sessions.map(({ id, date }) => [id, date]));
  for (const shot of shots) {
    const date = dateBySession.get(shot.sessionId) ?? '';
    rowsByDate.set(date, (rowsByDate.get(date) ?? 0) + 1);
    const result = tentativeRadialPair(shot);
    if (result.pair) {
      conversion.pairs += 1;
      pairsByDate.set(date, (pairsByDate.get(date) ?? 0) + 1);
    } else {
      conversion.rejected[result.reason] += 1;
    }
  }

  const dates = [...new Set(sessions.map(({ date }) => date))].sort();
  return {
    data: { ...emptyDataset, sessions, shots },
    parserVersion,
    exports: sessions.length,
    duplicateExports,
    shots: shots.length,
    warnings,
    dates,
    perDate: dates.map((date) => ({
      date,
      rows: rowsByDate.get(date) ?? 0,
      tentativePairs: pairsByDate.get(date) ?? 0,
    })),
    conversion,
  };
}

export type LocalExportsReadiness = Omit<CsvExportDataset, 'data'> & {
  clubs: readonly DatasetClubReadiness[];
};

/**
 * Small API for the parent (Caddie Lab) to consume user-selected local CSV
 * exports: shared parsing (csvExportsToDataset), tentative radial endpoints
 * (range-ball source only), then dataset-wide readiness per club and policy.
 */
export async function readinessFromLocalExports({
  files,
  blocks,
  from,
  through,
}: {
  files: readonly LocalExportFile[];
  blocks?: readonly ReadinessBlock[];
  from?: string;
  through: string;
}): Promise<LocalExportsReadiness> {
  const parsed = await csvExportsToDataset(files);
  const endpoints = tentativeRadialEndpoints(parsed.data.shots);
  const report = assessDatasetReadiness({
    data: parsed.data,
    endpoints,
    basis: RADIAL_BASIS,
    protocolId: RADIAL_PROTOCOL_ID,
    from,
    through,
    blocks,
  });
  const { data: _data, ...summary } = parsed;
  return { ...summary, clubs: report.clubs };
}
