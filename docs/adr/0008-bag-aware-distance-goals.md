# ADR-0008 — Bag-aware distance goals and distance-rating calibration

Status: **accepted 2026-12-05 — implemented** on branch
`docs/adr-0008-bag-aware-distance-goals` (PR: bag-aware distance goals,
`adaptive-2`). §1–§8 record the read-only investigation and the proposal as
submitted; §10 records the owner's approved corrections, the implemented
rules, the real-data verification and the hosted migration instructions.
Where they differ, the approved corrections in §10 supersede §3 (review item)
and §4 item 2 of the proposal.
Date: 2026-12-05
Related: amends ADR-0005 (§4.1 distance), ADR-0006 (adaptive goals), ADR-0007
(§1–§2, §7 stabilization). Implementation references: `app/src/domain/ratings.ts`
(`ratings-4`), `app/src/domain/adaptiveGoals.ts` (`adaptive-2`).

All numbers below were produced **read-only** over the owner's own Inrange
exports (`~/Desktop/inrage-data/`, 7 sessions 2026-09-12 → 2026-12-03, **757
shots**, the same dataset as ADR-0007; no newer exports exist) using the
production domain functions (`proposeAutomaticGoals`, `clubRating(s)`,
`resolveShots`, `assessSuspectLongShots`). Chronological-arrival ledgers are
in-memory simulations; nothing was persisted, committed or uploaded, and no
private shot data is committed here. The evaluation scripts and the generated
iron-profile chart live in the session scratchpad
(`/Users/thomasstrange/.vibe/logs/session/unified/e0c2c1ef-0590-b7f1-c5ca-6fd2483890a3/scratchpad/`:
`common.ts`, `baseline.ts`, `audit.ts`, `bagaware2.ts`, `eval2.ts`, `final.ts`,
`sens2.ts`, `iron-profile.svg`); each runs from `app/` via `npx tsx <script>`
and reproduces every table deterministically.

The [release baseline review](../release-baseline.md) corrects the distinction
between a recorded decision date and a calibration evidence boundary. Its
post-decision reporting and conservative fit-provenance disclosure supersede
the overlap reconstruction described in §10. The tables below retain the
original investigation and implementation record.

---

## 1. Diagnosis: why distance ratings cluster at 90–100

Current methodology (unchanged): P80 of the broader full-swing cohort is the
demonstrated distance potential; the automatic goal starts at whole-metre P90 of
the calibration carries; `distanceScore = min(100, 100 × P80 / goal)`.

Measured on the 757 shots (all-time window, chronological ledger, `ratings-4`):

| club | n | visits | median | P80 | P90 | P80/P90 | goal (chrono) | distance score |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| D | 66 | 5 | 161.0 | 184.0 | 193.5 | 0.951 | 196 | 93.9 |
| 4H | 65 | 6 | 137.0 | 155.2 | 159.6 | 0.972 | 165 | 94.1 |
| 4i | 32 | 4 | 119.0 | 138.6 | 147.9 | 0.937 | 152 | 91.2 |
| 5i | 33 | 4 | 108.0 | 125.2 | 129.8 | 0.965 | 130 | 96.3 |
| 6i | 31 | 3 | 115.0 | 124.0 | 129.0 | 0.961 | 128 | 96.9 |
| 7i | 87 | 6 | 103.0 | 112.0 | 116.4 | 0.962 | 113 | 99.1 |
| 8i | 38 | 4 | 95.5 | 102.0 | 106.6 | 0.957 | 102 | **100.0 (ceiling)** |
| 9i | 151 | 6 | 89.0 | 97.0 | 102.0 | 0.951 | 101 | 96.0 |
| PW | 83 | 6 | 79.0 | 87.6 | 91.8 | 0.954 | 95 | 92.2 |

Recent 60-day window: 91.3, 93.9, 80.3, 99.1, 96.9, 100.0, 100.0, 95.0, 90.1
(two ceilings: 7i, 8i).

Findings:

1. **P80/P90 proximity is the compression.** Per-club all-time P80/P90 is
   0.937–0.972 (median 0.957); per-visit (n ≥ 10, 29 visits) 0.911–1.000
   (median 0.978). Because the goal is the P90 of a population very similar to
   the evaluated one, attainment ≈ P80/P90 ≈ 0.95 **by construction**. Even a
   hypothetical perfectly self-referenced goal (P90 of the exact evaluated
   window) yields scores of 93.7–97.5 all-mode. The 90–100 cluster therefore
   mostly reflects the mathematical proximity of P80 and P90 within one
   population, plus recalibration timing — not goal attainment in a meaningful
   sense.
2. **Calibration overlap is self-referencing in the all-time view.** All-mode
   overlap is `partial` for all nine rated clubs (the calibration evidence is a
   subset of the evaluated population). In the recent window, overlap is
   `independent` for 4H, 7i, 8i, 9i, PW and `partial` for D, 4i, 5i, 6i.
3. **Ceiling frequency.** All-mode 1/9 at exactly 100 (8i, whose chronological
   goal 102 was pinned from a small early subset below its full-data P90
   106.6); recent 2/9 (7i, 8i). Score range all-mode is only 8.8 points
   (sd 2.79), vs sd 12.0 (consistency), 13.5 (direction), 10.4 (reliability).
4. **Independently evaluated subsequent sessions are more informative.**
   Post-calibration per-visit P80 attainments spread 82–100 (D 98/82, 4H 86.5,
   9i 100/95/97/95, PW 86/95) vs 91–100 all-mode; the recent window spans
   80.3–100. The 4i has **no** post-calibration visit with n ≥ 10 (pooled
   post-calibration n = 8), so independent evaluation is currently withheld
   there — sparse-data handling matters (§5).
5. **The rating does respond to genuine improvement, but saturates.** A
   synthetic extra visit with every carry +8 m moves all-mode scores
   +1.8 to +5.8 (5/9 clubs hit the ceiling); the recent window responds more
   (4i 80.3 → 93.9). Improvement is visible; the ceiling compresses the top.
6. **The distance category contributes little independent information to the
   composite today.** sd 2.79 across clubs (vs 10–13 for the other categories);
   corr(distance, composite) 0.51, corr(distance, consistency) 0.51,
   corr(distance, reliability) 0.49. Removing distance shifts composites by
   5.7–11.7 points (weight mechanics), not ranking.

**Conclusion:** the high ratings are not "wrong because the owner is a
beginner". They are an honest measure of *personal goal attainment* where the
goal is a self-derived P90 — which is ≈ 0.95 × the same population's P80 by
construction. The three concepts stay distinct: **personal goal attainment**
(the rated score), **demonstrated potential** (the measured P80, always
displayed alongside), and **absolute distance ability** (no external
reference exists; §7).

## 2. Bag-aware automatic goal estimation — compared methods

Candidates evaluated on the real data (iron chain only: PW, 9i–4i; hybrids
and woods are never chained), complete-dataset initialization, raw estimate =
P90 of the calibration carries per club (the initial estimator is unchanged
per ADR-0007 §2):

| club | raw P90 | current chrono | current full-init | B1 weighted PAVA | **B2 interp blend** | B3 loft-profile k=1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| PW | 91.8 | 95 | 92 | 92 | **92** | 91 |
| 9i | 102.0 | 101 | 102 | 102 | **100** | 101 |
| 8i | 106.6 | 102 | 107 | 107 | **108** | 108 |
| 7i | 116.4 | 113 | 116 | 116 | **117** | 117 |
| 6i | 129.0 | 128 | 129 | 129 | **129** | 128 |
| 5i | 129.8 | 130 | 130 | 130 | **130** | 133 |
| 4i | 147.9 | 152 | 148 | 148 | **148** | 143 |

All candidates produce monotone chains. B1 (PAVA only) repairs violations but
never interpolates non-violating clubs; on this dataset the raw P90s are already
monotone, so B1 ≈ full-init current. B3 (global loft-profile shrinkage) moves
the weakly-evidenced 5i/4i more (133/143) and extrapolates at the chain end —
rejected: it can drift a goal away from the club's own evidence without a
neighbouring anchor on that side. **B2 is recommended** (exact rules in §3).

Focus clubs:

- **8i** — the owner's example. Chronological ledger pins 102 (small early
  subset, n = 22); the ordering repair raises it to 107; full-data P90 is
  106.6. B2 interpolates between the neighbouring anchors and blends with its
  own estimate: 108 at full data; at the 2026-10-28 prefix, B2 gives
  8i = 107 from raw 100.8 where production's band clamp also lands at 107.
  With measured P80 102: score 100 (goal 102), 95.3 (goal 107), 94.4 (goal
  108) — the owner's illustrative 92.7 at goal 110 is the same direction;
  the fitted value here is evidence-determined, not predetermined.
- **5i/6i compressed gap** — demonstrated P80s are 124.0 (6i) vs 125.2 (5i):
  a 1.2 m gap, while the neighbouring gaps are 12.0 m (7i→6i) and 13.4 m
  (5i→4i). Both clubs' own P90s (129.0 / 129.8) support a small gap, so the
  estimator **permits** it (goals 129/130) — no universal fixed gap is
  imposed. The compression is reported, not "repaired" against the evidence.
- **4i** — weakly calibrated anchor (upper-tail gap 10.3 m at n = 32; the
  owner-confirmed 182 m artifact). It never anchors neighbours; its own
  chronological goal 152 transitions to 148, matching complete-dataset
  initialization. With the top decile cleaned, raw P90 = 137.6 and the goal
  moves to ~138 (sensitivity below).

Neighbour influence is automatic: λ and the interpolation anchors come from
evidence quality only (sample size, substantive visit count, upper-tail
sensitivity, advisory suspect flags, equipment context) — no owner-configured
weights.

## 3. Recommended automatic goal estimator (exact statistical rules)

**R (bag-aware fitted goal), evaluated per chain context** (production
`chainContext` unchanged: all in-bag equipment = one `bag` context, retired
equipment isolated per id, `unassigned` separate; iron chain = PW + numbered
irons by `clubOrder`; hybrids/woods never chained; no global ordering across
families; measured carries, P80 and gapping are never modified):

1. **Raw estimate** per club: `g_i = P90` of the series' calibration carries
   (unchanged; for increase-calibrated series the recorded median-visit-P80).
2. **Evidence strength** (product constants, not owner settings):
   `w_i = min(1, n_i / 30) × visitFactor × tailFactor` with
   `visitFactor = 1` if ≥ 2 substantive visits (≥ 3 valid shots each), `0.5`
   if 1, else `0.25`; `tailFactor = 0.25` if the calibration sample is
   upper-tail-sensitive (P90 − top-decile-trimmed P90 > max(5 m, 5 % of P90),
   n ≥ 10), else `1`.
3. **Anchor eligibility** (hard gate, mirrors ADR-0007 §7.5 `anchorWeak`):
   established, n ≥ 10 still-valid evidence shots, ≥ 2 substantive visits, not
   upper-tail-sensitive, and **no** advisory-suspect evidence shots. Weakly
   calibrated goals never anchor neighbours and are never interpolation
   anchors — unreliable calibration anchors are not propagated.
4. **Neighbour interpolation**: for club at chain index i, let lo/hi be the
   nearest anchor-eligible clubs below/above. If both exist,
   `interp_i = g_lo + (g_hi − g_lo) × (i − lo) / (hi − lo)`; if only one side
   exists, **no interpolation** (own raw stands — chain ends are never
   extrapolated).
5. **Blend**: `λ_i = w_i / (w_i + w_lo + w_hi)` (anchor weights from their own
   strength); `v_i = λ_i·g_i + (1 − λ_i)·interp_i`.
6. **Monotonicity**: weighted PAVA (weights `w_i`) over the chain walk
   shortest→longest enforces non-decreasing goals; equal neighbours allowed;
   no fixed gaps. Round to whole metres, minimum 1 m.
7. Manual (user-entered) goals keep precedence and are never rewritten or
   propagated across the bag. Clubs with no meaningful individual evidence
   (n < 10) get no fitted goal — nothing is fabricated.

Properties verified on the real data: monotone output; idempotent (the fit is
a pure function of recorded evidence — raw calibration values plus gates —
never of prior fitted goals, so re-running proposes nothing and cannot
oscillate; verified across all chronological prefixes); transition from the
persisted chronological ledger [95, 101, 102, 113, 128, 130, 152] →
[92, 100, 108, 117, 129, 130, 148] is monotone and stable.

Sensitivity (B2, full data unless noted): drop 7i → 8i 108→113 (wider
interpolation span); drop 9i → 8i 105; sparse 8i (n = 22, 1 substantive
visit) → blends harder toward neighbours; 4i top decile cleaned → 4i 148→138
and 6i/5i shift modestly (129/133); drop one session → goals move ≤ ~10 m
mostly at the weakly-evidenced top end (largest: drop 2026-09-30 → 5i 140,
4i 140 via PAVA pooling of the weak block); equipment replacement → contexts
stay isolated (a 2026-12-03-only "replacement set" never chains against the
unassigned history).

**Review item (not decided):** under the current anchor gate, the 9i — the
best-sampled club (n = 151) — is *not* an anchor because one advisory
high-side flag (never owner-confirmed) sits in its rev3 evidence (six on the
full-data cohort). Advisory-only flags currently disqualify anchoring
entirely. Recommend reviewing whether advisory flags should reduce anchor
weight instead of zeroing it; that changes ADR-0007 §7.5 behavior and needs
owner approval.

**Resolved (accepted §10.1):** advisory flags no longer disqualify outright.
A calibration stays an anchor when its estimate is stable with vs without the
advisory-flagged shots (`advisorySensitivity`: sensitive iff
|P90 − P90-without-suspect| > max(2 m, 2 % of P90)); a materially sensitive
calibration is withheld as an anchor. Flags never exclude or reassign shots.
On the real data the 9i remains an anchor under this rule (its P90 moves
0.0 m without the flagged shots), so the investigation tables are unchanged.

## 4. Goal lifecycle and ledger transition semantics (proposed)

All ADR-0006/ADR-0007 safeguards are preserved: immediate provisional goals;
establishment reassessment; established goals never lowered by ordinary poor
performance; evidence-quality `recalibration` as the only performance-
independent decrease path; immutable ledger; historical attainment against the
goal actually in force (value-changing reasons `initial`/`increase`/
`recalibration`/`constraint`; `established` excluded); idempotent re-runs; no
oscillation.

Proposed transition to the bag-aware estimator:

1. **Proposal time**: new `initial`/`increase`/`recalibration` values are
   computed by estimator R within the chain context (replacing the band clamp);
   when the fitted value differs from the raw estimate, the raw estimate is
   preserved in the existing optional `unconstrainedValueM`. Existing reasons
   suffice — bag-aware/ordering adjustments remain distinguishable from
   performance-driven `increase` by `reason`, exactly as today.
2. **One-time migration of persisted goals**: for each established series,
   append one explicit revision computed by R from the series' **own recorded
   evidence** (never from new performance), with `formulaVersion` bumped to
   `adaptive-2`. Reason: `recalibration` (the only decrease-capable reason in
   the reviewed schema — a new reason would need a new migration, which this
   proposal avoids). The semantic stretch — a methodology refit recorded as
   `recalibration` — is called out here; the alternative (new reason `refit` +
   migration) is available if the owner prefers stricter provenance.
   **Superseded by the accepted decision (§10.1):** the owner chose the
   stricter provenance — new reason `refit`, `formulaVersion: 'adaptive-2'`,
   an explicit migration (`20261205120000_goal_refit.sql`), and a valid
   established goal as a **lower bound** during refits (a methodology change
   alone never lowers it; only confirmed evidence-quality `recalibration`
   may decrease). Existing
   goals are never silently rewritten; every change is a recorded revision.
3. **Regression cases** for the transition PR:
   - 8i chronological 102 → 107–108 (`recalibration`, `formulaVersion`
     `adaptive-2`, raw preserved in `unconstrainedValueM`); re-run proposes
     nothing.
   - 4i 152 → 148 on unchanged evidence (the establishment-reassessment value
     already converges to the full-data P90); excluding the confirmed 182 m
     row still proposes 148 via the evidence-quality path.
   - 5i/6i keep their small evidence-supported gap (129/130); chain monotone
     PW ≤ 9i ≤ … ≤ 4i after transition.
   - Missing middle club (no 7i): 8i interpolates across the wider span; no
     fabrication, monotone.
   - Sparse club (single visit, n = 10–19): provisional initial blends toward
     neighbour anchors; still labelled early/provisional.
   - Equipment replacement: retired equipment isolated; no cross-context
     chaining; returning to original equipment resumes its series.
   - Manual override present: takes precedence, is never rewritten, and does
     not propagate to other clubs.
   - Historical per-visit attainment resolves against the goal in force at the
     time, including transition revisions recorded after the visit only when
     timing rules allow (non-retroactive, unchanged).
   - Three successive refreshes after transition: zero new proposals (no
     oscillation).
   - New user: first provisional goal still appears at 10 carries; dashboard
     is never empty.

## 5. Independent attainment evaluation (recommendation)

Variants compared per club (goal = current automatic goal):

| club | goal | (a) all-window | (b) recent window | (c) post-calibration pooled P80 | (d) median post-cal visit P80 | overlap (recent) |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| D | 196 | 93.9 | 91.3 | 90.3 (n=31) | 90.2 | partial |
| 4H | 165 | 94.1 | 93.9 | 93.9 (n=31) | 86.5 | independent |
| 4i | 152 | 91.2 | 80.3 | — (n=8) | — (no visit n≥10) | partial |
| 5i | 130 | 96.3 | 99.1 | 96.6 (n=12) | 96.6 | partial |
| 6i | 128 | 96.9 | 96.9 | 99.5 (n=10) | 99.5 | partial |
| 7i | 113 | 99.1 | 100.0 | 100.0 (n=65) | 98.9 | independent |
| 8i | 102 | 100.0 | 100.0 | 100.0 (n=20) | 100.0 | independent |
| 9i | 101 | 96.0 | 95.0 | 98.0 (n=74) | 96.0 | independent |
| PW | 95 | 92.2 | 90.1 | 90.1 (n=53) | 90.6 | independent |

Recommendation:

- Keep the rating itself as **window P80 vs the active goal** (Recent primary,
  All-time secondary), with the existing overlap labels. Do not replace it
  with a post-calibration-only metric — (c)/(d) largely duplicate the recent
  window and would turn distance into a repeatability score.
- Add a **labelled secondary line** "post-calibration attainment" (variant c)
  when ≥ 10 post-calibration carries exist; when they don't (the 4i case,
  n = 8), fall back to the window evaluation labelled `partial` instead of
  withholding — sparse data must not produce an empty dashboard. New users
  keep immediate provisional feedback from the first 10 carries.
- Keep the per-visit historical attainment column (already resolves against
  the goal in force at the time).
- Demonstrated potential (P80) stays displayed next to every score; the score
  remains goal attainment, not absolute ability.

## 6. Distance-scoring curve (evaluated, not changed)

Real attainments (all-mode) under the proposed B2 goals, with the unchanged
linear formula vs alternatives `100·min(1,a)^p`:

| club | attainment | linear | quadratic | cubic | fourth |
| --- | ---: | ---: | ---: | ---: | ---: |
| D | 0.939 | 93.9 | 88.1 | 82.7 | 77.7 |
| 4H | 0.941 | 94.1 | 88.5 | 83.2 | 78.3 |
| 4i | 0.936 | 93.6 | 87.7 | 82.1 | 76.9 |
| 5i | 0.963 | 96.3 | 92.8 | 89.3 | 86.0 |
| 6i | 0.961 | 96.1 | 92.4 | 88.8 | 85.4 |
| 7i | 0.957 | 95.7 | 91.6 | 87.7 | 84.0 |
| 8i | 0.944 | 94.4 | 89.2 | 84.2 | 79.6 |
| 9i | 0.970 | 97.0 | 94.1 | 91.3 | 88.5 |
| PW | 0.952 | 95.2 | 90.7 | 86.3 | 82.2 |

Anchor mapping (owner-requested): attainment 1.00/0.95/0.90/0.85/0.80/0.70 →
linear 100/95/90/85/80/70, cubic 100/86/73/61/51/34, fourth 100/81/66/52/41/24.
Synthetic 8i scenarios at goal 108: improvement P80 102→106→108 gives
linear 94.4→98.1→100 vs cubic 84.2→94.5→100; regression 102→96→92 gives
linear 94.4→88.9→85.2 vs cubic 84.2→70.2→61.8. Composite impact (all-mode,
other categories unchanged): linear → cubic moves composites ~1–3 points and
preserves ranking.

**Verdict: keep the linear formula.** The compression diagnosed in §1 is
structural (P80/P90 ≈ 0.95 against a self-derived P90 goal), not a property of
the curve; better reference estimation (§3) and independent evaluation (§5)
address differentiation first — e.g. the 8i moves off the ceiling (100 → 94.4)
and the recent window already spans 80–100, all without any curve change. A
nonlinear curve would lower every score roughly proportionally (a beginner's
95 becomes 86 under cubic) without changing what the score means — exactly the
"more colourful dashboard" the owner warned against. Any future curve change
remains a provisional product choice requiring owner approval.

## 7. External distance benchmarks (future, not implemented)

Personal goal attainment and absolute distance performance remain distinct.
Today all researched external sources are link-only
(`docs/external-benchmark-sources.md`), so no numerical external reference
exists; none is ingested here, and no handicap, skill percentile or expected
distance is inferred from the owner's data. When numerical references arrive,
the existing compatibility rules apply unchanged: exact `premium-flat` basis
match preferred (family-level labelled), carry vs total never mixed,
measurement basis and source methodology declared. External benchmarks would
complement — never replace — the personal attainment rating.

## 8. Required per-club real-world comparison

Chronological arrival (persisted-ledger simulation) and complete-dataset
initialization were both evaluated; the table shows both goal columns plus the
proposed bag-aware (B2) goal and a simulated transition from the chronological
ledger. Scores use the **unchanged linear formula**. "Indep." = post-calibration
pooled P80 attainment (variant c, §5). Nonlinear columns are on the proposed
attainment. Composite uses production `ratings-4` categories and 20/25/30/25
weights.

| club | n (visits) | median | P80 | P90 | goal chrono | goal full-init | goal B2 (transition) | λ / interp | w (anchor) | rating now (all / recent) | rating B2 (all / recent) | indep. | B2: quad / cubic | composite now → B2 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| D | 66 (5) | 161.0 | 184.0 | 193.5 | 196 | 194 | 196 (not chained) | — | 1.00 (Y) | 93.9 / 91.3 | 93.9 / 91.3 | 90.3 | 88.1 / 82.7 | 58.2 → 58.2 |
| 4H | 65 (6) | 137.0 | 155.2 | 159.6 | 165 | 160 | 165 (not chained) | — | 1.00 (Y) | 94.1 / 93.9 | 94.1 / 93.9 | 93.9 | 88.5 / 83.2 | 47.2 → 47.2 |
| 4i | 32 (4) | 119.0 | 138.6 | 147.9 | 152 | 148 | **148** (152→148) | 1.00 / one-sided | 0.25 (n) | 91.2 / 80.3 | 93.6 / 82.4 | — (n=8) | 87.7 / 82.1 | 46.0 → 46.5 |
| 5i | 33 (4) | 108.0 | 125.2 | 129.8 | 130 | 130 | **130** | 1.00 / one-sided | 0.25 (n) | 96.3 / 99.1 | 96.3 / 99.1 | 96.6 | 92.8 / 89.3 | 67.7 → 67.8 |
| 6i | 31 (3) | 115.0 | 124.0 | 129.0 | 128 | 129 | **129** (128→129) | 1.00 / one-sided | 1.00 (Y) | 96.9 / 96.9 | 96.1 / 96.1 | 99.5 | 92.4 / 88.8 | 59.7 → 60.3 |
| 7i | 87 (6) | 103.0 | 112.0 | 116.4 | 113 | 116 | **117** (113→117) | 0.33 / 117.8 | 1.00 (Y) | 99.1 / 100.0 | 95.7 / 97.4 | 100.0 | 91.6 / 87.7 | 54.6 → 53.9 |
| 8i | 38 (4) | 95.5 | 102.0 | 106.6 | 102 | 107 | **108** (102→108) | 0.33 / 108.2 | 1.00 (Y) | 100.0 / 100.0 | 94.4 / 97.4 | 100.0 | 89.2 / 84.2 | 81.2 → 79.9 |
| 9i | 151 (6) | 89.0 | 97.0 | 102.0 | 101 | 102 | **100** (101→100) | 0.33 / 99.2 | 1.00 (n — see review item) | 96.0 / 95.0 | 97.0 / 96.0 | 98.0 | 94.1 / 91.3 | 67.6 → 68.0 |
| PW | 83 (6) | 79.0 | 87.6 | 91.8 | 95 | 92 | **92** (95→92) | 1.00 / one-sided | 1.00 (Y) | 92.2 / 90.1 | 95.2 / 93.0 | 90.1 | 90.7 / 86.3 | 69.4 → 70.0 |

Iron profile, measured vs fitted (metres): PW 87.6/95/92 · 9i 97.0/101/100 ·
8i 102.0/102/108 · 7i 112.0/113/117 · 6i 124.0/128/129 · 5i 125.2/130/130 ·
4i 138.6/152/148 (P80 / current chrono goal / B2 goal). Gaps between measured
P80: 9.4, 5.0, 10.0, 12.0, **1.2 (6i→5i, compressed)**, 13.4. Chart:
session scratchpad `iron-profile.svg` (generated by `final.ts`).

Note (accepted §10): under the approved lower-bound rule the *implemented*
transition holds 9i at 101, PW at 95 and 4i at 152 (a refit never lowers a
valid established goal); only 8i 102→108, 7i 113→116 and 6i 128→129 move, and
the 4i moves to 148 only through an evidence-quality `recalibration` when the
confirmed 182 m row is excluded. See §10.3 for the implemented numbers.

## 9. Scope

Unchanged: logarithmic consistency scoring, logarithmic directional scoring
(`ratings-4`), reliability methodology, composite weights 20/25/30/25,
conventional wedge exclusion, `premium-flat` measurement-basis policy,
classifier rules, security and backup safeguards, and the P90 initial
estimator. No production code, ledger semantics or schema changes are made by
this document; implementation requires owner approval per ADR-0007 §5 gates.

## 10. Accepted decisions, implementation and verification (2026-12-05)

### 10.1 Approved corrections to the proposal

1. **Estimator R is implemented as specified in §3**, with the anchor gate
   revised: an advisory high-side flag no longer disqualifies a calibration
   from anchoring. A club remains an anchor when its estimate is stable with
   vs without the advisory-flagged shots; it is withheld only when materially
   sensitive (`advisorySensitivity`: sensitive iff
   |P90 − P90-without-suspect| > max(2 m, 2 % of P90) — the documented,
   tested threshold). Advisory-flagged measurements are never excluded,
   reassigned or modified; confirmed invalid evidence still disqualifies via
   the ordinary correction path.
2. **Established-goal preservation.** During a methodology refit a valid
   established goal is a **lower bound**: the refit value is
   `max(round(fitted), current.valueM)` — a methodology change alone never
   lowers a valid established target (the 9i example: 107 stays 107). Only an
   evidence-quality `recalibration` (confirmed correction) may decrease.
   The independent raw P90 estimate is preserved in `unconstrainedValueM`
   whenever the recorded value differs from it.
3. **Ledger versioning.** New reason `refit` (not `recalibration`) and
   `formulaVersion: 'adaptive-2'` for all new events, with an explicit
   migration (`supabase/migrations/20261205120000_goal_refit.sql`) that
   widens the deployed validator and transition rules. Legacy `adaptive-1`
   events and backups remain valid; historical ledger rows are never
   rewritten; the transition is idempotent (one `refit` per legacy
   established series, then re-runs propose nothing).
4. **Independent attainment.** The window P80 vs the active goal remains the
   primary distance rating. A compact, labelled **post-calibration P80
   attainment** is added: pooled P80 of eligible carries from visits strictly
   after the active goal's last value-changing decision boundary, present
   only with ≥ 10 subsequent carries, scored against that goal, withheld
   when evidence is insufficient (the primary rating is retained either way).
   Provenance is labelled `independent` or `partial-neighbours`; the latter
   is derived from the anchors that **actually** fed that fitted target at its
   decision boundary — iron-chain targets only, fit-driven reasons
   (`initial`/`refit`) only, two-sided anchors only (a one-sided or chain-end
   target keeps its own raw estimate and is always `independent`), and
   neighbour events recorded no later than the target itself. Woods and
   hybrids never participate in the iron-chain fit and are never labelled
   `partial-neighbours`. Historical evaluation never uses goals or
   neighbouring evidence unavailable at the time. It is display-only — never
   a fifth composite category.
5. **Scoring unchanged.** Linear `100 × min(1, P80 / goal)` is kept; no
   quadratic/cubic/other curve is adopted (§6 evaluated them and found the
   reference-estimation and independent-evaluation fixes sufficient).
   External population benchmarks remain deferred (§7).

### 10.2 Implemented rules (exact, deterministic, versioned)

- `app/src/domain/adaptiveGoals.ts`: `fitBagAwareChain` (two-sided
  interpolation in chain index between the nearest anchor-eligible
  neighbours; one-sided ⇒ own raw stands, λ = 1 — no extrapolation at chain
  ends), `pavaWeighted`, `evidenceStrength`
  (`w = min(1, n/30) × visitFactor(1/0.5/0.25) × tailFactor(0.25 if
  upper-tail-sensitive)`, constants `REF_SAMPLE_N = 30`,
  `SUBSTANTIVE_VISIT_MIN_SHOTS = 3`, `TAIL_SENSITIVE_WEIGHT = 0.25`), and
  `advisorySensitivity` (`ADVISORY_SENSITIVITY_M = 2`,
  `ADVISORY_SENSITIVITY_RATIO = 0.02`). Anchor gate = established + n ≥ 10 +
  ≥ 2 substantive visits + not upper-tail-sensitive + not advisory-sensitive.
  Blend `λ_i = w_i / (w_i + w_lo + w_hi)`; weighted PAVA over the chain walk
  shortest→longest; whole-metre rounding, minimum 1 m. No fixed gaps, no
  hard-coded distances, no cross-category ordering (irons only, per
  `chainContext`: in-bag = one `bag` context, retired equipment isolated,
  unassigned separate). Measured carries, P80 and gapping are never
  modified; manual overrides keep precedence and never propagate.
- New `initial` proposals use the fitted value only when neighbour anchors
  actually informed it (two-sided interpolation, λ < 1); otherwise the raw
  P90 stands with the existing band clamp. The `refit` path fires once per
  legacy `adaptive-1` established series (value = `max(round(fitted),
  current)` with the band-lower clamp; lower bound wins over an upper band
  bound), records `reason: 'refit'`, `formulaVersion: 'adaptive-2'` and
  `unconstrainedValueM = raw` when they differ; corrected-evidence
  `recalibration` takes precedence over `refit` in the same run.
  Per owner review, the refit of an established series estimates from the
  series' **own recorded calibration evidence** — the active event's
  still-valid evidence entries (corrections respected, never subsequent
  performance visits) — using the recorded estimator (median visit P80 for
  increase-calibrated series, P90 otherwise), and records that evidence and
  its boundary, not all current visits. `historicalAutomaticGoal` treats
  `refit` as value-changing.
- `app/src/domain/ratings.ts`: `distancePotential.independent`
  (`{n, visits, p80, goalM, score, overlap}` | null) as specified in §10.1.4.
- `app/src/domain/model.ts`: `reason` enum + `'refit'`; `formulaVersion`
  enum `['adaptive-1', 'adaptive-2']`; schema exempts `refit` from the
  established-minimum like the other established-status reasons.
- `app/src/domain/backup.ts`: backup/restore validation accepts `refit`
  transitions (established → established, `valueM ≥ previous`,
  `formulaVersion 'adaptive-2'`); legacy backups round-trip unchanged.
- `supabase/migrations/20261205120000_goal_refit.sql`: copies the
  `20261204130000_goal_constraints.sql` validator/transition function with
  the reason list + `'refit'`, `formulaVersion in ('adaptive-1',
  'adaptive-2')`, `'refit'` added to the established-minimum exemptions, and
  the transition rule `refit: old established → established, valueM ≥
  old.valueM`. Validation-only widening; no recorded rows touched.
- UI (compact, design-system consistent): `RatingBreakdown.tsx` shows the
  labelled post-calibration line in the distance category and its
  methodology help; `ClubProfiles.tsx` maps the `refit` reason
  ("Bag-aware refit (adaptive-2)") and displays each event's
  `formulaVersion`.

### 10.3 Real-data verification (757 shots, 7 sessions, read-only)

Reproduced by the session-scratchpad script `eval-adr0008.ts` (runs from
`app/` via `npx tsx`, deterministic; chart `iron-profile-adr0008.svg`). Four
modes:

- **A — chronological arrival with the new estimator:** 19 ledger events
  over the 7 sessions; zero lower-bound violations; independent attainment
  appears for every club with ≥ 10 post-boundary carries (8/9 clubs;
  `partial-neighbours` where the fitted target drew on neighbour sessions,
  `independent` for PW), withheld for 4i (n = 8).
- **B — complete-dataset initialization:** 9 fresh `initial`/`established`
  proposals, all `adaptive-2`, chain monotone PW 92 ≤ 9i 102 ≤ 8i 107 ≤ 7i 116
  ≤ 6i 129 ≤ 5i 130 ≤ 4i 148.
- **C — transition from the representative persisted `adaptive-1` ledger**
  (25 events): one `refit` per established series, all `adaptive-2`;
  **zero lower-bound violations**; re-running on the post-transition state
  proposes **0** events (idempotent). Per the owner-review correction, each
  refit estimates from the series' recorded calibration evidence (active
  event's still-valid entries), so later performance never inflates a refit:

  | club | before (adaptive-1) | after (refit, adaptive-2) | raw (unconstrainedValueM) |
  | --- | ---: | ---: | ---: |
  | PW | 95 | **95** (held) | 95 |
  | 9i | 101 | **101** (held) | 101 |
  | 8i | 102 | **106** (raised; blended toward the 9i/7i anchors) | 102 |
  | 7i | 113 | **113** (held) | 113 |
  | 6i | 128 | **128** (held) | 128 |
  | 5i | 130 | **130** (held) | 130 |
  | 4i | 152 | **152** (held; the corrected 182 m row stays corrected) | 152 |

  Ratings (all-mode, linear formula unchanged): 8i 100.0 → 96.2 (goal 102 →
  106), 9i 96.0, 4i 91.2 (held at 152); composites move ≤ 1.6 points. The
  overlap label is now precise: in mode C only 8i and 9i (two-sided fitted
  targets whose anchor sessions fall inside the all-mode window) are
  `partial-neighbours`; every other club — including the chain-end PW and all
  woods/hybrids — is `independent`.
- **D — transition with the confirmed 182 m 4i row excluded:** the 4i moves
  152 → **148** through an evidence-quality `recalibration` (the only
  decrease path), not through `refit`; all other refits are identical to
  mode C; zero lower-bound violations.

  Focus clubs: **8i** recorded-calibration raw P90 102 (its established
  adaptive-1 event's evidence), two-sided interpolation ≈ 109 between the
  9i/7i anchors, λ = 0.33, blended fitted 106 (persisted refit 106; the
  all-visits P90 106.6 is the full-snapshot figure, not the refit input).
  **6i/5i compressed gap:** measured P80s 124.0 / 125.2 (1.2 m), fitted goals
  129 / 130 (0.8 m) — the small gap is evidence-supported, not repaired
  against the evidence and not forced to a universal gap. **4i:**
  upper-tail-sensitive (w = 0.25), never an anchor, own raw stands (no
  extrapolation); its refit holds 152 because the recorded calibration
  evidence is already corrected (182 m row absent).

### 10.4 Test results (this branch)

PR review findings addressed: (P1) a legacy refit now estimates from the
series' recorded calibration evidence (active event's still-valid entries,
recorded estimator for increase-calibrated series) and records that evidence
and boundary — subsequent performance can no longer inflate a refit past the
increase gate (regression test included); (P2) the `partial-neighbours` label
is derived from the anchors that actually fed the target at its decision
boundary (iron-chain, fit-driven reasons, two-sided only, neighbour events
recorded no later than the target; regression tests included).

- `npm run typecheck` (tsc -b): clean. `npm run lint` (oxlint
  --deny-warnings): 0 warnings. `npm test`: **482 passed** (36 files),
  including new unit tests for the estimator primitives, the refit
  transition (lower-bound holds, raw preserved, no extrapolation, missing
  middle club, advisory stable-vs-sensitive, correction→recalibration not
  refit, per-context equipment, historical non-retroactivity, and
  calibration-evidence-only refits that ignore later performance), the
  independent-attainment rules (including two-sided-only, iron-only,
  not-recorded-later neighbour provenance), and the backup round trip
  (refit raise accepted, lowering rejected, legacy adaptive-1 round-trips).
- `npm run build` and `npm run build -- --base=/shotwise/`: pass.
- `npm run test:db` (local Supabase stack): passes, including the new
  authenticated-RPC assertions — `refit` raise (130, adaptive-2) accepted,
  refit lowering (129) rejected, `adaptive-3` rejected, a legacy
  `adaptive-1` constraint after a refit accepted, ledger length 7 — plus the
  pre-existing concurrent-append race assertion. (During development the
  local stack briefly rejected the race test's initial goals; root cause was
  a `->` vs `->>` copy error in the new migration's validator, fixed before
  commit — main's validator was never affected.)
- `npm run test:e2e` (Playwright, local stack): **106 passed**.

### 10.5 Hosted migration instructions (database-first per `docs/database.md`)

Not run in this session — no hosted credentials were available and no hosted
records were mutated; the evaluation was strictly read-only over local
exports. When deploying:

1. `npx --prefix app supabase migration list --remote="$SHOTWISE_PROJECT_REF"`
   — confirm `20261205120000_goal_refit.sql` is pending.
2. `npx --prefix app supabase db push --remote="$SHOTWISE_PROJECT_REF"
   --dry-run` (skip vault) — review the plan: validation-only widening, no
   row rewrites.
3. Push for real, then verify the deployed validator accepts
   `refit`/`adaptive-2` (inspect `private.valid_automatic_goal`), smoke-test
   `select public.dataset_page('automaticGoalHistory',0,1);` and one
   `public.append_automatic_goals(...)` round trip through the authenticated
   RPC, and confirm existing `adaptive-1` ledgers and backups still restore.

