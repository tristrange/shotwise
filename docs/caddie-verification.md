# Caddie Lab verification

Run from `app/`. The lab uses the normal Vite development server and is independent of authentication. The browser test suite uses the local Supabase test stack for existing app regression coverage.

```sh
npm run dev
npm test
npm run typecheck
npm run lint
npm run build
npm run build -- --base=/shotwise/
npm run test:e2e
npx tsx scripts/benchmark-caddie.ts
```

- **Unit and integration tests.** 516 passed in 39 files. New tests cover visit weights, whole-pair resampling, zero and missing lateral, basis and protocol mismatch, sparse evidence, manual review, equipment replacement, same-day files, outlier influence, rotation, polygon edges, overlap, normalization and objective outcomes.
- **Browser tests.** 116 passed across desktop Chromium and iPhone 13 WebKit emulation, including the app regression suite. The lab test changes club, aim, distance, green and player position, disables water, applies and repeats a search, checks markers against frequencies, verifies an aim tap keeps scroll position and checks narrow layout. A separate 320 px dark-mode WebKit smoke check exercised water and search controls with no horizontal overflow or page errors. [Desktop screenshot](caddie/shots/caddie-desktop.png), [phone screenshot](caddie/shots/caddie-mobile.png).
- **Build isolation.** Typecheck, lint, default build and GitHub Pages build passed. The outputs contain no Caddie entry, labels or fixture code. The existing main bundle size warning remains.
- **Private evidence.** The current parser and resolver read 757 shots across seven exports and generated only aggregate reports. The local proximity diagnostic reproduced the target-row result and withheld projections. No participant records or measured shot values were written to the repo.
- **Mapping proof.** The pinned audit script reproduced the six facility reports and generated the 331.9 m Furesø F4 proof from the checksum-verified extract. The stand-alone map rendered with scale and attribution and no console errors. [Audit and licensing](caddie-mapping.md).

The engine review follow-up passed 521 unit tests and both focused Caddie browser tests. Typecheck, lint and the GitHub Pages build also passed. The added coverage checks conflicting copies, sparse visits, uncertain contact and strategy search boundaries.

## Browser computation latency

Measured on Apple M5 in Playwright Chromium 159 and WebKit 27.2 with iPhone 13 viewport and touch settings. Each case warmed up for 10 runs, then measured 40 runs per browser. The comparison evaluates every club at one aim and returns classified markers. The search evaluates 49 aims per club using the same fixed pairs. Stress test club IDs repeat distributions at the same sample size to test workload rather than data coverage. Outputs were consumed and checksums agreed across engines.

| Clubs × shots | Chromium comparison median / p95 | WebKit comparison median / p95 | Chromium search median / p95 | WebKit search median / p95 |
| --- | ---: | ---: | ---: | ---: |
| 3 × 96 | 0.1 / 0.1 ms | &lt;1 / 1 ms | 1.5 / 1.7 ms | 1 / 2 ms |
| 3 × 300 | 0.1 / 0.2 ms | &lt;1 / 1 ms | 4.7 / 4.8 ms | 4 / 4 ms |
| 12 × 300 | 0.4 / 0.5 ms | &lt;1 / 1 ms | 17.3 / 17.5 ms | 15 / 15 ms |

These timings are domain computation on the laptop, excluding rendering, input latency, cold startup and device constraints. WebKit's clock rounded to 1 ms in the measurements. The lab stays at the first row's workload. Physical iPhone latency remains to be measured.

## Remaining limits in priority order

1. **Personal evidence.** Verify compatible endpoint, ground plane, ball mode and aim. Collect confirmed-full equipment-specific evidence across comparable dates. Validate missingness, estimator thresholds and risk stability on held-out visits. Personal predictions and calibration remain withheld.
2. **Course pilot.** Confirm current course routing, green/hazard polygons, associations and penalty/OB rules before classifying real geometry. The proof is a map and the virtual classifier supports simple rings.
3. **Transfer and final outcomes.** Add separate validation for on-course carry, trajectory crossings, rollout, final lie and drop rules before claiming course outcome probabilities or expected strokes.
4. **Review and device performance.** The current experiment is for local evaluation. Owner review, physical phone checks and any production rollout are distinct later steps.
