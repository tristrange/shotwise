import { useMemo } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Disclosure, Slider } from '../components/ds';
import {
  type Approach,
  type Candidate,
  type Frequencies,
  type Outcome,
} from '../domain/caddie/approach';
import {
  compareStrategies,
  lateralAimOffset,
  severeFrequency,
  visitSensitivity,
} from '../domain/caddie/strategy';
import type { AvailableLandingModel } from '../domain/caddie/prediction';
import { type Point } from '../domain/caddie/geometry';
import { DEMO_CLUBS } from './scenario';

export const outcomeLabels: Record<Outcome, string> = {
  green: 'Green',
  bunker: 'Bunker',
  water: 'Water',
  other: 'Other',
  unknown: 'Unknown',
  'out-of-bounds': 'OB',
};
export const percent = (value: number) =>
  value > 0 && value < 0.005 ? '<1%' : `${Math.round(100 * value)}%`;
export const formatMetres = (value: number) => `${Math.round(value)} m`;
const aimNumber = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
export const offsetLabel = (value: number) =>
  Math.abs(value) < 0.005
    ? 'Centre'
    : `${aimNumber.format(Math.abs(value))} m ${value < 0 ? 'left' : 'right'}`;
const clubLabel = (id: string) =>
  DEMO_CLUBS.find((club) => club.id === id)?.label ?? id;

export function LandingTotals({
  frequencies,
  outcomes,
}: {
  frequencies: Frequencies;
  outcomes: readonly Outcome[];
}) {
  return (
    <div
      className="landing-totals"
      style={{
        gridTemplateColumns: `repeat(${outcomes.length}, minmax(0, 1fr))`,
      }}
      aria-label="Landing frequencies"
    >
      {outcomes.map((outcome) => (
        <div key={outcome} className={`landing-total outcome-${outcome}`}>
          <span>
            <i />
            {outcomeLabels[outcome]}
          </span>
          <strong data-testid={`frequency-${outcome}`}>
            {percent(frequencies[outcome])}
          </strong>
        </div>
      ))}
    </div>
  );
}

function OutcomeBar({
  frequencies,
  outcomes,
}: {
  frequencies: Frequencies;
  outcomes: readonly Outcome[];
}) {
  return (
    <div
      className="outcome-bar"
      role="img"
      aria-label={outcomes
        .map((key) => `${outcomeLabels[key]} ${percent(frequencies[key])}`)
        .join(', ')}
    >
      {outcomes.map((outcome) => (
        <span
          key={outcome}
          className={`outcome-${outcome}`}
          style={{ flexBasis: `${frequencies[outcome] * 100}%` }}
        />
      ))}
    </div>
  );
}

function Sensitivity({
  hole,
  models,
  aims,
  action,
  preference,
}: {
  hole: Approach;
  models: readonly AvailableLandingModel[];
  aims: readonly Point[];
  action: Candidate;
  preference: number;
}) {
  const sensitivity = useMemo(
    () => visitSensitivity(hole, models, aims, action, preference),
    [hole, models, aims, action, preference],
  );
  if (sensitivity.kind === 'withheld')
    return (
      <p>
        Too few comparable dates or pairs to omit a date and retain a fit for
        each club.
      </p>
    );
  const { omissions } = sensitivity;
  const green = omissions.map(({ fixedAction }) => fixedAction.green);
  const severe = omissions.map(({ fixedAction }) =>
    severeFrequency({ frequencies: fixedAction }),
  );
  const range = (values: number[]) =>
    `${percent(Math.min(...values))}–${percent(Math.max(...values))}`;
  const changed = omissions.filter(
    ({ recommended }) =>
      recommended.clubId !== action.clubId ||
      Math.hypot(
        recommended.aim.x - action.aim.x,
        recommended.aim.y - action.aim.y,
      ) > 3,
  ).length;
  return (
    <>
      <dl className="sensitivity-grid">
        <div>
          <dt>Green</dt>
          <dd>{range(green)}</dd>
        </div>
        <div>
          <dt>Mapped severe</dt>
          <dd>{range(severe)}</dd>
        </div>
        <div>
          <dt>Strategy changed</dt>
          <dd>
            {changed}/{omissions.length}
          </dd>
        </div>
      </dl>
      <p>
        Each run leaves out one date. The ranges use the selected shot. A
        strategy change means a different club or an aim over 3 m away. These
        are sensitivity ranges.
      </p>
    </>
  );
}

export function StrategyPanel({
  hole,
  models,
  aims,
  comparison,
  preference,
  onPreference,
  onAction,
  clubId,
  aim,
  outcomes,
}: {
  hole: Approach;
  models: readonly AvailableLandingModel[];
  aims: readonly Point[];
  comparison: NonNullable<ReturnType<typeof compareStrategies>>;
  preference: number;
  onPreference: (value: number) => void;
  onAction: (action: Candidate) => void;
  clubId: string;
  aim: Point;
  outcomes: readonly Outcome[];
}) {
  const { recommended, alternatives, exposureLimit, unknownLimit, constraints } =
    comparison;
  const options = [
    { label: 'Suggested', action: recommended },
    ...alternatives,
  ];
  const riskLabel =
    preference === 0
      ? 'Aggressive'
      : preference === 100
        ? 'Conservative'
        : preference === 50
          ? 'Balanced'
          : `${preference}%`;
  return (
    <section
      className="caddie-card control-card strategy-panel"
      aria-labelledby="strategy-title"
    >
      <div className="strategy-heading">
        <h2 id="strategy-title">Strategy</h2>
        <span>
          {percent(exposureLimit)} mapped severe limit · {percent(unknownLimit)}{' '}
          unknown limit
        </span>
      </div>
      {constraints.violated.length > 0 && (
        <p className="notice" role="alert" data-testid="constraint-fallback">
          Risk fallback at this preference: no action satisfies both limits.
          The suggested action respects the severe-hazard limit but{' '}
          {constraints.violated.includes('unknown-terrain limit') &&
            `violates the unknown-terrain limit (${percent(unknownLimit)} limit, suggested action has ${percent(recommended.frequencies.unknown)} unknown)`}
          {constraints.violated.includes('severe-hazard limit') &&
            `violates the severe-hazard limit (${percent(exposureLimit)} limit, suggested action has ${percent(severeFrequency(recommended))} severe)`}
          . The fallback is shown explicitly rather than presenting both limits
          as satisfied.
        </p>
      )}
      <Slider
        label="Risk preference"
        value={preference}
        min={0}
        max={100}
        step={25}
        onChange={onPreference}
        format={() => riskLabel}
      />
      <div className="risk-endpoints">
        <span>Aggressive</span>
        <span>Conservative</span>
      </div>
      <div className="strategy-options">
        {options.map(({ label, action }) => {
          const aimLabel = offsetLabel(lateralAimOffset(hole, action.aim));
          const active =
            clubId === action.clubId &&
            Math.hypot(aim.x - action.aim.x, aim.y - action.aim.y) < 0.01;
          return (
            <button
              type="button"
              className="strategy-option"
              key={label}
              aria-pressed={active}
              onClick={() => onAction(action)}
            >
              <span className="strategy-option-heading">
                <span>{label}</span>
                <span>
                  {clubLabel(action.clubId)} · {aimLabel}{' '}
                  <ArrowUpRight size={14} aria-hidden />
                </span>
              </span>
              <OutcomeBar
                frequencies={action.frequencies}
                outcomes={outcomes}
              />
              <span className="strategy-option-metrics">
                <span>{percent(action.frequencies.green)} green</span>
                <span>
                  {severeFrequency(action) === 0
                    ? '0 severe observed'
                    : `${percent(severeFrequency(action))} severe`}
                </span>
                <span>{formatMetres(action.meanDistanceM)} avg</span>
              </span>
            </button>
          );
        })}
      </div>
      <Disclosure
        className="caddie-details"
        summary={`Evidence · ${recommended.evidence.used} pairs / ${recommended.evidence.qualifyingVisits} visits`}
      >
        <p>
          The preference caps observed water and mapped OB, and caps landings
          in unmapped terrain so a conservative strategy cannot shift risk into
          areas the extract does not cover. An observed zero gives no guarantee
          of future safety.
        </p>
        <Sensitivity
          hole={hole}
          models={models}
          aims={aims}
          action={recommended}
          preference={preference}
        />
        <p>
          First landings only. Finite shot samples, map gaps and unvalidated
          range-to-course transfer limit interpretation.
        </p>
      </Disclosure>
    </section>
  );
}
