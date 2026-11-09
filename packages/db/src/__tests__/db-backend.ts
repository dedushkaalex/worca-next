import { NodeServices } from "@effect/platform-node"
import { SqlClient } from "effect/sql"
import { Effect, Layer, Redacted } from "effect"
import { PgLive, PgliteLive } from "../client.ts"

/** The opt-in real-PostgreSQL test backend. Unset (the normal gate) keeps every
 *  repository suite on PGlite, exactly as CI runs it. */
export const postgresUrl = (): string | undefined => {
  const value = process.env["WORCA_POSTGRES_URL"]

  return value === undefined || value === "" ? undefined : value
}

export const isPostgresBackend = (): boolean => postgresUrl() !== undefined

/** Tables reset before each repository suite so suites behave like the fresh
 *  in-memory PGlite database they replace. The migration tracking table is kept
 *  (the schema is already migrated; re-running is a no-op). */
const RESET_TABLES = [
  "pipeline_steps",
  "artifacts",
  "run_events",
  "workflows",
  "projects",
  "runs",
] as const

const resetTables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    yield* sql`TRUNCATE TABLE ${sql.unsafe(RESET_TABLES.join(", "))} RESTART IDENTITY CASCADE`
  }),
)

/** The database layer for repository suites: PGlite by default; real PostgreSQL
 *  (migrated, tables truncated per suite) when `WORCA_POSTGRES_URL` is set.
 *
 *  Postgres mode is opt-in and must run files sequentially (the suites share one
 *  database):
 *  `WORCA_POSTGRES_URL=postgres://postgres:postgres@127.0.0.1:5432/worca_test \
 *   pnpm test:db:postgres`
 */
export const dbLiveForTests = (() => {
  const url = postgresUrl()

  if (url === undefined) {
    return Layer.orDie(PgliteLive())
  }

  const live = Layer.orDie(
    PgLive({ url: Redacted.make(url) }).pipe(Layer.provide(NodeServices.layer)),
  )

  // `resetTables` requires the migrated schema, so it is provided by `live` and
  // merged next to it (the same layer instance is memoized, so one pool serves
  // the truncation and the tests).
  return Layer.mergeAll(live, resetTables.pipe(Layer.provide(live)))
})()
