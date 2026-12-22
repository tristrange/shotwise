# Private benchmark profiles (track B2, roadmap §16)

Use only values you have permission to process. No compatible public data is bundled. See [source research](external-benchmark-sources.md).

## What this is

Club profiles opens a temporary preview. Confirm storage permission and save to keep one library per account in this browser. Importing another file or editing a record previews a replacement. Export first to keep an older version. Clear closes a preview, while Manage saved library → Delete removes the saved copy. Use Export references separately from your shot backup for another device. See [ADR 0012](adr/0012-private-library.md).

When a private reference is **strictly compatible** with the current view, the club profile's
"Distance benchmarks" section shows **paired bars** — your measured value vs the selected
reference population — on a shared scale, with the delta, full provenance attribution and a
population selector when the file offers several populations for the club. When nothing is
compatible (or no file is loaded), the section says so with reasons and the existing
**link-only external references** below remain the fallback — no numbers are ever fabricated.

## What this is not

- Not an external benchmark overlay: the public registry (`BENCHMARK_SOURCES`) stays
  link-only; no third-party numbers are embedded.
- Not a goal: a private reference is never the denominator of the adaptive personal distance
  goal and never enters [club ratings](ANALYTICS.md#personal-ratings-and-goals).
- Not a handicap estimate: comparing with a population never implies "you are" that handicap;
  the UI states this next to the provenance.
- The library stays separate from personal data backups and hosted services.
- Strong-strike (P80) stays labelled as **distance potential when struck well**, never as an
  overall shot-quality score, and is only ever compared with a P80 reference (statistic must
  match exactly).

## File format — `shotwise-private-references`, `formatVersion: 2`

Implemented in `app/src/domain/privateReferences.ts`
(`parsePrivateReferenceFile` / `parsePrivateReferenceFileText`, size-capped at 512 KiB,
returns problems instead of throwing). B1's `formatVersion: 1` remains readable through the
legacy `parseLocalReferenceFile` in `app/src/domain/benchmarks.ts`.

Version 1 lacks permission, population and atmospheric metadata, so its values remain ineligible. Version 2 uses the same file kind and adds provenance. For a profile comparison set `normalization` to `inrange-export` only when the reference uses the same Inrange export field, without subsequent atmospheric correction. An estimate of premium carry has unresolved environmental semantics. Actual, normalized and unknown references do not establish this match. The source must state the selection method. Users should inspect whether the populations are relevant before interpreting a gap. Software cannot verify the declarations.

| Field | Requirement |
| --- | --- |
| `formatVersion` / `kind` | literal `2` / `'shotwise-private-references'` |
| `permission` (file level) | **Required.** `{ status: 'owner-personal-use' \| 'written-permission' \| 'own-measurement', evidence: string, url?: https }` — an explicit provenance permission; without it the whole file is rejected |
| `records[]` (1–500) | see below |
| `note` | optional free text |

Per record:

| Field | Requirement |
| --- | --- |
| `club` | recorded club label; normalized (`7I`→`7i`, `D`→`driver`) on parse |
| `loftDeg?`, `equipment?` | club/equipment loft in degrees and equipment label, when known |
| `metric` | one of the B1 metric kinds (`carry`, `total`, `ball-speed`, `launch-angle`, dispersions, …) |
| `statistic` | required, exact: `mean \| median \| p80 \| iqr \| other` — `'other'` is never compared |
| `value` + `unit` | reference value in the **canonical** unit of the metric (m / ms / deg / ratio), enforced |
| `original?` | `{ value, unit }` exactly as published (e.g. yd, mph); the conversion to `value` is **computed** (1 yd = 0.9144 m, 1 mph = 0.44704 m/s) and must agree within 0.5 % — a disagreeing or non-convertible original is rejected, never guessed |
| `uncertainty?` | `{ kind: 'sd' \| 'sem' \| 'iqr' \| 'ci95' \| 'range' \| 'unknown', value?, note? }` — a width kind requires `value`; absent means "not stated" and is shown as such |
| `basis` | exact measurement basis: `range \| range-flat \| premium \| premium-flat \| unknown` (range/premium **and** flat/unadjusted preserved; `unknown` never compared) |
| `venue` | required: `range \| course \| mixed` (no more v1 default) |
| `normalization` | required: `inrange-export \| actual \| unknown \| 'normalized:<convention>'` — anything but `actual` is never compared with actual-condition measurements |
| `population` | `{ label, skill?, note? }` — population and skill; `skill` omitted renders as "not stated" in labels |
| `methodology` | required: how the reference was produced |
| `sampleSize` (+ `sampleN?`) | required human-readable sample description (+ optional numeric n) |
| `publisher` | `{ name, url (https), publicationDate: date \| null, accessedOn: date }` — publisher URL dates; `null` publication date = explicitly not stated |
| `source` / `sourceNote?` / `recordedAt` | `user-entered \| local-import`, optional note, ISO date |

## Strict comparison and context

The optional record field `selection` becomes mandatory for paired comparisons. Use `benchmark` for the selected benchmark-eligible mean, `reviewed` or `broader` for the actual typical median population, and `strong-strike-1` for P80 over full swings excluding assessed mishits. Supply the actual intent (all/full/partial/unknown), contact (all/typical/strong) and likely-mishit switch. P80 always uses all contact and the switch off before applying its own rule. Never assign a cohort from prose alone.

Legacy files remain readable. Known-basis, known-normalization carry mean/median/P80 values that miss a compatibility check appear as descriptive context with the differences, source and method. They produce no delta, paired bars, percentile or rating. Other metrics and unknown bases remain outside this path.


Records are converted to B1 `BenchmarkReferenceRecord`s (`privateRecordToBenchmarkRecord`)
and checked with the tightened B1 `referenceRecordCompatibility`, per record with its own
statistic (like-for-like): **metric, statistic, ball basis incl. flat/unadjusted, venue,
normalization, canonical unit and club/loft (a stated reference loft requires a known measured loft within 0.5° and a stated equipment name requires a single matching assignment) must all match.**
Incompatible records are never silently compared — the UI lists the reasons. On the profile
only carry records with statistic `median` / `mean` / `p80` get paired bars (paired with the
profile's typical median / selected-cohort mean / strong-strike P80 respectively); other
metrics/statistics stay listed as not compared on this screen. Population/skill is a
**labelled selection lens** (a `Select` when several compatible populations exist for the
club), never a compatibility pass. Range-ball measurements never get premium references and
vice versa; the existing rule that range-ball bases get no external overlay also covers the
link-only list.

## Safety rules enforced

- Explicit provenance permission required at file level; non-https URLs rejected.
- Storage requires a separate affirmative decision. No server writes.
- No hosted access, no paid services, no vendor contact, no private data committed — tests
  use synthetic fixtures only (`example.com` URLs, invented populations).
- Comparisons are descriptive; never goal denominators; no handicap inference (stated in UI).
- Missing/unknown metadata is displayed as such, never guessed.

## Example

The following data is synthetic and only illustrates the format.

```json
{
  "kind": "shotwise-private-references",
  "formatVersion": 2,
  "permission": {"status": "own-measurement", "evidence": "Synthetic example only"},
  "records": [{
    "club": "7i", "metric": "carry", "statistic": "mean", "unit": "m", "value": 145,
    "basis": "premium-flat", "venue": "range", "normalization": "inrange-export",
    "selection": {"cohort":"benchmark", "intent":"all", "contact":"all", "hideLikelyMishits":false},
    "population": {"label": "Synthetic example"}, "methodology": "Synthetic full swings",
    "uncertainty": {"kind": "unknown"}, "sampleSize": "12 synthetic shots",
    "publisher": {"name": "Example", "url": "https://example.org/", "publicationDate": null, "accessedOn": "2026-12-14"},
    "recordedAt": "2026-12-14", "source": "local-import"
  }]
}
```

## Limitations

- Browser clearing or eviction can lose saved records. Export for safekeeping.
- Only carry median/mean/P80 references render paired bars on club profiles; other
  metrics/statistics are listed as not compared on this screen.
- The parser trusts the file's own permission claim — it cannot verify the permission itself;
  the UI labels the status verbatim so the owner sees exactly what was claimed.
- No hosted/CI verification of the hosted stack was done (none needed — no schema changes).
