# Application architecture

The Pages artifact is a static React/TypeScript application built by Vite. The browser talks directly to Supabase Auth and Postgres RPCs. The site and its build variables are public. The signed-in owner's dataset is private.

## Read and write path

1. [App.tsx](../app/src/App.tsx) coordinates password sessions, auth changes, hash navigation, analysis settings and refresh on focus. [Repository](../app/src/data/repository.ts) adapts Supabase to the [data contracts](../app/src/data/contracts.ts). Authentication identifies the caller. PostgreSQL enforces access independently of UI state.
2. [CSV](../app/src/domain/csv.ts) produces a preview with original bytes, hashes, cells, normalized fields and warnings. Import adds visit metadata. The server independently checks the payload in a transaction. Immutable source and mutable review state remain distinguishable through corrections, undo and [restore](database.md).
3. [Snapshot loading](../app/src/data/snapshot.ts) reads the owner version, pages collections concurrently in batches of 500, then rereads the version. A mismatch restarts the entire load, up to three attempts. Only a stable result passes through the [dataset schema](../app/src/domain/model.ts). Persistent churn surfaces an error. This gives a consistent read, without live subscription guarantees.
4. [Domain functions](../app/src/domain/) resolve labels and assessments, select cohorts and derive [analytics](ANALYTICS.md). Components present counts, charts and links to contributing rows. Recaps and practice status are recomputed. [Goal reconciliation](../app/src/data/reconcileGoals.ts) can append version-checked history during refresh. A sync failure can follow a successful import. Retry synchronization without discarding the saved visit.

## Trust and storage boundaries

- [Migrations](../supabase/migrations/) define database permissions and RPC behavior. RLS limits reads. Revoked direct writes, authenticated RPCs, owner-qualified references, locks, revisions and dataset versions protect different boundaries. Client schemas catch malformed responses but cannot authorize a write.
- Account reference values and automatic goals travel with the dataset. The [private library](../app/src/data/referenceLibrary.ts) uses owner-keyed IndexedDB on this browser origin after explicit save. Preview is temporary. Export separately before clearing site storage or changing devices. Account scoping does not protect against local access to browser storage.
- The [venue registry](venues.md) is bundled. [Weather enrichment](../app/src/data/useWeatherEnrichment.ts) uses the [Open-Meteo adapter](../app/src/data/weatherService.ts) with venue coordinates and a date window. The provider also sees the network request. No shot payload or account identity is required. Stored snapshots are owner data. Metadata changes can invalidate them. [Caching and refresh](weather.md) are independent of measurement calculations.
- [Caddie](caddie-methodology.md) and [normalization](weather-normalization.md) are development experiments. Keep private geometry and provider credentials outside public assets. Production builds run a [marker scan](../app/scripts/check-production.mjs). Inspect new entry points, imports and copied files too. A string scan cannot prove absence of all private content.
