import { assert, layer } from "@effect/vitest"
import { Effect } from "effect"
import { PgliteClient } from "@effect/sql-pglite"
import { SqlClient } from "effect/sql"
import { migrations } from "../migrations.ts"
import { indexNamesOf, migrationIdsOf, runMigrations, subsetOf } from "./migration-helpers.ts"

const EXECUTION_COLUMNS: readonly {
  readonly name: string
  readonly type: string
  readonly nullable: string
}[] = [
  { name: "engine", type: "text", nullable: "YES" },
  { name: "graph_snapshot_hash", type: "text", nullable: "YES" },
  { name: "heartbeat_at", type: "timestamp with time zone", nullable: "YES" },
]

const readColumns = (sql: SqlClient.SqlClient, table: string) =>
  sql`
    SELECT column_name AS name, data_type AS type, is_nullable AS nullable
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ${table}
    ORDER BY ordinal_position
  `

const assertExecutionColumns = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const columns = yield* readColumns(sql, "runs")
    const execution = columns.filter((column) =>
      EXECUTION_COLUMNS.some((wanted) => wanted.name === column["name"]),
    )

    assert.deepStrictEqual(
      execution.map((column) => [column["name"], column["type"], column["nullable"]]),
      EXECUTION_COLUMNS.map((wanted) => [wanted.name, wanted.type, wanted.nullable]),
    )
  })

const assertEventStore = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const columns = yield* readColumns(sql, "run_events")

    assert.deepStrictEqual(
      columns.map((column) => column["name"]),
      [
        "event_id",
        "run_id",
        "node_execution_id",
        "sequence",
        "schema_version",
        "type",
        "payload",
        "occurred_at",
        "created_at",
      ],
    )

    const indexes = yield* sql`
      SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'run_events'
      ORDER BY indexname
    `

    assert.deepStrictEqual(indexNamesOf(indexes), [
      "run_events_pkey",
      "run_events_run_idx",
      "run_events_run_sequence_key",
    ])

    const foreignKeys = yield* sql`
      SELECT conname, confdeltype FROM pg_constraint
      WHERE conrelid = 'run_events'::regclass AND contype = 'f'
    `

    assert.deepStrictEqual(
      foreignKeys.map((row) => [String(row["conname"]), String(row["confdeltype"])]),
      [["run_events_run_id_fkey", "c"]],
    )
  })

layer(PgliteClient.layer({}))("execution seam schema: fresh install", (it) => {
  it.effect("applies 0006 with the execution columns and the event store", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const applied = yield* runMigrations(migrations)

      assert.deepStrictEqual(migrationIdsOf(applied), [1, 2, 3, 4, 5, 6])
      yield* assertExecutionColumns(sql)
      yield* assertEventStore(sql)
    }).pipe(Effect.orDie),
  )
})

layer(PgliteClient.layer({}))("execution seam schema: 0005 upgrade", (it) => {
  it.effect("keeps existing runs and backfills the heartbeat", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const first = yield* runMigrations(subsetOf("0001_", "0002_", "0003_", "0004_", "0005_"))

      assert.deepStrictEqual(migrationIdsOf(first), [1, 2, 3, 4, 5])

      yield* sql`
        INSERT INTO runs (id, prompt, status, created_at, updated_at)
        VALUES ('r-legacy', 'legacy', 'working', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z')
      `

      const second = yield* runMigrations(migrations)

      assert.deepStrictEqual(migrationIdsOf(second), [6])

      const rows = yield* sql`
        SELECT engine, graph_snapshot_hash, heartbeat_at = updated_at AS backfilled
        FROM runs WHERE id = 'r-legacy'
      `

      assert.isNull(rows[0]?.["engine"])
      assert.isNull(rows[0]?.["graph_snapshot_hash"])
      assert.isTrue(rows[0]?.["backfilled"])
    }).pipe(Effect.orDie),
  )
})
