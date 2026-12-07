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
import { HelpPopover, Disclosure, Badge } from '../ds';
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
 * Four-category rating breakdown (ADR-0005): concise bars, numbers and a
 * one-line measurement each; a withheld category names the actual reason it
 * is missing. Sample counts, visit counts, evidence levels, uncertainty
 * intervals and reference metadata live behind the contextual help popover —
 * dense evidence stays available without repetitive text.
 * Keeps the legacy rating-breakdown/rating-row classes for existing tests.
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
  // No relative lateral figure exists without a median carry, so a withheld
  // lateral score with no P80 just names the reason.
  const directionSub: ReactNode =
    dir.measurementBasis === 'lateral'
      ? dir.score === null && dir.relLatP80 === null
        ? withheldReason('directionalControl', dir)
        : (
          <>
            P80 offline {dir.relLatP80 === null ? '—' : percent.format(dir.relLatP80)} of carry
            {dir.score === null && <> · {withheldReason('directionalControl', dir)}</>}
          </>
        )
      : dir.measurementBasis === 'launch'
        ? (
          <>
            launch-only view (
            <span className="score-inline" data-band={scoreBand(dir.launchScore)}>
              {scoreText(dir.launchScore)}
            </span>
            ), not in the composite · {withheldReason('directionalControl', dir)}
          </>
        )
        : withheldReason('directionalControl', dir);
  const rows: { label: string; score: number | null; sub: ReactNode }[] = [
    {
      label: 'Distance',
      score: d.score,
      sub: d.p80 !== null ? (
        <>
          P80 {decimal.format(d.p80)} m
          {d.reference
            ? ` vs ${REFERENCE_LABEL[d.reference.type]} ${decimal.format(d.reference.valueM)} m`
            : ` · ${automaticGoalUnavailable(d.automatic).toLowerCase()}`}
          {d.reference?.type === 'automatic-goal' && ` · ${automaticGoalDescription(d.automatic)}`}
          {d.independent && (
            <>
              {' · since goal decision: P80 '}
              {d.independent.p80 === null ? '—' : decimal.format(d.independent.p80) + ' m'}
              {` (n=${d.independent.n}) → `}
              {scoreText(d.independent.score)}% of {d.independent.goalM} m automatic goal
              {d.independent.overlap === 'provenance-unavailable'
                ? ' · bag-fit provenance unavailable'
                : ' · independent'}
            </>
          )}
        </>
      ) : (
        withheldReason('distancePotential', d)
      ),
    },
    {
      label: 'Consistency',
      score: c.score,
      sub: (
        <>
          {c.iqr !== null && c.median !== null
            ? `IQR ${decimal.format(c.iqr)} m · ${percent.format(c.relIqr ?? 0)} of median ${decimal.format(c.median)} m`
            : null}
          {c.iqr !== null && c.median !== null && c.score === null ? ' · ' : null}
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
          {rel.mishitShare !== null ? `mishit ${percent.format(rel.mishitShare)}` : null}
          {filtered && rel.mishitShare !== null ? ' · from all shots in the window' : null}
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
      <p className="rating-overall" data-band={scoreBand(shown.composite.value)}>
        Overall <strong>{scoreText(shown.composite.value)}</strong>
        {filtered && <span className="pill"> filtered view · {filterViewLabel(filtered)}</span>}
        {canonical && (
          <span className="context">
            {' '}· all-shots overall {scoreText(canonical.composite.value)}
          </span>
        )}
        {shown.composite.provisional && (
          <span className="pill"> provisional · {shown.composite.coverage}/4 categories</span>
        )}
        {!shown.composite.provisional && shown.composite.value !== null && !filtered && (
          <span className="context"> · all four categories</span>
        )}
        {filtered && (
          <span className="context">
            {' '}— selected shots only; reliability kept from all shots in the window; overall rating
            and goals unchanged
          </span>
        )}
        <HelpPopover label="Sample sizes, evidence and uncertainty behind these scores">
          <p>
            Weakest category evidence: {EVIDENCE_LABEL[weakest ?? 'none'] ?? weakest}.{' '}
            Ratings use the fixed {RATING_BASIS} rating basis ({RATINGS_VERSION}) — changing
            the display basis never changes them.
          </p>
          <p>Distance — {meta(d)}{d.reference && <> · reference: {REFERENCE_LABEL[d.reference.type]} {decimal.format(d.reference.valueM)} m{d.reference.statistic && d.reference.statistic !== 'other' ? ` (${statisticLabels[d.reference.statistic]})` : ''}{d.reference.match === 'family' ? ' · family-level basis' : ''}{d.reference.recordedOn ? ` · recorded ${d.reference.recordedOn}` : ''}</>}{!d.reference && d.p80 !== null && <> · no compatible reference</>}{withheldDetail('distancePotential', d) && <> · withheld: {withheldDetail('distancePotential', d)}</>}{d.independent && <> · post-decision attainment: P80 {d.independent.p80 === null ? '—' : decimal.format(d.independent.p80)} m over {d.independent.n} carries in {d.independent.visits} {d.independent.visits === 1 ? 'visit' : 'visits'} dated after the recorded decision → {scoreText(d.independent.score)} vs goal {d.independent.goalM} m ({d.independent.overlap === 'provenance-unavailable' ? 'the ledger records direct calibration evidence only. Influence from the bag fit cannot be verified' : 'independent of recorded calibration evidence'}); display-only, not part of the composite</>}</p>
          <p>Consistency — {meta(c)}{withheldDetail('consistency', c) && <> · withheld: {withheldDetail('consistency', c)}</>}</p>
          <p>
            Direction — {meta(dir)}
            {dir.measurementBasis === 'lateral' && dir.corridorSuccess !== null && <> · corridor success {percent.format(dir.corridorSuccess)}</>}
            {dir.measurementBasis === 'launch' && dir.launchP80Deg !== null && <> · launch P80 {decimal.format(dir.launchP80Deg)}° (display only)</>}
            {withheldDetail('directionalControl', dir) && <> · withheld: {withheldDetail('directionalControl', dir)}</>}
          </p>
          <p>
            Reliability — {meta(rel)}
            {rel.mishitShare !== null && <> · {rel.assessed} assessed{rel.unassessed ? `, ${rel.unassessed} unassessed` : ''}</>}
            {rel.wilson && <> · Wilson 95% {percent.format(rel.wilson[0])}–{percent.format(rel.wilson[1])} (sampling only)</>}
            {rel.sensitivity && rel.sensitivity.allUnassessedMishit !== rel.sensitivity.allUnassessedClean && <> · if unassessed were mishits: down to {scoreText(rel.sensitivity.allUnassessedMishit)}</>}
            {withheldDetail('reliability', rel) && <> · withheld: {withheldDetail('reliability', rel)}</>}
          </p>
        </HelpPopover>
      </p>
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
      {weakest === 'early' && (
        <p className="context">
          <Badge early>early estimate</Badge> small sample — treat as indicative, not validated.
        </p>
      )}
      <Disclosure summary="How this rating is calculated">
        <p className="context">
          Designed performance index ({RATINGS_VERSION}), not a validated skill measure. Weights:
          distance {RATING_WEIGHTS.distancePotential * 100}%, consistency{' '}
          {RATING_WEIGHTS.consistency * 100}%, direction {RATING_WEIGHTS.directionalControl * 100}%,
          reliability {RATING_WEIGHTS.reliability * 100}%. Distance = min(100, 100 × P80 ÷ reference);
          consistency uses a logarithmic curve with provisional role-based anchors, direction uses provisional role-based anchors on relative spread; reliability =
          100 × (1 − mishit share). Computed on the fixed {RATING_BASIS} rating basis — changing the
          display basis never changes ratings or classification. Range-ball and premium measurements
          are never pooled. Anchors are provisional product constants, not population benchmarks.
          Sample sufficiency is shown as evidence strength, not statistical validation.
          {filtered && (
            <>
              {' '}The filtered composite above is a display-only diagnostic over the selected shots —
              it is never stored and never used for goals, historical progress or practice
              recommendations; those always use the canonical overall rating.
            </>
          )}
        </p>
      </Disclosure>
    </div>
  );
}
