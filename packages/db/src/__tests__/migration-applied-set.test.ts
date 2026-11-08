import { PgliteMigrator, PgliteClient } from "@effect/sql-pglite"
import { assert, describe, it, layer } from "@effect/vitest"
import { Cause, Effect, Exit, Layer, Ref } from "effect"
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

/** Canonical id at `index`; the set has at least four ids (asserted below), so
 *  `-1` only appears if a fixture change slipped through and fails the test. */
const idAt = (index: number): number => MIGRATION_IDS[index] ?? -1

const secondId = (): number => idAt(1)

/** Last canonical id plus one: an id from a build the code does not have. */
const futureId = (): number => (MIGRATION_IDS.at(-1) ?? 0) + 1

const compareIds = (left: number, right: number): number => left - right

const idsOf = (loaded: ReadonlyArray<readonly [number, string, unknown]>): readonly number[] =>
  loaded.map(([id]) => id)

const oneBasedIds = (length: number): readonly number[] =>
  Array.from({ length }, (_, index) => index + 1)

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

const withoutId = (applied: readonly number[], id: number): readonly number[] =>
  applied.filter((migrationId) => migrationId !== id)

/** The `MigrationSetError` a failed observation carries, or undefined. */
const typedFailureOf = <A, E>(exit: Exit.Exit<A, E>): MigrationSetError | undefined => {
  if (!Exit.isFailure(exit)) {
    return undefined
  }

  const failed = exit.cause.reasons.find(Cause.isFailReason)?.error

  return failed instanceof MigrationSetError ? failed : undefined
}

/** Describe the typed failure of one `checkAppliedSet` observation. */
const checkFailure = Effect.gen(function* () {
  const failed = typedFailureOf(yield* Effect.exit(checkAppliedSet()))

  return failed ?? (yield* Effect.die("expected a MigrationSetError"))
})

describe("MIGRATION_IDS", () => {
  it.effect("matches the migrator's own loader order", () =>
    Effect.gen(function* () {
      const loaded = yield* PgliteMigrator.fromRecord(migrations)

      // The executable parser is the oracle: a key it drops would make a
      // correctly migrated database look like an `unknown-id` divergence.
      assert.deepStrictEqual(MIGRATION_IDS, idsOf(loaded))
      assert.deepStrictEqual(MIGRATION_IDS, [...MIGRATION_IDS].toSorted(compareIds))
      assert.strictEqual(new Set(MIGRATION_IDS).size, MIGRATION_IDS.length)
      assert.isAtLeast(MIGRATION_IDS.length, 4)
      assert.deepStrictEqual(MIGRATION_IDS, oneBasedIds(MIGRATION_IDS.length))
    }),
  )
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
      assert.deepStrictEqual(yield* checkAppliedSet(), [])
    }),
  )
})

layer(PgliteClient.layer({}))("applied set: migrated database", (test) => {
  test.effect("accepts the set the real migrator built", () =>
    Effect.gen(function* () {
      const applied = yield* applyMigrations

      assert.deepStrictEqual(migrationIdsOf(applied), MIGRATION_IDS)
      assert.deepStrictEqual(yield* checkAppliedSet(), MIGRATION_IDS)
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
  test.effect("fails closed with gap instead of continuing on a non-prefix schema", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const id = secondId()

      yield* applyMigrations
      yield* deleteRow(sql, id)

      const error = yield* checkFailure

      assert.strictEqual(error.reason, "gap")
      assert.deepStrictEqual(error.applied, withoutId(MIGRATION_IDS, id))
    }),
  )
})

layer(PgliteClient.layer({}))("applied set: custom tracking table", (test) => {
  test.effect("checks the same table the migrator was configured with", () =>
    Effect.gen(function* () {
      const custom = "custom_migrations"

      yield* PgliteMigrator.run({
        loader: PgliteMigrator.fromRecord(migrations),
        table: custom,
      }).pipe(Effect.orDie)

      // The default table sees nothing (empty is a legal prefix); the configured
      // table is the one that proves the applied set matches.
      assert.deepStrictEqual(yield* checkAppliedSet(), [])
      assert.deepStrictEqual(yield* checkAppliedSet(custom), MIGRATION_IDS)
    }),
  )
})

layer(PgliteClient.layer({}))("applied set: quoted tracking table", (test) => {
  test.effect("finds a mixed-case table by its created identifier", () =>
    Effect.gen(function* () {
      const custom = "MyMigrations"

      yield* PgliteMigrator.run({
        loader: PgliteMigrator.fromRecord(migrations),
        table: custom,
      }).pipe(Effect.orDie)

      assert.deepStrictEqual(yield* checkAppliedSet(custom), MIGRATION_IDS)

      // The table was found (not treated as absent): a real gap is reported.
      const sql = yield* SqlClient.SqlClient

      yield* sql`DELETE FROM ${sql(custom)} WHERE migration_id = ${idAt(0)}`

      const failed = typedFailureOf(yield* Effect.exit(checkAppliedSet(custom)))

      assert.strictEqual(failed?.reason, "gap")
    }),
  )
})

layer(PgliteClient.layer({}))("applied set: startup composition", (test) => {
  test.effect("refuses to run the migrator on a tampered applied set", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      yield* applyMigrations
      yield* deleteRow(sql, secondId())

      const migrated = yield* Ref.make(false)
      const layerUnderTest = checkedMigrations(Ref.set(migrated, true))
      const exit = yield* Layer.build(layerUnderTest).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.exit,
      )

      assert.strictEqual(typedFailureOf(exit)?.reason, "gap")
      assert.isFalse(yield* Ref.get(migrated))
    }),
  )
})
