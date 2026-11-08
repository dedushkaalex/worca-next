# `projects` schema (migration 0004)

The persisted project row: the domain entity from
`packages/domain/src/projects/project.ts` as produced by `newProject` (see
`docs/domain/project-policy.md` for the name/path rules). Migrations are
id-keyed effects in `packages/db/src/migrations.ts`; `0001`–`0003` are the runs
history, `0004` creates this table.

`project_config` is **not** part of this migration: the ticket's database scope is
split, with `project_config` deliberately deferred to a separate pass
(`docs/modernization/CONTRACTS.md:159` — the `settings.json` / `project_config`
schema needs its own normalization pass). Nothing from that table's scope is
silently dropped; the split is recorded in `docs/plan/TICKETS.md` (T2.2).


The applied-set invariant (exact-prefix, fail-closed startup check) is
documented in [migrations.md](./migrations.md).

## Columns

| column | type | null | meaning |
|---|---|---|---|
| `id` | `UUID` | NO | branded `ProjectId` (UUID string), primary key |
| `name` | `TEXT` | NO | display label; stored form is the contract's `ProjectNameSchema` (1–80 code points) and the canonical (trimmed) domain name |
| `workspace_path` | `TEXT` | NO | stored form is the contract's `WorkspacePathSchema` (1–4096 code points) and the canonical domain path (absolute, forward-slash canonical, no `..`) |
| `created_at` | `TIMESTAMPTZ` | NO | row creation instant (the domain's injected `now`) |
| `updated_at` | `TIMESTAMPTZ` | NO | last modification instant; the current repository has no update path, so insert writes `created_at` here (the first update ticket changes both together) |

Timestamps are `TIMESTAMPTZ`; the repository projects them to UTC ISO strings
with `to_char(... AT TIME ZONE 'UTC', …)`, so the wire shape never depends on the
server time zone (same convention as `runs`).

## Constraints

- `projects_pkey` — `PRIMARY KEY (id)`. The contract's `ProjectId` is a UUID, so
  the column is `UUID` and a malformed id fails at insert with SQLSTATE `22P02`
  (tested). A duplicate id fails with `23505` naming `projects_pkey`.
- `projects_workspace_path_key` — `UNIQUE (workspace_path)`. The canonical path
  is a project's identity anchor: one canonical path is one row, matching the
  legacy registry (keyed by the path) and preventing two rows that configure the
  same canonical directory. This is a **lexical** guarantee: Windows case
  variants (`C:/Repo` vs `c:/repo`) and symlink aliases can still name the same
  physical folder — resolving those needs the filesystem layer, not SQL. A
  duplicate path fails with SQLSTATE `23505` naming this constraint (asserted in
  `migrations-schema.test.ts` and the repository suite).
- `created_at`/`updated_at` `NOT NULL` — every row has both instants; an insert
  without `updated_at` fails with `23502` on `updated_at`.
- Deliberately NOT unique: `name`. A name is a display label, not identity; the
  legacy API enforced a case-insensitive duplicate-name guard as a product rule.
  If the product wants labels unique, that belongs to the T3.3 API contract
  (case-insensitive uniqueness needs a lower() expression index or CITEXT, which
  is a product decision, not a data shape).
- Deliberately no CHECKs for name/path length, shape or controls: the domain
  policy (`newProject` → `validateProjectName`/`normalizeWorkspacePath`) is the
  authority, the same boundary split as `runs.prompt`. The DB enforces types,
  uniqueness and NOT NULL only; the repository re-applies the contract schemas
  and the domain canonical form on read (below), so a row written around the
  domain is rejected as a mapped error on read.

`CREATE TABLE IF NOT EXISTS` records 0004 as applied even if a wrong-shape
`projects` table already existed (the 0001 precedent). That is acceptable for a
table the migrator itself creates on every database; an externally pre-created
wrong-shape table is out of scope here and belongs to the applied-set /
migration-version follow-up (T2.6). `CREATE INDEX IF NOT EXISTS` has the same
property for `projects_created_at_id_idx`.

## Indexes

| index | columns | serves |
|---|---|---|
| `projects_pkey` | `(id)` | `findById`, `delete` |
| `projects_workspace_path_key` | `(workspace_path)` | the UNIQUE constraint; a by-path lookup if T3.3 adds one |
| `projects_created_at_id_idx` | `(created_at, id)` | the `created_at DESC` prefix of `ProjectsRepository.list`; a btree scans backwards for that order, and the `id::text COLLATE "C"` tie-break is a small sort within equal timestamps (the plain `id` btree key cannot serve that expression) |

The list SQL spells the tie-break as `id::text COLLATE "C" DESC` (the memory
layer compares code units) — canonical lowercase UUID text order is identical to
`uuid` order, and `PROJECT_ID_RE` fixes the lowercase form, so the two
implementations agree without depending on database locale. The table is new and
small (migrations run at startup against the local store), so plain
`CREATE INDEX` is enough; `CONCURRENTLY` is not needed (see the note on migration
`0003` for the general rule).

## Repository contract (`ProjectsRepository`)

| method | error channel | semantics |
|---|---|---|
| `insert(project)` | `MappedSqlError` | writes one row; `updated_at = created_at` (no update path yet). Duplicate `id` → `UniqueViolationError` (`23505`, `projects_pkey`); duplicate canonical path → `UniqueViolationError` (`23505`, `projects_workspace_path_key`). The memory layer mirrors the PRIMARY-KEY duplicate; the path UNIQUE stays a database fact |
| `findById(id)` | `MappedSqlError` | `Option.none` for a missing row (never `undefined`, never an error). A row is decoded through the contract `ProjectNameSchema`/`WorkspacePathSchema` **and** re-checked against the domain canonical form (trimmed name, canonical path): a row written around the domain surfaces as `UnexpectedSqlError`, never as a fiber defect and never as a "valid" `Project` |
| `list` | `MappedSqlError` | newest-first: `created_at DESC`, `id::text COLLATE "C" DESC` (memory layer uses the same comparator). Every row is decoded, so one stored-form-violating row fails the whole listing with `UnexpectedSqlError` (rows are not skipped) |
| `delete(id)` | `MappedSqlError` | idempotent for a well-formed UUID: deleting a missing project is not an error; a malformed id is still a `22P02` `UnexpectedSqlError` |

Both implementations (`layer` and `layerMemory`) share the ordering and
duplicate-id contract; the memory layer mirrors CRUD semantics without SQL (as
the runs memory layer does).

## Evidence

- `packages/db/src/__tests__/migrations-schema.test.ts` — columns/types/NOT NULL,
  named constraints and indexes, 23505 duplicate path, 23502 `updated_at`,
  22P02 malformed UUID, fresh 0001→0004 and upgrade 0003→0004 (runs rows kept),
  0004 idempotency.
- `packages/db/src/__tests__/projects-repository.test.ts` — round-trip and
  `updated_at = created_at`, `Option.none`, ordering on SQL and memory, duplicate
  path and duplicate id (`projects_pkey`) mapping, stored-form decode rejections
  (oversized/blank name, relative/traversal/oversized path), delete idempotence.
