# Practice Intelligence milestone proposal

Start after the stabilization release and a period of regular practice with fresh sessions. The first release should answer what to practice next with one measurable objective on Home. Expand the existing **Next practice** card and link to the supporting visits. A golfer should be able to follow the suggestion with a normal session import.

## First slice

Select up to two active recommendations. Start with full-swing carry spread. Add recurring finishing-position errors when compatible lateral evidence is available. Use the existing Gapping insights for club-pair comparisons. Keep targeted wedge work in **Wedge practice**, with a link when the player's recent history has measured target groups. Use domain rules and existing components. The score weights, rating formulas and navigation stay as they are.

| Candidate | Eligibility | Objective and follow-up |
| --- | --- | --- |
| Carry spread | IQR exceeds 25% of median carry on at least two comparable dates in the last 60 days. Each qualifying visit has at least 10 positive carries. | Hit a comparable full-swing set with the same club and aim. Aim for IQR at or below 25% of that visit's median. To call the spread narrower without reaching that level, reuse the recap gate of at least 3 m and 20% lower IQR, with 12 current and 24 baseline carries. |
| Finishing position | Recurring signed finish bias or material lateral spread relative to a stable intended aim on at least two comparable dates. Require compatible landing coordinates, report captured and missing readings, and set actionable thresholds only after reviewing fresh evidence. | Repeat a comparable full-swing set with the same club, aim and measurement basis. Compare signed median finishing position and a robust lateral spread measure with the baseline. Display curvature as flight-shape context. A consistent draw or fade can meet the target. |

Use whole qualifying visits, an explicit measurement basis, and the same intent and contact cohort before and after the recommendation. Group by effective club, known physical equipment when available, and comparable venue or protocol. Withhold where equipment changes, chronology or aim context prevent a useful comparison. Display the measurement, contributing dates, sample count and missingness. A session with sparse evidence remains unassessed.

If qualifying visits disagree on a date, that date supplies neither recurrence nor improvement. Demote a pattern after two newer qualifying dates clear it. Rank active patterns by most recent supporting date, then count of supporting dates, then the existing club order and a stable category order. Select the first two distinct clubs and show one action each. A repeated priority requires recurring new evidence or a comparable follow-up that still shows the pattern. An objective awaiting a follow-up can stay visible in its existing state. Use raw category measurements to explain the priorities.

## Automatic follow-up

For the first slice, derive the most recent eligible objective from the dataset as of the last supporting visit. Compare the next two eligible, strictly later dates with that baseline and objective. Use recorded dates and distinct session times conservatively. Show **Awaiting a comparable visit**, **One visit met the objective**, **Met on two visits**, or **Pattern still present**. A failed gate can also yield a measured change with uncertain direction. Show both sample sizes and let the golfer open the underlying visits.

Derive the checkpoint and follow-up from the currently saved evidence. Revisions and archives can change the result. A dated objective derived this way is a comparison with an earlier practice pattern. A true history of recommendations the golfer actually saw would require a saved decision. Assessments should describe measured changes observed after the checkpoint, with no causal claim about the exercise.

## Reuse and follow-on work

- **Ratings** supply category coverage and recent/all-time context. Use the club rating functions for established measurement definitions and sample counts. An incomplete composite supplies no ranking evidence against a complete one. Missing lateral data, too few carries and unassessed contact each need their own state.
- **Visit comparisons** supply like-for-like cohorts and neutral change measurements. Use the session recap and comparisons for dated baselines, evidence links and meaningful changes. Use raw relative IQR and per-visit IQR for carry consistency. Use measured curve, launch direction or lateral spread with the relevant basis and denominator.
- **Contact reliability** can become a candidate once repeatable typical/mishit counts and assessment coverage support an objective. Keep provisional classifier observations separate from manually reviewed contact. Uncertain shots do not become failed attempts.
- **Full-swing distance development** can use a compatible personal target, demonstrated P80 and valid later attainment. Pin the goal and equipment at the checkpoint. Prefer a repeated deficit on eligible visits over a low distance score. Withhold independence claims where the ledger lacks fit provenance.
- **Wedge distance control** can become a separate candidate for an exact recorded target, effective wedge, intent and carry basis. Compare carry spread across the same group. Keep target and measured carry side by side while the export's target reference is unresolved. Full-swing wedge goals and comparison with longer clubs use their existing eligibility rules.
- **Caddie landing evidence** can support later scenario comparisons once paired endpoints, equipment and aim protocol are verified. Share visit-balanced populations, counts and chronological evaluation. Use the same candidate evaluator to compare whether a longer club offsets increased dispersion and whether reducing carry or lateral spread would change landing outcomes. Run those comparisons across representative approach scenarios, including leave-one-visit-out and tail sensitivity. Preserve the observed pairs and describe any adjusted pairs as counterfactuals. Comparable future visits can measure actual change. [Caddie roadmap](ROADMAP.md#14-caddie-lab-and-pre-round-strategy).
- Later releases can record objectives the golfer saw, support explicit requests and improve prioritization with fresh usage. Ball-flight measurements support descriptions of outcomes. Swing-mechanical diagnoses require separate evidence.

## Acceptance criteria

- The same dataset, date and settings produce the same compact recommendations, regardless of record ordering. No external API or paid inference service is required.
- One noisy session, sparse measurements, ambiguous same-day evidence, excluded rows and equipment changes cannot create or clear a recurring objective.
- A recommendation identifies the club, action, measurable objective, evidence dates, sample counts and applicable basis. Evidence links open the contributing shots.
- An unrelated import keeps an objective awaiting comparable evidence. A qualifying follow-up updates the observed result automatically. Two qualifying dates meeting the objective lower its priority. Recurrent regression can surface it again.
- Synthetic tests cover thresholds, ties, improvement, regression and abstention. Fresh private sessions can check usefulness without claiming a measured accuracy rate. Verify the Home card and linked visit details in desktop Chromium and phone-sized WebKit.
