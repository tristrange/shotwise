import { GAP_THRESHOLDS } from '../domain/analytics';
import { type GappingRow, gapPairs } from './gappingData';
import { Badge, Card, HelpPopover, SectionHeader } from './ds';

const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function flagText(flag: GappingRow['flag']) {
  return flag === 'small'
    ? 'small median gap'
    : flag === 'reversed'
      ? 'medians reversed'
      : flag === 'large'
        ? 'large gap'
        : null;
}

function flagTone(flag: GappingRow['flag']): 'warn' | 'neg' | 'brand' | null {
  return flag === 'small'
    ? 'warn'
    : flag === 'reversed'
      ? 'neg'
      : flag === 'large'
        ? 'brand'
        : null;
}

/**
 * Concise adjacent-club gap comparison: one row per neighbouring pair, a bar
 * scaled to the largest gap in the bag and the approved domain flags (small /
 * large / reversed). No new thresholds are introduced here — the flags come
 * straight from `clubGaps` — and overlap is shown as information only.
 */
export function AdjacentGaps({ rows }: { rows: readonly GappingRow[] }) {
  const pairs = gapPairs(rows);
  // Scale bars to the largest absolute gap; a missing gap (null) draws no bar
  // and a true zero draws none either — only the signed value tells them apart.
  const measured = pairs.flatMap((p) => (p.gap === null ? [] : [Math.abs(p.gap)]));
  const maxAbs = Math.max(...measured, 1);
  return (
    <Card className="adjacent-gaps">
      <SectionHeader
        title="Adjacent club gaps"
        sub="Selected median gap · longer club minus shorter"
        aside={
          <HelpPopover label="How gaps and flags are calculated">
            <p>
              The gap is the median carry of the club above minus this club's
              median, from the selected cohort on the selected measurement
              basis. Flags appear only when both clubs have at least{' '}
              {GAP_THRESHOLDS.minSamples} measured band shots in the window: a
              negative gap means the medians are reversed, up to{' '}
              {GAP_THRESHOLDS.smallM} m is a small median gap, and above{' '}
              {GAP_THRESHOLDS.largeM} m a large gap. Sample-limited pairs show
              the gap without a flag.
            </p>
            <p>
              Note that a single large session can still flag a pair — the
              flags need sample size, not multiple dates. The
              comparable-visits-on-multiple-dates guarantee applies to the
              practice recommendations in Practice insights, not to these
              gap flags.
            </p>
            <p>
              Matched gaps compare each club’s median and P80 on the same
              eligible full swings, excluding assessed mishits. The two clubs
              may come from different visits or equipment. These gaps do not
              depend on contact filters or change the flags.
            </p>
            <p>
              Overlap is information, not a verdict: Shotwise never recommends
              removing equipment based solely on distance overlap.
            </p>
          </HelpPopover>
        }
      />
      {pairs.length === 0 ? (
        <p className="context">
          Add a second club with comparable shots to see adjacent gaps.
        </p>
      ) : (
        <ul className="gap-pair-list" aria-label="Adjacent club gaps">
          {pairs.map((pair) => {
            const text = flagText(pair.flag);
            const width =
              pair.gap === null || pair.gap === 0
                ? 0
                : (Math.abs(pair.gap) / maxAbs) * 100;
            return (
              <li key={`${pair.upper}->${pair.lower}`}>
                <span className="gap-pair-clubs">
                  {pair.upper} → {pair.lower}
                </span>
                <span className="gap-pair-track" aria-hidden="true">
                  {width > 0 && (
                    <span
                      className={`gap-pair-fill${pair.flag ? ` ${pair.flag}` : ''}`}
                      style={{ width: `${width}%` }}
                    />
                  )}
                </span>
                <span className="gap-pair-value">
                  {pair.gap === null
                    ? '—'
                    : `${pair.gap >= 0 ? '+' : '−'}${decimal.format(Math.abs(pair.gap))} m`}
                </span>
                {/* Fixed-width flag slot keeps every track the same width,
                    whether or not this row carries a badge. */}
                <span className="gap-pair-flag">
                  {text && (
                    <Badge tone={flagTone(pair.flag) ?? 'neutral'}>{text}</Badge>
                  )}
                  {!pair.bothReliable && <span className="pill">Sample limited</span>}
                </span>
                {pair.matched && (
                  <span className="gap-matched">
                    Matched median {decimal.format(pair.matched.median)} m · P80 {decimal.format(pair.matched.p80)} m
                    {' · '}n = {pair.matched.upperN} / {pair.matched.lowerN}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
