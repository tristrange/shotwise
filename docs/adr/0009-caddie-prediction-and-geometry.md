# ADR-0009 — First-landing evidence, course geometry and strategy

Proposed, 9 December 2026. Updated 10 December 2026 for the development-only course pilot. Personal and on-course claims require separate evidence and owner approval.

## Context

Shotwise ratings and carry goals measure established practice populations. Strategy needs a comparable first-landing population that retains mishits and keeps carry and lateral coordinates paired. The Inrange export proximity diagnostic gives internal consistency for a radial range-ball interpretation. Independent endpoint compatibility and range-to-course transfer remain unresolved. [Measurement readiness](../caddie-measurements.md).

## Decision

- Separate [landing evidence](../../app/src/domain/caddie/prediction.ts), [geometry and action evaluation](../../app/src/domain/caddie/approach.ts) and [strategy selection](../../app/src/domain/caddie/strategy.ts). Evaluate each action on fixed paired points with equal visit mass. The deterministic sampler remains available for subsampling. Distinct visits represent distinct practice dates.
- Keep four evidence levels visible. Synthetic demonstrations supply every simulated course shot in this pilot. Exploratory reconstructed range-ball pairs support local readiness under explicitly unresolved assumptions. Verified compatible range landings require a verified source, intent, equipment and protocol. Validated on-course prediction requires separate transfer and held-out course evidence.
- The [verified adapter](../../app/src/domain/caddie/personal.ts) retains its explicit endpoint contract and strict gates. The Lab can open existing CSVs or Shotwise backups in memory and compare intent and equipment admission policies. Backup reviews and assignments apply as recorded. Session or club-block intent declarations are reversible. Full intent permits mishit and uncertain contact. Automatically assessed full intent remains provisional.
- Keep course files, their attribution and licence, and private player data outside the application bundle. The [local course format](../caddie-course-format.md) supplies source and extraction details, per-feature provenance and verification, metric transform, routing line, tees and surfaces. Furesø F4 classifications are exploratory because mapped features and their associations have incomplete ground verification.
- In the common world frame, rotate forward/right observations into the player-to-aim direction. For unit direction `u`, the right vector is `(u.y, −u.x)`. Apply SVG y inversion once. Render exactly the rings evaluated by the classifier. Outer and inner edges are included. Hole interiors are removed and disjoint polygon parts form a union. Virtual overlap keeps its established precedence. Conflicting mapped primary surfaces and locations without mapped coverage yield unknown. An OSM facility outline gives no OB classification.
- Retain a deterministic direction grid as a floor. Add bearings projected from nearer and farther target planes and refine around promising actions. Every action can be inspected with its club, direction, outcome frequencies, target distance and evidence counts. Filter dominated candidates and combine near-equivalent aims for display. Constrain observed water and explicitly verified OB frequencies as risk aversion increases. Unknown frequency is separate and participates in dominance and tie-breaking.
- Re-evaluate the actions after omitting a date when all clubs retain their evidence floor. Report empirical frequencies and omission ranges as distinct quantities. Map coverage, finite samples and transfer remain separate sources of uncertainty. The outcome model ends at first landing.
- Keep the Lab in a Vite development-only entry with offline vector rendering and no hosted writes, tiles or paid services.

## Consequences

The pilot exercises pre-round planning on virtual and mapped holes and provides a low-friction assessment of evidence gaps. The same candidate evaluator can later support Practice Intelligence scenario comparisons. Vendor endpoint validation, a comparable confirmed practice population, field-checked geometry and held-out on-course outcomes remain separate requirements. See the [phased roadmap](../ROADMAP.md#14-caddie-lab-and-pre-round-strategy).
