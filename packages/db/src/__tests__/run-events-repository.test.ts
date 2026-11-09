import { assert, layer } from "@effect/vitest"
import { RUN_EVENT_SCHEMA_VERSION, type RunId } from "@worca-next/contracts"
import { newRun } from "@worca-next/domain"
import { DateTime, Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import { dbLiveForTests } from "./db-backend.ts"
import { RunEventsRepository } from "../run-events-repository.ts"
import { RunsRepository } from "../runs-repository.ts"
import { UniqueViolationError } from "../rows.ts"

const DbTestLayer = Layer.mergeAll(RunsRepository.layer, RunEventsRepository.layer).pipe(
  Layer.provideMerge(dbLiveForTests),
)

const at = DateTime.makeUnsafe("2026-03-01T00:00:00.000Z")

const eventOf = (eventId: string, runId: RunId) => ({
  eventId,
  runId,
  schemaVersion: RUN_EVENT_SCHEMA_VERSION,
  type: "created" as const,
  payload: { status: "waiting" },
  occurredAt: at,
})

const idSequences = (
  list: ReadonlyArray<{ readonly eventId: string; readonly sequence: number }>,
): Array<readonly [string, number]> => list.map((event) => [event.eventId, event.sequence])

const getOrThrow = <A>(option: Option.Option<A>): A => {
  if (Option.isNone(option)) {
    throw new Error("expected Some")
  }

  return option.value
}

layer(DbTestLayer)("RunEventsRepository (PGlite)", (it) => {
  it.effect("persists the engine pin and graph hash with the run", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const runs = yield* RunsRepository
      const run = newRun("execution columns", { now: at })

      yield* runs.insertExecution({ run, engine: "mock", graphSnapshotHash: "sha256:abc" })

      const rows = yield* sql`
        SELECT engine, graph_snapshot_hash, heartbeat_at = updated_at AS seeded
        FROM runs WHERE id = ${run.id}
      `

      assert.deepStrictEqual(
        [rows[0]?.["engine"], rows[0]?.["graph_snapshot_hash"], rows[0]?.["seeded"]],
        ["mock", "sha256:abc", true],
      )
      assert.deepStrictEqual(Option.getOrNull(yield* runs.engineOf(run.id)), "mock")
      assert.isTrue(getOrThrow(yield* runs.findById(run.id)).status === "waiting")
    }),
  )

  it.effect("keeps the step event's nodeExecutionId on the paged read", () =>
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const events = yield* RunEventsRepository
      const run = newRun("step events", { now: at })

      yield* runs.insertExecution({ run, engine: "mock", graphSnapshotHash: undefined })
      yield* events.appendNext({
        ...eventOf("ev-step-0001", run.id),
        type: "step",
        nodeExecutionId: "node-exec-1",
        payload: { nodeId: "n_a", state: "running" },
      })

      const page = yield* events.listByRunPage(run.id, { limit: 10 })

      assert.strictEqual(page[0]?.nodeExecutionId, "node-exec-1")
      assert.strictEqual(page[0]?.type, "step")
    }),
  )

  it.effect("pages by the exclusive sequence cursor in ascending order", () =>
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const events = yield* RunEventsRepository
      const run = newRun("paged events", { now: at })

      yield* runs.insertExecution({ run, engine: "mock", graphSnapshotHash: undefined })

      for (let index = 0; index < 5; index += 1) {
        yield* events.appendNext(eventOf(`ev-page${index}`, run.id))
      }

      const first = yield* events.listByRunPage(run.id, { limit: 2 })
      const next = yield* events.listByRunPage(run.id, { after: 1, limit: 2 })
      const tail = yield* events.listByRunPage(run.id, { after: 3, limit: 10 })

      assert.deepStrictEqual(idSequences(first), [
        ["ev-page0", 0],
        ["ev-page1", 1],
      ])
      assert.deepStrictEqual(idSequences(next), [
        ["ev-page2", 2],
        ["ev-page3", 3],
      ])
      assert.deepStrictEqual(idSequences(tail), [["ev-page4", 4]])
      assert.deepStrictEqual(yield* events.listByRunPage(run.id, { after: 4, limit: 2 }), [])
    }),
  )

  it.effect("allocates gap-free sequences and rejects a duplicate event id", () =>
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const events = yield* RunEventsRepository
      const run = newRun("event store", { now: at })

      yield* runs.insertExecution({ run, engine: "mock", graphSnapshotHash: undefined })
      yield* events.appendNext(eventOf("ev-00000001", run.id))
      yield* events.appendNext(eventOf("ev-00000002", run.id))
      yield* events.appendNext({ ...eventOf("ev-00000003", run.id), type: "started" })

      const list = yield* events.listByRun(run.id)

      assert.deepStrictEqual(idSequences(list), [
        ["ev-00000001", 0],
        ["ev-00000002", 1],
        ["ev-00000003", 2],
      ])

      const duplicate = yield* Effect.flip(events.appendNext(eventOf("ev-00000001", run.id)))

      assert.isTrue(duplicate instanceof UniqueViolationError)
    }),
  )

  it.effect("cascades events with the run", () =>
    Effect.gen(function* () {
      const runs = yield* RunsRepository
      const events = yield* RunEventsRepository
      const run = newRun("cascade", { now: at })

      yield* runs.insertExecution({ run, engine: "mock", graphSnapshotHash: undefined })
      yield* events.appendNext(eventOf("ev-000cascade", run.id))
      // RunsRepository has no delete; delete through SQL to prove the FK cascade.
      const sql = yield* SqlClient.SqlClient

      yield* sql`DELETE FROM runs WHERE id = ${run.id}`

      assert.deepStrictEqual(yield* events.listByRun(run.id), [])
    }),
  )
})
