# Persistence helpers (`packages/db/src/rows.ts`)

One small home for the plumbing every repository needs, so the next schema
(T2.2 projects) reuses the same primitives instead of growing another
hand-copied column list or an ad-hoc SQLSTATE branch. The runs repository was
refactored onto them with **no behavioural change**: same SQL, same ordering
contract, only the error channel is typed now.

## `requireRow(rows, table)`

`Effect<Row, RowNotFoundError>` — the first row or a typed `RowNotFoundError`
(which table, no silent `undefined`). Use it where a missing row is an error
(`UPDATE … RETURNING`, `INSERT … RETURNING`). It returns the first row and does
not reject multi-row results, so a caller that needs exactly one checks the
count itself.

Not used by `findById`: absence of a run there is a normal outcome, so it stays
`Option.Option<Run>` (`Option.fromUndefinedOr(rows[0])`). The typed error is for
callers that genuinely require a row.

## `columnList(fields, render?)` / `insertColumns(fields)`

Both derive from **one source**: the row-schema field map (`RUN_FIELDS` in
`runs-row.ts`; the `RunRow` Schema.Class is built from the same object). Column
order is the schema's order, so a SELECT and its INSERT cannot drift:

- `columnList(RUN_FIELDS)` → `"id", "prompt", "status", "created_at", …`
  (quoted identifiers; `quoteIdentifier` doubles embedded `"`).
- the optional `render(column)` turns a column into a projection — the runs
  repository uses it for `to_char(created_at AT TIME ZONE 'UTC', …) AS created_at`;
  the timestamp set itself derives from `RUN_TIMESTAMP_FIELDS`, which is computed
  from `RUN_FIELDS` (`_at` convention), so a new timestamp column cannot be
  projected as raw driver text by accident.
- `insertColumns(RUN_FIELDS)` is the explicit INSERT column list from the same
  source. The runs repository does not need it: it builds one value per
  `RUN_FIELDS` key through an exhaustive `valueOf` (a new column fails typecheck
  until mapped) and lets `sql.insert(record)` derive the INSERT columns,
  placeholders and bound values together — so columns and VALUES cannot drift.

## SQLSTATE mapping: `sqlStateOf` / `mapSqlError`

`sqlStateOf(error)` reads the driver's `code` from the `SqlError` cause (and
falls back to Effect SQL's reason classification when the driver did not expose
a code: `UniqueViolation` → `23505` (with the reason's `constraint`). A code-less
`ConstraintError` cannot distinguish NOT NULL/FK/CHECK, so it stays
`UnexpectedSqlError` instead of being mis-typed as a CHECK violation).

`mapSqlError(error)` returns a closed `MappedSqlError` union of
`Schema.TaggedError`s:

| SQLSTATE | error | carries |
|---|---|---|
| `23505` unique_violation | `UniqueViolationError` | `sqlState`, `constraint`, `column?`, `table?`, `message` |
| `23502` not_null_violation | `NotNullViolationError` | same |
| `23514` check_violation | `CheckViolationError` | same |
| `23503` foreign_key_violation | `ForeignKeyViolationError` | same |
| anything else | `UnexpectedSqlError` | `sqlState?` (preserved), `message` |

Repositories expose it directly: `RunsRepository.insert`/`findById`/`list` have
`Effect<…, MappedSqlError>`. The API edge still treats storage failures as
defects (`asDefect` → `orDie`), so this is a typed seam, not a new HTTP contract;
a later ticket can map `UniqueViolationError` to 409 without another SQL layer.

## Evidence

- `packages/db/src/__tests__/rows.test.ts` — unit coverage for `requireRow`
  (present/absent), both column lists (schema order, projections, quoting) and
  `mapSqlError` (all four SQLSTATEs, unknown code, no code, reason fallback).
- `packages/db/src/__tests__/runs-repository.test.ts` — PGlite integration: a
  duplicate `insert` maps to `UniqueViolationError` (`23505`, `runs_pkey`);
  raw CHECK/NOT NULL inserts mapped through `mapSqlError` yield
  `CheckViolationError` (`23514`, `runs_status_check`) and
  `NotNullViolationError` (`23502`, `updated_at`).
