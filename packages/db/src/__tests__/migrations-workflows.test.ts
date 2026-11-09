import { PgliteClient } from "@effect/sql-pglite"
import { assert, layer } from "@effect/vitest"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import type { Row } from "effect/sql/SqlConnection"
import { migrations } from "../migrations.ts"
import { indexNamesOf, migrationIdsOf, runMigrations, subsetOf } from "./migration-helpers.ts"
import { rejectionOf } from "./sql-error-fixtures.ts"

const PROJECT_ID = "11111111-1111-4111-8111-111111111111"
const WORKFLOW_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const GRAPH = '{"version":2,"nodes":[],"wires":[]}'

interface ColumnFact {
  readonly name: string
  readonly type: string
  readonly nullable: string
}

const projectIdsOf = (rows: readonly Row[]): readonly unknown[] => rows.map((row) => row["id"])

const columnsOf = (rows: readonly Row[]): readonly ColumnFact[] =>
  rows.map((row) => ({
    name: String(row["column_name"]),
    type: String(row["data_type"]),
    nullable: String(row["is_nullable"]),
  }))

const columnsQuery = (sql: SqlClient.SqlClient) =>
  sql`
    SELECT column_name, data_type, is_nullable
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'workflows'
    ORDER BY ordinal_position
  `

const insertProject = (sql: SqlClient.SqlClient) => sql`
  INSERT INTO projects (id, name, workspace_path, created_at, updated_at)
  VALUES (${PROJECT_ID}, 'Project', ${`/work/${PROJECT_ID}`}, now(), now())
`

const insertWorkflow = (sql: SqlClient.SqlClient, id: string, name: string) => sql`
  INSERT INTO workflows (id, project_id, name, graph, created_at, updated_at)
  VALUES (${id}, ${PROJECT_ID}, ${name}, ${GRAPH}::jsonb, now(), now())
`

const assertWorkflowSchema = (sql: SqlClient.SqlClient): Effect.Effect<void> =>
  Effect.gen(function* () {
    assert.deepStrictEqual(columnsOf(yield* columnsQuery(sql)), [
      { name: "id", type: "uuid", nullable: "NO" },
      { name: "project_id", type: "uuid", nullable: "NO" },
      { name: "name", type: "text", nullable: "NO" },
      { name: "graph", type: "jsonb", nullable: "NO" },
      { name: "created_at", type: "timestamp with time zone", nullable: "NO" },
      { name: "updated_at", type: "timestamp with time zone", nullable: "NO" },
    ])

    const names = indexNamesOf(
      yield* sql`
        SELECT indexname FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'workflows'
        ORDER BY indexname
      `,
    )

    assert.deepStrictEqual(names, [
      "workflows_pkey",
      "workflows_project_created_id_idx",
      "workflows_project_name_key",
    ])

    const fk = yield* sql`
      SELECT confdeltype FROM pg_constraint
      WHERE conname = 'workflows_project_id_fkey' AND conrelid = 'workflows'::regclass
    `

    assert.strictEqual(String(fk[0]?.["confdeltype"]), "c")

    const checks = yield* sql`
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'workflows'::regclass AND contype = 'c'
      ORDER BY conname
    `

    assert.deepStrictEqual(
      checks.map((row) => row["conname"]),
      ["workflows_name_not_empty", "workflows_times_ordered"],
    )
  }).pipe(Effect.orDie)

const assertWorkflowConstraints = (sql: SqlClient.SqlClient): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* insertProject(sql)
    yield* insertWorkflow(sql, WORKFLOW_ID, "release")

    const duplicate = yield* Effect.flip(
      insertWorkflow(sql, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "release"),
    )

    assert.deepStrictEqual(rejectionOf(duplicate), {
      code: "23505",
      constraint: "workflows_project_name_key",
      column: undefined,
    })

    const foreignKey = yield* Effect.flip(sql`
      INSERT INTO workflows (id, project_id, name, graph, created_at, updated_at)
      VALUES (
        'cccccccc-cccc-4ccc-8ccc-cccccccccccc', '99999999-9999-4999-8999-999999999999',
        'orphan', ${GRAPH}::jsonb, now(), now()
      )
    `)

    assert.deepStrictEqual(rejectionOf(foreignKey), {
      code: "23503",
      constraint: "workflows_project_id_fkey",
      column: undefined,
    })

    const emptyName = yield* Effect.flip(sql`
      INSERT INTO workflows (id, project_id, name, graph, created_at, updated_at)
      VALUES (
        'dddddddd-dddd-4ddd-8ddd-dddddddddddd', ${PROJECT_ID}, '',
        ${GRAPH}::jsonb, now(), now()
      )
    `)

    assert.deepStrictEqual(rejectionOf(emptyName), {
      code: "23514",
      constraint: "workflows_name_not_empty",
      column: undefined,
    })

    const backwards = yield* Effect.flip(sql`
      INSERT INTO workflows (id, project_id, name, graph, created_at, updated_at)
      VALUES (
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', ${PROJECT_ID}, 'backwards',
        ${GRAPH}::jsonb, now(), now() - interval '1 hour'
      )
    `)

    assert.deepStrictEqual(rejectionOf(backwards), {
      code: "23514",
      constraint: "workflows_times_ordered",
      column: undefined,
    })

    yield* sql`DELETE FROM projects WHERE id = ${PROJECT_ID}`

    const leftover = yield* sql`SELECT count(*)::int AS remaining FROM workflows`

    assert.strictEqual(leftover[0]?.["remaining"], 0)
  }).pipe(Effect.orDie)

const fresh = PgliteClient.layer({})
const upgraded = PgliteClient.layer({})

layer(fresh)("workflows schema: fresh install", (it) => {
  it.effect("applies 0001→0005 with the final schema and cascade behaviour", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const applied = yield* runMigrations(migrations)

      assert.deepStrictEqual(migrationIdsOf(applied), [1, 2, 3, 4, 5, 6, 7, 8, 9])

      yield* assertWorkflowSchema(sql)
      yield* assertWorkflowConstraints(sql)
    }),
  )
})

layer(upgraded)("workflows schema: 0004 upgrade", (it) => {
  it.effect("keeps existing projects and adds the workflows table", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const first = yield* runMigrations(subsetOf("0001_", "0002_", "0003_", "0004_"))

      assert.deepStrictEqual(migrationIdsOf(first), [1, 2, 3, 4])

      yield* insertProject(sql)

      const second = yield* runMigrations(migrations)

      assert.deepStrictEqual(migrationIdsOf(second), [5, 6, 7, 8, 9])

      const projects = yield* sql`SELECT id FROM projects`

      assert.deepStrictEqual(projectIdsOf(projects), [PROJECT_ID])

      yield* insertWorkflow(sql, WORKFLOW_ID, "after-upgrade")
      yield* assertWorkflowSchema(sql)
    }),
  )
})
