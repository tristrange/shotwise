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
  backup `.json`. Mix freely, e.g.
  `npx tsx scripts/audit-private.ts ~/exports/inrange ~/shotwise-backup.json`.
- `--json`: print the full report object as JSON.
- `--now`: override "now" for weather-snapshot currency checks (deterministic
  runs/tests); defaults to the current time.

Unit tests (synthetic fixtures only):

```
cd app
npx vitest run --config scripts/audit-private.vitest.config.ts
```

(The app-wide vitest config only includes `src/**/*.test.ts`; the dedicated
config runs the script's tests, which live next to it.)

## What the report contains

### B3.0 — imported strokes gained, per session only

- **Null / zero / nonzero distribution** per session (counts and fractions;
  nonzero split into positive/negative). Null and zero are counted separately
  — blank-vs-zero semantics for unscored shots are unverified, so they are
  never treated as equivalent.
- **Scoring context** per session: `all-missing`, `all-zero`, `all-scored`,
  `possibly-mixed` (more than one SG class in one export — a flag to inspect
  for mixed scored/unscored modes, never an assertion about the practice
  mode), `empty`.
- **Within-session descriptive statistics** over nonzero SG values only
  (n, mean, median, min, max), labelled as same-reference descriptive values.
- **Target/proximity associations**: joint counts of
  `target × proximity × SG class`, counts of target-present vs SG class (a
  scored tee shot may have no target; target present does not prove scoring —
  reported as counts, not assumptions), and within-session Spearman
  correlations of SG vs proximity and SG vs target (only with ≥3 pairs and
  variance; otherwise `insufficient`).
- **Club / intent / contact coverage**: SG class counts per effective club
  (manual correction when present, else the recorded label), and — for
  backup sources only — per review intent and contact. CSV sources have no
  reviews, so intent/contact are reported as `unknown`.

### W4 — measurement-context coverage (range vs premium)

- Per basis (`range`, `premium`, from `BASES` in `app/src/domain/model.ts`):
  among shots with **strictly positive launch speed and launch angle** on that
  basis, the coverage of **carry**, **apex**, **direction** (`launchDirection`,
  shared across bases) and the **joint** coverage of all three; plus the
  both-bases joint subset (positive launch on range and premium, and carry +
  apex + direction complete on both).
- Per session context: **time precision** (`minute` vs `date-only-unknown`),
  **venue orientation** (registry venue default bearing ± uncertainty and
  verification status, or `unknown` — free-text venue or no registry venue
  stays unknown), and the **current bound weather snapshot** status
  (`current-final` / `current-preliminary` / `stale` / `none`, via the existing
  `snapshotInputsMatchSession` binding predicate, with method, instant flag,
  completeness and quality-flag count).

## Guardrails (enforced by construction)

- **No score assumptions**: SG values are never interpreted as on-course
  strokes gained or a handicap benchmark; no expected-strokes model is fit.
- **No pooling of incompatible scores**: SG is reported per session only.
  Sessions are relative to different Inrange Handicap references
  (best-10-of-last-20), so no cross-session SG aggregate exists in the report
  at all — the report's `totals` are counts only.
- **Unknown stays unknown**: missing time, venue, venueId, reviews or weather
  are reported as `unknown`/`none` and never inferred.
- **Bases stay separate**: range and premium are reported side by side and
  never merged into one population.
- **Privacy**: the report never prints file paths, filenames or record IDs
  (sessions are labelled `S1…` with date/time/venue and a source ordinal), so
  output can be pasted into chats or issues safely. Nothing is written to the
  repo: no private exports, paths, identifiers, outputs or secrets are ever
  committed — only this doc, the script and its synthetic tests.

## Files

- `app/scripts/audit-private.ts` — library + CLI.
- `app/scripts/audit-private.test.ts` — synthetic unit tests (CSV parsing,
  backup round-trip through `parseBackup`, SG distribution/context,
  associations, coverage, W4 context incl. stale/preliminary snapshots,
  no-pooling invariant, output privacy).
- `app/scripts/audit-private.vitest.config.ts` — test runner config (see
  invocation above).
- `docs/private-audit.md` — this document.
