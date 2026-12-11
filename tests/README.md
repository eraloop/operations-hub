# Tests

```bash
npm test               # migration rules, app tests, database tests
npm run test:unit      # app tests only (no database, no outside services)
npm run test:sql       # database tests only
npm run lint
npm run typecheck
```

GitHub runs all of these and a build on every push (`.github/workflows/check.yml`).

## What is here

- `sql/`: the database tests. `run.mjs` starts a throwaway Postgres (on a Mac: Postgres.app), adds a small
  stand-in for Supabase (`shim.sql`), applies every migration, then runs the numbered files in order. Each
  file builds on the ones before it and ends by printing "all passed". `--keep` leaves the database up.
- `unit/`: the server code with doubles for the database, WhatsApp and Meta; Claude is a fake on this
  computer. `unit-setup/`: the same for the WhatsApp set-up.
- `mocks/`, `unit/review-mocks/`: the doubles. `ts-loader.mjs`: lets Node run the project's TypeScript.
- `run-unit.mjs <file>` runs only that file.

## Rules

- A migration that has been committed is never edited: write a new one, numbered after the latest
  (`scripts/db/check-migrations.mjs` refuses otherwise). Only one that never reached the live database may be
  corrected, by recording it in `scripts/db/migration-corrections.json` (the refusal prints the line).
- A test never depends on today's date: make dates relative to now.
- The stand-in is not Supabase: a green run does not prove a migration works on the real thing (sign-in,
  storage and scheduled jobs are imitated).
