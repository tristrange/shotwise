import { describe, expect, it } from 'vitest';
import {
  featuresForHole,
  parseCourseGeometry,
  parseCourseGeometryText,
} from './course';

function courseFile(coordinates: unknown, e: number, n: number, delta: number) {
  return {
    format: 'shotwise-course-geometry',
    version: 1,
    id: 'example',
    name: 'Example Golf',
    coordinates,
    source: {
      provider: 'Test fixture',
      snapshot: '2026-12-08T21:21:32Z',
      url: 'https://example.com/source',
      attribution: 'Example data',
      localOnly: true,
      license: { id: 'Test licence', url: 'https://example.com/license' },
    },
    holes: [{ id: '1' }],
    features: [
      {
        id: 'route',
        role: 'route',
        geometry: {
          line: [
            [e, n],
            [e + delta, n],
            [e + delta, n + delta],
          ],
        },
      },
      { id: 'tee', role: 'tee', geometry: { point: [e, n] } },
      {
        id: 'green',
        role: 'green',
        geometry: {
          polygon: [
            {
              outer: [
                [e, n + delta * 0.9],
                [e + 2 * delta, n + delta * 0.9],
                [e + 2 * delta, n + 2 * delta],
                [e, n + 2 * delta],
              ],
            },
          ],
        },
      },
    ],
    associations: [
      { hole: '1', role: 'route', feature: 'route' },
      { hole: '1', role: 'tee', feature: 'tee' },
      { hole: '1', role: 'target-green', feature: 'green' },
    ],
    boundary: { status: 'unknown' },
    verification: { status: 'unverified' },
  };
}

const projected = courseFile(
  {
    system: 'projected',
    crs: 'EPSG:25832',
    axes: 'easting-northing',
    units: 'metre',
    origin: { easting: 700_000, northing: 6_200_000 },
  },
  700_000,
  6_200_000,
  100,
);

describe('local course geometry files', () => {
  it('refuses aerial candidates as simulation geometry', () => {
    expect(() =>
      parseCourseGeometryText(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { status: 'candidate', verification: 'unverified' },
            },
          ],
        }),
      ),
    ).toThrow(/Invalid course file/);
  });

  it('translates projected metres and keeps associations and unknown boundary status', () => {
    const result = parseCourseGeometryText(JSON.stringify(projected));
    expect(featuresForHole(result, '1', 'route')[0]?.geometry).toEqual({
      kind: 'line',
      line: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
      ],
    });
    expect(result.boundary).toMatchObject({ status: 'unknown' });
    expect(result.source.license.id).toBe('Test licence');
  });

  it('projects WGS84 longitude then latitude to a local metric frame', () => {
    const file = courseFile(
      { system: 'wgs84', order: 'lon-lat', origin: { lon: 12.5, lat: 55.8 } },
      12.5,
      55.8,
      0.001,
    );
    const geometry = featuresForHole(parseCourseGeometry(file), '1', 'route')[0]
      ?.geometry;
    if (geometry?.kind !== 'line') throw new Error('Expected the route line');
    // Independent WGS84 inverse-geodesic check using PROJ. The difference
    // between geodesic length and the tangent plane is negligible here.
    expect(geometry.line[1]?.x).toBeCloseTo(62.7146, 3);
    expect(geometry.line[1]?.y).toBeCloseTo(0, 3);
    expect(geometry.line[2]?.y).toBeCloseTo(111.3382, 2);
  });

  it('rejects source and association errors rather than guessing', () => {
    expect(() => parseCourseGeometry({ ...projected, version: 2 })).toThrow(
      /version/,
    );
    expect(() =>
      parseCourseGeometry({
        ...projected,
        source: { ...projected.source, url: 'javascript:alert(1)' },
      }),
    ).toThrow(/source.url/);
    expect(() =>
      parseCourseGeometry({
        ...projected,
        associations: [{ hole: '1', role: 'route', feature: 'tee' }],
      }),
    ).toThrow(/association/);
    expect(() =>
      parseCourseGeometry({ ...projected, boundary: { status: 'verified' } }),
    ).toThrow(/boundary/);
  });
});

describe('hole status', () => {
  it('accepts declared unmapped holes without geometry associations', () => {
    const file = {
      ...projected,
      holes: [
        { id: '1', number: 1, par: 4 },
        { id: '2', number: 2, par: 3, status: 'unmapped' as const },
      ],
    };
    const result = parseCourseGeometry(file);
    expect(result.holes).toEqual([
      { id: '1', number: 1, par: 4, status: 'mapped' },
      { id: '2', number: 2, par: 3, status: 'unmapped' },
    ]);
  });

  it('rejects unmapped holes that still declare route, tee or green associations', () => {
    expect(() =>
      parseCourseGeometry({
        ...projected,
        holes: [{ id: '1', status: 'unmapped' as const }],
      }),
    ).toThrow(/Unmapped hole "1"/);
    expect(() =>
      parseCourseGeometry({
        ...projected,
        holes: [{ id: '1', status: 'unmapped' as const }],
        associations: [
          { hole: '1', role: 'route', feature: 'route' },
        ],
      }),
    ).toThrow(/Unmapped hole "1"/);
  });

  it('still requires route, target green and tee for mapped holes', () => {
    expect(() =>
      parseCourseGeometry({
        ...projected,
        holes: [{ id: '1', status: 'mapped' as const }],
        associations: [
          { hole: '1', role: 'route', feature: 'route' },
          { hole: '1', role: 'target-green', feature: 'green' },
        ],
      }),
    ).toThrow(/at least one tee/);
  });
});
