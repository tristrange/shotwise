import { describe, expect, it } from 'vitest';
import {
  VENUES,
  VENUE_REGISTRY_VERSION,
  copenhagenDrivingRange,
  findVenue,
  suggestVenueForText,
  venueSchema,
} from './venues';

describe('venue registry', () => {
  it('contains the Copenhagen Driving Range as the initial venue', () => {
    expect(VENUES.map((v) => v.id)).toContain('cph-driving-range');
    expect(VENUE_REGISTRY_VERSION).toBe(1);
  });

  it('parses the Copenhagen Driving Range profile', () => {
    expect(venueSchema.parse(copenhagenDrivingRange)).toEqual(
      copenhagenDrivingRange,
    );
  });

  it('records verified identity facts for Copenhagen Driving Range', () => {
    const v = copenhagenDrivingRange;
    expect(v.displayName).toBe('Copenhagen Driving Range');
    expect(v.address).toContain('Center Boulevard 4');
    expect(v.ianaTimeZone).toBe('Europe/Copenhagen');
    expect(v.coordinates.lat).toBeCloseTo(55.640253, 6);
    expect(v.coordinates.lon).toBeCloseTo(12.572547, 6);
    expect(v.elevationM).toBe(1.0);
    expect(v.elevationSource).toBeTruthy();
    // Bearing is estimated from geometry, not invented as exact.
    expect(v.defaultBearingDeg).toBe(270);
    expect(v.bearingUncertaintyDeg).toBeGreaterThan(0);
    expect(v.bearingSource).toContain('25681198');
    expect(v.verificationStatus).toBe('estimated');
    expect(v.sources.length).toBeGreaterThanOrEqual(3);
  });

  it('does not confuse the venue with other Copenhagen clubs', () => {
    const names = VENUES.map((v) => v.displayName.toLowerCase()).join(' ');
    expect(names).not.toContain('vallensbæk');
    expect(names).not.toContain('dyrehaven');
    expect(names).not.toContain('golf center');
  });

  it('finds venues by id and tolerates unknown ids', () => {
    expect(findVenue('cph-driving-range')?.displayName).toBe(
      'Copenhagen Driving Range',
    );
    expect(findVenue('some-other-range')).toBeNull();
    expect(findVenue(null)).toBeNull();
    expect(findVenue(undefined)).toBeNull();
  });

  it('rejects malformed venue records', () => {
    expect(
      venueSchema.safeParse({ ...copenhagenDrivingRange, id: 'Bad ID' })
        .success,
    ).toBe(false);
    expect(
      venueSchema.safeParse({ ...copenhagenDrivingRange, ianaTimeZone: '' })
        .success,
    ).toBe(false);
    expect(
      venueSchema.safeParse({
        ...copenhagenDrivingRange,
        defaultBearingDeg: 361,
      }).success,
    ).toBe(false);
  });

  it('suggests the registry venue for legacy free-text entries', () => {
    expect(suggestVenueForText('Copenhagen Driving Range')?.id).toBe(
      'cph-driving-range',
    );
    expect(suggestVenueForText('CPH Driving Range')?.id).toBe(
      'cph-driving-range',
    );
    expect(suggestVenueForText('  Københavns Driving Range ')?.id).toBe(
      'cph-driving-range',
    );
    expect(suggestVenueForText('Royal Golf Club driving range')?.id).toBe(
      'cph-driving-range',
    );
  });

  it('does not over-match generic venue text', () => {
    expect(suggestVenueForText('Driving range')).toBeNull();
    expect(suggestVenueForText('')).toBeNull();
    expect(suggestVenueForText(null)).toBeNull();
    expect(suggestVenueForText('Copenhagen Golf Center Vallensbæk')).toBeNull();
    expect(suggestVenueForText('Københavns Golfklub')).toBeNull();
  });
});
