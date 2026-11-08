import { Effect, Layer, Result, Schema } from "effect"
import { SqlClient } from "effect/sql"
import type { SqlError } from "effect/sql/SqlError"
import { migrations } from "./migrations.ts"

/** The migrator's tracking table (`effect_sql_migrations` by default): one row
 *  per applied migration id. Startup reads it BEFORE the migrator runs. */
export const MIGRATIONS_TABLE = "effect_sql_migrations"

/** The migrator's key shape (`<id>_<name>`); the test suite cross-checks the
 *  derived ids against the migrator's own loader instead of trusting this copy. */
const MIGRATION_KEY_RE = /^(\d+)_(.+)$/u

const idOf = (key: string): number | undefined => {
  const match = MIGRATION_KEY_RE.exec(key)
  const raw = match?.[1]

  return raw === undefined ? undefined : Number(raw)
}

/** The canonical ordered migration ids — single source: derived from the
 *  id-keyed `migrations` record, sorted numerically (the migrator's own order). */
export const MIGRATION_IDS: readonly number[] = Object.freeze(
  Object.keys(migrations)
    .flatMap((key) => {
      const id = idOf(key)

      return id === undefined ? [] : [id]
    })
    .toSorted((left, right) => left - right),
)

/** Why an applied set diverges from the canonical order. */
export const MIGRATION_SET_REASONS = Object.freeze([
  "duplicate",
  "unknown-id",
  "gap",
  "out-of-order",
] as const)
export type MigrationSetReason = (typeof MIGRATION_SET_REASONS)[number]

/** Typed refusal: the database's applied set is not a valid prefix of the code's
 *  migrations. `expected` is the canonical order, `applied` is what the DB says,
 *  so an operator can see the divergence without guessing. */
export class MigrationSetError extends Schema.TaggedError<
  MigrationSetError,
  { readonly brand: unique symbol }
>()("MigrationSetError", {
  reason: Schema.Literals(MIGRATION_SET_REASONS),
  expected: Schema.Array(Schema.Int),
  applied: Schema.Array(Schema.Int),
}) {}

const reject = (
  reason: MigrationSetReason,
  applied: readonly number[],
): Result.Result<readonly number[], MigrationSetError> =>
  Result.fail(new MigrationSetError({ reason, expected: MIGRATION_IDS, applied }))

const hasDuplicate = (applied: readonly number[]): boolean =>
  new Set(applied).size !== applied.length

const hasUnknown = (applied: readonly number[]): boolean => {
  const canonical = new Set(MIGRATION_IDS)

  return applied.some((id) => !canonical.has(id))
}

/** Sorted set equality against the canonical prefix of the same length. */
const isPrefixSet = (applied: readonly number[]): boolean => {
  const sorted = [...applied].toSorted((left, right) => left - right)
  const prefix = MIGRATION_IDS.slice(0, applied.length)

  return sorted.every((id, index) => id === prefix[index])
}

/** The canonical prefix in canonical order? */
const isPrefixOrder = (applied: readonly number[]): boolean =>
  applied.every((id, index) => id === MIGRATION_IDS[index])

/**
 * Decide whether the database's applied migration ids are legal.
 *
 * Rule: the applied set must be an EXACT PREFIX of {@link MIGRATION_IDS} in
 * canonical order. Empty (fresh DB) is legal, and any prefix of the code's
 * migrations is legal because the migrator applies ids monotonically — the next
 * startup extends the prefix. Anything else is a divergence: startup must stop
 * rather than continue on a schema no ordered run produced:
 *
 * - `unknown-id` — an id the code does not have (a database from another build,
 *   or a row inserted by hand);
 * - `gap` — a canonical id was skipped while a later one is applied, so the
 *   schema was never built by an ordered run;
 * - `duplicate` / `out-of-order` — guards for direct `planAppliedSet` callers:
 *   the tracking table's `migration_id` is a primary key and `readAppliedIds`
 *   orders by it, so the production DB path cannot produce them.
 */
export const planAppliedSet = (
  applied: readonly number[],
): Result.Result<readonly number[], MigrationSetError> => {
  if (hasDuplicate(applied)) {
    return reject("duplicate", applied)
  }

  if (hasUnknown(applied)) {
    return reject("unknown-id", applied)
  }

  if (!isPrefixSet(applied)) {
    return reject("gap", applied)
  }

  if (!isPrefixOrder(applied)) {
    return reject("out-of-order", applied)
  }

  return Result.succeed(applied)
}

/** Read the applied ids from the migrator's tracking table; a database that has
 *  never been migrated has no table and therefore an empty applied set. `table`
 *  must match the `table` the migrator was configured with. */
export const readAppliedIds = (
  table: string = MIGRATIONS_TABLE,
): Effect.Effect<readonly number[], SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    // Probe with the same compiled identifier the query below reads: PostgreSQL
    // folds an unquoted `to_regclass` argument to lowercase.
    const quotedTable = sql`${sql(table)}`.compile(true)[0]

    const existing =
      yield* sql`SELECT 1 AS found WHERE to_regclass(${quotedTable ?? table}) IS NOT NULL`

    if (existing.length === 0) {
      return []
    }

    const rows = yield* sql`SELECT migration_id FROM ${sql(table)} ORDER BY migration_id`

    return rows.map((row) => Number(row["migration_id"]))
  })

/** Fail closed when the database's applied set diverges from the code.
 *  `table` must be the same tracking table the migrator writes. */
export const checkAppliedSet = (
  table: string = MIGRATIONS_TABLE,
): Effect.Effect<readonly number[], MigrationSetError | SqlError, SqlClient.SqlClient> =>
  Effect.flatMap(readAppliedIds(table), (applied) => Effect.fromResult(planAppliedSet(applied)))

/**
 * Pre-flight check + the real migrator, composed as one startup layer. The check
 * runs FIRST: a diverged tracking table fails startup with `MigrationSetError`
 * instead of letting the migrator continue on a schema no ordered run produced
 * (it compares only the highest applied id, so a hole is never re-run).
 */
export const checkedMigrations = <X, E, R>(
  migrate: Effect.Effect<X, E, R>,
  options: { readonly table?: string | undefined } = {},
): Layer.Layer<never, MigrationSetError | SqlError | E, SqlClient.SqlClient | R> =>
  Layer.effectDiscard(
    Effect.flatMap(checkAppliedSet(options.table ?? MIGRATIONS_TABLE), () => migrate),
  )
