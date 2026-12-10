/** Local metric coordinates. Course x is east and y is north. */
export type Point = { x: number; y: number };
export type Polygon = {
  outer: readonly Point[];
  holes: readonly (readonly Point[])[];
};
export type MultiPolygon = readonly Polygon[];

const EDGE_TOLERANCE_M = 1e-8;

function ringLocation(ring: readonly Point[], point: Point) {
  let previous = ring.at(-1);
  if (!previous || ring.length < 3) return 'outside';
  let inside = false;
  for (const current of ring) {
    const dx = current.x - previous.x;
    const dy = current.y - previous.y;
    const px = point.x - previous.x;
    const py = point.y - previous.y;
    if (
      Math.abs(dx * py - dy * px) <=
        EDGE_TOLERANCE_M * (Math.abs(dx) + Math.abs(dy)) &&
      point.x >= Math.min(previous.x, current.x) - EDGE_TOLERANCE_M &&
      point.x <= Math.max(previous.x, current.x) + EDGE_TOLERANCE_M &&
      point.y >= Math.min(previous.y, current.y) - EDGE_TOLERANCE_M &&
      point.y <= Math.max(previous.y, current.y) + EDGE_TOLERANCE_M
    )
      return 'edge';
    if (current.y > point.y !== previous.y > point.y && px < (dx * py) / dy)
      inside = !inside;
    previous = current;
  }
  return inside ? 'inside' : 'outside';
}

export function containsPoint(ring: readonly Point[], point: Point): boolean {
  return ringLocation(ring, point) !== 'outside';
}

export function prepareSurface(surface: MultiPolygon) {
  const parts = surface.map(({ outer, holes }) => {
    for (const ring of [outer, ...holes]) {
      const first = ring[0];
      if (!first || ring.length < 3)
        throw new RangeError('Polygon ring needs at least three vertices');
      let area = 0;
      let previous = ring.at(-1) ?? first;
      for (const point of ring) {
        area +=
          (previous.x - first.x) * (point.y - first.y) -
          (point.x - first.x) * (previous.y - first.y);
        previous = point;
      }
      if (!Number.isFinite(area) || area === 0)
        throw new RangeError('Polygon ring must have finite, non-zero area');
    }

    let west = Infinity;
    let east = -Infinity;
    let south = Infinity;
    let north = -Infinity;
    for (const { x, y } of outer) {
      west = Math.min(west, x);
      east = Math.max(east, x);
      south = Math.min(south, y);
      north = Math.max(north, y);
    }
    return { outer, holes, west, east, south, north };
  });

  // Shorelines and interior ring edges belong to their polygon. Only a
  // hole's strict interior is removed. Separate polygon parts form a union.
  return (point: Point) =>
    parts.some(
      ({ outer, holes, west, east, south, north }) =>
        point.x >= west - EDGE_TOLERANCE_M &&
        point.x <= east + EDGE_TOLERANCE_M &&
        point.y >= south - EDGE_TOLERANCE_M &&
        point.y <= north + EDGE_TOLERANCE_M &&
        containsPoint(outer, point) &&
        !holes.some((ring) => ringLocation(ring, point) === 'inside'),
    );
}

export function containsSurface(surface: MultiPolygon, point: Point) {
  return prepareSurface(surface)(point);
}

/** Render each polygon as its own even-odd path when parts may overlap. */
export function surfacePath(surface: MultiPolygon) {
  return surface
    .flatMap(({ outer, holes }) =>
      [outer, ...holes].map(
        (ring) => `M${ring.map(({ x, y }) => `${x},${-y}`).join(' L')} Z`,
      ),
    )
    .join(' ');
}

function samePoint(a: Point, b: Point) {
  return a.x === b.x && a.y === b.y;
}

function segments(ring: readonly Point[]) {
  const first = ring[0];
  const last = ring.at(-1);
  const vertices =
    first && last && samePoint(first, last) ? ring.slice(0, -1) : ring;
  return vertices.flatMap((a, i) => {
    const b = vertices[(i + 1) % vertices.length];
    return b ? [{ a, b }] : [];
  });
}

function intersect(
  { a, b }: { a: Point; b: Point },
  { a: c, b: d }: { a: Point; b: Point },
) {
  if (
    Math.max(a.x, b.x) < Math.min(c.x, d.x) ||
    Math.max(c.x, d.x) < Math.min(a.x, b.x) ||
    Math.max(a.y, b.y) < Math.min(c.y, d.y) ||
    Math.max(c.y, d.y) < Math.min(a.y, b.y)
  )
    return false;
  const side = (a: Point, b: Point, c: Point) =>
    Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  return (
    side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0
  );
}

/** Validate untrusted course topology once, before using it in the planner. */
export function validateSurface(surface: MultiPolygon) {
  if (!surface.length) throw new RangeError('Surface has no polygons');
  prepareSurface(surface);
  for (const { outer, holes } of surface) {
    const edges = [outer, ...holes].map(segments);
    for (const ring of edges) {
      if (ring.length > 1024)
        throw new RangeError('Course polygon ring exceeds 1,024 vertices');
      for (const [i, edge] of ring.entries()) {
        if (
          samePoint(edge.a, edge.b) ||
          ring.some(
            (other, j) =>
              j > i + 1 &&
              !(i === 0 && j === ring.length - 1) &&
              intersect(edge, other),
          )
        )
          throw new RangeError(
            'Polygon ring has a duplicate vertex or intersects itself',
          );
      }
    }

    for (const [i, hole] of holes.entries()) {
      const first = hole[0];
      if (
        !first ||
        ringLocation(outer, first) !== 'inside' ||
        holes
          .slice(0, i)
          .some(
            (other) =>
              containsPoint(other, first) ||
              other.some((point) => containsPoint(hole, point)),
          ) ||
        edges
          .slice(0, i + 1)
          .some((other) =>
            edges[i + 1]?.some((edge) =>
              other.some((part) => intersect(edge, part)),
            ),
          )
      )
        throw new RangeError(
          'Polygon holes must lie wholly inside the shell and be disjoint',
        );
    }
  }
}
