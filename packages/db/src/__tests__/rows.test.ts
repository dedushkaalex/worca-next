import { Effect } from "effect"
import {
  ConnectionError,
  ConstraintError,
  SqlError,
  UniqueViolation,
  UnknownError,
} from "effect/sql/SqlError"
import type { Row } from "effect/sql/SqlConnection"
import { describe, expect, it } from "vitest"
import {
  CheckViolationError,
  ConnectionFailureError,
  columnList,
  ForeignKeyViolationError,
  mapSqlError,
  NotNullViolationError,
  quoteIdentifier,
  requireRow,
  RowNotFoundError,
  sqlStateOf,
  UnexpectedSqlError,
  UniqueViolationError,
} from "../rows.ts"
import { RUN_FIELDS, RUN_TIMESTAMP_COLUMNS } from "../runs-row.ts"

const fakeSqlError = (cause: unknown, message = "boom"): SqlError =>
  new SqlError({ reason: new UnknownError({ cause, message }) })

const sqlStateFailure = (code: string, extra: Record<string, unknown> = {}): SqlError =>
  fakeSqlError({ code, ...extra })

describe("requireRow", () => {
  it("returns the first row", () => {
    const row: Row = { id: "r1" }
    const found = Effect.runSync(requireRow([row], "runs"))

    expect(found).toBe(row)
  })

  it("fails with RowNotFoundError when there is no row", () => {
    const failure = Effect.flip(requireRow([], "runs"))
    const error = Effect.runSync(failure)

    expect(error).toBeInstanceOf(RowNotFoundError)
    expect(error.table).toBe("runs")
  })
})

describe("columnList / single-source INSERT", () => {
  it("derives the SELECT list from the row schema, in schema order", () => {
    expect(columnList(RUN_FIELDS)).toBe(
      '"id", "prompt", "status", "created_at", "started_at", "finished_at", "updated_at"',
    )
  })

  it("renders projections through the optional renderer and quotes identifiers", () => {
    const renderer = (column: string): string =>
      column === "created_at" ? `to_char(${column}) AS ${column}` : quoteIdentifier(column)
    const fields = { id: RUN_FIELDS.id, created_at: RUN_FIELDS.created_at }

    expect(columnList(fields, renderer)).toBe('"id", to_char(created_at) AS created_at')
    expect(quoteIdentifier('odd "name"')).toBe('"odd ""name"""')
  })
})

describe("runs row schema", () => {
  it("pins the explicit timestamp projection set", () => {
    expect(RUN_TIMESTAMP_COLUMNS).toEqual(["created_at", "started_at", "finished_at", "updated_at"])
  })
})

describe("sqlStateOf / mapSqlError", () => {
  it("reads the SQLSTATE from the driver cause", () => {
    const known = sqlStateOf(sqlStateFailure("23505"))
    const missing = sqlStateOf(fakeSqlError(new Error("no code")))

    expect(known).toBe("23505")
    expect(missing).toBeUndefined()
  })

  it("maps the four integrity SQLSTATEs to their typed errors", () => {
    const unique = mapSqlError(sqlStateFailure("23505", { constraint: "runs_pkey" }))

    expect(unique).toBeInstanceOf(UniqueViolationError)
    expect(unique).toMatchObject({ sqlState: "23505", constraint: "runs_pkey" })

    const notNull = mapSqlError(sqlStateFailure("23502", { column: "updated_at" }))

    expect(notNull).toBeInstanceOf(NotNullViolationError)
    expect(notNull).toMatchObject({ sqlState: "23502", column: "updated_at" })

    const check = mapSqlError(sqlStateFailure("23514", { constraint: "runs_status_check" }))

    expect(check).toBeInstanceOf(CheckViolationError)
    expect(check).toMatchObject({ sqlState: "23514", constraint: "runs_status_check" })

    const foreignKey = mapSqlError(sqlStateFailure("23503", { table: "runs" }))

    expect(foreignKey).toBeInstanceOf(ForeignKeyViolationError)
    expect(foreignKey).toMatchObject({ sqlState: "23503", table: "runs" })
  })

  it("keeps an unknown SQLSTATE, the driver message and the driver cause", () => {
    const driverCause = { code: "42P01", message: 'relation "nope" does not exist' }
    const unexpected = mapSqlError(fakeSqlError(driverCause, "Failed to execute statement"))

    expect(unexpected).toBeInstanceOf(UnexpectedSqlError)
    expect(unexpected).toMatchObject({
      sqlState: "42P01",
      message: 'relation "nope" does not exist',
    })

    if (unexpected instanceof UnexpectedSqlError) {
      expect(unexpected.driverCause).toBe(driverCause)
    }

    const unknown = mapSqlError(fakeSqlError(undefined, "no diagnostics"))

    expect(unknown).toBeInstanceOf(UnexpectedSqlError)

    if (unknown instanceof UnexpectedSqlError) {
      expect(unknown.sqlState).toBeUndefined()
    }

    expect(unknown.message).toBe("no diagnostics")
  })

  it("maps connection failures distinctly and preserves their cause", () => {
    const cause = { code: "08006", message: "connection lost" }
    const failure = mapSqlError(fakeSqlError(cause, "Failed to execute statement"))

    expect(failure).toBeInstanceOf(ConnectionFailureError)
    expect(failure).toMatchObject({ sqlState: "08006", message: "connection lost" })

    if (failure instanceof ConnectionFailureError) {
      expect(failure.driverCause).toBe(cause)
    }

    const connectionReason = new ConnectionError({ cause: new Error("refused") })
    const classified = mapSqlError(new SqlError({ reason: connectionReason }))

    expect(classified).toBeInstanceOf(ConnectionFailureError)
    expect(classified).toMatchObject({ sqlState: "08006" })
  })

  it("falls back to the Effect reason classification when no code is exposed", () => {
    const uniqueReason = new UniqueViolation({ cause: new Error("x"), constraint: "runs_pkey" })
    const constraintReason = new ConstraintError({ cause: new Error("x") })

    const unique = mapSqlError(new SqlError({ reason: uniqueReason }))
    const ambiguous = mapSqlError(new SqlError({ reason: constraintReason }))

    expect(unique).toBeInstanceOf(UniqueViolationError)
    expect(unique).toMatchObject({ sqlState: "23505", constraint: "runs_pkey" })
    // A code-less ConstraintError cannot distinguish NOT NULL/FK/CHECK.
    expect(ambiguous).toBeInstanceOf(UnexpectedSqlError)
  })
})
