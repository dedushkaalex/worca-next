import { PgliteClient, PgliteMigrator } from "@effect/sql-pglite"
import { assert, layer } from "@effect/vitest"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import type { Row } from "effect/sql/SqlConnection"
import { migrations } from "../migrations.ts"
import { millisOf, rejectionOf, statusesOf } from "./sql-error-fixtures.ts"

/** The bare client: the test drives the migrator per phase itself, so the
 *  0001-only scope comes from `legacyOnly()`, not from this layer. */
const LegacyLayer = PgliteClient.layer({})

type MigrationRecord = Record<string, (typeof migrations)[string]>

const legacyOnly = (): MigrationRecord =>
  Object.fromEntries(Object.entries(migrations).filter(([id]) => id === "0001_create_runs"))

const migrationIds = (
  applied: ReadonlyArray<readonly [id: number, name: string]>,
): readonly number[] => applied.map(([id]) => id)

/** The REAL migrator: it owns the tracking table and the applied set, so the
 *  0001 → seed → 0002 sequence is the same code path a deployed upgrade takes. */
const runMigrations = (record: MigrationRecord) =>
  PgliteMigrator.run({ loader: PgliteMigrator.fromRecord(record) })

interface BookendFlags {
  readonly started: boolean
  readonly finished: boolean
  readonly updatedMatchesCreated: boolean
  readonly startedMatchesCreated: boolean | null
  readonly finishedMatchesCreated: boolean | null
}

const flagsOf = (row: Row): BookendFlags => ({
  started: row["started_at"] !== null,
  finished: row["finished_at"] !== null,
  updatedMatchesCreated: millisOf(row["updated_at"]) === millisOf(row["created_at"]),
  startedMatchesCreated:
    row["started_at"] === null ? null : millisOf(row["started_at"]) === millisOf(row["created_at"]),
  finishedMatchesCreated:
    row["finished_at"] === null
      ? null
      : millisOf(row["finished_at"]) === millisOf(row["created_at"]),
})

const flagsOfAll = (rows: readonly Row[]): readonly BookendFlags[] =>
  rows.map((row) => flagsOf(row))

layer(LegacyLayer)("run migrations (PGlite)", (it) => {
  it.effect("upgrades legacy rows and enforces the row model", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      const firstApplied = yield* runMigrations(legacyOnly())

      assert.deepStrictEqual(migrationIds(firstApplied), [1])

      yield* sql`
        INSERT INTO runs (id, prompt, status, created_at)
        VALUES
          ('r-waiting', 'legacy', 'queued', '2026-01-01T00:00:00.000Z'),
          ('r-working', 'legacy', 'running', '2026-01-01T00:00:00.000Z'),
          ('r-done', 'legacy', 'done', '2026-01-01T00:00:00.000Z'),
          ('r-failed', 'legacy', 'failed', '2026-01-01T00:00:00.000Z')
      `

      const secondApplied = yield* runMigrations(migrations)

      assert.deepStrictEqual(migrationIds(secondApplied), [2])

      const rows = yield* sql`SELECT id, status, created_at, started_at, finished_at, updated_at
        FROM runs ORDER BY id`

      assert.deepStrictEqual(statusesOf(rows), ["done", "failed", "waiting", "working"])
      assert.deepStrictEqual(flagsOfAll(rows), [
        {
          started: true,
          finished: true,
          updatedMatchesCreated: true,
          startedMatchesCreated: true,
          finishedMatchesCreated: true,
        },
        {
          started: true,
          finished: true,
          updatedMatchesCreated: true,
          startedMatchesCreated: true,
          finishedMatchesCreated: true,
        },
        {
          started: false,
          finished: false,
          updatedMatchesCreated: true,
          startedMatchesCreated: null,
          finishedMatchesCreated: null,
        },
        {
          started: true,
          finished: false,
          updatedMatchesCreated: true,
          startedMatchesCreated: true,
          finishedMatchesCreated: null,
        },
      ])

      const retired = yield* Effect.flip(
        sql`
          INSERT INTO runs (id, prompt, status, created_at, updated_at)
          VALUES ('r-retired', 'legacy', 'queued', now(), now())
        `,
      )

      assert.deepStrictEqual(rejectionOf(retired), {
        code: "23514",
        constraint: "runs_status_check",
        column: undefined,
      })

      const missingUpdatedAt = yield* Effect.flip(
        sql`
          INSERT INTO runs (id, prompt, status, created_at)
          VALUES ('r-gap', 'legacy', 'waiting', now())
        `,
      )

      assert.deepStrictEqual(rejectionOf(missingUpdatedAt), {
        code: "23502",
        constraint: undefined,
        column: "updated_at",
      })
    }),
  )
})
