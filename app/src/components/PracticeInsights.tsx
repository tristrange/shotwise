import { useMemo } from 'react';
import { currentSnapshotForSession } from '../data/weatherService';
import {
  practiceInstruction,
  practiceObjectives,
  spreadTarget,
} from '../domain/practiceObjectives';
import { Badge } from './ds';
import '../styles/practice-insights.css';
import { z } from 'zod';
import {
  practiceInsights,
  type AnalysisSettings,
  type PracticeEvidence,
  type PracticeInsight,
} from '../domain/analytics';
import {
  BASES,
  basisSchema,
  localToday,
  reviewSchema,
  type Dataset,
} from '../domain/model';
import { sessionHref } from './SessionRecap';

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const linkSettings = z.object({
  basis: basisSchema,
  mode: z.enum(['recent', 'all']),
  intent: reviewSchema.shape.intent.or(z.literal('all')),
  contact: z.enum(['all', 'typical', 'strong']),
  hide: z.enum(['true', 'false']),
});

function practiceHref(
  id: string,
  sessionId: string,
  settings: AnalysisSettings,
) {
  const { basis, mode, intent, contact, hideLikelyMishits } = settings;
  const query = new URLSearchParams({
    practice: id,
    basis,
    mode,
    intent,
    contact,
    hide: String(hideLikelyMishits ?? false),
  });
  return `${sessionHref(sessionId)}?${query}`;
}

export function resolvePracticeEvidence(
  data: Dataset,
  sessionId: string,
  params: URLSearchParams,
) {
  const parsed = linkSettings.safeParse(Object.fromEntries(params));
  if (!parsed.success) return;
  const { basis, hide, ...filters } = parsed.data;
  if (params.get('practice') === 'carry-objective') {
    const club = params.get('club');
    const objective = practiceObjectives(data, basis, localToday()).find(
      (o) => o.club === club,
    );
    if (!objective) return;
    const sample = [...objective.baseline, ...objective.followup].find(
      (v) => v.session.id === sessionId,
    );
    if (!sample) return;
    return {
      sessionId,
      shotIds: sample.shotIds,
      key: BASES[basis].carry,
      context: objective.club + ' · Full swings · ' + BASES[basis].label,
    };
  }
  const insight = practiceInsights(data, basis, {
    ...filters,
    hideLikelyMishits: hide === 'true',
    today: localToday(),
  }).find(({ id }) => id === params.get('practice'));
  const sample = insight?.evidence.find(
    ({ session }) => session.id === sessionId,
  );
  if (!sample) return;
  return {
    sessionId,
    shotIds: sample.shotIds,
    key: sample.key,
    context: `${title(sample)} · ${visitLabel(sample)} · ${sample.kind === 'direction' ? 'Recorded curve' : BASES[basis].label}`,
  };
}

function title(sample: PracticeEvidence) {
  switch (sample.kind) {
    case 'gapping':
      return `${sample.longer.club} and ${sample.shorter.club} · ${sample.gap < 0 ? 'Reversed median gap' : 'Small median gap'}`;
    case 'inconsistency':
      return `${sample.carry.club} · Wide carry spread`;
    case 'direction':
      return `${sample.club} · Repeated ${sample.side} curve`;
  }
}

function task(sample: PracticeEvidence) {
  switch (sample.kind) {
    case 'gapping':
      return `Alternate ${sample.longer.club} and ${sample.shorter.club} at the same aim line and compare their median carries.`;
    case 'inconsistency':
      return `Hit a set of ${sample.carry.club} shots to one target with the same setup and record the carry spread.`;
    case 'direction':
      return `Hit a set of ${sample.club} shots along one aim line and tally how many bend ${sample.side}.`;
  }
}

function coverage({
  shotIds,
  missing,
}: {
  shotIds: string[];
  missing: number;
}) {
  return missing
    ? `${shotIds.length} measured, ${missing} missing`
    : `${shotIds.length} measured`;
}

function measurements(sample: PracticeEvidence) {
  switch (sample.kind) {
    case 'gapping': {
      const { longer, shorter } = sample;
      return `${longer.club} median ${number.format(longer.median)} m (${coverage(longer)}), ${shorter.club} median ${number.format(shorter.median)} m (${coverage(shorter)})`;
    }
    case 'inconsistency':
      return `Middle half spans ${number.format(sample.carry.iqr)} m around a median of ${number.format(sample.carry.median)} m (${coverage(sample.carry)})`;
    case 'direction':
      return `${sample.count} of ${sample.shotIds.length} measured curves bend ${sample.side}${sample.missing ? ` (${sample.missing} missing)` : ''}`;
  }
}

function visitLabel({ session }: PracticeEvidence) {
  return session.time
    ? `${session.date} at ${session.time.slice(0, 5)}`
    : session.date;
}

function PracticeAction({
  insight,
  settings,
}: {
  insight: PracticeInsight;
  settings: AnalysisSettings;
}) {
  const [latest, ...others] = insight.evidence;
  return (
    <li className="insight">
      <h3>{title(latest)}</h3>
      <p>{task(latest)}</p>
      <p className="insight-context">
        {insight.dates} dates · {insight.shots} measured shots
        {latest.session.venue && ` · ${latest.session.venue}`}
      </p>
      <p>
        {visitLabel(latest)} · {measurements(latest)}.
      </p>
      {insight.improving && (
        <p>Two newer comparable dates cleared this threshold.</p>
      )}
      <a href={practiceHref(insight.id, latest.session.id, settings)}>
        View latest supporting shots
      </a>
      <details>
        <summary>Other supporting visits</summary>
        <ul>
          {others.map((sample) => (
            <li key={sample.session.id}>
              {visitLabel(sample)} · {measurements(sample)}.{' '}
              <a href={practiceHref(insight.id, sample.session.id, settings)}>
                View supporting shots
              </a>
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

type Props = { data: Dataset; settings: AnalysisSettings };

function CarryObjective({
  objective: o,
  settings,
  data,
}: Props & { objective: ReturnType<typeof practiceObjectives>[number] }) {
  const evidence = [...o.baseline, ...o.followup];
  const latest = evidence.at(-1)!;
  const weather = evidence.map((v) =>
    currentSnapshotForSession(data, v.session),
  );
  function range(key: 'temperatureC' | 'windSpeedMs') {
    const values = weather.map((w) => w?.[key]).filter((x) => x != null);
    return Math.max(...values) - Math.min(...values);
  }
  const differs = range('temperatureC') > 8 || range('windSpeedMs') > 3;
  const target = spreadTarget * 100;
  const percent = (ratio: number) =>
    ratio > spreadTarget && ratio * 100 < target + 0.05
      ? '>25'
      : number.format(ratio * 100);
  // Track scale in percent-of-median: always spans the 25% marker and pads
  // past the latest ratio so the fill never clips.
  const scaleMax = Math.max(2 * target, latest.ratio * 100 * 1.15);
  const latestPct = latest.ratio * 100;
  const latestWeather = weather.at(-1);
  const conditions = [
    latestWeather?.temperatureC != null
      ? number.format(latestWeather.temperatureC) + ' °C'
      : null,
    latestWeather?.windSpeedMs != null
      ? number.format(latestWeather.windSpeedMs) + ' m/s wind'
      : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <li className="insight pi-objective">
      <div className="pi-head">
        <h3>{o.club} · Carry spread</h3>
        <Badge tone={o.met ? 'pos' : 'brand'}>
          {o.met ? 'Completed' : 'Active'}
        </Badge>
      </div>
      <div
        className="pi-bar"
        role="meter"
        aria-label={`${o.club} carry spread vs ${target}% target`}
        aria-valuemin={0}
        aria-valuemax={scaleMax}
        aria-valuenow={latestPct}
        aria-valuetext={`${percent(latest.ratio)}% of median carry, target ≤${target}%`}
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
        <strong>{percent(latest.ratio)}% of median</strong> · Aim for ≤{target}%
      </p>
      {!o.met && <p>{practiceInstruction(o)}</p>}
      <p>
        <strong>{o.status}</strong>
        {o.narrower ? ' · Narrower spread' : ''}
      </p>
      {differs && (
        <p className="insight-context">
          Conditions differed · context only
          {conditions && ' · Latest conditions · ' + conditions}
        </p>
      )}
      <details className="pi-evidence">
        <summary>
          Evidence · {evidence.length} visits · {BASES[settings.basis].label}
        </summary>
        <p>
          Middle 50% of carries (IQR) ÷ median. Provisional practice target,
          including full-swing mishits. The 60-day reliability set is
          independent of the window, intent, contact and mishit filters.
          Changing venue, equipment or recorded target starts a separate series.
        </p>
        <p className="insight-context">
          Derived checkpoint {o.checkpoint} ·{' '}
          {o.equipment ?? 'Equipment unverified'} ·{' '}
          {latest.session.venue || 'Venue unverified'} ·{' '}
          {o.target === null
            ? 'No recorded target'
            : o.target === 0
              ? 'Target recorded as zero'
              : o.target + ' m target'}
        </p>
        <ul>
          {evidence.map((v, i) => {
            const w = weather[i];
            const params = new URLSearchParams({ club: o.club });
            const link =
              practiceHref('carry-objective', v.session.id, settings) +
              '&' +
              params;
            return (
              <li key={v.session.id}>
                <a href={link}>
                  {v.session.date}
                  {v.session.time
                    ? ' · ' + v.session.time.slice(0, 5)
                    : ''} · {v.shotIds.length} shots
                </a>
                {v.missing > 0 && ' · ' + v.missing + ' unavailable'}
                <div>
                  {number.format(v.iqr)} m / {number.format(v.median)} m ·{' '}
                  {percent(v.ratio)}%
                </div>
                {differs && w && (
                  <div>
                    {[
                      w.temperatureC != null
                        ? number.format(w.temperatureC) + ' °C'
                        : null,
                      w.windSpeedMs != null
                        ? number.format(w.windSpeedMs) + ' m/s wind'
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </details>
    </li>
  );
}

function NextPractice({ data, settings }: Props) {
  const today = localToday();
  const objectives = useMemo(
    () => practiceObjectives(data, settings.basis, today),
    [data, settings.basis, today],
  );
  return (
    <section
      className="panel practice-insights"
      aria-labelledby="practice-insights"
    >
      <div className="panel-heading">
        <h2 id="practice-insights">Next practice</h2>
        <a href="#gapping">Gapping insights</a>
      </div>
      {objectives.length ? (
        <ol className="insight-list">
          {objectives.map((o) => (
            <CarryObjective
              key={o.key}
              objective={o}
              settings={settings}
              data={data}
            />
          ))}
        </ol>
      ) : (
        <p>
          No recurring practice patterns yet. Carry spread needs 10 full swings
          on each of two comparable dates in 60 days.
        </p>
      )}
    </section>
  );
}

export function PracticeInsights({
  data,
  settings,
  overview = false,
}: {
  data: Dataset;
  settings: AnalysisSettings;
  overview?: boolean;
}) {
  if (overview) return <NextPractice data={data} settings={settings} />;
  const { basis, ...filters } = settings;
  const insights = practiceInsights(data, basis, {
    ...filters,
    today: localToday(),
  });
  const shown = insights;
  return (
    <section
      className="panel practice-insights"
      aria-labelledby="practice-insights"
    >
      <div className="panel-heading">
        <div>
          <h2 id="practice-insights">Practice insights</h2>
          {/* Window, basis and filters are already shown by the controls above
              this panel — the active population is not restated here. */}
        </div>
      </div>
      {shown.length ? (
        <ol className="insight-list">
          {shown.map((insight) => (
            <PracticeAction
              key={insight.id}
              insight={insight}
              settings={settings}
            />
          ))}
        </ol>
      ) : (
        <p>
          No recurring practice patterns yet. Each recommendation needs
          comparable measurements on at least two dates.
        </p>
      )}
    </section>
  );
}
