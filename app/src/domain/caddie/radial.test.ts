import { describe, expect, it } from 'vitest';
import { makeShot } from '../fixtures';
import {
  RADIAL_BASIS,
  RADIAL_PROTOCOL_ID,
  RADIAL_SOURCE_FIELD,
  tentativeRadialEndpoints,
  tentativeRadialLanding,
  tentativeRadialPair,
  radialToCartesian,
} from './radial';

describe('tentative radial conversion (C0.1)', () => {
  it('derives the forward component from radial carry and lateral', () => {
    const shot = makeShot({
      measurements: { carryRange: 100, fromCentre: 3 },
    });
    const { pair } = tentativeRadialPair(shot);
    expect(pair?.rightM).toBe(3);
    expect(pair?.forwardM).toBeCloseTo(Math.sqrt(100 ** 2 - 3 ** 2));
  });

  it('keeps the parsed sign convention: R positive, L negative', () => {
    const right = makeShot({ measurements: { carryRange: 50, fromCentre: 4 } });
    const left = makeShot({ measurements: { carryRange: 50, fromCentre: -4 } });
    expect(tentativeRadialPair(right).pair?.rightM).toBe(4);
    expect(tentativeRadialPair(left).pair?.rightM).toBe(-4);
    expect(tentativeRadialPair(left).pair?.forwardM).toBeCloseTo(
      tentativeRadialPair(right).pair?.forwardM ?? 0,
    );
  });

  it('uses the radial carry directly when the lateral is zero', () => {
    const shot = makeShot({
      measurements: { carryRange: 123.5, fromCentre: 0 },
    });
    expect(tentativeRadialPair(shot).pair).toEqual({
      forwardM: 123.5,
      rightM: 0,
    });
  });

  it('rejects when either axis is missing', () => {
    expect(
      tentativeRadialPair(makeShot({ measurements: { fromCentre: 2 } })),
    ).toEqual({ pair: null, reason: 'missing-radial' });
    expect(
      tentativeRadialPair(makeShot({ measurements: { carryRange: 100 } })),
    ).toEqual({ pair: null, reason: 'missing-lateral' });
  });

  it('rejects a lateral larger than the radial distance', () => {
    const shot = makeShot({
      measurements: { carryRange: 10, fromCentre: -12 },
    });
    expect(tentativeRadialPair(shot)).toEqual({
      pair: null,
      reason: 'lateral-exceeds-radial',
    });
    const equal = makeShot({
      measurements: { carryRange: 10, fromCentre: 10 },
    });
    expect(tentativeRadialPair(equal).pair).toEqual({
      forwardM: 0,
      rightM: 10,
    });
  });

  it('reads only the range-ball carry: flat and premium columns are ignored', () => {
    expect(RADIAL_SOURCE_FIELD).toBe('carryRange');
    const premiumOnly = makeShot({
      measurements: {
        carryPremium: 100,
        flatCarryPremium: 99,
        flatCarryRange: 98,
        fromCentre: 2,
      },
    });
    expect(tentativeRadialPair(premiumOnly)).toEqual({
      pair: null,
      reason: 'missing-radial',
    });
  });

  it('marks converted landings tentative with the range basis and protocol', () => {
    const shot = makeShot({ measurements: { carryRange: 80, fromCentre: -5 } });
    const landing = tentativeRadialLanding(shot);
    expect(landing).toMatchObject({
      basis: RADIAL_BASIS,
      protocolId: RADIAL_PROTOCOL_ID,
      tentative: true,
      rightM: -5,
    });
    expect(landing?.forwardM).toBeCloseTo(Math.sqrt(80 ** 2 - 25));
    expect(tentativeRadialLanding(makeShot({}))).toBeNull();
  });

  it('maps convertible shots to endpoints and omits the rest', () => {
    const good = makeShot({
      id: 'good',
      measurements: { carryRange: 100, fromCentre: 1 },
    });
    const bad = makeShot({ id: 'bad', measurements: { carryRange: 5 } });
    const endpoints = tentativeRadialEndpoints([good, bad]);
    expect([...endpoints.keys()]).toEqual(['good']);
    expect(endpoints.get('good')?.tentative).toBe(true);
  });
});

it('does not overflow a finite radial coordinate', () => {
  expect(radialToCartesian(Number.MAX_VALUE, 0).pair?.forwardM).toBe(
    Number.MAX_VALUE,
  );
  expect(
    radialToCartesian(Number.MAX_VALUE, Number.MAX_VALUE).pair?.forwardM,
  ).toBe(0);
  expect(radialToCartesian(5, -3).pair).toEqual({ forwardM: 4, rightM: -3 });
});
