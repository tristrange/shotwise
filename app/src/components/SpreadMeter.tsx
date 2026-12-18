import { spreadTarget } from '../domain/practiceObjectives';
import '../styles/practice-insights.css';

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const target = spreadTarget * 100;
export const percent = (ratio: number) =>
  ratio > spreadTarget && ratio * 100 < target + 0.05
    ? '>25'
    : number.format(ratio * 100);
export function SpreadMeter({ club, ratio }: { club: string; ratio: number }) {
  // Track scale in percent-of-median: always spans the 25% marker and pads
  // past the latest ratio so the fill never clips.
  const scaleMax = Math.max(2 * target, ratio * 100 * 1.15);
  const latestPct = ratio * 100;
  return (
    <>
      <div
        className="pi-bar"
        role="meter"
        aria-label={`${club} carry spread vs ${target}% target`}
        aria-valuemin={0}
        aria-valuemax={scaleMax}
        aria-valuenow={latestPct}
        aria-valuetext={`${percent(ratio)}% of median carry, target ≤${target}%`}
      >
        <span
          className={`pi-bar-fill${latestPct > target ? ' over' : ''}`}
          style={{ width: `${(latestPct / scaleMax) * 100}%` }}
        />
        <span
          className="pi-bar-target"
          style={{ left: `${(target / scaleMax) * 100}%` }}
        />
      </div>
      <p className="pi-measure">
        <strong>{percent(ratio)}% of median</strong> · Aim for ≤{target}%
      </p>
    </>
  );
}
