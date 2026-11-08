# `projects` schema (migration 0004)

The persisted project row: the domain entity from
`packages/domain/src/projects/project.ts` as produced by `newProject` (see
`docs/domain/project-policy.md` for the name/path rules). Migrations are
id-keyed effects in `packages/db/src/migrations.ts`; `0001`–`0003` are the runs
history, `0004` creates this table.

## Columns

| column | type | null | meaning |
|---|---|---|---|
| `id` | `UUID` | NO | branded `ProjectId` (UUID string), primary key |
| `name` | `TEXT` | NO | display label, normalized by the domain policy (trimmed, 1–80 code points, no separators/controls) |
| `workspace_path` | `TEXT` | NO | canonical workspace path from the domain policy (absolute, forward-slash canonical, no `..`) |
| `created_at` | `TIMESTAMPTZ` | NO | row creation instant (the domain's injected `now`) |
| `updated_at` | `TIMESTAMPTZ` | NO | last modification instant; the current repository has no update path, so insert writes `created_at` here (the first update ticket changes both together) |

Timestamps are `TIMESTAMPTZ`; the repository projects them to UTC ISO strings
with `to_char(... AT TIME ZONE 'UTC', …)`, so the wire shape never depends on the
server time zone (same convention as `runs`).

## Constraints

- `projects_pkey` — `PRIMARY KEY (id)`. The contract's `ProjectId` is a UUID, so
  the column is `UUID` and a malformed id fails at insert with SQLSTATE `22P02`
  (tested).
- `projects_workspace_path_key` — `UNIQUE (workspace_path)`. The canonical path
  is a project's identity anchor: one folder is one project, matching the legacy
  registry (keyed by the path) and preventing two rows that configure the same
  directory. A duplicate fails with SQLSTATE `23505` naming this constraint
  (asserted in `migrations-schema.test.ts` and the repository suite).
- `created_at`/`updated_at` `NOT NULL` — every row has both instants; an insert
  without `updated_at` fails with `23502` on `updated_at`.
- Deliberately NOT unique: `name`. A name is a display label, not identity; the
  legacy API enforced a case-insensitive duplicate-name guard as a product rule.
  If the product wants labels unique, that belongs to the T3.3 API contract (Case-
  insensitive uniqueness needs a lower() expression index or CITEXT, which is a
  product decision, not a data shape).
- Deliberately no CHECKs for name/path length, shape or controls: the domain
  policy (`newProject` → `validateProjectName`/`normalizeWorkspacePath`) is the
  authority, the same boundary split as `runs.prompt`. The DB enforces types,
  uniqueness and NOT NULL only.

## Indexes (migration `0004_create_projects`)

| index | columns | serves |
|---|---|---|
| `projects_pkey` | `(id)` | `findById`, `delete` |
| `projects_workspace_path_key` | `(workspace_path)` | the UNIQUE constraint; a by-path lookup if T3.3 adds one |
| `projects_created_at_id_idx` | `(created_at, id)` | `ProjectsRepository.list`: `ORDER BY created_at DESC, id DESC` exactly; a btree scans backwards for the DESC order |

The table is new and small (migrations run at startup against the local store),
so plain `CREATE INDEX` is enough; `CONCURRENTLY` is not needed (see the note on
migration `0003` for the general rule).

## Repository contract (`ProjectsRepository`)

| method | error channel | semantics |
|---|---|---|
| `insert(project)` | `MappedSqlError` | writes one row; `updated_at = created_at` (no update path yet); duplicate path → `UniqueViolationError` (`23505`, `projects_workspace_path_key`) |
| `findById(id)` | `MappedSqlError` | `Option.none` for a missing row (never `undefined`, never an error); a shape-violating row decodes through the non-throwing path and surfaces as `UnexpectedSqlError`, never a fiber defect |
| `list` | `MappedSqlError` | newest-first: `created_at DESC, id DESC` (memory layer uses the same comparator); every row is decoded, so one shape-violating row fails the whole listing with `UnexpectedSqlError` (rows are not skipped) |
| `delete(id)` | `MappedSqlError` | idempotent: deleting a missing project is not an error |

Both implementations (`layer` and `layerMemory`) share the ordering contract;
only the SQL layer enforces the UNIQUE constraint (the memory layer mirrors the
ordering/CRUD semantics, as the runs memory layer does).
