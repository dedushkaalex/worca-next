/* eslint-disable max-classes-per-file -- one persistence module owns the SQL error vocabulary and its tagged classes */
import { Effect, Predicate, Schema } from "effect"
import { UniqueViolation } from "effect/sql/SqlError"
import type { SqlError, SqlErrorReason } from "effect/sql/SqlError"
import type { Row } from "effect/sql/SqlConnection"

/** SQLSTATE codes this layer gives typed errors to (PostgreSQL class 23:
 *  integrity constraint violations). */
export const UNIQUE_VIOLATION = "23505"
export const NOT_NULL_VIOLATION = "23502"
export const CHECK_VIOLATION = "23514"
export const FOREIGN_KEY_VIOLATION = "23503"

/** The fact set of one SQL failure, read from the driver's diagnostic cause. */
export interface SqlFailure {
  readonly sqlState: string | undefined
  readonly constraint: string | undefined
  readonly column: string | undefined
  readonly table: string | undefined
  readonly message: string
}

const stringField = (source: Record<string, unknown>, key: string): string | undefined => {
  const value = source[key]

  return typeof value === "string" ? value : undefined
}

/** Effect SQL classifies unique violations into a typed reason; that is the
 *  ONLY unambiguous fallback when the driver exposes no SQLSTATE. A code-less
 *  `ConstraintError` cannot tell NOT NULL/FK/CHECK apart, so it stays
 *  `UnexpectedSqlError` rather than being mis-typed as a CHECK violation. */
const reasonConstraintOf = (reason: SqlErrorReason): string | undefined =>
  reason instanceof UniqueViolation ? reason.constraint : undefined

const reasonStateOf = (reason: SqlErrorReason): string | undefined =>
  reason instanceof UniqueViolation ? UNIQUE_VIOLATION : undefined

/** Read the SQLSTATE + constraint diagnostics out of an `SqlError`. */
export const sqlFailureOf = (error: SqlError): SqlFailure => {
  const cause = error.reason.cause
  const source = Predicate.isObject(cause) ? cause : {}
  const reasonState = reasonStateOf(error.reason)

  return {
    sqlState: stringField(source, "code") ?? reasonState,
    constraint: stringField(source, "constraint") ?? reasonConstraintOf(error.reason),
    column: stringField(source, "column"),
    table: stringField(source, "table"),
    message: error.message,
  }
}

/** The SQLSTATE of a failure, or `undefined` when the driver exposed none. */
export const sqlStateOf = (error: SqlError): string | undefined => sqlFailureOf(error).sqlState

/** The first row is missing: a lookup that requires a row never gets a silent
 *  `undefined`. A multi-row result yields its first row (callers that need
 *  exactly one check the count themselves). */
export class RowNotFoundError extends Schema.TaggedError<
  RowNotFoundError,
  { readonly brand: unique symbol }
>()("RowNotFoundError", {
  table: Schema.String,
}) {}

/** The first row as a typed error: a missing row is never a silent `undefined`. */
export const requireRow = (
  rows: readonly Row[],
  table: string,
): Effect.Effect<Row, RowNotFoundError> => {
  const row = rows[0]

  return row === undefined ? Effect.fail(new RowNotFoundError({ table })) : Effect.succeed(row)
}

/** Quote one SQL identifier (`"` doubled), so schema keys are safe to inline. */
export const quoteIdentifier = (name: string): string => `"${name.replaceAll('"', '""')}"`

/** Comma-separated column list derived from the row-schema field map. The
 *  optional renderer turns a column into a projection (e.g. timestamp casting);
 *  column order is the schema's order, so SELECT/INSERT stay single-source. */
export const columnList = (
  fields: Readonly<Record<string, unknown>>,
  render?: (column: string) => string,
): string =>
  Object.keys(fields)
    .map((column) => (render === undefined ? quoteIdentifier(column) : render(column)))
    .join(", ")

/** The INSERT column list of a row schema: same source and order as SELECT. */
export const insertColumns = (fields: Readonly<Record<string, unknown>>): string =>
  columnList(fields)

const detailsOf = (
  failure: SqlFailure,
  sqlState: string,
): {
  readonly sqlState: string
  readonly message: string
  readonly constraint?: string
  readonly column?: string
  readonly table?: string
} => ({
  sqlState,
  message: failure.message,
  ...(failure.constraint === undefined ? {} : { constraint: failure.constraint }),
  ...(failure.column === undefined ? {} : { column: failure.column }),
  ...(failure.table === undefined ? {} : { table: failure.table }),
})

const CONSTRAINED_FIELDS = {
  sqlState: Schema.String,
  message: Schema.String,
  constraint: Schema.optional(Schema.String),
  column: Schema.optional(Schema.String),
  table: Schema.optional(Schema.String),
} as const

/** `23505`: a unique constraint (often the primary key) rejected the write. */
export class UniqueViolationError extends Schema.TaggedError<
  UniqueViolationError,
  { readonly brand: unique symbol }
>()("UniqueViolationError", CONSTRAINED_FIELDS) {}

/** `23502`: a NOT NULL column had no value. */
export class NotNullViolationError extends Schema.TaggedError<
  NotNullViolationError,
  { readonly brand: unique symbol }
>()("NotNullViolationError", CONSTRAINED_FIELDS) {}

/** `23514`: a table CHECK (e.g. the run-status vocabulary) rejected the value. */
export class CheckViolationError extends Schema.TaggedError<
  CheckViolationError,
  { readonly brand: unique symbol }
>()("CheckViolationError", CONSTRAINED_FIELDS) {}

/** `23503`: a foreign key reference does not resolve. */
export class ForeignKeyViolationError extends Schema.TaggedError<
  ForeignKeyViolationError,
  { readonly brand: unique symbol }
>()("ForeignKeyViolationError", CONSTRAINED_FIELDS) {}

/** Anything without a dedicated class: the SQLSTATE and message are preserved. */
export class UnexpectedSqlError extends Schema.TaggedError<
  UnexpectedSqlError,
  { readonly brand: unique symbol }
>()("UnexpectedSqlError", {
  sqlState: Schema.optional(Schema.String),
  message: Schema.String,
}) {}

/** The closed error union a repository effect exposes to its callers. */
export type MappedSqlError =
  | UniqueViolationError
  | NotNullViolationError
  | CheckViolationError
  | ForeignKeyViolationError
  | UnexpectedSqlError

/** Map a driver failure to the typed DB error union; unknown SQLSTATEs keep
 *  their code and message in `UnexpectedSqlError`. */
export const mapSqlError = (error: SqlError): MappedSqlError => {
  const failure = sqlFailureOf(error)
  const state = failure.sqlState

  if (state === undefined) {
    return new UnexpectedSqlError({ message: failure.message })
  }

  switch (state) {
    case UNIQUE_VIOLATION:
      return new UniqueViolationError(detailsOf(failure, UNIQUE_VIOLATION))
    case NOT_NULL_VIOLATION:
      return new NotNullViolationError(detailsOf(failure, NOT_NULL_VIOLATION))
    case CHECK_VIOLATION:
      return new CheckViolationError(detailsOf(failure, CHECK_VIOLATION))
    case FOREIGN_KEY_VIOLATION:
      return new ForeignKeyViolationError(detailsOf(failure, FOREIGN_KEY_VIOLATION))
    default:
      return new UnexpectedSqlError({ message: failure.message, sqlState: state })
  }
}
