# Migrations and the applied-set invariant

Migrations are id-keyed Effect programs in
`packages/db/src/migrations.ts` (`<id>_<name>`, zero-padded ids). The Effect SQL
migrator applies them in numeric id order, once, recording each id in its
tracking table **`effect_sql_migrations`** (`migration_id integer primary key`,
`name`, `created_at`). The app never runs migrations by hand: `PgliteLive` and
`PgLive` (`packages/db/src/client.ts`) build the migrator into the startup layer.

## The invariant

`MIGRATION_IDS` is the canonical ordered id list, derived from the `migrations`
record (single source — adding a migration to the record adds its id here).
`packages/db/src/migration-applied-set.ts` defines the rule:

> The database's applied id set must be an **exact prefix** of `MIGRATION_IDS`,
> in canonical order.

- **Empty is legal** — a fresh database has no tracking table yet; the migrator
  creates it and applies everything.
- **Any exact prefix is legal** — that is the normal upgrade state (the code
  knows migrations the database has not run yet); the next startup extends the
  prefix.
- Everything else is a **divergence**, reported as a typed `MigrationSetError`
  with `{ reason, expected, applied }`:

| reason | applied set | meaning |
|---|---|---|
| `duplicate` | `[1, 1]` | the same id recorded twice (tracking-table corruption) |
| `unknown-id` | `[1, 2, 3, 4, 99]` | an id the code does not have (another build's DB, or a hand-inserted row) |
| `gap` | `[1, 3]` | a canonical id was skipped while a later one is applied: no ordered run ever built the schema |
| `out-of-order` | `[2, 1]` | the right prefix in the wrong order |

`duplicate` and `out-of-order` are guards for direct `planAppliedSet` callers:
the tracking table's `migration_id` is a primary key and `readAppliedIds` orders
by it, so a real database cannot produce them — the production path reports
`unknown-id` or `gap`.

## Fail closed, before the migrator

`checkedMigrations(run)` composes the check **before** the migrator, and that is
what `PgliteLive`/`PgLive` use:

1. read the tracking table (`readAppliedIds(table)`; a missing table = empty —
   `checkedMigrations` takes `{ table }` and must get the same value the
   migrator is configured with; `PgliteLive`/`PgLive` pass `MIGRATIONS_TABLE`);
2. `planAppliedSet` → `Result` (pure) → `MigrationSetError` in the Effect error
   channel (`checkAppliedSet`);
3. only on success run the migrator.

A diverged database **fails startup** with `MigrationSetError` and the migrator
is never invoked. That is deliberate: Effect's migrator compares only the
**highest** applied id, so a hole in the middle is never noticed — nothing is
re-run and startup would continue on a schema that no ordered run produced
(deleting the *last* id would re-run only that one). Fail-closed makes the
operator resolve the divergence instead (restore the tracking table / database
from the correct build). No throw:
the typed error travels in the Effect error channel and `pnpm`/server startup
reports it.

## Tests

`packages/db/src/__tests__/migration-applied-set.test.ts`:

- pure planner: empty, every exact prefix, unknown id, future id, gap (missing
  first id and skipped middle id), out-of-order, duplicate — plus the
  `expected`/`applied` payload of the typed error;
- PGlite: a migrator-built database passes; a hand-inserted unknown
  `effect_sql_migrations` row fails with `unknown-id`; deleting a middle row
  fails with `gap`; the startup composition fails before the migrator runs
  (`checkedMigrations` with a flagged migrator); a custom `table:` option is
  read from the configured table (the default table sees nothing); a mixed-case
  (quoted-identifier) table is followed by the probe and a real gap is detected.
  PGlite only — no Postgres docker needed for this check.

Schema docs: [runs-schema.md](./runs-schema.md), [projects-schema.md](./projects-schema.md).
