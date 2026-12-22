# Shotwise

[Open Shotwise](https://tristrange.github.io/shotwise/)

Private golf practice analytics for Inrange CSV exports. Import dated sessions, review shot intent and contact, correct club labels, and compare current performance with historical sessions.

React, TypeScript and Vite run the interface and analytics. Supabase provides PostgreSQL and password authentication. Shotwise derives provisional intent, contact and club assessments while preserving the original measurements and recorded labels. Analytics are available after import. Manual review is optional.

Range analytics is in stable maintenance. [Current behavior](SPEC.md) covers navigation, import, review and analysis. [Intelligent Caddie](#caddie-lab) is experimental.

## Run locally

Install Node.js 22.12 or newer, Docker and a PostgreSQL client (`psql`). Development and CI are verified with Node 26.

```sh
cd app
npm ci
npx supabase start
cp -n .env.example .env.local
```

Set `.env.local` to the local API URL and **publishable** key reported by the CLI. Keep the service-role/secret key out of all `VITE_` variables. In an existing local database, apply pending migrations with `npx supabase migration up`. Do not reset a database containing data you want to keep.

Local and hosted signup should be disabled. Provision your personal email/password user using the Supabase Auth admin API or Studio's Authentication → Users screen. Never put a personal password in source or send it in chat.

```sh
npm run dev
```

Open the printed local URL and sign in. An unconfigured app shows setup instructions instead of storing data in a browser-only fallback. Saved history lives in PostgreSQL; authentication tokens are managed by Supabase in the browser.

## Documentation

| Question | Current source |
| --- | --- |
| What does the product do? | [Specification](SPEC.md) and [glossary](GLOSSARY.md) |
| What counts and why? | [Analytics](docs/ANALYTICS.md) |
| Where does data flow? | [Architecture](docs/ARCHITECTURE.md) and [database](docs/database.md) |
| How should it look and behave on mobile? | [Design system](docs/DESIGN_SYSTEM.md) |
| What should I run before release? | [Verification](docs/verification.md) and [deployment](#back-up-and-deploy) |
| What remains and what was decided? | [Roadmap](docs/ROADMAP.md) and [decisions](docs/adr/) |

Update the relevant source in the implementation PR when behavior changes. Pair statistical changes with methodology and tests. Record architectural or security decisions in the relevant guide or ADR. Keep setup, environment and release steps with their runbooks. Fold completed milestones into current behavior and preserve rationale in history. Trivial fixes need no documentation ceremony.

From `app/`, run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`. Database and browser checks need the [local test setup](docs/verification.md).

## Back up and deploy

Settings exports a versioned JSON backup containing original files, session metadata, review history, equipment, assignments, personal references, automatic carry-goal history and weather snapshots. Refresh the downloading tab after edits elsewhere. The [private reference library](docs/benchmark-private.md) stays in the browser and has a separate export. Store both privately. Restore validates original files and references and requires an empty account. Archive sessions when you want to hide them without deleting source data.

The public app is hosted on GitHub Pages. Its sign-in and shot history use a separate Supabase project. Verify that public registration is disabled on each target.

Pull-request verification runs type checking, lint, unit tests, build, database tests and browser tests. On `main`, the same workflow runs application checks and builds Pages before deploying. Set the repository Actions variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to the project URL and publishable key, and select GitHub Actions as the Pages publishing source. These values are intended for browser use; never substitute a service-role or secret key.

The Pages build runs `npm run build -- --base=/shotwise/` in `app/` and uploads `app/dist/`. For another deployment, use a dedicated Supabase project, apply the migrations, disable public/anonymous signup and provision your account. Follow the [database-first release order](docs/database.md#migration-sequencing) before shipping a dependent client.

Free hosted projects can pause when inactive. Keep exported backups; a free tier is not a recovery plan. Never deploy test users, personal CSV files, service-role keys or local service credentials.

## Caddie Lab

Run `npm run dev` from `app/` and open `/caddie.html` on the printed local URL. Set the virtual green, hazards, ball position and aim, then compare first-landing frequencies or search the demo bag by objective. The synthetic demo, local evidence readiness and course pilot are development-only. See the [Caddie roadmap](docs/ROADMAP.md#intelligent-caddie) and [measurement report](docs/caddie-measurements.md).
