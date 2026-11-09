import { PgliteClient } from "@effect/sql-pglite"
import { assert, layer } from "@effect/vitest"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import type { Row } from "effect/sql/SqlConnection"
import { migrations } from "../migrations.ts"
import { sqlFailureOf } from "../rows.ts"
import {
  indexNamesOf,
  migrationById,
  migrationIdsOf,
  runMigrations,
  subsetOf,
} from "./migration-helpers.ts"

interface ColumnFact {
  readonly name: string
  readonly type: string
  readonly nullable: string
}

const columnsOf = (rows: readonly Row[]): readonly ColumnFact[] =>
  rows.map((row) => ({
    name: String(row["column_name"]),
    type: String(row["data_type"]),
    nullable: String(row["is_nullable"]),
  }))

const readColumns = (sql: SqlClient.SqlClient, table: string) =>
  sql`
    SELECT column_name, data_type, is_nullable
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ${table}
    ORDER BY ordinal_position
  `.pipe(Effect.map(columnsOf), Effect.orDie)

const readIndexes = (sql: SqlClient.SqlClient, table: string) =>
  sql`
    SELECT indexname FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = ${table}
  `.pipe(Effect.map(indexNamesOf), Effect.orDie)

const STEP_COLUMNS: readonly ColumnFact[] = [
  { name: "id", type: "uuid", nullable: "NO" },
  { name: "run_id", type: "text", nullable: "NO" },
  { name: "node_execution_id", type: "text", nullable: "NO" },
  { name: "node_id", type: "text", nullable: "YES" },
  { name: "state", type: "text", nullable: "NO" },
  { name: "attempt", type: "integer", nullable: "NO" },
  { name: "available_at", type: "timestamp with time zone", nullable: "NO" },
  { name: "lease_owner", type: "text", nullable: "YES" },
  { name: "lease_until", type: "timestamp with time zone", nullable: "YES" },
  { name: "created_at", type: "timestamp with time zone", nullable: "NO" },
  { name: "updated_at", type: "timestamp with time zone", nullable: "NO" },
  { name: "cycle", type: "integer", nullable: "NO" },
]

const ARTIFACT_COLUMNS: readonly ColumnFact[] = [
  { name: "id", type: "uuid", nullable: "NO" },
  { name: "run_id", type: "text", nullable: "NO" },
  { name: "node_execution_id", type: "text", nullable: "YES" },
  { name: "kind", type: "text", nullable: "NO" },
  { name: "media_type", type: "text", nullable: "YES" },
  { name: "byte_size", type: "bigint", nullable: "NO" },
  { name: "sha256", type: "text", nullable: "NO" },
  { name: "storage_ref", type: "text", nullable: "NO" },
  { name: "created_at", type: "timestamp with time zone", nullable: "NO" },
  { name: "attempt", type: "integer", nullable: "NO" },
]

const STEP_INDEXES = [
  "pipeline_steps_pkey",
  "pipeline_steps_ready_idx",
  "pipeline_steps_run_created_id_idx",
  "pipeline_steps_run_node_execution_key",
]

const ARTIFACT_INDEXES = ["artifacts_pkey", "artifacts_run_created_idx"]

const assertColumns = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* readColumns(sql, "pipeline_steps"), STEP_COLUMNS)
    assert.deepStrictEqual(yield* readColumns(sql, "artifacts"), ARTIFACT_COLUMNS)
  })

const assertIndexes = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* readIndexes(sql, "pipeline_steps"), STEP_INDEXES)
    assert.deepStrictEqual(yield* readIndexes(sql, "artifacts"), ARTIFACT_INDEXES)
  })

const insertRun = (sql: SqlClient.SqlClient, id: string) =>
  sql`
    INSERT INTO runs (id, prompt, status, created_at, updated_at)
    VALUES (${id}, 'x', 'waiting', now(), now())
  `.pipe(Effect.orDie)

const insertStep = (sql: SqlClient.SqlClient, run: string, execution: string) =>
  sql`
    INSERT INTO pipeline_steps (id, run_id, node_execution_id, node_id, state, attempt,
      available_at, created_at, updated_at)
    VALUES (${crypto.randomUUID()}, ${run}, ${execution}, 'n_task', 'pending', 0,
      now(), now(), now())
  `

const insertStepOrDie = (sql: SqlClient.SqlClient, run: string, execution: string) =>
  insertStep(sql, run, execution).pipe(Effect.orDie)

const insertArtifact = (sql: SqlClient.SqlClient, run: string) =>
  sql`
    INSERT INTO artifacts (id, run_id, node_execution_id, kind, media_type, byte_size,
      sha256, storage_ref, created_at)
    VALUES (${crypto.randomUUID()}, ${run}, 'exec-1', 'log', 'text/plain', 7,
      ${"a".repeat(64)}, 'file:///x.log', now())
  `

const insertArtifactOrDie = (sql: SqlClient.SqlClient, run: string) =>
  insertArtifact(sql, run).pipe(Effect.orDie)

const assertStepConstraints = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    yield* insertRun(sql, "r-constraints")

    yield* insertStepOrDie(sql, "r-constraints", "exec-1")

    // (run_id, node_execution_id) is unique.
    const duplicate = yield* Effect.flip(insertStep(sql, "r-constraints", "exec-1"))
    const duplicateFact = sqlFailureOf(duplicate)

    assert.strictEqual(duplicateFact.sqlState, "23505")
    assert.strictEqual(duplicateFact.constraint, "pipeline_steps_run_node_execution_key")

    // The state vocabulary, the non-negative attempt and the lease pair are CHECKs.
    for (const invalid of [
      sql`INSERT INTO pipeline_steps (id, run_id, node_execution_id, state, available_at,
          created_at, updated_at) VALUES (${crypto.randomUUID()}, 'r-constraints', 'exec-x',
          'bogus', now(), now(), now())`,
      sql`INSERT INTO pipeline_steps (id, run_id, node_execution_id, attempt, available_at,
          created_at, updated_at) VALUES (${crypto.randomUUID()}, 'r-constraints', 'exec-y',
          -1, now(), now(), now())`,
      sql`INSERT INTO pipeline_steps (id, run_id, node_execution_id, lease_owner, available_at,
          created_at, updated_at) VALUES (${crypto.randomUUID()}, 'r-constraints', 'exec-z',
          'worker', now(), now(), now())`,
    ]) {
      const failure = yield* Effect.flip(invalid)

      assert.strictEqual(sqlFailureOf(failure).sqlState, "23514")
    }
  }).pipe(Effect.orDie)

const assertArtifactConstraints = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    yield* insertRun(sql, "r-artifacts")
    yield* insertArtifactOrDie(sql, "r-artifacts")

    // The storage pointer is never a blob and the digest must be lowercase hex.
    for (const invalid of [
      sql`INSERT INTO artifacts (id, run_id, kind, byte_size, sha256, storage_ref, created_at)
          VALUES (${crypto.randomUUID()}, 'r-artifacts', '', 1, ${"a".repeat(64)}, 'ref', now())`,
      sql`INSERT INTO artifacts (id, run_id, kind, byte_size, sha256, storage_ref, created_at)
          VALUES (${crypto.randomUUID()}, 'r-artifacts', 'log', -1, ${"a".repeat(64)}, 'ref', now())`,
      sql`INSERT INTO artifacts (id, run_id, kind, byte_size, sha256, storage_ref, created_at)
          VALUES (${crypto.randomUUID()}, 'r-artifacts', 'log', 1, 'NOPE', 'ref', now())`,
    ]) {
      const failure = yield* Effect.flip(invalid)

      assert.strictEqual(sqlFailureOf(failure).sqlState, "23514")
    }
  }).pipe(Effect.orDie)

const assertRunCascade = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    yield* insertRun(sql, "r-cascade")
    yield* insertStepOrDie(sql, "r-cascade", "exec-1")
    yield* insertArtifactOrDie(sql, "r-cascade")

    yield* sql`DELETE FROM runs WHERE id = 'r-cascade'`

    const steps = yield* sql`SELECT count(*)::int AS count FROM pipeline_steps
      WHERE run_id = 'r-cascade'`
    const artifacts = yield* sql`SELECT count(*)::int AS count FROM artifacts
      WHERE run_id = 'r-cascade'`

    assert.strictEqual(Number(steps[0]?.["count"] ?? -1), 0)
    assert.strictEqual(Number(artifacts[0]?.["count"] ?? -1), 0)
  }).pipe(Effect.orDie)

layer(PgliteClient.layer({}))("T2.4 schema: fresh install", (it) => {
  it.effect("applies 0007 with the step/artifact column, index and constraint sets", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const applied = yield* runMigrations(migrations)

      assert.deepStrictEqual(migrationIdsOf(applied), [1, 2, 3, 4, 5, 6, 7, 8, 9])
      yield* assertColumns(sql)
      yield* assertIndexes(sql)
    }).pipe(Effect.orDie),
  )
})

layer(PgliteClient.layer({}))("T2.4 schema: constraints and cascade", (it) => {
  it.effect("enforces step/artifact constraints and cascades from run delete", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      yield* runMigrations(migrations)
      yield* assertStepConstraints(sql)
      yield* assertArtifactConstraints(sql)
      yield* assertRunCascade(sql)
    }).pipe(Effect.orDie),
  )
})

layer(PgliteClient.layer({}))("T2.4 schema: 0006 upgrade", (it) => {
  it.effect("keeps existing runs/events and adds the new tables", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const first = yield* runMigrations(
        subsetOf("0001_", "0002_", "0003_", "0004_", "0005_", "0006_"),
      )

      assert.deepStrictEqual(migrationIdsOf(first), [1, 2, 3, 4, 5, 6])

      yield* insertRun(sql, "r-upgrade")
      yield* sql`
        INSERT INTO run_events (event_id, run_id, sequence, schema_version, type, payload,
          occurred_at, created_at)
        VALUES ('e-1', 'r-upgrade', 0, 1, 'run.created', '{}'::jsonb, now(), now())
      `.pipe(Effect.orDie)

      const second = yield* runMigrations(migrations)

      assert.deepStrictEqual(migrationIdsOf(second), [7, 8, 9])

      const runs = yield* sql`SELECT count(*)::int AS count FROM runs WHERE id = 'r-upgrade'`
      const events = yield* sql`SELECT count(*)::int AS count FROM run_events
        WHERE run_id = 'r-upgrade'`

      assert.strictEqual(Number(runs[0]?.["count"] ?? -1), 1)
      assert.strictEqual(Number(events[0]?.["count"] ?? -1), 1)

      yield* assertColumns(sql)
      yield* assertIndexes(sql)

      // Migration is idempotent and re-running reports nothing new.
      yield* migrationById("0007_pipeline_steps_artifacts")
      yield* migrationById("0007_pipeline_steps_artifacts")

      const third = yield* runMigrations(migrations)

      assert.deepStrictEqual(migrationIdsOf(third), [])
    }).pipe(Effect.orDie),
  )
})
