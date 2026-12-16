import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  PrivateBenchmarkSection,
  PrivateProvenance,
  PrivateReferenceImport,
} from './PrivateBenchmark';
import { clubProfileViews } from './clubProfileData';
import { emptyDataset, type Dataset } from '../domain/model';
import { makeEquipment, makeSession, makeShot } from '../domain/fixtures';
import {
  parsePrivateReferenceFile,
  type PrivateReferenceFile,
} from '../domain/privateReferences';

// Vitest runs in the node environment, so components are rendered to static
// markup with createElement (no JSX in .ts test files). All fixtures are
// synthetic — no real private data anywhere.

const settings = {
  mode: 'all',
  intent: 'all',
  contact: 'all',
  hideLikelyMishits: false,
} as const;

function dataset(): Dataset {
  const session = makeSession({ id: 'session-1', date: '2026-12-10' });
  const data = structuredClone(emptyDataset);
  data.sessions.push(session);
  // 12 typical full-swing 7i shots around 150 m on the premium-flat basis.
  for (let i = 0; i < 12; i++) {
    data.shots.push(
      makeShot({
        sessionId: session.id,
        rowIndex: i + 1,
        recordedClub: '7i',
        measurements: { flatCarryPremium: 148 + (i % 5) },
        review: { intent: 'full', contact: 'typical' },
      }),
    );
  }
  const club = makeEquipment({ name: 'Test', loft: '32°' });
  data.equipment = [club];
  data.equipmentAssignments = data.shots.map((s) => ({
    shotId: s.id,
    equipmentId: club.id,
    clubLabel: '7i',
  }));
  return data;
}

const permission = {
  status: 'written-permission' as const,
  evidence: 'synthetic test license SW-TEST-1',
  url: 'https://example.com/license/sw-test-1',
};

const publisher = {
  name: 'Synthetic Golf Lab',
  url: 'https://example.com/synthetic-lab/benchmarks',
  publicationDate: '2026-10-01',
  accessedOn: '2026-12-11',
};

function record(overrides: Record<string, unknown> = {}) {
  return {
    club: '7i',
    loftDeg: 32,
    metric: 'carry',
    statistic: 'median',
    selection: {
      cohort:
        overrides.statistic === 'mean'
          ? 'benchmark'
          : overrides.statistic === 'p80'
            ? 'strong-strike-1'
            : 'reviewed',
      intent: 'all',
      contact: 'all',
      hideLikelyMishits: false,
    },
    value: 155,
    unit: 'm',
    uncertainty: { kind: 'sd', value: 4 },
    basis: 'premium-flat',
    venue: 'range',
    normalization: 'inrange-export',
    population: { label: 'synthetic cohort A', skill: '10-14.9 handicap' },
    methodology: 'synthetic launch-monitor range test',
    sampleSize: 'synthetic n = 40 players',
    sampleN: 40,
    publisher,
    source: 'local-import',
    recordedAt: '2026-12-01',
    ...overrides,
  };
}

function fileOf(records: Record<string, unknown>[]): PrivateReferenceFile {
  const result = parsePrivateReferenceFile({
    formatVersion: 2,
    kind: 'shotwise-private-references',
    permission,
    records,
  });
  expect(result.ok).toBe(true);
  return result.file!;
}

function view7i() {
  const views = clubProfileViews(dataset(), 'premium-flat', settings);
  return views.find((v) => v.profile.club === '7i')!;
}

const renderSection = (
  file: PrivateReferenceFile | null | undefined,
  selectedPopulation?: string,
) =>
  renderToStaticMarkup(
    h(PrivateBenchmarkSection, {
      club: '7i',
      basis: 'premium-flat',
      view: view7i(),
      file,
      selectedPopulation,
      onSelectPopulation: () => {},
    }),
  );

describe('PrivateBenchmarkSection', () => {
  it('renders nothing when the feature is not wired (showcase)', () => {
    expect(renderSection(undefined)).toBe('');
  });

  it('leaves the existing link-only state alone without a file', () => {
    expect(renderSection(null)).toBe('');
  });
  it('withholds equipment-specific P80 when only the filtered upper tail uses that equipment', () => {
    const data = dataset();
    const other = makeEquipment({ name: 'Other', loft: '34°' });
    data.equipment.push(other);
    data.equipmentAssignments[0]!.equipmentId = other.id;
    const view = clubProfileViews(data, 'premium-flat', {
      ...settings,
      contact: 'strong',
    })[0]!;
    expect(view.referenceEquipment?.mean?.loftDeg).toBe(32);
    expect(view.referenceEquipment?.p80).toBeUndefined();
    const file = fileOf([record({ statistic: 'p80' })]);
    const html = renderToStaticMarkup(
      h(PrivateBenchmarkSection, {
        club: '7i',
        basis: 'premium-flat',
        view,
        file,
      }),
    );
    expect(html).toContain('loft mismatch');
    expect(html).not.toContain('bp-fill-ref');
  });

  it('renders paired bars: measured median vs the selected reference population', () => {
    const html = renderSection(fileOf([record()]));
    // measured typical median 150 m (148..152) vs reference 155 m
    expect(html).toContain('Your typical carry (median)');
    expect(html).toContain(
      'Reference · synthetic cohort A — 10-14.9 handicap (median)',
    );
    expect(html).toContain('150 m');
    expect(html).toContain('155 m');
    expect(html).toContain('you vs reference');
    expect(html).toMatch(/-6 m \(-4%\)/); // measured median 149.5 vs reference 155
    expect(html).toContain('bp-fill-you');
    expect(html).toContain('bp-fill-ref');
  });

  it('labels strong-strike potential distinctly when the reference statistic is P80', () => {
    const html = renderSection(
      fileOf([record({ statistic: 'p80', value: 162 })]),
    );
    expect(html).toContain('Strong-strike potential (P80)');
    expect(html).toContain('not an overall score');
    expect(html).toContain('(P80)');
  });

  it('pairs a mean reference with the selected-cohort mean', () => {
    const html = renderSection(
      fileOf([record({ statistic: 'mean', value: 156 })]),
    );
    expect(html).toContain('Your mean carry (selected cohort)');
    expect(html).toContain('156 m');
  });

  it('offers population selection when several populations are compatible', () => {
    const file = fileOf([
      record(),
      record({
        population: { label: 'synthetic cohort B', skill: '0-4.9 handicap' },
        value: 168,
      }),
    ]);
    const html = renderSection(file);
    expect(html).toContain('Reference population');
    expect(html).toContain('synthetic cohort A — 10-14.9 handicap');
    expect(html).toContain('synthetic cohort B — 0-4.9 handicap');
    // default selection is the first population
    expect(html).toContain('155 m');
    // selecting the other population renders its value instead
    const htmlB = renderSection(
      file,
      '["synthetic cohort B","0-4.9 handicap",null]',
    );
    expect(htmlB).toContain('168 m');
    expect(htmlB).not.toContain('Reference · synthetic cohort A');
  });

  it('withholds the comparison with reasons when nothing is compatible (strict only)', () => {
    const file = fileOf([
      record({ venue: 'course' }), // venue mismatch
      record({ statistic: 'median', basis: 'range-flat', value: 140 }), // ball family mismatch
      record({ club: '5i' }), // different club — no records for 7i beyond these
    ]);
    const html = renderSection(file);
    expect(html).toContain('Not compared');
    expect(html).toContain('venue mismatch');
    expect(html).not.toContain('bp-fill-ref');
  });

  it('shows a compact always-visible attribution line plus the provenance disclosure', () => {
    const html = renderSection(fileOf([record()]));
    expect(html).toContain('Synthetic Golf Lab');
    expect(html).toContain('published 2026-10-01');
    expect(html).toContain('URL checked 2026-12-11');
    expect(html).toContain('written-permission');
    expect(html).toContain('reviewed');
    expect(html).toContain('Private reference provenance &amp; methodology');
  });

  it('PrivateProvenance carries methodology, sample, basis, loft, uncertainty, permission and the no-handicap/no-goal disclaimer', () => {
    const file = fileOf([record()]);
    const html = renderToStaticMarkup(
      h(PrivateProvenance, {
        records: file.records,
        permission: file.permission,
      }),
    );
    expect(html).toContain('synthetic launch-monitor range test');
    expect(html).toContain('n = 40');
    expect(html).toContain('4.0 m (sd)');
    expect(html).toContain('premium ball · flat');
    expect(html).toContain('32° loft');
    expect(html).toContain('Inrange as exported');
    expect(html).toContain('written-permission');
    expect(html).toContain('Never uploaded');
    expect(html).toContain('never a goal');
    expect(html).toContain('never estimates a handicap');
  });

  it('marks an unknown normalization as never compared and a missing uncertainty as not stated', () => {
    const html = renderSection(
      fileOf([record({ normalization: 'unknown', uncertainty: undefined })]),
    );
    expect(html).toContain('Not compared');
    expect(html).toContain('normalization mismatch');
    const file2 = fileOf([
      record({ uncertainty: { kind: 'unknown', note: 'not published' } }),
    ]);
    const html2 = renderToStaticMarkup(
      h(PrivateProvenance, {
        records: file2.records,
        permission: file2.permission,
      }),
    );
    expect(html2).toContain('uncertainty not stated (not published)');
  });
});

describe('PrivateReferenceImport', () => {
  it('renders the import button, hidden file input and the browser privacy note', () => {
    const html = renderToStaticMarkup(
      h(PrivateReferenceImport, {
        file: null,
        problems: [],
        onImport: () => {},
        onClear: () => {},
      }),
    );
    expect(html).toContain('Import private references');
    expect(html).toContain('type="file"');
    expect(html).toContain('private to this browser');
    expect(html).toContain('never uploaded');
  });

  it('shows the loaded-file status with the permission and a Clear action', () => {
    const html = renderToStaticMarkup(
      h(PrivateReferenceImport, {
        file: fileOf([record()]),
        problems: [],
        onImport: () => {},
        onClear: () => {},
      }),
    );
    expect(html).toContain('1 record loaded');
    expect(html).toContain('written-permission');
    expect(html).not.toContain('session only');
    expect(html).toContain('Clear');
  });

  it('lists parse problems with role="alert"', () => {
    const html = renderToStaticMarkup(
      h(PrivateReferenceImport, {
        file: null,
        problems: ['records.0: unit must be the canonical unit of the metric'],
        onImport: () => {},
        onClear: () => {},
      }),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('canonical unit');
  });
});

it('keeps unspecified or different selections descriptive and excludes total distance', () => {
  for (const selection of [
    undefined,
    {
      cohort: 'broader',
      intent: 'all',
      contact: 'all',
      hideLikelyMishits: false,
    },
  ]) {
    const html = renderSection(fileOf([record({ selection })]));
    expect(html).toContain('Context only');
    expect(html).toContain('155 m');
    expect(html).not.toContain('bp-fill-ref');
    expect(html).not.toContain('you vs reference');
  }
  expect(renderSection(fileOf([record({ metric: 'total' })]))).not.toContain(
    '155 m',
  );
});
