# Private benchmark profiles (track B2, roadmap §16)

Use only values you have permission to process. No compatible public data is bundled. See [source research](external-benchmark-sources.md).

## What this is

An opt-in, **local-only, in-memory** way to compare the golfer's own measured club
statistics against a *private* reference file the owner is explicitly permitted to use
(e.g. numbers from a written license, their own fitting session, or a licence explicitly allowing private analysis). The file is picked through a file input in **Club profiles**,
parsed in the browser, and held **only in React state for the session**: it is never
persisted to Supabase/localStorage, never uploaded, never committed, never bundled into the
app, and never mixed into analytics cohorts, ratings, classifiers or goals.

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
  goal and never enters `ratings-2`.
- Not a handicap estimate: comparing with a population never implies "you are" that handicap;
  the UI states this next to the provenance.
- Not persisted data: nothing touches the database, migrations, backups or hosted services.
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

## Compatibility — strict only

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

## UI

- `app/src/components/PrivateBenchmark.tsx`
  - `PrivateReferenceImport` — compact file picker in the Club profiles header card; shows
    the loaded record count + permission status + "in memory for this session only", a Clear
    action, and parse problems (`role="alert"`).
  - `PrivateBenchmarkSection` — per-club block in the "Distance benchmarks" section:
    population selector, paired bars (`bp-fill-you` = `--data`, `bp-fill-ref` = `--compare`,
    shared scale, accessible `role="img"` labels, signed delta), compact always-visible
    attribution line (publisher link, publication/check dates, permission, session-only),
    and a provenance Disclosure (`PrivateProvenance`) with methodology, sample, basis/venue/
    normalization, loft/equipment, uncertainty, original-unit note, permission and the
    descriptive-only / no-handicap-inference disclaimer.
- `app/src/components/ClubProfiles.tsx` — holds the parsed file in state and passes it down
  (`ClubProfileCard` gained **optional** `privateFile` / `selectedPopulation` /
  `onSelectPopulation` props, so the dev showcase is untouched; `privateFile === undefined`
  renders nothing).
- `app/src/components/clubProfileData.ts` — additive `carryMean` (selected-cohort mean) on
  `ClubProfileView` for mean-statistic references.
- `app/src/styles/benchmark-private.css` — dedicated stylesheet (ds tokens only, `bp-`
  prefix, reduced-motion respected), imported by the component.

## Safety rules enforced

- Explicit provenance permission required at file level; non-https URLs rejected.
- In-memory only: no repository writes, no storage, no upload; cleared on unmount.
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
    "population": {"label": "Synthetic example"}, "methodology": "Synthetic full swings",
    "uncertainty": {"kind": "unknown"}, "sampleSize": "12 synthetic shots",
    "publisher": {"name": "Example", "url": "https://example.org/", "publicationDate": null, "accessedOn": "2026-12-14"},
    "recordedAt": "2026-12-14", "source": "local-import"
  }]
}
```

## Limitations

- Session-only: the imported file is lost on reload; nothing is recoverable from storage.
- Only carry median/mean/P80 references render paired bars on club profiles; other
  metrics/statistics are listed as not compared on this screen.
- The parser trusts the file's own permission claim — it cannot verify the permission itself;
  the UI labels the status verbatim so the owner sees exactly what was claimed.
- No hosted/CI verification of the hosted stack was done (none needed — no schema changes).
