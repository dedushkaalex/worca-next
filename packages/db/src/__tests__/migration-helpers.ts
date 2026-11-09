import { PgliteMigrator } from "@effect/sql-pglite"
import { Effect } from "effect"
import type { SqlClient } from "effect/sql"
import type { Row } from "effect/sql/SqlConnection"
import { migrations } from "../migrations.ts"

/** Migrations as the test record type: id → migration effect. */
export type MigrationRecord = Record<string, (typeof migrations)[string]>

/** The 0001 table only, for the legacy-DB upgrade path. */
export const legacyOnly = (): MigrationRecord => subsetOf("0001_create_runs")

/** Everything before 0004, for the projects upgrade path. */
export const beforeProjects = (): MigrationRecord => subsetOf("0001_", "0002_", "0003_")

/** A prefix-selected subset, e.g. `subsetOf("0001_", "0002_")`. */
export function subsetOf(...ids: readonly string[]): MigrationRecord {
  return Object.fromEntries(
    Object.entries(migrations).filter(([id]) => ids.some((want) => id.startsWith(want))),
  )
}

/** The REAL migrator: it owns the tracking table and the applied set, so a
 *  legacy → seed → upgrade sequence is the same code path a deploy takes. */
export const runMigrations = (record: MigrationRecord) =>
  PgliteMigrator.run({ loader: PgliteMigrator.fromRecord(record) })

/** Numeric ids of the migrations a `Migrator.run` report says it applied. */
export const migrationIdsOf = (
  applied: ReadonlyArray<readonly [id: number, name: string]>,
): readonly number[] => applied.map(([id]) => id)

/** The index names of one table from `pg_indexes`, sorted for stable asserts. */
export const indexNamesOf = (rows: readonly Row[]): readonly string[] =>
  rows.map((row) => String(row["indexname"])).toSorted()

/** One migration by id as a test-friendly effect: a missing id is a defect and
 *  a migration failure is a defect too (the test must fail, not encode it). */
export const migrationById = (id: string): Effect.Effect<void, never, SqlClient.SqlClient> => {
  const migration = migrations[id]

  return migration === undefined ? Effect.die(`unknown migration ${id}`) : Effect.orDie(migration)
}
