import { expect, it } from 'vitest';
import { evaluateApproach } from '../domain/caddie/approach';
import { parseCourseGeometry } from '../domain/caddie/course';
import { coursePilot } from './readCoursePilot';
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
  const model = demoModels()[0];
  if (!model) throw new Error('Expected demo model');
  const result = evaluateApproach(
    {
      player: { x: 0, y: 0 },
      centre: pilot.greenAnchor,
      surfaces: pilot.surfaces,
    },
    pilot.greenAnchor,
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
