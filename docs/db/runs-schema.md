# `runs` schema (final, after migration 0003)

The one persisted run row: the nine-status lifecycle from
`@worca-next/contracts` (`RUN_STATUSES`) plus the four bookend timestamps the
repository round-trips. Migrations are id-keyed effects in
`packages/db/src/migrations.ts`; `0001`/`0002` are frozen history, `0003` is the
final operational shape.

The applied-set invariant (exact-prefix, fail-closed startup check) is
documented in [migrations.md](./migrations.md).

## Columns

| column | type | null | meaning |
|---|---|---|---|
| `id` | `TEXT` | NO | branded run id (UUID string), primary key |
| `prompt` | `TEXT` | NO | the authored prompt (non-empty validated at the API/contract boundary) |
| `status` | `TEXT` | NO | one of the nine `RUN_STATUSES` (CHECK below) |
| `created_at` | `TIMESTAMPTZ` | NO | row creation, set by the caller (domain `now`) |
| `started_at` | `TIMESTAMPTZ` | YES | first entry into a live state; NULL for `waiting` and a run cancelled straight from it |
| `finished_at` | `TIMESTAMPTZ` | YES | terminal transition of a started run; NULL until then |
| `updated_at` | `TIMESTAMPTZ` | NO | last transition instant (backfilled from `created_at` for legacy rows) |

All timestamps are `TIMESTAMPTZ`; the repository projects them to UTC ISO
strings with `to_char(... AT TIME ZONE 'UTC', …)` so the wire shape never depends
on the server time zone.

## Constraints

- `runs_pkey` — `PRIMARY KEY (id)`.
- `runs_status_check` — `CHECK (status IN ('waiting','starting','working',
  'needs-you','paused','interrupted','done','failed','cancelled'))`. Migration
  `0002` replaced the retired four-value check; a retired status (`queued`,
  `running`) or an unknown one is rejected with SQLSTATE `23514` naming this
  constraint (tested in `migrations-schema.test.ts` and the repository suite).
  **Changing the contract's `RUN_STATUSES` therefore REQUIRES a new migration:**
  the schema test parses `pg_get_constraintdef` and compares the checked set to
  `RUN_STATUSES` verbatim, so contract and migration drift hard-fails the suite
  before any deployment.
- `updated_at NOT NULL` — every row has a transition instant; an insert without
  it fails with `23502` on `updated_at`.
- `started_at`/`finished_at` are intentionally nullable: `waiting` rows have no
  start, and only a started run has an end (see `docs/domain/run-lifecycle.md`).

Deliberately NOT a DB constraint: `prompt <> ''` — the API/contract boundary
(`CreateRunInputSchema` / `Schema.NonEmptyString`) owns message validation; the
row check would only duplicate it and break legacy fixtures.

Also deliberately domain-only: bookend/status consistency (e.g. `status = 'done'`
must have `finished_at`, a `waiting` row must not have `started_at`) is enforced
by `transitionRun` in `@worca-next/domain` and its transition matrix, NOT by a
DB `CHECK`. The database only enforces the status vocabulary, `updated_at NOT
NULL`, and the column types; a row written around the repository could violate
the bookend invariants, which is an accepted boundary (all writes go through the
domain transitions — CAS and the API will keep it that way, T3.2).

## Indexes (migration `0003_runs_indexes`)

| index | columns | serves |
|---|---|---|
| `runs_status_created_at_idx` | `(status, created_at)` | per-status listing (`GET /runs?status=…`), **the already-planned T3.2 endpoint** (committed in `docs/plan/TICKETS.md`): equality on the leading `status`, then newest-first `created_at`. One btree also serves `ORDER BY created_at DESC` backwards, so no second index for the filtered path. Forward-looking by one planned ticket, not speculative: the query and its shape are committed. |
| `runs_created_at_idx` | `(created_at)` | the unfiltered list (`RunsRepository.list`, `ORDER BY created_at DESC, id COLLATE "C" DESC`). The composite cannot serve it: `status` leads that index, so the planner cannot use it for a global time order. |

No index on `updated_at`, `started_at` or `finished_at`: no planned query reads
them yet (unlike `(status, created_at)`, which serves the committed T3.2 list).
Add an index together with the query that needs it (resume sweeps, analytics)
rather than speculatively — each index costs writes and vacuum.

Both indexes use the default btree and `CREATE INDEX IF NOT EXISTS`, so
`0003` is idempotent on PGlite and PostgreSQL alike; they are created on a fresh
database and on top of an existing `0002` one, and re-applying the migration is a
no-op (all covered by `migrations-schema.test.ts`).

**Startup cost assumption:** `CREATE INDEX` is not `CONCURRENTLY` — on a
populated `runs` table it takes a `SHARE` lock (reads proceed, writes wait) for
the duration of the build. Migrations run at supervisor startup against the
local `runs` table, which is single-user and bounded in size, so the lock is
negligible. If the table ever grows beyond that assumption, index creation has
to move out-of-band (`CONCURRENTLY`) instead of running in the startup
migration; the migrations are plain Effects, so nothing blocks that path.

## Query paths

- `RunsRepository.findById` — primary-key lookup (no new index needed).
- `RunsRepository.list` — `ORDER BY created_at DESC, id COLLATE "C" DESC`
  (locale-independent deterministic ties, mirrored by the in-memory comparator)
  → `runs_created_at_idx`.
- T3.2's `GET /runs` list will filter `status` and order `created_at DESC` →
  `runs_status_created_at_idx`.

## Migration history

| migration | what it does |
|---|---|
| `0001_create_runs` | table, four-status check, `created_at TIMESTAMPTZ NOT NULL` |
| `0002_run_lifecycle` | drops the old check, rewrites `queued`→`waiting` / `running`→`working`, adds the three bookend columns, backfills them, `updated_at SET NOT NULL`, adds the nine-status check |
| `0003_runs_indexes` | adds `runs_status_created_at_idx` and `runs_created_at_idx` (idempotent) |

## Workflow-run activation (migration `0009_workflow_runs`, T5.5a)

Additive nullable columns for a run started from a workflow:

| column | type | meaning |
|---|---|---|
| `project_id` | `TEXT` | project provenance, **no FK** (D-M2-7; deletion rules later) |
| `workflow_id` | `TEXT` | source workflow provenance, **no FK** (D-M2-7) |
| `graph_snapshot` | `JSONB` | canonical `GraphTemplate` frozen at create; **never updated** |
| `workdir_path` | `TEXT` | DB-internal worktree/copy path (T5.6), never on the wire |
| `graph_snapshot_hash` | `TEXT` | sha256 of the canonical snapshot JSON (column existed in `0006`) |

Prompt-only/M1 rows keep all four NULL. The snapshot is written in the same
transaction as the start command (`createWithRun`, T5.1b-2); JSONB is bound as
canonical JSON TEXT + `::jsonb` (dual-db), and the hash is the immutable plan id.
