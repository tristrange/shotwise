# Caddie measurement readiness

Reviewed 9 December 2026. **Personal first-landing frequencies are withheld.** The current Inrange CSV supplies no verified Cartesian landing pairs. The local Lab uses synthetic shot distributions on both virtual and local mapped geometry. The [readiness assessment](caddie-readiness.md) counts exploratory measurements separately.

## Export field contract

| Export field | Documented or observed | Open question for Caddie |
| --- | --- | --- |
| Carry Dist. Range | Inrange describes horizontal distance from impact to first landing and describes range-ball trajectories as measured by radar. | Point-to-point wording suggests horizontal radial distance. The FAQ gives no CSV axis formula or confirmation of a forward projection. |
| Flat Carry Dist. Range | Distance as if the ball landed at the height of the bay. | Need the corresponding same-height lateral coordinate, even when real and flat carry are close. |
| Total Dist. / Flat Total Dist. | Carry plus Inrange's modelled bounce and roll. The flat variant uses a bay-height landing reference. | Need the endpoint, axes and lateral conversion. Generic modelled roll cannot establish where a ball stops on a particular course surface. |
| Premium distance fields | Inrange converts the trajectory for its venue's range-ball characteristics. CSV records separate range and premium fields. | The one lateral column has no explicit range or premium tag. Premium compatibility requires confirmation for each endpoint and flat variant. |
| From Centre | The vendor documents the bay-perpendicular reference in ordinary use and changed aim line for a selected target. The CSV stores signed left/right metres. | The endpoint could be first landing, a modelled resting point or another reference. The field definition does not settle the perpendicular projection, ground plane or normalization. |
| Launch Direction | Aim-line-relative initial direction. The parser reads signed degrees. | Intended aim may differ from the selected reference. Initial direction cannot supply the terminal angle of a curved shot. |
| Curve | Signed maximum deviation from the straight line joining launch and landing, in metres. | A single curvature statistic and launch direction leave the endpoint underdetermined. |
| Target / Prox to Hole | Scalar metres. Shotwise exports preserve them, and Inrange lists proximity among its shot metrics. | The mode, distance datum, endpoint, exact coordinates and selected target ID are unspecified. Target distance alone supplies neither azimuth nor intended distance for an individual swing. |
| Apex / Launch Angle | Apex is the flight height metric and launch angle describes initial vertical flight. Both have range and premium columns in the parser. | Exact height datum and premium angle/height derivations are unspecified. Neither recovers plan-view landing coordinates. |

The vendor describes the trajectory and aim-line conventions on its [player FAQ](https://www.inrangegolf.com/players/faqs). CSV names, units and null handling come from the [production parser](../app/src/domain/csv.ts) and its [measurement schema](../app/src/domain/model.ts).

A verified radial carry `r` with same-endpoint cross-track displacement `x` would imply forward component `sqrt(r² − x²)` only if the endpoint is known to be downrange, `|x| ≤ r`, and the units, ground plane and aim frame match. Verified *longitudinal* carry would be used directly. The local readiness assessment can test the experimental radial range-ball pairing. The verified model still requires a source with an explicit compatibility contract. The proximity check below compares the candidate interpretations.

## Local export audit

Reparsed seven unique exports on seven distinct dates (757 shots, no parser warnings). All seven share the same header layout. From Centre and launch direction are both populated on 164 rows, from just two visits. The later visit contributes 127 of these 164 rows. All 135 rows with a positive target have both proximity and lateral measurements. Another 29 directional rows have no positive target. Curve is populated for all 757. Field availability varies with target presence and visit. A positive target alone does not reliably identify the mode. Same headers and paired field presence do not certify measurement compatibility.

### Empirical endpoint check

Assume the target lies on the reference line at the reported target distance, and that reported proximity is the planar distance from that target to the same endpoint. For each of the 135 positive-target rows, compute `hypot(forward − target, From Centre)` and compare with proximity. The 2 m tolerance allows for rounding of multiple fields. It is a diagnostic, with no calibrated error bound.

Each cell gives the number within 2 m out of the usable rows for that candidate. A row is unusable if the candidate distance is missing or, for the radial interpretation, if it is less than the absolute lateral displacement. All 135 rows were usable for every candidate in this audit.

| Candidate | Longitudinal within 2 m / usable | Radial within 2 m / usable |
| --- | ---: | ---: |
| Range carry | 111 / 135 | 135 / 135 |
| Flat range carry | 112 / 135 | 133 / 135 |
| Premium carry | 73 / 135 | 89 / 135 |
| Flat premium carry | 79 / 135 | 98 / 135 |
| Range total | 19 / 135 | 21 / 135 |
| Flat range total | 19 / 135 | 20 / 135 |
| Premium total | 13 / 135 | 16 / 135 |
| Flat premium total | 15 / 135 | 17 / 135 |

This strongly favours radial range-ball carry and a range-ball landing lateral on these target rows. The comparison discriminates against the tested total and premium pairings under the stated assumptions. It has no independent coordinates, and both proximity and From Centre may be derived by the same vendor pipeline. The two visit dates and near agreement of range and flat carry limit what the test establishes about elevation. The diagnostic cannot verify ordinary mode, premium conversion, real selected aim or comparable swings. Keep the compatibility gate and use this candidate in the [controlled validation protocol](caddie-inrange-validation.md).

Across all clubs, **zero rows supply an independently verified first-landing pair**. The CSV also contains no separate physical equipment assignment or saved manual review. There is no verified on-course evidence. The owner-specific per-club counts stay in the local review report. To reproduce them from these or newer exports, run from `app/`:

```sh
npx tsx scripts/audit-caddie-exports.ts /absolute/path/to/dated-exports/*.csv
```

The audit reads bytes, deduplicates identical content and uses the existing resolved assessment. Populated distance × lateral counts are optimistic coverage bounds. The automatic wedge intent rule can use the recorded Target field as one signal. Its labels show what the classifier estimated and do not verify shot intent or mode. Personal Caddie would require explicitly confirmed full intent. The audit prints aggregate counts with no row values. It cannot incorporate any reviews saved only in the app. In particular, the previously reviewed high-side 4-iron measurement from [ADR-0007](adr/0007-realworld-owner-decisions.md) stays in this CSV-only coverage audit. No shot was used in a real-data model.

## Evidence needed to lift the gate

1. Obtain vendor confirmation or a calibrated export with known aim and both first-landing axes. Ask for the precise From Centre endpoint, sign, projection, ground plane, ball conversion and mode. Confirm how carry, flat carry, total, target and proximity are derived.
2. Collect comparable predeclared full-swing blocks across multiple dates. Record aim protocol, venue, ball mode, physical club and deliberate partials. Include genuine mishits. Preserve the count of missed or invalid readings independently of contact quality.
3. Reconcile current equipment and saved reviews on a private snapshot. Check what predicts missingness, including target mode, visit, club, measured carry and review category. Validate with held-out visits before any personal frequency is shown. Procure course-shot validation separately before making transfer claims.
