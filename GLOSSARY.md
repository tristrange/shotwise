# Shotwise glossary

Vocabulary for shot data and assessment. See `docs/adr/0001-shot-assessment-precedence.md`
for the precedence policy these terms rely on.

- **Recorded club** — immutable trimmed import label, with `?` for blank. The raw Club cell preserves the exact export.
- **Effective club** — the club used by manual-only views: the manual
  correction if present, otherwise the recorded club (`effectiveClub()`).
- **Inferred club** — a provisional club proposed by the automatic classifier
  (e.g. from sequence context). Never overwrites the recorded label; always
  shown as provisional.
- **Resolved club** — the analysis identity after manual decisions and applicable provisional inference. Suspected wrong labels can be withheld from club benchmarks.
- **Shot intent** — `full` / `partial` / `unknown`; whether the golfer meant a
  full swing. Independent of contact quality.
- **Contact** — `typical` / `mishit` / `uncertain`; strike quality.
  Independent of intent and club.
- **Exclusion** — whether a shot is included in analytics, with a reason.
  Independent of the other dimensions.
- **Full-swing candidate** — a shot eligible for full-swing benchmarks:
  resolved `full`, or unknown intent on a known non-wedge club (PW counts as
  iron-style since #58; higher wedges need resolved `full`).
- **Conventional wedge** — GW/SW/LW and equivalent wedge labels (everything
  `isWedge` matches except PW). Excluded by default from automatic full-swing
  goals, numerical ratings/composites and default full-swing gapping (ADR-0007
  §3); raw data, session statistics and wedge-practice analytics are preserved.
- **Measurement basis** — which Inrange columns are read (range/premium ×
  flat/raw); see `BASES` in `app/src/domain/model.ts`.
- **Assessment provenance** — `recorded` (Inrange), `manual` (user review),
  or `automatic` (versioned classifier). See [resolution and exceptions](docs/ANALYTICS.md#from-shot-to-sample).
- **Classifier version** — version string stamped on automatic assessments so
  algorithms can be compared and manual decisions stay stable across upgrades.
- **Venue** — a registry entry (`app/src/domain/venues.ts`) with coordinates,
  elevation, IANA time zone and an optional default hitting bearing; sessions
  reference it via `venueId` while keeping the free-text `venue`.
- **Weather snapshot** — a versioned, owner-scoped record of conditions near a
  session (temperature, pressure, humidity, wind, …) retrieved from a weather
  provider; supplemental evidence, never a correction to raw measurements.
- **Wind-from direction** — meteorological convention: the compass direction
  the wind blows *from* (true north reference).
- **Headwind / crosswind components** — for wind speed `w`, wind-from `φ` and
  shot bearing `θ`: headwind `= w·cos(φ−θ)`, rightward crosswind `= −w·sin(φ−θ)`.
- **Reference atmosphere** — the experimental Shotwise convention for normalized
  comparisons: 20 °C, 1013.25 hPa surface pressure, 50 % RH, calm. Not a universal
  golf standard.
- **Normalized carry (future, experimental)** — `measured + simulatedReference −
  simulatedActual` from a versioned flight model; an independent dimension that
  preserves the measured value and carries model version and uncertainty. Not in
  production.

- **Visit** — one imported session. Multiple visits can share a calendar date.
- **Execution** — full-swing performance including mishits. **Potential** uses the upper tail of eligible non-mishit carries.
- **P80** — 80th percentile. **IQR** — width of the middle half of a distribution.
- **Reference** — a comparison value with a declared basis and purpose. A personal goal, an automatic ledger value and a browser-local population are separate sources.
