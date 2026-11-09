import { RUN_STATUSES, RunIdSchema, type RunEvent, type RunStatus } from "@worca-next/contracts"
import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect, Schema } from "effect"
import { isFailure, isSuccess, type Result } from "effect/Result"
import {
  LIVE_STATUSES,
  RUN_EVENTS,
  RunTransitionError,
  TERMINAL_STATUSES,
  TRANSITION_TABLE,
  nextRunStatus,
  transitionRun,
} from "../lifecycle.ts"
import { newRun } from "../policy.ts"
import { Run } from "../run.ts"

const RUN_ID = Schema.decodeSync(RunIdSchema)("00000000-0000-4000-8000-000000000001")
const at = (iso: string): DateTime.Utc => Schema.decodeSync(Schema.DateTimeUtcFromString)(iso)
const T0 = at("2026-11-08T00:00:00.000Z")
const T1 = at("2026-11-08T00:01:00.000Z")
const T2 = at("2026-11-08T00:02:00.000Z")

const toMillis = (value: DateTime.Utc): number => DateTime.toEpochMillis(value)

const runOf = (
  status: RunStatus,
  extra: {
    readonly updatedAt?: DateTime.Utc
    readonly startedAt?: DateTime.Utc
    readonly finishedAt?: DateTime.Utc
  } = {},
): Run =>
  new Run({
    id: RUN_ID,
    prompt: "Do work",
    status,
    createdAt: T0,
    updatedAt: extra.updatedAt ?? T0,
    ...(extra.startedAt === undefined ? {} : { startedAt: extra.startedAt }),
    ...(extra.finishedAt === undefined ? {} : { finishedAt: extra.finishedAt }),
  })

/** The reviewed transition matrix (also `docs/domain/run-lifecycle.md`). */
const EXPECTED: Readonly<Record<RunStatus, Readonly<Partial<Record<RunEvent, RunStatus>>>>> =
  Object.freeze({
    waiting: { start: "starting", cancel: "cancelled" },
    starting: {
      progress: "working",
      pause: "paused",
      interrupt: "interrupted",
      fail: "failed",
      cancel: "cancelled",
    },
    working: {
      progress: "working",
      ask: "needs-you",
      pause: "paused",
      interrupt: "interrupted",
      finish: "done",
      fail: "failed",
      cancel: "cancelled",
    },
    "needs-you": {
      answer: "working",
      pause: "paused",
      interrupt: "interrupted",
      fail: "failed",
      cancel: "cancelled",
    },
    paused: { resume: "waiting", fail: "failed", cancel: "cancelled" },
    interrupted: { resume: "working", fail: "failed", cancel: "cancelled" },
    done: {},
    failed: {},
    cancelled: {},
  })

const failingReason = (result: Result<Run, RunTransitionError>): string | undefined =>
  isFailure(result) && result.failure instanceof RunTransitionError
    ? result.failure.reason
    : undefined

describe("runtime lifecycle table", () => {
  it("matches the reviewed transition matrix", () => {
    assert.deepStrictEqual(TRANSITION_TABLE, EXPECTED)
  })

  it("resolves only the table's pairs through nextRunStatus", () => {
    assert.strictEqual(nextRunStatus("starting", "progress"), "working")
    assert.strictEqual(nextRunStatus("done", "start"), undefined)
    assert.deepStrictEqual(Object.keys(TRANSITION_TABLE).toSorted(), [
      "cancelled",
      "done",
      "failed",
      "interrupted",
      "needs-you",
      "paused",
      "starting",
      "waiting",
      "working",
    ])
  })
})

describe("transitionRun", () => {
  it.effect("allows exactly the table's transitions and refuses the rest", () =>
    Effect.gen(function* () {
      for (const status of RUN_STATUSES) {
        for (const event of RUN_EVENTS) {
          const expected = EXPECTED[status][event]
          const result = yield* Effect.result(transitionRun(runOf(status), event, T1))

          if (expected === undefined) {
            assert.strictEqual(failingReason(result), "forbidden")
            continue
          }

          assert.isTrue(isSuccess(result))

          if (!isSuccess(result)) {
            continue
          }

          assert.strictEqual(result.success.status, expected)
          assert.strictEqual(toMillis(result.success.updatedAt), toMillis(T1))

          if (LIVE_STATUSES.has(expected)) {
            assert.isDefined(result.success.startedAt)
          }

          if (TERMINAL_STATUSES.has(expected)) {
            assert.strictEqual(
              result.success.finishedAt !== undefined,
              result.success.startedAt !== undefined,
            )
          }
        }
      }
    }),
  )

  it.effect("keeps terminal runs immutable for every event", () =>
    Effect.gen(function* () {
      for (const status of TERMINAL_STATUSES) {
        for (const event of RUN_EVENTS) {
          const result = yield* Effect.result(transitionRun(runOf(status), event, T1))

          assert.strictEqual(failingReason(result), "forbidden")
        }
      }
    }),
  )

  it.effect("enters needs-you only from working", () =>
    Effect.gen(function* () {
      for (const status of ["waiting", "starting", "needs-you", "paused", "interrupted"] as const) {
        const result = yield* Effect.result(transitionRun(runOf(status), "ask", T1))

        assert.strictEqual(failingReason(result), "forbidden")
      }

      const fromWorking = yield* transitionRun(runOf("working"), "ask", T1)

      assert.strictEqual(fromWorking.status, "needs-you")
    }),
  )

  it.effect("resume re-arms a paused run through the normal waiting path", () =>
    Effect.gen(function* () {
      const paused = yield* transitionRun(runOf("working"), "pause", T1)
      const resumed = yield* transitionRun(paused, "resume", T1)

      assert.strictEqual(resumed.status, "waiting")
    }),
  )

  it.effect("enters paused and interrupted only from live states", () =>
    Effect.gen(function* () {
      for (const status of ["waiting", "paused", "interrupted"] as const) {
        const paused = yield* Effect.result(transitionRun(runOf(status), "pause", T1))
        const interrupted = yield* Effect.result(transitionRun(runOf(status), "interrupt", T1))

        assert.strictEqual(failingReason(paused), "forbidden")
        assert.strictEqual(failingReason(interrupted), "forbidden")
      }

      for (const status of ["starting", "working", "needs-you"] as const) {
        const paused = yield* transitionRun(runOf(status), "pause", T1)
        const interrupted = yield* transitionRun(runOf(status), "interrupt", T1)

        assert.strictEqual(paused.status, "paused")
        assert.strictEqual(interrupted.status, "interrupted")
      }
    }),
  )

  it.effect("sets and preserves the timestamps monotonically", () =>
    Effect.gen(function* () {
      const run = newRun("Do work", { id: RUN_ID, now: T0 })
      const starting = yield* transitionRun(run, "start", T1)
      const working = yield* transitionRun(starting, "progress", T2)
      const done = yield* transitionRun(working, "finish", T2)

      assert.strictEqual(starting.status, "starting")
      assert.strictEqual(toMillis(starting.startedAt ?? T0), toMillis(T1))
      assert.strictEqual(toMillis(working.startedAt ?? T0), toMillis(T1))
      assert.strictEqual(done.status, "done")
      assert.strictEqual(toMillis(done.finishedAt ?? T0), toMillis(T2))
      assert.strictEqual(toMillis(done.startedAt ?? T0), toMillis(T1))
    }),
  )

  it.effect("refuses a timestamp older than the latest bookend", () =>
    Effect.gen(function* () {
      const run = newRun("Do work", { id: RUN_ID, now: T0 })
      const starting = yield* transitionRun(run, "start", T1)
      const progressed = yield* transitionRun(starting, "progress", T2)
      const stale = yield* Effect.result(transitionRun(progressed, "progress", T1))

      assert.strictEqual(failingReason(stale), "timestamp")

      const beforeStart = yield* Effect.result(
        transitionRun(runOf("working", { startedAt: T1 }), "progress", T0),
      )

      assert.strictEqual(failingReason(beforeStart), "timestamp")
    }),
  )

  it.effect("leaves a run cancelled from waiting without bookends", () =>
    Effect.gen(function* () {
      const cancelled = yield* transitionRun(newRun("Do work", { now: T0 }), "cancel", T1)

      assert.strictEqual(cancelled.status, "cancelled")
      assert.isUndefined(cancelled.startedAt)
      assert.isUndefined(cancelled.finishedAt)
      assert.strictEqual(toMillis(cancelled.updatedAt), toMillis(T1))
    }),
  )

  it.effect("reports a forbidden pair through the typed error channel", () =>
    Effect.gen(function* () {
      const result = yield* Effect.result(transitionRun(runOf("waiting"), "finish", T1))

      assert.strictEqual(failingReason(result), "forbidden")
    }),
  )
})
