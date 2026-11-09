import { RunIdSchema, RUN_STATUSES, type RunEvent, type RunStatus } from "@worca-next/contracts"
import { newRun, transitionRun, type Run, type RunTransitionError } from "@worca-next/domain"
import { assert, layer } from "@effect/vitest"
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import type { MappedSqlError } from "../rows.ts"
import {
  CheckViolationError,
  mapSqlError,
  NotNullViolationError,
  UnexpectedSqlError,
  UniqueViolationError,
} from "../rows.ts"
import { dbLiveForTests } from "./db-backend.ts"
import { RunsRepository } from "../runs-repository.ts"
import { RUN_FIELDS } from "../runs-row.ts"
import { rejectionOf } from "./sql-error-fixtures.ts"

const DbTestLayer = RunsRepository.layer.pipe(Layer.provideMerge(dbLiveForTests))

const at = (iso: string): DateTime.Utc => Schema.decodeSync(Schema.DateTimeUtcFromString)(iso)
const T0 = at("2026-11-08T00:00:00.000Z")
const T1 = at("2026-11-08T00:01:00.000Z")
const T2 = at("2026-11-08T00:02:00.000Z")

/** The events that reach each status from a fresh `waiting` run, in order. */
const EVENTS_TO: Readonly<Record<RunStatus, readonly (readonly [RunEvent, DateTime.Utc])[]>> = {
  waiting: [],
  starting: [["start", T1]],
  working: [
    ["start", T1],
    ["progress", T2],
  ],
  "needs-you": [
    ["start", T1],
    ["progress", T2],
    ["ask", T2],
  ],
  paused: [
    ["start", T1],
    ["progress", T2],
    ["pause", T2],
  ],
  interrupted: [
    ["start", T1],
    ["progress", T2],
    ["interrupt", T2],
  ],
  done: [
    ["start", T1],
    ["progress", T2],
    ["finish", T2],
  ],
  failed: [
    ["start", T1],
    ["progress", T2],
    ["fail", T2],
  ],
  cancelled: [["cancel", T1]],
}

const runInStatus = (status: RunStatus): Effect.Effect<Run, RunTransitionError> =>
  Effect.gen(function* () {
    let run = newRun("Do work", { now: T0 })

    for (const [event, when] of EVENTS_TO[status]) {
      run = yield* transitionRun(run, event, when)
    }

    return run
  })

const statusesOfRuns = (runs: readonly Run[]): readonly string[] => runs.map((run) => run.status)

const createdMillisOf = (runs: readonly Run[]): readonly number[] =>
  runs.map((run) => DateTime.toEpochMillis(run.createdAt))

const promptsOf = (runs: readonly Run[]): readonly string[] => runs.map((run) => run.prompt)

const newestFirst = (left: number, right: number): number => right - left

const orderedPrompts = (runs: readonly Run[]): readonly string[] =>
  promptsOf(
    runs.filter((run) => run.prompt.startsWith("order-") && !run.prompt.startsWith("order-tie-")),
  )

const tiedIdsOf = (runs: readonly Run[]): readonly string[] =>
  runs.filter((run) => run.prompt.startsWith("order-tie-")).map((run) => run.id)

const fixedTieId = (id: string) => Schema.decodeSync(RunIdSchema)(id)

/** Derived from the row schema, so a new RUN_FIELDS column is covered too. */
const ROW_COLUMNS: readonly string[] = Object.keys(RUN_FIELDS)

const millisValue = (value: unknown): number =>
  value instanceof Date ? value.getTime() : Date.parse(String(value))

const isTimestampColumn = (column: string): boolean =>
  column === "created_at" || column === "updated_at"

/** The comparable form of a raw column value: timestamps as epoch millis. */
const comparable = (column: string, value: unknown): unknown =>
  isTimestampColumn(column) && value !== null && value !== undefined ? millisValue(value) : value

/** The expected raw value for one row-schema column of an inserted run. */
const expectedRunColumn = (column: string, run: Run): unknown => {
  switch (column) {
    case "id":
      return run.id
    case "prompt":
      return run.prompt
    case "status":
      return run.status
    case "created_at":
      return DateTime.toEpochMillis(run.createdAt)
    case "started_at":
      return null
    case "finished_at":
      return null
    case "updated_at":
      return DateTime.toEpochMillis(run.updatedAt)
    default:
      return undefined
  }
}

const realizedColumnsOf = (
  row: Readonly<Record<string, unknown>>,
  columns: readonly string[],
): readonly string[] => columns.filter((column) => Object.hasOwn(row, column))

/** The ordering contract both implementations share: newest-first by
 *  created_at, id tie-break, and a self-contained three-row set. */
interface ListableRepository {
  readonly insert: (run: Run) => Effect.Effect<void, MappedSqlError>
  readonly list: Effect.Effect<ReadonlyArray<Run>, MappedSqlError>
}

const assertOrderingContract = (
  repository: ListableRepository,
): Effect.Effect<void, MappedSqlError> =>
  Effect.gen(function* () {
    const oldest = newRun("order-oldest", { now: at("2030-01-01T00:00:00.000Z") })
    const middle = newRun("order-middle", { now: at("2030-01-01T00:01:00.000Z") })
    const newest = newRun("order-newest", { now: at("2030-01-01T00:02:00.000Z") })

    for (const run of [middle, newest, oldest]) {
      yield* repository.insert(run)
    }

    const tieWhen = at("2030-01-01T00:03:00.000Z")
    const tieA = newRun("order-tie-a", { id: fixedTieId("order-tie-1"), now: tieWhen })
    const tieB = newRun("order-tie-b", { id: fixedTieId("order-tie-2"), now: tieWhen })

    for (const run of [tieA, tieB]) {
      yield* repository.insert(run)
    }

    const listed = yield* repository.list
    const millis = createdMillisOf(listed)
    const tiedIds = tiedIdsOf(listed)

    assert.deepStrictEqual(millis, [...millis].toSorted(newestFirst))
    assert.deepStrictEqual(orderedPrompts(listed), ["order-newest", "order-middle", "order-oldest"])
    // Same created_at, chosen ids: `id DESC` must put "…-2" before "…-1" on both
    // implementations (fixed expectation, not the observed order).
    assert.deepStrictEqual(tiedIds, ["order-tie-2", "order-tie-1"])
  })

const sortedStatuses = (statuses: Iterable<string>): readonly string[] => [...statuses].toSorted()

layer(DbTestLayer)("RunsRepository (PGlite lifecycle)", (it) => {
  it.effect("round-trips every lifecycle status and its timestamps", () =>
    Effect.gen(function* () {
      const repository = yield* RunsRepository
      const inserted = new Map<string, Run>()

      for (const status of RUN_STATUSES) {
        const run = yield* runInStatus(status)
        yield* repository.insert(run)
        inserted.set(status, run)

        const found = Option.getOrThrow(yield* repository.findById(run.id))

        assert.strictEqual(found.status, status)
        assert.strictEqual(found.prompt, "Do work")
        assert.strictEqual(
          DateTime.toEpochMillis(found.updatedAt),
          DateTime.toEpochMillis(run.updatedAt),
        )
        assert.strictEqual(found.startedAt !== undefined, run.startedAt !== undefined)
        assert.strictEqual(found.finishedAt !== undefined, run.finishedAt !== undefined)

        if (run.startedAt !== undefined) {
          assert.strictEqual(
            DateTime.toEpochMillis(found.startedAt ?? T0),
            DateTime.toEpochMillis(run.startedAt),
          )
        }

        if (run.finishedAt !== undefined) {
          assert.strictEqual(
            DateTime.toEpochMillis(found.finishedAt ?? T0),
            DateTime.toEpochMillis(run.finishedAt),
          )
        }
      }

      const cancelled = inserted.get("cancelled")

      assert.isDefined(cancelled)
      assert.isUndefined(cancelled?.startedAt)
      assert.isUndefined(cancelled?.finishedAt)

      const all = yield* repository.list

      assert.deepStrictEqual(sortedStatuses(statusesOfRuns(all)), sortedStatuses(RUN_STATUSES))
    }),
  )

  it.effect("persists a transitioned run via update", () =>
    Effect.gen(function* () {
      const repository = yield* RunsRepository
      const created = newRun("update-target", { now: at("2032-01-01T00:00:00.000Z") })
      yield* repository.insert(created)

      const cancelled = yield* transitionRun(created, "cancel", at("2032-01-01T00:01:00.000Z"))

      const expected = { status: created.status, updatedAt: created.updatedAt }

      assert.isTrue(yield* repository.update(cancelled, expected))
      // The stored state changed, so the same expected state is stale.
      assert.isFalse(yield* repository.update(cancelled, expected))
      const staleTime = { status: "cancelled" as const, updatedAt: at("2032-01-01T00:02:00.000Z") }
      const staleStatus = { status: "waiting" as const, updatedAt: cancelled.updatedAt }

      assert.isFalse(yield* repository.update(cancelled, staleTime))
      assert.isFalse(yield* repository.update(cancelled, staleStatus))
      const found = Option.getOrThrow(yield* repository.findById(created.id))

      assert.strictEqual(found.status, "cancelled")
      assert.strictEqual(
        DateTime.toEpochMillis(found.updatedAt),
        DateTime.toEpochMillis(at("2032-01-01T00:01:00.000Z")),
      )
    }),
  )

  it.effect("lists newest-first by created_at (SQL)", () =>
    Effect.gen(function* () {
      yield* assertOrderingContract(yield* RunsRepository)
    }),
  )

  it.effect("maps a duplicate insert to UniqueViolationError (23505)", () =>
    Effect.gen(function* () {
      const repository = yield* RunsRepository
      const run = newRun("duplicate", { now: at("2031-02-01T00:00:00.000Z") })

      yield* repository.insert(run)

      const failure = yield* Effect.flip(repository.insert(run))

      assert.isTrue(failure instanceof UniqueViolationError)

      if (failure instanceof UniqueViolationError) {
        assert.strictEqual(failure.sqlState, "23505")
        assert.strictEqual(failure.constraint, "runs_pkey")
      }
    }),
  )

  it.effect("maps real PGlite unknown-SQLSTATE failures with the driver message", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const division = sql`SELECT 1/0`.pipe(Effect.mapError(mapSqlError))
      const failure = yield* Effect.flip(division)

      assert.isTrue(failure instanceof UnexpectedSqlError)

      if (failure instanceof UnexpectedSqlError) {
        assert.strictEqual(failure.sqlState, "22012")
        assert.include(failure.message.toLowerCase(), "division by zero")
      }
    }),
  )

  it.effect("keeps every value aligned with its RUN_FIELDS column on insert", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const repository = yield* RunsRepository
      const run = newRun("aligned", { now: at("2031-03-01T00:00:00.000Z") })

      yield* repository.insert(run)

      const rows = yield* sql`SELECT * FROM runs WHERE id = ${run.id}`
      const row = rows[0]

      assert.isDefined(row)

      if (row !== undefined) {
        // Each column is checked BY NAME: a wrong `valueOf` mapping (or a value
        // bound to the wrong field) surfaces here instead of corrupting a row.
        // A pure RUN_FIELDS reorder cannot mispair by construction (the record
        // and the generated INSERT share one key order).
        assert.deepStrictEqual(realizedColumnsOf(row, ROW_COLUMNS), [...ROW_COLUMNS])

        for (const column of ROW_COLUMNS) {
          assert.deepStrictEqual(
            comparable(column, row[column]),
            expectedRunColumn(column, run),
            `column ${column}`,
          )
        }
      }
    }),
  )

  it.effect("maps CHECK and NOT NULL violations from PGlite", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const checkInsert = sql`
        INSERT INTO runs (id, prompt, status, created_at, updated_at)
        VALUES ('r-check', 'x', 'bogus', now(), now())
      `.pipe(Effect.mapError(mapSqlError))
      const checkFailure = yield* Effect.flip(checkInsert)

      assert.isTrue(checkFailure instanceof CheckViolationError)

      if (checkFailure instanceof CheckViolationError) {
        assert.strictEqual(checkFailure.sqlState, "23514")
        assert.strictEqual(checkFailure.constraint, "runs_status_check")
      }

      const notNullInsert = sql`
        INSERT INTO runs (id, prompt, status, created_at) VALUES ('r-null', 'x', 'waiting', now())
      `.pipe(Effect.mapError(mapSqlError))
      const notNullFailure = yield* Effect.flip(notNullInsert)

      assert.isTrue(notNullFailure instanceof NotNullViolationError)

      if (notNullFailure instanceof NotNullViolationError) {
        assert.strictEqual(notNullFailure.sqlState, "23502")
        assert.strictEqual(notNullFailure.column, "updated_at")
      }
    }),
  )

  it.effect("rejects the retired queued/running statuses at the CHECK", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      for (const legacy of ["queued", "running"]) {
        const rejected = yield* Effect.flip(
          sql`
            INSERT INTO runs (id, prompt, status, created_at, updated_at)
            VALUES (${crypto.randomUUID()}, 'legacy', ${legacy}, now(), now())
          `,
        )

        assert.deepStrictEqual(rejectionOf(rejected), {
          code: "23514",
          constraint: "runs_status_check",
          column: undefined,
        })
      }
    }),
  )
})

layer(RunsRepository.layerMemory)("RunsRepository (memory)", (it) => {
  it.effect("lists newest-first by created_at (memory)", () =>
    Effect.gen(function* () {
      yield* assertOrderingContract(yield* RunsRepository)
    }),
  )
})
