import type { Basis, Shot } from '../model';
import type { LandingPair } from './prediction';

/**
 * C0.1 — tentative radial conversion.
 *
 * The proximity diagnostic in docs/caddie-measurements.md favours reading
 * "Carry Dist. Range (m)" as a radial (point-to-point) distance and
 * "From Centre (m)" as the signed lateral displacement at the same endpoint
 * (135/135 target rows within 2 m). Nothing independently verifies that
 * reading, so every pair produced here is tentative: the range-ball carry
 * column is the only distance source, premium columns are never read, and a
 * tentative pair is never a verified endpoint for the personal adapter
 * (personal.ts). Results feed the local lab and the private audit only —
 * no production predictions.
 *
 * A verified radial carry r with same-endpoint lateral x implies forward
 * sqrt(r² − x²) only when the endpoint is downrange (|x| ≤ r) and the units,
 * ground plane and aim frame match. The parser stores From Centre with
 * R positive, matching the ADR-0009 aim frame (right positive), so the
 * lateral is used as rightM unchanged.
 */
export const RADIAL_SOURCE_FIELD = 'carryRange' as const;
export const RADIAL_LATERAL_FIELD = 'fromCentre' as const;
export const RADIAL_BASIS: Basis = 'range';
export const RADIAL_PROTOCOL_ID = 'inrange-radial-tentative';

/** A tentative conversion result. The `tentative` flag distinguishes it at
 * runtime from a VerifiedLanding supplied by a source adapter. */
export type TentativeRadialLanding = LandingPair & {
  basis: Basis;
  protocolId: string;
  tentative: true;
};

export type RadialRejection =
  | 'missing-radial'
  | 'missing-lateral'
  | 'non-finite'
  | 'lateral-exceeds-radial';

export type RadialConversion =
  { pair: LandingPair } | { pair: null; reason: RadialRejection };

/** Convert a known downrange radial and signed cross-track coordinate.
 * Endpoint, plane, units and aim compatibility must be established separately.
 */
export function radialToCartesian(
  radial: number | null,
  lateral: number | null,
): RadialConversion {
  if (radial === null) return { pair: null, reason: 'missing-radial' };
  if (lateral === null) return { pair: null, reason: 'missing-lateral' };
  if (!Number.isFinite(radial) || !Number.isFinite(lateral))
    return { pair: null, reason: 'non-finite' };
  const absolute = Math.abs(lateral);
  if (absolute > radial)
    return { pair: null, reason: 'lateral-exceeds-radial' };
  // Factor the difference of squares and scale before multiplying to
  // preserve a finite result for every finite radial distance.
  const forwardM =
    radial === 0
      ? 0
      : radial *
        Math.sqrt(((radial - absolute) / radial) * (1 + absolute / radial));
  return { pair: { forwardM, rightM: lateral } };
}

export function tentativeRadialPair(
  shot: Pick<Shot, 'measurements'>,
): RadialConversion {
  return radialToCartesian(
    shot.measurements[RADIAL_SOURCE_FIELD],
    shot.measurements[RADIAL_LATERAL_FIELD],
  );
}

/** Tentative landing endpoint for one shot, or null when the radial source
 * cannot produce a pair. Never a VerifiedLanding. */
export function tentativeRadialLanding(
  shot: Pick<Shot, 'measurements'>,
): TentativeRadialLanding | null {
  const { pair } = tentativeRadialPair(shot);
  return pair
    ? {
        ...pair,
        basis: RADIAL_BASIS,
        protocolId: RADIAL_PROTOCOL_ID,
        tentative: true,
      }
    : null;
}

/** Tentative endpoints keyed by shot id; shots without a convertible pair are
 * omitted (the readiness domain counts them as missing). */
export function tentativeRadialEndpoints(
  shots: readonly Pick<Shot, 'id' | 'measurements'>[],
): Map<string, TentativeRadialLanding> {
  const endpoints = new Map<string, TentativeRadialLanding>();
  for (const shot of shots) {
    const landing = tentativeRadialLanding(shot);
    if (landing) endpoints.set(shot.id, landing);
  }
  return endpoints;
}
