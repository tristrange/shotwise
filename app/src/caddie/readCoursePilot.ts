import {
  featuresForHole,
  parseCourseGeometryText,
  type CourseGeometry,
} from '../domain/caddie/course';
import { containsSurface, type Point } from '../domain/caddie/geometry';
import type { CourseMapContext, CoursePilot, HolePilot } from './coursePilot';

const MAX_COURSE_BYTES = 2 * 1024 * 1024;

function ringCentre(ring: readonly Point[]) {
  const centre = ring.reduce(
    (sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }),
    { x: 0, y: 0 },
  );
  return { x: centre.x / ring.length, y: centre.y / ring.length };
}

function holeView(
  course: CourseGeometry,
  holeId: string,
  label: string,
): CourseMapContext {
  const route = featuresForHole(course, holeId, 'route')[0]?.geometry;
  const targetGreen = featuresForHole(course, holeId, 'target-green')[0];
  const green = targetGreen?.geometry;
  if (!targetGreen || route?.kind !== 'line' || green?.kind !== 'polygon')
    throw new RangeError(
      'The selected hole needs a routing line and target green.',
    );

  const firstRing = green.polygon[0]?.outer;
  const end = route.line.at(-1);
  if (!firstRing || !end)
    throw new RangeError('The selected hole needs a usable route and green.');
  const middle = ringCentre(firstRing);
  const greenAnchor = [middle, end, ...firstRing].find((point) =>
    containsSurface(green.polygon, point),
  );
  if (!greenAnchor)
    throw new RangeError('No target point found for the selected green.');

  const tees = featuresForHole(course, holeId, 'tee').flatMap(
    ({ geometry }) => {
      if (geometry.kind === 'point') return [geometry.point];
      if (geometry.kind === 'polygon')
        return geometry.polygon.map(({ outer }) => ringCentre(outer));
      return [];
    },
  );

  return { label, route: route.line, tees, greenAnchor };
}

export function coursePilot(course: CourseGeometry): CoursePilot {
  const targetGreenIds = new Set(
    course.associations
      .filter(({ role }) => role === 'target-green')
      .map(({ feature }) => feature),
  );
  const holes: HolePilot[] = course.holes.map((hole) => {
    const label = `${course.name} · ${hole.id}`;
    if (hole.status === 'unmapped')
      return {
        id: hole.id,
        number: hole.number,
        par: hole.par,
        status: 'unmapped',
      };
    return {
      id: hole.id,
      number: hole.number,
      par: hole.par,
      status: 'mapped',
      view: holeView(course, hole.id, label),
    };
  });
  return {
    id: course.id,
    name: course.name,
    holes,
    surfaces: course.features.flatMap(
      ({ id, role, geometry, verification }) => {
        if (geometry.kind !== 'polygon' || role === 'route') return [];
        const kind =
          role === 'other' ||
          (role === 'out-of-bounds' && verification !== 'verified')
            ? 'unknown'
            : role === 'tee'
              ? 'fairway'
              : role === 'green' && !targetGreenIds.has(id)
                ? 'other-green'
                : role;
        return [{ id, kind, polygons: geometry.polygon }];
      },
    ),
    attribution: course.source.attribution,
    attributionUrl: course.source.attributionUrl ?? course.source.url,
    license: course.source.license.id,
    licenseUrl: course.source.license.url,
    extracted: course.source.snapshot.slice(0, 10),
    sourceUrl: course.source.url,
  };
}

/** View for a mapped hole, or undefined for unmapped/absent holes. */
export function mappedHoleView(
  pilot: CoursePilot,
  holeId: string,
): CourseMapContext | undefined {
  const hole = pilot.holes.find((entry) => entry.id === holeId);
  return hole?.status === 'mapped' ? hole.view : undefined;
}

export async function readCoursePilot(file: File) {
  if (file.size > MAX_COURSE_BYTES)
    throw new RangeError('Course file exceeds 2 MB.');
  return coursePilot(parseCourseGeometryText(await file.text()));
}
