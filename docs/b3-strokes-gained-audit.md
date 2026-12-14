# B3.0 — Imported Inrange strokes-gained: audit and recommendation

Status: read-only investigation, 2026-12-11. No production change. Contacting
Inrange is out of scope (deferred indefinitely per owner).

## 1. Code audit — what Shotwise does with the field today

- **Parsed**: `app/src/domain/csv.ts` maps the `Strokes Gained` column to
  `measurements.strokesGained`; it is parsed as a signed number (negative
  allowed, like `curve`/`launchDirection`/`fromCentre`).
- **Stored**: `app/src/domain/model.ts` measurement keys include `strokesGained`;
  the DB validator (`private.valid_shot`, initial migration) accepts any number
  for it, including negatives. Backups carry it inside shots.
- **Never used**: no analytics, rating, classifier, goal, comparison or UI
  component reads `measurements.strokesGained` (grep over `src/components`,
  `src/domain` excluding parser/model/fixtures: zero hits). Showcase fixtures
  set it to `null`. So today the field is preserved raw data with no derived
  use — which is the correct conservative state.

## 2. What public Inrange documentation says (retrieved 2026-12-11)

Primary sources: https://www.inrangegolf.com/players/faqs and
https://www.inrangegolf.com/players/understanding-your-stats (fetched in full);
privacy policy https://www.inrangegolf.com/privacy-policy .

- **Definition** (FAQ, verbatim): "strokes gained = pre-shot-strokes-to-hole –
  post-shot-strokes-to-hole – 1", attributed to Mark Broadie's ShotLink work,
  "compared to the average of what is expected from a player with the same
  ability… shows whether that shot or group of shots were better or worse than
  your handicap."
- **Reference population**: "all players at your current handicap", represented
  by the user's personal **Inrange Handicap®** — tee-to-green only (tee shots,
  long approach, short approach; putting/short game omitted). Inrange Handicap
  is built per category from the best 10 of the last 20 scored sessions
  (≥10 shots per category; 30 shots per category for an initial handicap) and is
  explicitly **not** expected to equal an official on-course handicap.
- **When the field is populated** (FAQ, verified): scored shots are "any shots
  hit to a target or off the tee" in **Tee & Target Practice, Longest Drive and
  Nearest the Pin**; shots in **Open Practice and Shrinking Target are not
  scored** and do not count towards the Inrange Handicap. Whether the CSV cell
  is blank or zero for unscored shots is **UNVERIFIED**.
- **Cross-session comparability**: not addressed in the docs. Because the
  scoring reference (your Inrange Handicap) moves after scored sessions, SG
  values from different sessions are relative to different references —
  **implicitly not directly comparable across sessions without a fixed reference**
  (UNVERIFIED explicitly).
- **Within-session**: values are comparable to each other (same reference), so a
  session-level view of imported SG is the only well-supported semantics.
- No published Inrange aggregate statistics were found; no public ToS page
  (UNVERIFIED). The user's own CSV export is user data.

## 3. Read-only aggregate audit (owner-side; private exports not available here)

This environment has no private exports/backups, so the data audit below is
specified for the owner to run read-only (e.g. against a local backup v4 JSON
with `app/scripts/backfill-readiness.ts`-style tooling or a scratchpad script):

1. **Missingness by session**: fraction of shots with null vs zero vs valued
   `strokesGained`, grouped by session — expect null/zero in Open Practice and
   values in scored modes (validates §2).
2. **Distribution**: histogram of values per session; sign balance; outliers.
3. **Relationship with target/proximity**: SG vs `target` and `proximity`
   (proximity to hole after the shot) — expect monotone relation; target present
   ⇒ scored shot.
4. **Club and intent coverage**: which clubs/intents carry SG (tee shots and
   target shots; wedges in target practice).
5. **Scoring-context differences across sessions**: mean SG by session over
   time. A shift that coincides with an Inrange Handicap update is **ambiguous**:
   the Inrange Handicap itself is computed from scored-session performance
   (best-10-of-last-20), so baseline movement and genuine performance change are
   competing explanations, not mutually exclusive. Treat baseline movement as
   a hypothesis that requires a fixed-reference comparison (e.g. expected
   strokes against a published fixed baseline) before attributing any shift to
   the golfer — do not instruct the owner to rule out performance change.

Do not infer an exact handicap benchmark from these values; do not treat
zero vs blank as equivalent until verified.

## 4. Recommendation (next step)

- **Implement only a small descriptive view**, labelled exactly
  "imported Inrange strokes gained", session-scoped (within-session ranking /
  mean), shown only when the session has scored shots. Never call it actual
  on-course strokes gained; never aggregate across sessions with different
  Inrange Handicap references; never use it in ratings, goals, classifiers or
  canonical analytics.
- Keep the parser/DB behavior unchanged (raw preservation).
- A future **handicap-relative target-scoring model** (fixed-reference expected
  strokes per target distance, e.g. derived from public TrackMan Combine /
  USGA data) could be compared with imported SG — only with compatible,
  lawfully usable reference data (B0/B1) and explicit labelling. Not now.
- If the owner later confirms the measurement contract (e.g. blank-vs-zero
  semantics for unscored shots), extend the view; until then withhold.

## B3.1 decision after the local audit

The [aggregate CLI](private-audit.md) supersedes the proposed manual audit. Populated sessions included rows both with and without target and proximity. A shared category and reference cannot be established even within one session. Preserve the raw field and withhold the proposed session mean, ranking and comparison UI. Keep private counts outside version control.
