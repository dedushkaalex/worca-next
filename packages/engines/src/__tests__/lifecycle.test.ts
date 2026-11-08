import { EngineError, RunIdSchema, type EngineEvent, type RunEvent } from "@worca-next/contracts"
import { newRun, type Run, type RunTransitionError } from "@worca-next/domain"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import type { DateTime } from "effect"
import { isFailure, isSuccess, type Result } from "effect/Result"
import {
  applyEngineEvent,
  applyEngineEvents,
  applyEngineFailure,
  runEventOf,
} from "../lifecycle.ts"

const RUN_ID = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-0000000000b2")
const at = (iso: string): DateTime.Utc => Schema.decodeSync(Schema.DateTimeUtcFromString)(iso)
const T0 = at("2026-11-08T00:00:00.000Z")
const T1 = at("2026-11-08T00:01:00.000Z")
const T2 = at("2026-11-08T00:02:00.000Z")
const T3 = at("2026-11-08T00:03:00.000Z")

const waiting = (): Run => newRun("Do the work", { id: RUN_ID, now: T0 })
const spawnFailure = (): EngineError =>
  new EngineError({ runId: RUN_ID, reason: "spawn-failed", message: "cli not found" })

const reasonOf = (result: Result<Run, RunTransitionError>): string | undefined =>
  isFailure(result) ? result.failure.reason : undefined

describe("runEventOf (mapping table)", () => {
  it("maps lifecycle events and leaves telemetry alone", () => {
    const table: readonly (readonly [EngineEvent, RunEvent | undefined])[] = [
      [{ _tag: "status", status: "starting" }, "start"],
      [{ _tag: "status", status: "working" }, "progress"],
      [{ _tag: "progress", step: 1, total: 2 }, "progress"],
      [{ _tag: "log", level: "info", message: "step 1" }, undefined],
      [{ _tag: "artifact", name: "plan", path: "/tmp/plan.md", kind: "md" }, undefined],
      [{ _tag: "done", outcome: "done" }, "finish"],
      [{ _tag: "done", outcome: "failed", message: "boom" }, "fail"],
      [{ _tag: "done", outcome: "cancelled" }, "cancel"],
    ]

    assert.deepStrictEqual(
      table.map(([event]) => runEventOf(event)),
      table.map(([, runEvent]) => runEvent),
    )
  })
})

describe("applyEngineEvent", () => {
  it.effect("drives waiting → starting → working → done with bookends", () =>
    Effect.gen(function* () {
      const finished = yield* applyEngineEvents(waiting(), [
        { event: { _tag: "status", status: "starting" }, at: T1 },
        { event: { _tag: "status", status: "working" }, at: T2 },
        { event: { _tag: "progress", step: 1, total: 2 }, at: T2 },
        { event: { _tag: "log", level: "info", message: "step 1" }, at: T2 },
        { event: { _tag: "progress", step: 2, total: 2 }, at: T3 },
        { event: { _tag: "done", outcome: "done" }, at: T3 },
      ])

      assert.strictEqual(finished.status, "done")
      assert.deepStrictEqual(finished.startedAt, T1)
      assert.deepStrictEqual(finished.finishedAt, T3)
      assert.deepStrictEqual(finished.updatedAt, T3)
    }),
  )

  it.effect("leaves the run untouched for telemetry events", () =>
    Effect.gen(function* () {
      const live = yield* applyEngineEvents(waiting(), [
        { event: { _tag: "status", status: "starting" }, at: T1 },
        { event: { _tag: "status", status: "working" }, at: T2 },
      ])
      const logged = yield* applyEngineEvent(
        live,
        { _tag: "log", level: "info", message: "still working" },
        T3,
      )

      assert.deepStrictEqual(logged, live)
    }),
  )

  it.effect("refuses an engine event outside the lifecycle table", () =>
    Effect.gen(function* () {
      const finished = yield* Effect.result(
        applyEngineEvent(waiting(), { _tag: "done", outcome: "done" }, T1),
      )
      const backwards = yield* Effect.result(
        applyEngineEvent(waiting(), { _tag: "progress", step: 1 }, T1),
      )

      assert.strictEqual(reasonOf(finished), "forbidden")
      assert.strictEqual(reasonOf(backwards), "forbidden")
    }),
  )

  it.effect("refuses events after a terminal status", () =>
    Effect.gen(function* () {
      const done = yield* applyEngineEvents(waiting(), [
        { event: { _tag: "status", status: "starting" }, at: T1 },
        { event: { _tag: "status", status: "working" }, at: T2 },
        { event: { _tag: "done", outcome: "done" }, at: T2 },
      ])
      const later = yield* Effect.result(applyEngineEvent(done, { _tag: "progress", step: 9 }, T3))

      assert.strictEqual(done.status, "done")
      assert.strictEqual(reasonOf(later), "forbidden")
    }),
  )

  it.effect("refuses a timestamp older than the run's floor", () =>
    Effect.gen(function* () {
      const stale = yield* Effect.result(
        applyEngineEvents(waiting(), [
          { event: { _tag: "status", status: "starting" }, at: T2 },
          { event: { _tag: "status", status: "working" }, at: T1 },
        ]),
      )

      assert.strictEqual(reasonOf(stale), "timestamp")
    }),
  )

  it.effect("cancels straight from waiting without a started bookend", () =>
    Effect.gen(function* () {
      const cancelled = yield* applyEngineEvent(
        waiting(),
        { _tag: "done", outcome: "cancelled" },
        T1,
      )

      assert.strictEqual(cancelled.status, "cancelled")
      assert.isUndefined(cancelled.startedAt)
      assert.isUndefined(cancelled.finishedAt)
      assert.deepStrictEqual(cancelled.updatedAt, T1)
    }),
  )

  it.effect("reports a failed run through the done outcome", () =>
    Effect.gen(function* () {
      const failed = yield* applyEngineEvents(waiting(), [
        { event: { _tag: "status", status: "starting" }, at: T1 },
        { event: { _tag: "status", status: "working" }, at: T2 },
        { event: { _tag: "done", outcome: "failed", message: "boom" }, at: T2 },
      ])

      assert.strictEqual(failed.status, "failed")
      assert.deepStrictEqual(failed.finishedAt, T2)
    }),
  )

  it.effect("keeps a successful sequence successful for every adapter script", () =>
    Effect.gen(function* () {
      const finished = yield* applyEngineEvents(waiting(), [
        { event: { _tag: "status", status: "starting" }, at: T1 },
        { event: { _tag: "status", status: "working" }, at: T2 },
        { event: { _tag: "artifact", name: "plan", path: "/tmp/plan.md" }, at: T2 },
        { event: { _tag: "done", outcome: "done" }, at: T3 },
      ])
      const result = yield* Effect.result(
        applyEngineEvent(finished, { _tag: "log", level: "info", message: "after" }, T3),
      )

      assert.isTrue(isSuccess(result))
    }),
  )
})

describe("applyEngineFailure", () => {
  it.effect("starts a waiting run before failing it, so the failure has a legal row", () =>
    Effect.gen(function* () {
      const failed = yield* applyEngineFailure(waiting(), spawnFailure(), T1)

      assert.strictEqual(failed.status, "failed")
      assert.deepStrictEqual(failed.startedAt, T1)
      assert.deepStrictEqual(failed.finishedAt, T1)
    }),
  )

  it.effect("fails a live run directly", () =>
    Effect.gen(function* () {
      const live = yield* applyEngineEvents(waiting(), [
        { event: { _tag: "status", status: "starting" }, at: T1 },
        { event: { _tag: "status", status: "working" }, at: T2 },
      ])
      const failed = yield* applyEngineFailure(live, spawnFailure(), T3)

      assert.strictEqual(failed.status, "failed")
      assert.deepStrictEqual(failed.startedAt, T1)
      assert.deepStrictEqual(failed.finishedAt, T3)
    }),
  )

  it.effect("refuses to fail a settled run", () =>
    Effect.gen(function* () {
      const cancelled = yield* applyEngineEvent(
        waiting(),
        { _tag: "done", outcome: "cancelled" },
        T1,
      )
      const result = yield* Effect.result(applyEngineFailure(cancelled, spawnFailure(), T2))

      assert.strictEqual(reasonOf(result), "forbidden")
    }),
  )
})

describe("settled outcomes", () => {
  it.effect("treats the engine outcome that matches the settled run as a no-op", () =>
    Effect.gen(function* () {
      const cancelled = yield* applyEngineEvent(
        waiting(),
        { _tag: "done", outcome: "cancelled" },
        T1,
      )
      const again = yield* applyEngineEvent(cancelled, { _tag: "done", outcome: "cancelled" }, T2)

      assert.strictEqual(again.status, "cancelled")
      assert.deepStrictEqual(again.updatedAt, T1)
    }),
  )

  it.effect("still refuses a divergent engine outcome after settlement", () =>
    Effect.gen(function* () {
      const cancelled = yield* applyEngineEvent(
        waiting(),
        { _tag: "done", outcome: "cancelled" },
        T1,
      )
      const result = yield* Effect.result(
        applyEngineEvent(cancelled, { _tag: "done", outcome: "done" }, T2),
      )

      assert.strictEqual(reasonOf(result), "forbidden")
    }),
  )
})
