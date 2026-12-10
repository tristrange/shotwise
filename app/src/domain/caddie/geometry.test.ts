import { describe, expect, it } from 'vitest';
import {
  containsSurface,
  surfacePath,
  validateSurface,
  type MultiPolygon,
} from './geometry';

const box = (west: number, south: number, east: number, north: number) => [
  { x: west, y: south },
  { x: east, y: south },
  { x: east, y: north },
  { x: west, y: north },
];

describe('mapped surfaces', () => {
  const shape: MultiPolygon = [
    { outer: box(0, 0, 10, 10), holes: [box(2, 2, 8, 8)] },
    { outer: box(12, 0, 15, 5), holes: [] },
  ];

  it('handles disjoint parts, holes and both kinds of boundary', () => {
    expect(containsSurface(shape, { x: 4, y: 1 })).toBe(true);
    expect(containsSurface(shape, { x: 4, y: 4 })).toBe(false);
    expect(containsSurface(shape, { x: 2, y: 4 })).toBe(true);
    expect(containsSurface(shape, { x: 0, y: 4 })).toBe(true);
    expect(containsSurface(shape, { x: 11, y: 2 })).toBe(false);
    expect(containsSurface(shape, { x: 13, y: 2 })).toBe(true);
  });

  it('renders the same rings with north mapped to negative SVG y', () => {
    expect(surfacePath(shape)).toBe(
      'M0,0 L10,0 L10,-10 L0,-10 Z M2,-2 L8,-2 L8,-8 L2,-8 Z M12,0 L15,0 L15,-5 L12,-5 Z',
    );
  });

  it('rejects degenerate and non-finite rings', () => {
    expect(() =>
      containsSurface([{ outer: box(0, 0, 0, 9), holes: [] }], { x: 0, y: 1 }),
    ).toThrow(RangeError);
    expect(() =>
      containsSurface([{ outer: box(0, 0, Infinity, 9), holes: [] }], {
        x: 0,
        y: 1,
      }),
    ).toThrow(RangeError);
  });

  it('rejects self-crossings, exterior holes and nested holes in imported surfaces', () => {
    const crossed = [
      { x: 0, y: 0 },
      { x: 8, y: 6 },
      { x: 0, y: 9 },
      { x: 8, y: 0 },
    ];
    expect(() => validateSurface([{ outer: crossed, holes: [] }])).toThrow(
      RangeError,
    );
    expect(() =>
      validateSurface([
        { outer: box(0, 0, 10, 10), holes: [box(8, 8, 12, 12)] },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      validateSurface([
        { outer: box(0, 0, 10, 10), holes: [box(2, 2, 8, 8), box(3, 3, 4, 4)] },
      ]),
    ).toThrow(RangeError);
    expect(() => validateSurface(shape)).not.toThrow();
  });
});
