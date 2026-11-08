import { PgClient, PgMigrator } from "@effect/sql-pg"
import { PgliteClient, PgliteMigrator } from "@effect/sql-pglite"
import { Layer, Redacted } from "effect"
import { MIGRATIONS_TABLE, checkedMigrations } from "./migration-applied-set.ts"
import { migrations } from "./migrations.ts"

/** One migrator configuration per mode, shared by BOTH sides: the pre-flight
 *  check and the migrator must agree on the tracking table, or the check would
 *  read a missing table as a legal empty prefix and silently pass (fail-open). */
const pgliteMigrations = Object.freeze({
  loader: PgliteMigrator.fromRecord(migrations),
  table: MIGRATIONS_TABLE,
})

const pgMigrations = Object.freeze({
  loader: PgMigrator.fromRecord(migrations),
  table: MIGRATIONS_TABLE,
})

/** Local mode: PGlite, in-memory when no data directory is given. Migrations
 *  run behind the applied-set pre-flight: a diverged `effect_sql_migrations`
 *  table fails startup with `MigrationSetError` instead of continuing on a
 *  schema no ordered run produced. */
export const PgliteLive = (dataDir?: string) =>
  checkedMigrations(PgliteMigrator.run(pgliteMigrations), pgliteMigrations).pipe(
    Layer.provideMerge(PgliteClient.layer(dataDir === undefined ? {} : { dataDir })),
  )

/** Hosted mode: real PostgreSQL (same fail-closed pre-flight). */
export const PgLive = (config: { readonly url: Redacted.Redacted }) =>
  checkedMigrations(PgMigrator.run(pgMigrations), pgMigrations).pipe(
    Layer.provideMerge(PgClient.layer(config)),
  )

/** The app's database layer: PostgreSQL when DATABASE_URL is set, PGlite otherwise. */
export const DbLive = (options: { readonly pgliteDataDir?: string } = {}) => {
  const url = process.env.DATABASE_URL

  if (url === undefined) {
    return PgliteLive(options.pgliteDataDir)
  }

  return PgLive({ url: Redacted.make(url) })
}
