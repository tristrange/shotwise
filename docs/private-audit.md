# Private aggregate audit CLI (owner-side, offline)

Status: tooling only, 2026-12-14. No production change, no hosted access, no
vendor contact. Companion to the read-only audits in
[docs/b3-strokes-gained-audit.md](b3-strokes-gained-audit.md) (§3 owner-side
aggregate audit) and the W4 measurement-contract work in
[docs/weather-normalization.md](weather-normalization.md) §8 (roadmap §15–§16).

## What it is

`app/scripts/audit-private.ts` is a reusable, read-only, offline aggregate
CLI for the owner's private data:

- **CSV directories** — a directory of Inrange CSV exports (one session per
  `.csv` file; the session date is taken from the filename when present via
  the existing `suggestDate`), parsed with the existing parser
  (`app/src/domain/csv.ts`).
- **Shotwise backups** — a backup `.json` (v1–v4), parsed with the existing
  backup parser (`app/src/domain/backup.ts`), which re-verifies every embedded
  original CSV against its hashes. A single `.csv` file is also accepted.

The pure aggregation functions are exported from the same file, so other
owner-side scripts can reuse them; the CLI is a thin wrapper that prints the
report (text, or JSON with `--json`). It writes nothing to disk, touches no
network, database or hosted service, and runs entirely on the owner's machine.

## Invocation (run from `app/`)

```
npx tsx scripts/audit-private.ts [--json] [--now <ISO-8601>] <input> [input...]
```

- `<input>`: a directory of CSV exports, a single `.csv` file, or a Shotwise
  backup `.json`. Inputs are counted independently. Avoid overlapping backups and CSV directories when counting unique visits. Example invocation with disjoint inputs
  `npx tsx scripts/audit-private.ts ~/exports/inrange ~/shotwise-backup.json`.
- `--json`: print the full report object as JSON.
- `--now`: override "now" for weather-snapshot currency checks (deterministic
  runs/tests); defaults to the current time.

Unit tests (synthetic fixtures only):

```
cd app
npm test -- audit-private
```

## Interpretation

Each file or backup session gets its own report, including archived and excluded rows for raw coverage. Directory parse failures appear separately. The output contains aggregate data, dates, venue information and club labels. Keep it private. Filename dates are suggestions. CSVs give no reviewed intent or contact, registry venue, time or bound weather. A recorded time gives no indication of accuracy. Registry orientation is a prior and cannot establish the player's aim.

Count blank, zero, positive and negative imported strokes gained separately. Report field presence by club, manual review dimensions where available, exact recorded target and proximity bands. Band edges at 10 and 25 m are descriptive bins. A zero is a value with unresolved semantics. Mixed availability can flag a session for inspection. Neither sign nor presence establishes a scoring mode. Even a single session may mix categories and handicap references. No pooled means or rankings are computed.

Flight coverage requires positive speed and launch angle, then positive unadjusted carry and apex on each ball basis. Zero apex is preserved in the source but fails this screen. Report joint availability with and without direction. Direction, from-centre and curve coverage also count all non-null readings, including zero. These are field checks only. The endpoint, atmospheric conversion and range-specific physics remain unresolved. Backup snapshots are checked against the session inputs. No weather is fetched.

## Replay Home objectives

From app, run `npx tsx scripts/audit-practice.ts <dated-directory-or-backup>` with one input. Each private JSON line shows a chronological prefix on the premium-flat basis, then the current view. It also lists existing Gapping signals separately. Date prefixes use the current saved corrections and equipment metadata, so do not imply a historical recommendation was displayed. CSVs lack manual reviews and assignments. Missing venue and equipment stay unknown. Keep output outside git.

Each line also includes that date's separate visits. The following fields screen data availability, without changing Home eligibility.

- `sets` uses ADR 0011 series before ranking, including smaller samples with calculable IQR. Contact and intent counts refer to positive measured carries. Subtract manual and assumed full counts from n for automatically resolved full intent. Subtract manual and unassessed contact from n for automatic assessments. Mishits combine resolved sources. `withoutFlags` removes only automatic mishit flags as a sensitivity check. `withoutLow` and `withoutHigh` each drop one measured extreme without refitting classifications. Recheck sample gates after removal.
- `pairs` compares consecutive recognized non-conventional-wedge labels observed through that date, with at least ten carries each in the same visit and equal recorded targets. Check both series keys across visits and verify physical identity, aim, adjacency and alternating practice before drawing conclusions. Positive gaps favour the nominally longer club. Overlap is the shared length of the two interquartile intervals in metres.
- `wedges` groups by label, exact target, manual intent, equipment ID and assignment review flag. Unknown intent and stale assignments cannot verify comparable effort or identity. `attainment` uses the existing historical automatic goal resolver on its own distance cohort. Empty results provide no deficit evidence.

To check visit sensitivity, repeat on separate private input directories each omitting one export. This reruns classification and ranking. Disappearance from the top two can reflect competition for space. Keep the original inputs unchanged.
