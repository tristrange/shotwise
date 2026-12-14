# Constrained inverse ball-flight modelling (A2) — identifiability study results

Roadmap §15 W3/A2, ADR-0010. Status: research + hardened dev-only PoC, 2026-12-11.
**No weather-corrected value enters ratings, goals, classifiers or production
analytics.** Raw Inrange measurements are never modified.

Reproduce with:

```sh
cd app && npx tsx scripts/identifiability-study.ts   # full study, ~1 min
npx vitest run src/domain/inverseModel.test.ts        # unit tests of the search
```

The reusable, unit-tested search lives in `app/src/domain/inverseModel.ts`
(`runInverseStudy`); the dev-only UI playground is `#normalization-lab` in
`npm run dev` builds only (`app/src/components/NormalizationLab.tsx`, dropped
from production builds like the showcase).

## Question (A2.2)

W3's sensitivity experiment varied assumed spin without conditioning on the
observed shot summary, so the correction ranged over tens of metres. Does
conditioning candidate models on the **observed** summary (ball speed, launch
angle, carry, apex — launch direction where recorded) narrow the plausible
environmental correction enough to be meaningful?

## Method

For each synthetic scenario a "true" parameter set simulates the observed
(carry, apex) under the actual atmosphere. A grid over plausible
(spin, C_D, C_L slope, spin-decay τ) — spin 1000–4500 rpm (drivers) or
3000–9000 rpm (irons) in 250/500 rpm steps, C_D 0.18–0.35, C_L slope 1.5–3.5,
τ 1.5–4 s — is simulated under actual **and** reference (20 °C / 1013.25 hPa /
50 % RH / calm, ρ = 1.1989 kg/m³) atmospheres. Candidates whose simulated
actual carry (and apex) match the observation within tolerance are retained; the
model-difference correction `simRef − simActual` over the retained set is the
estimate. Tolerances tested: carry ±1.0 m with apex ±1.5 m, carry-only ±1.0 m,
carry ±0.5 m with apex ±0.8 m.

## Results (synthetic, premium-ball model, dt = 0.002 s)

### Driver, cold (2 °C, 1035 hPa, 90 % RH) + 8 m/s headwind; truth 2500 rpm

| Conditioning | Retained | Correction range | sd | True correction in range |
|---|---|---|---|---|
| none (whole grid) | 5670 | 12.3 … 121.7 m | 20.5 | — |
| carry ±1.0 m only | 69 | 20.1 … 72.6 m | 13.4 | yes (true 37.4 m) |
| carry ±1.0 m + apex ±1.5 m | 8 | **36.6 … 38.3 m** | 0.7 | yes (true 37.4 m) |
| carry ±0.5 m + apex ±0.8 m | 2 | 37.4 … 37.4 m | 0.0 | yes |

Conditioning on carry **and apex** narrows the correction range by **~98 %**
(109 m → 1.7 m wide); carry alone narrows only ~52 %. **Apex is the key
additional constraint.**

### Driver, warm calm (24 °C, 1008 hPa, 40 % RH); truth 2800 rpm, C_D 0.24

| Conditioning | Retained | Correction range | True correction in range |
|---|---|---|---|
| none | 5670 | −5.6 … −0.3 m (sd 0.9) | — |
| carry ±1.0 m only | 78 | −4.5 … −0.5 m (sd 1.2) | yes (true −1.9 m) |
| carry + apex | 5 | −2.0 … −1.5 m (sd 0.2) | yes |
| carry ±0.5 + apex ±0.8 | 2 | −2.0 … −1.9 m (sd 0.0) | boundary (grid resolution) |

### 7-iron, mild (12 °C, 1020 hPa) + 4 m/s crosswind; truth 6000 rpm, C_D 0.27

| Conditioning | Retained | Correction range | True correction in range |
|---|---|---|---|
| none | 9450 | 3.3 … 15.4 m (sd 2.1) | — |
| carry + apex ±1.0/1.5 | 106 | **11.6 … 13.2 m** (sd 0.3) | yes (true 12.7 m) |

### Misspecified model class (truth C_D = 0.40, outside the candidate grid)

- With carry+apex conditioning: **no candidate reproduces the observation** — the
  retained set is empty and no estimate is produced. This is the desired
  behaviour: a wrong model class surfaces as "no compatible model", not as a
  forced plausible fit.
- With carry-only conditioning: 135 candidates retained, correction
  14.5 … 107.9 m — wide, and the true 36.8 m sits inside, i.e. carry-only
  conditioning cannot detect the misspecification.

## Findings

1. **The correction is far more identifiable than the parameters.** Retained
   spin ranges span e.g. 2000–4500 rpm (8 distinct values) — individual
   parameters stay non-identifiable (equifinality) — yet the correction range
   is ~1–2 m wide and always brackets the true correction in within-model
   cases. An inverse-estimated parameter must still never be presented as
   measured spin.
2. **Apex is the decisive added observation.** Carry-only conditioning leaves
   20–52 % of the unconditional uncertainty; adding apex removes ~88–100 %.
3. **Empty retained set = honest negative result.** When no plausible model fits
   the observation (misspecified model class), the lab withholds the estimate
   and says so, instead of forcing a fit.
4. **Environmental uncertainty (A2.3) dominates the residual error.** Over
   the retained set for the driver/headwind case (true correction 37.4 m):
   - wind at 100 m instead of 10 m (+30 % speed): mean 48.2 m — **~+11 m shift**;
   - gust 12 m/s instead of 8 m/s: mean 55.7 m — **~+18 m shift**;
   - venue bearing ±20°: mean 35.4 m — ~±2 m;
   - surface pressure −2 hPa: 37.2 m; temperature +1 °C: 37.0 m; RH −10 %:
     37.5 m — all < 0.5 m.
   Wind measurement height and gustiness are therefore the controlling
   uncertainties, ahead of spin. 10 m wind is not the wind through the flight.
5. **Model simplifications remain.** Constant C_D (no drag crisis), fixed
   horizontal spin axis (no tilt/side spin), uniform wind, single landing
   plane. The hardened integrator (`app/src/domain/ballFlight.ts`) validates all
   inputs, bounds the iteration count, interpolates ground contact (including
   zero/negative launch angles and non-flat landing elevation), reports
   radial vs longitudinal carry, and is convergence-tested across timesteps
   (dt 0.004/0.002/0.001 agree within 0.05 m).

## Consequences

- A2.4: the dev-only normalization lab (`#normalization-lab`, dev builds
  only) shows measured carry, simulated actual trajectories, the compatible
  parameter range, reference trajectories, the estimated correction range and
  withholding reasons. It is labelled experimental; ranges are sensitivity
  ranges, not confidence intervals.
- Real-data readiness (A2.5) remains open: how many private shots have
  speed+launch+carry+apex plus a current weather snapshot is an owner-side,
  read-only audit; no model is fitted to the small historical dataset, and any
  future validation must be chronological held-out against a no-correction
  baseline.
- Uncertainty about whether Inrange already applies atmospheric correction to
  its exported values is retained (double-correction risk); the vendor
  measurement contract remains unresolved and contacting Inrange is out of
  scope.
- Range-ball and premium-ball models stay separate; the study models a
  premium ball only. Range-ball shots are the initial research population only
  insofar as the vendor contract confirms what the range-ball fields measure.

See [W4 joint study](joint-inverse-study.md) for conditional environmental fits, misses and the inspection-only imported-shot policy that supersedes the original lab workflow.
