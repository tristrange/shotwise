# ADR-0006 — Adaptive personal carry goals and consistency ratings

Accepted 2026-12-01. This decision supersedes the v2 proposals in PR #110. ADR-0005 continues to govern eligibility, P80 attainment, directional control, category weights and missing measurements. Amended by [ADR-0007](0007-realworld-owner-decisions.md) (2026-12-04 real-data owner decisions, implemented in PRs #112–#115 and stabilized in the follow-up review: suspect-calibration-evidence handling, cross-club monotonic constraint on automatic iron goals, conventional-wedge exclusion, establishment reassessment, bag-aware chain contexts, evidence-quality anchor gates).

## Persisted decisions

At sign-in/backfill and after dataset mutations, evaluate the owner's consistent snapshot through today's local date. Use all active visits with eligible, positive premium-flat carries from the existing strong-strike distance population. A stable goal starts at the whole-metre P90 with 10 carries. It starts established with at least 20 carries across two visits, otherwise provisional. A later establishment records the evidence upgrade and reassesses the value from the complete calibration evidence (ADR-0007 §1 stabilization: the `established` transition itself stays value-pinned by the ledger rules, and the reassessment is appended in the same batch as a `recalibration` revision computed from the goal's own evidence — never from new performance). A single high-volume visit is still provisional. A later increase needs independent post-establishment evidence.

Track a separate series for each recorded/resolved club label and physical equipment ID, including an unassigned series. Partition calibration carries by current shot assignment. An unassigned or stale assignment contributes only to the unverified series. For attainment, require a homogeneous evaluated population. All unassigned uses the unverified goal. All assigned to one club uses its verified goal. Withhold the automatic comparison for partially assigned or conflicting populations. Replacing a physical club starts a separate series. Returning to the original equipment resumes its series. A compatible user-entered carry goal takes precedence and an untagged custom goal applies across equipment. Removing that override exposes the existing automatic history.

Use the latest three qualifying distinct visits since establishment or the last increase. Each must have at least 10 eligible carries. Their median per-visit P80 must meet or exceed the active goal plus the greater of 3 m and 3%. Round the median to whole metres for the next goal. For a 130 m goal the cutoff is 133.9 m. P80s of 130, 131 and 145 leave it at 130. After months of poor visits, three visits at 134, 135 and 136 raise it to 135. Consume the entire window through its last visit. Reprocessing those visits produces no further increase. These are provisional product thresholds.

Dates order visits. On one date, only distinct recorded start times establish order. UUIDs identify evidence only. Use a conservative end-of-day boundary when the latest calibration date contains an untimed visit. Withhold a decision if ambiguity at the three-visit cutoff could change window membership. Archiving, changing reviews or importing older data never edits a recorded decision. Changing evidence can affect new decisions only where it qualifies beyond the persisted boundary. Audit replay reads recorded decisions in revision order. Different arrival histories can legitimately produce different goals.

The immutable per-series revision ledger is also the active state: the last revision supplies the current goal. Append a decision and advance the owner snapshot atomically under the same owner lock as dataset mutations. Require the expected dataset version and next series revision. On a conflict, reload and recompute. An unchanged snapshot yields no further proposal. Distinct decisions can legitimately have the same value or evidence dates. Manual references use their own storage and revision checks. Import and goal reconciliation are separate transactions. A failed reconciliation leaves the successful import available and can be retried on refresh.

## What the golfer sees

Recent and All-time show current-goal attainment for their respective distance populations. Label initial calibration overlap, partial overlap and independent evidence. Establishment (and any later evidence correction or reassessment) recalibrates from the recorded evidence. An increased target uses the sustained median of visit P80s. Session-specific historical evaluation compares a visit with the automatic goal already in force. The visit must be strictly after that goal’s calibration boundary. A trigger visit keeps the prior target. The ledger records the decision date, so a separate visit on that date with unresolved timing can have no historical comparison. Manual references have no historical revision ledger and are excluded from this column. Withhold when timing is unresolved or no goal was in force. No historical overall rating series is reconstructed.

Use the C1 logarithmic consistency curve on the existing full-swing population, including mishits, with the existing minimum evidence and role-specific excellent anchors. The upper anchor is relative IQR 1.0. The examples below show the resulting zero plateau. Keep semantic category colours.

## Sources and examples

The earlier proposals and comparison grids remain available in PR #110. The reproducible fixture is `docs/adr/adr-0006-worked-examples.mjs`.

## Consistency calibration examples

The production `ratings-3` curve is 100 at or below the role's excellent anchor and 0 at or above relative IQR 1.0. Between those points, score is `100 × (ln(1) − ln(relative IQR)) / (ln(1) − ln(excellent))`. The excellent anchors are 5% for driver and woods, and 4% for irons, hybrids and wedges. Zero IQR scores 100. Invalid relative IQR values are withheld. These anchors and the ceiling are provisional product constants, not validated statistical standards.

The fixture generates these examples from the production scorer. Each synthetic population has 12 positive carries.

| Synthetic 7i population | Median carry (m) | Relative IQR | Consistency |
| --- | ---: | ---: | ---: |
| Beginner | 80.0 | 54.7% | 18.7 |
| Intermediate | 123.0 | 9.1% | 74.3 |
| Experienced | 151.5 | 3.6% | 100.0 |
| High variability | 30.0 | 245.8% | 0.0 |

A relative IQR above 100% is possible, including when a developing golfer has many very short shots. The ceiling therefore creates a zero plateau for high-variability populations and should be assessed against broader real-world data. The example alone does not establish prevalence. The directional-control curve also has a zero plateau. For an iron, relative lateral P80 values of 18%, 25% and 40% each score zero. This warrants separate calibration using measured direction data. Directional scoring is unchanged here.

## Adaptive goal worked example

The fixture calls the production proposal function after each addition and records the resulting decision before continuing. Each visit uses constant synthetic carries, so its P80 equals the stated distance.

| Evidence added | Result |
| --- | --- |
| One visit, 9 carries | No goal |
| One more carry at 130 m | 130 m, provisional |
| Another visit, 10 carries at 140 m (establishment reassessment) | 130 m, established + 140 m, recalibration |
| Two visits at 125 m, one exceptional visit at 160 m | Unchanged at 140 m |
| Three recent visits at 145, 146 and 147 m | Increased to 146 m |
| Same snapshot, retried | Unchanged at 146 m |
| Late import before the recorded boundary | Unchanged at 146 m |
