import { useMemo, useState, type ChangeEvent } from 'react';
import {
  ArrowUpRight,
  Crosshair,
  Flag,
  MoveLeft,
  MoveRight,
} from 'lucide-react';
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
  evaluateApproach,
  type Approach,
  type Candidate,
  type Outcome,
  type Point,
} from '../domain/caddie/approach';
import {
  aimAtOffset,
  bearingOffset,
  compareStrategies,
  lateralAimOffset,
  searchStrategies,
} from '../domain/caddie/strategy';
import { LandingMap, virtualSurfaces } from './LandingMap';
import {
  LandingTotals,
  StrategyPanel,
  formatMetres,
  offsetLabel,
} from './StrategyPanel';
import {
  positionOnRoute,
  routeSegments,
  type CourseMapContext,
  type CoursePilot,
} from './coursePilot';
import { mappedHoleView, readCoursePilot } from './readCoursePilot';
import { ReadinessPanel } from './ReadinessPanel';
import {
  DEFAULT_SCENARIO,
  DEMO_CLUBS,
  demoModels,
  makeApproach,
  MAX_AIM_OFFSET,
} from './scenario';

const models = demoModels();
const clubOptions = DEMO_CLUBS.map(({ id, label }) => ({ value: id, label }));
const virtualOutcomes: readonly Outcome[] = [
  'green',
  'bunker',
  'water',
  'other',
];
const mappedOutcomes: readonly Outcome[] = [...virtualOutcomes, 'unknown'];
const hazardOptions = [
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
  { value: 'off', label: 'Off' },
] satisfies { value: typeof DEFAULT_SCENARIO.waterSide; label: string }[];
const mapTools = [
  { value: 'player', label: 'Ball' },
  { value: 'target', label: 'Target' },
  { value: 'aim', label: 'Aim' },
] as const;
type MapTool = (typeof mapTools)[number]['value'];
type CoursePosition = {
  player: Point;
  target: Point;
  distance: number;
  offRoute: boolean;
};
type LoadedCourse = { fileName: string; pilot: CoursePilot };

function VirtualSettings({
  scenario,
  onChange,
}: {
  scenario: typeof DEFAULT_SCENARIO;
  onChange: <K extends keyof typeof DEFAULT_SCENARIO>(
    key: K,
    value: (typeof DEFAULT_SCENARIO)[K],
  ) => void;
}) {
  return (
    <>
      <Slider
        label="Distance to green centre"
        format={formatMetres}
        value={scenario.distance}
        min={80}
        max={195}
        onChange={(value) => onChange('distance', value)}
      />
      <Disclosure className="caddie-details" summary="Edit virtual hole">
        <Slider
          label="Ball position"
          value={scenario.playerX}
          min={-20}
          max={20}
          onChange={(value) => onChange('playerX', value)}
          format={offsetLabel}
        />
        <div className="control-pair">
          <Slider
            label="Green width"
            format={formatMetres}
            value={scenario.width}
            min={16}
            max={52}
            onChange={(value) => onChange('width', value)}
          />
          <Slider
            label="Green depth"
            format={formatMetres}
            value={scenario.depth}
            min={12}
            max={48}
            onChange={(value) => onChange('depth', value)}
          />
        </div>
        <div className="control-pair">
          <Select
            label="Bunker side"
            value={scenario.bunkerSide}
            onChange={(value) => onChange('bunkerSide', value)}
            options={hazardOptions}
          />
          <Select
            label="Water side"
            value={scenario.waterSide}
            onChange={(value) => onChange('waterSide', value)}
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
            onChange={(value) => onChange('bunkerOffset', value)}
          />
        )}
        {scenario.waterSide !== 'off' && (
          <Slider
            label="Water lateral offset"
            format={formatMetres}
            value={scenario.waterOffset}
            min={-4}
            max={15}
            onChange={(value) => onChange('waterOffset', value)}
          />
        )}
      </Disclosure>
    </>
  );
}

function initialPosition(view: CourseMapContext): CoursePosition {
  if (!view.route || !view.greenAnchor)
    throw new RangeError('The selected hole needs a route and target green.');
  const line = routeSegments(view.route);
  const distance = Math.max(0, Math.round(line.total - 150));
  const player = positionOnRoute(line, distance);
  if (Math.hypot(player.x - view.greenAnchor.x, player.y - view.greenAnchor.y) < 5)
    throw new RangeError(
      'The selected route needs a start at least 5 m from the target.',
    );
  return { player, target: view.greenAnchor, distance, offRoute: false };
}

export default function CaddieLab() {
  const [scenario, setScenario] = useState(DEFAULT_SCENARIO);
  const [courses, setCourses] = useState<LoadedCourse[]>([]);
  const [courseId, setCourseId] = useState('virtual');
  const [holeId, setHoleId] = useState('');
  const [coursePosition, setCoursePosition] = useState<CoursePosition>();
  const [courseError, setCourseError] = useState('');
  const [loadingCourse, setLoadingCourse] = useState(false);
  const [mapNotice, setMapNotice] = useState('');
  const [mapTool, setMapTool] = useState<MapTool>('player');
  const [clubId, setClub] = useState('7i');
  const [offset, setOffset] = useState(0);
  const [preference, setPreference] = useState(50);
  const [zoom, setZoom] = useState(false);
  const loaded = useMemo(
    () =>
      courseId === 'virtual'
        ? undefined
        : courses.find((entry) => entry.pilot.id === courseId),
    [courseId, courses],
  );
  const pilot = loaded?.pilot;
  const activeHoleView = useMemo(
    () => (pilot ? mappedHoleView(pilot, holeId) : undefined),
    [pilot, holeId],
  );
  const courseContext = useMemo<CourseMapContext | undefined>(
    () =>
      pilot
        ? (activeHoleView ?? { label: pilot.name })
        : undefined,
    [pilot, activeHoleView],
  );
  const route = useMemo(
    () => activeHoleView?.route && routeSegments(activeHoleView.route),
    [activeHoleView],
  );
  const virtualHole = useMemo(() => makeApproach(scenario), [scenario]);
  const hole = useMemo<Approach | undefined>(
    () =>
      pilot
        ? activeHoleView && coursePosition
          ? {
              player: coursePosition.player,
              centre: coursePosition.target,
              surfaces: activeHoleView.surfaces ?? pilot.surfaces,
            }
          : undefined
        : virtualHole,
    [pilot, activeHoleView, coursePosition, virtualHole],
  );
  const surfaces = useMemo(
    () =>
      pilot
        ? (activeHoleView?.surfaces ?? pilot.surfaces)
        : virtualSurfaces(virtualHole),
    [pilot, activeHoleView, virtualHole],
  );
  const aim = useMemo(
    () => (hole ? aimAtOffset(hole, offset) : undefined),
    [hole, offset],
  );
  const model = models.find((entry) => entry.clubId === clubId) ?? models[0];
  const result = useMemo(
    () => (hole && aim && model ? evaluateApproach(hole, aim, model) : undefined),
    [hole, aim, model],
  );
  const search = useMemo(
    () => (hole ? searchStrategies(hole, models) : undefined),
    [hole],
  );
  const comparison = useMemo(
    () => (search ? compareStrategies(search.front, preference) : undefined),
    [search, preference],
  );
  const outcomes = pilot
    ? surfaces.some(({ kind }) => kind === 'out-of-bounds')
      ? ([...mappedOutcomes, 'out-of-bounds'] as const)
      : mappedOutcomes
    : virtualOutcomes;
  const distance = hole
    ? Math.hypot(hole.player.x - hole.centre.x, hole.player.y - hole.centre.y)
    : 0;
  if (hole && (!comparison || !result)) return null;

  function selectHole(pilot: CoursePilot, nextHoleId: string) {
    setHoleId(nextHoleId);
    const view = mappedHoleView(pilot, nextHoleId);
    if (view) {
      setCoursePosition(initialPosition(view));
      setMapNotice('');
    } else {
      setCoursePosition(undefined);
    }
  }

  function changeAim(value: number) {
    setOffset(
      Math.round(clamp(value, -MAX_AIM_OFFSET, MAX_AIM_OFFSET) * 4) / 4,
    );
  }
  function applyAction(action: Candidate) {
    setClub(action.clubId);
    if (hole) changeAim(lateralAimOffset(hole, action.aim));
  }

  async function loadCourse(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setLoadingCourse(true);
    setCourseError('');
    try {
      const loadedPilot = await readCoursePilot(file);
      setCourses((current) => [
        ...current.filter((entry) => entry.pilot.id !== loadedPilot.id),
        { fileName: file.name, pilot: loadedPilot },
      ]);
      setCourseId(loadedPilot.id);
      const firstMapped = loadedPilot.holes.find(
        (entry) => entry.status === 'mapped',
      );
      selectHole(
        loadedPilot,
        firstMapped?.id ?? loadedPilot.holes[0]?.id ?? '',
      );
      setZoom(true);
      setOffset(0);
      setCourseError('');
      setMapNotice('');
    } catch (error) {
      setCourseError(
        error instanceof Error ? error.message : 'Course could not be read.',
      );
    } finally {
      setLoadingCourse(false);
    }
  }

  function placePlayer(along: number) {
    if (!route || !coursePosition) return;
    const player = positionOnRoute(route, along);
    if (
      Math.hypot(
        player.x - coursePosition.target.x,
        player.y - coursePosition.target.y,
      ) < 5
    ) {
      setMapNotice('Keep the ball at least 5 m from the target.');
      return;
    }
    setCoursePosition({
      ...coursePosition,
      distance: along,
      player,
      offRoute: false,
    });
    setMapNotice('');
  }

  function placeTarget(point: Point) {
    if (!coursePosition || !activeHoleView?.greenAnchor) return;
    if (
      Math.hypot(
        point.x - activeHoleView.greenAnchor.x,
        point.y - activeHoleView.greenAnchor.y,
      ) > 40 ||
      Math.hypot(
        point.x - coursePosition.player.x,
        point.y - coursePosition.player.y,
      ) < 5
    ) {
      setMapNotice(
        'Place the target within 40 m of the green marker and at least 5 m from the ball.',
      );
      return;
    }
    setCoursePosition({ ...coursePosition, target: point });
    setMapNotice('');
  }

  function mapPoint(point: Point) {
    if (!coursePosition || !hole) return;
    if (mapTool === 'target') {
      placeTarget(point);
    } else if (mapTool === 'aim') {
      const next = bearingOffset(hole, point);
      if (next === null) {
        setMapNotice('Tap ahead of the ball to set the aim.');
        return;
      }
      changeAim(next);
      setMapNotice('');
    } else {
      if (
        Math.hypot(
          point.x - coursePosition.target.x,
          point.y - coursePosition.target.y,
        ) < 5
      ) {
        setMapNotice('Keep the ball at least 5 m from the target.');
        return;
      }
      setCoursePosition({ ...coursePosition, player: point, offRoute: true });
      setMapNotice('');
    }
  }

  const holeOptions = (pilot ? pilot.holes : []).map((entry) => ({
    value: entry.id,
    label:
      entry.status === 'mapped'
        ? `Hole ${entry.number ?? entry.id}${entry.par ? ` · par ${entry.par}` : ''}`
        : `Hole ${entry.number ?? entry.id} — unmapped in extract`,
  }));
  const selectedHole = pilot?.holes.find((entry) => entry.id === holeId);
  const unmappedNotice = !pilot
    ? ''
    : pilot.holes.every((entry) => entry.status !== 'mapped')
      ? `${pilot.name}: all ${pilot.holes.length} declared holes are unmapped in this extract (no route, tee or green). Geometry is unknown, not fabricated — strategy comparison needs a mapped hole.`
      : selectedHole && selectedHole.status !== 'mapped'
        ? `Hole ${selectedHole.number ?? selectedHole.id} is unmapped in this extract; select a mapped hole to run the strategy comparison.`
        : '';

  return (
    <div className="caddie-shell">
      <header className="caddie-header">
        <div className="caddie-brand">
          <span className="caddie-brand-icon">
            <Flag size={16} aria-hidden />
          </span>{' '}
          Shotwise
        </div>
        <a href="./">
          Practice app <ArrowUpRight size={14} aria-hidden />
        </a>
      </header>
      <main className="caddie-main">
        <div className="caddie-heading">
          <h1>Caddie Lab</h1>
          <Badge tone="warn">Synthetic demo</Badge>
        </div>
        <div className="caddie-workspace">
          <section className="caddie-card map-card" aria-labelledby="map-title">
            <div className="map-header">
              <div>
                <h2 id="map-title">
                  {courseContext?.label ?? 'Virtual approach'}
                </h2>
                <p>
                  {hole
                    ? `${formatMetres(distance)} to ${pilot ? 'target · Experimental map' : 'green centre'}`
                    : pilot
                      ? 'No mapped hole selected · Experimental map'
                      : 'Virtual approach'}
                </p>
              </div>
              <Button
                variant="secondary"
                onClick={() => setZoom(!zoom)}
                aria-pressed={zoom}
              >
                <Crosshair size={16} aria-hidden />{' '}
                {zoom ? 'Hole view' : 'Landing area'}
              </Button>
            </div>
            <LandingMap
              hole={hole}
              course={courseContext}
              surfaces={surfaces}
              aim={aim}
              markers={result?.markers}
              zoom={zoom}
              onMapPoint={hole && pilot ? mapPoint : undefined}
            />
            {pilot && (
              <div className="map-caption">
                <div
                  className="map-tools"
                  aria-label="Map tap mode"
                  role="group"
                >
                  {mapTools.map(({ value, label }) => (
                    <button
                      type="button"
                      key={value}
                      aria-pressed={mapTool === value}
                      onClick={() => setMapTool(value)}
                      disabled={!hole}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <a
                  href={pilot.attributionUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {pilot.attribution}
                </a>
              </div>
            )}
            {mapNotice && pilot && (
              <p className="map-notice" role="status">
                {mapNotice}
              </p>
            )}
            {result && (
              <LandingTotals
                frequencies={result.frequencies}
                outcomes={outcomes}
              />
            )}
            {hole && aim && (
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
                  step={0.25}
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
            )}
          </section>
          <div className="caddie-controls">
            <section
              className="caddie-card control-card shot-controls"
              aria-labelledby="shot-title"
            >
              <h2 id="shot-title">Shot setup</h2>
              <div className="control-pair">
                <Select
                  label="Hole"
                  value={courseId}
                  onChange={(value) => {
                    setCourseId(value);
                    setMapNotice('');
                    setOffset(0);
                    if (value !== 'virtual') {
                      const next = courses.find(
                        (entry) => entry.pilot.id === value,
                      );
                      if (next) {
                        const firstMapped = next.pilot.holes.find(
                          (entry) => entry.status === 'mapped',
                        );
                        selectHole(
                          next.pilot,
                          firstMapped?.id ?? next.pilot.holes[0]?.id ?? '',
                        );
                      }
                    } else {
                      setCoursePosition(undefined);
                      setHoleId('');
                    }
                  }}
                  options={[
                    { value: 'virtual', label: 'Virtual hole' },
                    ...courses.map(({ pilot: entry, fileName }) => ({
                      value: entry.id,
                      label: `${entry.name} (${fileName})`,
                    })),
                  ]}
                />
                <Select
                  label="Demo club"
                  value={clubId}
                  onChange={setClub}
                  options={clubOptions}
                />
              </div>
              {pilot && holeOptions.length > 0 && (
                <Select
                  label="Course hole"
                  value={holeId}
                  onChange={(value) => pilot && selectHole(pilot, value)}
                  options={holeOptions}
                />
              )}
              {courseId !== 'virtual' && !pilot && (
                <p className="inline-notice">
                  Choose a local course file to open the real hole.
                </p>
              )}
              {unmappedNotice && <p className="inline-notice">{unmappedNotice}</p>}
              {hole && coursePosition && route ? (
                <>
                  <Slider
                    label="Ball along route"
                    format={(value) =>
                      coursePosition.offRoute
                        ? 'Off route'
                        : formatMetres(value)
                    }
                    value={coursePosition.distance}
                    min={0}
                    max={Math.floor(route.total)}
                    onChange={placePlayer}
                  />
                  <Disclosure
                    className="caddie-details"
                    summary="Map target & source"
                  >
                    <div className="control-pair">
                      <Slider
                        label="Target east or west"
                        value={Math.round(
                          coursePosition.target.x -
                            (activeHoleView?.greenAnchor?.x ?? 0),
                        )}
                        min={-25}
                        max={25}
                        onChange={(x) =>
                          placeTarget({
                            x: (activeHoleView?.greenAnchor?.x ?? 0) + x,
                            y: coursePosition.target.y,
                          })
                        }
                        format={formatMetres}
                      />
                      <Slider
                        label="Target north or south"
                        value={Math.round(
                          coursePosition.target.y -
                            (activeHoleView?.greenAnchor?.y ?? 0),
                        )}
                        min={-25}
                        max={25}
                        onChange={(y) =>
                          placeTarget({
                            x: coursePosition.target.x,
                            y: (activeHoleView?.greenAnchor?.y ?? 0) + y,
                          })
                        }
                        format={formatMetres}
                      />
                    </div>
                    <p>
                      Tap the map to place the selected marker. N shows grid
                      north. Shading comes from the extract. Hazard coverage,
                      feature assignments and rules need field verification.
                      Landings on dashed greens count as Other.
                    </p>
                    {pilot?.verificationNotes.map((note, i) => (
                      <p key={i} style={{ overflowWrap: 'anywhere' }}>{note}</p>
                    ))}
                    <p>
                      <a
                        href={pilot?.sourceUrl ?? '#'}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Source extract
                      </a>{' '}
                      · {pilot?.extracted} ·{' '}
                      <a
                        href={pilot?.licenseUrl ?? '#'}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {pilot?.license}
                      </a>
                    </p>
                  </Disclosure>
                </>
              ) : (
                !pilot && (
                  <VirtualSettings
                    scenario={scenario}
                    onChange={(key, value) =>
                      setScenario((current) => ({ ...current, [key]: value }))
                    }
                  />
                )
              )}
              <Disclosure
                className="caddie-details"
                summary="Local course file"
              >
                <label className="local-file">
                  Load course geometry
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={loadCourse}
                    disabled={loadingCourse}
                  />
                </label>
                {loadingCourse && <p role="status">Loading geometry…</p>}
                {courseError && <p role="alert">{courseError}</p>}
              </Disclosure>
            </section>
            {hole && search && comparison && result && aim ? (
              <StrategyPanel
                hole={hole}
                models={models}
                aims={search.aims}
                comparison={comparison}
                preference={preference}
                onPreference={setPreference}
                onAction={applyAction}
                clubId={clubId}
                aim={aim}
                outcomes={outcomes}
              />
            ) : (
              pilot && (
                <section
                  className="caddie-card control-card strategy-panel"
                  aria-labelledby="strategy-title"
                >
                  <div className="strategy-heading">
                    <h2 id="strategy-title">Strategy</h2>
                  </div>
                  <p>
                    Strategy comparison needs a mapped hole (route, tee and
                    green). This extract only declares unmapped holes or the
                    selected hole has no mapped routing.
                  </p>
                </section>
              )
            )}
          </div>
        </div>
        <Disclosure
          className="caddie-details methodology"
          summary="Personal evidence readiness"
        >
          <ReadinessPanel />
        </Disclosure>
      </main>
    </div>
  );
}
