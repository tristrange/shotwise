# ADR-0010: Venue registry and session weather snapshots

Status: accepted (W0–W2 implementation), 2026-12-11. Roadmap §15.

## Context

Shotwise sessions carry a date, optional time and free-text venue. Environmental
differences between practice sessions (temperature, pressure, humidity, wind)
are currently invisible, and the free-text venue cannot anchor a weather
lookup or a hitting bearing. The owner wants weather collection to become a
reliable, largely invisible part of the existing workflow, as supplemental
evidence — never a correction to raw Inrange measurements — and a credible
foundation for future weather-normalized analytics and condition-aware Caddie
predictions.

## Decision

1. **Static, versioned venue registry in the client** (`app/src/domain/venues.ts`,
   `VENUE_REGISTRY_VERSION`). Venue records carry coordinates, elevation with
   provenance, IANA time zone, an optional default true-north hitting bearing
   with source/uncertainty, optional hitting areas, metadata version,
   verification status and evidence sources. The initial entry is Copenhagen
   Driving Range (`cph-driving-range`), profile and evidence in
   [docs/venues.md](../venues.md). The database stores only the slug.
2. **Sessions keep free-text `venue` and gain optional `venueId`**
   (migration `20261211093000_venue_registry.sql`; `valid_session` accepts
   null or `^[a-z0-9][a-z0-9-]{0,59}$`). Unknown slugs are accepted at the
   database layer so a newer client's venues never break older databases.
   Legacy sessions have no `venueId`; it is set only by explicit owner action
   (import selection or session edit). A registry match on legacy free text is
   only a UI preselection suggestion.
3. **Owner-scoped session weather snapshots** in a new `public.session_weather`
   table (one row per session), written through the `save_session_weather` RPC
   under the existing per-owner lock with per-snapshot revisions and one
   dataset-version bump per write (migration
   `20261211120000_session_weather.sql`). `dataset_page('sessionWeather')` and
   backup/restore support it; new clients treat the collection as optional
   when loading against an older database. Snapshots are versioned
   (`schemaVersion: 1`), carry provider/dataset/grid/retrieval provenance,
   SI units, quality flags and a `requestKey`/`sourceHash` pair for
   deduplication and change detection. Weather never blocks imports and never
   rewrites shot data.
4. **Weather retrieval is client-side against Open-Meteo** (free, no key,
   CC BY 4.0, browser CORS enabled): the Historical Weather API
   (`archive-api.open-meteo.com/v1/archive`, ERA5/ERA5-Land/IFS reanalysis,
   hourly, back to 1940) for finalized history, and the Forecast API
   `past_days` for recent sessions not yet in reanalysis. DMI Open Data
   (station observations, API key required) is documented as a validation
   source, not required per import. Requests contain only coordinates and a
   UTC time window — never shots, identity or notes. See
   [docs/weather.md](../weather.md).
5. **Environmental calculations are a pure, tested domain layer**
   (`app/src/domain/environment.ts`): moist-air density from temperature,
   surface pressure and humidity (dry-air estimate when humidity is missing),
   and wind decomposition into headwind/crosswind from meteorological
   wind-from and true-north shot bearings. A candidate reference atmosphere
   (20 °C, 1013.25 hPa surface, 50 % RH, calm) is an explicit experimental
   product convention. Wind vectors are interpolated as u/v components, never
   as compass angles.
6. **Normalization stays out of production.** W3 research, the extended
   Inrange measurement contract and an isolated development-only physics PoC
   live in [docs/weather-normalization.md](../weather-normalization.md). No
   weather-corrected ratings, goals or carry estimates ship; any future use
   in canonical ratings/goals requires a separate ADR, validation and owner
   approval.

## Consequences

- Raw Inrange bytes, cells, measurements and review semantics are untouched;
  weather is a separate owner-scoped collection with its own revision stream.
- Owner isolation, RLS, import idempotency, backup integrity and the
  database-first release order are preserved; the new collection follows the
  established `OPTIONAL_TABLES` compatibility rule, and backups move to
  format v4 (v1–v3 still restore, with empty weather).
- Provider failures, rate limits and outages degrade to "weather
  unavailable"; imports and analytics never depend on them. Deduplication
  (persisted snapshots keyed by requestKey + in-flight request map + a
  short-lived failure cache) keeps provider request counts minimal; a bounded
  smoke test against Copenhagen Driving Range used 4 requests, cost 0.
- The venue bearing is `estimated` (±20°), so headwind/crosswind are shown as
  estimates with that uncertainty and are withheld entirely when no
  orientation evidence exists.
