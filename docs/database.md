# Local database

From the `app/` directory, start the local stack with `npx supabase start`, apply pending migrations with `npx supabase migration up`, and run `npm run test:db`. The test runner uses `SHOTWISE_DB_URL` if supplied, otherwise it connects to local Postgres on port 54322. Tests use synthetic data; SQL tests roll back their transaction, and concurrency tests commit temporary records under random owner IDs and delete them afterward. The runner refuses non-local database hosts. `db reset` destroys local database data; it must never be pointed at a hosted project. Local signup is disabled; provision the intended account separately. The frontend only needs a publishable/anon key and a signed-in session, never a service-role key.

All rows are scoped to the authenticated owner. Clients can select only their own rows and cannot directly modify any table. Public invoker RPCs call private definer implementations that verify the authenticated identity. Writes serialize per owner; each successful mutation increments a dataset version exactly once. Readers compare versions before and after paging. Import retries match either file or content hash before the same-day check. File hashes are verified against stored original bytes; content hashes are recomputed from headers and raw cells using the parser’s canonical representation. The database parses the original UTF-8 CSV and checks its cells and measurements against each shot on import and restore. Only the current `inrange-1` parser version is accepted. Original files and shot payloads cannot be directly changed by clients.

Review and session updates require the previously read revision. A batch fails atomically on any conflict. Undo creates an audit event and a new revision; it walks backwards over previously applied review events. Restore is transactional and only accepts an empty account, preserving IDs and references scoped to that owner. The backup event field `undone` preserves undo eligibility across restores.

## Large import and restore verification

From `app/`, run `npm run verify:import-restore` against a disposable local stack with the current migrations. Set `SUPABASE_WORKDIR` to select a separate stack configuration. The script uses synthetic data and temporary local Auth accounts. It verifies a 3,000-shot import and retry, then restores the exported backup in a fresh account, including the original file bytes. The test history contains 106 visits and 15,600 shots. This is a verified test size. Throughput depends on the database and source files.

## Equipment persistence

Equipment and shot assignments live in `public.equipment` and `public.equipment_assignments`. Both tables enforce owner-scoped reads. Assignments use owner-qualified foreign keys to the shot and physical club. The authenticated write RPCs reuse the per-owner lock and bump the dataset version once per successful write.

`save_equipment` takes `{id,inrangeLabel,name,manufacturer,loft,status,acquiredOn,retiredOn,revision}`. Optional fields are nullable. Send a null revision to create or the previously read revision to update. Two clubs may share an Inrange label, and retired clubs remain available for historical use.

`assign_equipment` takes `{expectedVersion,sessionId,clubLabel,equipmentId,shotIds}`. The version pins the preview to the state the player confirmed. A null equipment ID clears the listed assignments. A conflicting club correction leaves the original assignment available for review.

`dataset_page` pages both `equipment` and `equipmentAssignments` inside the version-checked snapshot. Restore treats v1 backups as having empty equipment collections. V2 restores equipment and assignments alongside original CSV bytes, hashes, and reviews in one transaction, including assignments awaiting review. The empty-account check also covers equipment.

## Migration sequencing

From `app/`, run `npx supabase migration up` against the local stack, then run `npm run test:db`. Stage the reviewed migration on hosted Supabase **before** merging the Pages client that reads the new collections — the GitHub Pages deploy and the hosted migration are independent, so database-first release order is a hard rule, not a preference. `npm run test:db` exercises `dataset_page` for every collection and is the RPC-contract smoke test; run it against the target schema before each release.

Compatibility matrix:

| Client \ Database | Old schema | New schema |
| --- | --- | --- |
| Old client | works | works (never asks for new collections) |
| New client | works — `loadConsistent` treats collections the old RPC rejects with `Invalid table` as empty (`OPTIONAL_TABLES` in `app/src/data/snapshot.ts`) | works |

Newer clients must never *require* a new collection to load history. Writes to a new RPC from an old client fail loudly (e.g. the two-argument `delete_reference_value`), which is safe: no silent data loss. Backups taken from a tab opened before a schema change restore fine — restore treats missing collections as empty and validates present ones. Refresh open Shotwise tabs before downloading a backup that should include the new collections.

## Adaptive goal ledger deployment

After reviewing the migration `20261201162817_adaptive_goal_ledger.sql`, apply it to a disposable local Supabase stack and run `npm run test:db` against that stack. From the repository root, with the reviewed branch checked out and Supabase CLI v3 installed, set `SHOTWISE_PROJECT_REF` to the intended project ref and run:

```sh
npx --prefix app supabase migration list --remote="$SHOTWISE_PROJECT_REF"
npx --prefix app supabase db push --remote="$SHOTWISE_PROJECT_REF" --dry-run --skip-vault
npx --prefix app supabase db push --remote="$SHOTWISE_PROJECT_REF" --skip-vault
npx --prefix app supabase migration list --remote="$SHOTWISE_PROJECT_REF"
```

Confirm the dry run contains the expected reviewed migrations before the push. Apply the migration to the hosted database first, confirm `dataset_page('automaticGoalHistory', 0, 1)` and `append_automatic_goals` are available for an authenticated account, then merge the frontend. The frontend and database deploy independently. Keep the existing optimized import and restore migration in the sequence.

The ledger is owner-scoped and client writes use the owner lock, expected dataset version and sequential per-club and equipment revisions. The final event is the active automatic goal. A conflict rejects the whole batch. Manual reference rows remain separate. Restore requires an empty account and restores all ledger events in the same transaction as the original dataset. Backup format v3 requires the ledger field, and this client reads legacy v1 and v2 backups with an empty ledger. A v3 backup cannot be opened by the older client. Refresh older open tabs before downloading, since they cannot include ledger history.

## Venue references and session weather

Sessions carry an optional `venueId` (registry slug, `^[a-z0-9][a-z0-9-]{0,59}$` or null) alongside the legacy free-text `venue`; `private.valid_session` and `private.commit_import` accept and store it (migration `20261211093000_venue_registry.sql`). Unknown slugs are accepted at the database layer because the venue registry is versioned client-side.

`public.session_weather` holds one versioned weather snapshot per session (`session_id` PK, owner-scoped RLS, `on delete cascade`). Clients can only select their own rows. `save_session_weather` is an invoker RPC over a definer implementation: null `revision` creates (revision 0), an integer revision must match the stored one and is bumped by one; one dataset-version bump per successful write under the per-owner lock. `dataset_page('sessionWeather')` pages the collection and `restore_backup` restores it after the sessions it references (backup format v4; v1–v3 restore with an empty collection). Newer clients treat the collection as optional when loading against an older database (`OPTIONAL_TABLES`), and old clients never ask for it.
