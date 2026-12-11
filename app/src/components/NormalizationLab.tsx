import { useMemo, useState } from 'react';
import type { Dataset, Shot } from '../domain/model';
import {
  CALM_WIND,
  simulateTrajectory,
  type WindVector,
} from '../domain/ballFlight';
import {
  runInverseStudy,
  retainedSpinRange,
  type InverseStudyResult,
} from '../domain/inverseModel';
import {
  airDensity,
  referenceAirDensityKgM3,
  windComponents,
} from '../domain/environment';
import { findVenue } from '../domain/venues';

/** Latest snapshot for a session (dev-only lab; staleness filtering lives in A1). */
function sessionSnapshot(data: Dataset, sessionId: string) {
  return data.sessionWeather.find((w) => w.sessionId === sessionId) ?? null;
}
import { Badge, Button, HelpPopover } from './ds';

/**
 * A2.4 — development-only normalization laboratory (roadmap §15 W3/A2).
 * Rendered only when `import.meta.env.DEV` and the hash is `#normalization-lab`
 * (see App.tsx) — never shipped in production builds.
 *
 * Shows, for one synthetic or imported shot: measured carry, simulated
 * actual-condition trajectories, the compatible parameter range, reference-
 * condition trajectories and the estimated model-difference correction range,
 * plus explicit reasons when an estimate is withheld. Sensitivity ranges are
 * NOT statistical confidence intervals; nothing here enters ratings, goals,
 * classifiers or production analytics.
 */

type ShotOption = { shot: Shot; sessionLabel: string };

function premiumShots(data: Dataset): ShotOption[] {
  const sessionLabel = new Map(
    data.sessions.map((s) => [
      s.id,
      `${s.date}${s.time ? ` ${s.time}` : ''} · ${s.venue || 'no venue'}`,
    ]),
  );
  return data.shots
    .filter(
      (shot) =>
        shot.measurements.speedPremium !== null &&
        shot.measurements.launchPremium !== null &&
        shot.measurements.flatCarryPremium !== null,
    )
    .map((shot) => ({
      shot,
      sessionLabel: sessionLabel.get(shot.sessionId) ?? shot.sessionId,
    }));
}

type Traj = { points: { x: number; z: number }[]; label: string; dashed: boolean };

export function NormalizationLab({ data }: { data: Dataset }) {
  const shots = useMemo(() => premiumShots(data), [data]);
  const [shotId, setShotId] = useState('');
  const [manual, setManual] = useState({
    speedKph: 252,
    launchDeg: 11,
    directionDeg: 0,
    carryM: 238,
    apexM: 33 as number | null,
  });
  // Atmosphere fields are nullable: a null means "not observed / not entered",
  // never silently replaced by the previous session's value.
  const [atmo, setAtmo] = useState<{
    tempC: number | null;
    pressureHpa: number | null;
    rhPct: number | null;
    windSpeedMs: number | null;
    windFromDeg: number | null;
    bearingDeg: number;
  }>({
    tempC: 2,
    pressureHpa: 1035,
    rhPct: 90,
    windSpeedMs: 8,
    windFromDeg: 270,
    bearingDeg: 270,
  });
  const [sessionId, setSessionId] = useState('');
  /** Snapshot fields that were missing when loading session weather. */
  const [missingWeather, setMissingWeather] = useState<string[]>([]);
  const [useApex, setUseApex] = useState(true);
  const [tolCarry, setTolCarry] = useState(1.0);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<InverseStudyResult | null>(null);
  const [trajectories, setTrajectories] = useState<Traj[]>([]);
  const [runError, setRunError] = useState('');
  const [assumptions, setAssumptions] = useState<string[]>([]);

  const selected = shots.find((s) => s.shot.id === shotId);

  function loadSessionWeather() {
    const session = data.sessions.find((s) => s.id === sessionId);
    if (!session) return;
    const snapshot = sessionSnapshot(data, session.id);
    const venue = findVenue(session.venueId);
    if (!snapshot) return;
    const missing: string[] = [];
    const field = (
      value: number | null,
      label: string,
    ): number | null => {
      if (value === null) {
        missing.push(label);
        return null;
      }
      return value;
    };
    setAtmo({
      tempC: field(snapshot.temperatureC, 'temperature'),
      pressureHpa: field(snapshot.surfacePressureHpa, 'surface pressure'),
      rhPct: field(snapshot.relativeHumidityPct, 'humidity'),
      windSpeedMs: field(snapshot.windSpeedMs, 'wind speed'),
      windFromDeg: field(snapshot.windFromDeg, 'wind direction'),
      bearingDeg: venue?.defaultBearingDeg ?? atmo.bearingDeg,
    });
    setMissingWeather(missing);
  }

  function run() {
    setRunError('');
    setAssumptions([]);
    // Missing atmosphere fields are never silently filled from a previous
    // session: density needs temperature + pressure (manual completion
    // required); unknown wind/humidity become explicit disclosed assumptions.
    if (atmo.tempC === null || atmo.pressureHpa === null) {
      setRunError(
        'Temperature and surface pressure are required to compute air density — enter them manually (the session snapshot does not have them).',
      );
      return;
    }
    const assumptions: string[] = [];
    if (atmo.rhPct === null)
      assumptions.push('dry-air density estimate (humidity not recorded)');
    setRunning(true);
    try {
      void selected;
      // A missing apex stays missing: the apex constraint is disabled until an
      // observed or explicitly entered apex is available.
      const apexObserved = useApex && manual.apexM !== null;
      const obs = {
        speedMs: manual.speedKph / 3.6,
        launchAngleDeg: manual.launchDeg,
        launchDirectionDeg: manual.directionDeg,
        carryM: manual.carryM,
        apexM: apexObserved ? manual.apexM : null,
      };
      const density = airDensity({
        tempC: atmo.tempC,
        surfacePressureHpa: atmo.pressureHpa,
        relativeHumidityPct: atmo.rhPct,
      }).densityKgM3;
      let wind: WindVector = CALM_WIND;
      if (atmo.windSpeedMs !== null && atmo.windFromDeg !== null) {
        const c = windComponents({
          windSpeedMs: atmo.windSpeedMs,
          windFromDeg: atmo.windFromDeg,
          shotBearingDeg: atmo.bearingDeg,
        });
        if (c)
          wind = {
            downrangeMs: -c.headwindMs,
            crossMs: c.crosswindRightMs,
            upMs: 0,
          };
      } else {
        assumptions.push('calm wind assumed (wind not recorded in the snapshot)');
        wind = CALM_WIND;
      }
      setAssumptions(assumptions);
      const res = runInverseStudy(
        obs,
        { densityKgM3: density, wind },
        { tolCarryM: tolCarry, tolApexM: apexObserved ? 1.5 : null },
      );
      setResult(res);
      // Trajectories for the min / median / max correction retained candidates:
      // each under actual conditions (solid) and reference conditions (dashed).
      const refDensity = referenceAirDensityKgM3();
      const sorted = [...res.retained].sort((a, b) => a.correctionM - b.correctionM);
      const picks = [
        sorted[0],
        sorted[Math.floor(sorted.length / 2)],
        sorted[sorted.length - 1],
      ].filter((x, i, arr) => x !== undefined && arr.indexOf(x) === i);
      const trajs: Traj[] = [];
      for (const [i, pick] of picks.entries()) {
        if (!pick) continue;
        const label = ['lowest', 'median', 'highest'][i] ?? `candidate ${i + 1}`;
        const model = {
          massKg: 0.04593,
          radiusM: 0.02135,
          cd: pick.params.cd,
          clSlope: pick.params.clSlope,
          clMax: 0.4,
          spinDecayTauS: pick.params.spinDecayTauS,
        };
        const launch = { ...obs, spinRpm: pick.params.spinRpm };
        const actualPts = simulateTrajectory(launch, {
          densityKgM3: density,
          wind,
          model,
          dtS: 0.004,
        });
        const refPts = simulateTrajectory(launch, {
          densityKgM3: refDensity,
          wind: CALM_WIND,
          model,
          dtS: 0.004,
        });
        trajs.push({
          points: actualPts.map((p) => ({ x: p.x, z: p.z })),
          label: `${label} correction — actual`,
          dashed: false,
        });
        trajs.push({
          points: refPts.map((p) => ({ x: p.x, z: p.z })),
          label: `${label} correction — reference`,
          dashed: true,
        });
      }
      setTrajectories(trajs);
    } finally {
      setRunning(false);
    }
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
    <section className="ds-card normalization-lab" aria-label="Normalization lab">
      <h2>
        Normalization lab (development-only)
        <HelpPopover label="What this lab is">
          Experimental constrained inverse-modelling playground (A2.4). It
          grid-searches plausible (spin, C_D, C_L, spin-decay) models,
          retains those reproducing the observed carry and apex, and shows
          the resulting model-difference correction range. Ranges are
          sensitivity ranges, NOT confidence intervals. Nothing here is
          used in ratings, goals, classifiers or analytics.
        </HelpPopover>
      </h2>
      <p className="notice">
        Development-only (not in production builds). Weather is supplemental
        evidence; raw measurements are never adjusted. Premium-ball basis only —
        range-ball shots are not modelled here.
      </p>

      <div className="form-grid">
        <label>
          Shot
          <select
            value={shotId}
            onChange={(e) => {
              setShotId(e.target.value);
              const s = shots.find((x) => x.shot.id === e.target.value);
              if (s) {
                const apex = s.shot.measurements.apexPremium;
                setManual({
                  speedKph: s.shot.measurements.speedPremium!,
                  launchDeg: s.shot.measurements.launchPremium!,
                  directionDeg: s.shot.measurements.launchDirection ?? 0,
                  carryM: s.shot.measurements.flatCarryPremium!,
                  // Preserve a missing apex as missing — do not replace it with 0.
                  apexM: apex,
                });
                if (apex === null) setUseApex(false);
                setSessionId(s.shot.sessionId);
              }
            }}
          >
            <option value="">synthetic / manual</option>
            {shots.map((s) => (
              <option key={s.shot.id} value={s.shot.id}>
                {s.sessionLabel} · {s.shot.recordedClub} · carry{' '}
                {s.shot.measurements.flatCarryPremium} m
              </option>
            ))}
          </select>
        </label>
        <label>
          Session weather
          <select
            value={sessionId}
            onChange={(e) => {
              setSessionId(e.target.value);
            }}
          >
            <option value="">manual atmosphere</option>
            {data.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.date} {s.time ?? ''} ·{' '}
                {sessionSnapshot(data, s.id) ? 'has weather' : 'no weather'}
              </option>
            ))}
          </select>
        </label>
        <button className="secondary" onClick={loadSessionWeather} disabled={!sessionId}>
          Load session weather into atmosphere
        </button>
      </div>

      <div className="form-grid">
        <label>
          Ball speed (kph)
          <input
            type="number"
            value={manual.speedKph}
            onChange={(e) => setManual({ ...manual, speedKph: Number(e.target.value) })}
          />
        </label>
        <label>
          Launch angle (°)
          <input
            type="number"
            step="0.1"
            value={manual.launchDeg}
            onChange={(e) => setManual({ ...manual, launchDeg: Number(e.target.value) })}
          />
        </label>
        <label>
          Launch direction (°)
          <input
            type="number"
            step="0.1"
            value={manual.directionDeg}
            onChange={(e) => setManual({ ...manual, directionDeg: Number(e.target.value) })}
          />
        </label>
        <label>
          Measured carry (m)
          <input
            type="number"
            step="0.1"
            value={manual.carryM}
            onChange={(e) => setManual({ ...manual, carryM: Number(e.target.value) })}
          />
        </label>
        <label>
          Apex (m) — empty = not observed
          <input
            type="number"
            step="0.1"
            value={manual.apexM ?? ''}
            disabled={!useApex}
            onChange={(e) =>
              setManual({
                ...manual,
                apexM: e.target.value === '' ? null : Number(e.target.value),
              })
            }
          />
        </label>
        <label>
          Use apex constraint
          <input
            type="checkbox"
            checked={useApex}
            onChange={(e) => setUseApex(e.target.checked)}
          />
        </label>
        <label>
          Carry tolerance (m)
          <input
            type="number"
            step="0.1"
            value={tolCarry}
            onChange={(e) => setTolCarry(Number(e.target.value))}
          />
        </label>
      </div>

      <fieldset className="form-grid">
        <legend>Actual atmosphere — empty field = not observed</legend>
        <label>
          Temp (°C)
          <input type="number" step="0.1" value={atmo.tempC ?? ''} onChange={(e) => setAtmo({ ...atmo, tempC: e.target.value === '' ? null : Number(e.target.value) })} />
        </label>
        <label>
          Surface pressure (hPa)
          <input type="number" step="0.1" value={atmo.pressureHpa ?? ''} onChange={(e) => setAtmo({ ...atmo, pressureHpa: e.target.value === '' ? null : Number(e.target.value) })} />
        </label>
        <label>
          RH (%)
          <input type="number" step="1" value={atmo.rhPct ?? ''} onChange={(e) => setAtmo({ ...atmo, rhPct: e.target.value === '' ? null : Number(e.target.value) })} />
        </label>
        <label>
          Wind (m/s)
          <input type="number" step="0.1" value={atmo.windSpeedMs ?? ''} onChange={(e) => setAtmo({ ...atmo, windSpeedMs: e.target.value === '' ? null : Number(e.target.value) })} />
        </label>
        <label>
          Wind from (°)
          <input type="number" step="1" value={atmo.windFromDeg ?? ''} onChange={(e) => setAtmo({ ...atmo, windFromDeg: e.target.value === '' ? null : Number(e.target.value) })} />
        </label>
        <label>
          Shot bearing (°)
          <input type="number" step="1" value={atmo.bearingDeg} onChange={(e) => setAtmo({ ...atmo, bearingDeg: Number(e.target.value) })} />
        </label>
      </fieldset>

      {missingWeather.length > 0 && (
        <p className="notice" role="status">
          Not in this session's weather snapshot (left empty, not carried over
          from another session): {missingWeather.join(', ')}. Enter them
          manually or the run will disclose the assumption.
        </p>
      )}
      {assumptions.length > 0 && (
        <p className="notice" role="status">
          Assumed, not observed: {assumptions.join('; ')}.
        </p>
      )}
      {runError && (
        <p className="notice" role="alert">
          {runError}
        </p>
      )}

      <Button onClick={run} disabled={running}>
        {running ? 'Running grid search…' : 'Run constrained inverse study'}
      </Button>

      {result && (
        <div className="normalization-result">
          <h3>Result</h3>
          <dl className="condition-facts">
            <div>
              <dt>Measured carry</dt>
              <dd>{result.observation.carryM.toFixed(1)} m (apex {result.observation.apexM?.toFixed(1) ?? '—'} m)</dd>
            </div>
            <div>
              <dt>Candidates</dt>
              <dd>
                {result.retained.length} of {result.gridSize} grid models reproduce the
                observation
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
                {result.unconditional.min.toFixed(1)} … {result.unconditional.max.toFixed(1)} m
                (sd {result.unconditional.sd.toFixed(1)})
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
              <line x1="10" y1="250" x2="590" y2="250" stroke="#888" strokeWidth="1" />
              <text x="10" y="14" className="traj-label">
                simulated trajectories (x–z) of retained candidates — solid: actual
                conditions, dashed: reference conditions
              </text>
            </svg>
          )}
          {result.retained.length > 0 && <Badge tone="warn" provisional>experimental</Badge>}
        </div>
      )}
    </section>
  );
}
