import { useEffect, useRef, useState } from 'react';
import type { Dataset } from '../domain/model';
import { currentSnapshotForSession } from '../data/weatherService';
import { CALM_WIND, simulateTrajectory } from '../domain/ballFlight';
import {
  candidateModel,
  retainedSpinRange,
  type InverseStudyResult,
} from '../domain/inverseModel';
import {
  airDensity,
  referenceAirDensityKgM3,
  windComponents,
} from '../domain/environment';
import { findVenue } from '../domain/venues';
import { Badge, Button } from './ds';

type Traj = {
  points: { x: number; z: number }[];
  label: string;
  dashed: boolean;
};
const synthetic = {
  speed: 252,
  angle: 11,
  direction: 0,
  carry: 238,
  apex: 33,
  temp: 2,
  pressure: 1035,
  rh: 90,
  wind: 8,
  from: 270,
  bearing: 270,
  tolerance: 1,
};
type Fields = { [K in keyof typeof synthetic]: number | null };
const labels: Record<keyof Fields, string> = {
  speed: 'Ball speed (kph)',
  angle: 'Launch angle (°)',
  direction: 'Launch direction (°)',
  carry: 'Carry (m)',
  apex: 'Apex (m)',
  temp: 'Temperature (°C)',
  pressure: 'Surface pressure (hPa)',
  rh: 'Humidity (%)',
  wind: 'Wind speed (m/s)',
  from: 'Wind from (°)',
  bearing: 'Shot bearing (°)',
  tolerance: 'Carry tolerance (m)',
};

export function NormalizationLab({ data }: { data: Dataset }) {
  const [id, select] = useState('');
  const sessions = new Map(
    data.sessions.filter((s) => !s.archived).map((s) => [s.id, s]),
  );
  const shots = data.shots.filter(
    (s) => sessions.has(s.sessionId) && s.review.exclusion.kind === 'included',
  );
  const shot = shots.find((s) => s.id === id);
  const session = shot && sessions.get(shot.sessionId);
  const w = session && currentSnapshotForSession(data, session);
  const m = shot?.measurements;
  const fields: Fields = m
    ? {
        speed: m.speedPremium,
        angle: m.launchPremium,
        direction: m.launchDirection,
        carry: m.flatCarryPremium,
        apex: m.apexPremium,
        temp: w?.temperatureC ?? null,
        pressure: w?.surfacePressureHpa ?? null,
        rh: w?.relativeHumidityPct ?? null,
        wind: w?.windSpeedMs ?? null,
        from: w?.windFromDeg ?? null,
        bearing: findVenue(session?.venueId)?.defaultBearingDeg ?? null,
        tolerance: 1,
      }
    : synthetic;
  return (
    <section
      className="ds-card normalization-lab"
      aria-label="Normalization lab"
    >
      <h2>Normalization lab (development-only)</h2>
      <p>Experimental sensitivity only. Raw measurements stay unchanged.</p>
      <label>
        Shot
        <select value={id} onChange={(e) => select(e.target.value)}>
          <option value="">Synthetic / manual</option>
          {shots.map((s) => (
            <option key={s.id} value={s.id}>
              {sessions.get(s.sessionId)?.date} · {s.recordedClub} · Row{' '}
              {s.rowIndex}
            </option>
          ))}
        </select>
      </label>
      {id && (
        <p>
          Premium flat · inspection only. Atmospheric conversion and radial
          versus downrange distance are unresolved.{' '}
          {w ? 'Current weather estimate.' : 'No current weather estimate.'}{' '}
          Bearing is a venue assumption.
        </p>
      )}
      <Scenario
        key={JSON.stringify([id, fields, session?.revision, w?.requestKey])}
        initial={fields}
        imported={!!id}
      />
    </section>
  );
}

function Scenario({
  initial,
  imported,
}: {
  initial: Fields;
  imported: boolean;
}) {
  const [manual, setManual] = useState(!imported);
  const [fields, setFields] = useState(initial);
  const [useApex, setUseApex] = useState(initial.apex !== null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<InverseStudyResult | null>(null);
  const [trajectories, setTrajectories] = useState<Traj[]>([]);
  const [error, setError] = useState('');
  const active = useRef<Worker | null>(null);
  useEffect(() => () => active.current?.terminate(), []);
  function invalidate() {
    active.current?.terminate();
    active.current = null;
    setRunning(false);
    setResult(null);
    setTrajectories([]);
    setError('');
  }
  function run() {
    invalidate();
    const {
      speed,
      angle,
      direction,
      carry,
      apex,
      temp,
      pressure,
      rh,
      wind,
      from,
      bearing,
      tolerance,
    } = fields;
    const c = windComponents({
      windSpeedMs: wind,
      windFromDeg: from,
      shotBearingDeg: bearing,
    });
    if (
      !manual ||
      !c ||
      speed === null ||
      angle === null ||
      direction === null ||
      carry === null ||
      temp === null ||
      pressure === null ||
      tolerance === null ||
      wind === null ||
      wind < 0 ||
      temp <= -273.15 ||
      pressure <= 0 ||
      (rh !== null && (rh < 0 || rh > 100)) ||
      (useApex && apex === null)
    ) {
      setError(
        'Enter launch, carry, atmosphere, wind and bearing. Supply apex or disable its constraint.',
      );
      return;
    }
    const obs = {
      speedMs: speed / 3.6,
      launchAngleDeg: angle,
      launchDirectionDeg: direction,
      carryM: carry,
      apexM: useApex ? apex : null,
    };
    const actual = {
      densityKgM3: airDensity({
        tempC: temp,
        surfacePressureHpa: pressure,
        relativeHumidityPct: rh,
      }).densityKgM3,
      wind: {
        downrangeMs: -c.headwindMs,
        crossMs: c.crosswindRightMs,
        upMs: 0,
      },
    };
    const worker = new Worker(new URL('./inverse.worker.ts', import.meta.url), {
      type: 'module',
    });
    active.current = worker;
    setRunning(true);
    worker.onerror = () => {
      if (active.current === worker) {
        invalidate();
        setError('Search failed.');
      }
    };
    worker.onmessage = ({
      data,
    }: {
      data: { result?: InverseStudyResult; error?: string };
    }) => {
      if (active.current !== worker) return;
      invalidate();
      const res = data.result;
      if (!res) {
        setError(data.error ?? 'Search failed.');
        return;
      }
      setResult(res);
      const sorted = [...res.retained].sort(
        (a, b) => a.correctionM - b.correctionM,
      );
      const picks = new Set([
        sorted[0],
        sorted[Math.floor(sorted.length / 2)],
        sorted.at(-1),
      ]);
      const paths: Traj[] = [];
      for (const pick of picks) {
        if (!pick) continue;
        for (const dashed of [false, true]) {
          const atmosphere = dashed
            ? { densityKgM3: referenceAirDensityKgM3(), wind: CALM_WIND }
            : actual;
          const points = simulateTrajectory(
            { ...obs, spinRpm: pick.params.spinRpm },
            { ...atmosphere, model: candidateModel(pick.params), dtS: 0.004 },
          );
          paths.push({ points, dashed, label: String(pick.correctionM) });
        }
      }
      setTrajectories(paths);
    };
    worker.postMessage([obs, actual, { tolCarryM: tolerance }]);
  }
  const spinRange = result ? retainedSpinRange(result) : null;
  const maxX = Math.max(
    result?.observation.carryM ?? 0,
    ...trajectories.flatMap((t) => t.points.map((p) => p.x)),
    1,
  );
  const maxZ = Math.max(
    result?.observation.apexM ?? 0,
    ...trajectories.flatMap((t) => t.points.map((p) => p.z)),
    1,
  );

  return (
    <div>
      {manual ? (
        <p>
          Manual scenario · assumed unconverted premium ball, longitudinal carry
          to a level plane. All inputs are assumptions.{' '}
          {fields.rh === null ? 'Dry air assumed.' : ''}
        </p>
      ) : (
        <Button
          onClick={() => {
            setFields({ ...fields, carry: null });
            setManual(true);
          }}
        >
          Copy into a manual scenario (enter a separate carry)
        </Button>
      )}
      <fieldset disabled={!manual} className="form-grid">
        {(Object.keys(labels) as (keyof Fields)[]).map((k) => (
          <label key={k}>
            {labels[k]}
            <input
              type="number"
              step="any"
              value={fields[k] ?? ''}
              onChange={(e) => {
                invalidate();
                setFields({
                  ...fields,
                  [k]: e.target.value === '' ? null : e.target.valueAsNumber,
                });
              }}
            />
          </label>
        ))}
        <label>
          Use apex constraint
          <input
            type="checkbox"
            checked={useApex}
            onChange={(e) => {
              invalidate();
              setUseApex(e.target.checked);
            }}
          />
        </label>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <Button onClick={run} disabled={!manual || running}>
        {running ? 'Running grid search…' : 'Run constrained inverse study'}
      </Button>
      {result && (
        <div className="normalization-result">
          <h3>Result</h3>
          <dl className="condition-facts">
            <div>
              <dt>Scenario carry</dt>
              <dd>
                {result.observation.carryM.toFixed(1)} m (apex{' '}
                {result.observation.apexM?.toFixed(1) ?? '—'} m)
              </dd>
            </div>
            <div>
              <dt>Candidates</dt>
              <dd>
                {result.retained.length} of {result.gridSize} grid models
                reproduce the observation
              </dd>
            </div>
            <div>
              <dt>Compatible spin range</dt>
              <dd>
                {spinRange
                  ? `${spinRange.min}–${spinRange.max} rpm (parameters NOT uniquely identified)`
                  : '—'}
              </dd>
            </div>
            <div>
              <dt>Unconditional correction range</dt>
              <dd>
                {result.unconditional.min.toFixed(1)} …{' '}
                {result.unconditional.max.toFixed(1)} m (sd{' '}
                {result.unconditional.sd.toFixed(1)})
              </dd>
            </div>
            <div>
              <dt>Estimated correction range (conditioned)</dt>
              <dd>
                {result.correction
                  ? `${result.correction.min.toFixed(1)} … ${result.correction.max.toFixed(1)} m (mean ${result.correction.mean.toFixed(1)}, sd ${result.correction.sd.toFixed(2)}) — sensitivity range, not a confidence interval`
                  : 'withheld'}
              </dd>
            </div>
          </dl>
          {result.withholdReasons.length > 0 && (
            <p className="notice">
              Withheld/limited: {result.withholdReasons.join('; ')}
            </p>
          )}
          {trajectories.length > 0 && (
            <svg
              viewBox={`0 0 600 260`}
              className="normalization-traj"
              role="img"
              aria-label="Simulated actual-condition trajectories for retained candidates"
            >
              {trajectories.map((t, i) => (
                <polyline
                  key={i}
                  fill="none"
                  stroke={['#2563eb', '#16a34a', '#dc2626'][i % 3]}
                  strokeWidth={2}
                  strokeDasharray={t.dashed ? '5 4' : undefined}
                  points={t.points
                    .filter((_, k) => k % 5 === 0)
                    .map(
                      (p) =>
                        `${(p.x / maxX) * 580 + 10},${250 - (p.z / maxZ) * 230}`,
                    )
                    .join(' ')}
                />
              ))}
              <line
                x1="10"
                y1="250"
                x2="590"
                y2="250"
                stroke="#888"
                strokeWidth="1"
              />
              <text x="10" y="14" className="traj-label">
                simulated trajectories (x–z) of retained candidates — solid:
                actual conditions, dashed: reference conditions
              </text>
            </svg>
          )}
          {result.retained.length > 0 && (
            <Badge tone="warn" provisional>
              experimental
            </Badge>
          )}
        </div>
      )}
    </div>
  );
}
