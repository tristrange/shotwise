# ADR-0009 — First-landing prediction and virtual approach geometry

Proposed, 9 December 2026. Implemented in a development-only lab for review. Approval to enable personal or on-course usage is a separate decision.

## Context

Shotwise's ratings and carry goals measure potential and historical performance under established populations. Strategy instead needs a representative full-swing population that retains poor contact and compatible two-dimensional endpoints. Inrange's CSV field definitions and the owner's available visits do not establish that endpoint contract. See [measurement readiness](../caddie-measurements.md) and [model comparison](../caddie-methodology.md).

Noonan's launch-monitor and simulator workflow prompted the experiment. Shotwise's landing model and evidence requirements are defined here. [Noonan product description](https://www.noonan.ai/).

## Decision

- Separate [landing evidence](../../app/src/domain/caddie/prediction.ts) from [geometry and action evaluation](../../app/src/domain/caddie/approach.ts). A landing point is a signed forward/right pair, in metres relative to the intended aim direction. An outcome distribution is a set of weighted paired points with sample and visit counts, or a withheld result with evidence counts. Exact visit-balanced evaluation supplies the default. The paired sampler supplies reproducible draws when exact enumeration is impractical.
- A [Shotwise dataset adapter](../../app/src/domain/caddie/personal.ts) reads review and equipment identity and accepts explicitly verified endpoints from a source adapter. It does not derive points from the CSV or write to the dataset. Assigned physical club, confirmed full intent, compatible basis and protocol, active dates and exclusions are evaluated before fitting. Same-day files count as one date. Personal club comparisons require one measurement basis and protocol.
- The [virtual lab](../../app/caddie.html) loads fixture observations in Vite development and shares Shotwise's tokens. Production builds use the existing single app entry and omit the lab and its data. React manages the reversible scenario, control and display state. No dependency on Supabase, hosted storage, map tiles or paid inference.
- World coordinates have positive x right, positive y up the hole, and the ball at y = 0 in the virtual scenario. For player `P` and aim `A`, use `u = (A − P) / |A − P|` and `v = (u.y, −u.x)`. Map a pair to `P + forward × u + right × v`. The UI inverts world y once for SVG. Aim-offset controls change the target point at the green centre's forward coordinate. Distance to green centre stays radial as the ball moves sideways.
- The renderer uses the same green and hazard rings evaluated by the classifier. Simple polygon edges count as inside. Water takes precedence over bunker, then green, then other. Overlap is possible in the virtual editor, and the layer order shows precedence. The simulation classifies only first landings. Polygon holes, out-of-bounds, trajectory crossings, bounce and final lie need separate validation and modelling.
- Evaluate alternative aims with the same empirical support for each club and use the same evaluator for search, markers and displayed frequencies. The UI offers green chance, water avoidance and mean distance. User-supplied weighted costs are a domain option, with no strokes or handicap interpretation. The geometry pilot remains separate until the selected course's current routing, hazards and lawful reuse are verified.

## Consequences

The lab exercises the full single-approach workflow with synthetic data. A verified endpoint source can later reuse the domain layer without changing analytics, classifiers, rating goals or database contracts. Earliest personal predictions need fresh visits and an explicit choice of admission and uncertainty policy. Geometry and transfer limits remain visible before any on-course strategy is considered.
