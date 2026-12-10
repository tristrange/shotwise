# Caddie Lab verification

The pilot is a Vite development entry at `/caddie.html`. Main and GitHub Pages builds omit this entry, its loaders and source labels. Production analytics and data access are outside the pilot.

## Reproduce

Run from `app/`. The E2E suite uses the existing local Supabase test stack. Generate the local course bundle using the [course format instructions](caddie-course-format.md).

```sh
npm ci
npm test
npm run typecheck
npm run lint
npm run build
npm run build -- --base=/shotwise/
CADDIE_COURSE_PATH=/path/to/furesoe-f4.json \
  CADDIE_SCREENSHOT_DIR=/path/to/local/screenshots npm run test:e2e
```

With a Vite dev server running, benchmark the same evaluator from Chromium and WebKit.

```sh
CADDIE_COURSE_PATH=/path/to/furesoe-f4.json \
  npx tsx scripts/benchmark-caddie.ts http://127.0.0.1:5173/caddie.html
```

## Verified behavior

- All 561 unit tests passed. Coverage includes finite and degenerate radial inputs, measurement-source compatibility, strict and provisional intent, block removal, equipment series, retained mishits, polygon holes, parts and overlaps, malformed geometry, metric transformation, Pareto selection, risk monotonicity and deterministic search.
- All 120 browser tests passed in Chromium and phone-sized WebKit, including six Caddie tests. Each opens F4 from the local file, checks rendered polygon fill against every sample marker and verifies displayed frequencies. The tests exercise virtual and real hole selection, mobile touch and scroll stability, aim and position controls, strategy application, local CSV block confirmation/undo and 320 px layouts. Desktop and mobile captures of both scenes are local artifacts.
- The pinned extract reproduced the F4 bundle byte for byte. It contains a 331.9 m route and 26 rendered surfaces with 1,378 ring vertices. Surface coverage, course associations and rules remain unverified on the ground.
- The read-only audit found 164 tentative pairs on two dates and zero qualifying clubs under all tested policies. [Admission-policy results](caddie-readiness.md).
- Typecheck, lint and both builds passed. Output inspection found no Caddie entry, source labels or course loader. Vite reports the existing main bundle size warning.

## Search comparison

Each case used the same deterministic synthetic observations, geometry and target plane for the 49 one-metre aims, adaptive aiming and the 961-aim reference at 5 cm spacing. Each maxima or minimum describes a separate objective.

| Setup | Adaptive aims | Best green, 49 aims | Best green, adaptive | Best green, reference |
| --- | ---: | ---: | ---: | ---: |
| 145 m default | 71 | 71.9% | 71.9% | 71.9% |
| 120 m narrow green, ball left | 75 | 43.8% | 44.8% | 44.8% |
| 152 m narrow green, ball right | 74 | 36.5% | 38.5% | 38.5% |
| 161 m, ball right | 83 | 32.3% | 32.3% | 32.3% |

All three searches found an action with zero simulated severe landings in these cases. The adaptive closest mean distance differed from the reference by at most 0.001 m in this set. These are controlled scenarios and a finite reference grid. An independent sweep found setups with larger green gaps, so narrow optimum regions can still be missed. The grid comparisons establish no general error bound.

## Browser computation

Apple M5, Chromium 159.0.8154.6 and WebKit 27.2 in iPhone 13 emulation. One run per browser, with 10 warmups and 40 measured iterations per case. The timed search includes evaluation, Pareto filtering and selecting the balanced action. The benchmark consumed the candidate counts and resulting frequencies. Results agreed across engines. A separate CPU profile put the largest share of execution in the ring containment test. Rendering, input-to-paint latency and physical phone performance are outside these numbers.

| Scene | Clubs × pairs | Candidates | Chromium search median / p95 | WebKit search median / p95 |
| --- | ---: | ---: | ---: | ---: |
| Virtual | 3 × 96 | 213 | 2.8 / 3.1 ms | 2 / 3 ms |
| Furesø F4 | 3 × 96 | 222 | 10.2 / 11 ms | 9 / 10 ms |
| Furesø F4 | 3 × 300 | 231 | 34.6 / 37 ms | 30 / 31 ms |
| Furesø F4 stress | 12 × 300 | 924 | 141.7 / 152.7 ms | 125 / 127 ms |

The Lab uses the 3 × 96 case. One-aim club comparison on F4 had p95 of 0.2 ms in Chromium and 1 ms at WebKit clock resolution. The optional four-date sensitivity disclosure had p95 of 32.3 ms and 29 ms respectively. The 12-club workload repeats existing synthetic distributions with distinct IDs to measure computation. That case would need a separate performance decision before interactive use.

## Remaining evidence

Vendor field confirmation and independent landing measurements, comparable practice dates, field and rules verification of F4, and chronological on-course transfer validation remain open. Outcomes stop at first landing. Venue conditions, bounce, rollout and final lie need separate evidence and modelling.
