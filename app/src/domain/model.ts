import { z } from 'zod';
import { weatherSnapshotSchema } from './weather';

export const idSchema = z.uuid();
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const d = new Date(value + 'T00:00:00Z');
    return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === value;
  }, 'Use a valid calendar date');
export const metricKeySchema = z.enum([
  'carryRange',
  'flatCarryRange',
  'carryPremium',
  'flatCarryPremium',
  'totalRange',
  'flatTotalRange',
  'totalPremium',
  'flatTotalPremium',
  'apexRange',
  'apexPremium',
  'speedRange',
  'speedPremium',
  'launchRange',
  'launchPremium',
  'launchDirection',
  'fromCentre',
  'curve',
  'proximity',
  'target',
  'strokesGained',
]);
export type MetricKey = z.infer<typeof metricKeySchema>;
export const measurementsSchema = z.record(
  metricKeySchema,
  z.number().finite().nullable(),
);
export type Measurements = z.infer<typeof measurementsSchema>;
export const FIELD_HEADERS = {
  carryRange: 'Carry Dist. Range (m)',
  flatCarryRange: 'Flat Carry Dist. Range (m)',
  carryPremium: 'Carry Dist. Premium (m)',
  flatCarryPremium: 'Flat Carry Dist. Premium (m)',
  totalRange: 'Total Dist. Range (m)',
  flatTotalRange: 'Flat Total Dist. Range (m)',
  totalPremium: 'Total Dist. Premium (m)',
  flatTotalPremium: 'Flat Total Dist. Premium (m)',
  apexRange: 'Apex (m)',
  apexPremium: 'Apex (m) Premium',
  speedRange: 'Ball Speed (kph)',
  speedPremium: 'Ball Speed (kph) Premium',
  launchRange: 'Launch Angle (deg)',
  launchPremium: 'Launch Angle (deg) Premium',
  launchDirection: 'Launch Direction',
  fromCentre: 'From Centre (m)',
  curve: 'Curve',
  proximity: 'Prox to Hole (m)',
  target: 'Target (m)',
  strokesGained: 'Strokes Gained',
} satisfies Record<MetricKey, string>;

export const clubDecisionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('unreviewed') }),
  z.object({ kind: z.literal('confirmed') }),
  z.object({
    kind: z.literal('corrected'),
    club: z.string().trim().min(1).max(30),
  }),
]);
export const reviewSchema = z.object({
  intent: z.enum(['full', 'partial', 'unknown']),
  contact: z.enum(['typical', 'mishit', 'uncertain']),
  club: clubDecisionSchema,
  exclusion: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('included') }),
    z.object({
      kind: z.literal('excluded'),
      reason: z.string().trim().min(1).max(500),
    }),
  ]),
});
export type Review = z.infer<typeof reviewSchema>;
export const initialReview: Review = {
  intent: 'unknown',
  contact: 'uncertain',
  club: { kind: 'unreviewed' },
  exclusion: { kind: 'included' },
};
export const parsedShotSchema = z.object({
  rowIndex: z.number().int().positive(),
  sourceNumber: z.string(),
  recordedClub: z.string(),
  raw: z.record(z.string(), z.string()),
  measurements: measurementsSchema,
});
export type ParsedShot = z.infer<typeof parsedShotSchema>;
export const shotSchema = parsedShotSchema.extend({
  id: idSchema,
  sessionId: idSchema,
  review: reviewSchema,
  revision: z.number().int().nonnegative(),
});
export type Shot = z.infer<typeof shotSchema>;
export const sessionSchema = z.object({
  id: idSchema,
  date: dateSchema,
  time: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable(),
  venue: z.string().max(200),
  /**
   * Optional reference to a registry venue (app/src/domain/venues.ts). Legacy
   * sessions have no venueId; it is only set when the owner explicitly selects
   * a recognized venue. The free-text `venue` is always kept for backward
   * compatibility. Optional (not defaulted) so existing records and fixtures
   * stay valid and no historical session is auto-assigned.
   */
  venueId: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,59}$/)
    .nullable()
    .optional(),
  notes: z.string().max(2000),
  archived: z.boolean(),
  filename: z.string(),
  revision: z.number().int().nonnegative(),
});
export type Session = z.infer<typeof sessionSchema>;
export const importSchema = z.object({
  id: idSchema,
  sessionId: idSchema,
  originalBase64: z.string(),
  fileHash: z.string(),
  contentHash: z.string(),
  parserVersion: z.string(),
});
export const eventSchema = z.object({
  id: idSchema,
  shotId: idSchema,
  before: reviewSchema,
  after: reviewSchema,
  createdAt: z.string(),
  undone: z.boolean().optional(),
});
export type ReviewEvent = z.infer<typeof eventSchema>;
export const equipmentStatusSchema = z.enum(['in-bag', 'retired']);
export type EquipmentStatus = z.infer<typeof equipmentStatusSchema>;
export const equipmentSchema = z.object({
  id: idSchema,
  inrangeLabel: z.string().trim().min(1).max(30),
  name: z.string().trim().min(1).max(200),
  manufacturer: z.string().trim().max(200).nullable(),
  loft: z.string().trim().max(30).nullable(),
  status: equipmentStatusSchema,
  acquiredOn: dateSchema.nullable(),
  retiredOn: dateSchema.nullable(),
  revision: z.number().int().nonnegative().max(2_147_483_647),
});
export type Equipment = z.infer<typeof equipmentSchema>;
/** revision is null to create and the expected integer revision to update. */
export const equipmentSaveInputSchema = equipmentSchema.extend({
  revision: equipmentSchema.shape.revision.nullable(),
});
export type EquipmentSaveInput = z.infer<typeof equipmentSaveInputSchema>;
export const equipmentAssignmentSchema = z.object({
  shotId: idSchema,
  equipmentId: idSchema,
  clubLabel: z.string().trim().min(1).max(30),
});
export type EquipmentAssignment = z.infer<typeof equipmentAssignmentSchema>;
export const equipmentAssignmentPreviewSchema = z.object({
  expectedVersion: z.number().int().nonnegative(),
  sessionId: idSchema,
  clubLabel: z.string().trim().min(1).max(30),
  equipmentId: idSchema.nullable(),
  shotIds: z
    .array(idSchema)
    .min(1)
    .max(20000)
    .refine(
      (ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length,
      { message: 'Shot IDs must be unique' },
    ),
});
export type EquipmentAssignmentPreview = z.infer<
  typeof equipmentAssignmentPreviewSchema
>;
export const referenceMetricSchema = z.enum(['carry', 'total']);
export type ReferenceMetric = z.infer<typeof referenceMetricSchema>;
/**
 * Measurement basis a reference value was recorded on. 'unknown' is the
 * default for rows written before this field existed, so comparisons must
 * treat it as incompatible with both bases rather than guessing.
 */
/**
 * All four measurement bases plus 'unknown'. The flat/unadjusted distinction
 * (range vs range-flat, premium vs premium-flat) must be preserved so a
 * reference recorded on flat carry is never silently compared with unadjusted
 * carry. 'unknown' is the default for rows written before this field existed.
 */
export const referenceBasisSchema = z.enum([
  'range',
  'range-flat',
  'premium',
  'premium-flat',
  'unknown',
]);
export type ReferenceBasis = z.infer<typeof referenceBasisSchema>;
/** Provenance of a reference value: how the number was obtained. */
export const referenceSourceSchema = z
  .enum(['manual', 'fitting', 'chart', 'estimated'])
  .default('manual');
export type ReferenceSource = z.infer<typeof referenceSourceSchema>;
/**
 * What kind of reference a value represents (roadmap §13.8, ADR-0005 §4.5):
 * a 'goal' the golfer set, an 'observed' personal best, or a
 * 'historical-potential' reference derived automatically. Ratings must label
 * these distinctly and never present them as directly equivalent. Defaults to
 * 'goal' for legacy rows.
 */
export const referenceTypeSchema = z
  .enum(['goal', 'observed', 'historical-potential'])
  .default('goal');
export type ReferenceType = z.infer<typeof referenceTypeSchema>;
/** The statistic the reference number represents (median, P80, …). */
export const referenceStatisticSchema = z
  .enum(['median', 'p80', 'mean', 'other'])
  .default('other');
export type ReferenceStatistic = z.infer<typeof referenceStatisticSchema>;
/**
 * A user-entered per-club reference value (e.g. from a fitting session or a
 * printed distance chart). Stored separately from imported measurements and
 * never mixed into analytics cohorts; labelled "user-entered" in the UI.
 * `basis`/`source` default for legacy rows so old records still parse; a
 * comparison must never silently mix a range-ball reference with premium
 * estimates or vice versa. `referenceType`/`statistic`/`recordedOn`/`equipmentId`
 * carry the rating-metadata fields (roadmap §13.8); all default so legacy rows
 * stay valid, and `unknown` bases are still never silently compared.
 */
export const userReferenceValueSchema = z.object({
  id: idSchema,
  club: z.string().trim().min(1).max(30),
  metric: referenceMetricSchema,
  valueM: z.number().finite().gt(0).lte(500),
  note: z.string().trim().max(200).nullable(),
  basis: referenceBasisSchema.default('unknown'),
  source: referenceSourceSchema,
  referenceType: referenceTypeSchema,
  statistic: referenceStatisticSchema,
  /** ISO date the reference was recorded/observed, when known. */
  recordedOn: dateSchema.nullable().default(null),
  /** Equipment the reference was measured with, when known. */
  equipmentId: idSchema.nullable().default(null),
  revision: z.number().int().nonnegative().max(2_147_483_647),
});
export type UserReferenceValueRecord = z.infer<typeof userReferenceValueSchema>;
/** revision is null to create and the expected integer revision to update. */
export const userReferenceValueSaveInputSchema =
  userReferenceValueSchema.extend({
    revision: userReferenceValueSchema.shape.revision.nullable(),
  });
export type UserReferenceValueSaveInput = z.infer<
  typeof userReferenceValueSaveInputSchema
>;
export const automaticGoalEventSchema = z
  .object({
    club: z.string().trim().min(1).max(30),
    equipmentId: idSchema.nullable(),
    revision: z.number().int().positive().max(2_147_483_647),
    valueM: z.number().finite().int().positive(),
    // 'recalibration' (ADR-0007 §1): an explicit evidence-quality correction of
    // an established goal — the only reason whose value may decrease.
    // 'constraint' (ADR-0007 §2): an explicit ordering-driven adjustment that
    // raises an established goal to satisfy the iron-chain monotonicity; the
    // independent estimate is preserved in unconstrainedValueM.
    // 'refit' (ADR-0008): an explicit bag-aware methodology refit of an
    // established goal (formulaVersion 'adaptive-2'); it never lowers a valid
    // established goal — the recorded value is max(fitted, previous) — and the
    // club's independent raw estimate (P90) is preserved in
    // unconstrainedValueM whenever it differs from the recorded value.
    reason: z.enum([
      'initial',
      'established',
      'increase',
      'recalibration',
      'constraint',
      'refit',
    ]),
    /** Present when a constraint/refit adjustment changed the independently estimated value. */
    unconstrainedValueM: z.number().int().positive().optional(),
    status: z.enum(['provisional', 'established']),
    recordedOn: dateSchema,
    // 'adaptive-1' entries (pre-ADR-0008) stay valid and readable; new proposals
    // are emitted as 'adaptive-2'.
    formulaVersion: z.enum(['adaptive-1', 'adaptive-2']),
    boundary: z.object({ date: dateSchema, time: sessionSchema.shape.time }),
    evidence: z
      .array(
        z
          .object({
            sessionId: idSchema,
            shotIds: z.array(idSchema).min(1).max(20000),
            date: dateSchema,
            time: sessionSchema.shape.time,
            n: z.number().int().positive().max(20000),
            p80: z.number().finite().positive(),
          })
          .refine(
            (value) =>
              value.shotIds.length === value.n &&
              new Set(value.shotIds.map((id) => id.toLowerCase())).size ===
                value.n,
            'Evidence shot IDs must match the sample count',
          ),
      )
      .min(1)
      .max(20000),
  })
  .superRefine((event, ctx) => {
    const { evidence, boundary, recordedOn, reason, status } = event;
    const total = evidence.reduce((sum, visit) => sum + visit.n, 0);
    const invalidBoundary =
      boundary.date > recordedOn ||
      evidence.some(
        (visit) =>
          visit.date > boundary.date ||
          (visit.date === boundary.date &&
            boundary.time !== null &&
            (visit.time === null || visit.time > boundary.time)),
      );
    const invalidCount =
      total < 10 ||
      (reason !== 'initial' && status !== 'established') ||
      (reason === 'initial' &&
        status === 'provisional' &&
        evidence.length >= 2 &&
        total >= 20) ||
      new Set(evidence.map((visit) => visit.sessionId.toLowerCase())).size !==
        evidence.length ||
      (status === 'established' &&
        reason !== 'increase' &&
        reason !== 'recalibration' &&
        reason !== 'constraint' &&
        reason !== 'refit' &&
        (evidence.length < 2 || total < 20)) ||
      (reason === 'increase' &&
        (evidence.length !== 3 || evidence.some((visit) => visit.n < 10)));
    if (invalidBoundary || invalidCount)
      ctx.addIssue({
        code: 'custom',
        message: 'Invalid automatic goal evidence',
      });
  });
export type AutomaticGoalEvent = z.infer<typeof automaticGoalEventSchema>;

export const datasetSchema = z.object({
  version: z.number().int().nonnegative(),
  sessions: z.array(sessionSchema),
  shots: z.array(shotSchema),
  imports: z.array(importSchema),
  events: z.array(eventSchema),
  equipment: z.array(equipmentSchema),
  equipmentAssignments: z.array(equipmentAssignmentSchema),
  // Optional so backups written before this field existed still parse.
  userReferenceValues: z.array(userReferenceValueSchema).default([]),
  automaticGoalHistory: z.array(automaticGoalEventSchema).default([]),
  // Weather snapshots (W1). Optional: older databases/backups have none.
  sessionWeather: z.array(weatherSnapshotSchema).default([]),
});
export type Dataset = z.infer<typeof datasetSchema>;
export const emptyDataset: Dataset = {
  version: 0,
  sessions: [],
  shots: [],
  imports: [],
  events: [],
  equipment: [],
  equipmentAssignments: [],
  userReferenceValues: [],
  automaticGoalHistory: [],
  sessionWeather: [],
};
export const basisSchema = z.enum([
  'premium-flat',
  'range-flat',
  'premium',
  'range',
]);
export type Basis = z.infer<typeof basisSchema>;
export const BASES: Record<
  Basis,
  {
    label: string;
    carry: MetricKey;
    total: MetricKey;
    speed: MetricKey;
    launch: MetricKey;
    apex: MetricKey;
  }
> = {
  'premium-flat': {
    label: 'Premium · flat (estimate)',
    carry: 'flatCarryPremium',
    total: 'flatTotalPremium',
    speed: 'speedPremium',
    launch: 'launchPremium',
    apex: 'apexPremium',
  },
  'range-flat': {
    label: 'Range · flat',
    carry: 'flatCarryRange',
    total: 'flatTotalRange',
    speed: 'speedRange',
    launch: 'launchRange',
    apex: 'apexRange',
  },
  premium: {
    label: 'Premium (estimate)',
    carry: 'carryPremium',
    total: 'totalPremium',
    speed: 'speedPremium',
    launch: 'launchPremium',
    apex: 'apexPremium',
  },
  range: {
    label: 'Range',
    carry: 'carryRange',
    total: 'totalRange',
    speed: 'speedRange',
    launch: 'launchRange',
    apex: 'apexRange',
  },
};
/**
 * Canonical assessment-basis policy (owner decision, roadmap §13.6 item 3).
 * Automatic classification never depends on the selected display basis: each
 * signal prefers the directly measured range-ball (flat) value and falls back
 * to the premium-ball estimate per shot, a deterministic per-shot policy for
 * missing measurements. Switching the display basis therefore never silently
 * reclassifies a shot.
 */
export const ASSESSMENT_FIELDS = {
  carry: ['flatCarryRange', 'flatCarryPremium'],
  speed: ['speedRange', 'speedPremium'],
  launch: ['launchRange', 'launchPremium'],
  apex: ['apexRange', 'apexPremium'],
  total: ['flatTotalRange', 'flatTotalPremium'],
} as const satisfies Record<string, [MetricKey, MetricKey]>;

export type AssessmentField = keyof typeof ASSESSMENT_FIELDS;

/** Canonical classification value for one signal of one shot. */
export function assessmentMeasurement(
  shot: Shot,
  field: AssessmentField,
): number | null {
  const [rangeKey, premiumKey] = ASSESSMENT_FIELDS[field];
  return shot.measurements[rangeKey] ?? shot.measurements[premiumKey];
}

export function effectiveClub(shot: Shot): string {
  return shot.review.club.kind === 'corrected'
    ? shot.review.club.club
    : shot.recordedClub;
}
export function isWedge(club: string): boolean {
  return /^(PW|SW|GW|LW|AW|UW|W|\d{2}°?)$/i.test(club.trim());
}
/**
 * The pitching wedge is treated like an iron for full-swing analysis: most PW
 * shots are full swings, unlike the higher wedges where partial shots are
 * common. PW still counts as a wedge for distance-control analysis.
 */
export function isPitchingWedge(club: string): boolean {
  return /^pw$/i.test(club.trim());
}
/**
 * Conventional wedges (GW/SW/LW and equivalent labels — every wedge except PW)
 * are excluded by default from automatic full-swing goals, numerical ratings
 * and default full-swing gapping (ADR-0007 §3). Their raw data, session
 * statistics and wedge-practice analytics are preserved; PW stays iron-style.
 */
export function isConventionalWedge(club: string): boolean {
  return isWedge(club) && !isPitchingWedge(club);
}
export function fullSwingCandidate(shot: Shot) {
  if (shot.review.intent === 'full') return true;
  if (shot.review.intent !== 'unknown') return false;
  const club = effectiveClub(shot);
  return !isWedge(club) || isPitchingWedge(club);
}

export function venueKey(session: Session) {
  return session.venue.trim().toLowerCase();
}

export function isUnknownClub(club: string): boolean {
  return !club.trim() || ['?', 'unknown', '--'].includes(club.toLowerCase());
}
/** Longest to shortest: driver, woods, hybrids, irons, then wedges. */
export function clubOrder(club: string): number {
  const value = club.trim().toLowerCase();
  if (/^(d|dr|driver|1w)$/.test(value)) return 0;
  // Nominal lofts only place named wedges among loft-labelled clubs; actual lofts vary.
  const wedgeLoft = new Map([
    ['pw', 46],
    ['gw', 50],
    ['aw', 50],
    ['uw', 50],
    ['sw', 56],
    ['lw', 60],
  ]).get(value);
  if (wedgeLoft !== undefined) return 100 + wedgeLoft;
  const loft = value.match(/^(\d{2})°?$/);
  if (loft) return 100 + Number(loft[1]);
  const match = value.match(/^(\d+)(w|h|i)?$/);
  if (match) {
    const number = Number(match[1]);
    const family = match[2];
    if (family === 'w') return 10 + number;
    if (family === 'h') return 30 + number;
    return 50 + number;
  }
  return 200;
}
export function localToday(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function shiftDate(value: string, days: number): string {
  const d = new Date(value + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

// Split the date-only value manually: parsing at UTC midnight would shift the
// calendar day for users west of UTC.
function parseDateParts(iso: string): { y: number; m: number; d: number } {
  const [y, m, d] = iso.split('-').map(Number);
  return { y: y ?? 2000, m: m ?? 1, d: d ?? 1 };
}

/**
 * Compact human-readable range, e.g. "28 Oct – 3 Dec 2026". Within one year the
 * start date omits the year; a cross-year range keeps both years, and a
 * single-day range collapses to one date.
 */
export function formatDateRange(startIso: string, endIso: string): string {
  const start = parseDateParts(startIso);
  const end = parseDateParts(endIso);
  const endLabel = `${end.d} ${MONTHS_SHORT[end.m - 1] ?? end.m} ${end.y}`;
  if (startIso === endIso) return endLabel;
  const startLabel =
    start.y === end.y
      ? `${start.d} ${MONTHS_SHORT[start.m - 1] ?? start.m}`
      : `${start.d} ${MONTHS_SHORT[start.m - 1] ?? start.m} ${start.y}`;
  return `${startLabel} – ${endLabel}`;
}
