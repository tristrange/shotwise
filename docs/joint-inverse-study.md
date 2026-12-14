# W4 — Joint conditioning and misspecification

Run `npx tsx scripts/joint-study.ts` from app, then repeat with `--fine`. Synthetic only. No private shots, calibration, API calls or production imports. The lab restricts imported premium-flat observations to inspection. Conversion, landing plane and distance semantics remain unresolved. Manual scenarios require a separate carry and an explicit wind vector. Only input-matched snapshots supply context.

## Design

Enumerate the complete Cartesian product below. Each candidate must first reproduce actual carry within 1 m and apex within 1.5 m. Evaluate the identical launch, aerodynamics, distance definition and landing plane at calm reference density only after a match. Share the actual simulation across cases and the reference across matches. This exact reuse reduced 36,864 reference integrations to 2,137 at 10 ms. No approximate optimizer. The lab retains the older unconditional comparison and runs it off the main thread with bounded grid and integration work.

| Parameter | Assumed values |
|---|---|
| Spin rpm, drag, lift slope, decay seconds | 2000/2500/3000, 0.21/0.23, 2.5/2.75, 2.5/3 |
| Speed m/s, launch and direction degrees | 69.6/70, 11/11.4, 5/6 |
| Wind m/s, from and venue bearing degrees | 4/6/8, 285/300, 270/280 |
| Density kg/m³, height exponent, sinusoidal gust fraction | 1.23/1.27, 0/0.16, 0/0.2 |
| Landing elevation relative to launch | −2 m or level, same for actual and reference |

Scale wind by (height floored at 1 m / 10 m) to the profile exponent and a gust multiplier of 1 + fraction × sin(2t). The two distance columns use separate synthetic observations of downrange and radial carry respectively. They do not determine which the vendor reports. Extrema and medians depend on the sampled design and its arbitrary weights. Neither probabilities nor confidence bounds follow from counts.

## Synthetic results at 10 ms

Each cell gives compatible models, sampled correction span in metres, then absolute error before → after adding the grid median to observed carry. The comparison target is the generating model's calm reference flight. No fitting to that target.

| Generating case | Downrange | Radial |
|---|---|---|
| In-grid control | 423 · 15.32–28.19 · 23.21 → 2.40 | 460 · 15.81–29.03 · 23.87 → 2.41 |
| Off-grid with +0.6 m carry and −0.3 m apex error | 311 · 17.76–34.13 · 25.80 → 3.79 | 296 · 17.68–35.37 · 26.54 → 3.91 |
| Speed-dependent drag | 235 · 19.63–37.09 · 26.83 → 5.88 | 245 · 20.62–37.98 · 27.54 → 6.16 |
| Tilted axis 25° | 148 · 23.93–35.69 · 26.53 → 5.41 | 360 · 21.84–33.23 · 26.71 → 0.07 |
| Discontinuous wind shear | 284 · 27.44–40.07 · 35.27 → 3.75 | 243 · 28.12–40.57 · 35.98 → 3.54 |
| Speed-dependent drag and 1 m/s wind outside search | 69 · 13.44–17.02 · 6.63 → 8.63 | 75 · 13.89–17.42 · 6.75 → 8.95 |
| Extreme spin and shear stress case | No fit | No fit |

Halving the step to 5 ms left all displayed fits unchanged except shear (287 and 242 matches, radial maximum 40.44 m). The extreme no-fit case remained withheld and its uncorrected distances changed by up to 0.21 m. Discontinuous wind is sensitive to crossing time. The weak-wind counterexample fits both summaries but misses the true correction with every retained model and worsens the baseline. This precludes an accuracy claim.

## Transfer gate

Separate unadjusted range-ball observations from premium estimates. Preserve range speed, launch, direction, carry, apex and associated equipment and visit context together. A range-specific aerodynamic family needs independent calibration and verified landing and weather semantics. Never reuse the premium coefficients as range truth. Before deployment, freeze assumptions on earlier dates and compare later visits against no correction with compatible equipment, protocol, exposure and an independently defined reference outcome. Raw exports alone lack that outcome and bound weather, so no chronological validation or production adjustment is justified.
