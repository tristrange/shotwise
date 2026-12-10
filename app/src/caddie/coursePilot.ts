import type { MappedSurface, Point } from '../domain/caddie/approach';
import type { CourseMapContext } from './LandingMap';

export type CoursePilot = CourseMapContext & {
  surfaces: readonly MappedSurface[];
  attribution: string;
  attributionUrl: string;
  license: string;
  licenseUrl: string;
  extracted: string;
  sourceUrl: string;
};

export function routeSegments(route: readonly Point[]) {
  let total = 0;
  const segments = route.slice(1).flatMap((b, index) => {
    const a = route[index];
    if (!a) return [];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (!length) return [];
    const start = total;
    total += length;
    return [{ a, dx, dy, start, end: total, length }];
  });
  return { segments, total };
}

export function positionOnRoute(
  route: ReturnType<typeof routeSegments>,
  distance: number,
) {
  const segment =
    route.segments.find(({ end }) => distance <= end) ?? route.segments.at(-1);
  if (!segment) throw new RangeError('Course route has no usable segment');
  const fraction = Math.max(
    0,
    Math.min(1, (distance - segment.start) / segment.length),
  );
  return {
    x: segment.a.x + fraction * segment.dx,
    y: segment.a.y + fraction * segment.dy,
  };
}
