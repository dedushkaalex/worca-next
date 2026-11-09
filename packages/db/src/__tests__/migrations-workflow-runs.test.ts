import { PgliteClient } from "@effect/sql-pglite"
import { assert, layer } from "@effect/vitest"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { migrations } from "../migrations.ts"
import { migrationIdsOf, runMigrations, subsetOf } from "./migration-helpers.ts"
import { sqlFailureOf } from "../rows.ts"

const insertLegacyRun = (sql: SqlClient.SqlClient, id: string) =>
  sql`
    INSERT INTO runs (id, prompt, status, created_at, updated_at)
    VALUES (${id}, 'legacy', 'waiting', '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z')
  `.pipe(Effect.orDie)

layer(PgliteClient.layer({}))("T5.5a migration: 0007 upgrade", (it) => {
  it.effect("preserves existing runs/steps/artifacts and applies cycle/attempt defaults", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const first = yield* runMigrations(
        subsetOf("0001_", "0002_", "0003_", "0004_", "0005_", "0006_", "0007_"),
      )

      assert.deepStrictEqual(migrationIdsOf(first), [1, 2, 3, 4, 5, 6, 7])

      yield* insertLegacyRun(sql, "r-legacy")
      yield* sql`
        INSERT INTO pipeline_steps (id, run_id, node_execution_id, available_at, created_at, updated_at)
        VALUES (${crypto.randomUUID()}, 'r-legacy', 'exec-1', now(), now(), now())
      `.pipe(Effect.orDie)
      yield* sql`
        INSERT INTO artifacts (id, run_id, kind, byte_size, sha256, storage_ref, created_at)
        VALUES (${crypto.randomUUID()}, 'r-legacy', 'log', 1, ${"a".repeat(64)}, 'ref', now())
      `.pipe(Effect.orDie)

      const second = yield* runMigrations(migrations)

      assert.deepStrictEqual(migrationIdsOf(second), [8, 9])

      const run = yield* sql`SELECT project_id, workflow_id, graph_snapshot, workdir_path
        FROM runs WHERE id = 'r-legacy'`
      const step = yield* sql`SELECT cycle FROM pipeline_steps WHERE run_id = 'r-legacy'`
      const artifact = yield* sql`SELECT attempt FROM artifacts WHERE run_id = 'r-legacy'`

      assert.deepStrictEqual(run[0], {
        project_id: null,
        workflow_id: null,
        graph_snapshot: null,
        workdir_path: null,
      })
      assert.strictEqual(Number(step[0]?.["cycle"] ?? -1), 0)
      assert.strictEqual(Number(artifact[0]?.["attempt"] ?? -1), 0)
    }).pipe(Effect.orDie),
  )
})

layer(PgliteClient.layer({}))("T5.5a migration: snapshot + vocabulary", (it) => {
  it.effect("stores the frozen snapshot JSONB and accepts the cancelled step state", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      yield* runMigrations(migrations)
      yield* insertLegacyRun(sql, "r-snapshot")

      const snapshot = {
        version: 2,
        nodes: [{ id: "n_task", kind: "task", x: 0, y: 0 }],
        wires: [],
      }

      yield* sql`
        UPDATE runs SET workflow_id = 'wf-1', project_id = 'p-1',
          graph_snapshot = ${JSON.stringify(snapshot)}::jsonb,
          graph_snapshot_hash = ${"b".repeat(64)}
        WHERE id = 'r-snapshot'
      `.pipe(Effect.orDie)

      const rows = yield* sql`SELECT workflow_id, project_id, graph_snapshot, graph_snapshot_hash
        FROM runs WHERE id = 'r-snapshot'`

      assert.strictEqual(rows[0]?.["workflow_id"], "wf-1")
      assert.strictEqual(rows[0]?.["project_id"], "p-1")
      assert.deepStrictEqual(rows[0]?.["graph_snapshot"], snapshot)
      assert.strictEqual(rows[0]?.["graph_snapshot_hash"], "b".repeat(64))

      yield* sql`
        INSERT INTO pipeline_steps (id, run_id, node_execution_id, state, available_at, created_at, updated_at)
        VALUES (${crypto.randomUUID()}, 'r-snapshot', 'exec-c', 'cancelled', now(), now(), now())
      `.pipe(Effect.orDie)

      const cancelled =
        yield* sql`SELECT state, cycle FROM pipeline_steps WHERE run_id = 'r-snapshot'`

      assert.strictEqual(cancelled[0]?.["state"], "cancelled")

      const negativeCycle = yield* Effect.flip(
        sql`
          INSERT INTO pipeline_steps (id, run_id, node_execution_id, cycle, available_at, created_at, updated_at)
          VALUES (${crypto.randomUUID()}, 'r-snapshot', 'exec-neg', -1, now(), now(), now())
        `,
      )

      assert.strictEqual(sqlFailureOf(negativeCycle).sqlState, "23514")

      // A new artifact without an explicit attempt gets the DEFAULT 0 (D-M2-6).
      yield* sql`
        INSERT INTO artifacts (id, run_id, kind, byte_size, sha256, storage_ref, created_at)
        VALUES (${crypto.randomUUID()}, 'r-snapshot', 'log', 1, ${"a".repeat(64)}, 'ref', now())
      `.pipe(Effect.orDie)

      const defaultAttempt = yield* sql`SELECT attempt FROM artifacts
        WHERE run_id = 'r-snapshot' ORDER BY created_at DESC LIMIT 1`

      assert.strictEqual(Number(defaultAttempt[0]?.["attempt"] ?? -1), 0)

      const badState = yield* Effect.flip(
        sql`
          INSERT INTO pipeline_steps (id, run_id, node_execution_id, state, available_at, created_at, updated_at)
          VALUES (${crypto.randomUUID()}, 'r-snapshot', 'exec-bad', 'bogus', now(), now(), now())
        `,
      )

      assert.strictEqual(sqlFailureOf(badState).sqlState, "23514")
    }).pipe(Effect.orDie),
  )
})
