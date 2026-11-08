# Persistence helpers (`packages/db/src/rows.ts`)

One small home for the plumbing every repository needs, so each next schema
reuses the same primitives instead of growing another hand-copied column list or
an ad-hoc SQLSTATE branch. **T2.2 (`projects`) now uses them too**, together with
the runs repository: `selectColumnsOf` + `insertRecordOf` derive the SELECT and
INSERT shapes from the row `*_FIELDS` map, explicit timestamp tuples drive the ISO
projections, and both repositories decode rows through the same non-throwing
`decodeRowEffect` (a shape violation becomes a mapped `UnexpectedSqlError`, never
a fiber defect). The helpers stay module-internal (`packages/db/src`); only the
repositories (`RunsRepository`, `ProjectsRepository`) are part of the package's
public surface — row schemas are deliberately not exported (same as
`runs-row.ts`).

## `requireRow(rows, table)`

`Effect<Row, RowNotFoundError>` — the first row or a typed `RowNotFoundError`
(which table, no silent `undefined`). For paths where a missing row is an error
(`UPDATE … RETURNING`, `INSERT … RETURNING`). It returns the first row and does
not reject multi-row results, so a caller that needs exactly one checks the
count itself. Module-internal utility for T2.2+; `findById` keeps `Option`
because absence of a run is a normal outcome there.

## One column source: `columnList` + `sql.insert`

`RUN_FIELDS` in `runs-row.ts` is the single source of the runs column set/order.

- `columnList(fields, render?)` builds the SELECT list: quoted identifiers, an
  optional per-column projection renderer (`to_char(created_at AT TIME ZONE
  'UTC', …) AS created_at`), schema order.
- The INSERT side derives **both columns and values from the same record**: the
  repository builds one value per `RUN_FIELDS` key through an exhaustive
  `valueOf` (a new field fails typecheck until mapped) and lets
  `sql.insert(record)` generate the column list, placeholders and bound values
  together. A reordered/re-serialized field map cannot mispair columns and
  values, and a raw-row test asserts each column by name after insert.
- `RUN_TIMESTAMP_COLUMNS` is an explicit, `satisfies`-checked tuple of
  `RUN_FIELDS` keys used for the ISO projection — no `_at` naming heuristic, so
  a non-timestamp `*_at` or a timestamp without that suffix cannot be
  misprojected.
- `selectColumnsOf(fields, timestampColumns)` and
  `insertRecordOf(fields, valueOf)` are the shared form of that split; both
  repositories use them (projects: `PROJECT_FIELDS`/`PROJECT_TIMESTAMP_COLUMNS`).
- `decodeRowEffect(schema, row, context)` decodes a row in the Effect error
  channel (`UnexpectedSqlError`), so one malformed row cannot abort a list as a
  defect; projects additionally re-checks the stored form through the domain
  policy (canonical name/path).

## SQLSTATE mapping: `sqlStateOf` / `mapSqlError`

`sqlFailureOf(error)` reads the driver's diagnostics from the `SqlError` cause:
`code`, `constraint`, `column`, `table`, and the **driver's own message**
(`cause.message`, falling back to the wrapper message). Effect SQL's reason
classification fills gaps only where unambiguous: `UniqueViolation` synthesizes
`23505` (with the reason's `constraint`), `ConnectionError` synthesizes
`08006`. A code-less `ConstraintError` cannot distinguish NOT NULL/FK/CHECK and
stays untyped.

`mapSqlError(error)` returns a closed `MappedSqlError` union of
`Schema.TaggedError`s:

| code | error | fields |
|---|---|---|
| `23505` unique_violation | `UniqueViolationError` | sqlState, constraint?, column?, table?, driver message |
| `23502` not_null_violation | `NotNullViolationError` | same |
| `23514` check_violation | `CheckViolationError` | same |
| `23503` foreign_key_violation | `ForeignKeyViolationError` | same |
| class `08` / connection reason | `ConnectionFailureError` | sqlState?, driver message, raw `driverCause` |
| anything else / none | `UnexpectedSqlError` | sqlState?, driver message, raw `driverCause` |

`RunsRepository.insert/findById/list` expose `Effect<…, MappedSqlError>`.

## Error layering (current contract)

The API edge (`apps/server/src/handlers.ts`) still treats storage failures as
defects (`asDefect` → `orDie`), so **today every DB failure is a 500**. The
typed seam deliberately distinguishes `ConnectionFailureError` from
constraint/unexpected errors so a later ticket can retry infra or map
`UniqueViolationError` to 409/422; until then, callers should not assume a
non-500 status.

## Evidence

- `packages/db/src/__tests__/rows.test.ts` — `requireRow` present/absent; SELECT
  list (schema order, projections, quoting); timestamp set pinned;
  `mapSqlError` for the four integrity SQLSTATEs, a real unknown code with the
  **driver message and raw cause**, connection failures (code and reason
  fallback), and the reason fallbacks.
- `packages/db/src/__tests__/projects-repository.test.ts` — the same helpers on
  the projects schema: round-trip, Option, ordering, duplicate `projects_pkey`,
  stored-form decode rejections (non-canonical/oversized rows).
- `packages/db/src/__tests__/runs-repository.test.ts` — PGlite integration:
  duplicate `insert` → `UniqueViolationError` (`23505`, `runs_pkey`);
  `SELECT 1/0` → `UnexpectedSqlError` (`22012`, "division by zero" from the
  driver); CHECK/NOT NULL failures mapped through the same `mapSqlError`
  (unreachable through the typed `Run`, which cannot express them); raw-row
  insert alignment by column name; existing ordering/memory contract tests.
