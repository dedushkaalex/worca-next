import { RunIdSchema, type RunDto } from "@worca-next/contracts"
import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect, Ref, Schema } from "effect"
import { ServerResponseError, ServerUnreachableError } from "../errors.ts"
import { EXIT_CODES } from "../exit-codes.ts"
import { cancelAndSettle, exitCodeForRun, watchUntilTerminal } from "../run-watch.ts"

const ID = Schema.decodeSync(RunIdSchema)("3f2a91c4-9d1e-4a3b-8f0c-2f6a1b0d9e11")
const AT = DateTime.makeUnsafe(0)
const polling = { intervalMillis: 0, timeoutMillis: 20, cancelWaitMillis: 5 }
const conflict = new ServerResponseError({
  apiUrl: "http://127.0.0.1:1",
  path: "/api/runs/x/cancel",
  status: 409,
  message: "changed while the request was applied — retry",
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
const statusOf = (outcome: {
  readonly ["_tag"]: string
  readonly run?: RunDto
}): string | undefined => (outcome["_tag"] === "settled" ? outcome.run?.status : undefined)

const staleThenSucceed = (calls: Ref.Ref<number>) => () =>
  Effect.gen(function* () {
    const attempt = yield* Ref.updateAndGet(calls, addOne)

    return attempt === 1 ? yield* conflict : run("cancelled")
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
