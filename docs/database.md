# Database and ingestion

Use the [local setup](../README.md#run-locally) with the locked CLI from `app/`. [Migrations](../supabase/migrations/) are cumulative. Read the latest replacement of each function, including private helpers. Add a new timestamped migration for changes, update the client contracts and exercise both current and legacy data.

## Inrange import

[Parser](../app/src/domain/csv.ts) version `inrange-1` accepts UTF-8 comma-separated exports up to 5 MiB and 20,000 shots. It skips blank lines, trims headers and requires unique nonempty names including `Shot #`, `Club` and `Carry Dist. Range (m)`. Reject parse errors, unequal row widths and empty datasets. Preserve unknown columns, original bytes and all raw cells. A one-based data-row index preserves order independently of shot number.

[Field mapping](../app/src/domain/model.ts) keeps range and premium estimates and flat and raw distances separate. Blank and `--` mean missing. Invalid populated readings warn and become null. Directional L/R suffixes set negative/positive signs. Launch fields beyond ±90° are invalid. Signed values are allowed for directional fields, launch angles and strokes gained. Never infer units or convert a missing target to zero.

File SHA-256 covers original bytes. Content SHA-256 covers JSON of sorted headers and corresponding raw cell arrays in shot order. A renamed file, reordered columns or changed line endings can retry without duplicating a session. A distinct same-day import requires explicit acknowledgment. Duplicate retries do not increment the version.

## Ownership and conflicts

All rows are scoped to the authenticated owner. Clients can select only their own rows and cannot directly modify any table. Public invoker RPCs call private definer implementations that verify the authenticated identity. Writes serialize per owner; each successful mutation increments a dataset version exactly once. Readers compare versions before and after paging. Import retries match either file or content hash before the same-day check. The server verifies file hashes against original bytes and recomputes content hashes from headers and raw cells. The database parses the original UTF-8 CSV and checks its cells and measurements against each shot on import and restore. Only the current `inrange-1` parser version is accepted. Original files and shot payloads cannot be directly changed by clients.

Review and session updates require the previously read revision. A batch fails atomically on any conflict. Undo creates an audit event and a new revision; it walks backwards over previously applied review events. Restore is transactional and only accepts an empty account, preserving IDs and references scoped to that owner. The backup event field `undone` preserves undo eligibility across restores.

Reference edits and deletes check stale revisions. Automatic goal events are append-only per club and equipment identity, with expected dataset version, sequential revisions and validated transitions. The active automatic value is separate from the owner's manual reference.

[Consistent reads](ARCHITECTURE.md#read-and-write-path) require sessions, shots, imports, events, equipment and equipment assignments. Only `userReferenceValues`, `automaticGoalHistory` and `sessionWeather` fall back to empty on an older RPC's “Invalid table” or “Invalid dataset table” error. Permission and transport errors propagate. This fallback does not provide missing write RPCs.

## Equipment persistence

Equipment and shot assignments live in `public.equipment` and `public.equipment_assignments`. Both tables enforce owner-scoped reads. Assignments use owner-qualified foreign keys to the shot and physical club. The authenticated write RPCs reuse the per-owner lock and bump the dataset version once per successful write.

`save_equipment` takes `{id,inrangeLabel,name,manufacturer,loft,status,acquiredOn,retiredOn,revision}`. Optional fields are nullable. Send a null revision to create or the previously read revision to update. Two clubs may share an Inrange label, and retired clubs remain available for historical use.

`assign_equipment` takes `{expectedVersion,sessionId,clubLabel,equipmentId,shotIds}`. The version pins the preview to the state the player confirmed. A null equipment ID clears the listed assignments. A conflicting club correction leaves the original assignment available for review.

## Venue references and session weather

Sessions carry an optional `venueId` (registry slug, `^[a-z0-9][a-z0-9-]{0,59}$` or null) alongside the legacy free-text `venue`; `private.valid_session` and `private.commit_import` accept and store it (migration `20261211093000_venue_registry.sql`). Unknown slugs are accepted at the database layer because the venue registry is versioned client-side.

`public.session_weather` holds one versioned weather snapshot per session (composite owner/session key, owner-scoped RLS, `on delete cascade`). Clients can only select their own rows. `save_session_weather` is an invoker RPC over a definer implementation: null `revision` creates (revision 0), an integer revision must match the stored one and is bumped by one; one dataset-version bump per successful write under the per-owner lock. `dataset_page('sessionWeather')` pages the collection and `restore_backup` restores it after the sessions it references. The input-binding migration rejects writes whose recognized venue, local date or time no longer match. [Weather lifecycle](weather.md) covers invalidation and refresh.

## Backup and restore

Refresh the exporting tab first. Keep the JSON private. [Backup parsing](../app/src/domain/backup.ts) checks the envelope, source bytes, reparsed shots and relationships before the server validates restore. The browser guards input length at 100 × 1024² characters. Restore into an empty account only. The Auth account and [private library](benchmark-private.md) are separate.

| Envelope | Compatibility in the current reader |
| --- | --- |
| v1 | Legacy data without equipment or assignments |
| v2 | Equipment and assignments, empty automatic history and weather |
| v3 | Requires automatic goal history, empty weather |
| v4 | Current writer, requires the session weather array |

Older tabs may omit newer collections or reject newer envelopes. Verify restored originals, reviews including undo state, assignments, personal references, goal events and weather in a disposable local account. Do not rely on an untested backup.

## Large import and restore verification

From `app/`, run `npm run verify:import-restore` against a disposable local stack with the current migrations. Set `SUPABASE_WORKDIR` to select a separate stack configuration. The script uses synthetic data and temporary local Auth accounts. It verifies a 3,000-shot import and retry, then restores the exported backup in a fresh account, including the original file bytes. The test history contains 106 visits and 15,600 shots. This is a verified test size. Throughput depends on the database and source files.

## Migration sequencing

1. Confirm the local stack is disposable. From `app/`, apply pending local migrations with `npx supabase migration up` and run the [database and browser checks](verification.md). Review data impact, compatibility with existing clients, recovery options and backup status.
2. Before merging a dependent Pages client, independently confirm the hosted project identity and migration history. Set `SHOTWISE_PROJECT_REF` explicitly to the verified project ref. From `app/` with authenticated CLI v3, inspect the plan.

```sh
npx supabase migration list --remote="${SHOTWISE_PROJECT_REF:?verify target first}"
npx supabase db push --remote="${SHOTWISE_PROJECT_REF:?verify target first}" --dry-run --skip-vault
```

3. Stop on drift, unknown entries or unreviewed changes. Only with explicit owner authorization for the exact pending set, run `npx supabase db push --remote="${SHOTWISE_PROJECT_REF:?verify target first}" --skip-vault`. Re-list, compare versions and check affected RPC signatures and authenticated read behavior without production test writes. Record the target and outcome privately. Migration approval and merge approval are separate.
4. The repository sequence includes venue registry, session weather and [weather input binding](../supabase/migrations/20261212090000_session_weather_input_binding.sql). A file in Git proves no hosted state. [Pages deployment](../README.md#back-up-and-deploy) never applies migrations. Verify the deployed client after release.
