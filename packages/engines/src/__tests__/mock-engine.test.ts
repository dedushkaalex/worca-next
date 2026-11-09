import { EngineError, RunIdSchema, type EngineEvent } from "@worca-next/contracts"
import { assert, layer } from "@effect/vitest"
import { Duration, Effect, Fiber, Ref, Schema, Stream } from "effect"
import { isFailure } from "effect/Result"
import * as TestClock from "effect/testing/TestClock"
import { EngineAdapter } from "../engine-adapter.ts"
import { mockEngineLive, MockEngineLive } from "../mock-engine.ts"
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

const FAILED_LAYER = mockEngineLive({ outcome: "failed", failureMessage: "scripted boom" })
const CANCELLED_LAYER = mockEngineLive({ outcome: "cancelled" })
const THREE_STEPS_LAYER = mockEngineLive({ progressSteps: 3 })
const CLOCK_LAYER = mockEngineLive({ stepDelay: Duration.minutes(1) })
const RESUMABLE_LAYER = mockEngineLive({ capabilities: { resume: true } })
const MESSAGE_LAYER = mockEngineLive({
  message: '```json\n{"outcome":"done","summary":"mock run"}\n```',
})
const FAILING_LAYER = mockEngineLive({
  error: { reason: "spawn-failed", message: "cli not found" },
})
const UNKNOWN_RUN_ID = Schema.decodeSync(RunIdSchema)(crypto.randomUUID())
const OTHER_REQUEST = {
  runId: Schema.decodeSync(RunIdSchema)(crypto.randomUUID()),
  prompt: "Other work",
}

const countEmission = (seen: Ref.Ref<number>) => (): Effect.Effect<void> =>
  Ref.update(seen, (count) => count + 1)

engineAdapterContract({
  name: "mock",
  layer: MockEngineLive,
  abortFixture: {
    layer: CLOCK_LAYER,
    request: REQUEST,
    totalDuration: Duration.minutes(EXPECTED_SCRIPT.length),
  },
  failureFixture: { layer: FAILING_LAYER, request: REQUEST },
})

layer(MockEngineLive, { buildPerTest: true })("MockEngine default script", (it) => {
  it.effect("plays the fixed starting → working → done timeline", () =>
    Effect.gen(function* () {
      const events = yield* collectEvents()

      assert.deepStrictEqual(events, EXPECTED_SCRIPT)
    }),
  )
})

layer(THREE_STEPS_LAYER, { buildPerTest: true })("MockEngine progress steps", (it) => {
  it.effect("is deterministic across runs and honours the configured step count", () =>
    Effect.gen(function* () {
      const first = yield* collectEvents()
      const second = yield* collectEvents()
      const progress: EngineEvent[] = []
      const logs: EngineEvent[] = []

      for (const event of first) {
        if ("step" in event) {
          progress.push(event)
        }

        if ("level" in event) {
          logs.push(event)
        }
      }

      assert.deepStrictEqual(first, second)
      assert.deepStrictEqual(logs, [
        { _tag: "log", level: "info", message: "mock step 1/3" },
        { _tag: "log", level: "info", message: "mock step 2/3" },
        { _tag: "log", level: "info", message: "mock step 3/3" },
      ])
      assert.deepStrictEqual(progress, [
        { _tag: "progress", step: 1, total: 3 },
        { _tag: "progress", step: 2, total: 3 },
        { _tag: "progress", step: 3, total: 3 },
      ])
    }),
  )
})

layer(FAILED_LAYER, { buildPerTest: true })("MockEngine failed outcome", (it) => {
  it.effect("honours a scripted failed outcome", () =>
    Effect.gen(function* () {
      const events = yield* collectEvents()

      assert.deepStrictEqual(events, [
        ...EXPECTED_SCRIPT.slice(0, -1),
        { _tag: "done", outcome: "failed", message: "scripted boom" },
      ])
    }),
  )
})

layer(CANCELLED_LAYER, { buildPerTest: true })("MockEngine cancelled outcome", (it) => {
  it.effect("honours a scripted cancelled outcome", () =>
    Effect.gen(function* () {
      const events = yield* collectEvents()

      assert.deepStrictEqual(events, [
        ...EXPECTED_SCRIPT.slice(0, -1),
        { _tag: "done", outcome: "cancelled" },
      ])
    }),
  )
})

layer(CLOCK_LAYER, { buildPerTest: true })("MockEngine clock", (it) => {
  it.effect("aborts only the matching run, not a live session of another run", () =>
    Effect.gen(function* () {
      const adapter = yield* EngineAdapter
      const live = yield* Effect.forkChild(Stream.runCollect(adapter.start(OTHER_REQUEST)))

      yield* Effect.yieldNow
      yield* adapter.abort(UNKNOWN_RUN_ID)
      yield* TestClock.adjust(Duration.minutes(EXPECTED_SCRIPT.length))

      const events = yield* Fiber.join(live)

      // The other run's session played its full script: the unknown id was a no-op.
      assert.deepStrictEqual(events, EXPECTED_SCRIPT)
    }),
  )

  it.effect("waits for each step on the injected Clock", () =>
    Effect.gen(function* () {
      const adapter = yield* EngineAdapter
      const seen = yield* Ref.make(0)
      const counted = Stream.tap(adapter.start(REQUEST), countEmission(seen))
      const fiber = yield* Effect.forkChild(Stream.runCollect(counted))

      // Give the forked consumer every scheduler turn it could need; a script
      // without waits would have completed all of them by now.
      for (let turn = 0; turn < 10; turn += 1) {
        yield* Effect.yieldNow
      }

      // Nothing is emitted before virtual time advances: the script really waits.
      assert.strictEqual(yield* Ref.get(seen), 0)

      yield* TestClock.adjust(Duration.minutes(EXPECTED_SCRIPT.length))

      const events = yield* Fiber.join(fiber)

      assert.strictEqual(yield* Ref.get(seen), EXPECTED_SCRIPT.length)
      assert.deepStrictEqual(events, EXPECTED_SCRIPT)
    }),
  )
})

layer(FAILING_LAYER, { buildPerTest: true })("MockEngine scripted error", (it) => {
  it.effect("fails the stream with the scripted EngineError", () =>
    Effect.gen(function* () {
      const adapter = yield* EngineAdapter
      const result = yield* Effect.result(Stream.runCollect(adapter.start(REQUEST)))

      assert.isTrue(isFailure(result) && result.failure instanceof EngineError)
      assert.isTrue(isFailure(result) && result.failure.reason === "spawn-failed")
      assert.isTrue(isFailure(result) && result.failure.message === "cli not found")
    }),
  )
})

layer(CLOCK_LAYER, { buildPerTest: true })("MockEngine sessions", (it) => {
  it.effect("refuses a second live session for the same run", () =>
    Effect.gen(function* () {
      const adapter = yield* EngineAdapter
      const running = yield* Effect.forkChild(Stream.runCollect(adapter.start(REQUEST)))

      // Same steady state as the clock test: give the forked stream every
      // scheduler turn it could need to register its session.
      for (let turn = 0; turn < 10; turn += 1) {
        yield* Effect.yieldNow
      }

      const second = yield* Effect.result(Stream.runCollect(adapter.start(REQUEST)))

      yield* adapter.abort(REQUEST.runId)
      const aborted = yield* Fiber.join(running)

      // The session was still waiting on its first step, so abort settles it
      // with the cancelled done event and no earlier status.
      assert.deepStrictEqual(aborted, [{ _tag: "done", outcome: "cancelled" }])
      assert.isTrue(isFailure(second) && second.failure instanceof EngineError)
      assert.isTrue(isFailure(second) && second.failure.reason === "protocol")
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

layer(MESSAGE_LAYER, { buildPerTest: true })("MockEngine done message", (it) => {
  it.effect("carries the configured final message on the done event", () =>
    Effect.gen(function* () {
      const events = yield* collectEvents()

      assert.deepStrictEqual(events.at(-1), {
        _tag: "done",
        outcome: "done",
        message: '```json\n{"outcome":"done","summary":"mock run"}\n```',
      })
    }),
  )
})
