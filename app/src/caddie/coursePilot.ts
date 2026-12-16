import type { MappedSurface, Point } from '../domain/caddie/approach';

export type CourseMapContext = {
  label: string;
  route?: readonly Point[];
  tees?: readonly Point[];
  greenAnchor?: Point;
  /** Evaluation and render surfaces for this hole: only its target green
   * counts as a successful green. */
  surfaces?: readonly MappedSurface[];
};
export type HoleStatus = 'mapped' | 'unmapped';
export type HolePilot = {
  id: string;
  number?: number;
  par?: number;
  status: HoleStatus;
  /** Present for mapped holes: the route, tees and target green anchor. */
  view?: CourseMapContext;
};
export type CoursePilot = {
  id: string;
  name: string;
  holes: readonly HolePilot[];
  surfaces: readonly MappedSurface[];
  attribution: string;
  attributionUrl: string;
  license: string;
  licenseUrl: string;
  extracted: string;
  sourceUrl: string;
  verificationNotes: string[];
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
