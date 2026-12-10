import type {
  Approach,
  Hazard,
  Point,
  VirtualApproach,
} from '../domain/caddie/approach';
import {
  buildLandingModel,
  type AvailableLandingModel,
  type LandingObservation,
} from '../domain/caddie/prediction';

export const DEMO_CLUBS = [
  { id: '9i', label: '9 iron', carry: 123, bias: -2, spread: 8 },
  { id: '7i', label: '7 iron', carry: 148, bias: 6, spread: 10 },
  { id: '5i', label: '5 iron', carry: 169, bias: 9, spread: 13 },
];

export function demoModels(shotsPerVisit = 24): AvailableLandingModel[] {
  return DEMO_CLUBS.flatMap((club, index) => {
    let seed = 9249 + index;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const observations: LandingObservation[] = [];
    for (let visit = 0; visit < 4; visit += 1) {
      for (let i = 0; i < shotsPerVisit; i += 1) {
        const mishit = random() < 0.13 + index * 0.04;
        const deviation = (random() + random() + random() - 1.5) * club.spread;
        const miss = mishit ? 14 + random() * 33 : 0;
        observations.push({
          id: `${visit}:${i}`,
          visitId: String(visit),
          clubId: club.id,
          basis: 'synthetic',
          intent: 'confirmed-full',
          excluded: false,
          contact: mishit ? 'mishit' : 'typical',
          forwardM: club.carry + deviation - miss + 2 * (visit - 1.5),
          rightM:
            club.bias +
            2.2 * (visit - 1.5) +
            0.7 * deviation +
            (random() - 0.5) * club.spread * 2 +
            (mishit ? (random() - 0.38) * 29 : 0),
        });
      }
    }
    const model = buildLandingModel(observations, {
      clubId: club.id,
      basis: 'synthetic',
    });
    return model.kind === 'available' ? [model] : [];
  });
}

type HazardSide = 'left' | 'right' | 'off';
type Scenario = {
  distance: number;
  width: number;
  depth: number;
  playerX: number;
  bunkerSide: HazardSide;
  waterSide: HazardSide;
  bunkerOffset: number;
  waterOffset: number;
};

export const DEFAULT_SCENARIO: Scenario = {
  distance: 145,
  width: 31,
  depth: 26,
  playerX: 0,
  bunkerSide: 'right',
  waterSide: 'left',
  bunkerOffset: 0,
  waterOffset: -2,
};
export const MAX_AIM_OFFSET = 24;

function outline(
  centre: Point,
  width: number,
  depth: number,
  segments: number,
): Point[] {
  return Array.from({ length: segments }, (_, i) => {
    const angle = (2 * Math.PI * i) / segments;
    return {
      x: centre.x + (width / 2) * Math.cos(angle),
      y: centre.y + (depth / 2) * Math.sin(angle),
    };
  });
}

export function makeApproach(scenario: Scenario): VirtualApproach {
  const centre = {
    x: 0,
    y: Math.sqrt(scenario.distance ** 2 - scenario.playerX ** 2),
  };
  const hazards: Hazard[] = [];
  if (scenario.bunkerSide !== 'off') {
    const sign = scenario.bunkerSide === 'left' ? -1 : 1;
    const x = sign * (scenario.width / 2 + scenario.bunkerOffset + 9.5);
    hazards.push({
      kind: 'bunker',
      ring: outline({ x, y: centre.y + 10 }, 19, 26, 16),
    });
  }
  if (scenario.waterSide !== 'off') {
    const sign = scenario.waterSide === 'left' ? -1 : 1;
    const x = sign * (scenario.width / 2 + scenario.waterOffset + 16);
    const y = centre.y - 15;
    const ring = [
      { x: -18, y: -17 },
      { x: 3, y: -23 },
      { x: 16, y: -14 },
      { x: 21, y: 1 },
      { x: 13, y: 16 },
      { x: -1, y: 22 },
      { x: -15, y: 18 },
      { x: -22, y: 4 },
    ].map((point) => ({ x: x + sign * point.x, y: y + point.y }));
    hazards.push({ kind: 'water', ring });
  }
  return {
    player: { x: scenario.playerX, y: 0 },
    centre,
    green: outline(centre, scenario.width, scenario.depth, 24),
    hazards,
  };
}

export function aimAt(hole: Approach, offset: number): Point {
  return { x: hole.centre.x + offset, y: hole.centre.y };
}
