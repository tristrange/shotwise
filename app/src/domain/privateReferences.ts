import { z } from 'zod';
import {
  localReferenceFileSchema,
  benchmarkMetricKindSchema,
  benchmarkStatisticSchema,
  canonicalUnitForMetric,
  numericClubKey,
  referenceRecordCompatibility,
  type BenchmarkMetricKind,
  type BenchmarkReferenceRecord,
  type CompatibilityVerdict,
  type MeasurementSummary,
} from './benchmarks';
import { dateSchema, referenceBasisSchema, type ReferenceBasis } from './model';

/**
 * Private benchmark profiles (roadmap §16, track B2) — extended local
 * reference-file format, `formatVersion: 2` of the B1
 * `shotwise-private-references` kind (B1's v1 stays readable through
 * `parseLocalReferenceFile` in benchmarks.ts, with missing metadata left unknown).
 *
 * B2 rules (docs/benchmark-private.md):
 *  - The file must carry an EXPLICIT provenance permission; without an
 *    affirmative permission the whole file is rejected.
 *  - Every metadata field is explicit. Anything not known must be stated as
 *    `null` / `'unknown'` — guessed metadata is a parse error, not a default
 *    (v1's `venue` default of 'range' and hardcoded `normalization: 'actual'`
 *    are exactly the guesses v2 eliminates).
 *  - Canonical and original units are both carried; the conversion between
 *    them is COMPUTED and must agree with the stated canonical value.
 *  - Comparisons stay strict (B1 `referenceRecordCompatibility`): metric,
 *    statistic, ball basis incl. flat/unadjusted, venue, normalization and
 *    club/loft must all match. Population/skill is a labelled lens the user
 *    selects, never a compatibility pass.
 *  - The file is a private, local artifact: never committed,
 *    never bundled, never persisted to production storage, never mixed into
 *    analytics cohorts, never a goal denominator, and comparing against a
 *    population never infers a handicap.
 */

export const PRIVATE_REFERENCE_FORMAT_VERSION = 2;
export const PRIVATE_REFERENCE_FILE_KIND =
  localReferenceFileSchema.shape.kind.value;

/** Maximum accepted file size — compact by design; bigger files are rejected. */
export const PRIVATE_REFERENCE_FILE_MAX_BYTES = 512 * 1024;

// ---------------------------------------------------------------------
// Units: canonical + original, with computed conversion
// ---------------------------------------------------------------------

/** Units a metric may be published in (original) besides its canonical unit. */
export const convertibleUnitsForMetric = (
  metric: BenchmarkMetricKind,
): readonly string[] => {
  switch (canonicalUnitForMetric(metric)) {
    case 'm':
      return ['m', 'yd'];
    case 'ms':
      return ['ms', 'mph'];
    case 'deg':
      return ['deg'];
    case 'ratio':
      return ['ratio'];
  }
};

/**
 * Convert a value to the canonical unit of the metric. Returns null when the
 * unit is not convertible for the metric — never a guessed conversion.
 * 1 yd = 0.9144 m and 1 mph = 0.44704 m/s are exact definitions.
 */
export function convertToCanonical(
  value: number,
  unit: string,
  metric: BenchmarkMetricKind,
): number | null {
  const canonical = canonicalUnitForMetric(metric);
  if (unit === canonical) return value;
  if (canonical === 'm' && unit === 'yd') return value * 0.9144;
  if (canonical === 'ms' && unit === 'mph') return value * 0.44704;
  return null;
}

// ---------------------------------------------------------------------
// Format v2 schemas
// ---------------------------------------------------------------------

/**
 * Explicit provenance permission, required at file level. Only affirmative
 * statuses are accepted; "I saw it on a website" is not one of them.
 *  - 'owner-personal-use'   — the owner's own personal, non-commercial use of
 *                             numbers they are entitled to see;
 *  - 'written-permission'   — a written license/permission reference exists;
 *  - 'own-measurement'      — the numbers are the owner's own measurements
 *                             (e.g. a fitting session).
 */
export const provenancePermissionSchema = z.object({
  status: z.enum([
    'owner-personal-use',
    'written-permission',
    'own-measurement',
  ]),
  /** Human-readable evidence, e.g. the license reference or "my fitting session 2026-11". */
  evidence: z.string().trim().min(1).max(300),
  /** Optional https URL of the written permission / license. */
  url: z
    .string()
    .trim()
    .url()
    .regex(/^https:\/\/.+/, 'permission url must be https')
    .max(500)
    .optional(),
});
export type ProvenancePermission = z.infer<typeof provenancePermissionSchema>;

/** Publisher identity with explicit URL dates. `publicationDate: null` means
 *  "the source does not state one" — stated, not guessed. */
export const publisherSchema = z.object({
  name: z.string().trim().min(1).max(200),
  url: z
    .string()
    .trim()
    .url()
    .regex(/^https:\/\/.+/, 'publisher url must be https')
    .max(500),
  publicationDate: dateSchema.nullable(),
  /** ISO date the publisher URL was (last) checked. */
  accessedOn: dateSchema,
});
export type Publisher = z.infer<typeof publisherSchema>;

/** Population and skill the reference describes. `label` is required;
 *  `skill` is optional but when present explicit — the UI renders
 *  "skill not stated" rather than inventing one. */
export const populationSchema = z.object({
  label: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine((x) => !/^(unknown|unspecified|n\/a)$/i.test(x)),
  skill: z.string().trim().min(1).max(120).optional(),
  note: z.string().trim().max(200).optional(),
});
export type Population = z.infer<typeof populationSchema>;

/** Uncertainty attached to the reference value (same unit as the metric).
 *  A width kind requires a value; 'unknown' carries a note instead. */
export const uncertaintySchema = z
  .object({
    kind: z.enum(['sd', 'sem', 'iqr', 'ci95', 'range', 'unknown']),
    value: z.number().positive().max(500).optional(),
    note: z.string().trim().max(200).optional(),
  })
  .refine((u) => u.kind === 'unknown' || u.value !== undefined, {
    message: 'uncertainty value is required unless kind is "unknown"',
    path: ['value'],
  });
export type Uncertainty = z.infer<typeof uncertaintySchema>;

/** 'actual' | 'unknown' | 'normalized:<convention>' — same contract as B1. */
export const normalizationSchema = z.union([
  z.literal('actual'),
  z.literal('inrange-export'),
  z.literal('unknown'),
  z.templateLiteral([z.literal('normalized:'), z.string().min(1)]),
]);

const unitSchema = z.enum(['m', 'ms', 'deg', 'ratio']);
const originalUnitSchema = z.enum(['m', 'yd', 'ms', 'mph', 'deg', 'ratio']);

const selectionSchema = z
  .object({
    cohort: z.enum(['benchmark', 'reviewed', 'broader', 'strong-strike-1']),
    intent: z.enum(['all', 'full', 'partial', 'unknown']),
    contact: z.enum(['all', 'typical', 'strong']),
    hideLikelyMishits: z.boolean(),
  })
  .strict();
type ProfileMeasurement = MeasurementSummary & {
  selection: z.infer<typeof selectionSchema>;
};

export const privateReferenceRecordSchema = z
  .object({
    club: z.string().trim().min(1).max(30),
    /** Loft of the club/equipment the reference was measured with, in degrees. */
    loftDeg: z.number().min(0).max(90).optional(),
    /** Equipment label (e.g. shaft/head) when the reference is equipment-specific. */
    equipment: z.string().trim().min(1).max(120).optional(),
    metric: benchmarkMetricKindSchema,
    /** Exact statistic the number represents — required, never defaulted. */
    statistic: benchmarkStatisticSchema,
    /** Reference value in the CANONICAL unit of the metric. */
    value: z.number().positive().max(500),
    unit: unitSchema,
    /** The value exactly as published, in its original unit. The conversion to
     *  `value` is computed and must agree (within 0.5 %) — disagreements are
     *  rejected so no unit is ever guessed. */
    original: z
      .object({
        value: z.number().positive().max(100000),
        unit: originalUnitSchema,
      })
      .optional(),
    uncertainty: uncertaintySchema.optional(),
    /** Exact measurement basis incl. flat vs unadjusted ('unknown' is allowed
     *  but then never compared). */
    basis: referenceBasisSchema,
    /** Venue — required in v2; v1 silently defaulted to 'range'. */
    venue: z.enum(['range', 'course', 'mixed']),
    normalization: normalizationSchema,
    population: populationSchema,
    /** How the reference was produced (method) — required, never guessed. */
    selection: selectionSchema.optional(),
    methodology: z.string().trim().min(1).max(500),
    /** Human-readable sample description — required. */
    sampleSize: z.string().trim().min(1).max(200),
    sampleN: z.number().int().positive().max(1e12).optional(),
    publisher: publisherSchema,
    source: z.enum(['user-entered', 'local-import']),
    sourceNote: z.string().trim().max(300).optional(),
    recordedAt: dateSchema,
  })
  .refine((r) => r.unit === canonicalUnitForMetric(r.metric), {
    message: 'unit must be the canonical unit of the metric',
    path: ['unit'],
  })
  .refine(
    (r) => {
      if (!r.original) return true;
      if (!convertibleUnitsForMetric(r.metric).includes(r.original.unit))
        return false;
      const converted = convertToCanonical(
        r.original.value,
        r.original.unit,
        r.metric,
      );
      if (converted === null) return false;
      return Math.abs(converted - r.value) <= Math.max(0.005 * r.value, 1e-9);
    },
    {
      message:
        'original value/unit must convert to the stated canonical value (conversion is computed, never guessed)',
      path: ['original'],
    },
  );

export type PrivateReferenceRecordInput = z.infer<
  typeof privateReferenceRecordSchema
>;

/** A parsed record with its normalized club key attached. */
export type PrivateReferenceRecord = PrivateReferenceRecordInput & {
  clubKey: string;
};

export const privateReferenceFileSchema = localReferenceFileSchema.extend({
  formatVersion: z.literal(PRIVATE_REFERENCE_FORMAT_VERSION),
  kind: z.literal(PRIVATE_REFERENCE_FILE_KIND),
  note: z.string().trim().max(500).optional(),
  /** Explicit provenance permission — without it the file is rejected. */
  permission: provenancePermissionSchema,
  records: z
    .array(privateReferenceRecordSchema)
    .min(1)
    .max(500)
    .refine(
      (rows) =>
        new Set(
          rows.map((r) =>
            JSON.stringify({ ...r, club: numericClubKey(r.club) }),
          ),
        ).size === rows.length,
      'Duplicate reference',
    ),
});

export type PrivateReferenceFile = Omit<
  z.infer<typeof privateReferenceFileSchema>,
  'records'
> & {
  records: PrivateReferenceRecord[];
};

export type ParsePrivateReferenceFileResult = {
  ok: boolean;
  file?: PrivateReferenceFile;
  problems: string[];
};

/** Parse a private reference file (format v2); returns problems, never throws. */
export function parsePrivateReferenceFile(
  json: unknown,
): ParsePrivateReferenceFileResult {
  const parsed = privateReferenceFileSchema.safeParse(json);
  if (!parsed.success)
    return {
      ok: false,
      problems: parsed.error.issues.map(
        (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
      ),
    };
  return {
    ok: true,
    file: {
      ...parsed.data,
      records: parsed.data.records.map((r) => ({
        ...r,
        clubKey: numericClubKey(r.club),
      })),
    },
    problems: [],
  };
}

/** Parse file text (JSON) with a size cap; returns problems, never throws. */
export function parsePrivateReferenceFileText(
  text: string,
): ParsePrivateReferenceFileResult {
  if (
    new TextEncoder().encode(text).byteLength > PRIVATE_REFERENCE_FILE_MAX_BYTES
  )
    return {
      ok: false,
      problems: [
        `file too large (limit ${PRIVATE_REFERENCE_FILE_MAX_BYTES} bytes) — private reference files are meant to be compact`,
      ],
    };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return {
      ok: false,
      problems: [
        `not valid JSON: ${e instanceof Error ? e.message : String(e)}`,
      ],
    };
  }
  return parsePrivateReferenceFile(json);
}

// ---------------------------------------------------------------------
// Conversion + lookup helpers
// ---------------------------------------------------------------------

/** Ball basis implied by an exact reference basis (flat variants included). */
export function ballBasisForBasis(
  basis: ReferenceBasis,
): 'range-ball' | 'premium-ball' | 'unknown' {
  if (basis === 'range' || basis === 'range-flat') return 'range-ball';
  if (basis === 'premium' || basis === 'premium-flat') return 'premium-ball';
  return 'unknown';
}

/** One-line population label: label plus skill when stated. */
export function populationLabel(p: Population): string {
  return p.skill ? `${p.label} — ${p.skill}` : p.label;
}

/** Stable key for grouping/selecting populations. */
export function populationKey(p: Population): string {
  return JSON.stringify([p.label, p.skill ?? null, p.note ?? null]);
}

/**
 * Convert a private record into a B1 benchmark-2 record so the strict B1
 * compatibility rules apply unchanged. Display-only: labelled private-user,
 * never a goal denominator, never in analytics cohorts.
 */
export function privateRecordToBenchmarkRecord(
  record: PrivateReferenceRecord,
  permission: ProvenancePermission,
): BenchmarkReferenceRecord {
  return {
    recordVersion: 1,
    sourceId: 'private-local-file',
    source: 'private-user',
    licenseEvidence: `Private local file, in-memory only — permission ${permission.status}: ${permission.evidence}`,
    club: record.clubKey,
    loftDeg: record.loftDeg,
    metric: record.metric,
    statistic: record.statistic,
    value: record.value,
    unit: record.unit,
    basis: record.basis,
    population: populationLabel(record.population),
    venue: record.venue,
    ballBasis: ballBasisForBasis(record.basis),
    normalization: record.normalization,
    sampleSize: record.sampleN
      ? `${record.sampleSize} (n = ${record.sampleN})`
      : record.sampleSize,
    retrievedAt: record.publisher.accessedOn,
  };
}

/** Records whose normalized club matches the given club label. */
export function privateRecordsForClub(
  file: PrivateReferenceFile,
  club: string,
): PrivateReferenceRecord[] {
  const key = numericClubKey(club);
  return file.records.filter((r) => r.clubKey === key);
}

export type PrivateCompatibility = {
  record: PrivateReferenceRecord;
  benchmarkRecord: BenchmarkReferenceRecord;
  verdict: CompatibilityVerdict;
};

/**
 * Strict compatibility of every club record against a measurement summary.
 * The measurement statistic is taken per record (like-for-like only), so a
 * mean reference is checked against a mean measurement, a P80 reference
 * against a P80 measurement, etc. Returns compatible and incompatible
 * (with reasons) groups — incompatible records are never silently compared.
 */
export function privateCompatibilityForClub(
  file: PrivateReferenceFile,
  club: string,
  summary:
    | ProfileMeasurement
    | ((statistic: PrivateReferenceRecord['statistic']) => ProfileMeasurement),
): {
  compatible: PrivateCompatibility[];
  incompatible: PrivateCompatibility[];
} {
  const compatible: PrivateCompatibility[] = [];
  const incompatible: PrivateCompatibility[] = [];
  for (const record of privateRecordsForClub(file, club)) {
    const benchmarkRecord = privateRecordToBenchmarkRecord(
      record,
      file.permission,
    );
    const measurement =
      typeof summary === 'function' ? summary(record.statistic) : summary;
    const verdict = referenceRecordCompatibility(benchmarkRecord, measurement);
    const selection = record.selection;
    if (
      !selection ||
      Object.entries(selection).some(
        ([key, value]) =>
          measurement.selection[key as keyof typeof selection] !== value,
      )
    ) {
      verdict.compatible = false;
      verdict.reasons.push('selection mismatch or undocumented cohort');
    }
    if (record.equipment && record.equipment !== measurement.equipment) {
      verdict.compatible = false;
      verdict.reasons.push('equipment mismatch or unknown equipment');
    }
    (verdict.compatible ? compatible : incompatible).push({
      record,
      benchmarkRecord,
      verdict,
    });
  }
  return { compatible, incompatible };
}

/** Distinct populations among records, as select options (stable order). */
export function populationOptions(
  records: readonly PrivateReferenceRecord[],
): { value: string; label: string }[] {
  const seen = new Map<string, string>();
  for (const r of records) {
    const key = populationKey(r.population);
    if (!seen.has(key)) seen.set(key, populationLabel(r.population));
  }
  return [...seen.entries()].map(([value, label]) => ({ value, label }));
}

/** Records of one selected population. */
export function recordsForPopulation(
  records: readonly PrivateReferenceRecord[],
  key: string,
): PrivateReferenceRecord[] {
  return records.filter((r) => populationKey(r.population) === key);
}

/** Statistics this feature can pair with a measured value on a club profile. */
export const PROFILE_COMPARABLE_STATISTICS = ['median', 'mean', 'p80'] as const;
export type ProfileComparableStatistic =
  (typeof PROFILE_COMPARABLE_STATISTICS)[number];

export function isProfileComparableStatistic(
  statistic: string,
): statistic is ProfileComparableStatistic {
  return (PROFILE_COMPARABLE_STATISTICS as readonly string[]).includes(
    statistic,
  );
}
