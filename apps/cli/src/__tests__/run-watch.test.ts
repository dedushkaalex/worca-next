import { RunIdSchema, type RunDto } from "@worca-next/contracts"
import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect, Ref, Schema } from "effect"
import { ServerResponseError, ServerUnreachableError, StaleWriteError } from "../errors.ts"
import { EXIT_CODES } from "../exit-codes.ts"
import {
  CANCELLING_RUN,
  CANCEL_NOT_DELIVERED,
  INTERRUPTED_BEFORE_CREATE,
  cancelAndSettle,
  cancelReport,
  cancelStuckLine,
  exitCodeForRun,
  runFailureLine,
  watchUntilTerminal,
  type CancelOutcome,
} from "../run-watch.ts"

const ID = Schema.decodeSync(RunIdSchema)("3f2a91c4-9d1e-4a3b-8f0c-2f6a1b0d9e11")
const AT = DateTime.makeUnsafe(0)
const polling = { intervalMillis: 0, timeoutMillis: 20, cancelWaitMillis: 5 }
const stale = new StaleWriteError({
  apiUrl: "http://127.0.0.1:1",
  path: "/api/runs/x/cancel",
  status: 409,
  message: "changed while the request was applied — retry",
})
const illegalTransition = new ServerResponseError({
  apiUrl: "http://127.0.0.1:1",
  path: "/api/runs/x/cancel",
  status: 409,
  message: "run 'x' cannot cancel from status 'done'",
})
const unreachable = new ServerUnreachableError({
  apiUrl: "http://127.0.0.1:1",
  message: "down",
})

const run = (status: RunDto["status"]): RunDto => ({
  id: ID,
  prompt: "x",
  status,
  createdAt: AT,
  updatedAt: AT,
})

const addOne = (value: number): number => value + 1
const appendStatus = (status: string) => (current: ReadonlyArray<string>) => [...current, status]
const statusOf = (outcome: CancelOutcome): string | undefined =>
  outcome["_tag"] === "settled" || outcome["_tag"] === "cancel-stuck"
    ? outcome.run.status
    : undefined

const staleThenSucceed = (calls: Ref.Ref<number>) => () =>
  Effect.gen(function* () {
    const attempt = yield* Ref.updateAndGet(calls, addOne)

    return attempt === 1 ? yield* stale : run("cancelled")
  })

const workingThenDone = (turns: Ref.Ref<number>) => () =>
  Ref.updateAndGet(turns, addOne).pipe(
    Effect.map((turn) => (turn === 1 ? run("working") : run("done"))),
  )

const noop = { onCancelling: Effect.void, onStatus: () => Effect.void }

describe("cancelAndSettle", () => {
  it.effect("delivers one cancel and reports the cancelled run", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0)
      const cancel = () => Ref.updateAndGet(calls, addOne).pipe(Effect.as(run("cancelled")))
      const outcome = yield* cancelAndSettle({
        id: ID,
        deps: { cancel, getRun: () => Effect.succeed(run("cancelled")) },
        polling,
        ...noop,
      })

      assert.strictEqual(yield* Ref.get(calls), 1)
      assert.strictEqual(statusOf(outcome), "cancelled")
    }),
  )

  it.effect("retries once on the stale compare-and-set discriminator", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0)
      const outcome = yield* cancelAndSettle({
        id: ID,
        deps: { cancel: staleThenSucceed(calls), getRun: () => Effect.succeed(run("working")) },
        polling,
        ...noop,
      })

      assert.strictEqual(yield* Ref.get(calls), 2)
      assert.strictEqual(outcome["_tag"], "settled")
    }),
  )

  it.effect("does not retry the illegal-transition 409 (only a stale write retries)", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0)
      const cancel = () =>
        Ref.updateAndGet(calls, addOne).pipe(Effect.andThen(Effect.fail(illegalTransition)))
      const outcome = yield* cancelAndSettle({
        id: ID,
        deps: { cancel, getRun: () => Effect.succeed(run("done")) },
        polling,
        ...noop,
      })

      assert.strictEqual(yield* Ref.get(calls), 1)
      assert.strictEqual(outcome["_tag"], "failed")
    }),
  )

  it.effect("reports a typed cancel failure instead of claiming cancelled", () =>
    Effect.gen(function* () {
      const outcome = yield* cancelAndSettle({
        id: ID,
        deps: {
          cancel: () => Effect.fail(unreachable),
          getRun: () => Effect.succeed(run("working")),
        },
        polling,
        ...noop,
      })

      assert.strictEqual(outcome["_tag"], "failed")
    }),
  )

  it.effect("a run that settles on its own is reported, not relabelled", () =>
    Effect.gen(function* () {
      const outcome = yield* cancelAndSettle({
        id: ID,
        deps: {
          cancel: () => Effect.succeed(run("working")),
          getRun: () => Effect.succeed(run("done")),
        },
        polling,
        ...noop,
      })

      assert.strictEqual(statusOf(outcome), "done")
    }),
  )

  it.live("reports a stuck cancel after the bounded wait", () =>
    Effect.gen(function* () {
      const outcome = yield* cancelAndSettle({
        id: ID,
        deps: {
          cancel: () => Effect.succeed(run("working")),
          getRun: () => Effect.succeed(run("working")),
        },
        polling: { ...polling, cancelWaitMillis: 5 },
        ...noop,
      })

      assert.strictEqual(outcome["_tag"], "cancel-stuck")
    }),
  )
})

describe("watchUntilTerminal", () => {
  it.effect("polls until done and reports every change", () =>
    Effect.gen(function* () {
      const turns = yield* Ref.make(0)
      const seen = yield* Ref.make<ReadonlyArray<string>>([])
      const outcome = yield* watchUntilTerminal({
        first: run("waiting"),
        deps: { cancel: () => Effect.succeed(run("cancelled")), getRun: workingThenDone(turns) },
        polling,
        onStatus: (dto) => Ref.update(seen, appendStatus(dto.status)),
      })

      assert.strictEqual(outcome["_tag"], "settled")
      assert.deepStrictEqual(yield* Ref.get(seen), ["working", "done"])
    }),
  )
})

describe("exitCodeForRun", () => {
  it("maps the frozen table", () => {
    assert.strictEqual(exitCodeForRun(run("done"), false), EXIT_CODES.success)
    assert.strictEqual(exitCodeForRun(run("failed"), false), EXIT_CODES.failure)
    assert.strictEqual(exitCodeForRun(run("cancelled"), false), EXIT_CODES.failure)
    assert.strictEqual(exitCodeForRun(run("needs-you"), false), EXIT_CODES.parked)
    assert.strictEqual(exitCodeForRun(run("paused"), true), EXIT_CODES.success)
  })
})

describe("frozen run/cancel lines", () => {
  it("pins the §3.4 handshake strings", () => {
    assert.strictEqual(CANCELLING_RUN, "Cancelling run…")
    assert.strictEqual(
      INTERRUPTED_BEFORE_CREATE,
      "worca: interrupted before the run was created; the outcome is unknown — check: worca runs list",
    )
    assert.strictEqual(
      CANCEL_NOT_DELIVERED,
      "worca: cancel could not be delivered — the run may still be live",
    )
    assert.strictEqual(
      cancelStuckLine(run("working")),
      `worca: cancel delivered, but the run is still working after 10 s — check: worca runs show ${ID}`,
    )
    assert.strictEqual(
      runFailureLine(run("failed")),
      `worca: run ${ID} failed — see: worca runs show ${ID}`,
    )
  })

  it("maps each handshake outcome to its frozen line and interrupt code", () => {
    assert.deepStrictEqual(cancelReport({ _tag: "failed", error: unreachable }), {
      message: CANCEL_NOT_DELIVERED,
      interruptCode: EXIT_CODES.sigint,
    })
    assert.deepStrictEqual(cancelReport({ _tag: "cancel-stuck", run: run("working") }), {
      message: cancelStuckLine(run("working")),
      interruptCode: EXIT_CODES.failure,
    })
    assert.deepStrictEqual(cancelReport({ _tag: "settled", run: run("cancelled") }), {
      message: runFailureLine(run("cancelled")),
      interruptCode: EXIT_CODES.failure,
    })
    assert.deepStrictEqual(cancelReport({ _tag: "settled", run: run("done") }), {
      message: `worca: run ${ID} done`,
      interruptCode: EXIT_CODES.success,
    })
  })
})
