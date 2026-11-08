import { RunIdSchema, type EngineError, type EngineEvent } from "@worca-next/contracts"
import { assert, layer } from "@effect/vitest"
import { Duration, Effect, Fiber, Schema, Stream } from "effect"
import * as TestClock from "effect/testing/TestClock"
import { EngineAdapter } from "../engine-adapter.ts"
import { mockEngineLayer, MockEngineLayer } from "../mock-engine.ts"
import { collectEvents, engineAdapterContract, REQUEST } from "./adapter-contract.ts"

const EXPECTED_SCRIPT: readonly EngineEvent[] = [
  { _tag: "status", status: "starting" },
  { _tag: "status", status: "working" },
  { _tag: "log", level: "info", message: "mock step 1/2" },
  { _tag: "progress", step: 1, total: 2 },
  { _tag: "log", level: "info", message: "mock step 2/2" },
  { _tag: "progress", step: 2, total: 2 },
  { _tag: "done", outcome: "done" },
]

const FAILED_LAYER = mockEngineLayer({ outcome: "failed", failureMessage: "scripted boom" })
const CANCELLED_LAYER = mockEngineLayer({ outcome: "cancelled" })
const THREE_STEPS_LAYER = mockEngineLayer({ progressSteps: 3 })
const CLOCK_LAYER = mockEngineLayer({ stepDelay: Duration.minutes(1) })
const RESUMABLE_LAYER = mockEngineLayer({ capabilities: { resume: true } })
const UNKNOWN_RUN_ID = Schema.decodeSync(RunIdSchema)(crypto.randomUUID())

engineAdapterContract({ name: "mock", layer: MockEngineLayer })

/** Start a clocked session and drive every wait through the injected TestClock. */
const drain = (): Effect.Effect<readonly EngineEvent[], EngineError, EngineAdapter> =>
  Effect.gen(function* () {
    const adapter = yield* EngineAdapter
    const fiber = yield* Effect.forkChild(Stream.runCollect(adapter.start(REQUEST)))

    yield* Effect.yieldNow
    yield* TestClock.adjust(Duration.minutes(10))

    return yield* Fiber.join(fiber)
  })

layer(MockEngineLayer, { buildPerTest: true })("MockEngine default script", (it) => {
  it.effect("plays the fixed starting → working → done timeline", () =>
    Effect.gen(function* () {
      const events = yield* collectEvents()

      assert.deepStrictEqual(events, EXPECTED_SCRIPT)
    }),
  )

  it.effect("treats abort of an unknown run as a no-op", () =>
    Effect.gen(function* () {
      const adapter = yield* EngineAdapter

      yield* adapter.abort(UNKNOWN_RUN_ID)
    }),
  )
})

layer(THREE_STEPS_LAYER, { buildPerTest: true })("MockEngine progress steps", (it) => {
  it.effect("is deterministic across runs", () =>
    Effect.gen(function* () {
      const first = yield* collectEvents()
      const second = yield* collectEvents()

      assert.deepStrictEqual(first, second)
    }),
  )
})

layer(FAILED_LAYER, { buildPerTest: true })("MockEngine failed outcome", (it) => {
  it.effect("honours a scripted failed outcome", () =>
    Effect.gen(function* () {
      const events = yield* collectEvents()

      assert.deepStrictEqual(events.at(-1), {
        _tag: "done",
        outcome: "failed",
        message: "scripted boom",
      })
    }),
  )
})

layer(CANCELLED_LAYER, { buildPerTest: true })("MockEngine cancelled outcome", (it) => {
  it.effect("honours a scripted cancelled outcome", () =>
    Effect.gen(function* () {
      const events = yield* collectEvents()

      assert.deepStrictEqual(events.at(-1), { _tag: "done", outcome: "cancelled" })
    }),
  )
})

layer(CLOCK_LAYER, { buildPerTest: true })("MockEngine clock", (it) => {
  it.effect("uses the injected Clock for every wait", () =>
    Effect.gen(function* () {
      const events = yield* drain()

      assert.deepStrictEqual(events, EXPECTED_SCRIPT)
    }),
  )

  it.effect("aborts a running session with a cancelled done event", () =>
    Effect.gen(function* () {
      const adapter = yield* EngineAdapter
      const fiber = yield* Effect.forkChild(Stream.runCollect(adapter.start(REQUEST)))

      yield* Effect.yieldNow
      yield* TestClock.adjust(Duration.minutes(1))
      yield* adapter.abort(REQUEST.runId)

      const events = yield* Fiber.join(fiber)

      assert.deepStrictEqual(events.at(-1), { _tag: "done", outcome: "cancelled" })
      assert.isTrue(events.length < EXPECTED_SCRIPT.length)
    }),
  )
})

layer(RESUMABLE_LAYER, { buildPerTest: true })("MockEngine capabilities", (it) => {
  it.effect("accepts capability overrides", () =>
    Effect.gen(function* () {
      const adapter = yield* EngineAdapter

      assert.strictEqual(adapter.name, "mock")
      assert.isTrue(adapter.capabilities.resume)
      assert.isTrue(adapter.capabilities.stream)
      assert.isTrue(adapter.capabilities.abort)
    }),
  )
})
