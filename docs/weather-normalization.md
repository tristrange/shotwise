# Ball-flight normalization research (W3)

Roadmap §15 W3, ADR-0010. Status: research + development-only PoC, 2026-12-11.
**No weather-corrected ratings, goals or production carry estimates exist.**
Raw Inrange measurements are never modified; any future normalized view is an
independent analysis dimension (see §7).

## 1. Measurement contract status

The Inrange CSV export contains ball speed, launch angle, launch direction
(where recorded), apex, carry, flat carry, range and premium variants, curve,
lateral displacement, target and proximity — **but no measured spin rate or
spin axis**. Whether the exported values are raw measurements under actual
conditions or already environment-adjusted is unknown; double-correcting is a
real risk. The extended questions are drafted in
[docs/caddie-inrange-validation.md](caddie-inrange-validation.md) §"Environmental
measurement contract" (Q8–Q14: range-ball carry under actual conditions,
premium conversion preserving wind/atmosphere, vendor normalization, flat
carry = elevation-only, premium internal consistency, internal spin
estimation, exportable trajectory/spin). The email is **not sent** — owner
action.

## 2. Available fields and their limits

- Ball speed, launch angle, apex, carry (+ flat, range/premium) per shot.
- Launch direction and curve where recorded (lateral follows the bay/target
  aim line, not a fixed north reference — see README "Read the analytics").
- Range-ball vs premium-ball pairs; compatibility of the premium conversion
  with actual weather is unconfirmed (Q9).
- No spin, no flight time, no trajectory samples, no per-shot timestamps (shot
  order is not time — we never infer per-shot weather from order).

## 3. Model options compared

| Option | Idea | Evidence base | Licensing | Assessment |
| --- | --- | --- | --- | --- |
| A. Published empirical corrections | Rules of thumb: ~0.5–2 yd carry per 10 °F (≈ 0.5–1.8 m per 5.6 °C) depending on club, driver largest; humidity 10→90 % RH < 1 yd (TrackMan data via Practical-Golf); wind is the dominant factor in scoring studies (Jowett & Phillips 2023, Masters) | Vendor/press data, not peer-reviewed for our use | Facts citable | Too coarse and club-dependent; "do not assume universal linear adjustments across clubs" — usable only as a sanity anchor |
| B. Numerical ball-flight integration | Point-mass RK4 with quadratic drag + Magnus lift, spin decay, wind via air-relative velocity, moist-air density (§4, PoC implemented) | Bearman & Harvey 1976 (Aeronautical Quarterly 27:112–122); Davies et al. 2010 (Proc. IMechE Part C 224:915–924) — C_D ≈ 0.2–0.35 across the drag crisis, C_L ≈ (1–3)·s with saturation ≈ 0.3–0.4 at high spin, spin decay τ ≈ 1.5–4 s | Formulas/facts, no code reused; no licensing issue | Physically grounded and auditable; needs spin, which we don't have — see identifiability (§5) |
| C. Physics-informed statistical models | Regression of carry on speed/launch/apex/density/wind with physics-derived features | Would need our own labelled data | n/a | Risky with 7 historical sessions; do not fit and claim validation |
| D. Inverse estimation of effective aerodynamics | Fit effective (C_D, C_L·spin) per shot/club from observed carry + speed + launch + apex | Same physics as B | n/a | An inferred parameter is NOT measured spin; multiple (spin, coefficients) pairs explain the same summaries — see §5 |

## 4. PoC implementation

`app/src/domain/ballFlight.ts` (pure, unit-tested; A2.1 hardening: all launch/
model/atmosphere/timestep inputs validated with documented plausibility bounds,
iteration count bounded, ground-contact interpolation incl. zero/negative
launch angles and non-flat landing elevation, radial vs longitudinal carry,
flight-time/landing-speed consistency, numerical convergence across
dt = 0.004/0.002/0.001 s within 0.05 m; vacuum-limit checks against
v²·sin(2θ)/g, plausible driver carry 225–270 m at 70 m/s/11°/2500 rpm in the
reference atmosphere, headwind/tailwind/crosswind and density monotonicity,
model-difference identity) and `app/scripts/weather-poc.ts`:

```sh
cd app && npx tsx scripts/weather-poc.ts
```

Sample output (synthetic driver launch 70 m/s, 11°, 2500 rpm; reference
20 °C / 1013.25 hPa / 50 % RH calm, ρ = 1.1989 kg/m³; "actual" 2 °C / 1035 hPa /
90 % RH, ρ = 1.3074 kg/m³, 8 m/s headwind at bearing 270°):

- reference carry 238.1 m; actual simulated carry 200.7 m → model-difference
  correction Δ = +37.4 m;
- spin sensitivity (unknown in exports): correction ranges **+21.7 m (1500 rpm)
  to +56.9 m (3500 rpm)**;
- C_D ∈ [0.18, 0.30] × C_L slope ∈ [2.0, 3.5]: correction **24–51 m**;
- wind 0/4/8/12 m/s headwind: correction 5.7 / 20.7 / 37.4 / 55.7 m;
  8 m/s from 250°/290°: ±8.8 m lateral, correction 35.4 m; tailwind 8 m/s:
  −19.0 m;
- atmosphere-only (calm): Δρ = +9.0 % → Δcarry only 5.7 m — **percentage change
  in air density is not percentage change in carry**.

## 5. Identifiability and honest assessment

- The exports lack spin. Carry + ball speed + launch angle + apex constrain a
  trajectory summary but **multiple (spin, C_D, C_L) combinations explain the
  same four numbers** — the PoC shows the correction swinging by tens of metres
  across published-plausible spin/coefficient ranges. An inverse-estimated
  aerodynamic parameter must never be presented as measured spin.
- **A2 update (2026-12-11, docs/inverse-identifiability.md):** conditioning the
  candidate grid on the *observed* carry **and apex** narrows the correction
  range by ~88–100 % in synthetic within-model cases (e.g. driver + 8 m/s
  headwind: 109 m unconditional → 1.7 m conditioned, true correction inside
  the range), while carry-only conditioning leaves 20–52 % of the width.
  Parameters remain non-identifiable (equifinality), but the *correction* is
  tightly constrained. A misspecified model class empties the retained set —
  reported as "no compatible model", never force-fitted. The dominant
  residual uncertainty is wind (measurement height/gusts, ±2–18 m), not
  spin. The hardened integrator and the constrained search are unit-tested
  (`ballFlight.test.ts`, `inverseModel.test.ts`); a dev-only lab exists at
  `#normalization-lab` in dev builds. Conclusion unchanged: **no corrected
  value enters production** — the remaining environmental uncertainty and the
  unresolved vendor measurement contract still exceed the differences we would
  remove per shot.
- Wind measured at 10 m is not the wind through the whole flight (100 m values
  exist in our snapshots for later sensitivity analysis); gusts and gradients
  add more uncertainty. Range/target bearing uncertainty (venue bearing is
  estimated ±20°) rotates head/cross components.
- Session timing is approximate (optional HH:MM; no duration) — weather is
  "conditions near the recorded time", adding sampling error.
- Temperature affects air density, but also **ball temperature (compression)
  and the golfer**; separating them from 7 sessions is impossible.
- Range-ball vs premium-ball compatibility with actual weather is unconfirmed
  (Q8–Q11); double-correction risk until answered.

**Assessment: useful corrections are NOT currently achievable with the
available measurements at defensible accuracy.** A model-difference correction
is the right architecture (§7) and is physically sound, but without spin (or a
vendor-confirmed measurement contract) its per-shot uncertainty (tens of
metres in the worst cases) exceeds the environmental differences we are trying
to remove (~1–10 m). Do not fit a complex model to the seven historical sessions
and claim validated accuracy.

## 6. Sensitivity register (from the PoC and domain layer)

Unknown spin; ball type & aerodynamic coefficients (C_D, C_L slope/cap, spin
decay τ); wind speed/direction, gradients, gusts, 10 m vs flight-profile height;
range/target bearing uncertainty (venue bearing estimated ±20°, target-specific
bearings unknown); session timing uncertainty; surface pressure & temperature
(vs ball temperature); measured launch conditions; range-ball vs premium-ball
compatibility. Each maps to a quality flag or an explicit uncertainty range in
any future normalized output.

## 7. Candidate normalized-analytics architecture (future, W4+)

Independent dimension alongside range/premium and flat/raw — **not** new
combined variants of the existing distance-basis enum. An eventual normalized
value must: preserve the measured value; identify the reference atmosphere
(current candidate: 20 °C, 1013.25 hPa surface, 50 % RH, calm — a Shotwise
product convention, not a universal standard); carry a model version;
distinguish `unavailable` from `estimated` corrections; preserve provenance
(snapshot id, provider, model version, parameter ranges); never silently fall
back to measured values inside a normalized population; expose sample coverage
and uncertainty; allow side-by-side measured vs normalized comparisons.

Correction form (model difference, evaluated by the PoC):

```
normalizedCarry = measuredCarry + simulatedReferenceCarry − simulatedActualCarry
```

preferred over replacing the measured carry with a full simulated trajectory,
because the measured value stays authoritative and only the simulated
difference is applied. Existing ratings, automatic goals, classifiers and Caddie
evidence gates remain unchanged; incorporating normalized values into canonical
ratings/goals requires a separate ADR, validation and owner approval.

## 8. W4–W6 proposal and validation plan

- **W4 — measurement contract & spin**: send the extended Inrange questions;
  run the controlled practice protocol; if spin/trajectory export is possible,
  re-run the PoC with measured spin. Deliverable: confirmed field contract.
- **W5 — normalized dimension (experimental)**: behind a dev flag, compute
  model-difference corrections with explicit uncertainty ranges for sessions
  with complete weather + venue bearing; store as a separate derived collection
  with model version and coverage flags; compare measured vs normalized views.
- **W6 — validation & possible adoption**: controlled practice blocks across
  multiple weather conditions, holding club, ball, venue, aim protocol, contact
  and intent fixed per block; control for ball speed and launch angle, range-ball
  type, chronological ability changes, missing data; compare chronological
  held-out predictions against a simple no-correction baseline. A successful
  normalization must **improve out-of-sample comparability**, not merely fit
  history. Adoption into ratings/goals: separate ADR + owner approval.

## 9. Caddie integration (future, not implemented)

The environmental layer can eventually support: normalizing compatible historical
landing distributions (same normalized dimension as §7); applying course-specific
weather to future predictions; rotating wind components per candidate shot
direction (windComponents with each candidate bearing, not just the venue
default); comparing strategies under different conditions; and estimating
uncertainty from environmental forecasts (spread over the quality-flag ranges).
No weather-adjusted Caddie probabilities are implemented; the first-landing
endpoint and range-to-course transfer requirements are intact (ADR-0009).
