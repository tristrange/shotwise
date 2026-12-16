import { useRef, type ChangeEvent } from 'react';
import {
  PRIVATE_REFERENCE_FILE_MAX_BYTES,
  isProfileComparableStatistic,
  parsePrivateReferenceFileText,
  populationKey,
  populationLabel,
  populationOptions,
  privateCompatibilityForClub,
  type ParsePrivateReferenceFileResult,
  type PrivateReferenceFile,
  type PrivateReferenceRecord,
} from '../domain/privateReferences';
import type { BenchmarkStatistic } from '../domain/benchmarks';
import { BASES, type Basis, type ReferenceBasis } from '../domain/model';
import { Button, Disclosure, Select } from './ds';
import { percent } from './ds/rangeMath';
import type { ClubProfileView } from './clubProfileData';
import '../styles/benchmark-private.css';

const STATISTIC_LABEL: Record<BenchmarkStatistic, string> = {
  mean: 'mean',
  median: 'median',
  p80: 'P80',
  iqr: 'IQR',
  other: 'other / undefined',
};

const BASIS_LABEL: Record<ReferenceBasis, string> = {
  range: 'range ball',
  'range-flat': 'range ball · flat',
  premium: 'premium ball',
  'premium-flat': 'premium ball · flat',
  unknown: 'unknown basis',
};

const VENUE_LABEL = {
  range: 'range',
  course: 'on-course',
  mixed: 'mixed venues',
} as const;

function normalizationLabel(n: string): string {
  if (n === 'inrange-export')
    return 'Inrange as exported (atmospheric conversion unresolved)';
  if (n === 'actual') return 'actual conditions';
  if (n === 'unknown') return 'normalization unknown — never compared';
  return n;
}

function uncertaintyText(record: PrivateReferenceRecord): string {
  const u = record.uncertainty;
  if (!u) return 'uncertainty not stated';
  if (u.kind === 'unknown')
    return `uncertainty not stated${u.note ? ` (${u.note})` : ''}`;
  return `${u.value!.toFixed(1)} ${record.unit} (${u.kind})${u.note ? ` — ${u.note}` : ''}`;
}

function recordKey(r: PrivateReferenceRecord): string {
  return JSON.stringify(r);
}

/**
 * Compact file import control. The file is read as text and parsed in
 * memory. Saving a preview requires a separate action.
 */
export function PrivateReferenceImport({
  file,
  problems,
  onImport,
  onClear,
}: {
  file: PrivateReferenceFile | null;
  problems: string[];
  onImport: (result: ParsePrivateReferenceFileResult) => void;
  onClear: () => void;
}) {
  const revision = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    e.target.value = ''; // allow re-importing the same file after fixing it
    if (!selected) return;
    const ticket = ++revision.current;
    if (selected.size > PRIVATE_REFERENCE_FILE_MAX_BYTES) {
      onImport({ ok: false, problems: ['File exceeds 512 KiB.'] });
      return;
    }
    try {
      const text = await selected.text();
      if (revision.current === ticket)
        onImport(parsePrivateReferenceFileText(text));
    } catch {
      if (revision.current === ticket)
        onImport({
          ok: false,
          problems: ['Unable to read the selected file.'],
        });
    }
  };
  return (
    <div className="bp-import">
      <div className="bp-import-row">
        <input
          ref={inputRef}
          type="file"
          tabIndex={-1}
          accept="application/json,.json"
          className="bp-file-input"
          aria-label="Import a private reference file (JSON)"
          onChange={(e) => void handleFile(e)}
        />
        <Button
          variant="secondary"
          small
          onClick={() => inputRef.current?.click()}
        >
          Import private references…
        </Button>
        {file && (
          <span className="bp-import-status">
            {file.records.length}{' '}
            {file.records.length === 1 ? 'record' : 'records'} loaded ·
            permission “{file.permission.status}”
            <Button
              variant="secondary"
              small
              onClick={() => {
                revision.current++;
                onClear();
              }}
            >
              Clear
            </Button>
          </span>
        )}
      </div>
      <p className="context">
        Permitted v2 JSON · private to this browser · never uploaded.
      </p>
      {problems.length > 0 && (
        <ul className="bp-import-problems" role="alert">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One measured-vs-reference pair of bars on a shared scale. */
function PairedBars({
  youLabel,
  youValue,
  youN,
  refLabel,
  refValue,
  unit = 'm',
}: {
  youLabel: string;
  youValue: number | null;
  youN: number | null;
  refLabel: string;
  refValue: number;
  unit?: string;
}) {
  const scaleMax = Math.max(youValue ?? 0, refValue, 1) * 1.12;
  const delta = youValue !== null ? youValue - refValue : null;
  const pct = delta !== null && refValue > 0 ? delta / refValue : null;
  const fmtDelta =
    delta === null
      ? null
      : `${delta >= 0 ? '+' : ''}${delta.toFixed(0)} ${unit}`;
  const bar = (value: number | null, kind: 'you' | 'ref', label: string) => (
    <div
      className="bp-track"
      role="img"
      aria-label={`${label}: ${value === null ? 'not measured' : `${value.toFixed(0)} ${unit}`}`}
    >
      {value !== null && (
        <span
          className={`bp-fill bp-fill-${kind}`}
          style={{ width: `${percent(value, 0, scaleMax)}%` }}
        />
      )}
    </div>
  );
  return (
    <div className="bp-pair">
      <div className="bp-row">
        <span className="bp-row-label">{youLabel}</span>
        <span className="bp-row-value">
          {youValue === null ? '—' : `${youValue.toFixed(0)} ${unit}`}
          {youN !== null && <span className="bp-row-n"> · n = {youN}</span>}
        </span>
      </div>
      {bar(youValue, 'you', youLabel)}
      <div className="bp-row bp-row-ref">
        <span className="bp-row-label">{refLabel}</span>
        <span className="bp-row-value">
          {refValue.toFixed(0)} {unit}
        </span>
      </div>
      {bar(refValue, 'ref', refLabel)}
      <div className="bp-delta">
        {delta === null ? (
          <span>
            no measured value on this basis — reference shown, not compared
          </span>
        ) : (
          <>
            you vs reference{' '}
            <span>
              {fmtDelta} (
              {pct === null
                ? '—'
                : `${pct >= 0 ? '+' : ''}${(pct * 100).toFixed(0)}%`}
              )
            </span>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Full provenance body (rendered inside the section's Disclosure): publisher
 * link with dates, methodology, sample, basis/venue/normalization, club/loft,
 * uncertainty, original-unit note, the file-level permission and the
 * descriptive-only disclaimer. Exported so tests can render it directly.
 */
export function PrivateProvenance({
  records,
  permission,
}: {
  records: PrivateReferenceRecord[];
  permission: PrivateReferenceFile['permission'];
}) {
  return (
    <>
      <ul>
        {records.map((r) => (
          <li key={recordKey(r)}>
            <a href={r.publisher.url} target="_blank" rel="noopener noreferrer">
              {r.publisher.name}
            </a>{' '}
            {r.publisher.publicationDate
              ? `(published ${r.publisher.publicationDate})`
              : '(publication date not stated)'}{' '}
            · URL checked {r.publisher.accessedOn} · recorded {r.recordedAt}
            <p className="context">
              Methodology: {r.methodology}
              {r.selection && (
                <>
                  {' '}
                  · {r.selection.cohort} · {r.selection.intent} intent ·{' '}
                  {r.selection.contact} contact · likely mishits{' '}
                  {r.selection.hideLikelyMishits ? 'hidden' : 'filter off'}
                </>
              )}{' '}
              · Sample: {r.sampleSize}
              {r.sampleN ? ` (n = ${r.sampleN})` : ''} · basis{' '}
              {BASIS_LABEL[r.basis]} · venue {VENUE_LABEL[r.venue]} ·{' '}
              {normalizationLabel(r.normalization)} · club {r.club}
              {r.loftDeg !== undefined ? `, ${r.loftDeg}° loft` : ''}
              {r.equipment ? `, ${r.equipment}` : ''} · {uncertaintyText(r)}
              {r.original
                ? ` · published as ${r.original.value} ${r.original.unit} (converted, not guessed)`
                : ''}
              {r.sourceNote ? ` · note: ${r.sourceNote}` : ''}
            </p>
          </li>
        ))}
      </ul>
      <p className="context">
        Permission: {permission.status} — {permission.evidence}
        {permission.url && (
          <>
            {' '}
            (
            <a href={permission.url} target="_blank" rel="noopener noreferrer">
              reference
            </a>
            )
          </>
        )}
        . Never uploaded.
      </p>
      <p className="context">
        Descriptive comparison only: a private population reference is never a
        goal, never enters ratings, goals or analytics, and matching a
        population never estimates a handicap.
      </p>
    </>
  );
}

/**
 * The per-club private-reference block inside the "Distance benchmarks"
 * profile section. `file === undefined` means the feature is not wired
 * (dev showcase) and renders nothing; `null` means no file is loaded yet.
 */
export function PrivateBenchmarkSection({
  club,
  basis,
  view,
  file,
  selectedPopulation,
  onSelectPopulation,
}: {
  club: string;
  basis: Basis;
  view: ClubProfileView;
  file: PrivateReferenceFile | null | undefined;
  selectedPopulation?: string;
  onSelectPopulation?: (population: string) => void;
}) {
  if (!file) return null;
  const basisLabel = BASES[basis].label;
  // Inrange imports are range sessions.
  const { intent, contact, hideLikelyMishits, mode } = view.referenceFilters;
  const verdicts = privateCompatibilityForClub(file, club, (statistic) => {
    const equipment = isProfileComparableStatistic(statistic)
      ? view.referenceEquipment?.[statistic]
      : undefined;
    return {
      statistic,
      selection: {
        cohort:
          statistic === 'p80'
            ? 'strong-strike-1'
            : statistic === 'median'
              ? view.profile.recent.typical.cohort
              : 'benchmark',
        intent,
        contact: statistic === 'p80' ? 'all' : contact,
        hideLikelyMishits: statistic !== 'p80' && !!hideLikelyMishits,
      },
      metric: 'carry',
      basis,
      venue: 'range',
      club,
      loftDeg: equipment?.loftDeg,
      equipment: equipment?.name,
      normalization: 'inrange-export',
    };
  });
  if (!verdicts.compatible.length && !verdicts.incompatible.length) return null;
  // Paired bars exist only for carry records whose statistic this profile can
  // measure (median / mean / P80) — everything else stays un-compared.
  const comparable = verdicts.compatible.filter(
    (c) =>
      c.record.metric === 'carry' &&
      isProfileComparableStatistic(c.record.statistic),
  );
  const notShownHere = [
    ...verdicts.compatible.filter(
      (c) =>
        c.record.metric !== 'carry' ||
        !isProfileComparableStatistic(c.record.statistic),
    ),
    ...verdicts.incompatible,
  ];

  const measuredFor = (
    statistic: string,
  ): { value: number | null; n: number } => {
    switch (statistic) {
      case 'median':
        return {
          value: view.profile.recent.typical.median,
          n: view.profile.recent.typical.n,
        };
      case 'p80':
        return {
          value: view.profile.recent.potential.value,
          n: view.profile.recent.potential.n,
        };
      case 'mean':
        return { value: view.carryMean.mean, n: view.carryMean.n };
      default:
        return { value: null, n: 0 };
    }
  };

  const measuredLabel = (statistic: string): string =>
    statistic === 'p80'
      ? 'Strong-strike potential (P80) — distance when struck well, not an overall score'
      : statistic === 'median'
        ? 'Your typical carry (median)'
        : 'Your mean carry (selected cohort)';

  const contextual = verdicts.incompatible.filter(
    ({ record: r }) =>
      r.metric === 'carry' &&
      isProfileComparableStatistic(r.statistic) &&
      r.basis !== 'unknown' &&
      r.normalization !== 'unknown',
  );
  const options = populationOptions(
    [...comparable, ...contextual].map((c) => c.record),
  );
  const effective =
    selectedPopulation && options.some((o) => o.value === selectedPopulation)
      ? selectedPopulation
      : (options[0]?.value ?? null);
  const chosen = effective
    ? comparable.filter((c) => populationKey(c.record.population) === effective)
    : [];

  return (
    <div className="bp-block">
      <span className="bp-label">Private references</span>
      {comparable.length === 0 && notShownHere.length > 0 && (
        <div className="context">
          <p>
            Not compared — no compatible private reference for {club} on the{' '}
            {basisLabel} basis. Reasons:
          </p>
          <ul className="bp-reasons">
            {notShownHere.slice(0, 4).map((c) => (
              <li key={recordKey(c.record)}>
                {STATISTIC_LABEL[c.record.statistic]} {c.record.metric}{' '}
                {c.record.club}
                {c.record.metric !== 'carry' ||
                !isProfileComparableStatistic(c.record.statistic)
                  ? ' — this profile compares carry median / mean / P80 only'
                  : ` — ${c.verdict.reasons.join('; ')}`}
              </li>
            ))}
            {notShownHere.length > 4 && (
              <li>… and {notShownHere.length - 4} more</li>
            )}
          </ul>
        </div>
      )}
      {options.length > 1 && effective && (
        <Select
          label="Reference population"
          value={effective}
          onChange={(v) => onSelectPopulation?.(v)}
          options={options}
        />
      )}
      {contextual
        .filter((c) => populationKey(c.record.population) === effective)
        .map(({ record: r, verdict }) => (
          <div key={recordKey(r)} className="bp-context">
            <strong>Context only · {populationLabel(r.population)}</strong>
            <p>
              {STATISTIC_LABEL[r.statistic]} carry · {r.value} m ·{' '}
              {BASIS_LABEL[r.basis]} · {VENUE_LABEL[r.venue]} ·{' '}
              {normalizationLabel(r.normalization)}
            </p>
            <p>
              Not compared · {verdict.reasons.join(', ')} · {r.publisher.name}
            </p>
            <Disclosure summary="Source and method">
              <PrivateProvenance records={[r]} permission={file.permission} />
            </Disclosure>
          </div>
        ))}
      {chosen.map((c) => {
        const r = c.record;
        const measured = measuredFor(r.statistic);
        return (
          <PairedBars
            key={recordKey(r)}
            youLabel={[
              measuredLabel(r.statistic),
              BASES[basis].label,
              mode,
              intent === 'all' ? null : intent + ' intent',
              r.statistic === 'p80'
                ? 'full swings excluding mishits'
                : [
                    r.statistic === 'median'
                      ? view.profile.recent.typical.cohort
                      : 'benchmark eligible',
                    contact === 'all' ? null : contact + ' contact',
                    hideLikelyMishits ? 'likely mishits hidden' : null,
                  ]
                    .filter(Boolean)
                    .join(' · '),
            ]
              .filter(Boolean)
              .join(' · ')}
            youValue={measured.value}
            youN={measured.n}
            refLabel={`Reference · ${populationLabel(r.population)} (${STATISTIC_LABEL[r.statistic]})`}
            refValue={r.value}
            unit={r.unit}
          />
        );
      })}
      {chosen.length > 0 && file && (
        <>
          {chosen.map((c) => (
            <p
              className="context bp-attribution"
              key={`attr-${recordKey(c.record)}`}
            >
              Reference:{' '}
              <a
                href={c.record.publisher.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {c.record.publisher.name}
              </a>
              {c.record.publisher.publicationDate &&
                ' · published ' + c.record.publisher.publicationDate}
              {' · URL checked '}
              {c.record.publisher.accessedOn} · {file.permission.status}
            </p>
          ))}
          <Disclosure
            summary="Private reference provenance & methodology"
            className="bp-provenance"
          >
            <PrivateProvenance
              records={chosen.map((c) => c.record)}
              permission={file.permission}
            />
          </Disclosure>
        </>
      )}
    </div>
  );
}
