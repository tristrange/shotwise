import type { MouseEvent } from 'react';
import {
  type Approach,
  type MappedSurface,
  type Outcome,
  type Point,
} from '../domain/caddie/approach';
import { surfacePath } from '../domain/caddie/geometry';

export type CourseMapContext = {
  label: string;
  route: readonly Point[];
  tees: readonly Point[];
  greenAnchor: Point;
};
type View = { x: number; y: number; width: number; height: number };
const paintOrder: readonly MappedSurface['kind'][] = [
  'fairway',
  'unknown',
  'other-green',
  'green',
  'bunker',
  'water',
  'out-of-bounds',
];

function frame(
  hole: Approach,
  course: CourseMapContext | undefined,
  zoom: boolean,
): View {
  if (!course)
    return zoom
      ? { x: -76, y: -hole.centre.y - 47, width: 152, height: 111 }
      : { x: -96, y: -224, width: 192, height: 244 };
  if (zoom)
    return {
      x: hole.centre.x - 67,
      y: -hole.centre.y - 53,
      width: 134,
      height: 106,
    };
  const points = [...course.route, ...course.tees, hole.player, hole.centre];
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => -y);
  const x = Math.min(...xs) - 48;
  const y = Math.min(...ys) - 48;
  return {
    x,
    y,
    width: Math.max(...xs) + 48 - x,
    height: Math.max(...ys) + 48 - y,
  };
}

function scaleSize(width: number) {
  return width >= 225 ? 50 : width >= 145 ? 25 : 20;
}

export function LandingMap({
  hole,
  course,
  aim,
  markers,
  zoom,
  onMapPoint,
}: {
  hole: Approach;
  course?: CourseMapContext;
  aim: Point;
  markers: readonly { point: Point; outcome: Outcome }[];
  zoom: boolean;
  onMapPoint?: (point: Point) => void;
}) {
  const view = frame(hole, course, zoom);
  const { player, centre } = hole;
  const surfaces: readonly MappedSurface[] =
    'surfaces' in hole
      ? hole.surfaces
      : [
          {
            id: 'green',
            kind: 'green',
            polygons: [{ outer: hole.green, holes: [] }],
          },
          ...hole.hazards.map(({ kind, ring }) => ({
            id: kind,
            kind,
            polygons: [{ outer: ring, holes: [] }],
          })),
        ];
  const scale = scaleSize(view.width);
  const mapScale = Math.min(view.width, view.height) / 170;

  function pickPoint(event: MouseEvent<SVGSVGElement>) {
    if (!onMapPoint) return;
    const svg = event.currentTarget;
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const { x, y } = point.matrixTransform(matrix.inverse());
    if (
      x >= view.x &&
      x <= view.x + view.width &&
      y >= view.y &&
      y <= view.y + view.height
    )
      onMapPoint({ x, y: -y });
  }

  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- The labelled sliders provide keyboard access to ball, target and aim.
    <svg
      className="landing-map"
      viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
      role="img"
      aria-label={
        zoom
          ? 'Landing area and first-landing markers'
          : `${course?.label ?? 'Virtual hole'} with ball, aim and first-landing markers`
      }
      onClick={onMapPoint ? pickPoint : undefined}
      data-interactive={Boolean(onMapPoint)}
    >
      <defs>
        <pattern
          id="caddie-sand"
          width="4"
          height="4"
          patternUnits="userSpaceOnUse"
        >
          <circle cx="1" cy="1" r=".45" className="sand-grain" />
        </pattern>
        <pattern
          id="caddie-water"
          width="8"
          height="5"
          patternUnits="userSpaceOnUse"
        >
          <path d="M 0 2.5 Q 2 .8 4 2.5 T 8 2.5" className="water-line" />
        </pattern>
      </defs>
      {!course && (
        <>
          <path
            className="map-turf"
            d="M -35 20 C -45 -22 -23 -67 -28 -110 S -53 -188 -24 -213 Q -2 -233 28 -211 C 61 -190 40 -156 36 -132 S 27 -69 35 -45 Q 46 -13 35 20 Z"
          />
          {[25, 50, 75, 100, 125, 150, 175, 200].map((distance) => (
            <g key={distance} className="map-grid">
              <line x1="-84" x2="84" y1={-distance} y2={-distance} />
            </g>
          ))}
        </>
      )}
      {paintOrder.flatMap((layer) =>
        surfaces
          .filter(({ kind }) => kind === layer)
          .map(({ id, kind, polygons }) => (
            <g key={id} data-surface={kind}>
              {polygons.map((polygon, index) => {
                const d = surfacePath([polygon]);
                return (
                  <g key={index}>
                    <path className={`map-${kind}`} d={d} fillRule="evenodd" />
                    {(kind === 'water' || kind === 'bunker') && (
                      <path
                        fill={`url(#caddie-${kind === 'water' ? 'water' : 'sand'})`}
                        d={d}
                        fillRule="evenodd"
                      />
                    )}
                  </g>
                );
              })}
            </g>
          )),
      )}
      {course && (
        <>
          <polyline
            className="map-route"
            points={course.route.map(({ x, y }) => `${x},${-y}`).join(' ')}
          />
          {course.tees.map(({ x, y }, i) => (
            <rect
              key={i}
              className="map-tee"
              x={x - 1.8}
              y={-y - 1.8}
              width="3.6"
              height="3.6"
              rx=".7"
            />
          ))}
        </>
      )}
      <line
        className="map-aim"
        x1={player.x}
        y1={-player.y}
        x2={aim.x}
        y2={-aim.y}
      />
      {markers.map(({ point, outcome }, index) => (
        <circle
          key={index}
          cx={point.x}
          cy={-point.y}
          r={1.3 * mapScale}
          className={`map-shot outcome-${outcome}`}
          data-outcome={outcome}
        />
      ))}
      <g
        transform={`translate(${centre.x} ${-centre.y}) scale(${mapScale})`}
        className="map-pin"
      >
        <path d="M 0 0 V -12 L 7 -9 L 0 -7" />
        <circle r="1.25" />
      </g>
      <g
        transform={`translate(${aim.x} ${-aim.y}) scale(${mapScale})`}
        className="map-crosshair"
      >
        <circle r="3.15" />
        <path d="M -5 0 H -3.2 M 3.2 0 H 5 M 0 -5 V -3.2 M 0 3.2 V 5" />
      </g>
      <circle
        cx={player.x}
        cy={-player.y}
        r={2.55 * mapScale}
        className="map-ball"
        data-testid="map-player"
      />
      <g
        className="map-reference"
        transform={`translate(${view.x + 8 * mapScale} ${view.y + view.height - 10 * mapScale})`}
      >
        <path d={`M0,-2 V2 M0,0 H${scale} M${scale},-2 V2`} />
        <text
          x={scale / 2}
          y={-3.5 * mapScale}
          textAnchor="middle"
          fontSize={5.5 * mapScale}
        >
          {scale} m
        </text>
      </g>
      <g
        className="map-reference"
        transform={`translate(${view.x + view.width - 11 * mapScale} ${view.y + 16 * mapScale}) scale(${mapScale})`}
      >
        <text y="-4" textAnchor="middle" fontSize="5.5">
          {course ? 'N' : 'UP'}
        </text>
        <path d="M -2.4 4 L 0 0 L 2.4 4 M 0 0 V 9" />
      </g>
    </svg>
  );
}
