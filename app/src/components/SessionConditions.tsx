import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { Venue } from '../domain/venues';
import type { WeatherSnapshot } from '../domain/weather';
import { airDensity, windComponents } from '../domain/environment';
import { Badge, Disclosure, HelpPopover } from './ds';

/**
 * Compact session-conditions component (roadmap §15 W2, ADR-0010).
 *
 * Shows observed/estimated conditions near the recorded session time. Wind
 * components are estimates against the venue's default bearing and are
 * withheld entirely when no orientation evidence exists. Provider details,
 * heights, timestamps, quality flags and methodology live behind contextual
 * help — the main row stays compact.
 */
export function SessionConditions({
  venue,
  snapshot,
  onRefresh,
}: {
  venue: Venue | null;
  snapshot: WeatherSnapshot | null;
  onRefresh?: () => void;
}) {
  const [refreshing, setRefreshing] = useState(false);
  if (!venue) return null;
  const bearing = venue.defaultBearingDeg;
  const components =
    snapshot && bearing !== null
      ? windComponents({
          windSpeedMs: snapshot.windSpeedMs,
          windFromDeg: snapshot.windFromDeg,
          shotBearingDeg: bearing,
        })
      : null;
  const density =
    snapshot?.temperatureC !== null &&
    snapshot?.temperatureC !== undefined &&
    snapshot?.surfacePressureHpa !== null &&
    snapshot?.surfacePressureHpa !== undefined
      ? airDensity({
          tempC: snapshot.temperatureC,
          surfacePressureHpa: snapshot.surfacePressureHpa,
          relativeHumidityPct: snapshot.relativeHumidityPct,
        })
      : null;

  async function handleRefresh() {
    if (!onRefresh) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <section className="session-conditions" aria-label="Session conditions">
      <div className="session-conditions-head">
        <h3>
          Conditions
          <HelpPopover label="How session conditions are derived">
            Hourly weather from Open-Meteo (ERA5/ERA5-Land/IFS reanalysis, or
            the forecast archive for recent days), sampled at the recorded
            session time in the venue's time zone. Wind is interpolated as
            vector components. Headwind/crosswind use the venue's default
            bearing (
            {venue.defaultBearingDeg !== null
              ? `${Math.round(venue.defaultBearingDeg)}°`
              : 'unverified'}
            {venue.bearingUncertaintyDeg !== null
              ? ` ±${Math.round(venue.bearingUncertaintyDeg)}°`
              : ''}
            ) and are estimates, not per-shot aim lines. Weather is supplemental
            evidence; raw measurements are never adjusted. Weather data ©
            Open-Meteo, CC BY 4.0.
          </HelpPopover>
        </h3>
        {onRefresh && (
          <button
            className="text-button"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw size={13} aria-hidden="true" />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        )}
      </div>
      {snapshot ? (
        <>
          <div className="condition-chips">
            {snapshot.temperatureC !== null && (
              <span className="condition-chip">
                {snapshot.temperatureC.toFixed(1)} °C
              </span>
            )}
            {snapshot.windSpeedMs !== null && (
              <span
                className="condition-chip condition-wind"
                title={
                  snapshot.windFromDeg !== null
                    ? `Wind from ${Math.round(snapshot.windFromDeg)}°`
                    : 'Wind speed'
                }
              >
                <WindArrow fromDeg={snapshot.windFromDeg} />
                {snapshot.windSpeedMs.toFixed(1)} m/s
                {snapshot.windFromDeg !== null && (
                  <small> {Math.round(snapshot.windFromDeg)}°</small>
                )}
              </span>
            )}
            {components && components.headwindMs > 0.5 && (
              <span
                className="condition-chip"
                title="Estimated against the venue's default bearing"
              >
                headwind {components.headwindMs.toFixed(1)} m/s
              </span>
            )}
            {components && components.headwindMs < -0.5 && (
              <span
                className="condition-chip"
                title="Estimated against the venue's default bearing"
              >
                tailwind {(-components.headwindMs).toFixed(1)} m/s
              </span>
            )}
            {components && Math.abs(components.crosswindRightMs) > 0.5 && (
              <span
                className="condition-chip"
                title="Positive pushes right of the default bearing"
              >
                {components.crosswindRightMs > 0 ? '→' : '←'}{' '}
                {Math.abs(components.crosswindRightMs).toFixed(1)} m/s
              </span>
            )}
            {snapshot.surfacePressureHpa !== null && (
              <span className="condition-chip">
                {snapshot.surfacePressureHpa.toFixed(1)} hPa
              </span>
            )}
            {snapshot.relativeHumidityPct !== null && (
              <span className="condition-chip">
                {Math.round(snapshot.relativeHumidityPct)} % RH
              </span>
            )}
            {snapshot.preliminary && (
              <Badge tone="warn" provisional>
                preliminary
              </Badge>
            )}
            {snapshot.method === 'date-daily' && (
              <Badge tone="neutral">day-level</Badge>
            )}
          </div>
          <Disclosure summary="Conditions details">
            <dl className="condition-facts">
              <div>
                <dt>Basis</dt>
                <dd>
                  {snapshot.method === 'instant-interpolated'
                    ? `Interpolated to ${snapshot.sessionLocal.date} ${snapshot.sessionLocal.time ?? ''} ${snapshot.sessionLocal.timeZone} (conditions near the recorded time)`
                    : `Day-level context for ${snapshot.sessionLocal.date} — no practice time recorded, so this is not a session-time average`}
                </dd>
              </div>
              {snapshot.observationTimeUtc && (
                <div>
                  <dt>Observation time (UTC)</dt>
                  <dd>{snapshot.observationTimeUtc}</dd>
                </div>
              )}
              <div>
                <dt>Source</dt>
                <dd>
                  {snapshot.sourceDataset} · grid{' '}
                  {snapshot.providerGrid.lat.toFixed(5)},{' '}
                  {snapshot.providerGrid.lon.toFixed(5)}
                  {snapshot.providerGrid.elevationM !== null &&
                    ` · ${snapshot.providerGrid.elevationM} m`}
                </dd>
              </div>
              <div>
                <dt>Retrieved</dt>
                <dd>{snapshot.retrievedAtUtc}</dd>
              </div>
              <div>
                <dt>Wind reference height</dt>
                <dd>{snapshot.windReferenceHeightM} m above ground</dd>
              </div>
              {snapshot.wind100m && (
                <div>
                  <dt>Wind at 100 m</dt>
                  <dd>
                    {snapshot.wind100m.speedMs?.toFixed(1) ?? '—'} m/s from{' '}
                    {snapshot.wind100m.fromDeg !== null
                      ? `${Math.round(snapshot.wind100m.fromDeg)}°`
                      : '—'}
                  </dd>
                </div>
              )}
              {density && (
                <div>
                  <dt>Air density</dt>
                  <dd>
                    {density.densityKgM3.toFixed(4)} kg/m³
                    {density.dryEstimate
                      ? ' (dry-air estimate, humidity missing)'
                      : ''}
                  </dd>
                </div>
              )}
              {snapshot.daily && (
                <div>
                  <dt>Day totals</dt>
                  <dd>
                    temp {snapshot.daily.minTempC?.toFixed(1) ?? '—'}–
                    {snapshot.daily.maxTempC?.toFixed(1) ?? '—'} °C · precip{' '}
                    {snapshot.daily.totalPrecipitationMm?.toFixed(1) ?? '—'} mm
                  </dd>
                </div>
              )}
              {snapshot.qualityFlags.length > 0 && (
                <div>
                  <dt>Quality flags</dt>
                  <dd>{snapshot.qualityFlags.join(', ')}</dd>
                </div>
              )}
              <div>
                <dt>Completeness</dt>
                <dd>
                  {Math.round(snapshot.completeness * 100)} % of core variables
                </dd>
              </div>
              <div>
                <dt>Attribution</dt>
                <dd>
                  Weather data by{' '}
                  <a
                    href="https://open-meteo.com/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open-Meteo
                  </a>{' '}
                  (CC BY 4.0)
                </dd>
              </div>
            </dl>
          </Disclosure>
        </>
      ) : (
        <p className="condition-empty">
          Weather unavailable or no longer current for this session — it
          refreshes automatically when a recognized venue and date are known.
          Imports and analytics work without it.
        </p>
      )}
    </section>
  );
}

/** Small compass arrow: the arrowhead points where the wind blows TO. */
export function WindArrow({ fromDeg }: { fromDeg: number | null }) {
  if (fromDeg === null) return null;
  const toDeg = (fromDeg + 180) % 360;
  return (
    <svg
      className="wind-arrow"
      viewBox="0 0 20 20"
      width="14"
      height="14"
      aria-hidden="true"
      style={{ transform: `rotate(${toDeg}deg)` }}
    >
      <circle cx="10" cy="10" r="8.5" className="wind-arrow-ring" />
      <path
        d="M10 3.5 L12.5 11 L10 9.6 L7.5 11 Z"
        className="wind-arrow-head"
      />
    </svg>
  );
}

/** One-line chip for session cards and import previews. */
export function WeatherChip({ snapshot }: { snapshot: WeatherSnapshot }) {
  const parts: string[] = [];
  if (snapshot.temperatureC !== null)
    parts.push(`${snapshot.temperatureC.toFixed(0)}°`);
  if (snapshot.windSpeedMs !== null)
    parts.push(
      `${snapshot.windSpeedMs.toFixed(0)} m/s${snapshot.windFromDeg !== null ? ` ${Math.round(snapshot.windFromDeg)}°` : ''}`,
    );
  if (parts.length === 0) return null;
  return (
    <span
      className="weather-chip"
      title="Conditions near the session time (Open-Meteo)"
    >
      <WindArrow fromDeg={snapshot.windFromDeg} />
      {parts.join(' · ')}
      {snapshot.method === 'date-daily' && <small> day</small>}
    </span>
  );
}
