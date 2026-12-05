# ADR-0007 — Real-world analytics owner decisions (2026-12-04)

Status: **approved by the owner on 2026-12-04** (all five decision areas A–E in the approval message). Implemented in four focused PRs (#112–#115) and **stabilized by the post-merge implementation review recorded in §7 below** (2026-12-05): the review fixed historical attainment for constraint events, introduced bag-aware chain contexts, the establishment reassessment, richer evidence-quality anchor gates, and ledger-lifecycle hardening — all within the existing ledger vocabulary, so **no new migration is required** and the already-reviewed hosted schema accepts every event the client can now emit. Terminology correction per the approval: carry ÷ ball speed is **not** smash factor (clubhead speed is absent from the exports); this document uses "carry-to-speed ratio".
Date: 2026-12-04; stabilization review 2026-12-05
Related: amends ADR-0006 (adaptive goals, consistency) and ADR-0005 (ratings); `docs/ROADMAP.md` §13.11; evaluation harness `app/scripts/verify-realworld.ts` (B2)

These decisions follow the first real-world evaluation of PR #111 on the owner's own
Inrange exports (7 sessions, 2026-09-12 → 2026-12-03, 757 shots, read locally and never
committed). Reproducible numbers below were produced read-only with the production domain
functions (`proposeAutomaticGoals`, `clubRating(s)`, `resolveShots`, `assessUnusualShots`)
over those exports; the session scratchpad held the loader/prototypes
(`/Users/thomasstrange/.vibe/logs/session/unified/98942c9e-4750-d131-8229-2b89b2333d12/scratchpad/`:
`suspect182.ts`, `isotonic.ts`, `goals.ts`, `ratings.ts`, `assess.ts`, `sensitivity.ts` + `.out.txt`).
No ground-truth labels exist except the owner-confirmed suspect below, so no
classification-accuracy claims are made anywhere in this document.

## 1. Confirmed suspect 4i measurement (182 m) — investigation findings

**Decision:** the owner confirms the 4 iron was never hit over 180 m. The 182 m carry is a
user-confirmed _suspect measurement or club label_ — it is not proof of the correct
replacement club, and nothing is reassigned.

**The shot:** 2026-09-30 (`shot_data_30sep26.csv`) row 99, recorded club `4i`: carry
165/166 m (range) and 182/183 m (premium), ball speed 212/221 kph, launch 9°/10°, apex
14/15 m, total 218 m, curve 3R.

**Why it is suspect on the data:** carry-to-speed ratio = 0.824 m/kph vs the 4i
all-time median 0.693 (driver median 0.797, p90 0.915) — note this ratio is **not** smash
factor, which requires clubhead speed and is unavailable in the exports; speed 221 kph is
far above the 4i p90 (179 kph) and above the driver p90 (209.5 kph); launch 10° vs the
4i-typical 15–17°. The measurement profile sits in the driver distribution, but per the
decision this only makes the row suspect, not reclassified. A second implausible value sits
next to it in the same calibration top end: row 97, carry 168 m at only 145 kph
(ratio 1.159, the 4i maximum) — a statistical suspicion, not a confirmed error.

**Why current anomaly handling let it set the goal:** on its own session the causal 4i
baseline reached exactly `MIN_BASELINE` (10) at row 99, so the classifier returned contact
`typical` — `intent-contact-3` only flags _low_ carry outliers (carry < 0.65 × P75 with
corroboration); there is no high-side plausibility check. The goal-calibration cohort
("broader") keeps every full-swing, non-suspected shot whose contact is not `mishit`, so
both `typical` and `uncertain` shots qualify. `sequence-2` did not flag the 11-shot 4i
block, and the `low-flight-3` unusual-shot aid only flags low carry+speed and abstained
(needs 20 baseline shots). P90 of the 11 calibration carries = **168 m** (the row-97
value); without row 99 it is 154.5 m; without rows 97+99 it is 148.2 m. The all-time 4i
broader P90 is 147.9 m. The 168 m initial goal (established unchanged at rev 2) is
therefore an artifact of two unreliable top-end calibration rows.

**Correction vs decrease (binding distinction):** removing or repairing _unreliable
calibration evidence_ (manual exclusion with a reason, an owner-confirmed suspect flag, or
a future high-side plausibility review aid) is an evidence-quality action and may justify
a **new ledger revision with a distinct reason (e.g. `recalibration`)** computed from the
cleaned evidence. _Ordinary poor performance never lowers a goal_: established goals remain
upward-only, and no revision whose only cause is a poor session may decrease `valueM`.
A suspect-evidence correction must never be recorded as a "decrease".

**Implemented (PR 3 of 4):**

- `assessSuspectLongShots` (`suspectShots.ts`, rule `high-side-1`) — advisory high-side
  plausibility aid: flags carry far above the recent per-club P75 (≥1.15× and ≥+10 m)
  corroborated by low launch, unscaled ball speed, or an above-norm carry-to-speed ratio;
  needs ≥20 causal baseline shots. It never reassigns, excludes or changes any cohort; the
  badge appears in Shot review only. On the owner's exports it flags 9 of 508 assessable
  shots (1.8%); it abstains on the 182 m row itself because that session's 4i baseline is
  only 10 shots — the aid is deliberately conservative and the owner's confirmation was the
  catch. Terminology: carry ÷ ball speed is a ratio, not smash factor.
- `recalibration` ledger reason (schema, backup validation, migration
  `20261204120000_goal_recalibration.sql`): proposed when evidence shots of the active
  established goal were corrected (excluded, club-corrected away, archived, or no longer
  broader-eligible); the value is recomputed from the remaining evidence (P90, or median
  visit P80 for increase-calibrated series) and may decrease — the only such path. Real-data
  check: excluding the confirmed 182 m row proposes `4i rev3 = 148 m, reason=recalibration`
  (from 168 m), old revisions preserved, re-run idempotent; poor sessions alone propose
  nothing.

**Stabilization (2026-12-05, §7.1): the four-stage calibration distinction.** The review
confirmed that retaining the provisional P90 value indefinitely at establishment leaves the
small-sample problem unsolved (on the owner's exports the 4i goal stayed 168 m forever while
complete-dataset initialization on the same data gives 148 m). The implemented distinction:

1. **Immediate provisional P90 goal** — `initial`/provisional at ≥10 carries (unchanged).
2. **Reassessment using stronger evidence at establishment** — when a provisional goal meets
   the establishment criteria (≥20 carries over ≥2 visits), the `established` transition
   stays value-pinned (the ledger transition rule requires it), and the value is immediately
   reassessed from the **complete calibration evidence** (same estimator: P90 over all
   evidence carries, or median visit P80 for increase-calibrated series) and appended in the
   **same batch** as a `recalibration` revision. It recomputes from the goal's *own* evidence
   only — never from new performance — so ordinary poor sessions cannot move an established
   goal through this path, and it is idempotent (after it fires, the value matches its own
   evidence and nothing further is proposed).
3. **Established goals never decrease due to ordinary poor performance** — unchanged:
   post-establishment the only value-changing paths are `increase` (upward, 3-visit rule),
   evidence-quality `recalibration` (corrected evidence), and `constraint` (upward ordering).
4. **Evidence-quality recalibration** — corrected evidence only, recorded with the distinct
   `recalibration` reason (above).

**Evaluation of the establishment reassessment on the owner's exports** (read-only, 757
shots, both arrival modes, all values in-memory simulations): chronological arrival pinned →
reassessed at establishment: 4H 170→165, 4i 168→152, 5i 121→130, 6i 129→128, 9i 102→101,
PW 93→95, D 197→196, 7i and 8i unchanged. Complete-dataset initialization on the full export
(which never pins) gives the single-visit P90 directly: 4i 148, 4H 160, 5i 130, 6i 129,
8i 107, 9i 102, 7i 116, PW 92, D 194. Chronological and complete-dataset goals therefore
converge within a few metres once establishment evidence is complete — the gap that remained
was exactly the pinned provisional value, now closed. The 182 m suspect row still only enters
via review correction (excluding it proposes 4i = 148 m, `recalibration`); nothing is
excluded or reassigned automatically.

**Small-sample risk without a causal baseline (§7.5).** The high-side aid `high-side-1`
deliberately keeps its ≥20-shot causal baseline and still abstains on the 182 m row (that
session's 4i baseline is 10). The stabilization adds an **upper-tail sensitivity** check
computed from the calibration evidence alone: P90 vs P90 after dropping the top decile; a gap
beyond max(5 m, 5%) marks the calibration outlier-driven (4i evidence: 168 vs 148.2 trimmed,
gap 19.8 m → sensitive at n = 11, and 151.5 vs 139.0 at n = 24). This flags the motivating
case with no causal baseline at all and feeds the anchor gate below. Conservative anomaly
handling is otherwise unchanged: the aid stays advisory, and uncertain measurements are
never excluded or reassigned.

## 2. Cross-club monotonicity of automatic iron goals — evaluated approach

**Decision:** automatic full-swing iron carry goals respect
`PW ≤ 9i ≤ 8i ≤ 7i ≤ 6i ≤ 5i ≤ 4i ≤ other longer irons` (chain extended as longer irons
appear). Equal neighbouring goals are acceptable. No fixed distance gaps. No strict global
ordering across hybrids/woods without additional equipment evidence. Constraints apply to
**automatic goals only** — never to recorded measurements or measured P80. Manual goals
keep precedence; conflicting orderings are warned about, never silently rewritten.

**Real-data violations (before):** 9i = 107 > 8i = 102; 6i = 129 > 5i = 121
(PW 93, 7i 113, 4i 168; chain otherwise monotone).

**Evaluated approach — weighted isotonic regression (PAVA)** over the chain, with weights
from calibration strength (initial-evidence carry count; alternative: current broader-cohort
n; equal weights shown for reference). Reproducible before/after on the owner's exports:

| club | before (m) | PAVA w=calibN | PAVA w=broaderN | PAVA equal | distance score before → after (w=calibN) |
| ---- | ---------: | ------------: | --------------: | ---------: | ---------------------------------------- |
| PW   |         93 |          93.0 |            93.0 |       93.0 | 94.2 → 94.2                              |
| 9i   |        107 |         105.4 |           106.0 |      104.5 | 90.7 → 92.0                              |
| 8i   |        102 |         105.4 |           106.0 |      104.5 | 100 → 96.8                               |
| 7i   |        113 |         113.0 |           113.0 |      113.0 | 99.1 → 99.1                              |
| 6i   |        129 |         124.6 |           124.9 |      125.0 | 96.1 → 99.5                              |
| 5i   |        121 |         124.6 |           124.9 |      125.0 | 100 → 100                                |
| 4i   |        168 |         168.0 |           168.0 |      168.0 | 82.5 → 82.5                              |

The pooled 8i value lands at ~105–106 m — consistent with the owner's "near 110 m is a
reasonable illustration, not a predetermined value". 4i is the top of the chain, so
monotonicity does not bind it; its 168 m problem is the §1 evidence issue, not ordering.
Constrained interpolation between neighbour goals is equivalent to PAVA on the violating
blocks; a hard per-proposal clamp alone was rejected because it cannot repair violations
(see below).

**Interaction with the ledger and lifecycle (proposal, needs approval):** apply the
constraint at **proposal time**, never as a refit of recorded history. A new `initial` or
`increase` proposal for club _c_ is clamped to the feasible band
`[goal(shorter neighbour), goal(longer neighbour)]` within the same equipment series
(series stay per equipment id per ADR-0006; the unverified series has its own chain), and
the clamp is recorded in the event's `reason`/evidence. Because established goals are
upward-only, an existing violation cannot be fixed by clamping the higher club — e.g. 9i's
feasible band is [93, 102] while its established goal is 107, so the band is empty — it is
repaired only when a neighbour moves up into compliance (an 8i increase to ≥ 107 m restores
the ordering). **Monotonic fitting must never silently decrease an established goal.**
Weakly calibrated goals (e.g. containing owner-confirmed suspect evidence, §1) should be
marked and must not act as neighbour anchors until recalibrated. Upward adjustments keep
the existing 3-visit rule, additionally clamped to the band; equipment changes keep their
separate series; the immutable ledger is never rewritten — constrained values appear only
in new revisions.

**Robust initial estimator comparison (required before replacing the initial estimator —
completed 2026-12-04, read-only on the owner's exports, chronological arrival AND
complete-dataset initialization):** candidates P90 (current), P80, median-of-visit-P80,
trimmed P90 (drop top 1), and min(P90, 1.05 × median visit P80). Findings: all estimators
converge within a few metres at full data; the only demonstrated failure of P90 is the
small-n outlier case (4i initial 168 at n = 11 vs trimmed 155 / median-visit-P80 153 / full
data 148; without the confirmed 182 m row P90 = 147). **Decision: keep P90 as the initial
estimator (no `formulaVersion` change); outlier risk is handled by the §1 high-side aid +
`recalibration` path instead of a new estimator.**

**Implemented (PR 4 of 4):**

- Chain = PW + numbered irons, per equipment series, compared by `clubOrder`; goals must be
  non-increasing longer→shorter (PW ≤ 9i ≤ 8i ≤ … ≤ 4i), equal neighbours allowed, no fixed
  gaps; hybrids/woods never chained; recorded distances, P80 and gapping untouched.
- New `initial`/`increase` proposals are clamped into the neighbour band at proposal time;
  when clamped, the independent estimate is preserved in the new optional
  `unconstrainedValueM` field (schema, backup validation and migration
  `20261204130000_goal_constraints.sql` extended; old events/backups stay valid).
- Existing ledger violations are repaired by explicit `constraint` events that RAISE the
  longer club's goal to the binding bound (never lower an established goal); ordering-driven
  adjustments are thus distinguishable from performance-driven `increase`s by `reason`.
- Real-data before/after (read-only): on the pre-constraint ledger, proposals are
  `8i 102→107` and `5i 121→129`, both `reason=constraint` with the raw estimates preserved —
  matching the approved illustration (9i stays 107, 6i stays 129; interpolation beyond the
  bound was considered but the clubs' own evidence does not support exceeding it); after
  applying, re-runs are idempotent and the chain `PW 93 ≤ 9i 107 ≤ 8i 107 ≤ 7i 113 ≤ 6i 129
  ≤ 5i 129 ≤ 4i 168` holds. In fresh chronological arrival, new initials clamp into the band
  instead (9i initial raw 107 → 102 behind established 8i=102, provenance recorded), which
  can legitimately differ from the repaired legacy ledger (ADR-0006 arrival-history rule).
  4i stays 168 until the §1 recalibration corrects its evidence — a separate path by design.
- Manual goals keep precedence (reference resolution unchanged); a conflicting manual goal is
  never rewritten or propagated to other clubs.

**Stabilization (2026-12-05, §7.2–7.3): historical attainment and chain context.**
- `historicalAutomaticGoal` now treats `constraint` events as value-changing (they raise the
  effective target), so historical visits resolve against the ordering-adjusted goal in force;
  `established` events stay excluded (they never change the value). A constraint recorded
  after a visit's date is never applied retroactively — the recordedOn/boundary timing rules
  are unchanged. `automaticGoalForShots` keeps the provenance split: `goal` is the effective
  target (possibly a `constraint` event), while `calibration` is the last
  `initial`/`increase`/`recalibration` event the overlap is computed against — a constraint
  never replaces calibration provenance (its raw estimate stays in `unconstrainedValueM`).
- The chain context is now **bag-aware**: all *in-bag* physical clubs form one chain context,
  so different numbered irons (which normally have different equipment IDs) order against each
  other; retired/unknown equipment keeps an isolated per-club context (old and replacement
  equipment are never mixed), and the unassigned series keeps its own context and stays fully
  automatic. No equipment or iron-set configuration is required; with no assignments the
  behavior is exactly the previous per-series chaining.

## 3. Conventional wedges out of the full-swing rating system (default)

**Implemented (PR 1 of 4, #112).**

**Decision:** conventional wedges (GW, SW, LW and equivalent labels — the `isWedge` set
minus PW) are excluded by default from (a) automatic full-swing distance goals, (b)
numerical club ratings and composites, (c) default full-swing gapping. Their raw data,
session statistics, shot exploration, historical measurements and the dedicated
wedge-practice analytics are preserved. PW remains iron-style for full-swing analytics;
identifiable partial swings stay excluded where appropriate. No separate wedge scoring
system is developed now.

**History semantics (proposal, needs approval):** existing wedge goal events are **not
deleted**; they become _inactive by derivation at read time_ — a club matching the
conventional-wedge pattern is skipped by goal proposal and rating/gapping populations, and
its ledger rows remain for provenance, audit replay and backup compatibility (no schema
change, so existing backups stay valid). Conventional-wedge analytics must not require
reliable full-vs-partial classification to remain useful: `wedgePractice` already groups
by recorded target when present and only falls back to intent counts descriptively.

**Real-data impact (evaluated):** SW currently has an established 50 m goal and the
top-ranked composite (79.2); GW is already absent from ratings (9 shots, never
full-swing-resolved, no goal); PW is unchanged (goal 93 m, composite 62.7). Removing
conventional wedges changes the all-time composite ranking from
`8i 81, SW 79, PW 63, 5i 62, 9i 54, D 50, 6i 48, 7i 48, 4H 39, 4i 38` to
`8i 81, PW 63, 5i 62, 9i 54, D 50, 6i 48, 7i 48, 4H 39, 4i 38`, and deactivates exactly one
ledger event (SW rev1, 50 m, initial/established).

## 4. Directional measurement availability

**Alt B approved and implemented (PR 2 of 4, #113): `ratings-4` logarithmic directional scoring.**

**Measured availability** (fromCentre / launchDirection): 0% in the four September–October
sessions, 30% on 2026-11-05, 0% on 2026-11-20, **92% on 2026-12-03** (127/138 shots, 110
with a recorded target) — consistent with the owner's new target-practice habit. In the
60-day Recent window, directional n per club is 0–30 (8i has none; 4H/4i/5i/7i/9i are
`early` evidence at n = 10–15).

**Decision:** do not weaken the directional minimum sample (10) to compensate for older
missing measurements. Finishing position (`fromCentre`) remains the scoring basis; launch
angle and curvature never substitute for directional accuracy; the launch-direction score
stays display-only. A smoother directional curve is investigated, evaluated on the real
relLatP80 values (irons 17.5–30.2%, driver 21.8%, PW 15.6%, SW 7.1%):

| curve                                          |    D |    4H |    4i |   5i |    6i |    7i |   9i |   PW |   SW |
| ---------------------------------------------- | ---: | ----: | ----: | ---: | ----: | ----: | ---: | ---: | ---: |
| current linear (role anchors, iron poor 18%)   | 18.7 | **0** | **0** | 37.8 | **0** | **0** |  4.1 | 31.1 | 91.8 |
| alt A: same good anchors, poor = 35%           | 48.8 |  23.4 |  17.0 | 73.1 |  46.3 |  16.0 | 58.4 | 66.8 | 96.1 |
| alt B: log-anchored, excellent 5%, ceiling 50% | 45.3 |  25.2 |  22.3 | 58.2 |  37.4 |  21.9 | 45.7 | 54.8 | 91.8 |

The current curve floors four of ten clubs at exactly zero (the ADR-0006 zero-plateau
concern, now confirmed on real data). Alt A removes the plateau but flattens the top; alt
B keeps a zero plateau only at ≥50% relLatP80 and spreads the mid-range. Anchors stay
provisional until more target-practice sessions accumulate; no formula change without
approval.

## 5. Scope and approval gates — resolved

Unchanged: the logarithmic consistency formula (ADR-0006 C1), the composite weights
20/25/30/25, and the upward-only established-goal policy. Presentation fixes stay separate
from statistical changes. All five approval gates from the 2026-12-04 approval message are now
**implemented and merged** (PRs #112–#115): (a) the high-side plausibility review aid, (b) the
`recalibration` ledger reason, (c) the proposal-time chain clamp and weak-calibration anchor
rules, (d) conventional-wedge exclusion and goal inactivity derivation, (e) the ratings-4
directional curve — and the §7 stabilization stayed within the same approved vocabulary
(existing reasons/fields only, no new estimator, no schema change). **Still gated on owner
approval:** any future change to directional anchors/curves beyond ratings-4, any change to
the P90 initial estimator, and any new ledger reason or schema change (those would need a new
reviewed migration before hosted deployment).

## 6. What the real-data evaluation did and did not establish

Established (read-only, production functions, owner's exports): goal availability 10/12
labels; idempotent re-proposal; no `increase` fired in 7 sessions; all-mode calibration
overlap `partial`, Recent-mode `independent` except 6i/SW; the 182 m/168 m calibration
artifact (§1); the two ordering violations and the PAVA before/after (§2); wedge impact
(§3); directional availability and curve candidates (§4); consistency relIQR 17–60% vs
4–5% excellent anchors; reliability mishit shares 7.4–37.1% with 10–15 unassessed per club.
**Not established:** any classification accuracy — no ground-truth labels exist beyond the
owner-confirmed 182 m suspect, so all 111 auto mishits, 3 auto partials, 21 advisory
wrong-club suspicions and 4 inferred labels remain _suspected, requiring golfer feedback_
(the B2 labelling pilot can confirm/refute them).

## 7. Implementation stabilization review (2026-12-05)

Post-merge review of the implemented automatic goal logic (PRs #112–#115). All changes are
domain-logic only in `app/src/domain/adaptiveGoals.ts` plus regression tests
(`app/src/domain/adaptiveGoals.test.ts`, `app/scripts/test-db.mjs`); **no schema change and no
new migration** — the client emits only the five existing reasons and the existing optional
`unconstrainedValueM`, which the already-reviewed migrations already accept (verified through
the authenticated `append_automatic_goals` RPC in `npm run test:db`).

### 7.1 Robust initial calibration (§1 above)

Implemented the four-stage distinction (provisional P90 → establishment reassessment →
upward-only established goals → evidence-quality recalibration), evaluated on the owner's
exports in both chronological-arrival and complete-dataset modes (numbers in §1). The
reassessment never fires from ordinary poor performance (it recomputes from the goal's own
recorded evidence) and is idempotent across refreshes. Small-sample calibration risk is now
identified without an extensive causal baseline via the upper-tail sensitivity check on the
calibration evidence (P90 vs top-decile-trimmed P90), which flags the 182 m 4i artifact at
n = 11. Uncertain measurements are never automatically excluded or reassigned; the high-side
aid remains advisory with its conservative ≥20-shot baseline.

### 7.2 Historical attainment correctness

`historicalAutomaticGoal` now includes `constraint` events among value-changing reasons
(ordering adjustments change the effective target and are represented in historical
attainment); historical sessions are still never evaluated retroactively against goals not
yet in force (recordedOn/boundary timing rules unchanged — covered by regression tests).
`automaticGoalForShots` computes calibration overlap against the last
`initial`/`increase`/`recalibration` event; `constraint` events remain ordering provenance
only (`unconstrainedValueM` keeps the raw estimate).

### 7.3 Equipment-aware monotonic ordering

Chain contexts are bag-aware (§2 above): in-bag physical clubs chain together across their
different equipment IDs; retired/replacement equipment stays isolated; the unassigned series
stays automatic and separate. No owner configuration is required and no equipment-management
redesign was introduced. Regression tests cover cross-physical-iron clamping and repairs,
retired isolation, and unassigned chaining.

### 7.4 Recalibration × constraint ledger lifecycle

Reviewed the complete lifecycle; fixes and verifications:

- **Revision sequencing within a batch** — at most one value-changing proposal per series per
  run, and constraint repairs build on this batch's proposals, so revisions are consecutive
  per series within one append (regression-tested; the RPC accepts the same-batch
  `[established, recalibration]` and `[recalibration, constraint]` shapes — verified in
  `test:db`).
- **Append-RPC compatibility** — all emitted shapes pass `private.insert_automatic_goal`
  (local `npm run test:db` against the same migration set); invalid transitions (recalibration
  from provisional, lowering constraint, reused/duplicate visits, early boundary) are rejected.
- **Idempotency / no oscillation** — re-running on the applied ledger proposes nothing
  (unit-tested over three successive refreshes and on the real-data simulation); recalibration
  values are clamped into the chain band at proposal time, so a corrected goal cannot fight a
  valid ordering constraint back and forth.
- **Recalibration of previously constrained goals** — fires on corrected evidence and is
  band-clamped, preserving ordering (raw estimate in `unconstrainedValueM`).
- **Stale `unconstrainedValueM`** — stripped from every new event that is not itself clamped
  (established/recalibration/unclamped increase paths previously inherited it via object spread).
- **Equipment reassignment, multiple neighbouring clubs changing together, previously
  corrected evidence** — all covered by regression tests; series stay per (club, equipment).

### 7.5 Weak calibration anchors

The old protection (≥10 still-valid evidence shots) is replaced by an evidence-quality gate: a
goal anchors the chain only if it is **established**, has **≥10 still-valid evidence shots**,
**≥2 substantive visits** (≥3 valid shots each — a large sample count alone never implies
reliable calibration), an **upper-tail-stable** calibration sample (P90 vs top-decile-trimmed
P90 within max(5 m, 5%)), and **no advisory-suspect evidence shots** (high-side-1 flags).
Weak goals neither anchor nor are constraint-repair targets until recalibrated. On the owner's
exports this marks the outlier-driven 4i/4H/5i/6i calibrations (e.g. 4i gap 19.8 m at n = 11)
while leaving the large-n, multi-visit goals (9i n = 77) strong. The owner's beginner-level
performance is never used as a population benchmark.

### 7.6 Consolidated before/after real-world evaluation (757 shots, read-only)

Re-run of the complete evaluation on the same 7 exports (2026-09-12 → 2026-12-03) with the
production functions, before (main @ e81e47e) and after the stabilization. **All ledger
values are in-memory simulations** produced by `proposeAutomaticGoals` (chronological arrival
unless stated); no database was touched, nothing persisted, and no private data committed.
Ratings are `ratings-4`, all-mode unless stated.

Automatic goals (chronological arrival, active value, before → after):

| club | before | after | note |
| --- | ---: | ---: | --- |
| PW | 93 | 95 | reassessed at establishment |
| 9i | 102 (raw 107, clamped) | 101 | reassessed |
| 8i | 102 | 102 | unchanged |
| 7i | 113 | 113 | unchanged |
| 6i | 121 (raw 129, clamped) | 128 | 5i anchor weakened (upper-tail), raw 129 kept, then reassessed |
| 5i | 121 | 130 | reassessed at establishment |
| 4i | 168 | **152** | the small-sample artifact; full-data init gives 148 |
| 4H | 170 | 165 | reassessed |
| D | 197 | 196 | reassessed |

Iron chain PW ≤ 9i ≤ … ≤ 4i holds after (and before) — monotone in both runs; re-proposal on
the full snapshot is idempotent in both runs (0 new proposals).

Distance potential score (p80 vs automatic goal) and composite, all-mode, before → after:

| club | dist before → after | composite before → after |
| --- | --- | --- |
| D | 93.4 → 93.9 | 58.1 → 58.2 |
| 4H | 91.3 → 94.1 | 46.6 → 47.2 |
| 4i | 82.5 → 91.2 | 44.2 → 46.0 |
| 5i | 100 → 96.3 | 68.4 → 67.7 |
| 6i | 100 → 96.9 | 60.3 → 59.7 |
| 7i | 99.1 → 99.1 | 54.6 → 54.6 |
| 8i | 100 → 100 | 81.2 → 81.2 (provisional 3/4, direction withheld) |
| 9i | 95.1 → 96.0 | 67.4 → 67.6 |
| PW | 94.2 → 92.2 | 69.8 → 69.4 |

Recent-window (60-day) composites move the same way (4i 38.0 → 39.6, 5i 67.0 → 66.8,
9i 70.8 → 71.0, PW 69.7 → 69.3, others within ±0.6). **Consistency, directional and
reliability categories are unchanged** (no classifier or curve change): e.g. 8i relIqr 17.1%
→ score 54.9, direction unmeasured (withheld from composite), reliability mishit share 7.4%;
directional evidence stays `early`/`provisional` per club (n = 10–30), PW
`provisional-high-sample`; GW/SW remain excluded as conventional wedges (coverage-listed).
Withheld ratings are unchanged in kind: 8i composite provisional (coverage 3/4), distance
evidence `early` for 5i in the recent window, `no-shots`/`conventional-wedge` for ?/GW/SW.
Calibration overlap stays `partial` all-mode and `independent` recent-window except 6i
(partial) — now computed against the recalibration event where one exists. Historical
attainment per visit now resolves against the goal actually in force at the time, including
recalibrated and constraint-adjusted targets (e.g. 9i 2026-10-28: 100 @ 101 after, was
100 @ 102 before; 6i 2026-11-20 keeps the pre-recalibration 129 m target for that same-day
visit — non-retroactive).

## 8. Intent/contact investigation status (no classifier changes)

Reported as requested; **no speculative classifier changes were introduced**.

- **PW partial swings:** on the 757 real shots, PW has 91 resolved shots: 79 assessed `full`,
  2 auto `partial`, 10 `unknown` (baseline abstention, MIN_BASELINE = 10 not yet reached).
  `isWedge` includes PW, so `intentFor` does distinguish likely partial PW swings (unit-tested);
  the 2 auto partials and all 3 auto partials overall remain *suspected* (no ground truth).
- **Unused target-based partial-detection path:** the `targeted` branch in `classify.ts`
  (wedge carry matching the recorded target within max(5 m, 10%) AND below 0.7× the recent
  club median, contact `typical` only when flight/share are normal) is unit-tested but fired
  **0 times** on the real exports — only 135/757 shots have a recorded target (>0), and none
  met all conditions together. It stays display-only evidence for intent, never proof; a
  successful full swing at target distance stays `full`.
- Anomaly aids on real data: `high-side-1` flags 9/757 shots (1.2%, abstaining on the 182 m
  row as documented); auto mishits 109, auto partials 3 — all suspected pending the B2
  labelling pilot; no accuracy claims.

## 9. Database deployment status (2026-12-05)

- Local stack: all 11 migrations applied in order, including `20261129120000_import_restore_performance.sql`,
  `20261201162817_adaptive_goal_ledger.sql`, `20261204120000_goal_recalibration.sql`,
  `20261204130000_goal_constraints.sql` (`npx supabase migration list`); `npm run test:db`
  passes against them, now also covering the stabilization batch shapes through the
  authenticated append RPC.
- **No new migration was added** by the stabilization — it is domain-logic only, so the four
  reviewed migrations remain the complete schema change for ADR-0007 and are the only
  candidates for hosted apply.
- Hosted project: `shotwise` (`jkehuniqbgbloefiezds`) is linked locally. Hosted verification
  (`npx supabase migration list --remote=...`, `db push --dry-run --skip-vault`, backup
  verification) requires `SUPABASE_ACCESS_TOKEN`, which is **not available in this session**;
  **nothing was applied to or changed on the hosted project**. Per `docs/database.md`, apply
  only the four reviewed migrations to the confirmed hosted project with the documented
  dry-run and backup-verification procedure once a token is available.
