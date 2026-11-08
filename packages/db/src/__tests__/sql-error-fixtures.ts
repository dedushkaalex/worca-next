import { Predicate } from "effect"
import type { SqlError } from "effect/sql/SqlError"
import type { Row } from "effect/sql/SqlConnection"

/** The PGlite diagnostics a rejected statement carries: SQLSTATE and the
 *  constraint/column it names. */
export interface SqlRejection {
  readonly code: string | undefined
  readonly constraint: string | undefined
  readonly column: string | undefined
}

export const rejectionOf = (error: SqlError): SqlRejection => {
  const cause = error.reason.cause

  if (!Predicate.isObject(cause)) {
    return { code: undefined, constraint: undefined, column: undefined }
  }

  const code = cause["code"]
  const constraint = cause["constraint"]
  const column = cause["column"]

  return {
    code: typeof code === "string" ? code : undefined,
    constraint: typeof constraint === "string" ? constraint : undefined,
    column: typeof column === "string" ? column : undefined,
  }
}

/** Instant of a projected timestamp inside this millisecond, for equality checks. */
export const millisOf = (value: unknown): number => {
  const text = value instanceof Date ? value.toISOString() : String(value)

  return Date.parse(text)
}

export const statusesOf = (rows: readonly Row[]): readonly unknown[] =>
  rows.map((row) => row["status"])

/** Numeric ids of the migrations a `Migrator.run` report says it applied. */
export const migrationIdsOf = (
  applied: ReadonlyArray<readonly [id: number, name: string]>,
): readonly number[] => applied.map(([id]) => id)

/** The index names of one table from `pg_indexes`, sorted for stable asserts. */
export const indexNamesOf = (rows: readonly Row[]): readonly string[] =>
  rows.map((row) => String(row["indexname"])).toSorted()
