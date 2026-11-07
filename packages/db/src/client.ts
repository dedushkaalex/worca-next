import { PgClient, PgMigrator } from "@effect/sql-pg"
import { PgliteClient, PgliteMigrator } from "@effect/sql-pglite"
import { Layer, Redacted } from "effect"
import { migrations } from "./migrations.ts"

/** Local mode: PGlite, in-memory when no data directory is given. */
export const PgliteLive = (dataDir?: string) =>
  PgliteMigrator.layer({ loader: PgliteMigrator.fromRecord(migrations) }).pipe(
    Layer.provideMerge(PgliteClient.layer(dataDir === undefined ? {} : { dataDir })),
  )

/** Hosted mode: real PostgreSQL. */
export const PgLive = (config: { readonly url: Redacted.Redacted }) =>
  PgMigrator.layer({ loader: PgMigrator.fromRecord(migrations) }).pipe(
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
