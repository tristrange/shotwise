# Weather ingestion — providers, architecture, privacy

Roadmap §15 W1, ADR-0010. Implementation: `app/src/domain/weather.ts` (pure),
`app/src/data/weatherService.ts` (provider client + enrichment), persistence in
`public.session_weather` (migration `20261211120000_session_weather.sql`).

## Provider evaluation (verified 2026-12-10/11)

### Open-Meteo (primary — preferred, current terms suitable)

- **Historical Weather API** — `https://archive-api.open-meteo.com/v1/archive`.
  Reanalysis (ERA5 0.25° from 1940, ERA5-Land 0.1° from 1950, ECMWF IFS 9 km
  from 2017; "best match" blends them seamlessly). Hourly variables used:
  `temperature_2m, relative_humidity_2m, surface_pressure, pressure_msl,
  precipitation, wind_speed_10m, wind_direction_10m, wind_gusts_10m,
  wind_speed_100m, wind_direction_100m`. Params: `latitude, longitude,
  start_date, end_date, hourly, timezone=UTC, wind_speed_unit=ms`. No auth.
  Data are **gridded model/reanalysis estimates, not station observations** —
  the response reports the resolved grid cell (`latitude/longitude/elevation`),
  which we store in the snapshot.
- **Forecast API `past_days`** — `https://api.open-meteo.com/v1/forecast` with
  `past_days=N&forecast_days=1` returns archived recent forecast hours (model
  output, not observations) for sessions too recent for reanalysis. Snapshots
  from this source are marked `preliminary: true` and `sourceKind:
  'forecast-past-days'`; the explicit Refresh action reconciles them once the
  archive has the day (detected via `sourceHash` change).
- **Licensing/terms**: data CC BY 4.0 (attribution required — shown in the UI),
  free for non-commercial use without an API key; limits 600 calls/min,
  5,000/hour, 10,000/day, 300,000/month; no uptime guarantee on the free tier;
  browser CORS enabled (`Access-Control-Allow-Origin: *`), so the app calls it
  directly — no backend service, no paid API. Update latency for the archive is
  ~5 days; we conservatively use the archive only for local days older than 6
  days (`ARCHIVE_LATENCY_DAYS`).
- There is also a dedicated Historical Forecast API
  (`historical-forecast-api.open-meteo.com/v1/forecast`, model archive from
  ~2021) with the live-forecast format; we did not need it because `past_days`
  covers recent windows.

### DMI Open Data (validation source only)

`https://www.dmi.dk/friedata` — Danish Meteorological Institute's open data
requires a free registered API key and offers station observations (e.g. via
the metObs API). Not called per import: it would add a key dependency and a
second request path for marginal gain over ERA5 at a flat coastal site ~2 km
from the Kastrup station. Documented as the source for future validation of
gridded estimates against actual station observations.

### Live smoke test (bounded, Copenhagen Driving Range only)

Terms permit non-commercial use; 4 requests were made on 2026-12-11, all for
the venue coordinates (55.640253, 12.572547), cost 0:

1. `archive-api…/v1/archive` for 2026-12-01..08, all hourly variables,
   `timezone=UTC`, `wind_speed_unit=ms` → 192 hourly rows, grid
   55.641476/12.596349, elevation 1.0 m, zero nulls, `generationtime_ms ≈ 0.3`.
2. `api.open-meteo.com/v1/forecast` with `past_days=7&forecast_days=1` → 192
   hourly rows from 2026-12-04, grid 55.642834/12.57283.
3. `api.open-meteo.com/v1/elevation` → `{"elevation":[1.0]}` (venue elevation
   provenance).
4. `api.open-meteo.com/v1/forecast?current=temperature_2m` reachability probe.

In the app, enrichment makes **one request per distinct venue/day window**
(`requestKey`); persisted snapshots are loaded with the dataset, so page
loads make zero provider requests.

## Architecture

- **Time handling**: session date + optional `HH:MM` are interpreted in the
  venue's IANA time zone (`Europe/Copenhagen`) via `Intl` (no date library);
  DST transitions are handled (spring-forward gap → "approximate time",
  fall-back ambiguity → first occurrence). Local time is never treated as UTC.
  The provider is always queried with `timezone=UTC` over the UTC window of the
  local day (±1 h). Practice duration is unknown, so a timed session is labelled
  "conditions near the recorded time" (interpolated), never a session average;
  a date-only session gets labelled day-level context only.
- **Sampling**: hourly values; scalars interpolate linearly; **wind interpolates
  as u/v motion components** (wraparound-safe across north), then speed/direction
  are re-derived.
- **Snapshot** (`weatherSnapshotSchema`, `schemaVersion: 1`, SI units): temperature,
  RH, surface pressure (kept distinct from MSL pressure — surface pressure drives
  air density), wind speed/from/gusts at 10 m (+ 100 m where available),
  precipitation, observation time, method, provider/dataset/grid, retrieval
  time, temporal resolution, quality flags, completeness, `requestKey`,
  `sourceHash`, per-snapshot `revision`, and (new in A1.1) the registry `venueId`
  the snapshot was sampled for. Stored owner-scoped in
  `public.session_weather` via `save_session_weather` (revision-checked upsert,
  one dataset-version bump per write, per-owner lock). Raw shot data are never
  touched; derived values (air density, wind components) are computed on demand
  in the domain layer, not stored.
- **Invalidation (A1.1)**: a snapshot is *current* only while its session inputs
  still match — `snapshotInputsMatchSession` (domain/weather.ts) compares the
  snapshot's `sessionLocal` date/time and venue (stored `venueId`, or the
  requestKey's venue grid segment for legacy snapshots) against the session.
  Any change to session date, time or recognized venue makes the snapshot stale:
  it is immediately hidden from session lists, session details and comparisons
  (`currentSnapshotForSession` in the UI), and the automatic hook re-enriches
  the session in place (revision-checked update). Clearing the recognized venue
  removes the chip entirely (no venue → no current snapshot). Unrelated edits
  (e.g. notes) never invalidate a snapshot. A mere source-kind change (recent
  forecast archive → finalized reanalysis for the same window) does NOT count as
  stale: a `preliminary` snapshot stays current and visible until the explicit
  Refresh reconciles it (`sourceHash`/kind change on refresh).
- **Write binding (A1.1)**: weather writes are bound to the session metadata they
  were sampled for. The client re-checks the dataset before saving, and
  migration `20261212090000_session_weather_input_binding.sql` makes
  `save_session_weather` reject any snapshot whose `sessionLocal` date/time or
  `venueId` no longer equals the session row ("Weather conflict"), so a stale
  in-flight result from a concurrent metadata edit can never overwrite current
  weather. Conflicts are never recorded in the failure cache; the next dataset
  change re-runs enrichment with the new inputs.
- **Dedup/caching (A1.2)**: persisted snapshots → bounded in-memory success
  cache (requestKey, TTL 30 min, max 32 entries, LRU) → in-flight request map →
  60-minute failure cache (localStorage). Sequential backfill of many sessions
  on one venue/day therefore costs one provider request while each session
  still samples its own instant from the shared hourly series; different
  session times, venues or source kinds use separate entries. Explicit Refresh
  always re-fetches (bypasses the cache on read, repopulates it on success) and
  only replaces a snapshot when `sourceHash`, requestKey or sampling inputs
  changed, so a snapshot is never silently replaced.
- **Failures never block**: provider errors, 429s (Retry-After honoured, capped at
  60 s, ≤ 2 retries), timeouts (15 s) and outages leave the session without
  weather; imports and analytics are unaffected. Archived sessions are skipped
  by the automatic hook (explicit backfill/refresh still covers them).
- **Backfill**: `backfillReadiness` (domain) + `WeatherBackfill` card (UI) +
  `npx tsx app/scripts/backfill-readiness.ts <backup.json>` report classify every
  session (ready / missing-time / approximate-time / missing-venue /
  unrecognized-venue / enriched / unavailable) without guessing metadata, and
  bulk-enrich eligible sessions sequentially (500 ms apart) with dedup.

## Privacy

Provider requests contain **only** venue coordinates and a UTC date window
(verified in tests: no club, shot, identity or note data in the URL). No API
key, no account. Stored snapshots are owner-scoped with RLS; backups (v4) carry
them and restore validates references. Attribution "Weather data by Open-Meteo,
CC BY 4.0" is shown in the session conditions details.

## Backup/restore compatibility

Backup format **v4** adds the required `sessionWeather` array; v1–v3 backups
restore with an empty weather collection. `dataset_page('sessionWeather')` is
an optional collection for old databases (`OPTIONAL_TABLES`), and the
`session_weather` table is only written through the RPC — direct table writes
remain denied. Database-first release order applies: apply
`20261211093000_venue_registry.sql` and `20261211120000_session_weather.sql` to
hosted Supabase before merging the client (owner approval required).

## A1.1 migration — deployment instructions (owner action, not yet applied to hosted Supabase)

`20261212090000_session_weather_input_binding.sql` recreates
`private.valid_weather_snapshot` (accepts the optional `venueId` field) and
`private.save_session_weather` (adds the session-metadata binding check). It is
replacement-only: no rows are rewritten, and restoring older v4 backups — whose
snapshots may lack `venueId` — keeps working, because the field is optional in
validation and the binding check applies only to RPC writes, not to restore.
Local: `npx supabase migration up` from `app/`, then `npm run test:db`.
Hosted (owner, database-first, before merging the A1 client):

```sh
npx --prefix app supabase migration list --remote="$SHOTWISE_PROJECT_REF"   # confirm pending
npx --prefix app supabase db push --remote="$SHOTWISE_PROJECT_REF"           # after review
# then verify for an authenticated account that save_session_weather rejects a
# snapshot whose sessionLocal/venueId no longer match the session row
```

Owner isolation is unchanged: RLS owner policies, the per-owner advisory lock,
the owner-scoped `Unknown session` check and the new binding check all key off
`auth.uid()`; session deletion still cascades to snapshots (`on delete cascade`),
archival keeps them (they stay hidden only if inputs stop matching), and
restore validates snapshot structure and session references as before.

## A1.3 release verification status

- Migrations `20261211093000_venue_registry.sql` and `20261211120000_session_weather.sql`
  are merged on `main`; whether they are applied to the **hosted** project could
  not be verified from this environment (no hosted credentials here). Owner-side
  check: `npx --prefix app supabase migration list --remote="$SHOTWISE_PROJECT_REF"`.
  The previously unconfirmed goal-transition validation migration
  (`20261205162126_validate_goal_transitions.sql`) is likewise listed there.
- Backup v4 export/restore of `sessionWeather` is covered by `tests/db.sql`
  (create/update/conflict/restore assertions, run with `npm run test:db`
  against the local stack — see docs/database.md; the local Supabase CLI was
  unavailable in the authoring environment, so this run is pending owner-side).
