import type { ReactNode } from 'react';
import {
  MIN_RATING_SAMPLES,
  automaticGoalUnavailable,
  RATINGS_VERSION,
  RATING_BASIS,
  RATING_WEIGHTS,
  weakestEvidence,
  type CategoryId,
  type CategoryRating,
  type ClubRating,
  type FilteredClubRating,
} from '../../domain/ratings';
import { REFERENCE_STATISTIC_LABEL } from '../../domain/benchmarks';
import { BASES } from '../../domain/model';
import { HelpPopover, Badge } from '../ds';
import { ScoreBar } from './ScoreBar';
import { scoreBand } from './scoreBand';

type RatingReferenceType = NonNullable<
  ClubRating['distancePotential']['reference']
>['type'];
const REFERENCE_LABEL: Record<RatingReferenceType, string> = {
  'personal-goal': 'personal goal',
  'automatic-goal': 'automatic goal',
  'historical-potential': 'historical personal potential',
  'external-benchmark': 'external benchmark',
};

const statisticLabels = {
  ...REFERENCE_STATISTIC_LABEL,
  p90: 'P90',
  'median-visit-p80': 'median of three visit P80s',
};

export function automaticGoalDescription(automatic: ClubRating['distancePotential']['automatic']) {
  if (!automatic.goal) return automaticGoalUnavailable(automatic);
  const overlap = {
    'self-referenced': 'self-referenced · provisional attainment',
    partial: 'partial calibration overlap · provisional attainment',
    independent: 'no direct calibration overlap',
  }[automatic.overlap];
  const equipment = automatic.equipment === 'unverified' ? ' · equipment unverified' : '';
  return `${automatic.goal.status} · ${overlap}${equipment}`;
}

const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat(undefined, { style: 'percent' });
const scoreText = (n: number | null) => (n === null ? '—' : n.toFixed(0));

const EVIDENCE_LABEL: Record<string, string> = {
  none: 'too few shots',
  early: 'early estimate',
  provisional: 'provisional',
  'provisional-high-sample': 'provisional · high sample',
  supported: 'well supported',
};

/**
 * Short reason a category score is withheld, per the coverage audit: each
 * label names the actual missing ingredient. Exact sample counts and the
 * detailed eligibility rules stay in the contextual help popover.
 */
function withheldReason(id: CategoryId, cat: CategoryRating): string | null {
  if (cat.score !== null) return null;
  switch (id) {
    case 'distancePotential':
      return (cat as ClubRating['distancePotential']).p80 === null
        ? 'insufficient eligible carry measurements'
        : automaticGoalUnavailable((cat as ClubRating['distancePotential']).automatic).toLowerCase();
    case 'consistency':
      return 'insufficient eligible carry measurements';
    case 'directionalControl': {
      const dir = cat as ClubRating['directionalControl'];
      if (dir.measurementBasis === 'none') return 'no direction measurements';
      // Enough lateral samples but no median carry to normalize them (e.g. a
      // range-only import): the blocker is the carry denominator, not lateral.
      if (dir.measurementBasis === 'lateral' && dir.n >= MIN_RATING_SAMPLES.directionalControl)
        return 'insufficient eligible carry measurements';
      return 'insufficient lateral finishing-position measurements';
    }
    case 'reliability':
      return 'insufficient assessed full swings';
  }
}

/** Short reason plus the exact count behind it, for the contextual help. */
function withheldDetail(id: CategoryId, cat: CategoryRating): string | null {
  const reason = withheldReason(id, cat);
  if (!reason) return null;
  if (id === 'distancePotential' && (cat as ClubRating['distancePotential']).p80 !== null) return reason;
  // A missing carry denominator is counted on the carry population (shown in
  // the consistency line of this help), not on the lateral sample count.
  if (
    id === 'directionalControl' &&
    (cat as ClubRating['directionalControl']).measurementBasis === 'lateral' &&
    cat.n >= MIN_RATING_SAMPLES.directionalControl
  )
    return `${reason} — no measured carries on the rating basis to scale direction`;
  return `${reason} (${cat.n} of ${MIN_RATING_SAMPLES[id]} needed)`;
}

/** Short label of the active filters behind a filtered-view rating. */
export function filterViewLabel(f: FilteredClubRating): string {
  const parts: string[] = [];
  if (f.contact === 'typical') parts.push('Typical');
  if (f.contact === 'strong') parts.push('Strong-strike');
  if (f.hideLikelyMishits) parts.push('likely mishits hidden');
  return parts.join(' · ');
}

/**
 * Caption for the secondary reference under a score ring while a filter is
 * active. When the filtered and canonical composites are built from the same
 * category set and both values are available, the signed difference is
 * meaningful (+2 / −5 / ±0). Equal category COUNTS do not imply equal sets,
 * so the actual contributing categories are compared; with different sets (or
 * a missing value) a numerical difference would mislead, so a neutral
 * "overall N" caption is shown instead. `detail` carries the full comparison
 * (used for the tooltip / accessible context); `delta` is null when not
 * comparable.
 */
export function filteredRingCaption(filtered: FilteredClubRating): {
  text: string;
  delta: number | null;
  detail: string;
} {
  const shown = filtered.rating.composite;
  const canonical = filtered.canonical.composite;
  const shownText = shown.value === null ? '—' : String(Math.round(shown.value));
  const canonicalText =
    canonical.value === null ? '—' : String(Math.round(canonical.value));
  const detail = `Filtered-view rating ${shownText} vs overall rating (all shots) ${canonicalText} of 100`;
  const sameCategories =
    shown.categories.length === canonical.categories.length &&
    shown.categories.every((category) => canonical.categories.includes(category));
  const comparable =
    shown.value !== null && canonical.value !== null && sameCategories;
  if (!comparable || shown.value === null || canonical.value === null)
    return { text: `overall ${canonicalText}`, delta: null, detail };
  const delta = Math.round(shown.value) - Math.round(canonical.value);
  const text = delta === 0 ? '±0' : delta > 0 ? `+${delta}` : `−${-delta}`;
  return { text, delta, detail };
}

/**
 * Four-category rating breakdown (ADR-0005): a compact "Rating breakdown"
 * heading with a contextual info icon, then concise bars, numbers and one
 * essential measurement each ("141 / 130 m · automatic goal", "IQR 36 m",
 * "P80 offline · 13% of carry", "8% mishits"); a withheld category names the
 * actual reason it is missing. The overall score itself lives in the score
 * ring next to this breakdown and is not repeated here. The selected filters
 * already communicate the active population, so the filtered-view
 * explanation, sample counts, visit counts, evidence levels, uncertainty
 * intervals, goal status, provenance, reference metadata and the calculation
 * methodology live behind the info popover — dense evidence stays available
 * without permanent text. Keeps the legacy rating-breakdown/rating-row classes
 * for existing tests.
 */
export function RatingBreakdown({
  rating,
  filtered,
  referenceHref,
}: {
  rating: ClubRating;
  /**
   * Filter-responsive diagnostic shown in place of the canonical rating while
   * a contact filter or the likely-mishit exclusion is active. `rating` stays
   * the canonical overall rating and is shown as the secondary reference.
   */
  filtered?: FilteredClubRating | null;
  /** Deep link to the club profile's personal-reference configuration, offered when no compatible distance reference exists. */
  referenceHref?: string;
}) {
  // With an active filter the breakdown describes the diagnostic composite;
  // the canonical overall rating is quoted alongside it.
  const shown = filtered?.rating ?? rating;
  const canonical = filtered?.canonical ?? null;
  const d = shown.distancePotential;
  const c = shown.consistency;
  const dir = shown.directionalControl;
  const rel = shown.reliability;
  const categories = [d, c, dir, rel];
  const weakest = weakestEvidence(
    categories.filter((cat) => cat.score !== null).map((cat) => cat.evidence),
  );
  const noReference = d.p80 !== null && d.reference === null;
  // Compact measurement only: the "of carry" basis, launch-only score and
  // withheld-reason detail live in the contextual help. No relative lateral
  // figure exists without a median carry, so a withheld lateral score with no
  // P80 just names the reason.
  const directionSub: ReactNode =
    dir.measurementBasis === 'lateral'
      ? (
          <>
            {dir.relLatP80 !== null
              ? `P80 offline · ${percent.format(dir.relLatP80)} of carry`
              : null}
            {dir.relLatP80 !== null && dir.score === null ? ' · ' : null}
            {dir.score === null ? withheldReason('directionalControl', dir) : null}
          </>
        )
      : dir.measurementBasis === 'launch'
        ? <>launch-only view · {withheldReason('directionalControl', dir)}</>
        : withheldReason('directionalControl', dir);
  // Each row shows only the essential measurement (e.g. "141 / 130 m ·
  // automatic goal", "IQR 36 m", "P80 offline · 13% of carry", "8% mishits"); goal status,
  // calibration overlap, equipment provenance, post-decision attainment,
  // relative-spread bases and sample sizes stay in the contextual help.
  const rows: { label: string; score: number | null; sub: ReactNode }[] = [
    {
      label: 'Distance',
      score: d.score,
      sub: d.p80 !== null ? (
        d.reference ? (
          <>
            {decimal.format(d.p80)} / {decimal.format(d.reference.valueM)} m ·{' '}
            {REFERENCE_LABEL[d.reference.type]}
          </>
        ) : (
          <>
            P80 {decimal.format(d.p80)} m · {automaticGoalUnavailable(d.automatic).toLowerCase()}
          </>
        )
      ) : (
        withheldReason('distancePotential', d)
      ),
    },
    {
      label: 'Consistency',
      score: c.score,
      sub: (
        <>
          {c.iqr !== null ? `IQR ${decimal.format(c.iqr)} m` : null}
          {c.iqr !== null && c.score === null ? ' · ' : null}
          {c.score === null ? withheldReason('consistency', c) : null}
        </>
      ),
    },
    {
      label: 'Direction',
      score: dir.score,
      sub: directionSub,
    },
    {
      label: 'Reliability',
      score: rel.score,
      sub: (
        <>
          {rel.mishitShare !== null ? `${percent.format(rel.mishitShare)} mishits` : null}
          {rel.mishitShare !== null && rel.score === null ? ' · ' : null}
          {rel.score === null ? withheldReason('reliability', rel) : null}
        </>
      ),
    },
  ];
  const meta = (cat: CategoryRating) =>
    `${cat.n} shots · ${cat.visits} ${cat.visits === 1 ? 'visit' : 'visits'} · ${EVIDENCE_LABEL[cat.evidence] ?? cat.evidence}`;
  return (
    <div className="rating-breakdown">
      <div className="rating-head">
        <span className="ds-field-label">
          Rating breakdown
          <HelpPopover label="Rating breakdown: filters, sample sizes, evidence and uncertainty">
            {filtered && canonical && (
              <p>
                Filtered view ({filterViewLabel(filtered)}): a display-only diagnostic over the
                selected shots — the overall rating and goals are unchanged; all-shots overall{' '}
                {scoreText(canonical.composite.value)}. Reliability is kept from all shots in the
                window, so hiding mishits cannot make it look perfect.
              </p>
            )}
            <p>
              Weakest category evidence: {EVIDENCE_LABEL[weakest ?? 'none'] ?? weakest}.{' '}
              {weakest === 'early' && (
                <>An early estimate rests on a small sample — treat it as indicative, not validated. </>
              )}
              Ratings use the fixed {BASES[RATING_BASIS].label} rating basis ({RATINGS_VERSION}) —
              changing the display basis never changes them.
            </p>
            <p>Distance — {meta(d)}{d.p80 !== null && <> · P80 {decimal.format(d.p80)} m</>}{d.reference && <> · reference: {REFERENCE_LABEL[d.reference.type]} {decimal.format(d.reference.valueM)} m{d.reference.statistic && d.reference.statistic !== 'other' ? ` (${statisticLabels[d.reference.statistic]})` : ''}{d.reference.match === 'family' ? ' · family-level basis' : ''}{d.reference.recordedOn ? ` · recorded ${d.reference.recordedOn}` : ''}</>}{!d.reference && d.p80 !== null && <> · no compatible reference</>}{d.reference?.type === 'automatic-goal' && <> · goal {automaticGoalDescription(d.automatic)}</>}{withheldDetail('distancePotential', d) && <> · withheld: {withheldDetail('distancePotential', d)}</>}{d.independent && <> · post-decision attainment: P80 {d.independent.p80 === null ? '—' : decimal.format(d.independent.p80)} m over {d.independent.n} carries in {d.independent.visits} {d.independent.visits === 1 ? 'visit' : 'visits'} dated after the recorded decision → {scoreText(d.independent.score)} vs goal {d.independent.goalM} m ({d.independent.overlap === 'provenance-unavailable' ? 'the ledger records direct calibration evidence only. Influence from the bag fit cannot be verified' : 'independent of recorded calibration evidence'}); display-only, not part of the composite</>}</p>
            <p>Consistency — {meta(c)}{c.iqr !== null && c.median !== null && <> · {percent.format(c.relIqr ?? 0)} of median {decimal.format(c.median)} m</>}{withheldDetail('consistency', c) && <> · withheld: {withheldDetail('consistency', c)}</>}</p>
            <p>
              Direction — {meta(dir)}
              {dir.measurementBasis === 'lateral' && <> · P80 offline {dir.relLatP80 === null ? '—' : percent.format(dir.relLatP80)} of carry</>}
              {dir.measurementBasis === 'lateral' && dir.corridorSuccess !== null && <> · corridor success {percent.format(dir.corridorSuccess)}</>}
              {dir.measurementBasis === 'launch' && <> · launch-direction score {scoreText(dir.launchScore)} (display only, not in the composite){dir.launchP80Deg !== null ? <> · launch P80 {decimal.format(dir.launchP80Deg)}°</> : null}</>}
              {withheldDetail('directionalControl', dir) && <> · withheld: {withheldDetail('directionalControl', dir)}</>}
            </p>
            <p>
              Reliability — {meta(rel)}
              {rel.mishitShare !== null && <> · mishit {percent.format(rel.mishitShare)}{filtered ? ' · from all shots in the window' : ''} · {rel.assessed} assessed{rel.unassessed ? `, ${rel.unassessed} unassessed` : ''}</>}
              {rel.wilson && <> · Wilson 95% {percent.format(rel.wilson[0])}–{percent.format(rel.wilson[1])} (sampling only)</>}
              {rel.sensitivity && rel.sensitivity.allUnassessedMishit !== rel.sensitivity.allUnassessedClean && <> · if unassessed were mishits: down to {scoreText(rel.sensitivity.allUnassessedMishit)}</>}
              {withheldDetail('reliability', rel) && <> · withheld: {withheldDetail('reliability', rel)}</>}
            </p>
            <p>
              How this rating is calculated: designed performance index ({RATINGS_VERSION}), not a
              validated skill measure. Weights: distance {RATING_WEIGHTS.distancePotential * 100}%,
              consistency {RATING_WEIGHTS.consistency * 100}%, direction{' '}
              {RATING_WEIGHTS.directionalControl * 100}%, reliability{' '}
              {RATING_WEIGHTS.reliability * 100}%. Distance = min(100, 100 × P80 ÷ reference);
              consistency uses a logarithmic curve with provisional role-based anchors, direction
              uses provisional role-based anchors on relative spread; reliability = 100 × (1 −
              mishit share). Computed on the fixed {RATING_BASIS} rating basis — changing the
              display basis never changes ratings or classification. Range-ball and premium
              measurements are never pooled. Anchors are provisional product constants, not
              population benchmarks. Sample sufficiency is shown as evidence strength, not
              statistical validation.
              {filtered && (
                <>
                  {' '}The filtered composite shown in the ring is a display-only diagnostic over
                  the selected shots — it is never stored and never used for goals, historical
                  progress or practice recommendations; those always use the canonical overall
                  rating.
                </>
              )}
            </p>
          </HelpPopover>
        </span>
        {/* The overall score itself is shown in the score ring beside this
            breakdown, so it is not duplicated here; the provisional pill stays
            as the visible coverage indicator. */}
        {shown.composite.provisional && (
          <p className="rating-overall" data-band={scoreBand(shown.composite.value)}>
            <span className="pill">provisional · {shown.composite.coverage}/4 categories</span>
          </p>
        )}
      </div>
      {rows.map((row) => (
        <ScoreBar
          key={row.label}
          label={row.label}
          score={row.score}
          sub={
            <>
              {row.sub}
              {noReference && referenceHref && row.label === 'Distance' && (
                <>
                  {' · '}
                  <a className="text-button" href={referenceHref}>
                    set a personal reference
                  </a>
                </>
              )}
            </>
          }
        />
      ))}
      {/* The early-estimate disclaimer text lives in the info popover above;
          the badge stays as the permanent visual uncertainty indicator. */}
      {weakest === 'early' && (
        <p className="context">
          <Badge early>early estimate</Badge>
        </p>
      )}
    </div>
  );
}
