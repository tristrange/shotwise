# Practice Intelligence

Home implements [ADR 0011](adr/0011-practice-carry-objectives.md). The ADR supersedes earlier ranking, checkpoint and demotion proposals. Weather is context only. No strategic weighting, external spread benchmark or finish recommendation is active.

## Current scope

| Candidate | Eligibility | Objective and follow-up |
| --- | --- | --- |
| Carry spread | IQR exceeds 25% of median carry on at least two comparable dates in the last 60 days. Each qualifying visit has at least 10 positive carries. | Hit a comparable full-swing set with the same club and aim. Aim for IQR at or below 25% of that visit's median. To call the spread narrower without reaching that level, reuse the recap gate of at least 3 m and 20% lower IQR than the median baseline IQR, below every supporting visit, with at least 12 current and 24 baseline carries. Each qualifying set on the follow-up date must pass. |
| Finishing position (deferred) | Recurring signed finish bias or material lateral spread relative to a stable intended aim on at least two comparable dates. Require compatible landing coordinates, report captured and missing readings, and set actionable thresholds only after reviewing fresh evidence. | Repeat a comparable full-swing set with the same club, aim and measurement basis. Compare signed median finishing position and a robust lateral spread measure with the baseline. Display curvature as flight-shape context. A consistent draw or fade can meet the target. |

Use whole qualifying visits, an explicit measurement basis, and the same intent and contact cohort before and after the recommendation. Group by effective club, known physical equipment when available, and comparable venue or protocol. Withhold where equipment changes, chronology or aim context prevent a useful comparison. Display the measurement, contributing dates, sample count and missingness. A session with sparse evidence remains unassessed.

Agreeing sessions count once per date. Conflicts and sparse dates cannot establish or clear recurrence. Home ranks active before completed, then most recent wide date, supporting dates, measured baseline count, club order and series key. Show two distinct clubs at most. See the ADR for checkpoint rollover and completion expiry.

### During normal practice

After importing, use the recap to see whether this visit counted. Open the measured shots if the count looks wrong. If a date was sparse, repeat the same set on another date. If the equipment or target changed intentionally, let the new series build its own evidence. Missing target, recorded zero and positive distances stay distinct. Keep physical aim consistent even if no target was selected.

Gapping’s prompts suggest checks, without creating Home objectives. Their carry evidence uses positive measurements only. Curve keeps its own denominator. A repeated bend alone gives no finish diagnosis. A wedge group can mix efforts, so check the intent breakdown before comparing visits.

## Automatic follow-up

Derive the checkpoint from the second qualifying wide date and roll it according to ADR 0011. Compare the next two eligible, strictly later dates with that baseline and objective. Use recorded dates and distinct session times conservatively. Show **Awaiting a comparable visit**, **One visit met the objective**, **Met on two visits**, **Pattern still present**, or **Insufficient evidence**. A failed gate can also yield a measured change with uncertain direction. Show both sample sizes and let the golfer open the underlying visits.

Derive the checkpoint and follow-up from the currently saved evidence. Revisions and archives can change the result. A dated objective derived this way is a comparison with an earlier practice pattern. A true history of recommendations the golfer actually saw would require a saved decision. Assessments should describe measured changes observed after the checkpoint, with no causal claim about the exercise.

## Reuse and follow-on work

- **Ratings** supply category coverage and recent/all-time context. Use the club rating functions for established measurement definitions and sample counts. An incomplete composite supplies no ranking evidence against a complete one. Missing lateral data, too few carries and unassessed contact each need their own state.
- **Visit comparisons** supply like-for-like cohorts and neutral change measurements. Use the session recap and comparisons for dated baselines, evidence links and meaningful changes. Use raw relative IQR and per-visit IQR for carry consistency. Use measured curve, launch direction or lateral spread with the relevant basis and denominator.
- **Contact reliability** can become a candidate once repeatable typical/mishit counts and assessment coverage support an objective. Keep provisional classifier observations separate from manually reviewed contact. Uncertain shots do not become failed attempts.
- **Full-swing distance development** can use a compatible personal target, demonstrated P80 and valid later attainment. Pin the goal and equipment at the checkpoint. Prefer a repeated deficit on eligible visits over a low distance score. Withhold independence claims where the ledger lacks fit provenance.
- **Wedge distance control** can become a separate candidate for an exact recorded target, effective wedge, intent and carry basis. Compare carry spread across the same group. Keep target and measured carry side by side while the export's target reference is unresolved. Full-swing wedge goals and comparison with longer clubs use their existing eligibility rules.
- **Caddie landing evidence** can support later scenario comparisons once paired endpoints, equipment and aim protocol are verified. Share visit-balanced populations, counts and chronological evaluation. Use the same candidate evaluator to compare whether a longer club offsets increased dispersion and whether reducing carry or lateral spread would change landing outcomes. Run those comparisons across representative approach scenarios, including leave-one-visit-out and tail sensitivity. Preserve the observed pairs and describe any adjusted pairs as counterfactuals. Comparable future visits can measure actual change. [Caddie roadmap](ROADMAP.md#intelligent-caddie).
- Later releases can record objectives the golfer saw, support explicit requests and improve prioritization with fresh usage. Ball-flight measurements support descriptions of outcomes. Swing-mechanical diagnoses require separate evidence.

## Acceptance criteria

- The same dataset, date and settings produce the same compact recommendations, regardless of record ordering. No external API or paid inference service is required.
- One noisy session, sparse measurements, ambiguous same-day evidence, excluded rows and equipment changes cannot create or clear a recurring objective.
- A recommendation identifies the club, action, measurable objective, evidence dates, sample counts and applicable basis. Evidence links open the contributing shots.
- An unrelated import keeps an objective awaiting comparable evidence. A qualifying follow-up updates the observed result automatically. Two qualifying dates meeting the objective lower its priority. Recurrent regression can surface it again.
- Synthetic tests cover thresholds, ties, improvement, regression and abstention. Fresh private sessions can check usefulness without claiming a measured accuracy rate. Verify the Home card and linked visit details in desktop Chromium and phone-sized WebKit.

[Superseded weather and benchmark proposals](https://github.com/tristrange/shotwise/blob/4b2309adf6c2e09fe71226ffad601da386e53ea7/docs/practice-intelligence.md#historical-proposals-for-weather-and-benchmarking-superseded-by-adr-0011) remain available for rationale.

## Second objective readiness · December review

1. Recheck adjacent-club gaps first. Require repeated paired full-swing sets on compatible equipment and protocols with enough measured carries to distinguish a gap from ordinary spread. Confirm that alternating sets reproduce the pattern. Until then keep existing Gapping signals separate.
2. Wedge distance control needs repeated target and intended effort, with carry and target on compatible bases. Contact reliability needs recurring assessed full-swing contact with disclosed unassessed coverage and a reviewed error rate.
3. Lateral dispersion and signed finish bias need a verified finishing endpoint, handed sign convention and repeatable aim line. Neither launch direction, a curved flight nor a recorded distance supplies this evidence.

No second category meets those gates. Keep weather contextual. Reopen normalization only with verified export conversion, measured exposure and independent held-out visits showing improvement over unchanged carries across plausible conditions. Imported strokes gained stays offline until the scoring context is identified.

## Winter validation plan

Keep [private replay](private-audit.md#replay-home-objectives) separate from release fixtures. Use chronological prefixes and repeat after dropping each visit and each extreme individually. Count distinct dates, preserve full-swing mishits and require the same equipment, venue, basis and recorded protocol. Document aim and alternation separately. Matching blanks cannot verify either.

- **Paired clubs first.** Alternate short blocks of 12 or more full swings per club in total. Repeat on at least two dates, then collect two later dates without changing the protocol. Screen using Gapping's existing minimum and small-gap boundary. Check signed median and P80 differences, middle-half overlap in metres and contact coverage. A reversed gap needs separate inspection. An isolated result, changing pair, unstable sign or conflicting same-day sets cannot establish a recurring limitation. Overlap describes observed carries only.
- **Contact.** Review typical, flagged and uncertain examples independently across dates. Report coverage and sensitivity to unassessed shots. Withhold an automatic objective pending reviewed errors and a separately agreed actionable boundary.
- **Distance.** Pin the prior compatible goal and equipment. Repeated P80 shortfalls need later comparable sets against that same goal. Do not fit on the evaluated visit or claim independence without complete fit provenance.
- **Wedges.** Repeat a single positive target and declared effort on separate visits. Keep partial and full efforts separate, including PW. Record carry beside target until target semantics are verified. No finish objective without endpoint, sign and repeatable aim evidence.

### Potential and execution

See [distance and dispersion](ANALYTICS.md#distance-and-dispersion) for the different samples. Do not subtract the two profile headlines as an execution deficit. Compare matched populations before interpreting any difference.

| Repeated observations | Interpretation to test |
| --- | --- |
| Similar medians, longer club has higher P80 and wider spread | More distance demonstrated on stronger shots, inconsistent separation |
| P80 below a compatible prior goal with narrow spread | Consistent carries with limited demonstrated distance relative to that goal |
| Both typical and upper carries close across a pair | Little demonstrated separation on this protocol |
| Missing reference, sparse sets or sensitivity to one date or extreme | Withhold interpretation |

These are hypotheses. Before shipping labels, predefine meaningful differences for owner review, lock the rules on earlier visits, and check stability on untouched later dates. Report reversals, abstentions, measurement loss and how conclusions change when automatic assessments are unavailable. Review flagged contact separately without deleting genuine misses. No mechanical diagnosis, capability ceiling, new score or Home action follows from a single contrast.

## Session recap

Replay Home on the selected date and basis, with the same 60-day window but all sets from that date withheld from selection. Keep the active selections fixed, then assess their exact series through that date. A qualifying visit must itself be in the follow-up, even if another session on its date qualifies. Agreeing sets count as one date. Disagreement, changed protocol, unrelated imports and sparse samples supply no result for that visit. The meter and shot link describe only the selected session. The status includes prior qualifying dates.

This is a retrospective comparison using current corrections, assignments and archive state. It cannot establish that the player saw a recommendation or that an exercise caused a change. Home opens the current recommendations, which can differ from historical results.

When a visit does not count, the recap shows one reason and the earlier protocol. A missing target record cannot establish the player changed a setting. Sparse counts use positive carries on the selected basis, including sets too small for an IQR. These explanations do not change eligibility or the Home ranking.
