/* eslint-disable max-classes-per-file -- one persistence module owns the SQL error vocabulary and its tagged classes */
import { Effect, Predicate, Schema } from "effect"
import type { SqlError, SqlErrorReason } from "effect/sql/SqlError"
import { ConnectionError, UniqueViolation } from "effect/sql/SqlError"
import type { Row } from "effect/sql/SqlConnection"

/** SQLSTATE codes this layer gives typed errors to (PostgreSQL class 23:
 *  integrity constraint violations, plus class 08 connection failures). */
const UNIQUE_VIOLATION = "23505"
const NOT_NULL_VIOLATION = "23502"
const CHECK_VIOLATION = "23514"
const FOREIGN_KEY_VIOLATION = "23503"
const CONNECTION_EXCEPTION_PREFIX = "08"

/** The fact set of one SQL failure, read from the driver's diagnostic cause. */
export interface SqlFailure {
  readonly sqlState: string | undefined
  readonly constraint: string | undefined
  readonly column: string | undefined
  readonly table: string | undefined
  /** The driver's own diagnostic text when it has one, else the wrapper text. */
  readonly message: string
  /** The raw driver cause, preserved for retries/observability. */
  readonly driverCause: unknown
}

const stringField = (source: Record<string, unknown>, key: string): string | undefined => {
  const value = source[key]

  return typeof value === "string" ? value : undefined
}

/** Effect SQL classifies unique violations and connection failures into typed
 *  reasons; those are the fallbacks when the driver exposes no SQLSTATE. */
const reasonConstraintOf = (reason: SqlErrorReason): string | undefined =>
  reason instanceof UniqueViolation ? reason.constraint : undefined

const reasonStateOf = (reason: SqlErrorReason): string | undefined => {
  if (reason instanceof UniqueViolation) {
    return UNIQUE_VIOLATION
  }

  if (reason instanceof ConnectionError) {
    return "08006"
  }

  return undefined
}

/** Read the SQLSTATE + diagnostics out of an `SqlError`. The driver cause is the
 *  primary source; Effect's reason classification only fills gaps (a synthesized
 *  `23505` for `UniqueViolation`, `08006` for `ConnectionError`). A code-less
 *  `ConstraintError` cannot distinguish NOT NULL/FK/CHECK and stays untyped. */
export const sqlFailureOf = (error: SqlError): SqlFailure => {
  const cause = error.reason.cause
  const source = Predicate.isObject(cause) ? cause : {}
  const reasonState = reasonStateOf(error.reason)
  const causeMessage = stringField(source, "message")

  return {
    sqlState: stringField(source, "code") ?? reasonState,
    constraint: stringField(source, "constraint") ?? reasonConstraintOf(error.reason),
    column: stringField(source, "column"),
    table: stringField(source, "table"),
    message: causeMessage ?? error.message,
    driverCause: cause,
  }
}

/** The SQLSTATE of a failure: driver code, else the synthesized reason code
 *  (`UniqueViolation` → `23505`, `ConnectionError` → `08006`), else undefined. */
export const sqlStateOf = (error: SqlError): string | undefined => sqlFailureOf(error).sqlState

/** A row was required but the result had none. */
export class RowNotFoundError extends Schema.TaggedError<
  RowNotFoundError,
  { readonly brand: unique symbol }
>()("RowNotFoundError", {
  table: Schema.String,
}) {}

/** The first row as a typed error: a missing row is never a silent `undefined`.
 *  A multi-row result yields its first row (callers that need exactly one check
 *  the count themselves). Module-internal utility for the next repositories. */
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

/** One ISO projection per timestamp column; `to_char(NULL)` stays NULL. */
export const isoTimestampProjection = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${column}`

/** SELECT list derived from a FIELDS map: timestamp columns become UTC ISO
 *  strings, every other column stays quoted as-is. */
export const selectColumnsOf = (
  fields: Readonly<Record<string, unknown>>,
  timestampColumns: ReadonlySet<string>,
): string =>
  columnList(fields, (column) =>
    timestampColumns.has(column) ? isoTimestampProjection(column) : quoteIdentifier(column),
  )

/** INSERT record derived from a FIELDS map: `sql.insert` derives the column
 *  list and placeholders from this record, so schema and statement cannot drift. */
export const insertRecordOf = (
  fields: Readonly<Record<string, unknown>>,
  valueOf: (column: string) => unknown,
): Record<string, unknown> => {
  const record: Record<string, unknown> = {}

  for (const column of Object.keys(fields)) {
    record[column] = valueOf(column)
  }

  return record
}

/** Decode one SQL row through a schema on the non-throwing path. A shape
 *  violation is a mapped `UnexpectedSqlError`, never a synchronous throw inside
 *  an `Effect.map` (which would become a fiber defect and abort a whole list). */
export const decodeRowEffect = <S extends Schema.Constraint>(
  schema: S,
  row: unknown,
  context: string,
): Effect.Effect<S["Type"], UnexpectedSqlError, S["DecodingServices"]> =>
  Schema.decodeUnknownEffect(schema)(row).pipe(
    Effect.mapError(
      (error) =>
        new UnexpectedSqlError({ message: `${context} row did not decode: ${error.message}` }),
    ),
  )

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

/** Retryable infrastructure failure (SQLSTATE class 08 / connection reason):
 *  distinguishable from a constraint violation so a caller can retry instead of
 *  returning 500 unconditionally. */
export class ConnectionFailureError extends Schema.TaggedError<
  ConnectionFailureError,
  { readonly brand: unique symbol }
>()("ConnectionFailureError", {
  sqlState: Schema.optional(Schema.String),
  message: Schema.String,
  driverCause: Schema.optional(Schema.Unknown),
}) {}

/** Anything without a dedicated class: SQLSTATE, driver message and raw cause
 *  are preserved for diagnostics. */
export class UnexpectedSqlError extends Schema.TaggedError<
  UnexpectedSqlError,
  { readonly brand: unique symbol }
>()("UnexpectedSqlError", {
  sqlState: Schema.optional(Schema.String),
  message: Schema.String,
  driverCause: Schema.optional(Schema.Unknown),
}) {}

/** The closed error union a repository effect exposes to its callers. */
export type MappedSqlError =
  | UniqueViolationError
  | NotNullViolationError
  | CheckViolationError
  | ForeignKeyViolationError
  | ConnectionFailureError
  | UnexpectedSqlError

/** Map a driver failure to the typed DB error union. Driver SQLSTATE wins;
 *  unknown/infra states keep their code, driver message and raw cause. */
export const mapSqlError = (error: SqlError): MappedSqlError => {
  const failure = sqlFailureOf(error)
  const state = failure.sqlState

  if (state === undefined) {
    return new UnexpectedSqlError({
      message: failure.message,
      driverCause: failure.driverCause,
    })
  }

  if (state.startsWith(CONNECTION_EXCEPTION_PREFIX)) {
    return new ConnectionFailureError({
      sqlState: state,
      message: failure.message,
      driverCause: failure.driverCause,
    })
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
      return new UnexpectedSqlError({
        sqlState: state,
        message: failure.message,
        driverCause: failure.driverCause,
      })
  }
}
