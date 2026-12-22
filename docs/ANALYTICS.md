# Range analytics

Use the [glossary](../GLOSSARY.md) for terms. The executable definitions and adjacent Vitest fixtures live in [domain](../app/src/domain/). Compare figures only after matching the window, identity, basis, population and measurement count.

## From shot to sample

1. Start with included shots in active visits. All-time uses all such visits. Recent takes today and the preceding 59 calendar days, then targets the newest 50 rows per resolved club, keeping the whole cutoff date. No older backfill. This cap precedes visit scope, display filters and measurement checks. Suspected wrong labels stay in session evidence without consuming club slots.
2. [Assessment](../app/src/domain/assessment.ts) resolves each dimension independently. Manual full/partial and typical/mishit override inference. Unknown and uncertain allow automatic evidence. Confirming or correcting a club overrides sequence inference. A provisional identity can group an unknown label. Strong suspicion withholds club attribution. Review coverage and raw labels remain separate.
3. Full-swing candidates include resolved full swings and unknown intent for known non-wedges and PW. Partial swings stay out. Conventional wedges need full intent and remain outside default numerical ratings, automatic goals and gapping. Some tasks require **manual** full intent even on wedges that otherwise qualify.
4. Read the selected range or premium, flat or raw columns independently. Premium flat is the default estimate. Never fill gaps from another basis in a displayed distribution. General metric summaries drop nulls per metric and count missing rows. Zero can survive there, while positive-carry populations reject it. Paired plots require both coordinates.

[Quantiles](../app/src/domain/statistics.ts) linearly interpolate sorted values at zero-based index (n−1)p. Median is P50. In `metricStats`, one value supports mean and median, two support sample SD (n−1), four support IQR (P75−P25), ten support P10, P80 and P90. Empty statistics are withheld. These gates describe availability, not precision.

## Classification and review

`intent-contact-3` uses range-preferred measurements independent of display basis. It needs at least ten earlier same-club carry/speed examples in its recent baseline. Nonpositive or missing current carry or speed leaves contact uncertain. Carry below 65% of baseline P75 needs corroboration from speed, flight or carry share for a likely mishit. A wedge within the greater of 5 m or 10% of a positive target and below 70% of median carry supports partial intent. There, slow speed alone cannot establish poor contact. See [classifier](../app/src/domain/classify.ts) and [sequence tests](../app/src/domain/sequence.test.ts).

The separate [unusual-shot rule](assisted-iron-review.md) needs 20 earlier paired observations. Hide likely mishits is off initially and suppresses flags and reviewed mishits in the view. Strong-strike mode uses its own contact gate. Neither action writes a review. Unlabelled coverage and synthetic cases cannot establish accuracy.

## Distance and dispersion

| Question | Population and statistic |
| --- | --- |
| Typical club carry | [Profiles](../app/src/domain/clubProfiles.ts) prefer the selected resolved full + typical median with ≥10 readings. Otherwise use the broader full-swing median excluding resolved mishits. The internal `reviewed` recap predicate can include automatic decisions. |
| Execution | Full-swing reliability population retains mishits and uncertain contact. Profile execution P80 and IQR ignore contact filtering. Its lower-tail P10 needs 20 readings. |
| Potential | [Strong-strike P80](../app/src/domain/potential.ts) needs ≥10 positive full-swing carries excluding resolved mishits. Uncertain contact can contribute. The Strong-strike display filter takes the upper tail at the threshold, so its median can exceed potential. |
| Progress | Calculate per visit, including each visit's own potential denominator. Mark fewer than ten readings sample limited. Withhold endpoint change when date/time ordering is ambiguous. |
| Gapping | Subtract adjacent selected medians in club order. Both clubs need ≥10 positive full-swing non-mishit band readings for flags. Negative is reversed, 0–10 m small, above 30 m large. Matched comparisons use each club's same band sample for median and P80. Dates and equipment may differ. |

Carry spread is longitudinal. Curve describes flight relative to the launch-to-landing line. Launch direction and signed From Centre are distinct exported fields. Neither curve nor an unverified reference line provides a landing map. Wedge practice groups exact positive target distances and keeps intent context for unscored shots. Displaying target beside carry does not validate target semantics.

## Personal ratings and goals

[ratings-4](../app/src/domain/ratings.ts) uses premium flat regardless of display basis. Primary scores retain the chosen window and reset intent/contact filters. Keep filtered variants separate. Each category needs ten contributing observations and counts its own visits.

| Category | Weight | Calculation |
| --- | ---: | --- |
| Distance | 20% | 100 × potential / compatible goal or reference, capped at 100 |
| Consistency | 25% | Positive reliability carries including mishits. IQR / median scores 100 through 5% for driver/wood or 4% otherwise, declining logarithmically to zero at 100%. |
| Direction | 30% | P80 absolute From Centre / positive-carry median. Log decline from 100 at 8% driver/wood, 5% hybrid/iron or 6% wedge to zero at 50%. Lateral rows need no paired carry. Launch fallback is display-only. |
| Reliability | 25% | 100 × (1 − mishit share among assessed full swings). Report unassessed separately. Wilson 95% covers sampling alone. Sensitivity assigns all unknowns to either extreme. |

Two or three categories yield a provisional weighted mean renormalized over available weights. Four give full coverage. With fewer than two withhold the composite. Compare like category sets. Evidence is early at 10–19, provisional at 20–29 and supported at 30+ across ≥3 visits, otherwise high-sample provisional at 30+. Anchors are provisional personal conventions.

Distance prefers a compatible personal carry goal (including applicable equipment), then an automatic goal, then eligible historical potential outside the evaluated window. Mixed or partial equipment can block fallback. Reference bars separately require the declared statistic to match the selected mean, median or strong-strike P80. An unspecified statistic withholds the bar. [Private populations](benchmark-private.md) do not set these scores.

[Adaptive-2](../app/src/domain/adaptiveGoals.ts) starts from P90 of ≥10 eligible positive premium-flat carries per identity. Iron estimates can borrow strength through a weighted ordered bag fit. Preserve raw evidence, constraints, recalibrations and refits in history. An increase considers the latest three unconsumed later qualifying visits (≥10 each), withholding ambiguous cutoffs. Their median visit P80 must clear the goal by at least the greater of 3 m and 3%, subject to bag constraints. See [ADR 0008](adr/0008-bag-aware-distance-goals.md).

Primary attainment can overlap calibration. Separate later attainment needs ten eligible carries after the last value-changing decision, excluding recorded calibration visits. Own-club history cannot certify independence from every iron fit input.

## Practice

[Home](../app/src/domain/practiceObjectives.ts) uses 60 days without the display cap, selected basis, full-swing mishits included, recorded or corrected clubs and manual full intent for conventional wedges. Match venue, equipment and target protocol. Null, zero and each positive distance remain separate. Aim must be repeated by the player.

Two comparable wide dates establish a checkpoint. Each qualifying visit needs ten positive carries and wide means IQR above 25% of median. Sparse or conflicting dates cannot establish or clear recurrence. Two consecutive eligible clear dates complete it. [Practice details](practice-intelligence.md) cover narrower-but-still-wide evidence and [ADR 0011](adr/0011-practice-carry-objectives.md) defines rollover and expiry. Gapping prompts use different filters. Weather provides context only.
