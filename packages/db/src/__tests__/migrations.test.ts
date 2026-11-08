import { PgliteClient } from "@effect/sql-pglite"
import { assert, layer } from "@effect/vitest"
import { Effect, Exit } from "effect"
import { SqlClient } from "effect/sql"
import type { Row } from "effect/sql/SqlConnection"
import { migrations } from "../migrations.ts"

const named = (id: string): Effect.Effect<void, never, SqlClient.SqlClient> =>
  Effect.orDie(migrations[id] ?? Effect.die(`missing migration ${id}`))

const statusesOf = (rows: readonly Row[]): readonly unknown[] => rows.map((row) => row["status"])
const timestampsSet = (rows: readonly Row[]): boolean =>
  rows.every((row) => row["updated_at"] !== null)

/** Stop before 0002: the upgrade path of a database that still has legacy rows. */
const LegacyLayer = PgliteClient.layer({})

layer(LegacyLayer)("run migrations (PGlite)", (it) => {
  it.effect("rewrites legacy queued/running rows and enforces the new CHECK", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      yield* named("0001_create_runs")
      yield* sql`
        INSERT INTO runs (id, prompt, status, created_at)
        VALUES
          ('r-queued', 'legacy', 'queued', now()),
          ('r-running', 'legacy', 'running', now()),
          ('r-done', 'legacy', 'done', now())
      `

      yield* named("0002_run_lifecycle")

      const rows = yield* sql`SELECT id, status, updated_at FROM runs ORDER BY id`

      assert.deepStrictEqual(statusesOf(rows), ["done", "waiting", "working"])
      assert.isTrue(timestampsSet(rows))

      const retired = yield* Effect.exit(
        sql`
          INSERT INTO runs (id, prompt, status, created_at)
          VALUES ('r-legacy', 'legacy', 'queued', now())
        `,
      )

      assert.isTrue(Exit.isFailure(retired))
    }),
  )
})
