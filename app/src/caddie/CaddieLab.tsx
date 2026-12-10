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
import { LandingMap } from './LandingMap';
import {
  LandingTotals,
  StrategyPanel,
  formatMetres,
  offsetLabel,
} from './StrategyPanel';
import {
  positionOnRoute,
  routeSegments,
  type CoursePilot,
} from './coursePilot';
import { readCoursePilot } from './readCoursePilot';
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

export default function CaddieLab() {
  const [scenario, setScenario] = useState(DEFAULT_SCENARIO);
  const [pilot, setPilot] = useState<CoursePilot>();
  const [coursePosition, setCoursePosition] = useState<CoursePosition>();
  const [source, setSource] = useState<'virtual' | 'course'>('virtual');
  const [courseError, setCourseError] = useState('');
  const [loadingCourse, setLoadingCourse] = useState(false);
  const [mapNotice, setMapNotice] = useState('');
  const [mapTool, setMapTool] = useState<MapTool>('player');
  const [clubId, setClub] = useState('7i');
  const [offset, setOffset] = useState(0);
  const [preference, setPreference] = useState(50);
  const [zoom, setZoom] = useState(false);
  const route = useMemo(() => pilot && routeSegments(pilot.route), [pilot]);
  const course = source === 'course' ? pilot : undefined;
  const hole = useMemo<Approach>(
    () =>
      course && coursePosition
        ? {
            player: coursePosition.player,
            centre: coursePosition.target,
            surfaces: course.surfaces,
          }
        : makeApproach(scenario),
    [course, coursePosition, scenario],
  );
  const aim = useMemo(() => aimAtOffset(hole, offset), [hole, offset]);
  const model = models.find((entry) => entry.clubId === clubId) ?? models[0];
  const result = useMemo(
    () => model && evaluateApproach(hole, aim, model),
    [hole, aim, model],
  );
  const search = useMemo(() => searchStrategies(hole, models), [hole]);
  const comparison = useMemo(
    () => compareStrategies(search.front, preference),
    [search, preference],
  );
  const outcomes = course
    ? course.surfaces.some(({ kind }) => kind === 'out-of-bounds')
      ? ([...mappedOutcomes, 'out-of-bounds'] as const)
      : mappedOutcomes
    : virtualOutcomes;
  const distance = Math.hypot(
    hole.player.x - hole.centre.x,
    hole.player.y - hole.centre.y,
  );
  if (!comparison || !result) return null;

  function changeAim(value: number) {
    setOffset(
      Math.round(clamp(value, -MAX_AIM_OFFSET, MAX_AIM_OFFSET) * 4) / 4,
    );
  }
  function applyAction(action: Candidate) {
    setClub(action.clubId);
    changeAim(lateralAimOffset(hole, action.aim));
  }

  async function loadCourse(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setLoadingCourse(true);
    setCourseError('');
    try {
      const loaded = await readCoursePilot(file);
      const line = routeSegments(loaded.route);
      const distance = Math.max(0, Math.round(line.total - 150));
      const player = positionOnRoute(line, distance);
      if (
        Math.hypot(
          player.x - loaded.greenAnchor.x,
          player.y - loaded.greenAnchor.y,
        ) < 5
      )
        throw new RangeError(
          'The selected route needs a start at least 5 m from the target.',
        );
      setPilot(loaded);
      setCoursePosition({
        player,
        target: loaded.greenAnchor,
        distance,
        offRoute: false,
      });
      setSource('course');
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
    if (!coursePosition || !course) return;
    if (
      Math.hypot(
        point.x - course.greenAnchor.x,
        point.y - course.greenAnchor.y,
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
    if (!coursePosition) return;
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
                <h2 id="map-title">{course?.label ?? 'Virtual approach'}</h2>
                <p>
                  {formatMetres(distance)} to{' '}
                  {course ? 'target · Experimental map' : 'green centre'}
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
              course={course}
              aim={aim}
              markers={result.markers}
              zoom={zoom}
              onMapPoint={course ? mapPoint : undefined}
            />
            {course && (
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
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <a
                  href={course.attributionUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {course.attribution}
                </a>
              </div>
            )}
            {mapNotice && course && (
              <p className="map-notice" role="status">
                {mapNotice}
              </p>
            )}
            <LandingTotals
              frequencies={result.frequencies}
              outcomes={outcomes}
            />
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
                  value={source}
                  onChange={(value) => {
                    setSource(value);
                    setMapNotice('');
                    setOffset(0);
                  }}
                  options={[
                    { value: 'virtual', label: 'Virtual hole' },
                    {
                      value: 'course',
                      label: pilot ? 'Local course' : 'Real hole',
                    },
                  ]}
                />
                <Select
                  label="Demo club"
                  value={clubId}
                  onChange={setClub}
                  options={clubOptions}
                />
              </div>
              {source === 'course' && !course && (
                <p className="inline-notice">
                  Choose a local course file to open the real hole.
                </p>
              )}
              {course && coursePosition && route ? (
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
                          coursePosition.target.x - course.greenAnchor.x,
                        )}
                        min={-25}
                        max={25}
                        onChange={(x) =>
                          placeTarget({
                            x: course.greenAnchor.x + x,
                            y: coursePosition.target.y,
                          })
                        }
                        format={formatMetres}
                      />
                      <Slider
                        label="Target north or south"
                        value={Math.round(
                          coursePosition.target.y - course.greenAnchor.y,
                        )}
                        min={-25}
                        max={25}
                        onChange={(y) =>
                          placeTarget({
                            x: coursePosition.target.x,
                            y: course.greenAnchor.y + y,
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
                    <p>
                      <a
                        href={course.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Source extract
                      </a>{' '}
                      · {course.extracted} ·{' '}
                      <a
                        href={course.licenseUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {course.license}
                      </a>
                    </p>
                  </Disclosure>
                </>
              ) : (
                <VirtualSettings
                  scenario={scenario}
                  onChange={(key, value) =>
                    setScenario((current) => ({ ...current, [key]: value }))
                  }
                />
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
