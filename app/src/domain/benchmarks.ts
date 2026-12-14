import { z } from 'zod';
import {
  dateSchema,
  isUnknownClub,
  referenceBasisSchema,
  referenceMetricSchema,
  userReferenceValueSchema,
  type Basis,
  type ReferenceBasis,
  type ReferenceStatistic,
  type ReferenceType,
  type UserReferenceValueRecord,
} from './model';

/**
 * UI labels for the reference concepts (ADR-0005 §4.5). Ratings must show
 * these distinctly — personal goal attainment, observed personal best and
 * historical personal potential attainment are never presented as directly
 * equivalent.
 */
export const REFERENCE_TYPE_LABEL: Record<ReferenceType, string> = {
  goal: 'Personal goal',
  observed: 'Observed personal best',
  'historical-potential': 'Historical personal potential',
};

export const REFERENCE_STATISTIC_LABEL: Record<ReferenceStatistic, string> = {
  median: 'median',
  p80: 'P80',
  mean: 'mean',
  other: 'other',
};

/**
 * Source-aware external benchmark data model (roadmap §7, Phase 5 PR 16;
 * research in docs/external-benchmark-sources.md).
 *
 * Licensing finding: no researched source permits embedding its dataset in
 * the app, so every registry entry is `link-only` — the app links out with
 * full attribution and never stores third-party numbers. An entry may only
 * become `embedded-with-license` with a written license reference in
 * `licenseEvidence`. Comparisons are carry-to-carry and total-to-total only;
 * on-course totals are never overlaid on Inrange range carry (§7.4).
 */
export const BENCHMARK_MODEL_VERSION = 'benchmark-2';

export type BenchmarkLicense = 'link-only' | 'embedded-with-license';
export type BenchmarkMetric = 'carry' | 'total';
export type BenchmarkVenue = 'range' | 'course' | 'mixed';
export type BenchmarkAudience = 'amateur' | 'professional';

export type BenchmarkSource = {
  id: string;
  name: string;
  publisher: string;
  /** Primary URL of the source or its publication. */
  url: string;
  /** ISO publication date of the data, when stated. */
  publicationDate: string | null;
  license: BenchmarkLicense;
  /** Required when license is 'embedded-with-license': the written license reference. */
  licenseEvidence?: string;
  metric: BenchmarkMetric;
  venue: BenchmarkVenue;
  audience: BenchmarkAudience;
  population: string;
  /** Normalized club keys this source covers, e.g. ['driver']. */
  clubs: string[];
  /** Human-readable sample size where published. */
  sampleSize?: string;
  /** ISO date the URL was last verified. */
  retrievedAt: string;
};

/** What the UI links out to for one club. */
export type BenchmarkReference = {
  sourceId: string;
  club: string;
  label: string;
  url: string;
  /** Metric/venue caveat shown with the link, e.g. "on-course total, not range carry". */
  caveat: string;
  audience: BenchmarkAudience;
};

/**
 * A user-entered reference value (e.g. from a fitting session). Always kept
 * separate from imported measurements and labelled as user-entered — never
 * mixed into analytics cohorts. The persisted record adds id and revision.
 */
export type UserReferenceValue = Omit<
  z.input<typeof userReferenceValueSchema>,
  'id' | 'revision' | 'note'
> & {
  note?: string | null;
};

/**
 * Link-only benchmark registry. Entries cite primary URLs; see
 * docs/external-benchmark-sources.md for the full licensing research.
 */
export const BENCHMARK_SOURCES: readonly BenchmarkSource[] = [
  {
    id: 'arccos-ddr-2026',
    name: 'Arccos Annual Driving Distance Report, 2026 edition',
    publisher: 'Arccos Golf',
    url: 'https://www.arccosgolf.com/blogs/community/arccos-golf-releases-largest-ever-annual-driving-distance-report-leveraging-data-from-25-million-rounds-to-deliver-eight-year-trend-analysis-across-age-gender-and-skill-level',
    publicationDate: '2026-05-06',
    license: 'link-only',
    metric: 'total',
    venue: 'course',
    audience: 'amateur',
    population: 'Arccos members (amateur), 160+ countries',
    clubs: ['driver'],
    sampleSize: '~10M driver tee shots across >5M rounds (2025)',
    retrievedAt: '2026-11-25',
  },
  {
    id: 'trackman-tour-averages',
    name: 'TrackMan Tour Averages (PGA TOUR / LPGA)',
    publisher: 'TrackMan',
    url: 'https://www.trackman.com/golf-tour-averages',
    publicationDate: null,
    license: 'link-only',
    metric: 'carry',
    venue: 'mixed',
    audience: 'professional',
    population: 'PGA TOUR and LPGA Tour players',
    clubs: ['driver', '3-wood', '5-wood', 'hybrid', '3i', '4i', '5i', '6i', '7i', '8i', '9i', 'pw'],
    sampleSize: '200+ male and 150+ female Tour players',
    retrievedAt: '2026-11-25',
  },
  {
    id: 'pgatour-stats-driving',
    name: 'PGA TOUR Stats — driving distance (stat 101)',
    publisher: 'PGA TOUR',
    url: 'https://www.pgatour.com/stats/stat.101.html',
    publicationDate: null,
    license: 'link-only',
    metric: 'total',
    venue: 'course',
    audience: 'professional',
    population: 'PGA TOUR players (competition rounds)',
    clubs: ['driver'],
    retrievedAt: '2026-11-25',
  },
  {
    id: 'usga-r22-01-launch-conditions',
    name: 'USGA/R&A research R22-01 — launch conditions by skill level',
    publisher: 'USGA / R&A',
    url: 'https://www.usga.org/equipment-standards/distance-insights.html',
    publicationDate: '2022',
    license: 'link-only',
    metric: 'carry',
    venue: 'range',
    audience: 'amateur',
    population: 'Amateur golfers grouped by skill level (launch-monitor study)',
    clubs: ['driver'],
    sampleSize: 'Small lab sample — see publication',
    retrievedAt: '2026-11-25',
  },
];

/**
 * Normalize a recorded club label to a registry key: 'D'/'DR'/'1w' ->
 * 'driver', '3w' -> '3-wood', '4h'/'hybrid' -> 'hybrid', '7i' -> '7i'.
 */
export function normalizeBenchmarkClub(club: string): string {
  const value = club.trim().toLowerCase();
  if (['d', 'dr', 'driver', '1w'].includes(value)) return 'driver';
  const wood = value.match(/^(\d+)w$/);
  if (wood) return `${wood[1]}-wood`;
  if (/^(hybrid|hy)$/.test(value)) return 'hybrid';
  const hybrid = value.match(/^(\d+)h$/);
  if (hybrid) return 'hybrid';
  const iron = value.match(/^(\d+)i$/);
  if (iron) return `${iron[1]}i`;
  if (value === 'pw') return 'pw';
  return value;
}

const METRIC_LABEL: Record<BenchmarkMetric, string> = {
  carry: 'carry distance',
  total: 'total distance (carry + rollout)',
};
const VENUE_LABEL: Record<BenchmarkVenue, string> = {
  range: 'range',
  course: 'on-course',
  mixed: 'mixed venues',
};

/** Attribution string shown next to any benchmark link. */
export function attributionFor(source: BenchmarkSource): string {
  const date = source.publicationDate ? ` (${source.publicationDate})` : '';
  return `Reference: ${source.name}${date} — ${source.publisher}. ${METRIC_LABEL[source.metric]}, ${VENUE_LABEL[source.venue]}, ${source.population}. Linked source; data not embedded (${source.license === 'link-only' ? 'link-only license' : 'licensed'}).`;
}

/**
 * Range-ball bases measure the limited-flight range ball itself; no external
 * source measures range balls, so range-ball measurements never get a
 * benchmark overlay (docs/external-benchmark-sources.md §7.4).
 */
export function isRangeBallBasis(basis: Basis): boolean {
  return basis === 'range' || basis === 'range-flat';
}

/**
 * Link-out references for a recorded club label. Only link-only sources are
 * returned; professional-audience entries are flagged so the UI can show the
 * "professional reference — not an amateur target" badge. Pass the active
 * measurement basis: range-ball bases return no references at all.
 */
export function benchmarkReferencesForClub(
  club: string,
  basis?: Basis,
): BenchmarkReference[] {
  if (isUnknownClub(club)) return [];
  if (basis && isRangeBallBasis(basis)) return [];
  const key = normalizeBenchmarkClub(club);
  return BENCHMARK_SOURCES.filter(
    (source) => source.license === 'link-only' && source.clubs.includes(key),
  ).map((source) => ({
    sourceId: source.id,
    club: key,
    label: source.name,
    url: source.url,
    caveat: `${METRIC_LABEL[source.metric]}, ${VENUE_LABEL[source.venue]} — not directly comparable to every Inrange basis`,
    audience: source.audience,
  }));
}

/**
 * Basis compatibility for personal-reference comparisons (roadmap §13, C2):
 * a range-ball reference only compares with range-ball measurements and a
 * premium reference only with premium estimates. An 'unknown' basis (legacy
 * rows) is never silently compared — the reference is shown, the comparison
 * is withheld with a reason.
 */
export function referenceBasisCompatible(
  referenceBasis: ReferenceBasis,
  basis: Basis,
): boolean {
  if (referenceBasis === 'unknown') return false;
  // Exact basis match; a family-level reference ('range'/'premium', e.g. from
  // older rows) matches either member of its family, but flat and unadjusted
  // variants are never mixed.
  if (referenceBasis === basis) return true;
  if (referenceBasis === 'range') return isRangeBallBasis(basis);
  if (referenceBasis === 'premium') return !isRangeBallBasis(basis);
  return false;
}

export type ReferenceComparisonRow = {
  value: number | null;
  delta: number | null;
  pct: number | null;
};

export type ReferenceComparison = {
  compatible: boolean;
  /** Why no comparison is shown, when incompatible. */
  reason: string | null;
  typical: ReferenceComparisonRow;
  strong: ReferenceComparisonRow;
};

function comparisonRow(
  referenceM: number,
  measured: number | null,
): ReferenceComparisonRow {
  if (measured === null) return { value: null, delta: null, pct: null };
  return {
    value: measured,
    delta: measured - referenceM,
    pct: referenceM > 0 ? measured / referenceM : null,
  };
}

/**
 * Compare measured typical and strong-strike (P80) values against a personal
 * reference. Only call with matching metric semantics — a 'carry' reference
 * against carry stats; a 'total' reference must never be compared with carry
 * numbers. Incompatible bases yield compatible:false with a reason, never a
 * silent comparison.
 */
export function compareWithReference(
  reference: UserReferenceValueRecord,
  measured: { typical: number | null; strong: number | null },
  basis: Basis,
): ReferenceComparison {
  if (!referenceBasisCompatible(reference.basis, basis))
    return {
      compatible: false,
      reason:
        reference.basis === 'unknown'
          ? 'Reference basis unknown — set it when editing so it can be compared safely'
          : `Reference is ${reference.basis}-ball; current view is ${isRangeBallBasis(basis) ? 'range' : 'premium'}-ball`,
      typical: { value: null, delta: null, pct: null },
      strong: { value: null, delta: null, pct: null },
    };
  return {
    compatible: true,
    reason: null,
    typical: comparisonRow(reference.valueM, measured.typical),
    strong: comparisonRow(reference.valueM, measured.strong),
  };
}

/** Validate a user-entered reference value before storing it. */
export function validateUserReferenceValue(
  value: UserReferenceValue,
): string | null {
  if (isUnknownClub(value.club)) return 'Club label is unknown';
  if (!Number.isFinite(value.valueM) || value.valueM <= 0)
    return 'Reference must be a positive distance in metres';
  if (value.valueM > 500) return 'Reference looks implausible (> 500 m)';
  if (!referenceMetricSchema.options.includes(value.metric))
    return 'Unknown metric';
  return null;
}

/**
 * Hygiene rules enforced by tests: no embedded datasets without a written
 * license reference, every entry carries the §7.2 attribution fields, and
 * URLs are https.
 */
export function benchmarkHygieneProblems(
  sources: readonly BenchmarkSource[] = BENCHMARK_SOURCES,
  records: readonly BenchmarkReferenceRecord[] = BENCHMARK_REFERENCE_RECORDS,
): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const source of sources) {
    if (ids.has(source.id)) problems.push(`duplicate id ${source.id}`);
    ids.add(source.id);
    if (source.license === 'embedded-with-license' && !source.licenseEvidence)
      problems.push(`${source.id}: embedded-with-license requires licenseEvidence`);
    if (!/^https:\/\//.test(source.url))
      problems.push(`${source.id}: url must be https`);
    for (const field of ['name', 'publisher', 'population', 'retrievedAt'] as const) {
      if (!source[field]) problems.push(`${source.id}: missing ${field}`);
    }
    if (!source.metric || !source.venue || !source.audience)
      problems.push(`${source.id}: missing metric/venue/audience`);
    if (!source.clubs.length) problems.push(`${source.id}: no clubs`);
  }
  const sourceIds = new Set(sources.map((s) => s.id));
  const recordIds = new Set<string>();
  for (const record of records) {
    if (recordIds.has(`${record.sourceId}:${record.club ?? ''}:${record.metric}`))
      problems.push(`duplicate record ${record.sourceId}/${record.club ?? '*'}/${record.metric}`);
    recordIds.add(`${record.sourceId}:${record.club ?? ''}:${record.metric}`);
    if (!sourceIds.has(record.sourceId))
      problems.push(`record references unknown source ${record.sourceId}`);
    if (record.source === 'embedded-licensed' && !record.licenseEvidence)
      problems.push(`record ${record.sourceId}/${record.metric}: embedded-licensed requires licenseEvidence`);
    if (record.source === 'link-only')
      problems.push(`record ${record.sourceId}/${record.metric}: link-only sources carry no numerical records`);
    if (!Number.isFinite(record.value) || record.value <= 0)
      problems.push(`record ${record.sourceId}/${record.metric}: non-positive value`);
  }
  return problems;
}

// ---------------------------------------------------------------------
// benchmark-2: versioned numerical reference records + compatibility (B1)
// ---------------------------------------------------------------------

/**
 * Metrics a versioned external reference record can describe. Distance
 * metrics are metres, speed m/s, angles degrees, frequencies ratios.
 */
export const benchmarkMetricKindSchema = z.enum([
  'carry',
  'total',
  'ball-speed',
  'launch-angle',
  'carry-dispersion',
  'lateral-dispersion',
  'contact-frequency',
  'expected-strokes',
]);
export type BenchmarkMetricKind = z.infer<typeof benchmarkMetricKindSchema>;

/** Exact statistical definition of a reference number. */
export const benchmarkStatisticSchema = z.enum(['mean', 'median', 'p80', 'iqr', 'other']);
export type BenchmarkStatistic = z.infer<typeof benchmarkStatisticSchema>;

/** The three clearly distinguished reference source paths (B1):
 *  - 'link-only'         — the app links out; NO numerical records exist for it;
 *  - 'embedded-licensed'  — lawfully embeddable numbers, only with written
 *                          license evidence (none currently);
 *  - 'private-user'      — user-entered or locally imported personal reference
 *                          records the owner is permitted to use; never bundled
 *                          into the public app and never mixed into analytics
 *                          cohorts. */
export type ReferenceRecordSource =
  | 'link-only'
  | 'embedded-licensed'
  | 'private-user';

/**
 * A versioned numerical reference record. Only records whose source is
 * 'embedded-licensed' (with licenseEvidence) or 'private-user' may exist —
 * link-only sources are structurally prevented from carrying numbers (see
 * benchmarkHygieneProblems). External records are DESCRIPTIVE population
 * references: they never become the denominator of the adaptive personal
 * distance goal (that uses personal reference values only) and never enter
 * ratings, classifiers or analytics cohorts.
 */
export type BenchmarkReferenceRecord = {
  recordVersion: 1;
  sourceId: string;
  /** 'link-only' is a type-level mistake caught by hygiene tests, not a valid value. */
  source: ReferenceRecordSource;
  licenseEvidence?: string;
  club?: string; // normalized club key (normalizeBenchmarkClub)
  /** Loft in degrees, when published — keeps loft differences visible. */
  loftDeg?: number;
  metric: BenchmarkMetricKind;
  statistic: BenchmarkStatistic;
  value: number;
  unit: 'm' | 'ms' | 'deg' | 'ratio';
  /**
   * The exact measurement basis the reference was recorded on (range /
   * range-flat / premium / premium-flat / unknown). The flat vs unadjusted
   * distinction is preserved end-to-end and enforced in compatibility checks.
   */
  basis: ReferenceBasis;
  /** Handicap/skill population label, e.g. "male 10–14.9 handicap". */
  population: string;
  venue: BenchmarkVenue | 'unknown';
  ballBasis: 'range-ball' | 'premium-ball' | 'unknown';
  /** 'actual' or 'normalized:<convention>'; normalized records never compare
   *  with actual-condition measurements. */
  normalization: 'actual' | 'inrange-export' | `normalized:${string}` | 'unknown';
  sampleSize?: string;
  retrievedAt: string;
};

/**
 * Numerical reference records bundled with the client. EMPTY by default:
 * every researched source is link-only today (docs/external-benchmark-sources.md),
 * so no third-party numbers are bundled. Records may only be added with
 * licenseEvidence (embedded-licensed) or as private-user fixtures in tests.
 */
export const BENCHMARK_REFERENCE_RECORDS: readonly BenchmarkReferenceRecord[] = [];

/** Canonical unit of each metric kind — records in any other unit are rejected. */
export function canonicalUnitForMetric(
  metric: BenchmarkMetricKind,
): BenchmarkReferenceRecord['unit'] {
  switch (metric) {
    case 'carry':
    case 'total':
    case 'carry-dispersion':
    case 'lateral-dispersion':
      return 'm';
    case 'ball-speed':
      return 'ms';
    case 'launch-angle':
      return 'deg';
    case 'contact-frequency':
    case 'expected-strokes':
      return 'ratio';
  }
}

/** What a measured summary looks like, for compatibility checks. */
// Numerical comparisons preserve numbered hybrids. Link directories may group them.
export function numericClubKey(club:string){
  const key=club.trim().toLowerCase()
  return /^\d+h$/.test(key) ? key : normalizeBenchmarkClub(key)
}

export type MeasurementSummary = {
  metric: BenchmarkMetricKind;
  statistic: BenchmarkStatistic;
  basis: Basis;
  venue: 'range' | 'course';
  normalization?: 'actual'|'inrange-export';
  equipment?: string;
  club?: string;
  loftDeg?: number;
};

export type CompatibilityVerdict = {
  compatible: boolean;
  reasons: string[];
};

/**
 * Explicit compatibility check between an external reference record and a
 * measured summary (B1). Rules:
 *  - metric must match exactly (carry↔carry, total↔total, ball-speed↔ball-speed, …);
 *    a carry reference never compares with total, a lateral-dispersion
 *    reference never compares with signed lateral error, etc.
 *  - statistic must match exactly — an external MEAN never compares with a
 *    personal P80; 'other' (undefined statistic) never matches anything;
 *  - ball basis must match (range-ball reference ↔ range-ball basis only);
 *    'unknown' ball basis is never silently compared;
 *  - venue must match — an on-course record never compares with range
 *    measurements;
 *  - normalization: a normalized record never compares with actual-condition
 *    measurements (no normalized production values exist);
 *  - club must match, and when both carry loft, lofts must agree (±0.5°).
 */
export function referenceRecordCompatibility(
  record: BenchmarkReferenceRecord,
  measurement: MeasurementSummary,
): CompatibilityVerdict {
  const reasons: string[] = [];
  if(!record.licenseEvidence?.trim() || record.source==='link-only') reasons.push('missing numerical use permission')
  if(!record.population.trim() || /^(unknown|unspecified|n\/a)$/i.test(record.population.trim())) reasons.push('unknown population')
  if(!Number.isFinite(record.value))reasons.push('non-finite reference')
  if(!record.club || !measurement.club || isUnknownClub(record.club.trim()) || isUnknownClub(measurement.club.trim())) reasons.push('missing club identity')
  if(record.loftDeg!==undefined && (!Number.isFinite(record.loftDeg)|| !Number.isFinite(measurement.loftDeg)))reasons.push('loft mismatch: verified equipment loft required')
  if (record.metric !== measurement.metric)
    reasons.push(
      `metric mismatch: reference is ${record.metric}, measurement is ${measurement.metric}`,
    );
  if (record.statistic !== measurement.statistic)
    reasons.push(
      `statistic mismatch: reference is ${record.statistic}, measurement is ${measurement.statistic} — a mean never compares with a P80`,
    );
  if (record.statistic === 'other')
    reasons.push('reference statistic is undefined ("other") — never compared');
  // The measurement basis must be compatible — flat and unadjusted variants
  // are never mixed (same contract as personal references, referenceBasisCompatible).
  if (record.basis !== measurement.basis)
    reasons.push(
      `measurement-basis mismatch: reference is ${record.basis}, measurement is ${measurement.basis} — flat/unadjusted and ball families are never mixed`,
    );
  // The unit must be the canonical unit of the metric.
  if (record.unit !== canonicalUnitForMetric(record.metric))
    reasons.push(
      `unit mismatch: ${record.metric} must be in ${canonicalUnitForMetric(record.metric)}, record says ${record.unit}`,
    );
  if (record.ballBasis === 'unknown') {
    reasons.push('ball-basis unknown — never silently compared');
  } else if (record.ballBasis === 'range-ball' && !isRangeBallBasis(measurement.basis)) {
    reasons.push(
      `ball-basis mismatch: reference is range-ball, measurement basis is ${measurement.basis}`,
    );
  } else if (record.ballBasis === 'premium-ball' && isRangeBallBasis(measurement.basis)) {
    reasons.push(
      `ball-basis mismatch: reference is premium-ball, measurement basis is ${measurement.basis}`,
    );
  }
  if (record.venue !== measurement.venue)
    reasons.push(
      `venue mismatch: reference is ${record.venue}, measurement is ${measurement.venue} — an on-course total never compares with range carry`,
    );
  if (record.normalization !== (measurement.normalization ?? 'actual'))
    reasons.push(
      `normalization mismatch: reference is ${record.normalization}, measurement is ${measurement.normalization ?? "actual"}`,
    );
  if (record.club !== undefined && measurement.club !== undefined) {
    if (numericClubKey(record.club) !== numericClubKey(measurement.club))
      reasons.push(`club mismatch: reference ${record.club}, measurement ${measurement.club}`);
    if (
      record.loftDeg !== undefined &&
      measurement.loftDeg !== undefined &&
      Math.abs(record.loftDeg - measurement.loftDeg) > 0.5
    )
      reasons.push(
        `loft mismatch: reference ${record.loftDeg}°, measurement ${measurement.loftDeg}° — loft differences stay visible`,
      );
  }
  return { compatible: reasons.length === 0, reasons };
}

/** Compare a measured value against an external record; incompatible → no delta. */
export function compareWithExternalRecord(
  record: BenchmarkReferenceRecord,
  measured: number | null,
  measurement: MeasurementSummary,
): { compatible: boolean; reasons: string[]; delta: number | null; pct: number | null } {
  const verdict = referenceRecordCompatibility(record, measurement);
  if (!verdict.compatible || measured === null || !Number.isFinite(measured))
    return { ...verdict, delta: null, pct: null };
  return {
    ...verdict,
    delta: measured - record.value,
    pct: record.value > 0 ? measured / record.value : null,
  };
}

/** Benchmark coverage for a club: which metric kinds have numerical records.
 *  Missing categories stay unavailable — never fabricated. */
export function benchmarkCoverageForClub(
  club: string,
  records: readonly BenchmarkReferenceRecord[] = BENCHMARK_REFERENCE_RECORDS,
): BenchmarkMetricKind[] {
  if (isUnknownClub(club)) return [];
  const key = numericClubKey(club);
  const kinds = new Set<BenchmarkMetricKind>();
  for (const record of records)
    if (record.club && numericClubKey(record.club) === key) kinds.add(record.metric);
  return [...kinds].sort();
}

/** Numerical records usable for a club (descriptive comparison layer only). */
export function benchmarkRecordsForClub(
  club: string,
  records: readonly BenchmarkReferenceRecord[] = BENCHMARK_REFERENCE_RECORDS,
): BenchmarkReferenceRecord[] {
  if (isUnknownClub(club)) return [];
  const key = numericClubKey(club);
  return records.filter(
    (r) => r.club && numericClubKey(r.club) === key && r.source !== 'link-only',
  );
}

// ---------------------------------------------------------------------
// Private local reference-file format (B1) — NOT production persistence.
// ---------------------------------------------------------------------

/**
 * Local reference-file format for private user-entered / locally imported
 * reference values (B1). This file is a private, local artifact: it is never
 * committed to the repository, never bundled into the public app, and never
 * merged into production persistence or analytics cohorts. It exists so the
 * owner can keep permitted reference numbers (e.g. from a fitting session or
 * a source they are allowed to use) in one place and load them into the
 * comparison UI on demand.
 */
const LOCAL_METRIC_UNIT: Record<string, 'm' | 'ms' | 'deg'> = {
  carry: 'm',
  total: 'm',
  'ball-speed': 'ms',
  'launch-angle': 'deg',
};

export const localReferenceRecordSchema = z
  .object({
    club: z.string().min(1).max(30),
    metric: z.enum(['carry', 'total', 'ball-speed', 'launch-angle']),
    statistic: benchmarkStatisticSchema,
    value: z.number().positive().max(500),
    unit: z.enum(['m', 'ms', 'deg']),
    basis: referenceBasisSchema,
    venue: z.enum(['range', 'course', 'mixed','unknown']).default('unknown'),
    source: z.enum(['user-entered', 'local-import']),
    sourceNote: z.string().max(300).optional(),
    recordedAt: dateSchema,
  })
  .refine((r) => r.unit === LOCAL_METRIC_UNIT[r.metric], {
    message: 'unit must match the metric (carry/total → m, ball-speed → ms, launch-angle → deg)',
    path: ['unit'],
  });
export type LocalReferenceRecord = z.infer<typeof localReferenceRecordSchema>;

export const localReferenceFileSchema = z.object({
  formatVersion: z.literal(1),
  kind: z.literal('shotwise-private-references'),
  note: z.string().max(500).optional(),
  records: z.array(localReferenceRecordSchema).max(500),
});
export type LocalReferenceFile = z.infer<typeof localReferenceFileSchema>;

/** Parse a private local reference file; returns problems instead of throwing. */
export function parseLocalReferenceFile(json: unknown): {
  ok: boolean;
  file?: LocalReferenceFile;
  problems: string[];
} {
  const parsed = localReferenceFileSchema.safeParse(json);
  if (parsed.success) return { ok: true, file: parsed.data, problems: [] };
  return {
    ok: false,
    problems: parsed.error.issues.map(
      (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
    ),
  };
}

/** Convert a private local record into a display-only external-style record.
 *  The result is labelled private-user and never enters goal denominators. */
export function localRecordAsReference(
  record: LocalReferenceRecord,
  sourceId = 'private-local-file',
): BenchmarkReferenceRecord {
  const metricMap: Record<string, BenchmarkMetricKind> = {
    carry: 'carry',
    total: 'total',
    'ball-speed': 'ball-speed',
    'launch-angle': 'launch-angle',
  };
  const unitMap: Record<string, BenchmarkReferenceRecord['unit']> = {
    m: 'm',
    ms: 'ms',
    deg: 'deg',
  };
  return {
    recordVersion: 1,
    sourceId,
    source: 'private-user',
    licenseEvidence: undefined,
    club: numericClubKey(record.club),
    metric: metricMap[record.metric] ?? record.metric,
    statistic: record.statistic,
    value: record.value,
    unit: unitMap[record.unit] ?? 'm',
    // The exact basis (incl. flat vs unadjusted) is preserved, not collapsed.
    basis: record.basis,
    population: 'unknown',
    venue: record.venue,
    ballBasis:
      record.basis === 'range' || record.basis === 'range-flat'
        ? 'range-ball'
        : record.basis === 'premium' || record.basis === 'premium-flat'
          ? 'premium-ball'
          : 'unknown',
    normalization: 'unknown',
    retrievedAt: record.recordedAt,
  };
}
