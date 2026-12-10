# Personal landing evidence readiness

The development Lab reads dated Inrange CSV files or an existing Shotwise backup in memory. Backups preserve individual reviews and physical equipment assignments. CSVs expose the recorded club and the existing automatic assessment without equipment registration. A local confirmation can cover a whole session or one club in that session and can be removed immediately. Saved individual full and partial intent take precedence. Review history can distinguish an explicit return to unknown from the default, which allows unknown to abstain. A full-intent confirmation preserves genuine mishits and uncertain contact.

## Admission policies

| Policy | Intent | Equipment | Endpoint scope |
| --- | --- | --- | --- |
| Confirmed full + physical club | Individual full review | Current assignment to the selected in-bag physical series | Explicitly verified endpoint, same basis and protocol |
| Confirmed intent + blocks | Individual full or local block confirmation | Assigned and unassigned series shown separately | Tentative range-ball reconstruction or a compatible verified source, identified separately |
| Include assessed intent | Confirmed and separately counted automatic full intent | Same separate series | Same as above |

Recorded club labels with compatible reviews can be inspected without equipment registration. A retired physical series stays visible as historical coverage. Conflicting assignments and possible replacements withhold unassigned readiness where continuity remains unclear. Conventional wedges need a target-specific policy. Each exploratory candidate must still meet the 30-pair, three-date and five-pairs-per-date gates. A qualifying date count under these assumptions describes sample coverage. Venue, aim and range mode comparability can still be unresolved.

## Read-only export results

Seven unique dated exports supplied **757 shots on seven dates**. The radial function returned **164 tentative range-ball pairs on two dates**. All 593 remaining rows lacked the lateral reading. The converter reads range carry and From Centre. It yields no premium or flat carry pair. The source compatibility gate remains in force. [Measurement audit](caddie-measurements.md) · [Inrange validation protocol](caddie-inrange-validation.md).

| Admission policy | Clubs with admitted pairs | Admitted pairs | Most qualifying dates for a club | Clubs meeting sample gate |
| --- | ---: | ---: | ---: | ---: |
| Individual full + physical club | 0 | 0 | 0 | 0 |
| Confirmed full, including blocks | 0 | 0 | 0 | 0 |
| Include automatically assessed full | 8 | 132 | 2 | 0 |
| Confirmed blocks across all dates, hypothetical coverage ceiling | 8 | 147 | 2 | 0 |

CSV files have no saved intent confirmations or physical assignments. The hypothetical ceiling asks what the existing exports could supply if the relevant blocks had been confirmed full. It is not a reconstruction of actual intent. Unresolved club and conventional wedge rows sit outside the current full-swing policy. The 135 positive-target rows agree within 2 m under the radial range interpretation and proximity assumptions. The other convertible rows describe algebraic coverage without that check. Shared vendor fields do not independently establish landing coordinates. **Zero clubs qualify for verified range or on-course prediction** on these exports.

Reproduce the aggregate comparison from `app/`. The script deduplicates content and emits counts only.

```sh
npx tsx scripts/audit-caddie-readiness.ts /path/to/dated-exports/*.csv
```

## Optional persistence after owner approval

For durable block declarations, start with a single owner-scoped practice-intent record per explicit block. Store its session ID, inclusive first and last immutable row indices, optional recorded club label, declared intent, revision and update time. Resolve ownership through the session and reject cross-owner or out-of-range references. Validate overlaps for the same rows and keep individual decisions authoritative. Reversible removal should restore the prior derived counts. Add backup and conflict tests if this work is approved. The current Lab requires no migration, backup change or hosted write.
