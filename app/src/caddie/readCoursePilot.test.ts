import { expect, it } from 'vitest';
import { evaluateApproach } from '../domain/caddie/approach';
import { parseCourseGeometry } from '../domain/caddie/course';
import { coursePilot, mappedHoleView } from './readCoursePilot';
import { demoModels } from './scenario';

it('counts only the associated target green as a successful green landing', () => {
  const east = 700_000;
  const north = 6_200_000;
  const point = (x: number, y: number) => [east + x, north + y];
  const surface = (west: number, east: number) => ({
    polygon: [
      {
        outer: [
          point(west, 95),
          point(east, 95),
          point(east, 105),
          point(west, 105),
        ],
      },
    ],
  });
  const course = parseCourseGeometry({
    format: 'shotwise-course-geometry',
    version: 1,
    id: 'example',
    name: 'Example Golf',
    coordinates: {
      system: 'projected',
      crs: 'EPSG:25832',
      axes: 'easting-northing',
      units: 'metre',
      origin: { easting: east, northing: north },
    },
    source: {
      provider: 'Test fixture',
      snapshot: '2026-12-08T21:21:32Z',
      url: 'https://example.com/source',
      attribution: 'Example data',
      localOnly: true,
      license: { id: 'Test licence', url: 'https://example.com/licence' },
    },
    holes: [{ id: 'F4' }],
    features: [
      {
        id: 'route',
        role: 'route',
        geometry: { line: [point(0, 0), point(0, 100)] },
      },
      { id: 'tee', role: 'tee', geometry: { point: point(0, 0) } },
      { id: 'target', role: 'green', geometry: surface(-5, 5) },
      { id: 'neighbour', role: 'green', geometry: surface(25, 35) },
      { id: 'water', role: 'water', geometry: surface(30, 40) },
    ],
    associations: [
      { hole: 'F4', role: 'route', feature: 'route' },
      { hole: 'F4', role: 'tee', feature: 'tee' },
      { hole: 'F4', role: 'target-green', feature: 'target' },
    ],
    boundary: { status: 'unknown' },
    verification: { status: 'unverified' },
  });
  const pilot = coursePilot(course);
  const view = pilot.holes[0]?.view;
  if (!view?.greenAnchor || !view.surfaces)
    throw new Error('Expected a mapped hole view');
  const model = demoModels()[0];
  if (!model) throw new Error('Expected demo model');
  const result = evaluateApproach(
    {
      player: { x: 0, y: 0 },
      centre: view.greenAnchor,
      surfaces: view.surfaces,
    },
    view.greenAnchor,
    {
      ...model,
      landings: [
        { forwardM: 100, rightM: 0, weight: 1, visitId: 'demo' },
        { forwardM: 100, rightM: 28, weight: 1, visitId: 'demo' },
        { forwardM: 100, rightM: 32, weight: 1, visitId: 'demo' },
      ],
    },
  );
  expect(result.markers.map(({ outcome }) => outcome)).toEqual([
    'green',
    'other',
    'unknown',
  ]);
  expect(result.frequencies.green).toBeCloseTo(1 / 3);
});

it('lists mapped and unmapped holes with scorecard metadata', () => {
  const east = 700_000;
  const north = 6_200_000;
  const point = (x: number, y: number) => [east + x, north + y];
  const surface = (west: number, east: number) => ({
    polygon: [
      {
        outer: [
          point(west, 95),
          point(east, 95),
          point(east, 105),
          point(west, 105),
        ],
      },
    ],
  });
  const course = parseCourseGeometry({
    format: 'shotwise-course-geometry',
    version: 1,
    id: 'city-golf-copenhagen',
    name: 'City Golf Copenhagen',
    coordinates: {
      system: 'projected',
      crs: 'EPSG:25832',
      axes: 'easting-northing',
      units: 'metre',
      origin: { easting: east, northing: north },
    },
    source: {
      provider: 'Test fixture',
      snapshot: '2026-12-08T21:21:32Z',
      url: 'https://example.com/source',
      attribution: 'Example data',
      localOnly: true,
      license: { id: 'Test licence', url: 'https://example.com/licence' },
    },
    holes: [
      { id: '1', number: 1, par: 4, status: 'mapped' },
      { id: '2', number: 2, par: 4, status: 'unmapped' },
    ],
    features: [
      {
        id: 'route',
        role: 'route',
        geometry: { line: [point(0, 0), point(0, 100)] },
      },
      { id: 'tee', role: 'tee', geometry: { point: point(0, 0) } },
      { id: 'target', role: 'green', geometry: surface(-5, 5) },
      { id: 'practice', role: 'other', geometry: surface(25, 35) },
    ],
    associations: [
      { hole: '1', role: 'route', feature: 'route' },
      { hole: '1', role: 'tee', feature: 'tee' },
      { hole: '1', role: 'target-green', feature: 'target' },
    ],
    boundary: { status: 'unknown' },
    verification: { status: 'unverified' },
  });
  const pilot = coursePilot(course);
  expect(pilot.holes.map(({ id, status, par }) => ({ id, status, par }))).toEqual([
    { id: '1', status: 'mapped', par: 4 },
    { id: '2', status: 'unmapped', par: 4 },
  ]);
  expect(mappedHoleView(pilot, '1')?.greenAnchor).toBeDefined();
  expect(mappedHoleView(pilot, '2')).toBeUndefined();
  // Unassociated context features render as unknown, never as hazards.
  expect(pilot.surfaces).toContainEqual({
    id: 'practice',
    kind: 'unknown',
    polygons: expect.anything(),
  });
});

it('scores only the selected hole’s target green as green', () => {
  const east = 700_000;
  const north = 6_200_000;
  const point = (x: number, y: number) => [east + x, north + y];
  const greenAt = (x: number, y: number) => ({
    polygon: [
      {
        outer: [
          point(x - 5, y - 5),
          point(x + 5, y - 5),
          point(x + 5, y + 5),
          point(x - 5, y + 5),
        ],
      },
    ],
  });
  const base = {
    format: 'shotwise-course-geometry',
    version: 1,
    id: 'multi',
    name: 'Multi Hole',
    coordinates: {
      system: 'projected',
      crs: 'EPSG:25832',
      axes: 'easting-northing',
      units: 'metre',
      origin: { easting: east, northing: north },
    },
    source: {
      provider: 'Test fixture',
      snapshot: '2026-12-08T21:21:32Z',
      url: 'https://example.com/source',
      attribution: 'Example data',
      localOnly: true,
      license: { id: 'Test licence', url: 'https://example.com/licence' },
    },
    boundary: { status: 'unknown' },
    verification: { status: 'unverified' },
  } as const;
  const course = parseCourseGeometry({
    ...base,
    holes: [{ id: '1', number: 1 }, { id: '2', number: 2 }],
    features: [
      { id: 'route1', role: 'route', geometry: { line: [point(0, 0), point(0, 100)] } },
      { id: 'tee1', role: 'tee', geometry: { point: point(0, 0) } },
      { id: 'green1', role: 'green', geometry: greenAt(0, 100) },
      { id: 'route2', role: 'route', geometry: { line: [point(50, 0), point(50, 100)] } },
      { id: 'tee2', role: 'tee', geometry: { point: point(50, 0) } },
      { id: 'green2', role: 'green', geometry: greenAt(50, 100) },
    ],
    associations: [
      { hole: '1', role: 'route', feature: 'route1' },
      { hole: '1', role: 'tee', feature: 'tee1' },
      { hole: '1', role: 'target-green', feature: 'green1' },
      { hole: '2', role: 'route', feature: 'route2' },
      { hole: '2', role: 'tee', feature: 'tee2' },
      { hole: '2', role: 'target-green', feature: 'green2' },
    ],
  });
  const pilot = coursePilot(course);
  const view1 = mappedHoleView(pilot, '1');
  const view2 = mappedHoleView(pilot, '2');
  if (!view1?.surfaces || !view2?.surfaces) throw new Error('Expected views');
  const kindOf = (surfaces: readonly { id: string; kind: string }[], id: string) =>
    surfaces.find((s) => s.id === id)?.kind;
  // Each hole's view scores only its own target green as green.
  expect(kindOf(view1.surfaces, 'green1')).toBe('green');
  expect(kindOf(view1.surfaces, 'green2')).toBe('other-green');
  expect(kindOf(view2.surfaces, 'green2')).toBe('green');
  expect(kindOf(view2.surfaces, 'green1')).toBe('other-green');
  // Context surfaces (no hole selected) score no green at all.
  expect(kindOf(pilot.surfaces, 'green1')).toBe('other-green');
  expect(kindOf(pilot.surfaces, 'green2')).toBe('other-green');
  // A landing on hole 2's green is 'other', not 'green', when hole 1 is selected.
  const model = demoModels()[0];
  if (!model) throw new Error('Expected demo model');
  const onOtherGreen = evaluateApproach(
    { player: { x: 0, y: 0 }, centre: view1.greenAnchor!, surfaces: view1.surfaces },
    { x: 50, y: 100 },
    {
      ...model,
      landings: [
        { forwardM: Math.hypot(50, 100), rightM: 0, weight: 1, visitId: 'demo' },
      ],
    },
  );
  expect(onOtherGreen.frequencies.green).toBe(0);
  expect(onOtherGreen.frequencies.other).toBe(1);
});
