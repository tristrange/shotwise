# Range analytics behavior

The signed-in owner can analyze imports immediately. Review is optional. See [analytics](docs/ANALYTICS.md) for populations, thresholds and scoring.

## Find your way around

- **Home** shows the Overview and next-practice suggestions.
- **Clubs** opens club profiles, with Gapping, Shot shape and the Ball-flight explorer nearby. Wedge practice lives under Gapping.
- **Progress** shows metrics visit by visit, with a session picker that links to the recap.
- **Sessions** contains CSV import, session recaps and side-by-side comparisons.
- **More** contains equipment, backups and optional Shot review. Personal carry and total-distance references live in each club profile.

## Import and review

Choose CSV files under **Sessions & import**. A valid date in the filename fills the practice date automatically; it remains editable. Enter a valid date when the filename has none. One export represents one session. Source row order is retained independently of the exported shot number.

Recognized venues (currently Copenhagen Driving Range) can be selected at import and remembered for the next import; the free-text venue is kept. Eligible sessions fetch Open-Meteo conditions in the background. Weather never adjusts measurements or blocks import. See [weather ingestion](docs/weather.md) and [venues](docs/venues.md).

Import leaves manual intent unknown. Shotwise can infer intent or contact when there is enough evidence. Saved manual decisions take precedence and are reversible. Select source-row ranges to tag partial drills, contact quality, club corrections or exclusions. Every dimension is independent. Exclusions require a reason. Undo restores earlier manual decisions while retaining the audit history.

Duplicate complete exports return the existing session, including renamed files or changed line endings. Different exports on the same date need an explicit “Import as a separate session” retry because overlapping exports cannot safely be merged automatically. Malformed measurements remain in the original file and appear as missing values with import warnings. Structurally invalid CSV files are rejected before saving.

## Analysis and recovery

Recent is the initial window. Change the window, measurement basis and filters without editing data. Shared settings persist across analytical views until reload or account change. Progress exposes visit counts and session links, withholding ambiguous chronological changes. Compare keeps the two selected visits distinct even on the same date.

Club profiles distinguish typical distance, execution, potential, personal ratings and carry-goal history. Owners can set a custom goal or return to automatic. Gapping compares adjacent clubs. Wedge practice separates exact positive target groups from unscored practice. Home and recaps link practice evidence back to measured shots. Follow-up is reconstructed from available history and may change after edits or archiving.

Shot shape shows paired launch direction and curve with omitted counts. Explorer supports inspecting measurements and opening the underlying shot. Equipment assignments track physical clubs separately from CSV labels. A conflicting correction can require assignment review.

Archive hides a visit from active analysis without deleting its source. Export the account backup and private reference library separately. Account restore requires an empty destination. See [compatibility](docs/database.md#backup-and-restore).

## Experimental and out of scope

The development Caddie and normalization labs are separate experiments. Production does not provide weather-corrected carry, personal on-course forecasts, verified landing maps, swing diagnosis, handicap estimates or population rankings. Automatic assessments can abstain. A practice comparison cannot establish causation.
