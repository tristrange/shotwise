/**
 * Offline, read-only aggregate audit for private Inrange CSV exports and
 * Shotwise backups (owner-side tooling; see docs/private-audit.md).
 *
 * Usage (from app/):
 *   npx tsx scripts/audit-private.ts [--json] [--now <ISO-8601>] <input> [input...]
 *
 * Each input is a directory of Inrange CSV exports (one session per file;
 * the date is taken from the filename when present), a single .csv file, or
 * a Shotwise backup JSON (v1–v4). CSVs are read with the existing parser
 * (src/domain/csv.ts); backups with the existing backup parser
 * (src/domain/backup.ts), which re-verifies every embedded original CSV.
 *
 * The report is aggregate and privacy-preserving: it never prints file
 * paths or record IDs, writes nothing to disk, and touches no network,
 * hosted service or database. Imported strokes gained is reported per
 * session only and never pooled across sessions; null and zero are reported
 * separately (blank-vs-zero semantics are unverified); unknown metadata
 * stays unknown.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseBackup } from '../src/domain/backup';
import { parseCsv, suggestDate } from '../src/domain/csv';
import {
  BASES,
  type Measurements,
  type MetricKey,
  type Review,
} from '../src/domain/model';
import { findVenue } from '../src/domain/venues';
import {
  snapshotInputsMatchSession,
  type WeatherSnapshot,
} from '../src/domain/weather';

// ------------------------------------------------------------------ inputs

export type AuditShot = {
  measurements: Measurements;
  recordedClub: string;
  /** Null for CSV-sourced shots: intent/contact are unknown, never inferred. */
  review: Review | null;
};

export type AuditSession = {
  /** Origin label printed in the report (never a path or record ID). */
  origin: string;
  source: 'csv' | 'backup';
  date: string | null;
  time: string | null;
  venue: string;
  venueId: string | null;
  shots: AuditShot[];
  weather: WeatherSnapshot[];
  /** Parser warnings (CSV sources); 0 for backups. */
  warnings: number;
};

export type LoadError = { origin: string; message: string };

export async function loadCsvDirectory(
  dir: string,
  originPrefix: string,
): Promise<{ sessions: AuditSession[]; errors: LoadError[]; files: number }> {
  const names = readdirSync(dir)
    .filter((n) => n.toLowerCase().endsWith('.csv'))
    .sort();
  const sessions: AuditSession[] = [];
  const errors: LoadError[] = [];
  for (const [index, name] of names.entries()) {
    const origin = `${originPrefix}, file ${index + 1} of ${names.length}`;
    try {
      const bytes = new Uint8Array(readFileSync(join(dir, name)));
      const preview = await parseCsv(bytes);
      sessions.push({
        origin,
        source: 'csv',
        date: suggestDate(name) || null,
        time: null,
        venue: '',
        venueId: null,
        shots: preview.shots.map((s) => ({
          measurements: s.measurements,
          recordedClub: s.recordedClub,
          review: null,
        })),
        weather: [],
        warnings: preview.warnings.length,
      });
    } catch (error) {
      errors.push({
        origin,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { sessions, errors, files: names.length };
}

export async function loadCsvFile(
  file: string,
  origin: string,
): Promise<AuditSession> {
  const bytes = new Uint8Array(readFileSync(file));
  const preview = await parseCsv(bytes);
  const name = file.split('/').pop() ?? file;
  return {
    origin,
    source: 'csv',
    date: suggestDate(name) || null,
    time: null,
    venue: '',
    venueId: null,
    shots: preview.shots.map((s) => ({
      measurements: s.measurements,
      recordedClub: s.recordedClub,
      review: null,
    })),
    weather: [],
    warnings: preview.warnings.length,
  };
}

export async function loadBackupFile(
  file: string,
  originPrefix: string,
): Promise<AuditSession[]> {
  const dataset = await parseBackup(readFileSync(file, 'utf8'));
  return dataset.sessions.map((session, index) => ({
    origin: `${originPrefix}, session ${index + 1} of ${dataset.sessions.length}`,
    source: 'backup' as const,
    date: session.date,
    time: session.time,
    venue: session.venue,
    venueId: session.venueId ?? null,
    shots: dataset.shots
      .filter((shot) => shot.sessionId === session.id)
      .map((shot) => ({
        measurements: shot.measurements,
        recordedClub: shot.recordedClub,
        review: shot.review,
      })),
    weather: dataset.sessionWeather.filter((w) => w.sessionId === session.id),
    warnings: 0,
  }));
}

export async function loadInput(
  input: string,
  originPrefix: string,
): Promise<{
  sessions: AuditSession[];
  errors: LoadError[];
  kind: 'csv-directory' | 'csv-file' | 'backup';
}> {
  let stat;
  try {
    stat = statSync(input);
  } catch {
    throw new Error(`cannot read input: ${input}`);
  }
  if (stat.isDirectory()) {
    const result = await loadCsvDirectory(input, originPrefix);
    return { ...result, kind: 'csv-directory' };
  }
  if (input.toLowerCase().endsWith('.json')) {
    return {
      sessions: await loadBackupFile(input, originPrefix),
      errors: [],
      kind: 'backup',
    };
  }
  if (input.toLowerCase().endsWith('.csv')) {
    return {
      sessions: [await loadCsvFile(input, originPrefix)],
      errors: [],
      kind: 'csv-file',
    };
  }
  throw new Error(
    `unsupported input (need a CSV directory, a .csv file or a backup .json): ${input}`,
  );
}

// ------------------------------------------------- B3.0 strokes-gained view

export type SgClass = 'null' | 'zero' | 'positive' | 'negative';

export function sgClassOf(value: number | null): SgClass {
  if (value === null) return 'null';
  if (value === 0) return 'zero';
  return value > 0 ? 'positive' : 'negative';
}

export type SgDistribution = {
  n: number;
  null: number;
  zero: number;
  positive: number;
  negative: number;
  nonzero: number;
};

export function sgDistribution(shots: AuditShot[]): SgDistribution {
  const d: SgDistribution = {
    n: shots.length,
    null: 0,
    zero: 0,
    positive: 0,
    negative: 0,
    nonzero: 0,
  };
  for (const shot of shots) {
    const cls = sgClassOf(shot.measurements.strokesGained);
    d[cls] += 1;
    if (cls === 'positive' || cls === 'negative') d.nonzero += 1;
  }
  return d;
}

export type ScoringContextKind =
  'empty' | 'all-missing' | 'all-zero' | 'all-scored' | 'possibly-mixed';

export type ScoringContext = {
  kind: ScoringContextKind;
  classesPresent: SgClass[];
};

/**
 * Descriptive scoring-context label. "possibly-mixed" means the session
 * contains more than one strokes-gained class (e.g. scored and unscored
 * modes in one export); it is a flag to inspect, never an assertion about
 * the practice mode. Blank-vs-zero semantics are unverified, so zero is its
 * own class.
 */
export function scoringContextOf(d: SgDistribution): ScoringContext {
  const classesPresent = (
    ['null', 'zero', 'positive', 'negative'] as const
  ).filter((c) => d[c] > 0);
  let kind: ScoringContextKind;
  if (d.n === 0) kind = 'empty';
  else if (classesPresent.length === 1) {
    kind =
      classesPresent[0] === 'null'
        ? 'all-missing'
        : classesPresent[0] === 'zero'
          ? 'all-zero'
          : 'all-scored';
  } else kind = 'possibly-mixed';
  return { kind, classesPresent };
}

/** Within-session descriptive stats over nonzero SG values only. */
export type WithinSessionSg = {
  n: number;
  mean: number;
  median: number;
  min: number;
  max: number;
};

export function withinSessionSg(shots: AuditShot[]): WithinSessionSg | null {
  const values = shots
    .map((s) => s.measurements.strokesGained)
    .filter((v): v is number => v !== null && v !== 0)
    .sort((a, b) => a - b);
  if (!values.length) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const mid = Math.floor(values.length / 2);
  const median =
    values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
  return {
    n: values.length,
    mean,
    median,
    min: values[0]!,
    max: values[values.length - 1]!,
  };
}

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function ranks(xs: number[]): number[] {
  const order = xs
    .map((value, index) => ({ value, index }))
    .sort((a, b) => a.value - b.value || a.index - b.index);
  const out = new Array<number>(xs.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]!.value === order[i]!.value) j++;
    const averageRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[order[k]!.index] = averageRank;
    i = j + 1;
  }
  return out;
}

function pearson(xs: number[], ys: number[]): number | null {
  if (xs.length !== ys.length || xs.length < 2) return null;
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i]! - mx;
    const dy = ys[i]! - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}

/** Spearman rank correlation; null when fewer than 3 pairs or no variance. */
export function spearman(xs: number[], ys: number[]): number | null {
  if (xs.length !== ys.length || xs.length < 3) return null;
  return pearson(ranks(xs), ranks(ys));
}

export type Association = { n: number; rho: number | null };

export type TargetProximity = {
  /** Joint counts keyed `<target>|<proximity>|<sg class>`. */
  cells: Record<string, number>;
  targetPresentSgNonzero: number;
  targetPresentSgZero: number;
  targetPresentSgNull: number;
  targetAbsentSgNonzero: number;
  sgVsProximity: Association;
  sgVsTarget: Association;
};

/**
 * Descriptive associations between strokes gained, target and proximity.
 * Counts only — "target present" does not imply a scored shot and a scored
 * tee shot may have no target; neither is assumed.
 */
export function targetProximityOf(shots: AuditShot[]): TargetProximity {
  const cells: Record<string, number> = {};
  let targetPresentSgNonzero = 0;
  let targetPresentSgZero = 0;
  let targetPresentSgNull = 0;
  let targetAbsentSgNonzero = 0;
  const sgValues: number[] = [];
  const proximityValues: number[] = [];
  const targetValues: number[] = [];
  const sgForTarget: number[] = [];
  for (const shot of shots) {
    const m = shot.measurements;
    const cls = sgClassOf(m.strokesGained);
    const hasTarget = m.target !== null;
    const hasProximity = m.proximity !== null;
    const key = `${hasTarget ? 'target' : 'no-target'}|${hasProximity ? 'proximity' : 'no-proximity'}|${cls}`;
    cells[key] = (cells[key] ?? 0) + 1;
    if (hasTarget) {
      if (cls === 'positive' || cls === 'negative') targetPresentSgNonzero++;
      else if (cls === 'zero') targetPresentSgZero++;
      else targetPresentSgNull++;
    } else if (cls === 'positive' || cls === 'negative')
      targetAbsentSgNonzero++;
    if (m.strokesGained !== null && m.proximity !== null) {
      sgValues.push(m.strokesGained);
      proximityValues.push(m.proximity);
    }
    if (m.strokesGained !== null && m.target !== null) {
      sgForTarget.push(m.strokesGained);
      targetValues.push(m.target);
    }
  }
  return {
    cells,
    targetPresentSgNonzero,
    targetPresentSgZero,
    targetPresentSgNull,
    targetAbsentSgNonzero,
    sgVsProximity: {
      n: sgValues.length,
      rho: spearman(sgValues, proximityValues),
    },
    sgVsTarget: {
      n: sgForTarget.length,
      rho: spearman(sgForTarget, targetValues),
    },
  };
}

export type CoverageRow = { key: string } & SgDistribution;

function coverageBy(
  shots: AuditShot[],
  keyOf: (shot: AuditShot) => string,
): CoverageRow[] {
  const rows = new Map<string, CoverageRow>();
  for (const shot of shots) {
    const key = keyOf(shot);
    let row = rows.get(key);
    if (!row) {
      row = {
        key,
        n: 0,
        null: 0,
        zero: 0,
        positive: 0,
        negative: 0,
        nonzero: 0,
      };
      rows.set(key, row);
    }
    const cls = sgClassOf(shot.measurements.strokesGained);
    row[cls] += 1;
    if (cls === 'positive' || cls === 'negative') row.nonzero += 1;
    row.n += 1;
  }
  return [...rows.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** Effective club: manual correction when present, else the recorded label. */
export function clubOf(shot: AuditShot): string {
  return shot.review?.club.kind === 'corrected'
    ? shot.review.club.club
    : shot.recordedClub;
}

export type SgSessionReport = {
  distribution: SgDistribution;
  scoringContext: ScoringContext;
  /** Within-session, nonzero values only; descriptive, same reference. */
  withinSession: WithinSessionSg | null;
  targetProximity: TargetProximity;
  clubs: CoverageRow[];
  /** Null when no review data exists (CSV sources): reported as unknown. */
  intent: CoverageRow[] | null;
  contact: CoverageRow[] | null;
};

export function sgSessionReport(session: AuditSession): SgSessionReport {
  const hasReviews = session.shots.some((s) => s.review !== null);
  const distribution = sgDistribution(session.shots);
  return {
    distribution,
    scoringContext: scoringContextOf(distribution),
    withinSession: withinSessionSg(session.shots),
    targetProximity: targetProximityOf(session.shots),
    clubs: coverageBy(session.shots, clubOf),
    intent: hasReviews
      ? coverageBy(session.shots, (s) => s.review?.intent ?? 'unknown')
      : null,
    contact: hasReviews
      ? coverageBy(session.shots, (s) => s.review?.contact ?? 'unknown')
      : null,
  };
}

// ---------------------------------------------------- W4 measurement context

export type FlightBasis = 'range' | 'premium';

export type BasisCoverage = {
  basis: FlightBasis;
  /** Shots with strictly positive launch speed AND launch angle on this basis. */
  nPositiveLaunch: number;
  carry: number;
  apex: number;
  /** Launch direction is shared across bases. */
  direction: number;
  /** carry AND apex AND direction all present within the subset. */
  joint: number;
};

export function basisCoverageOf(
  shots: AuditShot[],
  basis: FlightBasis,
): BasisCoverage {
  const keys = BASES[basis];
  const subset = shots.filter((s) => {
    const speed = s.measurements[keys.speed];
    const launch = s.measurements[keys.launch];
    return speed !== null && speed > 0 && launch !== null && launch > 0;
  });
  const present = (s: AuditShot, key: MetricKey) =>
    s.measurements[key] !== null;
  const carry = subset.filter((s) => present(s, keys.carry)).length;
  const apex = subset.filter((s) => present(s, keys.apex)).length;
  const direction = subset.filter(
    (s) => s.measurements.launchDirection !== null,
  ).length;
  const joint = subset.filter(
    (s) =>
      present(s, keys.carry) &&
      present(s, keys.apex) &&
      s.measurements.launchDirection !== null,
  ).length;
  return {
    basis,
    nPositiveLaunch: subset.length,
    carry,
    apex,
    direction,
    joint,
  };
}

export type CrossBasis = {
  /** Shots positive on launch speed AND angle on BOTH bases. */
  nBothPositiveLaunch: number;
  /** Of those, carry AND apex AND direction present on both bases + direction. */
  nBothComplete: number;
};

export function crossBasisOf(shots: AuditShot[]): CrossBasis {
  const range = BASES.range;
  const premium = BASES.premium;
  const both = shots.filter((s) => {
    const rs = s.measurements[range.speed];
    const rl = s.measurements[range.launch];
    const ps = s.measurements[premium.speed];
    const pl = s.measurements[premium.launch];
    return (
      rs !== null &&
      rs > 0 &&
      rl !== null &&
      rl > 0 &&
      ps !== null &&
      ps > 0 &&
      pl !== null &&
      pl > 0
    );
  });
  const nBothComplete = both.filter(
    (s) =>
      s.measurements[range.carry] !== null &&
      s.measurements[range.apex] !== null &&
      s.measurements[premium.carry] !== null &&
      s.measurements[premium.apex] !== null &&
      s.measurements.launchDirection !== null,
  ).length;
  return { nBothPositiveLaunch: both.length, nBothComplete };
}

export type VenueOrientation =
  | {
      status: 'registry';
      bearingDeg: number | null;
      uncertaintyDeg: number | null;
      verificationStatus: string;
    }
  | { status: 'unknown'; reason: string };

export type WeatherStatus = {
  status: 'none' | 'current-final' | 'current-preliminary' | 'stale';
  completeness: number | null;
  method: string | null;
  /** True when sampled at the session instant, false for date-daily. */
  instant: boolean | null;
  qualityFlags: number | null;
};

export type SessionContext = {
  timePrecision: 'minute' | 'date-only-unknown';
  venueOrientation: VenueOrientation;
  weather: WeatherStatus;
};

export function sessionContextOf(
  session: AuditSession,
  nowMs: number,
): SessionContext {
  let venueOrientation: VenueOrientation;
  if (!session.venueId) {
    venueOrientation = {
      status: 'unknown',
      reason: session.venue
        ? 'free-text venue only; no registry venue selected'
        : 'no venue recorded',
    };
  } else {
    const venue = findVenue(session.venueId);
    venueOrientation = venue
      ? {
          status: 'registry',
          bearingDeg: venue.defaultBearingDeg,
          uncertaintyDeg: venue.bearingUncertaintyDeg,
          verificationStatus: venue.verificationStatus,
        }
      : { status: 'unknown', reason: 'venueId not present in the registry' };
  }
  let weather: WeatherStatus;
  const snap = session.weather[0];
  if (!snap) {
    weather = {
      status: 'none',
      completeness: null,
      method: null,
      instant: null,
      qualityFlags: null,
    };
  } else {
    const current =
      session.date !== null &&
      snapshotInputsMatchSession(
        { date: session.date, time: session.time, venueId: session.venueId },
        snap,
        nowMs,
      );
    weather = {
      status: !current
        ? 'stale'
        : snap.preliminary
          ? 'current-preliminary'
          : 'current-final',
      completeness: snap.completeness,
      method: snap.method,
      instant: snap.observationTimeUtc !== null,
      qualityFlags: snap.qualityFlags.length,
    };
  }
  return {
    timePrecision: session.time !== null ? 'minute' : 'date-only-unknown',
    venueOrientation,
    weather,
  };
}

// ------------------------------------------------------------------ report

export const GUARDRAILS = [
  'Imported strokes gained is reported per session only and never pooled across sessions (each session is relative to its own Inrange Handicap reference — docs/b3-strokes-gained-audit.md).',
  'Null and zero strokes gained are counted separately; they are not assumed equivalent (blank-vs-zero semantics unverified).',
  'Within-session statistics are descriptive only; no on-course strokes-gained, handicap or performance claim is made.',
  'Range and premium bases are reported side by side and never merged into one population.',
  'Unknown metadata (time, venue orientation, reviews, weather) is reported as unknown and never inferred.',
] as const;

export type SessionReport = {
  label: string;
  origin: string;
  source: 'csv' | 'backup';
  date: string | null;
  time: string | null;
  venue: string;
  venueId: string | null;
  warnings: number;
  shots: number;
  sg: SgSessionReport;
  w4: {
    range: BasisCoverage;
    premium: BasisCoverage;
    cross: CrossBasis;
    context: SessionContext;
  };
};

export type AuditReport = {
  generatedAtUtc: string;
  weatherNowUtc: string;
  inputs: { csvDirectories: number; csvFiles: number; backupFiles: number };
  loadErrors: LoadError[];
  totals: { sessions: number; shots: number };
  summary: {
    scoringContexts: Record<string, number>;
    weather: Record<string, number>;
  };
  guardrails: readonly string[];
  sessions: SessionReport[];
};

export function buildReport(
  sessions: AuditSession[],
  opts: {
    nowMs: number;
    generatedAtMs?: number;
    inputs?: { csvDirectories: number; csvFiles: number; backupFiles: number };
    loadErrors?: LoadError[];
  },
): AuditReport {
  const sorted = [...sessions].sort(
    (a, b) =>
      (a.date ?? '').localeCompare(b.date ?? '') ||
      (a.time ?? '').localeCompare(b.time ?? '') ||
      a.origin.localeCompare(b.origin),
  );
  const reports: SessionReport[] = sorted.map((session, index) => ({
    label: `S${index + 1}`,
    origin: session.origin,
    source: session.source,
    date: session.date,
    time: session.time,
    venue: session.venue,
    venueId: session.venueId,
    warnings: session.warnings,
    shots: session.shots.length,
    sg: sgSessionReport(session),
    w4: {
      range: basisCoverageOf(session.shots, 'range'),
      premium: basisCoverageOf(session.shots, 'premium'),
      cross: crossBasisOf(session.shots),
      context: sessionContextOf(session, opts.nowMs),
    },
  }));
  const scoringContexts: Record<string, number> = {};
  const weather: Record<string, number> = {};
  for (const r of reports) {
    scoringContexts[r.sg.scoringContext.kind] =
      (scoringContexts[r.sg.scoringContext.kind] ?? 0) + 1;
    weather[r.w4.context.weather.status] =
      (weather[r.w4.context.weather.status] ?? 0) + 1;
  }
  return {
    generatedAtUtc: new Date(opts.generatedAtMs ?? Date.now()).toISOString(),
    weatherNowUtc: new Date(opts.nowMs).toISOString(),
    inputs: opts.inputs ?? { csvDirectories: 0, csvFiles: 0, backupFiles: 0 },
    loadErrors: opts.loadErrors ?? [],
    // Counts only — no cross-session strokes-gained aggregate exists here by design.
    totals: {
      sessions: reports.length,
      shots: reports.reduce((sum, r) => sum + r.shots, 0),
    },
    summary: { scoringContexts, weather },
    guardrails: GUARDRAILS,
    sessions: reports,
  };
}

export async function runAudit(
  inputs: string[],
  nowMs: number,
): Promise<AuditReport> {
  const sessions: AuditSession[] = [];
  const loadErrors: LoadError[] = [];
  let csvDirectories = 0;
  let csvFiles = 0;
  let backupFiles = 0;
  for (const [index, input] of inputs.entries()) {
    const originPrefix = `input ${index + 1}`;
    const loaded = await loadInput(input, originPrefix);
    if (loaded.kind === 'csv-directory') csvDirectories++;
    if (loaded.kind === 'csv-file') csvFiles++;
    if (loaded.kind === 'backup') backupFiles++;
    if (loaded.kind === 'csv-directory')
      csvFiles += loaded.sessions.length + loaded.errors.length;
    sessions.push(...loaded.sessions);
    loadErrors.push(...loaded.errors);
  }
  return buildReport(sessions, {
    nowMs,
    inputs: { csvDirectories, csvFiles, backupFiles },
    loadErrors,
  });
}

// --------------------------------------------------------------- formatting

function pct(part: number, whole: number): string {
  return whole ? `${((100 * part) / whole).toFixed(1)}%` : 'n/a';
}

function fmt(x: number | null, digits = 3): string {
  return x === null ? 'unknown' : Number(x.toFixed(digits)).toString();
}

function fmtAssoc(a: Association): string {
  return a.rho === null
    ? `n=${a.n}, rho=insufficient (need >=3 pairs with variance)`
    : `n=${a.n}, rho=${a.rho.toFixed(3)}`;
}

function fmtDistribution(d: SgDistribution): string {
  return (
    `null=${d.null} (${pct(d.null, d.n)})  zero=${d.zero} (${pct(d.zero, d.n)})  ` +
    `nonzero=${d.nonzero} (${pct(d.nonzero, d.n)}: pos=${d.positive}, neg=${d.negative})`
  );
}

function fmtCoverage(rows: CoverageRow[]): string[] {
  return rows.map((r) => `    ${r.key}: n=${r.n}, sg ${fmtDistribution(r)}`);
}

export function formatReport(report: AuditReport): string {
  const lines: string[] = [];
  lines.push('Shotwise private audit — read-only, offline, aggregate');
  lines.push(
    `  generated: ${report.generatedAtUtc}   weather "now": ${report.weatherNowUtc}`,
  );
  lines.push(
    `  inputs: csv directories=${report.inputs.csvDirectories}, csv files=${report.inputs.csvFiles}, backups=${report.inputs.backupFiles}`,
  );
  lines.push(
    `  totals: sessions=${report.totals.sessions}, shots=${report.totals.shots}`,
  );
  if (report.loadErrors.length) {
    lines.push(`  load errors (skipped): ${report.loadErrors.length}`);
    for (const e of report.loadErrors)
      lines.push(`    ${e.origin}: ${e.message}`);
  }
  lines.push('  guardrails:');
  for (const g of report.guardrails) lines.push(`    - ${g}`);
  lines.push('  summary (counts only):');
  lines.push(
    `    scoring contexts: ${
      Object.entries(report.summary.scoringContexts)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ') || '(none)'
    }`,
  );
  lines.push(
    `    weather snapshots: ${
      Object.entries(report.summary.weather)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ') || '(none)'
    }`,
  );
  lines.push('');
  for (const s of report.sessions) {
    lines.push(
      `== ${s.label}  date=${s.date ?? 'unknown'}${s.time ? ` ${s.time}` : ''}  source=${s.source} (${s.origin})`,
    );
    lines.push(
      `   venue=${s.venue || 'unknown'}${s.venueId ? ` [${s.venueId}]` : ''}  shots=${s.shots}${s.warnings ? `  parser warnings=${s.warnings}` : ''}`,
    );
    lines.push('   B3.0 imported strokes gained (per session only):');
    lines.push(`     sg: ${fmtDistribution(s.sg.distribution)}`);
    lines.push(
      `     scoring context: ${s.sg.scoringContext.kind} (classes: ${s.sg.scoringContext.classesPresent.join(', ') || 'none'})`,
    );
    const w = s.sg.withinSession;
    lines.push(
      w
        ? `     within-session nonzero sg (descriptive, same reference): n=${w.n} mean=${fmt(w.mean)} median=${fmt(w.median)} min=${fmt(w.min)} max=${fmt(w.max)}`
        : '     within-session nonzero sg: none',
    );
    const tp = s.sg.targetProximity;
    lines.push(
      `     target/proximity x sg cells: ${Object.entries(tp.cells)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ')}`,
    );
    lines.push(
      `     target present & sg nonzero=${tp.targetPresentSgNonzero}, zero=${tp.targetPresentSgZero}, null=${tp.targetPresentSgNull}; target absent & sg nonzero=${tp.targetAbsentSgNonzero} (tee shots may be scored without a target — not assumed)`,
    );
    lines.push(`     spearman sg~proximity: ${fmtAssoc(tp.sgVsProximity)}`);
    lines.push(`     spearman sg~target:   ${fmtAssoc(tp.sgVsTarget)}`);
    lines.push('     club coverage:');
    lines.push(...fmtCoverage(s.sg.clubs));
    lines.push(
      s.sg.intent
        ? `     intent coverage:\n${fmtCoverage(s.sg.intent).join('\n')}`
        : '     intent coverage: unknown (no review data for this source)',
    );
    lines.push(
      s.sg.contact
        ? `     contact coverage:\n${fmtCoverage(s.sg.contact).join('\n')}`
        : '     contact coverage: unknown (no review data for this source)',
    );
    lines.push('   W4 measurement-context coverage:');
    for (const b of [s.w4.range, s.w4.premium]) {
      lines.push(
        `     ${b.basis} basis, positive launch speed+angle: n=${b.nPositiveLaunch}  carry=${b.carry}  apex=${b.apex}  direction=${b.direction}  joint(carry+apex+direction)=${b.joint}`,
      );
    }
    lines.push(
      `     both bases positive launch: n=${s.w4.cross.nBothPositiveLaunch}, both complete (carry+apex both bases + direction): ${s.w4.cross.nBothComplete}`,
    );
    const c = s.w4.context;
    lines.push(`     time precision: ${c.timePrecision}`);
    lines.push(
      c.venueOrientation.status === 'registry'
        ? `     venue orientation: bearing ${fmt(c.venueOrientation.bearingDeg, 1)}° ± ${fmt(c.venueOrientation.uncertaintyDeg, 1)}° (${c.venueOrientation.verificationStatus}, registry venue)`
        : `     venue orientation: unknown (${c.venueOrientation.reason})`,
    );
    const wst = c.weather;
    lines.push(
      `     weather snapshot: ${wst.status}` +
        (wst.status === 'none'
          ? ''
          : `  method=${wst.method}, instant=${wst.instant}, completeness=${fmt(wst.completeness, 2)}, qualityFlags=${wst.qualityFlags}`),
    );
    lines.push('');
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------- CLI

export const USAGE = `Usage: npx tsx scripts/audit-private.ts [--json] [--now <ISO-8601>] <input> [input...]
  input: a directory of Inrange CSV exports, a single .csv file, or a
         Shotwise backup .json (v1-v4)
  --json   print the full aggregate report as JSON
  --now    override "now" for weather-snapshot currency checks (testing)`;

export function parseArgs(argv: string[]): {
  inputs: string[];
  json: boolean;
  nowMs: number | null;
  help: boolean;
} {
  const inputs: string[] = [];
  let json = false;
  let nowMs: number | null = null;
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--json') json = true;
    else if (arg === '--now') {
      const value = argv[++i];
      const ms = value ? Date.parse(value) : NaN;
      if (!value || Number.isNaN(ms))
        throw new Error('--now expects an ISO-8601 timestamp');
      nowMs = ms;
    } else if (arg === '--help' || arg === '-h') help = true;
    else if (arg.startsWith('--')) throw new Error(`unknown option: ${arg}`);
    else inputs.push(arg);
  }
  return { inputs, json, nowMs, help };
}

async function main(): Promise<void> {
  let args: ReturnType<typeof parseArgs>;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(USAGE);
    console.error(
      `error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
  if (args.help) {
    console.log(USAGE);
    return;
  }
  if (!args.inputs.length) {
    console.error(USAGE);
    process.exit(1);
  }
  const nowMs = args.nowMs ?? Date.now();
  const report = await runAudit(args.inputs, nowMs);
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else console.log(formatReport(report));
  if (!report.totals.sessions) {
    console.error('error: no sessions could be loaded from the given inputs');
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    console.error(
      `error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  });
}
