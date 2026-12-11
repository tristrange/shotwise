# Venue registry

Structured venue reference data for weather intelligence (roadmap §15 W0, ADR-0010). The registry is static, versioned, client-side data in `app/src/domain/venues.ts`; it is not stored in the database. Sessions keep the legacy free-text `venue` string and gain an optional `venueId` that references a registry entry. `venueId` is only ever set by an explicit owner action (import selection or session edit) — historical sessions are never auto-assigned, even when their free text matches a registry venue.

## Venue record format

See `venueSchema` in [app/src/domain/venues.ts](../app/src/domain/venues.ts). Fields: stable slug id, display name, address, coordinates (WGS84), elevation in metres with provenance, IANA time zone, default true-north hitting bearing with source and uncertainty (null when unverified — a bearing is never invented), optional hitting areas/bay groups, optional target note, metadata version, verification status (`verified` / `estimated` / `unverified`) and evidence sources.

A venue's default bearing is a **general range orientation**, not the aim line of an individual shot: selected range targets can shift a shot's actual bearing, and individual bays may differ. Wind-component analytics distinguish the two explicitly.

## Copenhagen Driving Range (initial venue, `cph-driving-range`)

Verified profile, checked 2026-12-10/11. The venue is **Copenhagen Driving Range A/S** (CVR 27523730), operated together with Royal Golf Club and City Golf Copenhagen at **Center Boulevard 4, 2300 København S, Amager, Copenhagen** — adjacent to City Golf Copenhagen and Royal Golf Club. It is *not* Copenhagen Golf Center in Vallensbæk and *not* Københavns Golf Klub in Dyrehaven (see [docs/caddie-city-golf.md](caddie-city-golf.md) for the site disambiguation; the City Golf hole-mapping limitation does not affect registering the range itself).

| Field | Value | Evidence |
| --- | --- | --- |
| Display name | Copenhagen Driving Range | cphdrivingrange.dk (official site, address + CVR) |
| Address | Center Boulevard 4, 2300 København S, Denmark | cphdrivingrange.dk |
| Coordinates | 55.640253, 12.572547 (WGS84) | Centroid of OSM `golf=driving_range` polygon, way [25681198](https://www.openstreetmap.org/way/25681198) (relation [51362396](https://www.openstreetmap.org/relation/51362396)), pinned Geofabrik Denmark extract `denmark-261208.osm.pbf` (SHA-256 `2f212d5d…a8c84c`, sequence 4995 — see [caddie-mapping.md](caddie-mapping.md)); Apple Maps pin at 55.639377, 12.574817 |
| Elevation | 1.0 m above sea level | Open-Meteo elevation API (2026-12-11): `{"elevation":[1.0]}` at these coordinates; ERA5 grid cell elevation also 1.0 m at 55.641476, 12.596349 — flat reclaimed Amager |
| Time zone | Europe/Copenhagen (CET/CEST) | Denmark; DST handled via IANA rules |
| Default hitting bearing | 270° (west), uncertainty ±20°, status **estimated** | See orientation evidence below |
| Bay layout | 72 bays, 36 covered with heat lamps, along the Center Boulevard (east) edge | [citygolf.dk information page](https://citygolf.dk/en/information/); OSM kiosk (way 88324440), service building (88324441) and parking aisle (181924346) on the east edge; clubhouse way 177208487 ~190 m south |
| Targets | Not mapped; note recorded | OSM has no target geometry for the range |
| metadataVersion / status | 1 / `estimated` | Bearing inferred, not directly surveyed |

### Orientation evidence

- The OSM range polygon (way 25681198) is a ~340 m (E-W) × ~148 m (N-S) quadrilateral, vertices (55.640619,12.574661), (55.639535,12.574731), (55.639604,12.569313), (55.640885,12.569369) — long axis exactly east-west (max diagonal 368 m at 114°/294°).
- Access infrastructure (kiosk, service building, parking) is on the **east** edge along Center Boulevard (ways at lon ≈ 12.574–12.576), and the Royal Golf Club clubhouse sits ~190 m south — so the bays line the east edge and shots travel **west (≈270°)**.
- Bella Center (way 25681198's neighbour, 55.637728, 12.578115) lies ~300 m to the ESE; hitting east would carry toward it, consistent with the west-facing layout.
- Individual bay bearings are not mapped and selected targets may change per-shot bearings, hence ±20° uncertainty and `estimated` status rather than `verified`. No exact bearing is asserted beyond this evidence.

### Research notes (reuse)

- Previous OSM audit: [caddie-mapping.md](caddie-mapping.md) and [caddie-city-golf.md](caddie-city-golf.md) (pinned Denmark extract, checksums, replication 2026-12-08T21:21:32Z sequence 4995); audit tool [app/scripts/audit-caddie-osm.py](../app/scripts/audit-caddie-osm.py).
- Geometry computed live from the OSM API (way 25681198 full) on 2026-12-11; Overpass main instance was unavailable (IP ban), so the plain OSM API was used.

## Import and editing workflow

- The import panel and the session metadata editor offer a recognized-venue dropdown (registry entries) plus free-text custom venue; the free-text label is always kept.
- New imports default to the owner's last selected venue (per-browser localStorage), never to a historical default.
- Venue corrections after import go through the normal revision-checked session update; clearing the venue link is allowed.
- No bay numbers, target selections or orientation metadata are required for ordinary imports.
