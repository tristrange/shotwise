import { z } from 'zod';

/**
 * Structured venue registry (roadmap W0, ADR-0010).
 *
 * A venue is static, versioned reference data shipped with the client — not
 * user-entered data and not stored in the database. Sessions keep the legacy
 * free-text `venue` string for backward compatibility and additionally carry an
 * optional `venueId` pointing at a registry entry. Legacy sessions are never
 * auto-assigned: `venueId` is only set when the owner explicitly selects a
 * recognized venue at import or while editing a session.
 */
export const venueIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,59}$/, 'Venue IDs are lowercase slugs');
export type VenueId = z.infer<typeof venueIdSchema>;

export const venueHittingAreaSchema = z.object({
  id: venueIdSchema,
  label: z.string().trim().min(1).max(200),
  /**
   * True-north bearing of this hitting area's aim line, when verified.
   * Individual bays may still differ; see the venue record's bearing notes.
   */
  bearingDeg: z.number().min(0).max(360).nullable(),
});
export type VenueHittingArea = z.infer<typeof venueHittingAreaSchema>;

export const venueSchema = z.object({
  id: venueIdSchema,
  displayName: z.string().trim().min(1).max(120),
  address: z.string().trim().max(300).nullable(),
  coordinates: z.object({
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
  }),
  /** Elevation above sea level in metres, with its provenance. */
  elevationM: z.number().finite().nullable(),
  elevationSource: z.string().trim().max(300).nullable(),
  /** IANA time zone used to interpret session dates/times at this venue. */
  ianaTimeZone: z.string().trim().min(1).max(60),
  /**
   * Default true-north hitting bearing of the range (the direction shots are
   * intended to travel), when there is evidence. This is a general range
   * orientation — NOT the aim line of any individual shot, which may target a
   * specific range target at a different bearing. Null when unverified; never
   * invented.
   */
  defaultBearingDeg: z.number().min(0).max(360).nullable(),
  bearingSource: z.string().trim().max(500).nullable(),
  /** Half-width of the plausible bearing interval, in degrees. */
  bearingUncertaintyDeg: z.number().min(0).max(180).nullable(),
  /** Distinct hitting areas / bay groups, when known. */
  hittingAreas: z.array(venueHittingAreaSchema).max(20).default([]),
  /** Free-text note about range targets (geometry is future work). */
  targetNote: z.string().trim().max(500).nullable(),
  metadataVersion: z.number().int().positive(),
  verificationStatus: z.enum(['verified', 'estimated', 'unverified']),
  /** Evidence URLs / object IDs / dataset checksums behind the record. */
  sources: z.array(z.string().trim().min(1).max(500)).max(20),
});
export type Venue = z.infer<typeof venueSchema>;

/**
 * Copenhagen Driving Range — the owner's primary practice venue.
 *
 * Identity: Copenhagen Driving Range A/S (CVR 27523730), operated with Royal
 * Golf Club / City Golf Copenhagen at Center Boulevard 4, 2300 København S,
 * Amager, Copenhagen. NOT Copenhagen Golf Center (Vallensbæk) and NOT
 * Københavns Golf Klub (Dyrehaven).
 *
 * Geometry evidence (see docs/venues.md for the full audit):
 * - OSM `golf=driving_range` polygon, way 25681198 (relation 51362396),
 *   centroid 55.640253, 12.572547; the field is ~340 m E-W × ~148 m N-S
 *   (long axis exactly E-W), from the checksum-pinned Geofabrik Denmark
 *   extract denmark-261208.osm.pbf (SHA-256 2f212d5d…a8c84c).
 * - Kiosk, service building and parking sit on the EAST edge along Center
 *   Boulevard (OSM ways 88324440/88324441, parking aisle 181924346), and the
 *   Royal Golf Club clubhouse (way 177208487) is ~190 m south, so the 72 bays
 *   line the east edge and shots travel WEST (bearing ≈ 270°). Bella Center
 *   lies ~300 m to the ESE — consistent with not hitting east.
 * - Bay layout: 72 bays, 36 covered with heat lamps (citygolf.dk
 *   information page). Individual bay bearings are not mapped; the polygon
 *   diagonal runs 114°/294°, so the default bearing carries ±20° uncertainty.
 * - Elevation: 1.0 m (Open-Meteo elevation API and ERA5 grid cell elevation at
 *   this location) — flat reclaimed Amager.
 * - Time zone: Europe/Copenhagen (CET/CEST).
 */
export const copenhagenDrivingRange: Venue = {
  id: 'cph-driving-range',
  displayName: 'Copenhagen Driving Range',
  address: 'Center Boulevard 4, 2300 København S, Denmark',
  coordinates: { lat: 55.640253, lon: 12.572547 },
  elevationM: 1.0,
  elevationSource:
    'Open-Meteo elevation API (queried 2026-12-11): 1.0 m; ERA5 grid cell elevation 1.0 m at 55.641476, 12.596349',
  ianaTimeZone: 'Europe/Copenhagen',
  defaultBearingDeg: 270,
  bearingSource:
    'OSM golf=driving_range polygon (way 25681198) long axis E-W, ~340 m x 148 m; kiosk/service/parking on the east edge by Center Boulevard imply bays face west; Bella Center ~300 m ESE',
  bearingUncertaintyDeg: 20,
  hittingAreas: [
    {
      id: 'main-bays',
      label:
        '72 bays (36 covered with heat lamps) along the Center Boulevard edge',
      bearingDeg: null,
    },
  ],
  targetNote:
    'Range target distances/positions are not mapped in OSM; selected targets may shift individual shot bearings from the default.',
  metadataVersion: 1,
  verificationStatus: 'estimated',
  sources: [
    'https://www.cphdrivingrange.dk/ (Center Boulevard 4, 2300 Copenhagen S; Copenhagen Driving Range A/S, CVR 27523730)',
    'https://citygolf.dk/en/information/ (72 bays, 36 covered with heat lamps)',
    'https://www.openstreetmap.org/way/25681198 (golf=driving_range; relation 51362396), extract denmark-261208.osm.pbf SHA-256 2f212d5d4e86b86d17624980733e9d7aa1beb3abf3ad1c8b4829b50824a8c84c',
    'https://www.openstreetmap.org/way/177208487 (Royal Golf Club clubhouse, 55.638423, 12.572763)',
    'https://api.open-meteo.com/v1/elevation (elevation 1.0 m at 55.640253, 12.572547)',
    'docs/caddie-city-golf.md (site disambiguation: not Copenhagen Golf Center Vallensbæk, not Københavns Golf Klub Dyrehaven)',
  ],
};

export const VENUE_REGISTRY_VERSION = 1;
export const VENUES: readonly Venue[] = [copenhagenDrivingRange];

export function findVenue(id: string | null | undefined): Venue | null {
  if (!id) return null;
  return VENUES.find((v) => v.id === id) ?? null;
}

/** Normalized form for comparing free-text venue entries with the registry. */
function normalizeVenueText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[.,/#!$%^&*;:{}=_`~()]/g, '')
    .replace(/\s+/g, ' ');
}

const VENUE_ALIASES: ReadonlyMap<string, readonly string[]> = new Map([
  [
    'cph-driving-range',
    [
      'copenhagen driving range',
      'cph driving range',
      'cphdrivingrange',
      'københavns driving range',
      'copenhagen drivingrange',
      'royal golf club driving range',
      'royal golf center driving range',
    ],
  ],
]);

/**
 * Suggest a registry venue for a legacy free-text venue string. This is only a
 * UI preselection aid — it never assigns `venueId` to a stored session by
 * itself; the owner confirms the selection at import or when editing.
 */
export function suggestVenueForText(
  text: string | null | undefined,
): Venue | null {
  if (!text) return null;
  const normalized = normalizeVenueText(text);
  if (!normalized) return null;
  for (const venue of VENUES) {
    if (normalizeVenueText(venue.displayName) === normalized) return venue;
    const aliases = VENUE_ALIASES.get(venue.id) ?? [];
    if (aliases.some((alias) => normalizeVenueText(alias) === normalized))
      return venue;
    // Substring match only when the text contains the full distinctive venue
    // name (e.g. "home — Copenhagen Driving Range"), never for a bare generic
    // "driving range".
    const display = normalizeVenueText(venue.displayName);
    if (display.length >= 12 && normalized.includes(display)) return venue;
  }
  return null;
}
