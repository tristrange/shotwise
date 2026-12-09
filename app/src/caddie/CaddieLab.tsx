import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Crosshair,
  Flag,
  MoveLeft,
  MoveRight,
  Target,
} from 'lucide-react';
import {
  evaluateApproach,
  optimizeApproach,
  LANDING_OUTCOMES as outcomes,
  type Approach,
  type Frequencies,
  type Objective,
  type Outcome,
  type Point,
} from '../domain/caddie/approach';
import {
  Badge,
  Button,
  Disclosure,
  IconButton,
  Select,
  Slider,
  clamp,
} from '../components/ds';
import {
  aimAt,
  DEFAULT_SCENARIO,
  DEMO_CLUBS,
  demoModels,
  makeApproach,
  MAX_AIM_OFFSET,
} from './scenario';

const models = demoModels();
const outcomeLabels: Record<Outcome, string> = {
  green: 'Green',
  bunker: 'Bunker',
  water: 'Water',
  other: 'Other',
};
type SearchObjective = Exclude<Objective['kind'], 'weighted'>;
const objectives = [
  { label: 'Most green landings', value: 'green' },
  { label: 'Fewest water landings', value: 'water' },
  { label: 'Closest to centre on average', value: 'distance' },
] satisfies { label: string; value: SearchObjective }[];
const clubOptions = DEMO_CLUBS.map(({ id, label }) => ({ value: id, label }));
const hazardOptions = [
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
  { value: 'off', label: 'Off' },
] satisfies { value: typeof DEFAULT_SCENARIO.waterSide; label: string }[];
const formatMetres = (value: number) => `${value} m`;
const percent = (value: number) =>
  value > 0 && value < 0.005
    ? '<1%'
    : new Intl.NumberFormat('en', { style: 'percent' }).format(value);
const offsetLabel = (value: number) =>
  value === 0
    ? 'Centre'
    : `${Math.abs(value)} m ${value < 0 ? 'left' : 'right'}`;

function ringPoints(ring: readonly Point[]) {
  return ring.map(({ x, y }) => `${x},${-y}`).join(' ');
}

function LandingMap({
  hole,
  aim,
  markers,
  zoom,
}: {
  hole: Approach;
  aim: Point;
  markers: ReturnType<typeof evaluateApproach>['markers'];
  zoom: boolean;
}) {
  const { player, centre } = hole;
  return (
    <svg
      className="landing-map"
      viewBox={zoom ? `-76 ${-centre.y - 40} 152 108` : '-110 -225 220 246'}
      role="img"
      aria-label={
        zoom
          ? 'Landing area and first-landing markers'
          : 'Virtual hole with ball, aim and first-landing markers'
      }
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
      <path
        className="map-turf"
        d="M -35 20 C -45 -22 -23 -67 -28 -110 S -53 -188 -24 -213 Q -2 -233 28 -211 C 61 -190 40 -156 36 -132 S 27 -69 35 -45 Q 46 -13 35 20 Z"
      />
      {[25, 50, 75, 100, 125, 150, 175, 200].map((distance) => (
        <g key={distance} className="map-grid">
          <line x1="-84" x2="84" y1={-distance} y2={-distance} />
          <text x="-87" y={-distance + 1.5} textAnchor="end">
            {distance} m
          </text>
        </g>
      ))}
      <polygon className="map-green" points={ringPoints(hole.green)} />
      {hole.hazards
        .filter(({ kind }) => kind === 'bunker')
        .map(({ kind, ring }) => (
          <g key={kind}>
            <polygon className="map-bunker" points={ringPoints(ring)} />
            <polygon fill="url(#caddie-sand)" points={ringPoints(ring)} />
          </g>
        ))}
      {hole.hazards
        .filter(({ kind }) => kind === 'water')
        .map(({ kind, ring }) => (
          <g key={kind}>
            <polygon className="map-water" points={ringPoints(ring)} />
            <polygon fill="url(#caddie-water)" points={ringPoints(ring)} />
          </g>
        ))}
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
          r="1.25"
          className={`map-shot outcome-${outcome}`}
          data-outcome={outcome}
        />
      ))}
      <g transform={`translate(${centre.x} ${-centre.y})`} className="map-pin">
        <path d="M 0 0 V -10 L 5.5 -8 L 0 -6" />
        <circle r="1.2" />
      </g>
      <g transform={`translate(${aim.x} ${-aim.y})`} className="map-crosshair">
        <circle r="3.15" />
        <path d="M -5 0 H -3.2 M 3.2 0 H 5 M 0 -5 V -3.2 M 0 3.2 V 5" />
      </g>
      <circle cx={player.x} cy={-player.y} r="2.35" className="map-ball" />
      <text x={player.x} y={10} textAnchor="middle" className="map-ball-label">
        BALL
      </text>
    </svg>
  );
}

function FrequencyTiles({ frequencies }: { frequencies: Frequencies }) {
  return (
    <div className="landing-totals" aria-label="Landing frequencies">
      {outcomes.map((outcome) => (
        <div key={outcome} className={`landing-total outcome-${outcome}`}>
          <span>
            <i />
            {outcomeLabels[outcome]}
          </span>
          <strong data-testid={`frequency-${outcome}`}>
            {percent(frequencies[outcome])}
          </strong>
        </div>
      ))}
    </div>
  );
}

export default function CaddieLab() {
  const [scenario, setScenario] = useState(DEFAULT_SCENARIO);
  const [clubId, setClub] = useState('7i');
  const [offset, setOffset] = useState(0);
  const [objective, setObjective] = useState<SearchObjective>('green');
  const [status, setStatus] = useState('');
  const [zoom, setZoom] = useState(false);
  const hole = useMemo(() => makeApproach(scenario), [scenario]);
  const aim = useMemo(() => aimAt(hole, offset), [hole, offset]);
  const comparisons = useMemo(
    () =>
      models.map((model) => ({
        model,
        result: evaluateApproach(hole, aim, model),
      })),
    [hole, aim],
  );
  const selected = comparisons.find(({ model }) => model.clubId === clubId);
  if (!selected) return null;
  const { model, result } = selected;

  function updateScenario<K extends keyof typeof scenario>(
    key: K,
    value: (typeof scenario)[K],
  ) {
    setStatus('');
    setScenario((current) => ({ ...current, [key]: value }));
  }
  function changeAim(value: number) {
    setStatus('');
    setOffset(clamp(value, -MAX_AIM_OFFSET, MAX_AIM_OFFSET));
  }
  function changeClub(value: string) {
    setStatus('');
    setClub(value);
  }
  function findAim() {
    const aims = Array.from({ length: 2 * MAX_AIM_OFFSET + 1 }, (_, i) =>
      aimAt(hole, i - MAX_AIM_OFFSET),
    );
    const action = optimizeApproach({
      hole,
      models,
      aims,
      objective: { kind: objective },
    });
    if (!action) return;
    const nextOffset = action.aim.x - hole.centre.x;
    setClub(action.clubId);
    setOffset(nextOffset);
    setStatus(
      `${DEMO_CLUBS.find(({ id }) => id === action.clubId)?.label ?? action.clubId} · ${offsetLabel(nextOffset)}`,
    );
  }

  return (
    <div className="caddie-shell">
      <header className="caddie-header">
        <div className="caddie-brand">
          <span className="caddie-brand-icon">
            <Flag size={16} aria-hidden />
          </span>
          Shotwise
        </div>
        <a href="./">
          Practice app <ArrowUpRight size={14} aria-hidden />
        </a>
      </header>
      <main className="caddie-main">
        <div className="caddie-heading">
          <div>
            <h1>Caddie Lab</h1>
            <p>Virtual approach</p>
          </div>
          <Badge tone="warn">Synthetic demo</Badge>
        </div>
        <div className="caddie-workspace">
          <section className="caddie-card map-card" aria-labelledby="map-title">
            <div className="map-header">
              <div>
                <h2 id="map-title">First landings</h2>
                <p>{scenario.distance} m to green centre</p>
              </div>
              <Button
                variant="secondary"
                onClick={() => setZoom(!zoom)}
                aria-pressed={zoom}
              >
                <Crosshair size={16} aria-hidden /> Landing area
              </Button>
            </div>
            <LandingMap
              hole={hole}
              aim={aim}
              markers={result.markers}
              zoom={zoom}
            />
            <FrequencyTiles frequencies={result.frequencies} />
            <div className="aim-control">
              <IconButton
                label="Aim 1 metre left"
                onClick={() => changeAim(offset - 1)}
                disabled={offset <= -MAX_AIM_OFFSET}
              >
                <MoveLeft size={17} aria-hidden />
              </IconButton>
              <Slider
                label="Aim offset"
                value={offset}
                min={-MAX_AIM_OFFSET}
                max={MAX_AIM_OFFSET}
                onChange={changeAim}
                format={offsetLabel}
              />
              <IconButton
                label="Aim 1 metre right"
                onClick={() => changeAim(offset + 1)}
                disabled={offset >= MAX_AIM_OFFSET}
              >
                <MoveRight size={17} aria-hidden />
              </IconButton>
            </div>
          </section>
          <div className="caddie-controls">
            <section
              className="caddie-card control-card"
              aria-labelledby="shot-title"
            >
              <h2 id="shot-title">Plan your shot</h2>
              <Select
                label="Demo club"
                value={clubId}
                onChange={changeClub}
                options={clubOptions}
              />
              <Slider
                label="Distance to green centre"
                format={formatMetres}
                value={scenario.distance}
                min={80}
                max={195}
                onChange={(value) => updateScenario('distance', value)}
              />
              <Disclosure className="caddie-details" summary="Edit hole">
                <Slider
                  label="Ball position"
                  value={scenario.playerX}
                  min={-20}
                  max={20}
                  onChange={(value) => updateScenario('playerX', value)}
                  format={offsetLabel}
                />
                <div className="control-pair">
                  <Slider
                    label="Green width"
                    format={formatMetres}
                    value={scenario.width}
                    min={16}
                    max={52}
                    onChange={(value) => updateScenario('width', value)}
                  />
                  <Slider
                    label="Green depth"
                    format={formatMetres}
                    value={scenario.depth}
                    min={12}
                    max={48}
                    onChange={(value) => updateScenario('depth', value)}
                  />
                </div>
                <div className="control-pair">
                  <Select
                    label="Bunker side"
                    value={scenario.bunkerSide}
                    onChange={(value) => updateScenario('bunkerSide', value)}
                    options={hazardOptions}
                  />
                  <Select
                    label="Water side"
                    value={scenario.waterSide}
                    onChange={(value) => updateScenario('waterSide', value)}
                    options={hazardOptions}
                  />
                </div>
                {scenario.bunkerSide !== 'off' && (
                  <Slider
                    label="Bunker lateral offset"
                    format={formatMetres}
                    value={scenario.bunkerOffset}
                    min={-4}
                    max={15}
                    onChange={(value) => updateScenario('bunkerOffset', value)}
                  />
                )}
                {scenario.waterSide !== 'off' && (
                  <Slider
                    label="Water lateral offset"
                    format={formatMetres}
                    value={scenario.waterOffset}
                    min={-4}
                    max={15}
                    onChange={(value) => updateScenario('waterOffset', value)}
                  />
                )}
              </Disclosure>
            </section>
            <section
              className="caddie-card control-card comparison-card"
              aria-labelledby="compare-title"
            >
              <h2 id="compare-title">Compare clubs</h2>
              <table
                className="caddie-comparison"
                aria-label="Club comparison at current aim"
              >
                <thead>
                  <tr>
                    <th scope="col">Club</th>
                    {outcomes.map((outcome) => (
                      <th key={outcome} scope="col">
                        {outcomeLabels[outcome]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {comparisons.map(({ model: row, result: comparison }) => (
                    <tr
                      key={row.clubId}
                      className={
                        row.clubId === clubId ? 'is-selected' : undefined
                      }
                    >
                      <th scope="row">
                        <button
                          onClick={() => changeClub(row.clubId)}
                          aria-pressed={row.clubId === clubId}
                        >
                          {row.clubId}
                        </button>
                      </th>
                      {outcomes.map((outcome) => (
                        <td key={outcome}>
                          {percent(comparison.frequencies[outcome])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="search-controls">
                <Select
                  label="Search objective"
                  value={objective}
                  onChange={(value) => {
                    setObjective(value);
                    setStatus('');
                  }}
                  options={objectives}
                />
                <Button
                  variant="secondary"
                  className="search-button"
                  onClick={findAim}
                >
                  <Target size={17} aria-hidden /> Find club &amp; aim
                </Button>
              </div>
              <p
                className="search-status"
                role="status"
                aria-label="Strategy result"
              >
                {status}
              </p>
            </section>
          </div>
        </div>
        <Disclosure
          className="caddie-details methodology"
          summary="About these landings"
        >
          <p>
            {model.evidence.used} simulated shots across{' '}
            {model.evidence.qualifyingVisits} fictional visits for this club.
            Visits carry equal weight and include short and wide mishits. The
            search compares every whole-metre aim offset from 24 m left to 24 m
            right.
          </p>
          <p>
            Percentages include the full map and are rounded independently.
            These are first landings. Roll, hazard crossings and your personal
            performance require separate evidence.
          </p>
        </Disclosure>
      </main>
    </div>
  );
}
