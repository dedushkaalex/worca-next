import { PgliteClient, PgliteMigrator } from "@effect/sql-pglite"
import { assert, layer } from "@effect/vitest"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import type { Row } from "effect/sql/SqlConnection"
import { RUN_STATUSES } from "@worca-next/contracts"
import { migrations } from "../migrations.ts"
import { indexNamesOf, migrationIdsOf, rejectionOf } from "./sql-error-fixtures.ts"

type MigrationRecord = Record<string, (typeof migrations)[string]>

const subsetOf = (...ids: readonly string[]): MigrationRecord =>
  Object.fromEntries(
    Object.entries(migrations).filter(([id]) => ids.some((want) => id.startsWith(want))),
  )

const runMigrations = (record: MigrationRecord) =>
  PgliteMigrator.run({ loader: PgliteMigrator.fromRecord(record) })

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

const FRESH_COLUMNS: readonly ColumnFact[] = [
  { name: "id", type: "text", nullable: "NO" },
  { name: "prompt", type: "text", nullable: "NO" },
  { name: "status", type: "text", nullable: "NO" },
  { name: "created_at", type: "timestamp with time zone", nullable: "NO" },
  { name: "started_at", type: "timestamp with time zone", nullable: "YES" },
  { name: "finished_at", type: "timestamp with time zone", nullable: "YES" },
  { name: "updated_at", type: "timestamp with time zone", nullable: "NO" },
]

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

const assertFreshSchema = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const applied = yield* runMigrations(migrations)

    assert.deepStrictEqual(migrationIdsOf(applied), [1, 2, 3])

    const columns = columnsOf(
      yield* sql`
        SELECT column_name, data_type, is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'runs'
        ORDER BY ordinal_position
      `,
    )

    assert.deepStrictEqual(columns, FRESH_COLUMNS)

    const names = indexNamesOf(
      yield* sql`
        SELECT indexname FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'runs'
      `,
    )

    assert.deepStrictEqual(names, [
      "runs_created_at_idx",
      "runs_pkey",
      "runs_status_created_at_idx",
    ])

    const definitions = indexDefinitionsOf(
      yield* sql`
        SELECT indexname, indexdef FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'runs'
      `,
    )

    assert.match(definitions.get("runs_status_created_at_idx") ?? "", /\(status, created_at\)/u)
    assert.match(definitions.get("runs_created_at_idx") ?? "", /\(created_at\)/u)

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

    const accepted = yield* sql`
      INSERT INTO runs (id, prompt, status, created_at, updated_at)
      VALUES ('r-live', 'x', 'needs-you', now(), now())
      RETURNING started_at, finished_at
    `

    assert.isNull(accepted[0]?.["started_at"])
    assert.isNull(accepted[0]?.["finished_at"])
  })

const assertUpgradePath = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const first = yield* runMigrations(subsetOf("0001_", "0002_"))

    assert.deepStrictEqual(migrationIdsOf(first), [1, 2])

    yield* sql`
      INSERT INTO runs (id, prompt, status, created_at, updated_at)
      VALUES ('r-upgraded', 'legacy', 'working', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    `

    const second = yield* runMigrations(migrations)

    assert.deepStrictEqual(migrationIdsOf(second), [3])

    const rows = yield* sql`SELECT id, status FROM runs WHERE id = 'r-upgraded'`

    assert.deepStrictEqual(
      rows.map((row) => [row["id"], row["status"]]),
      [["r-upgraded", "working"]],
    )

    const names = indexNamesOf(
      yield* sql`
        SELECT indexname FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'runs'
      `,
    )

    assert.includeMembers([...names], ["runs_status_created_at_idx", "runs_created_at_idx"])
  })

const freshDatabaseLayer = PgliteClient.layer({})
const upgradedDatabaseLayer = PgliteClient.layer({})

layer(freshDatabaseLayer)("runs schema final: fresh install", (it) => {
  it.effect("applies 0001→0003 and the final column/constraint/index set", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      yield* assertFreshSchema(sql)
    }),
  )
})

layer(upgradedDatabaseLayer)("runs schema final: 0002 upgrade", (it) => {
  it.effect("keeps 0002 rows, applies 0003 indexes", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      yield* assertUpgradePath(sql)
    }),
  )
})
