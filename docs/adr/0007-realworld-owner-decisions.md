# ADR-0007 — Real-world analytics owner decisions (2026-12-04)

Status: **approved by the owner on 2026-12-04** (all five decision areas A–E in the approval message). Implemented in four focused PRs: (1) conventional wedge exclusion + coverage presentation, (2) versioned logarithmic directional scoring, (3) high-side plausibility review aid + recalibration evidence handling, (4) robust initial calibration + monotonic automatic goal constraints. Terminology correction per the approval: carry ÷ ball speed is **not** smash factor (clubhead speed is absent from the exports); this document uses "carry-to-speed ratio".
Date: 2026-12-04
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
  `20261204120000_goal_recalibration.sql`): proposed only when evidence shots of the active
  established goal were corrected (excluded, club-corrected away, archived, or no longer
  broader-eligible); the value is recomputed from the remaining evidence (P90, or median
  visit P80 for increase-calibrated series) and may decrease — the only such path. Real-data
  check: excluding the confirmed 182 m row proposes `4i rev3 = 148 m, reason=recalibration`
  (from 168 m), old revisions preserved, re-run idempotent; poor sessions alone propose
  nothing.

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

## 5. Scope and approval gates

Unchanged: the logarithmic consistency formula (ADR-0006 C1), the composite weights
20/25/30/25, and the upward-only established-goal policy. Presentation fixes stay separate
from statistical changes. **Approval is required before implementing:** (a) a high-side
plausibility review aid for calibration evidence (§1), (b) any `recalibration` ledger
reason or other goal-lifecycle change (§1), (c) the proposal-time isotonic clamp and
weak-calibration anchor rules (§2), (d) conventional-wedge exclusion and goal inactivity
derivation (§3), (e) any directional anchor/curve change (§4).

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
