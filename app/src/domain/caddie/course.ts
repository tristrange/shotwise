import { z } from 'zod';
import { validateSurface, type MultiPolygon, type Point } from './geometry';

const text = z.string().trim().min(1).max(500);
const https = z.url({ protocol: /^https?$/ });
const pair = z.tuple([z.number(), z.number()]);
const ring = z.array(pair).min(3).max(1025);
const polygon = z
  .array(z.object({ outer: ring, holes: z.array(ring).max(64).default([]) }))
  .min(1)
  .max(64);
const osm = z.object({
  type: z.enum(['node', 'way', 'relation']),
  id: z.int().positive(),
});
const role = z.enum([
  'route',
  'tee',
  'green',
  'fairway',
  'bunker',
  'water',
  'other',
  'out-of-bounds',
]);
const associationRole = z.enum([
  'route',
  'tee',
  'target-green',
  'fairway',
  'bunker',
  'water',
  'other',
  'out-of-bounds',
]);
const status = z.enum(['unknown', 'verified']);
const longitude = z.number().min(-180).max(180);
const latitude = z.number().min(-80).max(84);
const easting = z.number().min(100_000).max(900_000);
const northing = z.number().min(0).max(10_000_000);
const coordinates = z.discriminatedUnion('system', [
  z.object({
    system: z.literal('wgs84'),
    order: z.literal('lon-lat'),
    origin: z.object({ lon: longitude, lat: latitude }),
  }),
  z.object({
    system: z.literal('projected'),
    crs: z.enum(['EPSG:25832', 'EPSG:32632']),
    axes: z.literal('easting-northing'),
    units: z.literal('metre'),
    origin: z.object({ easting, northing }),
  }),
]);
const source = z.object({
  provider: text,
  snapshot: z.iso.datetime({ offset: true }),
  url: https,
  attribution: text,
  attributionUrl: https.optional(),
  license: z.object({ id: text, name: text.optional(), url: https }),
  localOnly: z.literal(true),
  sequence: z.int().nonnegative().optional(),
  checksums: z.record(z.string(), text).optional(),
});
const fileSchema = z.object({
  format: z.literal('shotwise-course-geometry'),
  version: z.literal(1),
  id: text,
  name: text,
  coordinates,
  source,
  holes: z
    .array(
      z.object({
        id: text,
        number: z.int().positive().optional(),
        par: z.int().min(3).max(6).optional(),
        // 'mapped' holes carry route/tee/green associations. 'unmapped'
        // holes are declared scorecard metadata (number/par) whose geometry
        // is unknown in the source extract and must not be fabricated.
        status: z.enum(['mapped', 'unmapped']).default('mapped'),
      }),
    )
    .min(1)
    .max(36),
  features: z
    .array(
      z.object({
        id: text,
        role,
        osm: osm.optional(),
        hazard: z.boolean().optional(),
        verification: status.default('unknown'),
        geometry: z.union([
          z.strictObject({ point: pair }),
          z.strictObject({ line: z.array(pair).min(2).max(1024) }),
          z.strictObject({ polygon }),
        ]),
      }),
    )
    .min(3)
    .max(512),
  associations: z
    .array(
      z.object({
        hole: text,
        role: associationRole,
        feature: text,
        status: z.enum(['mapped', 'nearby', 'verified']).default('mapped'),
      }),
    )
    .max(1536),
  boundary: z.object({
    status,
    polygon: polygon.optional(),
    osm: osm.optional(),
    note: text.optional(),
  }),
  verification: z.object({
    status: z.enum(['unverified', 'verified']),
    date: z.iso.date().optional(),
    by: text.optional(),
    notes: z.array(text).max(32).default([]),
  }),
});
type FileGeometry = z.infer<typeof fileSchema>;
type Pair = z.infer<typeof pair>;
type Project = (pair: Pair) => Point;

type FeatureGeometry =
  | { kind: 'point'; point: Point }
  | { kind: 'line'; line: Point[] }
  | { kind: 'polygon'; polygon: MultiPolygon };

type CourseFeature = Omit<FileGeometry['features'][number], 'geometry'> & {
  geometry: FeatureGeometry;
};
export type CourseGeometry = Omit<
  FileGeometry,
  'coordinates' | 'boundary' | 'features'
> & {
  projection: {
    input: FileGeometry['coordinates'];
    output: 'local-metres';
    axes: 'x-east-y-north';
  };
  boundary: Omit<FileGeometry['boundary'], 'polygon'> & {
    polygon: MultiPolygon | undefined;
  };
  features: CourseFeature[];
};

/** Project WGS84 positions to the east/north tangent plane at the supplied
 * origin. The local bundle radius limits ellipsoid-to-plane distortion.
 */
function localProjection(coords: FileGeometry['coordinates']): Project {
  if (coords.system === 'projected') {
    const origin = coords.origin;
    return ([x, y]) => {
      if (!easting.safeParse(x).success || !northing.safeParse(y).success)
        throw new RangeError('Projected coordinate is out of UTM range');
      return { x: x - origin.easting, y: y - origin.northing };
    };
  }
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const ellipsoid = (lon: number, lat: number) => {
    const lambda = radians(lon);
    const phi = radians(lat);
    const sin = Math.sin(phi);
    const e2 = 0.00669437999014;
    const radius = 6378137 / Math.sqrt(1 - e2 * sin * sin);
    return {
      x: radius * Math.cos(phi) * Math.cos(lambda),
      y: radius * Math.cos(phi) * Math.sin(lambda),
      z: radius * (1 - e2) * sin,
    };
  };
  const origin = ellipsoid(coords.origin.lon, coords.origin.lat);
  const sinLon = Math.sin(radians(coords.origin.lon));
  const cosLon = Math.cos(radians(coords.origin.lon));
  const sinLat = Math.sin(radians(coords.origin.lat));
  const cosLat = Math.cos(radians(coords.origin.lat));

  return ([lon, lat]) => {
    if (!longitude.safeParse(lon).success || !latitude.safeParse(lat).success)
      throw new RangeError(
        'WGS84 coordinate is out of longitude or latitude range',
      );
    const point = ellipsoid(lon, lat);
    const x = point.x - origin.x;
    const y = point.y - origin.y;
    const z = point.z - origin.z;
    // The topocentric projection is only valid near the origin. Check
    // geocentric distance before projecting to reject an antipodal point.
    if (Math.hypot(x, y, z) > 10_000)
      throw new RangeError('Coordinate lies over 10 km from the course origin');
    return {
      x: -sinLon * x + cosLon * y,
      y: -sinLat * (cosLon * x + sinLon * y) + cosLat * z,
    };
  };
}

function projectPolygon(
  input: z.infer<typeof polygon>,
  project: Project,
): MultiPolygon {
  const shape = input.map(({ outer, holes }) => ({
    outer: outer.map(project),
    holes: holes.map((ring) => ring.map(project)),
  }));
  validateSurface(shape);
  return shape;
}

export function parseCourseGeometry(input: unknown): CourseGeometry {
  const parsed = fileSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new RangeError(
      `Invalid course file at ${issue?.path.join('.') || 'root'}: ${issue?.message ?? 'unexpected data'}`,
    );
  }
  const {
    coordinates,
    features: rawFeatures,
    holes,
    associations,
    boundary,
    verification,
    ...metadata
  } = parsed.data;
  if (verification.status === 'verified' && !verification.date)
    throw new RangeError('Verified course metadata needs a verification date');
  if (boundary.status === 'verified' && !boundary.polygon)
    throw new RangeError('Verified boundary metadata needs a polygon');
  const toLocal = localProjection(coordinates);
  const project: Project = (pair) => {
    const point = toLocal(pair);
    if (Math.hypot(point.x, point.y) > 10_000)
      throw new RangeError('Coordinate lies over 10 km from the course origin');
    return point;
  };
  const features: CourseFeature[] = rawFeatures.map(
    ({ geometry, ...feature }) => {
      if (
        (feature.role === 'route' && !('line' in geometry)) ||
        (feature.role === 'tee' && 'line' in geometry) ||
        (!['route', 'tee'].includes(feature.role) && !('polygon' in geometry))
      )
        throw new RangeError(`Unexpected geometry for feature "${feature.id}"`);
      return {
        ...feature,
        geometry:
          'point' in geometry
            ? { kind: 'point', point: project(geometry.point) }
            : 'line' in geometry
              ? { kind: 'line', line: geometry.line.map(project) }
              : {
                  kind: 'polygon',
                  polygon: projectPolygon(geometry.polygon, project),
                },
      };
    },
  );
  const byId = new Map(features.map((feature) => [feature.id, feature]));
  const holeIds = new Set(holes.map(({ id }) => id));
  if (byId.size !== features.length || holeIds.size !== holes.length)
    throw new RangeError('Course contains duplicate hole or feature IDs');
  const uniqueAssociations = new Set<string>();
  for (const { hole, feature, role } of associations) {
    const key = JSON.stringify([hole, feature, role]);
    const featureRole = byId.get(feature)?.role;
    if (
      !holeIds.has(hole) ||
      featureRole !== (role === 'target-green' ? 'green' : role) ||
      uniqueAssociations.has(key)
    )
      throw new RangeError(
        `Invalid or duplicate association for hole "${hole}" and feature "${feature}"`,
      );
    uniqueAssociations.add(key);
  }

  const result: CourseGeometry = {
    ...metadata,
    holes,
    associations,
    features,
    verification,
    projection: {
      input: coordinates,
      output: 'local-metres',
      axes: 'x-east-y-north',
    },
    boundary: {
      ...boundary,
      polygon: boundary.polygon && projectPolygon(boundary.polygon, project),
    },
  };
  for (const { id, status } of holes) {
    const route = featuresForHole(result, id, 'route');
    const targetGreens = featuresForHole(result, id, 'target-green');
    const tees = featuresForHole(result, id, 'tee');
    if (status === 'unmapped') {
      if (route.length || targetGreens.length || tees.length)
        throw new RangeError(
          `Unmapped hole "${id}" must not declare route, target-green or tee associations`,
        );
      continue;
    }
    const line = route[0]?.geometry;
    if (
      route.length !== 1 ||
      line?.kind !== 'line' ||
      !line.line.some(
        (point) => point.x !== line.line[0]?.x || point.y !== line.line[0]?.y,
      )
    )
      throw new RangeError(`Hole "${id}" needs one route with distinct points`);
    if (targetGreens.length !== 1 || tees.length === 0)
      throw new RangeError(
        `Hole "${id}" needs one target green and at least one tee`,
      );
  }
  return result;
}

export function featuresForHole(
  course: CourseGeometry,
  holeId: string,
  role: z.infer<typeof associationRole>,
) {
  const ids = new Set(
    course.associations
      .filter((a) => a.hole === holeId && a.role === role)
      .map((a) => a.feature),
  );
  return course.features.filter((feature) => ids.has(feature.id));
}

export function parseCourseGeometryText(text: string) {
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    throw new SyntaxError('Course file must contain valid JSON.');
  }
  return parseCourseGeometry(input);
}
