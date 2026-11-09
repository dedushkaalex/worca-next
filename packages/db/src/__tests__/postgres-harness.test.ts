import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "vitest"
import { assert, layer } from "@effect/vitest"
import { Effect, Layer, Redacted } from "effect"
import { SqlClient } from "effect/sql"
import { PgLive } from "../client.ts"
import { ForeignKeyViolationError, UniqueViolationError, mapSqlError } from "../rows.ts"
import { postgresUrl } from "./db-backend.ts"

/** The opt-in REAL-PostgreSQL harness contract. The repository suites themselves
 *  switch backend through `dbLiveForTests()` (same test bodies, PGlite by default);
 *  this file additionally pins the Postgres-only mechanics the audit calls out:
 *  driver-level SQLSTATE/constraint mapping, the `FOR UPDATE SKIP LOCKED` syntax
 *  the T5.1b-2 claim query will use, and a raw migration-built schema.
 *
 *  Skipped by default. Run:
 *  `docker run --rm -d --name worca-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16`
 *  `WORCA_POSTGRES_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres pnpm test:db:postgres`
 */
const url = postgresUrl()

const PgHarnessLayer = (() => {
  const live = PgLive({ url: Redacted.make(url ?? "postgres://unused") })

  return Layer.orDie(live.pipe(Layer.provide(NodeServices.layer)))
})()

if (url === undefined) {
  describe.skip("PostgreSQL harness (set WORCA_POSTGRES_URL to enable)", () => {
    it("is skipped without a real PostgreSQL", () => {
      expect(true).toBe(true)
    })
  })
} else {
  layer(PgHarnessLayer)("PostgreSQL harness", (test) => {
    test.effect("reaches a migrated real PostgreSQL", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql`SELECT 1::int AS one`

        assert.strictEqual(Number(rows[0]?.["one"] ?? 0), 1)
      }),
    )

    test.effect("maps driver SQLSTATE/constraint fields like PGlite", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const runId = `pg-harness-${crypto.randomUUID()}`

        yield* sql`
          INSERT INTO runs (id, prompt, status, created_at, updated_at)
          VALUES (${runId}, 'x', 'waiting', now(), now())
        `

        const duplicate = yield* Effect.flip(
          sql`
            INSERT INTO runs (id, prompt, status, created_at, updated_at)
            VALUES (${runId}, 'x', 'waiting', now(), now())
          `.pipe(Effect.mapError(mapSqlError)),
        )

        assert.isTrue(duplicate instanceof UniqueViolationError)

        if (duplicate instanceof UniqueViolationError) {
          assert.strictEqual(duplicate.constraint, "runs_pkey")
        }

        const orphan = yield* Effect.flip(
          sql`
            INSERT INTO pipeline_steps (id, run_id, node_execution_id, available_at,
              created_at, updated_at)
            VALUES (${crypto.randomUUID()}, ${`missing-${crypto.randomUUID()}`}, 'exec-1',
              now(), now(), now())
          `.pipe(Effect.mapError(mapSqlError)),
        )

        assert.isTrue(orphan instanceof ForeignKeyViolationError)

        if (orphan instanceof ForeignKeyViolationError) {
          assert.strictEqual(orphan.constraint, "pipeline_steps_run_id_fkey")
        }

        yield* sql`DELETE FROM runs WHERE id = ${runId}`
      }),
    )

    test.effect("supports FOR UPDATE SKIP LOCKED (the T5.1b-2 claim query)", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient

        // No matching row is fine: this pins the syntax and the lock clause.
        const rows = yield* sql`
          SELECT id FROM pipeline_steps
          WHERE state = 'pending' AND available_at <= now()
          ORDER BY available_at, id
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        `

        assert.isArray(rows)
      }),
    )
  })
}
