# `workflows` schema (migration 0005)

The persisted workflow row: a project-scoped, named graph document. Migrations
are id-keyed effects in `packages/db/src/migrations.ts`; `0001`–`0003` are the
runs history, `0004` creates `projects`, `0005` creates this table.

## Columns

| column | type | null | meaning |
|---|---|---|---|
| `id` | `UUID` | NO | workflow id (UUID), primary key |
| `project_id` | `UUID` | NO | owning project; `REFERENCES projects(id) ON DELETE CASCADE` |
| `name` | `TEXT` | NO | workflow label, unique **inside** the project |
| `graph` | `JSONB` | NO | the validated `GraphTemplate` (v2) in its canonical JSON form |
| `created_at` | `TIMESTAMPTZ` | NO | row creation (the caller's injected `now`) |
| `updated_at` | `TIMESTAMPTZ` | NO | last modification instant (update sets it explicitly) |

Timestamps are `TIMESTAMPTZ`; the repository projects them to UTC ISO strings
with `to_char(... AT TIME ZONE 'UTC', …)`, so the wire shape never depends on the
server time zone (same convention as `runs`/`projects`).

## Why `graph` is JSONB

The graph is one contract document (`GraphTemplateSchema`,
`packages/contracts/src/graph.ts`): nodes/wires with per-node/per-wire `config`
records and a sparse `sessions` settings map whose unknown keys the writer must
keep (V17 warns, never strips). Modelling that as relational tables would
duplicate the contract vocabulary in DDL, drift on every graph-field change and
still need a JSON escape hatch for config. JSONB keeps the **validated** document
in one column and lets the contract stay the single source.

The repository is the **shape** boundary: on write it decodes via
`GraphTemplateSchema` and stores `encodeWorkflowTemplate`'s canonical JSON (sorted
`sessions` keys, `undefined` dropped, node/wire order untouched); a malformed
document is the typed `InvalidWorkflowInputError(kind: "graph")` (never a throw
inside SQL encoding). Semantic validation (`validateGraph`: cycles, reachability,
config rules) is the application's/validator's job and runs before a save — the
DB stores any shape-valid template; T3.4 wires the 422 path. On read the row
schema decodes the JSONB back into `GraphTemplate` and re-canonicalises it, so
both layers return the same canonical document; a shape violation is the mapped
`UnexpectedSqlError` (`decodeRowEffect`), not a fiber defect.

## Constraints

- `workflows_pkey` — `PRIMARY KEY (id)`. A duplicate id fails with `23505`.
- `workflows_project_id_fkey` — `FOREIGN KEY (project_id) REFERENCES
  projects(id) ON DELETE CASCADE`. Workflows are project-scoped content: a
  workflow has no meaning outside its project (the legacy registry keyed them
  under the project), so deleting a project deletes its workflows in one step
  instead of leaving orphans or forcing the API into a two-step dance. An insert
  with an unknown project fails with `23503`.
- `workflows_project_name_key` — `UNIQUE (project_id, name)`. A workflow name
  identifies the graph **inside its project** (the API lists by project); a
  duplicate name in one project is an ambiguity the product cannot resolve, so
  the DB rejects it (`23505`). Names are not globally unique: two projects may
  both have a "release" workflow.
- `created_at`/`updated_at` `NOT NULL`: every row has both instants.
- `workflows_name_not_empty` — `CHECK (name <> '')`: the row schema's
  `NonEmptyString` is enforced on write by the repository (typed
  `InvalidWorkflowInputError(kind: "name")`) and this CHECK is the DB backstop,
  so the repository cannot write a row its own read schema rejects. Label length
  and format stay the API/domain rules (the same split as `runs.prompt`).
- `workflows_times_ordered` — `CHECK (updated_at >= created_at)`: a row never
  claims to have been modified before it existed. Insert validates the order
  pre-write on both layers; `memoryUpdate` compares against the stored row's
  `created_at`, while the SQL `UPDATE` leaves that baseline to this CHECK and
  maps the violation back to the same typed `kind: "times"` error
  (`mapWorkflowSqlError`). Monotonicity relative to the previous `updated_at`
  (If-Match / CAS) is T3.4's work, not a DB invariant here.

## Index

`workflows_project_created_id_idx` — `(project_id, created_at, id)`.

The only list path is per-project newest-first with an id tie-break:
`WHERE project_id = $1 ORDER BY created_at DESC, id::text COLLATE "C" DESC`.
The equality on `project_id` plus the `created_at` ordering is the index prefix
(a btree scans backwards for `DESC`). The `id` tie-break is expressed as
`id::text COLLATE "C"` (uuid vs text ordering), so it cannot be read from the
index column itself: it is a small sort localized to one `created_at` value by
the prefix, not an index-ordered column. The unique constraint's index serves
`(project_id, name)` lookups (the future "by name" endpoint); there is no global
`created_at` list, so no second index. Like `0003`/`0004`, `CREATE INDEX`
is not `CONCURRENTLY`: migrations run at startup against the local, single-user,
bounded table (see the `0003` note).

## Repository contract (`WorkflowsRepository`)

- `insert(draft)` / `update(draft)` — validate name/times/graph (typed
  `InvalidWorkflowInputError` with `kind`), write the canonical JSONB. `update`
  changes only `name`/`graph`/`updated_at` (identity columns `created_at`/
  `project_id` stay; a draft carrying different values cannot move or re-date the
  row) and fails with `RowNotFoundError` if the id is missing (unlike `delete`,
  which is idempotent).
- `findById` — `Option.none` when missing (absence is a normal outcome).
- `listByProject(projectId)` — the ordering contract above.
- Error channel: `MappedSqlError` (T2.5 helpers: FK `23503`, unique `23505`, row
  decode → `UnexpectedSqlError`), plus `RowNotFoundError` and
  `InvalidWorkflowInputError`.
- `layerMemory` mirrors the ordering, primary-key and per-project name
  uniqueness contracts, the same write validations and the canonical graph for
  HTTP/CLI tests; the FK/cascade and JSONB storage stay database facts
  (integration tests cover them on PGlite).

## Migration history

| migration | what it does |
|---|---|
| `0001_create_runs` … `0004_create_projects` | runs history + projects table |
| `0005_create_workflows` | workflows table, FK cascade, per-project unique name, list index |

Fresh `0001→0005` and `0004→0005` upgrade (existing projects preserved) are
covered by `migrations-workflows.test.ts`; the repository/constraint behaviour
by `workflows-repository.test.ts`, the SQL+memory ordering contract by
`workflows-ordering.test.ts`, the memory-parity claims by
`workflows-memory.test.ts`, and the time-ordering mapping by
`workflows-time.test.ts`.
