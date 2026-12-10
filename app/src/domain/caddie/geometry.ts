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
