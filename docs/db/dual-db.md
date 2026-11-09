# Dual database support (PGlite dev/test, PostgreSQL hosted)

The repositories and migrations are written once and run on two drivers:
`@effect/sql-pglite` (in-memory/file WASM PostgreSQL 16) for local dev + tests and
`@effect/sql-pg` for hosted PostgreSQL. `DbLive` picks the mode:

- `DATABASE_URL` **unset** → `PgliteLive({ dataDir? })` (in-memory by default);
- `DATABASE_URL` **set** → `PgLive({ url })`.

Only `DATABASE_URL` is honored — there is no `PG*` environment passthrough (the
`PgClient` layer takes the URL explicitly). A deploy that sets only `PGHOST`/
`PGUSER`/`PGPASSWORD` still gets PGlite, which is why the switch is a single
documented variable.

## Audit: PGlite vs PostgreSQL (T2.7)

| feature | PGlite | PostgreSQL | risk | evidence / test |
|---|---|---|---|---|
| **SQLSTATE → typed error** (`mapSqlError`) | driver cause carries `code`/`constraint` | same driver fields (`pg-protocol` error) | mapping could silently differ if the driver wraps the cause | verified by the whole repository suite on PG: `runs_pkey` unique, `pipeline_steps_run_id_fkey` FK, CHECK rejections; `postgres-harness.test.ts` pins the constraint names |
| **JSONB parameter binding** | accepts a JS object parameter | **cannot infer a type for an object parameter** (`UnexpectedSqlError: Cannot infer a PostgreSQL type for [object Object]`) | **real divergence found and fixed** | `workflows-repository.ts` insert/update + `workflows-cas.ts` now bind the canonical JSON as TEXT with an explicit `::jsonb` cast (portable on both drivers); graph round-trip runs on PG |
| **JSONB read decode** | parsed object | parsed object | none observed | workflow round-trip test on PG |
| **BIGINT (`artifacts.byte_size`)** | number/string | JS `bigint` | **real divergence found and fixed** | the row schema accepts `number \| numeric-string \| bigint`; the repository normalizes to a number; round-trip (`2**40`, `0`) on PG |
| **`timestamptz` + `to_char` projection** | UTC ISO with ms | same | none observed | ordering/time suites on PG |
| **`id::text COLLATE "C"` ordering** | same | same | none observed | runs/workflows ordering tests on PG |
| **`RETURNING`** (workflows CAS update) | supported | supported | none | CAS/stale paths on PG |
| **`ON CONFLICT`** | not used in app SQL | not used | future queries must be PG-compatible | audit note (run_events allocates sequence via `SELECT MAX+1` + unique retry) |
| **`sql.in` / array parameters** | supported | supported (arrays typed via `PgTypes.array`) | **not exercised by app code yet**; when T5.1b-2/executor adds `= ANY(...)`/batch claims, bind arrays through the driver helper and add a PG test | no current usage (grep) |
| **`FOR UPDATE SKIP LOCKED`** | PostgreSQL 16 semantics (unsupported on some WASM builds in theory) | supported | the T5.1b-2 claim query is not written yet | `postgres-harness.test.ts` pins the syntax on real PG; app SQL does not use it today |
| **INSERT via `sql.insert(record)`** | supported | supported (primitive values) | object values are the JSONB caveat above | all suites on PG |
| **migrations (0001→0007)** | `PgliteMigrator` + fail-closed applied-set pre-flight | `PgMigrator` + the same pre-flight | **concurrent starts**: Effect's migrator has no advisory lock, so two hosts starting on an empty database can race the same migration | documented operationally: one migrator/first instance owns schema creation; suite runs migrations on PG (`postgres-harness`, repository fixtures) |
| **migration tracking table** | `effect_sql_migrations` | same name/rows | must match the pre-flight check (`MIGRATIONS_TABLE`) | migration suites on PGlite; PG harness runs the same migrator |
| **precision of `now()`** | ms | µs | row comparisons always go through the projected ISO text | ordering/time suites on both |

### What is NOT verified without a real PostgreSQL

- concurrency: two writers/claims, `SKIP LOCKED` under load, migration races;
- HA/failover, connection-pool exhaustion, statement timeouts;
- PostgreSQL versions other than the pinned `postgres:16` used locally;
- `PG*` env configuration and TLS/SSL URLs (only `DATABASE_URL` is read today);
- array/`ANY` parameters and `ON CONFLICT` until a consumer lands.

## Opt-in real-PostgreSQL harness

Normal gate: `pnpm verify`/CI run the repository suites on **PGlite**; a
PostgreSQL-specific suite is skipped (`postgres-harness.test.ts` prints one skipped
test). To run the **same repository suites** (same test bodies, no duplicated
assertions) against real PostgreSQL:

```sh
docker run --rm -d --name worca-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16
WORCA_POSTGRES_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres pnpm test:db:postgres
```

How it works (`packages/db/src/__tests__/db-backend.ts`): every repository fixture
provides `dbLiveForTests()` instead of `PgliteLive()`; with `WORCA_POSTGRES_URL`
set it returns `PgLive` (migrations + fail-closed pre-flight) plus a per-suite
`TRUNCATE … RESTART IDENTITY CASCADE` of the data tables, so each suite starts like
a fresh in-memory PGlite database. Files must run sequentially (they share one
database), which is why the script passes `--no-file-parallelism`. The migration
tracking table is intentionally not truncated (schema is already migrated).

`WORCA_POSTGRES_URL` is never read by the runtime app; it is a test-only switch.
