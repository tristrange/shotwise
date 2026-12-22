# Shotwise

Range analytics is in maintenance. Keep Intelligent Caddie experiments isolated from the deployed app. Start with the [README](README.md) for setup and the document map. Read only the guidance relevant to the task.

## Data boundaries

- Preserve CSV bytes, raw cells, source order and recorded labels. Keep manual decisions reversible and separate from inference. Intent, contact, club review and reasoned exclusion are independent. Never silently relabel or exclude.
- Keep calculations in `app/src/domain/`. Preserve measurement basis, missingness, contributing counts and uncertainty. Withhold unsupported conclusions, including swing mechanics from ball flight.
- Preserve owner isolation, database-enforced access, idempotent imports, revision conflicts, consistent reads and backup fidelity. Keep personal exports, private imagery, credentials and local environment files out of Git. Only publishable keys belong in the frontend.
- Hosted Supabase is live. Never reset or destroy databases. Test migrations locally and review impact first. Follow the [database-first procedure](docs/database.md#migration-sequencing) with explicit owner authorization for hosted changes.

## Delivery

- Fetch and fast-forward main before branching. Use lowercase hyphenated branches under feat/, fix/, refactor/, perf/, test/, docs/ or chore/. Never switch with a dirty tree. Isolate work, verify suspected duplicate edits against merged history before dropping any stash, and give each concurrent session its own worktree.
- Choose relevant [checks](docs/verification.md), add behavioral regressions for changed rules, review the diff and report evidence and omissions in the PR. You may commit, push, open PRs and address feedback. No shared history rewrites, force pushes, closure, abandonment, merge or auto-merge without explicit owner authorization.
- Update the relevant [canonical docs](README.md#documentation) in the same PR for meaningful changes. Reserve this file for durable agent guidance.

## Agent skills

Delegation is optional. See [T3 orchestration](docs/agents/t3-orchestration.md) when coordinating work.

### Issue tracker

Work items and proposed specs use GitHub Issues via gh. See [issue tracker](docs/agents/issue-tracker.md).

### Triage labels

See [triage labels](docs/agents/triage-labels.md) for the five role mappings.

### Domain docs

Single context. See [domain docs](docs/agents/domain.md) for glossary and ADR conventions.
