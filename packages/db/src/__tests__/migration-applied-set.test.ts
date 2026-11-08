import { PgliteClient } from "@effect/sql-pglite"
import { assert, describe, it, layer } from "@effect/vitest"
import { Effect, Exit, Layer, Ref } from "effect"
import { isFailure, isSuccess } from "effect/Result"
import { SqlClient } from "effect/sql"
import {
  MIGRATION_IDS,
  MIGRATIONS_TABLE,
  MigrationSetError,
  checkAppliedSet,
  checkedMigrations,
  planAppliedSet,
} from "../migration-applied-set.ts"
import { migrations } from "../migrations.ts"
import { migrationIdsOf, runMigrations } from "./migration-helpers.ts"

/** Canonical id at `index`; a missing one fails the test loudly with `-1`. */
const idAt = (index: number): number => MIGRATION_IDS[index] ?? -1

const middleId = (): number => idAt(1)

/** Last canonical id plus one: an id from a build the code does not have. */
const futureId = (): number => (MIGRATION_IDS.at(-1) ?? 0) + 1

const reasonOf = (applied: readonly number[]): string | undefined => {
  const result = planAppliedSet(applied)

  return isFailure(result) ? result.failure.reason : undefined
}

const errorOf = (applied: readonly number[]): MigrationSetError | undefined => {
  const result = planAppliedSet(applied)

  return isFailure(result) ? result.failure : undefined
}

const deleteRow = (sql: SqlClient.SqlClient, id: number) =>
  sql`DELETE FROM ${sql(MIGRATIONS_TABLE)} WHERE migration_id = ${id}`

const insertRow = (sql: SqlClient.SqlClient, id: number) =>
  sql`INSERT INTO ${sql(MIGRATIONS_TABLE)} (migration_id, name) VALUES (${id}, 'tampered')`

const applyMigrations = runMigrations(migrations).pipe(Effect.orDie)

/** Assert `checkAppliedSet` fails with the typed error and return it. */
const withoutId = (applied: readonly number[], id: number): readonly number[] =>
  applied.filter((migrationId) => migrationId !== id)

const checkFailure = Effect.gen(function* () {
  const exit = yield* Effect.exit(checkAppliedSet)

  assert.isTrue(Exit.isFailure(exit))

  const error = yield* Effect.flip(checkAppliedSet)

  if (!(error instanceof MigrationSetError)) {
    return yield* Effect.die(error)
  }

  return error
})

describe("MIGRATION_IDS", () => {
  it("is the numerically sorted, unique id set of the migrations record", () => {
    const keys = Object.keys(migrations)

    assert.strictEqual(MIGRATION_IDS.length, keys.length)
    assert.deepStrictEqual(
      MIGRATION_IDS,
      [...MIGRATION_IDS].toSorted((left, right) => left - right),
    )
    assert.strictEqual(new Set(MIGRATION_IDS).size, MIGRATION_IDS.length)

    for (const key of keys) {
      const [rawId] = key.split("_")
      const id = Number(rawId)

      assert.isTrue(MIGRATION_IDS.includes(id))
    }
  })
})

describe("planAppliedSet", () => {
  it("accepts an empty applied set and every exact prefix", () => {
    for (let length = 0; length <= MIGRATION_IDS.length; length += 1) {
      const applied = MIGRATION_IDS.slice(0, length)
      const result = planAppliedSet(applied)

      assert.isTrue(isSuccess(result))

      if (isSuccess(result)) {
        assert.deepStrictEqual(result.success, applied)
      }
    }
  })

  it("rejects an unknown applied id", () => {
    const applied = [...MIGRATION_IDS, futureId()]
    const error = errorOf(applied)

    assert.strictEqual(reasonOf(applied), "unknown-id")
    assert.deepStrictEqual(error?.expected, MIGRATION_IDS)
    assert.deepStrictEqual(error?.applied, applied)
  })

  it("rejects a gap where an earlier canonical id is missing", () => {
    // First id missing: the set is not a prefix.
    assert.strictEqual(reasonOf([idAt(1)]), "gap")
    // Middle id skipped while a later one is applied.
    assert.strictEqual(reasonOf([idAt(0), idAt(2)]), "gap")
  })

  it("rejects the right prefix in the wrong order", () => {
    assert.strictEqual(reasonOf([idAt(1), idAt(0)]), "out-of-order")
  })

  it("rejects duplicate ids", () => {
    assert.strictEqual(reasonOf([idAt(0), idAt(0)]), "duplicate")
  })
})

layer(PgliteClient.layer({}))("applied set: fresh database", (test) => {
  test.effect("accepts a database with no tracking table yet", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* checkAppliedSet, [])
    }),
  )
})

layer(PgliteClient.layer({}))("applied set: migrated database", (test) => {
  test.effect("accepts the set the real migrator built", () =>
    Effect.gen(function* () {
      const applied = yield* applyMigrations

      assert.deepStrictEqual(migrationIdsOf(applied), MIGRATION_IDS)
      assert.deepStrictEqual(yield* checkAppliedSet, MIGRATION_IDS)
    }),
  )
})

layer(PgliteClient.layer({}))("applied set: unknown tampered row", (test) => {
  test.effect("fails closed with unknown-id and the expected/applied ids", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      yield* applyMigrations
      yield* insertRow(sql, futureId())

      const error = yield* checkFailure

      assert.strictEqual(error.reason, "unknown-id")
      assert.deepStrictEqual(error.expected, MIGRATION_IDS)
      assert.deepStrictEqual(error.applied, [...MIGRATION_IDS, futureId()])
    }),
  )
})

layer(PgliteClient.layer({}))("applied set: deleted mid row", (test) => {
  test.effect("fails closed with gap instead of silently re-running the migration", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const id = middleId()

      yield* applyMigrations
      yield* deleteRow(sql, id)

      const error = yield* checkFailure

      assert.strictEqual(error.reason, "gap")
      assert.deepStrictEqual(error.applied, withoutId(MIGRATION_IDS, id))
    }),
  )
})

layer(PgliteClient.layer({}))("applied set: startup composition", (test) => {
  test.effect("refuses to run the migrator on a tampered applied set", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      yield* applyMigrations
      yield* deleteRow(sql, middleId())

      const migrated = yield* Ref.make(false)
      const layerUnderTest = checkedMigrations(Ref.set(migrated, true))
      const exit = yield* Layer.build(layerUnderTest).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.exit,
      )

      assert.isTrue(Exit.isFailure(exit))
      assert.isFalse(yield* Ref.get(migrated))
    }),
  )
})
