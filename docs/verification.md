# Verification and release

Run from `app/` after [setup](../README.md#run-locally). For documentation alone check changed claims, links, paths, command names and the diff. For application changes use the first block and add the affected integration checks.

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run build -- --base=/shotwise/
```

For persistence or browser flows use Docker, psql and a **local** Supabase stack. Keep port 4173 free since Playwright can reuse a running server outside CI. Do not point local tests at a hosted database or a tunnel. Keep logs, traces and screenshots private.

```sh
npx supabase start
npx supabase migration up
npm run test:db
npx playwright install chromium webkit
npm run test:e2e
```

Use `npx playwright install --with-deps chromium webkit` on Linux hosts needing browser libraries. The [SQL runner](../app/scripts/test-db.mjs) defaults to loopback port 54322 and accepts a local `SHOTWISE_DB_URL`. SQL fixtures roll back. Concurrency checks commit temporary records and clean up. Browser fixtures use local Auth administration. For large imports add [restore verification](database.md#large-import-and-restore-verification).

Locally, Playwright schedules individual tests across four workers by default. Each signed-in test provisions a separate local account. For local debugging or a resource-constrained machine use `npm run test:e2e -- --workers=1`.

Run `npm run verify:performance` to time synthetic histories of 500–12,000 shots. Compare repeated runs on the same machine with browser tests idle. Cold resolution includes classification and sequence inference. Warm resolution reuses the same shot array across display bases. The separate sequence timings cover a long missing-label block, alternating labels and sustained runs eligible for switch checks. These are diagnostics without hardware-specific pass thresholds.

## What the suites establish

| Evidence | Covered behavior |
| --- | --- |
| [Domain tests](../app/src/domain/) | Small and missing samples, quantiles, P80 and gap thresholds, basis isolation, classification abstention and overrides, sequence ambiguity, rating evidence and goal transitions. Practice fixtures check protocol, recurrence, expiry and follow-up. |
| [Data tests](../app/src/data/data.test.ts) and [weather tests](../app/src/data/weatherService.test.ts) | Paging retries and exhaustion, legacy collections, original-file tampering, backup generations, weather request handling and cache behavior. |
| [SQL](../app/tests/db.sql) and runner | Canonical hash and normalized payload checks, duplicate/version behavior, owner separation, concurrent imports and reviews, stale writes, goal transitions, weather binding and transactional restore. Selected shared cases check TypeScript/SQL agreement without proving universal parser equivalence. |
| [Browser flows](../app/tests/app.spec.ts) | Auth changes, retries, corrections and undo, restored IDs, profile/recap agreement, linked practice rows, sparse progress, Explorer paired counts, narrow navigation and private-library isolation. [Scroll regressions](../app/tests/filter-ratings-scroll.spec.ts) and [lab tests](../app/tests/caddie.spec.ts) run against Vite development. |
| [PWA fixtures](../app/src/pwa.test.ts) and [postbuild](../app/scripts/check-production.mjs) | Manifest scope, icons and HTML metadata. Every npm build scans emitted files for known lab and geodata markers. Check new public assets and experiment entry points separately. |

## CI and release

[Workflow](../.github/workflows/ci.yml) uses Node 26 and npm ci. PRs run application checks and the default build alongside nine independent Playwright jobs. Three shards cover desktop Chromium and six cover emulated iPhone WebKit. Each runner starts its own local Supabase stack, installs only its assigned browser and runs two workers. Desktop shard 1 runs the SQL suite first. The `browser-tests` check requires the whole matrix to succeed. This reduces elapsed time when runners are available and increases total runner minutes.

To reproduce a shard, use its project and fraction from the job name, for example `npm run test:e2e -- --workers=2 --project=phone-webkit --shard=2/6`. Inspect the failing job’s artifact before retrying. When changing the matrix, compare the combined Playwright `--list` output for all shards with the unsharded list. Every project and test pair should appear exactly once.

Main pushes and manual dispatch run application checks without the integration job. Non-PR main runs additionally require both Pages variables, rebuild under `/shotwise/`, upload `app/dist` and deploy. Green main alone cannot establish browser coverage.

For schema changes complete [database-first verification](database.md#migration-sequencing) before merge. After authorized deployment check the Actions result, subpath assets, manifest and sign-in surface. Opening a live account may trigger automatic goal or weather writes. Use an authorized environment for signed-in checks. Record revision, environment, outcomes and remaining limits.

## Device acceptance

For shell or navigation changes use a physical phone with a safe test account. Install from the intended base path, launch standalone, rotate, open the keyboard and inspect insets, tabs, disclosures, table scrolling and chart selection. Follow a deep link and return. Background and resume, interrupt connectivity during a local test edit, reconnect and verify draft and saved state. Record device, OS, browser and installed mode. Emulation cannot confirm these results.

Two focused automation gaps remain. The browser suite does not launch the built Pages artifact under its subpath or exercise a mocked weather request through metadata edit and stale-result rejection in the UI. Add those checks when touching deployment or enrichment. Existing marker, hook and SQL tests cover parts of both paths. Classifier accuracy and usefulness of practice advice require [real evidence](ROADMAP.md#evidence-still-needed).
