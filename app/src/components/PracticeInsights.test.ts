import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { PracticeInsights, resolvePracticeEvidence } from './PracticeInsights';
import {
  practiceInstruction,
  practiceObjectives,
  spreadTarget,
} from '../domain/practiceObjectives';
import type { AnalysisSettings } from '../domain/analytics';
import {
  emptyDataset,
  localToday,
  shiftDate,
  type Dataset,
  type Session,
} from '../domain/model';
import { makeSession, makeShot } from '../domain/fixtures';
import { findVenue } from '../domain/venues';
import { planWeatherRequest, type WeatherSnapshot } from '../domain/weather';

// Vitest runs in the node environment, so components are rendered to static
// markup with createElement (no JSX in .ts test files). All fixtures are
// synthetic — no real private data anywhere.

const basis = 'premium-flat' as const;
const settings: AnalysisSettings = {
  basis,
  mode: 'all',
  intent: 'all',
  contact: 'all',
  hideLikelyMishits: false,
};

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const target = spreadTarget * 100;
// Same edge rule as the component: a ratio just above the target reads '>25'.
function percentText(ratio: number) {
  return ratio > spreadTarget && ratio * 100 < target + 0.05
    ? '>25'
    : number.format(ratio * 100);
}

function addVisit(
  data: Dataset,
  dayOffset: number,
  spread: number,
  session?: Partial<Session>,
) {
  const s = makeSession({
    date: shiftDate(localToday(), dayOffset),
    time: '10:00',
    venue: 'Synthetic range',
    ...session,
  });
  data.sessions.push(s);
  for (let k = 0; k < 12; k++)
    data.shots.push(
      makeShot({
        sessionId: s.id,
        rowIndex: k + 1,
        recordedClub: '7i',
        measurements: {
          flatCarryPremium: 100 + ((k % 2 ? 1 : -1) * spread) / 2,
        },
        review: { intent: 'full', contact: 'mishit' },
      }),
    );
  return s;
}

function datasetWithVisits(...spreads: number[]): Dataset {
  const data = structuredClone(emptyDataset);
  spreads.forEach((spread, i) => addVisit(data, i - spreads.length, spread));
  return data;
}

/** A snapshot whose request key matches the session's venue grid segment. */
function snapshotFor(
  session: Session,
  temperatureC: number,
  windSpeedMs: number,
): WeatherSnapshot {
  const venue = findVenue(session.venueId)!;
  const plan = planWeatherRequest({
    date: session.date,
    time: session.time,
    timeZone: venue.ianaTimeZone,
    lat: venue.coordinates.lat,
    lon: venue.coordinates.lon,
    nowMs: Date.parse(`${session.date}T12:00:00Z`),
  });
  return {
    schemaVersion: 1,
    sessionId: session.id,
    requestKey: plan.requestKey,
    provider: 'open-meteo',
    sourceKind: plan.kind,
    sourceDataset: 'ERA5/ERA5-Land/IFS best match',
    providerGrid: {
      lat: venue.coordinates.lat,
      lon: venue.coordinates.lon,
      elevationM: venue.elevationM,
    },
    retrievedAtUtc: `${session.date}T12:00:00.000Z`,
    preliminary: false,
    temporalResolutionMin: 60,
    windowUtc: [
      `${session.date}T00:00:00.000Z`,
      `${session.date}T23:00:00.000Z`,
    ],
    method: 'instant-interpolated',
    observationTimeUtc: null,
    sessionLocal: {
      date: session.date,
      time: session.time,
      timeZone: venue.ianaTimeZone,
    },
    venueId: venue.id,
    temperatureC,
    relativeHumidityPct: null,
    surfacePressureHpa: null,
    mslPressureHpa: null,
    windSpeedMs,
    windFromDeg: null,
    windGustMs: null,
    precipitationMm: null,
    windReferenceHeightM: 10,
    wind100m: null,
    daily: null,
    qualityFlags: [],
    completeness: 1,
    sourceHash: 'synthetic',
    revision: 0,
  };
}

function renderOverview(data: Dataset, s: AnalysisSettings = settings) {
  return renderToStaticMarkup(
    h(PracticeInsights, { data, settings: s, overview: true }),
  );
}

describe('Next practice carry objective card', () => {
  it('renders a compact active objective with an accessible target-marker bar', () => {
    const data = datasetWithVisits(40, 40);
    const [o] = practiceObjectives(data, basis, localToday());
    expect(o).toBeDefined();
    const latest = [...o!.baseline, ...o!.followup].at(-1)!;
    const visits = o!.baseline.length + o!.followup.length;
    const html = renderOverview(data);
    expect(html).toContain('Next practice');
    expect(html).toContain(`${o!.club} · Carry spread`);
    // active vs completed is carried by label text, not colour alone
    expect(html).toContain('>Active</span>');
    expect(html).not.toContain('>Completed</span>');
    expect(html).toContain(o!.status);
    // accessible bar: meter semantics plus a visible data alternative
    expect(html).toContain('role="meter"');
    expect(html).toContain(`aria-valuenow="${latest.ratio * 100}"`);
    expect(html).toContain('pi-bar-target');
    expect(html).toContain(`${percentText(latest.ratio)}% of median`);
    expect(html).toContain(`Aim for ≤${target}%`);
    // the instruction comes from the domain helper, not a hardcoded line
    expect(html).toContain(`<p>${practiceInstruction(o!)}</p>`);
    // evidence disclosure keeps the per-visit supporting-shot links
    expect(html).toContain(`Evidence · ${visits} visits`);
    expect(html).toContain('practice=carry-objective');
    expect(html).toContain('club=7i');
    expect(html).toContain('#sessions/');
    expect(html).toContain('independent of the window, intent, contact');
  });

  it('is independent of the display filters', () => {
    const data = datasetWithVisits(40, 40);
    // The evidence links keep the current filter state in their query params
    // (so the supporting view opens as filtered); strip hrefs and compare
    // the objective itself.
    const stripLinks = (html: string) => html.replace(/ href="[^"]*"/g, '');
    const unfiltered = stripLinks(renderOverview(data, settings));
    const filtered = stripLinks(
      renderOverview(data, {
        basis,
        mode: 'recent',
        intent: 'full',
        contact: 'strong',
        hideLikelyMishits: true,
      }),
    );
    expect(filtered).toBe(unfiltered);
  });

  it('distinguishes collecting evidence, confirming and completing a set', () => {
    expect(renderOverview(emptyDataset)).toContain('two dates within 60 days');
    const active = renderOverview(datasetWithVisits(40, 40));
    expect(active).toContain('two qualifying dates in a row');
    expect(active).toContain('10+ measured carries');
    const first = renderOverview(datasetWithVisits(40, 40, 20));
    expect(first).toContain('one more date to confirm');
    expect(first).toContain('Baseline ·');
    expect(first).toContain('Follow-up ·');
    const completed = renderOverview(datasetWithVisits(40, 40, 20, 20));
    expect(completed).not.toContain('Hit 12');
    expect(completed).not.toContain('one more date');
  });

  it('marks a completed episode distinctly from an active one', () => {
    const data = datasetWithVisits(40, 40, 20, 20);
    const [o] = practiceObjectives(data, basis, localToday());
    expect(o?.status).toBe('Met on two visits');
    expect(o?.met).toBe(true);
    const html = renderOverview(data);
    expect(html).toContain('>Completed</span>');
    expect(html).not.toContain('>Active</span>');
    expect(html).toContain('Met on two visits');
  });

  it('shows concise latest weather and flags differing conditions as context only', () => {
    const data = structuredClone(emptyDataset);
    const venue = findVenue('cph-driving-range')!;
    const sessions = [
      addVisit(data, -2, 40, { venue: venue.displayName, venueId: venue.id }),
      addVisit(data, -1, 40, { venue: venue.displayName, venueId: venue.id }),
    ];
    data.sessionWeather = [
      snapshotFor(sessions[0]!, 4, 2),
      snapshotFor(sessions[1]!, 20, 6), // 16 °C and 4 m/s apart: context only
    ];
    const html = renderOverview(data);
    expect(html).toContain('Latest conditions · 20 °C · 6 m/s wind');
    expect(html).toContain('Conditions differed · context only');
    sessions[1]!.time = '14:00';
    expect(renderOverview(data)).not.toContain('Conditions differed');
  });

  it('omits the weather line when no current snapshot exists', () => {
    const html = renderOverview(datasetWithVisits(40, 40));
    expect(html).not.toContain('Latest conditions');
    expect(html).not.toContain('Conditions differed');
  });
});

describe('resolvePracticeEvidence carry-objective links', () => {
  it('resolves the supporting shots for a carry-objective link', () => {
    const data = datasetWithVisits(40, 40);
    const session = data.sessions.at(-1)!;
    const params = new URLSearchParams({
      practice: 'carry-objective',
      club: '7i',
      basis,
      mode: 'all',
      intent: 'all',
      contact: 'all',
      hide: 'false',
    });
    const evidence = resolvePracticeEvidence(data, session.id, params);
    expect(evidence).toBeDefined();
    expect(evidence!.shotIds).toHaveLength(12);
    expect(evidence!.key).toBe('flatCarryPremium');
    expect(evidence!.context).toContain('7i · Full swings');
    expect(evidence!.sessionId).toBe(session.id);
    session.archived = true;
    expect(resolvePracticeEvidence(data, session.id, params)).toBeUndefined();
  });

  it('returns nothing for an unknown session or club', () => {
    const data = datasetWithVisits(40, 40);
    const base = {
      practice: 'carry-objective',
      club: '7i',
      basis,
      mode: 'all',
      intent: 'all',
      contact: 'all',
      hide: 'false',
    };
    expect(
      resolvePracticeEvidence(
        data,
        '00000000-0000-4000-8000-000000000000',
        new URLSearchParams(base),
      ),
    ).toBeUndefined();
    expect(
      resolvePracticeEvidence(
        data,
        data.sessions[0]!.id,
        new URLSearchParams({ ...base, club: '9i' }),
      ),
    ).toBeUndefined();
  });
});
