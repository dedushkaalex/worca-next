import { RUN_STATUSES } from "@worca-next/contracts"
import { PgliteClient } from "@effect/sql-pglite"
import { assert, layer } from "@effect/vitest"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import type { Row } from "effect/sql/SqlConnection"
import { migrations } from "../migrations.ts"
import {
  beforeProjects,
  indexNamesOf,
  migrationById,
  migrationIdsOf,
  runMigrations,
} from "./migration-helpers.ts"
import { rejectionOf } from "./sql-error-fixtures.ts"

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

const indexDefinitionsOf = (rows: readonly Row[]): ReadonlyMap<string, string> =>
  new Map(rows.map((row) => [String(row["indexname"]), String(row["indexdef"])]))

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

const readColumns = (sql: SqlClient.SqlClient, table: string) =>
  sql`
    SELECT column_name, data_type, is_nullable
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ${table}
    ORDER BY ordinal_position
  `.pipe(Effect.map(columnsOf), Effect.orDie)

const readIndexes = (sql: SqlClient.SqlClient, table: string) =>
  sql`
    SELECT indexname, indexdef FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = ${table}
  `.pipe(Effect.orDie)

const FRESH_COLUMNS: readonly ColumnFact[] = [
  { name: "id", type: "text", nullable: "NO" },
  { name: "prompt", type: "text", nullable: "NO" },
  { name: "status", type: "text", nullable: "NO" },
  { name: "created_at", type: "timestamp with time zone", nullable: "NO" },
  { name: "started_at", type: "timestamp with time zone", nullable: "YES" },
  { name: "finished_at", type: "timestamp with time zone", nullable: "YES" },
  { name: "updated_at", type: "timestamp with time zone", nullable: "NO" },
  { name: "engine", type: "text", nullable: "YES" },
  { name: "graph_snapshot_hash", type: "text", nullable: "YES" },
  { name: "heartbeat_at", type: "timestamp with time zone", nullable: "YES" },
  { name: "project_id", type: "text", nullable: "YES" },
  { name: "workflow_id", type: "text", nullable: "YES" },
  { name: "graph_snapshot", type: "jsonb", nullable: "YES" },
  { name: "workdir_path", type: "text", nullable: "YES" },
]

const FINAL_INDEX_NAMES = ["runs_created_at_idx", "runs_pkey", "runs_status_created_at_idx"]

const TIMESTAMP_COLUMNS = ["created_at", "started_at", "finished_at", "updated_at"] as const

/** All four timestamps are TIMESTAMPTZ and `updated_at` stays NOT NULL. */
const assertTimestampTypes = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const columns = yield* readColumns(sql, "runs")
    const timestamps = columns.filter((column) =>
      TIMESTAMP_COLUMNS.some((name) => name === column.name),
    )

    assert.deepStrictEqual(
      timestamps.map((column) => [column.name, column.type]),
      TIMESTAMP_COLUMNS.map((name) => [name, "timestamp with time zone"]),
    )
    assert.deepStrictEqual(
      timestamps.filter((column) => column.name === "updated_at").map((column) => column.nullable),
      ["NO"],
    )
  }).pipe(Effect.orDie)

/** The CHECK set equals the contract, retired/unknown statuses are rejected and
 *  `updated_at` cannot be omitted. */
const assertStatusRules = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const checks = yield* sql`
      SELECT pg_get_constraintdef(oid) AS definition
      FROM pg_constraint
      WHERE conname = 'runs_status_check' AND conrelid = 'runs'::regclass
    `
    const rawDefinition = checks[0]?.["definition"]
    const definition = typeof rawDefinition === "string" ? rawDefinition : ""
    const checkedStatuses = [...definition.matchAll(/'([^']+)'/gu)]
      .map((match) => match[1])
      .filter((status): status is string => status !== undefined)

    assert.deepStrictEqual(
      checkedStatuses.toSorted(compareText),
      [...RUN_STATUSES].toSorted(compareText),
    )

    for (const rejectedStatus of ["queued", "running", "bogus"]) {
      const rejected = yield* Effect.flip(
        sql`
          INSERT INTO runs (id, prompt, status, created_at, updated_at)
          VALUES (${`r-${rejectedStatus}`}, 'x', ${rejectedStatus}, now(), now())
        `,
      )

      assert.deepStrictEqual(rejectionOf(rejected), {
        code: "23514",
        constraint: "runs_status_check",
        column: undefined,
      })
    }

    const missingUpdatedAt = yield* Effect.flip(
      sql`INSERT INTO runs (id, prompt, status, created_at) VALUES ('r-gap', 'x', 'waiting', now())`,
    )

    assert.deepStrictEqual(rejectionOf(missingUpdatedAt), {
      code: "23502",
      constraint: undefined,
      column: "updated_at",
    })
  }).pipe(Effect.orDie)

/** The exact final index set and the columns each index serves. */
const assertIndexSet = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const rows = yield* readIndexes(sql, "runs")
    const definitions = indexDefinitionsOf(rows)

    assert.deepStrictEqual(indexNamesOf(rows), FINAL_INDEX_NAMES)
    assert.match(definitions.get("runs_status_created_at_idx") ?? "", /\(status, created_at\)/u)
    assert.match(definitions.get("runs_created_at_idx") ?? "", /\(created_at\)/u)
  }).pipe(Effect.orDie)

const PROJECT_COLUMNS: readonly ColumnFact[] = [
  { name: "id", type: "uuid", nullable: "NO" },
  { name: "name", type: "text", nullable: "NO" },
  { name: "workspace_path", type: "text", nullable: "NO" },
  { name: "created_at", type: "timestamp with time zone", nullable: "NO" },
  { name: "updated_at", type: "timestamp with time zone", nullable: "NO" },
]

const PROJECT_INDEX_NAMES = [
  "projects_created_at_id_idx",
  "projects_pkey",
  "projects_workspace_path_key",
]

/** The `projects` table from migration 0004: columns, named constraints,
 *  indexes and the duplicate/NOT NULL/invalid-uuid rejections. */
const assertProjectsSchema = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* readColumns(sql, "projects"), PROJECT_COLUMNS)

    const rows = yield* readIndexes(sql, "projects")
    const definitions = indexDefinitionsOf(rows)

    assert.deepStrictEqual(indexNamesOf(rows), [...PROJECT_INDEX_NAMES].toSorted(compareText))
    assert.match(definitions.get("projects_created_at_id_idx") ?? "", /\(created_at, id\)/u)
    assert.match(
      definitions.get("projects_workspace_path_key") ?? "",
      /UNIQUE INDEX .*\(workspace_path\)/u,
    )

    const constraints = yield* sql`
      SELECT conname, contype FROM pg_constraint
      WHERE conrelid = 'projects'::regclass AND contype IN ('p', 'u')
    `

    assert.deepStrictEqual(constraints.map((row) => String(row["conname"])).toSorted(compareText), [
      "projects_pkey",
      "projects_workspace_path_key",
    ])

    const id = crypto.randomUUID()
    const path = `/work/${id}`

    yield* sql`
      INSERT INTO projects (id, name, workspace_path, created_at, updated_at)
      VALUES (${id}, 'Project', ${path}, now(), now())
    `

    const duplicate = yield* Effect.flip(
      sql`
        INSERT INTO projects (id, name, workspace_path, created_at, updated_at)
        VALUES (${crypto.randomUUID()}, 'Other', ${path}, now(), now())
      `,
    )

    assert.deepStrictEqual(rejectionOf(duplicate), {
      code: "23505",
      constraint: "projects_workspace_path_key",
      column: undefined,
    })

    const missingUpdatedAt = yield* Effect.flip(
      sql`
        INSERT INTO projects (id, name, workspace_path, created_at)
        VALUES (${crypto.randomUUID()}, 'Gap', ${`/work/${crypto.randomUUID()}`}, now())
      `,
    )

    assert.deepStrictEqual(rejectionOf(missingUpdatedAt), {
      code: "23502",
      constraint: undefined,
      column: "updated_at",
    })

    const malformedId = yield* Effect.flip(
      sql`
        INSERT INTO projects (id, name, workspace_path, created_at, updated_at)
        VALUES ('not-a-uuid', 'Bad', ${`/work/${crypto.randomUUID()}`}, now(), now())
      `,
    )

    assert.deepStrictEqual(rejectionOf(malformedId), {
      code: "22P02",
      constraint: undefined,
      column: undefined,
    })
  }).pipe(Effect.orDie)

const assertFreshSchema = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const applied = yield* runMigrations(migrations)

    assert.deepStrictEqual(migrationIdsOf(applied), [1, 2, 3, 4, 5, 6, 7, 8, 9])
    assert.deepStrictEqual(yield* readColumns(sql, "runs"), FRESH_COLUMNS)

    yield* assertTimestampTypes(sql)
    yield* assertStatusRules(sql)
    yield* assertIndexSet(sql)
    yield* assertProjectsSchema(sql)

    const accepted = yield* sql`
      INSERT INTO runs (id, prompt, status, created_at, updated_at)
      VALUES ('r-live', 'x', 'needs-you', now(), now())
      RETURNING started_at, finished_at
    `

    assert.isNull(accepted[0]?.["started_at"])
    assert.isNull(accepted[0]?.["finished_at"])
  }).pipe(Effect.orDie)

const assertUpgradePath = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const first = yield* runMigrations(beforeProjects())

    assert.deepStrictEqual(migrationIdsOf(first), [1, 2, 3])

    yield* sql`
      INSERT INTO runs (id, prompt, status, created_at, updated_at)
      VALUES ('r-upgraded', 'legacy', 'working', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    `

    const second = yield* runMigrations(migrations)

    assert.deepStrictEqual(migrationIdsOf(second), [4, 5, 6, 7, 8, 9])

    const rows = yield* sql`SELECT id, status FROM runs WHERE id = 'r-upgraded'`

    assert.deepStrictEqual(
      rows.map((row) => [row["id"], row["status"]]),
      [["r-upgraded", "working"]],
    )

    // The upgraded DB still has the final constraints/indexes.
    yield* assertTimestampTypes(sql)
    yield* assertStatusRules(sql)
    yield* assertIndexSet(sql)
    yield* assertProjectsSchema(sql)

    // Idempotency: re-applying 0003 directly is a no-op error-wise, and the
    // migrator re-run reports nothing new.
    yield* migrationById("0003_runs_indexes")
    yield* migrationById("0003_runs_indexes")
    yield* migrationById("0004_create_projects")
    yield* migrationById("0004_create_projects")
    yield* assertIndexSet(sql)
    yield* assertProjectsSchema(sql)

    const third = yield* runMigrations(migrations)

    assert.deepStrictEqual(migrationIdsOf(third), [])
  }).pipe(Effect.orDie)

const freshDatabaseLayer = PgliteClient.layer({})
const upgradedDatabaseLayer = PgliteClient.layer({})

layer(freshDatabaseLayer)("schema final: fresh install", (it) => {
  it.effect("applies 0001→0004 and the final column/constraint/index sets", () =>
    Effect.gen(function* () {
      yield* assertFreshSchema(yield* SqlClient.SqlClient)
    }),
  )
})

layer(upgradedDatabaseLayer)("schema final: 0003→0004 upgrade", (it) => {
  it.effect(
    "keeps 0001–0003 rows, applies 0004, re-asserts the final rules and is idempotent",
    () =>
      Effect.gen(function* () {
        yield* assertUpgradePath(yield* SqlClient.SqlClient)
      }),
  )
})
